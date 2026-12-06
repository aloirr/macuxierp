import { describe, expect, it } from 'vitest';
import { calcularGatilhoFreteCifPedido, simularImpostosPedido } from './simulacao-impostos';

describe('RN-PED-12 — simulação pura de impostos por fora (ICMS-ST, IPI, SUFRAMA · T-0224)', () => {
  it('test_RN_PED_12_calcula_st_ipi_suframa_em_centavos_com_arredondamento_nfe', () => {
    // 10 UN × R$ 100,00 = R$ 1.000,00 (100_000 cents)
    // IPI 3,00% (300 bp) = R$ 30,00 (3_000 cents)
    // ICMS próprio 12,00% (1200 bp) = R$ 120,00 (12_000 cents)
    // MVA 40,00% (4000 bp) sobre (1000 + 30) = R$ 1.442,00 (144_200 cents)
    // ICMS-ST interno 20,00% (2000 bp) = R$ 288,40 - R$ 120,00 = R$ 168,40 (16_840 cents)
    // Desconto SUFRAMA 7,00% (700 bp) sobre R$ 1.000,00 = R$ 70,00 (7_000 cents)
    // Total com impostos = 100_000 + 16_840 + 3_000 - 7_000 = 112_840 cents (R$ 1.128,40)
    const r = simularImpostosPedido({
      uf_destino: 'AM',
      suframa_ativo: true,
      itens: [
        {
          sequencia: 1,
          codigo: 'PAST-4410',
          quantidade_escala4: 100_000,
          valor_unitario_cents: 10_000,
          desconto_cents: 0,
          mva_bp: 4000,
          aliquota_icms_proprio_bp: 1200,
          aliquota_icms_st_bp: 2000,
          aliquota_ipi_bp: 300,
          desconto_suframa_bp: 700,
        },
      ],
    });
    expect(r).toEqual({
      subtotal_cents: 100_000,
      icms_st_cents: 16_840,
      ipi_cents: 3_000,
      desconto_suframa_cents: 7_000,
      total_com_impostos_cents: 112_840,
      itens: [
        {
          sequencia: 1,
          produto_id: null,
          codigo: 'PAST-4410',
          subtotal_cents: 100_000,
          icms_st_cents: 16_840,
          ipi_cents: 3_000,
          desconto_suframa_cents: 7_000,
          total_com_impostos_cents: 112_840,
        },
      ],
    });
  });

  it('test_RN_PED_12_suframa_inativo_zera_desconto_suframa_e_soma_multiplos_itens', () => {
    const r = simularImpostosPedido({
      suframa_ativo: false,
      itens: [
        {
          quantidade: 2,
          valor_unitario_cents: 11_850,
          desconto_cents: 700,
          mva_bp: 0,
          aliquota_icms_proprio_bp: 0,
          aliquota_icms_st_bp: 0,
          aliquota_ipi_bp: 500, // 5% sobre 23_000 = 1_150
          desconto_suframa_bp: 700,
        },
        {
          quantidade_escala4: 15_000, // 1,5 UN × 10_000 = 15_000 cents
          valor_unitario_cents: 10_000,
          desconto_cents: 0,
          mva_bp: 0,
          aliquota_icms_proprio_bp: 0,
          aliquota_icms_st_bp: 0,
          aliquota_ipi_bp: 0,
          desconto_suframa_bp: 700,
        },
      ],
    });
    expect(r.subtotal_cents).toBe(38_000);
    expect(r.ipi_cents).toBe(1_150);
    expect(r.icms_st_cents).toBe(0);
    expect(r.desconto_suframa_cents).toBe(0);
    expect(r.total_com_impostos_cents).toBe(39_150);
    expect(r.itens.map((i) => i.sequencia)).toEqual([1, 2]);
  });

  it('test_RN_PED_12_arredondamento_meio_para_cima_nfe', () => {
    // 1 UN × R$ 1,01 (101 cents), IPI 5,00% (500 bp) -> 101 * 500 / 10000 = 5,05 -> 5 cents
    // 1 UN × R$ 1,10 (110 cents), IPI 5,00% -> 5,50 -> half-up = 6 cents
    const r = simularImpostosPedido({
      suframa_ativo: false,
      itens: [
        {
          quantidade_escala4: 10_000,
          valor_unitario_cents: 110,
          desconto_cents: 0,
          mva_bp: 0,
          aliquota_icms_proprio_bp: 0,
          aliquota_icms_st_bp: 0,
          aliquota_ipi_bp: 500,
          desconto_suframa_bp: 0,
        },
      ],
    });
    expect(r.ipi_cents).toBe(6);
    expect(r.total_com_impostos_cents).toBe(116);
  });
});

describe('RN-PED-13 — gatilho de Frete CIF grátis no pedido (T-0225)', () => {
  it('test_RN_PED_13_calcula_progresso_faltante_e_atingido_em_centavos_e_bps', () => {
    expect(calcularGatilhoFreteCifPedido({ minimo_cif_cents: 250_000, valor_pedido_cents: 232_000 })).toEqual({
      minimo_cif_cents: 250_000,
      valor_pedido_cents: 232_000,
      atingido: false,
      faltam_cents: 18_000,
      percentual_bps: 9280,
    });
    expect(calcularGatilhoFreteCifPedido({ minimo_cif_cents: 250_000, valor_pedido_cents: 387_200 })).toEqual({
      minimo_cif_cents: 250_000,
      valor_pedido_cents: 387_200,
      atingido: true,
      faltam_cents: 0,
      percentual_bps: 10_000,
    });
    expect(calcularGatilhoFreteCifPedido({ minimo_cif_cents: 0, valor_pedido_cents: 100_000 })).toEqual({
      minimo_cif_cents: 0,
      valor_pedido_cents: 100_000,
      atingido: false,
      faltam_cents: 0,
      percentual_bps: 0,
    });
  });
});
