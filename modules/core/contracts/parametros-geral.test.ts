import { describe, expect, it } from 'vitest';
import { Empresa, EmpresaEditar, ParametrosGeral } from './index';

describe('RN-CORE-48: contrato Parâmetros › Geral', () => {
  it('RN-CORE-48: o padrão é o comportamento de hoje (fuso America/Manaus) e todo campo tem .default()', () => {
    expect(ParametrosGeral.parse({})).toEqual({ fuso: 'America/Manaus' });
    for (const tipo of Object.values(ParametrosGeral.shape)) expect(tipo._def.typeName).toBe('ZodDefault');
  });

  it('RN-CORE-48: o PUT é parcial e estrito (campo de outro dono é recusado)', () => {
    const corpo = ParametrosGeral.partial().strict();
    expect(corpo.parse({ fuso: 'America/Sao_Paulo' })).toEqual({ fuso: 'America/Sao_Paulo' });
    expect(corpo.safeParse({ outro: 1 }).success).toBe(false);
  });

  it('RN-CORE-48: o fuso sai da empresa: nem a ficha nem a edição carregam o campo', () => {
    expect('fuso' in Empresa.shape).toBe(false);
    expect('fuso' in EmpresaEditar.shape).toBe(false);
  });
});
