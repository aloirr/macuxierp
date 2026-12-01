import { describe, expect, it } from 'vitest';
import { LIMITES_BKO, registrarNaJanela } from './limite-janela';

describe('RN-CORE-56 e RN-CORE-57: limites em janela deslizante', () => {
  it('RN-CORE-56: 5 confirmações de senha a cada 15 min, certas ou erradas; a 6ª é recusada com o tempo de espera', () => {
    expect(LIMITES_BKO.confirmar_senha).toEqual({ maximo: 5, janela_s: 900 });
    let marcas: readonly number[] = [];
    for (let i = 0; i < 5; i++) {
      const r = registrarNaJanela(marcas, 1_000_000 + i * 1000, LIMITES_BKO.confirmar_senha);
      expect(r.permitido).toBe(true);
      marcas = r.marcas;
    }
    const sexta = registrarNaJanela(marcas, 1_005_000, LIMITES_BKO.confirmar_senha);
    expect(sexta).toMatchObject({ permitido: false, retry_after_s: 895 });
    expect(sexta.marcas).toEqual(marcas);
    // Passada a janela a partir da 1ª marca, volta a valer.
    expect(registrarNaJanela(marcas, 1_000_000 + 900_000, LIMITES_BKO.confirmar_senha).permitido).toBe(true);
  });

  it('RN-CORE-57: 20 envios por hora por quem envia e 1 a cada 60 s por alvo', () => {
    expect(LIMITES_BKO.envio_por_remetente).toEqual({ maximo: 20, janela_s: 3600 });
    expect(LIMITES_BKO.envio_por_alvo).toEqual({ maximo: 1, janela_s: 60 });
    const a = registrarNaJanela([], 0, LIMITES_BKO.envio_por_alvo);
    expect(a.permitido).toBe(true);
    const b = registrarNaJanela(a.marcas, 30_000, LIMITES_BKO.envio_por_alvo);
    expect(b).toMatchObject({ permitido: false, retry_after_s: 30 });
    expect(registrarNaJanela(a.marcas, 60_000, LIMITES_BKO.envio_por_alvo).permitido).toBe(true);
  });

  it('RN-CORE-57: o tempo de espera é inteiro e nunca menor que 1 s', () => {
    const a = registrarNaJanela([], 0, LIMITES_BKO.envio_por_alvo);
    expect(registrarNaJanela(a.marcas, 59_999, LIMITES_BKO.envio_por_alvo)).toMatchObject({ permitido: false, retry_after_s: 1 });
  });
});
