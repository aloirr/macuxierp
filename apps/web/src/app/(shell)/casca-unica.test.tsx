import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { EU_FALSO_TODOS } from '@/lib/falso';

// T-0159 + Fase ERP-1C: Casca única para Superadmin e BKO, sem CascaSoPlataforma.
const ctx = vi.hoisted(() => ({
  valor: null as unknown,
  opcional: undefined as unknown,
  refresh: true,
  tokenConfig: null as string | null,
  euPlat: null as unknown,
  redirectMock: vi.fn(),
}));
vi.mock('@/lib/sessao', () => ({
  contexto: async () => ctx.valor,
  contextoOpcional: async () => (ctx.opcional !== undefined ? ctx.opcional : ctx.valor),
  temRefreshBko: async () => ctx.refresh,
}));
vi.mock('@/lib/config/sessao', () => ({
  tokenConfig: async () => ctx.tokenConfig,
  ROTA_ENCERRAR: '/plataforma/sessao/encerrar',
  ROTA_SEGUNDO_FATOR: '/plataforma/segundo-fator',
  ROTA_SENHA: '/plataforma/senha',
}));
vi.mock('@/lib/config/api', () => ({
  euPlataforma: async () => ctx.euPlat,
}));
vi.mock('next/navigation', () => ({ redirect: ctx.redirectMock, usePathname: () => '/', useSearchParams: () => new URLSearchParams() }));
vi.mock('./nav-lateral', () => ({ NavLateral: () => null }));
vi.mock('./botao-menu', () => ({ BotaoMenu: () => null }));
vi.mock('./aviso-senha-trocada', () => ({ AvisoSenhaTrocada: () => null }));

type No = { type: unknown; props: Record<string, unknown> };
let Casca: (p: { children: unknown; plataforma?: Record<string, unknown> }) => Promise<unknown>;
beforeAll(async () => { Casca = (await import('./casca')).Casca as unknown as typeof Casca; }, 30_000);
beforeEach(() => {
  ctx.valor = null;
  ctx.opcional = undefined;
  ctx.refresh = true;
  ctx.tokenConfig = null;
  ctx.euPlat = null;
  ctx.redirectMock.mockReset();
});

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
async function monta(plataforma?: Record<string, unknown>) {
  ctx.valor = { eu, filial };
  const raiz = await Casca({ children: null, ...(plataforma ? { plataforma } : {}) });
  return { raiz, html: renderToStaticMarkup(raiz as never) };
}

