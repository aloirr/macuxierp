import { createHmac, randomInt } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  codificarBase32,
  conferirCodigoTotp,
  decidirProximoPassoPlataforma,
  decodificarBase32,
  gerarCodigosRecuperacao,
  gerarCodigoTotp,
  gerarUriOtpAuth,
  pareceCodigoRecuperacao,
  pareceCodigoTotp,
  passoTotp,
} from './totp';

const hmacSha1 = (chave: Uint8Array, dado: Uint8Array): Uint8Array =>
  createHmac('sha1', chave).update(dado).digest();

// Vetor oficial do Apêndice B da RFC 6238 (SHA-1, segredo ASCII "12345678901234567890", 8 dígitos).
const SEGREDO_RFC = Buffer.from('12345678901234567890', 'ascii');
const VETORES_RFC_6238_SHA1: ReadonlyArray<[number, string]> = [
  [59, '94287082'],
  [1111111109, '07081804'],
  [1111111111, '14050471'],
  [1234567890, '89005924'],
  [2000000000, '69279037'],
  [20000000000, '65353130'],
];

describe('platform-sdk/totp (T-0090, ADR 0012 §7-A)', () => {
  it('bate com todos os vetores oficiais SHA-1 do Apêndice B da RFC 6238', () => {
    for (const [segundos, esperado8] of VETORES_RFC_6238_SHA1) {
      const passo = passoTotp(segundos * 1000);
      expect(gerarCodigoTotp(SEGREDO_RFC, passo, hmacSha1, 8)).toBe(esperado8);
      // 6 dígitos = últimos 6 dígitos do código de 8 dígitos
      expect(gerarCodigoTotp(SEGREDO_RFC, passo, hmacSha1, 6)).toBe(esperado8.slice(-6));
    }
  });

  it('Base32 codifica e decodifica ida e volta sem perda', () => {
    const b32 = codificarBase32(SEGREDO_RFC);
    expect(b32).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(Buffer.from(decodificarBase32(b32)).toString('ascii')).toBe('12345678901234567890');
  });

  it('conferirCodigoTotp aceita janela ±1 passo e recusa reuso de passo <= ultimoPassoAceito', () => {
    const agoraMs = 1_700_000_000_000;
    const passoAtual = passoTotp(agoraMs);
    const codAtual = gerarCodigoTotp(SEGREDO_RFC, passoAtual, hmacSha1);
    const codAnterior = gerarCodigoTotp(SEGREDO_RFC, passoAtual - 1, hmacSha1);
    const codProximo = gerarCodigoTotp(SEGREDO_RFC, passoAtual + 1, hmacSha1);
    const codVelho = gerarCodigoTotp(SEGREDO_RFC, passoAtual - 2, hmacSha1);

    expect(conferirCodigoTotp(SEGREDO_RFC, codAtual, agoraMs, hmacSha1)).toEqual({ valido: true, passo: passoAtual });
    expect(conferirCodigoTotp(SEGREDO_RFC, codAnterior, agoraMs, hmacSha1)).toEqual({ valido: true, passo: passoAtual - 1 });
    expect(conferirCodigoTotp(SEGREDO_RFC, codProximo, agoraMs, hmacSha1)).toEqual({ valido: true, passo: passoAtual + 1 });
    expect(conferirCodigoTotp(SEGREDO_RFC, codVelho, agoraMs, hmacSha1)).toEqual({ valido: false, motivo: 'invalido' });

    // Reuso recusado
    expect(conferirCodigoTotp(SEGREDO_RFC, codAtual, agoraMs, hmacSha1, passoAtual)).toEqual({
      valido: false,
      motivo: 'reusado',
    });
    expect(conferirCodigoTotp(SEGREDO_RFC, codAnterior, agoraMs, hmacSha1, passoAtual)).toEqual({
      valido: false,
      motivo: 'reusado',
    });
  });

  it('gerarUriOtpAuth nunca inclui e-mail e gera 10 códigos de recuperação válidos', () => {
    const uri = gerarUriOtpAuth('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(uri).toBe('otpauth://totp/Macuxi%20ERP?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Macuxi%20ERP');
    expect(uri).not.toContain('@');

    const codigos = gerarCodigosRecuperacao((n) => randomInt(n));
    expect(codigos).toHaveLength(10);
    expect(new Set(codigos).size).toBe(10);
    for (const c of codigos) {
      expect(pareceCodigoRecuperacao(c)).toBe(true);
      expect(pareceCodigoTotp(c)).toBe(false);
    }
    expect(pareceCodigoTotp('123456')).toBe(true);
  });

  it('decidirProximoPassoPlataforma prioriza trocar_senha > cadastrar_totp / segundo_fator', () => {
    expect(decidirProximoPassoPlataforma({ deve_trocar_senha: true, segundo_fator_pendente: true, totp_ativo: false })).toBe('trocar_senha');
    expect(decidirProximoPassoPlataforma({ deve_trocar_senha: false, segundo_fator_pendente: true, totp_ativo: false })).toBe('cadastrar_totp');
    expect(decidirProximoPassoPlataforma({ deve_trocar_senha: false, segundo_fator_pendente: true, totp_ativo: true })).toBe('segundo_fator');
    expect(decidirProximoPassoPlataforma({ deve_trocar_senha: false, segundo_fator_pendente: false, totp_ativo: true })).toBeUndefined();
  });
});
