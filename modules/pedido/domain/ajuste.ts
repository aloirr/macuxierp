import { dividirArredondando } from '@macuxierp/platform-sdk/dinheiro';
import { violacao, type Violacao } from '@macuxierp/platform-sdk/erros';
import { totalItem, valorItem, verificarItens, type ItemValor } from './valores';

/** RN-PED-09/10: cabeçalho de ajuste do pedido. Percentuais em pontos-base, valores em centavos. */
export interface AjusteCabecalho {
  desconto_pct_bp: number;
  acrescimo_pct_bp: number;
  desconto_valor_centavos: number;
  acrescimo_valor_centavos: number;
  ajuste_em: 'pct' | 'valor' | null;
  /** Com sinal; só para o informativo (o % já está no preço base dos itens). */
  financeiro_pct_bp: number;
}

/** Item com o preço já em preço base (`preco_unitario_centavos`) e o preço de tabela de origem (nulo = sem tabela). */
export interface ItemAjuste extends ItemValor {
  preco_tabela_centavos: number | null;
}

export interface ItemRateado {
  sequencia: number;
  liquido_centavos: number;
  desconto_rateado_centavos: number;
  acrescimo_rateado_centavos: number;
  total_centavos: number;
}

export interface TotalPedido {
  subtotal_itens_centavos: number;
  desconto_cabecalho_centavos: number;
  acrescimo_cabecalho_centavos: number;
  /** Só informação; não entra no total. Valor gravado: fonte única de lista, detalhe e evento (RN-PED-10 (1)). */
  financeiro_info_centavos: number;
  total_centavos: number;
  itens: ItemRateado[];
}

const BP = 10_000n;

/** Pontos-base sobre um valor, meio para cima (Manual da NF-e). */
const sobre = (base: number, bp: number): number => Number(dividirArredondando(BigInt(base) * BigInt(bp), BP));

/** RN-PED-10 (1): preço base = arred(preço da tabela × (10 000 + bp) / 10 000), meio para cima; bp com sinal. */
export function precoBase(precoTabelaCentavos: number, financeiroPctBp: number): number {
  return Number(dividirArredondando(BigInt(precoTabelaCentavos) * (BP + BigInt(financeiroPctBp)), BP));
}

/** Desconto e acréscimo do cabeçalho em centavos (% sobre o subtotal, ou o valor informado). */
function valoresCabecalho(a: AjusteCabecalho, subtotal: number): { desconto: number; acrescimo: number } {
  return {
    desconto: a.desconto_valor_centavos > 0 ? a.desconto_valor_centavos : sobre(subtotal, a.desconto_pct_bp),
    acrescimo: a.acrescimo_valor_centavos > 0 ? a.acrescimo_valor_centavos : sobre(subtotal, a.acrescimo_pct_bp),
  };
}

/** RN-PED-09: exclusões do ajuste; lista vazia = válido. `ajuste_em` nulo é derivado do que veio preenchido. */
export function verificarAjuste(a: AjusteCabecalho, subtotalCentavos: number): Violacao[] {
  const v: Violacao[] = [];
  const temPct = a.desconto_pct_bp > 0 || a.acrescimo_pct_bp > 0;
  const temValor = a.desconto_valor_centavos > 0 || a.acrescimo_valor_centavos > 0;
  if (a.desconto_pct_bp > 0 && a.acrescimo_pct_bp > 0) {
    v.push(violacao('RN-PED-09', 'acrescimo_pct_bp', 'Desconto % e acréscimo % não podem ser usados juntos'));
  }
  if (a.desconto_valor_centavos > 0 && a.acrescimo_valor_centavos > 0) {
    v.push(violacao('RN-PED-09', 'acrescimo_valor_centavos', 'Desconto R$ e acréscimo R$ não podem ser usados juntos'));
  } else if (temPct && temValor) {
    const campo = a.desconto_valor_centavos > 0 ? 'desconto_valor_centavos' : 'acrescimo_valor_centavos';
    v.push(violacao('RN-PED-09', campo, 'Valor em R$ e percentual não podem ser usados juntos'));
  }
  if (a.ajuste_em === 'pct' && a.desconto_valor_centavos + a.acrescimo_valor_centavos > 0) {
    v.push(violacao('RN-PED-09', 'ajuste_em', 'ajuste_em "pct" não combina com valor em R$'));
  } else if (a.ajuste_em === 'valor' && a.desconto_pct_bp + a.acrescimo_pct_bp > 0) {
    v.push(violacao('RN-PED-09', 'ajuste_em', 'ajuste_em "valor" não combina com percentual'));
  }
  if (v.length === 0) {
    const { desconto } = valoresCabecalho(a, subtotalCentavos);
    if (desconto > subtotalCentavos) {
      const campo = a.desconto_valor_centavos > 0 ? 'desconto_valor_centavos' : 'desconto_pct_bp';
      v.push(violacao('RN-PED-09', campo, 'O desconto não pode passar do subtotal dos itens'));
    }
  }
  return v;
}

