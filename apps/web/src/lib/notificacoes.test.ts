import type { ItemNotificacao } from '@macuxierp/ui';
import { describe, expect, it } from 'vitest';
import { cursorDaUrl } from './notificacoes-pagina';
import { INTERVALO_SINO_MS, marcarLocal, marcarTodasLocal, quandoDe } from './notificacoes';

const AGORA = new Date('2026-11-30T18:47:00Z'); // 14:47 em Manaus
const item = (id: string, lida: boolean): ItemNotificacao => ({ id, tipo: 'aviso', titulo: `T ${id}`, texto: '', link: null, publicado_em: '2026-11-30T18:00:00Z', lida, quando: 'agora' });

describe('T-0153: sino — ajudas puras', () => {
  it('"quando" no fuso do tenant: agora, minutos, horas, ontem e data curta (com o ano só se for outro)', () => {
    expect(quandoDe('2026-11-30T18:46:30Z', AGORA, 'America/Manaus')).toBe('agora');
    expect(quandoDe('2026-11-30T18:42:00Z', AGORA, 'America/Manaus')).toBe('há 5 min');
    expect(quandoDe('2026-11-30T15:30:00Z', AGORA, 'America/Manaus')).toBe('há 3 h');
    expect(quandoDe('2026-11-29T20:00:00Z', AGORA, 'America/Manaus')).toBe('ontem');
    expect(quandoDe('2026-11-20T20:00:00Z', AGORA, 'America/Manaus')).toBe('20/11');
    expect(quandoDe('2025-12-20T20:00:00Z', AGORA, 'America/Manaus')).toBe('20/12/2025');
    expect(quandoDe('lixo', AGORA, 'America/Manaus')).toBe('');
  });

  it('o dia segue o fuso do tenant: 01h UTC de 30/11 ainda é "ontem" em Manaus (21h de 29/11)', () => {
    expect(quandoDe('2026-11-30T01:00:00Z', AGORA, 'America/Manaus')).toBe('ontem');
  });

  it('marcar uma lida baixa a contagem uma vez e nunca abaixo de zero; marcar de novo não mexe', () => {
    const a = marcarLocal([item('1', false), item('2', false)], 2, '1');
    expect(a.naoLidas).toBe(1);
    expect(a.itens.map((i) => i.lida)).toEqual([true, false]);
    expect(marcarLocal(a.itens, a.naoLidas, '1').naoLidas).toBe(1);
    expect(marcarLocal([item('1', false)], 0, '1').naoLidas).toBe(0);
  });

  it('marcar todas zera o ponto', () => {
    const r = marcarTodasLocal([item('1', false), item('2', true)]);
    expect(r.naoLidas).toBe(0);
    expect(r.itens.every((i) => i.lida)).toBe(true);
  });

  it('sem polling agressivo: no máximo a cada 5 minutos', () => {
    expect(INTERVALO_SINO_MS).toBeGreaterThanOrEqual(5 * 60_000);
  });

  it('o cursor da URL só passa se for curto e seguro', () => {
    expect(cursorDaUrl('abc123==')).toBe('abc123==');
    expect(cursorDaUrl(['x1', 'y'])).toBe('x1');
    expect(cursorDaUrl('<script>')).toBeUndefined();
    expect(cursorDaUrl('a'.repeat(201))).toBeUndefined();
    expect(cursorDaUrl(undefined)).toBeUndefined();
  });
});
