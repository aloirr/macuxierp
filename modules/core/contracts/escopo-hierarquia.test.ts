import { PERFIS } from '@macuxierp/platform-sdk';
import { describe, expect, it } from 'vitest';
import { escopoDoPerfil, restritoA, veClienteSemVendedor } from './escopo-hierarquia';

describe('RN-CORE-47: escopoDoPerfil', () => {
  it('RN-CORE-47: gerente e supervisor = equipe; vendedor = propria; os demais = tudo', () => {
    expect(escopoDoPerfil('gerente')).toBe('equipe');
    expect(escopoDoPerfil('supervisor')).toBe('equipe');
    expect(escopoDoPerfil('vendedor')).toBe('propria');
    for (const p of PERFIS.filter((x) => !['gerente', 'supervisor', 'vendedor'].includes(x))) expect(escopoDoPerfil(p), p).toBe('tudo');
  });

  it('RN-CORE-47 (H6): cliente sem vendedor só para administrador, perfis "tudo" e gerente', () => {
    for (const p of PERFIS) expect(veClienteSemVendedor(p), p).toBe(!['supervisor', 'vendedor'].includes(p));
  });

  it('RN-CORE-47: restritoA devolve ids da equipe, [id] da própria e undefined para tudo', () => {
    expect(restritoA({ tipo: 'equipe', ids: ['a', 'b'] })).toEqual(['a', 'b']);
    expect(restritoA({ tipo: 'equipe', ids: [] })).toEqual([]);
    expect(restritoA({ tipo: 'propria', id: 'v' })).toEqual(['v']);
    expect(restritoA({ tipo: 'tudo' })).toBeUndefined();
  });
});
