import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrar } from '../src/migrar.ts';
import {
  type BancoDeTeste,
  consultar,
  criarBancoDeTeste,
  executar,
  permitirSetRole,
  PG_DISPONIVEL,
  privilegiosDe,
  recusaDetalhada,
  rodarScript,
} from './apoio.ts';
import { fixtureModulos, fixturePlataforma, novoTenant } from './fixture.ts';

const MIGRACAO_0156 = fileURLToPath(
  new URL('../migrations/0156_vendedor_identidade_rest_e_worker_estoque.sql', import.meta.url),
);

const A = novoTenant('vend-0156-a');
const B = novoTenant('vend-0156-b');

describe.skipIf(!PG_DISPONIVEL)(
  'banco macuxierp — view vendedor_identidade_rest (RLS) e worker estoque external_id (0156)',
  () => {
    let banco: BancoDeTeste;
    let vendA: string;
    let vendB: string;

    beforeAll(() => {
      banco = criarBancoDeTeste();
      migrar(banco.conexao, { oficiais: false });
      permitirSetRole(banco.conexao);
      executar(banco.conexao, [A, B].map((t) => fixturePlataforma(t) + fixtureModulos(t)).join(''));
      executar(
        banco.conexao,
        `UPDATE cadastros.vendedor SET external_id = 'EXT-VEND-A' WHERE tenant_id = '${A.id}';
         UPDATE cadastros.vendedor SET external_id = 'EXT-VEND-B' WHERE tenant_id = '${B.id}';
         UPDATE cadastros.estoque_saldo SET deleted_at = now(), external_id = NULL WHERE tenant_id = '${A.id}' AND filial_id = '${A.filial}' AND produto_id = '${A.produto}';`,
      );
      vendA = consultar<{ id: string }>(banco.conexao, `SELECT id FROM cadastros.vendedor WHERE tenant_id = '${A.id}'`)[0]!.id;
      vendB = consultar<{ id: string }>(banco.conexao, `SELECT id FROM cadastros.vendedor WHERE tenant_id = '${B.id}'`)[0]!.id;
    }, 180_000);

    afterAll(() => {
      banco?.remover();
    });

    it('cria cadastros.vendedor_identidade_rest com security_invoker=true, sem PII e RLS isolando por tenant', () => {
      const meta = consultar<{ opcoes: string[] | null; colunas: string[] }>(
        banco.conexao,
        `
        SELECT c.reloptions AS opcoes,
               ARRAY(
                 SELECT a.attname
                   FROM pg_attribute a
                  WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
                  ORDER BY a.attnum
               ) AS colunas
          FROM pg_class c
          JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'cadastros' AND c.relname = 'vendedor_identidade_rest'
        `,
      );
      expect(meta).toEqual([
        {
          opcoes: ['security_invoker=true'],
          colunas: ['id', 'tenant_id', 'external_id'],
        },
      ]);

      expect(privilegiosDe(banco.conexao, 'public', 'cadastros.vendedor_identidade_rest')).toBe('-');
      expect(privilegiosDe(banco.conexao, 'macuxierp_worker', 'cadastros.vendedor_identidade_rest')).toBe('-');
      expect(privilegiosDe(banco.conexao, 'macuxierp_app', 'cadastros.vendedor_identidade_rest')).toBe('S');
      expect(privilegiosDe(banco.conexao, 'macuxierp_leitura', 'cadastros.vendedor_identidade_rest')).toBe('S');

      const vistosA = consultar<{ id: string; tenant_id: string; external_id: string }>(
        banco.conexao,
        `SELECT id, tenant_id, external_id FROM cadastros.vendedor_identidade_rest ORDER BY external_id`,
        { papel: 'macuxierp_app', tenant: A.id },
      );
      expect(vistosA).toEqual([{ id: vendA, tenant_id: A.id, external_id: 'EXT-VEND-A' }]);

      const vistosB = consultar<{ id: string; tenant_id: string; external_id: string }>(
        banco.conexao,
        `SELECT id, tenant_id, external_id FROM cadastros.vendedor_identidade_rest ORDER BY external_id`,
        { papel: 'macuxierp_app', tenant: B.id },
      );
      expect(vistosB).toEqual([{ id: vendB, tenant_id: B.id, external_id: 'EXT-VEND-B' }]);

      expect(consultar(banco.conexao, `SELECT id FROM cadastros.vendedor_identidade_rest`, { papel: 'macuxierp_app' })).toEqual([]);
    });

    it('permite macuxierp_worker atualizar external_id e deleted_at em estoque_saldo dentro do tenant (sem liberar outras colunas)', () => {
      executar(
        banco.conexao,
        `UPDATE cadastros.estoque_saldo SET deleted_at = NULL, external_id = 'EXT-EST-A' WHERE filial_id = '${A.filial}' AND produto_id = '${A.produto}';`,
        { papel: 'macuxierp_worker', tenant: A.id },
      );

      const saldo = consultar<{ external_id: string | null; deleted_at: string | null }>(
        banco.conexao,
        `SELECT external_id, deleted_at::text FROM cadastros.estoque_saldo WHERE filial_id = '${A.filial}' AND produto_id = '${A.produto}'`,
        { papel: 'macuxierp_worker', tenant: A.id },
      );
      expect(saldo).toEqual([{ external_id: 'EXT-EST-A', deleted_at: null }]);

      // Outro tenant não vê nem altera via RLS
      executar(
        banco.conexao,
        `UPDATE cadastros.estoque_saldo SET external_id = 'INVASAO' WHERE filial_id = '${A.filial}' AND produto_id = '${A.produto}';`,
        { papel: 'macuxierp_worker', tenant: B.id },
      );
      const aposB = consultar<{ external_id: string | null }>(
        banco.conexao,
        `SELECT external_id FROM cadastros.estoque_saldo WHERE filial_id = '${A.filial}' AND produto_id = '${A.produto}'`,
        { papel: 'macuxierp_worker', tenant: A.id },
      );
      expect(aposB).toEqual([{ external_id: 'EXT-EST-A' }]);

      recusaDetalhada(
        banco.conexao,
        `UPDATE cadastros.estoque_saldo SET created_at = now() WHERE filial_id = '${A.filial}' AND produto_id = '${A.produto}';`,
        '42501',
        /permission denied/,
        { papel: 'macuxierp_worker', tenant: A.id },
      );
    });

    it('reexecuta a migração 0156 de forma idempotente', () => {
      expect(() => rodarScript(banco.conexao, readFileSync(MIGRACAO_0156, 'utf8'), { transacao: true })).not.toThrow();
    });
  },
);
