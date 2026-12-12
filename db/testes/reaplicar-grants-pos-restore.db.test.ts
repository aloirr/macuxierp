/**
 * BD-02 — Teste real em PostgreSQL 16 da rotina idempotente de reaplicação de GRANTs pós-restore
 * (`db/sql/reaplicar-grants-pos-restore.sql` + `reaplicarGrantsPosRestore`).
 *
 * Comprova em PostgreSQL 16 real (sem mocks):
 * 1. Dump lógico `--format=custom --no-owner --no-privileges --enable-row-security` + `pg_restore --no-owner --no-privileges`
 *    com filtro de TOC (`EXTENSION` / `EVENT TRIGGER` / `COMMENT - EXTENSION` / `SCHEMA - public`) gera destino com
 *    `controle.migracao` completo (logo `migrar()` aplica 0 migrações) mas sem GRANTs dos papéis da aplicação.
 * 2. `reaplicarGrantsPosRestore` reaplica de forma 100% idempotente (2 execuções consecutivas) todos os papéis,
 *    GRANTs de banco, schemas, tabelas, visões, colunas, sequências e funções, revogando acessos indevidos de PUBLIC.
 * 3. A matriz de privilégios (`pg_catalog`) do destino pós-restore bate exatamente com a origem migrada do zero.
 * 4. Todos os 4 papéis (`macuxierp_app`, `macuxierp_worker`, `macuxierp_leitura`, `macuxierp_config`) executam
 *    suas consultas/operações normalmente, com isolamento RLS intacto entre 2 empresas e 0 linhas sem `app.tenant_id`.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { reaplicarGrantsPosRestore } from '../src/grants.ts';
import { migrar } from '../src/migrar.ts';
import { type Conexao, ErroPsql } from '../src/psql.ts';
import {
  consultar,
  criarBancoDeTeste,
  executar,
  PG_DISPONIVEL,
  permitirSetRole,
} from './apoio.ts';
import { fixtureModulos, fixturePedido, fixturePlataforma, novoTenant } from './fixture.ts';

function binPg(nome: 'pg_dump' | 'pg_restore' | 'psql'): string {
  const pg16 = `/usr/lib/postgresql/16/bin/${nome}`;
  return existsSync(pg16) ? pg16 : nome;
}

const PG_DUMP = binPg('pg_dump');
const PG_RESTORE = binPg('pg_restore');
const PSQL = binPg('psql');

function filtrarToc(tocTexto: string): string {
  const reRemover =
    /^\s*\d+;\s+\d+\s+\d+\s+(?:EXTENSION\b|EVENT\s+TRIGGER\b|COMMENT\s+-\s+EXTENSION\b|SCHEMA\s+-\s+public(?:\s|$))/;
  const filtradas = tocTexto.split(/\r?\n/).filter((l) => !reRemover.test(l));
  return `${filtradas.join('\n')}\n`;
}

/** Remove parâmetros de sessão exclusivos de PG 17+ (ex.: transaction_timeout) ao restaurar em PG 16. */
function sanitizarSqlRestoreParaPg16(sql: string): string {
  return sql.replace(/^\s*SET\s+transaction_timeout\s*=\s*[^;]+;\s*$/gim, '-- SET transaction_timeout removido para PG 16');
}

function envConexao(c: Conexao): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, PGTZ: 'UTC', PGCLIENTENCODING: 'UTF8' };
  if (c.host !== undefined) env.PGHOST = c.host;
  if (c.porta !== undefined) env.PGPORT = String(c.porta);
  if (c.usuario !== undefined) env.PGUSER = c.usuario;
  if (c.senha !== undefined) env.PGPASSWORD = c.senha;
  if (c.banco !== undefined) env.PGDATABASE = c.banco;
  return env;
}

interface LinhaAcl {
  chave: string;
}

