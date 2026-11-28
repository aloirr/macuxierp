import { describe, expect, it } from 'vitest';
import { acaoTeclaGatilho, acaoTeclaMenu, cliqueFora, proximoItemMenu } from './index.js';
import type { AcaoTeclaGatilho, TeclaMenu } from './index.js';

describe('teclado do menu exportado pelo index (RD-2440)', () => {
  it('proximoItemMenu é circular e pula os desligados', () => {
    const t: TeclaMenu = 'ArrowDown';
    expect(proximoItemMenu([false, true, false], 0, t)).toBe(2);
    expect(proximoItemMenu([false, true, false], 2, t)).toBe(0);
    expect(proximoItemMenu([true, true], 0, 'Home')).toBe(-1);
  });
  it('acaoTeclaGatilho e acaoTeclaMenu', () => {
    const a: AcaoTeclaGatilho = acaoTeclaGatilho('Enter', false);
    expect(a).toBe('abrir-primeiro');
    expect(acaoTeclaGatilho('Escape', true)).toBe('fechar');
    expect(acaoTeclaMenu('Tab')).toBe('fechar-e-focar-gatilho');
    expect(acaoTeclaMenu('a')).toBeNull();
  });
  it('cliqueFora ignora o alvo dentro do menu', () => {
    const dentro = { contains: () => true };
    const fora = { contains: () => false };
    expect(cliqueFora({} as Node, [dentro, null])).toBe(false);
    expect(cliqueFora({} as Node, [fora, undefined])).toBe(true);
  });
});
