/**
 * Assinatura e verificação HMAC-SHA256 de webhooks da API REST Central (ADR 0027 §7.2, RN-INF-23).
 *
 * Separado de `./api-v1` porque usa `node:crypto`: assim `./api-v1` e `./portal-api-rest` permanecem 100%
 * livres de módulos Node para consumo seguro em Client Components (`'use client'`) do `apps/web`.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  CABECALHOS_API_REST,
  EnvelopeWebhookRest,
  JANELA_ANTI_REPLAY_WEBHOOK_S,
  type EventoWebhookApiRest,
} from './api-v1';

const PADRAO_HEX_SHA256 = /^[0-9a-f]{64}$/;
const PADRAO_TIMESTAMP_S = /^\d{1,12}$/;

function calcularHmacHex(segredo: string, timestampS: number, corpoUtf8: string): string {
  return createHmac('sha256', Buffer.from(segredo, 'utf8'))
    .update(`${timestampS}.${corpoUtf8}`, 'utf8')
    .digest('hex');
}

/**
 * Gera o cabeçalho `X-Macuxi-Webhook-Signature` (`t=<ts>,v1=<hex>[,v1=<hex_anterior>]`, RN-INF-23).
 * Quando `segredoAnterior` está ativo durante a janela dupla de rotação de 24 h, inclui ambas as assinaturas `v1`.
 */
export function assinarWebhookHmac(entrada: {
  segredo: string;
  segredoAnterior?: string | null;
  timestampS: number;
  corpoUtf8: string;
}): string {
  if (!entrada.segredo || entrada.segredo.trim().length === 0) {
    throw new RangeError('assinarWebhookHmac: segredo obrigatório');
  }
  if (!Number.isInteger(entrada.timestampS) || entrada.timestampS < 0) {
    throw new RangeError('assinarWebhookHmac: timestampS deve ser inteiro não-negativo em segundos');
  }
  const partes = [`t=${entrada.timestampS}`, `v1=${calcularHmacHex(entrada.segredo, entrada.timestampS, entrada.corpoUtf8)}`];
  if (entrada.segredoAnterior && entrada.segredoAnterior.trim().length > 0) {
    partes.push(`v1=${calcularHmacHex(entrada.segredoAnterior, entrada.timestampS, entrada.corpoUtf8)}`);
  }
  return partes.join(',');
}

/**
 * Monta o envelope JSON (`EnvelopeWebhookRest`) e os cabeçalhos HTTP assinados com HMAC-SHA256 da ADR 0027 §7.2
 * (`X-Macuxi-Webhook-Id`, `X-Macuxi-Webhook-Event`, `X-Macuxi-Webhook-Timestamp`, `X-Macuxi-Webhook-Signature`),
 * suportando a janela dupla de rotação de 24 h (`segredoAnterior`).
 */
export function assinarWebhookApiRest(entrada: {
  readonly id: string;
  readonly evento: EventoWebhookApiRest;
  readonly tenantCodigo: string;
  readonly ocorridoEm: string;
  readonly dados: Record<string, unknown>;
  readonly segredo: string;
  readonly segredoAnterior?: string | null;
  readonly timestampS: number;
}): { readonly corpoUtf8: string; readonly cabecalhos: Readonly<Record<string, string>> } {
  const envelope = EnvelopeWebhookRest.parse({
    id: entrada.id,
    evento: entrada.evento,
    tenant_codigo: entrada.tenantCodigo,
    ocorrido_em: entrada.ocorridoEm,
    dados: entrada.dados,
  });
  const corpoUtf8 = JSON.stringify(envelope);
  const assinatura = assinarWebhookHmac({
    segredo: entrada.segredo,
    ...(entrada.segredoAnterior !== undefined ? { segredoAnterior: entrada.segredoAnterior } : {}),
    timestampS: entrada.timestampS,
    corpoUtf8,
  });
  return {
    corpoUtf8,
    cabecalhos: Object.freeze({
      'content-type': 'application/json; charset=utf-8',
      'user-agent': 'macuxierp-webhook/1.0',
      [CABECALHOS_API_REST.webhookId]: envelope.id,
      [CABECALHOS_API_REST.webhookEvent]: envelope.evento,
      [CABECALHOS_API_REST.webhookTimestamp]: String(entrada.timestampS),
      [CABECALHOS_API_REST.webhookSignature]: assinatura,
    }),
  };
}