describe('Casca única unificada (BKO e Superadmin na mesma raiz /)', () => {
  it('com sessão BKO própria (mx_refresh): MenuUsuario recebe as MESMAS props nas duas áreas (/perfil, /senha e sairAction)', async () => {
    const bko = achar((await monta()).raiz, 'MenuUsuario');
    const plat = achar((await monta({ filtro: { permissoes: ['plataforma.acesso'], perfil: 'administrador' } })).raiz, 'MenuUsuario');
    expect(bko).toHaveLength(1);
    expect(plat).toHaveLength(1);
    expect(plat[0]!.props).toEqual(bko[0]!.props);
    expect(bko[0]!.props).toMatchObject({ nome: eu.usuario.nome, detalhe: 'Administrador', hrefPerfil: '/perfil', hrefSenha: '/senha', comDestino: true });
    expect(typeof bko[0]!.props.sair).toBe('function');
  });
  it('usuário comum (sem mx_config) na raiz "/": NÃO vê grupo Plataforma, vê SinoTopo e não há selo Plataforma', async () => {
    ctx.valor = { eu: { ...EU_FALSO_TODOS, empresa: { ...EU_FALSO_TODOS.empresa, slug: 'cliente-demo' }, acesso_config: false }, filial };
    const raiz = await Casca({ children: null });
    const nav = achar(raiz, 'NavLateral')[0]!;
    const grupos = nav.props.grupos as { id: string }[];
    expect(grupos.map((g) => g.id)).not.toContain('plataforma');
    expect(grupos.map((g) => g.id)).toContain('cadastros');
    expect(nav.props.modo).toBe('bko');
    expect(achar(raiz, 'SinoTopo')).toHaveLength(1);
    expect(renderToStaticMarkup(raiz as never)).not.toContain('Plataforma');
  });
  it.each([
    ['superadmin', ['plataforma.notificacoes'], true],
    ['administrador', [], false],
    ['consulta_equipe', ['plataforma.notificacoes'], false],
  ] as const)('sino do portal respeita o menu e a autorização de %s, sem usar o sino da empresa', async (perfil, permissoes, liberado) => {
    ctx.refresh = false;
    const raiz = await Casca({ children: null, plataforma: { filtro: { perfil, permissoes } } });
    const html = renderToStaticMarkup(raiz as never);
    expect(achar(raiz, 'SinoTopo')).toHaveLength(0);
    expect(html.includes('aria-label="Comunicados da plataforma"')).toBe(liberado);
    if (liberado) expect(html).toContain('href="/plataforma/notificacoes"');
    expect(html).not.toContain('mx-sino-ponto');
  });

  it('Superadmin na raiz "/" com empresa ativa: Casca única mostra módulos da empresa ativa + Plataforma (links diretos) e oculta SinoTopo', async () => {
    ctx.refresh = false;
    ctx.tokenConfig = 'tok-sa';
    const empCliente = { ...EU_FALSO_TODOS.empresa, id: '11111111-1111-4111-8111-111111111111', slug: 'acme', razao_social: 'Acme Ltda' };
    ctx.euPlat = {
      superadmin: { id: 'sa-1', nome: 'Operação', perfil: 'superadmin', foto_data_url: null },
      deve_trocar_senha: false,
      permissoes: ['plataforma.empresas', 'plataforma.acesso', 'plataforma.perfis'],
      empresa_ativa: { id: empCliente.id, slug: 'acme', nome: 'Acme Ltda', codigo: 'AM0001', situacao: 'ativo' },
      empresas: [{ id: empCliente.id, slug: 'acme', nome: 'Acme Ltda', codigo: 'AM0001', situacao: 'ativo' }],
    };
    ctx.valor = { eu: { ...EU_FALSO_TODOS, empresa: empCliente, acesso_config: true }, filial };
    const raiz = await Casca({ children: null });
    const nav = achar(raiz, 'NavLateral')[0]!;
    const grupos = nav.props.grupos as { id: string }[];
    expect(grupos.map((g) => g.id)).toEqual(['acesso', 'cadastros', 'empresa', 'faturamento', 'parametros', 'plataforma', 'vendas']);
    expect(nav.props.modo).toBe('portal');
    expect(achar(raiz, 'SinoTopo')).toHaveLength(0);
    const mu = achar(raiz, 'MenuUsuario')[0]!;
    expect(mu.props).toMatchObject({ nome: 'Operação', detalhe: 'Plataforma', hrefPerfil: '/perfil', hrefSenha: '/plataforma/senha', comDestino: false });
  });
  it('Superadmin em /plataforma/banco-dados com mx_config válido e mx_acesso expirado (após 15 min): NÃO redireciona para "/" nem para /sessao/renovar', async () => {
    ctx.refresh = false;
    ctx.opcional = null; // simula mx_acesso expirado após 15 min
    ctx.valor = null;
    const empAtiva = { id: '11111111-1111-4111-8111-111111111111', slug: 'acme', nome: 'Acme Ltda', codigo: 'AM0001', situacao: 'ativo' as const };
    const raiz = await Casca({
      children: <section data-tela="banco-dados">Banco de Dados</section>,
      plataforma: {
        filtro: { permissoes: ['plataforma.empresas', 'plataforma.acesso'], perfil: 'superadmin' },
        operador: { nome: 'Operação', fotoDataUrl: null },
        empresaAtiva: empAtiva,
        empresas: [empAtiva],
      },
    });
    expect(ctx.redirectMock).not.toHaveBeenCalled();
    const nav = achar(raiz, 'NavLateral')[0]!;
    const grupos = nav.props.grupos as { id: string }[];
    expect(grupos.map((g) => g.id)).toEqual(['plataforma']);
    expect(nav.props.modo).toBe('portal');
    const html = renderToStaticMarkup(raiz as never);
    expect(html).toContain('data-tela="banco-dados"');
    expect(html).toContain('Banco de Dados');
  });
  it('Superadmin sem nenhuma empresa cadastrada: Casca única não chama contexto(), exibe apenas Plataforma e oculta SinoTopo', async () => {
    ctx.refresh = false;
    ctx.valor = null; // contexto() quebraria se fosse chamado
    const raiz = await Casca({
      children: null,
      plataforma: {
        filtro: { permissoes: ['plataforma.acesso'], perfil: 'administrador' },
        operador: { nome: 'Operação' },
        empresaAtiva: null,
        empresas: [],
      },
    });
    const nav = achar(raiz, 'NavLateral')[0]!;
    const grupos = nav.props.grupos as { id: string }[];
    expect(grupos.map((g) => g.id)).toEqual(['plataforma']);
    expect(nav.props.modo).toBe('portal');
    expect(achar(raiz, 'SinoTopo')).toHaveLength(0);
    const mu = achar(raiz, 'MenuUsuario');
    expect(mu).toHaveLength(1);
    expect(mu[0]!.props).toMatchObject({ nome: 'Operação', hrefPerfil: '/perfil', hrefSenha: '/plataforma/senha' });
    const html = renderToStaticMarkup(raiz as never);
    expect(html).toContain('Plataforma');
    expect(html).toContain('casca-plataforma');
  });
  it('não existe mais CascaSoPlataforma em casca.tsx', () => {
    const casca = readFileSync(join(__dirname, 'casca.tsx'), 'utf8');
    expect(casca).not.toContain('CascaSoPlataforma');
    expect(casca).not.toMatch(/soPlataforma/);
    expect(casca).not.toMatch(/portal\.nome/);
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
  it('/plataforma/perfil redireciona permanentemente para a tela canônica /perfil (Fase ERP-1D)', () => {
    const page = readFileSync(join(APP, 'plataforma', '(portal)', 'perfil', 'page.tsx'), 'utf8');
    expect(page).toMatch(/permanentRedirect\('\/perfil'\)/);
  });
});
