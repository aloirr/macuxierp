/**
 * T-0151 (v0.3.38, ADR 0025), lote 1 do testes: carteira e retrato da hierarquia no banco migrado inteiro, no papel
 * real da API (`macuxierp_app`/`macuxierp_worker`, RLS valendo).
 * - RN-CAD-21: transferir, acrescentar e retirar, gravados pelo app como o cadastros grava (UPDATE de vendedor_id com
 *   app.usuario_id, app.carteira_lote e app.carteira_origem), viram `cadastros.carteira_movimento` por gatilho, uma
 *   linha por cliente; o histórico é só INSERT (o app e o worker não gravam, não editam nem apagam);
 * - RN-CAD-22: o trio (vendedor, supervisor, gerente) no pedido e na nota; o retrato não muda quando a hierarquia muda
 *   depois, e a nota autorizada nunca muda o trio;
 * - multi-tenant: carteira_movimento sob a RLS.
 * As rotas (transferir, aba Carteira, escopo da equipe com 403, RN-CORE-47) entram no lote 2, com o core e o cadastros.
 * O que o banco-dados já cobre (migração inicial, reexecução, privilégios por coluna) fica em
 * db/testes/hierarquia-0097.db.test.ts. Dados fictícios. Sem Postgres, pula; com MACUXI_PG_EXIGIR=1, falha.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { criarBancoEfemero, PG_DISPONIVEL, type BancoEfemero } from '../../../packages/platform-sdk/src/pg-testes';
import { fixtureFaturamento, fixtureModulos, fixturePedido, fixturePlataforma, novoTenant } from '../../../db/testes/fixture';
import { comoPapel, type ClientePg } from '../../apoio/portal-pg';

const APP = 'macuxierp_app';
const WORKER = 'macuxierp_worker';
const A = novoTenant('t0151-cart-a');
const B = novoTenant('t0151-cart-b');
/** Clientes fictícios do tenant A, sem vendedor na criação. */
const CLIENTES = [randomUUID(), randomUUID(), randomUUID()];

interface Movimento {
  cliente_id: string;
  vendedor_de: string | null;
  vendedor_para: string | null;
  movimento: string;
  lote_id: string | null;
  autor_id: string | null;
  origem: string;
}

