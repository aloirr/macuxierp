/**
 * Aba Integração do /config (T-0056, ADR 0013), parte pura: linhas dos cadastros, lista de habilitados depois de ligar ou
 * desligar e os textos de confirmação. Nada aqui toca a chave do conector (ela nem chega à tela depois de salva).
 */
import { ROTULO_AMBIENTE, ROTULO_ENTIDADE } from '@macuxierp/integracao-fdv/web';
import type { AcaoMenu, MenuAcoesProps } from '@macuxierp/ui';
import { CADASTROS_CARGA_PORTAL, ConfigurarIntegracaoPlataformaEntrada, ENTIDADES_ENVIO_FDV, LIMITE_REGISTROS_LOTE_FDV, MOTIVOS_PAUSA_FDV, type CredencialSaidaFdv, type EntidadeEnvioFdv, type IntegracaoFdvPlataforma } from '@macuxierp/platform-sdk';
import { acaoNoPortal } from '../integracao-fdv-textos';
import { linhaBaseFdv, type LinhaBaseFdv } from '../integracao-fdv';

/** Valor inicial do campo "Registros por lote" quando a empresa ainda não tem configuração: o teto do SDK (ADR 0013, §10). */
export const LIMITE_INICIAL_FDV = LIMITE_REGISTROS_LOTE_FDV;

/** Valida o texto do campo com o mesmo schema do SDK. Pura: devolve o número ou a mensagem do campo. */
export function validarLimiteLote(texto: string): { ok: true; valor: number } | { ok: false; erro: string } {
  const t = texto.trim();
  const r = ConfigurarIntegracaoPlataformaEntrada.shape.limite_registros_lote.safeParse(/^\d+$/.test(t) ? Number(t) : Number.NaN);
  return r.success ? { ok: true, valor: r.data } : { ok: false, erro: `Informe um número de 1 a ${LIMITE_REGISTROS_LOTE_FDV.toLocaleString('pt-BR')}.` };
}

export interface LinhaCadastroFdv extends LinhaBaseFdv {
  /** O conector parou este cadastro (pausa): "Tentar de novo" faz sentido. */
  pausada: boolean;
  /** Há lote em voo: o Reprocessar fica visível e desligado com "Enviando…" (T-0086). */
  loteEmVoo: boolean;
}

export function linhasCadastrosParaCredencial(d: IntegracaoFdvPlataforma, cred: CredencialSaidaFdv | null, fuso: string): LinhaCadastroFdv[] {
  const habilitadas = cred ? new Set(cred.entidades_habilitadas) : null;
  return d.cadastros.map((c) => {
    const entrada = habilitadas ? { ...c, ligada: habilitadas.has(c.entidade) } : c;
    return {
      ...linhaBaseFdv(entrada, fuso, acaoNoPortal),
      rotulo: ROTULO_ENTIDADE[c.entidade],
      pausada: c.falha !== null && (MOTIVOS_PAUSA_FDV as readonly string[]).includes(c.falha.motivo),
      loteEmVoo: c.lote_em_voo,
    };
  });
}

export function linhasCadastros(d: IntegracaoFdvPlataforma, fuso: string): LinhaCadastroFdv[] {
  return linhasCadastrosParaCredencial(d, null, fuso);
}

/** Lista de habilitados depois de ligar ou desligar um cadastro, sempre na ordem de carga (RN-INF-02). */
export function habilitadasApos(atual: readonly string[], entidade: EntidadeEnvioFdv, ligar: boolean): EntidadeEnvioFdv[] {
  const s = new Set(atual);
  if (ligar) s.add(entidade);
  else s.delete(entidade);
  return ENTIDADES_ENVIO_FDV.filter((e) => s.has(e));
}

export const AMBIENTES_FDV = Object.entries(ROTULO_AMBIENTE) as [string, string][];

export const avisoLigar = (ligar: boolean) => (ligar ? 'O conector passa a enviar este cadastro.' : 'O conector para de enviar este cadastro.');
/** Aviso do diálogo "Reenviar tudo ao FDV" (T-0137): o reenvio é total, sem contagem de registros (a API e o SDK não mudam). */
export const avisoCarga = 'Pode demorar e inativar cadastros no FDV.';
/** Botão do diálogo de reenvio (RD-2443): o título já diz o que e para onde; o item de menu segue "Reenviar tudo ao FDV". */
export const ROTULO_CONFIRMAR_REENVIO = 'Reenviar';
/** Item do menu Ações da linha e título da janela do histórico de envios do cadastro (T-0145a). */
export const ROTULO_VISUALIZAR_LOG = 'Visualizar log';
export const ROTULO_REENVIAR_TUDO = 'Reenviar tudo ao FDV';

