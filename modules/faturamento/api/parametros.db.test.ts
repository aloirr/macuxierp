/**
 * Parâmetros do faturamento contra o PostgreSQL real (`faturamento.parametro`, migração 0100; ADR 0026, T-0152): upsert idempotente, uma linha viva por
 * (tenant, chave), RLS entre tenants e a leitura segura da emissão. Sem Postgres o teste pula (falha com `MACUXI_PG_EXIGIR=1`).
 */
import { type BancoPg } from '@macuxierp/platform-sdk/pg';
import { criarBancoEfemero, criarTenant, PG_DISPONIVEL, type BancoEfemero } from '@macuxierp/platform-sdk/pg-testes';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IDS } from '../domain/fixtures';
import { uuid } from './apoio-teste';
import { configuracaoFaturamentoSql as repo } from './sql-configuracao';

describe.skipIf(!PG_DISPONIVEL)('parâmetros do faturamento (PostgreSQL real, tabela faturamento.parametro, 0100)', () => {
  let efemero: BancoEfemero;
  let app: BancoPg;
  let A: string;
  let B: string;

  beforeAll(async () => {
    efemero = await criarBancoEfemero();
    app = efemero.banco('macuxierp_app');
    A = await criarTenant(efemero.admin, 'fat-param-a', ['faturamento']);
    B = await criarTenant(efemero.admin, 'fat-param-b', ['faturamento']);
  }, 120_000);
  afterAll(async () => {
    await efemero?.remover();
  });

  const vivas = async (t: string) => (await efemero.admin.query('SELECT chave, valor FROM faturamento.parametro WHERE tenant_id = $1 AND deleted_at IS NULL ORDER BY chave', [t])).rows;

  it('N8 a: sem linha, a leitura devolve vazio (= padrão do contrato) e a leitura da emissão também', async () => {
    expect(await app.comTenant(A, (tx) => repo.lerParametros(tx, 'faturamento-e-nfe'))).toEqual({});
    expect(await app.comTenant(A, (tx) => repo.lerParametrosDaEmissaoSegura(tx, () => { throw new Error('não devia avisar'); }))).toEqual({});
  });

  it('gravar é upsert por (tenant, chave): grava, troca o valor e o mesmo valor repetido não duplica (idempotente)', async () => {
    await app.comTenant(A, (tx) => repo.gravarParametros(tx, 'faturamento-e-nfe', { natureza_operacao: 'VENDA DE PRODUCAO PROPRIA' }));
    await app.comTenant(A, (tx) => repo.gravarParametros(tx, 'faturamento-e-nfe', { natureza_operacao: 'VENDA DE PRODUCAO PROPRIA' }));
    await app.comTenant(A, (tx) => repo.gravarParametros(tx, 'fiscal', { cst_pis_cofins_simples: '49' }));
    expect(await vivas(A)).toEqual([
      { chave: 'faturamento-e-nfe.natureza_operacao', valor: 'VENDA DE PRODUCAO PROPRIA' },
      { chave: 'fiscal.cst_pis_cofins_simples', valor: '49' },
    ]);
    await app.comTenant(A, (tx) => repo.gravarParametros(tx, 'fiscal', { cst_pis_cofins_simples: '99' }));
    expect(await app.comTenant(A, (tx) => repo.lerParametros(tx, 'fiscal'))).toEqual({ cst_pis_cofins_simples: '99' });
    expect(await app.comTenant(A, (tx) => repo.lerParametros(tx, 'faturamento-e-nfe'))).toEqual({ natureza_operacao: 'VENDA DE PRODUCAO PROPRIA' });
    expect(await vivas(A)).toHaveLength(2);
  });

  it('RN-CORE-01: o parâmetro de um tenant não vale para o outro (RLS), na leitura da tela e na da emissão', async () => {
    expect(await app.comTenant(B, (tx) => repo.lerParametros(tx, 'faturamento-e-nfe'))).toEqual({});
    expect(await app.comTenant(B, (tx) => repo.lerParametrosDaEmissaoSegura(tx, () => undefined))).toEqual({});
    await app.comTenant(B, (tx) => repo.gravarParametros(tx, 'fiscal', { cst_pis_cofins_simples: '07' }));
    expect(await app.comTenant(A, (tx) => repo.lerParametrosDaEmissaoSegura(tx, () => undefined))).toEqual({ natureza_operacao: 'VENDA DE PRODUCAO PROPRIA', cst_pis_cofins_simples: '99' });
    expect(await app.comTenant(B, (tx) => repo.lerParametrosDaEmissaoSegura(tx, () => undefined))).toEqual({ cst_pis_cofins_simples: '07' });
    expect(await vivas(B)).toEqual([{ chave: 'fiscal.cst_pis_cofins_simples', valor: '07' }]);
  });

  it('a linha excluída (deleted_at) volta ao padrão e a próxima gravação abre linha nova', async () => {
    const T = await criarTenant(efemero.admin, 'fat-param-del', ['faturamento']);
    await app.comTenant(T, (tx) => repo.gravarParametros(tx, 'fiscal', { cst_pis_cofins_simples: '49' }));
    await efemero.admin.query("UPDATE faturamento.parametro SET deleted_at = now() WHERE tenant_id = $1 AND chave = 'fiscal.cst_pis_cofins_simples'", [T]);
    expect(await app.comTenant(T, (tx) => repo.lerParametros(tx, 'fiscal'))).toEqual({});
    await app.comTenant(T, (tx) => repo.gravarParametros(tx, 'fiscal', { cst_pis_cofins_simples: '08' }));
    expect(await app.comTenant(T, (tx) => repo.lerParametros(tx, 'fiscal'))).toEqual({ cst_pis_cofins_simples: '08' });
  });

  it('RN-FAT-04: a bandeira listada é a da configuração da filial, só do tenant', async () => {
    const T = await criarTenant(efemero.admin, 'fat-param-band', ['faturamento']);
    expect(await app.comTenant(T, (tx) => repo.listarBandeiras(tx))).toEqual([]);
    await app.comTenant(T, (tx) => repo.definir(tx, IDS.filial, true, uuid(5)));
    expect(await app.comTenant(T, (tx) => repo.listarBandeiras(tx))).toEqual([{ filial_id: IDS.filial, nfe_simulada: true }]);
    expect(await app.comTenant(B, (tx) => repo.listarBandeiras(tx))).toEqual([]);
  });

  it('a leitura segura da emissão não derruba a transação quando a consulta falha: devolve o padrão, avisa e a transação segue viva', async () => {
    const avisos: string[] = [];
    const resultado = await app.comTenant(A, async (tx) => {
      // A consulta dos parâmetros aponta para uma tabela inexistente (como a 0100 ainda não aplicada): o resto da transação segue.
      const quebrada = { ...tx, consultar: (async (sql: string, p?: unknown[]) => tx.consultar(sql.includes('FROM faturamento.parametro') ? 'SELECT 1 FROM faturamento.parametro_inexistente' : sql, p)) as typeof tx.consultar };
      const r = await repo.lerParametrosDaEmissaoSegura(quebrada, (m) => avisos.push(m));
      const ainda = await tx.consultar<{ ok: number }>('SELECT 1 AS ok');
      return { r, ainda };
    });
    expect(resultado.r).toEqual({});
    expect(avisos).toEqual(['falha ao ler os parâmetros (42P01)']);
    expect(resultado.ainda).toEqual([{ ok: 1 }]);
  });
});
