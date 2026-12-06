/**
 * Testes da validação de cadeia ICP-Brasil para certificado A1 em produção (T-0079, RN-CORE-06, ADR 0005).
 * Certificados e cadeias sintéticas gerados em memória com `node-forge` + `node:crypto` (nada em disco, nenhum A1 real).
 */
import { X509Certificate, generateKeyPairSync, randomBytes } from 'node:crypto';
import forge from 'node-forge';
import { describe, expect, it } from 'vitest';
import { ehDnIcpBrasil, possuiDigitalSignature, validarCadeiaIcpBrasil } from './certificado-cadeia-icp';
import { impressaoDigitalSha256 } from './certificado-icp';

const AGORA = new Date('2026-12-06T12:00:00Z');
const DE = new Date('2026-01-01T00:00:00Z');
const ATE = new Date('2027-12-31T23:59:59Z');

interface ParChaves {
  priv: forge.pki.rsa.PrivateKey;
  pub: forge.pki.rsa.PublicKey;
}

function gerarPar(): ParChaves {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    priv: forge.pki.privateKeyFromPem(privateKey.export({ type: 'pkcs1', format: 'pem' }).toString()) as forge.pki.rsa.PrivateKey,
    pub: forge.pki.publicKeyFromPem(publicKey.export({ type: 'spki', format: 'pem' }).toString()) as forge.pki.rsa.PublicKey,
  };
}

const CHAVE_RAIZ = gerarPar();
const CHAVE_INTER = gerarPar();
const CHAVE_TITULAR = gerarPar();
const CHAVE_ESTRANHA = gerarPar();

interface OpcoesCert {
  sujeito: { name: string; value: string }[];
  emissor: { name: string; value: string }[];
  pub: forge.pki.rsa.PublicKey;
  assinante: forge.pki.rsa.PrivateKey;
  ca: boolean;
  digitalSignature?: boolean;
  semKeyUsage?: boolean;
  validoDe?: Date;
  validoAte?: Date;
}

function emitirCert(o: OpcoesCert): X509Certificate {
  const cert = forge.pki.createCertificate();
  cert.publicKey = o.pub;
  cert.serialNumber = `01${randomBytes(8).toString('hex')}`;
  cert.validity.notBefore = o.validoDe ?? DE;
  cert.validity.notAfter = o.validoAte ?? ATE;
  cert.setSubject(o.sujeito);
  cert.setIssuer(o.emissor);
  const exts: object[] = [{ name: 'basicConstraints', cA: o.ca }];
  if (!o.semKeyUsage) {
    exts.push(
      o.ca
        ? { name: 'keyUsage', keyCertSign: true, cRLSign: true }
        : { name: 'keyUsage', digitalSignature: o.digitalSignature ?? true, keyEncipherment: true },
    );
  }
  cert.setExtensions(exts);
  cert.sign(o.assinante, forge.md.sha256.create());
  return new X509Certificate(forge.pki.certificateToPem(cert));
}

const DN_RAIZ_ICP = [
  { name: 'countryName', value: 'BR' },
  { name: 'organizationName', value: 'ICP-Brasil' },
  { name: 'commonName', value: 'Autoridade Certificadora Raiz Brasileira v5' },
];
const DN_INTER_ICP = [
  { name: 'countryName', value: 'BR' },
  { name: 'organizationName', value: 'ICP-Brasil' },
  { name: 'commonName', value: 'AC Macuxi Teste ICP-Brasil v5' },
];
const DN_TITULAR = [
  { name: 'countryName', value: 'BR' },
  { name: 'organizationName', value: 'ICP-Brasil' },
  { name: 'commonName', value: 'EMPRESA FICTICIA LTDA:11222333000181' },
];
const DN_CA_EXTERNA = [
  { name: 'countryName', value: 'US' },
  { name: 'organizationName', value: 'Untrusted External CA' },
  { name: 'commonName', value: 'Fake Root CA' },
];

