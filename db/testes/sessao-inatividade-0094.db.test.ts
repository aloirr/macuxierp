/**
 * 0094 (T-0141, v0.3.35; RN-CORE-41; ADR 0023): a sessão expira por inatividade no BKO e no /config.
 * - plataforma.sessao.iniciada_em e ultimo_uso_em, com o backfill da S3 A (menor created_at da família);
 * - plataforma.sessao_tocar(familia, contar_uso, ociosidade, maximo): 1 h sem uso, 12 h desde o login, refresh e
 *   segundo plano sem contar uso, revogação da família, RLS do tenant;
 * - plataforma.sessao_superadmin_valida: 60 min; plataforma.superadmin_sessao_situacao: sem tocar o uso, 8 h;
 * - plataforma.superadmin_abrir_sessao_pelo_bko: exige o BKO ativo e termina no menor entre as 8 h e as 12 h do BKO.
 * Roda também no passo sem superusuário (MACUXI_PG_ADMIN_SEM_SUPER=1). Dados fictícios.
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
  type PastaDeMigracoes,
  pastaComMigracoesAntesDe,
  PG_DISPONIVEL,
  permitirSetRole,
  recusaDetalhada,
  rodarScript,
} from './apoio.ts';
import { fixturePlataforma, hashSql, novoTenant } from './fixture.ts';

const SQL_0094 = readFileSync(
  fileURLToPath(new URL('../migrations/0094_plataforma_sessao_inatividade.sql', import.meta.url)),
  'utf8',
);
const APP = 'macuxierp_app';
const CONFIG = 'macuxierp_config';
const HASH = '$argon2id$v=19$m=65536,t=3,p=4$c2FsdGZpY3RpY2lv$aGFzaGZpY3RpY2lv';
const TOCAR = 'plataforma.sessao_tocar(uuid, boolean, interval, interval)';
const SITUACAO = 'plataforma.superadmin_sessao_situacao(plataforma.sha256_hex)';
const VALIDA = 'plataforma.sessao_superadmin_valida(uuid, text, boolean)';
const ABRIR =
  'plataforma.superadmin_abrir_sessao_pelo_bko(plataforma.sha256_hex, plataforma.sha256_hex, timestamptz)';
const TEMPOS = 'plataforma.sessao_tempos()';
const FAMILIA = 'plataforma.sessao_familia_estado(uuid, uuid, interval, interval)';
/**
 * Espelho de packages/platform-sdk/src/sessao-inatividade.ts (o pacote db não importa o SDK): mudar um lado sem o outro
 * derruba o teste (l). Mesmos nomes e mesmas contas do SDK.
 */
const SDK = {
  SESSAO_OCIOSA_MAX_MS: 60 * 60 * 1000,
  SESSAO_MAXIMA_BKO_MS: 12 * 60 * 60 * 1000,
  SESSAO_MAXIMA_CONFIG_MS: 8 * 60 * 60 * 1000,
  SESSAO_TOQUE_MS: 30 * 1000,
} as const;

const A = novoTenant('sessao-0094-a');
const B = novoTenant('sessao-0094-b');
const SA = '5a000000-0000-4000-8000-000000000941';
const SA_INATIVO = '5a000000-0000-4000-8000-000000000942';
const EMAIL_SA = 'sa-0094@example.com';
// Usuário do BKO com o mesmo e-mail do superadmin (entrada pelo BKO).
const U_SA = randomUUID();

// Famílias gravadas antes da 0094 (backfill da S3 A).
const F_VELHA = randomUUID(); // login há 13 h, girada há 1 h: cai pelo limite
const F_NOVA = randomUUID(); // login há 2 h: ativa
const F_VENCIDA = randomUUID(); // vencida: sem backfill

