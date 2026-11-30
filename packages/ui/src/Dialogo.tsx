'use client';

import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { canto, cor, espaco, texto, tons } from './estilos.js';

export interface DialogoProps {
  titulo: string;
  aoFechar: () => void;
  rodape?: ReactNode;
  children: ReactNode;
  /** id do elemento que descreve o diálogo (aria-describedby). */
  descricaoId?: string;
  /** Aviso fixo logo abaixo do título, fora da rolagem (15 px, peso 600). */
  aviso?: ReactNode;
  /** Tom do aviso: 'erro' para ação irreversível (ex.: Zerar). Padrão 'aviso'. */
  tomAviso?: 'aviso' | 'erro';
  /**
   * Janela de cadastro (T-0147, docs/design/janela-cadastro.md): 'media' = 640 px (formulário curto), 'grande' = 960 px (com abas).
   * Altura máxima 88vh com rolagem só no corpo, rodapé à vista (Salvar à esquerda, Cancelar), X e Esc, véu sobre a lista
   * (clicar no véu NÃO fecha, para não perder o que foi digitado) e, até 640 px de largura, tela cheia com "← Voltar" no lugar do X.
   * Sem `tamanho` o diálogo é o de sempre (480 px, rodapé à direita, véu grafite clicável).
   */
  tamanho?: 'media' | 'grande';
}

/** Altura máxima do painel (decidida pela marca): base vale no SSR e sem dvh; dvh quando o navegador suporta. */
const alturaMaxBase = 'calc(100vh - 48px)';
const alturaMaxDvh = 'calc(100dvh - 48px)';

const FOCAVEIS = 'button, [href], input, textarea, select, [tabindex]:not([tabindex="-1"])';

/** Texto do botão que fecha a janela no celular (T-0147). */
export const rotuloVoltar = '← Voltar';

/** Só o que o teclado alcança: sem `disabled` e com caixa na tela (o X some no celular, o "← Voltar" no computador). */
function focaveis(raiz: HTMLElement | null): HTMLElement[] {
  return Array.from(raiz?.querySelectorAll<HTMLElement>(FOCAVEIS) ?? []).filter((el) => !el.hasAttribute('disabled') && el.getClientRects().length > 0);
}

/** Próximo índice de foco com Tab preso (circular). */
export function proximoFoco(atual: number, total: number, voltar: boolean): number {
  if (total <= 0) return -1;
  return voltar ? (atual <= 0 ? total - 1 : atual - 1) : (atual + 1) % total;
}

/** Base modal: fundo clicável, foco preso, Esc fecha, foco volta ao elemento anterior. */
export function Dialogo({ titulo, aoFechar, rodape, children, descricaoId, aviso, tomAviso = 'aviso', tamanho }: DialogoProps) {
  const id = useId();
  const avisoId = `${id}-aviso`;
  const descritoPor = [descricaoId, aviso ? avisoId : undefined].filter(Boolean).join(' ') || undefined;
  const raiz = useRef<HTMLDivElement>(null);
  const [alturaMax, setAlturaMax] = useState(alturaMaxBase);

  useEffect(() => {
    if (typeof CSS !== 'undefined' && CSS.supports('max-height', '100dvh')) setAlturaMax(alturaMaxDvh);
  }, []);

  useEffect(() => {
    const anterior = document.activeElement as HTMLElement | null;
    const lista = focaveis(raiz.current);
    // Janela: o foco inicial é o 1º campo do corpo (não o X); sem campo, o 1º item que existir.
    const noCorpo = tamanho ? lista.find((el) => el.closest('[data-corpo-dialogo]')) : undefined;
    (noCorpo ?? lista[0] ?? raiz.current)?.focus();
    return () => anterior?.focus?.();
  }, [tamanho]);

  // A página atrás da janela não rola (T-0147).
  useEffect(() => {
    if (!tamanho) return;
    const anterior = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = anterior;
    };
  }, [tamanho]);

  const teclado = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      aoFechar();
    } else if (e.key === 'Tab') {
      const itens = focaveis(raiz.current);
      const i = proximoFoco(itens.indexOf(document.activeElement as HTMLElement), itens.length, e.shiftKey);
      if (i >= 0) {
        e.preventDefault();
        itens[i]?.focus();
      }
    }
  };

  if (tamanho) {
    return (
      <div className="mx-janela-veu" data-fundo-dialogo data-janela={tamanho}>
        <div
          ref={raiz}
          role="dialog"
          aria-modal="true"
          tabIndex={-1}
          aria-labelledby={`${id}-t`}
          aria-describedby={descritoPor}
          onKeyDown={teclado}
          className={`mx-janela mx-janela-${tamanho}`}
        >
          <div className="mx-janela-cab">
            <button type="button" className="mx-janela-voltar" onClick={aoFechar}>{rotuloVoltar}</button>
            <h2 id={`${id}-t`} className="mx-janela-titulo">{titulo}</h2>
            <button type="button" className="mx-janela-x" aria-label="Fechar" onClick={aoFechar}><span aria-hidden="true">✕</span></button>
          </div>
          {aviso ? (
            <div id={avisoId} data-aviso-dialogo="" style={{ ...texto('texto', 'rotulo-campo'), ...tons[tomAviso], padding: espaco.sm, borderRadius: canto, flex: 'none', margin: `${espaco.sm}px 20px 0` }}>{aviso}</div>
          ) : null}
          <div data-corpo-dialogo="" className="mx-janela-corpo">{children}</div>
          {rodape ? <div data-rodape-dialogo="" className="mx-janela-rodape">{rodape}</div> : null}
        </div>
      </div>
    );
  }

  return (
    <div style={{ position: 'fixed', inset: 0, display: 'grid', placeItems: 'center' }} data-fundo-dialogo>
      <div aria-hidden="true" onClick={aoFechar} style={{ position: 'absolute', inset: 0, background: cor('grafite'), opacity: 0.55 }} />
      <div
        ref={raiz}
        role="dialog"
        aria-modal="true"
        tabIndex={-1}
        aria-labelledby={`${id}-t`}
        aria-describedby={descritoPor}
        onKeyDown={teclado}
        style={{ ...texto('texto'), background: cor('branco'), padding: espaco.xl, width: 'min(480px, 92vw)', boxSizing: 'border-box', borderRadius: 'var(--mx-medida-canto-cartao)', display: 'flex', flexDirection: 'column', gap: espaco.md, maxHeight: alturaMax, overflow: 'hidden', position: 'relative' }}
      >
        <h2 id={`${id}-t`} style={{ ...texto('titulo-dialogo', 'titulo'), margin: 0, flex: 'none' }}>{titulo}</h2>
        {aviso ? (
          <div id={avisoId} data-aviso-dialogo="" style={{ ...texto('texto', 'rotulo-campo'), ...tons[tomAviso], padding: espaco.sm, borderRadius: canto, flex: 'none', marginBottom: espaco.sm }}>{aviso}</div>
        ) : null}
        <div data-corpo-dialogo="" style={{ padding: '4px', overflowY: 'auto', flex: '1 1 auto', minHeight: 0, display: 'grid', gap: espaco.md, alignContent: 'start' }}>{children}</div>
        {rodape ? <div style={{ display: 'flex', gap: espaco.sm, justifyContent: 'flex-end', flex: 'none' }}>{rodape}</div> : null}
      </div>
    </div>
  );
}