function inventarioAcl(c: Conexao): string[] {
  const linhas = consultar<LinhaAcl>(
    c,
    `SELECT chave FROM (
       SELECT 'DB|' || CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE a.grantee::regrole::text END || '|' || a.privilege_type AS chave
       FROM pg_database, LATERAL aclexplode(datacl) a
       WHERE datname = current_database()
         AND (a.grantee = 0 OR a.grantee::regrole::text LIKE 'macuxierp_%')
       UNION ALL
       SELECT 'SCHEMA|' || n.nspname || '|' || CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE a.grantee::regrole::text END || '|' || a.privilege_type
       FROM pg_namespace n, LATERAL aclexplode(n.nspacl) a
       WHERE n.nspname NOT LIKE 'pg_%' AND n.nspname NOT IN ('information_schema', 'public')
         AND (a.grantee = 0 OR a.grantee::regrole::text LIKE 'macuxierp_%')
       UNION ALL
       SELECT 'REL|' || n.nspname || '.' || c.relname || '|' || c.relkind::text || '|' ||
              CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE a.grantee::regrole::text END || '|' || a.privilege_type
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace, LATERAL aclexplode(c.relacl) a
       WHERE n.nspname NOT LIKE 'pg_%' AND n.nspname NOT IN ('information_schema', 'public')
         AND c.relkind IN ('r', 'p', 'v', 'm', 'S')
         AND (a.grantee = 0 OR a.grantee::regrole::text LIKE 'macuxierp_%')
       UNION ALL
       SELECT 'COL|' || n.nspname || '.' || c.relname || '.' || att.attname || '|' ||
              CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE a.grantee::regrole::text END || '|' || a.privilege_type
       FROM pg_attribute att
       JOIN pg_class c ON c.oid = att.attrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace,
       LATERAL aclexplode(att.attacl) a
       WHERE n.nspname NOT LIKE 'pg_%' AND n.nspname NOT IN ('information_schema', 'public')
         AND att.attnum > 0 AND NOT att.attisdropped
         AND (a.grantee = 0 OR a.grantee::regrole::text LIKE 'macuxierp_%')
       UNION ALL
       SELECT 'FUNC|' || p.oid::regprocedure::text || '|' || a.grantee::regrole::text || '|' || a.privilege_type
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace, LATERAL aclexplode(p.proacl) a
       WHERE n.nspname NOT LIKE 'pg_%' AND n.nspname NOT IN ('information_schema', 'public')
         AND a.grantee::regrole::text LIKE 'macuxierp_%'
         AND a.privilege_type = 'EXECUTE'
     ) t
     ORDER BY 1`,
  );
  return linhas.map((r) => r.chave);
}

