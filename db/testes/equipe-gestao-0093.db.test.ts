/**
 * v0.3.35, migração 0093 (T-0140-B; ADR 0012 com a emenda; decisão do Alexandre R-20261128-205823): gestão da equipe
 * Macuxi ERP pelo Acesso do /config. Perfil na plataforma.superadmin (superadmin ou consulta_equipe; as contas
 * anteriores viram superadmin), equipe_criar, equipe_editar, equipe_situacao, equipe_auditoria e equipe_listar com
 * perfil. Matriz de perfis, último administrador com duas transações concorrentes, revogação de sessões (também a
 * reentrada pelo BKO), e-mail normalizado repetido, isolamento (consulta não chama Empresas nem Integrações) e
 * auditoria sem nome, e-mail nem hash. Dados fictícios.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrar } from '../src/migrar.ts';
import { rodarScriptAssincrono } from '../src/psql.ts';
import {
  type BancoDeTeste,
  consultar,
  criarBancoDeTeste,
  executar,
  linhas,
  PG_DISPONIVEL,
  type PastaDeMigracoes,
  pastaComMigracoesAntesDe,
  permitirSetRole,
  recusaDetalhada,
  rodarComo,
  rodarScript,
  sessaoSql,
} from './apoio.ts';
import { fixturePlataforma, hashSql, novoTenant } from './fixture.ts';

const SQL_0093 = readFileSync(
  fileURLToPath(new URL('../migrations/0093_plataforma_equipe_gestao.sql', import.meta.url)),
  'utf8',
);
const CONFIG = 'macuxierp_config';
const REFERENCIA = '00000000-0000-0000-0000-000000000000';
const HASH = '$argon2id$v=19$m=65536,t=3,p=4$c2FsdGZpY3RpY2lv$aGFzaGZpY3RpY2lv';
const HASH_NOVO = '$argon2id$v=19$m=65536,t=3,p=4$c2FsdG5vdm8$aGFzaG5vdm8';
const ANTIGO = '5a000000-0000-4000-8000-000000000930';
const ADM = '5a000000-0000-4000-8000-000000000931';
const CONSULTA = '5a000000-0000-4000-8000-000000000932';
const NOME_ADM = 'Alice Ficticia';
const NOME_CONSULTA = 'Otavio Consulta';
const EMAIL_ADM = 'alice-0093@example.com';
const EMAIL_CONSULTA = 'otavio-0093@example.com';
const ACOES = "('plataforma.equipe.criar', 'plataforma.equipe.editar', 'plataforma.equipe.situacao')";

const FUNCOES_PORTAL = [
  'plataforma.equipe_listar()',
  'plataforma.equipe_auditoria(integer)',
  'plataforma.equipe_criar(text, text, text, text, text)',
  'plataforma.equipe_editar(uuid, text, text, text)',
  'plataforma.equipe_situacao(uuid, boolean, text)',
  'plataforma.superadmin_sessao_por_token(plataforma.sha256_hex)',
  'plataforma.superadmin_abrir_sessao_pelo_bko(plataforma.sha256_hex, plataforma.sha256_hex, timestamptz)',
] as const;
const FUNCOES_INTERNAS = [
  'plataforma.exigir_membro_equipe(boolean)',
  'plataforma.exigir_superadmin(boolean)',
  'plataforma.travar_equipe()',
  'plataforma.exigir_outro_admin_equipe(uuid)',
  'plataforma.exigir_request_id(text)',
  'plataforma.estado_equipe(plataforma.superadmin)',
  'plataforma.revogar_sessoes_equipe(uuid)',
] as const;

const esperar = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const motivo = (r: PromiseSettledResult<string>): string =>
  r.status === 'rejected' ? String((r.reason as Error).message) : 'ok';
const txt = (v: string | null): string => (v === null ? 'NULL' : `'${v.replace(/'/g, "''")}'`);

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — gestão da equipe do /config (0093, T-0140-B)', () => {
  let banco: BancoDeTeste;
  let anteriores: PastaDeMigracoes;
  let ate0110: PastaDeMigracoes;
  let sAdm: string;
  let sConsulta: string;

  const um = <T>(sql: string): T => consultar<T>(banco.conexao, sql)[0] as T;
  /** Sessão válida do /config do superadmin (só o hash do token; o id é o que a API põe no SET LOCAL). */
  const novaSessao = (sa: string): string => {
    const s = randomUUID();
    executar(
      banco.conexao,
      `INSERT INTO plataforma.sessao_superadmin (id, superadmin_id, token_hash, expira_em, ultimo_uso_em)
         VALUES ('${s}', '${sa}', ${hashSql(s)}, now() + interval '8 hours', now());`,
    );
    return s;
  };
  const membro = (id: string, nome: string, email: string, perfil: string, ativo = true): string =>
    `INSERT INTO plataforma.superadmin (id, email, nome, senha_hash, deve_trocar_senha, ativo, perfil)
       VALUES ('${id}', '${email}', '${nome}', '${HASH}', false, ${ativo}, '${perfil}');`;
  /** Roda como o portal (macuxierp_config) com a sessão; devolve as linhas da saída. */
  const comSessao = (s: string | null, sql: string): string[] =>
    linhas(rodarComo(banco.conexao, `${sessaoSql(s)}${sql}`, { papel: CONFIG }));
  const recusa = (s: string | null, sql: string, codigo: string, padrao: RegExp): void =>
    recusaDetalhada(banco.conexao, `${sessaoSql(s)}${sql}`, codigo, padrao, { papel: CONFIG });

  const criarSql = (nome: string, email: string, perfil: string | null, req: string | null): string =>
    `SELECT plataforma.equipe_criar(${txt(nome)}, ${txt(email)}, ${txt(perfil)}, '${HASH}', ${txt(req)});`;
  const editarSql = (id: string, nome: string | null, perfil: string | null, req = randomUUID()): string =>
    `SELECT plataforma.equipe_editar('${id}', ${txt(nome)}, ${txt(perfil)}, '${req}');`;
  const situacaoSql = (id: string, ativo: boolean, req = randomUUID()): string =>
    `SELECT plataforma.equipe_situacao('${id}', ${ativo}, '${req}');`;

  const retratoEquipe = (): unknown =>
    consultar(
      banco.conexao,
      `SELECT id, nome, email, perfil, ativo, updated_at, reautenticar_desde FROM plataforma.superadmin ORDER BY id`,
    );
  const auditoriasEquipe = (): number =>
    um<{ n: number }>(`SELECT count(*)::int AS n FROM plataforma.auditoria WHERE acao IN ${ACOES}`).n;
  const sessoesAbertas = (sa: string): number =>
    um<{ n: number }>(
      `SELECT count(*)::int AS n FROM plataforma.sessao_superadmin WHERE superadmin_id = '${sa}' AND revogada_em IS NULL`,
    ).n;
  const adminsAtivos = (): number =>
    um<{ n: number }>(
      `SELECT count(*)::int AS n FROM plataforma.superadmin
        WHERE perfil = 'superadmin' AND ativo AND deleted_at IS NULL`,
    ).n;
  /** Deixa ativos, entre os de perfil superadmin, só os ids dados (estado conhecido para o último administrador). */
  const soEstesAdmins = (...ids: string[]): void =>
    executar(
      banco.conexao,
      `UPDATE plataforma.superadmin SET ativo = (id = ANY ('{${ids.join(',')}}'::uuid[])) WHERE perfil = 'superadmin';`,
    );

  beforeAll(() => {
    banco = criarBancoDeTeste();
    anteriores = pastaComMigracoesAntesDe('0093');
    migrar(banco.conexao, { pasta: anteriores.pasta, oficiais: false });
    permitirSetRole(banco.conexao);
    // Conta anterior à 0093 (sem a coluna perfil): migra para superadmin.
    executar(
      banco.conexao,
      `INSERT INTO plataforma.superadmin (id, email, nome, senha_hash, deve_trocar_senha, ativo)
         VALUES ('${ANTIGO}', 'antigo-0093@example.com', 'Antigo Ficticio', '${HASH}', false, true);`,
    );
    // Até a 0109: a 0110 (T-0165) troca os perfis e a matriz; o teste dela é o perfis-email-temporaria-0110.
    ate0110 = pastaComMigracoesAntesDe('0110');
    migrar(banco.conexao, { pasta: ate0110.pasta, oficiais: false });
    executar(
      banco.conexao,
      `${membro(ADM, NOME_ADM, EMAIL_ADM, 'superadmin')}${membro(CONSULTA, NOME_CONSULTA, EMAIL_CONSULTA, 'consulta_equipe')}`,
    );
    sAdm = novaSessao(ADM);
    sConsulta = novaSessao(CONSULTA);
  });

  afterAll(() => {
    anteriores?.remover();
    ate0110?.remover();
    banco?.remover();
  });

  it('estrutura: as contas anteriores viram superadmin; perfil fora da lista é recusado pelo CHECK', () => {
    expect(
      um<{ perfil: string }>(`SELECT perfil FROM plataforma.superadmin WHERE id = '${ANTIGO}'`).perfil,
    ).toBe('superadmin');
    const [c] = consultar<Record<string, unknown>>(
      banco.conexao,
      `SELECT is_nullable AS nulo, column_default AS padrao FROM information_schema.columns
        WHERE table_schema = 'plataforma' AND table_name = 'superadmin' AND column_name = 'perfil'`,
    );
    expect(c).toEqual({ nulo: 'NO', padrao: "'superadmin'::text" });
    expect(() =>
      executar(banco.conexao, `UPDATE plataforma.superadmin SET perfil = 'dono' WHERE id = '${ANTIGO}';`),
    ).toThrow(/superadmin_perfil_check/);
  });

  it('privilégios: as do portal só para o macuxierp_config; as internas para ninguém; SECURITY DEFINER e search_path fixo', () => {
    for (const f of [...FUNCOES_PORTAL, ...FUNCOES_INTERNAS]) {
      const [r] = consultar<Record<string, unknown>>(
        banco.conexao,
        `SELECT has_function_privilege('public', '${f}', 'EXECUTE') AS publico,
           has_function_privilege('macuxierp_app', '${f}', 'EXECUTE') AS app,
           has_function_privilege('macuxierp_worker', '${f}', 'EXECUTE') AS worker,
           has_function_privilege('macuxierp_leitura', '${f}', 'EXECUTE') AS leitura,
           has_function_privilege('${CONFIG}', '${f}', 'EXECUTE') AS config,
           (SELECT array_to_string(p.proconfig, ',') = 'search_path=pg_catalog, pg_temp'
              FROM pg_proc p WHERE p.oid = '${f}'::regprocedure) AS caminho`,
      );
      expect({ f, ...r }).toEqual({
        f,
        publico: false,
        app: false,
        worker: false,
        leitura: false,
        config: (FUNCOES_PORTAL as readonly string[]).includes(f),
        caminho: true,
      });
    }
    const semDefiner = consultar<{ f: string }>(
      banco.conexao,
      `SELECT p.oid::regprocedure::text AS f FROM pg_proc p
        WHERE p.oid IN (${FUNCOES_PORTAL.map((f) => `'${f}'::regprocedure`).join(', ')}) AND NOT p.prosecdef`,
    );
    expect(semDefiner).toEqual([]);
  });

  it('matriz: superadmin lista com perfil; consulta_equipe lista sem perfil; sem sessão, MXS01', () => {
    const lista = (s: string): Record<string, unknown>[] =>
      comSessao(s, `SELECT row_to_json(e) FROM plataforma.equipe_listar() e;`).map(
        (l) => JSON.parse(l) as Record<string, unknown>,
      );
    const doAdm = lista(sAdm);
    expect(doAdm.find((m) => m.id === CONSULTA)).toMatchObject({
      perfil: 'consulta_equipe',
      email: EMAIL_CONSULTA,
    });
    expect(doAdm.find((m) => m.id === ADM)).toMatchObject({ perfil: 'superadmin', situacao: 'ativo' });
    const daConsulta = lista(sConsulta);
    expect(daConsulta.map((m) => m.id).sort()).toEqual(doAdm.map((m) => m.id).sort());
    for (const m of daConsulta) {
      expect(Object.keys(m).sort()).toEqual(['email', 'id', 'nome', 'perfil', 'situacao', 'ultimo_acesso']);
      expect(m.perfil).toBeNull();
    }
    recusa(null, 'SELECT * FROM plataforma.equipe_listar();', 'MXS01', /sessão de superadmin inválida/);
    recusa(
      randomUUID(),
      'SELECT * FROM plataforma.equipe_listar();',
      'MXS01',
      /sessão de superadmin inválida/,
    );
  });

  it('matriz: consulta_equipe não escreve nem lê a auditoria (MXS13, sem gravar nada)', () => {
    const antes = retratoEquipe();
    const n = auditoriasEquipe();
    for (const sql of [
      criarSql('Nova Ficticia', 'nova-0093@example.com', 'consulta_equipe', randomUUID()),
      editarSql(ADM, 'Outro Nome', null),
      editarSql(CONSULTA, null, 'superadmin'),
      situacaoSql(ADM, false),
      'SELECT * FROM plataforma.equipe_auditoria();',
    ])
      recusa(sConsulta, sql, 'MXS13', /perfil de plataforma sem permissão/);
    expect(retratoEquipe()).toEqual(antes);
    expect(auditoriasEquipe()).toBe(n);
  });

  it('isolamento: consulta_equipe recebe MXS13 em toda função do /config que exige Administração (Empresas, Usuários, Integrações)', () => {
    // Toda função com EXECUTE do config que chama exigir_superadmin() sem argumento: chamada com NULLs pela consulta.
    const funcoes = consultar<{ f: string; nome: string; n: number }>(
      banco.conexao,
      `SELECT p.oid::regprocedure::text AS f, p.oid::regproc::text AS nome, p.pronargs::int AS n
         FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
        WHERE has_function_privilege('${CONFIG}', p.oid, 'EXECUTE')
          AND ns.nspname NOT IN ('pg_catalog', 'information_schema')
          AND p.prosrc ~ 'exigir_superadmin\\(\\)'
        ORDER BY 1`,
    );
    const nomes = funcoes.map((f) => f.nome);
    expect(nomes).toEqual(
      expect.arrayContaining(['plataforma.empresas_listar', 'integracao_fdv.portal_ligacoes']),
    );
    expect(funcoes.length).toBeGreaterThan(20);
    for (const { f, nome, n } of funcoes) {
      const args = Array.from({ length: n }, () => 'NULL').join(', ');
      try {
        recusa(sConsulta, `SELECT ${nome}(${args});`, 'MXS13', /perfil de plataforma sem permissão/);
      } catch (e) {
        throw new Error(`${f}: ${(e as Error).message}`);
      }
    }
    // Só a lista da equipe aceita os dois perfis.
    const doisPerfis = consultar<{ f: string }>(
      banco.conexao,
      `SELECT p.oid::regprocedure::text AS f FROM pg_proc p
        WHERE has_function_privilege('${CONFIG}', p.oid, 'EXECUTE') AND p.prosrc ~ 'exigir_membro_equipe'`,
    ).map((r) => r.f);
    expect(doisPerfis).toEqual(['plataforma.equipe_listar()']);
  });

  it('matriz: a consulta_equipe usa as funções da própria conta (e-mail da sessão) e o /eu lê o perfil vigente', () => {
    expect(comSessao(sConsulta, 'SELECT plataforma.superadmin_email_da_sessao();')).toEqual([EMAIL_CONSULTA]);
    const eu = (s: string): string =>
      um<{ perfil: string }>(`SELECT perfil FROM plataforma.superadmin_sessao_por_token(${hashSql(s)})`)
        .perfil;
    expect([eu(sAdm), eu(sConsulta)]).toEqual(['superadmin', 'consulta_equipe']);
    const colunas = um<{ c: string[] }>(
      `SELECT p.proargnames[1 + p.pronargs:] AS c FROM pg_proc p
        WHERE p.oid = 'plataforma.superadmin_sessao_por_token(plataforma.sha256_hex)'::regprocedure`,
    ).c;
    expect(colunas).toEqual([
      'sessao_id',
      'superadmin_id',
      'nome',
      'deve_trocar_senha',
      'expira_em',
      'perfil',
    ]);
  });

  it('criar: e-mail normalizado, troca obrigatória, auditoria {perfil, ativo}; a repetição não cria outra conta', () => {
    const req = randomUUID();
    const n = auditoriasEquipe();
    const [id] = comSessao(
      sAdm,
      criarSql('  Bia Ficticia ', '  Bia-0093@Example.COM ', 'consulta_equipe', req),
    );
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(
      um(`SELECT nome, email, perfil, ativo, deve_trocar_senha, senha_hash, tenant_id FROM plataforma.superadmin
           WHERE id = '${id}'`),
    ).toEqual({
      nome: 'Bia Ficticia',
      email: 'bia-0093@example.com',
      perfil: 'consulta_equipe',
      ativo: true,
      deve_trocar_senha: true,
      senha_hash: HASH,
      tenant_id: REFERENCIA,
    });
    // reenvio com o mesmo request_id (outro hash, como a API faria): o mesmo id, nada novo
    expect(
      comSessao(
        sAdm,
        `SELECT plataforma.equipe_criar('Bia Ficticia', 'bia-0093@example.com', 'consulta_equipe', '${HASH_NOVO}', '${req}');`,
      ),
    ).toEqual([id]);
    expect(um<{ h: string }>(`SELECT senha_hash AS h FROM plataforma.superadmin WHERE id = '${id}'`).h).toBe(
      HASH,
    );
    expect(auditoriasEquipe()).toBe(n + 1);
    expect(
      um(`SELECT tenant_id, usuario_id, superadmin_id, entidade, entidade_id, antes, depois, request_id
            FROM plataforma.auditoria WHERE acao = 'plataforma.equipe.criar' AND request_id = '${req}'`),
    ).toEqual({
      tenant_id: REFERENCIA,
      usuario_id: null,
      superadmin_id: ADM,
      entidade: 'superadmin',
      entidade_id: id,
      antes: null,
      depois: { perfil: 'consulta_equipe', ativo: true },
      request_id: req,
    });
  });

  it('criar: e-mail repetido com caixa e espaços diferentes é MXS15 sem gravar; o de usuário de empresa não conta', () => {
    const antes = retratoEquipe();
    const n = auditoriasEquipe();
    recusa(
      sAdm,
      criarSql('Alice Dois', `  ${EMAIL_ADM.toUpperCase()}  `, 'superadmin', randomUUID()),
      'MXS15',
      /email_em_uso/,
    );
    expect(retratoEquipe()).toEqual(antes);
    expect(auditoriasEquipe()).toBe(n);
    // excluído libera o e-mail; usuário de empresa com o mesmo e-mail não impede (identidades separadas)
    const t = novoTenant('equipe-0093');
    executar(banco.conexao, fixturePlataforma(t));
    const [id] = comSessao(
      sAdm,
      criarSql('Admin Empresa', `adm@${t.slug}.teste`, 'superadmin', randomUUID()),
    );
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('criar: perfil fora da lista, nome curto, campo vazio e request_id vazio: 23514 sem gravar', () => {
    const n = auditoriasEquipe();
    recusa(
      sAdm,
      criarSql('Zé Ficticio', 'ze-0093@example.com', 'dono', randomUUID()),
      '23514',
      /superadmin_perfil_check/,
    );
    recusa(
      sAdm,
      criarSql('Z', 'ze-0093@example.com', 'superadmin', randomUUID()),
      '23514',
      /superadmin_nome_check/,
    );
    recusa(
      sAdm,
      criarSql('Zé Ficticio', 'ze-0093@example.com', null, randomUUID()),
      '23514',
      /campo obrigatório: perfil/,
    );
    recusa(
      sAdm,
      criarSql('Zé Ficticio', '  ', 'superadmin', randomUUID()),
      '23514',
      /campo obrigatório: email/,
    );
    recusa(
      sAdm,
      criarSql('Zé Ficticio', 'ze-0093@example.com', 'superadmin', ' '),
      '23514',
      /campo obrigatório: request_id/,
    );
    expect(
      um<{ n: number }>(
        `SELECT count(*)::int AS n FROM plataforma.superadmin WHERE email = 'ze-0093@example.com'`,
      ).n,
    ).toBe(0);
    expect(auditoriasEquipe()).toBe(n);
  });

  it('editar: nome e perfil (e-mail fixo), auditoria com antes e depois; repetição não grava; alvo inexistente P0002', () => {
    const [id] = comSessao(
      sAdm,
      criarSql('Caio Ficticio', 'caio-0093@example.com', 'consulta_equipe', randomUUID()),
    );
    const req = randomUUID();
    comSessao(sAdm, editarSql(id as string, ' Caio Novo ', null, req));
    comSessao(sAdm, editarSql(id as string, 'Caio Outro', null, req));
    expect(um(`SELECT nome, email, perfil FROM plataforma.superadmin WHERE id = '${id}'`)).toEqual({
      nome: 'Caio Novo',
      email: 'caio-0093@example.com',
      perfil: 'consulta_equipe',
    });
    expect(
      um(`SELECT count(*)::int AS n, min(antes::text) AS antes, min(depois::text) AS depois FROM plataforma.auditoria
           WHERE acao = 'plataforma.equipe.editar' AND request_id = '${req}'`),
    ).toEqual({
      n: 1,
      antes: '{"ativo": true, "perfil": "consulta_equipe"}',
      depois: '{"ativo": true, "perfil": "consulta_equipe"}',
    });
    recusa(sAdm, editarSql(randomUUID(), 'Ninguem', null), 'P0002', /membro da equipe não encontrado/);
    recusa(sAdm, editarSql(id as string, null, null), '23514', /campo obrigatório: nome ou perfil/);
  });

  it('último administrador: rebaixar ou inativar o único ativo é MXS14 sem gravar; com outro ativo, passa', () => {
    soEstesAdmins(ADM);
    const antes = retratoEquipe();
    const n = auditoriasEquipe();
    recusa(
      sAdm,
      editarSql(ADM, 'Alice Nova', 'consulta_equipe'),
      'MXS14',
      /último administrador ativo da equipe/,
    );
    recusa(sAdm, situacaoSql(ADM, false), 'MXS14', /último administrador ativo da equipe/);
    expect(retratoEquipe()).toEqual(antes);
    expect(auditoriasEquipe()).toBe(n);
    expect(sessoesAbertas(ADM)).toBeGreaterThan(0);
    // inativar a consulta e um administrador já inativo não esbarra na guarda
    const [c] = comSessao(
      sAdm,
      criarSql('Dora Ficticia', 'dora-0093@example.com', 'consulta_equipe', randomUUID()),
    );
    comSessao(sAdm, situacaoSql(c as string, false));
    comSessao(sAdm, situacaoSql(ANTIGO, false));
    expect(adminsAtivos()).toBe(1);
  });

  it('sessões: inativar revoga as do alvo; reativar não reabre; rebaixar vale na próxima operação, sem revogar', () => {
    soEstesAdmins(ADM, ANTIGO);
    const sAntigo = novaSessao(ANTIGO);
    const sAntigo2 = novaSessao(ANTIGO);
    // rebaixar: as sessões continuam, mas a próxima operação de Administração já é MXS13
    comSessao(sAdm, editarSql(ANTIGO, null, 'consulta_equipe'));
    expect(sessoesAbertas(ANTIGO)).toBe(2);
    recusa(sAntigo, 'SELECT * FROM plataforma.empresas_listar(NULL, NULL, 10);', 'MXS13', /sem permissão/);
    expect(comSessao(sAntigo, 'SELECT count(*) FROM plataforma.equipe_listar();')).toHaveLength(1);
    // inativar: todas as sessões revogadas, a próxima chamada é MXS01
    comSessao(sAdm, situacaoSql(ANTIGO, false));
    expect(sessoesAbertas(ANTIGO)).toBe(0);
    recusa(sAntigo2, 'SELECT * FROM plataforma.equipe_listar();', 'MXS01', /sessão de superadmin inválida/);
    comSessao(sAdm, situacaoSql(ANTIGO, true));
    expect(sessoesAbertas(ANTIGO)).toBe(0);
    expect(um(`SELECT ativo, perfil FROM plataforma.superadmin WHERE id = '${ANTIGO}'`)).toEqual({
      ativo: true,
      perfil: 'consulta_equipe',
    });
  });

  it('sessões: conceder Administração revoga as sessões do alvo e barra a reentrada pela sessão do BKO já aberta', () => {
    const t = novoTenant('equipe-0093-bko');
    const alvo = randomUUID();
    const email = `adm@${t.slug}.teste`;
    executar(
      banco.conexao,
      `${fixturePlataforma(t)}${membro(alvo, 'Gil Ficticio', email, 'consulta_equipe')}`,
    );
    const sAlvo = novaSessao(alvo);
    const abrir = (refresh: string): string =>
      `SELECT superadmin_id FROM plataforma.superadmin_abrir_sessao_pelo_bko(${hashSql(refresh)},
         ${hashSql(randomUUID())}, now() + interval '1 hour');`;
    // a consulta entra pelo BKO com a sessão da fixture (refresh = id do tenant)
    expect(comSessao(null, abrir(t.id))).toEqual([alvo]);
    expect(sessoesAbertas(alvo)).toBe(2);
    comSessao(sAdm, editarSql(alvo, null, 'superadmin'));
    expect(sessoesAbertas(alvo)).toBe(0);
    recusa(sAlvo, 'SELECT * FROM plataforma.equipe_listar();', 'MXS01', /sessão de superadmin inválida/);
    // a mesma família do BKO, iniciada antes da concessão: nova autenticação (MXS12)
    recusa(null, abrir(t.id), 'MXS12', /sem acesso ao \/config/);
    // um refresh rotacionado da mesma família também é recusado
    const rot = randomUUID();
    executar(
      banco.conexao,
      `INSERT INTO plataforma.sessao (tenant_id, usuario_id, familia, refresh_hash, expira_em)
         SELECT tenant_id, usuario_id, familia, ${hashSql(rot)}, now() + interval '1 day'
           FROM plataforma.sessao WHERE refresh_hash = ${hashSql(t.id)};`,
    );
    recusa(null, abrir(rot), 'MXS12', /sem acesso ao \/config/);
    // novo login no BKO (família nova, depois da concessão): entra como Administrador
    const novo = randomUUID();
    executar(
      banco.conexao,
      `INSERT INTO plataforma.sessao (tenant_id, usuario_id, familia, refresh_hash, expira_em)
         VALUES ('${t.id}', '${t.usuario}', gen_random_uuid(), ${hashSql(novo)}, now() + interval '1 day');`,
    );
    expect(comSessao(null, abrir(novo))).toEqual([alvo]);
    // auditoria da concessão: só {perfil, ativo}
    expect(
      um(`SELECT antes, depois FROM plataforma.auditoria
           WHERE acao = 'plataforma.equipe.editar' AND entidade_id = '${alvo}'`),
    ).toEqual({
      antes: { perfil: 'consulta_equipe', ativo: true },
      depois: { perfil: 'superadmin', ativo: true },
    });
  });

  describe('concorrência do último administrador', () => {
    /** A primeira entra, grava e segura 1 s; a segunda entra 300 ms depois, com a primeira ainda aberta. */
    const corrida = async (s1: string, sql1: string, s2: string, sql2: string) => {
      const script = (s: string, sql: string, segurar: boolean): string =>
        `SET ROLE ${CONFIG};\nBEGIN;\n${sessaoSql(s)}${sql}\n${segurar ? 'SELECT pg_sleep(1);\n' : ''}COMMIT;\n`;
      const p1 = rodarScriptAssincrono(banco.conexao, script(s1, sql1, true));
      await esperar(300);
      const p2 = rodarScriptAssincrono(banco.conexao, script(s2, sql2, false));
      return (await Promise.allSettled([p1, p2])).map(motivo);
    };
    const dois = (): { a: string; b: string; sa: string; sb: string } => {
      const a = randomUUID();
      const b = randomUUID();
      executar(
        banco.conexao,
        `${membro(a, 'Corrida A', `a-${a}@example.com`, 'superadmin')}${membro(b, 'Corrida B', `b-${b}@example.com`, 'superadmin')}`,
      );
      soEstesAdmins(a, b);
      return { a, b, sa: novaSessao(a), sb: novaSessao(b) };
    };

    it('dois administradores inativando um ao outro ao mesmo tempo: um passa, o outro é recusado, sobra um ativo', async () => {
      const { a, b, sa, sb } = dois();
      const n = auditoriasEquipe();
      const r = await corrida(sa, situacaoSql(b, false), sb, situacaoSql(a, false));
      expect(r[0]).toBe('ok');
      // a segunda espera a trava e, depois dela, a sessão do ator já foi revogada (MXS01)
      expect(r[1]).toMatch(/sessão de superadmin inválida|último administrador ativo da equipe/);
      expect(adminsAtivos()).toBe(1);
      expect(auditoriasEquipe()).toBe(n + 1);
    });

    it('inativar o outro e rebaixar a si mesmo ao mesmo tempo: exatamente um MXS14, sem gravação parcial', async () => {
      const { a, b, sa } = dois();
      const sa2 = novaSessao(a);
      const n = auditoriasEquipe();
      const r = await corrida(
        sa,
        situacaoSql(b, false),
        sa2,
        editarSql(a, 'Corrida A Nova', 'consulta_equipe'),
      );
      expect(r).toEqual(['ok', expect.stringMatching(/último administrador ativo da equipe/)]);
      expect(adminsAtivos()).toBe(1);
      expect(um(`SELECT nome, perfil, ativo FROM plataforma.superadmin WHERE id = '${a}'`)).toEqual({
        nome: 'Corrida A',
        perfil: 'superadmin',
        ativo: true,
      });
      expect(auditoriasEquipe()).toBe(n + 1);
    });

    it('rebaixado por uma escrita concorrente: a escrita dele, que esperava a trava, recebe MXS13', async () => {
      const { b, sa, sb } = dois();
      const r = await corrida(
        sa,
        editarSql(b, null, 'consulta_equipe'),
        sb,
        criarSql('Intrusa Ficticia', `intrusa-${b}@example.com`, 'superadmin', randomUUID()),
      );
      expect(r).toEqual(['ok', expect.stringMatching(/perfil de plataforma sem permissão/)]);
      expect(
        um<{ n: number }>(
          `SELECT count(*)::int AS n FROM plataforma.superadmin WHERE email = 'intrusa-${b}@example.com'`,
        ).n,
      ).toBe(0);
      expect(adminsAtivos()).toBe(1);
    });

    it('o mesmo e-mail criado ao mesmo tempo por dois administradores: um cria, o outro recebe MXS15', async () => {
      const { sa, sb } = dois();
      const email = `par-${randomUUID()}@example.com`;
      const r = await corrida(
        sa,
        criarSql('Par Um', email, 'consulta_equipe', randomUUID()),
        sb,
        criarSql('Par Dois', email.toUpperCase(), 'consulta_equipe', randomUUID()),
      );
      expect(r[0]).toBe('ok');
      expect(r[1]).toMatch(/email_em_uso/);
      expect(
        um<{ n: number }>(`SELECT count(*)::int AS n FROM plataforma.superadmin WHERE email = '${email}'`).n,
      ).toBe(1);
    });
  });

  it('auditoria: só Administrador, mais recentes primeiro, até 100, com {perfil, ativo}; sem nome, e-mail nem hash', () => {
    soEstesAdmins(ADM);
    const eventos = comSessao(sAdm, 'SELECT row_to_json(e) FROM plataforma.equipe_auditoria() e;').map(
      (l) => JSON.parse(l) as Record<string, unknown>,
    );
    expect(eventos.length).toBeGreaterThan(5);
    expect(eventos.length).toBe(Math.min(auditoriasEquipe(), 100));
    const instantes = eventos.map((e) => new Date(e.ocorrido_em as string).getTime());
    expect(instantes).toEqual([...instantes].sort((x, y) => y - x));
    for (const e of eventos) {
      expect(Object.keys(e).sort()).toEqual([
        'acao',
        'alvo_id',
        'antes',
        'ator_id',
        'depois',
        'id',
        'ocorrido_em',
        'request_id',
      ]);
      expect(Object.keys(e.depois as object).sort()).toEqual(['ativo', 'perfil']);
      if (e.antes !== null) expect(Object.keys(e.antes as object).sort()).toEqual(['ativo', 'perfil']);
    }
    expect(comSessao(sAdm, 'SELECT count(*) FROM plataforma.equipe_auditoria(3);')).toEqual(['3']);
    expect(comSessao(sAdm, 'SELECT count(*) FROM plataforma.equipe_auditoria(1000);')).toEqual([
      String(Math.min(auditoriasEquipe(), 100)),
    ]);
    // nenhuma linha da auditoria da equipe (nem a gravada) tem nome, e-mail, senha ou hash
    const bruto = consultar<{ j: string }>(
      banco.conexao,
      `SELECT to_jsonb(a)::text AS j FROM plataforma.auditoria a WHERE a.acao IN ${ACOES}`,
    )
      .map((r) => r.j)
      .join('\n');
    expect(bruto).not.toMatch(/@|argon2|Ficticia|Ficticio|Otavio|Alice|senha|hash|token|"nome"|"email"/i);
  });

  it('a 0093 reexecuta sem erro e mantém perfis, funções e privilégios', () => {
    const antes = retratoEquipe();
    rodarScript(banco.conexao, SQL_0093, { transacao: true });
    rodarScript(banco.conexao, SQL_0093, { transacao: true });
    expect(retratoEquipe()).toEqual(antes);
    expect(comSessao(sConsulta, 'SELECT count(*) > 0 FROM plataforma.equipe_listar();')).toEqual(['t']);
    recusa(sConsulta, 'SELECT * FROM plataforma.equipe_auditoria();', 'MXS13', /sem permissão/);
  });
});
