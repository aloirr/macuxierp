/**
 * T-0161: a consulta de `GET /v1/plataforma/empresas/:id/entrada/lotes/:lote/erros` (o "Ver erros" da aba Integrações) no PostgreSQL
 * real: RLS e tenant (lote de outra empresa = 404), lote inexistente ou apagado = 404, UUID inválido = 400, máscara RD-2800
 * (RN-INT-01), limite de 200 com o total e módulo sem licença = 422 RN-CORE-02. Montagem do contexto como em
 * `carga-portal-rotas.db.test.ts`. Dados fictícios. Sem Postgres o teste pula (`bash db/scripts/pg-local.sh`).
 */
import { randomUUID } from 'node:crypto';
import type { ContextoPlataformaPorEtapa, Transacao } from '@macuxierp/platform-sdk';
import type { BancoPg } from '@macuxierp/platform-sdk/pg';
import { comoConfigTx, criarBancoEfemero, criarTenant, PG_DISPONIVEL, semearSessaoSuperadmin, type BancoEfemero } from '@macuxierp/platform-sdk/pg-testes';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { rotaErrosLoteEntrada } from './entrada-plataforma-erros';

const INSTANTE = '2026-11-30T20:00:00.000Z';

describe.skipIf(!PG_DISPONIVEL)('erros de um lote da entrada no PostgreSQL real (T-0161)', () => {
  let efemero: BancoEfemero;
  let app: BancoPg;
  let SA: string;
  let SESSAO: string;
  let A: string;
  let OUTRA: string;
  let SEM: string;

  const contexto = (): ContextoPlataformaPorEtapa => ({
    sessao: { superadmin_id: SA, sessao_id: SESSAO }, request_id: `req-${randomUUID()}`, agora: new Date(INSTANTE),
    comPlataforma: <R>(f: (tx: Transacao) => Promise<R>): Promise<R> => comoConfigTx(efemero.admin, SESSAO, f),
    comTenant: (tenant, f) => app.comTenant(tenant, f),
  });
  const ver = (empresa: string, lote: string) =>
    rotaErrosLoteEntrada().executar(contexto(), { corpo: {}, consulta: {}, params: { id: empresa, lote }, cabecalhos: {}, arquivos: {}, todosArquivos: {} });
  const semear = async (tenant: string, erros: unknown[], opc: { total?: number; apagado?: boolean } = {}) => {
    const id = randomUUID();
    const conector = `erp-${tenant.slice(0, 8)}`;
    const [cred] = (await efemero.admin.query(
      `INSERT INTO cadastros.entrada_credencial (tenant_id, conector_id, chave_hmac, chave_prefixo) VALUES ($1, $2, decode(repeat('ab', 32), 'hex'), 'abcd1234')
       ON CONFLICT (conector_id) WHERE substituida_em IS NULL AND revogada_em IS NULL AND deleted_at IS NULL DO UPDATE SET conector_id = EXCLUDED.conector_id RETURNING id`,
      [tenant, conector],
    )).rows;
    await efemero.admin.query(
      `INSERT INTO cadastros.entrada_lote (id, tenant_id, credencial_id, conector_id, entidade, idempotency_key, hash_corpo, corpo, recebidos, com_erro, estado, contagens, erros, concluido_em, deleted_at)
       VALUES ($1, $2, $3, $10, 'cliente', $4, repeat('a', 64), NULL, $5, $6, 'concluido_com_erros', $7::jsonb, $8::jsonb, $11, $9)`,
      [id, tenant, cred.id, `idem-${id}`, Math.max(erros.length, 1), erros.length, JSON.stringify(opc.total ? { erros_total: opc.total } : {}), JSON.stringify(erros), opc.apagado ? INSTANTE : null, conector, INSTANTE],
    );
    return id;
  };

  beforeAll(async () => {
    efemero = await criarBancoEfemero();
    app = efemero.banco('macuxierp_app');
    ({ superadmin_id: SA, sessao_id: SESSAO } = await semearSessaoSuperadmin(efemero.admin));
    A = await criarTenant(efemero.admin, 'erros-lote-a', ['core', 'cadastros']);
    OUTRA = await criarTenant(efemero.admin, 'erros-lote-outra', ['core', 'cadastros']);
    SEM = await criarTenant(efemero.admin, 'erros-lote-sem', ['core']);
  }, 180_000);
  afterAll(async () => {
    await efemero?.remover();
  });

  it('RD-2800: registro com 9 ou mais dígitos sai ***+4 últimos, sem nome nem valor de campo', async () => {
    const lote = await semear(A, [
      { indice: 0, external_id: '12345678901', campo: 'cnpj', codigo: 'cnpj_invalido', valor: 'Fulano de Tal', nome: 'Fulano' },
      { indice: 1, external_id: 'C-12', campo: null, codigo: 'campo_obrigatorio' },
    ]);
    const { corpo } = await ver(A, lote);
    expect(corpo).toMatchObject({ lote_id: lote, entidade: 'cliente', total_erros: 2, erros: [{ registro: '***8901', codigo: 'cnpj_invalido', campo: 'cnpj' }, { registro: 'C-12', codigo: 'campo_obrigatorio', campo: null }] });
    const json = JSON.stringify(corpo);
    expect(json).not.toContain('12345678901');
    expect(json).not.toContain('Fulano');
    expect(Object.keys((corpo as { erros: object[] }).erros[0]!).sort()).toEqual(['campo', 'codigo', 'registro']);
  });

  it('limite de 200: com mais gravados, a lista tem 200 e total_erros traz o total', async () => {
    const muitos = Array.from({ length: 250 }, (_, i) => ({ indice: i, external_id: `E${i}`, campo: null, codigo: 'x' }));
    const { corpo } = await ver(A, await semear(A, muitos, { total: 300 }));
    expect((corpo as { erros: unknown[] }).erros).toHaveLength(200);
    expect(corpo).toMatchObject({ total_erros: 300 });
  });

  it('RLS e tenant: lote de outra empresa, inexistente ou apagado dá 404 sem vazar nada', async () => {
    const deOutra = await semear(OUTRA, [{ indice: 0, external_id: 'SEGREDO1', campo: null, codigo: 'x' }]);
    const cruzado = await ver(A, deOutra).catch((e: unknown) => e);
    expect(cruzado).toMatchObject({ status: 404 });
    expect(JSON.stringify(cruzado) + (cruzado as Error).message).not.toContain('SEGREDO1');
    expect((await ver(OUTRA, deOutra)).corpo).toMatchObject({ lote_id: deOutra });
    await expect(ver(A, randomUUID())).rejects.toMatchObject({ status: 404 });
    await expect(ver(A, await semear(A, [{ indice: 0, external_id: 'X1', campo: null, codigo: 'x' }], { apagado: true }))).rejects.toMatchObject({ status: 404 });
  });

  it('UUID inválido na empresa ou no lote dá 400', async () => {
    await expect(ver(A, 'nao-e-uuid')).rejects.toMatchObject({ status: 400 });
    await expect(ver('nao-e-uuid', randomUUID())).rejects.toMatchObject({ status: 400 });
  });

  it('RN-CORE-02: sem licença do cadastros dá 422', async () => {
    const lote = await semear(SEM, [{ indice: 0, external_id: 'X1', campo: null, codigo: 'x' }]);
    await expect(ver(SEM, lote)).rejects.toMatchObject({ status: 422, codigo: 'RN-CORE-02' });
  });
});
