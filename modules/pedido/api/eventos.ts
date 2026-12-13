/**
 * Payloads dos eventos `pedido.pedido.*@1` (T-0013 §8). Validados pelo Zod de `contracts` antes de ir à outbox.
 * Sem dado pessoal, exceto o retrato do cliente no `aprovado@1` (P9, o faturamento usa na nota). O texto livre do
 * motivo só vai quando o código é `outro`.
 */
import { createHash } from 'node:crypto';
import {
  EVENTO_PEDIDO_RETORNO_OPERACIONAL, EVENTOS, PedidoAprovado, type MotivoCancelamento, type MotivoRecusa, type NomeEventoPedido, type PedidoEventoBase, type PedidoFaturadoV1, type PosicaoOperacionalPedido, type StatusPedido,
} from '../contracts';
import { derivarPosicaoOperacional, impostosDaNota } from '../domain';
import type { CondicaoPagamento } from '@macuxierp/cadastros/contracts';
import type { PedidoGravado, RepoPedidos } from './portas';
import type { NotaAutorizadaLida } from './leitores';

/** Condição lida na aprovação; só os campos que o evento leva. */
export type CondicaoDoEvento = Pick<CondicaoPagamento, 'forma_tpag' | 'forma_codigo' | 'forma_nome'> | null;

export interface EventoPronto {
  nome: NomeEventoPedido;
  agregado_id: string;
  payload: Record<string, unknown>;
}

const base = (p: PedidoGravado, anterior: StatusPedido | null): PedidoEventoBase => ({
  pedido_id: p.id,
  numero: p.numero,
  origem: p.origem,
  pedido_uuid: p.origem === 'fdv' ? p.external_id : null,
  status: p.status,
  status_anterior: anterior,
  filial_id: p.filial_id,
  cliente_id: p.cliente_id,
  vendedor_id: p.vendedor_id,
  supervisor_id: p.supervisor_id ?? null,
  gerente_id: p.gerente_id ?? null,
  total_centavos: p.total_centavos,
});

const pronto = (nome: NomeEventoPedido, p: PedidoGravado, payload: unknown): EventoPronto => ({
  nome,
  agregado_id: p.id,
  payload: EVENTOS[nome].parse(payload) as Record<string, unknown>,
});

/** O pedido inteiro, para o faturamento montar a fila "a faturar" (T-0013 §8.1). */
const pedidoAprovado = (p: PedidoGravado, condicao: CondicaoDoEvento = null): PedidoAprovado =>
  PedidoAprovado.parse({
    condicao_pagamento_id: p.condicao_pagamento_id,
    forma_tpag: condicao?.forma_tpag ?? null,
    forma_codigo: condicao?.forma_codigo ?? null,
    forma_nome: condicao?.forma_nome ?? null,
    tabela_preco_id: p.tabela_preco_id,
    emitido_em: p.emitido_em,
    observacao: p.observacao,
    cliente_retrato: p.cliente_retrato,
    endereco_entrega: p.endereco_entrega,
    frete: p.frete,
    total_centavos: p.total_centavos,
    // T-0158 (aditivo no @1): o cabeçalho de ajuste e o resumo; pedido antigo sai neutro.
    desconto_pct_bp: p.desconto_pct_bp ?? 0,
    acrescimo_pct_bp: p.acrescimo_pct_bp ?? 0,
    desconto_valor_centavos: p.desconto_valor_centavos ?? 0,
    acrescimo_valor_centavos: p.acrescimo_valor_centavos ?? 0,
    ajuste_em: p.ajuste_em ?? null,
    financeiro_pct_bp: p.financeiro_pct_bp ?? 0,
    subtotal_itens_centavos: p.subtotal_itens_centavos ?? undefined,
    desconto_cabecalho_centavos: p.desconto_cabecalho_centavos ?? 0,
    acrescimo_cabecalho_centavos: p.acrescimo_cabecalho_centavos ?? 0,
    financeiro_info_centavos: p.financeiro_info_centavos ?? 0,
    itens: p.itens.map((i) => ({
      sequencia: i.sequencia,
      produto_id: i.produto_id,
      produto_retrato: i.produto_retrato,
      quantidade: i.quantidade,
      preco_unitario_centavos: i.preco_unitario_centavos,
      desconto_centavos: i.desconto_centavos,
      desconto_rateado_centavos: i.desconto_rateado_centavos ?? 0,
      acrescimo_rateado_centavos: i.acrescimo_rateado_centavos ?? 0,
      total_centavos: i.total_centavos,
    })),
  });

/** `p.status` já é o status resultante da decisão automática (P8); `anterior` é nulo na criação. */
export const eventoRecebido = (p: PedidoGravado): EventoPronto => pronto('pedido.pedido.recebido@1', p, { ...base(p, null), pendencias: p.pendencias.map((x) => x.codigo) });

