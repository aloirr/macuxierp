import { describe, expect, it } from 'vitest';
import type { EuResposta } from '@macuxierp/platform-sdk';
import { telaDaRota, escritaDeclarada } from '../../telas';
import { MANIFESTOS } from '../../manifestos';
import { montarMenu, resolverPagina } from '../../menu';
import { paginasDoMenu } from '../../paginas';
import {
  LISTA_ESTOQUE, PAGINAS_CADASTROS_OUTROS, ROTA_ESTOQUE, ROTA_OFICIAIS, ROTA_OFICIAIS_CEST, ROTA_OFICIAIS_CFOP, ROTA_OFICIAIS_IBGE, TABELAS_OFICIAIS_TELA, paginaEstoque,
} from './index';
import { formatarCest, formatarNcm } from './oficiais';
import { paginaCest, paginaCfop, paginaEstoque as paginaEstoqueDoModulo, paginaIbge, paginaNcm } from '@macuxierp/cadastros/web';
import { EDITAR_CONDICAO, LISTA_CONDICOES, NOVA_CONDICAO, parcelasDoTexto } from './condicoes';
import { telaFormulario } from '../../telas';

const FUSO = 'America/Manaus';
const ID = '3f1d5a07-7b0e-4a52-9d3c-4a6b8e2f1c70';
const modulos = [{ id: 'cadastros' as EuResposta['modulos'][number]['id'], menus: ['Estoque', 'Tabelas oficiais'] }];
const menu = (perfil: 'gerente' | 'vendedor') => montarMenu(modulos, MANIFESTOS, perfil);

describe('Estoque (T-0123, lote A)', () => {
  it('registra a lista só de leitura: sem Novo, sem linha clicável e sem escrita declarada', () => {
    expect(telaDaRota(ROTA_ESTOQUE)).toBe(LISTA_ESTOQUE);
    expect(LISTA_ESTOQUE.novo).toBeUndefined();
    expect(LISTA_ESTOQUE.rotaDaLinha).toBeUndefined();
    expect(escritaDeclarada('POST', '/v1/cadastros/estoque/movimentos')).toBe(false);
    expect(paginaEstoque.api).toBe('/v1/cadastros/estoque');
    expect(paginaEstoque.csv).toBe(false);
  });

  it('saldo em qtd4 sai com vírgula e milhar; filial e produto são filtros de cadastro (nome no lugar do UUID)', () => {
    const linha = LISTA_ESTOQUE.linha({ id: ID, filial_id: ID, produto_id: ID, quantidade: 12500000 }, FUSO);
    expect(linha).toMatchObject({ quantidade: '1.250', filial_id: ID });
    expect(LISTA_ESTOQUE.linha({ id: ID, filial_id: ID, produto_id: ID, quantidade: -5000 }, FUSO).quantidade).toBe('-0,5');
    expect(LISTA_ESTOQUE.filtrosTela.map((f) => [f.chave, f.tipo, f.fonte])).toEqual([
      ['filial_id', 'cadastro', '/v1/cadastros/filiais'], ['produto_id', 'cadastro', '/v1/cadastros/produtos'],
    ]);
    expect(LISTA_ESTOQUE.colunas('gerente', FUSO).find((c) => c.id === 'quantidade')?.tipo).toBe('numero');
  });

  it('a consulta da página aceita busca, filial, produto, limite e cursor', () => {
    expect(paginaEstoque.chaves).toEqual(expect.arrayContaining(['busca', 'filial_id', 'produto_id', 'cursor', 'limite']));
    expect(paginaEstoque.item.parse({ id: ID, filial_id: ID, produto_id: ID, quantidade: 10000 }).quantidade).toBe(10000);
  });
});

