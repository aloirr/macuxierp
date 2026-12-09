/**
 * Provisionamento automático e idempotente de subdomínios de e-mail (envio + recebimento Inbound) (T-0238).
 *
 * Fluxo oficial:
 * 1. Garante o domínio/subdomínio na API de domínios (`POST https://api.resend.com/domains` em `sa-east-1`,
 *    `capabilities: { sending: 'enabled', receiving: 'enabled' }`, ou reutiliza o existente via `GET /domains`).
 * 2. Publica/atualiza de forma idempotente na API DNS da zona `macuxifdv.com.br` todos os registros retornados
 *    (`DKIM` TXT, `SPF`/`Return-Path` MX+TXT e `MX` de recebimento Inbound, sempre com `proxied: false`).
 * 3. Aciona `POST https://api.resend.com/domains/{id}/verify` e devolve status (`verificado` | `pendente` | `erro`)
 *    + lista completa de registros DNS para persistência em `mail.subdominio_empresa`.
 *
 * Nunca loga nem ecoa chaves/tokens em mensagens de erro.
 */
import type { RegistroDnsMail } from '@macuxierp/platform-sdk';

export interface EntradaProvisionarSubdominioDns {
  dominio: string;
  zonaRaiz?: string;
  apiKeyEmail: string;
  dnsApiToken: string;
  dnsZoneId?: string | null;
  provedorDomainIdExistente?: string | null;
  apenasRevalidar?: boolean;
}

export interface ResultadoProvisionarSubdominioDns {
  provedor_domain_id: string | null;
  regiao: string;
  registros_dns: RegistroDnsMail[];
  situacao: 'pendente' | 'verificado' | 'erro';
  ultimo_erro: string | null;
  registros_criados: number;
  registros_atualizados: number;
}

export type ProvisionarSubdominioDnsFn = (
  entrada: EntradaProvisionarSubdominioDns,
) => Promise<ResultadoProvisionarSubdominioDns>;

interface ResendDominioRaw {
  id?: string;
  name?: string;
  status?: string;
  region?: string;
  records?: Array<{
    record?: string;
    type?: string;
    name?: string;
    value?: string;
    priority?: number;
    ttl?: number | string;
    status?: string;
  }>;
}

interface CloudflareRecordRaw {
  id: string;
  type: string;
  name: string;
  content: string;
  priority?: number;
  proxied?: boolean;
}

function fqdnRegistro(nomeRegistro: string, dominio: string): string {
  const n = nomeRegistro.trim().replace(/\.$/, '').toLowerCase();
  const d = dominio.trim().replace(/\.$/, '').toLowerCase();
  if (!n || n === '@') return d;
  if (n === d || n.endsWith(`.${d}`)) return n;
  return `${n}.${d}`;
}

function normalizarRegistrosResend(records: ResendDominioRaw['records'], dominio: string): RegistroDnsMail[] {
  if (!Array.isArray(records)) return [];
  return records
    .filter((r) => r && r.type && r.name !== undefined && r.value)
    .map((r) => ({
      ...(r.record ? { record: String(r.record) } : {}),
      type: String(r.type).toUpperCase(),
      name: fqdnRegistro(String(r.name), dominio),
      value: String(r.value),
      ...(typeof r.priority === 'number' ? { priority: r.priority } : {}),
      ...(r.ttl !== undefined ? { ttl: r.ttl } : {}),
      ...(r.status ? { status: String(r.status) } : {}),
    }));
}

async function buscarZonaDnsId(
  dnsApiToken: string,
  zonaRaiz: string,
  fetchFn: typeof fetch,
): Promise<string> {
  const res = await fetchFn(
    `https://api.cloudflare.com/client/v4/zones?name=${encodeURIComponent(zonaRaiz)}`,
    {
      method: 'GET',
      headers: { Authorization: `Bearer ${dnsApiToken}`, Accept: 'application/json' },
    },
  );
  if (!res.ok) {
    throw new Error(`API DNS respondeu HTTP ${res.status} ao localizar a zona.`);
  }
  const json = (await res.json()) as { success?: boolean; result?: Array<{ id?: string; name?: string }> };
  const zona = json.result?.find((z) => (z.name ?? '').toLowerCase() === zonaRaiz.toLowerCase()) ?? json.result?.[0];
  if (!zona?.id) {
    throw new Error(`Zona DNS para ${zonaRaiz} não encontrada com o token informado.`);
  }
  return zona.id;
}

