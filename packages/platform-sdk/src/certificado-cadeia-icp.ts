/**
 * Validação de cadeia ICP-Brasil para certificado A1 em produção (T-0079, RN-CORE-06, ADR 0005).
 *
 * Função pura sobre `X509Certificate` (`node:crypto`), sem acesso a rede nem disco:
 *  - Em `homologacao`: mantém compatibilidade com certificado de teste/autoassinado (retorna aviso não-bloqueante),
 *    mas continua recusando certificado fora da janela de validade (`notBefore`/`notAfter`).
 *  - Em `producao`:
 *      1. Recusa certificado fora da validade (`A1_FORA_DA_VALIDADE`);
 *      2. Recusa certificado autoassinado (`issuer === subject` ou auto-emitido) (`A1_AUTOASSINADO_PRODUCAO`);
 *      3. Exige `keyUsage` contendo `digitalSignature` (OID 2.5.29.15, bit 0) (`A1_KEY_USAGE_INVALIDO`);
 *      4. Exige cadeia ICP-Brasil verificável (`C=BR` e `O=ICP-Brasil` no emissor e em cada elo da cadeia,
 *         assinatura criptográfica válida, janela de validade dos emissores e flag CA) (`A1_CADEIA_ICP_AUSENTE` /
 *         `A1_CADEIA_ICP_INVALIDA`).
 *
 * Mensagens de erro e avisos são fixos: nunca incluem CNPJ, nome do titular, PEM, chave privada ou impressão digital.
 */
import type { X509Certificate } from 'node:crypto';

export type AmbienteCertificado = 'homologacao' | 'producao';

export type CodigoErroCadeiaIcp =
  | 'A1_FORA_DA_VALIDADE'
  | 'A1_AUTOASSINADO_PRODUCAO'
  | 'A1_KEY_USAGE_INVALIDO'
  | 'A1_CADEIA_ICP_AUSENTE'
  | 'A1_CADEIA_ICP_INVALIDA';

export type ResultadoValidacaoCadeiaIcp =
  | { readonly ok: true; readonly icpBrasil: boolean; readonly avisos: readonly string[] }
  | { readonly ok: false; readonly codigo: CodigoErroCadeiaIcp; readonly mensagem: string };

export interface EntradaValidacaoCadeiaIcp {
  readonly titular: X509Certificate;
  /** Certificados intermediários e/ou AC Raiz presentes no PKCS#12 ou handshake TLS. */
  readonly cadeia?: readonly X509Certificate[];
  readonly ambiente: AmbienteCertificado;
  /** Instante de referência para validar `notBefore`/`notAfter` (injetável nos testes). */
  readonly agora?: Date;
}

const MENSAGEM_ERRO: Readonly<Record<CodigoErroCadeiaIcp, string>> = Object.freeze({
  A1_FORA_DA_VALIDADE: 'Certificado A1 fora do período de validade: envie um certificado vigente.',
  A1_AUTOASSINADO_PRODUCAO: 'Certificado autoassinado não é permitido em produção: envie um certificado A1 ICP-Brasil válido.',
  A1_KEY_USAGE_INVALIDO: 'Certificado A1 em produção exige permissão de assinatura digital (keyUsage digitalSignature).',
  A1_CADEIA_ICP_AUSENTE: 'Cadeia de certificação ICP-Brasil ausente: envie o .pfx com a cadeia da AC ICP-Brasil (C=BR, O=ICP-Brasil).',
  A1_CADEIA_ICP_INVALIDA: 'Cadeia de certificação ICP-Brasil inválida, adulterada ou expirada para uso em produção.',
});

const OID_KEY_USAGE = '2.5.29.15';
const MAX_PROFUNDIDADE_CADEIA = 8;

function falha(codigo: CodigoErroCadeiaIcp): ResultadoValidacaoCadeiaIcp {
  return { ok: false, codigo, mensagem: MENSAGEM_ERRO[codigo] };
}

