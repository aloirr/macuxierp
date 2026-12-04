/**
 * v0.3.46 Lote 1: empresa ativa na caixinha lateral do superadmin (`GET /v1/plataforma/auth/eu`,
 * `PUT /v1/plataforma/auth/empresa-ativa`) e leitura da entrada (`GET /v1/plataforma/empresas/:id/entrada`)
 * com `ultimo_sinal_em`, `ultimo_lote_em` e `lotes[].conector_id`.
 */
import { createHash } from 'node:crypto';
import cookie from '@fastify/cookie';
import {
  CABECALHO_CSRF_CONFIG,
  CAMINHO_EMPRESA_ATIVA_PLATAFORMA,
  COOKIE_CONFIG,
  MATRIZ_PADRAO_PLATAFORMA,
  PREFIXO_PLATAFORMA,
  type BancoPlataformaComLogin,
  type Transacao,
} from '@macuxierp/platform-sdk';
import { RelogioFixo } from '@macuxierp/platform-sdk/testes';
import Fastify from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { ARGON2_RAPIDO, JWT_SEGREDO_DE_TESTE } from '../apoio-teste';
import { CONFIG_AUTH_PADRAO } from '../auth/servico';
import { criarPluginPlataformaEntrada } from '../entrada/portal';
import { erroDaPlataforma } from './erros';
import { montarPlataforma } from './rotas';

const E1 = '11111111-1111-4111-8111-111111111111';
const E2 = '22222222-2222-4222-8222-222222222222';
const SA = '5a000000-0000-4000-8000-000000001181';
const SESSAO = '90000000-0000-4000-8000-000000000001';
const TOKEN = 'a'.repeat(43);
const HASH_TOKEN = createHash('sha256').update(TOKEN).digest('hex');

const EMPRESAS = [
  { id: E1, slug: 'am1181', nome: 'Águia Autopeças Ltda', codigo: 'AM1181', situacao: 'ativo' as const },
  { id: E2, slug: 'am1182', nome: 'Beta Distribuidora Ltda', codigo: 'AM1182', situacao: 'ativo' as const },
];

function montarApi(o: { deveTrocar?: boolean; semContexto?: boolean } = {}) {
  let ultima = E1;
  const relogio = new RelogioFixo(new Date('2026-12-03T18:00:00Z'));
  const tx: Transacao = {
    consultar: async <L,>(sql: string, p: readonly unknown[] = []): Promise<L[]> => {
      const f = /(?:plataforma|cadastros)\.(\w+)\(/.exec(sql)?.[1] ?? sql;
      switch (f) {
        case 'superadmin_sessao_por_token':
          return p[0] === HASH_TOKEN
            ? ([
                {
                  sessao_id: SESSAO,
                  superadmin_id: SA,
                  nome: 'Admin Master',
                  deve_trocar_senha: o.deveTrocar ?? false,
                  expira_em: new Date('2026-12-04T02:00:00Z'),
                  perfil: 'superadmin',
                  permissoes: MATRIZ_PADRAO_PLATAFORMA.superadmin,
                },
              ] as L[])
            : [];
        case 'superadmin_email_da_sessao':
          return [{ email: 'master@macuxi.teste' }] as L[];
        case 'superadmin_contexto_empresas':
          if (o.semContexto) throw Object.assign(new Error('função inexistente'), { code: '42883' });
          return [{ r: { empresa_ativa: EMPRESAS.find((e) => e.id === ultima) ?? EMPRESAS[0]!, empresas: EMPRESAS } }] as L[];
        case 'superadmin_empresa_ativa_definir': {
          const alvo = EMPRESAS.find((e) => e.id === p[0]);
          if (!alvo) throw Object.assign(new Error('empresa não encontrada'), { code: 'P0002' });
          ultima = alvo.id;
          return [{ r: { empresa_ativa: alvo, empresas: EMPRESAS } }] as L[];
        }
        case 'portal_entrada_ler':
          return [
            {
              r: {
                credenciais: [
                  {
                    conector_id: 'erp-1',
                    prefixo: 'mxe_1234',
                    nome: 'ERP Matriz',
                    criada_em: '2026-12-01T10:00:00.000Z',
                    revogada_em: null,
                    ultimo_uso_em: null,
                    ultimo_sinal_em: '2026-12-02T11:01:00.000Z',
                    ultimo_lote_em: '2026-12-02T11:01:00.000Z',
                  },
                ],
                ultimo_sinal: { conector_id: 'erp-1', em: '2026-12-02T11:01:00.000Z', versao_conector: '1.0.0' },
                lotes: [
                  {
                    lote_id: E1,
                    conector_id: 'erp-1',
                    entidade: 'produto',
                    modo: 'delta',
                    status: 'concluido',
                    recebidos: 10,
                    com_erro: 0,
                    recebido_em: '2026-12-02T11:01:00.000Z',
                    concluido_em: '2026-12-02T11:01:00.000Z',
                  },
                ],
              },
            },
          ] as L[];
        default:
          throw new Error(`função inesperada: ${f}`);
      }
    },
  };
  const banco: BancoPlataformaComLogin = {
    antesDaSessao: (fn) => fn(tx),
    comPlataforma: (_s, fn) => fn(tx),
  };
  const app = Fastify();
  app.register(cookie);
  app.setErrorHandler((err, _req, reply) => {
    const trad = erroDaPlataforma(err) as { status?: number; codigo?: string; message?: string };
    return reply.status(trad.status ?? 500).send({ codigo: trad.codigo ?? 'ERRO', mensagem: trad.message ?? 'Erro' });
  });
  montarPlataforma(
    app,
    { banco, plugins: [criarPluginPlataformaEntrada({ pepper: Buffer.alloc(32, 1) })], segredoBff: null },
    { auth: { ...CONFIG_AUTH_PADRAO, jwtSegredo: JWT_SEGREDO_DE_TESTE, argon2: ARGON2_RAPIDO }, relogio, cookieSeguro: true, esqueci: { envio: null, limites: {} as never } },
  );
  return app;
}

const apps: ReturnType<typeof montarApi>[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((a) => a.close()));
});

