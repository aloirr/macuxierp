/**
 * Migração 0138 (T-0128 — DIFAL, RN-FIS-06):
 * - fiscal.regra_tributaria e fiscal.regra_base: paridade 100% nas colunas aliquota_uf_dest_bps (0..10000),
 *   aliquota_fcp_dest_bps (0..200) e difal_base_dupla (boolean default false), restritas a tributo = 'icms';
 * - faturamento.nota_item: valor_difal_dest_cents e valor_fcp_dest_cents (bigint >= 0, default 0);
 * - faturamento.nota: total_difal_dest_cents e total_fcp_dest_cents (bigint >= 0, default 0, imutáveis pós-autorização,
 *   com GRANT SELECT para macuxierp_leitura);
 * - Reexecutável, sem superusuário e sem colunas float/numeric. Dados fictícios.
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
  PG_DISPONIVEL,
  permitirSetRole,
  recusaDetalhada,
  rodarScript,
} from './apoio.ts';
import {
  fixtureFaturamento,
  fixtureModulos,
  fixturePlataforma,
  novoTenant,
  type Tenant,
} from './fixture.ts';

const MIGRACAO = fileURLToPath(new URL('../migrations/0138_difal_rn_fis_06.sql', import.meta.url));
const A = novoTenant('difal-0138-a');
const B = novoTenant('difal-0138-b');
const COMO = (papel: string, t: Tenant | null) => ({ papel, tenant: t?.id ?? null });

function insertRegra(tenantId: string, campos: Record<string, string>): string {
  const base: Record<string, string> = {
    tenant_id: `'${tenantId}'`,
    tributo: "'icms'",
    uf_origem: "'SP'",
    uf_destino: "'AM'",
    tipo_cliente: "'nao_contribuinte'",
    crt: '3',
    cfop: "'6108'",
    codigo: "'00'",
    aliquota_icms: '70000',
    fonte_tipo: "'lei'",
    fonte_referencia: "'LC 190/2022'",
    versao: "'1'",
    vigencia_inicio: "'2026-01-01'",
    ...campos,
  };
  const colunas = Object.keys(base);
  return `INSERT INTO fiscal.regra_tributaria (${colunas.join(', ')}) VALUES (${colunas.map((k) => base[k]).join(', ')});`;
}

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — DIFAL RN-FIS-06 (T-0128, 0138)', () => {
  let banco: BancoDeTeste;

  beforeAll(() => {
    banco = criarBancoDeTeste();
    migrar(banco.conexao, { oficiais: false });
    permitirSetRole(banco.conexao);
    executar(
      banco.conexao,
      fixturePlataforma(A) +
        fixtureModulos(A) +
        fixtureFaturamento(A) +
        fixturePlataforma(B) +
        fixtureModulos(B) +
        fixtureFaturamento(B),
    );
  });

  afterAll(() => banco?.remover());

  it('RN-FIS-06: fiscal.regra_tributaria e fiscal.regra_base têm paridade exata nas colunas DIFAL, sem float/numeric', () => {
    const cols = consultar<{ table_name: string; column_name: string; data_type: string; is_nullable: string; column_default: string | null }>(
      banco.conexao,
      `SELECT table_name, column_name, data_type, is_nullable, column_default
         FROM information_schema.columns
        WHERE table_schema = 'fiscal'
          AND table_name IN ('regra_tributaria', 'regra_base')
          AND column_name IN ('aliquota_uf_dest_bps', 'aliquota_fcp_dest_bps', 'difal_base_dupla')
        ORDER BY table_name, column_name`,
    );
    const esperado = [
      { column_name: 'aliquota_fcp_dest_bps', data_type: 'integer', is_nullable: 'YES', column_default: null },
      { column_name: 'aliquota_uf_dest_bps', data_type: 'integer', is_nullable: 'YES', column_default: null },
      { column_name: 'difal_base_dupla', data_type: 'boolean', is_nullable: 'NO', column_default: 'false' },
    ];
    expect(cols.filter((c) => c.table_name === 'regra_base').map(({ table_name: _t, ...r }) => r)).toEqual(esperado);
    expect(cols.filter((c) => c.table_name === 'regra_tributaria').map(({ table_name: _t, ...r }) => r)).toEqual(esperado);
  });

  it('RN-FIS-06: regra_tributaria grava DIFAL em tributo icms, valida faixas (0..10000 e 0..200) e bloqueia em outros tributos', () => {
    executar(
      banco.conexao,
      insertRegra(A.id, {
        aliquota_uf_dest_bps: '2000',
        aliquota_fcp_dest_bps: '200',
        difal_base_dupla: 'true',
      }),
      COMO('macuxierp_app', A),
    );

    expect(
      consultar<{ aliquota_uf_dest_bps: number; aliquota_fcp_dest_bps: number; difal_base_dupla: boolean }>(
        banco.conexao,
        `SELECT aliquota_uf_dest_bps, aliquota_fcp_dest_bps, difal_base_dupla
           FROM fiscal.regra_tributaria
          WHERE uf_origem = 'SP' AND uf_destino = 'AM' AND cfop = '6108'`,
        COMO('macuxierp_app', A),
      ),
    ).toEqual([{ aliquota_uf_dest_bps: 2000, aliquota_fcp_dest_bps: 200, difal_base_dupla: true }]);

    // RLS: Tenant B não enxerga regra do Tenant A
    expect(
      consultar(
        banco.conexao,
        `SELECT id FROM fiscal.regra_tributaria WHERE uf_origem = 'SP' AND uf_destino = 'AM' AND cfop = '6108'`,
        COMO('macuxierp_app', B),
      ),
    ).toEqual([]);

    // Faixa inválida para aliquota_uf_dest_bps (> 10000)
    recusaDetalhada(
      banco.conexao,
      insertRegra(B.id, { uf_destino: "'RJ'", aliquota_uf_dest_bps: '10001' }),
      '23514',
      /regra_tributaria_aliquota_uf_dest_bps_0138_ck/,
      COMO('macuxierp_app', B),
    );

    // Faixa inválida para aliquota_fcp_dest_bps (> 200 = 2%)
    recusaDetalhada(
      banco.conexao,
      insertRegra(B.id, { uf_destino: "'RJ'", aliquota_fcp_dest_bps: '201' }),
      '23514',
      /regra_tributaria_aliquota_fcp_dest_bps_0138_ck/,
      COMO('macuxierp_app', B),
    );

    // Isolamento por tributo: linha dedicada de IPI não aceita colunas de DIFAL
    recusaDetalhada(
      banco.conexao,
      `INSERT INTO fiscal.regra_tributaria (
         tenant_id, tributo, uf_origem, uf_destino, cfop, cst_ipi, aliquota_ipi,
         aliquota_uf_dest_bps, fonte_tipo, fonte_referencia, versao, vigencia_inicio
       ) VALUES (
         '${B.id}', 'ipi', 'SP', 'BA', '6108', '50', 50000,
         1900, 'lei', 'LC 190/2022', '1', '2026-01-01'
       );`,
      '23514',
      /regra_tributaria_difal_so_o_tributo_0138_ck/,
      COMO('macuxierp_app', B),
    );
  });

  it('RN-FIS-06: faturamento.nota e nota_item gravam DIFAL/FCP em centavos >= 0, mantêm imutabilidade pós-autorização e grant de leitura', () => {
    // Leitura lê as 2 colunas novas da nota por coluna (sem PII)
    expect(
      consultar<{ total_difal_dest_cents: string; total_fcp_dest_cents: string }>(
        banco.conexao,
        `SELECT total_difal_dest_cents::text, total_fcp_dest_cents::text
           FROM faturamento.nota WHERE id = '${A.nota}'`,
        COMO('macuxierp_leitura', A),
      ),
    ).toEqual([{ total_difal_dest_cents: '0', total_fcp_dest_cents: '0' }]);

    expect(
      consultar<{ valor_difal_dest_cents: string; valor_fcp_dest_cents: string }>(
        banco.conexao,
        `SELECT valor_difal_dest_cents::text, valor_fcp_dest_cents::text
           FROM faturamento.nota_item WHERE nota_id = '${A.nota}'`,
        COMO('macuxierp_leitura', A),
      ),
    ).toEqual([{ valor_difal_dest_cents: '0', valor_fcp_dest_cents: '0' }]);

    // Nota autorizada não permite editar totais de DIFAL/FCP (RN-FAT-02)
    recusaDetalhada(
      banco.conexao,
      `UPDATE faturamento.nota SET total_difal_dest_cents = 1500 WHERE id = '${A.nota}';`,
      '42501',
      /RN-FAT-02: nota autorizada nunca é editada/,
      COMO('macuxierp_app', A),
    );

    // Nota rascunho aceita gravação de DIFAL/FCP >= 0 e recusa negativos
    executar(
      banco.conexao,
      `INSERT INTO faturamento.nota (
         tenant_id, filial_id, cliente_id, ambiente, serie, natureza_operacao, idempotencia_chave,
         total_difal_dest_cents, total_fcp_dest_cents
       ) VALUES (
         '${A.id}', '${A.filial}', '${A.cliente}', 'homologacao', 1, 'Venda interestadual DIFAL', 'difal-0138-ok',
         1300, 200
       );`,
      COMO('macuxierp_app', A),
    );
    const [rascunho] = consultar<{ id: string }>(
      banco.conexao,
      `SELECT id FROM faturamento.nota WHERE idempotencia_chave = 'difal-0138-ok'`,
      COMO('macuxierp_app', A),
    );
    expect(rascunho?.id).toBeTruthy();

    executar(
      banco.conexao,
      `INSERT INTO faturamento.nota_item (
         tenant_id, nota_id, n_item, produto_id, produto_retrato, cfop, quantidade,
         valor_unitario_centavos, valor_produto_centavos, valor_total_centavos,
         valor_difal_dest_cents, valor_fcp_dest_cents
       ) VALUES (
         '${A.id}', '${rascunho!.id}', 1, '${A.produto}', '{"codigo":"P1"}', '6108', 10000,
         10000, 10000, 10000, 1300, 200
       );`,
      COMO('macuxierp_app', A),
    );

    expect(
      consultar<{ valor_difal_dest_cents: string; valor_fcp_dest_cents: string }>(
        banco.conexao,
        `SELECT valor_difal_dest_cents::text, valor_fcp_dest_cents::text
           FROM faturamento.nota_item WHERE nota_id = '${rascunho!.id}'`,
        COMO('macuxierp_app', A),
      ),
    ).toEqual([{ valor_difal_dest_cents: '1300', valor_fcp_dest_cents: '200' }]);

    recusaDetalhada(
      banco.conexao,
      `UPDATE faturamento.nota SET total_difal_dest_cents = -1 WHERE id = '${rascunho!.id}';`,
      '23514',
      /nota_total_difal_dest_0138_ck/,
      COMO('macuxierp_app', A),
    );

    recusaDetalhada(
      banco.conexao,
      `UPDATE faturamento.nota_item SET valor_fcp_dest_cents = -1 WHERE nota_id = '${rascunho!.id}';`,
      '23514',
      /nota_item_valor_fcp_dest_0138_ck/,
      COMO('macuxierp_app', A),
    );
  });

  it('0138 é reexecutável sem erros e sem alterar dados existentes', () => {
    const sql = readFileSync(MIGRACAO, 'utf8');
    expect(() => rodarScript(banco.conexao, sql, { transacao: true })).not.toThrow();
  });
});
