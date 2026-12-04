/**
 * Testes de integração em PostgreSQL real (`macuxierp_app`, RLS ativo, migração 0122) da fundação da API REST Central:
 * T-0168 Fase 1D, ADR 0027 §§1–9, cobrindo `plataforma.api_autenticar`, `plataforma.api_credencial` (`ultimo_uso_em`),
 * `plataforma.idempotencia` (`IdempotenciaPg`), isolamento RLS entre tenants, ordem RN-INF-16, RN-INF-17, RN-INF-19,
 * `GET /v1/openapi.json` e convivência sem quebra com `/v1/entrada/*`. Dados fictícios.
 */
import { randomBytes } from 'node:crypto';
import {
  CABECALHOS_API_REST,
  CABECALHO_IDEMPOTENCIA,
  CABECALHO_REPETIDA,
  CODIGOS_IDEMPOTENCIA,
  definirRotaApiRest,
  envelopeItemRest,
  envelopeListaDeltaRest,
  ESCOPOS_API_REST_VALIDOS,
  exigirIdentificadorRest,
  prefixoChaveEntrada,
  PREFIXO_ENTRADA,
  QueryListaDelta,
} from '@macuxierp/platform-sdk';
import { criarBancoEfemero, criarTenant, PG_DISPONIVEL, type BancoEfemero } from '@macuxierp/platform-sdk/pg-testes';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { appPgDeTeste, destinoDeLogs } from './apoio-teste';
import { CACHE_CONTROL_OPENAPI_V1, CAMINHO_OPENAPI_V1 } from './api-rest';
import { hmacChaveEntrada } from './entrada/autenticacao';

const PEPPER = randomBytes(32);
const novaChave = () => randomBytes(32).toString('base64url');

