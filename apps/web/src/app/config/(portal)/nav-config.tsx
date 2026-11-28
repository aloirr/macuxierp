'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { abertosDoAtivo, alternarGrupo, ativoConfig, GRUPOS_CONFIG, ITEM_ACESSO, ITEM_EMPRESAS, type ItemConfig } from '@/lib/config/menu-config';

/**
 * Menu lateral da Config (T-0140): mesmo acordeão do BKO (T-0138), com "›" fechado e "⌄" aberto; o grupo da tela atual abre sozinho
 * e o subgrupo "Macuxi FDV" abre e fecha dentro de Integrações. Sem JS (CSS `scripting: none`) tudo fica à mostra.
 */
export function NavConfig({ mostrarAcesso = true }: { mostrarAcesso?: boolean }) {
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
      <ul>{item(ITEM_EMPRESAS)}</ul>
      {GRUPOS_CONFIG.map((g) =>
        grupo(g.id, g.rotulo, 'h2', <>
          {g.itens.map(item)}
          {g.subgrupos.map((s) => <li key={s.id}>{grupo(s.id, s.rotulo, 'h3', s.itens.map(item), g.id)}</li>)}
        </>),
      )}
      {mostrarAcesso && <ul>{item(ITEM_ACESSO)}</ul>}
    </nav>
  );
}
