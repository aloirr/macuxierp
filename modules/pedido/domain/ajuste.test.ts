import { describe, expect, it } from 'vitest';
import {
  calcularAjustePedido, evitarDuploAjusteCabecalho, precoBase, ratearNosItens, verificarAjuste, type AjusteCabecalho, type ItemAjuste,
} from './ajuste';
import { totalPedido } from './valores';

const zero: AjusteCabecalho = {
  desconto_pct_bp: 0,
  acrescimo_pct_bp: 0,
  desconto_valor_centavos: 0,
  acrescimo_valor_centavos: 0,
  ajuste_em: null,
  financeiro_pct_bp: 0,
};
const item = (sequencia: number, quantidade: number, preco: number, tabela: number | null = preco, desc = 0): ItemAjuste => ({
  sequencia,
  quantidade,
  preco_unitario_centavos: preco,
  desconto_centavos: desc,
  preco_tabela_centavos: tabela,
});
const campos = (a: Partial<AjusteCabecalho>, sub = 100_000) => verificarAjuste({ ...zero, ...a }, sub).map((v) => v.campo);

describe('RN-PED-10: preço base com o financeiro do prazo', () => {
  it('RN-PED-10: +2% sobre 48,00 e 125,00 dá 48,96 e 127,50', () => {
    expect(precoBase(4800, 200)).toBe(4896);
    expect(precoBase(12_500, 200)).toBe(12_750);
  });
  it('RN-PED-10: financeiro negativo e fracionado, meio centavo para cima', () => {
    expect(precoBase(10_000, -250)).toBe(9750);
    expect(precoBase(10_000, 300)).toBe(10_300);
    expect(precoBase(1050, 100)).toBe(1061); // 10,605 → 10,61
    expect(precoBase(1050, -100)).toBe(1040); // 10,395 → 10,40
  });
  it('RN-PED-10: financeiro 0 mantém o preço', () => {
    expect(precoBase(777, 0)).toBe(777);
  });
});

describe('RN-PED-09: exclusões do ajuste do cabeçalho', () => {
  it('RN-PED-09: sem ajuste é válido', () => {
    expect(campos({})).toEqual([]);
  });
  it('RN-PED-09: desconto % e acréscimo % se excluem', () => {
    expect(campos({ desconto_pct_bp: 500, acrescimo_pct_bp: 100 })).toEqual(['acrescimo_pct_bp']);
  });
  it('RN-PED-09: desconto R$ e acréscimo R$ se excluem', () => {
    expect(campos({ desconto_valor_centavos: 100, acrescimo_valor_centavos: 100 })).toEqual(['acrescimo_valor_centavos']);
  });
  it('RN-PED-09: valor em R$ exclui qualquer %', () => {
    expect(campos({ desconto_pct_bp: 500, desconto_valor_centavos: 100 })).toEqual(['desconto_valor_centavos']);
    expect(campos({ acrescimo_pct_bp: 500, desconto_valor_centavos: 100 })).toEqual(['desconto_valor_centavos']);
    expect(campos({ desconto_pct_bp: 500, acrescimo_valor_centavos: 100 })).toEqual(['acrescimo_valor_centavos']);
  });
  it('RN-PED-09: ajuste_em informado tem de bater com o preenchido', () => {
    expect(campos({ ajuste_em: 'pct', desconto_valor_centavos: 100 })).toEqual(['ajuste_em']);
    expect(campos({ ajuste_em: 'valor', desconto_pct_bp: 100 })).toEqual(['ajuste_em']);
    expect(campos({ ajuste_em: 'pct', desconto_pct_bp: 100 })).toEqual([]);
    expect(campos({ ajuste_em: 'valor', acrescimo_valor_centavos: 100 })).toEqual([]);
  });
  it('RN-PED-09: desconto acima do subtotal é recusado, igual ao subtotal vale', () => {
    expect(campos({ desconto_valor_centavos: 100_001 })).toEqual(['desconto_valor_centavos']);
    expect(campos({ desconto_valor_centavos: 100_000 })).toEqual([]);
    expect(campos({ desconto_pct_bp: 10_000 })).toEqual([]);
  });
  it('RN-PED-09: % 0 não conflita com nada', () => {
    expect(campos({ desconto_pct_bp: 0, acrescimo_pct_bp: 0, acrescimo_valor_centavos: 500 })).toEqual([]);
  });
});

describe('RN-PED-10: rateio nos itens', () => {
  it('RN-PED-10: o centavo de diferença vai para o último item', () => {
    expect(ratearNosItens(100, [100, 100, 100])).toEqual([33, 33, 34]);
  });
  it('RN-PED-10: o rateio soma sempre o total', () => {
    const r = ratearNosItens(1001, [333, 777, 5, 1234]);
    expect(r.reduce((a, b) => a + b, 0)).toBe(1001);
  });
  it('RN-PED-10: o teto limita cada parte e a sobra vai ao item anterior com espaço', () => {
    expect(ratearNosItens(60, [50, 50], [100, 10])).toEqual([50, 10]);
  });
  it('RN-PED-10: total 0 e pesos zerados', () => {
    expect(ratearNosItens(0, [1, 2])).toEqual([0, 0]);
    expect(ratearNosItens(50, [0, 0])).toEqual([0, 0]);
  });
});

