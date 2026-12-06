/**
 * Migração 0134 (Fase 3 — T-0227 SUFRAMA e T-0228 Reforma Tributária IBS/CBS ZFM/Monofásica/Diferimento):
 * - cadastros.cliente: inscricao_suframa (8–9 dígitos), suframa_ativo, suframa_validado_em;
 * - faturamento.nota: v_icms_deson_centavos, mot_des_icms, pin_suframa, suframa_status, suframa_validado_em,
 *   rastreamento PIN-e liberado pós-autorização preservando imutabilidade fiscal (RN-FAT-02) e grant de leitura;
 * - fiscal.regra_tributaria e fiscal.regra_base: paridade 100% nas colunas SUFRAMA e IBS/CBS (bps 0..10000, ad rem escala 4);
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
import { fixtureFaturamento, fixtureModulos, fixturePlataforma, novoTenant, type Tenant } from './fixture.ts';

const MIGRACAO = fileURLToPath(new URL('../migrations/0134_fase3_suframa_e_reforma_ibs_cbs.sql', import.meta.url));
const A = novoTenant('fase3-0134-a');
const B = novoTenant('fase3-0134-b');
const COMO = (papel: string, t: Tenant | null) => ({ papel, tenant: t?.id ?? null });

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — Fase 3 SUFRAMA e Reforma IBS/CBS (0134)', () => {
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

  it('T-0227: cadastros.cliente grava inscricao_suframa (8–9 dígitos), exige ISUF se ativo e isola por RLS', () => {
    executar(
      banco.conexao,
      `UPDATE cadastros.cliente
          SET inscricao_suframa = '200123456', suframa_ativo = true, suframa_validado_em = '2026-12-06T04:00:00Z'
        WHERE id = '${A.cliente}';`,
      COMO('macuxierp_app', A),
    );

    expect(
      consultar<{ inscricao_suframa: string | null; suframa_ativo: boolean }>(
        banco.conexao,
        `SELECT inscricao_suframa, suframa_ativo FROM cadastros.cliente WHERE id = '${A.cliente}'`,
        COMO('macuxierp_app', A),
      ),
    ).toEqual([{ inscricao_suframa: '200123456', suframa_ativo: true }]);

    // Tenant B não vê cliente do Tenant A
    expect(
      consultar(banco.conexao, `SELECT id FROM cadastros.cliente WHERE id = '${A.cliente}'`, COMO('macuxierp_app', B)),
    ).toEqual([]);

    // Recusa ISUF fora do formato 8–9 dígitos
    recusaDetalhada(
      banco.conexao,
      `UPDATE cadastros.cliente SET inscricao_suframa = '1234567' WHERE id = '${B.cliente}';`,
      '23514',
      /cliente_inscricao_suframa_0134_ck/,
      COMO('macuxierp_app', B),
    );

    // Recusa suframa_ativo = true sem inscricao_suframa
    recusaDetalhada(
      banco.conexao,
      `UPDATE cadastros.cliente SET suframa_ativo = true WHERE id = '${B.cliente}';`,
      '23514',
      /cliente_suframa_ativo_exige_isuf_0134_ck/,
      COMO('macuxierp_app', B),
    );
  });

  it('T-0227: faturamento.nota permite rastrear PIN-e após autorizada, mas mantém v_icms_deson_centavos e mot_des_icms imutáveis', () => {
    // Nota A já nasce autorizada na fixtureFaturamento
    executar(
      banco.conexao,
      `UPDATE faturamento.nota
          SET pin_suframa = '123456789', suframa_status = 'vistoriado', suframa_validado_em = '2026-12-06T04:05:00Z'
        WHERE id = '${A.nota}';`,
      COMO('macuxierp_app', A),
    );

    // Leitura lê as 5 colunas novas por coluna (sem PII)
    expect(
      consultar<{ v_icms_deson_centavos: string; mot_des_icms: string | null; pin_suframa: string | null; suframa_status: string | null }>(
        banco.conexao,
        `SELECT v_icms_deson_centavos::text, mot_des_icms, pin_suframa, suframa_status
           FROM faturamento.nota WHERE id = '${A.nota}'`,
        COMO('macuxierp_leitura', A),
      ),
    ).toEqual([{ v_icms_deson_centavos: '0', mot_des_icms: null, pin_suframa: '123456789', suframa_status: 'vistoriado' }]);

    // Campos fiscais da desoneração continuam imutáveis em nota autorizada (RN-FAT-02)
    recusaDetalhada(
      banco.conexao,
      `UPDATE faturamento.nota SET v_icms_deson_centavos = 700, mot_des_icms = '7' WHERE id = '${A.nota}';`,
      '42501',
      /RN-FAT-02: nota autorizada nunca é editada/,
      COMO('macuxierp_app', A),
    );

    // Recusa PIN fora de 9 dígitos
    recusaDetalhada(
      banco.conexao,
      `UPDATE faturamento.nota SET pin_suframa = '12345' WHERE id = '${A.nota}';`,
      '23514',
      /nota_pin_suframa_0134_ck/,
      COMO('macuxierp_app', A),
    );

    // Recusa status inválido
    recusaDetalhada(
      banco.conexao,
      `UPDATE faturamento.nota SET suframa_status = 'desconhecido' WHERE id = '${A.nota}';`,
      '23514',
      /nota_suframa_status_0134_ck/,
      COMO('macuxierp_app', A),
    );

    // Em nota rascunho, v_icms_deson_centavos > 0 exige mot_des_icms
    recusaDetalhada(
      banco.conexao,
      `INSERT INTO faturamento.nota (tenant_id, filial_id, cliente_id, ambiente, serie, status, natureza_operacao,
         produtos_centavos, total_nota_centavos, v_icms_deson_centavos, idempotencia_chave)
       VALUES ('${A.id}', '${A.filial}', '${A.cliente}', 'homologacao', 1, 'rascunho', 'Venda ZFM', 10000, 9300, 700, 'idem-deson-sem-mot');`,
      '23514',
      /nota_deson_motivo_coerente_0134_ck/,
      COMO('macuxierp_app', A),
    );
  });

  it('T-0228: fiscal.regra_tributaria aceita crédito presumido ZFM, diferimento (bps) e monofásica (ad rem escala 4) com CHECKs e paridade regra_base', () => {
    // Regra IBS/CBS com crédito presumido ZFM e diferimento
    executar(
      banco.conexao,
      `INSERT INTO fiscal.regra_tributaria (
         tenant_id, tributo, uf_origem, uf_destino, cst_ibs_cbs, c_class_trib,
         p_ibs_uf, p_ibs_mun, p_cbs, c_cred_pres, p_cred_pres_ibs_bp, p_cred_pres_cbs_bp,
         p_dif_ibs_bp, p_dif_cbs_bp, versao_nt_rtc, fonte_tipo, fonte_referencia, versao, vigencia_inicio
       ) VALUES (
         '${A.id}', 'ibs_cbs', 'SP', 'AM', '510', '510001',
         90000, 60000, 88000, '01', 7500, 10000,
         5000, 3333, 'NT 2025.002-RTC v1.60', 'NT', 'NT 2025.002-RTC', '1.60', '2026-01-01'
       );`,
      COMO('macuxierp_app', A),
    );

    // Regra IBS/CBS monofásica (CST 620, ad rem escala 4)
    executar(
      banco.conexao,
      `INSERT INTO fiscal.regra_tributaria (
         tenant_id, tributo, ncm_prefixo, cst_ibs_cbs, c_class_trib,
         ad_rem_ibs_escala4, ad_rem_cbs_escala4, versao_nt_rtc, fonte_tipo, fonte_referencia, versao, vigencia_inicio
       ) VALUES (
         '${A.id}', 'ibs_cbs', '27101259', '620', '620001',
         12500, 7500, 'NT 2025.002-RTC v1.60', 'lei', 'LC 214/2025', '1.0', '2026-01-01'
       );`,
      COMO('macuxierp_app', A),
    );

    // Recusa bps > 10000
    recusaDetalhada(
      banco.conexao,
      `INSERT INTO fiscal.regra_tributaria (
         tenant_id, tributo, uf_destino, cst_ibs_cbs, c_class_trib, p_dif_ibs_bp,
         fonte_tipo, fonte_referencia, versao, vigencia_inicio
       ) VALUES (
         '${A.id}', 'ibs_cbs', 'RR', '510', '510001', 10001,
         'NT', 'NT 2025.002-RTC', '1.60', '2026-01-01'
       );`,
      '23514',
      /regra_tributaria_p_dif_ibs_0134_ck/,
      COMO('macuxierp_app', A),
    );

    // Recusa coluna IBS/CBS em linha dedicada de IPI (isolamento por tributo)
    recusaDetalhada(
      banco.conexao,
      `INSERT INTO fiscal.regra_tributaria (
         tenant_id, tributo, uf_destino, cst_ipi, p_dif_ibs_bp,
         fonte_tipo, fonte_referencia, versao, vigencia_inicio
       ) VALUES (
         '${A.id}', 'ipi', 'AM', '52', 5000,
         'lei', 'RIPI Art. 81', '1.0', '2026-01-01'
       );`,
      '23514',
      /regra_tributaria_fase3_so_o_tributo_0134_ck/,
      COMO('macuxierp_app', A),
    );

    // Paridade 100% entre fiscal.regra_tributaria e fiscal.regra_base
    const diferencas = consultar<{ coluna: string }>(
      banco.conexao,
      `SELECT t.column_name AS coluna FROM information_schema.columns t
       LEFT JOIN information_schema.columns b ON b.table_schema = 'fiscal' AND b.table_name = 'regra_base'
         AND b.column_name = t.column_name
       WHERE t.table_schema = 'fiscal' AND t.table_name = 'regra_tributaria'
         AND t.column_name NOT IN ('tenant_id', 'regra_base_id')
         AND (b.column_name IS NULL OR b.data_type <> t.data_type OR b.is_nullable <> t.is_nullable
              OR coalesce(b.column_default, '') <> coalesce(t.column_default, ''))
       ORDER BY 1`,
    );
    expect(diferencas).toEqual([]);
  });

  it('0134 é reexecutável e não introduz colunas float/double precision/numeric', () => {
    rodarScript(banco.conexao, `BEGIN;\n${readFileSync(MIGRACAO, 'utf8')}\nCOMMIT;`);
    const proibidas = consultar<{ coluna: string; tipo: string }>(
      banco.conexao,
      `SELECT table_schema || '.' || table_name || '.' || column_name AS coluna, data_type AS tipo
         FROM information_schema.columns
        WHERE (table_schema, table_name) IN (
                ('cadastros', 'cliente'),
                ('faturamento', 'nota'),
                ('fiscal', 'regra_tributaria'),
                ('fiscal', 'regra_base')
              )
          AND column_name IN (
                'inscricao_suframa', 'suframa_ativo', 'suframa_validado_em',
                'v_icms_deson_centavos', 'mot_des_icms', 'pin_suframa', 'suframa_status',
                'suframa_desoneracao', 'ind_deduz_deson', 'c_cred_pres',
                'p_cred_pres_ibs_bp', 'p_cred_pres_cbs_bp', 'cred_pres_cond_sus',
                'p_dif_ibs_bp', 'p_dif_cbs_bp', 'ad_rem_ibs_escala4', 'ad_rem_cbs_escala4'
              )
          AND data_type IN ('real', 'double precision', 'numeric', 'money')`,
    );
    expect(proibidas).toEqual([]);
  });
});
