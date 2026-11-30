import { describe, expect, it, vi } from 'vitest';
import { cliqueEmControle, manipuladoresLinha } from './TabelaDensa.js';

// Alvo falso: closest() devolve algo quando o alvo (ou um ancestral) casa com a lista de controles.
const alvo = (tag: string, role?: string) => ({
  closest: (seletor: string) => {
    const itens = seletor.split(',').map((s) => s.trim());
    return itens.includes(tag) || (role && itens.includes(`[role="${role}"]`)) ? {} : null;
  },
});

describe('clique da linha da TabelaDensa', () => {
  it('ignora o clique num botão dentro da linha', () => {
    const aoClicar = vi.fn();
    manipuladoresLinha(aoClicar, 'x').onClick({ target: alvo('button') } as never);
    expect(aoClicar).not.toHaveBeenCalled();
  });
  it('ignora o clique num item role=menuitem', () => {
    const aoClicar = vi.fn();
    manipuladoresLinha(aoClicar, 'x').onClick({ target: alvo('div', 'menuitem') } as never);
    expect(aoClicar).not.toHaveBeenCalled();
  });
  it('chama o clique da linha numa célula comum', () => {
    const aoClicar = vi.fn();
    manipuladoresLinha(aoClicar, 'x').onClick({ target: alvo('td') } as never);
    expect(aoClicar).toHaveBeenCalledWith('x');
  });
  it('teclado: Enter dentro de botão não abre a linha; na linha abre', () => {
    const aoClicar = vi.fn();
    const m = manipuladoresLinha(aoClicar, 'x');
    m.onKeyDown({ key: 'Enter', target: alvo('button'), preventDefault: vi.fn() } as never);
    expect(aoClicar).not.toHaveBeenCalled();
    m.onKeyDown({ key: 'Enter', target: alvo('tr'), preventDefault: vi.fn() } as never);
    expect(aoClicar).toHaveBeenCalledTimes(1);
  });
  it('cliqueEmControle reconhece os controles', () => {
    for (const t of ['button', 'a', 'input', 'select', 'textarea']) expect(cliqueEmControle(alvo(t) as never)).toBe(true);
    expect(cliqueEmControle(alvo('td') as never)).toBe(false);
  });
});
