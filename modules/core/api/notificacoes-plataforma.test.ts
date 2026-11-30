import { ErroApi, type RotaPlataforma, type Transacao } from '@macuxierp/platform-sdk';
import { describe, expect, it } from 'vitest';
import { ListaPublicacoes, ROTAS_NOTIFICACOES, type NotificacaoPublicar } from '../contracts';
import { MANIFESTOS_TESTE } from './manifestos-teste';
import { criarPluginPlataformaCore, type RepositorioPlataforma } from './plataforma';

const PUB = '00000000-0000-4000-8000-0000000000b1';
const EMPRESA = '00000000-0000-4000-8000-0000000000e1';
const AGORA = new Date('2026-11-30T20:00:00Z');

const BOA: NotificacaoPublicar = { publicacao_id: PUB, tipo: 'versao', titulo: 'Macuxi ERP v0.3.38', texto: 'Sino e rodapé legal.', link: '/notificacoes', tenant_id: null };

function montar() {
  const publicadas = new Map<string, number>();
  const chamadas: string[] = [];
  const repo = {
    async publicarNotificacao(_tx: Transacao, p: NotificacaoPublicar & { request_id: string }) {
      chamadas.push(`publicar:${p.tenant_id ?? 'todas'}:${p.request_id}`);
      if (publicadas.has(p.publicacao_id)) return 0;
      publicadas.set(p.publicacao_id, p.tenant_id ? 1 : 3);
      return publicadas.get(p.publicacao_id)!;
    },
    async retirarNotificacao(_tx: Transacao, p: { publicacao_id: string }) {
      chamadas.push(`retirar:${p.publicacao_id}`);
      return publicadas.delete(p.publicacao_id) ? 3 : 0;
    },
    async listarNotificacoes() {
      chamadas.push('listar');
      return { itens: [{ publicacao_id: PUB, tipo: 'versao' as const, titulo: 'T', texto: '', link: null, publicado_em: AGORA.toISOString(), empresas: 3, retirada: false }], proximo_cursor: null };
    },
  } as unknown as RepositorioPlataforma;
  const plugin = criarPluginPlataformaCore({ repo, manifestos: MANIFESTOS_TESTE, hashSenha: async (s) => s });
  const rota = (metodo: string, caminho: string): RotaPlataforma => {
    const r = plugin.rotas.find((x) => x.metodo === metodo && x.caminho === caminho);
    if (!r) throw new Error(`rota ${metodo} ${caminho} não existe`);
    return r;
  };
  const tx = {} as Transacao;
  const c = { sessao: { superadmin_id: 's' }, tx, request_id: 'req-1', agora: AGORA, auditar: async () => undefined, comPlataforma: async (fn: (t: Transacao) => Promise<unknown>) => fn(tx), comTenant: async (_i: string, fn: (t: Transacao) => Promise<unknown>) => fn(tx) };
  const chamar = async (metodo: string, caminho: string, e: { corpo?: unknown; consulta?: unknown; params?: Record<string, string> } = {}) => {
    const r = rota(metodo, caminho);
    const corpo = r.corpo ? r.corpo.parse(e.corpo) : undefined;
    const consulta = r.consulta ? r.consulta.parse(e.consulta ?? {}) : undefined;
    return r.executar(c as never, { corpo, consulta, params: e.params ?? {} } as never);
  };
  return { chamar, rota, chamadas, plugin };
}

