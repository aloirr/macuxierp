'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useActionState, useEffect, useState, type ReactNode } from 'react';
import { ResultadoAcao } from '@macuxierp/ui';
import { entrarConfigAction } from '@/lib/acoes-cliente';
import type { ItemPlataforma } from '@/lib/config/menu-config';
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
export function NavLateral({ grupos, modo = 'bko', trocarFilial = false, topo, seletorEmpresa }: { grupos: GrupoVisual[]; modo?: 'bko' | 'portal'; trocarFilial?: boolean; topo?: ReactNode; seletorEmpresa?: ReactNode }) {
  const atual = usePathname();
  const hrefInicio = modo === 'portal' ? '/plataforma/inicio' : '/';
  // UM cálculo de ativo para todo o menu (exatamente um `aria-current` por rota). O detalhe (`notas/:id`) deixa marcado o item da lista de origem.
  const ativo = ativoDoMenu(atual, [hrefInicio, ...grupos.flatMap((g) => g.itens.map((i) => i.href))]);
  const grupoDoAtivo = grupos.find((g) => g.itens.some((i) => i.href === ativo))?.id ?? null;
  // Acordeão: um grupo aberto por vez; o da tela atual abre sozinho (T-0138). Tela sem item (Meu perfil) não fecha o que está aberto.
  const [aberto, setAberto] = useState<string | null>(grupoDoAtivo);
  useEffect(() => { if (grupoDoAtivo) setAberto(grupoDoAtivo); }, [grupoDoAtivo]);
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
          {g.entradas ? g.entradas.map(folha) : g.itens.map((i) => link(i.href, i.rotulo))}
          {g.entradas && modo === 'bko' && estado.erro && <li><ResultadoAcao resultado={resultadoErro(estado.erro)} /></li>}
        </ul>
      </section>
    );
  };
  return (
    <nav id="menu-principal" className="lateral mx-fundo-escuro" aria-label="Menu principal">
      {(topo || seletorEmpresa) && (
        <div className="lateral-topo">
          {topo}
          {seletorEmpresa}
        </div>
      )}
      <ul>{link(hrefInicio, 'Início')}</ul>
      {trocarFilial && (
        <section className="conta-menu" aria-label="Sua conta">
          <ul><li><a href="/filial">Trocar filial</a></li></ul>
        </section>
      )}
      {grupos.map(grupo)}
    </nav>
  );
}
