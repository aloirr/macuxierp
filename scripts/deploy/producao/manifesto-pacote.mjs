#!/usr/bin/env node
/**
 * Manifesto assinado Ed25519 para pacotes offline S3 da Esteira Turbo Macuxi.
 *
 * Amarra os 12 campos obrigatórios:
 *   produto, versao, sha, pacote_arquivo, pacote_sha256, sha256sums_interno_sha256,
 *   imagens_digests, mail_incluido, migracao_head, issue_numero, aprovado_por, aprovado_em_utc.
 *
 * Verificação 100% offline na VM contra /etc/macuxi/pacote-ed25519.pub usando apenas node:crypto.
 */
import crypto from 'node:crypto';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const CAMPOS_OBRIGATORIOS = [
  'produto',
  'versao',
  'sha',
  'pacote_arquivo',
  'pacote_sha256',
  'sha256sums_interno_sha256',
  'imagens_digests',
  'mail_incluido',
  'migracao_head',
  'issue_numero',
  'aprovado_por',
  'aprovado_em_utc',
];

const HEX_40 = /^[0-9a-f]{40}$/;
const HEX_64 = /^[0-9a-f]{64}$/;

export function sha256Arquivo(caminho) {
  return crypto.createHash('sha256').update(readFileSync(caminho)).digest('hex');
}

export function gerarParChavesEd25519() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  return { publicaPem: publicKey, privadaPem: privateKey };
}

export function validarManifesto(m) {
  if (!m || typeof m !== 'object' || Array.isArray(m)) {
    throw new Error('manifesto inválido: esperado objeto JSON');
  }
  for (const campo of CAMPOS_OBRIGATORIOS) {
    if (!(campo in m)) throw new Error(`manifesto inválido: campo obrigatório ausente (${campo})`);
  }
  if (m.produto !== 'erp' && m.produto !== 'fdv' && m.produto !== 'mail') {
    throw new Error(`manifesto inválido: produto deve ser "erp", "fdv" ou "mail" (recebido: ${m.produto})`);
  }
  if (typeof m.versao !== 'string' || !/^[A-Za-z0-9._-]+$/.test(m.versao)) {
    throw new Error(`manifesto inválido: versão inválida (${m.versao})`);
  }
  if (typeof m.sha !== 'string' || !HEX_40.test(m.sha)) {
    throw new Error(`manifesto inválido: sha deve ter 40 hex minúsculos (${m.sha})`);
  }
  if (typeof m.pacote_arquivo !== 'string' || !/^macuxi(?:erp|fdv|erp-mail)-[A-Za-z0-9._-]+\.tar\.(?:zst|gz)$/.test(m.pacote_arquivo)) {
    throw new Error(`manifesto inválido: pacote_arquivo inválido (${m.pacote_arquivo})`);
  }
  if (typeof m.pacote_sha256 !== 'string' || !HEX_64.test(m.pacote_sha256)) {
    throw new Error('manifesto inválido: pacote_sha256 deve ser SHA-256 hex de 64 caracteres');
  }
  if (typeof m.sha256sums_interno_sha256 !== 'string' || !HEX_64.test(m.sha256sums_interno_sha256)) {
    throw new Error('manifesto inválido: sha256sums_interno_sha256 deve ser SHA-256 hex de 64 caracteres');
  }
  if (!m.imagens_digests || typeof m.imagens_digests !== 'object' || Array.isArray(m.imagens_digests)) {
    throw new Error('manifesto inválido: imagens_digests deve ser objeto');
  }
  if (typeof m.mail_incluido !== 'boolean') {
    throw new Error('manifesto inválido: mail_incluido deve ser booleano');
  }
  if (typeof m.migracao_head !== 'string' || m.migracao_head.trim() === '') {
    throw new Error('manifesto inválido: migracao_head obrigatório');
  }
  if (!Number.isInteger(m.issue_numero) || m.issue_numero < 0) {
    throw new Error('manifesto inválido: issue_numero deve ser inteiro >= 0');
  }
  if (typeof m.aprovado_por !== 'string' || m.aprovado_por.trim() === '') {
    throw new Error('manifesto inválido: aprovado_por obrigatório');
  }
  if (typeof m.aprovado_em_utc !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(m.aprovado_em_utc)) {
    throw new Error('manifesto inválido: aprovado_em_utc deve estar em ISO-8601 UTC');
  }
  return true;
}

export function serializarManifesto(dados) {
  validarManifesto(dados);
  const ordenado = {};
  for (const k of CAMPOS_OBRIGATORIOS) {
    if (k === 'imagens_digests') {
      const d = {};
      for (const dk of Object.keys(dados.imagens_digests).sort()) {
        d[dk] = dados.imagens_digests[dk];
      }
      ordenado[k] = d;
    } else {
      ordenado[k] = dados[k];
    }
  }
  return `${JSON.stringify(ordenado, null, 2)}\n`;
}

