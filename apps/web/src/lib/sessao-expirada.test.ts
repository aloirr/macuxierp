import { afterEach, describe, expect, it, vi } from 'vitest';
import { MENSAGEM_SESSAO_INATIVIDADE, MENSAGEM_SESSAO_LIMITE } from '@macuxierp/platform-sdk';
import { mensagemDoAvisoSessao, motivoDoCorpo, urlExpirou } from './sessao-expirada';

describe('T-0141: mensagem da sessão expirada no login', () => {
  it('?aviso= vira a mensagem do SDK; outro valor não mostra nada', () => {
    expect(mensagemDoAvisoSessao('sessao-expirada')).toBe(MENSAGEM_SESSAO_INATIVIDADE);
    expect(mensagemDoAvisoSessao('sessao-limite')).toBe(MENSAGEM_SESSAO_LIMITE);
    expect(mensagemDoAvisoSessao(['sessao-limite'])).toBe(MENSAGEM_SESSAO_LIMITE);
    expect(mensagemDoAvisoSessao('senha-trocada')).toBeUndefined();
    expect(mensagemDoAvisoSessao(undefined)).toBeUndefined();
  });
  it('motivo do corpo 401 SESSAO_EXPIRADA, e só dele', () => {
    const corpo = (motivo: string) => ({ codigo: 'SESSAO_EXPIRADA', mensagem: 'x', detalhes: { motivo } });
    expect(motivoDoCorpo(corpo('limite'))).toBe('limite');
    expect(motivoDoCorpo(corpo('inatividade'))).toBe('inatividade');
    expect(motivoDoCorpo({ codigo: 'NAO_AUTENTICADO', mensagem: 'x' })).toBeNull();
    expect(motivoDoCorpo(null)).toBeNull();
  });
  it('o /config sai por uma rota sob /config (path do cookie)', () => {
    expect(urlExpirou('bko', 'limite')).toBe('/sessao/expirou?motivo=limite');
    expect(urlExpirou('config', 'inatividade')).toBe('/plataforma/sessao/expirou?motivo=inatividade');
  });
});

describe('T-0141: refresh e redirecionamento', () => {
  const enviados: { url: string; headers: Record<string, string> }[] = [];
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.doUnmock('next/headers'); enviados.length = 0; });

  async function carregar(status: number, corpo: unknown) {
    vi.resetModules();
    vi.stubEnv('MACUXIERP_API_URL', 'https://api.exemplo.invalid');
    vi.doMock('next/headers', () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }));
    vi.stubGlobal('fetch', async (url: string, init: { headers: Record<string, string> }) => {
      enviados.push({ url, headers: init.headers });
      return new Response(JSON.stringify(corpo), { status });
    });
    return import('./api');
  }
  const expirada = (motivo: string) => ({ codigo: 'SESSAO_EXPIRADA', mensagem: 'x', detalhes: { motivo } });

  it('o refresh manda o cabeçalho de segundo plano (não conta como uso)', async () => {
    const { renovarComMotivo } = await carregar(401, expirada('inatividade'));
    await renovarComMotivo('macuxierp_refresh=t');
    expect(enviados[0]!.headers['x-macuxi-segundo-plano']).toBe('1');
  });
  it('401 SESSAO_EXPIRADA devolve o motivo; 401 comum devolve null; renovar() segue null nos dois', async () => {
    let m = await carregar(401, expirada('limite'));
    expect(await m.renovarComMotivo('r')).toEqual({ expirou: 'limite' });
    expect(await m.renovar('r')).toBeNull();
    m = await carregar(401, { codigo: 'NAO_AUTENTICADO', mensagem: 'x' });
    expect(await m.renovarComMotivo('r')).toBeNull();
  });

  it('a rota /sessao/renovar leva ao login com o aviso do motivo e apaga os cookies', async () => {
    vi.resetModules();
    vi.doMock('@/lib/api', () => ({ ApiIndisponivel: class extends Error {}, buscarEu: vi.fn(), renovarComMotivo: vi.fn(async () => ({ expirou: 'inatividade' })) }));
    vi.doMock('@/lib/config/api', () => ({ emitirTokenEmpresaPlataforma: vi.fn() }));
    const { GET } = await import('../app/sessao/renovar/route');
    const r = await GET({ cookies: { get: (n: string) => (n === 'mx_refresh' ? { value: 'macuxierp_refresh=t' } : undefined) } } as never);
    expect(r.headers.get('location')).toBe('/?aviso=sessao-expirada');
    expect(r.headers.getSetCookie().join(' ')).toContain('mx_refresh=;');
    vi.doUnmock('@/lib/api');
    vi.doUnmock('@/lib/config/api');
  }, 15_000);
  it('Fase ERP-1C: /sessao/renovar sem mx_refresh mas com mx_config renova mx_acesso efêmero via token-empresa (sem gravar mx_refresh)', async () => {
    vi.resetModules();
    const emitir = vi.fn(async () => ({
      token_acesso: 'jwt-renovado',
      expira_em_segundos: 900,
      empresa_id: '11111111-1111-4111-8111-111111111111',
      perfil: 'administrador',
    }));
    const buscarEu = vi.fn(async () => ({ empresa: { id: '11111111-1111-4111-8111-111111111111' } }));
    vi.doMock('@/lib/api', () => ({ ApiIndisponivel: class extends Error {}, buscarEu, renovarComMotivo: vi.fn() }));
    vi.doMock('@/lib/config/api', () => ({ emitirTokenEmpresaPlataforma: emitir }));
    const { GET } = await import('../app/sessao/renovar/route');
    const r = await GET({
      nextUrl: new URL('http://x/sessao/renovar?destino=/cadastros/produtos'),
      cookies: { get: (n: string) => (n === 'mx_config' ? { value: 'tok-sa' } : undefined) },
    } as never);
    expect(emitir).toHaveBeenCalledWith('tok-sa');
    expect(buscarEu).toHaveBeenCalledWith('jwt-renovado');
    expect(r.headers.get('location')).toBe('/cadastros/produtos');
    const cookies = r.headers.getSetCookie().join(' ');
    expect(cookies).toContain('mx_acesso=jwt-renovado');
    expect(cookies).not.toContain('mx_refresh=');
    vi.doUnmock('@/lib/api');
    vi.doUnmock('@/lib/config/api');
  }, 15_000);
  it('a rota /sessao/expirou usa o motivo; sem motivo válido, inatividade', async () => {
    vi.resetModules();
    const { GET } = await import('../app/sessao/expirou/route');
    const com = (q: string) => GET({ nextUrl: new URL(`http://x/sessao/expirou${q}`) } as never);
    expect((await com('?motivo=limite')).headers.get('location')).toBe('/?aviso=sessao-limite');
    expect((await com('?motivo=qualquer')).headers.get('location')).toBe('/?aviso=sessao-expirada');
  });
});
