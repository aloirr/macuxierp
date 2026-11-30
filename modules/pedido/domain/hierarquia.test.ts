import { describe, expect, it } from 'vitest';
import { regravarRetratoHierarquia } from './hierarquia';

describe('retrato da hierarquia no pedido (RN-CAD-22)', () => {
  it('RN-CAD-22: grava o trio na criação no BKO e no recebimento do FDV', () => {
    expect(regravarRetratoHierarquia({ momento: 'criacao' })).toBe(true);
    expect(regravarRetratoHierarquia({ momento: 'recebimento_fdv' })).toBe(true);
  });
  it('RN-CAD-22: regrava na troca de vendedor (o status quem decide é podeEditarPedido)', () => {
    expect(regravarRetratoHierarquia({ momento: 'troca_vendedor', vendedor_anterior: 'a', vendedor_novo: 'b' })).toBe(true);
  });
  it('RN-CAD-22: sem troca de vendedor, o retrato fica como está', () => {
    expect(regravarRetratoHierarquia({ momento: 'troca_vendedor', vendedor_anterior: 'a', vendedor_novo: 'a' })).toBe(false);
    expect(regravarRetratoHierarquia({ momento: 'troca_vendedor', vendedor_anterior: null, vendedor_novo: null })).toBe(false);
  });
});
