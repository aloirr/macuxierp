import { describe, expect, it } from 'vitest';
import {
  TEXTOS_CARTEIRA, alternarLinha, alternarTodos, cidadeUf, estadoDaMarca, podarSelecao, quandoDoMovimento, rotuloVendedor, textoMovimento, textoSelecao, tituloTransferir,
} from './carteira';
import { caminhoEscrita, consultaCarteira, consultaClientesParaAcrescentar, consultaHistorico, consultaResumo, consultaVendedores, idValido } from './carteira-api';

const U = '11111111-1111-4111-8111-111111111111';
const V = '22222222-2222-4222-8222-222222222222';
const resumo = (id: string, nome: string) => ({ id, nome, external_id: null });

describe('T-0152 PR 10b: textos e seleção da carteira', () => {
  it('faixa "3 selecionados · 6 de 14" e "Nenhum selecionado" sem marca', () => {
    expect(textoSelecao(3, { encontrados: 6, total: 14 })).toBe('3 selecionados · 6 de 14');
    expect(textoSelecao(1, { encontrados: 1, total: 1 })).toBe('1 selecionado · 1 de 1');
    expect(textoSelecao(0, { encontrados: 6, total: 14 })).toBe('Nenhum selecionado · 6 de 14');
    expect(textoSelecao(2, null)).toBe('2 selecionados');
  });

  it('título da janela no singular e no plural, com a origem', () => {
    expect(tituloTransferir(3, 'Fulano de Tal')).toBe('Transferir 3 clientes de Fulano de Tal para');
    expect(tituloTransferir(1, 'Fulano de Tal')).toBe('Transferir 1 cliente de Fulano de Tal para');
  });

  it('rótulo do vendedor traz o perfil e avisa quem não acessa o sistema', () => {
    expect(rotuloVendedor({ nome: 'Fulano de Tal', perfil: 'vendedor', acessa_sistema: true })).toBe('Fulano de Tal · Vendedor');
    expect(rotuloVendedor({ nome: 'Rui', perfil: 'vendedor', acessa_sistema: false })).toBe('Rui · Vendedor · Sem acesso ao sistema');
    expect(rotuloVendedor({ nome: 'X', perfil: 'perfil-novo', acessa_sistema: true })).toBe('X · perfil-novo');
  });

  it('seleção: linha, todos (só da lista carregada), indeterminado e poda', () => {
    const ids = ['a', 'b', 'c'];
    let s = alternarLinha(new Set(), 'a');
    expect(estadoDaMarca(s, ids)).toBe('alguns');
    s = alternarTodos(s, ids);
    expect(estadoDaMarca(s, ids)).toBe('todos');
    s = alternarTodos(s, ids);
    expect(estadoDaMarca(s, ids)).toBe('nenhum');
    expect(alternarLinha(alternarLinha(new Set(), 'a'), 'a').size).toBe(0);
    expect([...podarSelecao(new Set(['a', 'z']), ids)]).toEqual(['a']);
    expect(estadoDaMarca(new Set(), [])).toBe('nenhum');
  });

  it('Cidade/UF sem barra sobrando', () => {
    expect(cidadeUf({ cidade: 'Manaus', uf: 'AM' })).toBe('Manaus/AM');
    expect(cidadeUf({ cidade: null, uf: 'AM' })).toBe('AM');
    expect(cidadeUf({ cidade: null, uf: null })).toBe('—');
  });

  it('histórico: o texto muda conforme o vendedor aberto recebeu ou passou', () => {
    const rui = resumo(U, 'Rui Almeida');
    const paula = resumo(V, 'Paula Nogueira');
    expect(textoMovimento({ movimento: 'transferir', de: rui, para: paula }, V)).toBe('Recebeu de Rui Almeida');
    expect(textoMovimento({ movimento: 'transferir', de: rui, para: paula }, U)).toBe('Passou para Paula Nogueira');
    expect(textoMovimento({ movimento: 'acrescentar', de: null, para: paula }, V)).toBe('Recebeu clientes sem vendedor');
    expect(textoMovimento({ movimento: 'acrescentar', de: rui, para: paula }, V)).toBe('Recebeu de Rui Almeida');
    expect(textoMovimento({ movimento: 'retirar', de: paula, para: null }, V)).toBe('Retirou da carteira');
    expect(textoMovimento({ movimento: 'cadastro', de: null, para: paula }, V)).toBe('Recebeu no cadastro');
  });

  it('data do movimento no fuso da empresa (UTC de madrugada ainda é o dia anterior em Manaus)', () => {
    expect(quandoDoMovimento('2026-11-03T02:30:00.000Z', 'America/Manaus')).toBe('02/11/2026');
    expect(quandoDoMovimento('2026-11-03T12:00:00.000Z', 'America/Manaus')).toBe('03/11/2026');
  });

  it('os textos fixos da simulação', () => {
    expect(TEXTOS_CARTEIRA.transferirSelecionados).toBe('Transferir selecionados');
    expect(TEXTOS_CARTEIRA.acrescentarCliente).toBe('Acrescentar cliente');
    expect(TEXTOS_CARTEIRA.retirarSelecionados).toBe('Retirar selecionados');
    expect(TEXTOS_CARTEIRA.janelaCancelar).toBe('Cancelar');
  });
});

describe('T-0152 PR 10b: consultas e caminhos de API (contrato da T-0151)', () => {
  it('lista, resumo e histórico: busca e cursor só quando válidos, sempre na consulta e nunca no caminho', () => {
    expect(consultaCarteira()).toBe('limite=50');
    expect(consultaCarteira({ busca: ' padaria ', cursor: V })).toBe(`busca=padaria&limite=50&cursor=${V}`);
    expect(consultaCarteira({ cursor: '../x' })).toBe('limite=50');
    expect(consultaResumo('rio negro')).toBe('?busca=rio+negro');
    expect(consultaResumo()).toBe('');
    expect(consultaResumo('   ')).toBe('');
    expect(consultaHistorico()).toBe('limite=20');
    expect(consultaHistorico(V)).toBe(`limite=20&cursor=${V}`);
  });

  it('escrita: transferir, acrescentar e retirar na rota do vendedor (ROTAS_CARTEIRA)', () => {
    expect(caminhoEscrita('transferir', U)).toBe(`/v1/cadastros/carteira/${U}/transferir`);
    expect(caminhoEscrita('acrescentar', U)).toBe(`/v1/cadastros/carteira/${U}/acrescentar`);
    expect(caminhoEscrita('retirar', U)).toBe(`/v1/cadastros/carteira/${U}/retirar`);
  });

  it('vendedores: resumo do core com perfil=vendedor; clientes para acrescentar pela lista do cadastros', () => {
    expect(consultaVendedores('ana')).toBe('perfil=vendedor&busca=ana&limite=20');
    expect(consultaVendedores()).toBe('perfil=vendedor&limite=20');
    expect(consultaClientesParaAcrescentar('Mini Box')).toBe('busca=Mini+Box&limite=20');
  });

  it('busca longa é recortada e id só vale como UUID inteiro', () => {
    expect(consultaVendedores('a'.repeat(200))).toContain(`busca=${'a'.repeat(80)}&`);
    expect(idValido(U)).toBe(true);
    for (const x of ['', 'abc', `${U}/../x`, `${U}?x=1`, 5, null]) expect(idValido(x)).toBe(false);
  });
});
