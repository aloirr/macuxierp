/**
 * Endpoint público `GET /v1/openapi.json` (T-0168 Fase 1D, ADR 0027 §8, RF-INF-10):
 * servido direto da memória a partir do gerador determinístico `@macuxierp/platform-sdk/openapi-v1`, com
 * `Cache-Control: public, max-age=300`, `ETag` SHA-256 e suporte a `If-None-Match` (`304 Not Modified`).
 * Contém apenas a especificação contratual e exemplos fictícios (sem dados de tenant nem segredos).
 */
import {
  etagOpenApiV1,
  gerarOpenApiV1,
  PREFIXO_API_REST,
  serializarOpenApiV1,
  type OpcoesOpenApiV1,
} from '@macuxierp/platform-sdk';
import type { FastifyInstance } from 'fastify';

export const CAMINHO_OPENAPI_V1 = `${PREFIXO_API_REST}/openapi.json` as const;
export const CACHE_CONTROL_OPENAPI_V1 = 'public, max-age=300' as const;

function etagCorresponde(ifNoneMatch: string | string[] | undefined, etag: string): boolean {
  if (!ifNoneMatch) return false;
  const texto = Array.isArray(ifNoneMatch) ? ifNoneMatch.join(',') : ifNoneMatch;
  for (const parte of texto.split(',')) {
    const limpo = parte.trim();
    if (limpo === '*' || limpo === etag || limpo === `W/${etag}`) return true;
  }
  return false;
}

export function montarOpenApiRest(app: FastifyInstance, opcoes: OpcoesOpenApiV1 = {}): void {
  const json = serializarOpenApiV1(gerarOpenApiV1(opcoes));
  const payload = Buffer.from(json, 'utf8');
  const etag = etagOpenApiV1(json);

  app.route({
    method: 'GET',
    url: CAMINHO_OPENAPI_V1,
    config: { apiRestPublica: true },
    handler: async (req, reply) => {
      reply.header('cache-control', CACHE_CONTROL_OPENAPI_V1);
      reply.header('etag', etag);
      if (etagCorresponde(req.headers['if-none-match'], etag)) {
        return reply.status(304).send();
      }
      return reply.status(200).type('application/json; charset=utf-8').send(payload);
    },
  });
}