describe('RD-2437: as páginas do app vêm do módulo, sem cópia', () => {
  it('estoque: mesma rota, API, item e colunas do módulo (só o CSV fica desligado); colunas da tela saem do descritor', () => {
    expect(paginaEstoque.api).toBe(paginaEstoqueDoModulo.api);
    expect(paginaEstoque.item).toBe(paginaEstoqueDoModulo.item);
    expect(paginaEstoque.colunas).toBe(paginaEstoqueDoModulo.colunas);
    expect(LISTA_ESTOQUE.colunas('gerente', FUSO).map((c) => [c.id, c.rotulo])).toEqual(paginaEstoqueDoModulo.colunas.map((c) => [c.id, c.titulo]));
  });

  it('oficiais: API, item e colunas (id e título) do módulo; NCM e CEST com máscara, UF só nos municípios', () => {
    const modulo = [paginaNcm, paginaCest, paginaCfop, paginaIbge];
    TABELAS_OFICIAIS_TELA.forEach((t, i) => {
      expect(t.pagina.api).toBe(modulo[i]!.api);
      expect(t.pagina.item).toBe(modulo[i]!.item);
      expect(t.lista.colunas('gerente', FUSO).map((c) => [c.id, c.rotulo])).toEqual(modulo[i]!.colunas.map((c) => [c.id, c.titulo]));
    });
  });
});

describe('Tabelas oficiais (T-0123, lote A)', () => {
  it('quatro seções, cada uma com a API da própria tabela, só leitura', () => {
    expect(TABELAS_OFICIAIS_TELA.map((t) => [t.titulo, t.pagina.api])).toEqual([
      ['NCM', '/v1/cadastros/oficiais/ncm'], ['CEST', '/v1/cadastros/oficiais/cest'], ['CFOP', '/v1/cadastros/oficiais/cfop'], ['Municípios (IBGE)', '/v1/cadastros/oficiais/municipios'],
    ]);
    for (const t of TABELAS_OFICIAIS_TELA) {
      expect(telaDaRota(t.rota)).toBe(t.lista);
      expect(t.lista.tipo === 'lista' && t.lista.novo).toBeUndefined();
      expect(t.pagina.busca).toBe(true);
    }
    expect(escritaDeclarada('POST', '/v1/cadastros/oficiais/ncm')).toBe(false);
  });

  it('filtros: vigência em todas, UF só nos municípios', () => {
    const por = Object.fromEntries(TABELAS_OFICIAIS_TELA.map((t) => [t.rota, t.lista.filtrosTela.map((f) => f.chave)]));
    expect(por[ROTA_OFICIAIS]).toEqual(['data']);
    expect(por[ROTA_OFICIAIS_CEST]).toEqual(['data']);
    expect(por[ROTA_OFICIAIS_CFOP]).toEqual(['data']);
    expect(por[ROTA_OFICIAIS_IBGE]).toEqual(['uf', 'data']);
    expect(TABELAS_OFICIAIS_TELA[3]!.pagina.chaves).toEqual(expect.arrayContaining(['uf', 'data', 'busca', 'cursor']));
  });

  it('linhas formatadas: NCM com pontos, CEST com pontos, data civil em dd/mm/aaaa', () => {
    expect(formatarNcm('22021000')).toBe('2202.10.00');
    expect(formatarNcm('2202')).toBe('2202');
    expect(formatarCest('0300100')).toBe('03.001.00');
    const ncm = TABELAS_OFICIAIS_TELA[0]!.lista.linha({ id: ID, codigo: '22021000', descricao: 'Águas', vigencia_inicio: '2022-04-01', vigencia_fim: null }, FUSO);
    expect(ncm).toEqual({ codigo: '2202.10.00', descricao: 'Águas', vigencia_inicio: '01/04/2022', vigencia_fim: '' });
    const ibge = TABELAS_OFICIAIS_TELA[3]!.lista.linha({ id: ID, codigo: '1302603', nome: 'Manaus', uf: 'AM', vigencia_inicio: null }, FUSO);
    expect(ibge).toMatchObject({ codigo: '1302603', nome: 'Manaus', uf: 'AM' });
  });
});

