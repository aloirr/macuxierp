/**
 * Testes da compressão HTTP GZIP / Brotli ponta a ponta e proteção anti-zip-bomb (T-0219):
 * - Negociação `Accept-Encoding` (`br`, `gzip`, prioridades `q`, `q=0`, sem cabeçalho);
 * - Respostas REST (`/v1/...`, `/v1/openapi.json`) comprimidas em `gzip` e `br` com `Vary: Accept-Encoding`;
 * - Entrada comprimida (`Content-Encoding: gzip` e `br`) em rotas REST e em rotas de lotes (`/v1/.../lotes`, `/v1/entrada/lotes`);
 * - Proteção real contra zip bomb (> 8 MiB pós-descompressão): aborta o stream com HTTP 413 (`LOTE_MUITO_GRANDE`)
 *   tanto em `gzip` quanto em `br` sem alocar memória infinita;
 * - Corpo comprimido corrompido → 400; `Content-Encoding` não suportado → 415.
 */
import { brotliCompressSync, brotliDecompressSync, gunzipSync, gzipSync } from 'node:zlib';
import {
  definirRotaApiRest,
  envelopeItemRest,
  TAMANHO_MAXIMO_MULTIPART,
  type RotaApiRest,
} from '@macuxierp/platform-sdk';
import {
  AuditoriaMemoria,
  BancoMemoria,
  FilaDeTrabalhosMemoria,
  OutboxMemoria,
  RelogioFixo,
} from '@macuxierp/platform-sdk/testes';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { criarApp } from '../app';
import { ARGON2_RAPIDO, JWT_SEGREDO_DE_TESTE } from '../apoio-teste';
import { RepositorioAuthMemoria } from '../auth/repositorio-memoria';
import { CONFIG_AUTH_PADRAO } from '../auth/servico';
import { hmacChaveEntrada } from '../entrada/autenticacao';
import { AutenticadorApiRest } from './autenticacao';
import {
  instalarCompressaoHttp,
  LIMITE_DESCOMPRESSAO_BYTES,
  negociarEncodingResposta,
} from './compressao';

const TENANT = '0193c9a4-7b2e-7000-8000-1a2b3c4d5e01';
const CRED_ID = '0193c9a4-7b2e-7000-8000-1a2b3c4d5e02';
const PEPPER = Buffer.from('pepper-teste-compressao-0123456789abcdef', 'utf8');
const CHAVE = `mk_live_${'A'.repeat(43)}`;
const CONECTOR = 'erp-compressao-teste';
const AGORA = new Date('2026-12-06T00:00:00.000Z');

async function criarAppRestCompressao(rotasExtra: readonly RotaApiRest[] = []) {
  const banco = new BancoMemoria();
  const chaveHmac = hmacChaveEntrada(PEPPER, CHAVE);
  const autenticador = new AutenticadorApiRest(
    banco,
    {
      buscar: async (_tx, cId) =>
        cId === CONECTOR
          ? {
              tenant_id: TENANT,
              credencial_id: CRED_ID,
              chave_hmac: chaveHmac,
              escopos: ['produtos:ler', 'produtos:escrever', 'produtos:lote'],
            }
          : null,
    },
    PEPPER,
  );

  const repoAuth = new RepositorioAuthMemoria();
  repoAuth.tenants.push({
    id: TENANT,
    slug: 'empresa-compressao',
    razao_social: 'Empresa Compressao Teste',
    fuso: 'America/Manaus',
    situacao: 'ativo',
  });

  const rotas: RotaApiRest[] = [
    definirRotaApiRest({
      metodo: 'GET',
      caminho: '/produtos',
      recurso: 'produtos',
      acao: 'ler',
      async executar() {
        return envelopeItemRest({
          itens: Array.from({ length: 20 }, (_, i) => ({
            id: `0193c9a4-7b2e-7000-8000-1a2b3c4d5e${String(i).padStart(2, '0')}`,
            sku: `SKU-${i}`,
            nome: `Amortecedor Dianteiro Linha Pesada Modelo ${i}`,
          })),
        });
      },
    }),
    definirRotaApiRest({
      metodo: 'POST',
      caminho: '/produtos/lotes',
      recurso: 'produtos',
      acao: 'lote',
      limiteCorpoBytes: TAMANHO_MAXIMO_MULTIPART,
      corpo: z.object({ itens: z.array(z.object({ sku: z.string() })) }),
      async executar(_c, e) {
        return envelopeItemRest({ recebidos: e.corpo.itens.length }, { status: 202 });
      },
    }),
    ...rotasExtra,
  ];

  return criarApp({
    versao: '0.3.49',
    auth: { ...CONFIG_AUTH_PADRAO, jwtSegredo: JWT_SEGREDO_DE_TESTE, argon2: ARGON2_RAPIDO },
    cookieSeguro: false,
    banco,
    repoAuth,
    licencas: { ler: async () => [{ modulo: 'cadastros', ativo: true, valido_ate: null }] },
    outbox: new OutboxMemoria(),
    auditoria: new AuditoriaMemoria(),
    trabalhos: new FilaDeTrabalhosMemoria(),
    relogio: new RelogioFixo(AGORA),
    modulos: [],
    apiRest: { rotas, autenticador },
    logger: false,
  });
}

