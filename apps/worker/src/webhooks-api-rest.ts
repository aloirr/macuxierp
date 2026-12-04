/**
 * Enfileirador e despachante de webhooks da API REST Central (T-0168 Fase 3C, ADR 0027 §§7 e 9.2, RN-INF-23).
 *
 * - Enfileirador (`plataforma.webhook-enfileirador`): consumidor da outbox `plataforma.evento` na transação do tenant;
 *   normaliza `@1` → `@v1`, verifica assinaturas ativas e não pausadas cuja credencial ativa tenha `<recurso>:webhook`,
 *   e grava em `plataforma.api_webhook_entrega` com deduplicação idempotente `(tenant_id, webhook_id, evento_id)`.
 * - Despachante (`plataforma.webhook-despachante`): rotina periódica que reserva entregas vencidas via `worker_global`
 *   (`FOR UPDATE SKIP LOCKED`), lê segredos cifrados exclusivamente por `plataforma.worker_webhook_segredos`, decifra com
 *   subchave HKDF `webhook.segredo@v1` (AAD = `aadDoTenant`), assina HMAC-SHA256 (suportando janela dupla de 24 h),
 *   envia fora de transação com proteção anti-SSRF, aplica backoff exponencial + jitter ±20% + `Retry-After` (máx. 1 h),
 *   move para `dlq` em erro permanente ou após 10 tentativas e aciona circuit breaker após 50 falhas consecutivas em DLQ.
 * - Expurgo LGPD (`plataforma.webhook-expurgo-payload`): rotina diária que zera `payload` com mais de 7 dias; entregas
 *   concluídas têm `payload` zerado imediatamente (ADR 0027 §9.1).
 * - Nunca registra segredo, chave, cifrado, payload ou PII em log (Regras 8 e 9).
 */
import {
  aadDoTenant,
  assinarWebhookApiRest,
  BACKOFF_WEBHOOK_SEGUNDOS,
  decifrarCampo,
  derivarSubchave,
  ESCOPOS_POR_EVENTO_WEBHOOK,
  EVENTOS_WEBHOOK_ASSINAVEIS,
  EventoWebhookApiRest,
  EventoWebhookAssinavel,
  FINALIDADE_SEGREDO_WEBHOOK,
  LIMITE_CIRCUIT_BREAKER_WEBHOOK,
  MAX_TENTATIVAS_WEBHOOK,
  normalizarEventoOutboxParaWebhook,
  type Banco,
  type ConsumidorEvento,
  type Transacao,
} from '@macuxierp/platform-sdk';
import type { Logger } from 'pino';
import type { AlertarWorker } from './portas';
import type { RotinaDiaria, RotinaPeriodica } from './rotinas';
import {
  enviarWebhookHttp,
  MAX_RETRY_AFTER_WEBHOOK_S,
  type CodigoErroWebhook,
  type EnviadorWebhookHttp,
  type ResolvedorDnsWebhook,
} from './webhooks-ssrf';

export const ID_CONSUMIDOR_ENFILEIRADOR_WEBHOOKS = 'plataforma.webhook-enfileirador';
export const ID_ROTINA_DESPACHANTE_WEBHOOKS = 'plataforma.webhook-despachante';
export const ID_ROTINA_EXPURGO_PAYLOAD_WEBHOOK = 'plataforma.webhook-expurgo-payload';
export const ALERTA_CIRCUIT_BREAKER_WEBHOOK = 'webhook_circuit_breaker';

const VERSAO_CHAVE_MESTRA = 1;
const RESERVA_EXPIRADA_MS = 5 * 60_000;
const ESPERA_WEBHOOK_PAUSADO_MS = 5 * 60_000;
const RETENCAO_PAYLOAD_DIAS = 7;
const INTERVALO_DESPACHANTE_PADRAO_MS = 2_000;
const HORA_UTC_EXPURGO_PAYLOAD = 6;