async function sincronizarRegistrosDnsIdempotente(p: {
  dnsApiToken: string;
  zoneId: string;
  registros: RegistroDnsMail[];
  fetchFn: typeof fetch;
}): Promise<{ criados: number; atualizados: number }> {
  const { dnsApiToken, zoneId, registros, fetchFn } = p;
  let criados = 0;
  let atualizados = 0;

  for (const reg of registros) {
    const tipo = reg.type.toUpperCase();
    const nome = reg.name.toLowerCase();
    const valor = reg.value;

    // Lista registros existentes para o mesmo tipo e nome
    const buscaUrl =
      `https://api.cloudflare.com/client/v4/zones/${encodeURIComponent(zoneId)}/dns_records` +
      `?type=${encodeURIComponent(tipo)}&name=${encodeURIComponent(nome)}`;
    const buscaRes = await fetchFn(buscaUrl, {
      method: 'GET',
      headers: { Authorization: `Bearer ${dnsApiToken}`, Accept: 'application/json' },
    });
    if (!buscaRes.ok) {
      throw new Error(`Falha ao consultar registros DNS existentes (HTTP ${buscaRes.status}).`);
    }
    const buscaJson = (await buscaRes.json()) as { result?: CloudflareRecordRaw[] };
    const existentes = Array.isArray(buscaJson.result) ? buscaJson.result : [];

    // Para MX podem coexistir múltiplos registros (diferentes destinos); para TXT/DKIM idem se valor diferente
    const exatamenteIgual = existentes.find(
      (e) =>
        e.content.replace(/^"|"$/g, '') === valor.replace(/^"|"$/g, '') &&
        (tipo !== 'MX' || e.priority === (reg.priority ?? 10)) &&
        e.proxied === false,
    );
    if (exatamenteIgual) continue;

    // Se houver registro de mesmo nome e tipo para atualizar (ex.: DKIM ou SPF único), atualiza; MX novo ou TXT distinto cria
    const alvoAtualizar =
      tipo === 'MX'
        ? existentes.find((e) => e.content.toLowerCase() === valor.toLowerCase())
        : tipo === 'TXT' && nome.includes('_domainkey')
          ? existentes[0]
          : tipo === 'TXT' && valor.toLowerCase().startsWith('v=spf1')
            ? existentes.find((e) => e.content.replace(/^"|"$/g, '').toLowerCase().startsWith('v=spf1'))
            : undefined;

    const payload: Record<string, unknown> = {
      type: tipo,
      name: nome,
      content: valor,
      ttl: 1,
      proxied: false,
      ...(tipo === 'MX' ? { priority: reg.priority ?? 10 } : {}),
    };

    if (alvoAtualizar) {
      const updRes = await fetchFn(
        `https://api.cloudflare.com/client/v4/zones/${encodeURIComponent(zoneId)}/dns_records/${encodeURIComponent(alvoAtualizar.id)}`,
        {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${dnsApiToken}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify(payload),
        },
      );
      if (!updRes.ok) {
        throw new Error(`Falha ao atualizar registro DNS ${tipo} ${nome} (HTTP ${updRes.status}).`);
      }
      atualizados += 1;
    } else {
      const crRes = await fetchFn(
        `https://api.cloudflare.com/client/v4/zones/${encodeURIComponent(zoneId)}/dns_records`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${dnsApiToken}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify(payload),
        },
      );
      if (!crRes.ok) {
        throw new Error(`Falha ao criar registro DNS ${tipo} ${nome} (HTTP ${crRes.status}).`);
      }
      criados += 1;
    }
  }

  return { criados, atualizados };
}

