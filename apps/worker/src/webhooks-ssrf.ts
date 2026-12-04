/**
 * Proteção anti-SSRF e cliente HTTP de entrega de webhooks da API REST Central (T-0168 Fase 3C, ADR 0027 §7.3, RN-INF-23).
 *
 * - Em produção (`exigirHttps: true`), exige esquema `https://`.
 * - Resolve DNS antes da conexão e valida TODOS os IPs retornados contra faixas privadas, loopback, link-local,
 *   CGNAT, multicast, reservadas e IPv4-mapped IPv6 (`::ffff:...`).
 * - Fixa o IP validado no `lookup` do socket (`node:http`/`node:https`), eliminando DNS rebinding entre checagem e conexão.
 * - Desabilita redirecionamentos (HTTP `3xx` é tratado como falha, nunca seguido).
 * - Timeouts rígidos: conexão 5 s (`TIMEOUT_CONEXAO_WEBHOOK_MS`), resposta 10 s (`TIMEOUT_RESPOSTA_WEBHOOK_MS`).
 * - Nunca ecoa corpo de resposta externa nem registra cabeçalhos/segredos (LGPD / Regra 8 e 9).
 */
import { lookup as dnsLookup } from 'node:dns/promises';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';

export const TIMEOUT_CONEXAO_WEBHOOK_MS = 5_000;
export const TIMEOUT_RESPOSTA_WEBHOOK_MS = 10_000;
export const MAX_RETRY_AFTER_WEBHOOK_S = 3_600;

export type CodigoErroWebhook =
  | 'URL_INVALIDA'
  | 'URL_HTTPS_OBRIGATORIA'
  | 'SSRF_BLOQUEADO'
  | 'DNS_ERRO'
  | 'TIMEOUT_CONEXAO'
  | 'TIMEOUT_RESPOSTA'
  | 'ERRO_REDE'
  | 'SEGREDO_INDISPONIVEL'
  | 'WEBHOOK_INATIVO'
  | 'EMPRESA_INATIVA'
  | 'CREDENCIAL_INATIVA'
  | 'ESCOPO_REMOVIDO'
  | `HTTP_${number}`;

export interface EnderecoResolvido {
  readonly address: string;
  readonly family: 4 | 6;
}

export type ResolvedorDnsWebhook = (hostname: string) => Promise<readonly EnderecoResolvido[]>;

export type ResultadoValidacaoDestinoWebhook =
  | { readonly ok: true; readonly url: URL; readonly endereco: EnderecoResolvido }
  | { readonly ok: false; readonly erroCodigo: 'URL_INVALIDA' | 'URL_HTTPS_OBRIGATORIA' | 'SSRF_BLOQUEADO' | 'DNS_ERRO'; readonly permanente: boolean };

export type ResultadoEnvioWebhookHttp =
  | { readonly ok: true; readonly statusHttp: number; readonly latenciaMs: number }
  | {
      readonly ok: false;
      readonly statusHttp: number | null;
      readonly erroCodigo: CodigoErroWebhook;
      readonly permanente: boolean;
      readonly retryAfterSegundos: number | null;
      readonly latenciaMs: number;
    };

function ipv4ParaInteiro(ip: string): number | null {
  const partes = ip.split('.');
  if (partes.length !== 4) return null;
  let valor = 0;
  for (const parte of partes) {
    if (!/^(?:0|[1-9]\d{0,2})$/.test(parte)) return null;
    const n = Number(parte);
    if (n < 0 || n > 255) return null;
    valor = (valor * 256) + n;
  }
  return valor >>> 0;
}

function emFaixaV4(ip: number, rede: number, mascaraBits: number): boolean {
  const mascara = mascaraBits === 0 ? 0 : (0xffffffff << (32 - mascaraBits)) >>> 0;
  return (ip & mascara) === (rede & mascara);
}

