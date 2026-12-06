/**
 * Testes de DIFAL — RN-FIS-06 (T-0128; EC 87/2015, LC 190/2022, ADI 5464).
 */
import { describe, expect, it } from 'vitest';
import { CalculoEntrada as EntradaSchema } from '../contracts';
import { aliquotaInterestadualDifalBps, calcularDifal, PARTILHA_DESTINO_BPS } from './difal';
import { calcularDocumento } from './documento';
import { item, regra } from './fixtures';

const baseDocumento = (extra: Record<string, unknown> = {}) =>
  EntradaSchema.parse({
    emitente: { uf: 'SP', crt: 3, regime_pis_cofins: 'cumulativo' },
    destinatario: { uf: 'AM', tipo_contribuinte: 'nao_contribuinte', consumidor_final: true, tipo_pessoa: 'PF' },
    operacao: { finalidade: 'normal', data_emissao: '2026-12-06' },
    itens: [item({ id: 'i1', cfop: '6108', valor_unitario_centavos: 100_000, valor_bruto_centavos: 100_000 })],
    regras: [
      regra({
        aliquota_icms: 70_000,
        aliquota_uf_dest_bps: 2000,
        aliquota_fcp_dest_bps: 200,
      }),
    ],
    ...extra,
  });

describe('RN-FIS-06: DIFAL — função pura calcularDifal (T-0128)', () => {
  it('test_RN_FIS_06_interestadual_nao_contribuinte_regime_normal_sem_fcp', () => {
    // SP → AM: pICMSInter = 7% (700 bps), pICMSUFDest = 20% (2000 bps), FCP = 0%.
    // Base R$ 1.000,00 (100000 cents): diferencial = 13% → vICMSUFDest = R$ 130,00 (13000 cents), vICMSUFRemet = 0.
    const r = calcularDifal({
      ufOrigem: 'SP',
      ufDestino: 'AM',
      indIEDest: 9,
      consumidorFinal: true,
      crt: 3,
      baseCalculoCents: 100_000,
      pICMSUFDestBps: 2000,
    });
    expect(r).toEqual({
      aplicavel: true,
      baseDupla: false,
      vBCUFDest: 100_000,
      vBCFCPUFDest: 0,
      pFCPUFDestBps: 0,
      pICMSUFDestBps: 2000,
      pICMSInterBps: 700,
      pICMSInterPartBps: PARTILHA_DESTINO_BPS,
      vFCPUFDest: 0,
      vICMSUFDest: 13_000,
      vICMSUFRemet: 0,
    });
  });

  it('test_RN_FIS_06_interestadual_nao_contribuinte_regime_normal_com_fcp', () => {
    // AM → BA: pICMSInter = 12% (1200 bps), pICMSUFDest = 19% (1900 bps), FCP = 2% (200 bps).
    // Base R$ 99,90 (9990 cents): vFCPUFDest = 9990 × 2% = 199,8 → 200 cents (R$ 2,00);
    // vICMSUFDest = 9990 × 7% = 699,3 → 699 cents (R$ 6,99); vICMSUFRemet = 0.
    const r = calcularDifal({
      ufOrigem: 'AM',
      ufDestino: 'BA',
      indIEDest: 9,
      consumidorFinal: true,
      crt: 3,
      baseCalculoCents: 9_990,
      pICMSUFDestBps: 1900,
      pFCPUFDestBps: 200,
    });
    expect(r).toMatchObject({
      aplicavel: true,
      baseDupla: false,
      vBCUFDest: 9_990,
      vBCFCPUFDest: 9_990,
      pFCPUFDestBps: 200,
      pICMSUFDestBps: 1900,
      pICMSInterBps: 1200,
      pICMSInterPartBps: 10_000,
      vFCPUFDest: 200,
      vICMSUFDest: 699,
      vICMSUFRemet: 0,
    });
  });

  it('test_RN_FIS_06_aliquota_interestadual_4_importado_7_sul_sudeste_12_demais', () => {
    // 4% importado (origens 1, 2, 3, 8 — Resolução Senado 13/2012)
    for (const orig of ['1', '2', '3', '8']) {
      expect(aliquotaInterestadualDifalBps('AM', 'SP', orig)).toBe(400);
      expect(aliquotaInterestadualDifalBps('SP', 'AM', orig)).toBe(400);
    }
    // 7%: Sul/Sudeste exceto ES → N/NE/CO/ES
    expect(aliquotaInterestadualDifalBps('SP', 'AM', '0')).toBe(700);
    expect(aliquotaInterestadualDifalBps('RS', 'ES', '0')).toBe(700);
    expect(aliquotaInterestadualDifalBps('MG', 'BA', '0')).toBe(700);
    // 12%: demais (Sul/Sudeste → Sul/Sudeste exceto ES; ES → qualquer UF; N/NE/CO → qualquer UF)
    expect(aliquotaInterestadualDifalBps('SP', 'RJ', '0')).toBe(1200);
    expect(aliquotaInterestadualDifalBps('ES', 'AM', '0')).toBe(1200);
    expect(aliquotaInterestadualDifalBps('AM', 'SP', '0')).toBe(1200);
    expect(aliquotaInterestadualDifalBps('BA', 'PE', '0')).toBe(1200);

    // Cálculo com mercadoria importada (4%): base R$ 1.000,00, destino 18% → diferencial 14% = R$ 140,00.
    const rImp = calcularDifal({
      ufOrigem: 'SP',
      ufDestino: 'RJ',
      indIEDest: 9,
      consumidorFinal: true,
      crt: 3,
      origemMercadoria: '1',
      baseCalculoCents: 100_000,
      pICMSUFDestBps: 1800,
    });
    expect(rImp.pICMSInterBps).toBe(400);
    expect(rImp.vICMSUFDest).toBe(14_000);
  });

  it('test_RN_FIS_06_base_dupla_por_dentro', () => {
    // SP → AM: pICMSInter = 7% (700 bps), pICMSUFDest = 20% (2000 bps), FCP = 0%, base = R$ 1.000,00 (100000).
    // vICMSOrigem = 7000; baseLiquida = 93000; vBCUFDest = 93000 / 0,80 = 116250 (R$ 1.162,50).
    // icmsDestinoCheio = 116250 × 20% = 23250; vICMSUFDest = 23250 − 7000 = 16250 (R$ 162,50).
    const r = calcularDifal({
      ufOrigem: 'SP',
      ufDestino: 'AM',
      indIEDest: 9,
      consumidorFinal: true,
      crt: 3,
      baseCalculoCents: 100_000,
      pICMSUFDestBps: 2000,
      baseDupla: true,
    });
    expect(r).toMatchObject({
      aplicavel: true,
      baseDupla: true,
      vBCUFDest: 116_250,
      vICMSUFDest: 16_250,
      vFCPUFDest: 0,
      vICMSUFRemet: 0,
    });
  });

  it('test_RN_FIS_06_operacao_interna_nao_aplicavel', () => {
    const r = calcularDifal({
      ufOrigem: 'AM',
      ufDestino: 'AM',
      indIEDest: 9,
      consumidorFinal: true,
      crt: 3,
      baseCalculoCents: 100_000,
      pICMSUFDestBps: 2000,
      pFCPUFDestBps: 200,
    });
    expect(r.aplicavel).toBe(false);
    expect(r.motivo).toBe('operacao_interna');
    expect(r.vICMSUFDest).toBe(0);
    expect(r.vFCPUFDest).toBe(0);
    expect(r.vICMSUFRemet).toBe(0);
  });

  it('test_RN_FIS_06_contribuinte_ou_nao_consumidor_final_nao_aplicavel', () => {
    const contrib = calcularDifal({
      ufOrigem: 'SP',
      ufDestino: 'AM',
      indIEDest: 1,
      consumidorFinal: true,
      crt: 3,
      baseCalculoCents: 100_000,
      pICMSUFDestBps: 2000,
    });
    expect(contrib.aplicavel).toBe(false);
    expect(contrib.motivo).toBe('destinatario_nao_elegivel');
    expect(contrib.vICMSUFDest).toBe(0);

    const revenda = calcularDifal({
      ufOrigem: 'SP',
      ufDestino: 'AM',
      indIEDest: 9,
      consumidorFinal: false,
      crt: 3,
      baseCalculoCents: 100_000,
      pICMSUFDestBps: 2000,
    });
    expect(revenda.aplicavel).toBe(false);
    expect(revenda.motivo).toBe('destinatario_nao_elegivel');
    expect(revenda.vICMSUFDest).toBe(0);
  });

  it('test_RN_FIS_06_simples_nacional_e_mei_adi_5464_nao_aplicavel', () => {
    for (const crt of [1, 4] as const) {
      const r = calcularDifal({
        ufOrigem: 'SP',
        ufDestino: 'AM',
        indIEDest: 9,
        consumidorFinal: true,
        crt,
        baseCalculoCents: 100_000,
        pICMSUFDestBps: 2000,
        pFCPUFDestBps: 200,
      });
      expect(r.aplicavel).toBe(false);
      expect(r.motivo).toBe('simples_nacional_adi_5464');
      expect(r.vICMSUFDest).toBe(0);
      expect(r.vFCPUFDest).toBe(0);
    }

    // CRT 2 (Simples com excesso de sublimite → ICMS no Regime Normal) calcula DIFAL normalmente.
    const crt2 = calcularDifal({
      ufOrigem: 'SP',
      ufDestino: 'AM',
      indIEDest: 9,
      consumidorFinal: true,
      crt: 2,
      baseCalculoCents: 100_000,
      pICMSUFDestBps: 2000,
    });
    expect(crt2.aplicavel).toBe(true);
    expect(crt2.vICMSUFDest).toBe(13_000);
  });

  it('test_RN_FIS_06_aliquota_destino_menor_ou_igual_interestadual_zera_difal', () => {
    // pICMSUFDest (12%) <= pICMSInter (12%) → vICMSUFDest = 0; FCP continua calculado se houver.
    const igual = calcularDifal({
      ufOrigem: 'AM',
      ufDestino: 'SP',
      indIEDest: 9,
      consumidorFinal: true,
      crt: 3,
      baseCalculoCents: 100_000,
      pICMSUFDestBps: 1200,
    });
    expect(igual.aplicavel).toBe(true);
    expect(igual.vICMSUFDest).toBe(0);
    expect(igual.vICMSUFRemet).toBe(0);

    const menor = calcularDifal({
      ufOrigem: 'AM',
      ufDestino: 'SP',
      indIEDest: 9,
      consumidorFinal: true,
      crt: 3,
      baseCalculoCents: 100_000,
      pICMSUFDestBps: 1000,
      pFCPUFDestBps: 200,
    });
    expect(menor.aplicavel).toBe(true);
    expect(menor.vICMSUFDest).toBe(0);
    expect(menor.vFCPUFDest).toBe(2_000);
  });

  it('test_RN_FIS_06_arredondamento_meio_para_cima_centavos', () => {
    // Base 5 cents × 10% (1700 - 700 = 1000 bps) = 0,5 cent → meio para cima = 1 cent.
    const r = calcularDifal({
      ufOrigem: 'SP',
      ufDestino: 'AM',
      indIEDest: 9,
      consumidorFinal: true,
      crt: 3,
      baseCalculoCents: 5,
      pICMSUFDestBps: 1700,
    });
    expect(r.vICMSUFDest).toBe(1);
  });
});

