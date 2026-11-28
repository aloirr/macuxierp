/**
 * v0.3.32, migração 0090: plataforma.filiais_do_tenant(p_ids) devolve, dos ids pedidos, só as filiais não excluídas
 * do tenant da sessão (app.tenant_id). O tenant nunca vem de parâmetro: a filial de outro tenant fica fora, como um id
 * que não existe; sem tenant na sessão, '{}'. Só o macuxierp_app executa. Dados fictícios.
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
  falha,
  PG_DISPONIVEL,
  permitirSetRole,
  rodarScript,
} from './apoio.ts';
import { fixtureModulos, fixturePlataforma, novoTenant } from './fixture.ts';

const SQL_0090 = readFileSync(
  fileURLToPath(new URL('../migrations/0090_plataforma_filiais_do_tenant.sql', import.meta.url)),
  'utf8',
);
const FUNCAO = 'plataforma.filiais_do_tenant(uuid[])';
const APP = 'macuxierp_app';

/** A e B com a filial padrão da fixture; A ganha uma segunda filial, excluída. */
const A = novoTenant('filiais-0090-a');
const B = novoTenant('filiais-0090-b');
const A_EXCLUIDA = '0f000000-0000-4000-8000-0000000090a2';

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — filiais do tenant da sessão (0090)', () => {
  let banco: BancoDeTeste;

  const arr = (ids: string[]): string => `ARRAY[${ids.map((i) => `'${i}'`).join(', ')}]::uuid[]`;
  /** Chama como macuxierp_app, com o tenant da sessão (ou sem ele). */
  const filiais = (ids: string[], tenant: string | null): string[] => {
    const [r] = consultar<{ f: string[] }>(
      banco.conexao,
      `SELECT plataforma.filiais_do_tenant(${arr(ids)}) AS f`,
      tenant === null ? { papel: APP } : { papel: APP, tenant },
    );
    return r?.f ?? [];
  };

  beforeAll(() => {
    banco = criarBancoDeTeste();
    migrar(banco.conexao, { oficiais: false });
    permitirSetRole(banco.conexao);
    executar(
      banco.conexao,
      `${[A, B].map((t) => fixturePlataforma(t) + fixtureModulos(t)).join('')}
INSERT INTO cadastros.filial (id, tenant_id, cnpj, razao_social, crt, logradouro, numero, bairro, municipio_ibge, uf,
  cep, padrao, emissora, deleted_at)
  VALUES ('${A_EXCLUIDA}', '${A.id}', '12312312300008', 'Filial Excluida', '3', 'Rua A', '1', 'Centro', '1302603',
    'AM', '69000000', false, false, now());`,
    );
  });

  afterAll(() => banco?.remover());

  it('tenant A com a própria filial: fica dentro', () => {
    expect(filiais([A.filial], A.id)).toEqual([A.filial]);
  });

  it('tenant A com a filial de B: fica fora, igual a um id que não existe (não serve de sonda)', () => {
    expect(filiais([B.filial], A.id)).toEqual([]);
    expect(filiais([B.filial, A.filial, randomUUID()], A.id)).toEqual([A.filial]);
    expect(filiais([A.filial], B.id)).toEqual([]);
    expect(filiais([B.filial], B.id)).toEqual([B.filial]);
  });

  it('filial excluída: fica fora', () => {
    expect(filiais([A_EXCLUIDA, A.filial], A.id)).toEqual([A.filial]);
    expect(filiais([A_EXCLUIDA], A.id)).toEqual([]);
  });

  it("sem tenant na sessão: '{}'; lista vazia ou repetida não quebra", () => {
    expect(filiais([A.filial, B.filial], null)).toEqual([]);
    expect(filiais([], A.id)).toEqual([]);
    expect(filiais([A.filial, A.filial], A.id)).toEqual([A.filial]);
  });

  it('PUBLIC não executa; só o macuxierp_app; SECURITY DEFINER, STABLE, search_path fixo', () => {
    const [r] = consultar<Record<string, unknown>>(
      banco.conexao,
      `SELECT has_function_privilege('public', '${FUNCAO}', 'EXECUTE') AS publico,
       has_function_privilege('${APP}', '${FUNCAO}', 'EXECUTE') AS app,
       has_function_privilege('macuxierp_worker', '${FUNCAO}', 'EXECUTE') AS worker,
       has_function_privilege('macuxierp_leitura', '${FUNCAO}', 'EXECUTE') AS leitura,
       has_function_privilege('macuxierp_config', '${FUNCAO}', 'EXECUTE') AS config,
       (SELECT p.prosecdef AND p.provolatile = 's'
               AND array_to_string(p.proconfig, ',') = 'search_path=pg_catalog, pg_temp'
               AND pg_get_function_identity_arguments(p.oid) = 'p_ids uuid[]'
          FROM pg_proc p WHERE p.oid = '${FUNCAO}'::regprocedure) AS definicao`,
    );
    expect(r).toEqual({
      publico: false,
      app: true,
      worker: false,
      leitura: false,
      config: false,
      definicao: true,
    });
    expect(
      falha(() =>
        consultar(banco.conexao, `SELECT plataforma.filiais_do_tenant(${arr([A.filial])})`, {
          papel: 'macuxierp_leitura',
          tenant: A.id,
        }),
      ),
    ).toMatch(/permission denied/);
  });

  it('a 0090 reexecuta sem erro e mantém o resultado', () => {
    rodarScript(banco.conexao, SQL_0090, { transacao: true });
    rodarScript(banco.conexao, SQL_0090, { transacao: true });
    expect(filiais([A.filial, B.filial], A.id)).toEqual([A.filial]);
  });
});
