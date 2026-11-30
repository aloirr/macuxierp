/**
 * T-0152 (migração 0100, ADR 0026): parâmetros por seção. <schema>.parametro em cadastros, pedido, faturamento e
 * integracao_fdv (colunas padrão, RLS, grants, chave <seção>.<campo>, uma linha viva por chave);
 * plataforma.gravar_fuso (só o tenant da sessão, fuso IANA); carga idempotente de fiscal.envia_st_ipi (lista
 * TENANTS_ENVIA_ST_IPI); reexecução (docs/banco/README.md, "Parâmetros por seção (0100)").
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrar } from '../src/migrar.ts';
import {
  type BancoDeTeste,
  consultar,
  criarBancoDeTeste,
  erroDe,
  executar,
  falhaDetalhada,
  PG_DISPONIVEL,
  permitirSetRole,
  privilegiosDe,
  rodarScript,
  verboso,
} from './apoio.ts';
import { ESQUEMAS_PARAMETRO, fixturePlataforma, novoTenant } from './fixture.ts';

const MIGRACAO = '0100_parametros_por_secao.sql';
const SQL_0100 = readFileSync(fileURLToPath(new URL(`../migrations/${MIGRACAO}`, import.meta.url)), 'utf8');
const A = novoTenant('par-0100-a');
const B = novoTenant('par-0100-b');
const C = novoTenant('par-0100-c');
const APP_A = { papel: 'macuxierp_app', tenant: A.id };
const APP_B = { papel: 'macuxierp_app', tenant: B.id };
const PAPEIS = ['macuxierp_app', 'macuxierp_worker', 'macuxierp_leitura'] as const;

type Ctx = { papel?: string; tenant?: string | null };

let banco: BancoDeTeste;

const um = <T = Record<string, unknown>>(sql: string, ctx: Ctx = {}): T =>
  consultar<T>(banco.conexao, sql, ctx)[0] as T;
const fusoDe = (t: string): string =>
  um<{ f: string }>(`SELECT fuso AS f FROM plataforma.tenant WHERE id = '${t}'`).f;

/** Recusa com o SQLSTATE e um trecho da mensagem. */
function recusa(sql: string, codigo: string, trecho: string, ctx: Ctx = APP_A): void {
  const e = falhaDetalhada(() => executar(banco.conexao, verboso(sql), ctx));
  expect({ sql, saida: e.saida }).toMatchObject({ sql, saida: expect.stringContaining(codigo) });
  expect({ sql, mensagem: e.mensagem }).toMatchObject({ sql, mensagem: expect.stringContaining(trecho) });
}