function dentroDaValidade(cert: X509Certificate, agora: Date): boolean {
  const de = new Date(cert.validFrom).getTime();
  const ate = new Date(cert.validTo).getTime();
  const t = agora.getTime();
  return Number.isFinite(de) && Number.isFinite(ate) && t >= de && t <= ate;
}

function ehAutoassinado(cert: X509Certificate): boolean {
  return cert.issuer === cert.subject || cert.checkIssued(cert);
}

/** Extrai valores de um atributo RDN (ex.: `O`, `C`) do formato multi-linha de `X509Certificate.subject`/`issuer`. */
function valoresRdn(dn: string, chave: string): string[] {
  const prefixo = `${chave}=`;
  return dn
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith(prefixo))
    .map((l) => l.slice(prefixo.length).trim());
}

/** Confere se o Distinguished Name pertence formalmente à ICP-Brasil (`C=BR` e `O=ICP-Brasil`). */
export function ehDnIcpBrasil(dn: string): boolean {
  const pais = valoresRdn(dn, 'C').some((v) => v.toUpperCase() === 'BR');
  const org = valoresRdn(dn, 'O').some((v) => v.toUpperCase() === 'ICP-BRASIL');
  return pais && org;
}

// ---------------------------------------------------------------------------------------------------------------
// Leitor mínimo DER (X.690) para a extensão KeyUsage (OID 2.5.29.15, RFC 5280 §4.2.1.3).
// Bit 0 (MSB, 0x80 no primeiro octeto de bits) = digitalSignature.

interface Tlv {
  readonly classe: number;
  readonly construido: boolean;
  readonly tag: number;
  readonly inicio: number;
  readonly fim: number;
}

function lerTlv(b: Buffer, pos: number, limite: number): Tlv {
  if (pos + 2 > limite) throw new RangeError('DER curto');
  const t = b[pos]!;
  if ((t & 0x1f) === 0x1f) throw new RangeError('DER tag longa');
  let i = pos + 1;
  let tam = b[i++]!;
  if (tam & 0x80) {
    const n = tam & 0x7f;
    if (n === 0 || n > 4 || i + n > limite) throw new RangeError('DER tamanho');
    tam = 0;
    for (let k = 0; k < n; k++) tam = tam * 256 + b[i++]!;
  }
  if (i + tam > limite) throw new RangeError('DER limite');
  return { classe: t >> 6, construido: (t & 0x20) !== 0, tag: t & 0x1f, inicio: i, fim: i + tam };
}

function filhos(b: Buffer, pai: Pick<Tlv, 'inicio' | 'fim'>): Tlv[] {
  const lista: Tlv[] = [];
  for (let pos = pai.inicio; pos < pai.fim; ) {
    const t = lerTlv(b, pos, pai.fim);
    lista.push(t);
    pos = t.fim;
  }
  return lista;
}

function lerOid(b: Buffer, t: Tlv): string {
  if (t.classe !== 0 || t.tag !== 6 || t.fim <= t.inicio) return '';
  const arcos: number[] = [];
  let v = 0;
  for (let i = t.inicio; i < t.fim; i++) {
    v = v * 128 + (b[i]! & 0x7f);
    if (!(b[i]! & 0x80)) {
      arcos.push(v);
      v = 0;
    }
  }
  const [primeiro = 0, ...resto] = arcos;
  const x = primeiro < 80 ? Math.floor(primeiro / 40) : 2;
  return [x, primeiro - 40 * x, ...resto].join('.');
}

