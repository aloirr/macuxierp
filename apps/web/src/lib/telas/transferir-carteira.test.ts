/** Transferir carteira (T-0151, ADR 0025): quem vê a ação (RN-CAD-21, H5), validação, corpo, 403/422 e contagem "6 de 14". */
import { describe, expect, it } from 'vitest';
import {
  CarteiraResumo, ESCRITAS_CARTEIRA, LEITURAS_CARTEIRA, MENSAGENS_CARTEIRA, caminhoDaCarteira, caminhoDoResumoDaCarteira, caminhoDosVendedores, caminhoTransferir, consulta, contagemDaCarteira,
  corpoTransferirCarteira, podeTransferirCarteira, textoDoErroDaCarteira, tituloDaTransferencia, validarTransferirCarteira,
} from './transferir-carteira';

const ID = '3f1d5a07-7b0e-4a52-9d3c-4a6b8e2f1c70';
const DESTINO = '8a2b4c6d-1e3f-4a5b-9c7d-0e1f2a3b4c5d';
const SUP = '11111111-1111-4111-8111-111111111111';
const GER = '22222222-2222-4222-8222-222222222222';
const OUTRO = '33333333-3333-4333-8333-333333333333';

describe('quem vê "Transferir carteira" (RN-CAD-21, H5)', () => {
  const vendedor = { perfil: 'vendedor', superior: { id: SUP }, gerente: { id: GER } };
  it('só o vendedor tem carteira: nenhum outro perfil de origem oferece a ação', () => {
    for (const perfil of ['supervisor', 'gerente', 'faturista', 'administrativo', 'leitura', 'administrador']) expect(podeTransferirCarteira({ perfil: 'administrador' }, { perfil }), perfil).toBe(false);
  });
  it('administrador: qualquer carteira', () => {
    expect(podeTransferirCarteira({ perfil: 'administrador' }, { perfil: 'vendedor' })).toBe(true);
    expect(podeTransferirCarteira({ id: OUTRO, perfil: 'administrador' }, vendedor)).toBe(true);
  });
  it('supervisor: só o vendedor que o tem como superior', () => {
    expect(podeTransferirCarteira({ id: SUP, perfil: 'supervisor' }, vendedor)).toBe(true);
    expect(podeTransferirCarteira({ id: OUTRO, perfil: 'supervisor' }, vendedor)).toBe(false);
    expect(podeTransferirCarteira({ id: GER, perfil: 'supervisor' }, vendedor)).toBe(false); // o gerente herdado não dá ao supervisor o direito
  });
  it('gerente: o vendedor da equipe dele (superior direto ou gerente herdado); fora da equipe, não', () => {
    expect(podeTransferirCarteira({ id: GER, perfil: 'gerente' }, vendedor)).toBe(true);
    expect(podeTransferirCarteira({ id: GER, perfil: 'gerente' }, { perfil: 'vendedor', superior: { id: GER } })).toBe(true);
    expect(podeTransferirCarteira({ id: OUTRO, perfil: 'gerente' }, vendedor)).toBe(false);
  });
  it('sem o id do ator, a lista que a API devolve já é da equipe (RN-CORE-47): vale o perfil', () => {
    expect(podeTransferirCarteira({ perfil: 'gerente' }, vendedor)).toBe(true);
    expect(podeTransferirCarteira({ perfil: 'supervisor' }, vendedor)).toBe(true);
  });
  it('vendedor, faturista, fiscal, administrativo e leitura não transferem carteira', () => {
    for (const perfil of ['vendedor', 'faturista', 'fiscal', 'administrativo', 'leitura', 'analista_implantacao']) expect(podeTransferirCarteira({ id: SUP, perfil }, vendedor), perfil).toBe(false);
  });
});

