import { describe, expect, it } from 'vitest';
import { validarDescritores } from '@macuxierp/platform-sdk/parametros-tela';
import { avaliarFusoDoTenant } from '../domain/parametros-geral';
import { FUSOS_BRASIL, PAINEIS_PARAMETROS_CORE } from './parametros';

describe('Parâmetros › Geral (core, RN-CORE-52)', () => {
  it('descritores passam em validarDescritores sem erros', () => {
    expect(validarDescritores(PAINEIS_PARAMETROS_CORE)).toEqual([]);
  });

  it('todos os fusos oferecidos no seletor são aceitos por avaliarFusoDoTenant', () => {
    for (const o of FUSOS_BRASIL) {
      expect(avaliarFusoDoTenant(o.valor), o.valor).toEqual({ ok: true, fuso: o.valor });
    }
  });
});
