import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CABECALHO_CSRF_CONFIG, MENSAGEM_SESSAO_INATIVIDADE, MENSAGEM_SESSAO_LIMITE } from '@macuxierp/platform-sdk';

vi.mock('../app/login/entrar', () => ({ entrarAction: vi.fn() }));
vi.mock('../app/login/esqueci', () => ({ pedirEsqueciAction: vi.fn() }));
vi.mock('next/navigation', () => ({ redirect: vi.fn() }));

import { VisaoLogin } from '../app/login/formulario';

const fonte = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');

describe('T-0141: onde o aviso e a mensagem entram', () => {
  it('o login mostra a mensagem de inatividade ou do limite, só do SDK, e nada sem aviso', () => {
    const v = { email: '', senha: '' };
    expect(renderToStaticMarkup(<VisaoLogin valores={v} aviso={MENSAGEM_SESSAO_INATIVIDADE} />)).toContain('Sua sessão expirou por inatividade.');
    expect(renderToStaticMarkup(<VisaoLogin valores={v} aviso={MENSAGEM_SESSAO_LIMITE} />)).toContain(MENSAGEM_SESSAO_LIMITE);
    expect(renderToStaticMarkup(<VisaoLogin valores={v} />)).not.toContain('faixa-aviso');
  });
  it('AvisoSessao montado uma única vez na Casca unificada (config para plataforma, bko para tenant)', () => {
    expect(fonte('../app/(shell)/casca.tsx')).toContain("<AvisoSessao app={dadosPlataforma ? 'config' : 'bko'} />");
    expect(fonte('../app/plataforma/(portal)/layout.tsx')).not.toContain('<AvisoSessao');
  });
  it('a página "/" lê ?aviso= (e a tela de login não lê searchParams)', () => {
    expect(fonte('../app/page.tsx')).toContain('mensagemDoAvisoSessao((await searchParams)?.aviso)');
    expect(fonte('../app/login/tela.tsx')).not.toContain('searchParams');
  });
  it('consulta periódica em segundo plano manda o cabeçalho: nenhum setInterval chama a API fora do aviso', () => {
    expect(fonte('./sessao-situacao.ts')).toContain('CABECALHO_SEGUNDO_PLANO');
    expect(fonte('../components/sessao/aviso-sessao.tsx')).not.toMatch(/setInterval\([^)]*fetch/);
  });
});

describe('T-0141: consulta da situação e do "Continuar"', () => {
  const enviados: { url: string; init: { method: string; headers: Record<string, string> } }[] = [];
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.doUnmock('next/headers'); enviados.length = 0; });

  async function carregar(status: number, corpo: unknown) {
    vi.resetModules();
    vi.stubEnv('MACUXIERP_API_URL', 'https://api.exemplo.invalid');
    vi.doMock('next/headers', () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }));
    vi.stubGlobal('fetch', async (url: string, init: { method: string; headers: Record<string, string> }) => {
      enviados.push({ url, init });
      return new Response(JSON.stringify(corpo), { status });
    });
    return import('./sessao-situacao');
  }
  const situacao = {
    iniciada_em: '2026-11-30T08:00:00Z', ultimo_uso_em: '2026-11-30T11:30:00Z', expira_ociosa_em: '2026-11-30T12:30:00Z',
    expira_maxima_em: '2026-11-30T20:00:00Z', agora: '2026-11-30T12:00:00Z',
  };

  it('GET da situação vai em segundo plano, na rota do SDK, com a prova do cookie', async () => {
    const { consultarSessao } = await carregar(200, situacao);
    const r = await consultarSessao('bko', 'GET', 'macuxierp_refresh=t');
    expect(r.tipo).toBe('ok');
    expect(enviados[0]!.url).toContain('/v1/auth/sessao');
    expect(enviados[0]!.init.headers['x-macuxi-segundo-plano']).toBe('1');
  });
  it('POST do "Continuar" no /config leva o CSRF e não vai em segundo plano', async () => {
    const { consultarSessao } = await carregar(200, situacao);
    await consultarSessao('config', 'POST', 'macuxierp_config=t');
    expect(enviados[0]!.url).toContain('/v1/plataforma/auth/sessao/continuar');
    expect(enviados[0]!.init.method).toBe('POST');
    expect(enviados[0]!.init.headers['x-macuxi-segundo-plano']).toBeUndefined();
    expect(enviados[0]!.init.headers[CABECALHO_CSRF_CONFIG]).toBe('1');
  });
  it('401 SESSAO_EXPIRADA vira o motivo; sem prova nem chama a API', async () => {
    const { consultarSessao } = await carregar(401, { codigo: 'SESSAO_EXPIRADA', mensagem: 'x', detalhes: { motivo: 'limite' } });
    expect(await consultarSessao('bko', 'POST', 'macuxierp_refresh=t')).toEqual({ tipo: 'expirou', motivo: 'limite' });
    expect(await consultarSessao('bko', 'GET', null)).toEqual({ tipo: 'sem-sessao' });
    expect(enviados).toHaveLength(1);
  });
});