export function assinarManifestoJson(manifestoJson, chavePrivadaPem) {
  const objeto = JSON.parse(manifestoJson);
  validarManifesto(objeto);
  const key = crypto.createPrivateKey(chavePrivadaPem);
  const sig = crypto.sign(null, Buffer.from(manifestoJson, 'utf8'), key);
  return `${sig.toString('base64')}\n`;
}

export function verificarManifestoAssinado({
  manifestoJson,
  assinaturaB64,
  chavePublicaPem,
  pacoteSha256Esperado = null,
  sha256sumsInternoEsperado = null,
  produtoEsperado = null,
}) {
  let manifesto;
  try {
    manifesto = JSON.parse(manifestoJson);
  } catch {
    return { ok: false, erro: 'manifesto.json não é JSON válido' };
  }
  try {
    validarManifesto(manifesto);
  } catch (e) {
    return { ok: false, erro: e.message };
  }
  if (produtoEsperado && manifesto.produto !== produtoEsperado) {
    return { ok: false, erro: `produto divergente: esperado ${produtoEsperado}, manifesto traz ${manifesto.produto}` };
  }
  let okSig = false;
  try {
    const pub = crypto.createPublicKey(chavePublicaPem);
    const sigBuf = Buffer.from(String(assinaturaB64 || '').trim(), 'base64');
    if (sigBuf.length !== 64) {
      return { ok: false, erro: 'assinatura Ed25519 inválida (comprimento diferente de 64 bytes)' };
    }
    okSig = crypto.verify(null, Buffer.from(manifestoJson, 'utf8'), pub, sigBuf);
  } catch (e) {
    return { ok: false, erro: `falha ao verificar assinatura Ed25519: ${e.message}` };
  }
  if (!okSig) {
    return { ok: false, erro: 'assinatura Ed25519 inválida: manifesto adulterado ou chave pública incorreta' };
  }
  if (pacoteSha256Esperado && manifesto.pacote_sha256 !== pacoteSha256Esperado) {
    return {
      ok: false,
      erro: `SHA-256 do pacote diverge do manifesto assinado (esperado ${manifesto.pacote_sha256}, calculado ${pacoteSha256Esperado})`,
    };
  }
  if (sha256sumsInternoEsperado && manifesto.sha256sums_interno_sha256 !== sha256sumsInternoEsperado) {
    return {
      ok: false,
      erro: `SHA256SUMS interno diverge do manifesto assinado (esperado ${manifesto.sha256sums_interno_sha256}, calculado ${sha256sumsInternoEsperado})`,
    };
  }
  return { ok: true, manifesto };
}

function lerFlag(args, nome, padrao = '') {
  const i = args.indexOf(nome);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : padrao;
}

function normalizarPemEnv(valor) {
  const limpo = String(valor || '').trim();
  if (!limpo) return '';
  if (limpo.includes('-----BEGIN')) return `${limpo.replace(/\\n/g, '\n')}\n`;
  // Permite chave em Base64 de uma linha no secret do GitHub
  return Buffer.from(limpo, 'base64').toString('utf8');
}

