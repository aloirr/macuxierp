import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrar } from '../src/migrar.ts';
import {
  type BancoDeTeste,
  criarBancoDeTeste,
  executar,
  PG_DISPONIVEL,
  rodarScript,
} from './apoio.ts';
import { consultar } from '../src/psql.ts';

const MIGRACAO_0155 = fileURLToPath(
  new URL('../migrations/0155_indices_fks_simulador_v1024.sql', import.meta.url),
);

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — índices prefixos em FKs + Simulador v1.0.24 (0155)', () => {
  let banco: BancoDeTeste;

  beforeAll(() => {
    banco = criarBancoDeTeste();
    migrar(banco.conexao, { oficiais: false });
  }, 180_000);

  afterAll(() => {
    banco?.remover();
  });

  it('garante índice com prefixo idêntico para todas as FKs dos schemas de negócio e plataforma', () => {
    const semIndice = consultar<{ schema_name: string; table_name: string; fk_name: string }>(
      banco.conexao,
      `
      SELECT ns.nspname AS schema_name,
             cl.relname AS table_name,
             ct.conname AS fk_name
        FROM pg_constraint ct
        JOIN pg_class cl ON cl.oid = ct.conrelid
        JOIN pg_namespace ns ON ns.oid = cl.relnamespace
       WHERE ct.contype = 'f'
         AND ns.nspname IN ('cadastros', 'core', 'faturamento', 'fiscal', 'integracao_fdv', 'mail', 'pedido', 'plataforma')
         AND NOT EXISTS (
           SELECT 1
             FROM pg_index ix
            WHERE ix.indrelid = ct.conrelid
              AND ix.indisvalid
              AND (ix.indkey::int2[])[0:array_length(ct.conkey, 1) - 1] @> ct.conkey
         )
       ORDER BY 1, 2, 3
      `,
    );
    expect(semIndice).toEqual([]);
  });

  it('atualiza fallback de simulador-thathyany para v1.0.24 e reexecuta a 0155 de forma idempotente', () => {
    // Exercita a transição histórica, mesmo após uma nova versão do simulador.
    executar(banco.conexao, `UPDATE plataforma.programa_repositorio SET versao = 'v1.0.23' WHERE slug = 'simulador-thathyany'`);
    rodarScript(banco.conexao, readFileSync(MIGRACAO_0155, 'utf8'), { transacao: true });
    const regs = consultar<{ slug: string; versao: string }>(
      banco.conexao,
      `SELECT slug, versao FROM plataforma.programa_repositorio WHERE slug = 'simulador-thathyany' AND deleted_at IS NULL`,
    );
    expect(regs).toEqual([{ slug: 'simulador-thathyany', versao: 'v1.0.24' }]);
    expect(() => rodarScript(banco.conexao, readFileSync(MIGRACAO_0155, 'utf8'), { transacao: true })).not.toThrow();
  });
});
