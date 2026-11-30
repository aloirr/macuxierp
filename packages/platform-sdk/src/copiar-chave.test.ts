/** `abrirChaveCopiada` (ADR 0024 §2.6, T-0143, RN-CORE-42): o mesmo 422 e o mesmo AAD nas duas rotas de copiar. */
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { cifrarCampo, derivarSubchave, FINALIDADE_COPIA_ENTRADA } from './cifra';
import { aadDoTenant, abrirChaveCopiada, CHAVE_MESTRA_CRUA, MENSAGEM_TROQUE_PARA_COPIAR, RN_COPIAR_CHAVE, type AbrirChaveCopiada } from './copiar-chave';
import { ErroApi } from './erros';

const TENANT = '0d6b6a4e-3c1f-4b8e-9d2a-5f7e8c9a1b2c';
const OUTRO_TENANT = '7a1e2d3c-4b5a-4f6e-8d7c-9b0a1f2e3d4c';
const MESTRA = randomBytes(32);
const CHAVE = 'chave-de-teste-0123456789abcdef-NAO-VAZAR';

function montar(o: Partial<AbrirChaveCopiada> = {}) {
  const avisos: { campos: Record<string, unknown>; msg: string }[] = [];
  const sub = derivarSubchave(MESTRA, FINALIDADE_COPIA_ENTRADA);
  const p: AbrirChaveCopiada = {
    chave: MESTRA,
    finalidade: FINALIDADE_COPIA_ENTRADA,
    tenantId: TENANT,
    linha: { chave_cifrada: cifrarCampo({ chave: sub, tenantId: TENANT, claro: CHAVE }), chave_mestra_versao: 1 },
    versao: 1,
    ctx: { request_id: 'req-1', log: { warn: (campos, msg) => avisos.push({ campos, msg }) } },
    ...o,
  };
  return { p, avisos };
}

function erroDe(fn: () => unknown): ErroApi {
  try {
    fn();
  } catch (e) {
    if (e instanceof ErroApi) return e;
    throw e;
  }
  throw new Error('não lançou');
}

describe('abrirChaveCopiada (ADR 0024 §2.6, RN-CORE-42)', () => {
  it('abre o cifrado da subchave da /entrada e devolve só a chave', () => {
    const { p, avisos } = montar();
    expect(abrirChaveCopiada(p)).toEqual({ chave: CHAVE });
    expect(avisos).toEqual([]);
  });

  it('o tenant vai em minúsculas no AAD, ao cifrar e ao decifrar (o :id da rota em maiúsculas abre)', () => {
    expect(aadDoTenant(TENANT.toUpperCase())).toBe(TENANT);
    expect(abrirChaveCopiada(montar({ tenantId: TENANT.toUpperCase() }).p)).toEqual({ chave: CHAVE });
  });

  it('FDV: a finalidade CHAVE_MESTRA_CRUA abre o cifrado da chave mestra crua (0007) e não o da subchave', () => {
    const crua = { chave_cifrada: cifrarCampo({ chave: MESTRA, tenantId: TENANT, claro: CHAVE }), chave_mestra_versao: 1 };
    expect(abrirChaveCopiada(montar({ finalidade: CHAVE_MESTRA_CRUA, linha: crua }).p)).toEqual({ chave: CHAVE });
    const { p, avisos } = montar({ finalidade: CHAVE_MESTRA_CRUA });
    expect(erroDe(() => abrirChaveCopiada(p)).codigo).toBe(RN_COPIAR_CHAVE);
    expect(avisos).toHaveLength(1);
  });

  it('sem linha, cifrado nulo ou versão diferente: 422 RN-CORE-42 sem aviso', () => {
    for (const linha of [undefined, { chave_cifrada: null, chave_mestra_versao: 1 }, { ...montar().p.linha!, chave_mestra_versao: 2 }]) {
      const { p, avisos } = montar({ linha });
      const e = erroDe(() => abrirChaveCopiada(p));
      expect([e.status, e.codigo, e.message]).toEqual([422, RN_COPIAR_CHAVE, MENSAGEM_TROQUE_PARA_COPIAR]);
      expect(avisos).toEqual([]);
    }
  });

  it('cifrado ilegível (outra chave mestra, outro tenant ou adulterado): 422 RN-CORE-42 e um warn só com tenant_id e request_id', () => {
    const outraMestra = cifrarCampo({ chave: derivarSubchave(randomBytes(32), FINALIDADE_COPIA_ENTRADA), tenantId: TENANT, claro: CHAVE });
    const outroTenant = cifrarCampo({ chave: derivarSubchave(MESTRA, FINALIDADE_COPIA_ENTRADA), tenantId: OUTRO_TENANT, claro: CHAVE });
    for (const cifrado of [outraMestra, outroTenant, Buffer.alloc(40, 1)]) {
      const { p, avisos } = montar({ tenantId: TENANT.toUpperCase(), linha: { chave_cifrada: cifrado, chave_mestra_versao: 1 } });
      const e = erroDe(() => abrirChaveCopiada(p));
      expect([e.status, e.codigo]).toEqual([422, RN_COPIAR_CHAVE]);
      expect(avisos).toHaveLength(1);
      expect(avisos[0]!.campos).toEqual({ tenant_id: TENANT, request_id: 'req-1' });
      expect(JSON.stringify(avisos)).not.toContain(CHAVE);
    }
  });

  it('sem log no contexto (teste de plugin): o mesmo 422', () => {
    const { p } = montar({ linha: { chave_cifrada: Buffer.alloc(40, 1), chave_mestra_versao: 1 }, ctx: { request_id: 'req-1' } });
    expect(erroDe(() => abrirChaveCopiada(p)).codigo).toBe(RN_COPIAR_CHAVE);
  });
});