describe('API Plataforma: empresa ativa lateral e leitura por conector na entrada', () => {
  it('GET /auth/eu devolve empresa_ativa e lista empresas; se função ainda não existir, omite sem falhar', async () => {
    const app = montarApi();
    apps.push(app);
    const r = await app.inject({ method: 'GET', url: `${PREFIXO_PLATAFORMA}/auth/eu`, headers: { cookie: `${COOKIE_CONFIG}=${TOKEN}` } });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ empresa_ativa: EMPRESAS[0], empresas: EMPRESAS });

    const appAntigo = montarApi({ semContexto: true });
    apps.push(appAntigo);
    const r2 = await appAntigo.inject({ method: 'GET', url: `${PREFIXO_PLATAFORMA}/auth/eu`, headers: { cookie: `${COOKIE_CONFIG}=${TOKEN}` } });
    expect(r2.statusCode).toBe(200);
    expect(r2.json().empresa_ativa).toBeUndefined();
  });

  it('PUT /auth/empresa-ativa exige CSRF, sessão e troca de senha feita; atualiza empresa_ativa e devolve 404 para inexistente', async () => {
    const app = montarApi();
    apps.push(app);
    const url = `${PREFIXO_PLATAFORMA}${CAMINHO_EMPRESA_ATIVA_PLATAFORMA}`;
    expect((await app.inject({ method: 'PUT', url, payload: { empresa_id: E2 } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'PUT', url, headers: { [CABECALHO_CSRF_CONFIG]: '1' }, payload: { empresa_id: E2 } })).statusCode).toBe(401);

    const ok = await app.inject({
      method: 'PUT',
      url,
      headers: { cookie: `${COOKIE_CONFIG}=${TOKEN}`, [CABECALHO_CSRF_CONFIG]: '1' },
      payload: { empresa_id: E2 },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.headers['cache-control']).toBe('no-store');
    expect(ok.json()).toEqual({ empresa_ativa: EMPRESAS[1], empresas: EMPRESAS });

    const nao = await app.inject({
      method: 'PUT',
      url,
      headers: { cookie: `${COOKIE_CONFIG}=${TOKEN}`, [CABECALHO_CSRF_CONFIG]: '1' },
      payload: { empresa_id: '33333333-3333-4333-8333-333333333333' },
    });
    expect(nao.statusCode).toBe(404);

    const appTroca = montarApi({ deveTrocar: true });
    apps.push(appTroca);
    const bloq = await appTroca.inject({
      method: 'PUT',
      url,
      headers: { cookie: `${COOKIE_CONFIG}=${TOKEN}`, [CABECALHO_CSRF_CONFIG]: '1' },
      payload: { empresa_id: E2 },
    });
    expect(bloq.statusCode).toBe(403);
  });

  it('GET /empresas/:id/entrada repassa ultimo_sinal_em, ultimo_lote_em e conector_id dos lotes', async () => {
    const app = montarApi();
    apps.push(app);
    const r = await app.inject({ method: 'GET', url: `${PREFIXO_PLATAFORMA}/empresas/${E1}/entrada`, headers: { cookie: `${COOKIE_CONFIG}=${TOKEN}` } });
    expect(r.statusCode).toBe(200);
    const body = r.json();
    expect(body.credenciais[0]).toMatchObject({
      conector_id: 'erp-1',
      ultimo_sinal_em: '2026-12-02T11:01:00.000Z',
      ultimo_lote_em: '2026-12-02T11:01:00.000Z',
    });
    expect(body.lotes[0]).toMatchObject({ conector_id: 'erp-1' });
  });
});
