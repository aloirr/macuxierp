import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Estoura 5 s sob a carga do turbo (T-0021).
vi.setConfig({ testTimeout: 15000 });

describe('T-0141: 401 SESSAO_EXPIRADA numa rota comum leva o motivo', () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.doUnmock('next/headers'); });
  async function com401(corpo: unknown) {
    vi.resetModules();
    vi.stubEnv('MACUXIERP_API_URL', 'https://api.exemplo.invalid');
    vi.doMock('next/headers', () => ({ headers: async () => new Headers() }));
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify(corpo), { status: 401 }));
    return import('./api');
  }
  it('com o corpo de expiração: NaoAutenticado com o motivo', async () => {
    const { buscarEu } = await com401({ codigo: 'SESSAO_EXPIRADA', mensagem: 'x', detalhes: { motivo: 'inatividade' } });
    await expect(buscarEu('t')).rejects.toMatchObject({ name: 'NaoAutenticado', expirou: 'inatividade' });
  });
  it('401 comum: sem motivo (segue para o refresh)', async () => {
    const { buscarEu } = await com401({ codigo: 'NAO_AUTENTICADO', mensagem: 'x' });
    await expect(buscarEu('t')).rejects.toMatchObject({ name: 'NaoAutenticado', expirou: undefined });
  });
});

describe('BFF: prova e IP do cliente (T-0050)', () => {
  const SEGREDO = 'segredo-de-teste-bff';
  let cabecalhosDoPedido: Headers | null;
  let enviados: Record<string, string>[];

  async function carregarBff(segredo: string | undefined) {
    vi.resetModules();
    vi.stubEnv('MACUXIERP_API_URL', 'https://api.exemplo.invalid');
    vi.stubEnv('MACUXIERP_SEGREDO_BFF', segredo ?? '');
    vi.doMock('next/headers', () => ({
      headers: async () => {
        if (!cabecalhosDoPedido) throw new Error('fora de um pedido');
        return cabecalhosDoPedido;
      },
    }));
    vi.stubGlobal('fetch', async (_u: string, init: { headers: Record<string, string> }) => {
      enviados.push(init.headers);
      return new Response('{}');
    });
    return import('./api');
  }
  beforeEach(() => {
    enviados = [];
    cabecalhosDoPedido = new Headers({ 'cf-connecting-ip': '203.0.113.9' });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.doUnmock('next/headers');
  });

  it('manda a prova com o segredo e o IP do cf-connecting-ip', async () => {
    const { buscarNaApi } = await carregarBff(SEGREDO);
    await buscarNaApi('/v1/x', { headers: { authorization: 'Bearer t' } });
    expect(enviados[0]).toMatchObject({ authorization: 'Bearer t', 'x-macuxierp-bff': SEGREDO, 'x-macuxierp-ip-cliente': '203.0.113.9' });
  });
  it('aceita IPv6', async () => {
    cabecalhosDoPedido = new Headers({ 'cf-connecting-ip': '2001:db8::1' });
    const { buscarNaApi } = await carregarBff(SEGREDO);
    await buscarNaApi('/v1/x', {});
    expect(enviados[0]?.['x-macuxierp-ip-cliente']).toBe('2001:db8::1');
  });
  it('IP inválido ou ausente é omitido', async () => {
    const { buscarNaApi } = await carregarBff(SEGREDO);
    cabecalhosDoPedido = new Headers({ 'cf-connecting-ip': 'nao-e-ip' });
    await buscarNaApi('/v1/x', {});
    cabecalhosDoPedido = new Headers();
    await buscarNaApi('/v1/x', {});
    expect(enviados.map((h) => h['x-macuxierp-ip-cliente'])).toEqual([undefined, undefined]);
    expect(enviados[0]?.['x-macuxierp-bff']).toBe(SEGREDO);
  });
  it('segredo ausente ou vazio: sem prova', async () => {
    const { buscarNaApi } = await carregarBff(undefined);
    await buscarNaApi('/v1/x', {});
    expect(enviados[0]).not.toHaveProperty('x-macuxierp-bff');
  });
  it('fora de um pedido (headers() lança): segue sem o IP', async () => {
    cabecalhosDoPedido = null;
    const { buscarNaApi } = await carregarBff(SEGREDO);
    await buscarNaApi('/v1/x', {});
    expect(enviados[0]).toEqual({ 'x-macuxierp-bff': SEGREDO });
  });
  it('x-macuxierp-* forjado no init é descartado ou sobrescrito; o CSRF do portal segue', async () => {
    const { buscarNaApi } = await carregarBff(SEGREDO);
    await buscarNaApi('/v1/x', { headers: { 'X-Macuxierp-Bff': 'forjado', 'x-macuxierp-ip-cliente': '6.6.6.6', 'x-macuxierp-outro': 'y', 'x-macuxierp-config': '1' } });
    expect(enviados[0]).toEqual({ 'x-macuxierp-config': '1', 'x-macuxierp-bff': SEGREDO, 'x-macuxierp-ip-cliente': '203.0.113.9' });
  });
  it('o login único leva os dois', async () => {
    await carregarBff(SEGREDO);
    const { loginUnico } = await import('./login-unico');
    await loginUnico({ email: 'a@exemplo.invalid', senha: 'x' });
    expect(enviados[0]).toMatchObject({ 'x-macuxierp-bff': SEGREDO, 'x-macuxierp-ip-cliente': '203.0.113.9' });
  });
});