/** Verifica se um IPv4 decimal está estritamente fora de faixas privadas, loopback, link-local, CGNAT, multicast e reservadas. */
function ehIpPublicoV4(ip: string): boolean {
  const v = ipv4ParaInteiro(ip);
  if (v === null) return false;
  return !(
    emFaixaV4(v, 0x00000000, 8) ||   // 0.0.0.0/8 (rede atual / não especificado)
    emFaixaV4(v, 0x0a000000, 8) ||   // 10.0.0.0/8 (RFC 1918)
    emFaixaV4(v, 0x64400000, 10) ||  // 100.64.0.0/10 (CGNAT)
    emFaixaV4(v, 0x7f000000, 8) ||   // 127.0.0.0/8 (loopback)
    emFaixaV4(v, 0xa9fe0000, 16) ||  // 169.254.0.0/16 (link-local / cloud metadata)
    emFaixaV4(v, 0xac100000, 12) ||  // 172.16.0.0/12 (RFC 1918)
    emFaixaV4(v, 0xc0000000, 24) ||  // 192.0.0.0/24 (IETF)
    emFaixaV4(v, 0xc0000200, 24) ||  // 192.0.2.0/24 (TEST-NET-1)
    emFaixaV4(v, 0xc0586300, 24) ||  // 192.88.99.0/24 (6to4 relay)
    emFaixaV4(v, 0xc0a80000, 16) ||  // 192.168.0.0/16 (RFC 1918)
    emFaixaV4(v, 0xc6120000, 15) ||  // 198.18.0.0/15 (benchmark)
    emFaixaV4(v, 0xc6336400, 24) ||  // 198.51.100.0/24 (TEST-NET-2)
    emFaixaV4(v, 0xcb007100, 24) ||  // 203.0.113.0/24 (TEST-NET-3)
    emFaixaV4(v, 0xe0000000, 4) ||   // 224.0.0.0/4 (multicast)
    emFaixaV4(v, 0xf0000000, 4)      // 240.0.0.0/4 (reservado + broadcast)
  );
}

function expandirIpv6(ip: string): number[] | null {
  if (ip.includes('%')) return null; // zone ID (link-local) sempre bloqueado
  const normalizado = ip.toLowerCase();
  const partesDuplas = normalizado.split('::');
  if (partesDuplas.length > 2) return null;

  const parseGrupo = (bloco: string): number[] | null => {
    if (!bloco) return [];
    const tokens = bloco.split(':');
    const out: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i]!;
      if (t.includes('.')) {
        if (i !== tokens.length - 1) return null;
        const v4 = ipv4ParaInteiro(t);
        if (v4 === null) return null;
        out.push((v4 >>> 16) & 0xffff, v4 & 0xffff);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(t)) return null;
        out.push(Number.parseInt(t, 16));
      }
    }
    return out;
  };

  if (partesDuplas.length === 1) {
    const grupos = parseGrupo(partesDuplas[0]!);
    return grupos && grupos.length === 8 ? grupos : null;
  }

  const esq = parseGrupo(partesDuplas[0]!);
  const dir = parseGrupo(partesDuplas[1]!);
  if (!esq || !dir) return null;
  const faltantes = 8 - (esq.length + dir.length);
  if (faltantes < 1) return null;
  return [...esq, ...new Array<number>(faltantes).fill(0), ...dir];
}

function gruposParaIpv4(alto: number, baixo: number): string {
  return `${(alto >>> 8) & 0xff}.${alto & 0xff}.${(baixo >>> 8) & 0xff}.${baixo & 0xff}`;
}

