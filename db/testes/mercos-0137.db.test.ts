/**
 * Migração 0137 (Benchmark Mercos — Itens 1 a 4):
 * - cadastros.condicao_pagamento: valor_minimo_cents (bigint >= 0, default 0);
 * - cadastros.produto_foto: fotos de produto com hash sha256, RLS ativa/forçada e unicidade (tenant_id, produto_id, sha256);
 * - cadastros.cliente.restringir_categorias (default false) + cadastros.cliente_categoria_liberada com RLS ativa/forçada;
 * - pedido.pedido_faturamento_nota: vínculo reversível NF × quantidade faturada por item do pedido com cancelada_em,
 *   motivo_cancelamento e RLS ativa/forçada;
 * - Reexecutável e compatível com DBaaS sem superusuário. Dados fictícios.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrar } from '../src/migrar.ts';
import {
  type BancoDeTeste,
  consultar,
  criarBancoDeTeste,
  executar,
  numeros,
  PG_DISPONIVEL,
  permitirSetRole,
  recusaDetalhada,
  rodarComo,
  rodarScript,
} from './apoio.ts';
import { fixtureModulos, fixturePedido, fixturePlataforma, novoTenant, type Tenant } from './fixture.ts';

const MIGRACAO = fileURLToPath(
  new URL('../migrations/0137_mercos_prazo_minimo_fotos_hash_cat_estorno.sql', import.meta.url),
);
const A = novoTenant('mercos-0137-a');
const B = novoTenant('mercos-0137-b');
const COMO = (papel: string, t: Tenant | null) => ({ papel, tenant: t?.id ?? null });

const SHA_A1 = '1111111111111111111111111111111111111111111111111111111111111111';
const SHA_A2 = '2222222222222222222222222222222222222222222222222222222222222222';
const SHA_B1 = '3333333333333333333333333333333333333333333333333333333333333333';
const NOTA_A2 = '44444444-4444-4444-8444-444444444402';

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — Benchmark Mercos (0137)', () => {
  let banco: BancoDeTeste;

  beforeAll(() => {
    banco = criarBancoDeTeste();
    migrar(banco.conexao, { oficiais: false });
    permitirSetRole(banco.conexao);
    executar(
      banco.conexao,
      fixturePlataforma(A) +
        fixtureModulos(A) +
        fixturePedido(A) +
        fixturePlataforma(B) +
        fixtureModulos(B) +
        fixturePedido(B),
    );
  });

  afterAll(() => banco?.remover());

  it('Item 1: cadastros.condicao_pagamento suporta valor_minimo_cents >= 0 com default 0', () => {
    const [inicial] = consultar<{ valor_minimo_cents: string }>(
      banco.conexao,
      `SELECT valor_minimo_cents::text AS valor_minimo_cents FROM cadastros.condicao_pagamento LIMIT 1`,
      COMO('macuxierp_app', A),
    );
    expect(inicial?.valor_minimo_cents).toBe('0');

    expect(
      numeros(
        rodarComo(
          banco.conexao,
          `WITH u AS (
             UPDATE cadastros.condicao_pagamento SET valor_minimo_cents = 150000 WHERE tenant_id = '${A.id}' RETURNING 1
           ) SELECT count(*) FROM u;`,
          COMO('macuxierp_app', A),
        ),
      ),
    ).toEqual([1]);

    recusaDetalhada(
      banco.conexao,
      `UPDATE cadastros.condicao_pagamento SET valor_minimo_cents = -1 WHERE tenant_id = '${A.id}';`,
      '23514',
      /condicao_pagamento_valor_minimo_0137_ck/,
      COMO('macuxierp_app', A),
    );
  });

  it('Item 2: cadastros.produto_foto isola tenants por RLS, valida sha256 e bloqueia duplicidade ativa', () => {
    executar(
      banco.conexao,
      `INSERT INTO cadastros.produto_foto (tenant_id, produto_id, ordem, url, sha256, mime_type, tamanho_bytes, principal)
       VALUES
         ('${A.id}', '${A.produto}', 2, 'https://cdn.exemplo.teste/a1.webp', '${SHA_A1}', 'image/webp', 54321, false),
         ('${B.id}', '${B.produto}', 2, 'https://cdn.exemplo.teste/b1.png', '${SHA_B1}', 'image/png', 65432, false);`,
    );

    for (const papel of ['macuxierp_app', 'macuxierp_worker', 'macuxierp_leitura']) {
      const fotosA = consultar<{ sha256: string }>(
        banco.conexao,
        `SELECT sha256 FROM cadastros.produto_foto WHERE sha256 IN ('${SHA_A1}', '${SHA_B1}') ORDER BY sha256`,
        COMO(papel, A),
      );
      expect(fotosA).toEqual([{ sha256: SHA_A1 }]);
      expect(consultar(banco.conexao, 'SELECT id FROM cadastros.produto_foto', COMO(papel, null))).toEqual([]);
    }

    // Duplicidade de sha256 no mesmo produto é recusada
    recusaDetalhada(
      banco.conexao,
      `INSERT INTO cadastros.produto_foto (tenant_id, produto_id, ordem, url, sha256)
       VALUES ('${A.id}', '${A.produto}', 3, 'https://cdn.exemplo.teste/dup.jpg', '${SHA_A1}');`,
      '23505',
      /produto_foto_produto_sha256_uq/,
      COMO('macuxierp_app', A),
    );

    // Hash sha256 inválido é recusado
    recusaDetalhada(
      banco.conexao,
      `INSERT INTO cadastros.produto_foto (tenant_id, produto_id, ordem, url, sha256)
       VALUES ('${A.id}', '${A.produto}', 3, 'https://cdn.exemplo.teste/inv.jpg', 'hash-curto');`,
      '23514',
      /produto_foto_sha256_0137_ck/,
      COMO('macuxierp_app', A),
    );

    // Tenant A não pode inserir foto no tenant B
    recusaDetalhada(
      banco.conexao,
      `INSERT INTO cadastros.produto_foto (tenant_id, produto_id, ordem, url, sha256)
       VALUES ('${B.id}', '${B.produto}', 3, 'https://cdn.exemplo.teste/cross.jpg', '${SHA_A2}');`,
      '42501',
      /row-level security/,
      COMO('macuxierp_app', A),
    );
  });

  it('Item 3: cadastros.cliente.restringir_categorias (default false) + cadastros.cliente_categoria_liberada com RLS', () => {
    const [cli] = consultar<{ restringir_categorias: boolean }>(
      banco.conexao,
      `SELECT restringir_categorias FROM cadastros.cliente WHERE id = '${A.cliente}'`,
      COMO('macuxierp_app', A),
    );
    expect(cli?.restringir_categorias).toBe(false);

    executar(
      banco.conexao,
      `UPDATE cadastros.cliente SET restringir_categorias = true WHERE id = '${A.cliente}';`,
      COMO('macuxierp_app', A),
    );

    const [catA] = consultar<{ categoria_id: string }>(
      banco.conexao,
      `SELECT categoria_id FROM cadastros.cliente_categoria_liberada WHERE cliente_id = '${A.cliente}' LIMIT 1`,
      COMO('macuxierp_app', A),
    );
    expect(catA?.categoria_id).toBeTruthy();

    // Duplicidade ativa recusada
    recusaDetalhada(
      banco.conexao,
      `INSERT INTO cadastros.cliente_categoria_liberada (tenant_id, cliente_id, categoria_id)
       VALUES ('${A.id}', '${A.cliente}', '${catA!.categoria_id}');`,
      '23505',
      /cliente_categoria_liberada_uq/,
      COMO('macuxierp_app', A),
    );

    // Isolamento multi-tenant
    expect(
      consultar(
        banco.conexao,
        `SELECT id FROM cadastros.cliente_categoria_liberada WHERE cliente_id = '${A.cliente}'`,
        COMO('macuxierp_app', B),
      ),
    ).toEqual([]);

    // Leitura não pode inserir
    recusaDetalhada(
      banco.conexao,
      `INSERT INTO cadastros.cliente_categoria_liberada (tenant_id, cliente_id, categoria_id)
       VALUES ('${A.id}', '${A.cliente}', '${catA!.categoria_id}');`,
      '42501',
      /permission denied/,
      COMO('macuxierp_leitura', A),
    );
  });

  it('Item 4: pedido.pedido_faturamento_nota registra vínculos por NF, permite estorno reversível e isola tenants', () => {
    const [itemA] = consultar<{ id: string }>(
      banco.conexao,
      `SELECT id FROM pedido.pedido_item WHERE pedido_id = '${A.pedido}' LIMIT 1`,
      COMO('macuxierp_app', A),
    );
    expect(itemA?.id).toBeTruthy();

    // Registra segunda NF parcial no mesmo item
    executar(
      banco.conexao,
      `INSERT INTO pedido.pedido_faturamento_nota
         (tenant_id, pedido_id, pedido_item_id, nota_id, nota_numero, nota_serie, quantidade_faturada, valor_faturado_centavos)
       VALUES ('${A.id}', '${A.pedido}', '${itemA!.id}', '${NOTA_A2}', 2, 1, 5000, 995);`,
      COMO('macuxierp_worker', A),
    );

    // Estorna apenas a segunda NF mantendo a primeira ativa
    executar(
      banco.conexao,
      `UPDATE pedido.pedido_faturamento_nota
          SET cancelada_em = now(),
              motivo_cancelamento = 'Cancelamento SEFAZ por erro no destinatário'
        WHERE pedido_item_id = '${itemA!.id}' AND nota_id = '${NOTA_A2}';`,
      COMO('macuxierp_worker', A),
    );

    const [acumulado] = consultar<{ qtd_ativa: string; valor_ativo: string; canceladas: number }>(
      banco.conexao,
      `SELECT coalesce(sum(quantidade_faturada) FILTER (WHERE cancelada_em IS NULL), 0)::text AS qtd_ativa,
              coalesce(sum(valor_faturado_centavos) FILTER (WHERE cancelada_em IS NULL), 0)::text AS valor_ativo,
              count(*) FILTER (WHERE cancelada_em IS NOT NULL)::int AS canceladas
         FROM pedido.pedido_faturamento_nota
        WHERE pedido_item_id = '${itemA!.id}' AND deleted_at IS NULL`,
      COMO('macuxierp_app', A),
    );
    expect(acumulado).toEqual({ qtd_ativa: '10000', valor_ativo: '1990', canceladas: 1 });

    // Tenant B não enxerga notas do tenant A
    expect(
      consultar(
        banco.conexao,
        `SELECT id FROM pedido.pedido_faturamento_nota WHERE pedido_id = '${A.pedido}'`,
        COMO('macuxierp_app', B),
      ),
    ).toEqual([]);

    // Duplicidade (pedido_item_id, nota_id) recusada
    recusaDetalhada(
      banco.conexao,
      `INSERT INTO pedido.pedido_faturamento_nota
         (tenant_id, pedido_id, pedido_item_id, nota_id, quantidade_faturada, valor_faturado_centavos)
       VALUES ('${A.id}', '${A.pedido}', '${itemA!.id}', '${NOTA_A2}', 1000, 100);`,
      '23505',
      /pedido_faturamento_nota_item_nota_uq/,
      COMO('macuxierp_worker', A),
    );
  });

  it('Reexecução idempotente da 0137 sem erro', () => {
    expect(() => rodarScript(banco.conexao, readFileSync(MIGRACAO, 'utf8'))).not.toThrow();
  });
});
