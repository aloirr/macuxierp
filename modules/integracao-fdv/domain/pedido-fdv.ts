/**
 * Tradução do `PedidoParaErp` do Hub (já lido pelo `PedidoParaErpLido`) para a entrada da porta de recebimento do
 * pedido (T-0013 §5.2). Função pura: as chaves do Hub já resolvidas para UUID do ERP pela porta `ResolvedorChaveErp`
 * (ADR 0010, item 2) chegam em `ChavesResolvidas`; chave desconhecida rejeita com `*_inexistente`. RN-PED-01: `pedido_uuid` vira o `external_id` do pedido. Valores em centavos e Qtd4 (inteiros).
 */
import type { PedidoFdvEntrada, ResultadoRecebimentoFdv } from '@macuxierp/pedido/contracts';
import type { EntidadeChaveErp, PedidoParaErpLido } from '../contracts';

export type { PedidoFdvEntrada };
/** Código de recusa da porta de recebimento (contrato do pedido, RD-0241). */
export type CodigoRecusaRecebimento = Extract<ResultadoRecebimentoFdv, { resultado: 'recusado' }>['codigo'];

/** Chave do Hub -> UUID do ERP, por entidade, já resolvidos pela porta. Chave ausente no mapa = desconhecida. */
export interface ChavesResolvidas {
  cliente: ReadonlyMap<string, string>;
  vendedor: ReadonlyMap<string, string>;
  filial: ReadonlyMap<string, string>;
  produto: ReadonlyMap<string, string>;
  prazo_pagamento: ReadonlyMap<string, string>;
  /** Endereço de entrega `origem = erp` achado pela porta; chave não achada fica fora (o retrato segue, sem rejeitar). */
  cliente_endereco: ReadonlyMap<string, string>;
  /** T-0158: tabela de preço do pedido; chave desconhecida fica fora do mapa e a tabela fica nula, sem rejeitar. */
  tabela_preco: ReadonlyMap<string, string>;
  /** `referencia` `filial_padrao`: vale quando o pedido não traz filial (ADR 0040 do FDV). */
  filialPadraoId: string | null;
}

export type CodigoRejeicaoPedido =
  | 'cliente_inexistente'
  | 'vendedor_inexistente'
  | 'filial_inexistente'
  | 'produto_inexistente'
  | 'condicao_inexistente'
  | 'sequencia_repetida'
  | 'quantidade_invalida'
  | 'pedido_fora_do_contrato'
  /** RN-PED-09: desconto e acréscimo que se excluem vieram juntos, ou `ajuste_em` não bate com o preenchido. */
  | 'ajuste_incoerente';

/** Todo código que vira `rejeitado_erp`: recusa da porta, tradução local ou falha interna. */
export type CodigoRejeicao = CodigoRejeicaoPedido | CodigoRecusaRecebimento | 'falha_interna';

type ResultadoTraducao = { ok: true; entrada: PedidoFdvEntrada } | { ok: false; codigo: CodigoRejeicaoPedido };

/** Decimal (número ou texto) para Qtd4, sem float no texto; `null` se não for positivo. */
export function paraQtd4(valor: number | string): number | null {
  const n = typeof valor === 'string' ? Number(valor) : valor;
  if (!Number.isFinite(n)) return null;
  const q = Math.round(n * 10_000);
  return Number.isSafeInteger(q) && q > 0 ? q : null;
}

/** T-0158: percentual decimal do FDV (2,5 = 2,5%) para pontos-base (250), `Math.round(x × 100)`; `null` se não for número finito. */
export function paraBp(valor: number | string): number | null {
  const n = typeof valor === 'string' ? Number(valor) : valor;
  if (!Number.isFinite(n)) return null;
  const bp = Math.round(n * 100);
  return Number.isSafeInteger(bp) ? bp : null;
}

/** Campo de ajuste no topo do pedido e, se ausente, em `pagamento.*`. */
function ajusteDe<K extends 'discount_pct' | 'acrescimo_pct' | 'desconto_valor_cents' | 'acrescimo_valor_cents' | 'ajuste_em' | 'prazo_percentual_ajuste' | 'tabela_external_id' | 'price_table_id'>(
  p: PedidoParaErpLido,
  campo: K,
): NonNullable<PedidoParaErpLido[K]> | null {
  return (p[campo] ?? p.pagamento?.[campo] ?? null) as NonNullable<PedidoParaErpLido[K]> | null;
}

