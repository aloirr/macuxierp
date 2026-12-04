/**
 * Testes unitários e de integração em memória (Fastify `inject`) da fundação da API REST Central (`/v1/...`):
 * T-0168 Fase 1D, ADR 0027 §§1–9, cobrindo RN-INF-15, RN-INF-16, RN-INF-17, RN-INF-18, RN-INF-19, RN-INF-20, RN-INF-24
 * e o endpoint público `GET /v1/openapi.json`. Dados fictícios.
 */
import { randomBytes } from 'node:crypto';
import {
  CABECALHOS_API_REST,
  CABECALHO_IDEMPOTENCIA,
  CABECALHO_REPETIDA,
  CODIGOS_IDEMPOTENCIA,
  definirRotaApiRest,
  envelopeExclusaoLogicaRest,
  envelopeItemRest,
  envelopeListaDeltaRest,
  ErroApi,
  erros,
  ESCOPOS_API_REST_VALIDOS,
  exigirIdentificadorRest,
  QueryListaDelta,
  RECURSOS_API_REST,
  type Banco,
  type CredencialApiRestArmazenada,
  type Licenca,
  type PortaCredencialApiRest,
  type RotaApiRest,
} from '@macuxierp/platform-sdk';
import {
  AuditoriaMemoria,
  BancoMemoria,
  FilaDeTrabalhosMemoria,
  IdempotenciaMemoria,
  OutboxMemoria,
  RelogioFixo,
  tenantDaTx,
} from '@macuxierp/platform-sdk/testes';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { criarApp } from '../app';
import { ARGON2_RAPIDO, destinoDeLogs, JWT_SEGREDO_DE_TESTE } from '../apoio-teste';
import { emitirTokenAcesso } from '../auth/jwt';
import type { TenantAuth } from '../auth/portas';
import { RepositorioAuthMemoria } from '../auth/repositorio-memoria';
import { CONFIG_AUTH_PADRAO } from '../auth/servico';
import { hmacChaveEntrada } from '../entrada/autenticacao';
import {
  AutenticadorApiRest,
  CACHE_CONTROL_OPENAPI_V1,
  CAMINHO_OPENAPI_V1,
  exigirEscopoRest,
  LIMITE_FALHAS_API_REST,
} from './index';

const TENANT_A = '0d6b6a4e-3c1f-4b8e-9d2a-5f7e8c9a1b2c';
const TENANT_B = '7a1e2d3c-4b5a-4f6e-8d7c-9b0a1f2e3d4c';
const CRED_A = '1f2e3d4c-5b6a-4789-8a9b-0c1d2e3f4a5b';
const CRED_B = '2f2e3d4c-5b6a-4789-8a9b-0c1d2e3f4a5c';
const PEPPER = randomBytes(32);
const novaChave = () => randomBytes(32).toString('base64url');
const CHAVE_A = novaChave();
const CHAVE_B = novaChave();

const apps: { close(): Promise<unknown> }[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((a) => a.close()));
});

class PortaRestMemoria implements PortaCredencialApiRest {
  buscas = 0;
  usos: { credencialId: string; agora: Date; tenant: string | null }[] = [];
  falharProximoUso = false;
  constructor(readonly credenciais: Map<string, CredencialApiRestArmazenada>) {}
  async buscar(tx: unknown, conectorId: string) {
    expect(tenantDaTx(tx as never)).toBeNull();
    this.buscas += 1;
    return this.credenciais.get(conectorId) ?? null;
  }
  async registrarUso(tx: unknown, credencialId: string, agora: Date) {
    if (this.falharProximoUso) {
      this.falharProximoUso = false;
      throw new Error('falha transitória ao gravar ultimo_uso_em');
    }
    this.usos.push({ credencialId, agora, tenant: tenantDaTx(tx as never) });
  }
}

const cab = (conector: string, chave: string, extras: Record<string, string> = {}) => ({
  authorization: `Bearer ${chave}`,
  [CABECALHOS_API_REST.conectorId]: conector,
  ...extras,
});

