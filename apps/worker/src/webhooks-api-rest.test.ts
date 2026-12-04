/**
 * Testes unitários do despachante de webhooks da API REST (T-0168 Fase 3C, ADR 0027 §7.3, RN-INF-23):
 * proteção anti-SSRF (IPv4/IPv6/DNS), HTTPS obrigatório em produção, classificação permanente × transitória,
 * Retry-After limitado a 1 h e backoff exponencial com jitter ±20%.
 */
import { createServer } from 'node:http';
import { BACKOFF_WEBHOOK_SEGUNDOS } from '@macuxierp/platform-sdk';
import { describe, expect, it } from 'vitest';
import { calcularProximaTentativaWebhook, EVENTOS_CONSUMIDOS_ENFILEIRADOR_WEBHOOKS } from './webhooks-api-rest';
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

  it('enviarWebhookHttp bloqueia 127.0.0.1 antes de abrir conexão TCP', async () => {
    let recebeu = false;
    const servidor = createServer((_req, res) => {
      recebeu = true;
      res.writeHead(200);
      res.end('ok');
    });
    await new Promise<void>((r) => servidor.listen(0, '127.0.0.1', () => r()));
    const { port } = servidor.address() as { port: number };
    try {
      const res = await enviarWebhookHttp({
        url: `http://127.0.0.1:${port}/hook`,
        corpoUtf8: '{"teste":true}',
        cabecalhos: { 'content-type': 'application/json' },
        exigirHttps: false,
      });
      expect(res).toMatchObject({ ok: false, statusHttp: null, erroCodigo: 'SSRF_BLOQUEADO', permanente: true });
      expect(recebeu).toBe(false);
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

  it('enfileirador consome os 19 eventos assináveis tanto no formato interno (@1) quanto público (@v1)', () => {
    expect(EVENTOS_CONSUMIDOS_ENFILEIRADOR_WEBHOOKS).toHaveLength(38);
    expect(EVENTOS_CONSUMIDOS_ENFILEIRADOR_WEBHOOKS).toContain('pedido.pedido.faturado@1');
    expect(EVENTOS_CONSUMIDOS_ENFILEIRADOR_WEBHOOKS).toContain('pedido.pedido.faturado@v1');
    expect(EVENTOS_CONSUMIDOS_ENFILEIRADOR_WEBHOOKS).not.toContain('plataforma.webhook.teste@v1');
  });
});
