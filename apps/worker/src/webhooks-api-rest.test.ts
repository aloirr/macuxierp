/**
 * Testes unitários do despachante de webhooks da API REST (T-0168 Fase 3C, ADR 0027 §7.3, RN-INF-23):
 * proteção anti-SSRF (IPv4/IPv6/DNS), entrega HTTP real no Node 22 (`lookup` com `all: true`), HTTPS obrigatório em
 * produção, classificação permanente × transitória, Retry-After limitado a 1 h, backoff exponencial com jitter ±20%,
 * validação de empresa/credencial/escopo em `prepararEntrega` e relógio por entrega em `criarRotinaDespachanteWebhooks`.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import {
  aadDoTenant,
  assinarWebhookApiRest,
  BACKOFF_WEBHOOK_SEGUNDOS,
  CABECALHOS_API_REST,
  cifrarCampo,
  derivarSubchave,
  FINALIDADE_SEGREDO_WEBHOOK,
  PREFIXO_SEGREDO_WEBHOOK,
  verificarAssinaturaWebhookHmac,
  type Banco,
  type Transacao,
} from '@macuxierp/platform-sdk';
import { pino } from 'pino';
import { describe, expect, it, vi } from 'vitest';
import {
  calcularProximaTentativaWebhook,
  criarRotinaDespachanteWebhooks,
  despacharWebhooksApiRest,
  EVENTOS_CONSUMIDOS_ENFILEIRADOR_WEBHOOKS,
} from './webhooks-api-rest';
import {
  analisarRetryAfterSegundos,
  ehIpPublico,
  ehStatusHttpPermanenteWebhook,
  enviarWebhookHttp,
  MAX_RETRY_AFTER_WEBHOOK_S,
  validarDestinoWebhook,
} from './webhooks-ssrf';

describe('RN-INF-23 / ADR 0027 §7.3 — anti-SSRF de webhooks', () => {
  it.each([
    '127.0.0.1',
    '127.255.255.254',
    '10.0.0.1',
    '10.255.255.255',
    '172.16.0.1',
    '172.31.255.254',
    '192.168.0.1',
    '192.168.1.100',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '255.255.255.255',
    '::1',
    '::',
    'fc00::1',
    'fd12:3456:789a::1',
    'fe80::1',
    'fe80::1%eth0',
    'ff02::1',
    '::ffff:127.0.0.1',
    '::ffff:10.0.0.5',
    '::ffff:169.254.169.254',
    '::ffff:7f00:1',
    '64:ff9b::10.0.0.1',
    '2001:db8::1',
  ])('bloqueia IP não público %s', (ip) => {
    expect(ehIpPublico(ip)).toBe(false);
  });

  it.each(['8.8.8.8', '1.1.1.1', '172.15.0.1', '172.32.0.1', '192.167.1.1', '2606:4700:4700::1111', '::ffff:8.8.8.8'])(
    'permite IP público %s',
    (ip) => {
      expect(ehIpPublico(ip)).toBe(true);
    },
  );

  it('exige HTTPS em produção, rejeita localhost/IMDS/DNS privado e trata falha de DNS como transitória', async () => {
    expect(await validarDestinoWebhook({ url: 'http://hooks.exemplo.com/erp', exigirHttps: true })).toEqual({
      ok: false,
      erroCodigo: 'URL_HTTPS_OBRIGATORIA',
      permanente: true,
    });

    expect(await validarDestinoWebhook({ url: 'https://localhost/hook', exigirHttps: true })).toEqual({
      ok: false,
      erroCodigo: 'SSRF_BLOQUEADO',
      permanente: true,
    });

    expect(await validarDestinoWebhook({ url: 'https://api.localhost/hook', exigirHttps: true })).toEqual({
      ok: false,
      erroCodigo: 'SSRF_BLOQUEADO',
      permanente: true,
    });

    expect(await validarDestinoWebhook({ url: 'https://169.254.169.254/latest/meta-data', exigirHttps: true })).toEqual({
      ok: false,
      erroCodigo: 'SSRF_BLOQUEADO',
      permanente: true,
    });

    expect(await validarDestinoWebhook({ url: 'https://[::1]/hook', exigirHttps: true })).toEqual({
      ok: false,
      erroCodigo: 'SSRF_BLOQUEADO',
      permanente: true,
    });

    // DNS retornando IP misto (um público e um privado) deve bloquear tudo
    expect(
      await validarDestinoWebhook({
        url: 'https://hooks.exemplo.com/erp',
        exigirHttps: true,
        resolverDns: async () => [
          { address: '93.184.216.34', family: 4 },
          { address: '10.0.0.5', family: 4 },
        ],
      }),
    ).toEqual({ ok: false, erroCodigo: 'SSRF_BLOQUEADO', permanente: true });

    // Falha temporária de DNS não vai direto para DLQ (permanente: false)
    expect(
      await validarDestinoWebhook({
        url: 'https://hooks.exemplo.com/erp',
        exigirHttps: true,
        resolverDns: async () => {
          throw new Error('EAI_AGAIN');
        },
      }),
    ).toEqual({ ok: false, erroCodigo: 'DNS_ERRO', permanente: false });

    // Destino válido com IP público fixado
    const valido = await validarDestinoWebhook({
      url: 'https://hooks.exemplo.com/erp',
      exigirHttps: true,
      resolverDns: async () => [{ address: '93.184.216.34', family: 4 }],
    });
    expect(valido).toMatchObject({ ok: true, endereco: { address: '93.184.216.34', family: 4 } });
  });

  it('enviarWebhookHttp bloqueia 127.0.0.1 antes de abrir conexão TCP e ignora permitirPrivadoParaTeste em produção', async () => {
    let recebeu = false;
    const servidor = createServer((_req, res) => {
      recebeu = true;
      res.writeHead(200);
      res.end('ok');
    });
    await new Promise<void>((r) => servidor.listen(0, '127.0.0.1', () => r()));
    const { port } = servidor.address() as { port: number };
    const envAnterior = process.env.NODE_ENV;
    try {
      const res = await enviarWebhookHttp({
        url: `http://127.0.0.1:${port}/hook`,
        corpoUtf8: '{"teste":true}',
        cabecalhos: { 'content-type': 'application/json' },
        exigirHttps: false,
      });
      expect(res).toMatchObject({ ok: false, statusHttp: null, erroCodigo: 'SSRF_BLOQUEADO', permanente: true });
      expect(recebeu).toBe(false);

      process.env.NODE_ENV = 'production';
      const resProd = await enviarWebhookHttp({
        url: `http://127.0.0.1:${port}/hook`,
        corpoUtf8: '{"teste":true}',
        cabecalhos: { 'content-type': 'application/json' },
        exigirHttps: false,
        permitirPrivadoParaTeste: true,
      });
      expect(resProd).toMatchObject({ ok: false, statusHttp: null, erroCodigo: 'SSRF_BLOQUEADO', permanente: true });
      expect(recebeu).toBe(false);
    } finally {
      process.env.NODE_ENV = envAnterior;
      await new Promise<void>((r) => servidor.close(() => r()));
    }
  });

  it('enviarWebhookHttp entrega POST real no Node 22 via lookup com all: true, valida HMAC e fecha stream após status/Retry-After', async () => {
    const segredo = `${PREFIXO_SEGREDO_WEBHOOK}${randomBytes(32).toString('base64url')}`;
    const eventoId = randomUUID();
    const ts = 1_796_300_000;
    const assinado = assinarWebhookApiRest({
      id: eventoId,
      evento: 'plataforma.webhook.teste@v1',
      tenantCodigo: 'empresa-demo',
      ocorridoEm: '2026-12-04T12:00:00.000Z',
      dados: { teste: true },
      segredo,
      timestampS: ts,
    });

    const recebidos: Array<{ metodo: string | undefined; host: string | undefined; assinatura: string | undefined; corpo: string }> = [];
    const servidor = createServer((req, res) => {
      const pedacos: Buffer[] = [];
      req.on('data', (chunk: Buffer) => pedacos.push(chunk));
      req.on('end', () => {
        recebidos.push({
          metodo: req.method,
          host: req.headers.host,
          assinatura: req.headers[CABECALHOS_API_REST.webhookSignature] as string | undefined,
          corpo: Buffer.concat(pedacos).toString('utf8'),
        });
        if (req.url === '/rate-limit') {
          res.writeHead(429, { 'retry-after': '45', 'content-type': 'text/plain' });
          res.end('x'.repeat(32_768));
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{"recebido":true}');
      });
    });

    await new Promise<void>((r) => servidor.listen(0, '127.0.0.1', () => r()));
    const { port } = servidor.address() as { port: number };
    try {
      // Usa hostname com resolverDns retornando 127.0.0.1 para exercitar o callback `lookup` real do Node 22 (`opts.all === true`)
      const resOk = await enviarWebhookHttp({
        url: `http://hooks.parceiro.invalid:${port}/webhook`,
        corpoUtf8: assinado.corpoUtf8,
        cabecalhos: assinado.cabecalhos,
        exigirHttps: false,
        permitirPrivadoParaTeste: true,
        resolverDns: async () => [{ address: '127.0.0.1', family: 4 }],
      });
      expect(resOk).toMatchObject({ ok: true, statusHttp: 200 });
      expect(recebidos).toHaveLength(1);
      expect(recebidos[0]!.metodo).toBe('POST');
      expect(recebidos[0]!.host).toBe(`hooks.parceiro.invalid:${port}`);
      expect(
        verificarAssinaturaWebhookHmac({
          assinaturaCabecalho: recebidos[0]!.assinatura!,
          segredos: segredo,
          corpoUtf8: recebidos[0]!.corpo,
          agoraS: ts,
        }),
      ).toEqual({ ok: true, timestampS: ts });

      // Resposta 429 com Retry-After e corpo grande: lê cabeçalho e destrói stream sem erro
      const res429 = await enviarWebhookHttp({
        url: `http://hooks.parceiro.invalid:${port}/rate-limit`,
        corpoUtf8: assinado.corpoUtf8,
        cabecalhos: assinado.cabecalhos,
        exigirHttps: false,
        permitirPrivadoParaTeste: true,
        resolverDns: async () => [{ address: '127.0.0.1', family: 4 }],
      });
      expect(res429).toMatchObject({
        ok: false,
        statusHttp: 429,
        erroCodigo: 'HTTP_429',
        permanente: false,
        retryAfterSegundos: 45,
      });
    } finally {
      await new Promise<void>((r) => servidor.close(() => r()));
    }
  });
});

describe('RN-INF-23 / ADR 0027 §7.3 — backoff exponencial, jitter, Retry-After e classificação HTTP', () => {
  it('classifica 4xx permanente diferente de 408/429', () => {
    for (const s of [400, 401, 403, 404, 410, 422]) expect(ehStatusHttpPermanenteWebhook(s)).toBe(true);
    for (const s of [301, 302, 408, 429, 500, 502, 503, 504]) expect(ehStatusHttpPermanenteWebhook(s)).toBe(false);
  });

  it('analisarRetryAfterSegundos aceita segundos e HTTP-date com teto de 1 hora', () => {
    const agoraMs = Date.parse('2026-12-04T12:00:00.000Z');
    expect(analisarRetryAfterSegundos('120', agoraMs)).toBe(120);
    expect(analisarRetryAfterSegundos('99999', agoraMs)).toBe(MAX_RETRY_AFTER_WEBHOOK_S);
    expect(analisarRetryAfterSegundos('Fri, 04 Dec 2026 12:05:00 GMT', agoraMs)).toBe(300);
    expect(analisarRetryAfterSegundos('Fri, 04 Dec 2026 15:00:00 GMT', agoraMs)).toBe(MAX_RETRY_AFTER_WEBHOOK_S);
    expect(analisarRetryAfterSegundos('0', agoraMs)).toBeNull();
    expect(analisarRetryAfterSegundos('invalido', agoraMs)).toBeNull();
  });

  it('calcularProximaTentativaWebhook aplica cronograma de 10 passos com jitter ±20% e respeita Retry-After até 1 h', () => {
    const agora = new Date('2026-12-04T12:00:00.000Z');
    for (let t = 1; t <= BACKOFF_WEBHOOK_SEGUNDOS.length; t++) {
      const base = BACKOFF_WEBHOOK_SEGUNDOS[t - 1]!;
      const min = calcularProximaTentativaWebhook(agora, t, null, () => 0);
      const mid = calcularProximaTentativaWebhook(agora, t, null, () => 0.5);
      const max = calcularProximaTentativaWebhook(agora, t, null, () => 1);
      expect((min.getTime() - agora.getTime()) / 1000).toBe(Math.round(base * 0.8));
      expect((mid.getTime() - agora.getTime()) / 1000).toBe(base);
      expect((max.getTime() - agora.getTime()) / 1000).toBe(Math.round(base * 1.2));
    }

    const comRetry = calcularProximaTentativaWebhook(agora, 1, 240, () => 0.5);
    expect((comRetry.getTime() - agora.getTime()) / 1000).toBe(240);

    const comRetryTeto = calcularProximaTentativaWebhook(agora, 1, 10_000, () => 0.5);
    expect((comRetryTeto.getTime() - agora.getTime()) / 1000).toBe(MAX_RETRY_AFTER_WEBHOOK_S);
  });

  it('enfileirador consome os 18 eventos assináveis tanto no formato interno (@1) quanto público (@v1)', () => {
    expect(EVENTOS_CONSUMIDOS_ENFILEIRADOR_WEBHOOKS).toHaveLength(36);
    expect(EVENTOS_CONSUMIDOS_ENFILEIRADOR_WEBHOOKS).toContain('pedido.pedido.faturado@1');
    expect(EVENTOS_CONSUMIDOS_ENFILEIRADOR_WEBHOOKS).toContain('pedido.pedido.faturado@v1');
    expect(EVENTOS_CONSUMIDOS_ENFILEIRADOR_WEBHOOKS).toContain('pedido.pedido.retorno_operacional@1');
    expect(EVENTOS_CONSUMIDOS_ENFILEIRADOR_WEBHOOKS).toContain('pedido.pedido.retorno_operacional@v1');
    expect(EVENTOS_CONSUMIDOS_ENFILEIRADOR_WEBHOOKS).not.toContain('cadastros.catalogo_no.alterado@1');
    expect(EVENTOS_CONSUMIDOS_ENFILEIRADOR_WEBHOOKS).not.toContain('cadastros.catalogo_no.alterado@v1');
    expect(EVENTOS_CONSUMIDOS_ENFILEIRADOR_WEBHOOKS).not.toContain('plataforma.webhook.teste@v1');
  });
});

describe('despacharWebhooksApiRest e criarRotinaDespachanteWebhooks — preparação, DLQ sem falha no webhook e relógio por entrega', () => {
  const MESTRA = randomBytes(32);
  const SUBCHAVE = derivarSubchave(MESTRA, FINALIDADE_SEGREDO_WEBHOOK);
  const TENANT_ID = randomUUID();
  const WEBHOOK_ID = randomUUID();
  const log = pino({ level: 'silent' });

  function criarBancoMock(opcoes: {
    entregas: Array<{ id: string; evento_id: string; evento_nome: string }>;
    meta: Record<string, unknown>;
    segredo?: string;
  }) {
    const updatesEntrega: Array<{ sql: string; params: readonly unknown[] }> = [];
    const updatesWebhook: Array<{ sql: string; params: readonly unknown[] }> = [];
    const segredoClaro = opcoes.segredo ?? `${PREFIXO_SEGREDO_WEBHOOK}${randomBytes(32).toString('base64url')}`;
    const segredoCifrado = cifrarCampo({ chave: SUBCHAVE, tenantId: aadDoTenant(TENANT_ID), claro: segredoClaro });

    const tx: Transacao = {
      consultar: async <T,>(sql: string, params: readonly unknown[] = []): Promise<T[]> => {
        if (sql.includes('WITH elegiveis AS')) {
          return opcoes.entregas.map((e) => ({
            id: e.id,
            tenant_id: TENANT_ID,
            webhook_id: WEBHOOK_ID,
            evento_id: e.evento_id,
            evento_nome: e.evento_nome,
            payload: { teste: true },
            tentativas: 0,
            created_at: new Date('2026-12-04T12:00:00.000Z'),
          })) as T[];
        }
        if (sql.includes('FROM plataforma.api_webhook w')) {
          return [opcoes.meta] as T[];
        }
        if (sql.includes('plataforma.worker_webhook_segredos')) {
          return [
            {
              segredo_cifrado: segredoCifrado,
              segredo_anterior_cifrado: null,
              rotacao_ate: null,
              chave_mestra_versao: 1,
            },
          ] as T[];
        }
        if (sql.includes('UPDATE plataforma.api_webhook_entrega')) {
          updatesEntrega.push({ sql, params });
          return [] as T[];
        }
        if (sql.includes('UPDATE plataforma.api_webhook')) {
          updatesWebhook.push({ sql, params });
          return [{ falhas_consecutivas: 1, pausou_agora: false }] as T[];
        }
        return [] as T[];
      },
    } as Transacao;

    const banco: Banco = {
      comTenant: async (_t, fn) => fn(tx),
      semTenant: async (fn) => fn(tx),
      ping: async () => true,
    };
    return { banco, updatesEntrega, updatesWebhook };
  }

  const metaAtivaBase = () => ({
    url: 'https://hooks.parceiro.exemplo.com/erp',
    ativo: true,
    pausado_em: null,
    deleted_at: null,
    tenant_slug: 'empresa-demo',
    tenant_situacao: 'ativo',
    tenant_deleted_at: null,
    credencial_ativo: true,
    credencial_substituida_em: null,
    credencial_revogada_em: null,
    credencial_deleted_at: null,
    credencial_escopos: ['pedidos:webhook'],
  });

  it.each([
    ['EMPRESA_INATIVA', { tenant_situacao: 'suspenso' }],
    ['EMPRESA_INATIVA', { tenant_deleted_at: new Date('2026-12-04T10:00:00.000Z') }],
    ['CREDENCIAL_INATIVA', { credencial_ativo: false }],
    ['CREDENCIAL_INATIVA', { credencial_substituida_em: new Date('2026-12-04T10:00:00.000Z') }],
    ['CREDENCIAL_INATIVA', { credencial_revogada_em: new Date('2026-12-04T10:00:00.000Z') }],
    ['CREDENCIAL_INATIVA', { credencial_deleted_at: new Date('2026-12-04T10:00:00.000Z') }],
    ['ESCOPO_REMOVIDO', { credencial_escopos: ['produtos:webhook'] }],
  ])('prepararEntrega move entrega para DLQ com %s sem chamar HTTP e sem incrementar falhas_consecutivas', async (codigoEsperado, override) => {
    const enviarHttp = vi.fn();
    const { banco, updatesEntrega, updatesWebhook } = criarBancoMock({
      entregas: [{ id: randomUUID(), evento_id: randomUUID(), evento_nome: 'pedido.pedido.faturado@v1' }],
      meta: { ...metaAtivaBase(), ...override },
    });

    const resumo = await despacharWebhooksApiRest({
      banco,
      chaveIntegracao: MESTRA,
      log,
      agora: () => new Date('2026-12-04T12:00:00.000Z'),
      enviarHttp,
    });

    expect(resumo).toEqual({ reservadas: 1, entregues: 0, retentativas: 0, dlq: 1, adiadas: 0, pausados: 0 });
    expect(enviarHttp).not.toHaveBeenCalled();
    expect(updatesEntrega).toHaveLength(1);
    expect(updatesEntrega[0]!.params[3]).toBe(codigoEsperado);
    expect(updatesWebhook).toHaveLength(0);
  });

  it('evento plataforma.webhook.teste@v1 é despachado mesmo sem escopo de domínio na credencial ativa', async () => {
    const enviarHttp = vi.fn(async () => ({ ok: true as const, statusHttp: 200, latenciaMs: 12 }));
    const { banco } = criarBancoMock({
      entregas: [{ id: randomUUID(), evento_id: randomUUID(), evento_nome: 'plataforma.webhook.teste@v1' }],
      meta: { ...metaAtivaBase(), credencial_escopos: ['produtos:ler'] },
    });

    const resumo = await despacharWebhooksApiRest({
      banco,
      chaveIntegracao: MESTRA,
      log,
      agora: () => new Date('2026-12-04T12:00:00.000Z'),
      enviarHttp,
    });

    expect(resumo).toEqual({ reservadas: 1, entregues: 1, retentativas: 0, dlq: 0, adiadas: 0, pausados: 0 });
    expect(enviarHttp).toHaveBeenCalledTimes(1);
  });

  it('criarRotinaDespachanteWebhooks usa relogio por entrega para assinar X-Macuxi-Webhook-Timestamp no instante real', async () => {
    let t = Date.parse('2026-12-04T12:00:00.000Z');
    const relogio = () => {
      const atual = new Date(t);
      t += 60_000;
      return atual;
    };
    const timestampsRecebidos: string[] = [];
    const { banco } = criarBancoMock({
      entregas: [
        { id: randomUUID(), evento_id: randomUUID(), evento_nome: 'pedido.pedido.faturado@v1' },
        { id: randomUUID(), evento_id: randomUUID(), evento_nome: 'pedido.pedido.faturado@v1' },
      ],
      meta: metaAtivaBase(),
    });

    const rotina = criarRotinaDespachanteWebhooks({
      banco,
      chaveIntegracao: MESTRA,
      log,
      relogio,
      enviarHttp: async (entrada) => {
        timestampsRecebidos.push(entrada.cabecalhos[CABECALHOS_API_REST.webhookTimestamp]!);
        return { ok: true, statusHttp: 200, latenciaMs: 5 };
      },
    });

    const resumo = await rotina.executar(new Date('2026-12-04T11:00:00.000Z'));
    expect(resumo).toMatchObject({ reservadas: 2, entregues: 2 });
    expect(timestampsRecebidos).toHaveLength(2);
    expect(Number(timestampsRecebidos[1])).toBeGreaterThan(Number(timestampsRecebidos[0]));
  });

  it('circuit breaker usa cruzamento exato do limiar (falhas_consecutivas = $5) para evitar alerta duplicado', async () => {
    const { banco, updatesWebhook } = criarBancoMock({
      entregas: [{ id: randomUUID(), evento_id: randomUUID(), evento_nome: 'pedido.pedido.faturado@v1' }],
      meta: metaAtivaBase(),
    });

    await despacharWebhooksApiRest({
      banco,
      chaveIntegracao: MESTRA,
      log,
      agora: () => new Date('2026-12-04T12:00:00.000Z'),
      enviarHttp: async () => ({
        ok: false,
        statusHttp: 404,
        erroCodigo: 'HTTP_404',
        permanente: true,
        retryAfterSegundos: null,
        latenciaMs: 10,
      }),
    });

    expect(updatesWebhook).toHaveLength(1);
    expect(updatesWebhook[0]!.sql).toContain('falhas_consecutivas = $5');
    expect(updatesWebhook[0]!.sql).not.toContain('falhas_consecutivas >= $5');
  });
});
