/**
 * Compressão HTTP GZIP / Brotli ponta a ponta com trava anti-zip-bomb (T-0219, ADR 0027):
 * - Entrada (`preParsing`): descomprime `Content-Encoding: gzip | br` em stream com teto estrito de
 *   8 MiB (`LIMITE_DESCOMPRESSAO_REST_BYTES`) APÓS descomprimir, destruindo o stream e abortando com
 *   HTTP 413 (`LOTE_MUITO_GRANDE`) antes de alocar memória infinita.
 * - Saída (`onSend`): comprime respostas REST (`Accept-Encoding: br, gzip`, preferindo `br` em empate)
 *   e inclui `Vary: Accept-Encoding`.
 * - Atua sobre rotas da API REST Central (`config.apiRest` / `config.apiRestPublica`) e de entrada em lote (`config.entrada`).
 */
import { promisify } from 'node:util';
import { Transform, type Readable } from 'node:stream';
import {
  brotliCompress,
  constants as zlibConstants,
  createBrotliDecompress,
  createGunzip,
  gzip,
} from 'node:zlib';
import {
  ErroApi,
  erroApiRest,
  LIMITE_DESCOMPRESSAO_REST_BYTES,
} from '@macuxierp/platform-sdk';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

const gzipAsync = promisify(gzip);
const brotliCompressAsync = promisify(brotliCompress);

/** Teto estrito pós-descompressão em bytes (8 MiB = 8_388_608 bytes; T-0219). */
export const LIMITE_DESCOMPRESSAO_BYTES = LIMITE_DESCOMPRESSAO_REST_BYTES;

/** Limiar mínimo para comprimir respostas (evita inflar payloads triviais). */
const LIMIAR_COMPRESSAO_BYTES = 64;

export type EncodingCompressao = 'br' | 'gzip';

/**
 * Negocia o melhor encoding suportado (`br` ou `gzip`) segundo RFC 9110 `Accept-Encoding`.
 * Respeita pesos `q=0..1`; em empate, prefere `br` por melhor razão de compressão em JSON.
 */
export function negociarEncodingResposta(
  acceptEncoding: string | string[] | undefined,
): EncodingCompressao | null {
  if (!acceptEncoding) return null;
  const bruto = Array.isArray(acceptEncoding) ? acceptEncoding.join(',') : acceptEncoding;
  if (!bruto.trim()) return null;

  let qBr: number | null = null;
  let qGzip: number | null = null;
  let qCoringa: number | null = null;

  for (const parte of bruto.split(',')) {
    const pedacos = parte.trim().split(';').map((s) => s.trim());
    const nome = (pedacos[0] ?? '').toLowerCase();
    if (!nome) continue;

    let q = 1;
    for (let i = 1; i < pedacos.length; i += 1) {
      const m = /^q\s*=\s*([0-9]+(?:\.[0-9]+)?)$/i.exec(pedacos[i] ?? '');
      if (m) {
        const valor = Number(m[1]);
        q = Number.isFinite(valor) ? Math.max(0, Math.min(1, valor)) : 0;
      }
    }

    if (nome === 'br') qBr = q;
    else if (nome === 'gzip' || nome === 'x-gzip') qGzip = q;
    else if (nome === '*') qCoringa = q;
  }

  const efetivoBr = qBr !== null ? qBr : (qCoringa ?? 0);
  const efetivoGzip = qGzip !== null ? qGzip : (qCoringa ?? 0);

  if (efetivoBr <= 0 && efetivoGzip <= 0) return null;
  if (efetivoBr >= efetivoGzip) return 'br';
  return 'gzip';
}

function erroZipBomb(limiteBytes: number): ErroApi & { statusCode: number } {
  const mib = Math.round(limiteBytes / (1024 * 1024));
  const err = erroApiRest(
    413,
    'LOTE_MUITO_GRANDE',
    `Corpo descomprimido excede o limite máximo de ${mib} MiB.`,
  ) as ErroApi & { statusCode: number };
  err.statusCode = 413;
  return err;
}

function erroCorpoComprimidoInvalido(): ErroApi & { statusCode: number } {
  const err = erroApiRest(400, 'VALIDACAO', 'Corpo comprimido inválido ou corrompido.') as ErroApi & {
    statusCode: number;
  };
  err.statusCode = 400;
  return err;
}

function erroEncodingNaoSuportado(): Error & { statusCode: number } {
  return Object.assign(new Error('Content-Encoding não suportado; use gzip ou br.'), {
    statusCode: 415,
  });
}

/**
 * Encadeia `origem` → descompressor (`gzip` ou `br`) → `Transform` contador estrito de bytes pós-descompressão.
 * Ao detectar mais de `limiteBytes` descomprimidos, destrói imediatamente o descompressor e a origem
 * e falha o stream com HTTP 413 (`LOTE_MUITO_GRANDE`), impedindo alocação ilimitada de memória (anti-zip-bomb).
 */
