import { describe, expect, it } from 'vitest';
import {
  SECOES_PARAMETROS,
  painelsDaSecao,
  validarDescritores,
  type DescritorCampo,
  type DescritorPainel,
  type SecaoParametros,
} from './parametros-tela';

// Desenho T-0152, seção 3.2 (inventário) e ADR 0026: cada módulo dono declara os painéis da sua parte da seção.
const campo = (c: Partial<DescritorCampo> = {}): DescritorCampo => ({
  chave: 'registros_lote',
  tipo: 'numero',
  rotulo: 'Registros por lote',
  colunas: 2,
  min: 1,
  max: 5000,
  passo: 1,
  ...c,
});

const painel = (p: Partial<DescritorPainel> = {}): DescritorPainel => ({
  id: 'integracao-envio',
  secao: 'integracao',
  modulo: 'integracao-fdv',
  titulo: 'Envio ao FDV',
  colunas: 4,
  ordem: 1,
  acao: 'integracao-fdv.parametro.gerir',
  rota: '/v1/integracao-fdv/parametros/integracao',
  campos: [campo()],
  ...p,
});

describe('SECOES_PARAMETROS (desenho T-0152, 3.2)', () => {
  it('traz os slugs canônicos na ordem do menu', () => {
    expect(SECOES_PARAMETROS.map((s) => s.slug)).toEqual([
      'geral',
      'vendas-e-pedido',
      'faturamento-e-nfe',
      'fiscal',
      'integracao',
      'cadastros',
      'carteira',
    ]);
  });

  it('liga cada seção aos donos do inventário', () => {
    const donos = Object.fromEntries(SECOES_PARAMETROS.map((s) => [s.slug, s.donos]));
    expect(donos).toEqual({
      geral: ['core'],
      'vendas-e-pedido': ['cadastros', 'pedido'],
      'faturamento-e-nfe': ['cadastros', 'core', 'faturamento'],
      fiscal: ['integracao-fdv', 'faturamento'],
      integracao: ['integracao-fdv'],
      cadastros: ['cadastros'],
      carteira: ['cadastros'],
    });
  });

  it('carteira é página própria, sem painel de parâmetro; as demais têm painéis', () => {
    expect(SECOES_PARAMETROS.filter((s) => s.paginaPropria).map((s) => s.slug)).toEqual(['carteira']);
  });
});

