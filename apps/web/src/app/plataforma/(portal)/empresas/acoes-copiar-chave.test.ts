import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const estado = vi.hoisted(() => ({ cookie: 'tok' as string | undefined }));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: (n: string) => (n === 'mx_config' && estado.cookie ? { value: estado.cookie } : undefined), delete: vi.fn() }) }));
vi.mock('next/navigation', () => ({ redirect: (d: string) => { throw new Error(`REDIRECT ${d}`); } }));
const revalidar = vi.hoisted(() => vi.fn());
vi.mock('next/cache', () => ({ revalidatePath: revalidar }));

import { copiarChaveEntradaAcao, copiarChaveFdvAcao } from './acoes-copiar-chave';

const ID = '11111111-1111-4111-8111-111111111111';
const SENHA = 'Senha-Do-Admin-123';
const CHAVE = 'Zx9Qk-chave-integracao-0123456789abcdefghijklmn';
const chamadas: { url: string; metodo: string; corpo: string; h: Record<string, string> }[] = [];
let resposta: () => Response;
const json = (c: unknown, s = 200, h: Record<string, string> = {}) => new Response(JSON.stringify(c), { status: s, headers: { 'content-type': 'application/json', ...h } });

beforeEach(() => {
  estado.cookie = 'tok';
  chamadas.length = 0;
  revalidar.mockReset();
  process.env.MACUXIERP_API_URL = 'https://api.exemplo.invalid';
  vi.stubGlobal('fetch', async (url: string, init: { method: string; body?: string; headers: Record<string, string> }) => {
    chamadas.push({ url, metodo: init.method, corpo: init.body ?? '', h: init.headers });
    return resposta();
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('Copiar chave (T-0143, ADR 0024, RN-CORE-42)', () => {
  it('entrada: POST com a senha só no corpo, anti-CSRF, sem Idempotency-Key, sem segredo na URL e sem revalidar', async () => {
    resposta = () => json({ chave: CHAVE });
    const r = await copiarChaveEntradaAcao(ID, ' erp-cliente ', SENHA);
    expect(r).toEqual({ ok: true, valor: { chave: CHAVE } });
    expect(chamadas[0]).toMatchObject({ metodo: 'POST', corpo: JSON.stringify({ conector_id: 'erp-cliente', senha: SENHA }) });
    expect(chamadas[0]?.url).toBe(`https://api.exemplo.invalid/v1/plataforma/empresas/${ID}/entrada/credencial/copiar`);
    expect(chamadas[0]?.url).not.toContain(SENHA);
    expect(chamadas[0]?.h['x-macuxierp-config']).toBe('1');
    expect(chamadas[0]?.h['idempotency-key']).toBeUndefined();
    expect(revalidar).not.toHaveBeenCalled();
  });
  it('FDV: POST só com a senha', async () => {
    resposta = () => json({ chave: CHAVE });
    expect(await copiarChaveFdvAcao(ID, SENHA)).toEqual({ ok: true, valor: { chave: CHAVE } });
    expect(chamadas[0]).toMatchObject({ metodo: 'POST', corpo: JSON.stringify({ senha: SENHA }) });
    expect(chamadas[0]?.url).toBe(`https://api.exemplo.invalid/v1/plataforma/empresas/${ID}/integracao-fdv/credencial/copiar`);
  });
  it('senha vazia e código inválido saem antes da API', async () => {
    expect(await copiarChaveFdvAcao(ID, '')).toMatchObject({ ok: false, campos: { senha: 'Digite a sua senha.' } });
    expect(await copiarChaveEntradaAcao(ID, 'tem espaço', SENHA)).toMatchObject({ ok: false });
    expect(chamadas).toHaveLength(0);
  });
  it('400: senha errada vai para o campo, com texto fixo', async () => {
    resposta = () => json({ codigo: 'VALIDACAO', mensagem: 'x' }, 400);
    expect(await copiarChaveFdvAcao(ID, SENHA)).toMatchObject({ ok: false, campos: { senha: 'Senha incorreta. Confira e tente de novo.' } });
  });
  it('422 RN-CORE-42: "Troque uma vez para poder copiar depois."', async () => {
    resposta = () => json({ codigo: 'RN-CORE-42', mensagem: 'Troque uma vez para poder copiar depois.' }, 422);
    expect(await copiarChaveEntradaAcao(ID, 'erp', SENHA)).toMatchObject({ ok: false, erro: 'Troque uma vez para poder copiar depois.' });
  });
  it('429: o tempo de espera vem do Retry-After; sem ele, texto sem tempo', async () => {
    resposta = () => json({ codigo: 'LIMITE' }, 429, { 'retry-after': '45' });
    expect(await copiarChaveFdvAcao(ID, SENHA)).toMatchObject({ ok: false, erro: 'Muitas tentativas. Aguarde 45 segundos e tente de novo.' });
    resposta = () => json({ codigo: 'LIMITE' }, 429, { 'retry-after': '600' });
    expect(await copiarChaveFdvAcao(ID, SENHA)).toMatchObject({ ok: false, erro: 'Muitas tentativas. Aguarde 10 minutos e tente de novo.' });
    resposta = () => json({}, 429);
    expect(await copiarChaveFdvAcao(ID, SENHA)).toMatchObject({ ok: false, erro: 'Muitas tentativas. Aguarde um pouco e tente de novo.' });
  });
  it('503 (com ou sem código) e 403: textos fixos, nunca a mensagem da API', async () => {
    resposta = () => json({ codigo: 'INDISPONIVEL', mensagem: 'MACUXIERP_CHAVE_INTEGRACAO ausente' }, 503);
    const a = await copiarChaveFdvAcao(ID, SENHA);
    expect(a).toMatchObject({ ok: false, erro: 'Copiar chave está indisponível no servidor agora. Avise o responsável pelo servidor.' });
    expect(JSON.stringify(a)).not.toContain('MACUXIERP');
    resposta = () => new Response('', { status: 503 });
    expect(await copiarChaveFdvAcao(ID, SENHA)).toMatchObject({ ok: false, erro: expect.stringContaining('indisponível') });
    resposta = () => json({ codigo: 'SEM_PERMISSAO' }, 403);
    expect(await copiarChaveFdvAcao(ID, SENHA)).toMatchObject({ ok: false, erro: 'Você não tem permissão para esta ação.' });
  });
  it('a senha nunca aparece no erro nem no log', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const info = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    resposta = () => json({ codigo: 'VALIDACAO' }, 400);
    const r = await copiarChaveEntradaAcao(ID, 'erp', SENHA);
    expect(JSON.stringify(r)).not.toContain(SENHA);
    expect(JSON.stringify([...log.mock.calls, ...info.mock.calls])).not.toContain(SENHA);
    log.mockRestore();
    info.mockRestore();
  });
  it('sessão vencida (401) volta ao login', async () => {
    resposta = () => json({}, 401);
    await expect(copiarChaveFdvAcao(ID, SENHA)).rejects.toThrow(/REDIRECT/);
  });
});
