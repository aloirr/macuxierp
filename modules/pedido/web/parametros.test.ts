import { validarDescritores } from '@macuxierp/platform-sdk/parametros-tela';
import { describe, expect, it } from 'vitest';
import { ParametrosVendasEPedido } from '../contracts';
import { PAINEIS_PARAMETROS_PEDIDO } from './parametros';

describe('painel de parâmetros do pedido (T-0152, RN-PED-08)', () => {
  it('passa na validação do SDK (seção, dono, ação, rota e colunas)', () => {
    expect(validarDescritores(PAINEIS_PARAMETROS_PEDIDO)).toEqual([]);
  });
  it('os campos do painel são os do contrato, e o painel é o proposto (selo "a confirmar") do dono pedido', () => {
    const [painel] = PAINEIS_PARAMETROS_PEDIDO;
    expect(painel).toMatchObject({ secao: 'vendas-e-pedido', modulo: 'pedido', acao: 'pedido.parametro.gerir', aConfirmar: true, rota: '/v1/pedido/parametros/vendas-e-pedido' });
    expect(painel?.campos.map((c) => c.chave).sort()).toEqual(Object.keys(ParametrosVendasEPedido.shape).sort());
  });
  it('o padrão do contrato é o comportamento de hoje: sem prefixo e número inicial 1 (o contador manda)', () => {
    expect(ParametrosVendasEPedido.parse({})).toEqual({ prefixo: '', numero_inicial: 1, frete_modalidade_padrao: 'CIF' });
  });
  it('ACH-3B-10 / V2: nenhum título, rótulo ou texto de ajuda expõe código técnico interno (RN-*/T-*/RD-*) e o painel fecha 12 colunas', () => {
    const padraoCodigoInterno = /\b(RN-[A-Z]+-\d+|T-\d{4}|RD-\d{3,4})\b/;
    for (const painel of PAINEIS_PARAMETROS_PEDIDO) {
      expect(painel.titulo).not.toMatch(padraoCodigoInterno);
      expect(painel.colunas).toBe(12);
      expect(painel.campos.reduce((s, c) => s + c.colunas, 0)).toBe(12);
      for (const campo of painel.campos) {
        expect(campo.rotulo).not.toMatch(padraoCodigoInterno);
        if (campo.ajuda) expect(campo.ajuda).not.toMatch(padraoCodigoInterno);
        if (campo.valorPadrao) expect(campo.valorPadrao).not.toMatch(padraoCodigoInterno);
        for (const op of campo.opcoes ?? []) expect(op.rotulo).not.toMatch(padraoCodigoInterno);
      }
    }
  });
});
