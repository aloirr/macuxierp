'use client';
import { URL_BIBLIOTECA_OFICIAL } from '@macuxierp/platform-sdk';
import { acaoTeclaGatilho, acaoTeclaMenu, cliqueFora, proximoItemMenu, type TeclaMenu } from '@macuxierp/ui';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';

export const ROTULOS_AJUDA = {
  gatilho: 'Ajuda e suporte',
  biblioteca: 'Biblioteca de Conhecimento',
  suporte: 'Acionar suporte técnico',
} as const;

/**
 * Botão `(?)` no topo ao lado do perfil do usuário (T-0239 — Paridade 1:1 com T-0251 no FDV).
 * Abre menu suspenso com exatamente 2 opções: Biblioteca de Conhecimento e Acionar suporte técnico.
 */
export function BotaoAjuda({
  hrefBiblioteca = URL_BIBLIOTECA_OFICIAL,
  hrefSuporte = '/suporte',
}: {
  hrefBiblioteca?: string;
  hrefSuporte?: string;
} = {}) {
  const [aberto, setAberto] = useState(false);
  const botao = useRef<HTMLButtonElement>(null);
  const lista = useRef<HTMLDivElement>(null);
  const id = useId();
  const caminho = usePathname();

  useEffect(() => {
    setAberto(false);
  }, [caminho]);

  const itens = () => [...(lista.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];

  useEffect(() => {
    if (!aberto) return;
    itens()[0]?.focus();
    const fora = (e: MouseEvent) => {
      if (cliqueFora(e.target, [lista.current, botao.current])) setAberto(false);
    };
    document.addEventListener('mousedown', fora);
    return () => document.removeEventListener('mousedown', fora);
  }, [aberto]);

  const teclasLista = (e: KeyboardEvent) => {
    if (e.key === 'Escape' || acaoTeclaMenu(e.key) === 'fechar-e-focar-gatilho') {
      if (e.key === 'Escape') e.preventDefault();
      setAberto(false);
      botao.current?.focus();
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    const todos = itens();
    todos[
      proximoItemMenu(
        todos.map(() => false),
        todos.findIndex((x) => x === document.activeElement),
        e.key as TeclaMenu,
      )
    ]?.focus();
  };

  return (
    <div className="botao-ajuda" data-testid="botao-ajuda">
      <button
        ref={botao}
        type="button"
        className="botao-ajuda-gatilho"
        aria-haspopup="menu"
        aria-expanded={aberto}
        aria-controls={id}
        aria-label={ROTULOS_AJUDA.gatilho}
        title={ROTULOS_AJUDA.gatilho}
        onClick={() => setAberto((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && acaoTeclaGatilho(e.key, aberto) === 'abrir-primeiro') {
            e.preventDefault();
            setAberto(true);
          }
        }}
      >
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="10" />
          <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
          <line x1="12" y1="17" x2="12.01" y2="17" />
        </svg>
      </button>
      <div
        id={id}
        ref={lista}
        role="menu"
        aria-label={ROTULOS_AJUDA.gatilho}
        className="botao-ajuda-lista menu-usuario-lista"
        hidden={!aberto}
        onKeyDown={teclasLista}
      >
        <a
          role="menuitem"
          className="mx-acoes-item"
          href={hrefBiblioteca}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => setAberto(false)}
        >
          {ROTULOS_AJUDA.biblioteca}
        </a>
        <Link
          role="menuitem"
          className="mx-acoes-item"
          href={hrefSuporte}
          onClick={() => setAberto(false)}
        >
          {ROTULOS_AJUDA.suporte}
        </Link>
      </div>
    </div>
  );
}
