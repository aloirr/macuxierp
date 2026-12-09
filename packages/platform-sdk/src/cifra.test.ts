/** Cifra de campo genérica (ADR 0005): AES-256-GCM com o tenant como dado associado. */
import { createHmac, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  chaveIntegracaoDoAmbiente,
  cifrarCampo,
  decifrarCampo,
  derivarSubchave,
  ErroCifra,
  FINALIDADE_COPIA_API_REST,
  FINALIDADE_COPIA_ENTRADA,
  FINALIDADE_SEGREDO_WEBHOOK,
  FINALIDADES_SUBCHAVE,
  lerChaveMestra,
} from './cifra';

const T1 = '0d6b6a4e-3c1f-4b8e-9d2a-5f7e8c9a1b2c';
const T2 = '7a1e2d3c-4b5a-4f6e-8d7c-9b0a1f2e3d4c';
const CHAVE = randomBytes(32);
const SEGREDO = 'mfdv_SEGREDO-de-teste-0123456789abcdef';

describe('lerChaveMestra', () => {
  it('aceita 32 bytes em hex ou base64', () => {
    expect(lerChaveMestra('MACUXIERP_CHAVE_X', CHAVE.toString('hex')).equals(CHAVE)).toBe(true);
    expect(lerChaveMestra('MACUXIERP_CHAVE_X', ` ${CHAVE.toString('base64')}\n`).equals(CHAVE)).toBe(true);
  });

  it('chave ausente, curta ou ilegível: erro que cita só o nome da variável', () => {
    const invalidas = [undefined, '', 'abc', 'f'.repeat(62), randomBytes(16).toString('base64'), 'segredo-que-nao-pode-vazar-0123456789-xyz!'];
    for (const v of invalidas) {
      let erro: unknown;
      try {
        lerChaveMestra('MACUXIERP_CHAVE_X', v);
      } catch (e) {
        erro = e;
      }
      expect(erro).toBeInstanceOf(ErroCifra);
      expect((erro as Error).message).toContain('MACUXIERP_CHAVE_X');
      if (v) expect(`${(erro as Error).message} ${(erro as Error).stack}`).not.toContain(v);
    }
  });
});

describe('chaveIntegracaoDoAmbiente (T-0011: a mesma regra na API e no worker)', () => {
  it('ausente ou em branco: null', () => {
    expect(chaveIntegracaoDoAmbiente({})).toBeNull();
    expect(chaveIntegracaoDoAmbiente({ MACUXIERP_CHAVE_INTEGRACAO: '' })).toBeNull();
    expect(chaveIntegracaoDoAmbiente({ MACUXIERP_CHAVE_INTEGRACAO: ' \n' })).toBeNull();
  });

  it('32 bytes em hex ou base64: a chave', () => {
    expect(chaveIntegracaoDoAmbiente({ MACUXIERP_CHAVE_INTEGRACAO: CHAVE.toString('hex') })?.equals(CHAVE)).toBe(true);
    expect(chaveIntegracaoDoAmbiente({ MACUXIERP_CHAVE_INTEGRACAO: CHAVE.toString('base64') })?.equals(CHAVE)).toBe(true);
  });

  it('presente e inválida: ErroCifra que cita só o nome da variável', () => {
    const valor = 'segredo-que-nao-pode-vazar-0123456789-xyz!';
    let erro: unknown;
    try {
      chaveIntegracaoDoAmbiente({ MACUXIERP_CHAVE_INTEGRACAO: valor });
    } catch (e) {
      erro = e;
    }
    expect(erro).toBeInstanceOf(ErroCifra);
    expect((erro as Error).message).toContain('MACUXIERP_CHAVE_INTEGRACAO');
    expect(`${(erro as Error).message} ${(erro as Error).stack}`).not.toContain(valor);
  });
});