describe('T-0153: sino na Plataforma (RN-CORE-49)', () => {
  it('RN-CORE-49: as três rotas seguem ROTAS_NOTIFICACOES, a publicação exige Idempotency-Key e o plugin é o de plataforma (só superadmin)', () => {
    const t = montar();
    const mapa = (r: { metodo: string; caminho: string }) => `${r.metodo} ${r.caminho.replace('/v1/plataforma', '')}`;
    const esperadas = [ROTAS_NOTIFICACOES.publicacoes, ROTAS_NOTIFICACOES.publicar, ROTAS_NOTIFICACOES.retirar].map(mapa).sort();
    expect(t.plugin.rotas.filter((r) => r.caminho.startsWith('/notificacoes')).map((r) => `${r.metodo} ${r.caminho}`).sort()).toEqual(esperadas);
    expect(t.rota('POST', '/notificacoes').idempotencia).toBe('obrigatoria');
  });

  it('RN-CORE-49: listar exige plataforma.notificacao.ver; publicar e retirar exigem plataforma.notificacao.publicar (ações só do superadmin, fora da matriz dos perfis da empresa)', () => {
    const t = montar();
    const rotas = t.plugin.rotas.filter((r) => r.caminho.startsWith('/notificacoes'));
    expect(rotas).toHaveLength(3);
    for (const r of rotas) expect(r.acao).toBe(r.metodo === 'GET' ? 'plataforma.notificacao.ver' : 'plataforma.notificacao.publicar');
  });

  it('RN-CORE-49: publica para todas as empresas (tenant_id nulo) e devolve 201 com a contagem', async () => {
    const t = montar();
    const r = await t.chamar('POST', '/notificacoes', { corpo: BOA });
    expect(r).toMatchObject({ status: 201, corpo: { publicacao_id: PUB, empresas: 3, repetida: false } });
    expect(t.chamadas).toEqual(['publicar:todas:req-1']);
  });

  it('RN-CORE-49: publica para uma empresa só', async () => {
    const t = montar();
    const r = await t.chamar('POST', '/notificacoes', { corpo: { ...BOA, tenant_id: EMPRESA } });
    expect(r).toMatchObject({ status: 201, corpo: { empresas: 1 } });
  });

  it('RN-CORE-49: idempotente pelo publicacao_id (repetir não duplica, 200 repetida)', async () => {
    const t = montar();
    await t.chamar('POST', '/notificacoes', { corpo: BOA });
    const r = await t.chamar('POST', '/notificacoes', { corpo: BOA });
    expect(r).toMatchObject({ status: 200, corpo: { empresas: 0, repetida: true } });
  });

  it('RN-CORE-49: o domain revalida na API; e-mail no texto, tipo operacional e link http viram 422 sem repetir o dado', async () => {
    const t = montar();
    const falha = async (corpo: unknown) => {
      const e = await t.chamar('POST', '/notificacoes', { corpo }).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(ErroApi);
      return e as ErroApi;
    };
    const comEmail = await falha({ ...BOA, texto: 'Fale com ana@empresa.com' });
    expect(comEmail).toMatchObject({ status: 422, codigo: 'RN-CORE-49' });
    expect(JSON.stringify([comEmail.message, comEmail.campos])).not.toContain('ana@');
    // o tipo e o link fora do contrato nem chegam ao domain: o Zod da rota recusa
    await expect(t.chamar('POST', '/notificacoes', { corpo: { ...BOA, tipo: 'certificado' } })).rejects.toBeTruthy();
    await expect(t.chamar('POST', '/notificacoes', { corpo: { ...BOA, link: 'http://x.com' } })).rejects.toBeTruthy();
    expect(t.chamadas).toEqual([]);
  });

  it('RN-CORE-49: retirar devolve a contagem; publicação inexistente ou já retirada = 404', async () => {
    const t = montar();
    await t.chamar('POST', '/notificacoes', { corpo: BOA });
    expect((await t.chamar('DELETE', '/notificacoes/:publicacao_id', { params: { publicacao_id: PUB } })).corpo).toEqual({ publicacao_id: PUB, retiradas: 3 });
    const e = await t.chamar('DELETE', '/notificacoes/:publicacao_id', { params: { publicacao_id: PUB } }).catch((x: unknown) => x);
    expect((e as ErroApi).status).toBe(404);
    await expect(t.chamar('DELETE', '/notificacoes/:publicacao_id', { params: { publicacao_id: 'x' } })).rejects.toMatchObject({ status: 400 });
  });

  it('RN-CORE-49: a lista da plataforma segue o contrato', async () => {
    const t = montar();
    const r = await t.chamar('GET', '/notificacoes');
    expect(ListaPublicacoes.parse(r.corpo).itens[0]).toMatchObject({ publicacao_id: PUB, empresas: 3, retirada: false });
  });
});