/** Verifica se um IPv6 está fora de loopback, ULA (`fc00::/7`), link-local (`fe80::/10`), multicast e IPv4-mapped privado. */
function ehIpPublicoV6(ip: string): boolean {
  const g = expandirIpv6(ip);
  if (!g) return false;
  const g0 = g[0]!;
  const g1 = g[1]!;
  const g2 = g[2]!;
  const g3 = g[3]!;
  const g4 = g[4]!;
  const g5 = g[5]!;
  const g6 = g[6]!;
  const g7 = g[7]!;

  // ::/96 (unspecified, loopback ::1, IPv4-compatible obsoleto)
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) return false;
  // ::ffff:0:0/96 (IPv4-mapped IPv6)
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
    return ehIpPublicoV4(gruposParaIpv4(g6, g7));
  }
  // 64:ff9b::/96 (NAT64 well-known)
  if (g0 === 0x0064 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
    return ehIpPublicoV4(gruposParaIpv4(g6, g7));
  }
  // 64:ff9b:1::/48 (NAT64 local-use)
  if (g0 === 0x0064 && g1 === 0xff9b && g2 === 0x0001) return false;
  // 100::/64 (discard)
  if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) return false;
  // 2001:0000::/32 (Teredo) e 2001:db8::/32 (documentação)
  if (g0 === 0x2001 && (g1 === 0x0000 || g1 === 0x0db8)) return false;
  // 2002::/16 (6to4 com IPv4 embutido)
  if (g0 === 0x2002) return ehIpPublicoV4(gruposParaIpv4(g1, g2));
  // fc00::/7 (Unique Local)
  if ((g0 & 0xfe00) === 0xfc00) return false;
  // fe80::/10 (link-local) e fec0::/10 (site-local)
  if ((g0 & 0xffc0) === 0xfe80 || (g0 & 0xffc0) === 0xfec0) return false;
  // ff00::/8 (multicast)
  if ((g0 & 0xff00) === 0xff00) return false;

  return true;
}

/** Verifica se o endereço IP literal (v4 ou v6) é roteável publicamente. */
export function ehIpPublico(endereco: string): boolean {
  const limpo = endereco.startsWith('[') && endereco.endsWith(']') ? endereco.slice(1, -1) : endereco;
  const familia = isIP(limpo);
  if (familia === 4) return ehIpPublicoV4(limpo);
  if (familia === 6) return ehIpPublicoV6(limpo);
  return false;
}

function ehHostnameInterno(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/\.+$/, '');
  return h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal');
}

async function resolverDnsSistema(hostname: string): Promise<readonly EnderecoResolvido[]> {
  const lista = await dnsLookup(hostname, { all: true, verbatim: true });
  return lista.map((item) => ({ address: item.address, family: item.family === 6 ? 6 : 4 }));
}

/**
 * Valida URL de webhook e resolve DNS antes da conexão (ADR 0027 §7.3):
 * - Exige `https://` quando `exigirHttps` é `true` (padrão em produção);
 * - Bloqueia credenciais na URL, hostnames internos e qualquer endereço IP não público.
 */
export async function validarDestinoWebhook(entrada: {
  readonly url: string;
  readonly exigirHttps: boolean;
  readonly resolverDns?: ResolvedorDnsWebhook;
  /** Apenas para testes locais com servidor loopback (`127.0.0.1`); sempre ignorado em `NODE_ENV === 'production'`. */
  readonly permitirPrivadoParaTeste?: boolean;
}): Promise<ResultadoValidacaoDestinoWebhook> {
  const permitirPrivado = entrada.permitirPrivadoParaTeste === true && process.env.NODE_ENV !== 'production';
  let parsed: URL;
  try {
    parsed = new URL(entrada.url);
  } catch {
    return { ok: false, erroCodigo: 'URL_INVALIDA', permanente: true };
  }

  if (parsed.username || parsed.password || !parsed.hostname) {
    return { ok: false, erroCodigo: 'URL_INVALIDA', permanente: true };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, erroCodigo: 'URL_INVALIDA', permanente: true };
  }
  if (entrada.exigirHttps && parsed.protocol !== 'https:') {
    return { ok: false, erroCodigo: 'URL_HTTPS_OBRIGATORIA', permanente: true };
  }

  const hostSemColchetes = parsed.hostname.startsWith('[') && parsed.hostname.endsWith(']')
    ? parsed.hostname.slice(1, -1)
    : parsed.hostname;
  const familiaLiteral = isIP(hostSemColchetes);
  if (familiaLiteral === 4 || familiaLiteral === 6) {
    if (!permitirPrivado && !ehIpPublico(hostSemColchetes)) {
      return { ok: false, erroCodigo: 'SSRF_BLOQUEADO', permanente: true };
    }
    return { ok: true, url: parsed, endereco: { address: hostSemColchetes, family: familiaLiteral } };
  }

  if (!permitirPrivado && ehHostnameInterno(hostSemColchetes)) {
    return { ok: false, erroCodigo: 'SSRF_BLOQUEADO', permanente: true };
  }

  const resolver = entrada.resolverDns ?? resolverDnsSistema;
  let enderecos: readonly EnderecoResolvido[];
  try {
    enderecos = await resolver(hostSemColchetes);
  } catch {
    return { ok: false, erroCodigo: 'DNS_ERRO', permanente: false };
  }
  if (enderecos.length === 0) {
    return { ok: false, erroCodigo: 'DNS_ERRO', permanente: false };
  }
  if (!permitirPrivado) {
    for (const item of enderecos) {
      if (!ehIpPublico(item.address)) {
        return { ok: false, erroCodigo: 'SSRF_BLOQUEADO', permanente: true };
      }
    }
  }
  return { ok: true, url: parsed, endereco: enderecos[0]! };
}

