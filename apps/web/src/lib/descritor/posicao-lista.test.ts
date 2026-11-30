import { describe, expect, it } from 'vitest';
import { posicaoDaLista } from './posicao-lista';

describe('posicaoDaLista (T-0150)', () => {
  it('390 px com o campo à direita: a lista cabe na janela, com 8 px de margem', () => {
    const p = posicaoDaLista({ top: 200, bottom: 232, left: 193, width: 150 }, { largura: 390, altura: 844 });
    expect(p.width).toBe(240);
    expect(p.left).toBe(390 - 8 - 240);
    expect(p.left + p.width).toBeLessThanOrEqual(382);
    expect(p.top).toBe(234);
    expect(p.bottom).toBeUndefined();
  });

  it('1366 com o campo à esquerda: mantém o left do campo e a largura do campo quando passa de 240 px', () => {
    const p = posicaoDaLista({ top: 200, bottom: 232, left: 300, width: 320 }, { largura: 1366, altura: 768 });
    expect(p).toEqual({ top: 234, left: 300, width: 320, maxHeight: 288 });
  });

  it('1366: campo estreito ganha 240 px e o left continua o do campo', () => {
    const p = posicaoDaLista({ top: 100, bottom: 130, left: 40, width: 100 }, { largura: 1366, altura: 768 });
    expect(p).toMatchObject({ left: 40, width: 240 });
  });

  it('pouco espaço embaixo e mais em cima: abre para cima, limitado ao espaço de cima', () => {
    const p = posicaoDaLista({ top: 600, bottom: 632, left: 40, width: 300 }, { largura: 1366, altura: 700 });
    expect(p.top).toBeUndefined();
    expect(p.bottom).toBe(700 - 600 + 2);
    expect(p.maxHeight).toBe(288);
  });

  it('pouco espaço dos dois lados: abre para o lado de mais espaço e limita a altura', () => {
    const p = posicaoDaLista({ top: 100, bottom: 132, left: 10, width: 300 }, { largura: 800, altura: 300 });
    expect(p.top).toBe(134); // embaixo: 300 - 132 - 2 - 8 = 158; em cima: 90 (menos): fica embaixo
    expect(p.maxHeight).toBe(158);
    const cima = posicaoDaLista({ top: 200, bottom: 232, left: 10, width: 300 }, { largura: 800, altura: 300 });
    expect(cima.bottom).toBe(102);
    expect(cima.maxHeight).toBe(190);
  });

  it('janela mais estreita que 240 px + margens: a largura acompanha a janela', () => {
    const p = posicaoDaLista({ top: 10, bottom: 40, left: 100, width: 100 }, { largura: 200, altura: 600 });
    expect(p.width).toBe(184);
    expect(p.left).toBe(8);
  });

  it('sem `top` do campo, usa `bottom` como referência para abrir para cima', () => {
    const p = posicaoDaLista({ bottom: 650, left: 8, width: 300 }, { largura: 1000, altura: 700 });
    expect(p.bottom).toBe(52);
  });
});
