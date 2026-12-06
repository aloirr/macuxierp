/**
 * Migração 0133 (Fase 2 — T-0222, T-0223, T-0225):
 * - cadastros.produto_similar: relação de substitutos com RLS ativa e forçada, isolamento entre tenants,
 *   proibição de auto-referência e unicidade por par ativo;
 * - cadastros.estoque_saldo: previsao_chegada_em (date), oc_numero (text <= 60) e oc_quantidade_escala4 (bigint >= 0);
 * - cadastros.filial: minimo_cif_cents (bigint >= 0), minimo_faturamento_cents (bigint >= 0) e modalidade_frete_padrao;
 * - faturamento.nota: índice nota_cliente_emitida_idx para consultas por cliente e período;
 * - Reexecutável, sem superusuário e sem colunas float/numeric. Dados fictícios.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrar } from '../src/migrar.ts';
import {
  type BancoDeTeste,
  consultar,
  criarBancoDeTeste,
  executar,
  numeros,
  PG_DISPONIVEL,
  permitirSetRole,
  recusaDetalhada,
  rodarComo,
  rodarScript,
} from './apoio.ts';
import { fixtureModulos, fixturePlataforma, novoTenant, type Tenant } from './fixture.ts';

const MIGRACAO = fileURLToPath(new URL('../migrations/0133_fase2_nota_itens_similares_cif_impostos.sql', import.meta.url));
const A = novoTenant('fase2-0133-a');
const B = novoTenant('fase2-0133-b');
const COMO = (papel: string, t: Tenant | null) => ({ papel, tenant: t?.id ?? null });

const PROD_SIM_A = '22222222-2222-4222-8222-222222222201';
const PROD_SIM_B = '22222222-2222-4222-8222-222222222202';

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — Fase 2 similares, previsão de chegada e CIF (0133)', () => {
  let banco: BancoDeTeste;

  beforeAll(() => {
    banco = criarBancoDeTeste();
    migrar(banco.conexao, { oficiais: false });
    permitirSetRole(banco.conexao);
    executar(
      banco.conexao,
      fixturePlataforma(A) +
        fixtureModulos(A) +
        fixturePlataforma(B) +
        fixtureModulos(B) +
        `
INSERT INTO cadastros.produto (id, tenant_id, codigo, descricao, ncm, unidade_comercial, unidade_tributavel, grupo_tributacao, custo_centavos)
VALUES
  ('${PROD_SIM_A}', '${A.id}', 'SIM-A-01', 'Filtro Óleo Similar A', '84212300', 'UN', 'UN', 'padrao', 1200),
  ('${PROD_SIM_B}', '${B.id}', 'SIM-B-01', 'Filtro Óleo Similar B', '84212300', 'UN', 'UN', 'padrao', 1200);
INSERT INTO cadastros.produto_similar (tenant_id, produto_id, produto_similar_id, ordem, external_id)
VALUES
  ('${A.id}', '${A.produto}', '${PROD_SIM_A}', 1, 'SIM-EXT-A-1'),
  ('${B.id}', '${B.produto}', '${PROD_SIM_B}', 1, 'SIM-EXT-B-1');`,
    );
  });

  afterAll(() => banco?.remover());

  it('T-0223: cadastros.produto_similar isola tenants por RLS e bloqueia auto-referência e duplicidade ativa', () => {
    // Isolamento multi-tenant nos 3 papéis (app, worker, leitura) e falha fechada sem tenant
    for (const papel of ['macuxierp_app', 'macuxierp_worker', 'macuxierp_leitura']) {
      expect(
        consultar<{ produto_similar_id: string; ordem: number }>(
          banco.conexao,
          'SELECT produto_similar_id, ordem FROM cadastros.produto_similar ORDER BY ordem',
          COMO(papel, A),
        ),
      ).toEqual([{ produto_similar_id: PROD_SIM_A, ordem: 1 }]);
      expect(
        consultar<{ produto_similar_id: string; ordem: number }>(
          banco.conexao,
          'SELECT produto_similar_id, ordem FROM cadastros.produto_similar ORDER BY ordem',
          COMO(papel, B),
        ),
      ).toEqual([{ produto_similar_id: PROD_SIM_B, ordem: 1 }]);
      expect(
        consultar(banco.conexao, 'SELECT id FROM cadastros.produto_similar', COMO(papel, null)),
      ).toEqual([]);
    }

    // Tenant A não pode gravar linha em nome do tenant B
    recusaDetalhada(
      banco.conexao,
      `INSERT INTO cadastros.produto_similar (tenant_id, produto_id, produto_similar_id, ordem)
       VALUES ('${B.id}', '${B.produto}', '${PROD_SIM_B}', 2);`,
      '42501',
      /row-level security/,
      COMO('macuxierp_app', A),
    );

    // Recusa auto-referência (produto_id = produto_similar_id)
    recusaDetalhada(
      banco.conexao,
      `INSERT INTO cadastros.produto_similar (tenant_id, produto_id, produto_similar_id, ordem)
       VALUES ('${A.id}', '${A.produto}', '${A.produto}', 2);`,
      '23514',
      /produto_similar_diferentes_0133_ck/,
      COMO('macuxierp_app', A),
    );

    // Recusa duplicidade de par ativo
    recusaDetalhada(
      banco.conexao,
      `INSERT INTO cadastros.produto_similar (tenant_id, produto_id, produto_similar_id, ordem)
       VALUES ('${A.id}', '${A.produto}', '${PROD_SIM_A}', 2);`,
      '23505',
      /produto_similar_par_ativo_uq/,
      COMO('macuxierp_app', A),
    );

    // Leitura não pode inserir
    recusaDetalhada(
      banco.conexao,
      `INSERT INTO cadastros.produto_similar (tenant_id, produto_id, produto_similar_id, ordem)
       VALUES ('${A.id}', '${PROD_SIM_A}', '${A.produto}', 1);`,
      '42501',
      /permission denied/,
      COMO('macuxierp_leitura', A),
    );
  });

  it('T-0223: cadastros.estoque_saldo grava previsao_chegada_em, oc_numero e oc_quantidade_escala4 sem float/numeric', () => {
    expect(
      numeros(
        rodarComo(
          banco.conexao,
          `WITH u AS (
             INSERT INTO cadastros.estoque_saldo
               (tenant_id, filial_id, produto_id, quantidade, previsao_chegada_em, oc_numero, oc_quantidade_escala4)
             VALUES ('${A.id}', '${A.filial}', '${A.produto}', 0, '2026-12-12', 'OC-918', 4000000)
             ON CONFLICT (tenant_id, filial_id, produto_id) DO UPDATE
               SET previsao_chegada_em = EXCLUDED.previsao_chegada_em,
                   oc_numero = EXCLUDED.oc_numero,
                   oc_quantidade_escala4 = EXCLUDED.oc_quantidade_escala4
             RETURNING 1
           ) SELECT count(*) FROM u;`,
          COMO('macuxierp_app', A),
        ),
      ),
    ).toEqual([1]);

    const [saldo] = consultar<{
      previsao_chegada_em: string;
      oc_numero: string;
      oc_quantidade_escala4: string;
    }>(
      banco.conexao,
      `SELECT to_char(previsao_chegada_em, 'YYYY-MM-DD') AS previsao_chegada_em,
              oc_numero,
              oc_quantidade_escala4::text AS oc_quantidade_escala4
         FROM cadastros.estoque_saldo
        WHERE filial_id = '${A.filial}' AND produto_id = '${A.produto}'`,
      COMO('macuxierp_app', A),
    );
    expect(saldo).toEqual({
      previsao_chegada_em: '2026-12-12',
      oc_numero: 'OC-918',
      oc_quantidade_escala4: '4000000',
    });

    recusaDetalhada(
      banco.conexao,
      `UPDATE cadastros.estoque_saldo SET oc_quantidade_escala4 = -1 WHERE filial_id = '${A.filial}' AND produto_id = '${A.produto}';`,
      '23514',
      /estoque_saldo_oc_quantidade_0133_ck/,
      COMO('macuxierp_app', A),
    );
  });

  it('T-0225: cadastros.filial aceita minimo_cif_cents, minimo_faturamento_cents e modalidade_frete_padrao', () => {
    expect(
      numeros(
        rodarComo(
          banco.conexao,
          `WITH u AS (
             UPDATE cadastros.filial
                SET minimo_cif_cents = 250000,
                    minimo_faturamento_cents = 50000,
                    modalidade_frete_padrao = 'cif'
              WHERE id = '${A.filial}'
              RETURNING 1
           ) SELECT count(*) FROM u;`,
          COMO('macuxierp_app', A),
        ),
      ),
    ).toEqual([1]);

    recusaDetalhada(
      banco.conexao,
      `UPDATE cadastros.filial SET minimo_cif_cents = -10 WHERE id = '${A.filial}';`,
      '23514',
      /filial_minimo_cif_0133_ck/,
      COMO('macuxierp_app', A),
    );

    recusaDetalhada(
      banco.conexao,
      `UPDATE cadastros.filial SET modalidade_frete_padrao = 'invalido' WHERE id = '${A.filial}';`,
      '23514',
      /filial_modalidade_frete_0133_ck/,
      COMO('macuxierp_app', A),
    );
  });

  it('T-0222 e reexecução: cria índice nota_cliente_emitida_idx e reexecuta a 0133 sem erro', () => {
    const [idx] = consultar<{ indexname: string }>(
      banco.conexao,
      `SELECT indexname FROM pg_indexes WHERE schemaname = 'faturamento' AND indexname = 'nota_cliente_emitida_idx'`,
    );
    expect(idx?.indexname).toBe('nota_cliente_emitida_idx');

    // Reexecução idempotente da 0133
    expect(() => rodarScript(banco.conexao, readFileSync(MIGRACAO, 'utf8'))).not.toThrow();
  });
});
