import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SESSAO_MAXIMA_BKO_MS } from '@macuxierp/platform-sdk';
import { criarControleSessao } from './controle';

const MIN = 60_000;
const T0 = Date.parse('2026-11-30T12:00:00Z');

describe('T-0141: controle da sessão ociosa (relógio falso)', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(T0); });
  afterEach(() => { vi.useRealTimers(); });

  function montar(inicio = new Date(T0), uso = new Date(T0)) {
    const aoAvisar = vi.fn();
    const aoExpirar = vi.fn();
    const c = criarControleSessao({ marcos: { iniciada_em: inicio, ultimo_uso_em: uso }, maximoMs: SESSAO_MAXIMA_BKO_MS, aoAvisar, aoExpirar });
    return { c, aoAvisar, aoExpirar };
  }

  it('avisa aos 58 min, e não aos 57', () => {
    const { aoAvisar } = montar();
    vi.advanceTimersByTime(57 * MIN);
    expect(aoAvisar).not.toHaveBeenCalled();
    vi.advanceTimersByTime(MIN);
    expect(aoAvisar).toHaveBeenCalledTimes(1);
    expect(aoAvisar.mock.calls[0]![0]).toMatchObject({ estado: 'ativa', pode_continuar: true, restante_ms: 2 * MIN });
  });

  it('expira aos 60 min por inatividade, uma vez só', () => {
    const { aoExpirar } = montar();
    vi.advanceTimersByTime(60 * MIN - 1);
    expect(aoExpirar).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(aoExpirar).toHaveBeenCalledWith('inatividade');
    vi.advanceTimersByTime(10 * MIN);
    expect(aoExpirar).toHaveBeenCalledTimes(1);
  });

  it('atividade adia o aviso e o fim', () => {
    const { c, aoAvisar, aoExpirar } = montar();
    vi.advanceTimersByTime(50 * MIN);
    c.atividade();
    vi.advanceTimersByTime(57 * MIN);
    expect(aoAvisar).not.toHaveBeenCalled();
    vi.advanceTimersByTime(MIN);
    expect(aoAvisar).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(2 * MIN);
    expect(aoExpirar).toHaveBeenCalledWith('inatividade');
  });

  it('depois do aviso a atividade não adia; só o "Continuar" (renovar)', () => {
    const { c, aoAvisar, aoExpirar } = montar();
    vi.advanceTimersByTime(58 * MIN);
    c.atividade();
    vi.advanceTimersByTime(MIN + 30_000);
    expect(aoExpirar).not.toHaveBeenCalled();
    c.renovar({ iniciada_em: new Date(T0), ultimo_uso_em: new Date(Date.now()) });
    vi.advanceTimersByTime(57 * MIN);
    expect(aoExpirar).not.toHaveBeenCalled();
    vi.advanceTimersByTime(MIN);
    expect(aoAvisar).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(2 * MIN);
    expect(aoExpirar).toHaveBeenCalledTimes(1);
  });

  it('atividade depois do vencimento (aba dormindo) não adia: expira', () => {
    const { c, aoExpirar } = montar();
    vi.setSystemTime(T0 + 61 * MIN);
    c.atividade();
    expect(aoExpirar).toHaveBeenCalledWith('inatividade');
  });

  it('limite: o fim vem do máximo, sem "Continuar" e o motivo é limite', () => {
    const inicio = new Date(T0 - (12 * 60 - 30) * MIN);
    const { aoAvisar, aoExpirar } = montar(inicio, new Date(T0));
    vi.advanceTimersByTime(28 * MIN);
    expect(aoAvisar).toHaveBeenCalledTimes(1);
    expect(aoAvisar.mock.calls[0]![0]).toMatchObject({ pode_continuar: false, motivo_fim: 'limite' });
    vi.advanceTimersByTime(2 * MIN);
    expect(aoExpirar).toHaveBeenCalledWith('limite');
  });

  it('já vencida ao montar: expira de imediato; parar cancela', () => {
    const velha = montar(new Date(T0 - 2 * 60 * MIN), new Date(T0 - 61 * MIN));
    expect(velha.aoExpirar).toHaveBeenCalledWith('inatividade');
    const { c, aoAvisar } = montar();
    c.parar();
    vi.advanceTimersByTime(59 * MIN);
    expect(aoAvisar).not.toHaveBeenCalled();
  });
});