/** Confere se o certificado possui extensão KeyUsage (2.5.29.15) com o bit `digitalSignature` ligado. */
export function possuiDigitalSignature(cert: X509Certificate): boolean {
  const der = cert.raw;
  try {
    const [tbs] = filhos(der, lerTlv(der, 0, der.length));
    const extensoes = filhos(der, tbs!).find((t) => t.classe === 2 && t.tag === 3 && t.construido);
    if (!extensoes) return false;
    for (const ext of filhos(der, filhos(der, extensoes)[0]!)) {
      const partes = filhos(der, ext);
      if (lerOid(der, partes[0]!) !== OID_KEY_USAGE) continue;
      // Extension ::= SEQUENCE { extnID OID, critical BOOLEAN OPTIONAL, extnValue OCTET STRING }
      const octet = partes[partes.length - 1]!;
      const bitString = lerTlv(der, octet.inicio, octet.fim);
      if (bitString.classe !== 0 || bitString.tag !== 3 || bitString.fim - bitString.inicio < 2) return false;
      const flags = der[bitString.inicio + 1]!;
      return (flags & 0x80) !== 0;
    }
  } catch {
    return false;
  }
  return false;
}

/**
 * T-0079 (RN-CORE-06, ADR 0005): valida a cadeia de certificação ICP-Brasil de um certificado A1 conforme o ambiente.
 */
export function validarCadeiaIcpBrasil(e: EntradaValidacaoCadeiaIcp): ResultadoValidacaoCadeiaIcp {
  const agora = e.agora ?? new Date();
  const { titular, ambiente } = e;

  if (!dentroDaValidade(titular, agora)) return falha('A1_FORA_DA_VALIDADE');

  const autoassinado = ehAutoassinado(titular);
  if (ambiente === 'homologacao') {
    const avisos: string[] = [];
    if (autoassinado) avisos.push('Certificado autoassinado aceito apenas em homologação.');
    else if (!ehDnIcpBrasil(titular.issuer)) avisos.push('Certificado fora da cadeia ICP-Brasil aceito apenas em homologação.');
    return { ok: true, icpBrasil: !autoassinado && ehDnIcpBrasil(titular.issuer), avisos };
  }

  // Ambiente de produção: validação estrita ICP-Brasil.
  if (autoassinado) return falha('A1_AUTOASSINADO_PRODUCAO');
  if (!possuiDigitalSignature(titular)) return falha('A1_KEY_USAGE_INVALIDO');
  if (!ehDnIcpBrasil(titular.issuer)) return falha('A1_CADEIA_ICP_AUSENTE');

  const candidatos = (e.cadeia ?? []).filter((c) => c.fingerprint256 !== titular.fingerprint256);
  if (candidatos.length === 0) return falha('A1_CADEIA_ICP_AUSENTE');

  const visitados = new Set<string>([titular.fingerprint256]);
  let atual: X509Certificate = titular;
  let elosVerificados = 0;

  for (let passo = 0; passo < MAX_PROFUNDIDADE_CADEIA; passo++) {
    const emissor = candidatos.find((c) => !visitados.has(c.fingerprint256) && atual.checkIssued(c));
    if (!emissor) break;

    if (!emissor.ca) return falha('A1_CADEIA_ICP_INVALIDA');
    if (!ehDnIcpBrasil(emissor.subject) || !ehDnIcpBrasil(emissor.issuer)) return falha('A1_CADEIA_ICP_INVALIDA');
    if (!dentroDaValidade(emissor, agora)) return falha('A1_CADEIA_ICP_INVALIDA');
    let assinaturaValida = false;
    try {
      assinaturaValida = atual.verify(emissor.publicKey);
    } catch {
      assinaturaValida = false;
    }
    if (!assinaturaValida) return falha('A1_CADEIA_ICP_INVALIDA');

    visitados.add(emissor.fingerprint256);
    elosVerificados += 1;

    if (ehAutoassinado(emissor)) {
      // Âncora raiz da cadeia fornecida: confere autoassinatura criptográfica.
      let raizOk = false;
      try {
        raizOk = emissor.verify(emissor.publicKey);
      } catch {
        raizOk = false;
      }
      if (!raizOk) return falha('A1_CADEIA_ICP_INVALIDA');
      break;
    }
    atual = emissor;
  }

  if (elosVerificados === 0) return falha('A1_CADEIA_ICP_INVALIDA');
  return { ok: true, icpBrasil: true, avisos: [] };
}
