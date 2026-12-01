'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useActionState, useEffect, useState, type ReactNode } from 'react';
import { ResultadoAcao } from '@macuxierp/ui';
import { entrarConfigAction } from '@/lib/acoes-cliente';
import type { EntradaPlataforma, ItemPlataforma } from '@/lib/config/menu-config';
import type { GrupoVisual } from '@/lib/grupos-menu';
import { ativoDoMenu } from '@/lib/menu';
import { resultadoErro } from '@/lib/resultado-acao';
import type { EstadoEntrarConfig } from './entrar-config';

/**
 * Menu lateral ÚNICO (T-0159, docs/design/menu-padrao.md): o mesmo no BKO e no portal /plataforma. `topo` é o logo com a linha da empresa
 * (link para o Início, montado no servidor). O grupo Plataforma (só com `acesso_config`, já dentro de `grupos`) vem da árvore de
 * `lib/config/menu-config.ts`: no BKO (`modo="bko"`) cada folha é um botão POST com CSRF (a sessão do portal sai da sessão do BKO, nunca um GET);
 * no portal (`modo="portal"`) são links na mesma casca. Entrar num item só marca o ativo e mantém o grupo aberto.
 * `trocarFilial` (MC-0209): o link mora aqui no celular (≤ 800 px, CSS); no desktop fica no topo.
 */
export function NavLateral({ grupos, modo = 'bko', trocarFilial = false, topo }: { grupos: GrupoVisual[]; modo?: 'bko' | 'portal'; trocarFilial?: boolean; topo?: ReactNode }) {
  const atual = usePathname();
  // UM cálculo de ativo para todo o menu (exatamente um `aria-current` por rota). O detalhe (`notas/:id`) deixa marcado o item da lista de origem.
  const ativo = ativoDoMenu(atual, ['/', ...grupos.flatMap((g) => g.itens.map((i) => i.href))]);
  const grupoDoAtivo = grupos.find((g) => g.itens.some((i) => i.href === ativo))?.id ?? null;
  const subDoAtivo = grupos.flatMap((g) => g.entradas ?? []).flatMap((e) => (e.tipo === 'sub' && e.itens.some((i) => i.href === ativo) ? [e.id] : []))[0] ?? null;
  // Acordeão: um grupo aberto por vez; o da tela atual abre sozinho (T-0138). Tela sem item (Meu perfil) não fecha o que está aberto.
  const [aberto, setAberto] = useState<string | null>(grupoDoAtivo);
  const [subAberto, setSubAberto] = useState<string | null>(subDoAtivo);
  useEffect(() => { if (grupoDoAtivo) setAberto(grupoDoAtivo); }, [grupoDoAtivo]);
  useEffect(() => { if (subDoAtivo) setSubAberto(subDoAtivo); }, [subDoAtivo]);
  const [estado, acaoEntrar, pendente] = useActionState<EstadoEntrarConfig, FormData>(entrarConfigAction, {});

  const link = (href: string, rotulo: string) => (
    <li key={href}>
      <Link href={href} aria-current={ativo === href ? 'page' : undefined}>{rotulo}</Link>
    </li>
  );
  const botao = (f: ItemPlataforma) => (
    <li key={f.chave}>
      <form action={acaoEntrar}>
        <input type="hidden" name="destino" value={f.chave} />
        <button className="item-menu" type="submit" disabled={pendente} aria-busy={pendente}>{f.rotulo}</button>
      </form>
    </li>
  );
  const folha = (f: ItemPlataforma) => (modo === 'portal' ? link(f.href, f.rotulo) : botao(f));
  const entrada = (e: EntradaPlataforma): ReactNode => {
    if (e.tipo === 'item') return folha(e);
    const idTitulo = `menu-sub-${e.id}`;
    const aberta = subAberto === e.id;
    return (
      <li key={e.id}>
        <section className="grupo-menu subgrupo-menu" aria-labelledby={idTitulo}>
          <h3 id={idTitulo}>
            <button type="button" aria-expanded={aberta} aria-controls={`menu-sub-lista-${e.id}`} onClick={() => setSubAberto(aberta ? null : e.id)}>
              <span>{e.rotulo}</span><span className="seta" aria-hidden="true">{aberta ? '⌄' : '›'}</span>
            </button>
          </h3>
          <ul id={`menu-sub-lista-${e.id}`} hidden={!aberta}>{e.itens.map(folha)}</ul>
        </section>
      </li>
    );
  };
  const grupo = (g: GrupoVisual) => {
    const idTitulo = `menu-${g.id}`;
    const idLista = `menu-lista-${g.id}`;
    const aberta = aberto === g.id;
    return (
      <section key={g.id} className="grupo-menu" aria-labelledby={idTitulo}>
        <h2 id={idTitulo}>
          <button type="button" aria-expanded={aberta} aria-controls={idLista} onClick={() => setAberto(aberta ? null : g.id)}>
            <span>{g.nome}</span><span className="seta" aria-hidden="true">{aberta ? '⌄' : '›'}</span>
          </button>
        </h2>
        <ul id={idLista} hidden={!aberta}>
          {g.entradas ? g.entradas.map(entrada) : g.itens.map((i) => link(i.href, i.rotulo))}
          {g.entradas && modo === 'bko' && estado.erro && <li><ResultadoAcao resultado={resultadoErro(estado.erro)} /></li>}
        </ul>
      </section>
    );
  };
  return (
    <nav id="menu-principal" className="lateral mx-fundo-escuro" aria-label="Menu principal">
      {topo}
      {trocarFilial && (
        <section className="conta-menu" aria-label="Sua conta">
          <ul><li><a href="/filial">Trocar filial</a></li></ul>
        </section>
      )}
      <ul>{link('/', 'Início')}</ul>
      {grupos.map(grupo)}
    </nav>
  );
}
