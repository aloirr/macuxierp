/** Descritores dos painéis do faturamento em Parâmetros (T-0152): válidos no SDK, iguais ao contrato da API e com selo "a confirmar" nos propostos. */
import { PERMISSOES } from '@macuxierp/platform-sdk';
import { painelsDaSecao, validarDescritores } from '@macuxierp/platform-sdk/parametros-tela';
import { describe, expect, it } from 'vitest';
import { CST_PIS_COFINS_SIMPLES_PADRAO, NATUREZA_OPERACAO_PADRAO, ParametrosFaturamentoENfe, ParametrosFiscalFaturamento } from '../contracts';
import { PAINEIS_PARAMETROS_FATURAMENTO as PAINEIS } from './parametros';
import { PAGINAS_FATURAMENTO } from './paginas';

describe('painéis de Parâmetros do faturamento', () => {
  it('RN-CORE-02: passam em validarDescritores (seção, dono, ação do módulo, rota /v1/faturamento/, grade de 12 colunas)', () => {
    expect(validarDescritores(PAINEIS)).toEqual([]);
    for (const p of PAINEIS) expect(PERMISSOES[p.acao]).toBeDefined();
  });

  it('cada campo do painel é um campo do contrato da seção, e o padrão legível é o `.default()` do contrato (N8 a)', () => {
    const contratos = { 'faturamento-e-nfe': ParametrosFaturamentoENfe, fiscal: ParametrosFiscalFaturamento } as const;
    for (const p of PAINEIS) {
      const esquema = contratos[p.secao as keyof typeof contratos];
      expect(p.rota).toBe(`/v1/faturamento/parametros/${p.secao}`);
      for (const c of p.campos) expect(Object.keys(esquema.shape), `${p.id}.${c.chave}`).toContain(c.chave);
    }
    const campo = (id: string, chave: string) => PAINEIS.find((p) => p.id === id)?.campos.find((c) => c.chave === chave);
    expect(campo('faturamento-e-nfe-padroes', 'natureza_operacao')?.valorPadrao).toBe(NATUREZA_OPERACAO_PADRAO);
    expect(campo('fiscal-padroes', 'cst_pis_cofins_simples')?.valorPadrao).toBe(CST_PIS_COFINS_SIMPLES_PADRAO);
    expect(campo('fiscal-padroes', 'cst_pis_cofins_simples')?.opcoes?.map((o) => o.valor)).toContain(CST_PIS_COFINS_SIMPLES_PADRAO);
  });

  it('selo "a confirmar" só nos painéis com parâmetro proposto (natureza e CST); a bandeira já existia (T-0088) e não leva selo', () => {
    expect(PAINEIS.filter((p) => p.aConfirmar).map((p) => p.id)).toEqual(['faturamento-e-nfe-padroes', 'fiscal-padroes']);
  });

  it('a seção entrega a parte do faturamento só com licença; sem ela vira a faixa "não licenciado"', () => {
    expect(painelsDaSecao('faturamento-e-nfe', PAINEIS, ['core', 'faturamento']).paineis.map((p) => p.id)).toEqual(['faturamento-e-nfe-bandeira', 'faturamento-e-nfe-padroes']);
    expect(painelsDaSecao('fiscal', PAINEIS, ['core'])).toEqual({ paineis: [], modulosSemLicenca: ['faturamento'] });
  });

  it('MENOS É MAIS: os painéis de uma seção cabem lado a lado na grade de 12 colunas', () => {
    expect(PAINEIS.filter((p) => p.secao === 'faturamento-e-nfe').reduce((t, p) => t + p.colunas, 0)).toBeLessThanOrEqual(12);
  });

  it('Parâmetros não vira item novo do menu do faturamento (a seção é do shell)', () => {
    expect(PAGINAS_FATURAMENTO.some((p) => p.rota.includes('parametros'))).toBe(false);
  });
});
