'use client';
import { usePathname } from 'next/navigation';
import { acaoTeclaGatilho, acaoTeclaMenu, cliqueFora, proximoItemMenu, type TeclaMenu } from '@macuxierp/ui';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';

export const ROTULOS_MENU_USUARIO = { ver: 'Ver perfil', senha: 'Alterar senha', sair: 'Sair' } as const;

/** Destino da troca voluntária: volta à página em que a pessoa estava (`destino`, sem a query). Só o BKO (`destino` já existe lá). */
export function hrefAlterarSenha(base: string, caminho: string | null, comDestino: boolean): string {
  return comDestino && caminho && caminho !== '/' ? `${base}?destino=${encodeURIComponent(caminho)}` : base;
}

interface Props {
  nome: string;
  /** Segunda linha do botão, embaixo do nome: a empresa (vazia no /config, que não tem empresa). */
  empresa?: string;
  /** Terceira linha: a função da pessoa (perfil por extenso; vazia no /config). */
  detalhe?: string;
  /** Foto de perfil em data URL (PNG/JPEG/WebP), quando configurada. */
  fotoDataUrl?: string | null;
  hrefPerfil: string;
  hrefSenha: string;
  comDestino?: boolean;
  /** Server action do "Sair" (POST). */
  sair: () => void | Promise<void>;
}

const iniciais = (nome: string) => nome.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join('');

/**
 * T-0139: botão do usuário no topo, à direita (BKO e /config). Substitui "Nome · Trocar senha · Sair". Itens: Ver perfil, Alterar senha, Sair
 * (sem Ajuda). T-0149: o botão mostra nome, empresa e função (sem e-mail e sem cargo), um embaixo do outro; no celular só o avatar, e a
 * empresa e a função passam a um cabeçalho informativo no topo da lista. Teclado: Enter/Espaço/↓ abrem com o foco no 1º item; ↑↓, Home e End andam; Esc e Tab fecham e devolvem o foco ao botão; clique fora fecha.
 */
export function MenuUsuario({ nome, empresa, detalhe, fotoDataUrl, hrefPerfil, hrefSenha, comDestino = false, sair }: Props) {
  const [aberto, setAberto] = useState(false);
  const botao = useRef<HTMLButtonElement>(null);
  const lista = useRef<HTMLDivElement>(null);
  const id = useId();
  const caminho = usePathname();
  useEffect(() => { setAberto(false); }, [caminho]);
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
    todos[proximoItemMenu(todos.map(() => false), todos.findIndex((x) => x === document.activeElement), e.key as TeclaMenu)]?.focus();
  };
  return (
    <div className="menu-usuario">
      <button
        ref={botao}
        type="button"
        className="menu-usuario-botao"
        aria-haspopup="menu"
        aria-expanded={aberto}
        aria-controls={id}
        aria-label={`Menu do usuário: ${[nome, empresa, detalhe].filter(Boolean).join(', ')}`}
        onClick={() => setAberto((v) => !v)}
        onKeyDown={(e) => { if (e.key === 'ArrowDown' && acaoTeclaGatilho(e.key, aberto) === 'abrir-primeiro') { e.preventDefault(); setAberto(true); } }}
      >
        <span className="avatar" aria-hidden="true">
          {fotoDataUrl ? <img src={fotoDataUrl} alt="" className="avatar-foto" /> : iniciais(nome)}
        </span>
        <span className="identidade">
          <span className="nome">{nome}</span>
          {empresa && <span className="empresa" title={empresa}>{empresa}</span>}
          {detalhe && <span className="detalhe">{detalhe}</span>}
        </span>
        <span className="seta" aria-hidden="true">{aberto ? '⌃' : '⌄'}</span>
      </button>
      <div id={id} ref={lista} role="menu" aria-label="Usuário" className="menu-usuario-lista" hidden={!aberto} onKeyDown={teclasLista}>
        {(empresa || detalhe) && (
          <div role="group" aria-label="Sua conta" className="menu-usuario-cabecalho">
            <span className="nome">{nome}</span>
            {empresa && <span>{empresa}</span>}
            {detalhe && <span>{detalhe}</span>}
          </div>
        )}
        <a role="menuitem" className="mx-acoes-item" href={hrefPerfil}>{ROTULOS_MENU_USUARIO.ver}</a>
        <a role="menuitem" className="mx-acoes-item" href={hrefAlterarSenha(hrefSenha, caminho, comDestino)}>{ROTULOS_MENU_USUARIO.senha}</a>
        <form action={sair}><button role="menuitem" type="submit" className="mx-acoes-item mx-acoes-perigo">{ROTULOS_MENU_USUARIO.sair}</button></form>
      </div>
    </div>
  );
}