export const eventoAprovado = (p: PedidoGravado, anterior: StatusPedido, automatica: boolean, condicao: CondicaoDoEvento): EventoPronto =>
  pronto('pedido.pedido.aprovado@1', p, { ...base(p, anterior), automatica, pedido: pedidoAprovado(p, condicao) });

const textoDoMotivo = (codigo: string, texto: string | null): string | null => (codigo === 'outro' ? texto : null);

export const eventoRecusado = (p: PedidoGravado, anterior: StatusPedido, codigo: MotivoRecusa, texto: string | null): EventoPronto =>
  pronto('pedido.pedido.recusado@1', p, { ...base(p, anterior), motivo_codigo: codigo, motivo_texto: textoDoMotivo(codigo, texto) });

export const eventoCancelado = (p: PedidoGravado, anterior: StatusPedido, codigo: MotivoCancelamento, texto: string | null): EventoPronto =>
  pronto('pedido.pedido.cancelado@1', p, { ...base(p, anterior), motivo_codigo: codigo, motivo_texto: textoDoMotivo(codigo, texto) });

export const eventoRetornoOperacional = (p: PedidoGravado, posicaoAnterior: PosicaoOperacionalPedido | null): EventoPronto =>
  pronto(EVENTO_PEDIDO_RETORNO_OPERACIONAL, p, {
    ...base(p, p.status),
    posicao_operacional: derivarPosicaoOperacional(p.status, p.posicao_operacional),
    posicao_operacional_anterior: posicaoAnterior,
    criticas: p.criticas ?? [],
    itens_cortados: p.itens_cortados ?? [],
  });

/** Payload do faturado@1 a partir da nota autorizada lida (T-0015). Pura. */
export function faturadoDaNota(nota: NotaAutorizadaLida, p: PedidoGravado, status: StatusPedido, anterior: StatusPedido | null): PedidoFaturadoV1 {
  if (nota.pedido_id !== p.id) throw new Error(`Nota do pedido ${nota.pedido_id} não pertence ao pedido ${p.id}`);
  const produtoDa = (sequencia: number): string => {
    const item = p.itens.find((i) => i.sequencia === sequencia);
    if (!item) throw new Error(`Item ${sequencia} da nota não existe no pedido ${p.id}`);
    return item.produto_id;
  };
  const fiscal = impostosDaNota(nota.itens);
  return {
    ...base({ ...p, status }, anterior),
    ambiente: nota.ambiente,
    ...(nota.conta_como_real === undefined ? {} : { conta_como_real: nota.conta_como_real }),
    nota: {
      id: nota.nota.id, numero: nota.nota.numero, serie: nota.nota.serie, chave: nota.nota.chave_acesso,
      emitida_em: nota.nota.emitida_em, total_centavos: nota.nota.total_centavos, ...fiscal.total,
    },
    itens_faturados: nota.itens.map((i, n) => {
      const { sequencia: _sequencia, ...impostos } = fiscal.itens[n] ?? { sequencia: i.sequencia };
      return { sequencia: i.sequencia, produto_id: produtoDa(i.sequencia), quantidade: i.quantidade, valor_centavos: i.valor_centavos, ...impostos };
    }),
  };
}

/** UUID determinístico (forma v5) a partir de uma chave: a mesma nota gera sempre o mesmo id. */
function uuidDeterministico(chave: string): string {
  const h = createHash('sha1').update(chave).digest();
  h[6] = ((h[6] as number) & 0x0f) | 0x50;
  h[8] = ((h[8] as number) & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

/** `evento_id` do `faturado@1` (e da linha de histórico) de uma nota autorizada. */
export const idFaturadoDaNota = (notaId: string): string => uuidDeterministico(`pedido.pedido.faturado@1:${notaId}`);

/** `evento_id` da linha de histórico do recuo por uma nota cancelada (não há evento publicado; serve só à idempotência). */
export const idRecuoDaNota = (notaId: string): string => uuidDeterministico(`pedido.pedido.recuo-nota-cancelada:${notaId}`);

/** Ids das notas já aplicadas ao pedido (têm o `pedido_evento` de id derivado), numa consulta só. */
export async function notasAplicadas(repo: Pick<RepoPedidos, 'eventosRegistrados'>, pedidoId: string, notaIds: string[]): Promise<Set<string>> {
  const porEvento = new Map(notaIds.map((n) => [idFaturadoDaNota(n), n]));
  const achados = await repo.eventosRegistrados(pedidoId, [...porEvento.keys()]);
  return new Set([...achados].map((e) => porEvento.get(e) as string));
}
