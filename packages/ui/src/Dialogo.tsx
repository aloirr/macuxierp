'use client';

import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { canto, cor, espaco, texto, tons } from './estilos.js';

/** Ações expostas quando `rodape` é função, para que o botão Cancelar passe pela mesma guarda de `alterado`. */
export interface DialogoAcoesRodape {
  /** Solicita fechar o diálogo: com `alterado === true` abre a confirmação de descarte; sem alteração chama `aoFechar`. */
  pedirFechar: () => void;
}

/** Conteúdo do rodapé: `ReactNode` (100% retrocompatível) ou função `({ pedirFechar }) => ReactNode`. */
export type DialogoRodape = ReactNode | ((acoes: DialogoAcoesRodape) => ReactNode);

export interface DialogoProps {
  titulo: string;
  aoFechar: () => void;
  rodape?: DialogoRodape;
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
  /**
   * Há alterações não salvas (paridade 1:1 com `JanelaCadastro` do FDV): ao tentar fechar via X, `← Voltar`, `Escape`
   * ou `pedirFechar`, exibe confirmação interna "Descartar as alterações?" antes de chamar `aoFechar`. Padrão `false`.
   */
  alterado?: boolean;
  /** Rótulo da ação destrutiva na confirmação de descarte. Padrão `"Descartar"`. */
  rotuloDescartar?: string;
  /** Descrição objetiva na confirmação de descarte. Padrão `"O que foi digitado e não salvo será perdido."`. */
  mensagemDescarte?: string;
}

/** Altura máxima do painel (decidida pela marca): base vale no SSR e sem dvh; dvh quando o navegador suporta. */
const alturaMaxBase = 'calc(100vh - 48px)';
const alturaMaxDvh = 'calc(100dvh - 48px)';

const FOCAVEIS = 'button, [href], input:not([type="hidden"]), textarea, select, [tabindex]:not([tabindex="-1"])';
const TAGS_CAMPO = new Set(['INPUT', 'TEXTAREA', 'SELECT']);
const SELETOR_ABA_ATIVA = '[data-corpo-dialogo] [role="tabpanel"]:not([hidden])';

/** Texto do botão que fecha a janela no celular (T-0147). */
export const rotuloVoltar = '← Voltar';

/** Textos padrão da confirmação interna de descarte (paridade 1:1 com `JanelaCadastro` do FDV, Regra F12). */
export const TEXTOS_DESCARTE = {
  titulo: 'Descartar as alterações?',
  mensagem: 'O que foi digitado e não salvo será perdido.',
  descartar: 'Descartar',
  continuar: 'Continuar editando',
} as const;

/** Regra pura: sem alteração fecha direto; com alteração pede confirmação de descarte. */
export function acaoAoFechar(alterado: boolean): 'fechar' | 'confirmar' {
  return alterado ? 'confirmar' : 'fechar';
}

/** Só o que o teclado alcança: sem `disabled` e com caixa na tela (o X some no celular, o "← Voltar" no computador). */
function focaveis(raiz: HTMLElement | null): HTMLElement[] {
  return Array.from(raiz?.querySelectorAll<HTMLElement>(FOCAVEIS) ?? []).filter((el) => !el.hasAttribute('disabled') && el.getClientRects().length > 0);
}

function ehCampoHabilitado(el: HTMLElement): boolean {
  const tag = el.tagName?.toUpperCase();
  if (!tag || !TAGS_CAMPO.has(tag)) return false;
  if (tag === 'INPUT' && (el as HTMLInputElement).type === 'hidden') return false;
  return !el.hasAttribute('disabled');
}

/**
 * Foco inicial inteligente da janela: prefere o 1º campo habilitado em `[data-corpo-dialogo] [role="tabpanel"]:not([hidden])`
 * (quando há abas), depois qualquer focável na aba ativa, depois 1º campo habilitado ou focável em `[data-corpo-dialogo]`,
 * caindo no 1º focável disponível ou na própria raiz.
 */
export function focoInicial(raiz: HTMLElement | null, modoJanela: boolean): HTMLElement | null {
  const lista = focaveis(raiz);
  if (modoJanela) {
    const naAba = lista.filter((el) => Boolean(el.closest?.(SELETOR_ABA_ATIVA)));
    const campoNaAba = naAba.find(ehCampoHabilitado);
    if (campoNaAba) return campoNaAba;
    if (naAba[0]) return naAba[0];
    const noCorpo = lista.filter((el) => Boolean(el.closest?.('[data-corpo-dialogo]')));
    const campoNoCorpo = noCorpo.find(ehCampoHabilitado);
    if (campoNoCorpo) return campoNoCorpo;
    if (noCorpo[0]) return noCorpo[0];
  }
  return lista[0] ?? raiz;
}

/** Próximo índice de foco com Tab preso (circular). */
export function proximoFoco(atual: number, total: number, voltar: boolean): number {
  if (total <= 0) return -1;
  return voltar ? (atual <= 0 ? total - 1 : atual - 1) : (atual + 1) % total;
}

