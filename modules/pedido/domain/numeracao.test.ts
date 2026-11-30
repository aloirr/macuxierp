import { describe, expect, it } from 'vitest';
import { buscaSemPrefixo, numeroParaExibicao, proximaNumeracao, validarNumeroInicial } from './numeracao';

describe('numeração do pedido (RN-PED-08)', () => {
  it('RN-PED-08: sem número inicial gravado, o próximo é o contador de hoje', () => {
    expect(proximaNumeracao({ proximo: 7, numero_inicial: 1 })).toEqual({ numero: 7, proximo_depois: 8 });
    expect(proximaNumeracao({ proximo: 1, numero_inicial: 1 })).toEqual({ numero: 1, proximo_depois: 2 });
  });
  it('RN-PED-08: número inicial acima do contador salta o contador até ele', () => {
    expect(proximaNumeracao({ proximo: 7, numero_inicial: 1000 })).toEqual({ numero: 1000, proximo_depois: 1001 });
  });
  it('RN-PED-08: o contador nunca volta: número inicial abaixo dele não muda nada', () => {
    expect(proximaNumeracao({ proximo: 1500, numero_inicial: 1000 })).toEqual({ numero: 1500, proximo_depois: 1501 });
  });
  it('RN-PED-08: número inicial menor que o próximo (abaixo ou igual ao último usado) é violação com a RN', () => {
    const v = validarNumeroInicial({ numero_inicial: 10, proximo: 11 });
    expect(v).toEqual([expect.objectContaining({ rn: 'RN-PED-08', campo: 'numero_inicial' })]);
    expect(validarNumeroInicial({ numero_inicial: 3, proximo: 11 })).toHaveLength(1);
  });
  it('RN-PED-08: número inicial a partir do próximo é aceito', () => {
    expect(validarNumeroInicial({ numero_inicial: 11, proximo: 11 })).toEqual([]);
    expect(validarNumeroInicial({ numero_inicial: 5000, proximo: 11 })).toEqual([]);
  });
  it('RN-PED-08: o prefixo só enfeita a exibição; o número gravado segue inteiro', () => {
    expect(numeroParaExibicao(1002, 'PED-')).toBe('PED-1002');
    expect(numeroParaExibicao(1002, '')).toBe('1002');
    expect(numeroParaExibicao(1002, undefined)).toBe('1002');
  });
  it('RN-PED-08: a busca pelo número exibido (com o prefixo) acha o número gravado', () => {
    expect(buscaSemPrefixo('PED-1002', 'PED-')).toBe('1002');
    expect(buscaSemPrefixo('ped-1002', 'PED-')).toBe('1002');
    expect(buscaSemPrefixo('1002', 'PED-')).toBe('1002');
    expect(buscaSemPrefixo('Mercado Norte', 'PED-')).toBe('Mercado Norte');
    expect(buscaSemPrefixo('PED-abc', 'PED-')).toBe('PED-abc');
    expect(buscaSemPrefixo('PED-1002', '')).toBe('PED-1002');
  });
});