function tabelaDoPedido(p: PedidoParaErpLido): string | null {
  return ajusteDe(p, 'tabela_external_id') ?? ajusteDe(p, 'price_table_id');
}

function opcionalQtd4(valor: number | string | null | undefined): number | null {
  return valor === null || valor === undefined ? null : paraQtd4(valor);
}

/**
 * Endereço de entrega escolhido no cadastro do ERP, com a chave do Hub. Origem ausente vale `erp` (guia do Hub, A-01 da
 * T-0017); o `digitado` não tem chave; `external_id` nulo ou vazio = só os textos.
 */
function chaveDoEnderecoErp(p: PedidoParaErpLido): string | null {
  const e = p.endereco_entrega;
  const origem = e?.origem ?? 'erp';
  return e && origem === 'erp' && typeof e.external_id === 'string' && e.external_id.length > 0 ? e.external_id : null;
}

/** Chaves do pedido que a porta resolve, por entidade, sem repetição (uma consulta por entidade, RN-INF-05). */
export function chavesParaResolver(p: PedidoParaErpLido): Record<EntidadeChaveErp, string[]> {
  return {
    cliente: [p.cliente_external_id],
    vendedor: [p.vendedor_external_id],
    filial: p.filial?.external_id ? [p.filial.external_id] : [],
    produto: [...new Set(p.itens.map((i) => i.produto_external_id))],
    prazo_pagamento: p.pagamento?.prazo_external_id ? [p.pagamento.prazo_external_id] : [],
    cliente_endereco: chaveDoEnderecoErp(p) ? [chaveDoEnderecoErp(p)!] : [],
    tabela_preco: tabelaDoPedido(p) ? [tabelaDoPedido(p)!] : [],
  };
}

/** Frete do Hub (`modalidade` CIF/FOB e retrato da transportadora) no formato do contrato do pedido; modalidade inválida = sem frete. */
function traduzirFrete(frete: Record<string, unknown> | null | undefined): PedidoFdvEntrada['frete'] {
  const modalidade = frete?.modalidade;
  if (modalidade !== 'CIF' && modalidade !== 'FOB') return null;
  const t = frete?.transportadora;
  return { modalidade, transportadora: t && typeof t === 'object' && !Array.isArray(t) ? (t as Record<string, unknown>) : null };
}

type Ajuste = Pick<PedidoFdvEntrada, 'desconto_pct_bp' | 'acrescimo_pct_bp' | 'desconto_valor_centavos' | 'acrescimo_valor_centavos' | 'ajuste_em' | 'financeiro_pct_bp'>;

/** Ajuste do cabeçalho (T-0158, RN-PED-09/10): % decimal vira bp; fora de 0..10 000 (financeiro: -10 000..10 000) = fora do contrato. */
function traduzirAjuste(p: PedidoParaErpLido): { ok: true; ajuste: Ajuste } | { ok: false; codigo: CodigoRejeicaoPedido } {
  const pct = (v: number | string | null): number | 'fora' => {
    if (v === null) return 0;
    const bp = paraBp(v);
    return bp === null || bp < 0 || bp > 10_000 ? 'fora' : bp;
  };
  const descPct = pct(ajusteDe(p, 'discount_pct'));
  const acrPct = pct(ajusteDe(p, 'acrescimo_pct'));
  const fin = ajusteDe(p, 'prazo_percentual_ajuste');
  const finBp = fin === null ? null : paraBp(fin);
  if (descPct === 'fora' || acrPct === 'fora' || (fin !== null && (finBp === null || Math.abs(finBp) > 10_000))) return { ok: false, codigo: 'pedido_fora_do_contrato' };
  const descVal = ajusteDe(p, 'desconto_valor_cents') ?? 0;
  const acrVal = ajusteDe(p, 'acrescimo_valor_cents') ?? 0;
  const em = ajusteDe(p, 'ajuste_em');
  // RN-PED-09: % se excluem; R$ se excluem entre si e com qualquer %; `ajuste_em` tem de bater com o preenchido.
  const temPct = descPct > 0 || acrPct > 0;
  const temVal = descVal > 0 || acrVal > 0;
  if ((descPct > 0 && acrPct > 0) || (descVal > 0 && acrVal > 0) || (temPct && temVal) || (em === 'pct' && temVal) || (em === 'valor' && temPct)) {
    return { ok: false, codigo: 'ajuste_incoerente' };
  }
  return {
    ok: true,
    ajuste: {
      desconto_pct_bp: descPct,
      acrescimo_pct_bp: acrPct,
      desconto_valor_centavos: descVal,
      acrescimo_valor_centavos: acrVal,
      ajuste_em: em,
      financeiro_pct_bp: finBp,
    },
  };
}