function main() {
  const args = process.argv.slice(2);
  const sub = args[0];

  if (sub === 'gerar-chaves') {
    const privOut = lerFlag(args, '--privada', '');
    const pubOut = lerFlag(args, '--publica', '');
    if (!privOut || !pubOut) {
      console.error('Uso: manifesto-pacote.mjs gerar-chaves --privada <arq> --publica <arq>');
      process.exit(2);
    }
    const { publicaPem, privadaPem } = gerarParChavesEd25519();
    writeFileSync(privOut, privadaPem, { mode: 0o600 });
    chmodSync(privOut, 0o600);
    writeFileSync(pubOut, publicaPem, { mode: 0o644 });
    console.log(`[manifesto-pacote] par Ed25519 gerado (pública: ${pubOut}; privada 0600: ${privOut})`);
    return;
  }

  if (sub === 'assinar') {
    const entrada = lerFlag(args, '--manifesto', '');
    const saidaManifesto = lerFlag(args, '--saida-manifesto', entrada);
    const saidaSig = lerFlag(args, '--saida-sig', `${saidaManifesto}.sig`);
    const chaveArq = lerFlag(args, '--chave-privada', '');
    const pacoteArq = lerFlag(args, '--pacote', '');
    const sumsInternoArq = lerFlag(args, '--sha256sums-interno', '');

    let dados;
    if (entrada && existsSync(entrada)) {
      dados = JSON.parse(readFileSync(entrada, 'utf8'));
    } else {
      dados = {};
    }

    const sobrescrever = (flag, campo, conv = (v) => v) => {
      const v = lerFlag(args, flag, '');
      if (v !== '') dados[campo] = conv(v);
    };
    sobrescrever('--produto', 'produto');
    sobrescrever('--versao', 'versao');
    sobrescrever('--sha', 'sha');
    sobrescrever('--pacote-arquivo', 'pacote_arquivo');
    sobrescrever('--pacote-sha256', 'pacote_sha256');
    sobrescrever('--sha256sums-interno-sha256', 'sha256sums_interno_sha256');
    sobrescrever('--imagens-digests', 'imagens_digests', (v) => JSON.parse(v));
    sobrescrever('--mail-incluido', 'mail_incluido', (v) => v === 'true' || v === '1');
    sobrescrever('--migracao-head', 'migracao_head');
    sobrescrever('--issue-numero', 'issue_numero', (v) => Number.parseInt(v, 10));
    sobrescrever('--aprovado-por', 'aprovado_por');
    sobrescrever('--aprovado-em-utc', 'aprovado_em_utc');

    if (pacoteArq && existsSync(pacoteArq)) {
      dados.pacote_arquivo = dados.pacote_arquivo || path.basename(pacoteArq);
      dados.pacote_sha256 = sha256Arquivo(pacoteArq);
    }
    if (sumsInternoArq && existsSync(sumsInternoArq)) {
      dados.sha256sums_interno_sha256 = sha256Arquivo(sumsInternoArq);
    }
    if (!dados.aprovado_em_utc) {
      dados.aprovado_em_utc = new Date().toISOString();
    }

    const chavePem = chaveArq
      ? readFileSync(chaveArq, 'utf8')
      : normalizarPemEnv(process.env.MACUXI_PACOTE_ED25519_PRIV);
    if (!chavePem) {
      console.error('[manifesto-pacote] ERRO: informe --chave-privada ou MACUXI_PACOTE_ED25519_PRIV');
      process.exit(1);
    }

    const jsonCanonico = serializarManifesto(dados);
    const sig = assinarManifestoJson(jsonCanonico, chavePem);
    if (!saidaManifesto) {
      console.error('[manifesto-pacote] ERRO: informe --saida-manifesto');
      process.exit(2);
    }
    writeFileSync(saidaManifesto, jsonCanonico, { mode: 0o644 });
    writeFileSync(saidaSig, sig, { mode: 0o644 });
    console.log(`[manifesto-pacote] manifesto assinado com Ed25519: ${saidaManifesto} + ${saidaSig}`);
    return;
  }

  if (sub === 'verificar') {
    const manifestoArq = lerFlag(args, '--manifesto', '');
    const sigArq = lerFlag(args, '--sig', `${manifestoArq}.sig`);
    const pubArq = lerFlag(args, '--chave-publica', '/etc/macuxi/pacote-ed25519.pub');
    const pacoteArq = lerFlag(args, '--pacote', '');
    const sumsInternoArq = lerFlag(args, '--sha256sums-interno', '');
    const produtoEsperado = lerFlag(args, '--produto', '') || null;

    if (!manifestoArq || !existsSync(manifestoArq)) {
      console.error(`[manifesto-pacote] ERRO: manifesto não encontrado (${manifestoArq})`);
      process.exit(1);
    }
    if (!existsSync(sigArq)) {
      console.error(`[manifesto-pacote] ERRO: assinatura não encontrada (${sigArq})`);
      process.exit(1);
    }
    if (!existsSync(pubArq)) {
      console.error(`[manifesto-pacote] ERRO: chave pública Ed25519 não encontrada (${pubArq})`);
      process.exit(1);
    }
    const res = verificarManifestoAssinado({
      manifestoJson: readFileSync(manifestoArq, 'utf8'),
      assinaturaB64: readFileSync(sigArq, 'utf8'),
      chavePublicaPem: readFileSync(pubArq, 'utf8'),
      pacoteSha256Esperado: pacoteArq && existsSync(pacoteArq) ? sha256Arquivo(pacoteArq) : null,
      sha256sumsInternoEsperado: sumsInternoArq && existsSync(sumsInternoArq) ? sha256Arquivo(sumsInternoArq) : null,
      produtoEsperado,
    });
    if (!res.ok) {
      console.error(`[manifesto-pacote] ERRO: ${res.erro}`);
      process.exit(1);
    }
    console.log(JSON.stringify({ ok: true, produto: res.manifesto.produto, versao: res.manifesto.versao, sha: res.manifesto.sha, migracao_head: res.manifesto.migracao_head, mail_incluido: res.manifesto.mail_incluido }));
    return;
  }

  console.error('Uso: manifesto-pacote.mjs <gerar-chaves|assinar|verificar> [opções]');
  process.exit(2);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
