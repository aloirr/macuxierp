/**
 * T-0158: ajuste do cabeçalho do pedido de ponta a ponta — pedido do FDV (dublê do Hub) → recebedor real do pedido (PostgreSQL
 * com RLS) → API do pedido (detalhe e lista) → `pedido.pedido.aprovado@1` gravado na outbox → emissão da NF-e pelo serviço real
 * do faturamento, com o motor REAL do fiscal (`criarCalculoFiscal`, regra ICMS 00 18%), o emissor real, o A1 de teste e o
 * simulador da SEFAZ-AM em homologação (XML assinado validado no XSD).
 *
 * Regras: RN-PED-10 (itens 1 a 8: financeiro no preço base, rateio com o centavo no último item, total, valor tabela,
 * financeiro e ajuste da lista), RN-PED-11 (total do FDV só confere) e o Manual da NF-e (vDesc e vOutro por item, vOutro na BC
 * do ICMS, ICMSTot = soma dos itens). Toda conta esperada sai da fórmula da RN escrita aqui, nunca do código testado.
 * Sem Postgres, pula (`bash db/scripts/pg-local.sh`; com MACUXI_PG_EXIGIR=1 falha). Dados fictícios.
 */
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Banco, PluginModulo, Transacao } from '../../packages/platform-sdk/src/index';
import { envelopeDaLinha, SELECT_EVENTO, type LinhaEvento } from '../../packages/platform-sdk/src/pg';
import { PG_DISPONIVEL, type BancoEfemero } from '../../packages/platform-sdk/src/pg-testes';
import { criarSeletorTransporte, validarXsd } from '../../packages/nfe-sefaz/src/index';
import { INSTANTE_DE_TESTE } from '../../packages/nfe-sefaz/src/teste/index';
import { criarFabricaSimulador } from '../../packages/sefaz-simulador/src/index';
import { JWT_SEGREDO_DE_TESTE } from '../../apps/api/src/apoio-teste';
import { montarDependenciasProducao, registrarModulos } from '../../apps/api/src/modulos';
import { produtoValido } from '../../modules/cadastros/api/fixtures-teste';
import { criarConsultaParaPedido, repositoriosSql } from '../../modules/cadastros/api/index';
import { a1DeTeste, depsFake, situacaoAprovadaDeTeste, titulosFake } from '../../modules/faturamento/api/apoio-teste';
import { criarServicoEmissao } from '../../modules/faturamento/api/emissao';
import { criarTransmissor } from '../../modules/faturamento/api/transmissor';
import { criarCalculoFiscal } from '../../modules/fiscal/api/calculo';
import type { ResultadoCalculoFiscal } from '../../modules/fiscal/contracts/index';
import { regra } from '../../modules/fiscal/domain/fixtures';
import { PedidoAprovadoV1 } from '../../modules/pedido/contracts/index';
import { criarPluginPedido, dependenciasDeProducao } from '../../modules/pedido/api/index';
import { montarApiPg } from '../apoio/api-pg';
import { prepararAlvo, type Alvo } from './apoio/alvo';
import { criarClienteHubPedidos, type ClienteHubPedidosArnes } from './apoio/cliente-hub-pedidos';
import { lerConfigHub } from './apoio/config';
import { criarLadoErpPedidos, pedidoFdvDoKit, semearKitPedidos, type LadoErpPedidos } from './apoio/erp-pedidos';
import { aprovarNoFdv, rotasPedidosDuble, type PedidoParaErp } from './apoio/hub-pedidos';
import type { RelogioDeTeste } from './apoio/relogio';

const config = lerConfigHub();
const DUBLE = config.alvo === 'duble';
const INICIO = new Date('2026-11-22T13:00:00.000Z');
const KIT = { cliente: 'C000158', vendedor: 'V158', produto: 'P158A', prazo: 'PZ-158' };
const TABELA_FDV = 'TAB-FDV-158';

// ---------------------------------------------------------------- a regra escrita à parte (oráculo)

