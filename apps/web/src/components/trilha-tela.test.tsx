import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const nav = vi.hoisted(() => ({ caminho: '/core/usuarios' }));
vi.mock('next/navigation', () => ({ usePathname: () => nav.caminho, useSearchParams: () => new URLSearchParams() }));

import type { GrupoTrilha, TelaForaDoMenu } from '../lib/trilha';
import { TrilhaTela } from './trilha-tela';

const GRUPOS: GrupoTrilha[] = [
  { nome: 'Empresa', itens: [{ rotulo: 'Empresa', href: '/core/empresa' }, { rotulo: 'Usuários e perfis', href: '/core/usuarios' }] },
  { nome: 'Faturamento', itens: [{ rotulo: 'Notas fiscais', href: '/faturamento/notas' }] },
];
const FORA: TelaForaDoMenu[] = [{ rota: '/faturamento/notas/:id', titulo: 'Nota fiscal', origem: '/faturamento/notas' }];
const html = () => renderToStaticMarkup(<TrilhaTela grupos={GRUPOS} fora={FORA} />);

describe('T-0149: trilha no topo', () => {
  beforeEach(() => { nav.caminho = '/core/usuarios'; });
  it('nav "Você está em" com o grupo como link e o último nível como página atual, sem link', () => {
    const h = html();
    expect(h).toContain('<nav class="trilha-tela" aria-label="Você está em">');
    expect(h).toContain('<a href="/core/empresa">Empresa</a>');
    expect(h).toContain('<span aria-current="page">Usuários e perfis</span>');
    expect(h).not.toContain('<a href="/core/usuarios"');
    expect(h.match(/aria-current="page"/g)).toHaveLength(1);
  });
  it('nível que levaria à própria tela vira texto, sem link e sem aria-current; só o último é a página atual', () => {
    nav.caminho = '/faturamento/notas';
    const h = html();
    expect(h).toContain('<span>Faturamento</span>');
    expect(h).toContain('<span aria-current="page">Notas fiscais</span>');
    expect(h).not.toContain('<a ');
    expect(h.match(/aria-current="page"/g)).toHaveLength(1);
  });
  it('grupo com o nome do item não repete: /core/empresa mostra só "Empresa"', () => {
    nav.caminho = '/core/empresa';
    const h = html();
    expect(h).toContain('<span aria-current="page">Empresa</span>');
    expect(h.match(/Empresa/g)).toHaveLength(1);
    expect(h).not.toContain('›');
  });
  it('o separador › é decorativo (aria-hidden)', () => {
    expect(html()).toContain('<span class="separador" aria-hidden="true">›</span>');
  });
  it('acompanha a rota: o detalhe mostra três níveis e só o último sem link', () => {
    nav.caminho = '/faturamento/notas/abc';
    const h = html();
    expect(h).toContain('<a href="/faturamento/notas">Faturamento</a>');
    expect(h).toContain('<a href="/faturamento/notas">Notas fiscais</a>');
    expect(h).toContain('<span aria-current="page">Nota fiscal</span>');
  });
  it('tela fora do menu mostra só o nome; rota desconhecida não desenha nada', () => {
    nav.caminho = '/perfil';
    expect(html()).toContain('<span aria-current="page">Meu perfil</span>');
    expect(html()).not.toContain('›');
    nav.caminho = '/nao/existe';
    expect(html()).toBe('');
  });
});

describe('T-0159: um só padrão de estilo da trilha', () => {
  it('ancestral é link e a tela atual é texto; o CSS é um só para o BKO e a Plataforma', async () => {
    nav.caminho = '/core/usuarios';
    const h = html();
    expect(h).toContain('<a href="/core/empresa">Empresa</a>');
    expect(h).not.toMatch(/<a [^>]*aria-current/);
    const { readFileSync } = await import('node:fs');
    const css = readFileSync(`${__dirname}/../app/globals.css`, 'utf8');
    expect(css.match(/\.trilha-tela a \{ text-decoration: underline; \}/g)).toHaveLength(1);
    expect(css).not.toMatch(/casca-plataforma[^{]*trilha-tela/);
  });
});
