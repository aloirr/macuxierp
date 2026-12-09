/**
 * Testes unitários de provisionamento DNS automático e idempotente (envio + recebimento Inbound,
 * sempre `proxied: false`) com mocks HTTP (T-0238).
 */
import { describe, expect, it } from 'vitest';
import { provisionarSubdominioDnsHttp } from './email-dns';

describe('provisionarSubdominioDnsHttp (T-0238)', () => {
  it('cria domínio em sa-east-1 (sending+receiving), publica registros DNS com proxied:false e é 100% idempotente na 2ª execução', async () => {
    const dnsCriados: Array<Record<string, unknown>> = [];
    let verifyChamado = 0;
    let domainCriado = false;

    const registrosResend = [
      { record: 'DKIM', type: 'TXT', name: 'resend._domainkey.thathyany', value: 'p=MIGfMA0GCSqGSIb3DQEBAQUAA4', status: 'pending' },
      { record: 'SPF', type: 'MX', name: 'send.thathyany', value: 'feedback-smtp.sa-east-1.amazonses.com', priority: 10, status: 'pending' },
      { record: 'SPF', type: 'TXT', name: 'send.thathyany', value: 'v=spf1 include:amazonses.com ~all', status: 'pending' },
      { record: 'Receiving', type: 'MX', name: 'thathyany', value: 'inbound-smtp.sa-east-1.amazonaws.com', priority: 10, status: 'pending' },
    ];

    const fetchMock: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();

      if (url === 'https://api.resend.com/domains' && method === 'GET') {
        return new Response(
          JSON.stringify({
            data: domainCriado ? [{ id: 'dom_01', name: 'thathyany.macuxifdv.com.br', status: 'verified', region: 'sa-east-1', records: registrosResend }] : [],
          }),
          { status: 200 },
        );
      }

      if (url === 'https://api.resend.com/domains' && method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        expect(body).toEqual({
          name: 'thathyany.macuxifdv.com.br',
          region: 'sa-east-1',
          capabilities: { sending: 'enabled', receiving: 'enabled' },
        });
        domainCriado = true;
        return new Response(
          JSON.stringify({ id: 'dom_01', name: 'thathyany.macuxifdv.com.br', status: 'pending', region: 'sa-east-1', records: registrosResend }),
          { status: 201 },
        );
      }

      if (url === 'https://api.resend.com/domains/dom_01/verify' && method === 'POST') {
        verifyChamado += 1;
        return new Response(JSON.stringify({ id: 'dom_01' }), { status: 200 });
      }

      if (url === 'https://api.resend.com/domains/dom_01' && method === 'GET') {
        return new Response(
          JSON.stringify({
            id: 'dom_01',
            name: 'thathyany.macuxifdv.com.br',
            status: 'verified',
            region: 'sa-east-1',
            records: registrosResend.map((r) => ({ ...r, status: 'verified' })),
          }),
          { status: 200 },
        );
      }

      if (url.startsWith('https://api.cloudflare.com/client/v4/zones?name=')) {
        return new Response(JSON.stringify({ success: true, result: [{ id: 'zone_macuxi', name: 'macuxifdv.com.br' }] }), { status: 200 });
      }

      if (url.startsWith('https://api.cloudflare.com/client/v4/zones/zone_macuxi/dns_records?') && method === 'GET') {
        const u = new URL(url);
        const type = u.searchParams.get('type');
        const name = u.searchParams.get('name');
        const encontrados = dnsCriados.filter((r) => r.type === type && r.name === name);
        return new Response(JSON.stringify({ success: true, result: encontrados }), { status: 200 });
      }

      if (url === 'https://api.cloudflare.com/client/v4/zones/zone_macuxi/dns_records' && method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        expect(body.proxied).toBe(false);
        dnsCriados.push({ id: `rec_${dnsCriados.length + 1}`, ...body });
        return new Response(JSON.stringify({ success: true, result: { id: `rec_${dnsCriados.length}` } }), { status: 200 });
      }

      throw new Error(`Chamada HTTP inesperada no mock: ${method} ${url}`);
    };

    // 1ª execução: cria domínio + 4 registros DNS (proxied: false) + verify
    const r1 = await provisionarSubdominioDnsHttp(
      {
        dominio: 'thathyany.macuxifdv.com.br',
        apiKeyEmail: 're_test_1234567890',
        dnsApiToken: 'cf_test_1234567890',
      },
      fetchMock,
    );
    expect(r1.situacao).toBe('verificado');
    expect(r1.provedor_domain_id).toBe('dom_01');
    expect(r1.registros_criados).toBe(4);
    expect(r1.registros_atualizados).toBe(0);
    expect(verifyChamado).toBe(1);
    expect(dnsCriados).toHaveLength(4);
    expect(dnsCriados.every((r) => r.proxied === false)).toBe(true);

    // 2ª execução (idempotente): 0 criações, 0 duplicatas
    const r2 = await provisionarSubdominioDnsHttp(
      {
        dominio: 'thathyany.macuxifdv.com.br',
        apiKeyEmail: 're_test_1234567890',
        dnsApiToken: 'cf_test_1234567890',
        provedorDomainIdExistente: 'dom_01',
      },
      fetchMock,
    );
    expect(r2.situacao).toBe('verificado');
    expect(r2.registros_criados).toBe(0);
    expect(r2.registros_atualizados).toBe(0);
    expect(dnsCriados).toHaveLength(4);
  });
});
