import type { ItemNotificacao } from '@macuxierp/ui';
import type { Notificacao } from '@macuxierp/core/contracts';
import { fusoValido } from './data-topo';

/**
 * T-0153: ajudas puras do sino do BKO. O instante vem por parâmetro (regra 4: UTC no dado, fuso do tenant na exibição).
 * Sem polling agressivo: o sino busca ao montar, ao abrir o painel, ao focar a janela e, no máximo, a cada 5 minutos.
 */
export const INTERVALO_SINO_MS = 5 * 60_000;
export const LIMITE_SINO = 10;
export const ROTA_NOTIFICACOES = '/notificacoes';

const MINUTO = 60_000;
const HORA = 60 * MINUTO;

function diaNoFuso(d: Date, fuso: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: fuso, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

/** "agora", "há 5 min", "há 3 h", "ontem" ou "29/11" (e "29/11/2025" em outro ano), no fuso do tenant. */
export function quandoDe(iso: string, agora: Date, fuso: string | null | undefined): string {
  const zona = fusoValido(fuso);
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const dif = agora.getTime() - d.getTime();
  if (dif < MINUTO) return 'agora';
  if (dif < HORA) return `há ${Math.floor(dif / MINUTO)} min`;
  const hoje = diaNoFuso(agora, zona);
  const dia = diaNoFuso(d, zona);
  if (dia === hoje) return `há ${Math.floor(dif / HORA)} h`;
  if (diaNoFuso(new Date(agora.getTime() - 24 * HORA), zona) === dia) return 'ontem';
  const [a, m, dd] = dia.split('-');
  return a === hoje.slice(0, 4) ? `${dd}/${m}` : `${dd}/${m}/${a}`;
}

export function paraItem(n: Notificacao, agora: Date, fuso: string | null | undefined): ItemNotificacao {
  return { ...n, quando: quandoDe(n.publicado_em, agora, fuso) };
}

/** Marca localmente (sem esperar a API) uma notificação como lida e devolve a contagem nova (nunca abaixo de zero). */
export function marcarLocal(itens: readonly ItemNotificacao[], naoLidas: number, id: string): { itens: ItemNotificacao[]; naoLidas: number } {
  const alvo = itens.find((i) => i.id === id);
  if (!alvo || alvo.lida) return { itens: [...itens], naoLidas };
  return { itens: itens.map((i) => (i.id === id ? { ...i, lida: true } : i)), naoLidas: Math.max(0, naoLidas - 1) };
}

export function marcarTodasLocal(itens: readonly ItemNotificacao[]): { itens: ItemNotificacao[]; naoLidas: number } {
  return { itens: itens.map((i) => ({ ...i, lida: true })), naoLidas: 0 };
}
