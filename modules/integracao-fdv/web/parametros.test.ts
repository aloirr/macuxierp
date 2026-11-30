import { describe, expect, it } from 'vitest';
import { painelsDaSecao, validarDescritores } from '@macuxierp/platform-sdk/parametros-tela';
import { ParametrosFiscalIntegracao, ParametrosIntegracao } from '../contracts';
import { PAINEIS_PARAMETROS_INTEGRACAO_FDV } from './parametros';

describe('painéis de Parâmetros do integracao-fdv (ADR 0026; T-0152)', () => {
  it('RN-CORE-02: os descritores passam em validarDescritores (seção dona, ação do módulo, rota /v1/integracao-fdv, colunas de 1 a 12)', () => {
    expect(validarDescritores(PAINEIS_PARAMETROS_INTEGRACAO_FDV)).toEqual([]);
    for (const p of PAINEIS_PARAMETROS_INTEGRACAO_FDV) expect(p.acao, p.id).toBe('integracao-fdv.parametro.gerir');
  });

  it('RN-INF-02: cada campo do painel existe no contrato da rota dele, com a mesma faixa', () => {
    const contrato: Record<string, Record<string, unknown>> = {
      '/v1/integracao-fdv/parametros/integracao': ParametrosIntegracao.shape,
      '/v1/integracao-fdv/parametros/fiscal': ParametrosFiscalIntegracao.shape,
    };
    for (const p of PAINEIS_PARAMETROS_INTEGRACAO_FDV) {
      for (const c of p.campos) expect(Object.keys(contrato[p.rota]!), `${p.id}.${c.chave}`).toContain(c.chave);
    }
    const lote = PAINEIS_PARAMETROS_INTEGRACAO_FDV.flatMap((p) => p.campos).find((c) => c.chave === 'limite_registros_lote')!;
    expect(ParametrosIntegracao.safeParse({ limite_registros_lote: lote.max }).success).toBe(true);
    expect(ParametrosIntegracao.safeParse({ limite_registros_lote: lote.max! + 1 }).success).toBe(false);
    const freq = PAINEIS_PARAMETROS_INTEGRACAO_FDV.flatMap((p) => p.campos).find((c) => c.chave === 'frequencia_busca_s')!;
    expect(ParametrosIntegracao.safeParse({ frequencia_busca_s: freq.min }).success).toBe(true);
    expect(ParametrosIntegracao.safeParse({ frequencia_busca_s: freq.min! - 1 }).success).toBe(false);
  });

  it('RN-CORE-02: sem a licença do módulo os painéis somem e a seção mostra a faixa; com a licença, a ordem do desenho (lote, pedidos)', () => {
    expect(painelsDaSecao('integracao', PAINEIS_PARAMETROS_INTEGRACAO_FDV, ['core']).modulosSemLicenca).toEqual(['integracao-fdv']);
    expect(painelsDaSecao('integracao', PAINEIS_PARAMETROS_INTEGRACAO_FDV, ['core']).paineis).toEqual([]);
    expect(painelsDaSecao('integracao', PAINEIS_PARAMETROS_INTEGRACAO_FDV, ['integracao-fdv']).paineis.map((p) => p.titulo)).toEqual(['Envio ao FDV', 'Pedidos do FDV']);
    expect(painelsDaSecao('fiscal', PAINEIS_PARAMETROS_INTEGRACAO_FDV, ['integracao-fdv']).paineis.map((p) => p.titulo)).toEqual(['Retorno ao FDV']);
  });

  it('T-0152 (P5): o painel com parâmetro proposto (frequência de busca) leva o selo "a confirmar"; os que já existiam não', () => {
    expect(PAINEIS_PARAMETROS_INTEGRACAO_FDV.filter((p) => p.aConfirmar).map((p) => p.id)).toEqual(['integracao-pedidos-do-fdv']);
  });
});
