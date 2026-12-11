/**
 * T-0151, migração 0102 (ADR 0025 §2 e §5.3, RN-CORE-46): o worker da /entrada/v1 cria o vendedor sem acesso no core
 * pela porta plataforma.garantir_vendedor_sem_acesso, sem INSERT direto em plataforma.usuario. Dados fictícios.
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
  privilegiosDe,
  recusaComDetalhe,
  recusaDetalhada,
  rodarComo,
  rodarScript,
} from './apoio.ts';
import { fixtureModulos, fixturePlataforma, novoTenant, type Tenant } from './fixture.ts';

const MIGRACAO = fileURLToPath(new URL('../migrations/0102_plataforma_vendedor_sem_acesso.sql', import.meta.url));
const MIGRACAO_0104 = fileURLToPath(
  new URL('../migrations/0104_plataforma_vendedor_sem_acesso_ativo.sql', import.meta.url),
);
// A 0104 troca a assinatura (acrescenta p_ativo boolean DEFAULT true); a chamada de 4 argumentos continua valendo.
const ASSINATURA = 'plataforma.garantir_vendedor_sem_acesso(uuid, text, uuid, text, boolean)';
const A = novoTenant('vend-0102-a');
const B = novoTenant('vend-0102-b');
const WORKER = (t: Tenant) => ({ papel: 'macuxierp_worker', tenant: t.id });
const APP = (t: Tenant) => ({ papel: 'macuxierp_app', tenant: t.id });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const chamar = (id: string, nome = 'Vendedor Integracao', filial: string | null = null, ext: string | null = null) =>
  `SELECT plataforma.garantir_vendedor_sem_acesso('${id}', '${nome}', ${filial ? `'${filial}'` : 'NULL'},
     ${ext ? `'${ext}'` : 'NULL'});`;

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — vendedor sem acesso pela integração (T-0151, 0102)', () => {
  let banco: BancoDeTeste;

  beforeAll(() => {
    banco = criarBancoDeTeste();
    migrar(banco.conexao, { oficiais: false });
    permitirSetRole(banco.conexao);
    executar(banco.conexao, [A, B].map((t) => fixturePlataforma(t) + fixtureModulos(t)).join('\n'));
  });

  afterAll(() => banco?.remover());

  const usuario = (id: string) =>
    consultar<Record<string, unknown>>(
      banco.conexao,
      `SELECT tenant_id, nome, perfil, acessa_sistema, email, senha_hash, filial_ids, external_id
         FROM plataforma.usuario WHERE id = '${id}'`,
    );
  const total = () =>
    consultar<{ n: number }>(banco.conexao, 'SELECT count(*)::int AS n FROM plataforma.usuario')[0]?.n ?? -1;
  const idDevolvido = (saida: string) => linhas(saida).filter((l) => UUID.test(l));

  it('estrutura: SECURITY DEFINER com search_path fixo; EXECUTE só do app e do worker', () => {
    const [f] = consultar<{ secdef: boolean; config: string[] }>(
      banco.conexao,
      `SELECT prosecdef AS secdef, proconfig AS config FROM pg_proc WHERE oid = '${ASSINATURA}'::regprocedure`,
    );
    expect(f).toEqual({ secdef: true, config: ['search_path=pg_catalog, pg_temp'] });
    const [p] = consultar<Record<string, boolean>>(
      banco.conexao,
      `SELECT has_function_privilege('macuxierp_app', '${ASSINATURA}', 'EXECUTE') AS app,
              has_function_privilege('macuxierp_worker', '${ASSINATURA}', 'EXECUTE') AS worker,
              has_function_privilege('macuxierp_leitura', '${ASSINATURA}', 'EXECUTE') AS leitura,
              has_function_privilege('public', '${ASSINATURA}', 'EXECUTE') AS publico`,
    );
    expect(p).toEqual({ app: true, worker: true, leitura: false, publico: false });
  });

  it('o worker não tem INSERT direto em plataforma.usuario (42501)', () => {
    expect(privilegiosDe(banco.conexao, 'macuxierp_worker', 'plataforma.usuario')).not.toContain('I');
    recusaDetalhada(
      banco.conexao,
      `INSERT INTO plataforma.usuario (id, tenant_id, nome, perfil, acessa_sistema)
       VALUES ('${randomUUID()}', '${A.id}', 'Vendedor Direto', 'vendedor', false);`,
      '42501',
      /permission denied/,
      WORKER(A),
    );
  });

  it('o worker cria o vendedor sem acesso no próprio tenant e recebe o id', () => {
    const id = randomUUID();
    const saida = rodarComo(banco.conexao, chamar(id, 'Vendedor Worker', A.filial, 'V-0102'), WORKER(A));
    expect(idDevolvido(saida)).toEqual([id]);
    expect(usuario(id)).toEqual([
      {
        tenant_id: A.id,
        nome: 'Vendedor Worker',
        perfil: 'vendedor',
        acessa_sistema: false,
        email: null,
        senha_hash: null,
        filial_ids: [A.filial],
        external_id: 'V-0102',
      },
    ]);
  });

  it('idempotente: a segunda chamada (worker ou app) devolve o mesmo id e não grava nada', () => {
    const id = randomUUID();
    rodarComo(banco.conexao, chamar(id, 'Vendedor Duas Vezes', A.filial), WORKER(A));
    const antes = total();
    const depois = usuario(id);
    const saida = rodarComo(banco.conexao, chamar(id, 'Outro Nome', null, 'V-OUTRO'), WORKER(A));
    expect(idDevolvido(saida)).toEqual([id]);
    expect(idDevolvido(rodarComo(banco.conexao, chamar(id), APP(A)))).toEqual([id]);
    expect(total()).toBe(antes);
    expect(usuario(id)).toEqual(depois);
  });

  it('external_id já usado no tenant: o usuário nasce sem ele; sem filial, filial_ids vazio', () => {
    const id = randomUUID();
    rodarComo(banco.conexao, chamar(id, 'Vendedor Repetido', null, 'V-0102'), WORKER(A));
    expect(usuario(id)[0]).toMatchObject({ external_id: null, filial_ids: [] });
  });

  it('outro tenant não é afetado: o id de A chamado em B é recusado sem dizer de quem (23505, MXU22)', () => {
    const id = randomUUID();
    rodarComo(banco.conexao, chamar(id, 'Vendedor de A', A.filial), WORKER(A));
    const antes = total();
    recusaComDetalhe(banco.conexao, chamar(id, 'Vendedor de B', B.filial), '23505', 'MXU22', WORKER(B));
    expect(total()).toBe(antes);
    expect(usuario(id)[0]).toMatchObject({ tenant_id: A.id, nome: 'Vendedor de A' });
    // o mesmo external_id em B é livre (único por tenant)
    const idB = randomUUID();
    rodarComo(banco.conexao, chamar(idB, 'Vendedor de B', B.filial, 'V-0102'), WORKER(B));
    expect(usuario(idB)[0]).toMatchObject({ tenant_id: B.id, external_id: 'V-0102' });
  });

  it('RLS: o worker de B não enxerga o vendedor criado em A', () => {
    const id = randomUUID();
    rodarComo(banco.conexao, chamar(id, 'Vendedor Escondido', A.filial), WORKER(A));
    const ver = (t: Tenant) =>
      consultar(banco.conexao, `SELECT id FROM plataforma.usuario WHERE id = '${id}'`, WORKER(t)).length;
    expect(ver(A)).toBe(1);
    expect(ver(B)).toBe(0);
  });

  it('sem tenant na transação: 42501, MXU20, e nada gravado', () => {
    const antes = total();
    recusaComDetalhe(banco.conexao, chamar(randomUUID()), '42501', 'MXU20', { papel: 'macuxierp_worker' });
    expect(total()).toBe(antes);
  });

  it('formato: nome curto ou longo, external_id acima de 200 → 23514, MXU21, sem o dado no erro', () => {
    recusaComDetalhe(banco.conexao, chamar(randomUUID(), 'X'), '23514', 'MXU21', WORKER(A));
    recusaComDetalhe(banco.conexao, chamar(randomUUID(), 'N'.repeat(81)), '23514', 'MXU21', WORKER(A));
    recusaComDetalhe(
      banco.conexao,
      chamar(randomUUID(), 'Nome Sigiloso', null, 'E'.repeat(201)),
      '23514',
      'MXU21',
      WORKER(A),
    );
    recusaComDetalhe(
      banco.conexao,
      `SELECT plataforma.garantir_vendedor_sem_acesso(NULL, 'Nome Sigiloso', NULL, NULL);`,
      '23514',
      'MXU21',
      WORKER(A),
    );
  });

  it('a 0102 (seguida da 0104 e 0151) roda de novo sem erro e sem ampliar nada', () => {
    const MIGRACAO_0151 = fileURLToPath(
      new URL('../migrations/0151_external_id_limite_200_global.sql', import.meta.url),
    );
    rodarScript(banco.conexao, readFileSync(MIGRACAO, 'utf8'), { transacao: true });
    rodarScript(banco.conexao, readFileSync(MIGRACAO_0104, 'utf8'), { transacao: true });
    rodarScript(banco.conexao, readFileSync(MIGRACAO_0151, 'utf8'), { transacao: true });
    const [p] = consultar<Record<string, boolean>>(
      banco.conexao,
      `SELECT has_function_privilege('macuxierp_leitura', '${ASSINATURA}', 'EXECUTE') AS leitura,
              has_function_privilege('public', '${ASSINATURA}', 'EXECUTE') AS publico`,
    );
    expect(p).toEqual({ leitura: false, publico: false });
    expect(privilegiosDe(banco.conexao, 'macuxierp_worker', 'plataforma.usuario')).not.toContain('I');
  });
});
