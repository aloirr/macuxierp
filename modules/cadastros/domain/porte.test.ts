import { describe, expect, it } from 'vitest';
import { OPCOES_PORTE_EMPRESA, ROTULO_PORTE_EMPRESA, normalizarPorteEmpresa } from './porte';

describe('normalizarPorteEmpresa e opções padronizadas de porte', () => {
  it('identifica MEI pelo regimeReceita ou pelo texto de porte', () => {
    expect(normalizarPorteEmpresa(null, 'mei')).toBe('MEI');
    expect(normalizarPorteEmpresa('MICRO EMPRESA', 'mei')).toBe('MEI');
    expect(normalizarPorteEmpresa('MEI', null)).toBe('MEI');
    expect(normalizarPorteEmpresa('Microempreendedor Individual', null)).toBe('MEI');
  });

  it('identifica ME a partir das variações da Receita (01, ME, Micro Empresa, Microempresa)', () => {
    expect(normalizarPorteEmpresa('ME', null)).toBe('ME');
    expect(normalizarPorteEmpresa('01', null)).toBe('ME');
    expect(normalizarPorteEmpresa('Micro Empresa', 'simples')).toBe('ME');
    expect(normalizarPorteEmpresa('MICROEMPRESA', null)).toBe('ME');
  });

  it('identifica EPP a partir das variações da Receita (03, EPP, Empresa de Pequeno Porte)', () => {
    expect(normalizarPorteEmpresa('EPP', null)).toBe('EPP');
    expect(normalizarPorteEmpresa('03', null)).toBe('EPP');
    expect(normalizarPorteEmpresa('EMPRESA DE PEQUENO PORTE', 'simples')).toBe('EPP');
    expect(normalizarPorteEmpresa('Pequeno Porte', null)).toBe('EPP');
  });

  it('identifica DEMAIS a partir de Demais, Médio, Grande e código 05', () => {
    expect(normalizarPorteEmpresa('DEMAIS', null)).toBe('DEMAIS');
    expect(normalizarPorteEmpresa('Demais', 'normal')).toBe('DEMAIS');
    expect(normalizarPorteEmpresa('05', null)).toBe('DEMAIS');
    expect(normalizarPorteEmpresa('Médio porte', null)).toBe('DEMAIS');
    expect(normalizarPorteEmpresa('Grande empresa', null)).toBe('DEMAIS');
  });

  it('devolve string vazia quando porte está ausente ou não reconhecido', () => {
    expect(normalizarPorteEmpresa(null, null)).toBe('');
    expect(normalizarPorteEmpresa('', 'simples')).toBe('');
    expect(normalizarPorteEmpresa('Não informado', 'normal')).toBe('');
    expect(normalizarPorteEmpresa('PRIMEIRO', null)).toBe('');
  });

  it('expõe as 4 opções padronizadas com rótulos completos', () => {
    expect(OPCOES_PORTE_EMPRESA).toEqual([
      { valor: 'MEI', rotulo: 'MEI — Microempreendedor Individual' },
      { valor: 'ME', rotulo: 'ME — Microempresa' },
      { valor: 'EPP', rotulo: 'EPP — Empresa de Pequeno Porte' },
      { valor: 'DEMAIS', rotulo: 'Demais (Médio / Grande porte)' },
    ]);
    expect(ROTULO_PORTE_EMPRESA.DEMAIS).toBe('Demais (Médio / Grande porte)');
  });
});
