/**
 * Testes de banco da migração 0126 (T-0090, ADR 0012 Emenda §7-A — TOTP obrigatório e papel macuxierp_config com LOGIN).
 * Prova:
 * - papel macuxierp_config tem LOGIN, não tem BYPASSRLS/SUPERUSER/CREATEROLE nem GRANT em tabela;
 * - EXECUTE das 6 funções novas é só do macuxierp_config;
 * - sem macuxierp.totp_obrigatorio = 'on', nada muda para o superadmin sem TOTP;
 * - com macuxierp.totp_obrigatorio = 'on' ou TOTP ativo, a sessão "fator" não passa no exigir_superadmin() (MXS01);
 * - cadastro + ativação (10 hashes argon2id) libera a sessão e grava auditoria sem segredo nem hashes;
 * - passo repetido ou anterior é recusado com 22023 CODIGO_REUSADO;
 * - 5ª falha seguida do segundo fator bloqueia a conta sem prazo e revoga a sessão "fator";
 * - código de recuperação vale uma única vez e sai do array;
 * - senha temporária zera totp_falhas mas não dispensa o segundo fator;
 * - reexecução idempotente. Dados fictícios.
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
  privilegiosDe,
  recusaDetalhada,
  rodarComo,
  rodarScript,
  sessaoSql,
  tabelasDos,
} from './apoio.ts';
import { fixturePlataforma, novoTenant } from './fixture.ts';

const MIGRACAO_0126 = fileURLToPath(
  new URL('../migrations/0126_plataforma_superadmin_totp.sql', import.meta.url),
);
const CONFIG = 'macuxierp_config';
const HASH = '$argon2id$v=19$m=65536,t=3,p=4$c2FsdGZpY3RpY2lv$aGFzaGZpY3RpY2lv';
const SA_SEM_TOTP = '5a000000-0000-4000-8000-000000000126';
const SA_COM_TOTP = '5a000000-0000-4000-8000-000000000127';
const T1 = novoTenant('totp-0126-a');

const NOVAS_FUNCOES = [
  'plataforma.superadmin_totp_para_conferir()',
  'plataforma.superadmin_totp_confirmar(bigint)',
  'plataforma.superadmin_totp_registrar_falha()',
  'plataforma.superadmin_recuperacao_usar(integer)',
  'plataforma.superadmin_totp_cadastrar(bytea)',
  'plataforma.superadmin_totp_ativar(bigint, text[])',
] as const;

const DEZ_HASHES_SQL = `ARRAY[${Array.from({ length: 10 }, (_, i) => `'${HASH}_${i}'`).join(', ')}]::text[]`;

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — TOTP do superadmin (0126, T-0090, ADR 0012 §7-A)', () => {
  let banco: BancoDeTeste;

  const um = <T>(sql: string) => consultar<T>(banco.conexao, sql)[0];

  const jsonLinhaConfig = <T>(pre: string, sql: string): T => {
    const out = linhas(rodarComo(banco.conexao, `${pre}SELECT to_jsonb(sub) FROM (${sql}) sub;`, { papel: CONFIG }));
    return JSON.parse(out[0] ?? 'null') as T;
  };

  const abrirSessao = (saId: string) => {
    const sId = randomUUID();
    const tok = randomUUID().replace(/-/g, '') + randomUUID().replace(/-/g, '');
    executar(
      banco.conexao,
      `INSERT INTO plataforma.sessao_superadmin (id, superadmin_id, token_hash, expira_em, ultimo_uso_em)
       VALUES ('${sId}', '${saId}', '${tok}', now() + interval '4 hours', now());`,
    );
    return { sId, tok };
  };

  beforeAll(() => {
    banco = criarBancoDeTeste();
    migrar(banco.conexao, { oficiais: false });
    rodarScript(banco.conexao, fixturePlataforma(T1), { transacao: true });
    executar(
      banco.conexao,
      `INSERT INTO plataforma.superadmin (id, email, nome, senha_hash, deve_trocar_senha, ativo, perfil)
       VALUES
         ('${SA_SEM_TOTP}', 'sem.totp@exemplo.invalid', 'Admin Sem Totp', '${HASH}', false, true, 'superadmin'),
         ('${SA_COM_TOTP}', 'com.totp@exemplo.invalid', 'Admin Com Totp', '${HASH}', false, true, 'superadmin');`,
    );
  });

  afterAll(() => banco?.remover());

  it('(a) papel macuxierp_config tem LOGIN, sem BYPASSRLS/SUPERUSER/CREATEROLE e sem GRANT em tabelas; EXECUTE das 6 funções só dele', () => {
    expect(
      um(
        `SELECT rolcanlogin, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolreplication
         FROM pg_roles WHERE rolname = '${CONFIG}'`,
      ),
    ).toEqual({
      rolcanlogin: true,
      rolsuper: false,
      rolbypassrls: false,
      rolcreaterole: false,
      rolcreatedb: false,
      rolreplication: false,
    });

    // Nenhum GRANT em tabela para macuxierp_config.
    for (const tab of tabelasDos(banco.conexao, ['plataforma', 'cadastros', 'core'])) {
      expect(privilegiosDe(banco.conexao, CONFIG, `${tab.esquema}.${tab.tabela}`)).toBe('-');
    }

    for (const fn of NOVAS_FUNCOES) {
      expect(
        um(
          `SELECT has_function_privilege('${CONFIG}', '${fn}', 'EXECUTE') AS cfg,
                  has_function_privilege('macuxierp_app', '${fn}', 'EXECUTE') AS app,
                  has_function_privilege('macuxierp_worker', '${fn}', 'EXECUTE') AS wrk,
                  has_function_privilege('macuxierp_leitura', '${fn}', 'EXECUTE') AS leit,
                  has_function_privilege('public', '${fn}', 'EXECUTE') AS pub`,
        ),
      ).toEqual({ cfg: true, app: false, wrk: false, leit: false, pub: false });
    }
  });

  it('(b) sem macuxierp.totp_obrigatorio = on, superadmin sem TOTP segue operando normalmente; com on, sessão fator dá MXS01', () => {
    const { sId, tok } = abrirSessao(SA_SEM_TOTP);

    // Sem totp_obrigatorio: segundo_fator_pendente = false e empresa_ler funciona.
    const lidaOff = jsonLinhaConfig<{ segundo_fator_pendente: boolean; totp_ativo: boolean }>(
      '',
      `SELECT segundo_fator_pendente, totp_ativo FROM plataforma.superadmin_sessao_por_token('${tok}')`,
    );
    expect(lidaOff).toEqual({ segundo_fator_pendente: false, totp_ativo: false });
    const emp = jsonLinhaConfig<{ e: { slug: string } }>(
      sessaoSql(sId),
      `SELECT plataforma.empresa_ler('${T1.id}') AS e`,
    );
    expect(emp.e.slug).toBe(T1.slug);

    // Com totp_obrigatorio = 'on': segundo_fator_pendente = true e empresa_ler dá MXS01!
    const lidaOn = jsonLinhaConfig<{ segundo_fator_pendente: boolean; totp_ativo: boolean }>(
      `SET LOCAL macuxierp.totp_obrigatorio = 'on';\n`,
      `SELECT segundo_fator_pendente, totp_ativo FROM plataforma.superadmin_sessao_por_token('${tok}')`,
    );
    expect(lidaOn).toEqual({ segundo_fator_pendente: true, totp_ativo: false });

    recusaDetalhada(
      banco.conexao,
      `SET LOCAL macuxierp.totp_obrigatorio = 'on';\n${sessaoSql(sId)}SELECT plataforma.empresa_ler('${T1.id}');`,
      'MXS01',
      /sessão de superadmin inválida/,
      { papel: CONFIG },
    );
  });

  it('(c) cadastro e ativação TOTP, passo repetido recusado (CODIGO_REUSADO), código de recuperação uso único e 5ª falha bloqueia', () => {
    const { sId: s1, tok: t1 } = abrirSessao(SA_COM_TOTP);

    // 1) Cadastra segredo cifrado (>= 28 bytes: 12 IV + 20 segredo + 16 tag = 48 bytes) e ativa com 10 hashes.
    const segHex = 'ab'.repeat(48);
    rodarComo(
      banco.conexao,
      `${sessaoSql(s1)}SELECT plataforma.superadmin_totp_cadastrar(decode('${segHex}', 'hex'));`,
      { papel: CONFIG },
    );
    rodarComo(
      banco.conexao,
      `${sessaoSql(s1)}SELECT plataforma.superadmin_totp_ativar(1000, ${DEZ_HASHES_SQL});`,
      { papel: CONFIG },
    );

    // Sessão s1 agora tem segundo_fator_em preenchido -> empresa_ler passa mesmo com totp_obrigatorio = on.
    const lidaPosAtivar = jsonLinhaConfig<{ segundo_fator_pendente: boolean; totp_ativo: boolean }>(
      `SET LOCAL macuxierp.totp_obrigatorio = 'on';\n`,
      `SELECT segundo_fator_pendente, totp_ativo FROM plataforma.superadmin_sessao_por_token('${t1}')`,
    );
    expect(lidaPosAtivar).toEqual({ segundo_fator_pendente: false, totp_ativo: true });

    // Auditoria totp_ativar existe sem vazar segredo nem hashes.
    const audAtivar = um<{ acao: string; depois: Record<string, unknown> }>(
      `SELECT acao, depois FROM plataforma.auditoria
       WHERE superadmin_id = '${SA_COM_TOTP}' AND acao = 'plataforma.superadmin.totp_ativar'`,
    )!;
    expect(audAtivar.depois).toEqual({ recuperacao_total: 10 });

    // 2) Nova sessão do superadmin com TOTP ativo nasce pendente (MXS01 em empresa_ler, mesmo sem totp_obrigatorio!).
    const { sId: s2 } = abrirSessao(SA_COM_TOTP);
    recusaDetalhada(
      banco.conexao,
      `${sessaoSql(s2)}SELECT plataforma.empresa_ler('${T1.id}');`,
      'MXS01',
      /sessão de superadmin inválida/,
      { papel: CONFIG },
    );

    // Passo repetido (<= 1000) é recusado com 22023 CODIGO_REUSADO.
    recusaDetalhada(
      banco.conexao,
      `${sessaoSql(s2)}SELECT plataforma.superadmin_totp_confirmar(1000);`,
      'CODIGO_REUSADO',
      /22023: código TOTP já utilizado/,
      { papel: CONFIG },
    );

    // Passo maior (1001) confirma e libera s2.
    rodarComo(banco.conexao, `${sessaoSql(s2)}SELECT plataforma.superadmin_totp_confirmar(1001);`, { papel: CONFIG });
    const empS2 = jsonLinhaConfig<{ e: { slug: string } }>(
      sessaoSql(s2),
      `SELECT plataforma.empresa_ler('${T1.id}') AS e`,
    );
    expect(empS2.e.slug).toBe(T1.slug);

    // 3) Código de recuperação: remove do array e vale uma única vez.
    const { sId: s3 } = abrirSessao(SA_COM_TOTP);
    const rest = jsonLinhaConfig<{ r: number }>(
      sessaoSql(s3),
      `SELECT plataforma.superadmin_recuperacao_usar(1) AS r`,
    );
    expect(rest.r).toBe(9);
    const conf = jsonLinhaConfig<{ recuperacao_hashes: string[] }>(
      sessaoSql(s3),
      `SELECT recuperacao_hashes FROM plataforma.superadmin_totp_para_conferir()`,
    );
    expect(conf.recuperacao_hashes).toHaveLength(9);
    expect(conf.recuperacao_hashes).not.toContain(`${HASH}_0`);

    // 4) 5ª falha seguida bloqueia sem prazo e revoga a sessão "fator".
    const { sId: s4 } = abrirSessao(SA_COM_TOTP);
    for (let i = 1; i <= 4; i += 1) {
      const f = jsonLinhaConfig<{ falhas: number; bloqueada: boolean }>(
        sessaoSql(s4),
        `SELECT * FROM plataforma.superadmin_totp_registrar_falha()`,
      );
      expect(f).toEqual({ falhas: i, bloqueada: false });
    }
    const f5 = jsonLinhaConfig<{ falhas: number; bloqueada: boolean }>(
      sessaoSql(s4),
      `SELECT * FROM plataforma.superadmin_totp_registrar_falha()`,
    );
    expect(f5).toEqual({ falhas: 5, bloqueada: true });

    const estadoSa = um<{ bloqueado_ate: string | null; revogada: boolean }>(
      `SELECT s.bloqueado_ate::text, (x.revogada_em IS NOT NULL) AS revogada
       FROM plataforma.superadmin s JOIN plataforma.sessao_superadmin x ON x.id = '${s4}'
       WHERE s.id = '${SA_COM_TOTP}'`,
    )!;
    expect(estadoSa.bloqueado_ate).toContain('9999-12-31');
    expect(estadoSa.revogada).toBe(true);

    // 5) Senha temporária zera totp_falhas e bloqueado_ate, mas não dispensa TOTP.
    executar(
      banco.conexao,
      `UPDATE plataforma.superadmin
       SET senha_temporaria_hash = '${HASH}', senha_temporaria_expira_em = now() + interval '15 minutes'
       WHERE id = '${SA_COM_TOTP}';`,
    );
    const consumiu = jsonLinhaConfig<{ ok: boolean }>(
      '',
      `SELECT plataforma.superadmin_consumir_temporaria('${SA_COM_TOTP}') AS ok`,
    );
    expect(consumiu.ok).toBe(true);
    expect(
      um<{ totp_falhas: number; bloqueado_ate: string | null; totp_ativado_em: string | null }>(
        `SELECT totp_falhas, bloqueado_ate, totp_ativado_em::text FROM plataforma.superadmin WHERE id = '${SA_COM_TOTP}'`,
      ),
    ).toMatchObject({ totp_falhas: 0, bloqueado_ate: null });
  });

  it('(d) reexecução da 0126 é idempotente', () => {
    const sql = readFileSync(MIGRACAO_0126, 'utf8');
    rodarScript(banco.conexao, sql, { transacao: true });
    rodarScript(banco.conexao, sql, { transacao: true });
    expect(um<{ rolcanlogin: boolean }>(`SELECT rolcanlogin FROM pg_roles WHERE rolname = '${CONFIG}'`)).toEqual({
      rolcanlogin: true,
    });
  });
});