describe('validarDescritores', () => {
  it('aceita o descritor do inventário', () => {
    expect(validarDescritores([painel()])).toEqual([]);
  });

  it('aceita tabela por filial com as colunas da linha', () => {
    const tabela = painel({
      id: 'faturamento-filiais',
      secao: 'faturamento-e-nfe',
      modulo: 'faturamento',
      acao: 'faturamento.parametro.gerir',
      rota: '/v1/faturamento/parametros/faturamento-e-nfe',
      colunas: 12,
      campos: [
        campo({
          chave: 'filiais',
          tipo: 'tabela-por-filial',
          colunas: 12,
          colunasFilial: [
            campo({
              chave: 'nfe_simulada',
              tipo: 'booleano',
              rotulo: 'NF-e simulada',
              colunas: 1,
              min: undefined,
              max: undefined,
              passo: undefined,
            }),
          ],
        }),
      ],
    });
    expect(validarDescritores([tabela])).toEqual([]);
  });

  it('recusa slug fora de SECOES_PARAMETROS', () => {
    const erros = validarDescritores([painel({ secao: 'compras' as SecaoParametros })]);
    expect(erros).toEqual([expect.stringContaining('seção "compras"')]);
  });

  it('recusa módulo que não é dono da seção', () => {
    const erros = validarDescritores([
      painel({ secao: 'geral', rota: '/v1/integracao-fdv/parametros/geral' }),
    ]);
    expect(erros).toEqual([expect.stringContaining('não é dono da seção "geral"')]);
  });

  it('recusa painel na Carteira (página própria)', () => {
    const erros = validarDescritores([
      painel({
        secao: 'carteira',
        modulo: 'cadastros',
        acao: 'cadastros.parametro.gerir',
        rota: '/v1/cadastros/carteira',
      }),
    ]);
    expect(erros).toEqual([expect.stringContaining('página própria')]);
  });

  it('recusa chave repetida no painel, inclusive nas colunas da tabela por filial', () => {
    expect(validarDescritores([painel({ campos: [campo(), campo({ rotulo: 'Outro' })] })])).toEqual([
      expect.stringContaining('chave "registros_lote" repetida'),
    ]);
    const tabela = campo({
      chave: 'filiais',
      tipo: 'tabela-por-filial',
      colunas: 12,
      colunasFilial: [campo({ chave: 'serie' }), campo({ chave: 'serie' })],
    });
    expect(validarDescritores([painel({ colunas: 12, campos: [tabela] })])).toEqual([
      expect.stringContaining('chave "serie" repetida'),
    ]);
  });

  it('recusa colunas fora de 1..12 no painel e no campo', () => {
    expect(validarDescritores([painel({ colunas: 0 })])).toEqual([expect.stringContaining('colunas 0')]);
    expect(validarDescritores([painel({ colunas: 13 })])).toEqual([expect.stringContaining('colunas 13')]);
    expect(validarDescritores([painel({ colunas: 2.5 })])).toEqual([expect.stringContaining('colunas 2.5')]);
    expect(validarDescritores([painel({ campos: [campo({ colunas: 14 })] })])).toEqual([
      expect.stringContaining('colunas 14'),
    ]);
  });

  it('recusa painel sem ação ou com ação de outro módulo', () => {
    expect(validarDescritores([painel({ acao: undefined as never })])).toEqual([
      expect.stringContaining('sem ação'),
    ]);
    expect(validarDescritores([painel({ acao: 'core.parametro.gerir' })])).toEqual([
      expect.stringContaining('ação "core.parametro.gerir"'),
    ]);
  });

  it('recusa rota fora de /v1/<módulo>/, id repetido, painel sem campo e tabela por filial sem colunas', () => {
    expect(validarDescritores([painel({ rota: '/v1/core/parametros/integracao' })])).toEqual([
      expect.stringContaining('rota'),
    ]);
    expect(validarDescritores([painel(), painel({ ordem: 2 })])).toEqual([
      expect.stringContaining('id "integracao-envio" repetido'),
    ]);
    expect(validarDescritores([painel({ campos: [] })])).toEqual([expect.stringContaining('sem campo')]);
    expect(
      validarDescritores([painel({ campos: [campo({ chave: 'filiais', tipo: 'tabela-por-filial' })] })]),
    ).toEqual([expect.stringContaining('tabela-por-filial')]);
  });

  it('recusa chave fora do padrão do contrato e min acima do max', () => {
    expect(validarDescritores([painel({ campos: [campo({ chave: 'Registros-Lote' })] })])).toEqual([
      expect.stringContaining('chave "Registros-Lote"'),
    ]);
    expect(validarDescritores([painel({ campos: [campo({ min: 10, max: 1 })] })])).toEqual([
      expect.stringContaining('min 10 acima do max 1'),
    ]);
  });
});

describe('painelsDaSecao', () => {
  const vendasCadastros = painel({
    id: 'vendas-padroes',
    secao: 'vendas-e-pedido',
    modulo: 'cadastros',
    acao: 'cadastros.parametro.gerir',
    rota: '/v1/cadastros/parametros/vendas-e-pedido',
    ordem: 2,
  });
  const vendasPedido = painel({
    id: 'vendas-numeracao',
    secao: 'vendas-e-pedido',
    modulo: 'pedido',
    acao: 'pedido.parametro.gerir',
    rota: '/v1/pedido/parametros/vendas-e-pedido',
    ordem: 1,
    aConfirmar: true,
  });
  const todos = [painel(), vendasCadastros, vendasPedido];

  it('devolve só os painéis da seção, ordenados, e nenhum módulo sem licença', () => {
    const r = painelsDaSecao('vendas-e-pedido', todos, ['cadastros', 'pedido']);
    expect(r.paineis.map((p) => p.id)).toEqual(['vendas-numeracao', 'vendas-padroes']);
    expect(r.modulosSemLicenca).toEqual([]);
  });

  it('tira os painéis do módulo sem licença e devolve o módulo para a faixa', () => {
    const r = painelsDaSecao('vendas-e-pedido', todos, ['cadastros']);
    expect(r.paineis.map((p) => p.id)).toEqual(['vendas-padroes']);
    expect(r.modulosSemLicenca).toEqual(['pedido']);
  });

  it('desempata a ordem pelo id e lista cada módulo sem licença uma vez', () => {
    const a = painel({ id: 'b', ordem: 1 });
    const b = painel({ id: 'a', ordem: 1 });
    expect(painelsDaSecao('integracao', [a, b], ['integracao-fdv']).paineis.map((p) => p.id)).toEqual([
      'a',
      'b',
    ]);
    expect(painelsDaSecao('integracao', [a, b], []).modulosSemLicenca).toEqual(['integracao-fdv']);
  });

  it('seção sem painel devolve listas vazias', () => {
    expect(painelsDaSecao('carteira', todos, ['cadastros'])).toEqual({ paineis: [], modulosSemLicenca: [] });
  });
});
