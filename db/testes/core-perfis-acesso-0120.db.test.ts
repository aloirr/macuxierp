/**
 * v0.3.46 Lote 2 (P2, P1P2-SIM aprovado 03/12/2026), migrações 0120 e 0121:
 * - tabela core.perfil_acesso com RLS por tenant, trigger updated_at e trava imutável do administrador padrão;
 * - seed idempotente dos 8 perfis padrão apenas para empresas reais (nunca tenant_referencia nem excluídos);
 * - ON DELETE CASCADE no tenant (sem quebrar exclusão de tenant sem usuários) e FK composta em plataforma.usuario;
 * - segurança das funções (search_path, prosecdef, COMMENT, REVOKE ALL FROM PUBLIC), grants mínimos e reexecução
 *   idempotente das migrações 0120 e 0121.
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

const MIGRACAO_0120 = fileURLToPath(new URL('../migrations/0120_core_perfis_acesso.sql', import.meta.url));
const MIGRACAO_0121 = fileURLToPath(new URL('../migrations/0121_programa_repositorio_regra5.sql', import.meta.url));
const APP = 'macuxierp_app';
const HASH = '$argon2id$v=19$m=65536,t=3,p=4$c2FsdDAxMjBmaWN0$aGFzaDAxMjBmaWN0aWNpbw';

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — Perfis de acesso editáveis (0120, P2) e Regra 5 (0121)', () => {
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

  it('(a) gatilho semeia os 8 perfis padrão ao inserir tenant real, nunca no tenant_referencia, e RLS isola tenants', () => {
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

    // tenant_referencia nunca recebe perfis de empresa
    const [ref] = consultar<{ n: number }>(
      banco.conexao,
      `SELECT count(*)::int AS n FROM core.perfil_acesso WHERE tenant_id = plataforma.tenant_referencia()`,
    );
    expect(ref?.n).toBe(0);
  });

  it('(b) trava de banco impede renomear codigo/base_perfil, inativar ou excluir o administrador padrão e impede duplicidade', () => {
    recusaApp(
      t1,
      `UPDATE core.perfil_acesso SET ativo = false WHERE codigo = 'administrador';`,
      '23514',
      /perfil administrador padrão não pode ser renomeado, inativado ou excluído/,
    );
    recusaApp(
      t1,
      `UPDATE core.perfil_acesso SET deleted_at = now() WHERE codigo = 'administrador';`,
      '23514',
      /perfil administrador padrão não pode ser renomeado, inativado ou excluído/,
    );
    recusaApp(
      t1,
      `UPDATE core.perfil_acesso SET codigo = 'outro', ativo = false WHERE codigo = 'administrador';`,
      '23514',
      /perfil administrador padrão não pode ser renomeado, inativado ou excluído/,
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

  it('(c) cria perfil personalizado, vincula em plataforma.usuario, bloqueia FK cruzada e permite DELETE de tenant limpo', () => {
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

    // DELETE de tenant limpo (sem usuários) faz cascade nos 8 perfis sem erro
    const tTemp = randomUUID();
    executar(
      banco.conexao,
      `INSERT INTO plataforma.tenant (id, tenant_id, slug, nome, situacao)
       VALUES ('${tTemp}', '${tTemp}', 'em0122', 'Empresa Temporária', 'ativo');
       DELETE FROM plataforma.tenant WHERE id = '${tTemp}';`,
    );
  });

  it('(d) segurança das funções, grants mínimos e reexecução idempotente da 0120 e 0121', () => {
    // Funções com search_path fixo, comentário e sem EXECUTE para public/app/config
    const funcs = consultar<{ nome: string; secdef: boolean; cfg: string[] | null; doc: string | null; pub: boolean; app: boolean; cfg_role: boolean }>(
      banco.conexao,
      `SELECT p.proname AS nome,
              p.prosecdef AS secdef,
              p.proconfig AS cfg,
              obj_description(p.oid, 'pg_proc') AS doc,
              has_function_privilege('public', p.oid, 'EXECUTE') AS pub,
              has_function_privilege('macuxierp_app', p.oid, 'EXECUTE') AS app,
              has_function_privilege('macuxierp_config', p.oid, 'EXECUTE') AS cfg_role
         FROM pg_proc p
         JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'core'
          AND p.proname IN ('semear_perfis_acesso', 'tenant_apos_inserir_perfis', 'perfil_acesso_proteger_admin')
        ORDER BY p.proname`,
    );
    expect(funcs).toHaveLength(3);
    for (const f of funcs) {
      expect(f.cfg).toContain('search_path=pg_catalog, pg_temp');
      expect(f.doc).toBeTruthy();
      expect(f.pub).toBe(false);
      expect(f.app).toBe(false);
      expect(f.cfg_role).toBe(false);
    }

    // Grants mínimos: app não tem DELETE em core.perfil_acesso; worker/leitura leem perfil_acesso_id
    const [grants] = consultar<{ del_app: boolean; sel_worker: boolean; sel_leitura: boolean }>(
      banco.conexao,
      `SELECT has_table_privilege('macuxierp_app', 'core.perfil_acesso', 'DELETE') AS del_app,
              has_column_privilege('macuxierp_worker', 'plataforma.usuario', 'perfil_acesso_id', 'SELECT') AS sel_worker,
              has_column_privilege('macuxierp_leitura', 'plataforma.usuario', 'perfil_acesso_id', 'SELECT') AS sel_leitura`,
    );
    expect(grants).toEqual({ del_app: false, sel_worker: true, sel_leitura: true });

    // Reexecução idempotente da 0120 (mesmo com conflito de nome) e da 0121
    rodarScript(banco.conexao, readFileSync(MIGRACAO_0120, 'utf8'), { transacao: true });
    rodarScript(banco.conexao, readFileSync(MIGRACAO_0121, 'utf8'), { transacao: true });

    const [row] = consultar<{ n: number }>(
      banco.conexao,
      `SELECT count(*)::int AS n FROM core.perfil_acesso WHERE tenant_id = '${t1}' AND deleted_at IS NULL`,
    );
    expect(row?.n).toBe(9);

    // 0121 mantém constraint programa_repositorio_tenant_referencia ativa
    recusaDetalhada(
      banco.conexao,
      `INSERT INTO plataforma.programa_repositorio (tenant_id, slug, nome, descricao, plataforma, versao, url_download)
       VALUES ('${t1}', 'invalido', 'Invalido', 'Desc', 'Windows', 'v1', 'https://exemplo.teste/a.zip');`,
      '23514',
      /programa_repositorio_tenant_referencia/,
    );
  });
});