/** Manual da NF-e: centavos, meio para cima, a partir de um racional exato (numerador/denominador inteiros). */
const arred = (num: bigint, den: bigint): number => Number((num * 2n + den) / (den * 2n));
/** RN-PED-10 (1): preço base = arred(tabela × (10 000 + bp) / 10 000). */
const precoBase = (tabela: number, bp: number) => arred(BigInt(tabela) * BigInt(10_000 + bp), 10_000n);
/** RN-PED-10 (2): rateio proporcional ao líquido do item, meio para cima, a diferença no último item. */
function ratear(total: number, pesos: number[]): number[] {
  const soma = pesos.reduce((a, b) => a + b, 0);
  const partes = pesos.map((p) => arred(BigInt(total) * BigInt(p), BigInt(soma)));
  partes[partes.length - 1]! += total - partes.reduce((a, b) => a + b, 0);
  return partes;
}
const reais = (c: number) => (c / 100).toFixed(2);

// ---------------------------------------------------------------- leitura do XML

const tag = (xml: string, t: string): string | null => new RegExp(`<${t}>([^<]*)</${t}>`).exec(xml)?.[1] ?? null;
const centavos = (v: string | null): number => (v === null ? 0 : Math.round(Number(v) * 100));
function lerNfe(xml: string) {
  const dets = [...xml.matchAll(/<det nItem="(\d+)">([\s\S]*?)<\/det>/g)].map((m) => m[2]!);
  const itens = dets.map((d) => {
    const prod = /<prod>([\s\S]*?)<\/prod>/.exec(d)![1]!;
    const icms = /<ICMS>([\s\S]*?)<\/ICMS>/.exec(d)![1]!;
    return {
      vUnCom: Number(tag(prod, 'vUnCom')),
      qCom: Number(tag(prod, 'qCom')),
      vProd: centavos(tag(prod, 'vProd')),
      vDesc: centavos(tag(prod, 'vDesc')),
      vOutro: centavos(tag(prod, 'vOutro')),
      vBC: centavos(tag(icms, 'vBC')),
      pICMS: Number(tag(icms, 'pICMS')),
      vICMS: centavos(tag(icms, 'vICMS')),
    };
  });
  const tot = /<ICMSTot>([\s\S]*?)<\/ICMSTot>/.exec(xml)![1]!;
  const t = (n: string) => centavos(tag(tot, n));
  return { itens, tot: { vBC: t('vBC'), vICMS: t('vICMS'), vProd: t('vProd'), vDesc: t('vDesc'), vOutro: t('vOutro'), vFrete: t('vFrete'), vNF: t('vNF') } };
}

// ---------------------------------------------------------------- emissão (faturamento real + fiscal real + simulador)

const bancoMemoria = (tx: Transacao): Banco => ({ comTenant: async (_id, fn) => fn(tx), semTenant: async (fn) => fn(tx), ping: async () => true });

/**
 * Emite a NF-e do `aprovado@1` gravado: serviço de emissão real (`criarServicoEmissao`), cálculo real do fiscal com a regra
 * ICMS 00 18% (PIS 0,65% e COFINS 3%, cumulativo) e emitente CRT 3 em AM, emissor real (espião só para ler o XML) e transmissão
 * ao simulador da SEFAZ-AM em homologação. Repositório da nota em memória (o schema do faturamento tem o próprio teste de banco).
 */