interface Toque {
  estado: string;
  iniciada_em: string | null;
  ultimo_uso_em: string | null;
  agora: string;
}
interface Situacao extends Toque {
  expira_em: string | null;
}

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — sessão por inatividade (0094, T-0141, RN-CORE-41)', () => {
  let banco: BancoDeTeste;
  let anteriores: PastaDeMigracoes;

  const um = <T>(sql: string): T => consultar<T>(banco.conexao, sql)[0] as T;
  /** Família nova no tenant, com uma linha viva; `ajuste` é o SET das colunas de tempo (relógio do banco). */
  const familia = (t = A, ajuste = ''): string => {
    const f = randomUUID();
    executar(
      banco.conexao,
      `INSERT INTO plataforma.sessao (tenant_id, usuario_id, familia, refresh_hash, expira_em)
         VALUES ('${t.id}', '${t.usuario}', '${f}', ${hashSql(f)}, now() + interval '30 days');
       ${ajuste ? `UPDATE plataforma.sessao SET ${ajuste} WHERE familia = '${f}';` : ''}`,
    );
    return f;
  };
  const tocar = (f: string, contar = true, t = A, ocio = '60 minutes', maximo = '12 hours'): Toque =>
    consultar<Toque>(
      banco.conexao,
      `SELECT * FROM plataforma.sessao_tocar('${f}', ${contar}, interval '${ocio}', interval '${maximo}')`,
      { papel: APP, tenant: t.id },
    )[0] as Toque;
  const usoDe = (f: string): string =>
    um<{ u: string }>(`SELECT max(ultimo_uso_em)::text AS u FROM plataforma.sessao WHERE familia = '${f}'`).u;
  const vivas = (f: string): number =>
    um<{ n: number }>(
      `SELECT count(*)::int AS n FROM plataforma.sessao WHERE familia = '${f}' AND revogada_em IS NULL`,
    ).n;

  /** Sessão do /config gravada pelo admin; devolve o texto do token (o hash vai ao banco). */
  const sessaoConfig = (sa = SA, ajuste = ''): string => {
    const token = randomUUID();
    executar(
      banco.conexao,
      `INSERT INTO plataforma.sessao_superadmin (superadmin_id, token_hash, expira_em, ultimo_uso_em)
         VALUES ('${sa}', ${hashSql(token)}, now() + interval '8 hours', now());
       ${ajuste ? `UPDATE plataforma.sessao_superadmin SET ${ajuste} WHERE token_hash = ${hashSql(token)};` : ''}`,
    );
    return token;
  };
  const situacao = (token: string): Situacao =>
    consultar<Situacao>(
      banco.conexao,
      `SELECT * FROM plataforma.superadmin_sessao_situacao(${hashSql(token)})`,
      {
        papel: CONFIG,
      },
    )[0] as Situacao;
  const usoConfig = (token: string): string =>
    um<{ u: string }>(
      `SELECT ultimo_uso_em::text AS u FROM plataforma.sessao_superadmin WHERE token_hash = ${hashSql(token)}`,
    ).u;

  beforeAll(() => {
    banco = criarBancoDeTeste();
    anteriores = pastaComMigracoesAntesDe('0094');
    migrar(banco.conexao, { pasta: anteriores.pasta, oficiais: false });
    permitirSetRole(banco.conexao);
    executar(banco.conexao, `${fixturePlataforma(A)}${fixturePlataforma(B)}`);
    // Sessões abertas antes da publicação (uma linha por giro; created_at é o do giro).
    executar(
      banco.conexao,
      `INSERT INTO plataforma.sessao (tenant_id, usuario_id, familia, refresh_hash, expira_em, revogada_em, created_at)
       VALUES
         ('${A.id}', '${A.usuario}', '${F_VELHA}', ${hashSql('v1')}, now() + interval '29 days', now() - interval '1 hour',
            now() - interval '13 hours'),
         ('${A.id}', '${A.usuario}', '${F_VELHA}', ${hashSql('v2')}, now() + interval '30 days', NULL,
            now() - interval '1 hour'),
         ('${A.id}', '${A.usuario}', '${F_NOVA}', ${hashSql('n1')}, now() + interval '30 days', NULL,
            now() - interval '2 hours'),
         ('${A.id}', '${A.usuario}', '${F_VENCIDA}', ${hashSql('x1')}, now() - interval '1 second', NULL,
            now() - interval '40 days');`,
    );
    migrar(banco.conexao, { oficiais: false });
    executar(
      banco.conexao,
      `INSERT INTO plataforma.superadmin (id, email, nome, senha_hash, deve_trocar_senha, ativo) VALUES
         ('${SA}', '${EMAIL_SA}', 'Superadmin Ficticio', '${HASH}', false, true),
         ('${SA_INATIVO}', 'sa-0094-inativo@example.com', 'Inativo Ficticio', '${HASH}', false, false);
       INSERT INTO plataforma.usuario (id, tenant_id, email, nome, senha_hash, perfil)
         VALUES ('${U_SA}', '${A.id}', '${EMAIL_SA}', 'Usuario Ficticio', '${HASH}', 'administrador');`,
    );
  });

  afterAll(() => {
    anteriores?.remover();
    banco?.remover();
  });

  it('(a) estrutura: colunas NOT NULL com DEFAULT now(), comentadas; funções com privilégio fechado', () => {
    const cols = consultar<Record<string, unknown>>(
      banco.conexao,
      `SELECT a.attname AS coluna, format_type(a.atttypid, a.atttypmod) AS tipo, a.attnotnull AS nn,
         pg_get_expr(d.adbin, d.adrelid) AS padrao, col_description(a.attrelid, a.attnum) LIKE '%0094%' AS comentada
       FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attrelid = 'plataforma.sessao'::regclass AND a.attname IN ('iniciada_em', 'ultimo_uso_em')
       ORDER BY 1`,
    );
    const col = { tipo: 'timestamp with time zone', nn: true, padrao: 'now()', comentada: true };
    expect(cols).toEqual([
      { coluna: 'iniciada_em', ...col },
      { coluna: 'ultimo_uso_em', ...col },
    ]);
    const fn = consultar<Record<string, unknown>>(
      banco.conexao,
      `SELECT p.proname::text AS f, p.prosecdef AS definer, array_to_string(p.proconfig, ',') AS cfg,
         obj_description(p.oid, 'pg_proc') LIKE '%0094%' AS comentada,
         has_function_privilege('public', p.oid, 'EXECUTE') AS publico,
         has_function_privilege('macuxierp_app', p.oid, 'EXECUTE') AS app,
         has_function_privilege('macuxierp_worker', p.oid, 'EXECUTE') AS worker,
         has_function_privilege('macuxierp_leitura', p.oid, 'EXECUTE') AS leitura,
         has_function_privilege('${CONFIG}', p.oid, 'EXECUTE') AS config
       FROM pg_proc p WHERE p.oid IN ('${TOCAR}'::regprocedure, '${SITUACAO}'::regprocedure,
         '${VALIDA}'::regprocedure, '${ABRIR}'::regprocedure, '${TEMPOS}'::regprocedure,
         '${FAMILIA}'::regprocedure) ORDER BY 1`,
    );
    const cfg = 'search_path=pg_catalog, pg_temp';
    const fechado = { publico: false, app: false, worker: false, leitura: false };
    const interna = { definer: false, cfg, comentada: true, ...fechado, app: true, config: false };
    expect(fn).toEqual([
      { f: 'sessao_familia_estado', ...interna },
      { f: 'sessao_superadmin_valida', definer: true, cfg, comentada: true, ...fechado, config: false },
      { f: 'sessao_tempos', ...interna },
      { f: 'sessao_tocar', definer: false, cfg, comentada: true, ...fechado, app: true, config: false },
      {
        f: 'superadmin_abrir_sessao_pelo_bko',
        definer: true,
        cfg,
        comentada: true,
        ...fechado,
        config: true,
      },
      { f: 'superadmin_sessao_situacao', definer: true, cfg, comentada: true, ...fechado, config: true },
    ]);
  });

  it('(b) backfill S3 A: início = menor created_at da família viva; uso = publicação; vencida sem backfill', () => {
    const r = consultar<Record<string, unknown>>(
      banco.conexao,
      `SELECT refresh_hash = ${hashSql('v2')} AS v2, iniciada_em = (SELECT min(created_at) FROM plataforma.sessao
           WHERE familia = s.familia) AS do_login, ultimo_uso_em > now() - interval '5 minutes' AS uso_agora
       FROM plataforma.sessao s WHERE familia IN ('${F_VELHA}', '${F_NOVA}') AND revogada_em IS NULL ORDER BY 1`,
    );
    expect(r).toEqual([
      { v2: false, do_login: true, uso_agora: true },
      { v2: true, do_login: true, uso_agora: true },
    ]);
    expect(
      um<{ ok: boolean }>(
        `SELECT iniciada_em > now() - interval '5 minutes' AS ok FROM plataforma.sessao WHERE familia = '${F_VENCIDA}'`,
      ).ok,
    ).toBe(true);
    // A sessão aberta há mais de 12 h cai no primeiro toque (o refresh, sem contar uso); a de 2 h segue ativa.
    expect(tocar(F_VELHA, false).estado).toBe('limite');
    expect(vivas(F_VELHA)).toBe(0);
    expect(tocar(F_NOVA, false).estado).toBe('ativa');
    expect(tocar(F_VENCIDA, false).estado).toBe('revogada');
  });

  it('(c) BKO 59 min sem uso: ativa e o uso conta; 61 min: inatividade e a família inteira é revogada', () => {
    const f59 = familia(A, "ultimo_uso_em = now() - interval '59 minutes'");
    const r = tocar(f59);
    expect(r.estado).toBe('ativa');
    expect(r.ultimo_uso_em).toBe(r.agora);
    expect(
      um<{
        ok: boolean;
      }>(`SELECT max(ultimo_uso_em) > now() - interval '1 minute' AS ok FROM plataforma.sessao
      WHERE familia = '${f59}'`).ok,
    ).toBe(true);

    const f61 = familia(A, "ultimo_uso_em = now() - interval '61 minutes'");
    // Duas linhas vivas na mesma família: a revogação pega todas, e o toque seguinte é 'revogada'.
    executar(
      banco.conexao,
      `INSERT INTO plataforma.sessao (tenant_id, usuario_id, familia, refresh_hash, expira_em, ultimo_uso_em)
       VALUES ('${A.id}', '${A.usuario}', '${f61}', ${hashSql(`${f61}-2`)}, now() + interval '30 days',
         now() - interval '70 minutes');`,
    );
    const e = tocar(f61);
    expect(e.estado).toBe('inatividade');
    expect(vivas(f61)).toBe(0);
    expect(tocar(f61).estado).toBe('revogada');
    expect(tocar(f61)).toMatchObject({ iniciada_em: null, ultimo_uso_em: null });
  });

  it('(d) 12 h desde o login = limite, mesmo em uso e antes da inatividade; 11h59 = ativa', () => {
    const f12 = familia(A, "iniciada_em = now() - interval '12 hours'");
    expect(tocar(f12).estado).toBe('limite');
    expect(vivas(f12)).toBe(0);
    const ambos = familia(
      A,
      "iniciada_em = now() - interval '13 hours', ultimo_uso_em = now() - interval '2 hours'",
    );
    expect(tocar(ambos, false).estado).toBe('limite');
    const f1159 = familia(A, "iniciada_em = now() - interval '11 hours 59 minutes'");
    expect(tocar(f1159).estado).toBe('ativa');
    // O início vem da família toda: a linha girada com o login antigo conta (giro da API anterior na publicação).
    const girada = familia(A);
    executar(
      banco.conexao,
      `INSERT INTO plataforma.sessao (tenant_id, usuario_id, familia, refresh_hash, expira_em, revogada_em, iniciada_em)
       VALUES ('${A.id}', '${A.usuario}', '${girada}', ${hashSql(`${girada}-0`)}, now() + interval '30 days', now(),
         now() - interval '12 hours 1 minute');`,
    );
    expect(tocar(girada).estado).toBe('limite');
  });

  it('(e) o /config usa 8 h no mesmo toque, e os intervalos vêm da API', () => {
    const f = familia(A, "iniciada_em = now() - interval '8 hours'");
    expect(tocar(f, true, A, '60 minutes', '8 hours').estado).toBe('limite');
    const g = familia(A, "iniciada_em = now() - interval '7 hours 59 minutes'");
    expect(tocar(g, true, A, '60 minutes', '8 hours').estado).toBe('ativa');
  });

  it('(f) refresh e segundo plano (p_contar_uso = false) não mudam o uso; com uso, grava no máximo a cada 30 s', () => {
    const f = familia(A, "ultimo_uso_em = now() - interval '50 minutes'");
    const antes = usoDe(f);
    expect(tocar(f, false).estado).toBe('ativa');
    expect(tocar(f, false).ultimo_uso_em).not.toBe(tocar(f, false).agora);
    expect(usoDe(f)).toBe(antes);
    // 59 min sem uso real e só toques sem uso: na marca de 61 min expira (o refresh não segura a sessão).
    executar(
      banco.conexao,
      `UPDATE plataforma.sessao SET ultimo_uso_em = now() - interval '61 minutes'
      WHERE familia = '${f}';`,
    );
    expect(tocar(f, false).estado).toBe('inatividade');

    const g = familia(A, "ultimo_uso_em = now() - interval '10 seconds'");
    const recente = usoDe(g);
    expect(tocar(g, true).estado).toBe('ativa');
    expect(usoDe(g)).toBe(recente);
    executar(
      banco.conexao,
      `UPDATE plataforma.sessao SET ultimo_uso_em = now() - interval '31 seconds'
      WHERE familia = '${g}';`,
    );
    const velho = usoDe(g);
    tocar(g, true);
    expect(usoDe(g)).not.toBe(velho);
  });

  it('(g) RLS: outro tenant e sem tenant não veem nem revogam a família', () => {
    const f = familia(A, "ultimo_uso_em = now() - interval '61 minutes'");
    expect(tocar(f, true, B).estado).toBe('revogada');
    expect(
      consultar<Toque>(
        banco.conexao,
        `SELECT * FROM plataforma.sessao_tocar('${f}', true, interval '60 minutes', interval '12 hours')`,
        { papel: APP },
      )[0]?.estado,
    ).toBe('revogada');
    expect(vivas(f)).toBe(1);
    expect(tocar(f, true, A).estado).toBe('inatividade');
  });

  it('(h) parâmetros nulos ou intervalo <= 0: 23514; worker, leitura e config sem EXECUTE: 42501', () => {
    const f = familia(A);
    for (const args of [
      `'${f}', NULL, interval '1 hour', interval '12 hours'`,
      `'${f}', true, NULL, interval '12 hours'`,
      `'${f}', true, interval '1 hour', NULL`,
      `'${f}', true, interval '0', interval '12 hours'`,
      `'${f}', true, interval '1 hour', interval '-1 hour'`,
    ]) {
      recusaDetalhada(
        banco.conexao,
        `SELECT * FROM plataforma.sessao_tocar(${args});`,
        '23514',
        /sessao_tocar/,
        {
          papel: APP,
          tenant: A.id,
        },
      );
    }
    for (const papel of ['macuxierp_worker', 'macuxierp_leitura', CONFIG]) {
      recusaDetalhada(
        banco.conexao,
        `SELECT * FROM plataforma.sessao_tocar('${f}', true, interval '1 hour', interval '12 hours');`,
        '42501',
        /permission denied/,
        { papel, tenant: A.id },
      );
    }
    recusaDetalhada(
      banco.conexao,
      `SELECT * FROM plataforma.superadmin_sessao_situacao(${hashSql('x')});`,
      '42501',
      /permission denied/,
      { papel: APP, tenant: A.id },
    );
    expect(vivas(f)).toBe(1);
  });

  it('(i) situação do /config: não toca o uso; ativa, inatividade (61 min), limite (8 h) e revogada', () => {
    const t = sessaoConfig(SA, "ultimo_uso_em = now() - interval '59 minutes'");
    const antes = usoConfig(t);
    const s = situacao(t);
    expect(s.estado).toBe('ativa');
    expect(s.iniciada_em && s.ultimo_uso_em && s.expira_em && s.agora).toBeTruthy();
    expect(situacao(t).estado).toBe('ativa');
    expect(usoConfig(t)).toBe(antes);

    expect(situacao(sessaoConfig(SA, "ultimo_uso_em = now() - interval '61 minutes'")).estado).toBe(
      'inatividade',
    );
    // 8 h desde o login: expira_em (o máximo do /config) chegou, mesmo em uso e mesmo ociosa.
    const t8 = sessaoConfig(SA, "created_at = now() - interval '8 hours', expira_em = now()");
    expect(situacao(t8).estado).toBe('limite');
    const t8o = sessaoConfig(
      SA,
      "expira_em = now() - interval '1 second', ultimo_uso_em = now() - interval '2 hours'",
    );
    expect(situacao(t8o).estado).toBe('limite');
    expect(situacao(sessaoConfig(SA, "created_at = now() - interval '7 hours 59 minutes'")).estado).toBe(
      'ativa',
    );

    const revogadas = [
      randomUUID(),
      sessaoConfig(SA, 'revogada_em = now()'),
      sessaoConfig(SA, 'deleted_at = now()'),
      sessaoConfig(SA_INATIVO),
    ];
    for (const r of revogadas) {
      expect({ r, s: situacao(r) }).toMatchObject({
        r,
        s: { estado: 'revogada', iniciada_em: null, ultimo_uso_em: null, expira_em: null },
      });
    }
  });

  it('(j) entrada pelo BKO: BKO ocioso (61 min) ou no limite (12 h) não abre; ativo abre até as 12 h do BKO', () => {
    const abrir = (refresh: string): { superadmin_id: string; ate_12h: boolean; ate_8h: boolean }[] => {
      const fim12 = um<{ t: string }>(
        `SELECT (min(iniciada_em) + interval '12 hours')::text AS t FROM plataforma.sessao
         WHERE refresh_hash = ${hashSql(refresh)}`,
      ).t;
      return consultar(
        banco.conexao,
        `SELECT a.superadmin_id, a.expira_em = '${fim12}'::timestamptz AS ate_12h,
           a.expira_em > now() + interval '7 hours 59 minutes' AS ate_8h
         FROM plataforma.superadmin_abrir_sessao_pelo_bko(${hashSql(refresh)}, ${hashSql(randomUUID())},
           now() + interval '8 hours') a`,
        { papel: CONFIG },
      );
    };
    const bko = (ajuste: string): string => {
      const f = randomUUID();
      executar(
        banco.conexao,
        `INSERT INTO plataforma.sessao (tenant_id, usuario_id, familia, refresh_hash, expira_em)
           VALUES ('${A.id}', '${U_SA}', '${f}', ${hashSql(f)}, now() + interval '30 days');
         UPDATE plataforma.sessao SET ${ajuste} WHERE familia = '${f}';`,
      );
      return f;
    };
    expect(abrir(bko("ultimo_uso_em = now() - interval '61 minutes'"))).toEqual([]);
    expect(abrir(bko("iniciada_em = now() - interval '12 hours'"))).toEqual([]);
    const f11 = bko(
      "iniciada_em = now() - interval '11 hours', ultimo_uso_em = now() - interval '59 minutes'",
    );
    const usoBko = usoDe(f11);
    expect(abrir(f11)).toEqual([{ superadmin_id: SA, ate_12h: true, ate_8h: false }]);
    expect(usoDe(f11)).toBe(usoBko);
    expect(abrir(bko("iniciada_em = now() - interval '1 hour'"))).toEqual([
      { superadmin_id: SA, ate_12h: false, ate_8h: true },
    ]);
  });

  it('(k) a 0094 reexecuta duas vezes sem refazer o backfill, sem duplicar função e sem mudar privilégio', () => {
    const f = familia(
      A,
      "iniciada_em = now() - interval '3 hours', ultimo_uso_em = now() - interval '50 minutes'",
    );
    const antes = um<{ j: string }>(
      `SELECT jsonb_agg(jsonb_build_array(iniciada_em, ultimo_uso_em))::text AS j FROM plataforma.sessao
       WHERE familia IN ('${f}', '${F_NOVA}')`,
    ).j;
    rodarScript(banco.conexao, SQL_0094, { transacao: true });
    rodarScript(banco.conexao, SQL_0094, { transacao: true });
    expect(
      um<{ j: string }>(
        `SELECT jsonb_agg(jsonb_build_array(iniciada_em, ultimo_uso_em))::text AS j FROM plataforma.sessao
         WHERE familia IN ('${f}', '${F_NOVA}')`,
      ).j,
    ).toBe(antes);
    expect(
      um<Record<string, unknown>>(
        `SELECT (SELECT count(*)::int FROM pg_proc WHERE pronamespace = 'plataforma'::regnamespace
                   AND proname IN ('sessao_tocar', 'superadmin_sessao_situacao', 'sessao_superadmin_valida',
                     'superadmin_abrir_sessao_pelo_bko')) AS n,
           has_function_privilege('${APP}', '${TOCAR}', 'EXECUTE') AS app,
           has_function_privilege('${CONFIG}', '${SITUACAO}', 'EXECUTE') AS config,
           has_function_privilege('${CONFIG}', '${ABRIR}', 'EXECUTE') AS abrir,
           has_function_privilege('public', '${VALIDA}', 'EXECUTE') AS valida_publico`,
      ),
    ).toEqual({ n: 4, app: true, config: true, abrir: true, valida_publico: false });
  });

  it('(l) RD-2476: os tempos do SQL (sessao_tempos) batem com as constantes do platform-sdk', () => {
    expect(
      um<Record<string, number>>(
        `SELECT (extract(epoch FROM t.ociosa) * 1000)::bigint::int AS "SESSAO_OCIOSA_MAX_MS",
           (extract(epoch FROM t.maxima_bko) * 1000)::bigint::int AS "SESSAO_MAXIMA_BKO_MS",
           (extract(epoch FROM t.maxima_config) * 1000)::bigint::int AS "SESSAO_MAXIMA_CONFIG_MS",
           (extract(epoch FROM t.toque) * 1000)::bigint::int AS "SESSAO_TOQUE_MS"
         FROM plataforma.sessao_tempos() t`,
      ),
    ).toEqual(SDK);
    // Nenhum outro tempo fixo da regra na 0094: só a sessao_tempos escreve os intervalos.
    const fixos = SQL_0094.split('\n').filter(
      (l) => !l.trimStart().startsWith('--') && /interval '(?!0')/.test(l),
    );
    expect(fixos).toHaveLength(1);
    expect(fixos[0]).toContain('SELECT interval');
  });
});
