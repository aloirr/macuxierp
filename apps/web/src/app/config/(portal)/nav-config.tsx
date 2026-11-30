'use client';
import type { PerfilPlataforma } from '@macuxierp/platform-sdk';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import {
  abertosDoAtivo,
  alternarGrupo,
  ativoConfig,
  GRUPO_ACESSO,
  GRUPOS_CONFIG,
  ITEM_AUDITORIA,
  ITEM_EMPRESAS,
  ITEM_NOTIFICACOES,
  mostraAcesso,
  mostraNotificacoes,
  mostraAuditoria,
  mostraEmpresas,
  mostraIntegracoes,
  type ItemConfig,
} from '@/lib/config/menu-config';

/**
 * Menu lateral da Config (T-0140, T-0140-B): mesmo acordeão do BKO (T-0138), com "›" fechado e "⌄" aberto; o grupo da tela atual abre
 * sozinho e o subgrupo "Macuxi FDV" abre e fecha dentro de Integrações. Sem JS (CSS `scripting: none`) tudo fica à mostra.
 * Os itens seguem `permissoes` do /auth/eu (a Consulta de equipe só tem Acesso) e a Auditoria o perfil Administrador.
 */
export function NavConfig({ permissoes, perfil }: { permissoes?: readonly string[]; perfil?: PerfilPlataforma }) {
  const atual = usePathname();
  const ativo = ativoConfig(atual);
  const doAtivo = abertosDoAtivo(ativo).join(',');
  const [abertos, setAbertos] = useState<string[]>(() => (doAtivo ? doAtivo.split(',') : []));
  useEffect(() => { setAbertos(doAtivo ? Array.from(new Set(doAtivo.split(','))) : []); }, [doAtivo]);
  const alternar = (id: string, pai?: string) => setAbertos((a) => alternarGrupo(a, id, pai));
  const item = ({ rotulo, href }: ItemConfig) => (
    <li key={href}><Link href={href} aria-current={ativo === href ? 'page' : undefined}>{rotulo}</Link></li>
  );
  const grupo = (id: string, nome: string, nivel: 'h2' | 'h3', filhos: ReactNode, pai?: string) => {
    const Titulo = nivel;
    const aberto = abertos.includes(id);
    return (
      <section key={id} className={nivel === 'h2' ? 'grupo-menu' : 'grupo-menu subgrupo-menu'} aria-labelledby={`menu-config-${id}`}>
        <Titulo id={`menu-config-${id}`}>
          <button type="button" aria-expanded={aberto} aria-controls={`menu-config-lista-${id}`} onClick={() => alternar(id, pai)}>
            <span>{nome}</span><span className="seta" aria-hidden="true">{aberto ? '⌄' : '›'}</span>
          </button>
        </Titulo>
        <ul id={`menu-config-lista-${id}`} hidden={!aberto}>{filhos}</ul>
      </section>
    );
  };
  return (
    <nav id="menu-principal" className="lateral mx-fundo-escuro" aria-label="Menu da Config">
      {mostraEmpresas(permissoes) && <ul>{item(ITEM_EMPRESAS)}</ul>}
      {mostraIntegracoes(permissoes) &&
        GRUPOS_CONFIG.map((g) =>
          grupo(g.id, g.rotulo, 'h2', <>
            {g.itens.map(item)}
            {g.subgrupos.map((s) => <li key={s.id}>{grupo(s.id, s.rotulo, 'h3', s.itens.map(item), g.id)}</li>)}
          </>),
        )}
      {mostraAcesso(permissoes) &&
        grupo(GRUPO_ACESSO.id, GRUPO_ACESSO.rotulo, 'h2', GRUPO_ACESSO.itens.filter((i) => i !== ITEM_AUDITORIA || mostraAuditoria(perfil)).map(item))}
      {mostraNotificacoes(perfil) && <ul>{item(ITEM_NOTIFICACOES)}</ul>}
    </nav>
  );
}