/** Todos os 19 eventos assináveis nos formatos interno (`@1`) e público (`@v1`) da outbox. */
export const EVENTOS_CONSUMIDOS_ENFILEIRADOR_WEBHOOKS: readonly string[] = Object.freeze(
  Array.from(
    new Set([
      ...EVENTOS_WEBHOOK_ASSINAVEIS,
      ...EVENTOS_WEBHOOK_ASSINAVEIS.map((evento) => evento.replace(/@v([1-9][0-9]*)$/, '@$1')),
    ]),
  ),
);

/**
 * Calcula o instante da próxima tentativa segundo ADR 0027 §7.3:
 * - Cronograma base `BACKOFF_WEBHOOK_SEGUNDOS` (10s → 12h) com jitter uniforme ±20%;
 * - Quando `retryAfterSegundos` está presente (`429`/`503`), respeita o valor limitado a 1 h (`MAX_RETRY_AFTER_WEBHOOK_S`).
 */
export function calcularProximaTentativaWebhook(
  agora: Date,
  tentativa: number,
  retryAfterSegundos: number | null = null,
  aleatorio: () => number = Math.random,
): Date {
  if (retryAfterSegundos !== null && Number.isFinite(retryAfterSegundos) && retryAfterSegundos > 0) {
    const limitado = Math.min(MAX_RETRY_AFTER_WEBHOOK_S, Math.max(1, Math.ceil(retryAfterSegundos)));
    return new Date(agora.getTime() + limitado * 1_000);
  }
  const indice = Math.min(Math.max(1, Math.trunc(tentativa)) - 1, BACKOFF_WEBHOOK_SEGUNDOS.length - 1);
  const base = BACKOFF_WEBHOOK_SEGUNDOS[indice]!;
  const r = Math.min(1, Math.max(0, aleatorio()));
  const fatorJitter = 0.8 + r * 0.4;
  const segundos = Math.max(1, Math.round(base * fatorJitter));
  return new Date(agora.getTime() + segundos * 1_000);
}

function payloadObjeto(valor: unknown): Record<string, unknown> {
  if (valor !== null && typeof valor === 'object' && !Array.isArray(valor)) {
    return valor as Record<string, unknown>;
  }
  return {};
}

/**
 * Consumidor da outbox `plataforma.evento`: enfileira entregas em `plataforma.api_webhook_entrega`
 * na mesma transação do tenant (`banco.comTenant`) para todas as assinaturas ativas e não pausadas
 * cuja credencial ativa possua `<recurso>:webhook` (ADR 0027 §7.3).
 */
export function criarConsumidorEnfileiradorWebhooks(d?: { agora?: () => Date }): ConsumidorEvento {
  const agora = d?.agora ?? (() => new Date());
  return {
    id: ID_CONSUMIDOR_ENFILEIRADOR_WEBHOOKS,
    eventos: EVENTOS_CONSUMIDOS_ENFILEIRADOR_WEBHOOKS,
    async tratar(evento, tx: Transacao): Promise<void> {
      const normalizado = normalizarEventoOutboxParaWebhook(evento.nome);
      const eventoValido = EventoWebhookAssinavel.safeParse(normalizado);
      if (!eventoValido.success) return;

      const escoposExigidos = ESCOPOS_POR_EVENTO_WEBHOOK[eventoValido.data];
      if (escoposExigidos.length === 0) return;

      const assinaturas = await tx.consultar<{ id: string }>(
        `SELECT w.id
           FROM plataforma.api_webhook w
           JOIN plataforma.api_credencial c
             ON c.tenant_id = w.tenant_id AND c.id = w.credencial_id
          WHERE w.tenant_id = plataforma.tenant_atual()
            AND w.ativo = true
            AND w.pausado_em IS NULL
            AND w.deleted_at IS NULL
            AND $1 = ANY(w.eventos)
            AND c.ativo = true
            AND c.substituida_em IS NULL
            AND c.revogada_em IS NULL
            AND c.deleted_at IS NULL
            AND c.escopos && $2::text[]`,
        [eventoValido.data, [...escoposExigidos]],
      );

      if (assinaturas.length === 0) return;

      const payloadJson = JSON.stringify(payloadObjeto(evento.payload));
      const instante = agora();
      for (const assinatura of assinaturas) {
        await tx.consultar(
          `INSERT INTO plataforma.api_webhook_entrega (
             tenant_id, webhook_id, evento_id, evento_nome, payload, estado, proxima_tentativa_em
           ) VALUES (
             plataforma.tenant_atual(), $1::uuid, $2::uuid, $3, $4::jsonb, 'pendente', $5
           )
           ON CONFLICT (tenant_id, webhook_id, evento_id) DO NOTHING`,
          [assinatura.id, evento.id, eventoValido.data, payloadJson, instante],
        );
      }
    },
  };
}

