/**
 * RN-CAD-22 (T-0151, ADR 0025, decisão H3): na emissão a nota copia do PEDIDO o trio vendedor, supervisor e gerente do momento
 * e nunca o recalcula; mudar a hierarquia ou a carteira depois não altera nota gravada. Os três ids são opacos
 * (plataforma.usuario) e opcionais: pedido anterior ao retrato segue faturando, com o trio nulo.
 */

export interface TrioHierarquia {
  vendedor_id: string | null;
  supervisor_id: string | null;
  gerente_id: string | null;
}

/** O que o pedido traz do trio; ausente (pedido anterior ao retrato) vale nulo. */
export interface HierarquiaDoPedido {
  vendedor_id?: string | null;
  supervisor_id?: string | null;
  gerente_id?: string | null;
}

/** RN-CAD-22: o trio da nota é a cópia do trio do pedido. Única fonte: nenhuma consulta à hierarquia atual. */
export function trioDoPedido(p: HierarquiaDoPedido): TrioHierarquia {
  return { vendedor_id: p.vendedor_id ?? null, supervisor_id: p.supervisor_id ?? null, gerente_id: p.gerente_id ?? null };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuidOuNulo = (v: unknown): string | null => (typeof v === 'string' && UUID.test(v) ? v : null);

/**
 * Supervisor e gerente do payload de `pedido.pedido.aprovado@1`, lidos sem depender de o `PedidoAprovadoV1` já declará-los
 * (o parse do Zod descarta chave desconhecida). Valor que não é UUID vira nulo: a nota nunca grava lixo no retrato.
 */
export function hierarquiaDoPayload(payload: unknown): { supervisor_id: string | null; gerente_id: string | null } {
  const o = typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>) : {};
  return { supervisor_id: uuidOuNulo(o.supervisor_id), gerente_id: uuidOuNulo(o.gerente_id) };
}
