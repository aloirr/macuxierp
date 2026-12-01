import { dividirArredondando } from '@macuxierp/platform-sdk/dinheiro';
import { valorItem } from './valores';

/**
 * RN-PED-10 (resumo da lista, T-0158): os valores que a lista de pedidos mostra por pedido. Funções puras.
 * Vlr. tabela + Financ. R$ − Desc. R$ + Acrésc. R$ = Total, ao centavo.
 */
export interface AgregadosResumo {
  /** Σ valorItem(qtd, preço da tabela puro); item sem preço de tabela entra pelo preço do item (financeiro 0). */
  valor_tabela_centavos: number;
  /** RN-PED-10 (1): o Financeiro R$ GRAVADO no pedido (`totalizarAjuste`); a lista não o recalcula. Com sinal. */
  financeiro_info_centavos: number;
  /** Σ desconto_centavos dos itens. */
  desconto_itens_centavos: number;
  desconto_cabecalho_centavos: number;
  acrescimo_cabecalho_centavos: number;
}

export interface ResumoValores {
  valor_tabela_centavos: number;
  /** Com sinal; só informação (já está nos preços). */
  financeiro_info_centavos: number;
  desconto_centavos: number;
  desconto_pct_bp: number;
  acrescimo_centavos: number;
  acrescimo_pct_bp: number;
  total_centavos: number;
}

const bp = (valor: number, base: number): number => (base <= 0 ? 0 : Number(dividirArredondando(BigInt(valor) * 10_000n, BigInt(base))));

/** RN-PED-10: Desc. % = Desc. R$ ÷ (Vlr. tabela + Financ. R$), em pontos-base, meio para cima; Acrésc. % igual. */
export function resumoDaLista(a: AgregadosResumo): ResumoValores {
  const financeiro = a.financeiro_info_centavos;
  const desconto = a.desconto_itens_centavos + a.desconto_cabecalho_centavos;
  const base = a.valor_tabela_centavos + financeiro;
  return {
    valor_tabela_centavos: a.valor_tabela_centavos,
    financeiro_info_centavos: financeiro,
    desconto_centavos: desconto,
    desconto_pct_bp: bp(desconto, base),
    acrescimo_centavos: a.acrescimo_cabecalho_centavos,
    acrescimo_pct_bp: bp(a.acrescimo_cabecalho_centavos, base),
    total_centavos: base - desconto + a.acrescimo_cabecalho_centavos,
  };
}

export interface ItemResumo {
  quantidade: number;
  preco_unitario_centavos: number;
  preco_tabela_centavos: number | null;
  desconto_centavos: number;
}

/** Os mesmos valores a partir dos itens (visão do pedido e dublê de memória); o Financeiro vem do GRAVADO (RN-PED-10 (1)). */
export function resumoDosItens(itens: readonly ItemResumo[], cab: { desconto_cabecalho_centavos: number; acrescimo_cabecalho_centavos: number; financeiro_info_centavos: number }): ResumoValores {
  return resumoDaLista({
    valor_tabela_centavos: itens.reduce((s, i) => s + valorItem(i.quantidade, i.preco_tabela_centavos ?? i.preco_unitario_centavos), 0),
    financeiro_info_centavos: cab.financeiro_info_centavos,
    desconto_itens_centavos: itens.reduce((s, i) => s + i.desconto_centavos, 0),
    desconto_cabecalho_centavos: cab.desconto_cabecalho_centavos,
    acrescimo_cabecalho_centavos: cab.acrescimo_cabecalho_centavos,
  });
}

/** RN-PED-11: `total_informado − total` quando diferente de 0; nulo quando bate ou não há total informado. */
export const divergenciaDoTotal = (informado: number | null, total: number): number | null => (informado === null || informado === total ? null : informado - total);