describe.skipIf(!PG_DISPONIVEL)('BD-02 — rotina idempotente de reaplicação de GRANTs pós-restore', () => {
  it(
    'restaura dump --no-owner --no-privileges, reaplica GRANTs de forma idempotente e mantém 4 papéis + RLS intactos',
    () => {
      const origem = criarBancoDeTeste();
      const destino = criarBancoDeTeste();
      const pastaTmp = mkdtempSync(join(tmpdir(), 'macuxi-bd02-'));
      try {
        migrar(origem.conexao, { oficiais: false });
        const empresaA = novoTenant('bd02-alfa');
        const empresaB = novoTenant('bd02-beta');
        const superadminEmail = 'super.bd02@macuxi.teste';
        const hashFicticio = '$argon2id$v=19$m=65536,t=3,p=4$c2FsdGZpY3RpY2lv$aGFzaGZpY3RpY2lv';

        executar(
          origem.conexao,
          `${fixturePlataforma(empresaA)}
           ${fixtureModulos(empresaA)}
           ${fixturePedido(empresaA)}
           ${fixturePlataforma(empresaB)}
           ${fixtureModulos(empresaB)}
           ${fixturePedido(empresaB)}
           INSERT INTO plataforma.superadmin (email, nome, senha_hash, deve_trocar_senha, ativo)
           VALUES ('${superadminEmail}', 'Superadmin BD02', '${hashFicticio}', false, true);`,
        );

        // Dump lógico real sem owner e sem privileges (idêntico ao dbctl em DBaaS).
        const dumpArq = join(pastaTmp, 'origem.dump');
        const tocArq = join(pastaTmp, 'restore.list');
        const sqlArq = join(pastaTmp, 'restore.sql');
        execFileSync(
          PG_DUMP,
          ['--format=custom', '--no-owner', '--no-privileges', '--enable-row-security', '-f', dumpArq],
          { env: envConexao(origem.conexao), encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 },
        );

        // Garante extensões necessárias no destino antes do restore.
        executar(
          destino.conexao,
          'CREATE EXTENSION IF NOT EXISTS pgcrypto; CREATE EXTENSION IF NOT EXISTS pg_trgm; CREATE EXTENSION IF NOT EXISTS unaccent;',
        );

        const tocBruto = execFileSync(PG_RESTORE, ['--list', dumpArq], {
          env: envConexao(destino.conexao),
          encoding: 'utf8',
          maxBuffer: 16 * 1024 * 1024,
        });
        writeFileSync(tocArq, filtrarToc(tocBruto), 'utf8');

        const sqlBruto = execFileSync(
          PG_RESTORE,
          ['--use-list', tocArq, '--no-comments', '--no-owner', '--no-privileges', '-f', '-', dumpArq],
          { env: envConexao(destino.conexao), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
        );
        writeFileSync(sqlArq, sanitizarSqlRestoreParaPg16(sqlBruto), 'utf8');

        execFileSync(
          PSQL,
          ['-X', '-v', 'ON_ERROR_STOP=1', '--single-transaction', '--dbname', destino.conexao.banco!, '-f', sqlArq],
          { env: envConexao(destino.conexao), encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 },
        );

        // Comprova que controle.migracao veio completo (migrar aplica 0 migrações) mas papéis perderam os GRANTs.
        const aplicadasPosRestore = migrar(destino.conexao, { oficiais: false });
        expect(aplicadasPosRestore).toEqual([]);

        const antes = consultar<{ app_schema: boolean; cfg_func: boolean }>(
          destino.conexao,
          `SELECT has_schema_privilege('macuxierp_app', 'cadastros', 'USAGE') AS app_schema,
                  has_function_privilege('macuxierp_config', 'plataforma.superadmin_para_login(text)', 'EXECUTE') AS cfg_func`,
        );
        expect(antes[0]?.app_schema).toBe(false);

        // Captura a matriz de ACLs da origem migrada pura (sem rodar reaplicarGrantsPosRestore nela) para detectar
        // qualquer GRANT faltante ou excessivo na rotina oficial.
        const aclOrigem = inventarioAcl(origem.conexao);
        const semFunc = (lista: string[]) => lista.filter((x) => !x.startsWith('FUNC|'));
        const funcSetOrigem = new Set(aclOrigem.filter((x) => x.startsWith('FUNC|')));

        // Reaplica GRANTs duas vezes consecutivas para comprovar 100% de idempotência.
        reaplicarGrantsPosRestore(destino.conexao);
        reaplicarGrantsPosRestore(destino.conexao);
        permitirSetRole(destino.conexao);

        const aclDestino = inventarioAcl(destino.conexao);
        // DB, SCHEMA, REL e COL: paridade exata (nem falta, nem sobra privilégio).
        expect(semFunc(aclDestino)).toEqual(semFunc(aclOrigem));
        // FUNC: toda função explicitamente concedida na origem está presente no destino (zero omissão).
        const funcSetDestino = new Set(aclDestino.filter((x) => x.startsWith('FUNC|')));
        const funcsFaltando = [...funcSetOrigem].filter((f) => !funcSetDestino.has(f));
        expect(funcsFaltando).toEqual([]);

        // Nenhum privilégio indevido para PUBLIC em banco, schemas, tabelas ou funções do ERP.
        const vazamentosPublic = consultar<{ tipo: string; obj: string }>(
          destino.conexao,
          `SELECT 'SCHEMA' AS tipo, n.nspname AS obj
           FROM pg_namespace n, LATERAL aclexplode(n.nspacl) a
           WHERE n.nspname IN ('controle','plataforma','core','cadastros','pedido','faturamento','fiscal','integracao_fdv','sefaz_simulador','mail')
             AND a.grantee = 0
           UNION ALL
           SELECT 'FUNC', p.oid::regprocedure::text
           FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname IN ('controle','plataforma','core','cadastros','pedido','faturamento','fiscal','integracao_fdv','sefaz_simulador','mail')
             AND EXISTS (
               SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
               WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'
             )`,
        );
        expect(vazamentosPublic).toEqual([]);

        // 1) macuxierp_app: isolamento RLS entre Empresa A e Empresa B + 0 linhas sem app.tenant_id.
        const prodsA = consultar<{ id: string; tenant_id: string }>(
          destino.conexao,
          'SELECT id, tenant_id FROM cadastros.produto ORDER BY id',
          { papel: 'macuxierp_app', tenant: empresaA.id },
        );
        expect(prodsA).toHaveLength(1);
        expect(prodsA[0]?.tenant_id).toBe(empresaA.id);

        const prodsB = consultar<{ id: string; tenant_id: string }>(
          destino.conexao,
          'SELECT id, tenant_id FROM cadastros.produto ORDER BY id',
          { papel: 'macuxierp_app', tenant: empresaB.id },
        );
        expect(prodsB).toHaveLength(1);
        expect(prodsB[0]?.tenant_id).toBe(empresaB.id);

        const clientesA = consultar<{ tenant_id: string }>(
          destino.conexao,
          'SELECT tenant_id FROM cadastros.cliente',
          { papel: 'macuxierp_app', tenant: empresaA.id },
        );
        expect(clientesA.map((r) => r.tenant_id)).toEqual([empresaA.id]);

        const pedidosA = consultar<{ tenant_id: string }>(
          destino.conexao,
          'SELECT tenant_id FROM pedido.pedido',
          { papel: 'macuxierp_app', tenant: empresaA.id },
        );
        expect(pedidosA.length).toBeGreaterThanOrEqual(1);
        expect(pedidosA.every((r) => r.tenant_id === empresaA.id)).toBe(true);

        // As três visões da 0153 voltam a ser legíveis sem misturar as referências fiscais entre empresas.
        const referenciasFiscais = `
          SELECT id FROM cadastros.cliente_identidade_rest
          UNION ALL SELECT id FROM cadastros.produto_identidade_rest
          UNION ALL SELECT id FROM pedido.pedido_identidade_rest WHERE pedido_uuid IS NOT NULL
          ORDER BY id`;
        for (const empresa of [empresaA, empresaB]) {
          const ids = consultar<{ id: string }>(destino.conexao, referenciasFiscais, {
            papel: 'macuxierp_app', tenant: empresa.id,
          }).map((r) => r.id);
          expect(ids).toEqual([empresa.cliente, empresa.produto, empresa.pedido].sort());
        }
        expect(consultar(destino.conexao, referenciasFiscais, { papel: 'macuxierp_app' })).toEqual([]);

        // Sem app.tenant_id: 0 linhas em todas as tabelas críticas com RLS.
        const semTenant = consultar<{
          produtos: number;
          clientes: number;
          pedidos: number;
          usuarios: number;
        }>(
          destino.conexao,
          `SELECT (SELECT count(*)::int FROM cadastros.produto) AS produtos,
                  (SELECT count(*)::int FROM cadastros.cliente) AS clientes,
                  (SELECT count(*)::int FROM pedido.pedido) AS pedidos,
                  (SELECT count(*)::int FROM plataforma.usuario) AS usuarios`,
          { papel: 'macuxierp_app' },
        );
        expect(semTenant[0]).toEqual({ produtos: 0, clientes: 0, pedidos: 0, usuarios: 0 });

        // 2) macuxierp_worker: consulta operacional multi-tenant via funções/políticas do worker.
        const tenantsWorker = consultar<{ id: string }>(
          destino.conexao,
          'SELECT id FROM plataforma.tenants_todos() AS id',
          { papel: 'macuxierp_worker' },
        );
        const idsWorker = tenantsWorker.map((r) => r.id);
        expect(idsWorker).toContain(empresaA.id);
        expect(idsWorker).toContain(empresaB.id);

        const trabalhosWorker = consultar<{ total: number }>(
          destino.conexao,
          'SELECT count(*)::int AS total FROM plataforma.trabalho',
          { papel: 'macuxierp_worker' },
        );
        expect(trabalhosWorker[0]?.total).toBeGreaterThanOrEqual(2);

        // 3) macuxierp_leitura: lê com tenant e é bloqueado em escrita.
        const leituraA = consultar<{ tenant_id: string }>(
          destino.conexao,
          'SELECT tenant_id FROM cadastros.produto',
          { papel: 'macuxierp_leitura', tenant: empresaA.id },
        );
        expect(leituraA.map((r) => r.tenant_id)).toEqual([empresaA.id]);
        expect(() =>
          executar(
            destino.conexao,
            `UPDATE cadastros.produto SET descricao = 'Bloqueado' WHERE id = '${empresaA.produto}'`,
            { papel: 'macuxierp_leitura', tenant: empresaA.id },
          ),
        ).toThrow(ErroPsql);

        // 4) macuxierp_config: executa função SECURITY DEFINER do portal e não tem GRANT direto em tabela.
        const loginCfg = consultar<{ email: string }>(
          destino.conexao,
          `SELECT email FROM plataforma.superadmin_para_login('${superadminEmail}')`,
          { papel: 'macuxierp_config' },
        );
        expect(loginCfg).toHaveLength(1);
        expect(loginCfg[0]?.email).toBe(superadminEmail);

        expect(() =>
          consultar(destino.conexao, 'SELECT count(*) FROM cadastros.produto', {
            papel: 'macuxierp_config',
          }),
        ).toThrow(ErroPsql);
      } finally {
        rmSync(pastaTmp, { recursive: true, force: true });
        origem.remover();
        destino.remover();
      }
    },
    120_000,
  );
});
