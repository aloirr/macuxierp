/**
 * v0.3.46 Lote 2 (REP aprovado, 03/12/2026), migração 0119:
 * - tabela plataforma.programa_repositorio com seed idempotente do Simulador Macuxi (Python, sem .exe);
 * - funções programas_listar, programa_criar, programa_editar e programa_excluir (SECURITY DEFINER, search_path fixo,
 *   EXECUTE apenas macuxierp_config, auditoria e permissao_da_funcao);
 * - validação de HTTPS, plataforma permitida, permissões por perfil e reexecução idempotente.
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
  sessaoSql,
} from './apoio.ts';
import { hashSql } from './fixture.ts';

const MIGRACAO = fileURLToPath(new URL('../migrations/0119_plataforma_repositorios_programas.sql', import.meta.url));
const MIGRACAO_0142 = fileURLToPath(new URL('../migrations/0142_programa_simulador_v1013.sql', import.meta.url));
const CONFIG = 'macuxierp_config';
const SA_MASTER = '5a000000-0000-4000-8000-000000001191';
const SA_CONSULTA = '5a000000-0000-4000-8000-000000001192';
const HASH = '$argon2id$v=19$m=65536,t=3,p=4$c2FsdDAxMTlmaWN0$aGFzaDAxMTlmaWN0aWNpbw';

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — Repositórios de programas (0119, REP)', () => {
  let banco: BancoDeTeste;
  let sessaoMaster: string;
  let sessaoConsulta: string;

  const comoConfig = (sql: string, s: string | null = sessaoMaster): string =>
    linhas(rodarComo(banco.conexao, `${sessaoSql(s)}${sql}`, { papel: CONFIG }))[0] ?? 'null';
  const json = <T>(sql: string, s: string | null = sessaoMaster): T => JSON.parse(comoConfig(sql, s)) as T;
  const um = <T>(sql: string): T => consultar<T>(banco.conexao, sql)[0] as T;
  const recusa = (sql: string, codigo: string, padrao: RegExp, s: string | null = sessaoMaster): void =>
    recusaDetalhada(banco.conexao, `${sessaoSql(s)}${sql}`, codigo, padrao, { papel: CONFIG });

  beforeAll(() => {
    banco = criarBancoDeTeste();
    migrar(banco.conexao, { oficiais: false });
    permitirSetRole(banco.conexao);
    sessaoMaster = randomUUID();
    sessaoConsulta = randomUUID();
    executar(
      banco.conexao,
      `INSERT INTO plataforma.superadmin (id, email, nome, senha_hash, deve_trocar_senha, ativo, perfil)
       VALUES ('${SA_MASTER}', 'sa0119@plataforma.teste', 'Admin Master', '${HASH}', false, true, 'superadmin'),
              ('${SA_CONSULTA}', 'sc0119@plataforma.teste', 'Analista', '${HASH}', false, true, 'consulta_equipe');
       INSERT INTO plataforma.sessao_superadmin (id, superadmin_id, token_hash, expira_em, ultimo_uso_em)
       VALUES ('${sessaoMaster}', '${SA_MASTER}', ${hashSql(sessaoMaster)}, now() + interval '8 hours', now()),
              ('${sessaoConsulta}', '${SA_CONSULTA}', ${hashSql(sessaoConsulta)}, now() + interval '8 hours', now());`,
    );
  });

  afterAll(() => banco?.remover());

  it('(a) seed do Simulador Macuxi em Python v1.0.13 (após 0142) e listagem aberta a qualquer membro da equipe', () => {
    const lista = json<{ itens: { slug: string; nome: string; descricao: string; plataforma: string; versao: string; url_download: string }[] }>(
      'SELECT plataforma.programas_listar();',
      sessaoConsulta,
    );
    expect(lista.itens).toHaveLength(1);
    expect(lista.itens[0]).toMatchObject({
      slug: 'simulador-thathyany',
      descricao: 'Simulador do banco do cliente em Python (sem .exe) para testes e demonstrações da API REST v1 (93 endpoints).',
      plataforma: 'Windows',
      versao: 'v1.0.13',
      url_download: 'https://github.com/aloirr/macuxifdv-simulador/releases/latest/download/MacuxiSimulador-python.zip',
    });

    // Sem sessão: MXS01
    recusa('SELECT plataforma.programas_listar();', 'MXS01', /sessão de superadmin inválida/, null);
  });

  it('(b) CRUD criar, editar e excluir com validações HTTPS/plataforma, auditoria e permissão integracao × editar', () => {
    // Analista (consulta_equipe sem integracao × editar) é bloqueado em criar/editar/excluir (MXS13)
    recusa(
      `SELECT plataforma.programa_criar('App Teste', 'Desc', 'Android', 'v1.0.0', 'https://exemplo.teste/app.apk', 20, 'req-neg');`,
      'MXS13',
      /permissão|acesso/,
      sessaoConsulta,
    );

    // URL sem HTTPS ou plataforma fora da lista são recusadas (22023)
    recusa(
      `SELECT plataforma.programa_criar('App HTTP', 'Desc', 'Windows', 'v1.0', 'http://exemplo.teste/a.zip', 20, 'req-http');`,
      '22023',
      /https:\/\//,
    );
    recusa(
      `SELECT plataforma.programa_criar('App OS', 'Desc', 'macOS', 'v1.0', 'https://exemplo.teste/a.zip', 20, 'req-os');`,
      '22023',
      /plataforma inválida/,
    );

    // Master cria, edita e exclui (soft-delete)
    const criado = json<{ id: string; nome: string; versao: string }>(
      `SELECT plataforma.programa_criar('Conector CLI', 'Ferramenta de carga', 'Linux', 'v2.0.0', 'https://exemplo.teste/cli.tar.gz', 30, 'req-c1');`,
    );
    expect(criado.nome).toBe('Conector CLI');

    const editado = json<{ id: string; versao: string; plataforma: string }>(
      `SELECT plataforma.programa_editar('${criado.id}', 'Conector CLI', 'Atualizado', 'Web', 'v2.1.0', 'https://exemplo.teste/cli-2.tar.gz', 25, 'req-e1');`,
    );
    expect(editado).toMatchObject({ id: criado.id, versao: 'v2.1.0', plataforma: 'Web' });

    comoConfig(`SELECT plataforma.programa_excluir('${criado.id}', 'req-d1');`);
    const aposDel = json<{ itens: { id: string }[] }>('SELECT plataforma.programas_listar();');
    expect(aposDel.itens.map((x) => x.id)).not.toContain(criado.id);

    // Excluir novamente dá P0002
    recusa(`SELECT plataforma.programa_excluir('${criado.id}', 'req-d2');`, 'P0002', /não encontrado/);

    // Auditoria gravou criar, editar e excluir
    const acoes = consultar<{ acao: string }>(
      banco.conexao,
      `SELECT acao FROM plataforma.auditoria WHERE entidade = 'programa_repositorio' AND entidade_id = '${criado.id}' ORDER BY created_at`,
    ).map((x) => x.acao);
    expect(acoes).toEqual(['plataforma.programa.criar', 'plataforma.programa.editar', 'plataforma.programa.excluir']);
  });

  it('(c) segurança (SECURITY DEFINER, search_path, privilégios, matriz) e reexecução idempotente', () => {
    for (const f of [
      'plataforma.programas_listar()',
      'plataforma.programa_criar(text,text,text,text,text,integer,text)',
      'plataforma.programa_editar(uuid,text,text,text,text,text,integer,text)',
      'plataforma.programa_excluir(uuid,text)',
    ]) {
      const r = um<Record<string, unknown>>(
        `SELECT p.prosecdef AS definer, array_to_string(p.proconfig, ',') AS cfg,
           obj_description(p.oid, 'pg_proc') IS NOT NULL AS comentado,
           EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a WHERE a.grantee = 0) AS publico,
           has_function_privilege('${CONFIG}', p.oid, 'EXECUTE') AS config,
           has_function_privilege('macuxierp_app', p.oid, 'EXECUTE') AS app
         FROM pg_proc p WHERE p.oid = '${f}'::regprocedure`,
      );
      expect({ f, ...r }).toEqual({
        f,
        definer: true,
        cfg: 'search_path=pg_catalog, pg_temp',
        comentado: true,
        publico: false,
        config: true,
        app: false,
      });
    }

    // Reexecutar a 0119 e a 0142 não duplica o seed nem muda os dados
    const antes = json('SELECT plataforma.programas_listar();');
    rodarScript(banco.conexao, readFileSync(MIGRACAO, 'utf8'), { transacao: true });
    rodarScript(banco.conexao, readFileSync(MIGRACAO_0142, 'utf8'), { transacao: true });
    expect(json('SELECT plataforma.programas_listar();')).toEqual(antes);

    // 0142 atualiza v1.0.7 -> v1.0.13, mas preserva versão superior já gravada (>= v1.0.14)
    executar(
      banco.conexao,
      `UPDATE plataforma.programa_repositorio SET versao = 'v1.0.14' WHERE slug = 'simulador-thathyany' AND deleted_at IS NULL;`,
    );
    rodarScript(banco.conexao, readFileSync(MIGRACAO_0142, 'utf8'), { transacao: true });
    const aposNova = json<{ itens: { slug: string; versao: string }[] }>('SELECT plataforma.programas_listar();');
    expect(aposNova.itens.find((x) => x.slug === 'simulador-thathyany')?.versao).toBe('v1.0.14');
  });
});
