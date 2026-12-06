/**
 * Testes da validação de cadeia ICP-Brasil integrada ao `abrirA1` do `@macuxierp/nfe-emissor` (T-0079, RN-CORE-06).
 */
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import forge from 'node-forge';
import { describe, expect, it } from 'vitest';
import { abrirA1, ErroCertificadoA1 } from './certificado';

const AGORA = new Date('2026-12-06T12:00:00Z');
const DE = new Date('2026-01-01T00:00:00Z');
const ATE = new Date('2027-12-31T23:59:59Z');
const CNPJ = '11222333000181';

function parRsa() {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    priv: forge.pki.privateKeyFromPem(privateKey.export({ type: 'pkcs1', format: 'pem' }).toString()) as forge.pki.rsa.PrivateKey,
    pub: forge.pki.publicKeyFromPem(publicKey.export({ type: 'spki', format: 'pem' }).toString()) as forge.pki.rsa.PublicKey,
  };
}

function criarPfx(chave: forge.pki.rsa.PrivateKey, certs: forge.pki.Certificate[], senha: string): Uint8Array {
  const asn1 = forge.pkcs12.toPkcs12Asn1(chave, certs, senha, { algorithm: '3des' });
  return Buffer.from(forge.asn1.toDer(asn1).getBytes(), 'binary');
}

function emitir(
  sujeito: { name: string; value: string }[],
  emissor: { name: string; value: string }[],
  pub: forge.pki.rsa.PublicKey,
  assinante: forge.pki.rsa.PrivateKey,
  ca: boolean,
): forge.pki.Certificate {
  const c = forge.pki.createCertificate();
  c.publicKey = pub;
  c.serialNumber = `01${randomBytes(8).toString('hex')}`;
  c.validity.notBefore = DE;
  c.validity.notAfter = ATE;
  c.setSubject(sujeito);
  c.setIssuer(emissor);
  c.setExtensions([
    { name: 'basicConstraints', cA: ca },
    ca ? { name: 'keyUsage', keyCertSign: true, cRLSign: true } : { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
  ]);
  c.sign(assinante, forge.md.sha256.create());
  return c;
}

const DN_RAIZ = [
  { name: 'countryName', value: 'BR' },
  { name: 'organizationName', value: 'ICP-Brasil' },
  { name: 'commonName', value: 'Autoridade Certificadora Raiz Brasileira v5' },
];
const DN_INTER = [
  { name: 'countryName', value: 'BR' },
  { name: 'organizationName', value: 'ICP-Brasil' },
  { name: 'commonName', value: 'AC Intermediaria Teste ICP-Brasil' },
];
const DN_TITULAR = [
  { name: 'countryName', value: 'BR' },
  { name: 'organizationName', value: 'ICP-Brasil' },
  { name: 'commonName', value: `EMPRESA FICTICIA LTDA:${CNPJ}` },
];

describe('T-0079: abrirA1 exige cadeia ICP-Brasil em produção e preserva compatibilidade em homologação', () => {
  const raizKey = parRsa();
  const interKey = parRsa();
  const titularKey = parRsa();
  const SENHA = 'senha-teste-a1';

  it('autoassinado é aceito em homologação e bloqueado em produção (A1_AUTOASSINADO_PRODUCAO)', () => {
    const auto = emitir(DN_TITULAR, DN_TITULAR, titularKey.pub, titularKey.priv, false);
    const pfx = criarPfx(titularKey.priv, [auto], SENHA);

    expect(abrirA1(pfx, SENHA, AGORA, { ambiente: 'homologacao' }).cnpj).toBe(CNPJ);
    expect(() => abrirA1(pfx, SENHA, AGORA, { ambiente: 'producao' })).toThrow(new ErroCertificadoA1('A1_AUTOASSINADO_PRODUCAO'));
  });

  it('cadeia ICP-Brasil completa (Raiz + Intermediária + Titular) é aceita em produção', () => {
    const raiz = emitir(DN_RAIZ, DN_RAIZ, raizKey.pub, raizKey.priv, true);
    const inter = emitir(DN_INTER, DN_RAIZ, interKey.pub, raizKey.priv, true);
    const titular = emitir(DN_TITULAR, DN_INTER, titularKey.pub, interKey.priv, false);
    const pfx = criarPfx(titularKey.priv, [titular, inter, raiz], SENHA);

    const aberto = abrirA1(pfx, SENHA, AGORA, { ambiente: 'producao' });
    expect(aberto.cnpj).toBe(CNPJ);
    expect(aberto.cadeiaPem).toHaveLength(2);
  });

  it('PFX sem cadeia intermediária em produção é bloqueado (A1_CADEIA_ICP_AUSENTE)', () => {
    const titular = emitir(DN_TITULAR, DN_INTER, titularKey.pub, interKey.priv, false);
    const pfx = criarPfx(titularKey.priv, [titular], SENHA);

    expect(() => abrirA1(pfx, SENHA, AGORA, { ambiente: 'producao' })).toThrow(new ErroCertificadoA1('A1_CADEIA_ICP_AUSENTE'));
  });
});
