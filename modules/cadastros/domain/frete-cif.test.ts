import { describe, expect, it } from 'vitest';
import { calcularGatilhoFreteCif, validarRegrasComerciaisFilial } from './frete-cif';

describe('RN-CAD-25 — gatilho de Frete CIF grátis e regras comerciais da filial (T-0225)', () => {
  it('test_RN_CAD_25_faltando_para_atingir_cif: calcula faltam_cents e percentual_bps exatos', () => {
    // Exemplo da simulação aprovada: pedido R$ 2.320,00 vs mínimo CIF R$ 2.500,00 → faltam R$ 180,00 (92,80%)
    expect(calcularGatilhoFreteCif({ minimo_cif_cents: 250_000, valor_pedido_cents: 232_000 })).toEqual({
      minimo_cif_cents: 250_000,
      valor_pedido_cents: 232_000,
      atingido: false,
      faltam_cents: 18_000,
      percentual_bps: 9280,
    });
  });

  it('test_RN_CAD_25_atingido_no_limite_e_acima: marca atingido=true, faltam=0 e teto 10000 bps', () => {
    expect(calcularGatilhoFreteCif({ minimo_cif_cents: 250_000, valor_pedido_cents: 250_000 })).toEqual({
      minimo_cif_cents: 250_000,
      valor_pedido_cents: 250_000,
      atingido: true,
      faltam_cents: 0,
      percentual_bps: 10_000,
    });
    expect(calcularGatilhoFreteCif({ minimo_cif_cents: 250_000, valor_pedido_cents: 387_200 })).toEqual({
      minimo_cif_cents: 250_000,
      valor_pedido_cents: 387_200,
      atingido: true,
      faltam_cents: 0,
      percentual_bps: 10_000,
    });
  });

  it('test_RN_CAD_25_sem_gatilho_configurado: minimo_cif_cents=0 retorna atingido=false e faltam=0', () => {
    expect(calcularGatilhoFreteCif({ minimo_cif_cents: 0, valor_pedido_cents: 100_000 })).toEqual({
      minimo_cif_cents: 0,
      valor_pedido_cents: 100_000,
      atingido: false,
      faltam_cents: 0,
      percentual_bps: 0,
    });
  });

  it('test_RN_CAD_25_recusa_valores_negativos_ou_fracionarios', () => {
    expect(() => calcularGatilhoFreteCif({ minimo_cif_cents: -1, valor_pedido_cents: 0 })).toThrow(RangeError);
    expect(() => calcularGatilhoFreteCif({ minimo_cif_cents: 100, valor_pedido_cents: -10 })).toThrow(RangeError);
    expect(() => calcularGatilhoFreteCif({ minimo_cif_cents: 10.5, valor_pedido_cents: 100 })).toThrow(RangeError);
  });

  it('test_RN_CAD_25_valida_regras_comerciais_da_filial', () => {
    expect(
      validarRegrasComerciaisFilial({
        minimo_cif_cents: 250_000,
        minimo_faturamento_cents: 50_000,
        modalidade_frete_padrao: 'cif',
      }),
    ).toEqual([]);
    const violacoes = validarRegrasComerciaisFilial({
      minimo_cif_cents: -1,
      minimo_faturamento_cents: 12.5,
      modalidade_frete_padrao: 'aereo',
    });
    expect(violacoes.map((x) => x.campo)).toEqual([
      'minimo_cif_cents',
      'minimo_faturamento_cents',
      'modalidade_frete_padrao',
    ]);
    expect(violacoes.every((x) => x.rn === 'RN-CAD-25')).toBe(true);
  });
});