export type MotivoAssinaturaWebhookInvalida =
  | 'cabecalho_invalido'
  | 'segredo_ausente'
  | 'timestamp_fora_da_janela'
  | 'assinatura_invalida';

export type ResultadoVerificacaoWebhook =
  | { readonly ok: true; readonly timestampS: number }
  | { readonly ok: false; readonly motivo: MotivoAssinaturaWebhookInvalida; readonly timestampS?: number };

/**
 * Verifica `X-Macuxi-Webhook-Signature` usando `timingSafeEqual`, janela anti-replay (±5 min) e suporte a janela dupla
 * de segredos (`RN-INF-23`). Aceita tanto múltiplos `v1=` no cabeçalho quanto múltiplos segredos no receptor.
 */
export function verificarAssinaturaWebhookHmac(entrada: {
  assinaturaCabecalho: string;
  segredos: string | readonly string[];
  corpoUtf8: string;
  agoraS?: number;
  janelaSegundos?: number;
}): ResultadoVerificacaoWebhook {
  const listaSegredos = (typeof entrada.segredos === 'string' ? [entrada.segredos] : entrada.segredos)
    .filter((s) => typeof s === 'string' && s.trim().length > 0);
  if (listaSegredos.length === 0) {
    return { ok: false, motivo: 'segredo_ausente' };
  }

  if (typeof entrada.assinaturaCabecalho !== 'string' || entrada.assinaturaCabecalho.trim().length === 0) {
    return { ok: false, motivo: 'cabecalho_invalido' };
  }

  let timestampS: number | null = null;
  const assinaturasV1: Buffer[] = [];

  for (const trechoBruto of entrada.assinaturaCabecalho.split(',')) {
    const trecho = trechoBruto.trim();
    if (!trecho) continue;
    const eq = trecho.indexOf('=');
    if (eq <= 0) return { ok: false, motivo: 'cabecalho_invalido' };
    const chave = trecho.slice(0, eq).trim();
    const valor = trecho.slice(eq + 1).trim();
    if (chave === 't') {
      if (timestampS !== null || !PADRAO_TIMESTAMP_S.test(valor)) {
        return { ok: false, motivo: 'cabecalho_invalido' };
      }
      timestampS = Number(valor);
    } else if (chave === 'v1') {
      const hex = valor.toLowerCase();
      if (!PADRAO_HEX_SHA256.test(hex)) {
        return { ok: false, motivo: 'cabecalho_invalido' };
      }
      assinaturasV1.push(Buffer.from(hex, 'hex'));
    }
  }

  if (timestampS === null || assinaturasV1.length === 0) {
    return { ok: false, motivo: 'cabecalho_invalido' };
  }

  const agoraS = entrada.agoraS ?? Math.floor(Date.now() / 1000);
  const janela = entrada.janelaSegundos ?? JANELA_ANTI_REPLAY_WEBHOOK_S;
  if (!Number.isFinite(agoraS) || !Number.isFinite(janela) || janela < 0 || Math.abs(agoraS - timestampS) > janela) {
    return { ok: false, motivo: 'timestamp_fora_da_janela', timestampS };
  }

  let casou = false;
  for (const segredo of listaSegredos) {
    const esperado = Buffer.from(calcularHmacHex(segredo, timestampS, entrada.corpoUtf8), 'hex');
    for (const recebido of assinaturasV1) {
      if (recebido.length === esperado.length && timingSafeEqual(recebido, esperado)) {
        casou = true;
      }
    }
  }

  return casou
    ? { ok: true, timestampS }
    : { ok: false, motivo: 'assinatura_invalida', timestampS };
}