/** Base modal: fundo clicável (ou véu protegido com `tamanho`), foco preso, Esc fecha (com guarda de `alterado`), foco volta ao elemento anterior. */
export function Dialogo({
  titulo,
  aoFechar,
  rodape,
  children,
  descricaoId,
  aviso,
  tomAviso = 'aviso',
  tamanho,
  alterado = false,
  rotuloDescartar = TEXTOS_DESCARTE.descartar,
  mensagemDescarte = TEXTOS_DESCARTE.mensagem,
}: DialogoProps) {
  const id = useId();
  const avisoId = `${id}-aviso`;
  const descritoPor = [descricaoId, aviso ? avisoId : undefined].filter(Boolean).join(' ') || undefined;
  const raiz = useRef<HTMLDivElement>(null);
  const raizDescarte = useRef<HTMLDivElement>(null);
  const estavaConfirmando = useRef(false);
  const [alturaMax, setAlturaMax] = useState(alturaMaxBase);
  const [confirmandoDescarte, setConfirmandoDescarte] = useState(false);

  const exibindoDescarte = Boolean(alterado && confirmandoDescarte);

  const pedirFechar = () => {
    if (acaoAoFechar(alterado) === 'confirmar') setConfirmandoDescarte(true);
    else aoFechar();
  };

  const continuarEditando = () => {
    setConfirmandoDescarte(false);
  };

  const confirmarDescarte = () => {
    estavaConfirmando.current = false;
    setConfirmandoDescarte(false);
    aoFechar();
  };

  useEffect(() => {
    if (typeof CSS !== 'undefined' && CSS.supports('max-height', '100dvh')) setAlturaMax(alturaMaxDvh);
  }, []);

  useEffect(() => {
    const anterior = document.activeElement as HTMLElement | null;
    // Janela: o foco inicial é o 1º campo habilitado da aba ativa ou do corpo (não o X); sem campo, o 1º item que existir.
    focoInicial(raiz.current, Boolean(tamanho))?.focus();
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

  useEffect(() => {
    if (!alterado) setConfirmandoDescarte(false);
  }, [alterado]);

  useEffect(() => {
    if (exibindoDescarte) {
      estavaConfirmando.current = true;
      const itens = focaveis(raizDescarte.current);
      const continuar = itens.find((el) => el.getAttribute?.('data-acao-descarte') === 'continuar');
      (continuar ?? itens[0] ?? raizDescarte.current)?.focus();
    } else if (estavaConfirmando.current) {
      estavaConfirmando.current = false;
      focoInicial(raiz.current, Boolean(tamanho))?.focus();
    }
  }, [exibindoDescarte, tamanho]);

  const teclado = (e: KeyboardEvent) => {
    if (exibindoDescarte) return;
    if (e.key === 'Escape') {
      e.stopPropagation();
      pedirFechar();
    } else if (e.key === 'Tab') {
      const itens = focaveis(raiz.current);
      const i = proximoFoco(itens.indexOf(document.activeElement as HTMLElement), itens.length, e.shiftKey);
      if (i >= 0) {
        e.preventDefault();
        itens[i]?.focus();
      }
    }
  };

  const tecladoDescarte = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      continuarEditando();
    } else if (e.key === 'Tab') {
      const itens = focaveis(raizDescarte.current);
      const i = proximoFoco(itens.indexOf(document.activeElement as HTMLElement), itens.length, e.shiftKey);
      if (i >= 0) {
        e.preventDefault();
        itens[i]?.focus();
      }
    }
  };

  const conteudoRodape = typeof rodape === 'function' ? rodape({ pedirFechar }) : rodape;

  const confirmacaoDescarte = exibindoDescarte ? (
    <div
      className="mx-descarte-veu"
      data-veu-descarte=""
      onClick={(e) => {
        if (e.target === e.currentTarget) continuarEditando();
      }}
    >
      <div
        ref={raizDescarte}
        role="alertdialog"
        aria-modal="true"
        tabIndex={-1}
        aria-labelledby={`${id}-descarte-t`}
        aria-describedby={`${id}-descarte-d`}
        onKeyDown={tecladoDescarte}
        data-dialogo-descarte=""
        className="mx-descarte"
      >
        <h2 id={`${id}-descarte-t`} className="mx-descarte-titulo">{TEXTOS_DESCARTE.titulo}</h2>
        <p id={`${id}-descarte-d`} className="mx-descarte-texto">{mensagemDescarte}</p>
        <div data-rodape-descarte="" className="mx-descarte-rodape">
          <button
            type="button"
            className="mx-botao-destrutivo"
            data-destrutivo="true"
            data-acao-descarte="descartar"
            onClick={confirmarDescarte}
          >
            {rotuloDescartar}
          </button>
          <button
            type="button"
            className="mx-botao-secundario"
            data-acao-descarte="continuar"
            onClick={continuarEditando}
          >
            {TEXTOS_DESCARTE.continuar}
          </button>
        </div>
      </div>
    </div>
  ) : null;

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
            <button type="button" className="mx-janela-voltar" onClick={pedirFechar}>{rotuloVoltar}</button>
            <h2 id={`${id}-t`} className="mx-janela-titulo">{titulo}</h2>
            <button type="button" className="mx-janela-x" aria-label="Fechar" onClick={pedirFechar}><span aria-hidden="true">✕</span></button>
          </div>
          {aviso ? (
            <div id={avisoId} data-aviso-dialogo="" style={{ ...texto('texto', 'rotulo-campo'), ...tons[tomAviso], padding: espaco.sm, borderRadius: canto, flex: 'none', margin: `${espaco.sm}px 20px 0` }}>{aviso}</div>
          ) : null}
          <div data-corpo-dialogo="" className="mx-janela-corpo">{children}</div>
          {conteudoRodape ? <div data-rodape-dialogo="" className="mx-janela-rodape">{conteudoRodape}</div> : null}
        </div>
        {confirmacaoDescarte}
      </div>
    );
  }

  return (
    <div style={{ position: 'fixed', inset: 0, display: 'grid', placeItems: 'center' }} data-fundo-dialogo>
      <div aria-hidden="true" onClick={pedirFechar} style={{ position: 'absolute', inset: 0, background: 'var(--mx-cor-veu)' }} />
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
        {conteudoRodape ? <div style={{ display: 'flex', gap: espaco.sm, justifyContent: 'flex-end', flex: 'none' }}>{conteudoRodape}</div> : null}
      </div>
      {confirmacaoDescarte}
    </div>
  );
}
