/**
 * Situação de um cadastro na tela da integração com o Macuxi FDV no /config (T-0145a, T-0166; RN-INF-14, RN-INF-13): Em dia,
 * Com erro, Envio parado, Enviando…, Desligado e Aguardando 1ª nota. Pura: a pausa e o último lote vêm do `portal_ler`
 * (`envio_parado_motivo`) e os números da carga do `portal_cadastros`; a função só decide a precedência.
 */
import type { MotivoEnvioParado } from '../contracts';

export const SITUACOES_CADASTRO = Object.freeze(['em_dia', 'com_erro', 'envio_parado', 'enviando', 'desligado', 'aguardando_primeira_nota'] as const);
export type SituacaoCadastro = (typeof SITUACOES_CADASTRO)[number];

export interface EntradaSituacaoCadastro {
  /** O cadastro está ligado na credencial ativa (`entidades_habilitadas`). */
  ligada: boolean;
  /** Erros por linha abertos (`ResumoCadastroFdv.com_erro`, de qualquer lote); 0 sem carga. */
  comErro: number;
  /** Motivo do Envio parado (`envio_parado_motivo` do `portal_ler`); nulo = envio andando. */
  envioParadoMotivo?: string | null;
  /** @deprecated Falha atual do modelo anterior (pausa, lote ruim ou erro por linha, tudo junto): vale como Com erro, como antes. A tela passa a mandar `envioParadoMotivo` e `comErro`. */
  falhaAtual?: boolean;
  /** Há lote do cadastro em voo (estado `enviando`). */
  enviando: boolean;
  /** Títulos e Notas ainda sem nenhum dado (`aguardaPrimeiraNota`). */
  aguardandoPrimeiraNota?: boolean;
}

/** Desligado > Com erro (só com `comErro` > 0) > Envio parado > Aguardando 1ª nota > Enviando… > Em dia. */
export function situacaoDoCadastro(e: EntradaSituacaoCadastro): SituacaoCadastro {
  if (!e.ligada) return 'desligado';
  if (e.comErro > 0 || (e.envioParadoMotivo === undefined && e.falhaAtual === true)) return 'com_erro';
  if (e.envioParadoMotivo != null) return 'envio_parado';
  if (e.aguardandoPrimeiraNota === true) return 'aguardando_primeira_nota';
  if (e.enviando) return 'enviando';
  return 'em_dia';
}

/** Entidades do Hub que só têm dado depois da primeira nota fiscal (TST-0018). */
const ENTIDADES_DA_NOTA: ReadonlySet<string> = new Set(['titulo', 'nota']);

/** TST-0018: Títulos e Notas sem registro algum mostram "Aguardando 1ª nota" no lugar de "Sem dados". */
export function aguardaPrimeiraNota(entidade: string, registros: number): boolean {
  return ENTIDADES_DA_NOTA.has(entidade) && registros <= 0;
}

/**
 * Entidades da janela "Entidades" na fase 1 (ADR 0014 §2: tabela escalonada, transportadora e rota ficam fora e voltam na
 * fase 2): os cadastros da F2 na ordem de carga, com a árvore do catálogo depois do vendedor, e Títulos e Notas no fim.
 */
export const ENTIDADES_DA_JANELA = Object.freeze([
  'filial', 'vendedor', 'catalogo_no', 'forma_pagamento', 'prazo_pagamento', 'produto', 'produto_unidade', 'preco', 'estoque', 'cliente', 'cliente_endereco', 'titulo', 'nota',
] as const);

const MOTIVO_CURTO: Readonly<Record<MotivoEnvioParado, string>> = {
  credencial: 'Chave recusada',
  licenca_fdv: 'Licença do FDV',
  licenca_erp: 'Licença do ERP',
  versao: 'Versão não aceita',
  envelope: 'Formato recusado',
  idempotencia: 'Envio repetido',
  topologia: 'Outro conector envia',
  lote_recusado: 'Lote recusado',
  lote_falhou: 'Lote falhou',
};

/** Texto curto do selo "Envio parado"; vazio para nulo ou motivo que o catálogo não conhece. */
export function motivoCurtoEnvioParado(motivo: string | null | undefined): string {
  return motivo != null && Object.prototype.hasOwnProperty.call(MOTIVO_CURTO, motivo) ? MOTIVO_CURTO[motivo as MotivoEnvioParado] : '';
}

/** Coluna "Lotes" (sai o "· N lotes" da Última carga): o número, ou "—" sem carga. */
export function textoColunaLotes(lotes: number, temCarga: boolean): string {
  return temCarga ? lotes.toLocaleString('pt-BR') : '—';
}