describe.skipIf(!PG_DISPONIVEL)('T-0168 Fase 1D — API REST Central (/v1/*) em PostgreSQL real (0122 + RLS)', () => {
  let b: BancoEfemero;
  let app: FastifyInstance;
  let semPepper: FastifyInstance;
  let tenantA: string;
  let tenantB: string;
  const logs: string[] = [];

  const criarCredencialApi = async (o: {
    tenantId: string;
    conectorId: string;
    nome: string;
    escopos: readonly string[];
    revogada?: boolean;
  }) => {
    const chave = novaChave();
    const hmacHex = hmacChaveEntrada(PEPPER, chave);
    const { rows } = await b.admin.query<{ id: string }>(
      `INSERT INTO plataforma.api_credencial (
         tenant_id, conector_id, nome, chave_hmac, chave_prefixo, escopos, ativo, revogada_em
       ) VALUES ($1, $2, $3, decode($4, 'hex'), $5, $6::text[], $7, $8)
       RETURNING id`,
      [
        o.tenantId,
        o.conectorId,
        o.nome,
        hmacHex,
        prefixoChaveEntrada(chave),
        o.escopos,
        !o.revogada,
        o.revogada ? '2026-12-04T11:00:00.000Z' : null,
      ],
    );
    return { id: rows[0]!.id, chave, conectorId: o.conectorId };
  };

  beforeAll(async () => {
    b = await criarBancoEfemero();
    tenantA = await criarTenant(b.admin, 'api-rest-a', ['core', 'cadastros', 'faturamento']);
    tenantB = await criarTenant(b.admin, 'api-rest-b', ['core', 'cadastros']);

    const rotasTeste = [
      definirRotaApiRest({
        metodo: 'GET',
        caminho: '/clientes',
        recurso: 'clientes',
        acao: 'ler',
        consulta: QueryListaDelta,
        executar: async (c, e) => {
          const [rls] = await c.tx.consultar<{ tenant_atual: string }>(
            "SELECT current_setting('app.tenant_id', true) AS tenant_atual",
            [],
          );
          return envelopeListaDeltaRest({
            itens: [
              {
                id: '0193c9a4-7b2e-7000-8000-1a2b3c4d5e10',
                updated_at: '2026-12-04T11:30:00.000Z',
                tenant_rls: rls?.tenant_atual ?? null,
                conector: c.credencial.conector_id,
              },
            ],
            limite: e.consulta.limite,
            servidorEm: c.agora,
          });
        },
      }),
      definirRotaApiRest({
        metodo: 'POST',
        caminho: '/clientes',
        recurso: 'clientes',
        acao: 'escrever',
        idempotencia: 'obrigatoria',
        corpo: z.object({ external_id: z.string().min(1), razao_social: z.string().min(1) }),
        executar: async (c, e) =>
          envelopeItemRest(
            {
              id: '0193c9a4-7b2e-7000-8000-1a2b3c4d5e99',
              external_id: e.corpo.external_id,
              tenant_id: c.credencial.tenant_id,
            },
            { status: 201, location: '/v1/clientes/0193c9a4-7b2e-7000-8000-1a2b3c4d5e99' },
          ),
      }),
      definirRotaApiRest({
        metodo: 'GET',
        caminho: '/clientes/:id',
        recurso: 'clientes',
        acao: 'ler',
        executar: async (c, e) => {
          const id = exigirIdentificadorRest(e.params.id ?? '');
          return envelopeItemRest({ identificador: id, tenant_id: c.credencial.tenant_id });
        },
      }),
      definirRotaApiRest({
        metodo: 'GET',
        caminho: '/pedidos',
        recurso: 'pedidos',
        acao: 'ler',
        executar: async (c) => envelopeListaDeltaRest({ itens: [], limite: 100, servidorEm: c.agora }),
      }),
      definirRotaApiRest({
        metodo: 'POST',
        caminho: '/notas-fiscais',
        recurso: 'notas-fiscais',
        acao: 'escrever',
        executar: async () => envelopeItemRest({ bloqueado: true }),
      }),
    ];

    const logger = { level: 'debug', stream: destinoDeLogs(logs) };
    ({ app } = await appPgDeTeste({ b, modulos: 'producao', pepperEntrada: PEPPER, rotasApiRest: rotasTeste, logger }));
    ({ app: semPepper } = await appPgDeTeste({ b, modulos: 'producao', rotasApiRest: rotasTeste, logger }));
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await semPepper?.close();
    await b?.remover();
  });

  it('RN-INF-15 / RN-INF-16: autentica via plataforma.api_autenticar, aplica RLS por tenant, grava ultimo_uso_em e nunca vaza chave', async () => {
    const credA = await criarCredencialApi({
      tenantId: tenantA,
      conectorId: 'rest-pg-a',
      nome: 'Conector REST A',
      escopos: ['clientes:ler', 'clientes:escrever', 'pedidos:ler', 'notas-fiscais:ler'],
    });
    const credB = await criarCredencialApi({
      tenantId: tenantB,
      conectorId: 'rest-pg-b',
      nome: 'Conector REST B',
      escopos: ['clientes:ler'],
    });

    const rA = await app.inject({
      method: 'GET',
      url: '/v1/clientes',
      headers: { authorization: `Bearer ${credA.chave}`, [CABECALHOS_API_REST.conectorId]: credA.conectorId },
    });
    expect(rA.statusCode, rA.body).toBe(200);
    expect(rA.json().itens[0]).toMatchObject({ tenant_rls: tenantA, conector: 'rest-pg-a' });

    const rB = await app.inject({
      method: 'GET',
      url: '/v1/clientes',
      headers: { authorization: `Bearer ${credB.chave}`, [CABECALHOS_API_REST.conectorId]: credB.conectorId },
    });
    expect(rB.statusCode, rB.body).toBe(200);
    expect(rB.json().itens[0]).toMatchObject({ tenant_rls: tenantB, conector: 'rest-pg-b' });

    // ultimo_uso_em gravado pelo macuxierp_app em plataforma.api_credencial
    const { rows } = await b.admin.query<{ ultimo_uso_em: Date | null }>(
      'SELECT ultimo_uso_em FROM plataforma.api_credencial WHERE id = $1',
      [credA.id],
    );
    expect(rows[0]?.ultimo_uso_em).toBeInstanceOf(Date);

    // Chave revogada recebe 401 NAO_AUTENTICADO
    const credRev = await criarCredencialApi({
      tenantId: tenantA,
      conectorId: 'rest-pg-rev',
      nome: 'Conector Revogado',
      escopos: ['clientes:ler'],
      revogada: true,
    });
    const rRev = await app.inject({
      method: 'GET',
      url: '/v1/clientes',
      headers: { authorization: `Bearer ${credRev.chave}`, [CABECALHOS_API_REST.conectorId]: credRev.conectorId },
    });
    expect(rRev.statusCode).toBe(401);
    expect(rRev.json().codigo).toBe('NAO_AUTENTICADO');

    // Sem pepper falha fechado (503)
    const r503 = await semPepper.inject({
      method: 'GET',
      url: '/v1/clientes',
      headers: { authorization: `Bearer ${credA.chave}`, [CABECALHOS_API_REST.conectorId]: credA.conectorId },
    });
    expect(r503.statusCode).toBe(503);

    // Zero vazamento da chave em logs
    for (const linha of logs) {
      expect(linha).not.toContain(credA.chave);
      expect(linha).not.toContain(credB.chave);
    }
  });

  it('RN-INF-16 / RN-INF-19: aplica EMPRESA_INATIVA, MODULO_INATIVO, 405 em notas-fiscais e ESCOPO_INSUFICIENTE no PG real', async () => {
    const credA = await criarCredencialApi({
      tenantId: tenantA,
      conectorId: 'rest-pg-authz-a',
      nome: 'Conector AuthZ A',
      escopos: ['clientes:ler', 'pedidos:ler', 'notas-fiscais:ler'],
    });

    // Tenant A não tem licença do módulo 'pedido' -> 403 MODULO_INATIVO
    const rLic = await app.inject({
      method: 'GET',
      url: '/v1/pedidos',
      headers: { authorization: `Bearer ${credA.chave}`, [CABECALHOS_API_REST.conectorId]: credA.conectorId },
    });
    expect(rLic.statusCode).toBe(403);
    expect(rLic.json()).toMatchObject({ codigo: 'MODULO_INATIVO', detalhes: { modulo: 'pedido' } });

    // Tenant A tem licença de 'faturamento', mas POST /v1/notas-fiscais é proibido pela RN-INF-19 -> 405 + Allow
    const rNf = await app.inject({
      method: 'POST',
      url: '/v1/notas-fiscais',
      headers: { authorization: `Bearer ${credA.chave}`, [CABECALHOS_API_REST.conectorId]: credA.conectorId },
      payload: {},
    });
    expect(rNf.statusCode).toBe(405);
    expect(rNf.headers.allow).toBe('GET, HEAD');
    expect(rNf.json().codigo).toBe('METODO_NAO_PERMITIDO');

    // Sem escopo clientes:escrever -> 403 ESCOPO_INSUFICIENTE
    const rEsc = await app.inject({
      method: 'POST',
      url: '/v1/clientes',
      headers: {
        authorization: `Bearer ${credA.chave}`,
        [CABECALHOS_API_REST.conectorId]: credA.conectorId,
        [CABECALHO_IDEMPOTENCIA]: 'pg-idem-escopo-01',
      },
      payload: { external_id: 'CLI-2', razao_social: 'Teste Escopo' },
    });
    expect(rEsc.statusCode).toBe(403);
    expect(rEsc.json()).toMatchObject({
      codigo: 'ESCOPO_INSUFICIENTE',
      detalhes: { recurso: 'clientes', escopo_requerido: 'clientes:escrever' },
    });

    // Empresa suspensa -> 403 EMPRESA_INATIVA (mesmo antes da licença)
    await b.admin.query("UPDATE plataforma.tenant SET situacao = 'suspenso' WHERE id = $1", [tenantA]);
    try {
      const rSusp = await app.inject({
        method: 'GET',
        url: '/v1/pedidos',
        headers: { authorization: `Bearer ${credA.chave}`, [CABECALHOS_API_REST.conectorId]: credA.conectorId },
      });
      expect(rSusp.statusCode).toBe(403);
      expect(rSusp.json().codigo).toBe('EMPRESA_INATIVA');
    } finally {
      await b.admin.query("UPDATE plataforma.tenant SET situacao = 'ativo' WHERE id = $1", [tenantA]);
    }
  });

  it('RN-INF-17: Idempotency-Key persiste em plataforma.idempotencia (IdempotenciaPg), reproduz 201 e barra corpo divergente com 409', async () => {
    const cred = await criarCredencialApi({
      tenantId: tenantA,
      conectorId: 'rest-pg-idem',
      nome: 'Conector Idempotência',
      escopos: ['clientes:ler', 'clientes:escrever'],
    });
    const headers = {
      authorization: `Bearer ${cred.chave}`,
      [CABECALHOS_API_REST.conectorId]: cred.conectorId,
      [CABECALHO_IDEMPOTENCIA]: 'pg-rest-idem-0001',
    };
    const corpo = { external_id: 'CLI-PG-1', razao_social: 'Oficina Modelo' };

    const r1 = await app.inject({ method: 'POST', url: '/v1/clientes', headers, payload: corpo });
    expect(r1.statusCode, r1.body).toBe(201);
    expect(r1.headers[CABECALHO_REPETIDA]).toBeUndefined();

    const { rows } = await b.admin.query<{ status: number }>(
      "SELECT status FROM plataforma.idempotencia WHERE tenant_id = $1 AND chave = $2 AND rota = 'POST /v1/clientes'",
      [tenantA, 'pg-rest-idem-0001'],
    );
    expect(rows).toEqual([{ status: 201 }]);

    const r2 = await app.inject({ method: 'POST', url: '/v1/clientes', headers, payload: corpo });
    expect(r2.statusCode).toBe(201);
    expect(r2.headers[CABECALHO_REPETIDA]).toBe('true');
    expect(r2.json()).toEqual(r1.json());

    const r3 = await app.inject({
      method: 'POST',
      url: '/v1/clientes',
      headers,
      payload: { external_id: 'CLI-PG-2', razao_social: 'Outra Oficina' },
    });
    expect(r3.statusCode).toBe(409);
    expect(r3.json()).toMatchObject({
      codigo: 'CONFLITO',
      detalhes: { codigo: CODIGOS_IDEMPOTENCIA.outroPedido },
    });
  });

  it('ADR 0027 §8 e RN-INF-25: GET /v1/openapi.json público funciona no servidor de produção sem quebrar /v1/entrada/*', async () => {
    const rSpec = await app.inject({ method: 'GET', url: CAMINHO_OPENAPI_V1 });
    expect(rSpec.statusCode).toBe(200);
    expect(rSpec.headers['cache-control']).toBe(CACHE_CONTROL_OPENAPI_V1);
    expect(rSpec.json().openapi).toBe('3.1.0');
    expect(rSpec.json()['x-macuxi-escopos']).toEqual([...ESCOPOS_API_REST_VALIDOS]);

    // Convivência: /v1/entrada/sinal continua intacto respondendo 401 JSON sem chave
    const rEntrada = await app.inject({ method: 'POST', url: `${PREFIXO_ENTRADA}/sinal`, payload: {} });
    expect(rEntrada.statusCode).toBe(401);
    expect(rEntrada.json().codigo).toBe('NAO_AUTENTICADO');
  });

  it('RN-INF-15 (PG real): erro 400 com rollback não ativa throttle de 60 s e permite gravar ultimo_uso_em na chamada válida seguinte', async () => {
    const cred = await criarCredencialApi({
      tenantId: tenantA,
      conectorId: 'rest-pg-throttle-rollback',
      nome: 'Conector Throttle Rollback',
      escopos: ['clientes:ler'],
    });
    const headers = {
      authorization: `Bearer ${cred.chave}`,
      [CABECALHOS_API_REST.conectorId]: cred.conectorId,
    };

    // 1ª chamada falha com 400 (UUID inválido em :id -> rollback)
    const r400 = await app.inject({ method: 'GET', url: '/v1/clientes/INVALIDO-400', headers });
    expect(r400.statusCode).toBe(400);

    const antes = await b.admin.query<{ ultimo_uso_em: Date | null }>(
      'SELECT ultimo_uso_em FROM plataforma.api_credencial WHERE id = $1',
      [cred.id],
    );
    expect(antes.rows[0]?.ultimo_uso_em).toBeNull();

    // 2ª chamada imediata (dentro de 60 s) bem-sucedida deve gravar ultimo_uso_em normalmente
    const r200 = await app.inject({ method: 'GET', url: '/v1/clientes', headers });
    expect(r200.statusCode, r200.body).toBe(200);

    const depois = await b.admin.query<{ ultimo_uso_em: Date | null }>(
      'SELECT ultimo_uso_em FROM plataforma.api_credencial WHERE id = $1',
      [cred.id],
    );
    expect(depois.rows[0]?.ultimo_uso_em).toBeInstanceOf(Date);
  });
});
