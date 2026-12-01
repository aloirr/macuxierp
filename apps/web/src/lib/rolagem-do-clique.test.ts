import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ignorarRolagemDoClique } from './rolagem-do-clique';

// Sem DOM no vitest do web: a "janela" é um EventTarget com setTimeout. O ouvinte da ui (MenuAcoes) nasce depois, ao abrir o menu.
describe('rolagem logo após o clique no "Ações" (T-0158)', () => {
  const original = (globalThis as { window?: unknown }).window;
  let pendentes: Array<() => void> = [];
  let janela: EventTarget & { setTimeout: typeof setTimeout };
  beforeEach(() => {
    pendentes = [];
    janela = Object.assign(new EventTarget(), { setTimeout: ((f: () => void) => pendentes.push(f)) as unknown as typeof setTimeout });
    (globalThis as { window?: unknown }).window = janela;
  });
  afterEach(() => {
    (globalThis as { window?: unknown }).window = original;
  });

  it('o scroll que o clique provoca (quadro seguinte) não chega ao ouvinte do menu', () => {
    ignorarRolagemDoClique(250); // mousedown
    const fechaMenu = vi.fn();
    janela.addEventListener('scroll', fechaMenu, { capture: true }); // o menu abre no click e registra o ouvinte
    janela.dispatchEvent(new Event('scroll'));
    expect(fechaMenu).not.toHaveBeenCalled();
  });

  it('a rolagem da pessoa depois da janela continua fechando o menu', () => {
    ignorarRolagemDoClique(250);
    const fechaMenu = vi.fn();
    janela.addEventListener('scroll', fechaMenu, { capture: true });
    pendentes.forEach((f) => f()); // passou a janela
    janela.dispatchEvent(new Event('scroll'));
    expect(fechaMenu).toHaveBeenCalledTimes(1);
  });
});
