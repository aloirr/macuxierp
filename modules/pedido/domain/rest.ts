/**
 * Regras puras do recurso REST `/v1/pedidos` (T-0168 Fase 3A, ADR 0027 §§2.2, 3, 4; RN-PED-01..11, RN-INF-18..20).
 * Sem I/O, sem banco e sem módulos do Node.
 */
import { dividirArredondando } from '@macuxierp/platform-sdk/dinheiro';
import {
  EnderecoEntrega,
  MotivoCancelamento,
  MotivoRecusa,
  type Frete,
  type MotivoCodigo,
  type OrigemPedido,
  type PedidoRestCriarEntrada,
  type PosicaoOperacionalPedido,
  type StatusPedido,
} from '../contracts';
import { evitarDuploAjusteCabecalho } from './ajuste';
import { possiveis, TERMINAIS, validarTransicao } from './transicao';

/**
 * T-0220: deriva a posição operacional padrão do pedido a partir do `status` canônico quando
 * não há retorno explícito. Cancelamento e recusa encerram a operação, mesmo se a última etapa gravada for anterior.
 */
export function derivarPosicaoOperacional(
  status: StatusPedido,
  gravada?: PosicaoOperacionalPedido | null,
): PosicaoOperacionalPedido {
  if (status === 'cancelado' || status === 'recusado') return 'cancelado';
  if (gravada !== undefined && gravada !== null) return gravada;
  switch (status) {
    case 'recebido':
    case 'em_analise':
      return 'pendente';
    case 'aprovado':
      return 'liberado';
    case 'faturado_parcial':
      return 'faturado_parcial';
    case 'faturado':
      return 'faturado';
  }
}

/**
 * T-0220 (RN-PED-02): decide se o retorno operacional (`POST /v1/pedidos/:id/retorno`) pode ser gravado.
 * Pedidos inativados logicamente (`deleted_at IS NOT NULL`) não aceitam atualização operacional.
 */
export function decidirRetornoOperacionalPedido(entrada: {
  readonly deletado: boolean;
  readonly statusAtual?: StatusPedido;
}): { readonly ok: true } | { readonly ok: false; readonly rn: 'RN-PED-02'; readonly possiveis: readonly StatusPedido[]; readonly mensagem: string } {
  if (entrada.deletado) {
    return {
      ok: false,
      rn: 'RN-PED-02',
      possiveis: [],
      mensagem: 'Pedido inativado não pode receber atualização de retorno operacional',
    };
  }
  if (entrada.statusAtual === 'cancelado' || entrada.statusAtual === 'recusado') {
    return {
      ok: false,
      rn: 'RN-PED-02',
      possiveis: [],
      mensagem: `Pedido em status terminal (${entrada.statusAtual}) não pode receber atualização de retorno operacional`,
    };
  }
  return { ok: true };
}

export type StatusFaturamentoRest = 'nao_faturado' | 'faturado_parcial' | 'faturado';

export interface RetornoFaturamentoRest {
  readonly status: StatusFaturamentoRest;
  readonly valor_faturado_centavos: number;
  readonly valor_faturado_cents: number;
  readonly saldo_a_faturar_centavos: number;
  readonly saldo_a_faturar_cents: number;
  /** Percentual faturado em pontos-base (0 a 10 000 = 100,00%), arredondamento NF-e (meio para cima). */
  readonly percentual_faturado_bp: number;
}

const BP = 10_000n;

/**
 * Calcula o retorno de faturamento do pedido em centavos e pontos-base (RN-CORE-03 / RN-INF-20).
 * `saldo_a_faturar_centavos` nunca fica negativo; `percentual_faturado_bp` fica em 0..10_000.
 */