export function criarStreamDescompressaoLimitada(
  origem: Readable,
  encoding: EncodingCompressao,
  limiteBytes = LIMITE_DESCOMPRESSAO_BYTES,
): Readable {
  const descompressor =
    encoding === 'br'
      ? createBrotliDecompress({ maxOutputLength: limiteBytes + 1 })
      : createGunzip({ maxOutputLength: limiteBytes + 1 });

  let totalDescomprimido = 0;
  let abortado = false;

  const limitador = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      if (abortado) {
        cb();
        return;
      }
      totalDescomprimido += chunk.length;
      if (totalDescomprimido > limiteBytes) {
        abortado = true;
        const erro = erroZipBomb(limiteBytes);
        origem.unpipe(descompressor);
        descompressor.unpipe(limitador);
        descompressor.destroy();
        origem.destroy();
        cb(erro);
        return;
      }
      cb(null, chunk);
    },
  });

  descompressor.on('error', (err: NodeJS.ErrnoException) => {
    if (abortado) return;
    abortado = true;
    origem.unpipe(descompressor);
    origem.destroy();
    const estourouLimite =
      err.code === 'ERR_BUFFER_TOO_LARGE'
      || /maxOutputLength|Cannot create a Buffer larger/i.test(err.message);
    limitador.destroy(estourouLimite ? erroZipBomb(limiteBytes) : erroCorpoComprimidoInvalido());
  });

  origem.on('error', (err) => {
    if (abortado) return;
    abortado = true;
    descompressor.destroy();
    limitador.destroy(err);
  });

  origem.pipe(descompressor).pipe(limitador);
  return limitador;
}

function rotaSuportaCompressao(req: FastifyRequest): boolean {
  const cfg = req.routeOptions.config;
  return Boolean(cfg?.apiRest || cfg?.apiRestPublica || cfg?.entrada);
}

function anexarVaryAcceptEncoding(reply: FastifyReply): void {
  const atual = reply.getHeader('vary');
  if (!atual) {
    reply.header('vary', 'Accept-Encoding');
    return;
  }
  const lista = (Array.isArray(atual) ? atual.join(',') : String(atual))
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
  if (!lista.some((v) => v.toLowerCase() === 'accept-encoding')) {
    lista.push('Accept-Encoding');
    reply.header('vary', lista.join(', '));
  }
}

/**
 * Instala os hooks de compressão ponta a ponta (`preParsing` na entrada + `onSend` na saída) no Fastify.
 * Atua apenas sobre rotas REST (`/v1/...`), OpenAPI (`/v1/openapi.json`) e entrada de lotes (`/v1/entrada/...`).
 */
export function instalarCompressaoHttp(app: FastifyInstance): void {
  app.addHook('preParsing', async (req, _reply, payload) => {
    if (!rotaSuportaCompressao(req)) return payload;
    const raw = req.headers['content-encoding'];
    if (!raw) return payload;
    const encoding = (Array.isArray(raw) ? raw.join(',') : raw).trim().toLowerCase();
    if (!encoding || encoding === 'identity') return payload;
    if (encoding !== 'gzip' && encoding !== 'br') {
      throw erroEncodingNaoSuportado();
    }
    // O tamanho real após descomprimir difere do cabeçalho comprimido.
    delete req.headers['content-length'];
    return criarStreamDescompressaoLimitada(payload, encoding, LIMITE_DESCOMPRESSAO_BYTES);
  });

  app.addHook('onSend', async (req, reply, payload) => {
    if (!rotaSuportaCompressao(req)) return payload;
    anexarVaryAcceptEncoding(reply);

    if (
      req.method === 'HEAD'
      || reply.statusCode < 200
      || reply.statusCode === 204
      || reply.statusCode === 304
      || payload === null
      || payload === undefined
      || reply.getHeader('content-encoding') !== undefined
    ) {
      return payload;
    }

    const encoding = negociarEncodingResposta(req.headers['accept-encoding']);
    if (!encoding) return payload;

    let buf: Buffer;
    if (typeof payload === 'string') {
      buf = Buffer.from(payload, 'utf8');
    } else if (Buffer.isBuffer(payload)) {
      buf = payload;
    } else if (payload instanceof Uint8Array) {
      buf = Buffer.from(payload.buffer, payload.byteOffset, payload.byteLength);
    } else {
      return payload;
    }

    if (buf.length < LIMIAR_COMPRESSAO_BYTES) return payload;

    const comprimido =
      encoding === 'br'
        ? await brotliCompressAsync(buf, {
            params: {
              [zlibConstants.BROTLI_PARAM_QUALITY]: 4,
            },
          })
        : await gzipAsync(buf, { level: 6 });

    reply.header('content-encoding', encoding);
    reply.removeHeader('content-length');
    return comprimido;
  });
}