interface EntregaReservada {
  id: string;
  tenant_id: string;
  webhook_id: string;
  evento_id: string;
  evento_nome: string;
  payload: Record<string, unknown> | null;
  tentativas: number;
  created_at: Date | string;
}

interface MetadadosWebhook {
  url: string;
  ativo: boolean;
  pausado_em: Date | string | null;
  deleted_at: Date | string | null;
  tenant_slug: string;
  tenant_situacao: string;
  tenant_deleted_at: Date | string | null;
  credencial_ativo: boolean;
  credencial_substituida_em: Date | string | null;
  credencial_revogada_em: Date | string | null;
  credencial_deleted_at: Date | string | null;
  credencial_escopos: readonly string[];
}

interface SegredosWebhookLinha {
  segredo_cifrado: Uint8Array;
  segredo_anterior_cifrado: Uint8Array | null;
  rotacao_ate: Date | string | null;
  chave_mestra_versao: number;
}

export interface DependenciasDespachanteWebhooks {
  readonly banco: Banco;
  /** `MACUXIERP_CHAVE_INTEGRACAO`: subchave HKDF `webhook.segredo@v1`. Nunca vai a log. */
  readonly chaveIntegracao: Buffer;
  readonly log: Logger;
  /** Em produção, `true` (exige `https://`). */
  readonly exigirHttps?: boolean;
  readonly lote?: number;
  readonly maxTentativas?: number;
  readonly limiteCircuitBreaker?: number;
  readonly agora?: () => Date;
  readonly aleatorio?: () => number;
  readonly resolverDns?: ResolvedorDnsWebhook;
  readonly enviarHttp?: EnviadorWebhookHttp;
  readonly alertar?: AlertarWorker;
}

export interface ResumoDespachoWebhooks {
  readonly reservadas: number;
  readonly entregues: number;
  readonly retentativas: number;
  readonly dlq: number;
  readonly adiadas: number;
  readonly pausados: number;
}

function paraData(valor: Date | string | null | undefined): Date | null {
  if (!valor) return null;
  return valor instanceof Date ? valor : new Date(valor);
}

function paraIso(valor: Date | string): string {
  return valor instanceof Date ? valor.toISOString() : new Date(valor).toISOString();
}

async function reservarEntregas(banco: Banco, limite: number, agora: Date): Promise<EntregaReservada[]> {
  const expiradoAntes = new Date(agora.getTime() - RESERVA_EXPIRADA_MS);
  return banco.semTenant((tx) =>
    tx.consultar<EntregaReservada>(
      `WITH elegiveis AS (
         SELECT id
           FROM plataforma.api_webhook_entrega
          WHERE deleted_at IS NULL
            AND (
              (estado = 'pendente' AND proxima_tentativa_em <= $1)
              OR (estado = 'entregando' AND updated_at <= $2)
            )
          ORDER BY proxima_tentativa_em ASC, id ASC
          LIMIT $3
          FOR UPDATE SKIP LOCKED
       )
       UPDATE plataforma.api_webhook_entrega e
          SET estado = 'entregando'
         FROM elegiveis
        WHERE e.id = elegiveis.id
       RETURNING e.id, e.tenant_id, e.webhook_id, e.evento_id, e.evento_nome, e.payload, e.tentativas, e.created_at`,
      [agora, expiradoAntes, limite],
    ),
  );
}