describe('RN-PED-10: total do pedido', () => {
  it('RN-PED-10: exemplo da simulação, tabelas 48,00 e 125,00, financeiro +2%, desconto 5%', () => {
    const itens = [item(1, 100_000, 4896, 4800), item(2, 40_000, 12_750, 12_500)];
    const r = calcularAjustePedido(itens, { ...zero, financeiro_pct_bp: 200, desconto_pct_bp: 500, ajuste_em: 'pct' });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.total.subtotal_itens_centavos).toBe(99_960);
    expect(r.total.desconto_cabecalho_centavos).toBe(4998);
    expect(r.total.acrescimo_cabecalho_centavos).toBe(0);
    expect(r.total.total_centavos).toBe(94_962);
    expect(r.total.financeiro_info_centavos).toBe(1960);
    expect(r.total.itens.reduce((s, i) => s + i.total_centavos, 0)).toBe(94_962);
    expect(r.total.itens.reduce((s, i) => s + i.desconto_rateado_centavos, 0)).toBe(4998);
  });
  it('RN-PED-10: o financeiro só informa, não muda o total para os mesmos preços base', () => {
    const itens = [item(1, 10_000, 1000, 980)];
    const a = calcularAjustePedido(itens, { ...zero, financeiro_pct_bp: 0 });
    const b = calcularAjustePedido(itens, { ...zero, financeiro_pct_bp: 204 });
    if (!a.ok || !b.ok) throw new Error('esperava ok');
    expect(a.total.total_centavos).toBe(b.total.total_centavos);
    expect(b.total.financeiro_info_centavos).toBe(20);
  });
  it('RN-PED-10: financeiro negativo dá informação negativa; item sem tabela conta 0', () => {
    const r = calcularAjustePedido([item(1, 10_000, 975, 1000), item(2, 10_000, 500, null)], zero);
    if (!r.ok) throw new Error('esperava ok');
    expect(r.total.financeiro_info_centavos).toBe(-25);
  });
  it('RN-PED-10: acréscimo em % e em R$', () => {
    const itens = [item(1, 10_000, 1000), item(2, 10_000, 3000)];
    const p = calcularAjustePedido(itens, { ...zero, acrescimo_pct_bp: 250 });
    const v = calcularAjustePedido(itens, { ...zero, acrescimo_valor_centavos: 100 });
    if (!p.ok || !v.ok) throw new Error('esperava ok');
    expect(p.total.acrescimo_cabecalho_centavos).toBe(100);
    expect(p.total.total_centavos).toBe(4100);
    expect(v.total.total_centavos).toBe(4100);
    expect(v.total.itens.map((i) => i.acrescimo_rateado_centavos)).toEqual([25, 75]);
  });
  it('RN-PED-10: desconto % 0 equivale a sem ajuste e ao totalPedido antigo', () => {
    const itens = [item(1, 15_000, 1234, 1234, 10), item(2, 20_000, 99)];
    const r = calcularAjustePedido(itens, { ...zero, desconto_pct_bp: 0 });
    if (!r.ok) throw new Error('esperava ok');
    expect(r.total.total_centavos).toBe(totalPedido(itens));
    expect(r.total.desconto_cabecalho_centavos).toBe(0);
  });
  it('RN-PED-10: o centavo no último item (3 itens de R$ 1,00, desconto R$ 1,00)', () => {
    const itens = [item(1, 10_000, 100), item(2, 10_000, 100), item(3, 10_000, 100)];
    const r = calcularAjustePedido(itens, { ...zero, desconto_valor_centavos: 100 });
    if (!r.ok) throw new Error('esperava ok');
    expect(r.total.itens.map((i) => i.desconto_rateado_centavos)).toEqual([33, 33, 34]);
    expect(r.total.total_centavos).toBe(200);
  });
  it('RN-PED-09: desconto igual ao subtotal zera o total; acima recusa', () => {
    const itens = [item(1, 10_000, 100)];
    const igual = calcularAjustePedido(itens, { ...zero, desconto_valor_centavos: 100 });
    expect(igual.ok && igual.total.total_centavos).toBe(0);
    const acima = calcularAjustePedido(itens, { ...zero, desconto_valor_centavos: 101 });
    expect(acima.ok).toBe(false);
    if (!acima.ok) expect(acima.violacoes[0]).toMatchObject({ rn: 'RN-PED-09', campo: 'desconto_valor_centavos' });
  });
  it('RN-PED-03: item com desconto acima do valor recusa antes do ajuste', () => {
    const r = calcularAjustePedido([item(1, 10_000, 100, 100, 101)], zero);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.violacoes[0]).toMatchObject({ rn: 'RN-PED-03' });
  });
  it('RN-PED-09: exclusão devolve a violação pelo cálculo', () => {
    const r = calcularAjustePedido([item(1, 10_000, 100)], { ...zero, desconto_pct_bp: 100, acrescimo_pct_bp: 100 });
    expect(r.ok).toBe(false);
  });
});

