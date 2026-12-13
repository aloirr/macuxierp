import { describe, expect, it } from 'vitest';
import {
  DESCRITORES_PARAMETROS,
  TODOS_PAINEIS_PARAMETROS,
  camposAlterados,
  caminhoDosParametros,
  descritoresDaSecao,
  erroDoCampo,
  larguraDoCampoParametro,
  larguraDoPainel,
  motivoCorpoInvalido,
  validarDescritores,
  valoresParaTela,
  valorParaApi,
  type CampoParametro,
  type DescritorParametros,
} from './parametros-descritor';

const prefixo: CampoParametro = { chave: 'prefixo', rotulo: 'Prefixo', tipo: 'texto', colunas: 2 };
const numero: CampoParametro = { chave: 'numero_inicial', rotulo: 'Número inicial', tipo: 'numero', min: 1, max: 999999 };
const filial: CampoParametro = { chave: 'filial', rotulo: 'Filial', tipo: 'selecao', opcoes: [{ valor: 'a', rotulo: 'Matriz' }, { valor: 'b', rotulo: 'Filial 2' }] };
const emite: CampoParametro = { chave: 'emite', rotulo: 'Emite NF-e', tipo: 'booleano' };
const descritor: DescritorParametros = { modulo: 'pedido', secao: 'vendas-e-pedido', paineis: [{ id: 'pedido', titulo: 'Pedido', aConfirmar: true, campos: [prefixo, numero, filial, emite] }] };

describe('T-0152: descritor de Parâmetros (unificado sobre DescritorPainel)', () => {
  it('o registro pluga os 5 módulos donos e passa em validarDescritores sem erros', () => {
    expect(validarDescritores(TODOS_PAINEIS_PARAMETROS)).toEqual([]);
    for (const secao of ['geral', 'vendas-e-pedido', 'faturamento-e-nfe', 'fiscal', 'integracao', 'cadastros']) {
      expect(descritoresDaSecao(secao).length, secao).toBeGreaterThan(0);
    }
    expect(DESCRITORES_PARAMETROS.length).toBeGreaterThanOrEqual(6);
  });

  it('caminho da API e seleção dos descritores por seção', () => {
    expect(caminhoDosParametros('pedido', 'vendas-e-pedido')).toBe('/v1/pedido/parametros/vendas-e-pedido');
    expect(descritoresDaSecao('vendas-e-pedido', [descritor, { ...descritor, secao: 'fiscal' }])).toEqual([descritor]);
  });

  it('valores da API viram texto da tela; o ausente cai em vazio (texto) ou "false" (caixa)', () => {
    expect(valoresParaTela(descritor.paineis[0]!.campos, { prefixo: 'PV-', numero_inicial: 1843, filial: 'a', emite: true, extra: 'x' })).toEqual({ prefixo: 'PV-', numero_inicial: '1843', filial: 'a', emite: 'true' });
    expect(valoresParaTela(descritor.paineis[0]!.campos, undefined)).toEqual({ prefixo: '', numero_inicial: '', filial: '', emite: 'false' });
    expect(valoresParaTela([prefixo], { prefixo: null })).toEqual({ prefixo: '' });
  });

  it('PUT parcial: só os campos alterados, com o tipo da API', () => {
    const campos = descritor.paineis[0]!.campos;
    const inicial = valoresParaTela(campos, { prefixo: 'PV-', numero_inicial: 10, filial: 'a', emite: false });
    expect(camposAlterados(campos, inicial, inicial)).toEqual({});
    expect(camposAlterados(campos, inicial, { ...inicial, numero_inicial: ' 20 ', emite: 'true' })).toEqual({ numero_inicial: 20, emite: true });
    expect(valorParaApi(prefixo, '')).toBe('');
  });

  it('validação de formato do número (a regra de negócio é do módulo e a API revalida)', () => {
    expect(erroDoCampo(prefixo, '')).toBeUndefined();
    expect(erroDoCampo(numero, '')).toBe('Informe um número.');
    expect(erroDoCampo(numero, '1,5')).toBe('Use só números inteiros.');
    expect(erroDoCampo(numero, '0')).toBe('O mínimo é 1.');
    expect(erroDoCampo(numero, '1000000')).toBe('O máximo é 999999.');
    expect(erroDoCampo(numero, '12')).toBeUndefined();
    expect(erroDoCampo(numero, '99999999999999999999')).toBe('Número grande demais.');
  });

  it('larguras na grade de 12 colunas: campo curto fica em 1 a 3; só as larguras que o formulário conhece', () => {
    expect(larguraDoCampoParametro(prefixo)).toBe(2);
    expect(larguraDoCampoParametro(numero)).toBe(3);
    expect(larguraDoCampoParametro(filial)).toBe(6);
    expect(larguraDoCampoParametro(emite)).toBe(12);
    expect(larguraDoCampoParametro({ ...filial, colunas: 7 })).toBe(8);
    expect(larguraDoCampoParametro({ ...filial, colunas: 99 })).toBe(12);
    expect(larguraDoPainel({ id: 'a', titulo: 'A', campos: [] }, 3)).toBe(4);
    expect(larguraDoPainel({ id: 'a', titulo: 'A', campos: [] }, 2)).toBe(6);
    expect(larguraDoPainel({ id: 'a', titulo: 'A', campos: [] }, 1)).toBe(12);
    expect(larguraDoPainel({ id: 'a', titulo: 'A', colunas: 6, campos: [] }, 3)).toBe(6);
    expect(larguraDoPainel({ id: 'a', titulo: 'A', colunas: 8, campos: [] }, 3)).toBe(8);
    expect(larguraDoPainel({ id: 'a', titulo: 'A', colunas: 4, campos: [] }, 3)).toBe(4);
  });

  it('barreira do servidor: só chaves do descritor, com valor do tipo certo', () => {
    expect(motivoCorpoInvalido(descritor, { numero_inicial: 20, emite: true, filial: 'b', prefixo: 'PV-' })).toBeUndefined();
    for (const ruim of [null, [], 'x', {}, { desconhecido: 1 }, { numero_inicial: '20' }, { numero_inicial: 1.5 }, { numero_inicial: 0 }, { emite: 'true' }, { filial: 'z' }, { prefixo: 3 }, { prefixo: 'x'.repeat(501) }, { __proto__: { numero_inicial: 1 }, outro: 1 }]) {
      expect(motivoCorpoInvalido(descritor, ruim), JSON.stringify(ruim)).toBeDefined();
    }
  });
});