/** O bloco da carga da 0100 com outra lista de tenants (o arquivo traz a lista do código, hoje vazia). */
function cargaCom(tenants: readonly string[]): string {
  const bloco = /-- carga:envia_st_ipi:inicio\n([\s\S]*?)-- carga:envia_st_ipi:fim/.exec(SQL_0100)?.[1] ?? '';
  expect(bloco).toContain("ANY ('{}'::uuid[])");
  return bloco.replace("ANY ('{}'::uuid[])", `ANY ('{${tenants.join(',')}}'::uuid[])`);
}

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — parâmetros por seção (T-0152, 0100)', () => {
  beforeAll(() => {
    banco = criarBancoDeTeste();
    migrar(banco.conexao, { oficiais: false });
    permitirSetRole(banco.conexao);
    executar(banco.conexao, fixturePlataforma(A) + fixturePlataforma(B) + fixturePlataforma(C));
    for (const s of ESQUEMAS_PARAMETRO) {
      for (const t of [A, B]) {
        executar(
          banco.conexao,
          `INSERT INTO ${s}.parametro (tenant_id, chave, valor) VALUES ('${t.id}', 'geral.massa', '"${t.slug}"');`,
        );
      }
    }
  });

  afterAll(() => banco?.remover());

  it('colunas padrão, RLS ligada (sem FORCE), política por tenant e grants (app SIU; worker e leitura S)', () => {
    for (const s of ESQUEMAS_PARAMETRO) {
      const cols = consultar<{ c: string }>(
        banco.conexao,
        `SELECT column_name AS c FROM information_schema.columns WHERE table_schema = '${s}' AND table_name = 'parametro'`,
      ).map((x) => x.c);
      expect({ s, cols: [...cols].sort() }).toEqual({
        s,
        cols: ['chave', 'created_at', 'deleted_at', 'external_id', 'id', 'tenant_id', 'updated_at', 'valor'],
      });
      expect(
        um(
          `SELECT relrowsecurity AS rls, relforcerowsecurity AS forcada FROM pg_class WHERE oid = '${s}.parametro'::regclass`,
        ),
      ).toEqual({ rls: true, forcada: false });
      expect(
        um(
          `SELECT count(*)::int AS n FROM pg_policies WHERE schemaname = '${s}' AND tablename = 'parametro'
             AND policyname = 'isolamento_tenant' AND qual LIKE '%tenant_atual()%' AND with_check LIKE '%tenant_atual()%'`,
        ),
      ).toEqual({ n: 1 });
      expect(PAPEIS.map((p) => [p, privilegiosDe(banco.conexao, p, `${s}.parametro`)])).toEqual([
        ['macuxierp_app', 'SIU'],
        ['macuxierp_worker', 'S'],
        ['macuxierp_leitura', 'S'],
      ]);
      expect(um(`SELECT obj_description('${s}.parametro'::regclass) LIKE '%0100%' AS c`)).toEqual({
        c: true,
      });
      // external_id: 200 no cadastros (chave do Hub, 0054), 64 nos demais.
      expect(
        um(
          `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
           WHERE conrelid = '${s}.parametro'::regclass AND conname = 'parametro_external_id_check'`,
        ),
      ).toEqual({ def: `CHECK ((length(external_id) <= ${s === 'cadastros' ? 200 : 64}))` });
    }
  });

  it('RLS: cada papel lê só o próprio tenant e nada sem tenant, nos 4 schemas', () => {
    for (const s of ESQUEMAS_PARAMETRO) {
      for (const papel of PAPEIS) {
        expect({
          s,
          papel,
          linhas: consultar(banco.conexao, `SELECT valor FROM ${s}.parametro`, { papel, tenant: A.id }),
        }).toEqual({ s, papel, linhas: [{ valor: A.slug }] });
        expect(consultar(banco.conexao, `SELECT 1 FROM ${s}.parametro`, { papel, tenant: null })).toEqual([]);
      }
    }
  });

  it('RLS: o app não grava, não altera nem move linha para outro tenant', () => {
    for (const s of ESQUEMAS_PARAMETRO) {
      recusa(
        `INSERT INTO ${s}.parametro (tenant_id, chave, valor) VALUES ('${B.id}', 'geral.x', 'true');`,
        '42501',
        'row-level security',
      );
      recusa(
        `UPDATE ${s}.parametro SET tenant_id = '${B.id}' WHERE tenant_id = '${A.id}';`,
        '42501',
        'row-level security',
      );
      // UPDATE e DELETE no outro tenant não acham linha (e o app nem tem DELETE).
      executar(
        banco.conexao,
        `UPDATE ${s}.parametro SET valor = '"invadido"' WHERE tenant_id = '${B.id}';`,
        APP_A,
      );
      expect(um(`SELECT valor FROM ${s}.parametro WHERE tenant_id = '${B.id}'`)).toEqual({ valor: B.slug });
      expect(erroDe(() => executar(banco.conexao, `DELETE FROM ${s}.parametro;`, APP_A))).toMatch(
        /permission denied/,
      );
    }
  });

  it('chave <seção>.<campo> e uma linha viva por (tenant, chave); excluída libera a chave', () => {
    for (const s of ESQUEMAS_PARAMETRO) {
      for (const ok of [
        'vendas-e-pedido.prefixo',
        'faturamento-e-nfe.natureza_operacao',
        'fiscal.envia_st_ipi',
      ]) {
        executar(
          banco.conexao,
          `INSERT INTO ${s}.parametro (tenant_id, chave, valor) VALUES ('${A.id}', '${ok}', 'null');`,
          APP_A,
        );
      }
      for (const ruim of [
        'fuso',
        'Geral.x',
        'geral.',
        '.x',
        'geral.campo-com-hifen',
        'geral.x.y',
        'geral_x.y',
      ]) {
        recusa(
          `INSERT INTO ${s}.parametro (tenant_id, chave, valor) VALUES ('${A.id}', '${ruim}', 'null');`,
          '23514',
          'parametro_chave_ck',
        );
      }
      recusa(
        `INSERT INTO ${s}.parametro (tenant_id, chave, valor) VALUES ('${A.id}', 'fiscal.envia_st_ipi', 'false');`,
        '23505',
        'parametro_chave_uq',
      );
      // B pode ter a mesma chave.
      executar(
        banco.conexao,
        `INSERT INTO ${s}.parametro (tenant_id, chave, valor) VALUES ('${B.id}', 'fiscal.envia_st_ipi', 'false');`,
        APP_B,
      );
      executar(
        banco.conexao,
        `UPDATE ${s}.parametro SET deleted_at = now() WHERE chave = 'fiscal.envia_st_ipi';
         INSERT INTO ${s}.parametro (tenant_id, chave, valor) VALUES ('${A.id}', 'fiscal.envia_st_ipi', 'false');`,
        APP_A,
      );
      expect(
        um<{ n: number }>(
          `SELECT count(*)::int AS n FROM ${s}.parametro WHERE tenant_id = '${A.id}' AND chave = 'fiscal.envia_st_ipi'`,
        ).n,
      ).toBe(2);
    }
  });

  it('gravar_fuso: grava só o tenant da sessão, devolve o anterior e não toca o outro tenant', () => {
    const fusoB = fusoDe(B.id);
    const antes = um<{ u: string }>(
      `SELECT updated_at::text AS u FROM plataforma.tenant WHERE id = '${A.id}'`,
    ).u;
    expect(um(`SELECT plataforma.gravar_fuso('America/Sao_Paulo') AS antes`, APP_A)).toEqual({
      antes: 'America/Manaus',
    });
    expect(fusoDe(A.id)).toBe('America/Sao_Paulo');
    expect(fusoDe(B.id)).toBe(fusoB);
    const depois = um<{ u: string }>(
      `SELECT updated_at::text AS u FROM plataforma.tenant WHERE id = '${A.id}'`,
    ).u;
    expect(depois).not.toBe(antes);
    // Mesmo valor: não grava (updated_at igual).
    expect(um(`SELECT plataforma.gravar_fuso('America/Sao_Paulo') AS antes`, APP_A)).toEqual({
      antes: 'America/Sao_Paulo',
    });
    expect(
      um<{ u: string }>(`SELECT updated_at::text AS u FROM plataforma.tenant WHERE id = '${A.id}'`).u,
    ).toBe(depois);
    expect(um(`SELECT plataforma.gravar_fuso('UTC') AS antes`, APP_B)).toEqual({ antes: fusoB });
    expect([fusoDe(A.id), fusoDe(B.id)]).toEqual(['America/Sao_Paulo', 'UTC']);
    // O app continua sem UPDATE direto no tenant.
    expect(
      erroDe(() =>
        executar(banco.conexao, `UPDATE plataforma.tenant SET fuso = 'UTC' WHERE id = '${B.id}';`, APP_A),
      ),
    ).toMatch(/permission denied/);
  });

  it('gravar_fuso: fuso fora do IANA = 22023; sem tenant = 42501; tenant excluído ou de referência = P0002', () => {
    for (const ruim of [
      'Manaus',
      'america/manaus',
      'BRT',
      '-04',
      'posixrules',
      'America/Nao_Existe',
      '',
      'UTC+4',
    ]) {
      recusa(`SELECT plataforma.gravar_fuso('${ruim}');`, '22023', 'fuso fora do catálogo IANA');
    }
    recusa('SELECT plataforma.gravar_fuso(NULL);', '22023', 'fuso fora do catálogo IANA');
    recusa(`SELECT plataforma.gravar_fuso('UTC');`, '42501', 'sem tenant na sessão', {
      papel: 'macuxierp_app',
      tenant: null,
    });
    recusa(`SELECT plataforma.gravar_fuso('UTC');`, 'P0002', 'não encontrado', {
      papel: 'macuxierp_app',
      tenant: '00000000-0000-0000-0000-000000000000',
    });
    executar(banco.conexao, `UPDATE plataforma.tenant SET deleted_at = now() WHERE id = '${C.id}';`);
    recusa(`SELECT plataforma.gravar_fuso('UTC');`, 'P0002', 'não encontrado', {
      papel: 'macuxierp_app',
      tenant: C.id,
    });
    expect(fusoDe(C.id)).toBe('America/Manaus');
  });

  it('gravar_fuso: SECURITY DEFINER com search_path fixo; EXECUTE só do macuxierp_app', () => {
    expect(
      um(
        `SELECT p.prosecdef AS definer, p.proconfig::text AS config FROM pg_proc p
         WHERE p.oid = 'plataforma.gravar_fuso(text)'::regprocedure`,
      ),
    ).toEqual({ definer: true, config: '{"search_path=pg_catalog, pg_temp"}' });
    const executa = (papel: string): boolean =>
      um<{ e: boolean }>(
        `SELECT has_function_privilege('${papel}', 'plataforma.gravar_fuso(text)', 'EXECUTE') AS e`,
      ).e;
    expect(['macuxierp_app', 'macuxierp_worker', 'macuxierp_leitura', 'public'].map(executa)).toEqual([
      true,
      false,
      false,
      false,
    ]);
  });

  it('carga de fiscal.envia_st_ipi: a lista do código (vazia) não grava nada; com lista, roda duas vezes sem duplicar', () => {
    const contar = (): { tenant_id: string; valor: boolean; vivas: number }[] =>
      consultar(
        banco.conexao,
        `SELECT tenant_id, valor, count(*) FILTER (WHERE deleted_at IS NULL)::int AS vivas FROM integracao_fdv.parametro
         WHERE chave = 'fiscal.envia_st_ipi' AND tenant_id IN ('${C.id}', '${B.id}') GROUP BY tenant_id, valor
         ORDER BY tenant_id, valor`,
      );
    executar(banco.conexao, `UPDATE plataforma.tenant SET deleted_at = NULL WHERE id = '${C.id}';`);
    const inicio = contar();
    rodarScript(banco.conexao, cargaCom([]), { transacao: true });
    expect(contar()).toEqual(inicio);
    // C sem a chave recebe true; B (que já tem false vivo, gravado pelo ADM) não muda; tenant inexistente é ignorado.
    const lista = [C.id, B.id, '00000000-0000-4000-8000-0000000000ff'];
    rodarScript(banco.conexao, cargaCom(lista), { transacao: true });
    const primeira = contar();
    rodarScript(banco.conexao, cargaCom(lista), { transacao: true });
    expect(contar()).toEqual(primeira);
    expect(primeira).toHaveLength(2);
    expect(primeira).toEqual(
      expect.arrayContaining([
        { tenant_id: C.id, valor: true, vivas: 1 },
        { tenant_id: B.id, valor: false, vivas: 1 },
      ]),
    );
  });

  it('a 0100 é reexecutável: rodar o arquivo duas vezes não dá erro, não duplica índice nem muda privilégio', () => {
    const retrato = (): unknown => ({
      indices: um(
        `SELECT count(*)::int AS n FROM pg_indexes WHERE tablename = 'parametro'
           AND schemaname IN ('cadastros', 'pedido', 'faturamento', 'integracao_fdv')`,
      ),
      politicas: um(`SELECT count(*)::int AS n FROM pg_policies WHERE tablename = 'parametro'`),
      privilegios: ESQUEMAS_PARAMETRO.flatMap((s) =>
        PAPEIS.map((p) => privilegiosDe(banco.conexao, p, `${s}.parametro`)),
      ),
      linhas: um(`SELECT count(*)::int AS n FROM integracao_fdv.parametro`),
    });
    const antes = retrato();
    rodarScript(banco.conexao, SQL_0100, { transacao: true });
    rodarScript(banco.conexao, SQL_0100, { transacao: true });
    expect(retrato()).toEqual(antes);
    expect(migrar(banco.conexao, { oficiais: false })).not.toContain(MIGRACAO);
  });
});
