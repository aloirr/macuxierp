import { describe, expect, it } from 'vitest';
import { escopoDePedidos, regravarRetratoHierarquia } from './hierarquia';

describe('retrato da hierarquia no pedido (RN-CAD-22)', () => {
  it('RN-CAD-22: grava o trio na criação no BKO e no recebimento do FDV', () => {
    expect(regravarRetratoHierarquia({ momento: 'criacao' })).toBe(true);
    expect(regravarRetratoHierarquia({ momento: 'recebimento_fdv' })).toBe(true);
  });
  it('RN-CAD-22: regrava na troca de vendedor só antes da aprovação', () => {
    for (const status of ['recebido', 'em_analise'] as const) {
      expect(regravarRetratoHierarquia({ momento: 'troca_vendedor', status, vendedor_anterior: 'a', vendedor_novo: 'b' }), status).toBe(true);
    }
  });
  it('RN-CAD-22: nunca regrava depois da aprovação, mesmo trocando o vendedor', () => {
    for (const status of ['aprovado', 'recusado', 'faturado_parcial', 'faturado', 'cancelado'] as const) {
      expect(regravarRetratoHierarquia({ momento: 'troca_vendedor', status, vendedor_anterior: 'a', vendedor_novo: 'b' }), status).toBe(false);
    }
  });
  it('RN-CAD-22: sem troca de vendedor, o retrato fica como está', () => {
    expect(regravarRetratoHierarquia({ momento: 'troca_vendedor', status: 'em_analise', vendedor_anterior: 'a', vendedor_novo: 'a' })).toBe(false);
    expect(regravarRetratoHierarquia({ momento: 'troca_vendedor', status: 'em_analise', vendedor_anterior: null, vendedor_novo: null })).toBe(false);
  });
});

describe('escopo de leitura dos pedidos (RN-CORE-47)', () => {
  it('RN-CORE-47: vendedor vê a carteira; gerente e supervisor, a equipe; os demais, tudo', () => {
    expect(escopoDePedidos('vendedor')).toBe('carteira');
    expect(escopoDePedidos('gerente')).toBe('equipe');
    expect(escopoDePedidos('supervisor')).toBe('equipe');
    for (const p of ['administrador', 'administrativo', 'faturista', 'fiscal', 'leitura', 'analista_implantacao']) expect(escopoDePedidos(p), p).toBe('tudo');
  });
});
