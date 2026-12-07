/**
 * Teste unitário de fiação final da API REST Central (T-0168 Fase 3F, ADR 0027 §§1–8; 0129; ADR 0035):
 * - Prova que `criarApp` com `montarDependenciasProducao` sobe todos os 12 recursos REST v1 dos 4 módulos
 *   (`cadastros`, `pedido`, `faturamento`, `integracao-fdv`), rotas transversais (`/v1/lotes`, `/v1/cursores`,
 *   `/v1/sinal`) e `GET /v1/openapi.json` sem conflito de rota;
 * - Prova paridade 100% entre os `(método, path)` publicados no OpenAPI 3.1 (`gerarOpenApiV1()`) e as rotas
 *   montadas no Fastify;
 * - Prova convivência sem quebra com as rotas existentes (`/v1/saude`, `/v1/auth/*`, `/v1/entrada/*`,
 *   `/v1/plataforma/*`, `/v1/<modulo>/*`) e proteção `RN-INF-15` (JWT de sessão recusado em `/v1/*`).
 */
import { randomBytes } from 'node:crypto';
import {
  CAMINHOS_API_REST_PLATAFORMA,
  definirRotaApiRest,
  gerarOpenApiV1,
  PREFIXO_API_REST,
  PREFIXO_ENTRADA,
  PREFIXO_PLATAFORMA,
  RECURSOS_CADASTROS_REST,
  type MetodoHttp,
} from '@macuxierp/platform-sdk';
import {
  AuditoriaMemoria,
  BancoMemoria,
  FilaDeTrabalhosMemoria,
  IdempotenciaMemoria,
  OutboxMemoria,
  RelogioFixo,
} from '@macuxierp/platform-sdk/testes';
import { afterEach, describe, expect, it } from 'vitest';
import { criarApp } from '../app';
import { emitirTokenAcesso } from '../auth/jwt';
import { RepositorioAuthMemoria } from '../auth/repositorio-memoria';
import { CONFIG_AUTH_PADRAO } from '../auth/servico';
import { montarDependenciasProducao } from '../modulos';
import { AutenticadorApiRest, CACHE_CONTROL_OPENAPI_V1, CAMINHO_OPENAPI_V1 } from './index';

const SEGREDO = 'segredo-fia-modulos-f3f-com-mais-de-32-caracteres';
const AGORA = new Date('2026-12-04T15:00:00.000Z');
const PEPPER = randomBytes(32);

const apps: { close(): Promise<unknown> }[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((a) => a.close()));
});

/** Converte caminho OpenAPI (`/v1/pedidos/{id}/cancelar`) para formato Fastify (`/v1/pedidos/:id/cancelar`). */
function openApiParaFastify(pathOpenApi: string): string {
  return pathOpenApi.replace(/\{([^}]+)\}/g, ':$1');
}

async function subirAppProducaoMemoria() {
  const banco = new BancoMemoria();
  const producao = montarDependenciasProducao({
    banco,
    chaveA1: Buffer.alloc(32, 1),
    chaveIntegracao: Buffer.alloc(32, 2),
    pepperEntrada: PEPPER,
    config: { versao: '1.0.0-f3f', jwtSegredo: SEGREDO, cookieSeguro: true, segredoBff: null },
    bancoPlataforma: {} as never,
  });
  const app = await criarApp({
    ...producao,
    repoAuth: new RepositorioAuthMemoria(),
    licencas: { ler: async () => [] },
    outbox: new OutboxMemoria(),
    auditoria: new AuditoriaMemoria(),
    trabalhos: new FilaDeTrabalhosMemoria(),
    idempotencia: new IdempotenciaMemoria(),
    relogio: new RelogioFixo(AGORA),
    avisosA1: async () => [],
    logger: false,
  });
  apps.push(app);
  return { app, producao };
}

