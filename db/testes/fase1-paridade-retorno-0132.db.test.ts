/**
 * Migração 0132 (Fase 1 — T-0218 e T-0220):
 * - cadastros.cliente: razao_social/nome_fantasia até 160 chars + telefone, email, latitude, longitude, observacao,
 *   credito_disponivel_cents, credito_devolucao_cents (NCC separado);
 * - cadastros.cliente_contato: nome até 120, papel até 80, telefone até 30;
 * - cadastros.produto: descricao até 200, marca até 80 + desconto_maximo_pct e etiquetas;
 * - pedido.pedido: posicao_operacional, criticas e itens_cortados;
 * - Aditiva, reexecutável e sem privilégio de superusuário. Dados fictícios.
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

const MIGRACAO = fileURLToPath(new URL('../migrations/0132_fase1_paridade_cadastros_retorno_pedido.sql', import.meta.url));
const A = novoTenant('fase1-0132-a');
const COMO = (papel: string, t: Tenant | null) => ({ papel, tenant: t?.id ?? null });

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — Fase 1 paridade cadastros e retorno pedido (0132)', () => {
  let banco: BancoDeTeste;

  beforeAll(() => {
    banco = criarBancoDeTeste();
    migrar(banco.conexao, { oficiais: false });
    permitirSetRole(banco.conexao);
    executar(banco.conexao, fixturePlataforma(A) + fixtureModulos(A) + fixturePedido(A));
  });

  afterAll(() => banco?.remover());

  it('T-0218: cadastros.cliente aceita razao_social/nome_fantasia até 160 chars e novas colunas de paridade/crédito', () => {
    const razao160 = 'R'.repeat(160);
    const fantasia160 = 'F'.repeat(160);
    expect(
      numeros(
        rodarComo(
          banco.conexao,
          `WITH u AS (
             UPDATE cadastros.cliente
                SET razao_social = '${razao160}',
                    nome_fantasia = '${fantasia160}',
                    telefone = '+55 (92) 99999-0000',
                    email = 'compras@exemplo-ficticio.test',
                    latitude = -3.119028,
                    longitude = -60.021731,
                    observacao = 'Entrega somente em horário comercial',
                    credito_disponivel_cents = 150000,
                    credito_devolucao_cents = 25000
              WHERE id = '${A.cliente}'
              RETURNING 1
           ) SELECT count(*) FROM u;`,
          COMO('macuxierp_app', A),
        ),
      ),
    ).toEqual([1]);

    // Recusa > 160 chars, crédito negativo e coordenadas fora da faixa
    recusaDetalhada(
      banco.conexao,
      `UPDATE cadastros.cliente SET razao_social = '${'R'.repeat(161)}' WHERE id = '${A.cliente}';`,
      '23514',
      /cliente_razao_social_0132_ck/,
      COMO('macuxierp_app', A),
    );
    recusaDetalhada(
      banco.conexao,
      `UPDATE cadastros.cliente SET credito_disponivel_cents = -1 WHERE id = '${A.cliente}';`,
      '23514',
      /cliente_credito_disponivel_0132_ck/,
      COMO('macuxierp_app', A),
    );
    recusaDetalhada(
      banco.conexao,
      `UPDATE cadastros.cliente SET credito_devolucao_cents = -1 WHERE id = '${A.cliente}';`,
      '23514',
      /cliente_credito_devolucao_0132_ck/,
      COMO('macuxierp_app', A),
    );
    recusaDetalhada(
      banco.conexao,
      `UPDATE cadastros.cliente SET latitude = 95 WHERE id = '${A.cliente}';`,
      '23514',
      /cliente_latitude_0132_ck/,
      COMO('macuxierp_app', A),
    );
  });

  it('T-0218: cadastros.produto aceita descricao até 200, marca até 80, desconto_maximo_pct e etiquetas', () => {
    const desc200 = 'P'.repeat(200);
    const marca80 = 'M'.repeat(80);
    expect(
      numeros(
        rodarComo(
          banco.conexao,
          `WITH u AS (
             UPDATE cadastros.produto
                SET descricao = '${desc200}',
                    marca = '${marca80}',
                    desconto_maximo_pct = 12.50,
                    etiquetas = ARRAY['linha-leve', 'promocao']::text[]
              WHERE id = '${A.produto}'
              RETURNING 1
           ) SELECT count(*) FROM u;`,
          COMO('macuxierp_app', A),
        ),
      ),
    ).toEqual([1]);

    recusaDetalhada(
      banco.conexao,
      `UPDATE cadastros.produto SET descricao = '${'P'.repeat(201)}' WHERE id = '${A.produto}';`,
      '23514',
      /produto_descricao_0132_ck/,
      COMO('macuxierp_app', A),
    );
    recusaDetalhada(
      banco.conexao,
      `UPDATE cadastros.produto SET marca = '${'M'.repeat(81)}' WHERE id = '${A.produto}';`,
      '23514',
      /produto_marca_0132_ck/,
      COMO('macuxierp_app', A),
    );
    recusaDetalhada(
      banco.conexao,
      `UPDATE cadastros.produto SET desconto_maximo_pct = 100.01 WHERE id = '${A.produto}';`,
      '23514',
      /produto_desconto_maximo_pct_0132_ck/,
      COMO('macuxierp_app', A),
    );
  });

  it('T-0220: pedido.pedido aceita posicao_operacional, criticas e itens_cortados com validação de domínio', () => {
    const criticas = JSON.stringify([
      { codigo: 'CRED_LIM', severidade: 'aviso', mensagem: 'Limite em análise', registrado_em: '2026-12-05T12:00:00.000Z' },
    ]);
    const cortados = JSON.stringify([
      { sequencia: 1, produto_external_id: 'SKU-1', quantidade_pedida: 10, quantidade_atendida: 6, quantidade_cortada: 4, motivo: 'Falta parcial de estoque' },
    ]);
    expect(
      numeros(
        rodarComo(
          banco.conexao,
          `WITH u AS (
             UPDATE pedido.pedido
                SET posicao_operacional = 'em_separacao',
                    criticas = '${criticas}'::jsonb,
                    itens_cortados = '${cortados}'::jsonb
              WHERE id = '${A.pedido}'
              RETURNING 1
           ) SELECT count(*) FROM u;`,
          COMO('macuxierp_app', A),
        ),
      ),
    ).toEqual([1]);

    recusaDetalhada(
      banco.conexao,
      `UPDATE pedido.pedido SET posicao_operacional = 'desconhecida' WHERE id = '${A.pedido}';`,
      '23514',
      /pedido_posicao_operacional_0132_ck/,
      COMO('macuxierp_app', A),
    );
    recusaDetalhada(
      banco.conexao,
      `UPDATE pedido.pedido SET criticas = '{}'::jsonb WHERE id = '${A.pedido}';`,
      '23514',
      /pedido_criticas_0132_ck/,
      COMO('macuxierp_app', A),
    );
    recusaDetalhada(
      banco.conexao,
      `UPDATE pedido.pedido SET itens_cortados = '{}'::jsonb WHERE id = '${A.pedido}';`,
      '23514',
      /pedido_itens_cortados_0132_ck/,
      COMO('macuxierp_app', A),
    );
  });

  it('é reexecutável de forma idempotente e mantém todas as constraints', () => {
    rodarScript(banco.conexao, readFileSync(MIGRACAO, 'utf8'), { transacao: true });
    const cks = consultar<{ conname: string }>(
      banco.conexao,
      `SELECT conname FROM pg_constraint
        WHERE conname IN (
          'cliente_razao_social_0132_ck',
          'produto_descricao_0132_ck',
          'pedido_posicao_operacional_0132_ck'
        )
        ORDER BY conname`,
    );
    expect(cks.map((c) => c.conname)).toEqual([
      'cliente_razao_social_0132_ck',
      'pedido_posicao_operacional_0132_ck',
      'produto_descricao_0132_ck',
    ]);
  });
});