describe('cifrarCampo / decifrarCampo', () => {
  it('ida e volta (string e Buffer), no formato nonce(12) + cifrado + tag(16)', () => {
    const c = cifrarCampo({ chave: CHAVE, tenantId: T1, claro: SEGREDO });
    expect(c.length).toBe(12 + Buffer.byteLength(SEGREDO) + 16);
    expect(c.toString('latin1')).not.toContain(SEGREDO);
    expect(decifrarCampo({ chave: CHAVE, tenantId: T1, cifrado: c }).toString('utf8')).toBe(SEGREDO);
    const bin = randomBytes(100);
    expect(decifrarCampo({ chave: CHAVE, tenantId: T1, cifrado: new Uint8Array(cifrarCampo({ chave: CHAVE, tenantId: T1, claro: bin })) }).equals(bin)).toBe(true);
  });

  it('nonce diferente a cada cifra do mesmo claro', () => {
    const a = cifrarCampo({ chave: CHAVE, tenantId: T1, claro: SEGREDO });
    const b = cifrarCampo({ chave: CHAVE, tenantId: T1, claro: SEGREDO });
    expect(a.subarray(0, 12).equals(b.subarray(0, 12))).toBe(false);
    expect(a.equals(b)).toBe(false);
  });

  it('outro tenant, outra chave, adulteração ou tamanho curto: erro de mensagem fixa, sem ecoar dados', () => {
    const c = cifrarCampo({ chave: CHAVE, tenantId: T1, claro: SEGREDO });
    const adulterado = Buffer.from(c);
    adulterado[14] = (adulterado[14] ?? 0) ^ 0xff;
    const tentativas = [
      () => decifrarCampo({ chave: CHAVE, tenantId: T2, cifrado: c }),
      () => decifrarCampo({ chave: randomBytes(32), tenantId: T1, cifrado: c }),
      () => decifrarCampo({ chave: CHAVE, tenantId: T1, cifrado: adulterado }),
      () => decifrarCampo({ chave: CHAVE, tenantId: T1, cifrado: c.subarray(0, 27) }),
      () => decifrarCampo({ chave: CHAVE.subarray(0, 16), tenantId: T1, cifrado: c }),
    ];
    for (const t of tentativas) {
      let erro: unknown;
      try {
        t();
      } catch (e) {
        erro = e;
      }
      expect(erro).toBeInstanceOf(ErroCifra);
      const texto = `${(erro as Error).message} ${(erro as Error).stack} ${JSON.stringify(erro)}`;
      expect(texto).toMatch(/^cifra: /);
      for (const proibido of [SEGREDO, T1, T2, CHAVE.toString('hex'), c.toString('hex')]) expect(texto).not.toContain(proibido);
    }
  });
});

