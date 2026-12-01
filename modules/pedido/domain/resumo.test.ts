import { describe, expect, it } from 'vitest';
import { divergenciaDoTotal, resumoDaLista, resumoDosItens } from './resumo';
import { calcularAjustePedido, precoBase } from './ajuste';

const ajusteZero = { desconto_pct_bp: 0, acrescimo_pct_bp: 0, desconto_valor_centavos: 0, acrescimo_valor_centavos: 0, ajuste_em: null, financeiro_pct_bp: 0 } as const;

describe('resumo da lista (RN-PED-10)', () => {
  it('RN-PED-10: 980,00 com financeiro +2% (19,60) e desconto de 5% do pedido (49,98) dá total 949,62', () => {
    const itens = [{ quantidade: 10_000, preco_unitario_centavos: 99_960, preco_tabela_centavos: 98_000, desconto_centavos: 0 }];
    const calc = calcularAjustePedido(itens.map((i, n) => ({ sequencia: n + 1, ...i })), { ...ajusteZero, desconto_pct_bp: 500, ajuste_em: 'pct', financeiro_pct_bp: 200 });
    if (!calc.ok) throw new Error('esperava ok');
    const r = resumoDosItens(itens, calc.total);
    expect(r.valor_tabela_centavos).toBe(98_000);
    expect(r.financeiro_info_centavos).toBe(1_960);
    expect(r.desconto_centavos).toBe(4_998);
    expect(r.desconto_pct_bp).toBe(500);
    expect(r.acrescimo_centavos).toBe(0);
    expect(r.total_centavos).toBe(94_962);
    expect(r.total_centavos).toBe(calc.total.total_centavos);
  });

  it('RN-PED-10: 500,00 com desconto de item de 41,00 dá 8,20% e total 459,00', () => {
    const r = resumoDosItens([{ quantidade: 10_000, preco_unitario_centavos: 50_000, preco_tabela_centavos: 50_000, desconto_centavos: 4_100 }], { desconto_cabecalho_centavos: 0, acrescimo_cabecalho_centavos: 0, financeiro_info_centavos: 0 });
    expect(r.desconto_centavos).toBe(4_100);
    expect(r.desconto_pct_bp).toBe(820);
    expect(r.total_centavos).toBe(45_900);
  });

  it('RN-PED-10: 1.320,00 com acréscimo de 20,00 dá 1,52% (meio para cima)', () => {
    const r = resumoDosItens([{ quantidade: 10_000, preco_unitario_centavos: 132_000, preco_tabela_centavos: 132_000, desconto_centavos: 0 }], { desconto_cabecalho_centavos: 0, acrescimo_cabecalho_centavos: 2_000, financeiro_info_centavos: 0 });
    expect(r.acrescimo_pct_bp).toBe(152);
    expect(r.total_centavos).toBe(134_000);
  });

  it('RN-PED-10: invariante tabela + financeiro − desconto + acréscimo = total, ao centavo', () => {
    const r = resumoDaLista({ valor_tabela_centavos: 12_345, financeiro_info_centavos: 355, desconto_itens_centavos: 321, desconto_cabecalho_centavos: 99, acrescimo_cabecalho_centavos: 7 });
    expect(r.valor_tabela_centavos + r.financeiro_info_centavos - r.desconto_centavos + r.acrescimo_centavos).toBe(r.total_centavos);
  });

  it('RN-PED-10: pedido sem valor não divide por zero', () => {
    const r = resumoDaLista({ valor_tabela_centavos: 0, financeiro_info_centavos: 0, desconto_itens_centavos: 0, desconto_cabecalho_centavos: 0, acrescimo_cabecalho_centavos: 0 });
    expect(r.desconto_pct_bp).toBe(0);
    expect(r.acrescimo_pct_bp).toBe(0);
  });

  it('RN-PED-10: item sem preço de tabela conta pelo preço do item (financeiro 0)', () => {
    const r = resumoDosItens([{ quantidade: 20_000, preco_unitario_centavos: 1_000, preco_tabela_centavos: null, desconto_centavos: 0 }], { desconto_cabecalho_centavos: 0, acrescimo_cabecalho_centavos: 0, financeiro_info_centavos: 0 });
    expect(r.valor_tabela_centavos).toBe(2_000);
    expect(r.financeiro_info_centavos).toBe(0);
  });
});

describe('Financeiro gravado (RN-PED-10 (1))', () => {
  const cab = { desconto_cabecalho_centavos: 0, acrescimo_cabecalho_centavos: 0 };
  const item = (preco: number) => ({ quantidade: 10_000, preco_unitario_centavos: preco, preco_tabela_centavos: 100, desconto_centavos: 0 });
  it('RN-PED-10: financeiro de -1 centavo (tabela 100, preço 99): base 99', () => {
    const calc = calcularAjustePedido([{ sequencia: 1, ...item(99) }], ajusteZero);
    if (!calc.ok) throw new Error('esperava ok');
    expect(calc.total.financeiro_info_centavos).toBe(-1);
    const r = resumoDosItens([item(99)], { ...cab, financeiro_info_centavos: -1 });
    expect(r.financeiro_info_centavos).toBe(-1);
    expect(r.total_centavos).toBe(99);
  });
  it('RN-PED-10: financeiro de +1 centavo (tabela 100, preço 101)', () => {
    const calc = calcularAjustePedido([{ sequencia: 1, ...item(101) }], ajusteZero);
    if (!calc.ok) throw new Error('esperava ok');
    expect(calc.total.financeiro_info_centavos).toBe(1);
  });
  it('RN-PED-10: prazo de -250 bp sobre tabela 1000 dá preço base 975 e financeiro -25 por unidade', () => {
    const preco = precoBase(1000, -250);
    expect(preco).toBe(975);
    const calc = calcularAjustePedido([{ sequencia: 1, quantidade: 10_000, preco_unitario_centavos: preco, preco_tabela_centavos: 1000, desconto_centavos: 0 }], { ...ajusteZero, financeiro_pct_bp: -250 });
    if (!calc.ok) throw new Error('esperava ok');
    expect(calc.total.financeiro_info_centavos).toBe(-25);
  });
  it('RN-PED-10: o gravado vale, mesmo que a conta dos itens dê outro valor', () => {
    const r = resumoDosItens([item(100)], { ...cab, financeiro_info_centavos: 7 });
    expect(r.financeiro_info_centavos).toBe(7);
    expect(r.total_centavos).toBe(107);
  });
});

describe('divergência do total (RN-PED-11)', () => {
  it('RN-PED-11: nulo quando bate ou quando não há total informado; com sinal quando difere', () => {
    expect(divergenciaDoTotal(1_000, 1_000)).toBeNull();
    expect(divergenciaDoTotal(null, 1_000)).toBeNull();
    expect(divergenciaDoTotal(1_050, 1_000)).toBe(50);
    expect(divergenciaDoTotal(900, 1_000)).toBe(-100);
  });
});