async function emitirNfe(aprovado: ReturnType<typeof PedidoAprovadoV1.parse>) {
  const f = depsFake({ ambiente: 'homologacao' });
  const tx = {} as Transacao;
  f.deps.pedidos.obter = async () => ({ pedido: aprovado, status: 'a_faturar' as const });
  f.deps.situacao = { situacao: async () => ({ status: 'aprovado' as const, itens: aprovado.pedido.itens.map((i) => ({ sequencia: i.sequencia, quantidade: i.quantidade, quantidade_faturada: 0 })) }) };
  const fiscal = criarCalculoFiscal({
    emitentes: { emitente: async () => ({ uf: 'AM', crt: 3, regime_pis_cofins: 'cumulativo' }), producaoPropria: async () => new Set<string>() },
    repositorio: { regras: async () => [regra()], cargas: async () => new Map() },
  });
  const calculos: ResultadoCalculoFiscal[] = [];
  f.deps.calculo = { calcular: async (t, e) => { const r = await fiscal.calcular(t, e as never); calculos.push(r); return r; } };
  const transmissor = criarTransmissor({
    log: () => undefined,
    banco: bancoMemoria(tx),
    notas: f.r.repo,
    titulos: titulosFake().repo,
    emissor: f.emissor,
    ambiente: { ambiente: async () => 'homologacao' },
    situacao: situacaoAprovadaDeTeste,
    lerA1: async () => a1DeTeste(),
    sefaz: criarSeletorTransporte({ transporte: 'simulador', simulador: criarFabricaSimulador({ agora: () => new Date(INSTANTE_DE_TESTE.getTime() + 1_000), tMed: 1 }) }),
    agora: () => INSTANTE_DE_TESTE,
  });
  const emissao = await criarServicoEmissao(f.deps).emitirNota(tx, 'tenant-t0158', { pedido_id: aprovado.pedido_id, idempotencia: `t0158-${aprovado.pedido_id}` });
  if (!emissao.ok) throw new Error(JSON.stringify(emissao.violacoes));
  expect((await transmissor.transmitirNota('tenant-t0158', emissao.nota.id)).resultado).toBe('autorizada');
  const xml = f.assinadas[0]!;
  expect((await validarXsd(xml, 'nfe')).erros).toEqual([]);
  expect(xml).toContain('<tpAmb>2</tpAmb>'); // homologação
  const calculo = calculos.at(-1)!;
  if (!calculo.ok) throw new Error(JSON.stringify(calculo.erros));
  return { nota: emissao.nota, xml, nfe: lerNfe(xml), fiscal: calculo.saida };
}

// ---------------------------------------------------------------- dublê + PostgreSQL

