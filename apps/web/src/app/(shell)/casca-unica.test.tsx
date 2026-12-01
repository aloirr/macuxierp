import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { EU_FALSO_TODOS } from '@/lib/falso';

// T-0159, ADR 0012 §2-B.4 (TST-0016): falha se a Plataforma montar casca, avatar ou perfil diferentes do BKO.
const ctx = vi.hoisted(() => ({ valor: null as unknown }));
vi.mock('@/lib/sessao', () => ({ contexto: async () => ctx.valor }));
vi.mock('next/navigation', () => ({ redirect: vi.fn(), usePathname: () => '/' }));
vi.mock('./nav-lateral', () => ({ NavLateral: () => null }));
vi.mock('./botao-menu', () => ({ BotaoMenu: () => null }));
vi.mock('./aviso-senha-trocada', () => ({ AvisoSenhaTrocada: () => null }));

type No = { type: unknown; props: Record<string, unknown> };
let Casca: (p: { children: null; plataforma?: { filtro: object } }) => Promise<unknown>;
beforeAll(async () => { Casca = (await import('./casca')).Casca as unknown as typeof Casca; }, 30_000);

const eu = { ...EU_FALSO_TODOS, empresa: { ...EU_FALSO_TODOS.empresa, slug: 'macuxifdv' }, acesso_config: true };
const filial = eu.filiais[0];

function achar(no: unknown, nome: string, achados: No[] = []): No[] {
  if (Array.isArray(no)) { no.forEach((n) => achar(n, nome, achados)); return achados; }
  if (!no || typeof no !== 'object') return achados;
  const n = no as No;
  if (typeof n.type === 'function' && (n.type as { name?: string }).name === nome) achados.push(n);
  achar(n.props?.children, nome, achados);
  return achados;
}
async function monta(plataforma?: { filtro: object }) {
  ctx.valor = { eu, filial };
  const raiz = await Casca({ children: null, ...(plataforma ? { plataforma } : {}) });
  return { raiz, html: renderToStaticMarkup(raiz as never) };
}

describe('a Plataforma usa a casca e o avatar do BKO', () => {
  it('o MenuUsuario recebe as MESMAS props nas duas áreas: nome e perfil do BKO, /perfil, /senha e o mesmo Sair', async () => {
    const bko = achar((await monta()).raiz, 'MenuUsuario');
    const plat = achar((await monta({ filtro: { permissoes: ['plataforma.acesso'], perfil: 'administrador' } })).raiz, 'MenuUsuario');
    expect(bko).toHaveLength(1);
    expect(plat).toHaveLength(1);
    expect(plat[0]!.props).toEqual(bko[0]!.props);
    expect(bko[0]!.props).toMatchObject({ nome: eu.usuario.nome, detalhe: 'Administrador', hrefPerfil: '/perfil', hrefSenha: '/senha', comDestino: true });
    expect(typeof bko[0]!.props.sair).toBe('function');
  });
  it('o cabeçalho só difere pelo selo "Plataforma"; não há "Sair da Plataforma" nem perfil próprio', async () => {
    const bko = (await monta()).html;
    const plat = (await monta({ filtro: {} })).html;
    expect(bko).not.toContain('Plataforma');
    expect(plat).toContain('Plataforma');
    const semSelo = (h: string) => h.replace(/<span[^>]*selo[^>]*>.*?<\/span>/, '');
    expect(semSelo(plat).replace(/ casca-plataforma/, '')).toContain(eu.usuario.nome);
    expect(plat).not.toContain('Sair da Plataforma');
    expect(plat).not.toContain('/plataforma/perfil');
  });
  it('a prop plataforma não tem nome: só o filtro', () => {
    const casca = readFileSync(join(__dirname, 'casca.tsx'), 'utf8');
    expect(casca).toMatch(/interface DadosPlataforma \{ filtro: FiltroPlataforma \}/);
    expect(casca).not.toMatch(/plataforma\??\.nome|portal\.nome/);
  });
});

function arquivos(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? arquivos(p) : /\.tsx?$/.test(n) && !/\.test\./.test(n) ? [p] : [];
  });
}
const APP = join(__dirname, '..');

describe('guarda estática: uma casca, um avatar, uma função de menu', () => {
  const fontes = arquivos(APP);
  it('MenuUsuario aparece só na casca.tsx', () => {
    const usam = fontes.filter((f) => /<MenuUsuario\b/.test(readFileSync(f, 'utf8')));
    expect(usam.map((f) => f.slice(APP.length + 1))).toEqual(['(shell)/casca.tsx']);
  });
  it('agruparMenu e telasForaDoMenu não são chamados em app/**; a casca usa montarMenuCasca', () => {
    for (const f of fontes) expect(readFileSync(f, 'utf8'), f).not.toMatch(/\b(agruparMenu|telasForaDoMenu)\(/);
    expect(readFileSync(join(__dirname, 'casca.tsx'), 'utf8')).toContain('montarMenuCasca(');
    const lib = join(APP, '..', 'lib');
    const chamadores = arquivos(lib).filter((f) => /\b(agruparMenu|telasForaDoMenu)\(/.test(readFileSync(f, 'utf8')) && !/(grupos-menu|trilha-dados)\.ts$/.test(f));
    expect(chamadores.map((f) => f.slice(lib.length + 1))).toEqual(['menu-casca.ts']);
  });
  it('não existe página de perfil própria da Plataforma: dados-perfil sumiu e /plataforma/perfil só redireciona', () => {
    const dir = join(APP, 'plataforma', '(portal)', 'perfil');
    expect(existsSync(join(dir, 'dados-perfil.tsx'))).toBe(false);
    const page = readFileSync(join(dir, 'page.tsx'), 'utf8');
    expect(page).toContain("redirect('/perfil')");
    expect(page).not.toMatch(/euPlataforma|<h1>/);
  });
});

describe('/plataforma/perfil redireciona ao perfil do BKO', () => {
  it('chama redirect("/perfil")', async () => {
    const { redirect } = await import('next/navigation');
    const pagina = (await import('../plataforma/(portal)/perfil/page')).default;
    pagina();
    expect(redirect).toHaveBeenCalledWith('/perfil');
  });
});
