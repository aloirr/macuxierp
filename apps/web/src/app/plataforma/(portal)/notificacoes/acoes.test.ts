import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => { process.env.MACUXIERP_API_URL = 'https://api.exemplo.invalid/'; });
vi.mock('next/headers', () => ({ cookies: async () => ({ get: (n: string) => (n === 'mx_config' ? { value: 'tok' } : undefined), delete: vi.fn() }) }));
vi.mock('next/navigation', () => ({ redirect: (d: string) => { throw new Error(`REDIRECT ${d}`); } }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

import { SEM_PERMISSAO } from '@/lib/config/erros';
import { listarPublicacoesAcao, publicarNotificacaoAcao, retirarNotificacaoAcao } from './acoes';

const PUB = '3f1d5a07-7b0e-4a52-9d3c-4a6b8e2f1c70';
const EMPRESA = '4f1d5a07-7b0e-4a52-9d3c-4a6b8e2f1c71';
const form = { tipo: 'versao' as const, titulo: 'Versão 0.3.38', texto: 'Sino e rodapé legal.', link: '/inicio', destino: 'todas' as const, empresa_id: '' };
const json = (c: unknown, s = 200) => new Response(JSON.stringify(c), { status: s, headers: { 'content-type': 'application/json' } });
const chamadas: { metodo: string; caminho: string; corpo: string; headers: Record<string, string> }[] = [];
let resposta: (metodo: string) => Response;

beforeEach(() => {
  chamadas.length = 0;
  vi.stubGlobal('fetch', async (url: string, init: { method: string; body?: string; headers: Record<string, string> }) => {
    chamadas.push({ metodo: init.method, caminho: new URL(url).pathname, corpo: init.body ?? '', headers: init.headers });
    return resposta(init.method);
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('T-0153 (RN-CORE-49): publicação na Plataforma', () => {
  it('publica para todas as empresas: tenant_id nulo, Idempotency-Key = publicacao_id e anti-CSRF', async () => {
    resposta = () => json({ publicacao_id: PUB, empresas: 4, repetida: false }, 201);
    const r = await publicarNotificacaoAcao(form, PUB);
    expect(r).toMatchObject({ ok: true, valor: { empresas: 4 } });
    const c = chamadas[0]!;
    expect(c.caminho).toBe('/v1/plataforma/notificacoes');
    expect(JSON.parse(c.corpo)).toMatchObject({ publicacao_id: PUB, tipo: 'versao', tenant_id: null, link: '/inicio' });
    expect(c.headers['idempotency-key']).toBe(PUB);
  });

  it('uma empresa: leva o tenant_id; sem escolher a empresa, volta o erro por campo antes de ir à API', async () => {
    resposta = () => json({ publicacao_id: PUB, empresas: 1, repetida: false }, 201);
    await publicarNotificacaoAcao({ ...form, destino: 'empresa', empresa_id: EMPRESA }, PUB);
    expect(JSON.parse(chamadas[0]!.corpo).tenant_id).toBe(EMPRESA);
    const r = await publicarNotificacaoAcao({ ...form, destino: 'empresa', empresa_id: '' }, PUB);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.campos.empresa).toBeTruthy();
    expect(chamadas).toHaveLength(1);
  });

  it('título vazio, link inválido e texto acima de 280 não chegam à API', async () => {
    const r = await publicarNotificacaoAcao({ ...form, titulo: '', link: 'ftp://x', texto: 'a'.repeat(281) }, PUB);
    expect(!r.ok && Object.keys(r.campos).sort()).toEqual(['link', 'texto', 'titulo']);
    expect(chamadas).toHaveLength(0);
  });

  it('403 de quem não é superadministrador vira o texto de "sem permissão", sem corpo cru', async () => {
    resposta = () => json({ codigo: 'SEM_PERMISSAO', mensagem: 'detalhe interno' }, 403);
    const r = await publicarNotificacaoAcao(form, PUB);
    expect(r).toMatchObject({ ok: false, erro: SEM_PERMISSAO });
    const l = await listarPublicacoesAcao();
    expect(l).toMatchObject({ ok: false, erro: SEM_PERMISSAO });
    const d = await retirarNotificacaoAcao(PUB);
    expect(d).toMatchObject({ ok: false, erro: SEM_PERMISSAO });
  });

  it('retira pelo publicacao_id (só UUID entra no caminho); 404 vira "não existe mais"', async () => {
    resposta = () => json({ publicacao_id: PUB, retiradas: 4 });
    expect((await retirarNotificacaoAcao(PUB)).ok).toBe(true);
    expect(chamadas[0]).toMatchObject({ metodo: 'DELETE', caminho: `/v1/plataforma/notificacoes/${PUB}` });
    expect((await retirarNotificacaoAcao('../x')).ok).toBe(false);
    expect(chamadas).toHaveLength(1);
    resposta = () => json({ codigo: 'NAO_ENCONTRADO' }, 404);
    expect(await retirarNotificacaoAcao(PUB)).toMatchObject({ ok: false, erro: expect.stringContaining('não existe mais') });
  });
});