export function calcularRetornoFaturamento(totalCentavos: number, valorFaturadoCentavos: number): RetornoFaturamentoRest {
  const total = Math.max(0, Math.trunc(totalCentavos));
  const faturado = Math.max(0, Math.min(total, Math.trunc(valorFaturadoCentavos)));
  const saldo = Math.max(0, total - faturado);
  const status: StatusFaturamentoRest =
    faturado <= 0 ? 'nao_faturado' : faturado >= total && total > 0 ? 'faturado' : 'faturado_parcial';
  const percentual = total === 0 ? 0 : Number(dividirArredondando(BigInt(faturado) * BP, BigInt(total)));
  return {
    status,
    valor_faturado_centavos: faturado,
    valor_faturado_cents: faturado,
    saldo_a_faturar_centavos: saldo,
    saldo_a_faturar_cents: saldo,
    percentual_faturado_bp: Math.min(10_000, Math.max(0, percentual)),
  };
}

export type AcaoStatusPatchRest = 'nenhuma' | 'aprovar' | 'recusar' | 'cancelar';

export type ResultadoDecisaoPatchRest =
  | { readonly ok: true; readonly acaoStatus: AcaoStatusPatchRest; readonly atualizarObservacao: boolean }
  | { readonly ok: false; readonly rn: 'RN-PED-02'; readonly possiveis: readonly StatusPedido[]; readonly mensagem: string };

/**
 * RN-PED-02: decide se o `PATCH /v1/pedidos/:id` pode ser executado.
 * - Pedido inativado (`deleted_at`) ou em status terminal (`faturado`, `cancelado`, `recusado`) nunca pode ser alterado;
 * - Transição para `faturado` ou `faturado_parcial` é exclusiva do faturamento (NF-e autorizada), nunca via PATCH;
 * - Observação só pode ser alterada em `em_analise` ou `aprovado` (nunca em `faturado_parcial` nem terminais).
 */
export function decidirPatchPedidoRest(entrada: {
  readonly statusAtual: StatusPedido;
  readonly deletado: boolean;
  readonly statusDesejado?: StatusPedido;
  readonly temObservacao: boolean;
}): ResultadoDecisaoPatchRest {
  if (entrada.deletado) {
    return { ok: false, rn: 'RN-PED-02', possiveis: [], mensagem: 'Pedido inativado não pode ser alterado' };
  }
  if (TERMINAIS.includes(entrada.statusAtual)) {
    return {
      ok: false,
      rn: 'RN-PED-02',
      possiveis: [],
      mensagem: `Pedido em status final (${entrada.statusAtual}) não pode ser alterado`,
    };
  }
  if (entrada.temObservacao && entrada.statusAtual === 'faturado_parcial') {
    return {
      ok: false,
      rn: 'RN-PED-02',
      possiveis: possiveis(entrada.statusAtual),
      mensagem: 'Não é permitido alterar observação de pedido parcialmente faturado',
    };
  }

  let acaoStatus: AcaoStatusPatchRest = 'nenhuma';
  if (entrada.statusDesejado !== undefined && entrada.statusDesejado !== entrada.statusAtual) {
    if (entrada.statusDesejado === 'faturado' || entrada.statusDesejado === 'faturado_parcial') {
      return {
        ok: false,
        rn: 'RN-PED-02',
        possiveis: possiveis(entrada.statusAtual).filter((s) => s !== 'faturado' && s !== 'faturado_parcial'),
        mensagem: 'Status de faturamento só pode ser aplicado pela emissão de nota fiscal',
      };
    }
    const transicao = validarTransicao(entrada.statusAtual, entrada.statusDesejado);
    if (!transicao.ok) {
      return { ok: false, rn: 'RN-PED-02', possiveis: transicao.possiveis, mensagem: transicao.mensagem };
    }
    if (entrada.statusDesejado === 'aprovado') acaoStatus = 'aprovar';
    else if (entrada.statusDesejado === 'recusado') acaoStatus = 'recusar';
    else if (entrada.statusDesejado === 'cancelado') acaoStatus = 'cancelar';
    else {
      return {
        ok: false,
        rn: 'RN-PED-02',
        possiveis: possiveis(entrada.statusAtual),
        mensagem: `Transição para ${entrada.statusDesejado} não é permitida via PATCH`,
      };
    }
  }

  return { ok: true, acaoStatus, atualizarObservacao: entrada.temObservacao };
}