/** Cadastro (chave da aba Dados) -> entidades do conector que o "Reenviar tudo ao FDV" reenvia (condição de pagamento junta forma e prazo; cliente absorve o endereço). */
export const ENTIDADES_DA_CARGA: Record<string, readonly EntidadeEnvioFdv[]> = {
  condicao_pagamento: ['forma_pagamento', 'prazo_pagamento'],
  cliente: ['cliente', 'cliente_endereco'],
};
export const entidadesDaCarga = (cadastro: string): readonly EntidadeEnvioFdv[] =>
  ENTIDADES_DA_CARGA[cadastro] ?? [cadastro as EntidadeEnvioFdv];

/** Cadastro a que uma entidade da linha pertence (cliente_endereco -> cliente; forma e prazo -> condição de pagamento). */
export const cadastroDaEntidade = (entidade: EntidadeEnvioFdv): string =>
  Object.entries(ENTIDADES_DA_CARGA).find(([, es]) => es.includes(entidade))?.[0] ?? entidade;
/** Nome do cadastro no diálogo, sem "(opcional)": "Produtos", "Clientes", "Condições de pagamento", "Árvore do catálogo". */
export const nomeDoCadastroDaCarga = (cadastro: string): string =>
  CADASTROS_CARGA_PORTAL.find((c) => c.cadastro === cadastro)?.nome ?? (cadastro === 'catalogo_no' ? 'Árvore do catálogo' : cadastro);

/** Artigo de cada cadastro no título do reenvio, explícito (concordância: "todas as Filiais", "todos os Produtos", "a Árvore do catálogo", "todo o Estoque"). */
const ARTIGO_REENVIO: Readonly<Record<string, string>> = {
  filial: 'todas as', vendedor: 'todos os', catalogo_no: 'a', condicao_pagamento: 'todas as', produto: 'todos os', produto_unidade: 'todas as',
  preco: 'todas as', estoque: 'todo o', cliente: 'todos os',
};
/** "Reenviar todos os Produtos ao FDV?": o nome do cadastro, sem contagem. */
export const tituloReenviarTudo = (cadastro: string): string => `Reenviar ${ARTIGO_REENVIO[cadastro] ?? 'todos os'} ${nomeDoCadastroDaCarga(cadastro)} ao FDV?`;

/** Texto do botão de uma operação de envio (Reprocessar, Reenviar tudo): "Enviando…" enquanto há lote em voo. */
export const rotuloComLote = (loteEmVoo: boolean, rotulo: string): string => (loteEmVoo ? 'Enviando…' : rotulo);

/** Item do botão "Ações" (T-0099) antes de ganhar o clique: a tela liga cada `chave` à sua ação. */
export type ItemAcaoLinha = Omit<AcaoMenu, 'aoAcionar'>;
export interface AcoesDaLinha {
  principal: ItemAcaoLinha;
  menu: ItemAcaoLinha[];
}

/**
 * Liga cada `chave` da linha ao clique em `fazer` e devolve as props do `MenuAcoes`. Um botão só por linha (regra 12): a principal
 * (Importar, Log, Reprocessar) vai para dentro do "Ações ▾", como primeiro item; o perigo continua por último.
 */
export function menuDaLinha(a: AcoesDaLinha, fazer: Readonly<Record<string, () => void>>): Pick<MenuAcoesProps, 'acoes'> {
  return { acoes: [a.principal, ...a.menu].map((x) => ({ ...x, aoAcionar: fazer[x.chave]! })) };
}

/**
 * Ações da linha dos cadastros recebidos (sistema do cliente -> ERP), no padrão da T-0145a (T-0161): "Visualizar log" é o primeiro item;
 * Importar e Modelo em seguida. O reenvio ao FDV é da outra tela (T-0137).
 */
export function acoesDaCarga(): AcoesDaLinha {
  return {
    principal: { chave: 'log', rotulo: ROTULO_VISUALIZAR_LOG },
    menu: [{ chave: 'importar', rotulo: 'Importar' }, { chave: 'modelo', rotulo: 'Modelo' }],
  };
}
