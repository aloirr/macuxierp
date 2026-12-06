/**
 * Verificação criptográfica Svix para webhooks do Resend (ADR 0029):
 * - Confere `svix-id`, `svix-timestamp` (janela máxima de ±5 min contra replay) e `svix-signature` (HMAC-SHA256 sobre
 *   `${svix-id}.${svix-timestamp}.${rawBody}` em tempo constante).
 * - Aceita múltiplas assinaturas separadas por espaço (`v1,<b64> v1,<b64>`), conforme especificação Svix.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

export const TOLERANCIA_SVIX_SEGUNDOS = 300;

export interface CabecalhosSvix {
  svixId: string | undefined;
  svixTimestamp: string | undefined;
  svixSignature: string | undefined;
}

export type ResultadoSvix = { valido: true; svixId: string; timestampSegundos: number } | { valido: false; motivo: string };

function decodificarSegredoSvix(secret: string): Buffer | null {
  const limpo = secret.trim();
  if (!limpo) return null;
  const semPrefixo = limpo.startsWith('whsec_') ? limpo.slice('whsec_'.length) : limpo;
  const buf = Buffer.from(semPrefixo, 'base64');
  return buf.length >= 16 ? buf : null;
}

/** Assina payload no formato Svix (`v1,<base64>`) — usado nos testes e no verificador. */
export function assinarSvix(p: { secret: string; svixId: string; svixTimestamp: string; rawBody: string | Buffer }): string {
  const chave = decodificarSegredoSvix(p.secret);
  if (!chave) throw new Error('segredo Svix inválido');
  const corpo = typeof p.rawBody === 'string' ? p.rawBody : p.rawBody.toString('utf8');
  const assinatura = createHmac('sha256', chave).update(`${p.svixId}.${p.svixTimestamp}.${corpo}`, 'utf8').digest('base64');
  return `v1,${assinatura}`;
}

export function verificarAssinaturaSvix(p: {
  secret: string;
  rawBody: string | Buffer;
  cabecalhos: CabecalhosSvix;
  agoraMs?: number;
  toleranciaSegundos?: number;
}): ResultadoSvix {
  const svixId = p.cabecalhos.svixId?.trim() ?? '';
  const svixTimestamp = p.cabecalhos.svixTimestamp?.trim() ?? '';
  const svixSignature = p.cabecalhos.svixSignature?.trim() ?? '';

  if (!svixId || !svixTimestamp || !svixSignature) {
    return { valido: false, motivo: 'cabecalhos_ausentes' };
  }
  if (!/^\d{1,12}$/.test(svixTimestamp)) {
    return { valido: false, motivo: 'timestamp_invalido' };
  }

  const tsSeg = Number.parseInt(svixTimestamp, 10);
  const agoraSeg = Math.floor((p.agoraMs ?? Date.now()) / 1000);
  const tolerancia = p.toleranciaSegundos ?? TOLERANCIA_SVIX_SEGUNDOS;
  if (Math.abs(agoraSeg - tsSeg) > tolerancia) {
    return { valido: false, motivo: 'timestamp_expirado' };
  }

  const chave = decodificarSegredoSvix(p.secret);
  if (!chave) {
    return { valido: false, motivo: 'segredo_invalido' };
  }

  const corpo = typeof p.rawBody === 'string' ? p.rawBody : p.rawBody.toString('utf8');
  const esperado = createHmac('sha256', chave).update(`${svixId}.${svixTimestamp}.${corpo}`, 'utf8').digest();

  const assinaturas = svixSignature.split(/\s+/).filter(Boolean);
  for (const parte of assinaturas) {
    const idx = parte.indexOf(',');
    if (idx <= 0) continue;
    const versao = parte.slice(0, idx);
    const b64 = parte.slice(idx + 1);
    if (versao !== 'v1' || !b64) continue;
    const recebida = Buffer.from(b64, 'base64');
    if (recebida.length === esperado.length && timingSafeEqual(recebida, esperado)) {
      return { valido: true, svixId, timestampSegundos: tsSeg };
    }
  }

  return { valido: false, motivo: 'assinatura_invalida' };
}
