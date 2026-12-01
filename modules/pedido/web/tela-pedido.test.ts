import { describe, expect, it } from 'vitest';
import type { Pedido, PedidoLista } from '../contracts';
import { PedidoManualEntrada } from '../contracts';
import { textoNumero, ordenarPorRotulo, VAZIO } from './numeros';
import { COLUNAS_LISTA, FILTROS_LISTA, linhaDaLista, type ReferenciasLista } from './lista-tela';
import { AJUSTE_VAZIO, ajusteDoTexto, camposDesabilitados, entradaCompleta, freteDaTela, linhasDoResumo, textoFinanceiro } from './lancamento';
import { precoBase } from '../domain/ajuste';
import { textoCentavos } from './texto';
import { dadosDoDetalhe, resumoDoDetalhe } from './detalhe-tela';
import { linhasDeItens, textoDescontoLinha } from './detalhe';

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const REF: ReferenciasLista = {
  filiais: { [U(1)]: 'Matriz' },
  vendedores: { [U(2)]: { codigo: 'V-07', nome: 'Maria Souza' } },
  clientes: { [U(3)]: { codigo: 'C-0412' } },
  condicoes: { [U(4)]: 'Boleto 30/60/90' },
};
const base: PedidoLista = {
  id: U(9), numero: 191, numero_exibicao: '000191', origem: 'bko', status: 'em_analise', filial_id: U(1), cliente_id: U(3), cliente_razao_social: 'Auto Peças Rio Negro Ltda',
  vendedor_id: U(2), emitido_em: '2026-11-30T15:00:00.000Z', total_centavos: 94962, pendencias: 0, condicao_pagamento_id: U(4),
  valor_tabela_centavos: 98000, financeiro_pct_bp: 200, financeiro_info_centavos: 1960, desconto_centavos: 4998, desconto_pct_bp: 500, acrescimo_centavos: 0, acrescimo_pct_bp: 0,
};

describe('lista de pedidos (T-0158)', () => {
  it('RN-PED-10: tem 18 colunas na ordem aprovada, com Filial, Número e Cliente fixos', () => {
    expect(COLUNAS_LISTA.map((c) => `${c.titulo}${c.unidade ? ` ${c.unidade}` : ''}`)).toEqual([
      'Filial', 'Número', 'Data', 'Cód. cliente', 'Cliente', 'Cód. vendedor', 'Vendedor', 'Vlr. tabela R$', 'Financ. %', 'Financ. R$', 'Desc. %', 'Desc. R$', 'Acrésc. %', 'Acrésc. R$', 'Total R$', 'Condição', 'Situação', 'Ações',
    ]);
    expect(COLUNAS_LISTA.filter((c) => c.fixa).map((c) => c.id)).toEqual(['filial', 'numero', 'cliente']);
    expect(COLUNAS_LISTA.filter((c) => c.unidade).every((c) => c.alinhar === 'direita')).toBe(true);
  });

  it('RN-PED-10: célula sem "%" nem "R$"; financeiro com sinal; desconto e acréscimo sem sinal; vazio é "—"', () => {
    const l = linhaDaLista(base, REF, 'America/Manaus').celulas;
    expect(l).toMatchObject({ filial: 'Matriz', numero: '000191', data: '30/11/2026', cod_cliente: 'C-0412', cod_vendedor: 'V-07', vendedor: 'Maria Souza', condicao: 'Boleto 30/60/90' });
    expect([l.valor_tabela, l.financ_pct, l.financ_valor, l.desc_pct, l.desc_valor, l.acresc_pct, l.acresc_valor, l.total]).toEqual(['980,00', '+2,00', '+19,60', '5,00', '49,98', VAZIO, VAZIO, '949,62']);
  });

  it('RN-PED-11: divergência do total do FDV traz o selo "⚠ Total" ao lado da situação', () => {
    expect(linhaDaLista(base, REF, 'America/Manaus').selos.map((s) => s.texto)).toEqual(['Em análise']);
    expect(linhaDaLista({ ...base, divergencia_total_centavos: 150 }, REF, 'America/Manaus').selos.map((s) => s.texto)).toEqual(['Em análise', '⚠ Total']);
  });

  it('referência ausente e valores ausentes viram "—"', () => {
    const l = linhaDaLista({ ...base, vendedor_id: null, condicao_pagamento_id: null, valor_tabela_centavos: undefined }, { filiais: {}, vendedores: {}, clientes: {}, condicoes: {} }, 'America/Manaus').celulas;
    expect([l.filial, l.cod_cliente, l.vendedor, l.condicao, l.valor_tabela]).toEqual([VAZIO, VAZIO, VAZIO, VAZIO, VAZIO]);
  });

  it('filtros: De, Até, Filial, Situação e Vendedor somam 12 colunas e a Situação sai em ordem alfabética', () => {
    expect(FILTROS_LISTA.map((f) => f.rotulo)).toEqual(['De', 'Até', 'Filial', 'Situação', 'Vendedor']);
    expect(FILTROS_LISTA.reduce((s, f) => s + f.colunas, 0)).toBe(12);
    const rotulos = (FILTROS_LISTA.find((f) => f.chave === 'status')?.opcoes ?? []).map((o) => o.rotulo);
    expect(rotulos).toEqual([...rotulos].sort((a, b) => a.localeCompare(b, 'pt-BR')));
    expect(ordenarPorRotulo([{ rotulo: 'Óleo' }, { rotulo: 'Ana' }, { rotulo: 'beto' }]).map((o) => o.rotulo)).toEqual(['Ana', 'beto', 'Óleo']);
  });

  it('formatação: zero e ausente são "—", sinal só quando pedido', () => {
    expect([textoNumero(0), textoNumero(undefined), textoNumero(null), textoNumero(1960, true), textoNumero(-200, true), textoNumero(123456)]).toEqual([VAZIO, VAZIO, VAZIO, '+19,60', '-2,00', '1.234,56']);
  });
});