describe('T-0168 Fase 3F / ADR 0035 — Fiação final da API REST v1 dos 4 módulos + OpenAPI 3.1', () => {
  it('monta todos os 12 recursos, rotas transversais e /v1/openapi.json em criarApp sem conflito de rota duplicada', async () => {
    const { app, producao } = await subirAppProducaoMemoria();
    expect(producao.apiRest?.rotas.length).toBeGreaterThanOrEqual(102);

    // 1. Os 8 recursos de cadastros: lista/criação, item CRUD e lotes
    for (const r of RECURSOS_CADASTROS_REST) {
      for (const [method, url] of [
        ['GET', `/v1/${r}`],
        ['POST', `/v1/${r}`],
        ['GET', `/v1/${r}/:id`],
        ['PUT', `/v1/${r}/:id`],
        ['PATCH', `/v1/${r}/:id`],
        ['DELETE', `/v1/${r}/:id`],
        ['POST', `/v1/${r}/lotes`],
      ] as const) {
        expect(app.hasRoute({ method, url }), `${method} ${url}`).toBe(true);
      }
    }

    // Rotas aposentadas pela Frente B (0129) e ADR 0035 não existem no Fastify
    expect(app.hasRoute({ method: 'GET', url: '/v1/enderecos' })).toBe(false);
    expect(app.hasRoute({ method: 'GET', url: '/v1/catalogo' })).toBe(false);
    expect(app.hasRoute({ method: 'POST', url: '/v1/catalogo' })).toBe(false);
    expect(app.hasRoute({ method: 'GET', url: '/v1/catalogo/:id' })).toBe(false);
    expect(app.hasRoute({ method: 'PUT', url: '/v1/catalogo/:id' })).toBe(false);
    expect(app.hasRoute({ method: 'PATCH', url: '/v1/catalogo/:id' })).toBe(false);
    expect(app.hasRoute({ method: 'DELETE', url: '/v1/catalogo/:id' })).toBe(false);
    expect(app.hasRoute({ method: 'POST', url: '/v1/catalogo/lotes' })).toBe(false);
    expect(app.hasRoute({ method: 'GET', url: '/v1/produtos/:id/unidades' })).toBe(false);
    expect(app.hasRoute({ method: 'DELETE', url: '/v1/produtos/:id/unidades/:unidade_id' })).toBe(false);

    // 2. Rotas transversais
    for (const [method, url] of [
      ['GET', '/v1/lotes/:id'],
      ['POST', '/v1/lotes/:id/confirmar-inativacao'],
      ['GET', '/v1/cursores/:entidade'],
      ['POST', '/v1/sinal'],
      ['GET', CAMINHO_OPENAPI_V1],
    ] as const) {
      expect(app.hasRoute({ method, url }), `${method} ${url}`).toBe(true);
    }

    // 3. Pedidos (recurso operacional: sem /lotes)
    for (const [method, url] of [
      ['GET', '/v1/pedidos'],
      ['POST', '/v1/pedidos'],
      ['GET', '/v1/pedidos/:id'],
      ['PATCH', '/v1/pedidos/:id'],
      ['DELETE', '/v1/pedidos/:id'],
      ['GET', '/v1/pedidos/:id/retorno'],
      ['POST', '/v1/pedidos/:id/cancelar'],
    ] as const) {
      expect(app.hasRoute({ method, url }), `${method} ${url}`).toBe(true);
    }
    expect(app.hasRoute({ method: 'POST', url: '/v1/pedidos/lotes' })).toBe(false);

    // 4. Títulos (escrita controlada + 405 explícito em PUT /:id e POST /lotes)
    for (const [method, url] of [
      ['GET', '/v1/titulos'],
      ['POST', '/v1/titulos'],
      ['GET', '/v1/titulos/:id'],
      ['PATCH', '/v1/titulos/:id'],
      ['DELETE', '/v1/titulos/:id'],
      ['POST', '/v1/titulos/:id/baixas'],
      ['PUT', '/v1/titulos/:id'],
      ['POST', '/v1/titulos/lotes'],
    ] as const) {
      expect(app.hasRoute({ method, url }), `${method} ${url}`).toBe(true);
    }

    // 5. Notas fiscais (leitura + bloqueios 405 explícitos em escrita/lotes, RN-INF-19)
    for (const [method, url] of [
      ['GET', '/v1/notas-fiscais'],
      ['GET', '/v1/notas-fiscais/:id'],
      ['GET', '/v1/notas-fiscais/:id/eventos'],
      ['GET', '/v1/notas-fiscais/:id/xml'],
      ['GET', '/v1/notas-fiscais/:id/danfe'],
      ['POST', '/v1/notas-fiscais'],
      ['POST', '/v1/notas-fiscais/lotes'],
      ['PUT', '/v1/notas-fiscais/:id'],
      ['PATCH', '/v1/notas-fiscais/:id'],
      ['DELETE', '/v1/notas-fiscais/:id'],
    ] as const) {
      expect(app.hasRoute({ method, url }), `${method} ${url}`).toBe(true);
    }

    // 6. Pré-cadastros (5 rotas operacionais, sem PUT nem /lotes)
    for (const [method, url] of [
      ['GET', '/v1/pre-cadastros'],
      ['POST', '/v1/pre-cadastros'],
      ['GET', '/v1/pre-cadastros/:id'],
      ['PATCH', '/v1/pre-cadastros/:id'],
      ['DELETE', '/v1/pre-cadastros/:id'],
    ] as const) {
      expect(app.hasRoute({ method, url }), `${method} ${url}`).toBe(true);
    }
    expect(app.hasRoute({ method: 'PUT', url: '/v1/pre-cadastros/:id' })).toBe(false);
    expect(app.hasRoute({ method: 'POST', url: '/v1/pre-cadastros/lotes' })).toBe(false);
  });

  it('paridade 100% entre paths do OpenAPI 3.1 (gerarOpenApiV1) e rotas efetivamente montadas no Fastify', async () => {
    const { app } = await subirAppProducaoMemoria();
    const spec = gerarOpenApiV1();
    const metodosHttp = new Set<string>(['get', 'post', 'put', 'patch', 'delete']);

    let totalOperacoes = 0;
    for (const [pathOpenApi, operacoes] of Object.entries(spec.paths)) {
      const urlFastify = openApiParaFastify(pathOpenApi);
      for (const metodo of Object.keys(operacoes)) {
        if (!metodosHttp.has(metodo)) continue;
        totalOperacoes += 1;
        const method = metodo.toUpperCase() as MetodoHttp;
        expect(app.hasRoute({ method, url: urlFastify }), `OpenAPI declara ${method} ${pathOpenApi}, ausente no Fastify`).toBe(true);
      }
    }
    expect(totalOperacoes).toBeGreaterThanOrEqual(81);
    expect(Object.keys(spec.paths).some((p) => p.startsWith('/v1/catalogo'))).toBe(false);

    // Endpoint público GET /v1/openapi.json responde 200 sem autenticação
    const rSpec = await app.inject({ method: 'GET', url: CAMINHO_OPENAPI_V1 });
    expect(rSpec.statusCode).toBe(200);
    expect(rSpec.headers['cache-control']).toBe(CACHE_CONTROL_OPENAPI_V1);
    expect(rSpec.json().openapi).toBe('3.1.0');
  });

  it('convive sem quebrar rotas existentes (BKO, /v1/auth, /v1/entrada, /v1/plataforma) e aplica RN-INF-15 nas rotas REST', async () => {
    const { app } = await subirAppProducaoMemoria();

    // Rotas existentes continuam montadas
    for (const [method, url] of [
      ['GET', '/v1/saude'],
      ['POST', '/v1/auth/login'],
      ['GET', '/v1/auth/eu'],
      ['POST', `${PREFIXO_ENTRADA}/sinal`],
      ['POST', `${PREFIXO_PLATAFORMA}/auth/entrar`],
      ['POST', `${PREFIXO_PLATAFORMA}${CAMINHOS_API_REST_PLATAFORMA.credenciais}`],
      ['GET', '/v1/core/empresa'],
      ['GET', '/v1/cadastros/filiais'],
      ['POST', '/v1/pedido/pedidos'],
      ['GET', '/v1/faturamento/notas'],
      ['GET', '/v1/fiscal/regras'],
      ['GET', '/v1/integracao-fdv/monitor'],
    ] as const) {
      expect(app.hasRoute({ method, url }), `${method} ${url}`).toBe(true);
    }

    // RN-INF-15: rotas REST v1 recusam chamada sem credencial e também recusam JWT de sessão de usuário com 401
    const jwtUsuario = emitirTokenAcesso(
      {
        usuario_id: '1f2e3d4c-5b6a-4789-8a9b-0c1d2e3f4a5b',
        tenant_id: '0d6b6a4e-3c1f-4b8e-9d2a-5f7e8c9a1b2c',
        perfil: 'administrador',
        filial_ids: [],
      },
      SEGREDO,
      AGORA,
      900,
    ).token;

    for (const [method, url] of [
      ['GET', `${PREFIXO_API_REST}/filiais`],
      ['GET', `${PREFIXO_API_REST}/pedidos`],
      ['GET', `${PREFIXO_API_REST}/titulos`],
      ['GET', `${PREFIXO_API_REST}/notas-fiscais`],
      ['GET', `${PREFIXO_API_REST}/pre-cadastros`],
      ['POST', `${PREFIXO_API_REST}/sinal`],
    ] as const) {
      const semChave = await app.inject({ method, url, ...(method === 'POST' ? { payload: {} } : {}) });
      expect(semChave.statusCode, `${method} ${url} sem chave`).toBe(401);
      expect(semChave.json().codigo).toBe('NAO_AUTENTICADO');

      const comJwt = await app.inject({
        method,
        url,
        headers: { authorization: `Bearer ${jwtUsuario}`, 'x-macuxi-conector-id': 'conector-jwt' },
        ...(method === 'POST' ? { payload: {} } : {}),
      });
      expect(comJwt.statusCode, `${method} ${url} com JWT`).toBe(401);
      expect(comJwt.json().codigo).toBe('NAO_AUTENTICADO');
    }
  });

  it('montarApiRest rejeita explicitamente rota duplicada antes de registrar no Fastify', async () => {
    const banco = new BancoMemoria();
    const rotaDup = definirRotaApiRest({
      metodo: 'GET',
      caminho: '/filiais',
      recurso: 'filiais',
      acao: 'ler',
      executar: async () => ({ status: 200, corpo: {} }),
    });
    await expect(
      criarApp({
        versao: 'teste',
        auth: { ...CONFIG_AUTH_PADRAO, jwtSegredo: SEGREDO },
        cookieSeguro: true,
        banco,
        repoAuth: new RepositorioAuthMemoria(),
        licencas: { ler: async () => [] },
        outbox: new OutboxMemoria(),
        auditoria: new AuditoriaMemoria(),
        trabalhos: new FilaDeTrabalhosMemoria(),
        idempotencia: new IdempotenciaMemoria(),
        relogio: new RelogioFixo(AGORA),
        modulos: [],
        apiRest: {
          rotas: [rotaDup, rotaDup],
          autenticador: new AutenticadorApiRest(banco, { buscar: async () => null }, PEPPER),
        },
        logger: false,
      }),
    ).rejects.toThrow(/rota duplicada "GET \/v1\/filiais"/);
  });
});
