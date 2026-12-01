/**
 * T-0158: o ajuste do cabeçalho do pedido pelas ROTAS de produção (`montarModulos` com os adaptadores SQL, `tests/apoio/api-pg.ts`),
 * no PostgreSQL com RLS. Casos da tarefa:
 *  - 3 (manual): RN-PED-09 → 422 `RN-PED-09` no campo e nada gravado;
 *  - 1 (manual, espelho do FDV): item sem preço = preço base da tabela com o financeiro da condição (RN-PED-10 (1)), desconto 5%
 *    rateado e total 949,62; pedido manual sem divergência (RN-PED-11);
 *  - 6: `ajuste_pct_bp` da condição no POST/PATCH/GET (ausente = 0) e o export ao Hub (`percentual_ajuste` = bp/100, omitido em 0),
 *    a partir do evento `cadastros.condicao_pagamento.alterada@1` gravado de verdade;
 *  - 8: multi-tenant (RLS), perfil e licença do módulo `pedido` nas rotas do pedido que ganharam os campos (GET lista e detalhe, POST, PUT).
 * Sem Postgres pula; com MACUXI_PG_EXIGIR=1 falha. Dados fictícios.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { envelopeDaLinha, SELECT_EVENTO, type LinhaEvento } from '../../../packages/platform-sdk/src/pg';
import { PG_DISPONIVEL } from '../../../packages/platform-sdk/src/pg-testes';
import { clienteValido, ENDERECO_AM, filialValida, produtoValido } from '../../../modules/cadastros/api/fixtures-teste';
import { PrazoPagamentoHubV2 } from '../../../modules/integracao-fdv/contracts/index';
import { mapearCondicao, type EventoCondicao } from '../../../modules/integracao-fdv/domain/mapeamento';
import { montarApiPg, type Metodo } from '../../apoio/api-pg';

type T = 'A' | 'B' | 'C';
const ROTA = '/v1/pedido/pedidos';
const COND = '/v1/cadastros/condicoes-pagamento';

/** Manual da NF-e: centavos, meio para cima (racional exato). */
const arred = (num: bigint, den: bigint): number => Number((num * 2n + den) / (den * 2n));
const precoBase = (tabela: number, bp: number) => arred(BigInt(tabela) * BigInt(10_000 + bp), 10_000n);

