/** T-0158: o ajuste do cabeçalho no serviço (RN-PED-09, 10 e 11), pedido manual e pedido do FDV, com os dublês em memória. */
import type { FonteLicencas, Licenca } from '@macuxierp/platform-sdk';
import { AuditoriaMemoria, OutboxMemoria, RelogioFixo } from '@macuxierp/platform-sdk/testes';
import { describe, expect, it } from 'vitest';
import { descontoLiquidoItem } from '../domain';
import { criarAmbiente, sessaoDe } from './apoio-teste';
import { IDS, pedidoFdv, pedidoManual, prepararCadastros } from './fixtures-teste';
import { criarPluginPedido } from './index';
import { dependenciasEmMemoria } from './memoria';
import { criarRecebedorFdv } from './recebedor';

const tx = { consultar: async () => [] };
const adm = sessaoDe('administrador');
let contador = 0;
const chave = () => ({ 'idempotency-key': `ajuste-${++contador}-abcdefghij` });

function montar() {
  const m = dependenciasEmMemoria();
  prepararCadastros(m.cadastros);
  const amb = criarAmbiente(criarPluginPedido(m.deps));
  const outbox = new OutboxMemoria();
  const licencas: FonteLicencas = { ler: async (): Promise<Licenca[]> => [{ modulo: 'pedido', ativo: true, valido_ate: null }] };
  const recebedor = criarRecebedorFdv({ ...m.deps, licencas, outbox, auditoria: new AuditoriaMemoria(), relogio: new RelogioFixo(new Date('2026-11-21T15:00:00Z')) });
  return { ...m, ...amb, recebedor, outboxFdv: outbox };
}
type T = ReturnType<typeof montar>;
const lancar = (t: T, corpo = pedidoManual()) => t.chamar('POST', '/pedidos', { sessao: adm, corpo, cabecalhos: chave() });
/** O `ajuste_pct_bp` da condição é aditivo no cadastros (T-0158): o dublê o põe como o cadastro entregará. */
const financeiroDaCondicao = (t: T, id: string, bp: number) => t.cadastros.condicoes.set(id, { ...t.cadastros.condicoes.get(id)!, ajuste_pct_bp: bp } as never);
const item = (produto_id: string, qtd: number, preco: number | null = 1000, desconto = 0) => ({ produto_id, quantidade: qtd * 10_000, preco_unitario_centavos: preco, desconto_centavos: desconto });

