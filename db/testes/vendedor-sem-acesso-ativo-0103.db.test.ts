/**
 * T-0151, migração 0103 (ADR 0025 §2 e §5.3, RN-CORE-46): a porta plataforma.garantir_vendedor_sem_acesso recebe
 * p_ativo boolean DEFAULT true; o vendedor inativo da carga nasce inativo; a chamada de 4 argumentos da versão anterior
 * continua valendo; ON CONFLICT (id) DO NOTHING não reativa nem desativa quem existe. Dados fictícios.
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
  rodarComo,
  rodarScript,
} from './apoio.ts';
import { fixtureModulos, fixturePlataforma, novoTenant, type Tenant } from './fixture.ts';

const MIGRACAO = fileURLToPath(
  new URL('../migrations/0103_plataforma_vendedor_sem_acesso_ativo.sql', import.meta.url),
);
const ASSINATURA = 'plataforma.garantir_vendedor_sem_acesso(uuid, text, uuid, text, boolean)';
const A = novoTenant('vend-0103-a');
const WORKER = (t: Tenant) => ({ papel: 'macuxierp_worker', tenant: t.id });
const APP = (t: Tenant) => ({ papel: 'macuxierp_app', tenant: t.id });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const chamar4 = (id: string, nome = 'Vendedor Carga') =>
  `SELECT plataforma.garantir_vendedor_sem_acesso('${id}', '${nome}', NULL, NULL);`;
const chamar5 = (id: string, ativo: string, nome = 'Vendedor Carga') =>
  `SELECT plataforma.garantir_vendedor_sem_acesso('${id}', '${nome}', NULL, NULL, ${ativo});`;

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — vendedor sem acesso com ativo (T-0151, 0103)', () => {
  let banco: BancoDeTeste;

  beforeAll(() => {
    banco = criarBancoDeTeste();
    migrar(banco.conexao, { oficiais: false });
    permitirSetRole(banco.conexao);
    executar(banco.conexao, fixturePlataforma(A) + fixtureModulos(A));
  });

  afterAll(() => banco?.remover());

  const usuario = (id: string) =>
    consultar<{ ativo: boolean; acessa_sistema: boolean; nome: string }>(
      banco.conexao,
      `SELECT ativo, acessa_sistema, nome FROM plataforma.usuario WHERE id = '${id}'`,
    );
  const idDevolvido = (saida: string) => linhas(saida).filter((l) => UUID.test(l));
  const sobrecargas = () =>
    consultar<{ args: string; secdef: boolean; config: string[] }>(
      banco.conexao,
      `SELECT pg_get_function_identity_arguments(p.oid) AS args, p.prosecdef AS secdef, p.proconfig AS config
         FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'plataforma' AND p.proname = 'garantir_vendedor_sem_acesso'`,
    );
  const privilegios = () =>
    consultar<Record<string, boolean>>(
      banco.conexao,
      `SELECT has_function_privilege('macuxierp_app', '${ASSINATURA}', 'EXECUTE') AS app,
              has_function_privilege('macuxierp_worker', '${ASSINATURA}', 'EXECUTE') AS worker,
              has_function_privilege('macuxierp_leitura', '${ASSINATURA}', 'EXECUTE') AS leitura,
              has_function_privilege('public', '${ASSINATURA}', 'EXECUTE') AS publico`,
    )[0];
  const ESTRUTURA = [
    {
      args: 'p_id uuid, p_nome text, p_filial_id uuid, p_external_id text, p_ativo boolean',
      secdef: true,
      config: ['search_path=pg_catalog, pg_temp'],
    },
  ];
  const GRANTS = { app: true, worker: true, leitura: false, publico: false };

  it('só a assinatura de 5 argumentos existe; SECURITY DEFINER, search_path fixo, EXECUTE só do app e do worker', () => {
    expect(sobrecargas()).toEqual(ESTRUTURA);
    expect(privilegios()).toEqual(GRANTS);
  });

  it('p_ativo false: o vendedor inativo da carga nasce inativo e sem acesso', () => {
    const id = randomUUID();
    expect(idDevolvido(rodarComo(banco.conexao, chamar5(id, 'false'), WORKER(A)))).toEqual([id]);
    expect(usuario(id)).toEqual([{ ativo: false, acessa_sistema: false, nome: 'Vendedor Carga' }]);
  });

  it('p_ativo true e p_ativo nulo: nasce ativo', () => {
    const id = randomUUID();
    const idNulo = randomUUID();
    rodarComo(banco.conexao, chamar5(id, 'true'), WORKER(A));
    rodarComo(banco.conexao, chamar5(idNulo, 'NULL'), WORKER(A));
    expect(usuario(id)[0]).toMatchObject({ ativo: true, acessa_sistema: false });
    expect(usuario(idNulo)[0]).toMatchObject({ ativo: true, acessa_sistema: false });
  });

  it('chamada de 4 argumentos (versão anterior da API) continua valendo e cria ativo', () => {
    const id = randomUUID();
    expect(idDevolvido(rodarComo(banco.conexao, chamar4(id), APP(A)))).toEqual([id]);
    expect(idDevolvido(rodarComo(banco.conexao, chamar4(randomUUID()), WORKER(A)))).toHaveLength(1);
    expect(usuario(id)).toEqual([{ ativo: true, acessa_sistema: false, nome: 'Vendedor Carga' }]);
  });

  it('idempotente: quem existe não é reativado nem desativado (ON CONFLICT DO NOTHING)', () => {
    const inativo = randomUUID();
    rodarComo(banco.conexao, chamar5(inativo, 'false'), WORKER(A));
    expect(idDevolvido(rodarComo(banco.conexao, chamar5(inativo, 'true', 'Outro Nome'), WORKER(A)))).toEqual([
      inativo,
    ]);
    expect(idDevolvido(rodarComo(banco.conexao, chamar4(inativo), APP(A)))).toEqual([inativo]);
    expect(usuario(inativo)).toEqual([{ ativo: false, acessa_sistema: false, nome: 'Vendedor Carga' }]);

    const ativo = randomUUID();
    rodarComo(banco.conexao, chamar5(ativo, 'true'), WORKER(A));
    rodarComo(banco.conexao, chamar5(ativo, 'false'), WORKER(A));
    expect(usuario(ativo)[0]).toMatchObject({ ativo: true });
  });

  it('a 0103 roda de novo sem erro, sem sobrecarga nova e sem ampliar nada', () => {
    rodarScript(banco.conexao, readFileSync(MIGRACAO, 'utf8'), { transacao: true });
    expect(sobrecargas()).toEqual(ESTRUTURA);
    expect(privilegios()).toEqual(GRANTS);
  });
});
