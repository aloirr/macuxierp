/**
 * Regras puras do Benchmark Mercos no módulo pedido:
 * - RN-PED-13: validação do valor mínimo da condição/prazo de pagamento sobre a base do pedido (sem ST e sem IPI);
 * - RN-PED-14: estorno reversível de faturamento (`recalcularFaturamentoAposEstorno`) — ao cancelar uma NF vinculada,
 *   estorna apenas as quantidades/valores daquela NF, preserva integralmente as demais NFs ativas e recalcula o status
 *   do pedido pela quantidade acumulada restante (`faturado`, `faturado_parcial` ou `aprovado`).
 */
import type { ValidacaoValorMinimoPrazoRest } from '@macuxierp/platform-sdk/api-v1';
import type { StatusPedido } from '../contracts';
import { violacao, type Violacao } from './violacao';

/**
 * RN-PED-13: calcula a base comercial do pedido sem ICMS-ST e sem IPI (em centavos inteiros >= 0).
 * Garante que impostos destacados por fora nunca inflam o valor do pedido para atingir o mínimo do prazo.
 */
export function calcularBasePedidoSemStIpi(entrada: {
  readonly total_com_impostos_cents: number;
  readonly icms_st_cents?: number;
  readonly ipi_cents?: number;
}): number {
  const total = entrada.total_com_impostos_cents;
  const st = entrada.icms_st_cents ?? 0;
  const ipi = entrada.ipi_cents ?? 0;
  if (!Number.isSafeInteger(total) || total < 0) {
    throw new RangeError('RN-PED-13: total_com_impostos_cents deve ser inteiro não negativo.');
  }
  if (!Number.isSafeInteger(st) || st < 0) {
    throw new RangeError('RN-PED-13: icms_st_cents deve ser inteiro não negativo.');
  }
  if (!Number.isSafeInteger(ipi) || ipi < 0) {
    throw new RangeError('RN-PED-13: ipi_cents deve ser inteiro não negativo.');
  }
  return Math.max(0, total - st - ipi);
}

export interface ResultadoValorMinimoCondicao extends ValidacaoValorMinimoPrazoRest {
  readonly violacao: Violacao | null;
}

/**
 * RN-PED-13: valida se o valor base do pedido (sem ST/IPI) atinge o `valor_minimo_cents` da condição de pagamento.
 * - `valor_minimo_cents === 0` (ou ausente) = sem exigência mínima (`atingido = true`, `faltam_cents = 0`).
 * - Quando não atingido, retorna `violacao` com código `RN-PED-13` no campo `condicao_pagamento_id`.
 */
export function validarValorMinimoCondicaoPedido(entrada: {
  readonly condicao_pagamento_id?: string;
  readonly valor_minimo_cents?: number | null;
  readonly valor_base_pedido_cents: number;
}): ResultadoValorMinimoCondicao {
  const minimo = entrada.valor_minimo_cents ?? 0;
  const base = entrada.valor_base_pedido_cents;
  if (!Number.isSafeInteger(minimo) || minimo < 0) {
    throw new RangeError('RN-PED-13: valor_minimo_cents deve ser inteiro não negativo.');
  }
  if (!Number.isSafeInteger(base) || base < 0) {
    throw new RangeError('RN-PED-13: valor_base_pedido_cents deve ser inteiro não negativo.');
  }
  const atingido = minimo === 0 || base >= minimo;
  const faltam_cents = atingido ? 0 : minimo - base;
  return {
    ...(entrada.condicao_pagamento_id ? { condicao_pagamento_id: entrada.condicao_pagamento_id } : {}),
    valor_minimo_cents: minimo,
    valor_base_pedido_cents: base,
    atingido,
    faltam_cents,
    violacao: atingido
      ? null
      : violacao(
          'RN-PED-13',
          'condicao_pagamento_id',
          'O valor base do pedido (sem ST/IPI) é inferior ao valor mínimo exigido pela condição de pagamento.',
        ),
  };
}

export interface ItemPedidoParaEstorno {
  readonly pedido_item_id: string;
  readonly sequencia: number;
  /** Quantidade pedida em Qtd4 (escala 4, inteiro > 0). */
  readonly quantidade: number;
}

