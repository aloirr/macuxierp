/**
 * Migração 0128: cadastros.cliente.porte (MEI, ME, EPP, DEMAIS ou NULL).
 * Aditiva, reexecutável e compatível com DBaaS sem superusuário. Dados fictícios.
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

const MIGRACAO = fileURLToPath(new URL('../migrations/0128_cadastros_cliente_porte.sql', import.meta.url));
const A = novoTenant('cliente-porte-0128-a');
const COMO = (papel: string, t: Tenant | null) => ({ papel, tenant: t?.id ?? null });

const atualizarPorte = (valor: string) =>
  `WITH u AS (
     UPDATE cadastros.cliente
        SET porte = ${valor}, updated_at = now()
      WHERE id = '${A.cliente}'
      RETURNING 1
   ) SELECT count(*) FROM u;`;

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — cadastros.cliente.porte (0128)', () => {
  let banco: BancoDeTeste;

  beforeAll(() => {
    banco = criarBancoDeTeste();
    migrar(banco.conexao, { oficiais: false });
    permitirSetRole(banco.conexao);
    executar(banco.conexao, fixturePlataforma(A) + fixtureModulos(A));
  });

  afterAll(() => banco?.remover());

  it('a coluna porte é text e aceita NULL (clientes antigos continuam sem porte)', () => {
    const [col] = consultar<{ t: string; n: boolean }>(
      banco.conexao,
      `SELECT data_type AS t, is_nullable = 'YES' AS n
         FROM information_schema.columns
        WHERE table_schema = 'cadastros' AND table_name = 'cliente' AND column_name = 'porte'`,
    );
    expect(col).toEqual({ t: 'text', n: true });
    const [cli] = consultar<{ porte: string | null }>(
      banco.conexao,
      `SELECT porte FROM cadastros.cliente WHERE id = '${A.cliente}'`,
    );
    expect(cli?.porte).toBeNull();
  });

  it('aceita MEI, ME, EPP, DEMAIS e NULL pelo papel macuxierp_app', () => {
    for (const v of ["'MEI'", "'ME'", "'EPP'", "'DEMAIS'", 'NULL']) {
      expect(numeros(rodarComo(banco.conexao, atualizarPorte(v), COMO('macuxierp_app', A)))).toEqual([1]);
    }
  });

  it('recusa valores fora do domínio (minúsculas, texto livre, vazio) com erro 23514', () => {
    for (const v of ["'mei'", "'Microempresa'", "''", "'OUTRO'"]) {
      recusaDetalhada(banco.conexao, atualizarPorte(v), '23514', /cliente_porte_ck/, COMO('macuxierp_app', A));
    }
  });

  it('é reexecutável sem erro e mantém a constraint cliente_porte_ck', () => {
    rodarScript(banco.conexao, readFileSync(MIGRACAO, 'utf8'), { transacao: true });
    const [ck] = consultar<{ def: string }>(
      banco.conexao,
      `SELECT pg_get_constraintdef(oid) AS def
         FROM pg_constraint
        WHERE conrelid = 'cadastros.cliente'::regclass
          AND conname = 'cliente_porte_ck'`,
    );
    expect(ck?.def).toContain('MEI');
    expect(ck?.def).toContain('DEMAIS');
  });
});