export type AcaoInativacaoPedido = 'ja_inativado' | 'cancelar_e_inativar' | 'recusar_e_inativar' | 'apenas_inativar';

export type ResultadoInativacaoPedido =
  | { readonly ok: true; readonly acao: AcaoInativacaoPedido }
  | { readonly ok: false; readonly rn: 'RN-PED-02'; readonly possiveis: readonly StatusPedido[]; readonly mensagem: string };

/**
 * RN-PED-02 + RN-INF-18: decide o comportamento do `DELETE /v1/pedidos/:id` (exclusão lógica sem apagar fisicamente).
 * - Pedido já inativado (`deleted_at IS NOT NULL`) é idempotente (`ja_inativado`);
 * - Pedido com faturamento fiscal (`faturado`, `faturado_parcial` ou `valorFaturadoCentavos > 0`) nunca pode ser inativado (`422 RN-PED-02`);
 * - Pedido `aprovado` sem faturamento cancela seguindo RN-PED-02 e marca `deleted_at`;
 * - Pedido `em_analise` recusa seguindo RN-PED-02 e marca `deleted_at`;
 * - Pedido já `cancelado` ou `recusado` sem faturamento apenas marca `deleted_at`.
 */
export function decidirInativacaoLogicaPedido(entrada: {
  readonly statusAtual: StatusPedido;
  readonly deletado: boolean;
  readonly valorFaturadoCentavos: number;
}): ResultadoInativacaoPedido {
  if (entrada.deletado) return { ok: true, acao: 'ja_inativado' };
  if (
    entrada.statusAtual === 'faturado'
    || entrada.statusAtual === 'faturado_parcial'
    || entrada.valorFaturadoCentavos > 0
  ) {
    return {
      ok: false,
      rn: 'RN-PED-02',
      possiveis: [],
      mensagem: 'Pedido com faturamento fiscal não pode ser inativado',
    };
  }
  if (entrada.statusAtual === 'aprovado') {
    return { ok: true, acao: 'cancelar_e_inativar' };
  }
  if (entrada.statusAtual === 'em_analise') {
    return { ok: true, acao: 'recusar_e_inativar' };
  }
  if (entrada.statusAtual === 'cancelado' || entrada.statusAtual === 'recusado') {
    return { ok: true, acao: 'apenas_inativar' };
  }
  return {
    ok: false,
    rn: 'RN-PED-02',
    possiveis: possiveis(entrada.statusAtual),
    mensagem: `Pedido em status ${entrada.statusAtual} não pode ser inativado`,
  };
}

export type ResultadoMotivoRest<T extends string> =
  | { readonly ok: true; readonly motivo_codigo: T; readonly motivo_texto: string | null }
  | { readonly ok: false; readonly campo: string; readonly mensagem: string };

interface EntradaMotivoRest {
  readonly motivo?: string;
  readonly motivo_codigo?: MotivoCodigo;
  readonly motivo_texto?: string | null;
}

function normalizarMotivoRest<T extends string>(
  entrada: EntradaMotivoRest,
  schema: { safeParse(v: unknown): { readonly success: true; readonly data: T } | { readonly success: false } },
  tipo: 'cancelamento' | 'recusa',
): ResultadoMotivoRest<T> {
  if (entrada.motivo_codigo !== undefined) {
    const parsed = schema.safeParse(entrada.motivo_codigo);
    if (!parsed.success) {
      return { ok: false, campo: 'motivo_codigo', mensagem: `Código de motivo inválido para ${tipo}` };
    }
    const texto = (entrada.motivo_texto ?? entrada.motivo ?? null)?.trim() || null;
    if (parsed.data === 'outro' && !texto) {
      return { ok: false, campo: 'motivo_texto', mensagem: "motivo_texto é obrigatório quando o motivo é 'outro'" };
    }
    return { ok: true, motivo_codigo: parsed.data, motivo_texto: parsed.data === 'outro' ? texto : null };
  }
  const livre = entrada.motivo?.trim();
  if (livre && livre.length >= 3) {
    return { ok: true, motivo_codigo: 'outro' as T, motivo_texto: livre.slice(0, 300) };
  }
  return { ok: false, campo: 'motivo', mensagem: `Informe motivo (mínimo 3 caracteres) ou motivo_codigo de ${tipo}` };
}