describe('RN-FIS-06: DIFAL integrado em calcularDocumento (T-0128)', () => {
  it('test_RN_FIS_06_documento_soma_totais_multiplos_itens', () => {
    const r = calcularDocumento(
      baseDocumento({
        itens: [
          item({ id: 'a', cfop: '6108', valor_unitario_centavos: 100_000, valor_bruto_centavos: 100_000 }),
          item({ id: 'b', cfop: '6108', valor_unitario_centavos: 50_000, valor_bruto_centavos: 50_000 }),
        ],
      }),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;

    // Item a: base 100000 → DIFAL 13% = 13000, FCP 2% = 2000
    // Item b: base 50000  → DIFAL 13% = 6500,  FCP 2% = 1000
    expect(r.valor.itens[0]?.difal).toEqual({
      v_bc_uf_dest: 100_000,
      v_bc_fcp_uf_dest: 100_000,
      p_fcp_uf_dest: 20_000,
      p_icms_uf_dest: 200_000,
      p_icms_inter: 70_000,
      p_icms_inter_part: 1_000_000,
      v_fcp_uf_dest: 2_000,
      v_icms_uf_dest: 13_000,
      v_icms_uf_remet: 0,
    });
    expect(r.valor.totais.totalIcmsUfDestCents).toBe(19_500);
    expect(r.valor.totais.totalFcpUfDestCents).toBe(3_000);
    expect(r.valor.totais.totalIcmsUfRemetCents).toBe(0);
    // vNF não altera com DIFAL (segue Manual NF-e)
    expect(r.valor.totais.v_nf).toBe(150_000);
  });

  it('test_RN_FIS_06_documento_simples_nacional_interestadual_nao_gera_difal_adi_5464', () => {
    const r = calcularDocumento(
      baseDocumento({
        emitente: { uf: 'SP', crt: 1 },
        regras: [regra({ codigo: '102', aliquota_icms: null, cst_pis: null, aliquota_pis: null, cst_cofins: null, aliquota_cofins: null })],
      }),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.valor.itens[0]?.difal).toBeUndefined();
    expect(r.valor.totais.totalIcmsUfDestCents).toBeUndefined();
    expect(r.valor.totais.totalFcpUfDestCents).toBeUndefined();
    expect(r.valor.totais.totalIcmsUfRemetCents).toBeUndefined();
  });
});
