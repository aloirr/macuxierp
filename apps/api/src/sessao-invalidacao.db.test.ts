/**
 * Regressão 2A-03 (PG16 real, papel macuxierp_app + macuxierp_config):
 * - POST /v1/auth/sair apenas com Authorization: Bearer <jwt> (sem cookie refresh) revoga a família no banco
 *   e limpa imediatamente o cache de 30s (ConferenciaInatividade) → 0ms depois, /v1/auth/eu, rotas de negócio
 *   e /v1/auth/refresh retornam 401;
 * - POST /v1/auth/sair com cookie refresh limpa imediatamente o cache de 30s → 0ms depois, o Bearer JWT retorna 401;
 * - Suspensão de empresa pela Plataforma (PUT /v1/plataforma/empresas/:id/situacao) limpa imediatamente o cache 30s
 *   → 0ms depois, /v1/auth/eu, rotas de negócio e /v1/auth/refresh retornam 401;
 * - Inativação de usuário pela Plataforma (POST /v1/plataforma/empresas/:id/usuarios/:usuario/inativar) limpa
 *   imediatamente o cache 30s → 0ms depois, o Bearer JWT retorna 401;
 * - GET /v1/auth/eu rejeita empresa suspensa mesmo sem `sid` no JWT (defesa em profundidade).
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { RepositorioCoreSql } from '@macuxierp/core/api';
import { CABECALHO_CSRF_CONFIG, COOKIE_CONFIG, relogioDoSistema } from '@macuxierp/platform-sdk';
import { criarBancoEfemero, criarTenant, PG_DISPONIVEL, type BancoEfemero } from '@macuxierp/platform-sdk/pg-testes';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { COOKIE_REFRESH } from './app';
import { ARGON2_RAPIDO, EnvioEmailMemoria, JWT_SEGREDO_DE_TESTE, SENHA_DE_TESTE, appPgDeTeste, inserirAdministradorDeTeste } from './apoio-teste';
import { emitirTokenAcesso } from './auth/jwt';
import { gerarHashSenha } from './auth/senha';

const SENHA_SA = 'SenhaMaster!2A03';
const EMAIL_SA = 'sa-2a03@exemplo.invalid';
const CSRF = { [CABECALHO_CSRF_CONFIG]: '1' };
const SEGREDO_BFF = randomBytes(32).toString('hex');

describe.skipIf(!PG_DISPONIVEL)('2A-03: invalidação imediata de cache 30s, logout sem cookie e tenant.situacao em /v1/auth/eu', () => {
  let b: BancoEfemero;
  let app: FastifyInstance;
  let tenantAlfa: string;
  let tenantBeta: string;
  const adminAlfa = randomUUID();
  const operAlfa = randomUUID();
  const adminBeta = randomUUID();
  let cookieSa = '';

  const emailAdminAlfa = 'adm-alfa-2a03@exemplo.invalid';
  const emailOperAlfa = 'oper-alfa-2a03@exemplo.invalid';
  const emailAdminBeta = 'adm-beta-2a03@exemplo.invalid';

  async function loginBko(email: string): Promise<{ token: string; refresh: string }> {
    const r = await app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email, senha: SENHA_DE_TESTE } });
    expect(r.statusCode).toBe(200);
    const refresh = r.cookies.find((c) => c.name === COOKIE_REFRESH)?.value;
    if (!refresh) throw new Error('login BKO sem cookie de refresh');
    return { token: r.json<{ token_acesso: string }>().token_acesso, refresh };
  }

  beforeAll(async () => {
    b = await criarBancoEfemero();
    tenantAlfa = await criarTenant(b.admin, 'am2a01', ['cadastros']);
    tenantBeta = await criarTenant(b.admin, 'am2a02', ['cadastros']);
    await b.admin.query(
      `INSERT INTO plataforma.superadmin (email, nome, senha_hash, deve_trocar_senha, ativo) VALUES ($1, 'Superadmin 2A03', $2, false, true)`,
      [EMAIL_SA, await gerarHashSenha(SENHA_SA, ARGON2_RAPIDO)],
    );
    await inserirAdministradorDeTeste(b.admin, tenantAlfa, { id: adminAlfa, email: emailAdminAlfa, nome: 'Admin Alfa', filialIds: [] });
    await b.admin.query(
      `INSERT INTO plataforma.usuario (id, tenant_id, nome, email, senha_hash, perfil, filial_ids, ativo)
       VALUES ($1, $2, 'Operador Alfa', $3, $4, 'gerente', '{}'::uuid[], true)`,
      [operAlfa, tenantAlfa, emailOperAlfa, await gerarHashSenha(SENHA_DE_TESTE, ARGON2_RAPIDO)],
    );
    await inserirAdministradorDeTeste(b.admin, tenantBeta, { id: adminBeta, email: emailAdminBeta, nome: 'Admin Beta', filialIds: [] });

    ({ app } = await appPgDeTeste({
      b,
      esqueci: { envio: new EnvioEmailMemoria(), repoCore: new RepositorioCoreSql() },
      modulos: 'producao',
      segredoBff: SEGREDO_BFF,
    }));

    const saLogin = await app.inject({
      method: 'POST',
      url: '/v1/plataforma/auth/entrar',
      headers: CSRF,
      payload: { email: EMAIL_SA, senha: SENHA_SA },
    });
    expect(saLogin.statusCode).toBe(200);
    cookieSa = saLogin.cookies.find((c) => c.name === COOKIE_CONFIG)!.value;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await b?.remover();
  });

  it('POST /v1/auth/sair apenas com Bearer JWT (sem cookie) revoga sessão no banco e invalida cache de 30s em 0ms', async () => {
    const { token, refresh } = await loginBko(emailAdminAlfa);

    // Popula o cache de 30s (ConferenciaInatividade) com chamadas reais antes do logout
    expect((await app.inject({ method: 'GET', url: '/v1/auth/eu', headers: { authorization: `Bearer ${token}` } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/v1/core/licencas', headers: { authorization: `Bearer ${token}` } })).statusCode).toBe(200);

    // Logout enviando APENAS Bearer JWT, SEM cookie refresh
    const sair = await app.inject({ method: 'POST', url: '/v1/auth/sair', headers: { authorization: `Bearer ${token}` } });
    expect(sair.statusCode).toBe(204);

    // 0ms depois (sem esperar 30s do cache!): JWT já cai em /eu e rota de negócio, e refresh também cai
    expect((await app.inject({ method: 'GET', url: '/v1/auth/eu', headers: { authorization: `Bearer ${token}` } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/v1/core/licencas', headers: { authorization: `Bearer ${token}` } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/v1/auth/refresh', cookies: { [COOKIE_REFRESH]: refresh } })).statusCode).toBe(401);

    // Confirma no PG16 que nenhuma sessão aberta restou para o usuário
    const { rows } = await b.admin.query('SELECT count(*)::int AS abertas FROM plataforma.sessao WHERE usuario_id = $1 AND revogada_em IS NULL', [adminAlfa]);
    expect(rows).toEqual([{ abertas: 0 }]);
  });

  it('POST /v1/auth/sair com cookie refresh invalida cache de 30s em 0ms (JWT bloqueado imediatamente)', async () => {
    const { token, refresh } = await loginBko(emailAdminAlfa);

    // Popula o cache de 30s
    expect((await app.inject({ method: 'GET', url: '/v1/core/licencas', headers: { authorization: `Bearer ${token}` } })).statusCode).toBe(200);

    // Logout enviando apenas o cookie refresh
    const sair = await app.inject({ method: 'POST', url: '/v1/auth/sair', cookies: { [COOKIE_REFRESH]: refresh } });
    expect(sair.statusCode).toBe(204);

    // 0ms depois: JWT existente já recebe 401 sem aguardar os 30s do cache
    expect((await app.inject({ method: 'GET', url: '/v1/auth/eu', headers: { authorization: `Bearer ${token}` } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/v1/core/licencas', headers: { authorization: `Bearer ${token}` } })).statusCode).toBe(401);
  });

  it('inativar usuário via Plataforma (/v1/plataforma/empresas/:id/usuarios/:usuario/inativar) invalida cache de 30s em 0ms', async () => {
    const { token, refresh } = await loginBko(emailOperAlfa);

    // Popula o cache de 30s
    expect((await app.inject({ method: 'GET', url: '/v1/auth/eu', headers: { authorization: `Bearer ${token}` } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/v1/cadastros/filiais', headers: { authorization: `Bearer ${token}` } })).statusCode).toBe(200);

    const inativar = await app.inject({
      method: 'POST',
      url: `/v1/plataforma/empresas/${tenantAlfa}/usuarios/${operAlfa}/inativar`,
      cookies: { [COOKIE_CONFIG]: cookieSa },
      headers: CSRF,
    });
    expect(inativar.statusCode).toBe(200);

    // 0ms depois: JWT existente e refresh já falham com 401
    expect((await app.inject({ method: 'GET', url: '/v1/auth/eu', headers: { authorization: `Bearer ${token}` } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/v1/cadastros/filiais', headers: { authorization: `Bearer ${token}` } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/v1/auth/refresh', cookies: { [COOKIE_REFRESH]: refresh } })).statusCode).toBe(401);
  });

  it('suspender empresa via Plataforma invalida cache de 30s em 0ms e GET /v1/auth/eu rejeita tenant suspenso mesmo sem sid', async () => {
    const { token, refresh } = await loginBko(emailAdminBeta);

    // Popula o cache de 30s
    expect((await app.inject({ method: 'GET', url: '/v1/auth/eu', headers: { authorization: `Bearer ${token}` } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/v1/core/licencas', headers: { authorization: `Bearer ${token}` } })).statusCode).toBe(200);

    // Suspende a empresa Beta pela Plataforma
    const suspender = await app.inject({
      method: 'PUT',
      url: `/v1/plataforma/empresas/${tenantBeta}/situacao`,
      cookies: { [COOKIE_CONFIG]: cookieSa },
      headers: CSRF,
      payload: { situacao: 'suspenso', motivo: 'suspensao teste regressao 2A-03' },
    });
    expect(suspender.statusCode).toBe(200);

    // 0ms depois: /v1/auth/eu, rota de negócio e refresh retornam 401 imediatamente
    expect((await app.inject({ method: 'GET', url: '/v1/auth/eu', headers: { authorization: `Bearer ${token}` } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/v1/core/licencas', headers: { authorization: `Bearer ${token}` } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/v1/auth/refresh', cookies: { [COOKIE_REFRESH]: refresh } })).statusCode).toBe(401);

    // Defesa em profundidade: mesmo um JWT legado sem `sid` (que pula ConferenciaInatividade) é rejeitado em GET /v1/auth/eu
    const jwtSemSid = emitirTokenAcesso(
      { usuario_id: adminBeta, tenant_id: tenantBeta, perfil: 'administrador', filial_ids: [] },
      JWT_SEGREDO_DE_TESTE,
      relogioDoSistema.agora(),
      900,
    ).token;
    expect((await app.inject({ method: 'GET', url: '/v1/auth/eu', headers: { authorization: `Bearer ${jwtSemSid}` } })).statusCode).toBe(401);
  });

  it('2A-07: novo login acima do teto (3) revoga FIFO a sessão mais antiga e invalida cache de 30s em 0ms', async () => {
    const s1 = await loginBko(emailAdminAlfa);
    expect((await app.inject({ method: 'GET', url: '/v1/core/licencas', headers: { authorization: `Bearer ${s1.token}` } })).statusCode).toBe(200);
    const s2 = await loginBko(emailAdminAlfa);
    const s3 = await loginBko(emailAdminAlfa);
    // Ainda com 3 sessões: s1 continua ativa
    expect((await app.inject({ method: 'GET', url: '/v1/auth/eu', headers: { authorization: `Bearer ${s1.token}` } })).statusCode).toBe(200);

    // 4º login revoga FIFO a 1ª (s1) e limpa o cache de 30s em 0ms
    const s4 = await loginBko(emailAdminAlfa);
    expect((await app.inject({ method: 'GET', url: '/v1/auth/eu', headers: { authorization: `Bearer ${s1.token}` } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/v1/core/licencas', headers: { authorization: `Bearer ${s1.token}` } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/v1/auth/refresh', cookies: { [COOKIE_REFRESH]: s1.refresh } })).statusCode).toBe(401);

    // s2, s3 e s4 continuam válidas (e renovar s2 não derruba s3/s4)
    for (const s of [s2, s3, s4]) {
      expect((await app.inject({ method: 'GET', url: '/v1/auth/eu', headers: { authorization: `Bearer ${s.token}` } })).statusCode).toBe(200);
    }
    const r2 = await app.inject({ method: 'POST', url: '/v1/auth/refresh', cookies: { [COOKIE_REFRESH]: s2.refresh } });
    expect(r2.statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/v1/auth/eu', headers: { authorization: `Bearer ${s3.token}` } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/v1/auth/eu', headers: { authorization: `Bearer ${s4.token}` } })).statusCode).toBe(200);

    const { rows } = await b.admin.query<{ abertas: number }>(
      'SELECT count(DISTINCT familia)::int AS abertas FROM plataforma.sessao WHERE usuario_id = $1 AND revogada_em IS NULL',
      [adminAlfa],
    );
    expect(rows).toEqual([{ abertas: 3 }]);
  });
});