describe.runIf(DUBLE && PG_DISPONIVEL)('T-0158 — FDV → pedido → NF-e com o ajuste do cabeçalho (dublê do Hub, PostgreSQL real, simulador da SEFAZ)', { timeout: 60_000 }, () => {
  let alvo: Alvo;
  let relogio: RelogioDeTeste;
  let api: Awaited<ReturnType<typeof montarApiPg<'A'>>>;
  let lado: LadoErpPedidos;
  let hub: ClienteHubPedidosArnes;
  const m = {} as { filial: string; produtoA: string; produtoB: string; tabela: string };
  const adm = async (sql: string, p: unknown[] = []): Promise<Record<string, any>[]> => (await api.b.admin.query(sql, p)).rows; // eslint-disable-line @typescript-eslint/no-explicit-any

  const modulosComPedido = (b: BancoEfemero): readonly PluginModulo[] => {
    const producao = montarDependenciasProducao({ banco: b.banco('macuxierp_app'), chaveA1: randomBytes(32), config: { versao: 't0158', jwtSegredo: JWT_SEGREDO_DE_TESTE, cookieSeguro: true, segredoBff: null } });
    const pedido = criarPluginPedido(dependenciasDeProducao(criarConsultaParaPedido(repositoriosSql)));
    return registrarModulos(producao.modulos.map((x) => (x.manifesto.id === 'pedido' ? pedido : x)));
  };

  /** 10 × produto A e 4 × produto B, com o preço do item já em preço base (o FDV o manda assim, RN-VEN-43). */
  const itensFdv = (precoA: number, precoB: number) => [
    { sequencia: 1, produto_external_id: KIT.produto, quantidade: 10, unidade: 'UN', fator: 1, quantidade_venda: 10, preco_unitario_cents: precoA, desconto_cents: 0, total_cents: 10 * precoA },
    { sequencia: 2, produto_external_id: m.produtoB, quantidade: 4, unidade: 'UN', fator: 1, quantidade_venda: 4, preco_unitario_cents: precoB, desconto_cents: 0, total_cents: 4 * precoB },
  ];
  const receber = async (cabecalho: Record<string, unknown>, itens = itensFdv(precoBase(4800, 200), precoBase(12_500, 200))): Promise<Record<string, any>> => { // eslint-disable-line @typescript-eslint/no-explicit-any
    const p = { ...pedidoFdvDoKit(KIT, m.filial, itens), ...cabecalho } as PedidoParaErp;
    aprovarNoFdv(alvo.duble!, alvo.tenant, p);
    const { busca } = await lado.ciclo(api.t.A, hub);
    expect(busca, JSON.stringify(busca)).toMatchObject({ entregues: 1, rejeitados: 0 });
    const [ped] = await adm('SELECT * FROM pedido.pedido WHERE tenant_id = $1 AND external_id = $2', [api.t.A, p.pedido_uuid]);
    return ped!;
  };
  const itensGravados = async (id: string) =>
    (await adm('SELECT sequencia, preco_unitario_centavos::int AS preco, preco_tabela_centavos::int AS tabela, desconto_rateado_centavos::int AS desc, acrescimo_rateado_centavos::int AS acr, total_centavos::int AS total FROM pedido.pedido_item WHERE pedido_id = $1 ORDER BY sequencia', [id]));
  const aprovadoDe = async (id: string) => {
    const [linha] = await adm(`SELECT ${SELECT_EVENTO} FROM plataforma.evento WHERE agregado_id = $1 AND nome = 'pedido.pedido.aprovado@1'`, [id]);
    return PedidoAprovadoV1.parse(envelopeDaLinha(linha as LinhaEvento).payload);
  };
  const detalhe = async (id: string) => {
    const r = await api.chamar('A', 'GET', `/v1/pedido/pedidos/${id}`);
    expect(r.statusCode, r.body).toBe(200);
    return r.json() as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  };
  const naLista = async (id: string) => {
    const r = await api.chamar('A', 'GET', '/v1/pedido/pedidos?limite=100');
    expect(r.statusCode, r.body).toBe(200);
    const l = (r.json() as { itens: Record<string, any>[] }).itens.find((x) => x.id === id); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(l, 'pedido na lista').toBeDefined();
    return l!;
  };

  beforeAll(async () => {
    alvo = await prepararAlvo(config, { inicioDuble: INICIO, duble: { rotasExtras: rotasPedidosDuble(), taxa: { geral: { balde: 10_000, porMinuto: 10_000 } } } });
    relogio = alvo.relogioDeTeste!;
    api = await montarApiPg<'A'>({ A: ['cadastros', 'pedido', 'integracao-fdv'] }, { modulos: modulosComPedido, relogio });
    lado = criarLadoErpPedidos({ banco: api.b.banco('macuxierp_worker', 4), relogio });
    hub = criarClienteHubPedidos({ url: alvo.url, credencial: alvo.credencial, versaoErp: config.versaoErp });
    const kit = await semearKitPedidos(api, 'A', KIT, relogio);
    m.filial = kit.filial;
    m.produtoA = kit.produtoKit;
    m.produtoB = await kit.post('/v1/cadastros/produtos', produtoValido({ codigo: 'P158B', descricao: 'Produto B de teste', cest: '0300700' }));
    m.tabela = await kit.post('/v1/cadastros/tabelas-preco', { nome: 'Tabela FDV 158', vigencia_inicio: '2026-01-01', external_id: TABELA_FDV });
    const put = await api.app.inject({
      method: 'PUT',
      url: `/v1/cadastros/tabelas-preco/${m.tabela}/itens`,
      headers: api.auth('A'),
      payload: { itens: [{ filial_id: m.filial, produto_id: m.produtoA, preco_centavos: 4800 }, { filial_id: m.filial, produto_id: m.produtoB, preco_centavos: 12_500 }] },
    });
    expect(put.statusCode, put.body).toBeLessThan(300);
  });
  afterAll(async () => {
    await api?.fechar();
    await alvo?.encerrar();
  });

  // Caso 1 da T-0158: 48,00 × 10 e 125,00 × 4, prazo +2%, desconto 5%.
  const P1 = { tabela: [4800, 12_500], qtd: [10, 4], fin: 200, descBp: 500 };
  const base1 = P1.tabela.map((t) => precoBase(t, P1.fin)); // 4896 e 12 750
  const liquido1 = base1.map((b, i) => b * P1.qtd[i]!); // 48 960 e 51 000
  const subtotal1 = liquido1.reduce((a, b) => a + b, 0); // 99 960
  const desconto1 = arred(BigInt(subtotal1) * BigInt(P1.descBp), 10_000n); // 4998
  const rateio1 = ratear(desconto1, liquido1);
  const total1 = subtotal1 - desconto1; // 94 962
  const valorTabela1 = P1.tabela.reduce((a, t, i) => a + t * P1.qtd[i]!, 0); // 98 000
  const financeiro1 = subtotal1 - valorTabela1; // +1960

  it('o oráculo confere com os números da tarefa (48,96 e 127,50; 999,60; 49,98; 949,62; Financ. +19,60)', () => {
    expect([base1, subtotal1, desconto1, total1, financeiro1, valorTabela1]).toEqual([[4896, 12_750], 99_960, 4998, 94_962, 1960, 98_000]);
    expect(rateio1).toEqual([2448, 2550]);
  });

  let pedido1: Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  it('caso 1 (RN-PED-10, RN-PED-11): FDV com tabela, discount_pct 5 e prazo_percentual_ajuste 2 → preços base, rateio, total 949,62, sem divergência', async () => {
    pedido1 = await receber({ tabela_external_id: TABELA_FDV, discount_pct: 5, prazo_percentual_ajuste: 2, ajuste_em: 'pct', total_cents: total1 });
    expect(pedido1).toMatchObject({ origem: 'fdv', status: 'aprovado', tabela_preco_id: m.tabela, desconto_pct_bp: 500, acrescimo_pct_bp: 0, financeiro_pct_bp: 200, ajuste_em: 'pct' });
    expect([pedido1.subtotal_itens_centavos, pedido1.desconto_cabecalho_centavos, pedido1.acrescimo_cabecalho_centavos, pedido1.financeiro_info_centavos, pedido1.total_centavos].map(Number)).toEqual([subtotal1, desconto1, 0, financeiro1, total1]);
    expect(await itensGravados(pedido1.id)).toEqual([
      { sequencia: 1, preco: base1[0], tabela: 4800, desc: rateio1[0], acr: 0, total: liquido1[0]! - rateio1[0]! },
      { sequencia: 2, preco: base1[1], tabela: 12_500, desc: rateio1[1], acr: 0, total: liquido1[1]! - rateio1[1]! },
    ]);
    const d = await detalhe(pedido1.id);
    expect(d).toMatchObject({ total_centavos: total1, valor_tabela_centavos: valorTabela1, financeiro_info_centavos: financeiro1, desconto_centavos: desconto1, desconto_efetivo_pct_bp: 500, acrescimo_centavos: 0, divergencia_total_centavos: null, tabela_preco_id: m.tabela });
    const l = await naLista(pedido1.id);
    expect(l).toMatchObject({ total_centavos: total1, valor_tabela_centavos: valorTabela1, financeiro_info_centavos: financeiro1, financeiro_pct_bp: 200, desconto_centavos: desconto1, desconto_pct_bp: 500, acrescimo_centavos: 0, divergencia_total_centavos: null });
  });

  it('caso 1 → NF-e (homologação, simulador): vUnCom = preço base, Σ vDesc = 49,98, vOutro 0, vNF = 949,62 e ICMSTot = cálculo real do fiscal', async () => {
    const aprovado = await aprovadoDe(pedido1.id);
    expect(aprovado.total_centavos).toBe(total1);
    const { nfe, fiscal, nota } = await emitirNfe(aprovado);
    expect(nfe.itens.map((i) => [i.vUnCom, i.qCom])).toEqual([[48.96, 10], [127.5, 4]]);
    expect(nfe.itens.map((i) => i.vProd)).toEqual(liquido1);
    expect(nfe.itens.map((i) => i.vDesc)).toEqual(rateio1);
    expect(nfe.itens.map((i) => i.vOutro)).toEqual([0, 0]);
    // Manual: vBC do ICMS = vProd − vDesc + vOutro (+ frete, seguro); vICMS = arred(vBC × 18%) por item
    expect(nfe.itens.map((i) => i.vBC)).toEqual(nfe.itens.map((i) => i.vProd - i.vDesc + i.vOutro));
    expect(nfe.itens.map((i) => i.vICMS)).toEqual(nfe.itens.map((i) => arred(BigInt(i.vBC) * 18n, 100n)));
    expect(nfe.tot).toEqual({
      vBC: total1,
      vICMS: nfe.itens.reduce((a, i) => a + i.vICMS, 0),
      vProd: subtotal1,
      vDesc: desconto1,
      vOutro: 0,
      vFrete: 0,
      vNF: total1,
    });
    // o ICMSTot do XML é o do cálculo do fiscal (o mesmo motor, sem conta paralela no faturamento)
    expect({ vBC: fiscal.totais.v_bc, vICMS: fiscal.totais.v_icms, vNF: fiscal.totais.v_nf }).toEqual({ vBC: nfe.tot.vBC, vICMS: nfe.tot.vICMS, vNF: nfe.tot.vNF });
    expect(nota.total_centavos).toBe(total1);
    expect(reais(nfe.tot.vNF)).toBe('949.62');
  });

  it('caso 2 (RN-PED-10, Manual): acréscimo R$ 20,00 → rateado em vOutro, na BC do ICMS; total e ICMSTot fecham em 1.019,60', async () => {
    const acrescimo = 2000;
    const rateio = ratear(acrescimo, liquido1); // 980 e 1020
    const total = subtotal1 + acrescimo;
    const ped = await receber({ tabela_external_id: TABELA_FDV, acrescimo_valor_cents: acrescimo, ajuste_em: 'valor', prazo_percentual_ajuste: 2, total_cents: total });
    expect(rateio).toEqual([980, 1020]);
    expect([ped.acrescimo_valor_centavos, ped.acrescimo_cabecalho_centavos, ped.desconto_cabecalho_centavos, ped.total_centavos].map(Number)).toEqual([acrescimo, acrescimo, 0, total]);
    expect((await itensGravados(ped.id)).map((i) => [i.acr, i.desc, i.total])).toEqual([[980, 0, liquido1[0]! + 980], [1020, 0, liquido1[1]! + 1020]]);
    const d = await detalhe(ped.id);
    expect(d).toMatchObject({ total_centavos: total, acrescimo_centavos: acrescimo, acrescimo_efetivo_pct_bp: arred(BigInt(acrescimo) * 10_000n, BigInt(subtotal1)), desconto_centavos: 0 });

    const { nfe, fiscal } = await emitirNfe(await aprovadoDe(ped.id));
    expect(nfe.itens.map((i) => i.vOutro)).toEqual(rateio);
    expect(nfe.itens.map((i) => i.vDesc)).toEqual([0, 0]);
    expect(nfe.itens.map((i) => i.vBC)).toEqual(nfe.itens.map((i) => i.vProd + i.vOutro));
    expect(nfe.tot).toMatchObject({ vProd: subtotal1, vDesc: 0, vOutro: acrescimo, vBC: total, vNF: total });
    expect(nfe.tot.vICMS).toBe(nfe.itens.reduce((a, i) => a + arred(BigInt(i.vBC) * 18n, 100n), 0));
    expect({ vBC: fiscal.totais.v_bc, vNF: fiscal.totais.v_nf }).toEqual({ vBC: total, vNF: total });
  });

  it('caso 4 (RN-PED-11, RN-PED-10 (2)): total_informado ≠ recalculado entra com divergencia_total_centavos na lista e no detalhe; desconto R$ 1,00 em 3 × R$ 1,00 = 33 + 33 + 34 (centavo no último)', async () => {
    const itens = [1, 2, 3].map((s) => ({ sequencia: s, produto_external_id: s === 2 ? m.produtoB : KIT.produto, quantidade: 1, unidade: 'UN', fator: 1, quantidade_venda: 1, preco_unitario_cents: 100, desconto_cents: 0, total_cents: 100 }));
    const ped = await receber({ desconto_valor_cents: 100, ajuste_em: 'valor', total_cents: 250 }, itens);
    expect(ped.status).toBe('aprovado');
    expect(ratear(100, [100, 100, 100])).toEqual([33, 33, 34]);
    expect((await itensGravados(ped.id)).map((i) => [i.desc, i.total])).toEqual([[33, 67], [33, 67], [34, 66]]);
    expect(Number(ped.total_centavos)).toBe(200);
    expect(Number(ped.total_informado_centavos)).toBe(250);
    expect((await detalhe(ped.id)).divergencia_total_centavos).toBe(50);
    expect((await naLista(ped.id)).divergencia_total_centavos).toBe(50);
    const [rec] = await adm('SELECT estado, erro_codigo FROM integracao_fdv.pedido_recebido WHERE tenant_id = $1 AND pedido_id = $2', [api.t.A, ped.id]);
    expect(rec).toEqual({ estado: 'entregue', erro_codigo: null });
  });

  it('caso 5 (resolvedor tabela_preco): tabela do FDV por external_id resolve; desconhecida fica nula e o pedido entra (preço do item)', async () => {
    expect(pedido1.tabela_preco_id).toBe(m.tabela);
    const ped = await receber({ tabela_external_id: 'TAB-NAO-EXISTE', total_cents: 99_960 });
    expect(ped).toMatchObject({ status: 'aprovado', tabela_preco_id: null });
    expect(Number(ped.total_centavos)).toBe(99_960);
    // sem tabela, o Vlr. tabela é o preço do item e o financeiro é 0 (RN-PED-10 (5) e (6))
    expect(await detalhe(ped.id)).toMatchObject({ valor_tabela_centavos: 99_960, financeiro_info_centavos: 0, total_centavos: 99_960 });
    // sinônimo price_table_id (desenho §1.3) também resolve
    const sin = await receber({ price_table_id: TABELA_FDV, total_cents: 99_960 });
    expect(sin.tabela_preco_id).toBe(m.tabela);
  });

  it('caso 7 (valor exibido × regra): em toda linha da lista, Vlr. tabela + Financ. − Desc. + Acrésc. = Total, e Desc.%/Acrésc.% = R$ ÷ (tabela + financ.)', async () => {
    const r = await api.chamar('A', 'GET', '/v1/pedido/pedidos?limite=100');
    const linhas = (r.json() as { itens: Record<string, number>[] }).itens;
    expect(linhas.length).toBeGreaterThanOrEqual(5);
    for (const l of linhas) {
      const nome = `pedido ${l.numero}`;
      expect(l.valor_tabela_centavos! + l.financeiro_info_centavos! - l.desconto_centavos! + l.acrescimo_centavos!, nome).toBe(l.total_centavos);
      const base = l.valor_tabela_centavos! + l.financeiro_info_centavos!;
      expect(l.desconto_pct_bp, nome).toBe(arred(BigInt(l.desconto_centavos!) * 10_000n, BigInt(base)));
      expect(l.acrescimo_pct_bp, nome).toBe(arred(BigInt(l.acrescimo_centavos!) * 10_000n, BigInt(base)));
      // a lista e o detalhe mostram os mesmos valores
      const d = await detalhe(String(l.id));
      expect([d.valor_tabela_centavos, d.financeiro_info_centavos, d.desconto_centavos, d.acrescimo_centavos, d.total_centavos], nome).toEqual([l.valor_tabela_centavos, l.financeiro_info_centavos, l.desconto_centavos, l.acrescimo_centavos, l.total_centavos]);
    }
  });
});
