/** Referências REST dos cadastros e pedidos (0153): papel de aplicação, RLS e origem do pedido. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrar } from '../src/migrar.ts';
import { type BancoDeTeste, consultar, criarBancoDeTeste, executar, PG_DISPONIVEL, permitirSetRole } from './apoio.ts';
import { fixtureModulos, fixturePedido, fixturePlataforma, novoTenant } from './fixture.ts';

const A = novoTenant('referencias-rest-a');
const B = novoTenant('referencias-rest-b');
const APP = 'macuxierp_app';

describe.skipIf(!PG_DISPONIVEL)('0153 — RLS das referências de notas fiscais', () => {
  let banco: BancoDeTeste;

  beforeAll(() => {
    banco = criarBancoDeTeste();
    migrar(banco.conexao, { oficiais: false });
    permitirSetRole(banco.conexao);
    executar(banco.conexao, [A, B].map((t) => fixturePlataforma(t) + fixtureModulos(t) + fixturePedido(t)).join(''));
    executar(
      banco.conexao,
      `UPDATE cadastros.cliente SET external_id = 'CLI-EXT', deleted_at = now() WHERE id = '${A.cliente}';
       UPDATE cadastros.produto SET external_id = 'PROD-EXT' WHERE id = '${A.produto}';
       UPDATE pedido.pedido SET external_id = 'PV-EXT' WHERE id = '${A.pedidoBko}';`,
    );
  });

  afterAll(() => banco?.remover());

  it('mantém as chaves dos cadastros inativados e devolve null nos cadastros sem external_id', () => {
    const clientes = 'SELECT id, external_id FROM cadastros.cliente_identidade_rest';
    const produtos = 'SELECT id, external_id FROM cadastros.produto_identidade_rest';
    expect(consultar(banco.conexao, clientes, { papel: APP, tenant: A.id })).toEqual([{ id: A.cliente, external_id: 'CLI-EXT' }]);
    expect(consultar(banco.conexao, produtos, { papel: APP, tenant: A.id })).toEqual([{ id: A.produto, external_id: 'PROD-EXT' }]);
    expect(consultar(banco.conexao, clientes, { papel: APP, tenant: B.id })).toEqual([{ id: B.cliente, external_id: null }]);
    expect(consultar(banco.conexao, produtos, { papel: APP, tenant: B.id })).toEqual([{ id: B.produto, external_id: null }]);
  });

  it('devolve o UUID de origem do FDV e preserva em campo próprio o ID comercial do BKO', () => {
    const sql = `SELECT id, external_id, pedido_uuid FROM pedido.pedido_identidade_rest ORDER BY pedido_uuid NULLS LAST`;
    expect(consultar(banco.conexao, sql, { papel: APP, tenant: A.id })).toEqual([
      { id: A.pedido, external_id: A.pedidoFdv, pedido_uuid: A.pedidoFdv },
      { id: A.pedidoBko, external_id: 'PV-EXT', pedido_uuid: null },
    ]);
    expect(consultar(banco.conexao, sql, { papel: APP, tenant: B.id })).toEqual([
      { id: B.pedido, external_id: B.pedidoFdv, pedido_uuid: B.pedidoFdv },
      { id: B.pedidoBko, external_id: null, pedido_uuid: null },
    ]);
  });

  it('não expõe referências na ausência de tenant ou ao consultar explicitamente outro tenant', () => {
    for (const visao of ['cadastros.cliente_identidade_rest', 'cadastros.produto_identidade_rest', 'pedido.pedido_identidade_rest']) {
      expect(consultar(banco.conexao, `SELECT id FROM ${visao}`, { papel: APP })).toEqual([]);
      expect(consultar(banco.conexao, `SELECT id FROM ${visao} WHERE tenant_id = '${B.id}'`, { papel: APP, tenant: A.id })).toEqual([]);
      expect(consultar(banco.conexao, `SELECT has_table_privilege('${APP}', '${visao}', 'UPDATE') AS pode_alterar`)).toEqual([
        { pode_alterar: false },
      ]);
    }
  });
});