function cadeiaIcpValida() {
  const raiz = emitirCert({ sujeito: DN_RAIZ_ICP, emissor: DN_RAIZ_ICP, pub: CHAVE_RAIZ.pub, assinante: CHAVE_RAIZ.priv, ca: true });
  const inter = emitirCert({ sujeito: DN_INTER_ICP, emissor: DN_RAIZ_ICP, pub: CHAVE_INTER.pub, assinante: CHAVE_RAIZ.priv, ca: true });
  const titular = emitirCert({ sujeito: DN_TITULAR, emissor: DN_INTER_ICP, pub: CHAVE_TITULAR.pub, assinante: CHAVE_INTER.priv, ca: false, digitalSignature: true });
  return { raiz, inter, titular };
}

function autoassinado(opcoes: Partial<OpcoesCert> = {}) {
  return emitirCert({
    sujeito: DN_TITULAR,
    emissor: DN_TITULAR,
    pub: CHAVE_TITULAR.pub,
    assinante: CHAVE_TITULAR.priv,
    ca: false,
    digitalSignature: true,
    ...opcoes,
  });
}

describe('T-0079 (RN-CORE-06): validação de cadeia ICP-Brasil para certificado A1', () => {
  it('autoassinado em homologação é aceito com aviso não-bloqueante', () => {
    const cert = autoassinado();
    const r = validarCadeiaIcpBrasil({ titular: cert, ambiente: 'homologacao', agora: AGORA });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.icpBrasil).toBe(false);
    expect(r.avisos.length).toBeGreaterThan(0);
    expect(r.avisos[0]).toMatch(/autoassinado/i);
  });

  it('autoassinado em produção é bloqueado com A1_AUTOASSINADO_PRODUCAO sem vazar dados do titular', () => {
    const cert = autoassinado();
    const r = validarCadeiaIcpBrasil({ titular: cert, ambiente: 'producao', agora: AGORA });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.codigo).toBe('A1_AUTOASSINADO_PRODUCAO');
    for (const segredo of ['11222333000181', 'EMPRESA FICTICIA', 'BEGIN CERTIFICATE', impressaoDigitalSha256(cert)]) {
      expect(r.mensagem).not.toContain(segredo);
    }
  });

  it('certificado expirado ou futuro é bloqueado com A1_FORA_DA_VALIDADE em homologação e produção', () => {
    const { titular, inter, raiz } = cadeiaIcpValida();
    const expirado = new Date('2028-01-01T00:00:00Z');
    const futuro = new Date('2025-12-31T23:59:59Z');
    for (const ambiente of ['homologacao', 'producao'] as const) {
      expect(validarCadeiaIcpBrasil({ titular, cadeia: [inter, raiz], ambiente, agora: expirado })).toMatchObject({
        ok: false,
        codigo: 'A1_FORA_DA_VALIDADE',
      });
      expect(validarCadeiaIcpBrasil({ titular, cadeia: [inter, raiz], ambiente, agora: futuro })).toMatchObject({
        ok: false,
        codigo: 'A1_FORA_DA_VALIDADE',
      });
    }
  });

  it('cadeia ICP-Brasil sintética válida (Raiz → Intermediária → Titular com digitalSignature) é aceita em produção', () => {
    const { titular, inter, raiz } = cadeiaIcpValida();
    expect(ehDnIcpBrasil(titular.issuer)).toBe(true);
    expect(possuiDigitalSignature(titular)).toBe(true);

    const r = validarCadeiaIcpBrasil({ titular, cadeia: [inter, raiz], ambiente: 'producao', agora: AGORA });
    expect(r).toEqual({ ok: true, icpBrasil: true, avisos: [] });
  });

  it('em produção, recusa certificado sem keyUsage digitalSignature (A1_KEY_USAGE_INVALIDO)', () => {
    const { inter, raiz } = cadeiaIcpValida();
    const semAssinatura = emitirCert({
      sujeito: DN_TITULAR,
      emissor: DN_INTER_ICP,
      pub: CHAVE_TITULAR.pub,
      assinante: CHAVE_INTER.priv,
      ca: false,
      digitalSignature: false,
    });
    expect(possuiDigitalSignature(semAssinatura)).toBe(false);
    expect(validarCadeiaIcpBrasil({ titular: semAssinatura, cadeia: [inter, raiz], ambiente: 'producao', agora: AGORA })).toMatchObject({
      ok: false,
      codigo: 'A1_KEY_USAGE_INVALIDO',
    });

    const semExtensao = emitirCert({
      sujeito: DN_TITULAR,
      emissor: DN_INTER_ICP,
      pub: CHAVE_TITULAR.pub,
      assinante: CHAVE_INTER.priv,
      ca: false,
      semKeyUsage: true,
    });
    expect(validarCadeiaIcpBrasil({ titular: semExtensao, cadeia: [inter, raiz], ambiente: 'producao', agora: AGORA })).toMatchObject({
      ok: false,
      codigo: 'A1_KEY_USAGE_INVALIDO',
    });
  });

  it('em produção, recusa certificado sem cadeia anexada ou emitido fora da ICP-Brasil (A1_CADEIA_ICP_AUSENTE)', () => {
    const { titular } = cadeiaIcpValida();
    // Sem cadeia intermediária/raiz anexada
    expect(validarCadeiaIcpBrasil({ titular, cadeia: [], ambiente: 'producao', agora: AGORA })).toMatchObject({
      ok: false,
      codigo: 'A1_CADEIA_ICP_AUSENTE',
    });

    // Emitido por CA estrangeira fora da ICP-Brasil
    const caExterna = emitirCert({ sujeito: DN_CA_EXTERNA, emissor: DN_CA_EXTERNA, pub: CHAVE_ESTRANHA.pub, assinante: CHAVE_ESTRANHA.priv, ca: true });
    const titularExterno = emitirCert({ sujeito: DN_TITULAR, emissor: DN_CA_EXTERNA, pub: CHAVE_TITULAR.pub, assinante: CHAVE_ESTRANHA.priv, ca: false });
    expect(validarCadeiaIcpBrasil({ titular: titularExterno, cadeia: [caExterna], ambiente: 'producao', agora: AGORA })).toMatchObject({
      ok: false,
      codigo: 'A1_CADEIA_ICP_AUSENTE',
    });
  });

  it('em produção, recusa cadeia adulterada (assinatura inválida) ou com intermediária expirada (A1_CADEIA_ICP_INVALIDA)', () => {
    const { inter, raiz } = cadeiaIcpValida();
    // Titular diz que foi emitido pela AC Intermediária, mas foi assinado por outra chave
    const titularAdulterado = emitirCert({
      sujeito: DN_TITULAR,
      emissor: DN_INTER_ICP,
      pub: CHAVE_TITULAR.pub,
      assinante: CHAVE_ESTRANHA.priv,
      ca: false,
    });
    expect(validarCadeiaIcpBrasil({ titular: titularAdulterado, cadeia: [inter, raiz], ambiente: 'producao', agora: AGORA })).toMatchObject({
      ok: false,
      codigo: 'A1_CADEIA_ICP_INVALIDA',
    });

    // Intermediária expirada
    const interExpirada = emitirCert({
      sujeito: DN_INTER_ICP,
      emissor: DN_RAIZ_ICP,
      pub: CHAVE_INTER.pub,
      assinante: CHAVE_RAIZ.priv,
      ca: true,
      validoDe: new Date('2024-01-01T00:00:00Z'),
      validoAte: new Date('2025-12-31T23:59:59Z'),
    });
    const titularComInterExpirada = emitirCert({
      sujeito: DN_TITULAR,
      emissor: DN_INTER_ICP,
      pub: CHAVE_TITULAR.pub,
      assinante: CHAVE_INTER.priv,
      ca: false,
    });
    expect(
      validarCadeiaIcpBrasil({ titular: titularComInterExpirada, cadeia: [interExpirada, raiz], ambiente: 'producao', agora: AGORA }),
    ).toMatchObject({ ok: false, codigo: 'A1_CADEIA_ICP_INVALIDA' });
  });
});