describe('pedido manual (RN-PED-09 e RN-PED-10)', () => {
  it('RN-PED-10: item sem preço sai pelo preço base (tabela + financeiro do prazo) e o total é recalculado pelos itens', async () => {
    const t = montar();
    financeiroDaCondicao(t, IDS.condicao30, 200);
    const r = await lancar(t, pedidoManual({ itens: [item(IDS.produto1, 2, null)] }));
    expect(r.status).toBe(201);
    expect(r.corpo.itens[0]).toMatchObject({ preco_unitario_centavos: 1020, preco_tabela_centavos: 1000, total_centavos: 2040 });
    expect(r.corpo).toMatchObject({ total_centavos: 2040, financeiro_pct_bp: 200, financeiro_info_centavos: 40, valor_tabela_centavos: 2000, desconto_centavos: 0, acrescimo_centavos: 0 });
  });

  it('RN-PED-10: desconto de 3% do pedido é rateado nos itens, com o centavo no último, e o resumo fecha ao centavo', async () => {
    const t = montar();
    const r = await lancar(t, pedidoManual({ desconto_pct_bp: 300, itens: [item(IDS.produto1, 1, 1000), item(IDS.produto2, 2, 1000)] }));
    expect(r.status).toBe(201);
    // subtotal 3000; 3% = 90; rateio 30 + 60.
    expect(r.corpo).toMatchObject({ subtotal_itens_centavos: 3000, desconto_cabecalho_centavos: 90, total_centavos: 2910, ajuste_em: 'pct', desconto_centavos: 90, desconto_efetivo_pct_bp: 300 });
    expect(r.corpo.itens.map((i: { desconto_rateado_centavos: number; total_centavos: number }) => [i.desconto_rateado_centavos, i.total_centavos])).toEqual([[30, 970], [60, 1940]]);
    const c = r.corpo;
    expect(c.valor_tabela_centavos + c.financeiro_info_centavos - c.desconto_centavos + c.acrescimo_centavos).toBe(c.total_centavos);
    // O aprovado@1 leva o cabeçalho e o rateio por item (o faturamento soma ao vDesc).
    const aprovado = (t.eventos.find((e) => e.nome === 'pedido.pedido.aprovado@1')?.payload as { pedido: Record<string, unknown> & { itens: Record<string, unknown>[] } }).pedido;
    expect(aprovado).toMatchObject({ desconto_pct_bp: 300, desconto_cabecalho_centavos: 90, subtotal_itens_centavos: 3000, total_centavos: 2910 });
    expect(aprovado.itens.map((i) => i.desconto_rateado_centavos)).toEqual([30, 60]);
  });

  it('RN-PED-10: acréscimo em R$ do pedido soma no total e aparece na lista com o percentual', async () => {
    const t = montar();
    await lancar(t, pedidoManual({ acrescimo_valor_centavos: 150, itens: [item(IDS.produto1, 3, 1000)] }));
    const l = await t.chamar('GET', '/pedidos', { sessao: adm });
    expect(l.corpo.itens[0]).toMatchObject({ valor_tabela_centavos: 3000, financeiro_pct_bp: 0, financeiro_info_centavos: 0, desconto_centavos: 0, desconto_pct_bp: 0, acrescimo_centavos: 150, acrescimo_pct_bp: 500, total_centavos: 3150, condicao_pagamento_id: IDS.condicao30 });
  });

  it('RN-PED-09: desconto % com acréscimo % é 422 RN-PED-09 no campo em conflito, e nada é gravado', async () => {
    const t = montar();
    const r = await lancar(t, pedidoManual({ desconto_pct_bp: 100, acrescimo_pct_bp: 100 }));
    expect(r).toMatchObject({ status: 422, corpo: { codigo: 'RN-PED-09', campos: { acrescimo_pct_bp: expect.any(String) } } });
    expect(t.armazem.pedidos).toHaveLength(0);
  });

  it('RN-PED-09: desconto em R$ maior que o subtotal é 422 RN-PED-09', async () => {
    const t = montar();
    const r = await lancar(t, pedidoManual({ desconto_valor_centavos: 1001 }));
    expect(r).toMatchObject({ status: 422, corpo: { codigo: 'RN-PED-09', campos: { desconto_valor_centavos: expect.any(String) } } });
  });

  it('RN-PED-10: sem preço informado e sem preço de tabela, 422 RN-PED-03 no campo do preço', async () => {
    const t = montar();
    t.cadastros.precos.clear();
    const r = await lancar(t, pedidoManual({ itens: [item(IDS.produto1, 1, null)] }));
    expect(r).toMatchObject({ status: 422, corpo: { codigo: 'RN-PED-03', campos: { 'itens[0].preco_unitario_centavos': expect.any(String) } } });
  });

  it('RN-PED-10 (4): frete só como modalidade, a informada ou a padrão do tenant; nunca com valor', async () => {
    const t = montar();
    await t.deps.repositorios(tx).gravarParametrosVendas({ frete_modalidade_padrao: 'FOB' });
    const padrao = await lancar(t);
    expect(padrao.corpo.frete).toEqual({ modalidade: 'FOB', transportadora: null });
    const cif = await lancar(t, pedidoManual({ frete_modalidade: 'CIF', observacao: 'outro' }));
    expect(cif.corpo.frete).toEqual({ modalidade: 'CIF', transportadora: null });
  });

  it('RN-PED-10: a edição recalcula o ajuste e o rateio', async () => {
    const t = montar();
    const criado = await lancar(t, pedidoManual({ condicao_pagamento_id: null, itens: [item(IDS.produto1, 2, 1000)] }));
    expect(criado.corpo.status).toBe('em_analise');
    const r = await t.chamar('PUT', `/pedidos/${criado.corpo.id}`, { sessao: adm, corpo: pedidoManual({ condicao_pagamento_id: null, acrescimo_pct_bp: 1000, itens: [item(IDS.produto1, 2, 1000)] }), cabecalhos: { 'if-match': criado.corpo.updated_at } });
    expect(r.status).toBe(200);
    expect(r.corpo).toMatchObject({ total_centavos: 2200, acrescimo_cabecalho_centavos: 200, acrescimo_efetivo_pct_bp: 1000 });
    expect(r.corpo.itens[0]).toMatchObject({ acrescimo_rateado_centavos: 200, total_centavos: 2200 });
  });
});