type PreparacaoEntrega =
  | {
      readonly acao: 'enviar';
      readonly url: string;
      readonly corpoUtf8: string;
      readonly cabecalhos: Readonly<Record<string, string>>;
    }
  | { readonly acao: 'adiar' }
  | { readonly acao: 'dlq'; readonly erroCodigo: CodigoErroWebhook; readonly contarFalhaWebhook: boolean };

async function prepararEntrega(
  d: DependenciasDespachanteWebhooks,
  subchave: Buffer,
  entrega: EntregaReservada,
  agora: Date,
): Promise<PreparacaoEntrega> {
  const eventoNome = EventoWebhookApiRest.parse(entrega.evento_nome);
  const escoposExigidos = eventoNome === 'plataforma.webhook.teste@v1' ? [] : ESCOPOS_POR_EVENTO_WEBHOOK[eventoNome];

  const carregado = await d.banco.comTenant(entrega.tenant_id, async (tx) => {
    const [meta] = await tx.consultar<MetadadosWebhook>(
      `SELECT w.url,
              w.ativo,
              w.pausado_em,
              w.deleted_at,
              t.slug AS tenant_slug,
              t.situacao AS tenant_situacao,
              t.deleted_at AS tenant_deleted_at,
              c.ativo AS credencial_ativo,
              c.substituida_em AS credencial_substituida_em,
              c.revogada_em AS credencial_revogada_em,
              c.deleted_at AS credencial_deleted_at,
              c.escopos AS credencial_escopos
         FROM plataforma.api_webhook w
         JOIN plataforma.tenant t ON t.id = w.tenant_id
         JOIN plataforma.api_credencial c ON c.tenant_id = w.tenant_id AND c.id = w.credencial_id
        WHERE w.tenant_id = plataforma.tenant_atual()
          AND w.id = $1::uuid`,
      [entrega.webhook_id],
    );
    if (!meta || !meta.ativo || meta.deleted_at !== null) {
      return { situacao: 'inativo' as const };
    }
    if (meta.tenant_situacao !== 'ativo' || meta.tenant_deleted_at !== null) {
      return { situacao: 'empresa_inativa' as const };
    }
    if (
      !meta.credencial_ativo ||
      meta.credencial_substituida_em !== null ||
      meta.credencial_revogada_em !== null ||
      meta.credencial_deleted_at !== null
    ) {
      return { situacao: 'credencial_inativa' as const };
    }
    if (escoposExigidos.length > 0 && !escoposExigidos.some((escopo) => meta.credencial_escopos.includes(escopo))) {
      return { situacao: 'escopo_removido' as const };
    }
    if (meta.pausado_em !== null) {
      return { situacao: 'pausado' as const };
    }
    const [segredos] = await tx.consultar<SegredosWebhookLinha>(
      'SELECT segredo_cifrado, segredo_anterior_cifrado, rotacao_ate, chave_mestra_versao FROM plataforma.worker_webhook_segredos($1::uuid, $2::uuid)',
      [entrega.tenant_id, entrega.webhook_id],
    );
    return { situacao: 'ativo' as const, meta, segredos: segredos ?? null };
  });

  if (carregado.situacao === 'inativo') {
    return { acao: 'dlq', erroCodigo: 'WEBHOOK_INATIVO', contarFalhaWebhook: false };
  }
  if (carregado.situacao === 'empresa_inativa') {
    return { acao: 'dlq', erroCodigo: 'EMPRESA_INATIVA', contarFalhaWebhook: false };
  }
  if (carregado.situacao === 'credencial_inativa') {
    return { acao: 'dlq', erroCodigo: 'CREDENCIAL_INATIVA', contarFalhaWebhook: false };
  }
  if (carregado.situacao === 'escopo_removido') {
    return { acao: 'dlq', erroCodigo: 'ESCOPO_REMOVIDO', contarFalhaWebhook: false };
  }
  if (carregado.situacao === 'pausado') {
    return { acao: 'adiar' };
  }
  if (!carregado.segredos || carregado.segredos.chave_mestra_versao !== VERSAO_CHAVE_MESTRA) {
    d.log.warn(
      { tenant_id: entrega.tenant_id, webhook_id: entrega.webhook_id, entrega_id: entrega.id },
      'despachante webhook: segredo indisponível ou versão incompatível',
    );
    return { acao: 'dlq', erroCodigo: 'SEGREDO_INDISPONIVEL', contarFalhaWebhook: true };
  }

  const aad = aadDoTenant(entrega.tenant_id);
  let segredo: string;
  let segredoAnterior: string | null = null;
  try {
    segredo = decifrarCampo({ chave: subchave, tenantId: aad, cifrado: carregado.segredos.segredo_cifrado }).toString('utf8');
    const rotacaoAte = paraData(carregado.segredos.rotacao_ate);
    if (carregado.segredos.segredo_anterior_cifrado && rotacaoAte && rotacaoAte.getTime() > agora.getTime()) {
      segredoAnterior = decifrarCampo({
        chave: subchave,
        tenantId: aad,
        cifrado: carregado.segredos.segredo_anterior_cifrado,
      }).toString('utf8');
    }
  } catch {
    d.log.warn(
      { tenant_id: entrega.tenant_id, webhook_id: entrega.webhook_id, entrega_id: entrega.id },
      'despachante webhook: falha ao decifrar segredo do webhook',
    );
    return { acao: 'dlq', erroCodigo: 'SEGREDO_INDISPONIVEL', contarFalhaWebhook: true };
  }

  const assinado = assinarWebhookApiRest({
    id: entrega.evento_id,
    evento: eventoNome,
    tenantCodigo: carregado.meta.tenant_slug,
    ocorridoEm: paraIso(entrega.created_at),
    dados: payloadObjeto(entrega.payload),
    segredo,
    segredoAnterior,
    timestampS: Math.floor(agora.getTime() / 1_000),
  });

  return {
    acao: 'enviar',
    url: carregado.meta.url,
    corpoUtf8: assinado.corpoUtf8,
    cabecalhos: assinado.cabecalhos,
  };
}

