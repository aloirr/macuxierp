/**
 * Hierarquia no pedido: retrato do vendedor, supervisor e gerente (RN-CAD-22).
 * Funções puras; quem consulta a hierarquia é a API, pela porta do core.
 */
export type MomentoRetrato =
  | { momento: 'criacao' | 'recebimento_fdv' }
  | { momento: 'troca_vendedor'; vendedor_anterior: string | null; vendedor_novo: string | null };

/** RN-CAD-22: o trio entra na criação (BKO) e na chegada do FDV; depois, só se o vendedor mudar (o status quem decide é `podeEditarPedido`). */
export function regravarRetratoHierarquia(m: MomentoRetrato): boolean {
  if (m.momento !== 'troca_vendedor') return true;
  return m.vendedor_anterior !== m.vendedor_novo;
}
