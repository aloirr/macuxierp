import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import config, { ROTAS_ANTIGAS_DO_LOGIN } from '../../next.config';

const cookies = vi.hoisted(() => ({ valores: {} as Record<string, string> }));
const consultarEstadoSetupMock = vi.hoisted(() => vi.fn(async () => null as { modo: string } | null));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: (n: string) => (cookies.valores[n] ? { value: cookies.valores[n] } : undefined) }) }));
vi.mock('next/navigation', () => ({ redirect: vi.fn((c: string) => { throw new Error(`REDIRECT ${c}`); }) }));
vi.mock('@/lib/setup/api', () => ({ consultarEstadoSetupSilencioso: consultarEstadoSetupMock }));
vi.mock('./login/tela', () => ({ TelaLogin: () => <main>Acesse sua conta<input name="empresa" /></main> }));
vi.mock('./(shell)/casca', () => ({ Casca: ({ children }: { children: unknown }) => <div data-casca>{children as never}</div> }));

vi.mock('./(shell)/inicio', () => ({ Inicio: () => <h1>Início</h1> }));

import Raiz, { generateMetadata } from './page';

beforeEach(() => {
  cookies.valores = {};
  consultarEstadoSetupMock.mockReset();
  consultarEstadoSetupMock.mockResolvedValue(null);
});

describe('"/" é o login sem sessão e a Casca única (BKO e Superadmin) com sessão (Fase ERP-1C)', () => {
  it('sem cookie e fora de primeira configuração: mostra o login, sem redirect', async () => {
    const h = renderToStaticMarkup(await Raiz());
    expect(h).toContain('Acesse sua conta');
    expect(h).toContain('name="empresa"');
    expect(h).not.toContain('data-casca');
    expect(await generateMetadata()).toEqual({ title: 'Acesse sua conta' });
  });
  it('sem cookie e em modo primeira_configuracao: redireciona automaticamente para /primeira-configuracao', async () => {
    consultarEstadoSetupMock.mockResolvedValue({ modo: 'primeira_configuracao' });
    await expect(Raiz()).rejects.toThrow('REDIRECT /primeira-configuracao');
  });
  it('sem cookie e em modo manutencao_banco: permanece no login e nunca redireciona para o assistente', async () => {
    consultarEstadoSetupMock.mockResolvedValue({ modo: 'manutencao_banco' });
    const h = renderToStaticMarkup(await Raiz());
    expect(h).toContain('Acesse sua conta');
  });
  it.each(['mx_acesso', 'mx_refresh', 'mx_config'])('com o cookie %s: renderiza Casca + Início diretamente na raiz "/" (sem desvio para /plataforma/inicio)', async (nome) => {
    cookies.valores = { [nome]: 'x' };
    const h = renderToStaticMarkup(await Raiz());
    expect(h).toContain('data-casca');
    expect(h).toContain('Início');
    expect(h).not.toContain('name="empresa"');
    expect(await generateMetadata()).toEqual({});
  });
  it('/login e /config/entrar redirecionam em 308 (permanent) para "/"', async () => {
    expect(ROTAS_ANTIGAS_DO_LOGIN).toEqual(['/login', '/config/entrar']);
    // Os dois primeiros são do login; o resto é do menu único (T-0152, `redirects.test.ts`).
    expect((await config.redirects!()).slice(0, 2)).toEqual([{ source: '/login', destination: '/', permanent: true }, { source: '/config/entrar', destination: '/', permanent: true }]);
  });
});
