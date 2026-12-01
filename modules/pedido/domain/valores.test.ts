import { describe, expect, it } from 'vitest';
import { calcularAjustePedido } from './ajuste';
import { descontoLiquidoItem, totalItem, valorItem, verificarItens } from './valores';

describe('valor do item', () => {
  it('RN-CORE-03: valor = qtd4 × preço / 10⁴ com meio para cima', () => {
    expect(valorItem(20_000, 1050)).toBe(2100); // 2 un
    expect(valorItem(5_000, 1001)).toBe(501); // 0,5 × 10,01 = 5,005 → 5,01
    expect(valorItem(5_000, 1000)).toBe(500);
    expect(valorItem(1, 1)).toBe(0); // 0,0001 un
    expect(valorItem(5_000, 1)).toBe(1); // 0,5 centavo → 1
  });
  it('RN-CORE-03: não estoura com valores grandes (BigInt)', () => {
    expect(valorItem(9_000_000_000_000, 9_000_000)).toBe(8_100_000_000_000_000);
  });
  it('RN-PED-03: total do item = valor − desconto, nunca negativo', () => {
    expect(totalItem(10_000, 1000, 100, 0)).toBe(900);
    expect(() => totalItem(10_000, 1000, 1001, 0)).toThrow();
    expect(verificarItens([{ sequencia: 2, quantidade: 10_000, preco_unitario_centavos: 1000, desconto_centavos: 1001 }])).toEqual([
      expect.objectContaining({ rn: 'RN-PED-03', campo: 'itens[0].desconto_centavos' }),
    ]);
    const ok = { sequencia: 1, quantidade: 10_000, preco_unitario_centavos: 1000, desconto_centavos: 0 };
    expect(verificarItens([ok, { ...ok, sequencia: 7, desconto_centavos: 1001 }])).toEqual([expect.objectContaining({ campo: 'itens[1].desconto_centavos' })]);
    expect(verificarItens([{ sequencia: 1, quantidade: 10_000, preco_unitario_centavos: 1000, desconto_centavos: 1000 }])).toEqual([]);
  });
});

describe('desconto líquido da linha (RN-PED-10 (2))', () => {
  it('RN-PED-10: rateio de 1 centavo dá +1; acréscimo de 1 centavo dá -1; empate dá 0', () => {
    expect(descontoLiquidoItem({ desconto_centavos: 0, desconto_rateado_centavos: 1, acrescimo_rateado_centavos: 0 })).toBe(1);
    expect(descontoLiquidoItem({ desconto_centavos: 0, desconto_rateado_centavos: 0, acrescimo_rateado_centavos: 1 })).toBe(-1);
    expect(descontoLiquidoItem({ desconto_centavos: 1, desconto_rateado_centavos: 0, acrescimo_rateado_centavos: 1 })).toBe(0);
  });
  it('RN-PED-10: parcelas ausentes valem 0', () => {
    expect(descontoLiquidoItem({ desconto_centavos: 5 })).toBe(5);
    expect(descontoLiquidoItem({ desconto_centavos: 5, desconto_rateado_centavos: null, acrescimo_rateado_centavos: null })).toBe(5);
  });
  it.each([
    ['desconto de 1 centavo rateado em 3', { desconto_valor_centavos: 1, acrescimo_valor_centavos: 0 }, 1],
    ['acréscimo de 2 centavos rateado em 3', { desconto_valor_centavos: 0, acrescimo_valor_centavos: 2 }, -2],
  ])('RN-PED-10: valorItem − líquido = total da linha e Σ dos líquidos fecha com o cabeçalho (%s)', (_n, v, soma) => {
    const itens = [1, 2, 3].map((n) => ({ sequencia: n, quantidade: 10_000, preco_unitario_centavos: 100, preco_tabela_centavos: 100, desconto_centavos: 0 }));
    const calc = calcularAjustePedido(itens, { desconto_pct_bp: 0, acrescimo_pct_bp: 0, ...v, ajuste_em: 'valor', financeiro_pct_bp: 0 });
    if (!calc.ok) throw new Error('esperava ok');
    const liq = calc.total.itens.map((r) => ({ r, l: descontoLiquidoItem({ desconto_centavos: 0, ...r }) }));
    for (const { r, l } of liq) expect(valorItem(10_000, 100) - l).toBe(r.total_centavos);
    expect(liq.reduce((s, x) => s + x.l, 0)).toBe(soma);
  });
});