/** Analisa cabeçalho `Retry-After` (segundos ou HTTP-date) limitado a `MAX_RETRY_AFTER_WEBHOOK_S` (1 h). */
export function analisarRetryAfterSegundos(cabecalho: string | string[] | undefined, agoraMs: number): number | null {
  const bruto = Array.isArray(cabecalho) ? cabecalho[0] : cabecalho;
  if (!bruto) return null;
  const texto = bruto.trim();
  if (/^\d+$/.test(texto)) {
    const s = Number(texto);
    if (!Number.isFinite(s) || s <= 0) return null;
    return Math.min(MAX_RETRY_AFTER_WEBHOOK_S, Math.ceil(s));
  }
  const dataMs = Date.parse(texto);
  if (!Number.isFinite(dataMs)) return null;
  const diffS = Math.ceil((dataMs - agoraMs) / 1000);
  if (diffS <= 0) return null;
  return Math.min(MAX_RETRY_AFTER_WEBHOOK_S, diffS);
}

/** Classifica status HTTP segundo ADR 0027 §7.3: `4xx` diferente de `408`/`429` é permanente (vai direto para DLQ). */
export function ehStatusHttpPermanenteWebhook(status: number): boolean {
  return status >= 400 && status < 500 && status !== 408 && status !== 429;
}

export interface EntradaEnvioWebhookHttp {
  readonly url: string;
  readonly corpoUtf8: string;
  readonly cabecalhos: Readonly<Record<string, string>>;
  readonly exigirHttps: boolean;
  readonly timeoutConexaoMs?: number;
  readonly timeoutRespostaMs?: number;
  readonly resolverDns?: ResolvedorDnsWebhook;
  /** Apenas para testes locais com servidor loopback (`127.0.0.1`); sempre ignorado em `NODE_ENV === 'production'`. */
  readonly permitirPrivadoParaTeste?: boolean;
  readonly agora?: () => Date;
  readonly cronometro?: () => number;
}

export type EnviadorWebhookHttp = (entrada: EntradaEnvioWebhookHttp) => Promise<ResultadoEnvioWebhookHttp>;

/**
 * Executa o `POST` de webhook com anti-SSRF, IP fixado no socket (sem DNS rebinding), sem seguir redirecionamentos,
 * timeouts rígidos (conexão 5 s, resposta 10 s) e sem ler nem ecoar corpo da resposta externa.
 */
