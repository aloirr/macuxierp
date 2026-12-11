/**
 * T-0243 (ADR 0019; migração 0151): alinhamento global do teto CHECK (length(external_id) <= 200) em todos os schemas
 * do Macuxi ERP (plataforma, core, pedido, faturamento, fiscal, integracao_fdv e sefaz_simulador) e na porta
 * plataforma.garantir_vendedor_sem_acesso. Dados 100% fictícios.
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
  falhaDetalhada,
  PG_DISPONIVEL,
  permitirSetRole,
  recusaComDetalhe,
  rodarComo,
  rodarScript,
  verboso,
} from './apoio.ts';
import {
  fixtureFaturamento,
  fixtureIntegracao,
  fixtureModulos,
  fixturePedido,
  fixturePlataforma,
  novoTenant,
} from './fixture.ts';

const MIGRACAO_0151 = fileURLToPath(
  new URL('../migrations/0151_external_id_limite_200_global.sql', import.meta.url),
);
const A = novoTenant('limites-0151');
const ESQUEMAS = ['cadastros', 'plataforma', 'core', 'pedido', 'faturamento', 'fiscal', 'integracao_fdv', 'sefaz_simulador'];

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — limite global external_id <= 200 (T-0243, 0151, ADR 0019)', () => {
  let banco: BancoDeTeste;

  beforeAll(() => {
    banco = criarBancoDeTeste();
    migrar(banco.conexao, { oficiais: false });
    permitirSetRole(banco.conexao);
    executar(
      banco.conexao,
      fixturePlataforma(A) + fixtureModulos(A) + fixtureIntegracao(A) + fixturePedido(A) + fixtureFaturamento(A),
    );
  });

  afterAll(() => banco?.remover());

  it('(a) nenhuma tabela em qualquer schema do ERP permanece com CHECK (length(external_id) <= 64)', () => {
    const restantes = consultar<{ esquema: string; tabela: string; nome: string; def: string }>(
      banco.conexao,
      `SELECT n.nspname AS esquema, c.relname AS tabela, k.conname AS nome, pg_get_constraintdef(k.oid) AS def
         FROM pg_constraint k
         JOIN pg_class c ON c.oid = k.conrelid
         JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = ANY(ARRAY[${ESQUEMAS.map((s) => `'${s}'`).join(', ')}])
          AND k.contype = 'c'
          AND pg_get_constraintdef(k.oid) = 'CHECK ((length(external_id) <= 64))'
        ORDER BY 1, 2, 3`,
    );
    expect(restantes).toEqual([]);
  });

  it('(b) todos os CHECKs *_external_id_check estão validados e com teto 200 nas tabelas-chave (0003, 0013, 0125)', () => {
    const alvos = [
      ['plataforma', 'tenant'],
      ['plataforma', 'usuario'],
      ['plataforma', 'plano'],
      ['plataforma', 'assinatura'],
      ['plataforma', 'assinatura_historico'],
      ['core', 'empresa'],
      ['pedido', 'pedido'],
      ['faturamento', 'nota'],
      ['faturamento', 'titulo'],
      ['fiscal', 'regra_tributaria'],
      ['integracao_fdv', 'credencial'],
    ] as const;

    for (const [esquema, tabela] of alvos) {
      const [linha] = consultar<{ def: string; validado: boolean }>(
        banco.conexao,
        `SELECT pg_get_constraintdef(k.oid) AS def, k.convalidated AS validado
           FROM pg_constraint k
          WHERE k.conrelid = '${esquema}.${tabela}'::regclass
            AND k.conname = '${tabela}_external_id_check'`,
      );
      expect({ esquema, tabela, ...linha }).toEqual({
        esquema,
        tabela,
        def: 'CHECK ((length(external_id) <= 200))',
        validado: true,
      });
    }
  });

  it('(c) gravação aceita 200 caracteres e recusa 201 (23514) em plataforma, core, pedido, faturamento e porta do worker', () => {
    const ext200 = 'E'.repeat(200);
    const ext201 = 'E'.repeat(201);

    // plataforma.usuario (0003) via porta plataforma.garantir_vendedor_sem_acesso (0104/0151)
    const vendId = randomUUID();
    rodarComo(
      banco.conexao,
      `SELECT plataforma.garantir_vendedor_sem_acesso('${vendId}', 'Vendedor Limite 200', NULL, '${ext200}');`,
      { papel: 'macuxierp_worker', tenant: A.id },
    );
    const [u] = consultar<{ external_id: string }>(
      banco.conexao,
      `SELECT external_id FROM plataforma.usuario WHERE id = '${vendId}'`,
    );
    expect(u?.external_id).toBe(ext200);

    recusaComDetalhe(
      banco.conexao,
      `SELECT plataforma.garantir_vendedor_sem_acesso('${randomUUID()}', 'Vendedor Limite 201', NULL, '${ext201}');`,
      '23514',
      'MXU21',
      { papel: 'macuxierp_worker', tenant: A.id },
    );

    // core.parametro / pedido.parametro / faturamento.parametro (0100 + 0151)
    for (const esquema of ['core', 'pedido', 'faturamento'] as const) {
      executar(
        banco.conexao,
        `INSERT INTO ${esquema}.parametro (tenant_id, chave, valor, external_id)
         VALUES ('${A.id}', 't0243.ok_${esquema}', '1', '${ext200}');`,
      );
      const falha = falhaDetalhada(() =>
        executar(
          banco.conexao,
          verboso(
            `INSERT INTO ${esquema}.parametro (tenant_id, chave, valor, external_id)
             VALUES ('${A.id}', 't0243.err_${esquema}', '1', '${ext201}');`,
          ),
        ),
      );
      expect({
        esquema,
        codigo: falha.saida.includes('23514'),
        check: falha.saida.includes('parametro_external_id_check'),
      }).toEqual({
        esquema,
        codigo: true,
        check: true,
      });
    }

    // pedido.pedido (0012 + 0151) — pedido BKO aceita chave externa até 200 (pedido FDV segue exigindo UUID)
    executar(
      banco.conexao,
      `UPDATE pedido.pedido SET external_id = '${ext200}' WHERE tenant_id = '${A.id}' AND id = '${A.pedidoBko}';`,
    );
    const falhaPed = falhaDetalhada(() =>
      executar(
        banco.conexao,
        verboso(
          `UPDATE pedido.pedido SET external_id = '${ext201}' WHERE tenant_id = '${A.id}' AND id = '${A.pedidoBko}';`,
        ),
      ),
    );
    expect({
      codigo: falhaPed.saida.includes('23514'),
      check: falhaPed.saida.includes('pedido_external_id_check'),
    }).toEqual({
      codigo: true,
      check: true,
    });

    // faturamento.titulo (0013 + 0151) — via INSERT (RN-FAT-06 torna external_id imutável no UPDATE)
    executar(
      banco.conexao,
      `INSERT INTO faturamento.titulo (tenant_id, nota_id, parcela, total_parcelas, vencimento, valor_centavos, conta_como_real, external_id)
       VALUES ('${A.id}', '${A.nota}', 2, 2, '2026-12-28', 1990, false, '${ext200}');`,
    );
    const falhaTit = falhaDetalhada(() =>
      executar(
        banco.conexao,
        verboso(
          `INSERT INTO faturamento.titulo (tenant_id, nota_id, parcela, total_parcelas, vencimento, valor_centavos, conta_como_real, external_id)
           VALUES ('${A.id}', '${A.nota}', 3, 3, '2026-12-29', 1990, false, '${ext201}');`,
        ),
      ),
    );
    expect({
      codigo: falhaTit.saida.includes('23514'),
      check: falhaTit.saida.includes('titulo_external_id_check'),
    }).toEqual({
      codigo: true,
      check: true,
    });
  });

  it('(d) a migração 0151 é idempotente ao reexecutar', () => {
    expect(() =>
      rodarScript(banco.conexao, readFileSync(MIGRACAO_0151, 'utf8'), { transacao: true }),
    ).not.toThrow();
  });
});
