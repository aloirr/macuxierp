import type { HierarquiaDoUsuario, PortaHierarquia } from '@macuxierp/core/contracts';
import { AuditoriaMemoria, OutboxMemoria, RelogioFixo } from '@macuxierp/platform-sdk/testes';
import type { FonteLicencas } from '@macuxierp/platform-sdk';
import { describe, expect, it } from 'vitest';
import { criarAmbiente, sessaoDe } from './apoio-teste';
import { IDS, pedidoFdv, pedidoManual, prepararCadastros } from './fixtures-teste';
import { criarPluginPedido } from './index';
import { dependenciasEmMemoria } from './memoria';
import { criarRecebedorFdv } from './recebedor';

const SUP_A = 'aaaaaaaa-0000-4000-8000-00000000000a';
const GER_A = 'aaaaaaaa-0000-4000-8000-00000000000b';
const SUP_B = 'bbbbbbbb-0000-4000-8000-00000000000a';
const GER_B = 'bbbbbbbb-0000-4000-8000-00000000000b';
const USUARIO_GERENTE = 'cccccccc-0000-4000-8000-00000000000c';
const tx = { consultar: async () => [] };

/** Dublê da `PortaHierarquia` do core (a implementação é do modulo-core): o teste muda a hierarquia no meio do caminho. */
function hierarquiaDuble() {
  const por = new Map<string, HierarquiaDoUsuario>();
  const equipes = new Map<string, string[]>();
  const porta: PortaHierarquia = {
    hierarquiaDe: async (id) => por.get(id) ?? null,
    subordinados: async (id) => equipes.get(id) ?? [],
    resumos: async () => [],
    escopoDe: async (a) => (a.perfil === 'gerente' || a.perfil === 'supervisor' ? { tipo: 'equipe', ids: equipes.get(a.id) ?? [] } : a.perfil === 'vendedor' ? { tipo: 'propria', id: a.id } : { tipo: 'tudo' }),
    garantirVendedorSemAcesso: async () => undefined,
  };
  const define = (usuario: string, supervisor: string, gerente: string) =>
    por.set(usuario, { usuario_id: usuario, perfil: 'vendedor', superior_id: supervisor, supervisor_id: supervisor, gerente_id: gerente } as HierarquiaDoUsuario);
  return { porta, define, equipes };
}

function montar() {
  const m = dependenciasEmMemoria();
  prepararCadastros(m.cadastros);
  const h = hierarquiaDuble();
  h.define(IDS.usuarioVendedor, SUP_A, GER_A);
  h.define(IDS.usuarioOutroVendedor, SUP_B, GER_B);
  const deps = { ...m.deps, hierarquia: h.porta };
  const amb = criarAmbiente(criarPluginPedido(deps));
  return { ...m, deps, h, ...amb };
}
const adm = sessaoDe('administrador');
let n = 0;
const lancar = (t: ReturnType<typeof montar>, corpo = pedidoManual()) => t.chamar('POST', '/pedidos', { sessao: adm, corpo, cabecalhos: { 'idempotency-key': `hier-${++n}-abcdefghij` } });
const emAnalise = async (t: ReturnType<typeof montar>, sobre = {}) => (await lancar(t, pedidoManual({ condicao_pagamento_id: null, ...sobre }))).corpo as { id: string; updated_at: string };

