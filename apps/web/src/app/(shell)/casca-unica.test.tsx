import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { EU_FALSO_TODOS } from '@/lib/falso';

// T-0159, ADR 0012 §2-B.4 (TST-0016): falha se a Plataforma montar casca, avatar ou perfil diferentes do BKO.
const ctx = vi.hoisted(() => ({ valor: null as unknown }));
vi.mock('@/lib/sessao', () => ({ contexto: async () => ctx.valor }));
vi.mock('next/navigation', () => ({ redirect: vi.fn(), usePathname: () => '/', useSearchParams: () => new URLSearchParams() }));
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
  it('com sessão do BKO a prop plataforma não tem nome (avatar do BKO); só o modo só-Plataforma leva o nome do portal', () => {
    const casca = readFileSync(join(__dirname, 'casca.tsx'), 'utf8');
    expect(casca).toMatch(/filtro: FiltroPlataforma;[^}]*soPlataforma\?: \{ nome: string; fotoDataUrl\?: string \| null \};/);
    expect(casca).not.toMatch(/portal\.nome/);
  });
  it('modo só-Plataforma (sem sessão do BKO): não chama contexto(), só o grupo Plataforma e o avatar do portal', async () => {
    ctx.valor = null; // contexto() quebraria
    const el = (await Casca({ children: null, plataforma: { filtro: { permissoes: ['plataforma.acesso'], perfil: 'administrador' }, soPlataforma: { nome: 'Operação' } } } as never)) as No;
    const raiz = (el.type as (p: unknown) => unknown)(el.props); // CascaSoPlataforma é síncrona
    const mu = achar(raiz, 'MenuUsuario');
    expect(mu).toHaveLength(1);
    expect(mu[0]!.props).toMatchObject({ nome: 'Operação', hrefPerfil: '/plataforma/perfil', hrefSenha: '/plataforma/senha' });
    expect(typeof mu[0]!.props.sair).toBe('function');
    const html = renderToStaticMarkup(raiz as never);
    expect(html).toContain('Plataforma');
    expect(html).toContain('casca-plataforma');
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
  it('/plataforma/perfil só mostra dados próprios sem sessão do BKO; com ela redireciona ao /perfil', () => {
    const page = readFileSync(join(APP, 'plataforma', '(portal)', 'perfil', 'page.tsx'), 'utf8');
    expect(page).toMatch(/temSessaoBko\(\)\) redirect\('\/perfil'\)/);
  });
});