export async function enviarWebhookHttp(entrada: EntradaEnvioWebhookHttp): Promise<ResultadoEnvioWebhookHttp> {
  const cronometro = entrada.cronometro ?? (() => performance.now());
  const agora = entrada.agora ?? (() => new Date());
  const inicio = cronometro();
  const latencia = () => Math.max(0, Math.round(cronometro() - inicio));

  const validacao = await validarDestinoWebhook({
    url: entrada.url,
    exigirHttps: entrada.exigirHttps,
    ...(entrada.resolverDns ? { resolverDns: entrada.resolverDns } : {}),
    ...(entrada.permitirPrivadoParaTeste ? { permitirPrivadoParaTeste: true } : {}),
  });
  if (!validacao.ok) {
    return {
      ok: false,
      statusHttp: null,
      erroCodigo: validacao.erroCodigo,
      permanente: validacao.permanente,
      retryAfterSegundos: null,
      latenciaMs: latencia(),
    };
  }

  const timeoutConexaoMs = entrada.timeoutConexaoMs ?? TIMEOUT_CONEXAO_WEBHOOK_MS;
  const timeoutRespostaMs = entrada.timeoutRespostaMs ?? TIMEOUT_RESPOSTA_WEBHOOK_MS;
  const corpoBytes = Buffer.from(entrada.corpoUtf8, 'utf8');
  const { url, endereco } = validacao;
  const isHttps = url.protocol === 'https:';
  const fazerRequisicao = isHttps ? httpsRequest : httpRequest;

  return new Promise<ResultadoEnvioWebhookHttp>((resolve) => {
    let concluido = false;
    let conectado = false;
    let erroTimeout: 'TIMEOUT_CONEXAO' | 'TIMEOUT_RESPOSTA' | null = null;

    const finalizar = (res: ResultadoEnvioWebhookHttp) => {
      if (concluido) return;
      concluido = true;
      clearTimeout(timerConexao);
      clearTimeout(timerResposta);
      resolve(res);
    };

    const req = fazerRequisicao(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port ? Number(url.port) : isHttps ? 443 : 80,
        path: `${url.pathname}${url.search}`,
        method: 'POST',
        agent: false,
        headers: {
          ...entrada.cabecalhos,
          'content-length': String(corpoBytes.byteLength),
        },
        // Fixa exatamente o IP já validado (elimina DNS rebinding preservando Host/SNI; suporta `all: true` no Node 20/22+).
        lookup: (_host, opts, cb) => {
          if (typeof opts === 'object' && opts !== null && opts.all) {
            cb(null, [{ address: endereco.address, family: endereco.family }]);
          } else {
            cb(null, endereco.address, endereco.family);
          }
        },
      },
      (res) => {
        conectado = true;
        clearTimeout(timerConexao);
        const status = res.statusCode ?? 0;
        const retryAfterCabecalho = res.headers['retry-after'];
        // Descarta corpo e destrói o stream imediatamente sem armazenar nem ecoar conteúdo externo (LGPD / ADR 0027 §7.3).
        res.resume();
        res.destroy();
        if (status >= 200 && status < 300) {
          finalizar({ ok: true, statusHttp: status, latenciaMs: latencia() });
          return;
        }
        const retryAfter = status === 429 || status === 503
          ? analisarRetryAfterSegundos(retryAfterCabecalho, agora().getTime())
          : null;
        finalizar({
          ok: false,
          statusHttp: status >= 100 && status <= 599 ? status : null,
          erroCodigo: status >= 100 && status <= 599 ? (`HTTP_${status}` as CodigoErroWebhook) : 'ERRO_REDE',
          permanente: ehStatusHttpPermanenteWebhook(status),
          retryAfterSegundos: retryAfter,
          latenciaMs: latencia(),
        });
      },
    );

    const timerConexao = setTimeout(() => {
      if (!conectado) {
        erroTimeout = 'TIMEOUT_CONEXAO';
        req.destroy(new Error('timeout_conexao'));
      }
    }, timeoutConexaoMs);

    const timerResposta = setTimeout(() => {
      erroTimeout = 'TIMEOUT_RESPOSTA';
      req.destroy(new Error('timeout_resposta'));
    }, timeoutRespostaMs);

    req.on('socket', (socket) => {
      socket.once('connect', () => {
        conectado = true;
        clearTimeout(timerConexao);
      });
    });

    req.on('error', () => {
      finalizar({
        ok: false,
        statusHttp: null,
        erroCodigo: erroTimeout ?? 'ERRO_REDE',
        permanente: false,
        retryAfterSegundos: null,
        latenciaMs: latencia(),
      });
    });

    req.end(corpoBytes);
  });
}