describe('menu do cadastros (T-0123, lote A)', () => {
  it('Estoque e Tabelas oficiais saem do oculto: aparecem no menu e abrem na primeira seção', () => {
    const itens = menu('gerente').flatMap((m) => m.itens ?? []);
    const rotulos = JSON.stringify(itens);
    expect(rotulos).toContain('Estoque');
    expect(rotulos).toContain('Tabelas oficiais');
    expect(resolverPagina(menu('gerente'), ROTA_OFICIAIS_CFOP, 'gerente')?.pagina?.titulo).toBe('CFOP');
    expect(paginasDoMenu('cadastros', 'Tabelas oficiais', 'gerente').map((p) => p.titulo)).toEqual(['NCM', 'CEST', 'CFOP', 'Municípios (IBGE)']);
  });

  it('a rota antiga /cadastros/oficiais segue valendo (NCM) e as páginas pedem cadastros.ver', () => {
    expect(PAGINAS_CADASTROS_OUTROS.filter((p) => ['Estoque', 'Tabelas oficiais'].includes(p.menu)).every((p) => p.ver === 'cadastros.ver')).toBe(true);
    expect(PAGINAS_CADASTROS_OUTROS.map((p) => p.rota)).toContain('/cadastros/oficiais');
  });
});

describe('Condições de pagamento (T-0123, lote B) e o fim da Equipe e carteira (T-0151)', () => {
  const cond = { id: ID, codigo: 'C30', descricao: 'Boleto 30/60', forma_tpag: '15', prazos_dias: [30, 60], prazo_medio_dias: 45, inativo: false };

  it('registra lista, novo e edição; POST, PATCH e o DELETE do Excluir (inativa) declarados', () => {
    expect(telaDaRota('/cadastros/condicoes-pagamento')).toBe(LISTA_CONDICOES);
    expect(telaFormulario('/cadastros/condicoes-pagamento/novo')).toBe(NOVA_CONDICAO);
    expect(telaFormulario('/cadastros/condicoes-pagamento/:id')).toBe(EDITAR_CONDICAO);
    expect(escritaDeclarada('POST', '/v1/cadastros/condicoes-pagamento')).toBe(true);
    expect(escritaDeclarada('PATCH', `/v1/cadastros/condicoes-pagamento/${ID}`)).toBe(true);
    expect(escritaDeclarada('DELETE', `/v1/cadastros/condicoes-pagamento/${ID}`)).toBe(true);
    // T-0151 (ADR 0025): vendedor é usuário; a tela "Equipe e carteira" e o POST de vendedores saíram.
    expect(escritaDeclarada('POST', '/v1/cadastros/vendedores')).toBe(false);
    expect(escritaDeclarada('POST', '/v1/cadastros/carteira/transferir')).toBe(false);
  });

  it('parcelas num campo só: "30/60" vira lista; RN-CAD-15 vem do módulo; o POST leva inteiros', () => {
    expect(parcelasDoTexto('30/60, 90')).toEqual(['30', '60', '90']);
    const v = { codigo: 'C30', descricao: 'Boleto 30/60', forma_tpag: '15', parcelas: '30/60', prazo_medio_dias: '' };
    expect(NOVA_CONDICAO.validar(v, [], 'gerente')).toEqual({});
    expect(NOVA_CONDICAO.montar(v, [], 'gerente')).toMatchObject({ codigo: 'C30', forma_tpag: '15', prazos_dias: [30, 60], prazo_medio_dias: null });
    expect(NOVA_CONDICAO.validar({ ...v, parcelas: '30/x' }, [], 'gerente').parcelas).toBeTruthy();
    expect(NOVA_CONDICAO.validar({}, [], 'gerente')).toMatchObject({ codigo: expect.any(String), descricao: expect.any(String) });
    expect(NOVA_CONDICAO.campos.map((c) => c.nome)).toContain('parcelas');
  });

  it('edição: abre com as parcelas em texto e o PATCH leva só o que mudou', () => {
    const { valores, original } = EDITAR_CONDICAO.edicao!.abrir(cond);
    expect(valores).toMatchObject({ codigo: 'C30', parcelas: '30/60', prazo_medio_dias: '45' });
    expect(EDITAR_CONDICAO.edicao!.montarPatch(valores, original, 'gerente')).toBeNull();
    expect(EDITAR_CONDICAO.edicao!.montarPatch({ ...valores, descricao: 'Boleto 30/60 dias' }, original, 'gerente')).toEqual({ descricao: 'Boleto 30/60 dias' });
  });

  it('T-0158: Financ. (%) em 1 coluna; % vira bp no POST e no PATCH; erro na chave ajuste_pct; coluna numérica na lista', () => {
    const v = { codigo: 'C30', descricao: 'Boleto 30/60', forma_tpag: '15', parcelas: '30/60', prazo_medio_dias: '' };
    expect(NOVA_CONDICAO.campos.find((c) => c.nome === 'ajuste_pct')).toMatchObject({ colunas: 1 });
    // os 6 campos fecham uma linha de 12 colunas (regra 11): 2+3+2+2+2+1
    const larg = (n: string) => NOVA_CONDICAO.campos.find((c) => c.nome === n);
    expect([larg('codigo')?.colunas, larg('descricao')?.colunas, larg('forma_tpag')?.colunas, larg('parcelas')?.colunas, larg('prazo_medio_dias')?.colunas]).toEqual([2, 3, 2, 2, 2]);
    expect(larg('ajuste_pct')).toMatchObject({ rotulo: 'Financ. (%)' });
    expect(NOVA_CONDICAO.tamanho).toBe('grande');
    // dicas embaixo viram marcador dentro do campo
    expect(larg('parcelas')).toMatchObject({ marcador: '30/60/90' });
    expect(larg('prazo_medio_dias')).toMatchObject({ marcador: 'Automático' });
    expect(larg('parcelas')?.ajuda).toBeUndefined();
    expect(larg('prazo_medio_dias')?.ajuda).toBeUndefined();
    const seis = ['codigo', 'descricao', 'forma_tpag', 'parcelas', 'prazo_medio_dias', 'ajuste_pct'];
    expect(NOVA_CONDICAO.campos.filter((c) => seis.includes(c.nome)).reduce((s, c) => s + Number(c.colunas ?? 0), 0)).toBe(12);
    expect(NOVA_CONDICAO.montar({ ...v, ajuste_pct: '+2,00' }, [], 'gerente')).toMatchObject({ ajuste_pct_bp: 200 });
    expect(NOVA_CONDICAO.validar({ ...v, ajuste_pct: 'abc' }, [], 'gerente').ajuste_pct).toBeTruthy();
    const { valores, original } = EDITAR_CONDICAO.edicao!.abrir({ ...cond, ajuste_pct_bp: 200 });
    expect(valores.ajuste_pct).toBe('+2,00');
    expect(EDITAR_CONDICAO.edicao!.montarPatch(valores, original, 'gerente')).toBeNull();
    expect(EDITAR_CONDICAO.edicao!.montarPatch({ ...valores, ajuste_pct: '-5,5' }, original, 'gerente')).toEqual({ ajuste_pct_bp: -550 });
    expect(LISTA_CONDICOES.colunas('gerente', FUSO).map((c) => c.id)).toContain('ajuste_pct_bp');
  });

  it('lista das condições: colunas do descritor, selo de situação e rota da linha', () => {
    expect(LISTA_CONDICOES.colunas('gerente', FUSO).map((c) => c.id)).toEqual(expect.arrayContaining(['codigo', 'descricao', 'forma_tpag', 'prazos_dias', 'inativo']));
    expect(LISTA_CONDICOES.rotaDaLinha?.(cond)).toBe(`/cadastros/condicoes-pagamento/${ID}`);
    expect(LISTA_CONDICOES.novo).toMatchObject({ criar: 'cadastros.condicao_pagamento.editar' });
  });

  it('T-0151: a tela Equipe e carteira saiu; a rota fica oculta do menu e redireciona 308 para /parametros/carteira (rotas-bko, T-0152)', () => {
    expect(telaDaRota('/cadastros/equipe')).toBeUndefined();
    expect(telaDaRota('/cadastros/equipe/transferir')).toBeUndefined();
    expect(telaDaRota('/cadastros/equipe/:id')).toBeUndefined();
    expect(PAGINAS_CADASTROS_OUTROS.some((p) => p.menu === 'Equipe e carteira')).toBe(false);
    const rotulos = JSON.stringify(montarMenu([{ id: 'cadastros' as EuResposta['modulos'][number]['id'], menus: ['Condições de pagamento', 'Equipe e carteira'] }], MANIFESTOS, 'administrador'));
    expect(rotulos).toContain('Condições de pagamento');
    expect(rotulos).not.toContain('Equipe e carteira');
    expect(paginasDoMenu('cadastros', 'Equipe e carteira', 'administrador')).toEqual([]);
  });
});
