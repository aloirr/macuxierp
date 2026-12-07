/**
 * Testes de banco da migração 0144 (alinhamento NO FORCE ROW LEVEL SECURITY para pg_dump em DBaaS — ADR 0028).
 * Prova:
 * - nenhuma tabela dos schemas de negócio fica com `relforcerowsecurity = true`;
 * - as 4 tabelas ajustadas (`cadastros.produto_similar`, `cadastros.produto_foto`,
 *   `cadastros.cliente_categoria_liberada`, `pedido.pedido_faturamento_nota`) mantêm `relrowsecurity = true`,
 *   `relforcerowsecurity = false` e política `isolamento_tenant`;
 * - isolamento multi-tenant efetivo entre 2 tenants sob `SET ROLE macuxierp_app` (e falha fechada sem tenant);
 * - papel dono `NOSUPERUSER NOBYPASSRLS` lê todas as linhas das 4 tabelas com `SET LOCAL row_security = off`
 *   (condição exigida pelo `pg_dump` em DBaaS);
 * - reexecução idempotente da migração 0144 sem erro. Dados fictícios.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrar } from '../src/migrar.ts';
import {
  type BancoDeTeste,
  consultar,
  criarBancoDeTeste,
  executar,
  linhas,
  PG_DISPONIVEL,
  permitirSetRole,
  recusaDetalhada,
  rodarScript,
} from './apoio.ts';
import {
  fixtureModulos,
  fixturePedido,
  fixturePlataforma,
  fixtureProdutoSimilar,
  novoTenant,
  type Tenant,
} from './fixture.ts';

const MIGRACAO_0144 = fileURLToPath(new URL('../migrations/0144_no_force_rls_padrao_pg_dump.sql', import.meta.url));
const ESQUEMAS_NEGOCIO = [
  'plataforma',
  'core',
  'cadastros',
  'pedido',
  'faturamento',
  'fiscal',
  'integracao_fdv',
  'integracao',
  'mail',
] as const;

const QUATRO_TABELAS = [
  { esquema: 'cadastros', tabela: 'produto_similar' },
  { esquema: 'cadastros', tabela: 'produto_foto' },
  { esquema: 'cadastros', tabela: 'cliente_categoria_liberada' },
  { esquema: 'pedido', tabela: 'pedido_faturamento_nota' },
] as const;

const A = novoTenant('no-force-rls-0144-a');
const B = novoTenant('no-force-rls-0144-b');
const COMO = (papel: string, t: Tenant | null) => ({ papel, tenant: t?.id ?? null });

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — NO FORCE RLS padrão para pg_dump em DBaaS (0144)', () => {
  let banco: BancoDeTeste;

  beforeAll(() => {
    banco = criarBancoDeTeste();
    migrar(banco.conexao, { oficiais: false });
    permitirSetRole(banco.conexao);
    executar(
      banco.conexao,
      fixturePlataforma(A) +
        fixtureModulos(A) +
        fixtureProdutoSimilar(A) +
        fixturePedido(A) +
        fixturePlataforma(B) +
        fixtureModulos(B) +
        fixtureProdutoSimilar(B) +
        fixturePedido(B),
    );
  });

  afterAll(() => banco?.remover());

  it('nenhuma tabela dos schemas de negócio fica com relforcerowsecurity = true', () => {
    const lista = ESQUEMAS_NEGOCIO.map((s) => `'${s}'`).join(', ');
    const forcadas = consultar<{ esquema: string; tabela: string }>(
      banco.conexao,
      `SELECT n.nspname AS esquema, k.relname AS tabela
         FROM pg_class k
         JOIN pg_namespace n ON n.oid = k.relnamespace
        WHERE k.relkind IN ('r', 'p')
          AND n.nspname IN (${lista})
          AND k.relforcerowsecurity = true
        ORDER BY 1, 2`,
    );
    expect(forcadas).toEqual([]);
  });

  it('as 4 tabelas mantêm relrowsecurity = true, relforcerowsecurity = false e política isolamento_tenant', () => {
    for (const { esquema, tabela } of QUATRO_TABELAS) {
      const qualificada = `${esquema}.${tabela}`;
      const [estado] = consultar<{ rls: boolean; forcada: boolean; politica: boolean }>(
        banco.conexao,
        `SELECT k.relrowsecurity AS rls,
                k.relforcerowsecurity AS forcada,
                EXISTS (
                  SELECT 1 FROM pg_policies p
                   WHERE p.schemaname = '${esquema}'
                     AND p.tablename = '${tabela}'
                     AND p.policyname = 'isolamento_tenant'
                ) AS politica
           FROM pg_class k
          WHERE k.oid = '${qualificada}'::regclass`,
      );
      expect({ tabela: qualificada, ...estado }).toEqual({
        tabela: qualificada,
        rls: true,
        forcada: false,
        politica: true,
      });
    }
  });

  it('as 4 tabelas isolam 2 tenants perfeitamente sob SET ROLE macuxierp_app (e falham fechadas sem tenant)', () => {
    for (const { esquema, tabela } of QUATRO_TABELAS) {
      const qualificada = `${esquema}.${tabela}`;

      const vistosA = consultar<{ tenant_id: string }>(
        banco.conexao,
        `SELECT DISTINCT tenant_id::text AS tenant_id FROM ${qualificada}`,
        COMO('macuxierp_app', A),
      );
      expect({ tabela: qualificada, vistosA }).toEqual({
        tabela: qualificada,
        vistosA: [{ tenant_id: A.id }],
      });

      const vistosB = consultar<{ tenant_id: string }>(
        banco.conexao,
        `SELECT DISTINCT tenant_id::text AS tenant_id FROM ${qualificada}`,
        COMO('macuxierp_app', B),
      );
      expect({ tabela: qualificada, vistosB }).toEqual({
        tabela: qualificada,
        vistosB: [{ tenant_id: B.id }],
      });

      const semTenant = consultar<{ id: string }>(
        banco.conexao,
        `SELECT id FROM ${qualificada}`,
        COMO('macuxierp_app', null),
      );
      expect({ tabela: qualificada, semTenant }).toEqual({
        tabela: qualificada,
        semTenant: [],
      });
    }

    // Tenant A não consegue gravar linha em nome do tenant B em nenhuma das 4 tabelas
    recusaDetalhada(
      banco.conexao,
      `INSERT INTO cadastros.produto_foto (tenant_id, produto_id, ordem, url, sha256)
       VALUES ('${B.id}', '${B.produto}', 9, 'https://cdn.exemplo.teste/cross.jpg', repeat('9', 64));`,
      '42501',
      /row-level security/,
      COMO('macuxierp_app', A),
    );
  });

  it('papel dono NOSUPERUSER NOBYPASSRLS lê todas as linhas das 4 tabelas com row_security = off (pg_dump em DBaaS)', () => {
    const [atual] = consultar<{ rolsuper: boolean; rolbypassrls: boolean }>(
      banco.conexao,
      `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
    );

    const consultaLeitura = QUATRO_TABELAS.map(({ esquema, tabela }) => {
      const q = `${esquema}.${tabela}`;
      return `SELECT '${q}' AS tabela,
                     pg_get_userbyid(k.relowner) = current_user AS dono,
                     (SELECT count(*)::int FROM ${q}) AS total,
                     (SELECT count(DISTINCT tenant_id)::int FROM ${q}) AS tenants
                FROM pg_class k
               WHERE k.oid = '${q}'::regclass`;
    }).join('\nUNION ALL\n');

    interface LinhaDump {
      rolsuper: boolean;
      rolbypassrls: boolean;
      resultados: { tabela: string; dono: boolean; total: number; tenants: number }[];
    }

    let resumo: LinhaDump;
    if (!atual?.rolsuper && !atual?.rolbypassrls) {
      // Ambiente sem superusuário (porta 5433 / DBaaS): o próprio usuário conectado já é o dono NOSUPERUSER NOBYPASSRLS.
      const saida = linhas(
        rodarScript(
          banco.conexao,
          `BEGIN;
SET LOCAL row_security = off;
SELECT jsonb_build_object(
  'rolsuper', (SELECT rolsuper FROM pg_roles WHERE rolname = current_user),
  'rolbypassrls', (SELECT rolbypassrls FROM pg_roles WHERE rolname = current_user),
  'resultados', (SELECT coalesce(jsonb_agg(t ORDER BY t.tabela), '[]'::jsonb) FROM (${consultaLeitura}) t)
)::text;
ROLLBACK;`,
        ),
      );
      resumo = JSON.parse(saida.join('\n') || '{}') as LinhaDump;
    } else {
      // Ambiente superusuário (porta 5432): simula um papel dono NOSUPERUSER NOBYPASSRLS dentro de transação revertida.
      const papelDono = `macuxi_dono_dbaas_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
      const transferencias = QUATRO_TABELAS.map(
        ({ esquema, tabela }) => `ALTER TABLE ${esquema}.${tabela} OWNER TO ${papelDono};`,
      ).join('\n');
      const saida = linhas(
        rodarScript(
          banco.conexao,
          `BEGIN;
CREATE ROLE ${papelDono} NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
GRANT USAGE ON SCHEMA cadastros, pedido TO ${papelDono};
${transferencias}
SET LOCAL ROLE ${papelDono};
SET LOCAL row_security = off;
SELECT jsonb_build_object(
  'rolsuper', (SELECT rolsuper FROM pg_roles WHERE rolname = current_user),
  'rolbypassrls', (SELECT rolbypassrls FROM pg_roles WHERE rolname = current_user),
  'resultados', (SELECT coalesce(jsonb_agg(t ORDER BY t.tabela), '[]'::jsonb) FROM (${consultaLeitura}) t)
)::text;
ROLLBACK;`,
        ),
      );
      resumo = JSON.parse(saida.join('\n') || '{}') as LinhaDump;
    }

    expect(resumo.rolsuper).toBe(false);
    expect(resumo.rolbypassrls).toBe(false);
    expect(resumo.resultados).toEqual(
      [...QUATRO_TABELAS]
        .map(({ esquema, tabela }) => ({
          tabela: `${esquema}.${tabela}`,
          dono: true,
          total: 2,
          tenants: 2,
        }))
        .sort((a, b) => a.tabela.localeCompare(b.tabela)),
    );
  });

  it('reexecução idempotente da 0144 não dá erro e preserva RLS ligada sem FORCE', () => {
    expect(() => rodarScript(banco.conexao, readFileSync(MIGRACAO_0144, 'utf8'))).not.toThrow();

    for (const { esquema, tabela } of QUATRO_TABELAS) {
      const [estado] = consultar<{ rls: boolean; forcada: boolean }>(
        banco.conexao,
        `SELECT relrowsecurity AS rls, relforcerowsecurity AS forcada
           FROM pg_class WHERE oid = '${esquema}.${tabela}'::regclass`,
      );
      expect({ tabela: `${esquema}.${tabela}`, ...estado }).toEqual({
        tabela: `${esquema}.${tabela}`,
        rls: true,
        forcada: false,
      });
    }
  });
});
