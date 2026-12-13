/**
 * Teste de regressão ACH-3B-02:
 * garante que o rodapé legal (`RodapeLegalCliente`) sincroniza `--mx-altura-rodape-legal` em `:root`
 * via `ResizeObserver` em tempo real (desktop -> <= 640 px -> desktop), limpa no desmontar, e que
 * `globals.css` mantém fallback SSR em `<= 640 px` e desacopla `min-height` de `.mx-rodape`.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const efeitos = vi.hoisted(() => ({ lista: [] as Array<() => void | (() => void)> }));

vi.mock('react', async (importar) => {
  const real = await importar<typeof import('react')>();
  return {
    ...real,
    useEffect: (fn: () => void | (() => void)) => {
      efeitos.lista.push(fn);
    },
  };
});

import {
  RodapeLegalCliente,
  VAR_ALTURA_RODAPE_LEGAL,
  medirAlturaRodapeLegal,
  sincronizarAlturaRodapeLegal,
} from './rodape-legal-cliente';

describe('ACH-3B-02: altura dinâmica do rodapé legal (--mx-altura-rodape-legal)', () => {
  const docOriginal = globalThis.document;
  const winOriginal = globalThis.window;
  const roOriginal = globalThis.ResizeObserver;

  afterEach(() => {
    efeitos.lista.length = 0;
    (globalThis as unknown as { document: unknown }).document = docOriginal;
    (globalThis as unknown as { window: unknown }).window = winOriginal;
    (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = roOriginal;
  });

  it('medirAlturaRodapeLegal arredonda para cima e prioriza borderBoxSize > getBoundingClientRect > offsetHeight > contentRect', () => {
    const el = { getBoundingClientRect: () => ({ height: 89.2 }) as DOMRect, offsetHeight: 88 };
    expect(medirAlturaRodapeLegal(el, { borderBoxSize: [{ blockSize: 95.1, inlineSize: 390 }], contentRect: { height: 70 } as DOMRectReadOnly })).toBe(96);
    expect(medirAlturaRodapeLegal(el)).toBe(90);
    expect(medirAlturaRodapeLegal({ getBoundingClientRect: () => ({ height: 0 }) as DOMRect, offsetHeight: 44 })).toBe(44);
    expect(
      medirAlturaRodapeLegal(
        { getBoundingClientRect: () => ({ height: 0 }) as DOMRect, offsetHeight: 0 },
        { borderBoxSize: [], contentRect: { height: 91.4 } as DOMRectReadOnly },
      ),
    ).toBe(92);
    expect(medirAlturaRodapeLegal({ getBoundingClientRect: () => ({ height: 0 }) as DOMRect, offsetHeight: 0 })).toBe(0);
  });

  it('sincronizarAlturaRodapeLegal atualiza --mx-altura-rodape-legal apenas quando altura > 0', () => {
    const setProperty = vi.fn();
    const removeProperty = vi.fn();
    const raiz = { style: { setProperty, removeProperty } };

    sincronizarAlturaRodapeLegal({ getBoundingClientRect: () => ({ height: 0 }) as DOMRect, offsetHeight: 0 }, raiz);
    expect(setProperty).not.toHaveBeenCalled();

    sincronizarAlturaRodapeLegal({ getBoundingClientRect: () => ({ height: 91.2 }) as DOMRect, offsetHeight: 91 }, raiz);
    expect(setProperty).toHaveBeenCalledWith(VAR_ALTURA_RODAPE_LEGAL, '92px');
  });

  it('RodapeLegalCliente observa footer.mx-rodape com ResizeObserver, atualiza --mx-altura-rodape-legal ao redimensionar (<=640px e volta ao desktop) e desconecta ao desmontar', () => {
    let alturaAtual = 44;
    const footerEl = {
      getBoundingClientRect: () => ({ height: alturaAtual }) as DOMRect,
      offsetHeight: 44,
    } as unknown as HTMLElement;

    const propriedades = new Map<string, string>();
    const setProperty = vi.fn((k: string, v: string) => {
      propriedades.set(k, v);
    });
    const removeProperty = vi.fn((k: string) => {
      propriedades.delete(k);
    });

    (globalThis as unknown as { document: unknown }).document = {
      querySelector: vi.fn((seletor: string) => (seletor === 'footer.mx-rodape' ? footerEl : null)),
      documentElement: { style: { setProperty, removeProperty } },
    };

    const listenersResize = new Set<() => void>();
    const addEventListener = vi.fn((ev: string, fn: () => void) => {
      if (ev === 'resize') listenersResize.add(fn);
    });
    const removeEventListener = vi.fn((ev: string, fn: () => void) => {
      if (ev === 'resize') listenersResize.delete(fn);
    });
    (globalThis as unknown as { window: unknown }).window = { addEventListener, removeEventListener };

    let callbackRO: ResizeObserverCallback | null = null;
    const observe = vi.fn();
    const disconnect = vi.fn();
    class ResizeObserverFalso {
      constructor(cb: ResizeObserverCallback) {
        callbackRO = cb;
      }
      observe = observe;
      unobserve = vi.fn();
      disconnect = disconnect;
    }
    (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = ResizeObserverFalso;

    RodapeLegalCliente({
      urlTermos: '/termos',
      urlPrivacidade: '/privacidade',
      ano: 2026,
      produto: 'Macuxi ERP',
      versao: '0.3.38',
    });

    expect(efeitos.lista).toHaveLength(1);
    const limpar = efeitos.lista[0]!();

    // 1. Montagem no desktop: mede 44px e registra ResizeObserver no footer.mx-rodape
    expect(observe).toHaveBeenCalledWith(footerEl);
    expect(propriedades.get(VAR_ALTURA_RODAPE_LEGAL)).toBe('44px');

    // 2. Redimensiona para <= 640px (2 linhas com links de 44px): altura sobe para 95.4px -> 96px
    alturaAtual = 95.4;
    callbackRO!([{ borderBoxSize: [{ blockSize: 95.4, inlineSize: 390 }] } as unknown as ResizeObserverEntry], {} as ResizeObserver);
    expect(propriedades.get(VAR_ALTURA_RODAPE_LEGAL)).toBe('96px');

    // 3. Redimensiona para tela muito estreita (3 linhas): altura sobe para 139.2px -> 140px
    alturaAtual = 139.2;
    callbackRO!([{ borderBoxSize: [{ blockSize: 139.2, inlineSize: 320 }] } as unknown as ResizeObserverEntry], {} as ResizeObserver);
    expect(propriedades.get(VAR_ALTURA_RODAPE_LEGAL)).toBe('140px');

    // 4. Volta para desktop (1 linha): reduz novamente para 44px sem ficar preso na altura antiga
    alturaAtual = 44;
    callbackRO!([{ borderBoxSize: [{ blockSize: 44, inlineSize: 1366 }] } as unknown as ResizeObserverEntry], {} as ResizeObserver);
    expect(propriedades.get(VAR_ALTURA_RODAPE_LEGAL)).toBe('44px');

    // 5. Evento resize da janela também sincroniza
    alturaAtual = 92;
    for (const fn of listenersResize) fn();
    expect(propriedades.get(VAR_ALTURA_RODAPE_LEGAL)).toBe('92px');

    // 6. Desmontar desconecta observer, remove listener e limpa a variável inline
    expect(typeof limpar).toBe('function');
    (limpar as () => void)();
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(removeEventListener).toHaveBeenCalledWith('resize', expect.any(Function));
    expect(removeProperty).toHaveBeenCalledWith(VAR_ALTURA_RODAPE_LEGAL);
  });

  it('globals.css define fallback SSR em <= 640 px, desacopla min-height de .mx-rodape e mantém todas as barras sticky acima do rodapé legal', () => {
    const css = readFileSync(join(__dirname, '../app/globals.css'), 'utf8');
    expect(css).toContain('.mx-rodape { min-height: 44px; }');
    expect(css).toMatch(/@media \(max-width: 640px\) \{ :root \{ --mx-altura-rodape-legal: \d+px; \} \}/);
    expect(css).toContain('.rodape-pagina { position: sticky; bottom: var(--mx-altura-rodape-legal, 44px); z-index: 25;');
    expect(css).toContain('.barra-rodape-lista { position: sticky; bottom: var(--mx-altura-rodape-legal, 44px); z-index: 25;');
    expect(css).toContain('.perfil-barra-acoes { position: sticky; bottom: var(--mx-altura-rodape-legal, 44px); z-index: 25;');
    expect(css).toContain('.rodape-pagina.setup-barra-botoes { position: sticky; bottom: var(--mx-altura-rodape-legal, 44px);');
  });
});