describe('validação e corpo', () => {
  it('RN-CAD-21: destino obrigatório e diferente da origem', () => {
    expect(validarTransferirCarteira({ usuarioOrigemId: ID, destinoId: '' })).toBe(MENSAGENS_CARTEIRA.semDestino);
    expect(validarTransferirCarteira({ usuarioOrigemId: ID, destinoId: ID })).toBe(MENSAGENS_CARTEIRA.mesmoVendedor);
    expect(validarTransferirCarteira({ usuarioOrigemId: ID, destinoId: DESTINO })).toBeNull();
  });
  it('carteira inteira = sem `cliente_ids`; selecionados = lista sem repetição', () => {
    expect(corpoTransferirCarteira({ destinoId: DESTINO })).toEqual({ para_usuario_id: DESTINO });
    expect(corpoTransferirCarteira({ destinoId: DESTINO, clienteIds: [] })).toEqual({ para_usuario_id: DESTINO });
    expect(corpoTransferirCarteira({ destinoId: DESTINO, clienteIds: [SUP, SUP, GER] })).toEqual({ para_usuario_id: DESTINO, cliente_ids: [SUP, GER] });
  });
  it('403 = fora da equipe, texto fixo; 422 traz a mensagem pronta da API; vazio cai no texto de falha', () => {
    expect(textoDoErroDaCarteira({ status: 403, mensagem: 'Forbidden' })).toBe(MENSAGENS_CARTEIRA.fora);
    expect(textoDoErroDaCarteira({ status: 422, mensagem: 'Origem e destino são o mesmo vendedor.' })).toBe('Origem e destino são o mesmo vendedor.');
    expect(textoDoErroDaCarteira({ status: 500, mensagem: ' ' })).toBe(MENSAGENS_CARTEIRA.falha);
  });
});

describe('rotas, consulta e contagem', () => {
  it('rotas da carteira por usuário (ROTAS_CARTEIRA) e a consulta só com o que tem valor', () => {
    expect(caminhoDaCarteira(ID)).toBe(`/v1/cadastros/carteira/${ID}`);
    expect(caminhoDoResumoDaCarteira(ID)).toBe(`/v1/cadastros/carteira/${ID}/resumo`);
    expect(caminhoTransferir(ID)).toBe(`/v1/cadastros/carteira/${ID}/transferir`);
    expect(consulta({ busca: ' bar ', limite: 50, cursor: undefined, x: '' })).toBe('?busca=bar&limite=50');
    expect(consulta({})).toBe('');
    expect(caminhoDosVendedores('ana')).toBe('/v1/core/usuarios/resumo?perfil=vendedor&busca=ana&limite=50');
  });
  it('as escritas e leituras declaradas cobrem todas as rotas da carteira (e só elas)', () => {
    expect(ESCRITAS_CARTEIRA.map((e) => e.caminho.split('/').pop())).toEqual(['transferir', 'acrescentar', 'retirar']);
    expect(LEITURAS_CARTEIRA.every((l) => l.comConsulta)).toBe(true);
  });
  it('"6 de 14" só quando a busca filtra; sem busca, o total', () => {
    const r = CarteiraResumo.parse({ total: 14, encontrados: 6, bloqueados: 1 });
    expect(contagemDaCarteira(r, true)).toBe('6 de 14');
    expect(contagemDaCarteira(r, false)).toBe('14 clientes');
    expect(contagemDaCarteira({ total: 1, encontrados: 1, bloqueados: 0 }, true)).toBe('1 cliente');
  });
  it('título da janela: a quantidade escolhida ou, sem escolha, a carteira inteira', () => {
    expect(tituloDaTransferencia({ clienteIds: [SUP, GER, OUTRO], total: 14, origem: 'Fulano de Tal' })).toBe('Transferir 3 clientes de Fulano de Tal para');
    expect(tituloDaTransferencia({ total: 14, origem: 'Fulano de Tal' })).toBe('Transferir 14 clientes de Fulano de Tal para');
    expect(tituloDaTransferencia({ clienteIds: [SUP], total: null, origem: 'Fulano de Tal' })).toBe('Transferir 1 cliente de Fulano de Tal para');
    expect(tituloDaTransferencia({ total: null, origem: 'Fulano de Tal' })).toBe('Transferir a carteira de Fulano de Tal para');
  });
});