describe('pedido do FDV (RN-PED-10 e RN-PED-11)', () => {
  it('RN-PED-11: total do FDV diferente do recalculado entra normalmente e gera a divergência, sem recusa', async () => {
    const t = montar();
    // 2 un × R$ 10,00 com desconto de 10% do pedido = R$ 18,00; o FDV informou R$ 20,00.
    const r = await t.recebedor.receber(tx, pedidoFdv({ desconto_pct_bp: 1000, ajuste_em: 'pct' }));
    expect(r).toMatchObject({ resultado: 'criado', status: 'aprovado' });
    const g = t.armazem.pedidos[0]!;
    expect(g).toMatchObject({ total_centavos: 1800, total_informado_centavos: 2000, desconto_pct_bp: 1000, desconto_cabecalho_centavos: 200, ajuste_em: 'pct' });
    expect(g.itens[0]).toMatchObject({ desconto_rateado_centavos: 200, total_centavos: 1800 });
    const visao = await t.chamar('GET', `/pedidos/${(r as { pedido_id: string }).pedido_id}`, { sessao: adm });
    expect(visao.corpo).toMatchObject({ total_centavos: 1800, divergencia_total_centavos: 200, desconto_centavos: 200, desconto_efetivo_pct_bp: 1000 });
  });

  it('RN-PED-11: total do FDV que bate não gera divergência', async () => {
    const t = montar();
    const r = await t.recebedor.receber(tx, pedidoFdv());
    const visao = await t.chamar('GET', `/pedidos/${(r as { pedido_id: string }).pedido_id}`, { sessao: adm });
    expect(visao.corpo.divergencia_total_centavos).toBeNull();
  });

  it('RN-PED-11: a lista devolve a divergência do total só do pedido do FDV (bate -> ausente)', async () => {
    const t = montar();
    await t.recebedor.receber(tx, pedidoFdv({ desconto_pct_bp: 1000, ajuste_em: 'pct' }));
    const lista = await t.chamar('GET', '/pedidos', { sessao: adm });
    expect((lista.corpo.itens as { divergencia_total_centavos: number | null }[])[0]?.divergencia_total_centavos).toBe(200);
    const t2 = montar();
    await t2.recebedor.receber(tx, pedidoFdv());
    const lista2 = await t2.chamar('GET', '/pedidos', { sessao: adm });
    expect((lista2.corpo.itens as { divergencia_total_centavos: number | null }[])[0]?.divergencia_total_centavos ?? null).toBeNull();
  });

  it('RN-PED-10: financeiro do FDV vale como veio; a tabela resolvida mostra o financeiro como informação, sem somar de novo', async () => {
    const t = montar();
    // Preço do item já é o base (R$ 10,20 = tabela R$ 10,00 + 2%).
    const base = pedidoFdv();
    const r = await t.recebedor.receber(tx, pedidoFdv({
      tabela_preco_id: IDS.tabela, financeiro_pct_bp: 200, total_informado_centavos: 2040,
      itens: [{ ...base.itens[0]!, preco_unitario_centavos: 1020, total_informado_centavos: 2040 }],
    }));
    const g = t.armazem.pedidos[0]!;
    expect(r).toMatchObject({ resultado: 'criado' });
    expect(g).toMatchObject({ total_centavos: 2040, financeiro_pct_bp: 200, financeiro_info_centavos: 40, tabela_preco_id: IDS.tabela });
    expect(g.itens[0]?.preco_tabela_centavos).toBe(1000);
    const l = await t.chamar('GET', '/pedidos', { sessao: adm });
    expect(l.corpo.itens[0]).toMatchObject({ valor_tabela_centavos: 2000, financeiro_info_centavos: 40, financeiro_pct_bp: 200, total_centavos: 2040 });
  });

  it('RN-PED-10 (1): financeiro de -1 centavo vale o mesmo no detalhe, na lista e no evento; a coluna gravada manda, ninguém recalcula na leitura', async () => {
    const t = montar();
    const base = pedidoFdv();
    // Preço do item R$ 9,99 sobre a tabela de R$ 10,00 (prazo com desconto): financeiro -1 centavo por unidade.
    const r = await t.recebedor.receber(tx, pedidoFdv({
      tabela_preco_id: IDS.tabela, financeiro_pct_bp: -10, total_informado_centavos: 1998,
      itens: [{ ...base.itens[0]!, preco_unitario_centavos: 999, total_informado_centavos: 1998 }],
    }));
    expect(r).toMatchObject({ resultado: 'criado' });
    const g = t.armazem.pedidos[0]!;
    expect(g.financeiro_info_centavos).toBe(-2);
    const lista = async () => (await t.chamar('GET', '/pedidos', { sessao: adm })).corpo.itens[0] as { financeiro_info_centavos: number; financeiro_pct_bp: number };
    const detalhe = async () => (await t.chamar('GET', `/pedidos/${g.id}`, { sessao: adm })).corpo as { financeiro_info_centavos: number; financeiro_pct_bp: number; itens: { desconto_centavos: number; desconto_rateado_centavos: number; acrescimo_rateado_centavos: number; desconto_liquido_centavos: number }[] };
    const evento = ([...t.eventos, ...t.outboxFdv.eventos].find((e) => e.nome === 'pedido.pedido.aprovado@1')?.payload as { pedido: { financeiro_info_centavos: number; financeiro_pct_bp: number } } | undefined)?.pedido;
    expect([(await lista()).financeiro_info_centavos, (await detalhe()).financeiro_info_centavos]).toEqual([-2, -2]);
    expect([(await lista()).financeiro_pct_bp, (await detalhe()).financeiro_pct_bp]).toEqual([-10, -10]);
    expect(evento).toMatchObject({ financeiro_info_centavos: -2, financeiro_pct_bp: -10 });
    // Regressão: a coluna gravada difere da conta dos itens; vale a coluna.
    g.financeiro_info_centavos = 7;
    expect((await lista()).financeiro_info_centavos).toBe(7);
    expect((await detalhe()).financeiro_info_centavos).toBe(7);
    // RN-PED-10 (2): o desconto líquido da linha vem do domain.
    for (const i of (await detalhe()).itens) expect(i.desconto_liquido_centavos).toBe(descontoLiquidoItem(i));
  });

  it('RN-PED-10 (4): o valor do frete do FDV é ignorado; fica só a modalidade', async () => {
    const t = montar();
    await t.recebedor.receber(tx, pedidoFdv({ frete: { modalidade: 'FOB', transportadora: null, valor_centavos: 5000 } }));
    expect(t.armazem.pedidos[0]?.frete).toEqual({ modalidade: 'FOB', transportadora: null });
    expect(t.armazem.pedidos[0]?.total_centavos).toBe(2000);
  });

  it('RN-PED-09: ajuste incoerente do FDV é recusado como ajuste_incoerente com o motivo da regra, sem gravar', async () => {
    const t = montar();
    const r = await t.recebedor.receber(tx, pedidoFdv({ desconto_pct_bp: 100, acrescimo_pct_bp: 100 }));
    expect(r).toMatchObject({ resultado: 'recusado', codigo: 'ajuste_incoerente', motivo: expect.stringContaining('RN-PED-09') });
    expect(t.armazem.pedidos).toHaveLength(0);
  });

  it('pedido do FDV antigo (sem os campos novos) entra como antes: total pelos itens e frete só com a modalidade padrão', async () => {
    const t = montar();
    await t.recebedor.receber(tx, pedidoFdv());
    expect(t.armazem.pedidos[0]).toMatchObject({ total_centavos: 2000, desconto_cabecalho_centavos: 0, acrescimo_cabecalho_centavos: 0, financeiro_pct_bp: 0, frete: { modalidade: 'CIF', transportadora: null } });
  });
});
