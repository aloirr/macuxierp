'use client';
/**
 * ACH-3B-02: observa a altura real do rodapé legal (`.mx-rodape`) com `ResizeObserver` e sincroniza
 * `--mx-altura-rodape-legal` no elemento raiz (`:root`) em tempo real. Assim, em `<= 640 px` (quando o rodapé
 * quebra em 2+ linhas com alvo de 44 px) e ao redimensionar a janela, toda barra de ações sticky (`.rodape-pagina`,
 * `.barra-rodape-lista`, `.perfil-barra-acoes`) permanece 100% acima do rodapé legal sem cobrir botões.
 */
import { RodapeLegal, type RodapeLegalProps } from '@macuxierp/ui';
import { useEffect } from 'react';

export const VAR_ALTURA_RODAPE_LEGAL = '--mx-altura-rodape-legal';

export type ElementoRodapeMedivel = Pick<HTMLElement, 'getBoundingClientRect' | 'offsetHeight'>;
export type EntradaResizeParcial = Pick<ResizeObserverEntry, 'borderBoxSize' | 'contentRect'>;

/** Mede a altura renderizada (border-box) do rodapé legal arredondada para cima em pixels inteiros. */
export function medirAlturaRodapeLegal(
  el: ElementoRodapeMedivel,
  entry?: EntradaResizeParcial,
): number {
  const borderBox = entry?.borderBoxSize?.[0]?.blockSize;
  if (typeof borderBox === 'number' && borderBox > 0) return Math.ceil(borderBox);
  const rect = el.getBoundingClientRect?.().height ?? 0;
  if (rect > 0) return Math.ceil(rect);
  const offset = el.offsetHeight ?? 0;
  if (offset > 0) return Math.ceil(offset);
  const content = entry?.contentRect?.height ?? 0;
  return content > 0 ? Math.ceil(content) : 0;
}

/** Aplica a altura medida do rodapé legal em `--mx-altura-rodape-legal` na raiz do documento. */
export function sincronizarAlturaRodapeLegal(
  el: ElementoRodapeMedivel,
  raiz: { style: Pick<CSSStyleDeclaration, 'setProperty' | 'removeProperty'> },
  entry?: EntradaResizeParcial,
): number {
  const altura = medirAlturaRodapeLegal(el, entry);
  if (altura > 0) {
    raiz.style.setProperty(VAR_ALTURA_RODAPE_LEGAL, `${Math.ceil(altura)}px`);
  }
  return altura;
}

export function RodapeLegalCliente(props: RodapeLegalProps) {
  useEffect(() => {
    const el = document.querySelector<HTMLElement>('footer.mx-rodape');
    if (!el) return;
    const raiz = document.documentElement;
    const atualizar = (entry?: ResizeObserverEntry) => {
      sincronizarAlturaRodapeLegal(el, raiz, entry);
    };
    atualizar();

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver((entries) => {
        atualizar(entries[0]);
      });
      observer.observe(el);
    }

    const aoRedimensionar = () => atualizar();
    window.addEventListener('resize', aoRedimensionar);

    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', aoRedimensionar);
      raiz.style.removeProperty(VAR_ALTURA_RODAPE_LEGAL);
    };
  }, []);

  return <RodapeLegal {...props} />;
}