/**
 * Rateio proporcional aos pesos, meio para cima; a diferença de centavo vai para o último item com espaço.
 * `teto` limita cada parte (desconto ≤ líquido do item). Soma = `total` quando o total cabe nos tetos.
 */
export function ratearNosItens(total: number, pesos: readonly number[], teto?: readonly number[]): number[] {
  const soma = pesos.reduce((s, p) => s + p, 0);
  if (total <= 0 || soma <= 0) return pesos.map(() => 0);
  const partes = pesos.map((p, i) => {
    const parte = Number(dividirArredondando(BigInt(total) * BigInt(p), BigInt(soma)));
    return Math.min(parte, teto?.[i] ?? Number.MAX_SAFE_INTEGER);
  });
  let resto = total - partes.reduce((s, p) => s + p, 0);
  for (let i = partes.length - 1; i >= 0 && resto !== 0; i--) {
    const atual = partes[i] as number;
    const cabe = resto > 0 ? (teto?.[i] ?? Number.MAX_SAFE_INTEGER) - atual : atual;
    const mover = resto > 0 ? Math.min(resto, cabe) : -Math.min(-resto, cabe);
    partes[i] = atual + mover;
    resto -= mover;
  }
  return partes;
}

/**
 * RN-PED-10 (2)(3): confere itens (RN-PED-03) e ajuste (RN-PED-09); total = subtotal − desconto + acréscimo,
 * com o ajuste rateado nos itens. O financeiro (1) já está nos preços e só aparece como informação.
 */
export function calcularAjustePedido(
  itens: readonly ItemAjuste[],
  a: AjusteCabecalho,
): { ok: true; total: TotalPedido } | { ok: false; violacoes: Violacao[] } {
  const incoerentes = verificarItens(itens);
  if (incoerentes.length > 0) return { ok: false, violacoes: incoerentes };
  return totalizarAjuste(itens, a);
}

/** Como `calcularAjustePedido`, para quem já rodou `verificarItens` (evita conferir os itens duas vezes). Só falha por RN-PED-09. */
export function totalizarAjuste(
  itens: readonly ItemAjuste[],
  a: AjusteCabecalho,
): { ok: true; total: TotalPedido } | { ok: false; violacoes: Violacao[] } {
  const liquidos = itens.map((i, indice) => totalItem(i.quantidade, i.preco_unitario_centavos, i.desconto_centavos, indice));
  const subtotal = liquidos.reduce((s, x) => s + x, 0);
  const violacoes = verificarAjuste(a, subtotal);
  if (violacoes.length > 0) return { ok: false, violacoes };

  const { desconto, acrescimo } = valoresCabecalho(a, subtotal);
  const descontos = ratearNosItens(desconto, liquidos, liquidos);
  const acrescimos = ratearNosItens(acrescimo, liquidos);
  const rateados = itens.map((i, k): ItemRateado => {
    const d = descontos[k] as number;
    const c = acrescimos[k] as number;
    return {
      sequencia: i.sequencia,
      liquido_centavos: liquidos[k] as number,
      desconto_rateado_centavos: d,
      acrescimo_rateado_centavos: c,
      total_centavos: (liquidos[k] as number) - d + c,
    };
  });
  const financeiro = itens.reduce(
    (s, i) => (i.preco_tabela_centavos === null ? s : s + valorItem(i.quantidade, i.preco_unitario_centavos) - valorItem(i.quantidade, i.preco_tabela_centavos)),
    0,
  );
  return {
    ok: true,
    total: {
      subtotal_itens_centavos: subtotal,
      desconto_cabecalho_centavos: desconto,
      acrescimo_cabecalho_centavos: acrescimo,
      financeiro_info_centavos: financeiro,
      total_centavos: subtotal - desconto + acrescimo,
      itens: rateados,
    },
  };
}

