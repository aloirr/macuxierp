/**
 * Assinatura e verificação HMAC-SHA256 para o Hub de Identidades ERP ↔ FDV (`/integracao/v1/identidades/*`).
 * Separado de `./identidade-unificada` porque usa `node:crypto` (mantendo `./identidade-unificada` 100% browser-safe).
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { CABECALHOS_IDENTIDADE_HMAC } from './identidade-unificada';

export const JANELA_ANTI_REPLAY_IDENTIDADE_S = 300;
const HEX_64 = /^[0-9a-f]{64}$/;

export function calcularAssinaturaIdentidadeHmac(segredo: string, timestampS: number, corpoUtf8: string): string {
  if (!segredo || segredo.trim().length < 16) {
    throw new RangeError('calcularAssinaturaIdentidadeHmac: segredo deve ter ao menos 16 caracteres');
  }
  return createHmac('sha256', Buffer.from(segredo, 'utf8'))
    .update(`${timestampS}.${corpoUtf8}`, 'utf8')
    .digest('hex');
}

export function assinarRequisicaoIdentidadeHmac(entrada: {
  segredo: string;
  corpo: unknown;
  timestampS?: number;
}): { corpoUtf8: string; cabecalhos: Readonly<Record<string, string>> } {
  const timestampS = entrada.timestampS ?? Math.floor(Date.now() / 1000);
  const corpoUtf8 = typeof entrada.corpo === 'string' ? entrada.corpo : JSON.stringify(entrada.corpo ?? {});
  const assinatura = calcularAssinaturaIdentidadeHmac(entrada.segredo, timestampS, corpoUtf8);
  return {
    corpoUtf8,
    cabecalhos: Object.freeze({
      'content-type': 'application/json; charset=utf-8',
      [CABECALHOS_IDENTIDADE_HMAC.timestamp]: String(timestampS),
      [CABECALHOS_IDENTIDADE_HMAC.assinatura]: assinatura,
    }),
  };
}

export function verificarRequisicaoIdentidadeHmac(entrada: {
  segredo: string;
  timestampCabecalho: string | undefined;
  assinaturaCabecalho: string | undefined;
  corpoUtf8: string;
  agoraS?: number;
  janelaS?: number;
}): boolean {
  if (!entrada.segredo || entrada.segredo.trim().length < 16) return false;
  const tsStr = (entrada.timestampCabecalho ?? '').trim();
  const sig = (entrada.assinaturaCabecalho ?? '').trim().toLowerCase();
  if (!/^\d{1,12}$/.test(tsStr) || !HEX_64.test(sig)) return false;

  const ts = Number(tsStr);
  const agora = entrada.agoraS ?? Math.floor(Date.now() / 1000);
  const janela = entrada.janelaS ?? JANELA_ANTI_REPLAY_IDENTIDADE_S;
  if (Math.abs(agora - ts) > janela) return false;

  const esperado = calcularAssinaturaIdentidadeHmac(entrada.segredo, ts, entrada.corpoUtf8);
  const a = Buffer.from(sig, 'hex');
  const b = Buffer.from(esperado, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}