describe('evitarDuploAjusteCabecalho (2B-00, RN-PED-09/10/11)', () => {
  it('RN-PED-10/11: zera desconto de cabeçalho quando payload legado já o embutiu nos itens e bate exatamente com total_informado (cenário 2B-00)', () => {
    const itensLegado = [
      { ...item(1, 20_000, 15_000, 15_000, 1482), total_informado_centavos: 28_518 },
      { ...item(2, 30_000, 3333, 3333, 200), total_informado_centavos: 9799 },
    ];
    const ajuste = evitarDuploAjusteCabecalho(itensLegado, { ...zero, desconto_pct_bp: 200, financeiro_pct_bp: 150 }, 38_317);
    expect(ajuste).toEqual({ ...zero, financeiro_pct_bp: 150 });
    const calc = calcularAjustePedido(itensLegado, ajuste);
    expect(calc.ok && calc.total.total_centavos).toBe(38_317);
  });

  it('RN-PED-10/11: preserva desconto de cabeçalho quando payload limpo traz apenas o desconto do item e fecha em 38317 sem divergência', () => {
    const itensLimpos = [
      { ...item(1, 20_000, 15_000, 15_000, 900), total_informado_centavos: 28_518 },
      { ...item(2, 30_000, 3333, 3333, 0), total_informado_centavos: 9799 },
    ];
    const entrada: AjusteCabecalho = { ...zero, desconto_pct_bp: 200 };
    const ajuste = evitarDuploAjusteCabecalho(itensLimpos, entrada, 38_317);
    expect(ajuste).toEqual(entrada);
    const calc = calcularAjustePedido(itensLimpos, ajuste);
    if (!calc.ok) throw new Error('esperava ok');
    expect(calc.total.subtotal_itens_centavos).toBe(39_099);
    expect(calc.total.desconto_cabecalho_centavos).toBe(782);
    expect(calc.total.total_centavos).toBe(38_317);
    expect(calc.total.itens.map((i) => i.total_centavos)).toEqual([28_518, 9799]);
  });

  it('RN-PED-10/11: preserva acréscimo de cabeçalho no payload limpo e evita duplicação quando legado já abateu o acréscimo do desconto do item', () => {
    const itensLimpos = [
      { ...item(1, 20_000, 15_000, 15_000, 900), total_informado_centavos: 29_682 },
      { ...item(2, 30_000, 3333, 3333, 0), total_informado_centavos: 10_199 },
    ];
    const entradaAcresc: AjusteCabecalho = { ...zero, acrescimo_pct_bp: 200 };
    const mantido = evitarDuploAjusteCabecalho(itensLimpos, entradaAcresc, 39_881);
    expect(mantido).toEqual(entradaAcresc);
    const calcLimpo = calcularAjustePedido(itensLimpos, mantido);
    expect(calcLimpo.ok && calcLimpo.total.total_centavos).toBe(39_881);

    const itemLegadoAcresc = [{ ...item(1, 20_000, 15_000, 15_000, 318), total_informado_centavos: 29_682 }];
    const zerado = evitarDuploAjusteCabecalho(itemLegadoAcresc, entradaAcresc, 29_682);
    expect(zerado).toEqual(zero);
  });

  it('RN-PED-09/11: nunca suprime conflito RN-PED-09 nem divergência real de total sem desconto embutido nos itens', () => {
    const conflito: AjusteCabecalho = { ...zero, desconto_pct_bp: 100, acrescimo_pct_bp: 100 };
    expect(evitarDuploAjusteCabecalho([item(1, 10_000, 1000, 1000, 100)], conflito, 900)).toEqual(conflito);

    const semDescontoNoItem: AjusteCabecalho = { ...zero, desconto_pct_bp: 1000, ajuste_em: 'pct' };
    expect(evitarDuploAjusteCabecalho([item(1, 20_000, 1000, 1000, 0)], semDescontoNoItem, 2000)).toEqual(semDescontoNoItem);

    const divergenciaReal: AjusteCabecalho = { ...zero, desconto_pct_bp: 200 };
    expect(evitarDuploAjusteCabecalho([item(1, 20_000, 15_000, 15_000, 900)], divergenciaReal, 28_000)).toEqual(divergenciaReal);
  });
});

