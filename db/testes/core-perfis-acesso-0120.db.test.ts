/**
 * v0.3.46 Lote 2 (P2, P1P2-SIM aprovado 03/12/2026), migração 0120:
 * - tabela core.perfil_acesso com RLS por tenant, trigger updated_at e trava do administrador sempre ativo;
 * - seed idempotente dos 8 perfis padrão para tenants existentes e gatilho automático em novos tenants;
 * - vínculo opcional plataforma.usuario.perfil_acesso_id com FK composta no tenant (impede cruzamento entre empresas);
 * - unicidade de código e nome (case-insensitive) entre perfis não excluídos e reexecução idempotente.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrar } from '../src/migrar.ts';
import { rodarScript } from '../src/psql.ts';
import {
  type BancoDeTeste,
  consultar,
  criarBancoDeTeste,
  executar,
  linhas,
  PG_DISPONIVEL,
  permitirSetRole,
  recusaDetalhada,
  rodarComo,
} from './apoio.ts';

const MIGRACAO = fileURLToPath(new URL('../migrations/0120_core_perfis_acesso.sql', import.meta.url));
const APP = 'macuxierp_app';
const HASH = '$argon2id$v=19$m=65536,t=3,p=4$c2FsdDAxMjBmaWN0$aGFzaDAxMjBmaWN0aWNpbw';

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — Perfis de acesso editáveis (0120, P2)', () => {
  let banco: BancoDeTeste;
  const t1 = randomUUID();
  const t2 = randomUUID();

  const comoApp = (tenant: string, sql: string): string[] =>
    linhas(rodarComo(banco.conexao, sql, { papel: APP, tenant }));

  const recusaApp = (tenant: string, sql: string, codigo: string, padrao: RegExp): void =>
    recusaDetalhada(banco.conexao, sql, codigo, padrao, { papel: APP, tenant });

  beforeAll(() => {
    banco = criarBancoDeTeste();
    migrar(banco.conexao, { oficiais: false });
    permitirSetRole(banco.conexao);
    executar(
      banco.conexao,
      `INSERT INTO plataforma.tenant (id, tenant_id, slug, nome, situacao)
       VALUES ('${t1}', '${t1}', 'em0120', 'Empresa P2 Um', 'ativo'),
              ('${t2}', '${t2}', 'em0121', 'Empresa P2 Dois', 'ativo');`,
    );
  });

  afterAll(() => banco?.remover());

  it('(a) gatilho semeia os 8 perfis padrão ao inserir tenant e RLS isola os tenants', () => {
    const codigosT1 = comoApp(t1, 'SELECT codigo FROM core.perfil_acesso ORDER BY codigo;');
    expect(codigosT1).toEqual([
      'administrador',
      'administrativo',
      'faturista',
      'fiscal',
      'gerente',
      'leitura',
      'supervisor',
      'vendedor',
    ]);

    const totalT2 = comoApp(t2, 'SELECT count(*) FROM core.perfil_acesso;');
    expect(totalT2).toEqual(['8']);

    // Cada tenant enxerga apenas os próprios 8 perfis (RLS)
    const outro = comoApp(t1, `SELECT count(*) FROM core.perfil_acesso WHERE tenant_id = '${t2}';`);
    expect(outro).toEqual(['0']);
  });

  it('(b) trava de banco impede inativar ou excluir o perfil administrador padrão e impede duplicidade de nome/código', () => {
    recusaApp(
      t1,
      `UPDATE core.perfil_acesso SET ativo = false WHERE codigo = 'administrador';`,
      '23514',
      /perfil_acesso_admin_sempre_ativo_ck/,
    );
    recusaApp(
      t1,
      `UPDATE core.perfil_acesso SET deleted_at = now() WHERE codigo = 'administrador';`,
      '23514',
      /perfil_acesso_admin_sempre_ativo_ck/,
    );

    // Duplicidade de nome case-insensitive recusada
    recusaApp(
      t1,
      `INSERT INTO core.perfil_acesso (tenant_id, codigo, nome, origem, base_perfil, escopo, permissoes)
       VALUES ('${t1}', 'faturista_dup', '  faturista ', 'personalizado', 'faturista', 'Dup', '{}'::jsonb);`,
      '23505',
      /perfil_acesso_tenant_nome_uq/,
    );
  });

  it('(c) cria perfil personalizado, vincula em plataforma.usuario e bloqueia FK cruzada entre tenants', () => {
    const [perfilT1] = comoApp(
      t1,
      `INSERT INTO core.perfil_acesso (tenant_id, codigo, nome, origem, base_perfil, escopo, permissoes)
       VALUES ('${t1}', 'faturista_senior', 'Faturista sênior', 'personalizado', 'faturista', 'Faturamento completo', '{"faturamento":{"ver":true,"criar":true,"editar":true,"inativar":true}}'::jsonb)
       RETURNING id;`,
    );
    expect(perfilT1).toBeTruthy();

    const [perfilT2] = comoApp(
      t2,
      `SELECT id FROM core.perfil_acesso WHERE codigo = 'faturista' LIMIT 1;`,
    );
    expect(perfilT2).toBeTruthy();

    const u1 = randomUUID();
    comoApp(
      t1,
      `INSERT INTO plataforma.usuario (id, tenant_id, email, nome, senha_hash, perfil, perfil_acesso_id)
       VALUES ('${u1}', '${t1}', 'fat.senior@p2.teste', 'Maria Faturista', '${HASH}', 'faturista', '${perfilT1}');`,
    );

    // Tentar vincular usuário de t1 a um perfil_acesso_id de t2 falha com FK composta (23503)
    recusaApp(
      t1,
      `UPDATE plataforma.usuario SET perfil_acesso_id = '${perfilT2}' WHERE id = '${u1}';`,
      '23503',
      /usuario_perfil_acesso_fk/,
    );
  });

  it('(d) reexecução da 0120 é idempotente e não duplica perfis', () => {
    rodarScript(banco.conexao, readFileSync(MIGRACAO, 'utf8'));
    const [row] = consultar<{ n: number }>(
      banco.conexao,
      `SELECT count(*)::int AS n FROM core.perfil_acesso WHERE tenant_id = '${t1}' AND deleted_at IS NULL`,
    );
    // 8 padrão + 1 personalizado ('faturista_senior')
    expect(row?.n).toBe(9);
  });
});
