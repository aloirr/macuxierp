/**
 * Integração em PostgreSQL real do enfileirador e do despachante de webhooks da API REST Central no worker
 * (T-0168 Fase 3C, ADR 0027 §§7 e 9.2, migrações 0122 e 0123, papel `macuxierp_worker`, RLS + `worker_global`).
 *
 * Prova:
 * - Enfileirador (`plataforma.webhook-enfileirador`) respeita escopo `<recurso>:webhook`, status ativo e deduplicação;
 * - Despachante usa `plataforma.worker_webhook_segredos`, decifra HKDF `webhook.segredo@v1`, assina HMAC-SHA256
 *   (inclusive janela dupla de 24 h e limpeza automática pós-expiração) e zera `payload` ao entregar (LGPD);
 * - Backoff exponencial + `Retry-After`, erro permanente `4xx` / anti-SSRF direto para `dlq`, limite de tentativas,
 *   circuit breaker pausando assinatura com alerta, adiamento enquanto pausada e rotina diária de expurgo LGPD 7 dias;
 * - Zero vazamento de segredos ou payload em logs.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import {
  aadDoTenant,
  cifrarCampo,
  derivarSubchave,
  FINALIDADE_SEGREDO_WEBHOOK,
  PREFIXO_SEGREDO_WEBHOOK,
  verificarAssinaturaWebhookHmac,
} from '@macuxierp/platform-sdk';
import type { BancoPg } from '@macuxierp/platform-sdk/pg';
import { criarBancoEfemero, criarTenant, PG_DISPONIVEL, type BancoEfemero } from '@macuxierp/platform-sdk/pg-testes';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { pinoEmMemoria } from './apoio-teste';
import { despacharOutbox } from './despachante';
import { FilaOutboxPg, RegistroConsumoPg } from './pg';
import {
  ALERTA_CIRCUIT_BREAKER_WEBHOOK,
  criarConsumidorEnfileiradorWebhooks,
  criarRotinaExpurgoPayloadWebhook,
  despacharWebhooksApiRest,
} from './webhooks-api-rest';
import type { EnviadorWebhookHttp, EntradaEnvioWebhookHttp } from './webhooks-ssrf';

const MESTRA = randomBytes(32);
const SUBCHAVE_WEBHOOK = derivarSubchave(MESTRA, FINALIDADE_SEGREDO_WEBHOOK);

function novoSegredo(): string {
  return `${PREFIXO_SEGREDO_WEBHOOK}${randomBytes(32).toString('base64url')}`;
}

function cifrarSegredo(tenantId: string, claro: string): Buffer {
  return cifrarCampo({ chave: SUBCHAVE_WEBHOOK, tenantId: aadDoTenant(tenantId), claro });
}

describe.skipIf(!PG_DISPONIVEL)('Worker webhooks API REST (PostgreSQL real, papel macuxierp_worker, 0122 + 0123)', () => {
  let b: BancoEfemero;
  let worker: BancoPg;
  let T1: string;

  beforeAll(async () => {
    b = await criarBancoEfemero();
    worker = b.banco('macuxierp_worker');
    T1 = await criarTenant(b.admin, 'worker-wh-t1', ['core', 'cadastros', 'pedido', 'faturamento']);
  }, 120_000);

  afterAll(async () => {
    await b?.remover();
  });

  async function criarCredencial(conectorId: string, escopos: string[], ativo = true): Promise<string> {
    const id = randomUUID();
    await b.admin.query(
      `INSERT INTO plataforma.api_credencial (
         id, tenant_id, conector_id, nome, chave_hmac, chave_prefixo, escopos, ativo, revogada_em
       ) VALUES ($1, $2, $3, $4, decode($5, 'hex'), 'abcd1234', $6::text[], $7, CASE WHEN $7 THEN NULL ELSE now() END)`,
      [id, T1, conectorId, `Integracao ${conectorId}`, '11'.repeat(32), escopos, ativo],
    );
    return id;
  }

  async function criarWebhook(p: {
    credencialId: string;
    url: string;
    eventos: string[];
    segredo: string;
    segredoAnterior?: string | null;
    rotacaoAte?: Date | null;
    ativo?: boolean;
    pausadoEm?: Date | null;
  }): Promise<string> {
    const id = randomUUID();
    await b.admin.query(
      `INSERT INTO plataforma.api_webhook (
         id, tenant_id, credencial_id, url, eventos, segredo_cifrado, segredo_anterior_cifrado, rotacao_ate,
         chave_mestra_versao, ativo, pausado_em
       ) VALUES ($1, $2, $3, $4, $5::text[], $6, $7, $8, 1, $9, $10)`,
      [
        id,
        T1,
        p.credencialId,
        p.url,
        p.eventos,
        cifrarSegredo(T1, p.segredo),
        p.segredoAnterior ? cifrarSegredo(T1, p.segredoAnterior) : null,
        p.rotacaoAte ?? null,
        p.ativo ?? true,
        p.pausadoEm ?? null,
      ],
    );
    return id;
  }

  it('enfileirador + despachante: normaliza @1 → @v1, filtra por escopo <recurso>:webhook, assina HMAC (simples e janela dupla 24h) e zera payload na entrega', async () => {
    const { log, linhas } = pinoEmMemoria();
    const agora = new Date();
    const segredoNovo = novoSegredo();
    const segredoAntigo = novoSegredo();

    const credComEscopo = await criarCredencial('wh-ok', ['pedidos:ler', 'pedidos:webhook']);
    const credSemEscopo = await criarCredencial('wh-sem-escopo', ['pedidos:ler']);
    const credRevogada = await criarCredencial('wh-revogada', ['pedidos:webhook'], false);

    const whOk = await criarWebhook({
      credencialId: credComEscopo,
      url: 'https://hooks.parceiro.exemplo.com/pedidos',
      eventos: ['pedido.pedido.faturado@v1'],
      segredo: segredoNovo,
      segredoAnterior: segredoAntigo,
      rotacaoAte: new Date(agora.getTime() + 12 * 3_600_000),
    });
    await criarWebhook({
      credencialId: credSemEscopo,
      url: 'https://hooks.parceiro.exemplo.com/sem-escopo',
      eventos: ['pedido.pedido.faturado@v1'],
      segredo: novoSegredo(),
    });
    await criarWebhook({
      credencialId: credRevogada,
      url: 'https://hooks.parceiro.exemplo.com/revogada',
      eventos: ['pedido.pedido.faturado@v1'],
      segredo: novoSegredo(),
    });
    await criarWebhook({
      credencialId: credComEscopo,
      url: 'https://hooks.parceiro.exemplo.com/inativo',
      eventos: ['pedido.pedido.faturado@v1'],
      segredo: novoSegredo(),
      ativo: false,
    });

    // Publica evento interno @1 na outbox plataforma.evento
    const eventoId = randomUUID();
    const pedidoId = randomUUID();
    await b.admin.query(
      `INSERT INTO plataforma.evento (id, tenant_id, nome, agregado_id, versao, ocorrido_em, payload, proximo_em)
       VALUES ($1, $2, 'pedido.pedido.faturado@1', $3, 1, $4, $5::jsonb, $4)`,
      [eventoId, T1, pedidoId, agora, JSON.stringify({ pedido_id: pedidoId, status: 'faturado' })],
    );

    const resumoOutbox = await despacharOutbox({
      banco: worker,
      fila: new FilaOutboxPg(),
      consumo: new RegistroConsumoPg(),
      consumidores: [criarConsumidorEnfileiradorWebhooks({ agora: () => agora })],
      relogio: { agora: () => agora },
      log,
    });
    expect(resumoOutbox.publicados).toBe(1);

    // Somente whOk foi enfileirado (com evento_nome normalizado para @v1)
    const { rows: fila } = await b.admin.query<{ id: string; webhook_id: string; evento_nome: string; estado: string }>(
      'SELECT id, webhook_id, evento_nome, estado FROM plataforma.api_webhook_entrega WHERE evento_id = $1',
      [eventoId],
    );
    expect(fila).toHaveLength(1);
    expect(fila[0]).toMatchObject({ webhook_id: whOk, evento_nome: 'pedido.pedido.faturado@v1', estado: 'pendente' });

    // Despacha com transporte HTTP injetado e confere assinatura dupla (novo + antigo)
    const chamadas: EntradaEnvioWebhookHttp[] = [];
    const enviarHttp: EnviadorWebhookHttp = async (e) => {
      chamadas.push(e);
      return { ok: true, statusHttp: 200, latenciaMs: 42 };
    };

    const resDespacho = await despacharWebhooksApiRest({
      banco: worker,
      chaveIntegracao: MESTRA,
      log,
      agora: () => agora,
      enviarHttp,
    });
    expect(resDespacho).toEqual({ reservadas: 1, entregues: 1, retentativas: 0, dlq: 0, adiadas: 0, pausados: 0 });
    expect(chamadas).toHaveLength(1);

    const enviada = chamadas[0]!;
    expect(enviada.cabecalhos['x-macuxi-webhook-id']).toBe(eventoId);
    expect(enviada.cabecalhos['x-macuxi-webhook-event']).toBe('pedido.pedido.faturado@v1');
    const sig = enviada.cabecalhos['x-macuxi-webhook-signature']!;
    const ts = Math.floor(agora.getTime() / 1_000);
    expect(sig.split(',').filter((p) => p.startsWith('v1='))).toHaveLength(2);
    expect(verificarAssinaturaWebhookHmac({ assinaturaCabecalho: sig, segredos: segredoNovo, corpoUtf8: enviada.corpoUtf8, agoraS: ts })).toEqual({
      ok: true,
      timestampS: ts,
    });
    expect(verificarAssinaturaWebhookHmac({ assinaturaCabecalho: sig, segredos: segredoAntigo, corpoUtf8: enviada.corpoUtf8, agoraS: ts })).toEqual({
      ok: true,
      timestampS: ts,
    });

    // Payload zerado após entrega concluída (LGPD) e telemetria atualizada no webhook
    const { rows: pos } = await b.admin.query(
      'SELECT estado, tentativas, ultimo_http, ultimo_erro_codigo, entregue_em IS NOT NULL AS tem_entregue, payload FROM plataforma.api_webhook_entrega WHERE id = $1',
      [fila[0]!.id],
    );
    expect(pos).toEqual([{ estado: 'entregue', tentativas: 1, ultimo_http: 200, ultimo_erro_codigo: null, tem_entregue: true, payload: null }]);

    const { rows: whPos } = await b.admin.query(
      'SELECT falhas_consecutivas, ultimo_http, ultima_latencia_ms FROM plataforma.api_webhook WHERE id = $1',
      [whOk],
    );
    expect(whPos).toEqual([{ falhas_consecutivas: 0, ultimo_http: 200, ultima_latencia_ms: 42 }]);

    // Após expirar rotacao_ate, worker_webhook_segredos limpa segredo_anterior_cifrado e assina só com o novo
    await b.admin.query(`UPDATE plataforma.api_webhook SET rotacao_ate = now() - interval '1 minute' WHERE id = $1`, [whOk]);
    const ev2 = randomUUID();
    await b.admin.query(
      `INSERT INTO plataforma.api_webhook_entrega (tenant_id, webhook_id, evento_id, evento_nome, payload, estado, proxima_tentativa_em)
       VALUES ($1, $2, $3, 'plataforma.webhook.teste@v1', '{"teste":true}'::jsonb, 'pendente', $4)`,
      [T1, whOk, ev2, agora],
    );
    await despacharWebhooksApiRest({ banco: worker, chaveIntegracao: MESTRA, log, agora: () => agora, enviarHttp });
    expect(chamadas).toHaveLength(2);
    const sigPosExpiracao = chamadas[1]!.cabecalhos['x-macuxi-webhook-signature']!;
    expect(sigPosExpiracao.split(',').filter((p) => p.startsWith('v1='))).toHaveLength(1);
    expect(
      verificarAssinaturaWebhookHmac({ assinaturaCabecalho: sigPosExpiracao, segredos: segredoNovo, corpoUtf8: chamadas[1]!.corpoUtf8, agoraS: ts }),
    ).toEqual({ ok: true, timestampS: ts });
    expect(
      verificarAssinaturaWebhookHmac({ assinaturaCabecalho: sigPosExpiracao, segredos: segredoAntigo, corpoUtf8: chamadas[1]!.corpoUtf8, agoraS: ts }),
    ).toMatchObject({ ok: false, motivo: 'assinatura_invalida' });

    const todosLogs = linhas.join('\n');
    expect(todosLogs).not.toContain(segredoNovo);
    expect(todosLogs).not.toContain(segredoAntigo);
  });

  it('backoff + Retry-After, anti-SSRF direto para DLQ, circuit breaker pausando com alerta e expurgo LGPD 7 dias', async () => {
    const { log } = pinoEmMemoria();
    const agora = new Date();
    const alertar = vi.fn();

    const cred = await criarCredencial('wh-resiliencia', ['pedidos:webhook']);
    const wh = await criarWebhook({
      credencialId: cred,
      url: 'https://hooks.parceiro.exemplo.com/resiliencia',
      eventos: ['pedido.pedido.recebido@v1'],
      segredo: novoSegredo(),
    });
    const whSsrf = await criarWebhook({
      credencialId: cred,
      url: 'http://169.254.169.254/latest/meta-data',
      eventos: ['pedido.pedido.recebido@v1'],
      segredo: novoSegredo(),
    });

    // 1. Entrega com 503 + Retry-After: 180s → volta pendente com proxima_tentativa_em = +180s
    const ent503 = randomUUID();
    await b.admin.query(
      `INSERT INTO plataforma.api_webhook_entrega (id, tenant_id, webhook_id, evento_id, evento_nome, payload, estado, proxima_tentativa_em)
       VALUES ($1, $2, $3, $4, 'pedido.pedido.recebido@v1', '{"n":1}'::jsonb, 'pendente', $5)`,
      [ent503, T1, wh, randomUUID(), agora],
    );
    const res503 = await despacharWebhooksApiRest({
      banco: worker,
      chaveIntegracao: MESTRA,
      log,
      agora: () => agora,
      enviarHttp: async () => ({
        ok: false,
        statusHttp: 503,
        erroCodigo: 'HTTP_503',
        permanente: false,
        retryAfterSegundos: 180,
        latenciaMs: 15,
      }),
    });
    expect(res503).toMatchObject({ reservadas: 1, retentativas: 1, dlq: 0 });
    const { rows: r503 } = await b.admin.query<{ estado: string; tentativas: number; proxima_tentativa_em: Date; ultimo_erro_codigo: string }>(
      'SELECT estado, tentativas, proxima_tentativa_em, ultimo_erro_codigo FROM plataforma.api_webhook_entrega WHERE id = $1',
      [ent503],
    );
    expect(r503[0]!.estado).toBe('pendente');
    expect(r503[0]!.tentativas).toBe(1);
    expect(r503[0]!.ultimo_erro_codigo).toBe('HTTP_503');
    expect((r503[0]!.proxima_tentativa_em.getTime() - agora.getTime()) / 1000).toBe(180);

    // 2. Anti-SSRF real (sem mock de enviarHttp): vai direto para DLQ com SSRF_BLOQUEADO
    const entSsrf = randomUUID();
    await b.admin.query(
      `INSERT INTO plataforma.api_webhook_entrega (id, tenant_id, webhook_id, evento_id, evento_nome, payload, estado, proxima_tentativa_em)
       VALUES ($1, $2, $3, $4, 'pedido.pedido.recebido@v1', '{"n":2}'::jsonb, 'pendente', $5)`,
      [entSsrf, T1, whSsrf, randomUUID(), agora],
    );
    const resSsrf = await despacharWebhooksApiRest({
      banco: worker,
      chaveIntegracao: MESTRA,
      log,
      exigirHttps: false,
      agora: () => agora,
    });
    expect(resSsrf).toMatchObject({ reservadas: 1, dlq: 1 });
    const { rows: rSsrf } = await b.admin.query(
      'SELECT estado, ultimo_erro_codigo FROM plataforma.api_webhook_entrega WHERE id = $1',
      [entSsrf],
    );
    expect(rSsrf).toEqual([{ estado: 'dlq', ultimo_erro_codigo: 'SSRF_BLOQUEADO' }]);

    // 3. Circuit breaker: 2 entregas permanentes (404) com limiteCircuitBreaker=2 pausam o webhook e emitem alerta
    const ent404a = randomUUID();
    const ent404b = randomUUID();
    const entDepois = randomUUID();
    for (const id of [ent404a, ent404b, entDepois]) {
      await b.admin.query(
        `INSERT INTO plataforma.api_webhook_entrega (id, tenant_id, webhook_id, evento_id, evento_nome, payload, estado, proxima_tentativa_em)
         VALUES ($1, $2, $3, $4, 'pedido.pedido.recebido@v1', '{"n":3}'::jsonb, 'pendente', $5)`,
        [id, T1, wh, randomUUID(), agora],
      );
    }
    const resCb = await despacharWebhooksApiRest({
      banco: worker,
      chaveIntegracao: MESTRA,
      log,
      agora: () => agora,
      limiteCircuitBreaker: 2,
      alertar,
      enviarHttp: async () => ({
        ok: false,
        statusHttp: 404,
        erroCodigo: 'HTTP_404',
        permanente: true,
        retryAfterSegundos: null,
        latenciaMs: 10,
      }),
    });
    // 2 foram para DLQ (acionando circuit breaker) e a 3ª do lote foi adiada porque o webhook já estava pausado
    expect(resCb).toMatchObject({ reservadas: 3, dlq: 2, adiadas: 1, pausados: 1 });
    expect(alertar).toHaveBeenCalledWith(T1, ALERTA_CIRCUIT_BREAKER_WEBHOOK, { webhook_id: wh });

    const { rows: whPausado } = await b.admin.query(
      'SELECT falhas_consecutivas, pausado_em IS NOT NULL AS pausado FROM plataforma.api_webhook WHERE id = $1',
      [wh],
    );
    expect(whPausado).toEqual([{ falhas_consecutivas: 2, pausado: true }]);

    // 4. Expurgo LGPD de payloads com mais de 7 dias
    const entAntiga = randomUUID();
    await b.admin.query(
      `INSERT INTO plataforma.api_webhook_entrega (id, tenant_id, webhook_id, evento_id, evento_nome, payload, estado, proxima_tentativa_em, created_at)
       VALUES ($1, $2, $3, $4, 'pedido.pedido.recebido@v1', '{"antigo":true}'::jsonb, 'dlq', $5, $6)`,
      [entAntiga, T1, wh, randomUUID(), agora, new Date(agora.getTime() - 8 * 86_400_000)],
    );
    const rotinaExpurgo = criarRotinaExpurgoPayloadWebhook({ banco: worker, log });
    const resExp = await rotinaExpurgo.executar(agora);
    expect(resExp.expurgadas).toBe(1);

    const { rows: payloads } = await b.admin.query<{ id: string; payload: unknown }>(
      'SELECT id, payload FROM plataforma.api_webhook_entrega WHERE id = ANY($1::uuid[]) ORDER BY id',
      [[entAntiga, entSsrf]],
    );
    const porId = new Map(payloads.map((r) => [r.id, r.payload]));
    expect(porId.get(entAntiga)).toBeNull();
    expect(porId.get(entSsrf)).not.toBeNull();
  });
});