describe('novo pedido (T-0158)', () => {
  it('RN-PED-09: ao preencher um dos quatro ajustes, os outros três ficam desabilitados', () => {
    expect(camposDesabilitados(AJUSTE_VAZIO)).toEqual({ desconto_pct: false, desconto_valor: false, acrescimo_pct: false, acrescimo_valor: false });
    expect(camposDesabilitados({ ...AJUSTE_VAZIO, desconto_pct: '5,00' })).toEqual({ desconto_pct: false, desconto_valor: true, acrescimo_pct: true, acrescimo_valor: true });
    expect(camposDesabilitados({ ...AJUSTE_VAZIO, acrescimo_valor: '10,00' })).toEqual({ desconto_pct: true, desconto_valor: true, acrescimo_pct: true, acrescimo_valor: false });
    // "0,00" não trava os demais; apagar libera tudo.
    expect(camposDesabilitados({ ...AJUSTE_VAZIO, desconto_pct: '0,00' }).acrescimo_pct).toBe(false);
  });

  it('RN-PED-09: o texto vira pontos-base e centavos, com ajuste_em derivado; texto inválido acusa o campo', () => {
    expect(ajusteDoTexto({ ...AJUSTE_VAZIO, desconto_pct: '5,00' })).toEqual({ ok: true, ajuste: { desconto_pct_bp: 500, acrescimo_pct_bp: 0, desconto_valor_centavos: 0, acrescimo_valor_centavos: 0, ajuste_em: 'pct' } });
    expect(ajusteDoTexto({ ...AJUSTE_VAZIO, acrescimo_valor: '49,00' })).toMatchObject({ ok: true, ajuste: { acrescimo_valor_centavos: 4900, ajuste_em: 'valor' } });
    expect(ajusteDoTexto(AJUSTE_VAZIO)).toMatchObject({ ok: true, ajuste: { ajuste_em: null } });
    expect(ajusteDoTexto({ ...AJUSTE_VAZIO, desconto_pct: '101,00' })).toMatchObject({ ok: false, erros: { desconto_pct: expect.any(String) } });
    expect(ajusteDoTexto({ ...AJUSTE_VAZIO, desconto_valor: 'abc' })).toMatchObject({ ok: false });
  });

  const itens = [
    { produto_id: U(5), quantidade: '10', preco: '48,96', desconto: '' },
    { produto_id: U(6), quantidade: '4', preco: '127,50', desconto: '' },
  ];

  it('RN-PED-10: o Resumo fecha (999,60 − 49,98 = 949,62) com o desconto em % e o financeiro só informativo', () => {
    const r = linhasDoResumo(itens, { ...AJUSTE_VAZIO, desconto_pct: '5,00' }, 200, { [U(5)]: 4800, [U(6)]: 12500 });
    expect(r.erro).toBeNull();
    expect(r.totalCentavos).toBe(94962);
    expect(r.linhas.map((l) => [l.rotulo, l.valor.replace(/\u00a0/g, ' '), l.tipo])).toEqual([
      ['Itens', 'R$ 999,60', 'normal'], ['Desconto (5,00%)', '− R$ 49,98', 'normal'], ['Acréscimo', 'R$ 0,00', 'normal'], ['Financeiro', '+2,00% · +R$ 19,60', 'informativo'], ['Total', 'R$ 949,62', 'total'],
    ]);
  });

  it('RN-PED-10: preço praticado = precoBase(tabela, +2%) em que a ida e volta errava (0,25 e 0,76) bate com a API', () => {
    for (const tabela of [25, 76]) {
      const praticado = precoBase(tabela, 200);
      const l = [{ produto_id: U(5), quantidade: '10', preco: textoCentavos(praticado), desconto: '' }];
      const r = linhasDoResumo(l, AJUSTE_VAZIO, 200, { [U(5)]: tabela });
      expect(r.linhas[3]?.valor.replace(/\u00a0/g, ' ')).toBe(textoFinanceiro(200, 10 * (praticado - tabela)).replace(/\u00a0/g, ' '));
    }
  });

  it('RN-PED-10: financeiro negativo (−3%) e preço digitado à mão = qtd × (digitado − vigente); sem vigente vale 0', () => {
    const neg = [{ produto_id: U(5), quantidade: '10', preco: textoCentavos(precoBase(1000, -300)), desconto: '' }];
    expect(linhasDoResumo(neg, AJUSTE_VAZIO, -300, { [U(5)]: 1000 }).linhas[3]?.valor.replace(/\u00a0/g, ' ')).toBe('-3,00% · −R$ 3,00');
    const mao = [{ produto_id: U(5), quantidade: '3', preco: '12,34', desconto: '' }];
    expect(linhasDoResumo(mao, AJUSTE_VAZIO, 200, { [U(5)]: 1000 }).linhas[3]?.valor.replace(/\u00a0/g, ' ')).toBe(textoFinanceiro(200, 3 * (1234 - 1000)).replace(/\u00a0/g, ' '));
    expect(linhasDoResumo(mao, AJUSTE_VAZIO, 200).linhas[3]?.valor.replace(/\u00a0/g, ' ')).toBe(textoFinanceiro(200, 0).replace(/\u00a0/g, ' '));
  });

  it('RN-PED-10: acréscimo em R$ soma ao total; desconto acima dos itens é erro e o total volta ao subtotal', () => {
    const a = linhasDoResumo(itens, { ...AJUSTE_VAZIO, acrescimo_valor: '35,00' }, 0);
    expect(a.totalCentavos).toBe(99960 + 3500);
    expect(a.linhas[3]?.valor).toBe(VAZIO);
    const b = linhasDoResumo(itens, { ...AJUSTE_VAZIO, desconto_valor: '2.000,00' }, 0);
    expect(b.erro).toBe('O desconto não pode passar do subtotal dos itens');
    expect(b.totalCentavos).toBe(99960);
  });

  it('frete usa o padrão do tenant sem escolha; a entrada completa leva vendedor, tabela, frete e ajuste e passa pelo contrato', () => {
    expect([freteDaTela(null, 'CIF'), freteDaTela('FOB', 'CIF')]).toEqual(['CIF', 'FOB']);
    const baseEntrada = PedidoManualEntrada.parse({ filial_id: U(1), cliente_id: U(3), itens: [{ produto_id: U(5), quantidade: 100000 }] });
    const ajuste = ajusteDoTexto({ ...AJUSTE_VAZIO, desconto_pct: '5,00' });
    if (!ajuste.ok) throw new Error('ajuste');
    const e = entradaCompleta(baseEntrada, { vendedor_id: U(2), tabela_preco_id: U(7), frete_modalidade: 'FOB', ajuste: ajuste.ajuste });
    expect(e).toMatchObject({ vendedor_id: U(2), tabela_preco_id: U(7), frete_modalidade: 'FOB', desconto_pct_bp: 500, ajuste_em: 'pct' });
  });
});

