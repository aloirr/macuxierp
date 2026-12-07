import { erros, ErroApi, pode, PERFIS, PERMISSOES, type ContextoRota, type RespostaRota, type Transacao } from '@macuxierp/platform-sdk';
import { describe, expect, it } from 'vitest';
import { ListaNotificacoes, ROTAS_NOTIFICACOES } from '../contracts';
import { criarPluginCore } from './rotas';
import { ACAO_NOTIFICACAO } from './notificacoes';
import { RepositorioCoreMemoria } from './repositorio-memoria';
import { lerChaveA1 } from './index';
import { PfxInvalido, type LeitorPfx } from './portas';
import { ArmazenamentoMemoria } from '@macuxierp/platform-sdk';
import { randomBytes } from 'node:crypto';

const TENANT = '3f2c2d8e-5a64-4f0d-9c53-0a6d7d2b1e11';
const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';
const AGORA = new Date('2026-11-30T20:00:00Z');
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const leitor: LeitorPfx = { abrir: async () => { throw new PfxInvalido('x'); } };

function montar(quantas = 5) {
  const repo = new RepositorioCoreMemoria();
  for (let i = 1; i <= quantas; i++) {
    repo.notificacoesLinhas.push({ id: id(i), tipo: 'aviso', titulo: `Aviso ${i}`, texto: 'Texto', link: null, publicado_em: new Date(Date.UTC(2026, 10, 30, 12, i)) });
  }
  const plugin = criarPluginCore({
    repo,
    hashSenha: async (s) => s,
    leitorPfx: leitor,
    chaveA1: lerChaveA1(randomBytes(32).toString('hex')),
    armazenamento: new ArmazenamentoMemoria(),
  });
  async function chamar(metodo: string, caminho: string, o: { usuario?: string; perfil?: (typeof PERFIS)[number]; suporte?: true; consulta?: unknown; params?: Record<string, string> } = {}): Promise<RespostaRota> {
    const rota = plugin.rotas.find((r) => r.metodo === metodo && r.caminho === caminho);
    if (!rota) throw new Error(`rota inexistente ${metodo} ${caminho}`);
    const perfil = o.perfil ?? 'vendedor';
    if (!pode(perfil, rota.acao)) throw erros.perfilSemPermissao();
    const c = {
      sessao: { usuario_id: o.usuario ?? U1, tenant_id: TENANT, perfil, filial_ids: [], ...(o.suporte ? { suporte: true as const } : {}) },
      tx: { consultar: async () => [] } as unknown as Transacao,
      request_id: 'req-1',
      agora: AGORA,
    } as unknown as ContextoRota;
    const consulta = rota.consulta ? rota.consulta.parse(o.consulta ?? {}) : undefined;
    return rota.executar(c, { corpo: undefined, consulta, params: o.params ?? {}, cabecalhos: {}, arquivos: {} });
  }
  return { repo, plugin, chamar };
}

const lista = (r: RespostaRota) => ListaNotificacoes.parse(r.corpo);

// A matriz de perfis vem do SDK: enquanto o SDK do main não traz `core.notificacao.ver`, o bloco é pulado (roda assim que o SDK da T-0153 entra).
const SDK_COM_ACAO = (ACAO_NOTIFICACAO as string) in PERMISSOES;