/** Processa um lote de entregas pendentes em `plataforma.api_webhook_entrega`. */
export async function despacharWebhooksApiRest(d: DependenciasDespachanteWebhooks): Promise<ResumoDespachoWebhooks> {
  const agoraFn = d.agora ?? (() => new Date());
  const enviarHttp = d.enviarHttp ?? enviarWebhookHttp;
  const exigirHttps = d.exigirHttps ?? process.env.NODE_ENV === 'production';
  const maxTentativas = d.maxTentativas ?? MAX_TENTATIVAS_WEBHOOK;
  const limiteCb = d.limiteCircuitBreaker ?? LIMITE_CIRCUIT_BREAKER_WEBHOOK;
  const subchave = derivarSubchave(d.chaveIntegracao, FINALIDADE_SEGREDO_WEBHOOK);

  const reservadas = await reservarEntregas(d.banco, d.lote ?? 50, agoraFn());
  let entregues = 0;
  let retentativas = 0;
  let dlq = 0;
  let adiadas = 0;
  let pausados = 0;

  for (const entrega of reservadas) {
    const agoraPreparo = agoraFn();
    const prep = await prepararEntrega(d, subchave, entrega, agoraPreparo);

    if (prep.acao === 'adiar') {
      const proxima = new Date(agoraPreparo.getTime() + ESPERA_WEBHOOK_PAUSADO_MS);
      await d.banco.comTenant(entrega.tenant_id, (tx) =>
        tx.consultar(
          `UPDATE plataforma.api_webhook_entrega
              SET estado = 'pendente', proxima_tentativa_em = $2
            WHERE tenant_id = plataforma.tenant_atual() AND id = $1::uuid`,
          [entrega.id, proxima],
        ),
      );
      adiadas++;
      continue;
    }

    if (prep.acao === 'dlq') {
      const agoraDlq = agoraFn();
      const pausou = await registrarDlq(d, entrega, {
        tentativas: entrega.tentativas + 1,
        statusHttp: null,
        erroCodigo: prep.erroCodigo,
        latenciaMs: null,
        agora: agoraDlq,
        limiteCb,
        contarFalhaWebhook: prep.contarFalhaWebhook,
      });
      dlq++;
      if (pausou) pausados++;
      continue;
    }

    const resultado = await enviarHttp({
      url: prep.url,
      corpoUtf8: prep.corpoUtf8,
      cabecalhos: prep.cabecalhos,
      exigirHttps,
      ...(d.resolverDns ? { resolverDns: d.resolverDns } : {}),
      agora: agoraFn,
    });
    const agoraFim = agoraFn();
    const novasTentativas = entrega.tentativas + 1;

    if (resultado.ok) {
      await d.banco.comTenant(entrega.tenant_id, async (tx) => {
        await tx.consultar(
          `UPDATE plataforma.api_webhook_entrega
              SET estado = 'entregue',
                  tentativas = $2,
                  ultimo_http = $3,
                  ultimo_erro_codigo = NULL,
                  entregue_em = $4,
                  payload = NULL
            WHERE tenant_id = plataforma.tenant_atual() AND id = $1::uuid`,
          [entrega.id, novasTentativas, resultado.statusHttp, agoraFim],
        );
        await tx.consultar(
          `UPDATE plataforma.api_webhook
              SET falhas_consecutivas = 0,
                  ultimo_envio_em = $2,
                  ultimo_http = $3,
                  ultima_latencia_ms = $4
            WHERE tenant_id = plataforma.tenant_atual() AND id = $1::uuid`,
          [entrega.webhook_id, agoraFim, resultado.statusHttp, resultado.latenciaMs],
        );
      });
      entregues++;
      continue;
    }

    const vaiParaDlq = resultado.permanente || novasTentativas >= maxTentativas;
    if (vaiParaDlq) {
      const pausou = await registrarDlq(d, entrega, {
        tentativas: novasTentativas,
        statusHttp: resultado.statusHttp,
        erroCodigo: resultado.erroCodigo,
        latenciaMs: resultado.latenciaMs,
        agora: agoraFim,
        limiteCb,
        contarFalhaWebhook: true,
      });
      dlq++;
      if (pausou) pausados++;
    } else {
      const proximaEm = calcularProximaTentativaWebhook(agoraFim, novasTentativas, resultado.retryAfterSegundos, d.aleatorio);
      await d.banco.comTenant(entrega.tenant_id, async (tx) => {
        await tx.consultar(
          `UPDATE plataforma.api_webhook_entrega
              SET estado = 'pendente',
                  tentativas = $2,
                  proxima_tentativa_em = $3,
                  ultimo_http = $4,
                  ultimo_erro_codigo = $5
            WHERE tenant_id = plataforma.tenant_atual() AND id = $1::uuid`,
          [entrega.id, novasTentativas, proximaEm, resultado.statusHttp, resultado.erroCodigo],
        );
        await tx.consultar(
          `UPDATE plataforma.api_webhook
              SET ultimo_envio_em = $2,
                  ultimo_http = $3,
                  ultima_latencia_ms = $4
            WHERE tenant_id = plataforma.tenant_atual() AND id = $1::uuid`,
          [entrega.webhook_id, agoraFim, resultado.statusHttp, resultado.latenciaMs],
        );
      });
      retentativas++;
    }
  }

  return {
    reservadas: reservadas.length,
    entregues,
    retentativas,
    dlq,
    adiadas,
    pausados,
  };
}

