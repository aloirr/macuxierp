import { afterEach, describe, expect, it, vi } from 'vitest';
import { agendarVirada, dataCurta, dataEHoraCurta, dataEHoraLonga, dataLonga, fusoValido, horaDoTopo, msAteOProximoMinuto } from './data-topo';

// 30/11/2026 (segunda) 14:47 em Manaus (UTC-4) = 18:47 UTC.
const SEGUNDA = new Date('2026-11-30T18:47:00Z');

describe('T-0149: data e hora do topo, no fuso do tenant', () => {
  it('Manaus: "Segunda, 30 de novembro de 2026 - 14:47" (sem "-feira") e a versão curta do celular', () => {
    expect(dataEHoraLonga(SEGUNDA, 'America/Manaus')).toBe('Segunda, 30 de novembro de 2026 - 14:47');
    expect(dataEHoraCurta(SEGUNDA, 'America/Manaus')).toBe('Seg., 30 nov. 2026 - 14:47');
    expect(dataLonga(SEGUNDA, 'America/Manaus')).toBe('Segunda, 30 de novembro de 2026');
    expect(dataCurta(SEGUNDA, 'America/Manaus')).toBe('Seg., 30 nov. 2026');
  });
  it('todos os dias da semana saem com inicial maiúscula e sem "-feira"', () => {
    const dias = [30, 1, 2, 3, 4, 5, 6].map((d, i) => dataLonga(new Date(Date.UTC(2026, i === 0 ? 10 : 11, d, 18)), 'America/Manaus').split(',')[0]);
    expect(dias).toEqual(['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado', 'Domingo']);
  });
  it('relógio de 24 h: tarde sem AM/PM e meia-noite "00:00"', () => {
    expect(horaDoTopo(new Date('2026-11-30T21:05:00Z'), 'America/Manaus')).toBe('17:05');
    expect(horaDoTopo(new Date('2026-11-30T04:00:00Z'), 'America/Manaus')).toBe('00:00');
    expect(horaDoTopo(new Date('2026-11-30T03:59:00Z'), 'America/Manaus')).toBe('23:59');
  });
  it('a virada do dia é pelo fuso do tenant, não pelo UTC', () => {
    const t = new Date('2026-12-01T02:30:00Z'); // 01/12 em UTC, ainda 30/11 22:30 em Manaus
    expect(dataEHoraLonga(t, 'America/Manaus')).toBe('Segunda, 30 de novembro de 2026 - 22:30');
    expect(dataEHoraLonga(t, 'UTC')).toBe('Terça, 1 de dezembro de 2026 - 02:30');
  });
  it('outro fuso muda o dia e a hora', () => {
    expect(dataEHoraLonga(SEGUNDA, 'Asia/Tokyo')).toBe('Terça, 1 de dezembro de 2026 - 03:47');
    expect(dataEHoraCurta(SEGUNDA, 'America/Sao_Paulo')).toBe('Seg., 30 nov. 2026 - 15:47');
  });
  it('fuso vazio ou inválido cai em America/Manaus, sem lançar', () => {
    expect(fusoValido('America/Manaus')).toBe('America/Manaus');
    expect(fusoValido('Asia/Tokyo')).toBe('Asia/Tokyo');
    for (const ruim of ['', null, undefined, 'Nao/Existe', 'xx']) expect(fusoValido(ruim)).toBe('America/Manaus');
    expect(dataEHoraLonga(SEGUNDA, 'Nao/Existe')).toBe('Segunda, 30 de novembro de 2026 - 14:47');
    expect(dataEHoraCurta(SEGUNDA, null)).toBe('Seg., 30 nov. 2026 - 14:47');
  });
  it('msAteOProximoMinuto: de 1 a 60 000 ms, e no minuto cheio espera o minuto inteiro', () => {
    expect(msAteOProximoMinuto(new Date('2026-11-30T18:47:20.250Z'))).toBe(39_750);
    expect(msAteOProximoMinuto(new Date('2026-11-30T18:47:59.999Z'))).toBe(1);
    expect(msAteOProximoMinuto(new Date('2026-11-30T18:47:00.000Z'))).toBe(60_000);
  });
});

describe('agendarVirada: o topo troca no minuto cheio, sem derivar', () => {
  afterEach(() => vi.useRealTimers());
  it('1ª virada no próximo minuto, depois de 60 em 60 s; o cancelamento para tudo', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-30T18:47:20Z'));
    const horas: string[] = [];
    const parar = agendarVirada((d) => horas.push(horaDoTopo(d, 'America/Manaus')));
    vi.advanceTimersByTime(39_999);
    expect(horas).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(horas).toEqual(['14:48']);
    vi.advanceTimersByTime(60_000 * 2);
    expect(horas).toEqual(['14:48', '14:49', '14:50']);
    parar();
    vi.advanceTimersByTime(60_000 * 5);
    expect(horas).toHaveLength(3);
  });
  it('cancelar antes da 1ª virada não deixa timer vivo', () => {
    vi.useFakeTimers();
    const parar = agendarVirada(() => undefined);
    parar();
    expect(vi.getTimerCount()).toBe(0);
  });
});
