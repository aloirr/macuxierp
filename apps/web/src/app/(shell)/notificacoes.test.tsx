import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => { process.env.MACUXIERP_API_URL = 'https://api.exemplo.invalid'; });
vi.mock('next/headers', () => ({ cookies: async () => ({ get: (n: string) => (n === 'mx_acesso' ? { value: 'tok' } : undefined) }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }), usePathname: () => '/notificacoes', redirect: vi.fn() }));
vi.mock('@/lib/sessao', () => ({ COOKIE_ACESSO: 'mx_acesso', contexto: async () => ({ eu: { empresa: { fuso: 'America/Manaus' } } }) }));

import { listarNotificacoesAcao, marcarLidaAcao, marcarTodasLidasAcao } from './notificacoes-acoes';
import Notificacoes from './notificacoes/page';

const ID = '3f1d5a07-7b0e-4a52-9d3c-4a6b8e2f1c70';
const nota = (o: Record<string, unknown> = {}) => ({ id: ID, tipo: 'versao', titulo: 'Versão 0.3.38', texto: 'Sino e rodapé.', link: '/inicio', publicado_em: '2026-11-30T18:00:00.000Z', lida: false, ...o });
const json = (c: unknown, s = 200) => new Response(JSON.stringify(c), { status: s, headers: { 'content-type': 'application/json' } });
const chamadas: { metodo: string; url: string }[] = [];
let resposta: (url: string, metodo: string) => Response;

beforeEach(() => {
  chamadas.length = 0;
  vi.stubGlobal('fetch', async (url: string, init: { method?: string }) => {
    chamadas.push({ metodo: init.method ?? 'GET', url });
    return resposta(url, init.method ?? 'GET');
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('T-0153: sino — ações do BKO', () => {
  it('lista com a contagem de não lidas (limite 10 no sino) e chama a rota do core', async () => {
    resposta = () => json({ itens: [nota()], nao_lidas: 3, proximo_cursor: null });
    const r = await listarNotificacoesAcao({ limite: 10 });
    expect(r.ok && r.lista.nao_lidas).toBe(3);
    expect(chamadas[0]?.url).toContain('/v1/core/notificacoes?limite=10');
  });

  it('erro da API (500, 403 ou corpo fora do contrato) = sem ponto e sem exceção', async () => {
    resposta = () => json({ codigo: 'X' }, 500);
    expect(await listarNotificacoesAcao()).toEqual({ ok: false });
    resposta = () => json({ codigo: 'X' }, 403);
    expect(await listarNotificacoesAcao()).toEqual({ ok: false });
    resposta = () => json({ itens: 'lixo' });
    expect(await listarNotificacoesAcao()).toEqual({ ok: false });
  });

  it('marca uma lida (só UUID entra no caminho) e todas lidas', async () => {
    resposta = () => json({ id: ID, lida: true, nao_lidas: 0 });
    expect(await marcarLidaAcao(ID)).toEqual({ ok: true });
    expect(chamadas[0]).toMatchObject({ metodo: 'POST', url: expect.stringContaining(`/v1/core/notificacoes/${ID}/lida`) });
    expect(await marcarLidaAcao('../x')).toEqual({ ok: false });
    expect(chamadas).toHaveLength(1);
    resposta = () => json({ marcadas: 2, nao_lidas: 0 });
    expect(await marcarTodasLidasAcao()).toEqual({ ok: true });
    expect(chamadas[1]?.url).toContain('/v1/core/notificacoes/lidas');
  });
});

describe('T-0153: página "Notificações" (Ver todas)', () => {
  const pagina = async (cursor?: string) => renderToStaticMarkup(await Notificacoes({ searchParams: Promise.resolve(cursor ? { cursor } : {}) }));

  it('lista os comunicados com selo de tipo, situação e data no fuso do tenant; a paginação vem por cursor, junto da barra do rodapé', async () => {
    resposta = () => json({ itens: [nota(), nota({ id: '4f1d5a07-7b0e-4a52-9d3c-4a6b8e2f1c71', tipo: 'aviso', titulo: 'Manutenção', link: null, lida: true })], nao_lidas: 1, proximo_cursor: 'c2' });
    const h = await pagina();
    expect(h).toContain('Versão 0.3.38');
    expect(h).toContain('Manutenção');
    expect(h).toContain('1 não lida');
    expect(h).toContain('30/11/2026 14:00');
    expect(h).toContain('href="/notificacoes?cursor=c2"');
    expect(h).toContain('Marcar todas como lidas');
    expect((h.match(/barra-bloco/g) ?? []).length).toBe(1); // uma barra de botões só
  });

  it('o cursor da URL vai à API; cursor estranho volta à primeira página', async () => {
    resposta = () => json({ itens: [], nao_lidas: 0, proximo_cursor: null });
    await pagina('abc');
    expect(chamadas[0]?.url).toContain('cursor=abc');
    await pagina('<x>');
    expect(chamadas[1]?.url).not.toContain('cursor=');
  });

  it('vazio e erro da API não derrubam a página', async () => {
    resposta = () => json({ itens: [], nao_lidas: 0, proximo_cursor: null });
    expect(await pagina()).toContain('Nenhuma notificação por aqui.');
    resposta = () => json({ codigo: 'X' }, 500);
    expect(await pagina()).toContain('Não foi possível carregar as notificações');
  });
});