async function registrarDlq(
  d: DependenciasDespachanteWebhooks,
  entrega: EntregaReservada,
  info: {
    readonly tentativas: number;
    readonly statusHttp: number | null;
    readonly erroCodigo: CodigoErroWebhook;
    readonly latenciaMs: number | null;
    readonly agora: Date;
    readonly limiteCb: number;
    readonly contarFalhaWebhook: boolean;
  },
): Promise<boolean> {
  const pausou = await d.banco.comTenant(entrega.tenant_id, async (tx) => {
    await tx.consultar(
      `UPDATE plataforma.api_webhook_entrega
          SET estado = 'dlq',
              tentativas = $2,
              ultimo_http = $3,
              ultimo_erro_codigo = $4
        WHERE tenant_id = plataforma.tenant_atual() AND id = $1::uuid`,
      [entrega.id, info.tentativas, info.statusHttp, info.erroCodigo],
    );
    if (!info.contarFalhaWebhook) return false;
    const [atualizado] = await tx.consultar<{ falhas_consecutivas: number; pausou_agora: boolean }>(
      `UPDATE plataforma.api_webhook
          SET falhas_consecutivas = falhas_consecutivas + 1,
              pausado_em = CASE WHEN falhas_consecutivas + 1 >= $5 THEN coalesce(pausado_em, $2) ELSE pausado_em END,
              ultimo_envio_em = $2,
              ultimo_http = $3,
              ultima_latencia_ms = $4
        WHERE tenant_id = plataforma.tenant_atual() AND id = $1::uuid
       RETURNING falhas_consecutivas, (pausado_em = $2 AND falhas_consecutivas = $5) AS pausou_agora`,
      [entrega.webhook_id, info.agora, info.statusHttp, info.latenciaMs, info.limiteCb],
    );
    return atualizado?.pausou_agora === true;
  });

  if (pausou) {
    d.log.warn(
      { tenant_id: entrega.tenant_id, webhook_id: entrega.webhook_id, limite: info.limiteCb },
      'despachante webhook: circuit breaker acionado, assinatura pausada',
    );
    d.alertar?.(entrega.tenant_id, ALERTA_CIRCUIT_BREAKER_WEBHOOK, { webhook_id: entrega.webhook_id });
  }
  return pausou;
}

