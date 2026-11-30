/** Busca e rótulo por id (T-0150): mínimo de 2 caracteres, 20 sugestões, ids em blocos de 100 e nunca o UUID na tela. */
import { describe, expect, it } from 'vitest';
import { BUSCA, caminhoDaBusca, caminhosPorIds, fonteComBusca, idsFaltantes, mapaDeOpcoes, opcoesDoMapa, rotuloDoValor, textoDaBusca } from './busca';

const P = '/v1/cadastros/produtos';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe('busca com sugestões', () => {
  it('só consulta a partir de 2 caracteres e pede no máximo 20 sugestões', () => {
    expect(BUSCA).toMatchObject({ minimo: 2, limite: 20, maximo: 80 });
    expect(caminhoDaBusca(P, 'a')).toBeNull();
    expect(caminhoDaBusca(P, '  a ')).toBeNull();
    expect(caminhoDaBusca(P, '')).toBeNull();
    expect(caminhoDaBusca(P, 'ág')).toBe(`${P}?busca=%C3%A1g&limite=20`);
  });
  it('a busca vai codificada (sem injetar parâmetro) e cortada em 80 caracteres', () => {
    expect(caminhoDaBusca(P, 'a&limite=999')).toBe(`${P}?busca=a%26limite%3D999&limite=20`);
    expect(Array.from(textoDaBusca('x'.repeat(200)) ?? '')).toHaveLength(80);
    expect(textoDaBusca('😀😀')).toBe('😀😀'); // 2 pontos de código
  });
  it('só produto e cliente têm busca; vendedor, filial e condição seguem em lista fechada', () => {
    expect(fonteComBusca('/v1/cadastros/produtos')).toBe(true);
    expect(fonteComBusca('/v1/cadastros/clientes')).toBe(true);
    expect(['vendedores', 'filiais', 'condicoes-pagamento', 'tabelas-preco'].map((r) => fonteComBusca(`/v1/cadastros/${r}`))).toEqual([false, false, false, false]);
    expect(fonteComBusca('/v1/pedido/pedidos')).toBe(false);
    expect(fonteComBusca('/v1/cadastros/produtos?x=1')).toBe(false);
  });
});

describe('consulta por id (rótulo da linha)', () => {
  it('só UUID, sem repetição, em blocos de 100', () => {
    expect(caminhosPorIds(P, [])).toEqual([]);
    expect(caminhosPorIds(P, ['', 'x', '../..', id(1), id(1)])).toEqual([`${P}?ids=${id(1)}&limite=1`]);
    const muitos = Array.from({ length: 250 }, (_, i) => id(i + 1));
    const c = caminhosPorIds(P, muitos);
    expect(c).toHaveLength(3);
    expect(c.map((x) => decodeURIComponent(x.split('ids=')[1]!.split('&')[0]!).split(',').length)).toEqual([100, 100, 50]);
    expect(c[2]).toContain('limite=50');
  });
  it('só falta consultar o que a lista carregada não traz', () => {
    const op = [{ valor: id(1), rotulo: 'A' }];
    expect(idsFaltantes([id(1), id(2), id(2), ''], op)).toEqual([id(2)]);
    expect(idsFaltantes([id(1)], op)).toEqual([]);
  });
});

describe('rótulo do valor gravado: nunca o UUID', () => {
  const mapa = mapaDeOpcoes([{ valor: id(1), rotulo: 'P1 · Água 500 ml' }]);
  it('com cadastro: o rótulo "código · descrição"', () => expect(rotuloDoValor(P, id(1), mapa)).toBe('P1 · Água 500 ml'));
  it('o cadastro que a API não devolve vira "Produto removido"', () => {
    expect(rotuloDoValor(P, id(2), mapa)).toBe('Produto removido');
    expect(rotuloDoValor('/v1/cadastros/clientes', id(2), mapa)).toBe('Cliente removido');
    expect(rotuloDoValor('/v1/cadastros/vendedores', id(2), mapa)).toBe('Vendedor removido');
  });
  it('o gênero do texto acompanha o cadastro: filial, condição de pagamento e tabela de preço são "removida"', () => {
    expect(rotuloDoValor('/v1/cadastros/filiais', id(2), mapa)).toBe('Filial removida');
    expect(rotuloDoValor('/v1/cadastros/condicoes-pagamento', id(2), mapa)).toBe('Condição de pagamento removida');
    expect(rotuloDoValor('/v1/cadastros/tabelas-preco', id(2), mapa)).toBe('Tabela de preço removida');
  });
  it('consulta que falhou não afirma "removido"', () => expect(rotuloDoValor(P, id(2), mapa, true)).toBe('Não foi possível carregar o nome'));
  it('o mapa volta a ser a lista de opções', () => expect(opcoesDoMapa(mapa)).toEqual([{ valor: id(1), rotulo: 'P1 · Água 500 ml' }]));
  it('vazio continua vazio', () => expect(rotuloDoValor(P, '', mapa)).toBe(''));
  it('nenhum caminho devolve o UUID', () => {
    for (const falhou of [false, true]) expect(rotuloDoValor(P, id(9), new Map(), falhou)).not.toContain('0000');
  });
});