describe('detalhe do pedido (T-0158)', () => {
  const pedido = {
    id: U(9), numero: 184, numero_exibicao: '000184', origem: 'bko', status: 'aprovado', filial_id: U(1), cliente_id: U(3), vendedor_id: U(2), condicao_pagamento_id: U(4), tabela_preco_id: U(7),
    cliente_retrato: { razao_social: 'Auto Peças Rio Negro Ltda', documento: null }, emitido_em: '2026-11-30T15:00:00.000Z',
    endereco_entrega: { endereco_id: U(8), retrato: { logradouro: 'Rua das Palmeiras', numero: '120', municipio_nome: 'Manaus' } }, frete: { modalidade: 'CIF', transportadora: null },
    total_centavos: 94962, total_informado_centavos: null, financeiro_pct_bp: 200, financeiro_info_centavos: 1960, valor_tabela_centavos: 98000, desconto_centavos: 4998, desconto_efetivo_pct_bp: 500, acrescimo_centavos: 0, acrescimo_efetivo_pct_bp: 0,
  } as unknown as Pedido;
  const ref = { filiais: { [U(1)]: 'Matriz' }, vendedores: { [U(2)]: 'Maria Souza' }, condicoes: { [U(4)]: 'Boleto 30/60/90' }, tabelas: { [U(7)]: 'Atacado 2026' } };

  it('os dados ficam numa grade de 3×3 e não repetem Desconto, Acréscimo nem Financeiro', () => {
    const d = dadosDoDetalhe(pedido, ref, 'America/Manaus');
    expect(d).toHaveLength(9);
    expect(d.map((x) => x.rotulo)).toEqual(['Cliente', 'Filial', 'Vendedor', 'Condição', 'Tabela', 'Entrega', 'Frete', 'Lançado em', 'Origem']);
    expect(d.map((x) => x.valor)).toEqual(['Auto Peças Rio Negro Ltda', 'Matriz', 'Maria Souza', 'Boleto 30/60/90', 'Atacado 2026', 'Rua das Palmeiras, 120', 'CIF', '30/11/2026', 'Manual']);
  });

  it('RN-PED-10: o Resumo traz Itens, Desconto (x%), Acréscimo, Financeiro e Total, e a conta fecha', () => {
    const r = resumoDoDetalhe(pedido);
    expect(r.linhas.map((l) => [l.rotulo, l.valor.replace(/\u00a0/g, ' ')])).toEqual([
      ['Itens', 'R$ 999,60'], ['Desconto (5,00%)', '− R$ 49,98'], ['Acréscimo', 'R$ 0,00'], ['Financeiro', '+2,00% · +R$ 19,60'], ['Total', 'R$ 949,62'],
    ]);
    expect(r.selo).toBeNull();
  });

  it('RN-PED-10: a linha do item fecha (489,60 − 24,48 = 465,12) com o desconto do item mais o rateado, e acréscimo líquido sai com "+"', () => {
    const base = { sequencia: 1, produto_retrato: { codigo: 'P1', descricao: 'Peça', unidade_comercial: 'UN' }, quantidade: 100000, preco_unitario_centavos: 4896, quantidade_faturada: 0 };
    const [a, b] = linhasDeItens({ itens: [
      { ...base, desconto_centavos: 0, desconto_rateado_centavos: 2448, acrescimo_rateado_centavos: 0, desconto_liquido_centavos: 2448, total_centavos: 46512 },
      { ...base, desconto_centavos: 0, desconto_rateado_centavos: 0, acrescimo_rateado_centavos: 500, desconto_liquido_centavos: -500, total_centavos: 49460 },
    ] } as unknown as Pedido);
    expect([a?.preco, a?.desconto, a?.total].map((v) => v?.replace(/\u00a0/g, ' '))).toEqual(['R$ 48,96', 'R$ 24,48', 'R$ 465,12']);
    expect(b?.desconto.replace(/\u00a0/g, ' ')).toBe('+R$ 5,00');
  });

  it('RN-PED-10: a web so formata o desconto liquido da API (1 -> R$ 0,01; -1 -> +R$ 0,01; 0 -> R$ 0,00), sem somar parcelas', () => {
    const f = (c: number) => textoDescontoLinha(c).replace(/\u00a0/g, ' ');
    expect([f(1), f(-1), f(0)]).toEqual(['R$ 0,01', '+R$ 0,01', 'R$ 0,00']);
  });

  it('RN-PED-10: item sem desconto_liquido_centavos (campo aditivo) mostra o mesmo texto que com o campo, sem NaN', () => {
    const base = { sequencia: 1, produto_retrato: { codigo: 'P1', descricao: 'Peça', unidade_comercial: 'UN' }, quantidade: 100000, preco_unitario_centavos: 4896, quantidade_faturada: 0, total_centavos: 46512 };
    const it1 = { ...base, desconto_centavos: 100, desconto_rateado_centavos: 2348, acrescimo_rateado_centavos: 0 };
    const it2 = { ...base, desconto_centavos: 0, desconto_rateado_centavos: 0, acrescimo_rateado_centavos: 500 };
    const sem = linhasDeItens({ itens: [it1, it2] } as unknown as Pedido);
    const com = linhasDeItens({ itens: [{ ...it1, desconto_liquido_centavos: 2448 }, { ...it2, desconto_liquido_centavos: -500 }] } as unknown as Pedido);
    expect(sem.map((l) => l.desconto)).toEqual(com.map((l) => l.desconto));
    expect(sem.some((l) => l.desconto.includes('NaN'))).toBe(false);
  });

  it('RN-PED-11: pedido do FDV mostra "Total conferido" ou "⚠ Total" conforme a divergência', () => {
    const fdv = { ...pedido, origem: 'fdv', total_informado_centavos: 94962 } as Pedido;
    expect(resumoDoDetalhe(fdv).selo).toEqual({ texto: 'Total conferido', tom: 'ok' });
    expect(resumoDoDetalhe({ ...fdv, total_informado_centavos: 95000, divergencia_total_centavos: 38 }).selo).toEqual({ texto: '⚠ Total', tom: 'aviso' });
  });
});
