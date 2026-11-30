/**
 * T-0158, RN-VEN-45: o "Desc./Acrésc. (%)" (`ajuste_pct_bp`) da condição de pagamento é gravado, alterado e lido, no
 * PostgreSQL real com RLS. Sem Postgres o teste pula (`bash db/scripts/pg-local.sh`).
 */
import type { BancoPg } from '@macuxierp/platform-sdk/pg';
import { criarBancoEfemero, criarTenant, PG_DISPONIVEL, type BancoEfemero } from '@macuxierp/platform-sdk/pg-testes';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { criarAmbiente, sessaoDe, transacaoDe } from './apoio-teste';
import { fontesHttp } from './fontes-http';
import { criarPluginCadastros } from './index';
import { repositoriosSql } from './sql';

const gerente = sessaoDe('gerente');

describe.skipIf(!PG_DISPONIVEL)('RN-VEN-45: ajuste percentual da condição de pagamento (PostgreSQL real)', () => {
  let efemero: BancoEfemero;
  let app: BancoPg;
  let T: string;
  let B: string;
  const admin = async (sql: string, p: unknown[] = []): Promise<Record<string, any>[]> => (await efemero.admin.query(sql, p)).rows; // eslint-disable-line @typescript-eslint/no-explicit-any
  const ambiente = (tenant: string) => criarAmbiente(
    criarPluginCadastros({ repositorios: repositoriosSql, fontes: fontesHttp(), certificados: { filialTemA1Valido: async () => true } }),
    new Date('2026-11-25T15:00:00Z'), transacaoDe(app, tenant),
  );
  const gravado = async (id: string) => (await admin('SELECT ajuste_pct_bp FROM cadastros.condicao_pagamento WHERE id = $1', [id]))[0]!.ajuste_pct_bp as number;
  const criar = async (codigo: string, extra: object = {}) => {
    const r = await ambiente(T).chamar('POST', '/condicoes-pagamento', { sessao: gerente, corpo: { codigo, descricao: 'D', forma_tpag: '15', prazos_dias: [30], ...extra } });
    expect(r.status, JSON.stringify(r.corpo)).toBe(201);
    return (r.corpo as { id: string }).id;
  };

  beforeAll(async () => {
    efemero = await criarBancoEfemero();
    app = efemero.banco('macuxierp_app');
    T = await criarTenant(efemero.admin, 'ajuste-a', ['cadastros']);
    B = await criarTenant(efemero.admin, 'ajuste-b', ['cadastros']);
  }, 120_000);
  afterAll(async () => {
    await efemero?.remover();
  });

  it('RN-VEN-45: o POST grava o ajuste de +200 (acréscimo) e de -150 (desconto)', async () => {
    expect(await gravado(await criar('AJ1', { ajuste_pct_bp: 200 }))).toBe(200);
    expect(await gravado(await criar('AJ2', { ajuste_pct_bp: -150 }))).toBe(-150);
  }, 120_000);

  it('RN-VEN-45: o PATCH altera o ajuste', async () => {
    const id = await criar('AJ3', { ajuste_pct_bp: 200 });
    const r = await ambiente(T).chamar('PATCH', `/condicoes-pagamento/${id}`, { sessao: gerente, corpo: { ajuste_pct_bp: -300 } });
    expect(r.status, JSON.stringify(r.corpo)).toBe(200);
    expect(await gravado(id)).toBe(-300);
  }, 120_000);

  it('RN-VEN-45: o GET lê o ajuste gravado', async () => {
    const id = await criar('AJ4', { ajuste_pct_bp: -150 });
    const r = await ambiente(T).chamar('GET', `/condicoes-pagamento/${id}`, { sessao: gerente });
    expect(r.status).toBe(200);
    expect(r.corpo.ajuste_pct_bp).toBe(-150);
  }, 120_000);

  it('RN-VEN-45: a condição criada sem o campo lê 0', async () => {
    const id = await criar('AJ5');
    expect(await gravado(id)).toBe(0);
    const r = await ambiente(T).chamar('GET', `/condicoes-pagamento/${id}`, { sessao: gerente });
    expect(r.corpo.ajuste_pct_bp).toBe(0);
  }, 120_000);

  it('RN-VEN-45: fora da faixa (-10000 a 10000) é recusado no POST e no PATCH (400 do contrato Zod, antes do 422 do domain), e nada é gravado', async () => {
    const a = ambiente(T);
    const post = await a.chamar('POST', '/condicoes-pagamento', { sessao: gerente, corpo: { codigo: 'AJX', descricao: 'D', forma_tpag: '15', prazos_dias: [30], ajuste_pct_bp: 10_001 } });
    expect(post.status, JSON.stringify(post.corpo)).toBe(400);
    expect((await admin("SELECT count(*)::int AS n FROM cadastros.condicao_pagamento WHERE codigo = 'AJX'"))[0]!.n).toBe(0);
    const id = await criar('AJ6', { ajuste_pct_bp: 100 });
    const patch = await a.chamar('PATCH', `/condicoes-pagamento/${id}`, { sessao: gerente, corpo: { ajuste_pct_bp: -10_001 } });
    expect(patch.status, JSON.stringify(patch.corpo)).toBe(400);
    expect(await gravado(id)).toBe(100);
  }, 120_000);

  it('RLS: outro tenant não lê nem altera o ajuste da condição', async () => {
    const id = await criar('AJ7', { ajuste_pct_bp: 250 });
    const b = ambiente(B);
    expect((await b.chamar('GET', `/condicoes-pagamento/${id}`, { sessao: gerente })).status).toBe(404);
    expect((await b.chamar('PATCH', `/condicoes-pagamento/${id}`, { sessao: gerente, corpo: { ajuste_pct_bp: 0 } })).status).toBe(404);
    expect(await gravado(id)).toBe(250);
  }, 120_000);
});
