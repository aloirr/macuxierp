import { beforeEach, describe, expect, it, vi } from 'vitest';

const estado = vi.hoisted(() => ({ cookie: 'tok-config' as string | null }));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (n: string) => (n === 'mx_config' && estado.cookie ? { value: estado.cookie } : undefined),
    delete: vi.fn(),
  }),
}));
vi.mock('next/navigation', () => ({
  redirect: (d: string) => {
    throw new Error(`REDIRECT ${d}`);
  },
}));

import {
  CODIGOS_ERRO_EXCLUIR_EMPRESA_WEB,
  MENSAGENS_EXCLUIR_EMPRESA_WEB,
  codigoEmpresaConfere,
  pedirExcluirEmpresa,
  pedirPreviaExcluirEmpresa,
} from './empresa-excluir';
import { tratarExcluirEmpresa, tratarPreviaExcluirEmpresa } from './empresa-excluir-rotas';

const EMP = '11111111-1111-4111-8111-111111111111';
const chamadas: { url: string; method?: string; h: Record<string, string>; corpo: unknown }[] = [];
let respostaApi: () => Response;
const json = (c: unknown, s = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(c), { status: s, headers: { 'content-type': 'application/json', ...headers } });

const previaOk = (extra: Record<string, unknown> = {}) => ({
  empresa_id: EMP,
  codigo: 'HOMOLOG01',
  pode_excluir: true,
  motivo_bloqueio: null,
  notas_producao: 0,
  notas_homologacao: 1,
  pedidos: 2,
  usuarios: 1,
  ...extra,
});

const exclusaoOk = () => ({
  empresa_id: EMP,
  codigo: 'HOMOLOG01',
  excluida: true,
  apagados: [{ tabela: 'plataforma.tenant', quantidade: 1 }],
});

beforeEach(() => {
  estado.cookie = 'tok-config';
  chamadas.length = 0;
  process.env.MACUXIERP_API_URL = 'https://api.exemplo.invalid';
  respostaApi = () => json(previaOk());
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    chamadas.push({
      url,
      method: init?.method,
      h: Object.fromEntries(new Headers(init?.headers).entries()),
      corpo: init?.body,
    });
    return respostaApi();
  });
});

