/**
 * Situação de um cadastro na tela da integração com o Macuxi FDV no /config (T-0145a, T-0166; RN-INF-14, RN-INF-13): Em dia,
 * Com erro, Envio parado, Enviando…, Desligado e Aguardando 1ª nota. Pura: a pausa e o último lote vêm do `portal_ler`
 * (`envio_parado_motivo`) e os números da carga do `portal_cadastros`; a função só decide a precedência.
 */
import type { MotivoEnvioParadoFdv } from '@macuxierp/platform-sdk';

export const SITUACOES_CADASTRO = Object.freeze(['em_dia', 'com_erro', 'envio_parado', 'enviando', 'desligado', 'aguardando_primeira_nota', 'ainda_nao_integrado'] as const);
export type SituacaoCadastro = (typeof SITUACOES_CADASTRO)[number];

export interface EntradaSituacaoCadastro {
  /** O cadastro está ligado na credencial ativa (`entidades_habilitadas`). */
  ligada: boolean;
  /** Erros por linha abertos (`ResumoCadastroFdv.com_erro`, de qualquer lote); 0 sem carga. */
  comErro: number;
  /** Motivo do Envio parado (`envio_parado_motivo` do `portal_ler`); nulo = envio andando. */
  envioParadoMotivo?: string | null;
  /** Há lote do cadastro em voo (estado `enviando`). */
  enviando: boolean;
  /** Títulos e Notas ainda sem nenhum dado (`aguardaPrimeiraNota`). */
  aguardandoPrimeiraNota?: boolean;
}

/** Desligado > Com erro (só com `comErro` > 0) > Envio parado > Aguardando 1ª nota > Enviando… > Em dia. */
export function situacaoDoCadastro(e: EntradaSituacaoCadastro): SituacaoCadastro {
  if (!e.ligada) return 'desligado';
  if (e.comErro > 0) return 'com_erro';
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
 * Entidades da janela "Entidades": os cadastros da F2 na ordem de carga (árvore do catálogo depois do vendedor), as que ainda
 * não têm integração (Tabela escalonada, Transportadoras e Rotas: "Ainda não integrado", decisão do Alexandre) e, no fim,
 * Títulos e Notas ("Aguardando 1ª nota").
 */
export const ENTIDADES_DA_JANELA = Object.freeze([
  'filial', 'vendedor', 'catalogo_no', 'forma_pagamento', 'prazo_pagamento', 'produto', 'produto_unidade', 'preco', 'estoque', 'cliente', 'cliente_endereco',
  'tabela_escalonada', 'transportadora', 'rota', 'titulo', 'nota',
] as const);

/** Entidades da janela sem envio no Hub nesta versão (RN-INF-14): sem Ações, situação "Ainda não integrado". */
const ENTIDADES_NAO_INTEGRADAS: ReadonlySet<string> = new Set(['tabela_escalonada', 'transportadora', 'rota']);

/** A entidade ainda não tem integração com o Hub (Tabela escalonada, Transportadoras, Rotas). */
export function entidadeAindaNaoIntegrada(entidade: string): boolean {
  return ENTIDADES_NAO_INTEGRADAS.has(entidade);
}

export interface EntradaSituacaoEntidade extends Omit<EntradaSituacaoCadastro, 'aguardandoPrimeiraNota'> {
  entidade: string;
  /** Registros do cadastro na carga (`ResumoCadastroFdv.registros`); ausente = sem carga (0). */
  registros?: number;
}

/**
 * Situação de uma entidade da janela, para a tela de Cadastros e para a entrada (RN-INF-14): "Ainda não integrado" vale antes de
 * tudo (não há o que ligar); Títulos e Notas sem registro viram "Aguardando 1ª nota"; o resto segue `situacaoDoCadastro`.
 */
export function situacaoDaEntidade(e: EntradaSituacaoEntidade): SituacaoCadastro {
  if (entidadeAindaNaoIntegrada(e.entidade)) return 'ainda_nao_integrado';
  const { entidade, registros, ...resto } = e;
  return situacaoDoCadastro({ ...resto, aguardandoPrimeiraNota: aguardaPrimeiraNota(entidade, registros ?? 0) });
}

const MOTIVO_CURTO: Readonly<Record<MotivoEnvioParadoFdv, string>> = {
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
  return motivo != null && Object.prototype.hasOwnProperty.call(MOTIVO_CURTO, motivo) ? MOTIVO_CURTO[motivo as MotivoEnvioParadoFdv] : '';
}

/** Coluna "Lotes" (sai o "· N lotes" da Última carga): o número, ou "—" sem carga. */
export function textoColunaLotes(lotes: number, temCarga: boolean): string {
  return temCarga ? lotes.toLocaleString('pt-BR') : '—';
}
