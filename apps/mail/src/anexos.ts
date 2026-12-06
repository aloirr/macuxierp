/**
 * Validação de anexos do Macuxi Mail (ADR 0029):
 * - Bloqueio total de executáveis, scripts e SVG executável (extensão + magic bytes).
 * - Teto de 15 MB por anexo e 25 MB no somatório do e-mail.
 * - Sanitização do nome de arquivo e geração de Content-Disposition seguro.
 */
import { createHash } from 'node:crypto';
import {
  EXTENSOES_PROIBIDAS_MAIL,
  TAMANHO_MAXIMO_ANEXO_MAIL,
  TAMANHO_MAXIMO_EMAIL_MAIL,
} from '@macuxierp/platform-sdk';

const MIMES_PERMITIDOS = new Set([
  'application/pdf',
  'text/plain',
  'text/csv',
  'application/json',
  'application/xml',
  'text/xml',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/zip',
  'application/x-zip-compressed',
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'application/octet-stream',
]);

const EXTENSOES_PROIBIDAS_SET = new Set<string>(EXTENSOES_PROIBIDAS_MAIL);

export type ResultadoValidacaoAnexo =
  | { valido: true; nomeSeguro: string; mimeSeguro: string; tamanhoBytes: number; sha256: string }
  | { valido: false; codigo: string; mensagem: string };

export function sanitizarNomeArquivo(nome: string): string {
  const semControle = [...nome]
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      return code >= 0x20 && code !== 0x7f;
    })
    .join('');
  const base = semControle
    .replace(/[/\\]+/g, '_')
    .replace(/["';<>|*?]/g, '')
    .trim();
  const limitado = base.slice(0, 180);
  return limitado || 'anexo.bin';
}

function extrairExtensoes(nome: string): string[] {
  const baixo = nome.toLowerCase();
  const partes = baixo.split('.');
  if (partes.length < 2) return [];
  // Verifica a última extensão e a penúltima (proteção contra dupla extensão ex.: nota.pdf.exe)
  const ult = `.${partes[partes.length - 1]}`;
  const pen = partes.length >= 3 ? `.${partes[partes.length - 2]}` : '';
  return pen ? [ult, pen] : [ult];
}

function detectarBinarioOuScriptProibido(buf: Buffer): string | null {
  if (buf.length >= 2 && buf[0] === 0x4d && buf[1] === 0x5a) return 'executavel_pe_mz';
  if (buf.length >= 4 && buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46) return 'executavel_elf';
  if (
    buf.length >= 4 &&
    ((buf[0] === 0xcf && buf[1] === 0xfa && buf[2] === 0xed && buf[3] === 0xfe) ||
      (buf[0] === 0xfe && buf[1] === 0xed && buf[2] === 0xfa && buf[3] === 0xcf))
  ) {
    return 'executavel_macho';
  }
  if (buf.length >= 2 && buf[0] === 0x23 && buf[1] === 0x21) return 'script_shebang';
  const inicio = buf.subarray(0, 256).toString('utf8').trimStart().toLowerCase();
  if (inicio.startsWith('<svg') || inicio.includes('<svg ')) return 'svg_executavel';
  if (inicio.startsWith('<!doctype html') || inicio.startsWith('<html') || inicio.startsWith('<script')) {
    return 'html_executavel';
  }
  return null;
}

export function validarAnexoMail(p: { nomeArquivo: string; mimeType: string; conteudo: Buffer }): ResultadoValidacaoAnexo {
  const nomeSeguro = sanitizarNomeArquivo(p.nomeArquivo);
  for (const ext of extrairExtensoes(nomeSeguro)) {
    if (EXTENSOES_PROIBIDAS_SET.has(ext)) {
      return {
        valido: false,
        codigo: 'ANEXO_EXTENSAO_BLOQUEADA',
        mensagem: `Tipo de arquivo bloqueado por segurança (${ext}).`,
      };
    }
  }

  if (p.conteudo.length > TAMANHO_MAXIMO_ANEXO_MAIL) {
    return {
      valido: false,
      codigo: 'ANEXO_MUITO_GRANDE',
      mensagem: 'O anexo ultrapassa o limite máximo de 15 MB.',
    };
  }

  const binarioProibido = detectarBinarioOuScriptProibido(p.conteudo);
  if (binarioProibido) {
    return {
      valido: false,
      codigo: 'ANEXO_CONTEUDO_BLOQUEADO',
      mensagem: 'Conteúdo executável ou script bloqueado por segurança.',
    };
  }

  const mimeLimpo = (p.mimeType || 'application/octet-stream').split(';')[0]!.trim().toLowerCase();
  if (mimeLimpo.includes('javascript') || mimeLimpo.includes('x-msdownload') || mimeLimpo.includes('svg') || mimeLimpo === 'text/html') {
    return {
      valido: false,
      codigo: 'ANEXO_MIME_BLOQUEADO',
      mensagem: `Tipo MIME bloqueado por segurança (${mimeLimpo}).`,
    };
  }
  const mimeSeguro = MIMES_PERMITIDOS.has(mimeLimpo) ? mimeLimpo : 'application/octet-stream';
  const sha256 = createHash('sha256').update(p.conteudo).digest('hex');

  return { valido: true, nomeSeguro, mimeSeguro, tamanhoBytes: p.conteudo.length, sha256 };
}

export function validarTetoTotalAnexos(tamanhosBytes: readonly number[]): boolean {
  const soma = tamanhosBytes.reduce((acc, n) => acc + Math.max(0, n), 0);
  return soma <= TAMANHO_MAXIMO_EMAIL_MAIL;
}

export function cabecalhoContentDisposition(nomeArquivo: string): string {
  const seguro = sanitizarNomeArquivo(nomeArquivo).replace(/[^\x20-\x7e]/g, '_');
  const encoded = encodeURIComponent(sanitizarNomeArquivo(nomeArquivo));
  return `attachment; filename="${seguro}"; filename*=UTF-8''${encoded}`;
}