/** Rotina periódica do despachante de webhooks no worker (ADR 0027 §7.3). */
export function criarRotinaDespachanteWebhooks(
  d: Omit<DependenciasDespachanteWebhooks, 'agora'> & { readonly intervaloMs?: number; readonly relogio?: () => Date },
): RotinaPeriodica {
  const relogio = d.relogio ?? (() => new Date());
  return {
    id: ID_ROTINA_DESPACHANTE_WEBHOOKS,
    intervaloMs: d.intervaloMs ?? INTERVALO_DESPACHANTE_PADRAO_MS,
    async executar(_agora: Date): Promise<Record<string, number>> {
      const r = await despacharWebhooksApiRest({ ...d, agora: relogio });
      return {
        reservadas: r.reservadas,
        entregues: r.entregues,
        retentativas: r.retentativas,
        dlq: r.dlq,
        adiadas: r.adiadas,
        pausados: r.pausados,
      };
    },
  };
}

/** Rotina diária LGPD (ADR 0027 §9.1): zera `payload` de entregas de webhook com mais de 7 dias. */
export function criarRotinaExpurgoPayloadWebhook(d: { readonly banco: Banco; readonly log: Logger }): RotinaDiaria {
  return {
    id: ID_ROTINA_EXPURGO_PAYLOAD_WEBHOOK,
    horaUtc: HORA_UTC_EXPURGO_PAYLOAD,
    async executar(agora: Date): Promise<Record<string, number>> {
      const limite = new Date(agora.getTime() - RETENCAO_PAYLOAD_DIAS * 86_400_000);
      const linhas = await d.banco.semTenant((tx) =>
        tx.consultar<{ id: string }>(
          `UPDATE plataforma.api_webhook_entrega
              SET payload = NULL
            WHERE payload IS NOT NULL
              AND created_at < $1
           RETURNING id`,
          [limite],
        ),
      );
      if (linhas.length > 0) {
        d.log.info({ rotina: ID_ROTINA_EXPURGO_PAYLOAD_WEBHOOK, expurgadas: linhas.length }, 'payloads antigos de webhook expurgados');
      }
      return { expurgadas: linhas.length };
    },
  };
}