describe.skipIf(!PG_DISPONIVEL)('T-0151: carteira e retrato da hierarquia no banco, no papel do app (RN-CAD-21, RN-CAD-22)', () => {
  let b: BancoEfemero;
  /** Vendedores (usuário sem acesso + projeção com o mesmo UUID, ADR 0025 §1.3), supervisor e gerente do tenant A. */
  const v1 = randomUUID();
  const v2 = randomUUID();
  const sup = randomUUID();
  const ger = randomUUID();
  const ger2 = randomUUID();

  /** Roda como o papel no tenant, com os parâmetros de sessão da API, e confirma. */
  const como = <T>(papel: string, tenant: string, fn: (c: ClientePg) => Promise<T>, sessao: Record<string, string> = {}): Promise<T> =>
    comoPapel(b, papel, { tenant, confirmar: true }, async (c) => {
      for (const [k, v] of Object.entries(sessao)) await c.query('SELECT set_config($1, $2, true)', [k, v]);
      return fn(c);
    });
  const recusa = async (papel: string, tenant: string, sql: string, params: unknown[] = []): Promise<string | null> => {
    try {
      await comoPapel(b, papel, { tenant }, (c) => c.query(sql, params));
      return null;
    } catch (e) {
      return (e as { code?: string }).code ?? String(e);
    }
  };
  const movimentos = async (clientes: string[]): Promise<Movimento[]> =>
    (
      await b.admin.query<Movimento>(
        `SELECT cliente_id, vendedor_de, vendedor_para, movimento, lote_id, autor_id, origem FROM cadastros.carteira_movimento
          WHERE cliente_id = ANY($1::uuid[]) ORDER BY ocorrido_em, movimento, cliente_id`,
        [clientes],
      )
    ).rows;

  beforeAll(async () => {
    b = await criarBancoEfemero();
    await b.admin.query([A, B].map((t) => fixturePlataforma(t) + fixtureModulos(t) + fixturePedido(t) + fixtureFaturamento(t)).join('\n'));
    const usuario = (id: string, perfil: string, superior: string | null) =>
      `INSERT INTO plataforma.usuario (id, tenant_id, nome, perfil, acessa_sistema, superior_id, filial_ids)
         VALUES ('${id}', '${A.id}', 'Usuario ${perfil} ficticio', '${perfil}', false, ${superior ? `'${superior}'` : 'NULL'}, ARRAY['${A.filial}'::uuid]);`;
    await b.admin.query(
      usuario(ger, 'gerente', null) +
        usuario(ger2, 'gerente', null) +
        usuario(sup, 'supervisor', ger) +
        usuario(v1, 'vendedor', sup) +
        usuario(v2, 'vendedor', sup) +
        `INSERT INTO cadastros.vendedor (id, tenant_id, codigo, nome, filial_id, usuario_id)
           VALUES ('${v1}', '${A.id}', 'V51', 'Vendedor Um', '${A.filial}', '${v1}'),
                  ('${v2}', '${A.id}', 'V52', 'Vendedor Dois', '${A.filial}', '${v2}');
         INSERT INTO cadastros.cliente (id, tenant_id, tipo_pessoa, documento, ind_ie_dest, razao_social, filial_id)
           VALUES ${CLIENTES.map((c, i) => `('${c}', '${A.id}', 'PF', '9000000015${i}', '9', 'Cliente Ficticio ${i}', '${A.filial}')`).join(', ')};`,
    );
  });
  afterAll(async () => {
    await b?.remover();
  });

  it('RN-CAD-21: acrescentar, transferir (lote) e retirar pelo BKO gravam uma linha por cliente, com de, para, lote, autor e origem', async () => {
    const [c0, c1, c2] = CLIENTES as [string, string, string];
    const bko = { 'app.usuario_id': A.usuario, 'app.carteira_origem': 'bko' };
    expect(await movimentos(CLIENTES)).toEqual([]); // cliente criado sem vendedor não tem movimento
    await como(APP, A.id, (c) => c.query('UPDATE cadastros.cliente SET vendedor_id = $1 WHERE id = ANY($2::uuid[])', [v1, CLIENTES]), bko);
    const lote = randomUUID();
    await como(APP, A.id, (c) => c.query('UPDATE cadastros.cliente SET vendedor_id = $1 WHERE id = ANY($2::uuid[])', [v2, [c0, c1]]), { ...bko, 'app.carteira_lote': lote });
    await como(APP, A.id, (c) => c.query('UPDATE cadastros.cliente SET vendedor_id = NULL WHERE id = $1', [c2]), bko);
    // Salvar o cliente sem trocar o vendedor não grava linha.
    await como(APP, A.id, (c) => c.query("UPDATE cadastros.cliente SET razao_social = 'Cliente Ficticio Renomeado' WHERE id = $1", [c0]), bko);
    const linhas = await movimentos(CLIENTES);
    const de = (cliente: string, movimento: string, vendedor_de: string | null, vendedor_para: string | null, lote_id: string | null = null): Movimento => ({
      cliente_id: cliente,
      vendedor_de,
      vendedor_para,
      movimento,
      lote_id,
      autor_id: A.usuario,
      origem: 'bko',
    });
    expect(linhas).toHaveLength(6);
    expect(linhas).toEqual(
      expect.arrayContaining([
        de(c0, 'acrescentar', null, v1),
        de(c1, 'acrescentar', null, v1),
        de(c2, 'acrescentar', null, v1),
        de(c0, 'transferir', v1, v2, lote),
        de(c1, 'transferir', v1, v2, lote),
        de(c2, 'retirar', v1, null),
      ]),
    );
  });

  it('RN-CAD-21: sem autor na sessão (carga ou integração), a origem vem do parâmetro ou vira carga', async () => {
    const cli = randomUUID();
    await como(APP, A.id, (c) =>
      c.query("INSERT INTO cadastros.cliente (id, tenant_id, tipo_pessoa, documento, ind_ie_dest, razao_social, filial_id, vendedor_id) VALUES ($1, $2, 'PF', '90000000199', '9', 'Cliente Da Carga', $3, $4)", [cli, A.id, A.filial, v1]),
    );
    await como(APP, A.id, (c) => c.query('UPDATE cadastros.cliente SET vendedor_id = $1 WHERE id = $2', [v2, cli]), { 'app.carteira_origem': 'integracao' });
    expect((await movimentos([cli])).map((m) => [m.movimento, m.origem, m.autor_id])).toEqual([
      ['cadastro', 'carga', null],
      ['transferir', 'integracao', null],
    ]);
  });

  it('RN-CAD-21: o histórico é só INSERT pelo gatilho; o app e o worker não gravam, não editam nem apagam', async () => {
    const [c0] = CLIENTES as [string];
    const antes = (await movimentos(CLIENTES)).length;
    for (const papel of [APP, WORKER]) {
      expect(await recusa(papel, A.id, 'UPDATE cadastros.carteira_movimento SET vendedor_para = NULL WHERE cliente_id = $1', [c0]), `${papel} UPDATE`).toBe('42501');
      expect(await recusa(papel, A.id, 'DELETE FROM cadastros.carteira_movimento WHERE cliente_id = $1', [c0]), `${papel} DELETE`).toBe('42501');
      expect(
        await recusa(papel, A.id, "INSERT INTO cadastros.carteira_movimento (tenant_id, cliente_id, vendedor_para, movimento, origem) VALUES ($1, $2, $3, 'acrescentar', 'bko')", [A.id, c0, v1]),
        `${papel} INSERT`,
      ).toBe('42501');
    }
    // Nem o dono das tabelas edita: o gatilho só de inserção recusa.
    await expect(b.admin.query('UPDATE cadastros.carteira_movimento SET origem = origem WHERE cliente_id = $1', [c0])).rejects.toThrow();
    await expect(b.admin.query('DELETE FROM cadastros.carteira_movimento WHERE cliente_id = $1', [c0])).rejects.toThrow();
    expect((await movimentos(CLIENTES)).length).toBe(antes);
  });

  it('multi-tenant: carteira_movimento sob a RLS (B não lê as linhas de A, e o app em A não lê as de B)', async () => {
    const totalA = (await b.admin.query<{ n: number }>('SELECT count(*)::int AS n FROM cadastros.carteira_movimento WHERE tenant_id = $1', [A.id])).rows[0]!.n;
    const totalB = (await b.admin.query<{ n: number }>('SELECT count(*)::int AS n FROM cadastros.carteira_movimento WHERE tenant_id = $1', [B.id])).rows[0]!.n;
    expect(totalA).toBeGreaterThan(0);
    expect(totalB).toBeGreaterThan(0); // o cliente da massa de B nasce com vendedor: linha "cadastro"
    for (const papel of [APP, WORKER]) {
      const vistoEmB = await como(papel, B.id, async (c) => (await c.query('SELECT count(*)::int AS n, count(*) FILTER (WHERE tenant_id <> $1)::int AS alheias FROM cadastros.carteira_movimento', [B.id])).rows[0]);
      expect(vistoEmB, papel).toEqual({ n: totalB, alheias: 0 });
      const porCliente = await como(papel, B.id, async (c) => (await c.query('SELECT count(*)::int AS n FROM cadastros.carteira_movimento WHERE cliente_id = ANY($1::uuid[])', [CLIENTES])).rows[0].n);
      expect(porCliente, papel).toBe(0);
    }
    // A troca de vendedor em A não grava linha em B, e o app em B não troca vendedor do cliente de A (RLS: 0 linhas).
    const mudou = await como(APP, B.id, async (c) => (await c.query('UPDATE cadastros.cliente SET vendedor_id = NULL WHERE id = ANY($1::uuid[])', [CLIENTES])).rowCount);
    expect(mudou).toBe(0);
  });

  /** RN-CAD-22: o retrato do trio é o mesmo para o pedido do BKO (app, pela função da hierarquia) e o do FDV (worker). */
  const em = '2026-11-30T15:00:00.000Z';
  it.each([
    {
      origem: 'BKO (app)',
      papel: APP,
      pedido: A.pedidoBko,
      retrato: (c: ClientePg, pedido: string) =>
        c.query('UPDATE pedido.pedido SET vendedor_id = $1, supervisor_id = h.supervisor_id, gerente_id = h.gerente_id, hierarquia_em = $2 FROM plataforma.hierarquia_do_usuario($1) h WHERE pedido.pedido.id = $3', [v1, em, pedido]),
    },
    {
      origem: 'FDV (worker)',
      papel: WORKER,
      pedido: A.pedido,
      retrato: (c: ClientePg, pedido: string) =>
        c.query('UPDATE pedido.pedido SET vendedor_id = $1, supervisor_id = $2, gerente_id = $3, hierarquia_em = $4 WHERE id = $5', [v1, sup, ger, em, pedido]),
    },
  ])('RN-CAD-22: o pedido do $origem guarda o trio do momento; mudar a hierarquia depois não altera o pedido gravado', async ({ papel, pedido: id, retrato }) => {
    const superior = (para: string) =>
      como(APP, A.id, (c) => c.query('UPDATE plataforma.usuario SET superior_id = $1 WHERE id = $2 AND superior_id IS DISTINCT FROM $1', [para, sup]), { 'app.usuario_id': A.usuario });
    await superior(ger); // o trio do momento: v1 → sup → ger
    await como(papel, A.id, (c) => retrato(c, id));
    await superior(ger2); // depois do retrato, o supervisor troca de gerente
    const p = (await b.admin.query('SELECT id, vendedor_id, supervisor_id, gerente_id, hierarquia_em FROM pedido.pedido WHERE id = $1', [id])).rows[0];
    expect({ ...p, hierarquia_em: (p.hierarquia_em as Date).toISOString() }).toEqual({ id, vendedor_id: v1, supervisor_id: sup, gerente_id: ger, hierarquia_em: em });
    const agora = await como(APP, A.id, async (c) => (await c.query('SELECT gerente_id FROM plataforma.hierarquia_do_usuario($1)', [v1])).rows[0].gerente_id);
    expect(agora).toBe(ger2);
  });

  it('RN-CAD-22: a nota tem o trio (vendedor, supervisor e gerente) e a nota autorizada nunca muda o trio', async () => {
    const colunas = (await b.admin.query<{ tabela: string; coluna: string; tipo: string; nulo: string }>(
      `SELECT table_schema || '.' || table_name AS tabela, column_name AS coluna, data_type AS tipo, is_nullable AS nulo
         FROM information_schema.columns
        WHERE (table_schema, table_name) IN (('pedido', 'pedido'), ('faturamento', 'nota'))
          AND column_name IN ('vendedor_id', 'supervisor_id', 'gerente_id', 'hierarquia_em') ORDER BY 1, 2`,
    )).rows;
    expect(colunas).toEqual([
      { tabela: 'faturamento.nota', coluna: 'gerente_id', tipo: 'uuid', nulo: 'YES' },
      { tabela: 'faturamento.nota', coluna: 'supervisor_id', tipo: 'uuid', nulo: 'YES' },
      { tabela: 'faturamento.nota', coluna: 'vendedor_id', tipo: 'uuid', nulo: 'YES' },
      { tabela: 'pedido.pedido', coluna: 'gerente_id', tipo: 'uuid', nulo: 'YES' },
      { tabela: 'pedido.pedido', coluna: 'hierarquia_em', tipo: 'timestamp with time zone', nulo: 'YES' },
      { tabela: 'pedido.pedido', coluna: 'supervisor_id', tipo: 'uuid', nulo: 'YES' },
      { tabela: 'pedido.pedido', coluna: 'vendedor_id', tipo: 'uuid', nulo: 'YES' },
    ]);
    // A nota da massa já saiu do rascunho (autorizada, guarda pendente): o trio não muda, nem pelo app nem pelo worker.
    for (const papel of [APP, WORKER]) {
      const erro = await recusa(papel, A.id, 'UPDATE faturamento.nota SET vendedor_id = $1, supervisor_id = $2, gerente_id = $3 WHERE id = $4', [v1, sup, ger, A.nota]);
      expect(erro, papel).not.toBeNull();
    }
    const trio = (await b.admin.query('SELECT vendedor_id, supervisor_id, gerente_id FROM faturamento.nota WHERE id = $1', [A.nota])).rows[0];
    expect(trio).toEqual({ vendedor_id: null, supervisor_id: null, gerente_id: null });
  });
});