/**
 * Normaliza o motivo vindo da API REST: aceita `{ motivo_codigo, motivo_texto? }` (catálogo oficial)
 * ou `{ motivo }` (texto livre, mapeado para `motivo_codigo: 'outro'`).
 */
export function normalizarMotivoCancelamentoRest(entrada: EntradaMotivoRest): ResultadoMotivoRest<MotivoCancelamento> {
  return normalizarMotivoRest(entrada, MotivoCancelamento, 'cancelamento');
}

/** Normaliza o motivo de recusa vindo do `PATCH /v1/pedidos/:id` (`status: 'recusado'`). */
export function normalizarMotivoRecusaRest(entrada: EntradaMotivoRest): ResultadoMotivoRest<MotivoRecusa> {
  return normalizarMotivoRest(entrada, MotivoRecusa, 'recusa');
}

export type EntidadeChavePedidoRest =
  | 'cliente'
  | 'vendedor'
  | 'filial'
  | 'produto'
  | 'prazo_pagamento'
  | 'cliente_endereco'
  | 'tabela_preco';

export interface ChavesResolvidasPedidoRest {
  readonly cliente: ReadonlyMap<string, string>;
  readonly vendedor: ReadonlyMap<string, string>;
  readonly filial: ReadonlyMap<string, string>;
  readonly produto: ReadonlyMap<string, string>;
  readonly prazo_pagamento: ReadonlyMap<string, string>;
  readonly cliente_endereco: ReadonlyMap<string, string>;
  readonly tabela_preco: ReadonlyMap<string, string>;
  readonly filialPadraoId: string | null;
}

export type CodigoErroResolucaoPedidoRest =
  | 'cliente_inexistente'
  | 'filial_inexistente'
  | 'vendedor_inexistente'
  | 'produto_inexistente'
  | 'condicao_inexistente'
  | 'quantidade_invalida'
  | 'ajuste_invalido';

export interface ItemPedidoRestResolvido {
  readonly sequencia?: number;
  readonly produto_id: string;
  readonly quantidade: number;
  readonly unidade_venda: string | null;
  readonly fator_venda: number | null;
  readonly quantidade_venda: number | null;
  readonly preco_unitario_centavos: number | null;
  readonly desconto_centavos: number;
  readonly total_informado_centavos?: number;
  readonly aplicacao: string | null;
}

export interface PedidoRestResolvido {
  readonly origem?: OrigemPedido;
  readonly external_id?: string | null;
  readonly pedido_uuid?: string;
  readonly filial_id: string;
  readonly cliente_id: string;
  readonly vendedor_id: string | null;
  readonly condicao_pagamento_id: string | null;
  readonly endereco_entrega_id: string | null;
  readonly endereco_entrega: EnderecoEntrega | null;
  readonly frete: Frete | null;
  readonly frete_modalidade: Frete['modalidade'] | null;
  readonly tabela_preco_id: string | null;
  readonly financeiro_pct_bp?: number | null;
  readonly emitido_em?: string;
  readonly aprovado_origem_em: string | null;
  readonly observacao: string | null;
  readonly total_informado_centavos?: number;
  readonly desconto_pct_bp: number;
  readonly acrescimo_pct_bp: number;
  readonly desconto_valor_centavos: number;
  readonly acrescimo_valor_centavos: number;
  readonly ajuste_em: 'pct' | 'valor' | null;
  readonly itens: readonly ItemPedidoRestResolvido[];
}

export type ResultadoResolucaoPedidoRest =
  | { readonly ok: true; readonly pedido: PedidoRestResolvido }
  | { readonly ok: false; readonly codigo: CodigoErroResolucaoPedidoRest; readonly mensagem: string };