export interface VinculoFaturamentoNota {
  readonly pedido_item_id: string;
  readonly sequencia: number;
  readonly nota_id: string;
  /** Quantidade faturada nesta NF em Qtd4 (inteiro > 0). */
  readonly quantidade_faturada: number;
  /** Valor faturado deste item nesta NF em centavos (>= 0). */
  readonly valor_faturado_centavos: number;
  /** Preenchido quando a NF já foi cancelada/estornada anteriormente. */
  readonly cancelada_em?: string | null;
  readonly motivo_cancelamento?: string | null;
}

export interface EntradaRecalculoEstorno {
  readonly statusAtual: StatusPedido;
  readonly itensPedido: readonly ItemPedidoParaEstorno[];
  readonly vinculosNotas: readonly VinculoFaturamentoNota[];
  readonly notaCanceladaId: string;
  readonly canceladaEm: string;
  readonly motivoCancelamento?: string | null;
}

export interface ItemEstornadoResultado {
  readonly pedido_item_id: string;
  readonly sequencia: number;
  readonly quantidade_estornada_escala4: number;
  readonly quantidade_faturada_restante_escala4: number;
  readonly valor_estornado_cents: number;
}

export type ResultadoRecalculoEstorno =
  | {
      readonly ok: true;
      readonly ja_estornada: boolean;
      readonly status_anterior: 'aprovado' | 'faturado_parcial' | 'faturado';
      readonly status_resultante: 'aprovado' | 'faturado_parcial' | 'faturado';
      readonly valor_faturado_restante_centavos: number;
      readonly itens_atualizados: readonly {
        readonly pedido_item_id: string;
        readonly sequencia: number;
        readonly quantidade_faturada: number;
      }[];
      readonly itens_estornados: readonly ItemEstornadoResultado[];
      readonly vinculos_atualizados: readonly VinculoFaturamentoNota[];
    }
  | {
      readonly ok: false;
      readonly rn: 'RN-PED-14';
      readonly codigo: 'status_invalido' | 'nota_nao_vinculada' | 'dados_inconsistentes';
      readonly mensagem: string;
    };

/**
 * RN-PED-14: estorno reversível de faturamento ao cancelar uma NF vinculada ao pedido.
 * - Estorna exclusivamente as linhas da `notaCanceladaId` que ainda não tinham `cancelada_em`;
 * - Mantém intactas todas as quantidades e valores das demais NFs ativas do mesmo pedido;
 * - Recalcula o acumulado restante por item e o status resultante (`faturado`, `faturado_parcial` ou `aprovado`);
 * - É 100% idempotente: se a mesma NF já tiver sido marcada como cancelada, devolve `ja_estornada: true` sem
 *   subtrair novamente.
 */
