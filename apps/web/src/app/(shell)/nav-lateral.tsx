'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { hrefAtivo } from '@/lib/menu';
import type { GrupoVisual } from '@/lib/grupos-menu';
import { ItemConfiguracao } from './item-configuracao';

/**
 * `acessoConfig` (C1, 45 A): só com `EuResposta.acesso_config === true`; ausente, o grupo Plataforma (time Macuxi) não aparece.
 * `trocarFilial` (MC-0209): o link mora aqui no celular (≤ 800 px, CSS); no desktop fica no topo. A empresa não repete aqui: está no menu do avatar.
 */
export function NavLateral({ grupos, acessoConfig = false, trocarFilial = false }: { grupos: GrupoVisual[]; acessoConfig?: boolean; trocarFilial?: boolean }) {
  const atual = usePathname();
  // O detalhe (`notas/:id`, `titulos/:id`) deixa marcado o item da lista de origem.
  const ativo = hrefAtivo(atual, ['/', ...grupos.flatMap((g) => g.itens.map((i) => i.href))]);
  const item = (href: string, rotulo: string) => (
    <li key={href}>
      <Link href={href} aria-current={ativo === href ? 'page' : undefined}>{rotulo}</Link>
    </li>
  );
  // Acordeão: um grupo aberto por vez; o da tela atual abre sozinho (T-0138). Sem JS (CSS `scripting: none`) tudo fica à mostra.
  const grupoDoAtivo = grupos.find((g) => g.itens.some((i) => i.href === ativo))?.id ?? null;
  const [aberto, setAberto] = useState<string | null>(grupoDoAtivo);
  useEffect(() => { setAberto(grupoDoAtivo); }, [grupoDoAtivo]);
  const grupo = (id: string, nome: string, filhos: ReactNode) => {
    const idTitulo = `menu-${id}`;
    const idLista = `menu-lista-${id}`;
    const aberta = aberto === id;
    return (
      <section key={id} className="grupo-menu" aria-labelledby={idTitulo}>
        <h2 id={idTitulo}>
          <button type="button" aria-expanded={aberta} aria-controls={idLista} onClick={() => setAberto(aberta ? null : id)}>
            <span>{nome}</span><span className="seta" aria-hidden="true">{aberta ? '⌄' : '›'}</span>
          </button>
        </h2>
        <ul id={idLista} hidden={!aberta}>{filhos}</ul>
      </section>
    );
  };
  return (
    <nav id="menu-principal" className="lateral mx-fundo-escuro" aria-label="Menu principal">
      {trocarFilial && (
        <section className="conta-menu" aria-label="Sua conta">
          <ul><li><a href="/filial">Trocar filial</a></li></ul>
        </section>
      )}
      <ul>{item('/', 'Início')}</ul>
      {/* Plataforma (botões POST) vem no fim, por `acessoConfig`; o mesmo grupo alimenta a trilha. */}
      {grupos.filter((g) => g.id !== 'plataforma').map((g) => grupo(g.id, g.nome, g.itens.map((i) => item(i.href, i.rotulo))))}
      {acessoConfig && grupo('plataforma', 'Plataforma', <ItemConfiguracao />)}
    </nav>
  );
}