export async function provisionarSubdominioDnsHttp(
  entrada: EntradaProvisionarSubdominioDns,
  fetchFn: typeof fetch = fetch,
): Promise<ResultadoProvisionarSubdominioDns> {
  const dominio = entrada.dominio.trim().toLowerCase();
  const zonaRaiz = (entrada.zonaRaiz ?? 'macuxifdv.com.br').trim().toLowerCase();
  const headersEmail = {
    Authorization: `Bearer ${entrada.apiKeyEmail}`,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };

  try {
    let domainObj: ResendDominioRaw | null = null;

    // 1. Consulta se o domínio já existe no provedor de e-mail
    if (entrada.provedorDomainIdExistente) {
      const getRes = await fetchFn(
        `https://api.resend.com/domains/${encodeURIComponent(entrada.provedorDomainIdExistente)}`,
        { method: 'GET', headers: headersEmail },
      );
      if (getRes.ok) {
        domainObj = (await getRes.json()) as ResendDominioRaw;
      }
    }

    if (!domainObj) {
      const listRes = await fetchFn('https://api.resend.com/domains', {
        method: 'GET',
        headers: headersEmail,
      });
      if (listRes.ok) {
        const listJson = (await listRes.json()) as { data?: ResendDominioRaw[] };
        const achado = listJson.data?.find((d) => (d.name ?? '').trim().toLowerCase() === dominio);
        if (achado?.id) {
          const detRes = await fetchFn(`https://api.resend.com/domains/${encodeURIComponent(achado.id)}`, {
            method: 'GET',
            headers: headersEmail,
          });
          domainObj = detRes.ok ? ((await detRes.json()) as ResendDominioRaw) : achado;
        }
      }
    }

    // Cria o domínio em sa-east-1 com envio + recebimento Inbound se ainda não existir
    if (!domainObj) {
      const createRes = await fetchFn('https://api.resend.com/domains', {
        method: 'POST',
        headers: headersEmail,
        body: JSON.stringify({
          name: dominio,
          region: 'sa-east-1',
          capabilities: { sending: 'enabled', receiving: 'enabled' },
        }),
      });
      if (!createRes.ok) {
        return {
          provedor_domain_id: null,
          regiao: 'sa-east-1',
          registros_dns: [],
          situacao: 'erro',
          ultimo_erro: `Serviço de e-mail respondeu HTTP ${createRes.status} ao registrar o subdomínio.`,
          registros_criados: 0,
          registros_atualizados: 0,
        };
      }
      domainObj = (await createRes.json()) as ResendDominioRaw;
    }

    const domainId = domainObj.id ?? null;
    const registros = normalizarRegistrosResend(domainObj.records, dominio);
    let registrosCriados = 0;
    let registrosAtualizados = 0;

    // 2. Publica/atualiza registros DNS idempotentes (sempre proxied: false) quando não for apenas revalidação e houver registros
    if (!entrada.apenasRevalidar && registros.length > 0 && entrada.dnsApiToken.trim()) {
      const zoneId =
        entrada.dnsZoneId?.trim() || (await buscarZonaDnsId(entrada.dnsApiToken, zonaRaiz, fetchFn));
      const sync = await sincronizarRegistrosDnsIdempotente({
        dnsApiToken: entrada.dnsApiToken,
        zoneId,
        registros,
        fetchFn,
      });
      registrosCriados = sync.criados;
      registrosAtualizados = sync.atualizados;
    }

    // 3. Dispara verificação na API de domínios e lê o estado atualizado
    let statusFinal = (domainObj.status ?? 'pending').toLowerCase();
    let registrosFinais = registros;
    if (domainId) {
      await fetchFn(`https://api.resend.com/domains/${encodeURIComponent(domainId)}/verify`, {
        method: 'POST',
        headers: headersEmail,
      });
      const afterRes = await fetchFn(`https://api.resend.com/domains/${encodeURIComponent(domainId)}`, {
        method: 'GET',
        headers: headersEmail,
      });
      if (afterRes.ok) {
        const afterJson = (await afterRes.json()) as ResendDominioRaw;
        statusFinal = (afterJson.status ?? statusFinal).toLowerCase();
        if (Array.isArray(afterJson.records) && afterJson.records.length > 0) {
          registrosFinais = normalizarRegistrosResend(afterJson.records, dominio);
        }
      }
    }

    return {
      provedor_domain_id: domainId,
      regiao: domainObj.region || 'sa-east-1',
      registros_dns: registrosFinais,
      situacao: statusFinal === 'verified' ? 'verificado' : 'pendente',
      ultimo_erro: null,
      registros_criados: registrosCriados,
      registros_atualizados: registrosAtualizados,
    };
  } catch (e) {
    return {
      provedor_domain_id: entrada.provedorDomainIdExistente ?? null,
      regiao: 'sa-east-1',
      registros_dns: [],
      situacao: 'erro',
      ultimo_erro: e instanceof Error ? e.message.slice(0, 300) : 'Falha ao provisionar DNS do subdomínio.',
      registros_criados: 0,
      registros_atualizados: 0,
    };
  }
}