describe('retrato da hierarquia no pedido (RN-CAD-22)', () => {
  it('RN-CAD-22: o pedido manual grava vendedor, supervisor e gerente do momento e os leva no evento e no detalhe', async () => {
    const t = montar();
    const p = await emAnalise(t, { vendedor_id: IDS.vendedor });
    expect(t.armazem.pedidos[0]).toMatchObject({ vendedor_id: IDS.vendedor, supervisor_id: SUP_A, gerente_id: GER_A, hierarquia_em: '2026-11-21T15:00:00.000Z' });
    expect(t.armazem.pedidos[0]?.hierarquia_em).toEqual(expect.any(String));
    const r = await t.chamar('GET', `/pedidos/${p.id}`, { sessao: adm });
    expect(r.corpo).toMatchObject({ supervisor_id: SUP_A, gerente_id: GER_A });
  });
  it('RN-CAD-22: mudar a hierarquia depois não muda o pedido já gravado, nem a edição sem troca de vendedor', async () => {
    const t = montar();
    const p = await emAnalise(t, { vendedor_id: IDS.vendedor });
    t.h.define(IDS.usuarioVendedor, SUP_B, GER_B);
    const r = await t.chamar('PUT', `/pedidos/${p.id}`, { sessao: adm, corpo: pedidoManual({ condicao_pagamento_id: null, vendedor_id: IDS.vendedor, observacao: 'x' }), cabecalhos: { 'if-match': p.updated_at } });
    expect(r.status).toBe(200);
    expect(t.armazem.pedidos[0]).toMatchObject({ supervisor_id: SUP_A, gerente_id: GER_A });
  });
  it('RN-CAD-22: trocar o vendedor antes da aprovação regrava o trio com a hierarquia de agora', async () => {
    const t = montar();
    const p = await emAnalise(t, { vendedor_id: IDS.vendedor });
    const r = await t.chamar('PUT', `/pedidos/${p.id}`, { sessao: adm, corpo: pedidoManual({ condicao_pagamento_id: null, vendedor_id: IDS.outroVendedor }), cabecalhos: { 'if-match': p.updated_at } });
    expect(r.status).toBe(200);
    expect(t.armazem.pedidos[0]).toMatchObject({ vendedor_id: IDS.outroVendedor, supervisor_id: SUP_B, gerente_id: GER_B });
  });
  it('RN-CAD-22: o pedido aprovado não se edita, então a troca de vendedor não regrava o retrato depois da aprovação', async () => {
    const t = montar();
    const p = (await lancar(t, pedidoManual({ vendedor_id: IDS.vendedor }))).corpo as { id: string; updated_at: string; status: string };
    expect(p.status).toBe('aprovado');
    const r = await t.chamar('PUT', `/pedidos/${p.id}`, { sessao: adm, corpo: pedidoManual({ vendedor_id: IDS.outroVendedor }), cabecalhos: { 'if-match': p.updated_at } });
    expect(r.status).toBe(422);
    expect(t.armazem.pedidos[0]).toMatchObject({ vendedor_id: IDS.vendedor, supervisor_id: SUP_A, gerente_id: GER_A });
  });
  it('RN-CAD-22: o pedido do FDV grava o trio na chegada ao ERP, com o instante do recebimento', async () => {
    const t = montar();
    const outbox = new OutboxMemoria();
    const licencas: FonteLicencas = { ler: async () => [{ modulo: 'pedido', ativo: true, valido_ate: null }] };
    const recebedor = criarRecebedorFdv({ ...t.deps, licencas, outbox, auditoria: new AuditoriaMemoria(), relogio: new RelogioFixo(new Date('2026-11-30T20:00:00Z')) });
    await recebedor.receber(tx, pedidoFdv({ emitido_em: '2026-11-29T10:00:00.000Z' }));
    expect(t.armazem.pedidos[0]).toMatchObject({ origem: 'fdv', supervisor_id: SUP_A, gerente_id: GER_A, hierarquia_em: '2026-11-30T20:00:00.000Z' });
    expect(outbox.eventos[0]?.payload).toMatchObject({ vendedor_id: IDS.vendedor, supervisor_id: SUP_A, gerente_id: GER_A });
  });
  it('RN-CAD-22: sem a porta da hierarquia ligada, o trio fica nulo e o pedido entra normalmente', async () => {
    const m = dependenciasEmMemoria();
    prepararCadastros(m.cadastros);
    const t = { ...m, ...criarAmbiente(criarPluginPedido(m.deps)) };
    const r = await t.chamar('POST', '/pedidos', { sessao: adm, corpo: pedidoManual(), cabecalhos: { 'idempotency-key': 'hier-sem-porta-abcdef' } });
    expect(r.status).toBe(201);
    expect(m.armazem.pedidos[0]?.supervisor_id ?? null).toBeNull();
    expect(m.armazem.pedidos[0]?.gerente_id ?? null).toBeNull();
  });
});

describe('escopo da equipe na leitura (RN-CORE-47)', () => {
  const gerente = sessaoDe('gerente', USUARIO_GERENTE);
  const ids = (r: { corpo: { itens: { id: string }[] } }) => r.corpo.itens.map((i) => i.id);

  it('RN-CORE-47: o gerente vê só os pedidos da equipe dele, na lista, no CSV e no detalhe; o de fora é 404', async () => {
    const t = montar();
    t.h.equipes.set(USUARIO_GERENTE, [IDS.usuarioVendedor]);
    const da = await emAnalise(t, { vendedor_id: IDS.vendedor });
    const fora = await emAnalise(t, { vendedor_id: IDS.outroVendedor });
    expect(ids(await t.chamar('GET', '/pedidos', { sessao: gerente }))).toEqual([da.id]);
    expect((await t.chamar('GET', `/pedidos/${da.id}`, { sessao: gerente })).status).toBe(200);
    expect(await t.chamar('GET', `/pedidos/${fora.id}`, { sessao: gerente })).toMatchObject({ status: 404, corpo: { codigo: 'NAO_ENCONTRADO' } });
    const csv = await t.chamar('GET', '/pedidos/exportar', { sessao: gerente });
    expect(csv.status).toBe(200);
    expect(String(csv.corpo).split('\n').filter((l) => l.trim() !== '')).toHaveLength(2);
  });
  it('RN-CORE-47: a equipe vazia não vê nada, e o filtro de vendedor da URL não amplia o escopo', async () => {
    const t = montar();
    await emAnalise(t, { vendedor_id: IDS.vendedor });
    expect((await t.chamar('GET', '/pedidos', { sessao: gerente })).corpo).toEqual({ itens: [], proximo_cursor: null });
    t.h.equipes.set(USUARIO_GERENTE, [IDS.usuarioVendedor]);
    expect(ids(await t.chamar('GET', '/pedidos', { sessao: gerente, consulta: { vendedor_id: IDS.outroVendedor } }))).toEqual([]);
  });
  it('RN-CORE-47: o administrador e os perfis sem equipe veem tudo; o vendedor segue só na própria carteira', async () => {
    const t = montar();
    await emAnalise(t, { vendedor_id: IDS.vendedor });
    await emAnalise(t, { vendedor_id: IDS.outroVendedor });
    expect(ids(await t.chamar('GET', '/pedidos', { sessao: adm }))).toHaveLength(2);
    expect(ids(await t.chamar('GET', '/pedidos', { sessao: sessaoDe('leitura') }))).toHaveLength(2);
    expect(ids(await t.chamar('GET', '/pedidos', { sessao: sessaoDe('vendedor', IDS.usuarioVendedor) }))).toHaveLength(1);
  });
});
