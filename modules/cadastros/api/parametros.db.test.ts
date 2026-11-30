/**
 * Parâmetros do cadastros (T-0152, ADR 0026) contra o PostgreSQL real: a flag `padrao` única por tenant, o `cadastros.parametro`
 * (chave/valor jsonb, uma linha viva por chave), as colunas da filial e a RLS entre dois tenants. Mesmo banco efêmero do `sql.db.test.ts`.
 */
import { criarBancoEfemero, criarTenant, PG_DISPONIVEL, type BancoEfemero } from '@macuxierp/platform-sdk/pg-testes';
import type { BancoPg } from '@macuxierp/platform-sdk/pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { criarAmbiente, sessaoDe, transacaoDe } from './apoio-teste';
import { CNPJ_A, CNPJ_B, clienteValido, filialValida } from './fixtures-teste';
import { fontesHttp } from './fontes-http';
import { criarPluginCadastros } from './index';
import { repositoriosSql } from './sql';

const VENDAS = '/parametros/vendas-e-pedido';
const FAT = '/parametros/faturamento-e-nfe';
const CAD = '/parametros/cadastros';

describe.skipIf(!PG_DISPONIVEL)('parâmetros do cadastros (PostgreSQL real)', () => {
  let efemero: BancoEfemero;
  let app: BancoPg;
  let A: string;
  let B: string;
  const adm = sessaoDe('administrador');
  const gerente = sessaoDe('gerente');
  const admin = async (sql: string, p: unknown[] = []) => (await efemero.admin.query(sql, p)).rows;
  const ids: Record<string, string> = {};
  let a: ReturnType<typeof criarAmbiente>;
  let b: ReturnType<typeof criarAmbiente>;

  beforeAll(async () => {
    efemero = await criarBancoEfemero();
    app = efemero.banco('macuxierp_app');
    A = await criarTenant(efemero.admin, 'empresa-a', ['cadastros']);
    B = await criarTenant(efemero.admin, 'empresa-b', ['cadastros']);
    const plugin = () => criarPluginCadastros({ repositorios: repositoriosSql, fontes: fontesHttp(), certificados: { filialTemA1Valido: async () => true } });
    a = criarAmbiente(plugin(), new Date('2026-11-21T15:00:00Z'), transacaoDe(app, A));
    b = criarAmbiente(plugin(), new Date('2026-11-21T15:00:00Z'), transacaoDe(app, B));
    const post = async (amb: typeof a, rota: string, corpo: unknown, sessao = adm) => {
      const r = await amb.chamar('POST', rota, { sessao, corpo });
      expect(r.status, rota).toBe(201);
      return r.corpo as { id: string };
    };
    ids.filialA1 = (await post(a, '/filiais', filialValida())).id;
    ids.filialA2 = (await post(a, '/filiais', filialValida({ cnpj: CNPJ_B, padrao: false }))).id;
    ids.filialB1 = (await post(b, '/filiais', filialValida())).id;
    ids.tabelaA1 = (await post(a, '/tabelas-preco', { nome: 'Varejo', vigencia_inicio: '2026-01-01', padrao: true }, gerente)).id;
    ids.tabelaA2 = (await post(a, '/tabelas-preco', { nome: 'Atacado', vigencia_inicio: '2026-01-01' }, gerente)).id;
    ids.tabelaB1 = (await post(b, '/tabelas-preco', { nome: 'Varejo B', vigencia_inicio: '2026-01-01', padrao: true }, gerente)).id;
    ids.condicaoA = (await post(a, '/condicoes-pagamento', { codigo: '30D', descricao: '30 dias', forma_tpag: '15', prazos_dias: [30], prazo_medio_dias: 30 }, gerente)).id;
  }, 120_000);
  afterAll(async () => {
    await efemero?.remover();
  });

  it('RN-CAD-06: troca a tabela padrão do tenant A sem tocar a do tenant B (uma padrão por tenant)', async () => {
    const r = await a.chamar('PUT', VENDAS, { sessao: adm, corpo: { tabela_preco_padrao_id: ids.tabelaA2 } });
    expect(r.status).toBe(200);
    expect(await admin(`SELECT id FROM cadastros.tabela_preco WHERE padrao AND tenant_id = $1`, [A])).toEqual([{ id: ids.tabelaA2 }]);
    expect(await admin(`SELECT id FROM cadastros.tabela_preco WHERE padrao AND tenant_id = $1`, [B])).toEqual([{ id: ids.tabelaB1 }]);
    expect((await a.chamar('GET', VENDAS, { sessao: adm })).corpo.valores.tabela_preco_padrao_id).toBe(ids.tabelaA2);
    expect((await b.chamar('GET', VENDAS, { sessao: adm })).corpo.valores.tabela_preco_padrao_id).toBe(ids.tabelaB1);
  });

  it('RN-CAD-11: a tabela de outro tenant não vira padrão (404 de dado: referência inexistente)', async () => {
    const r = await a.chamar('PUT', VENDAS, { sessao: adm, corpo: { tabela_preco_padrao_id: ids.tabelaB1 } });
    expect(r.status).toBe(400);
    expect(await admin(`SELECT id FROM cadastros.tabela_preco WHERE padrao AND tenant_id = $1`, [A])).toEqual([{ id: ids.tabelaA2 }]);
  });

  it('RN-CAD-11: troca a filial padrão de A (uma só marcada por tenant)', async () => {
    expect((await a.chamar('PUT', VENDAS, { sessao: adm, corpo: { filial_padrao_id: ids.filialA2 } })).status).toBe(200);
    expect(await admin(`SELECT id FROM cadastros.filial WHERE padrao AND tenant_id = $1`, [A])).toEqual([{ id: ids.filialA2 }]);
    expect(await admin(`SELECT id FROM cadastros.filial WHERE padrao AND tenant_id = $1`, [B])).toEqual([{ id: ids.filialB1 }]);
  });

  it('cliente novo: a condição e o limite gravam em cadastros.parametro (uma linha viva por chave) e valem só no tenant A', async () => {
    await a.chamar('PUT', VENDAS, { sessao: adm, corpo: { condicao_cliente_novo: ids.condicaoA, limite_credito_cliente_novo: 1_000 } });
    await a.chamar('PUT', VENDAS, { sessao: adm, corpo: { limite_credito_cliente_novo: 25_000 } });
    expect(await admin(`SELECT chave, valor FROM cadastros.parametro WHERE tenant_id = $1 AND deleted_at IS NULL ORDER BY chave`, [A])).toEqual([
      { chave: 'vendas-e-pedido.condicao_cliente_novo', valor: ids.condicaoA },
      { chave: 'vendas-e-pedido.limite_credito_cliente_novo', valor: 25_000 },
    ]);
    expect(await admin(`SELECT count(*)::int AS n FROM cadastros.parametro WHERE tenant_id = $1`, [B])).toEqual([{ n: 0 }]);
    const novoA = await a.chamar('POST', '/clientes', { sessao: adm, corpo: clienteValido(ids.filialA1 as string) });
    expect(novoA.corpo).toMatchObject({ condicao_pagamento_id: ids.condicaoA, limite_credito_centavos: 25_000 });
    const novoB = await b.chamar('POST', '/clientes', { sessao: adm, corpo: clienteValido(ids.filialB1 as string) });
    expect(novoB.corpo).toMatchObject({ condicao_pagamento_id: null, limite_credito_centavos: 0 });
    const lido = await b.chamar('GET', VENDAS, { sessao: adm });
    expect(lido.corpo.valores).toMatchObject({ condicao_cliente_novo: null, limite_credito_cliente_novo: null });
  });

  it('PUT idêntico não grava nem audita; null volta ao padrão (a linha continua, com valor null)', async () => {
    const antes = await admin(`SELECT count(*)::int AS n FROM plataforma.auditoria WHERE tenant_id = $1 AND acao = 'cadastros.parametro.alterado'`, [A]);
    await a.chamar('PUT', VENDAS, { sessao: adm, corpo: { limite_credito_cliente_novo: 25_000 } });
    expect(await admin(`SELECT count(*)::int AS n FROM plataforma.auditoria WHERE tenant_id = $1 AND acao = 'cadastros.parametro.alterado'`, [A])).toEqual(antes);
    const r = await a.chamar('PUT', VENDAS, { sessao: adm, corpo: { limite_credito_cliente_novo: null } });
    expect(r.corpo.valores.limite_credito_cliente_novo).toBeNull();
    const novo = await a.chamar('POST', '/clientes', { sessao: adm, corpo: clienteValido(ids.filialA1 as string, { documento: CNPJ_A }) });
    expect(novo.corpo.limite_credito_centavos).toBe(0);
  });

  it('D8 e RN-FIS-02: a tabela de Faturamento e NF-e grava as colunas da filial no tenant certo', async () => {
    const linhas = (await a.chamar('GET', FAT, { sessao: adm })).corpo.valores.filiais as { filial_id: string }[];
    expect(linhas.map((l) => l.filial_id).sort()).toEqual([ids.filialA1, ids.filialA2].sort());
    const novas = linhas.map((l) => (l.filial_id === ids.filialA2 ? { ...l, emissora: true, nfe_serie: 3, nfe_numero_inicial: 500, estabelecimento_industrial: true } : l));
    expect((await a.chamar('PUT', FAT, { sessao: adm, corpo: { filiais: novas } })).status).toBe(200);
    expect(await admin(`SELECT emissora, nfe_serie, nfe_numero_inicial, industrial_ipi FROM cadastros.filial WHERE id = $1`, [ids.filialA2])).toEqual([
      { emissora: true, nfe_serie: 3, nfe_numero_inicial: 500, industrial_ipi: true },
    ]);
    expect(await admin(`SELECT nfe_serie, industrial_ipi FROM cadastros.filial WHERE id = $1`, [ids.filialB1])).toEqual([{ nfe_serie: 1, industrial_ipi: false }]);
    // a filial do outro tenant não entra na tabela de A
    const fora = novas.map((l) => (l.filial_id === ids.filialA1 ? { ...l, filial_id: ids.filialB1 } : l));
    expect((await a.chamar('PUT', FAT, { sessao: adm, corpo: { filiais: fora } })).status).toBe(400);
  });

  it('RN-CAD-14: a obrigatoriedade do tenant A não vale para o tenant B', async () => {
    expect((await a.chamar('PUT', CAD, { sessao: adm, corpo: { obrigatorios_cliente: ['email_nfe'], obrigatorios_produto: ['marca'] } })).status).toBe(200);
    expect(await admin(`SELECT chave, valor FROM cadastros.parametro WHERE tenant_id = $1 AND chave LIKE 'cadastros.%' ORDER BY chave`, [A])).toEqual([
      { chave: 'cadastros.obrigatorios_cliente', valor: ['email_nfe'] },
      { chave: 'cadastros.obrigatorios_produto', valor: ['marca'] },
    ]);
    const emA = await a.chamar('POST', '/clientes', { sessao: adm, corpo: clienteValido(ids.filialA1 as string, { documento: '11444777000161', external_id: 'x1' }) });
    expect(emA).toMatchObject({ status: 422, corpo: { codigo: 'RN-CAD-14' } });
    const emB = await b.chamar('POST', '/clientes', { sessao: adm, corpo: clienteValido(ids.filialB1 as string, { documento: CNPJ_A, external_id: 'x1' }) });
    expect(emB.status).toBe(201);
    expect((await b.chamar('GET', CAD, { sessao: adm })).corpo).toEqual({
      valores: { obrigatorios_cliente: [], obrigatorios_produto: [] }, padroes: ['obrigatorios_cliente', 'obrigatorios_produto'],
    });
  });
});