describe('BFF excluir empresa (empresa-excluir-rotas)', () => {
  it('GET previa chama /v1/plataforma/empresas/:id/excluir/previa e devolve no-store', async () => {
    const r = await tratarPreviaExcluirEmpresa(new Request('http://portal.invalid/x', { method: 'GET' }), EMP);
    expect(r.status).toBe(200);
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(await r.json()).toMatchObject({ ok: true, previa: { pode_excluir: true, codigo: 'HOMOLOG01' } });
    expect(chamadas[0]?.url).toContain(`/v1/plataforma/empresas/${EMP}/excluir/previa`);
    expect((await tratarPreviaExcluirEmpresa(new Request('http://portal.invalid/x', { method: 'POST' }), EMP)).status).toBe(405);
  });

  it('POST excluir valida código/senha e repassa para a API com CSRF', async () => {
    respostaApi = () => json(exclusaoOk());
    const req = new Request('http://portal.invalid/x', {
      method: 'POST',
      body: JSON.stringify({ codigo_confirmacao: '  HOMOLOG01  ', senha: 'SenhaForte!123' }),
    });
    const r = await tratarExcluirEmpresa(req, EMP);
    expect(r.status).toBe(200);
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(await r.json()).toMatchObject({ ok: true, exclusao: { excluida: true } });
    expect(chamadas[0]?.url).toContain(`/v1/plataforma/empresas/${EMP}/excluir`);
    expect(chamadas[0]?.h['x-macuxierp-config']).toBe('1');
    expect(JSON.parse(chamadas[0]?.corpo as string)).toEqual({
      codigo_confirmacao: 'HOMOLOG01',
      senha: 'SenhaForte!123',
    });
  });

  it('recusa código vazio ou senha vazia com 400 sem chamar a API', async () => {
    const rCod = await tratarExcluirEmpresa(
      new Request('http://portal.invalid/x', { method: 'POST', body: JSON.stringify({ codigo_confirmacao: ' ', senha: 'abc' }) }),
      EMP,
    );
    expect(rCod.status).toBe(400);
    const rSen = await tratarExcluirEmpresa(
      new Request('http://portal.invalid/x', { method: 'POST', body: JSON.stringify({ codigo_confirmacao: 'HOMOLOG01', senha: '' }) }),
      EMP,
    );
    expect(rSen.status).toBe(400);
    const rCodLongo = await tratarExcluirEmpresa(
      new Request('http://portal.invalid/x', {
        method: 'POST',
        body: JSON.stringify({ codigo_confirmacao: 'A'.repeat(65), senha: 'SenhaForte!123' }),
      }),
      EMP,
    );
    expect(rCodLongo.status).toBe(400);
    expect(chamadas).toHaveLength(0);
  });

  it('traduz trava fiscal 422, 403 sem permissão, senha errada 400 e limite 429', async () => {
    respostaApi = () => json({ codigo: 'PERFIL_SEM_PERMISSAO', mensagem: 'Sem permissão.' }, 403);
    const rPerm = await tratarPreviaExcluirEmpresa(new Request('http://portal.invalid/x', { method: 'GET' }), EMP);
    expect(rPerm.status).toBe(403);

    respostaApi = () =>
      json({ codigo: CODIGOS_ERRO_EXCLUIR_EMPRESA_WEB.producaoFiscal, mensagem: 'x' }, 422);
    const rProd = await tratarExcluirEmpresa(
      new Request('http://portal.invalid/x', {
        method: 'POST',
        body: JSON.stringify({ codigo_confirmacao: 'PROD01', senha: 'SenhaForte!123' }),
      }),
      EMP,
    );
    expect(rProd.status).toBe(422);
    expect(await rProd.json()).toMatchObject({
      ok: false,
      codigo: CODIGOS_ERRO_EXCLUIR_EMPRESA_WEB.producaoFiscal,
      erro: MENSAGENS_EXCLUIR_EMPRESA_WEB.travaFiscal,
    });

    respostaApi = () =>
      json({ codigo: 'VALIDACAO', mensagem: 'Senha incorreta.', campos: { senha: 'Senha incorreta.' } }, 400);
    const rSen = await tratarExcluirEmpresa(
      new Request('http://portal.invalid/x', {
        method: 'POST',
        body: JSON.stringify({ codigo_confirmacao: 'HOMOLOG01', senha: 'Errada!123' }),
      }),
      EMP,
    );
    expect(rSen.status).toBe(400);
    expect(await rSen.json()).toMatchObject({ ok: false, campos: { senha: expect.any(String) } });

    respostaApi = () => json({ codigo: 'MUITAS_TENTATIVAS', mensagem: 'Muitas tentativas.' }, 429, { 'retry-after': '120' });
    const rLim = await tratarExcluirEmpresa(
      new Request('http://portal.invalid/x', {
        method: 'POST',
        body: JSON.stringify({ codigo_confirmacao: 'HOMOLOG01', senha: 'Errada!123' }),
      }),
      EMP,
    );
    expect(rLim.status).toBe(429);
  });
});

describe('cliente navegador empresa-excluir', () => {
  it('codigoEmpresaConfere ignora espaços e caixa', () => {
    expect(codigoEmpresaConfere(' homolog01 ', 'HOMOLOG01')).toBe(true);
    expect(codigoEmpresaConfere('OUTRA', 'HOMOLOG01')).toBe(false);
  });

  it('pedirPreviaExcluirEmpresa e pedirExcluirEmpresa validam o payload', async () => {
    const prev = await pedirPreviaExcluirEmpresa(EMP, async () => json({ ok: true, previa: previaOk() }));
    expect(prev.ok && prev.valor.pode_excluir).toBe(true);

    const exc = await pedirExcluirEmpresa(EMP, ' HOMOLOG01 ', 'SenhaForte!123', async () =>
      json({ ok: true, exclusao: exclusaoOk() }),
    );
    expect(exc.ok && exc.valor.excluida).toBe(true);
  });
});
