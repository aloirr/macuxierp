import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SESSAO_MAXIMA_BKO_MS } from '@macuxierp/platform-sdk';
import { criarControleSessao, type ResultadoConferencia } from './controle';

const MIN = 60_000;
const T0 = Date.parse('2026-11-30T12:00:00Z');

describe('T-0141: controle da sessão ociosa (relógio falso)', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(T0); });
  afterEach(() => { vi.useRealTimers(); });

  function montar(inicio = new Date(T0), uso = new Date(T0), servidor = false) {
    const aoAvisar = vi.fn();
    const aoExpirar = vi.fn();
    // `servidor`: o toque de atividade volta com os marcos do servidor (último uso = agora), como o POST de Continuar.
    const c: ReturnType<typeof criarControleSessao> = criarControleSessao({
      marcos: { iniciada_em: inicio, ultimo_uso_em: uso }, maximoMs: SESSAO_MAXIMA_BKO_MS, aoAvisar, aoExpirar,
      aoTocar: servidor ? () => c.renovar({ iniciada_em: inicio, ultimo_uso_em: new Date(Date.now()) }) : undefined,
    });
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

  it('atividade adia o aviso e o fim, pelo último uso que o servidor devolveu', () => {
    const { c, aoAvisar, aoExpirar } = montar(new Date(T0), new Date(T0), true);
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

  describe('toque de atividade no servidor (POST de Continuar)', () => {
    function comToque() {
      const aoAvisar = vi.fn();
      const aoExpirar = vi.fn();
      const aoTocar = vi.fn(() => c.renovar({ iniciada_em: new Date(T0), ultimo_uso_em: new Date(Date.now()) }));
      const c: ReturnType<typeof criarControleSessao> = criarControleSessao({ marcos: { iniciada_em: new Date(T0), ultimo_uso_em: new Date(T0) }, maximoMs: SESSAO_MAXIMA_BKO_MS, aoAvisar, aoExpirar, aoTocar });
      return { c, aoTocar, aoAvisar, aoExpirar };
    }

    it('quem digita sem navegar não expira e o toque sai a cada 5 min', () => {
      const { c, aoTocar, aoAvisar, aoExpirar } = comToque();
      for (let m = 0; m < 180; m++) {
        c.atividade();
        vi.advanceTimersByTime(MIN);
      }
      expect(aoExpirar).not.toHaveBeenCalled();
      expect(aoAvisar).not.toHaveBeenCalled();
      expect(aoTocar).toHaveBeenCalledTimes(36); // 3 h / 5 min
    });

    it('rajada de atividade dentro de 5 min gera um toque só', () => {
      const { c, aoTocar } = comToque();
      for (let i = 0; i < 50; i++) { c.atividade(); vi.advanceTimersByTime(5000); }
      expect(aoTocar).toHaveBeenCalledTimes(1);
    });

    it('sem atividade o aviso sai aos 58 min e nada toca o servidor', () => {
      const { aoTocar, aoAvisar } = comToque();
      vi.advanceTimersByTime(57 * MIN);
      expect(aoAvisar).not.toHaveBeenCalled();
      vi.advanceTimersByTime(MIN);
      expect(aoAvisar).toHaveBeenCalledTimes(1);
      expect(aoTocar).not.toHaveBeenCalled();
    });

    it('com o aviso aberto, a atividade não toca (só o Continuar)', () => {
      const { c, aoTocar } = comToque();
      vi.advanceTimersByTime(58 * MIN);
      c.atividade();
      expect(aoTocar).not.toHaveBeenCalled();
    });
  });

  describe('conferência com o servidor antes de avisar e de expirar (duas abas)', () => {
    function comConferencia(resp: () => ResultadoConferencia) {
      const aoAvisar = vi.fn();
      const aoExpirar = vi.fn();
      const conferir = vi.fn(async () => resp());
      const c = criarControleSessao({ marcos: { iniciada_em: new Date(T0), ultimo_uso_em: new Date(T0) }, maximoMs: SESSAO_MAXIMA_BKO_MS, aoAvisar, aoExpirar, conferir });
      return { c, aoAvisar, aoExpirar, conferir };
    }

    it('aba parada: o servidor diz que a sessão segue ativa (outra aba trabalhou); sem aviso e sem logout', async () => {
      const { aoAvisar, aoExpirar, conferir } = comConferencia(() => ({ tipo: 'marcos', marcos: { iniciada_em: new Date(T0), ultimo_uso_em: new Date(Date.now() - MIN) } }));
      await vi.advanceTimersByTimeAsync(58 * MIN);
      expect(conferir).toHaveBeenCalledTimes(1);
      expect(aoAvisar).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(58 * MIN);
      expect(aoExpirar).not.toHaveBeenCalled();
      expect(conferir).toHaveBeenCalledTimes(2); // reagendou pelos marcos do servidor e conferiu de novo no aviso seguinte
    });

    it('o aviso nunca sai depois do fim do servidor: o último uso que vale é o dele', async () => {
      // servidor: último uso em T0; a atividade local sem toque não adianta o marco da tela
      const { c, aoAvisar, aoExpirar } = comConferencia(() => ({ tipo: 'marcos', marcos: { iniciada_em: new Date(T0), ultimo_uso_em: new Date(T0) } }));
      await vi.advanceTimersByTimeAsync(4 * MIN);
      c.atividade();
      await vi.advanceTimersByTimeAsync(54 * MIN);
      expect(aoAvisar).toHaveBeenCalledTimes(1); // 58 min do T0 (servidor), não 62 min
      expect(aoAvisar.mock.calls[0]![0].restante_ms).toBe(2 * MIN);
      await vi.advanceTimersByTimeAsync(2 * MIN);
      expect(aoExpirar).toHaveBeenCalledWith('inatividade');
    });

    it('só expira se o servidor disser; o motivo é o dele', async () => {
      const { aoExpirar, conferir } = comConferencia(() => ({ tipo: 'expirou', motivo: 'limite' }));
      await vi.advanceTimersByTimeAsync(58 * MIN);
      expect(conferir).toHaveBeenCalledTimes(1);
      expect(aoExpirar).toHaveBeenCalledWith('limite');
      expect(aoExpirar).toHaveBeenCalledTimes(1);
    });

    it('servidor fora do ar: o aviso sai, mas nunca expira sozinho', async () => {
      const { aoAvisar, aoExpirar } = comConferencia(() => ({ tipo: 'falha' }));
      await vi.advanceTimersByTimeAsync(58 * MIN);
      expect(aoAvisar).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(5 * MIN);
      expect(aoExpirar).not.toHaveBeenCalled(); // o 401 da próxima requisição leva ao login
    });

    it('duas abas: o aviso aberto fecha quando a outra aba renova e o fim passa da janela', async () => {
      let servidor: ResultadoConferencia = { tipo: 'falha' };
      const aoAvisar = vi.fn();
      const aoFecharAviso = vi.fn();
      const aoExpirar = vi.fn();
      criarControleSessao({ marcos: { iniciada_em: new Date(T0), ultimo_uso_em: new Date(T0) }, maximoMs: SESSAO_MAXIMA_BKO_MS, aoAvisar, aoFecharAviso, aoExpirar, conferir: async () => servidor });
      await vi.advanceTimersByTimeAsync(58 * MIN);
      expect(aoAvisar).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(MIN); // a outra aba trabalha e renova
      servidor = { tipo: 'marcos', marcos: { iniciada_em: new Date(T0), ultimo_uso_em: new Date(Date.now()) } };
      await vi.advanceTimersByTimeAsync(MIN + 1000); // o fim local chega: confere e vê a renovação
      expect(aoFecharAviso).toHaveBeenCalledTimes(1);
      expect(aoExpirar).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(57 * MIN);
      expect(aoAvisar).toHaveBeenCalledTimes(2); // reagendou: novo aviso no ciclo seguinte
    });

    it('limite: com o servidor de acordo, sem "Continuar" e o motivo limite ao fim', async () => {
      const inicio = new Date(T0 - (12 * 60 - 30) * MIN);
      const aoAvisar = vi.fn();
      const aoExpirar = vi.fn();
      const marcos = { iniciada_em: inicio, ultimo_uso_em: new Date(T0) };
      criarControleSessao({ marcos, maximoMs: SESSAO_MAXIMA_BKO_MS, aoAvisar, aoExpirar, conferir: async () => ({ tipo: 'marcos', marcos }) });
      await vi.advanceTimersByTimeAsync(28 * MIN);
      expect(aoAvisar.mock.calls[0]![0]).toMatchObject({ pode_continuar: false, motivo_fim: 'limite' });
      await vi.advanceTimersByTimeAsync(2 * MIN);
      expect(aoExpirar).toHaveBeenCalledWith('limite');
    });
  });
});