/** Converte quantidade decimal humana (ex.: `2`, `1.5`) para Qtd4 inteiro positivo (`20000`, `15000`); `null` se inválida. */
export function paraQtd4Rest(valor: number | string): number | null {
  const n = typeof valor === 'string' ? Number(valor.trim()) : valor;
  if (!Number.isFinite(n)) return null;
  const q = Math.round(n * 10_000);
  return Number.isSafeInteger(q) && q > 0 ? q : null;
}

/**
 * Converte percentual decimal (ex.: `2.5` = 2,5%) para pontos-base (`250`) sem erro de ponto flutuante,
 * com arredondamento meio para cima (RN-CORE-03 / Manual da NF-e).
 */
export function paraBpRest(valor: number | string): number | null {
  let t: string;
  if (typeof valor === 'number') {
    if (!Number.isFinite(valor)) return null;
    t = String(valor);
    if (/e/i.test(t)) {
      if (Math.abs(valor) >= 1) return null;
      t = valor.toFixed(12);
    }
  } else {
    t = valor.trim();
  }
  const m = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(t);
  if (!m || (m[2] === '' && !m[3])) return null;
  const frac = m[3] ?? '';
  const inteiro = BigInt(`${m[2] || '0'}${frac.slice(0, 2).padEnd(2, '0')}`);
  const bp = inteiro + (frac.length > 2 && frac.charCodeAt(2) >= 53 ? 1n : 0n);
  if (bp > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  const n = Number(bp);
  return m[1] === '-' && n !== 0 ? -n : n;
}

function chaveFilialEntrada(corpo: PedidoRestCriarEntrada): string | null {
  return corpo.filial_external_id ?? corpo.filial?.external_id ?? null;
}

function chaveCondicaoEntrada(corpo: PedidoRestCriarEntrada): string | null {
  return corpo.condicao_pagamento_external_id ?? corpo.pagamento?.prazo_external_id ?? corpo.condicao_pagamento_erp ?? null;
}

function chaveTabelaEntrada(corpo: PedidoRestCriarEntrada): string | null {
  return (
    corpo.tabela_preco_external_id
    ?? corpo.tabela_external_id
    ?? corpo.price_table_id
    ?? corpo.pagamento?.tabela_external_id
    ?? corpo.pagamento?.price_table_id
    ?? null
  );
}

function ehEnderecoEstruturado(end: Record<string, unknown>): boolean {
  return Object.hasOwn(end, 'endereco_id') || Object.hasOwn(end, 'retrato');
}

function chaveEnderecoEntrada(corpo: PedidoRestCriarEntrada): string | null {
  const end = corpo.endereco_entrega;
  if (!end || typeof end !== 'object' || ehEnderecoEstruturado(end as Record<string, unknown>)) return null;
  const plano = end as Record<string, unknown>;
  const origem = typeof plano.origem === 'string' ? plano.origem : 'erp';
  return origem === 'erp' && typeof plano.external_id === 'string' && plano.external_id.trim().length > 0
    ? plano.external_id.trim()
    : null;
}

/**
 * Extrai, sem repetição e por entidade, todas as chaves externas que precisam ser traduzidas em UUIDs
 * do ERP antes da validação/gravação do `POST /v1/pedidos` (RN-PED-01 / RN-INF-20).
 */
export function extrairChavesExternasPedidoRest(
  corpo: PedidoRestCriarEntrada,
): Record<EntidadeChavePedidoRest, string[]> {
  const filial = !corpo.filial_id ? chaveFilialEntrada(corpo) : null;
  const condicao = !corpo.condicao_pagamento_id ? chaveCondicaoEntrada(corpo) : null;
  const tabela = !corpo.tabela_preco_id ? chaveTabelaEntrada(corpo) : null;
  const endereco = !corpo.endereco_entrega_id ? chaveEnderecoEntrada(corpo) : null;

  return {
    cliente: !corpo.cliente_id && corpo.cliente_external_id ? [corpo.cliente_external_id] : [],
    vendedor: !corpo.vendedor_id && corpo.vendedor_external_id ? [corpo.vendedor_external_id] : [],
    filial: filial ? [filial] : [],
    produto: [
      ...new Set(
        corpo.itens
          .filter((i) => !i.produto_id && typeof i.produto_external_id === 'string')
          .map((i) => i.produto_external_id as string),
      ),
    ],
    prazo_pagamento: condicao ? [condicao] : [],
    cliente_endereco: endereco ? [endereco] : [],
    tabela_preco: tabela ? [tabela] : [],
  };
}

/**
 * Resolve `*_external_id` e normaliza o payload do Consumidor ERP REST (FDV) para o formato canônico
 * interno com UUIDs, Qtd4 e centavos inteiros (RN-PED-01, RN-INF-20).
 */
export function resolverCorpoPedidoRest(
  corpo: PedidoRestCriarEntrada,
  chaves: ChavesResolvidasPedidoRest,
): ResultadoResolucaoPedidoRest {
  const clienteId = corpo.cliente_id ?? (corpo.cliente_external_id ? chaves.cliente.get(corpo.cliente_external_id) : undefined);
  if (!clienteId) {
    return { ok: false, codigo: 'cliente_inexistente', mensagem: 'Cliente informado em cliente_external_id não encontrado no ERP' };
  }

  const filialChave = chaveFilialEntrada(corpo);
  const filialId = corpo.filial_id ?? (filialChave ? chaves.filial.get(filialChave) : chaves.filialPadraoId ?? undefined);
  if (!filialId) {
    return {
      ok: false,
      codigo: 'filial_inexistente',
      mensagem: filialChave
        ? 'Filial informada em filial_external_id não encontrada no ERP'
        : 'Nenhuma filial padrão configurada no ERP para receber o pedido',
    };
  }

  let vendedorId = corpo.vendedor_id;
  if (!vendedorId && corpo.vendedor_external_id) {
    const achado = chaves.vendedor.get(corpo.vendedor_external_id);
    if (!achado) {
      return { ok: false, codigo: 'vendedor_inexistente', mensagem: 'Vendedor informado em vendedor_external_id não encontrado no ERP' };
    }
    vendedorId = achado;
  }

  let condicaoId = corpo.condicao_pagamento_id;
  const condicaoChave = chaveCondicaoEntrada(corpo);
  if (!condicaoId && condicaoChave) {
    const achada = chaves.prazo_pagamento.get(condicaoChave);
    if (!achada) {
      return {
        ok: false,
        codigo: 'condicao_inexistente',
        mensagem: 'Condição de pagamento informada não encontrada no ERP',
      };
    }
    condicaoId = achada;
  }

  let tabelaId = corpo.tabela_preco_id;
  const tabelaChave = chaveTabelaEntrada(corpo);
  if (!tabelaId && tabelaChave) {
    tabelaId = chaves.tabela_preco.get(tabelaChave) ?? null;
  }

  let descontoPctBp = corpo.desconto_pct_bp;
  const descontoPctBruto = corpo.desconto_pct ?? corpo.discount_pct;
  if (descontoPctBp === 0 && descontoPctBruto !== null && descontoPctBruto !== undefined) {
    const bp = paraBpRest(descontoPctBruto);
    if (bp === null || bp < 0 || bp > 10_000) {
      return { ok: false, codigo: 'ajuste_invalido', mensagem: 'desconto_pct fora da faixa permitida (0 a 100%)' };
    }
    descontoPctBp = bp;
  }

  let acrescimoPctBp = corpo.acrescimo_pct_bp;
  if (acrescimoPctBp === 0 && corpo.acrescimo_pct !== null && corpo.acrescimo_pct !== undefined) {
    const bp = paraBpRest(corpo.acrescimo_pct);
    if (bp === null || bp < 0 || bp > 10_000) {
      return { ok: false, codigo: 'ajuste_invalido', mensagem: 'acrescimo_pct fora da faixa permitida (0 a 100%)' };
    }
    acrescimoPctBp = bp;
  }

  let financeiroPctBp = corpo.financeiro_pct_bp;
  const finBruto = corpo.prazo_percentual_ajuste ?? corpo.pagamento?.prazo_percentual_ajuste ?? corpo.pagamento?.percentual_ajuste;
  if (financeiroPctBp === undefined && finBruto !== null && finBruto !== undefined) {
    const bp = paraBpRest(finBruto);
    if (bp === null || Math.abs(bp) > 10_000) {
      return { ok: false, codigo: 'ajuste_invalido', mensagem: 'percentual_ajuste fora da faixa permitida (-100% a 100%)' };
    }
    financeiroPctBp = bp;
  }

  let descontoValorCentavos = corpo.desconto_valor_centavos > 0 ? corpo.desconto_valor_centavos : (corpo.desconto_valor_cents ?? 0);
  let acrescimoValorCentavos = corpo.acrescimo_valor_centavos > 0 ? corpo.acrescimo_valor_centavos : (corpo.acrescimo_valor_cents ?? 0);

  let enderecoEntrega: EnderecoEntrega | null = null;
  let enderecoEntregaId = corpo.endereco_entrega_id;
  if (corpo.endereco_entrega) {
    const raw = corpo.endereco_entrega as Record<string, unknown>;
    if (ehEnderecoEstruturado(raw)) {
      const parsed = EnderecoEntrega.parse(raw);
      enderecoEntrega = {
        endereco_id: enderecoEntregaId ?? parsed.endereco_id,
        retrato: parsed.retrato,
      };
      enderecoEntregaId = enderecoEntrega.endereco_id;
    } else {
      const chaveEnd = chaveEnderecoEntrada(corpo);
      const resolvido = chaveEnd ? (chaves.cliente_endereco.get(chaveEnd) ?? null) : null;
      enderecoEntregaId = enderecoEntregaId ?? resolvido;
      enderecoEntrega = {
        endereco_id: enderecoEntregaId,
        retrato: raw,
      };
    }
  } else if (enderecoEntregaId) {
    enderecoEntrega = { endereco_id: enderecoEntregaId, retrato: null };
  }

  const itensResolvidos: ItemPedidoRestResolvido[] = [];
  for (const item of corpo.itens) {
    const viaChaveExterna = !item.produto_id;
    const produtoId = item.produto_id ?? (item.produto_external_id ? chaves.produto.get(item.produto_external_id) : undefined);
    if (!produtoId) {
      return {
        ok: false,
        codigo: 'produto_inexistente',
        mensagem: `Produto informado em produto_external_id (${item.produto_external_id ?? 'vazio'}) não encontrado no ERP`,
      };
    }
    const quantidade = viaChaveExterna ? paraQtd4Rest(item.quantidade) : Number(item.quantidade);
    if (quantidade === null || !Number.isSafeInteger(quantidade) || quantidade <= 0) {
      return { ok: false, codigo: 'quantidade_invalida', mensagem: 'Quantidade do item deve ser positiva' };
    }
    const fatorVenda = item.fator_venda ?? (item.fator !== null && item.fator !== undefined ? paraQtd4Rest(item.fator) : null);
    let quantidadeVenda: number | null = null;
    if (item.quantidade_venda !== null && item.quantidade_venda !== undefined) {
      quantidadeVenda = viaChaveExterna
        ? paraQtd4Rest(item.quantidade_venda)
        : typeof item.quantidade_venda === 'number' && Number.isInteger(item.quantidade_venda)
          ? item.quantidade_venda
          : paraQtd4Rest(item.quantidade_venda);
    }

    const totalInf = item.total_informado_centavos ?? item.total_informado_cents ?? item.total_cents ?? undefined;
    itensResolvidos.push({
      ...(item.sequencia !== undefined ? { sequencia: item.sequencia } : {}),
      produto_id: produtoId,
      quantidade,
      unidade_venda: item.unidade_venda ?? item.unidade ?? null,
      fator_venda: fatorVenda,
      quantidade_venda: quantidadeVenda,
      preco_unitario_centavos: item.preco_unitario_centavos ?? item.preco_unitario_cents ?? null,
      desconto_centavos: item.desconto_centavos ?? item.desconto_cents ?? 0,
      ...(totalInf !== undefined ? { total_informado_centavos: totalInf } : {}),
      aplicacao: item.aplicacao ?? null,
    });
  }

  const emitidoEm = corpo.emitido_em ?? (corpo.criado_em ? new Date(corpo.criado_em).toISOString() : undefined);
  const aprovadoOrigemEm = corpo.aprovado_origem_em ?? (corpo.aprovado_em ? new Date(corpo.aprovado_em).toISOString() : null);
  const totalInf = corpo.total_informado_centavos ?? corpo.total_informado_cents ?? corpo.total_cents ?? undefined;
  const totalInfEfetivo =
    totalInf ??
    (itensResolvidos.length > 0 && itensResolvidos.every((i) => i.total_informado_centavos !== undefined)
      ? itensResolvidos.reduce((s, i) => s + (i.total_informado_centavos as number), 0)
      : undefined);
  let ajusteEm = corpo.ajuste_em;
  if (totalInfEfetivo !== undefined && itensResolvidos.every((i) => i.preco_unitario_centavos !== null)) {
    const ajusteResolvido = evitarDuploAjusteCabecalho(
      itensResolvidos.map((i, idx) => ({
        sequencia: i.sequencia ?? idx + 1,
        quantidade: i.quantidade,
        preco_unitario_centavos: i.preco_unitario_centavos as number,
        desconto_centavos: i.desconto_centavos,
        ...(i.total_informado_centavos !== undefined ? { total_informado_centavos: i.total_informado_centavos } : {}),
      })),
      {
        desconto_pct_bp: descontoPctBp,
        acrescimo_pct_bp: acrescimoPctBp,
        desconto_valor_centavos: descontoValorCentavos,
        acrescimo_valor_centavos: acrescimoValorCentavos,
        ajuste_em: ajusteEm,
        financeiro_pct_bp: financeiroPctBp ?? 0,
      },
      totalInfEfetivo,
    );
    descontoPctBp = ajusteResolvido.desconto_pct_bp;
    acrescimoPctBp = ajusteResolvido.acrescimo_pct_bp;
    descontoValorCentavos = ajusteResolvido.desconto_valor_centavos;
    acrescimoValorCentavos = ajusteResolvido.acrescimo_valor_centavos;
    ajusteEm = ajusteResolvido.ajuste_em;
  }
  const frete: Frete | null = corpo.frete
    ? { modalidade: corpo.frete.modalidade, transportadora: corpo.frete.transportadora ?? null }
    : null;

  return {
    ok: true,
    pedido: {
      ...(corpo.origem !== undefined ? { origem: corpo.origem } : {}),
      ...(corpo.external_id !== undefined ? { external_id: corpo.external_id } : {}),
      ...(corpo.pedido_uuid !== undefined ? { pedido_uuid: corpo.pedido_uuid } : {}),
      filial_id: filialId,
      cliente_id: clienteId,
      vendedor_id: vendedorId,
      condicao_pagamento_id: condicaoId,
      endereco_entrega_id: enderecoEntregaId,
      endereco_entrega: enderecoEntrega,
      frete,
      frete_modalidade: corpo.frete_modalidade,
      tabela_preco_id: tabelaId,
      ...(financeiroPctBp !== undefined ? { financeiro_pct_bp: financeiroPctBp } : {}),
      ...(emitidoEm !== undefined ? { emitido_em: emitidoEm } : {}),
      aprovado_origem_em: aprovadoOrigemEm,
      observacao: corpo.observacao,
      ...(totalInf !== undefined ? { total_informado_centavos: totalInf } : {}),
      desconto_pct_bp: descontoPctBp,
      acrescimo_pct_bp: acrescimoPctBp,
      desconto_valor_centavos: descontoValorCentavos,
      acrescimo_valor_centavos: acrescimoValorCentavos,
      ajuste_em: ajusteEm,
      itens: itensResolvidos,
    },
  };
}