describe.skipIf(!PG_DISPONIVEL)('T-0158 — ajuste do cabeçalho do pedido pelas rotas de produção (RN-PED-09, RN-PED-10, RN-PED-11)', () => {
  let api: Awaited<ReturnType<typeof montarApiPg<T>>>;
  const m = {} as Record<'A' | 'B', { filial: string; cliente: string; produtoA: string; produtoB: string; tabela: string; cond: string }>;
  const adm = async (sql: string, p: unknown[] = []): Promise<Record<string, any>[]> => (await api.b.admin.query(sql, p)).rows; // eslint-disable-line @typescript-eslint/no-explicit-any

  const post = async (k: T, url: string, corpo: object): Promise<string> => {
    const r = await api.chamar(k, 'POST', url, corpo);
    if (r.statusCode >= 300) throw new Error(`${k} ${url}: ${r.statusCode} ${r.body}`);
    return (r.json() as { id: string }).id;
  };
  /** POST com Idempotency-Key; PUT com o If-Match (updated_at do pedido; o de outro tenant vale como qualquer data). */
  const enviar = (k: T, metodo: Metodo, url: string, corpo?: object, perfil: Parameters<typeof api.auth>[1] = 'administrador', ifMatch?: string) =>
    api.app.inject({ method: metodo, url, headers: { ...api.auth(k, perfil), 'idempotency-key': randomUUID(), ...(ifMatch ? { 'if-match': ifMatch } : {}) }, ...(corpo ? { payload: corpo } : {}) });
  const corpoPedido = (k: 'A' | 'B', extra: Record<string, unknown> = {}) => ({
    filial_id: m[k].filial,
    cliente_id: m[k].cliente,
    condicao_pagamento_id: m[k].cond,
    tabela_preco_id: m[k].tabela,
    itens: [
      { produto_id: m[k].produtoA, quantidade: 100_000 }, // 10 un. (Qtd4), sem preço: vem da tabela
      { produto_id: m[k].produtoB, quantidade: 40_000 },
    ],
    ...extra,
  });
  const manuais = async (k: T) => Number((await adm(`SELECT count(*) AS n FROM pedido.pedido WHERE tenant_id = $1`, [api.t[k]]))[0]!.n);

  async function semear(k: 'A' | 'B') {
    const filial = await post(k, '/v1/cadastros/filiais', filialValida());
    const cliente = await post(k, '/v1/cadastros/clientes', clienteValido(filial, { enderecos: [{ ...ENDERECO_AM, tipo: 'principal' }] }));
    const produtoA = await post(k, '/v1/cadastros/produtos', produtoValido({ codigo: 'P158A', cest: '0300700' }));
    const produtoB = await post(k, '/v1/cadastros/produtos', produtoValido({ codigo: 'P158B', descricao: 'Produto B', cest: '0300700' }));
    const tabela = await post(k, '/v1/cadastros/tabelas-preco', { nome: 'Tabela 158', vigencia_inicio: '2026-01-01' });
    const put = await api.chamar(k, 'PUT', `/v1/cadastros/tabelas-preco/${tabela}/itens`, {
      itens: [
        { filial_id: filial, produto_id: produtoA, preco_centavos: 4800, desconto_maximo_bp: 1000 },
        { filial_id: filial, produto_id: produtoB, preco_centavos: 12_500, desconto_maximo_bp: 1000 },
      ],
    });
    expect(put.statusCode, put.body).toBeLessThan(300);
    const cond = await post(k, COND, { codigo: '30-2', descricao: '30 dias +2%', forma_tpag: '15', prazos_dias: [30], prazo_medio_dias: 30, ajuste_pct_bp: 200 });
    m[k] = { filial, cliente, produtoA, produtoB, tabela, cond };
  }

  beforeAll(async () => {
    api = await montarApiPg<T>({ A: ['cadastros', 'pedido'], B: ['cadastros', 'pedido'], C: ['cadastros'] });
    await semear('A');
    await semear('B');
  }, 180_000);
  afterAll(async () => {
    await api?.fechar();
  });

  // ---------------------------------------------------------------- caso 3 (manual)
  it.each([
    ['desconto % com acréscimo %', { desconto_pct_bp: 500, acrescimo_pct_bp: 200 }],
    ['desconto R$ com acréscimo R$', { desconto_valor_centavos: 100, acrescimo_valor_centavos: 200 }],
    ['desconto R$ com acréscimo %', { desconto_valor_centavos: 100, acrescimo_pct_bp: 200 }],
    ['desconto % com acréscimo R$', { desconto_pct_bp: 500, acrescimo_valor_centavos: 200 }],
    ['ajuste_em valor com desconto %', { ajuste_em: 'valor', desconto_pct_bp: 500 }],
    ['ajuste_em pct com desconto R$', { ajuste_em: 'pct', desconto_valor_centavos: 100 }],
    ['desconto R$ maior que o subtotal', { desconto_valor_centavos: 99_961 }],
  ])('caso 3 (RN-PED-09, manual): %s → 422 RN-PED-09 com o campo, nada gravado', async (_n, ajuste) => {
    const antes = await manuais('A');
    const r = await enviar('A', 'POST', ROTA, corpoPedido('A', ajuste));
    expect(r.statusCode, r.body).toBe(422);
    const e = r.json() as { codigo: string; campos?: Record<string, string> };
    expect(e.codigo).toBe('RN-PED-09');
    expect(Object.keys(e.campos ?? {}).length, r.body).toBeGreaterThan(0);
    expect(await manuais('A')).toBe(antes);
  });

  // ---------------------------------------------------------------- caso 1 (manual)
  let pedidoA: Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  it('caso 1 (RN-PED-10, manual): sem preço no item = preço base da tabela com o financeiro da condição (+2%), desconto 5% rateado, total 949,62 e sem divergência', async () => {
    const r = await enviar('A', 'POST', ROTA, corpoPedido('A', { desconto_pct_bp: 500 }));
    expect(r.statusCode, r.body).toBe(201);
    pedidoA = r.json();
    const bases = [precoBase(4800, 200), precoBase(12_500, 200)];
    expect(bases).toEqual([4896, 12_750]);
    expect(pedidoA.itens.map((i: { preco_unitario_centavos: number }) => i.preco_unitario_centavos)).toEqual(bases);
    expect(pedidoA.itens.map((i: { desconto_rateado_centavos: number }) => i.desconto_rateado_centavos)).toEqual([2448, 2550]);
    expect(pedidoA).toMatchObject({
      total_centavos: 94_962,
      subtotal_itens_centavos: 99_960,
      desconto_cabecalho_centavos: 4998,
      financeiro_pct_bp: 200,
      financeiro_info_centavos: 1960,
      valor_tabela_centavos: 98_000,
      desconto_centavos: 4998,
      desconto_efetivo_pct_bp: 500,
      divergencia_total_centavos: null,
      tabela_preco_id: m.A.tabela,
      ajuste_em: 'pct',
    });
    const [g] = await adm('SELECT total_centavos::int AS t, desconto_cabecalho_centavos::int AS d, financeiro_pct_bp AS f FROM pedido.pedido WHERE id = $1', [pedidoA.id]);
    expect(g).toEqual({ t: 94_962, d: 4998, f: 200 });
    // PUT com acréscimo R$ 20,00 no lugar do desconto: o total vira 999,60 + 20,00 e o rateio vai ao acréscimo
    const put = await enviar('A', 'PUT', `${ROTA}/${pedidoA.id}`, corpoPedido('A', { acrescimo_valor_centavos: 2000 }), 'administrador', pedidoA.updated_at);
    expect(put.statusCode, put.body).toBe(200);
    pedidoA = put.json();
    const editado = pedidoA as { total_centavos: number; itens: { acrescimo_rateado_centavos: number; desconto_rateado_centavos: number }[] };
    expect(editado.total_centavos).toBe(101_960);
    expect(editado.itens.map((i) => [i.acrescimo_rateado_centavos, i.desconto_rateado_centavos])).toEqual([[980, 0], [1020, 0]]);
  });

  // ---------------------------------------------------------------- caso 6 (condição)
  const eventosDaCondicao = async (k: T, id: string) =>
    (await adm(`SELECT ${SELECT_EVENTO} FROM plataforma.evento WHERE tenant_id = $1 AND agregado_id = $2 AND nome = 'cadastros.condicao_pagamento.alterada@1' ORDER BY versao`, [api.t[k], id])).map((l) => envelopeDaLinha(l as LinhaEvento));
  const paraHub = (k: T, ev: { payload: unknown; ocorrido_em: string }) => mapearCondicao(ev.payload as EventoCondicao, ev.ocorrido_em, { tenantId: api.t[k], formaAtiva: true }).prazo.payload;

  it('caso 6: ajuste_pct_bp da condição no POST/PATCH/GET (ausente = 0) e no export ao Hub (percentual_ajuste = bp/100, omitido em 0)', async () => {
    const sem = await post('A', COND, { codigo: '28', descricao: '28 dias', forma_tpag: '15', prazos_dias: [28], prazo_medio_dias: 28 });
    expect((await api.chamar('A', 'GET', `${COND}/${sem}`)).json()).toMatchObject({ ajuste_pct_bp: 0 });
    const com = (await api.chamar('A', 'GET', `${COND}/${m.A.cond}`)).json() as { ajuste_pct_bp: number };
    expect(com.ajuste_pct_bp).toBe(200);
    const patch = await api.chamar('A', 'PATCH', `${COND}/${m.A.cond}`, { ajuste_pct_bp: -250 });
    expect(patch.statusCode, patch.body).toBe(200);
    expect((await api.chamar('A', 'GET', `${COND}/${m.A.cond}`)).json()).toMatchObject({ ajuste_pct_bp: -250 });
    const fora = await api.chamar('A', 'PATCH', `${COND}/${m.A.cond}`, { ajuste_pct_bp: 10_001 });
    expect(fora.statusCode, fora.body).toBe(400);

    const evCom = await eventosDaCondicao('A', m.A.cond);
    expect(evCom.map((e) => (e.payload as { ajuste_pct_bp?: number }).ajuste_pct_bp)).toEqual([200, -250]);
    const hub = evCom.map((e) => paraHub('A', e));
    expect(hub.map((p) => p.percentual_ajuste)).toEqual([2, -2.5]);
    for (const p of hub) expect(PrazoPagamentoHubV2.safeParse({ ...p, alterado_em: '2026-11-30T00:00:00.000Z' }).success, JSON.stringify(p)).toBe(true);
    const [evSem] = await eventosDaCondicao('A', sem);
    expect(paraHub('A', evSem!)).not.toHaveProperty('percentual_ajuste');
    // devolve a condição ao +2% para os casos seguintes
    expect((await api.chamar('A', 'PATCH', `${COND}/${m.A.cond}`, { ajuste_pct_bp: 200 })).statusCode).toBe(200);
  });

  // ---------------------------------------------------------------- caso 8 (RLS, perfil, licença)
  it('caso 8 (RLS): o pedido do tenant A não aparece nem se edita no B (lista, detalhe e PUT)', async () => {
    const rb = await enviar('B', 'POST', ROTA, corpoPedido('B', { desconto_pct_bp: 500 }));
    expect(rb.statusCode, rb.body).toBe(201);
    expect((rb.json() as { total_centavos: number }).total_centavos).toBe(94_962);
    expect((await api.chamar('B', 'GET', `${ROTA}/${pedidoA.id}`)).statusCode).toBe(404);
    expect((await enviar('B', 'PUT', `${ROTA}/${pedidoA.id}`, corpoPedido('B'), 'administrador', pedidoA.updated_at)).statusCode).toBe(404);
    const lista = (await api.chamar('B', 'GET', `${ROTA}?limite=100`)).json() as { itens: { id: string }[] };
    expect(lista.itens.map((i) => i.id)).not.toContain(pedidoA.id);
    expect(lista.itens.length).toBe(1);
    const vistos = await api.b.banco('macuxierp_app').comTenant(api.t.B, (tx) => tx.consultar<{ tenant_id: string }>('SELECT tenant_id FROM pedido.pedido'));
    expect(vistos.every((v) => v.tenant_id === api.t.B)).toBe(true);
  });

  it('caso 8 (perfil): leitura não lança nem edita (403); analista de implantação não vê pedidos (403); leitura vê o detalhe', async () => {
    expect((await enviar('A', 'POST', ROTA, corpoPedido('A'), 'leitura')).statusCode).toBe(403);
    expect((await enviar('A', 'PUT', `${ROTA}/${pedidoA.id}`, corpoPedido('A'), 'leitura', pedidoA.updated_at)).statusCode).toBe(403);
    expect((await api.chamar('A', 'GET', ROTA, undefined, 'analista_implantacao')).statusCode).toBe(403);
    expect((await api.chamar('A', 'GET', `${ROTA}/${pedidoA.id}`, undefined, 'analista_implantacao')).statusCode).toBe(403);
    expect((await api.chamar('A', 'GET', `${ROTA}/${pedidoA.id}`, undefined, 'leitura')).statusCode).toBe(200);
  });

  it('caso 8 (licença): sem o módulo pedido, GET lista/detalhe, POST e PUT dão 403 MODULO_INATIVO', async () => {
    const id = randomUUID();
    for (const [metodo, url, corpo] of [['GET', ROTA, undefined], ['GET', `${ROTA}/${id}`, undefined], ['POST', ROTA, corpoPedido('A')], ['PUT', `${ROTA}/${id}`, corpoPedido('A')]] as const) {
      const r = await enviar('C', metodo, url, corpo, 'administrador', metodo === 'PUT' ? '2026-11-30T00:00:00.000Z' : undefined);
      expect([r.statusCode, (r.json() as { codigo?: string }).codigo], `${metodo} ${url}`).toEqual([403, 'MODULO_INATIVO']);
    }
  });
});