async function montar(
  o: {
    pepper?: Buffer | null;
    escoposA?: readonly string[];
    licencas?: Licenca[];
    situacaoA?: TenantAuth['situacao'];
    rotasExtras?: readonly RotaApiRest[];
    logs?: string[];
    banco?: Banco;
  } = {},
) {
  const pepper = o.pepper === undefined ? PEPPER : o.pepper;
  const porta = new PortaRestMemoria(
    new Map([
      [
        'conector-a',
        {
          tenant_id: TENANT_A,
          credencial_id: CRED_A,
          chave_hmac: hmacChaveEntrada(PEPPER, CHAVE_A),
          escopos: o.escoposA ?? ['clientes:ler', 'clientes:escrever', 'pedidos:ler', 'notas-fiscais:ler'],
        },
      ],
      [
        'conector-b',
        {
          tenant_id: TENANT_B,
          credencial_id: CRED_B,
          chave_hmac: hmacChaveEntrada(PEPPER, CHAVE_B),
          escopos: ['clientes:ler'],
        },
      ],
    ]),
  );
  const banco = o.banco ?? new BancoMemoria();
  const idempotencia = new IdempotenciaMemoria();
  const relogio = new RelogioFixo(new Date('2026-12-04T12:00:00.000Z'));
  const execucoes = { criarCliente: 0 };

  const rotasPadrao: RotaApiRest[] = [
    definirRotaApiRest({
      metodo: 'GET',
      caminho: '/clientes',
      recurso: 'clientes',
      acao: 'ler',
      consulta: QueryListaDelta,
      executar: async (c, e) =>
        envelopeListaDeltaRest({
          itens: [
            { id: '0193c9a4-7b2e-7000-8000-1a2b3c4d5e01', updated_at: '2026-12-04T11:00:00.000Z', tenant: tenantDaTx(c.tx), ip: c.ip_origem },
            { id: '0193c9a4-7b2e-7000-8000-1a2b3c4d5e02', updated_at: '2026-12-04T11:05:00.000Z', tenant: tenantDaTx(c.tx), ip: c.ip_origem },
          ],
          limite: e.consulta.limite,
          servidorEm: c.agora,
        }),
    }),
    definirRotaApiRest({
      metodo: 'GET',
      caminho: '/clientes/:id',
      recurso: 'clientes',
      acao: 'ler',
      executar: async (c, e) => {
        const identificador = exigirIdentificadorRest(e.params.id ?? '');
        return envelopeItemRest({ identificador, tenant: tenantDaTx(c.tx), temAuthHeader: 'authorization' in e.cabecalhos });
      },
    }),
    definirRotaApiRest({
      metodo: 'POST',
      caminho: '/clientes',
      recurso: 'clientes',
      acao: 'escrever',
      idempotencia: 'obrigatoria',
      corpo: z.object({ external_id: z.string().min(1), razao_social: z.string().min(1), limite_credito_cents: z.number().int().nonnegative() }),
      executar: async (_c, e) => {
        execucoes.criarCliente += 1;
        const id = `0193c9a4-7b2e-7000-8000-00000000000${execucoes.criarCliente}`;
        return envelopeItemRest(
          { id, external_id: e.corpo.external_id, limite_credito_cents: e.corpo.limite_credito_cents },
          { status: 201, location: `/v1/clientes/${id}` },
        );
      },
    }),
    definirRotaApiRest({
      metodo: 'DELETE',
      caminho: '/clientes/:id',
      recurso: 'clientes',
      acao: 'escrever',
      executar: async (c, e) => {
        const identificador = exigirIdentificadorRest(e.params.id ?? '');
        return envelopeExclusaoLogicaRest(
          {
            id: identificador.tipo === 'uuid' ? identificador.id : '0193c9a4-7b2e-7000-8000-1a2b3c4d5e01',
            external_id: identificador.tipo === 'external_id' ? identificador.externalId : 'CLI-1',
            deleted_at: c.agora,
          },
          e.cabecalhos.prefer,
        );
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
      executar: async () => envelopeItemRest({ nunca: true }),
    }),
  ];

  const repoAuth = new RepositorioAuthMemoria();
  repoAuth.tenants.push(
    { id: TENANT_A, slug: 'empresa-a', razao_social: 'Empresa A Teste', fuso: 'America/Manaus', situacao: o.situacaoA ?? 'ativo' },
    { id: TENANT_B, slug: 'empresa-b', razao_social: 'Empresa B Teste', fuso: 'America/Manaus', situacao: 'ativo' },
  );

  const app = await criarApp({
    versao: '1.0.0',
    auth: { ...CONFIG_AUTH_PADRAO, jwtSegredo: JWT_SEGREDO_DE_TESTE, argon2: ARGON2_RAPIDO },
    cookieSeguro: true,
    banco,
    repoAuth,
    licencas: {
      ler: async () =>
        o.licencas ?? [
          { modulo: 'cadastros', ativo: true, valido_ate: null },
          { modulo: 'pedido', ativo: true, valido_ate: null },
          { modulo: 'faturamento', ativo: true, valido_ate: null },
        ],
    },
    outbox: new OutboxMemoria(),
    auditoria: new AuditoriaMemoria(),
    trabalhos: new FilaDeTrabalhosMemoria(),
    idempotencia,
    relogio,
    modulos: [],
    apiRest: {
      rotas: [...rotasPadrao, ...(o.rotasExtras ?? [])],
      autenticador: new AutenticadorApiRest(banco, porta, pepper),
    },
    logger: o.logs ? { level: 'debug', stream: destinoDeLogs(o.logs) } : false,
  });
  apps.push(app);
  return { app, porta, relogio, execucoes, idempotencia };
}

describe('T-0168 Fase 1D — Middleware da API REST Central (/v1/*)', () => {
  it('RN-INF-15: autentica Bearer + X-Macuxi-Conector-Id com RLS, atualiza ultimo_uso_em com throttle 60s e nunca vaza chave em logs', async () => {
    const logs: string[] = [];
    const { app, porta, relogio } = await montar({ logs });

    const r1 = await app.inject({ method: 'GET', url: '/v1/clientes?limite=1', headers: cab('conector-a', CHAVE_A) });
    expect(r1.statusCode, r1.body).toBe(200);
    const corpo = r1.json();
    expect(corpo.itens).toEqual([
      { id: '0193c9a4-7b2e-7000-8000-1a2b3c4d5e01', updated_at: '2026-12-04T11:00:00.000Z', tenant: TENANT_A, ip: '127.0.0.0/24' },
    ]);
    expect(corpo.tem_mais).toBe(true);
    expect(typeof corpo.proximo_cursor).toBe('string');
    expect(corpo.servidor_em).toBe('2026-12-04T12:00:00.000Z');
    expect(porta.usos).toHaveLength(1);
    expect(porta.usos[0]!.tenant).toBe(TENANT_A);

    // Segunda chamada dentro de 60 s não repete escrita de ultimo_uso_em (throttle leve)
    relogio.avancar(30_000);
    const r2 = await app.inject({ method: 'GET', url: '/v1/clientes?limite=2', headers: cab('conector-a', CHAVE_A) });
    expect(r2.statusCode).toBe(200);
    expect(porta.usos).toHaveLength(1);

    // Após 60 s volta a atualizar ultimo_uso_em
    relogio.avancar(31_000);
    const r3 = await app.inject({ method: 'GET', url: '/v1/clientes?limite=2', headers: cab('conector-a', CHAVE_A) });
    expect(r3.statusCode).toBe(200);
    expect(porta.usos).toHaveLength(2);

    // Chave e HMAC nunca aparecem em logs
    const hmac = hmacChaveEntrada(PEPPER, CHAVE_A);
    for (const linha of logs) {
      expect(linha).not.toContain(CHAVE_A);
      expect(linha).not.toContain(hmac);
    }
  });

  it('RN-INF-15: devolve 401 NAO_AUTENTICADO neutro para chave errada, conector inexistente, cabeçalho ausente e JWT do BKO (inclusive com troca de senha)', async () => {
    const { app } = await montar();
    const jwtNormal = emitirTokenAcesso(
      { usuario_id: CRED_A, tenant_id: TENANT_A, perfil: 'administrador', filial_ids: [] },
      JWT_SEGREDO_DE_TESTE,
      new Date('2026-12-04T12:00:00Z'),
      900,
    ).token;
    const jwtTrocaSenha = emitirTokenAcesso(
      { usuario_id: CRED_A, tenant_id: TENANT_A, perfil: 'administrador', filial_ids: [], deve_trocar_senha: true },
      JWT_SEGREDO_DE_TESTE,
      new Date('2026-12-04T12:00:00Z'),
      900,
    ).token;

    const casos = [
      cab('conector-a', novaChave()),
      cab('conector-a', CHAVE_B),
      cab('conector-inexistente', CHAVE_A),
      { authorization: `Bearer ${CHAVE_A}` },
      cab('conector invalido', CHAVE_A),
      cab('conector-a', 'curta'),
      cab('conector-a', jwtNormal),
      { authorization: `Bearer ${jwtNormal}` },
      { authorization: `Bearer ${jwtTrocaSenha}` },
      {},
    ];
    for (const headers of casos) {
      const r = await app.inject({ method: 'GET', url: '/v1/clientes', headers });
      expect(r.statusCode, JSON.stringify(headers)).toBe(401);
      expect(r.json()).toMatchObject({ codigo: 'NAO_AUTENTICADO', mensagem: 'Credencial da API inválida', request_id: r.headers['x-request-id'] });
    }
  });

  it('RN-INF-15: sem pepper falha fechado (503 INDISPONIVEL) e 20 falhas por IP+conector disparam 429 com Retry-After', async () => {
    const semPepper = await montar({ pepper: null });
    const r503 = await semPepper.app.inject({ method: 'GET', url: '/v1/clientes', headers: cab('conector-a', CHAVE_A) });
    expect(r503.statusCode).toBe(503);
    expect(r503.json()).toMatchObject({ codigo: 'INDISPONIVEL', request_id: r503.headers['x-request-id'] });
    expect(semPepper.porta.buscas).toBe(0);

    const { app, porta } = await montar();
    for (let i = 0; i < LIMITE_FALHAS_API_REST.maximo; i++) {
      const r = await app.inject({ method: 'GET', url: '/v1/clientes', headers: cab('conector-a', novaChave()) });
      expect(r.statusCode).toBe(401);
    }
    const buscasAntes = porta.buscas;
    const bloqueado = await app.inject({ method: 'GET', url: '/v1/clientes', headers: cab('conector-a', CHAVE_A) });
    expect(bloqueado.statusCode).toBe(429);
    expect(bloqueado.headers['retry-after']).toBeDefined();
    expect(bloqueado.json()).toMatchObject({ codigo: 'MUITAS_TENTATIVAS', detalhes: { retry_after_s: expect.any(Number) } });
    expect(porta.buscas).toBe(buscasAntes);

    // Outro conector no mesmo IP continua operando normalmente
    const outro = await app.inject({ method: 'GET', url: '/v1/clientes', headers: cab('conector-b', CHAVE_B) });
    expect(outro.statusCode).toBe(200);
  });

  it('RN-INF-16 e RN-INF-19: aplica ordem estrita EMPRESA_INATIVA -> MODULO_INATIVO -> 405 METODO_NAO_PERMITIDO -> ESCOPO_INSUFICIENTE', async () => {
    // 1. Empresa suspensa vence licença ausente e escopo ausente
    const susp = await montar({ situacaoA: 'suspenso', licencas: [], escoposA: ['clientes:ler'] });
    const rSusp = await susp.app.inject({ method: 'GET', url: '/v1/pedidos', headers: cab('conector-a', CHAVE_A) });
    expect(rSusp.statusCode).toBe(403);
    expect(rSusp.json()).toMatchObject({ codigo: 'EMPRESA_INATIVA' });

    // 2. Licença ausente vence escopo ausente
    const semLic = await montar({ licencas: [{ modulo: 'cadastros', ativo: true, valido_ate: null }], escoposA: ['clientes:ler'] });
    const rLic = await semLic.app.inject({ method: 'GET', url: '/v1/pedidos', headers: cab('conector-a', CHAVE_A) });
    expect(rLic.statusCode).toBe(403);
    expect(rLic.json()).toMatchObject({ codigo: 'MODULO_INATIVO', detalhes: { modulo: 'pedido' } });

    // 3. RN-INF-19: escrita em /v1/notas-fiscais sempre retorna 405 METODO_NAO_PERMITIDO com Allow: GET, HEAD
    const nf = await montar({ escoposA: ['notas-fiscais:ler', 'notas-fiscais:escrever'] });
    const rNf = await nf.app.inject({ method: 'POST', url: '/v1/notas-fiscais', headers: cab('conector-a', CHAVE_A), payload: {} });
    expect(rNf.statusCode).toBe(405);
    expect(rNf.headers.allow).toBe('GET, HEAD');
    expect(rNf.json()).toMatchObject({ codigo: 'METODO_NAO_PERMITIDO', detalhes: { recurso: 'notas-fiscais', acao: 'escrever' } });

    // 4. Escopo insuficiente devolve 403 ESCOPO_INSUFICIENTE com recurso e escopo_requerido, sem vazar demais escopos
    const semEsc = await montar({ escoposA: ['clientes:ler', 'produtos:ler'] });
    const rEsc = await semEsc.app.inject({
      method: 'POST',
      url: '/v1/clientes',
      headers: cab('conector-a', CHAVE_A, { [CABECALHO_IDEMPOTENCIA]: 'idem-escopo-0001' }),
      payload: { external_id: 'CLI-1', razao_social: 'Teste', limite_credito_cents: 10000 },
    });
    expect(rEsc.statusCode).toBe(403);
    expect(rEsc.json()).toMatchObject({
      codigo: 'ESCOPO_INSUFICIENTE',
      detalhes: { recurso: 'clientes', escopo_requerido: 'clientes:escrever' },
      request_id: rEsc.headers['x-request-id'],
    });
    expect(rEsc.body).not.toContain('produtos:ler');
  });

  it('RN-INF-17: Idempotency-Key obrigatória (400), replay 201 com Idempotency-Replayed: true e conflito 409 com corpo distinto', async () => {
    const { app, execucoes } = await montar();
    const corpo1 = { external_id: 'CLI-100', razao_social: 'Autopeças Norte', limite_credito_cents: 250000 };

    // Sem Idempotency-Key -> 400 VALIDACAO
    const semChave = await app.inject({ method: 'POST', url: '/v1/clientes', headers: cab('conector-a', CHAVE_A), payload: corpo1 });
    expect(semChave.statusCode).toBe(400);
    expect(semChave.json()).toMatchObject({ codigo: 'VALIDACAO', campos: { [CABECALHO_IDEMPOTENCIA]: expect.any(String) } });

    // 1ª chamada -> 201 Created + Location
    const primeiro = await app.inject({
      method: 'POST',
      url: '/v1/clientes',
      headers: cab('conector-a', CHAVE_A, { [CABECALHO_IDEMPOTENCIA]: 'rest-idem-00001' }),
      payload: corpo1,
    });
    expect(primeiro.statusCode, primeiro.body).toBe(201);
    expect(primeiro.headers.location).toMatch(/^\/v1\/clientes\//);
    expect(primeiro.headers[CABECALHO_REPETIDA]).toBeUndefined();
    expect(execucoes.criarCliente).toBe(1);

    // 2ª chamada com mesma chave e mesmo corpo -> replay sem reexecutar
    const replay = await app.inject({
      method: 'POST',
      url: '/v1/clientes',
      headers: cab('conector-a', CHAVE_A, { [CABECALHO_IDEMPOTENCIA]: 'rest-idem-00001' }),
      payload: corpo1,
    });
    expect(replay.statusCode).toBe(201);
    expect(replay.headers[CABECALHO_REPETIDA]).toBe('true');
    expect(replay.json()).toEqual(primeiro.json());
    expect(execucoes.criarCliente).toBe(1);

    // 3ª chamada com mesma chave e corpo diferente -> 409 CONFLITO (idempotencia_outro_pedido)
    const conflito = await app.inject({
      method: 'POST',
      url: '/v1/clientes',
      headers: cab('conector-a', CHAVE_A, { [CABECALHO_IDEMPOTENCIA]: 'rest-idem-00001' }),
      payload: { ...corpo1, limite_credito_cents: 999900 },
    });
    expect(conflito.statusCode).toBe(409);
    expect(conflito.json()).toMatchObject({
      codigo: 'CONFLITO',
      detalhes: { codigo: CODIGOS_IDEMPOTENCIA.outroPedido },
    });
  });

  it('RN-INF-18 e RN-INF-24: :id com ext:<external_id> URL-encoded não faz double-decoding e DELETE suporta 200 e 204 (Prefer: return=minimal)', async () => {
    const { app } = await montar();

    // ext:SKU%2F1020 -> Fastify decodifica para ext:SKU/1020; exigirIdentificadorRest usa jaDecodificado=true
    const getExt = await app.inject({
      method: 'GET',
      url: '/v1/clientes/ext:SKU%2F1020%25',
      headers: cab('conector-a', CHAVE_A),
    });
    expect(getExt.statusCode, getExt.body).toBe(200);
    expect(getExt.json()).toEqual({
      identificador: { tipo: 'external_id', externalId: 'SKU/1020%' },
      tenant: TENANT_A,
      temAuthHeader: false,
    });

    // Sem prefixo ext: e sem UUID -> 400 VALIDACAO (sem fallback silencioso)
    const getInvalido = await app.inject({
      method: 'GET',
      url: '/v1/clientes/CLI-001',
      headers: cab('conector-a', CHAVE_A),
    });
    expect(getInvalido.statusCode).toBe(400);
    expect(getInvalido.json()).toMatchObject({ codigo: 'VALIDACAO', campos: { id: expect.any(String) } });

    // DELETE padrão -> 200 { id, external_id, deleted_at }
    const del200 = await app.inject({
      method: 'DELETE',
      url: '/v1/clientes/ext:CLI-001',
      headers: cab('conector-a', CHAVE_A),
    });
    expect(del200.statusCode).toBe(200);
    expect(del200.json()).toEqual({
      id: '0193c9a4-7b2e-7000-8000-1a2b3c4d5e01',
      external_id: 'CLI-001',
      deleted_at: '2026-12-04T12:00:00.000Z',
    });

    // DELETE com Prefer: return=minimal -> 204 No Content
    const del204 = await app.inject({
      method: 'DELETE',
      url: '/v1/clientes/ext:CLI-001',
      headers: cab('conector-a', CHAVE_A, { prefer: 'return=minimal' }),
    });
    expect(del204.statusCode).toBe(204);
  });

  it('ADR 0027 §8: GET /v1/openapi.json é público, retorna OpenAPI 3.1.0 com Cache-Control e ETag e responde 304 em If-None-Match', async () => {
    const { app } = await montar();
    const r = await app.inject({ method: 'GET', url: CAMINHO_OPENAPI_V1 });
    expect(r.statusCode).toBe(200);
    expect(r.headers['cache-control']).toBe(CACHE_CONTROL_OPENAPI_V1);
    expect(r.headers.etag).toMatch(/^"sha256-[0-9a-f]{64}"$/);
    const doc = r.json();
    expect(doc.openapi).toBe('3.1.0');
    expect(doc['x-macuxi-escopos']).toEqual([...ESCOPOS_API_REST_VALIDOS]);
    expect(Object.keys(doc['x-macuxi-recursos']).sort()).toEqual([...RECURSOS_API_REST].sort());

    const r304 = await app.inject({
      method: 'GET',
      url: CAMINHO_OPENAPI_V1,
      headers: { 'if-none-match': String(r.headers.etag) },
    });
    expect(r304.statusCode).toBe(304);
    expect(r304.body).toBe('');
  });

  it('ADR 0027 §1: recusa em boot qualquer rota REST que tente colidir com prefixos reservados do BKO/entrada/portal', async () => {
    await expect(
      montar({
        rotasExtras: [
          definirRotaApiRest({
            metodo: 'GET',
            caminho: '/entrada/lotes',
            modulo: 'cadastros',
            executar: async () => ({ status: 200, corpo: {} }),
          }),
        ],
      }),
    ).rejects.toThrow(/colide com o prefixo reservado/);
  });

  it('RN-INF-16 (fail-closed no boot): recusa rota REST que declare apenas recurso sem acao ou apenas acao sem recurso', async () => {
    await expect(
      montar({
        rotasExtras: [
          definirRotaApiRest({
            metodo: 'GET',
            caminho: '/clientes-sem-acao',
            recurso: 'clientes',
            executar: async () => ({ status: 200, corpo: {} }),
          }),
        ],
      }),
    ).rejects.toThrow(/deve declarar "recurso" e "acao" juntos/);

    await expect(
      montar({
        rotasExtras: [
          definirRotaApiRest({
            metodo: 'GET',
            caminho: '/clientes-sem-recurso',
            modulo: 'cadastros',
            acao: 'ler',
            executar: async () => ({ status: 200, corpo: {} }),
          }),
        ],
      }),
    ).rejects.toThrow(/deve declarar "recurso" e "acao" juntos/);
  });

  it('RN-INF-15 (throttle pós-commit): erros 400/404/409/422, falha em registrarUso ou rollback de commit não ativam throttle de 60 s', async () => {
    const bancoBase = new BancoMemoria();
    let falharProximoCommit = false;
    const bancoComFalhaDeCommit: Banco = {
      ping: () => bancoBase.ping(),
      semTenant: (fn) => bancoBase.semTenant(fn),
      comTenant: async (tenantId, fn) => {
        const res = await bancoBase.comTenant(tenantId, fn);
        if (falharProximoCommit) {
          falharProximoCommit = false;
          throw new Error('rollback simulado no COMMIT');
        }
        return res;
      },
    };

    const { app, porta, relogio } = await montar({
      banco: bancoComFalhaDeCommit,
      rotasExtras: [
        definirRotaApiRest({
          metodo: 'GET',
          caminho: '/clientes-erro/:tipo',
          recurso: 'clientes',
          acao: 'ler',
          executar: async (_c, e) => {
            if (e.params.tipo === '404') throw erros.naoEncontrado('Cliente');
            if (e.params.tipo === '409') throw erros.conflito('Conflito simulado');
            if (e.params.tipo === '422') throw erros.regra('RN-CAD-01', 'Regra violada simulada');
            return envelopeItemRest({ ok: true });
          },
        }),
      ],
    });

    // 400 (validação de :id), 404, 409 e 422 nunca ativam o throttle de 60 s
    expect((await app.inject({ method: 'GET', url: '/v1/clientes/CLI-INVALIDO', headers: cab('conector-a', CHAVE_A) })).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: '/v1/clientes-erro/404', headers: cab('conector-a', CHAVE_A) })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/v1/clientes-erro/409', headers: cab('conector-a', CHAVE_A) })).statusCode).toBe(409);
    expect((await app.inject({ method: 'GET', url: '/v1/clientes-erro/422', headers: cab('conector-a', CHAVE_A) })).statusCode).toBe(422);
    expect(porta.usos).toHaveLength(0);

    // Falha dentro de porta.registrarUso também não pode ativar o throttle
    porta.falharProximoUso = true;
    const rFalhaUso = await app.inject({ method: 'GET', url: '/v1/clientes', headers: cab('conector-a', CHAVE_A) });
    expect(rFalhaUso.statusCode).toBe(500);
    expect(porta.usos).toHaveLength(0);

    // Rollback simulado no COMMIT (depois de registrarUso rodar) não pode ativar o throttle
    falharProximoCommit = true;
    const rFalhaCommit = await app.inject({ method: 'GET', url: '/v1/clientes', headers: cab('conector-a', CHAVE_A) });
    expect(rFalhaCommit.statusCode).toBe(500);
    expect(porta.usos).toHaveLength(1);

    // Logo em seguida (5 s depois, dentro da janela de 60 s) uma requisição válida ainda grava ultimo_uso_em
    relogio.avancar(5_000);
    const rOk1 = await app.inject({ method: 'GET', url: '/v1/clientes', headers: cab('conector-a', CHAVE_A) });
    expect(rOk1.statusCode).toBe(200);
    expect(porta.usos).toHaveLength(2);

    // Somente agora, após o COMMIT bem-sucedido, o throttle de 60 s entra em vigor
    relogio.avancar(10_000);
    const rOk2 = await app.inject({ method: 'GET', url: '/v1/clientes', headers: cab('conector-a', CHAVE_A) });
    expect(rOk2.statusCode).toBe(200);
    expect(porta.usos).toHaveLength(2);
  });

  it('RN-INF-16 / RN-INF-19: exigirEscopoRest libera escopo presente, retorna 405 em ação proibida e 403 em escopo ausente', () => {
    expect(() => exigirEscopoRest({ escopos: ['clientes:ler'] }, 'clientes', 'ler')).not.toThrow();

    try {
      exigirEscopoRest({ escopos: ['notas-fiscais:ler'] }, 'notas-fiscais', 'escrever');
      expect.unreachable('deveria lançar 405');
    } catch (erro) {
      expect(erro).toBeInstanceOf(ErroApi);
      const apiErro = erro as ErroApi;
      expect(apiErro.status).toBe(405);
      expect(apiErro.codigo).toBe('METODO_NAO_PERMITIDO');
      expect(apiErro.detalhes).toEqual({
        recurso: 'notas-fiscais',
        acao: 'escrever',
        allow: 'GET, HEAD',
      });
    }

    try {
      exigirEscopoRest({ escopos: ['pedidos:ler'] }, 'pedidos', 'lote', { rotaDeItem: true });
      expect.unreachable('deveria lançar 405');
    } catch (erro) {
      expect(erro).toBeInstanceOf(ErroApi);
      const apiErro = erro as ErroApi;
      expect(apiErro.status).toBe(405);
      expect(apiErro.codigo).toBe('METODO_NAO_PERMITIDO');
      expect(apiErro.detalhes).toEqual({
        recurso: 'pedidos',
        acao: 'lote',
        allow: 'GET, HEAD, PATCH, DELETE',
      });
    }

    try {
      exigirEscopoRest({ escopos: ['clientes:ler', 'produtos:ler'] }, 'clientes', 'escrever');
      expect.unreachable('deveria lançar 403');
    } catch (erro) {
      expect(erro).toBeInstanceOf(ErroApi);
      const apiErro = erro as ErroApi;
      expect(apiErro.status).toBe(403);
      expect(apiErro.codigo).toBe('ESCOPO_INSUFICIENTE');
      expect(apiErro.detalhes).toEqual({
        recurso: 'clientes',
        escopo_requerido: 'clientes:escrever',
      });
      expect(JSON.stringify(apiErro.detalhes)).not.toContain('produtos:ler');
    }
  });
});