describe.skipIf(!SDK_COM_ACAO)('T-0153: rotas do sino da empresa (RN-CORE-48 a 50)', () => {
  it('monta as três rotas do contrato, no caminho de ROTAS_NOTIFICACOES', () => {
    const { plugin } = montar();
    const ts = plugin.rotas.filter((r) => r.caminho.startsWith('/notificacoes')).map((r) => `${r.metodo} /v1/core${r.caminho}`).sort();
    const esperadas = [ROTAS_NOTIFICACOES.listar, ROTAS_NOTIFICACOES.lida, ROTAS_NOTIFICACOES.todasLidas].map((r) => `${r.metodo} ${r.caminho}`).sort();
    expect(ts).toEqual(esperadas);
  });

  it('RN-CORE-50: as três rotas exigem core.notificacao.ver e o analista de implantação vê o sino', async () => {
    const t = montar();
    for (const r of t.plugin.rotas.filter((x) => x.caminho.startsWith('/notificacoes'))) expect(r.acao).toBe('core.notificacao.ver');
    expect(pode('analista_implantacao', ACAO_NOTIFICACAO)).toBe(true);
    await expect(t.chamar('GET', '/notificacoes', { perfil: 'analista_implantacao' })).resolves.toBeTruthy();
  });

  it('RN-CORE-50: qualquer perfil da empresa lista; resposta segue o contrato, da mais nova para a mais antiga', async () => {
    const t = montar();
    for (const perfil of PERFIS) await expect(t.chamar('GET', '/notificacoes', { perfil })).resolves.toBeTruthy();
    const l = lista(await t.chamar('GET', '/notificacoes'));
    expect(l.itens.map((i) => i.titulo)).toEqual(['Aviso 5', 'Aviso 4', 'Aviso 3', 'Aviso 2', 'Aviso 1']);
    expect(l.nao_lidas).toBe(5);
    expect(l.proximo_cursor).toBeNull();
    expect(l.itens[0]).toEqual({ id: id(5), tipo: 'aviso', titulo: 'Aviso 5', texto: 'Texto', link: null, publicado_em: '2026-11-30T12:05:00.000Z', lida: false });
  });

  it('RN-CORE-50: paginação por cursor, limite padrão 20 e máximo 50', async () => {
    const t = montar(5);
    const p1 = lista(await t.chamar('GET', '/notificacoes', { consulta: { limite: '2' } }));
    expect(p1.itens.map((i) => i.id)).toEqual([id(5), id(4)]);
    expect(p1.nao_lidas).toBe(5);
    const p2 = lista(await t.chamar('GET', '/notificacoes', { consulta: { limite: '2', cursor: p1.proximo_cursor! } }));
    expect(p2.itens.map((i) => i.id)).toEqual([id(3), id(2)]);
    const p3 = lista(await t.chamar('GET', '/notificacoes', { consulta: { limite: '2', cursor: p2.proximo_cursor! } }));
    expect(p3.itens.map((i) => i.id)).toEqual([id(1)]);
    expect(p3.proximo_cursor).toBeNull();
    const grande = montar(60);
    expect(lista(await grande.chamar('GET', '/notificacoes')).itens).toHaveLength(20);
    expect(lista(await grande.chamar('GET', '/notificacoes', { consulta: { limite: '50' } })).itens).toHaveLength(50);
    await expect(grande.chamar('GET', '/notificacoes', { consulta: { limite: '51' } })).rejects.toBeTruthy();
  });

  it('RN-CORE-50: dois itens no mesmo milissegundo atravessam as páginas sem repetir nem pular', async () => {
    const t = montar(0);
    const quando = new Date(Date.UTC(2026, 10, 30, 12, 0, 0, 123));
    for (let i = 1; i <= 3; i++) t.repo.notificacoesLinhas.push({ id: id(i), tipo: 'aviso', titulo: `A${i}`, texto: '', link: null, publicado_em: quando });
    const p1 = lista(await t.chamar('GET', '/notificacoes', { consulta: { limite: '1' } }));
    expect(p1.itens.map((i) => i.id)).toEqual([id(3)]);
    const p2 = lista(await t.chamar('GET', '/notificacoes', { consulta: { limite: '1', cursor: p1.proximo_cursor! } }));
    expect(p2.itens.map((i) => i.id)).toEqual([id(2)]);
    const p3 = lista(await t.chamar('GET', '/notificacoes', { consulta: { limite: '1', cursor: p2.proximo_cursor! } }));
    expect(p3.itens.map((i) => i.id)).toEqual([id(1)]);
    expect(p3.proximo_cursor).toBeNull();
  });

  it('RN-CORE-50: cursor adulterado = 400', async () => {
    const t = montar();
    await expect(t.chamar('GET', '/notificacoes', { consulta: { cursor: 'lixo' } })).rejects.toMatchObject({ status: 400 });
  });

  it('RN-CORE-50: marcar lida é por usuário; a contagem de não lidas cai só para quem leu e a repetição não muda nada', async () => {
    const t = montar();
    const r = await t.chamar('POST', '/notificacoes/:id/lida', { params: { id: id(5) } });
    expect(r.corpo).toMatchObject({ id: id(5), lida: true, nao_lidas: 4 });
    await t.chamar('POST', '/notificacoes/:id/lida', { params: { id: id(5) } });
    const meu = lista(await t.chamar('GET', '/notificacoes'));
    expect(meu.nao_lidas).toBe(4);
    expect(meu.itens[0]?.lida).toBe(true);
    const dele = lista(await t.chamar('GET', '/notificacoes', { usuario: U2 }));
    expect(dele.nao_lidas).toBe(5);
    expect(dele.itens[0]?.lida).toBe(false);
  });

  it('RN-CORE-50: marcar todas marca só as do próprio usuário', async () => {
    const t = montar();
    const r = await t.chamar('POST', '/notificacoes/lidas');
    expect(r.corpo).toEqual({ marcadas: 5, nao_lidas: 0 });
    expect(lista(await t.chamar('GET', '/notificacoes', { usuario: U2 })).nao_lidas).toBe(5);
    expect((await t.chamar('POST', '/notificacoes/lidas')).corpo).toEqual({ marcadas: 0, nao_lidas: 0 });
  });

  it('RN-CORE-50: a retirada some da lista e não conta como não lida', async () => {
    const t = montar();
    t.repo.notificacoesRetiradas.add(id(5));
    const l = lista(await t.chamar('GET', '/notificacoes'));
    expect(l.itens).toHaveLength(4);
    expect(l.nao_lidas).toBe(4);
    await expect(t.chamar('POST', '/notificacoes/:id/lida', { params: { id: id(5) } })).rejects.toMatchObject({ status: 404 });
  });

  it('T-0153: item de outra empresa (a RLS não devolve a linha) ou inexistente = 404; id inválido = 400', async () => {
    const t = montar();
    const e = await t.chamar('POST', '/notificacoes/:id/lida', { params: { id: id(999) } }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ErroApi);
    expect((e as ErroApi).status).toBe(404);
    await expect(t.chamar('POST', '/notificacoes/:id/lida', { params: { id: 'x' } })).rejects.toMatchObject({ status: 400 });
  });

  it('Fase ERP-1B: com sessao.suporte === true devolve lista vazia/contagem 0 e não grava leitura em core.notificacao_leitura', async () => {
    const t = montar(5);
    const superadminId = '99999999-9999-4999-8999-999999999999';
    t.repo.notificacoes = async () => { throw new Error('não deveria listar notificações em modo suporte'); };
    t.repo.contarNotificacoesNaoLidas = async () => { throw new Error('não deveria contar não lidas em modo suporte'); };
    t.repo.marcarNotificacoesLidas = async () => { throw new Error('não deveria inserir em core.notificacao_leitura'); };
    t.repo.marcarNotificacaoLida = async () => { throw new Error('não deveria inserir em core.notificacao_leitura'); };

    const get = await t.chamar('GET', '/notificacoes', { usuario: superadminId, perfil: 'administrador', suporte: true });
    expect(lista(get)).toEqual({ itens: [], nao_lidas: 0, proximo_cursor: null });
    expect(get.cabecalhos).toMatchObject({ 'Cache-Control': 'no-store' });

    const todas = await t.chamar('POST', '/notificacoes/lidas', { usuario: superadminId, perfil: 'administrador', suporte: true });
    expect(todas.corpo).toEqual({ marcadas: 0, nao_lidas: 0 });

    const uma = await t.chamar('POST', '/notificacoes/:id/lida', { usuario: superadminId, perfil: 'administrador', suporte: true, params: { id: id(1) } });
    expect(uma.corpo).toEqual({ id: id(1), lida: true, nao_lidas: 0 });

    // Validação de entrada continua ativa mesmo em modo suporte
    await expect(t.chamar('GET', '/notificacoes', { usuario: superadminId, perfil: 'administrador', suporte: true, consulta: { cursor: 'lixo' } })).rejects.toMatchObject({ status: 400 });
    await expect(t.chamar('POST', '/notificacoes/:id/lida', { usuario: superadminId, perfil: 'administrador', suporte: true, params: { id: 'x' } })).rejects.toMatchObject({ status: 400 });
  });
});