export function traduzirPedido(p: PedidoParaErpLido, chaves: ChavesResolvidas): ResultadoTraducao {
  const cliente = chaves.cliente.get(p.cliente_external_id);
  if (!cliente) return { ok: false, codigo: 'cliente_inexistente' };
  const vendedor = chaves.vendedor.get(p.vendedor_external_id);
  if (!vendedor) return { ok: false, codigo: 'vendedor_inexistente' };
  const filialChave = p.filial?.external_id;
  const filial = filialChave ? chaves.filial.get(filialChave) : chaves.filialPadraoId;
  if (!filial) return { ok: false, codigo: 'filial_inexistente' };

  const vistas = new Set<number>();
  const itens: PedidoFdvEntrada['itens'] = [];
  for (const i of p.itens) {
    if (vistas.has(i.sequencia)) return { ok: false, codigo: 'sequencia_repetida' };
    vistas.add(i.sequencia);
    const produto = chaves.produto.get(i.produto_external_id);
    if (!produto) return { ok: false, codigo: 'produto_inexistente' };
    const quantidade = paraQtd4(i.quantidade);
    if (quantidade === null) return { ok: false, codigo: 'quantidade_invalida' };
    itens.push({
      sequencia: i.sequencia,
      produto_id: produto,
      quantidade,
      unidade_venda: i.unidade ?? null,
      fator_venda: opcionalQtd4(i.fator),
      quantidade_venda: opcionalQtd4(i.quantidade_venda),
      preco_unitario_centavos: i.preco_unitario_cents,
      desconto_centavos: i.desconto_cents ?? 0,
      total_informado_centavos: i.total_cents,
      aplicacao: i.aplicacao ?? null,
    });
  }

  const ajuste = traduzirAjuste(p);
  if (!ajuste.ok) return ajuste;
  // Tabela desconhecida: nula, sem rejeitar (o preço vem do item).
  const tabelaChave = tabelaDoPedido(p);
  const tabelaId = tabelaChave ? (chaves.tabela_preco.get(tabelaChave) ?? null) : null;

  // Sem prazo no pedido: `null`, e a porta `RecebedorPedidoFdv` recusa com `condicao_ausente`. Nunca procura por código.
  const prazoChave = p.pagamento?.prazo_external_id;
  let condicao: string | null = null;
  if (prazoChave) {
    condicao = chaves.prazo_pagamento.get(prazoChave) ?? null;
    if (!condicao) return { ok: false, codigo: 'condicao_inexistente' };
  }

  // Endereço não achado: `endereco_id` null, retrato mantido, sem rejeitar (T-0013 §5.2).
  const chaveEndereco = chaveDoEnderecoErp(p);
  const enderecoId = chaveEndereco ? (chaves.cliente_endereco.get(chaveEndereco) ?? null) : null;

  return {
    ok: true,
    entrada: {
      pedido_uuid: p.pedido_uuid,
      cliente_id: cliente,
      vendedor_id: vendedor,
      filial_id: filial,
      condicao_pagamento_id: condicao,
      emitido_em: new Date(p.criado_em).toISOString(),
      aprovado_origem_em: p.aprovado_em ? new Date(p.aprovado_em).toISOString() : null,
      observacao: p.observacao ?? null,
      frete: traduzirFrete(p.frete),
      endereco_entrega: p.endereco_entrega ? { endereco_id: enderecoId, retrato: p.endereco_entrega } : null,
      // RN-PED-11: o total do FDV só confere (sem frete); divergência nunca rejeita. O valor do frete do FDV é ignorado.
      total_informado_centavos: p.total_cents,
      itens,
      tabela_preco_id: tabelaId,
      ...ajuste.ajuste,
    },
  };
}
