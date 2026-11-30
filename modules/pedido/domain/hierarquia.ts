/**
 * Hierarquia no pedido: retrato do vendedor, supervisor e gerente (RN-CAD-22) e escopo de leitura (RN-CORE-47).
 * Funções puras; quem consulta a hierarquia é a API, pela porta do core.
 */
import type { StatusPedido } from '../contracts';

/** Status em que o pedido ainda não foi aprovado: só neles a troca de vendedor regrava o retrato. */
const ANTES_DA_APROVACAO: readonly StatusPedido[] = ['recebido', 'em_analise'];

export type MomentoRetrato =
  | { momento: 'criacao' | 'recebimento_fdv' }
  | { momento: 'troca_vendedor'; status: StatusPedido; vendedor_anterior: string | null; vendedor_novo: string | null };

/** RN-CAD-22: o trio entra na criação (BKO) e na chegada do FDV; depois, só se o vendedor mudar antes da aprovação. */
export function regravarRetratoHierarquia(m: MomentoRetrato): boolean {
  if (m.momento !== 'troca_vendedor') return true;
  return ANTES_DA_APROVACAO.includes(m.status) && m.vendedor_anterior !== m.vendedor_novo;
}

export type EscopoPedidos = 'carteira' | 'equipe' | 'tudo';

/** RN-CORE-47: vendedor, só a própria carteira; gerente e supervisor, só a equipe; administrador e perfis sem equipe, tudo. */
export function escopoDePedidos(perfil: string): EscopoPedidos {
  if (perfil === 'vendedor') return 'carteira';
  if (perfil === 'gerente' || perfil === 'supervisor') return 'equipe';
  return 'tudo';
}
