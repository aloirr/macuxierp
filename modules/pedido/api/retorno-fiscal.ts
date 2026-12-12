import type { Transacao } from '@macuxierp/platform-sdk';
import { montarRetornosFiscais, type MovimentoFiscalDoPedido } from '../domain/retorno-fiscal';
import { idFaturadoDaNota, idRecuoDaNota } from './eventos';
import type { Dependencias, PedidoGravado, RepoPedidos } from './portas';

export async function lerRetornosFiscais(
  deps: Dependencias,
  tx: Transacao,
  repo: RepoPedidos,
  pedido: PedidoGravado,
  numeroErp: string,
) {
  if (pedido.origem !== 'fdv' || !deps.notas.notasFiscais) return {};
  const notas = await deps.notas.notasFiscais(tx, pedido.id);
  if (notas.length === 0) return { retornos_fiscais: [] };
  const porEvento = new Map<string, MovimentoFiscalDoPedido>();
  for (const nota of notas) {
    porEvento.set(idFaturadoDaNota(nota.id), { nota, tipo: 'autorizacao', ocorrido_em: nota.ocorrido_em });
    if (nota.cancelada_em) porEvento.set(idRecuoDaNota(nota.id), { nota, tipo: 'estorno', ocorrido_em: nota.cancelada_em });
  }
  const eventos = await repo.eventosRegistrados(pedido.id, [...porEvento.keys()]);
  const movimentos = [...eventos].map((evento) => porEvento.get(evento)!);
  if (movimentos.length === 0) return { retornos_fiscais: [] };
  const idsDeProdutos = new Set(movimentos.flatMap(({ nota }) => nota.itens.map((i) => i.produto_id)));
  const produtos = await deps.cadastros.produtos(tx, [...idsDeProdutos]);
  return { retornos_fiscais: montarRetornosFiscais(numeroErp, pedido.itens, movimentos, produtos) };
}
