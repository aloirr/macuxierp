/**
 * RN-CAD-22 (T-0151, ADR 0025, decisão H3): na emissão a nota copia do PEDIDO o trio vendedor, supervisor e gerente do momento
 * e nunca o recalcula; mudar a hierarquia ou a carteira depois não altera nota gravada. Os três ids são opacos
 * (plataforma.usuario) e opcionais: pedido anterior ao retrato segue faturando, com o trio nulo.
 */
import type { PedidoAprovadoV1 } from '@macuxierp/pedido/contracts';

export interface TrioHierarquia {
  vendedor_id: string | null;
  supervisor_id: string | null;
  gerente_id: string | null;
}

/** O que o pedido traz do trio, derivado do contrato `PedidoAprovadoV1`; supervisor e gerente ausentes (pedido anterior ao retrato) valem nulo. */
export type HierarquiaDoPedido = Pick<PedidoAprovadoV1, 'vendedor_id' | 'supervisor_id' | 'gerente_id'>;

/** RN-CAD-22: o trio da nota é a cópia do trio do pedido. Única fonte: nenhuma consulta à hierarquia atual. */
export function trioDoPedido(p: HierarquiaDoPedido): TrioHierarquia {
  return { vendedor_id: p.vendedor_id ?? null, supervisor_id: p.supervisor_id ?? null, gerente_id: p.gerente_id ?? null };
}