const HEADERS_AUTH = {
  authorization: `Bearer ${CHAVE}`,
  'x-macuxi-conector-id': CONECTOR,
};

describe('T-0219 — negociarEncodingResposta (RFC 9110)', () => {
  it('negocia br e gzip respeitando prioridades q e desabilitação q=0', () => {
    expect(negociarEncodingResposta(undefined)).toBeNull();
    expect(negociarEncodingResposta('identity')).toBeNull();
    expect(negociarEncodingResposta('gzip')).toBe('gzip');
    expect(negociarEncodingResposta('br')).toBe('br');
    expect(negociarEncodingResposta('gzip, br')).toBe('br');
    expect(negociarEncodingResposta('br;q=0.5, gzip;q=0.9')).toBe('gzip');
    expect(negociarEncodingResposta('br;q=0, gzip;q=1')).toBe('gzip');
    expect(negociarEncodingResposta('br;q=0, gzip;q=0')).toBeNull();
    expect(negociarEncodingResposta('*')).toBe('br');
    expect(negociarEncodingResposta('br;q=0, *')).toBe('gzip');
  });
});

describe('T-0219 — Compressão HTTP GZIP / Brotli ponta a ponta e trava anti-zip-bomb (8 MiB)', () => {
  it('comprime resposta REST em gzip e br conforme Accept-Encoding e mantém JSON puro sem o cabeçalho', async () => {
    const app = await criarAppRestCompressao();
    try {
      const rPuro = await app.inject({ method: 'GET', url: '/v1/produtos', headers: HEADERS_AUTH });
      expect(rPuro.statusCode).toBe(200);
      expect(rPuro.headers['content-encoding']).toBeUndefined();
      expect(rPuro.headers.vary).toContain('Accept-Encoding');
      const jsonEsperado = rPuro.json();

      const rGzip = await app.inject({
        method: 'GET',
        url: '/v1/produtos',
        headers: { ...HEADERS_AUTH, 'accept-encoding': 'gzip' },
      });
      expect(rGzip.statusCode).toBe(200);
      expect(rGzip.headers['content-encoding']).toBe('gzip');
      expect(rGzip.headers.vary).toContain('Accept-Encoding');
      expect(JSON.parse(gunzipSync(rGzip.rawPayload).toString('utf8'))).toEqual(jsonEsperado);

      const rBr = await app.inject({
        method: 'GET',
        url: '/v1/produtos',
        headers: { ...HEADERS_AUTH, 'accept-encoding': 'gzip, br' },
      });
      expect(rBr.statusCode).toBe(200);
      expect(rBr.headers['content-encoding']).toBe('br');
      expect(JSON.parse(brotliDecompressSync(rBr.rawPayload).toString('utf8'))).toEqual(jsonEsperado);

      // Também comprime GET /v1/openapi.json quando solicitado
      const rOpenApi = await app.inject({
        method: 'GET',
        url: '/v1/openapi.json',
        headers: { 'accept-encoding': 'br' },
      });
      expect(rOpenApi.statusCode).toBe(200);
      expect(rOpenApi.headers['content-encoding']).toBe('br');
      const doc = JSON.parse(brotliDecompressSync(rOpenApi.rawPayload).toString('utf8')) as { openapi: string };
      expect(doc.openapi).toBe('3.1.0');
    } finally {
      await app.close();
    }
  });

  it('descomprime entrada POST com Content-Encoding: gzip e br em rota de lote', async () => {
    const app = await criarAppRestCompressao();
    try {
      const payload = JSON.stringify({
        itens: Array.from({ length: 50 }, (_, i) => ({ sku: `SKU-${i}` })),
      });

      const rGzip = await app.inject({
        method: 'POST',
        url: '/v1/produtos/lotes',
        headers: {
          ...HEADERS_AUTH,
          'content-type': 'application/json',
          'content-encoding': 'gzip',
        },
        payload: gzipSync(Buffer.from(payload, 'utf8')),
      });
      expect(rGzip.statusCode).toBe(202);
      expect(rGzip.json()).toEqual({ recebidos: 50 });

      const rBr = await app.inject({
        method: 'POST',
        url: '/v1/produtos/lotes',
        headers: {
          ...HEADERS_AUTH,
          'content-type': 'application/json',
          'content-encoding': 'br',
        },
        payload: brotliCompressSync(Buffer.from(payload, 'utf8')),
      });
      expect(rBr.statusCode).toBe(202);
      expect(rBr.json()).toEqual({ recebidos: 50 });
    } finally {
      await app.close();
    }
  });

  it('anti-zip-bomb: aborta payload gzip malicioso (20 MiB descomprimido em ~20 KiB) com HTTP 413', async () => {
    const app = await criarAppRestCompressao();
    try {
      // 20 MiB de zeros comprimidos com gzip ocupam ~20 KiB na rede, mas violam o teto de 8 MiB pós-descompressão.
      const bombaBruta = Buffer.alloc(20 * 1024 * 1024, 0x20);
      const bombaGzip = gzipSync(bombaBruta);
      expect(bombaGzip.length).toBeLessThan(64 * 1024);
      expect(LIMITE_DESCOMPRESSAO_BYTES).toBe(8 * 1024 * 1024);

      const res = await app.inject({
        method: 'POST',
        url: '/v1/produtos/lotes',
        headers: {
          ...HEADERS_AUTH,
          'content-type': 'application/json',
          'content-encoding': 'gzip',
        },
        payload: bombaGzip,
      });
      expect(res.statusCode).toBe(413);
      expect(res.json()).toMatchObject({ codigo: 'LOTE_MUITO_GRANDE' });
    } finally {
      await app.close();
    }
  });

  it('anti-zip-bomb: aborta payload brotli malicioso (16 MiB descomprimido em < 1 KiB) com HTTP 413', async () => {
    const app = await criarAppRestCompressao();
    try {
      const bombaBruta = Buffer.alloc(16 * 1024 * 1024, 0x41);
      const bombaBr = brotliCompressSync(bombaBruta);
      expect(bombaBr.length).toBeLessThan(4 * 1024);

      const res = await app.inject({
        method: 'POST',
        url: '/v1/produtos/lotes',
        headers: {
          ...HEADERS_AUTH,
          'content-type': 'application/json',
          'content-encoding': 'br',
        },
        payload: bombaBr,
      });
      expect(res.statusCode).toBe(413);
      expect(res.json()).toMatchObject({ codigo: 'LOTE_MUITO_GRANDE' });
    } finally {
      await app.close();
    }
  });

  it('recusa payload comprimido corrompido (400) e Content-Encoding não suportado (415)', async () => {
    const app = await criarAppRestCompressao();
    try {
      const rCorrompido = await app.inject({
        method: 'POST',
        url: '/v1/produtos/lotes',
        headers: {
          ...HEADERS_AUTH,
          'content-type': 'application/json',
          'content-encoding': 'gzip',
        },
        payload: Buffer.from('isto-nao-e-gzip-valido', 'utf8'),
      });
      expect(rCorrompido.statusCode).toBe(400);

      const rInvalido = await app.inject({
        method: 'POST',
        url: '/v1/produtos/lotes',
        headers: {
          ...HEADERS_AUTH,
          'content-type': 'application/json',
          'content-encoding': 'deflate',
        },
        payload: Buffer.from('abc', 'utf8'),
      });
      expect(rInvalido.statusCode).toBe(415);
    } finally {
      await app.close();
    }
  });

  it('não interfere em rotas fora da API REST / entrada', async () => {
    const app = Fastify({ logger: false });
    instalarCompressaoHttp(app);
    app.get('/fora', async () => ({ mensagem: 'texto suficientemente longo para testar nao compressao fora da api rest' }));
    const res = await app.inject({ method: 'GET', url: '/fora', headers: { 'accept-encoding': 'br, gzip' } });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-encoding']).toBeUndefined();
    await app.close();
  });
});