export interface ItemParaEvitarDuploAjuste extends ItemValor {
  readonly total_informado_centavos?: number;
}

/**
 * RN-PED-09/10/11 (2B-00): evita aplicar desconto ou acréscimo de cabeçalho em dobro quando um payload
 * externo/FDV legado já enviou o rateio do cabeçalho embutido em `itens[].desconto_centavos`.
 *
 * Só zera o ajuste de cabeçalho (preservando `financeiro_pct_bp`) quando todas as condições se confirmam:
 * 1. existe ajuste de cabeçalho válido (sem violação RN-PED-09, que continua sendo rejeitada);
 * 2. todos os itens são válidos (RN-PED-03) e possuem algum desconto informado (`somaDescontos > 0`);
 * 3. `totalInformadoCentavos` foi informado e bate exatamente com o subtotal líquido dos itens sem reaplicar o cabeçalho;
 * 4. reaplicar o cabeçalho produziria total divergente de `totalInformadoCentavos`;
 * 5. quando todos os itens trazem `total_informado_centavos`, cada item também bate com `valor - desconto_centavos`.
 *
 * Quando o payload já separa desconto de item e desconto/acréscimo de cabeçalho, o subtotal pré-cabeçalho difere de
 * `totalInformadoCentavos`, então o ajuste de cabeçalho é mantido e aplicado uma única vez.
 */
export function evitarDuploAjusteCabecalho(
  itens: readonly ItemParaEvitarDuploAjuste[],
  a: AjusteCabecalho,
  totalInformadoCentavos: number | null | undefined,
): AjusteCabecalho {
  if (
    totalInformadoCentavos === null ||
    totalInformadoCentavos === undefined ||
    !Number.isSafeInteger(totalInformadoCentavos) ||
    totalInformadoCentavos < 0
  ) {
    return a;
  }
  const temAjusteCabecalho =
    a.desconto_pct_bp > 0 ||
    a.acrescimo_pct_bp > 0 ||
    a.desconto_valor_centavos > 0 ||
    a.acrescimo_valor_centavos > 0;
  if (!temAjusteCabecalho || itens.length === 0) return a;
  if (verificarItens(itens).length > 0) return a;

  const liquidos = itens.map((i, idx) => totalItem(i.quantidade, i.preco_unitario_centavos, i.desconto_centavos, idx));
  const subtotal = liquidos.reduce((s, x) => s + x, 0);
  if (verificarAjuste(a, subtotal).length > 0) return a;

  const somaDescontos = itens.reduce((s, i) => s + i.desconto_centavos, 0);
  if (somaDescontos <= 0) return a;

  const { desconto, acrescimo } = valoresCabecalho(a, subtotal);
  const totalComAjuste = subtotal - desconto + acrescimo;
  if (subtotal !== totalInformadoCentavos || totalComAjuste === totalInformadoCentavos) return a;

  const todosComTotalInformado = itens.every((i) => i.total_informado_centavos !== undefined);
  if (todosComTotalInformado && !itens.every((i, idx) => i.total_informado_centavos === liquidos[idx])) {
    return a;
  }

  return {
    desconto_pct_bp: 0,
    acrescimo_pct_bp: 0,
    desconto_valor_centavos: 0,
    acrescimo_valor_centavos: 0,
    ajuste_em: null,
    financeiro_pct_bp: a.financeiro_pct_bp,
  };
}