describe('derivarSubchave (ADR 0024 §2: subchave por finalidade da MACUXIERP_CHAVE_INTEGRACAO)', () => {
  const MESTRA_FIXA = Buffer.alloc(32, 7);
  const FIN = FINALIDADE_COPIA_ENTRADA;

  /** HKDF-SHA256 da RFC 5869 escrito à mão (extract + expand de um bloco), para não depender só do `hkdfSync`. */
  function hkdfManual(ikm: Buffer, sal: string, info: string): Buffer {
    const prk = createHmac('sha256', Buffer.from(sal, 'utf8')).update(ikm).digest();
    return createHmac('sha256', prk).update(Buffer.concat([Buffer.from(info, 'utf8'), Buffer.from([1])])).digest();
  }

  it('HKDF-SHA256 com o sal "macuxierp/subchave" e a finalidade como info; valor fixado (mudar = cifrados perdidos)', () => {
    const sub = derivarSubchave(MESTRA_FIXA, FIN);
    expect(sub).toHaveLength(32);
    expect(sub.equals(hkdfManual(MESTRA_FIXA, 'macuxierp/subchave', FIN))).toBe(true);
    expect(sub.toString('hex')).toBe('f87abb5b6d7ccabaac1749ce505a8888529aeb0c299e2a28a0684b21ce0b01f5');
  });

  it('determinística, diferente da mestra e de outra mestra', () => {
    const a = derivarSubchave(CHAVE, FIN);
    expect(a.equals(derivarSubchave(CHAVE, FIN))).toBe(true);
    expect(a.equals(CHAVE)).toBe(false);
    expect(a.equals(derivarSubchave(randomBytes(32), FIN))).toBe(false);
  });

  it('o cifrado da subchave não abre com a chave mestra crua (nem o contrário)', () => {
    const sub = derivarSubchave(CHAVE, FIN);
    const c = cifrarCampo({ chave: sub, tenantId: T1, claro: SEGREDO });
    expect(decifrarCampo({ chave: sub, tenantId: T1, cifrado: c }).toString('utf8')).toBe(SEGREDO);
    expect(() => decifrarCampo({ chave: CHAVE, tenantId: T1, cifrado: c })).toThrow(ErroCifra);
    const crua = cifrarCampo({ chave: CHAVE, tenantId: T1, claro: SEGREDO });
    expect(() => decifrarCampo({ chave: sub, tenantId: T1, cifrado: crua })).toThrow(ErroCifra);
  });

  it('a lista de finalidades é fechada e congelada', () => {
    // texto fixado aqui de propósito: mudar a finalidade perde os cifrados (ADR 0024 §2.1, ADR 0027 §7.2)
    expect(FINALIDADE_COPIA_ENTRADA).toBe('entrada.credencial.copia@v1');
    expect(FINALIDADE_COPIA_API_REST).toBe('api.credencial.copia@v1');
    expect(FINALIDADE_SEGREDO_WEBHOOK).toBe('webhook.segredo@v1');
    expect(FINALIDADES_SUBCHAVE).toEqual([
      FINALIDADE_COPIA_ENTRADA,
      'auditoria-email',
      FINALIDADE_COPIA_API_REST,
      FINALIDADE_SEGREDO_WEBHOOK,
      'mail.resend.api_key@v1',
      'mail.resend.webhook_secret@v1',
      'mail.conta.totp@v1',
      'plataforma.ia_provedor.chave_api@v1',
      'mail.dns.api_token@v1',
    ]);
    expect(Object.isFrozen(FINALIDADES_SUBCHAVE)).toBe(true);
    expect(derivarSubchave(MESTRA_FIXA, FINALIDADE_COPIA_API_REST).equals(hkdfManual(MESTRA_FIXA, 'macuxierp/subchave', FINALIDADE_COPIA_API_REST))).toBe(true);
    expect(derivarSubchave(MESTRA_FIXA, FINALIDADE_SEGREDO_WEBHOOK).equals(hkdfManual(MESTRA_FIXA, 'macuxierp/subchave', FINALIDADE_SEGREDO_WEBHOOK))).toBe(true);
    expect(derivarSubchave(MESTRA_FIXA, FINALIDADE_COPIA_API_REST).equals(derivarSubchave(MESTRA_FIXA, FINALIDADE_SEGREDO_WEBHOOK))).toBe(false);
    expect(derivarSubchave(MESTRA_FIXA, FINALIDADE_COPIA_API_REST).equals(derivarSubchave(MESTRA_FIXA, FINALIDADE_COPIA_ENTRADA))).toBe(false);
  });

  it('finalidade fora da lista ou chave inválida: ErroCifra de mensagem fixa, sem ecoar a chave', () => {
    expect(() => derivarSubchave(CHAVE, 'outra@v1' as never)).toThrow(new ErroCifra('cifra: finalidade de subchave desconhecida'));
    expect(() => derivarSubchave(Buffer.alloc(16), FIN)).toThrow(new ErroCifra('cifra: chave inválida'));
    expect(() => derivarSubchave('x'.repeat(32) as never, FIN)).toThrow(new ErroCifra('cifra: chave inválida'));
  });
});
