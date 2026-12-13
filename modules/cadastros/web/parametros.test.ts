import { validarDescritores } from '@macuxierp/platform-sdk/parametros-tela';
import { describe, expect, it } from 'vitest';
import { criarPluginCadastros } from '../api';
import { dependenciasEmMemoria } from '../api/memoria';
import { CAMPOS_OBRIGATORIOS_CLIENTE, CAMPOS_OBRIGATORIOS_PRODUTO, LinhaFilialFaturamento, ParametrosCadastros, ParametrosFaturamentoENfe, ParametrosVendasEPedido } from '../contracts';
import { PARAMETROS_CADASTROS } from './parametros';

const ESQUEMA = { 'vendas-e-pedido': ParametrosVendasEPedido, 'faturamento-e-nfe': ParametrosFaturamentoENfe, cadastros: ParametrosCadastros } as const;

describe('painéis de Parâmetros do cadastros (T-0152)', () => {
  it('o descritor é válido para o SDK (seção, dono, ação, rota e grade de 12 colunas)', () => {
    expect(validarDescritores(PARAMETROS_CADASTROS)).toEqual([]);
  });
  it('cada painel aponta para uma rota GET e PUT que o plugin tem, com a ação cadastros.parametro.gerir', () => {
    const rotas = criarPluginCadastros(dependenciasEmMemoria().deps).rotas;
    for (const p of PARAMETROS_CADASTROS) {
      const caminho = p.rota.replace('/v1/cadastros', '');
      for (const metodo of ['GET', 'PUT']) {
        expect(rotas.find((r) => r.metodo === metodo && r.caminho === caminho)?.acao, `${p.id} ${metodo}`).toBe(p.acao);
      }
    }
  });
  it('cada campo do painel é um campo do contrato da seção, e a tabela por filial traz as colunas da linha', () => {
    for (const p of PARAMETROS_CADASTROS) {
      const campos = Object.keys(ESQUEMA[p.secao as keyof typeof ESQUEMA].shape);
      for (const c of p.campos) expect(campos, `${p.id}.${c.chave}`).toContain(c.chave);
    }
    const tabela = PARAMETROS_CADASTROS.flatMap((p) => p.campos).find((c) => c.tipo === 'tabela-por-filial')!;
    expect(tabela.colunasFilial!.map((c) => c.chave).sort()).toEqual(Object.keys(LinhaFilialFaturamento.shape).filter((k) => k !== 'filial_id').sort());
  });
  it('RN-CAD-14: as caixas de obrigatoriedade são exatamente os campos parametrizáveis do contrato', () => {
    const caixas = (id: string) => PARAMETROS_CADASTROS.find((p) => p.id === id)!.campos[0]!.opcoes!.map((o) => o.valor);
    expect(caixas('cadastros-obrigatorios-cliente')).toEqual([...CAMPOS_OBRIGATORIOS_CLIENTE]);
    expect(caixas('cadastros-obrigatorios-produto')).toEqual([...CAMPOS_OBRIGATORIOS_PRODUTO]);
  });
  it('o painel com parâmetro novo (cliente novo) leva o selo "a confirmar"; o dos padrões que já existem, não', () => {
    const selo = (id: string) => PARAMETROS_CADASTROS.find((p) => p.id === id)!.aConfirmar === true;
    expect(selo('vendas-e-pedido-cliente-novo')).toBe(true);
    expect(selo('vendas-e-pedido-padroes')).toBe(false);
  });
  it('V2: Padrões (8 col, filial 8 col) e Cliente novo (4 col) fecham 12 colunas sem truncar filial', () => {
    const padroes = PARAMETROS_CADASTROS.find((p) => p.id === 'vendas-e-pedido-padroes')!;
    const clienteNovo = PARAMETROS_CADASTROS.find((p) => p.id === 'vendas-e-pedido-cliente-novo')!;
    expect(padroes.colunas).toBe(8);
    expect(clienteNovo.colunas).toBe(4);
    expect(padroes.campos.find((c) => c.chave === 'filial_padrao_id')?.colunas).toBe(8);
    expect(padroes.campos.reduce((s, c) => s + c.colunas, 0)).toBe(12);
  });
});