export function recalcularFaturamentoAposEstorno(entrada: EntradaRecalculoEstorno): ResultadoRecalculoEstorno {
  if (
    entrada.statusAtual !== 'faturado' &&
    entrada.statusAtual !== 'faturado_parcial' &&
    entrada.statusAtual !== 'aprovado'
  ) {
    return {
      ok: false,
      rn: 'RN-PED-14',
      codigo: 'status_invalido',
      mensagem: `Status ${entrada.statusAtual} não permite estorno reversível de faturamento.`,
    };
  }

  const daNota = entrada.vinculosNotas.filter((v) => v.nota_id === entrada.notaCanceladaId);
  if (daNota.length === 0) {
    return {
      ok: false,
      rn: 'RN-PED-14',
      codigo: 'nota_nao_vinculada',
      mensagem: 'A nota cancelada não possui vínculo de faturamento neste pedido.',
    };
  }

  const ativasDaNota = daNota.filter((v) => !v.cancelada_em);
  const jaEstornada = ativasDaNota.length === 0;

  // Atualiza apenas os vínculos ativos da nota cancelada; preserva todos os demais vínculos.
  const vinculosAtualizados: VinculoFaturamentoNota[] = entrada.vinculosNotas.map((v) => {
    if (v.nota_id !== entrada.notaCanceladaId || v.cancelada_em) return v;
    return {
      ...v,
      cancelada_em: entrada.canceladaEm,
      motivo_cancelamento: entrada.motivoCancelamento ?? null,
    };
  });

  // Soma o acumulado restante considerando SOMENTE vínculos ativos (`!v.cancelada_em`).
  const qtdAtivaPorItem = new Map<string, number>();
  let valorRestante = 0;
  for (const v of vinculosAtualizados) {
    if (v.cancelada_em) continue;
    if (!Number.isSafeInteger(v.quantidade_faturada) || v.quantidade_faturada <= 0) {
      return { ok: false, rn: 'RN-PED-14', codigo: 'dados_inconsistentes', mensagem: 'Quantidade faturada inválida.' };
    }
    if (!Number.isSafeInteger(v.valor_faturado_centavos) || v.valor_faturado_centavos < 0) {
      return { ok: false, rn: 'RN-PED-14', codigo: 'dados_inconsistentes', mensagem: 'Valor faturado inválido.' };
    }
    qtdAtivaPorItem.set(v.pedido_item_id, (qtdAtivaPorItem.get(v.pedido_item_id) ?? 0) + v.quantidade_faturada);
    valorRestante += v.valor_faturado_centavos;
  }

  const itensAtualizados = entrada.itensPedido.map((item) => {
    const restante = qtdAtivaPorItem.get(item.pedido_item_id) ?? 0;
    return {
      pedido_item_id: item.pedido_item_id,
      sequencia: item.sequencia,
      quantidade_faturada: restante,
      quantidade_pedida: item.quantidade,
    };
  });

  if (itensAtualizados.some((i) => i.quantidade_faturada > i.quantidade_pedida)) {
    return {
      ok: false,
      rn: 'RN-PED-14',
      codigo: 'dados_inconsistentes',
      mensagem: 'Quantidade faturada restante excede a quantidade pedida do item.',
    };
  }

  const tudoFaturado =
    itensAtualizados.length > 0 && itensAtualizados.every((i) => i.quantidade_faturada === i.quantidade_pedida);
  const nadaFaturado = itensAtualizados.every((i) => i.quantidade_faturada === 0);
  const statusResultante: 'aprovado' | 'faturado_parcial' | 'faturado' = tudoFaturado
    ? 'faturado'
    : nadaFaturado
      ? 'aprovado'
      : 'faturado_parcial';

  // Agrega itens estornados nesta operação (ou os já estornados dessa nota em chamada idempotente)
  const origemEstorno = jaEstornada ? daNota : ativasDaNota;
  const estornadosPorItem = new Map<string, { sequencia: number; qtd: number; valor: number }>();
  for (const v of origemEstorno) {
    const prev = estornadosPorItem.get(v.pedido_item_id);
    if (prev) {
      prev.qtd += v.quantidade_faturada;
      prev.valor += v.valor_faturado_centavos;
    } else {
      estornadosPorItem.set(v.pedido_item_id, {
        sequencia: v.sequencia,
        qtd: v.quantidade_faturada,
        valor: v.valor_faturado_centavos,
      });
    }
  }

  const itensEstornados: ItemEstornadoResultado[] = [...estornadosPorItem.entries()]
    .map(([pedido_item_id, info]) => ({
      pedido_item_id,
      sequencia: info.sequencia,
      quantidade_estornada_escala4: info.qtd,
      quantidade_faturada_restante_escala4: qtdAtivaPorItem.get(pedido_item_id) ?? 0,
      valor_estornado_cents: info.valor,
    }))
    .sort((a, b) => a.sequencia - b.sequencia);

  return {
    ok: true,
    ja_estornada: jaEstornada,
    status_anterior: entrada.statusAtual,
    status_resultante: statusResultante,
    valor_faturado_restante_centavos: valorRestante,
    itens_atualizados: itensAtualizados.map(({ pedido_item_id, sequencia, quantidade_faturada }) => ({
      pedido_item_id,
      sequencia,
      quantidade_faturada,
    })),
    itens_estornados: itensEstornados,
    vinculos_atualizados: vinculosAtualizados,
  };
}
