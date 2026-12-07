/**
 * Fase ERP-1A no PostgreSQL migrado (papéis `macuxierp_app` com RLS e `macuxierp_config`):
 * prova ponta a ponta que `POST /v1/plataforma/auth/token-empresa` emite JWT efêmero (`sup: true`)
 * que funciona em `/v1/auth/eu` e `/v1/<modulo>/*` com 100% de RLS, respeita revogação/logout e
 * mantém o isolamento da ADR 0012 intacto.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import {
  CABECALHO_CSRF_CONFIG,
  CAMINHO_EMPRESA_ATIVA_PLATAFORMA,
  CAMINHO_TOKEN_EMPRESA_PLATAFORMA,
  COOKIE_CONFIG,
  PREFIXO_PLATAFORMA,
  SESSAO_TOQUE_MS,
  relogioDoSistema,
  type Relogio,
} from '@macuxierp/platform-sdk';
import { criarBancoEfemero, criarTenant, PG_DISPONIVEL, type BancoEfemero } from '@macuxierp/platform-sdk/pg-testes';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appPgDeTeste, ARGON2_RAPIDO, inserirFilialDeTeste, SENHA_DE_TESTE } from './apoio-teste';
import { gerarHashSenha } from './auth/senha';

const CSRF = { [CABECALHO_CSRF_CONFIG]: '1' };
const FOTO_VALIDA = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

describe.skipIf(!PG_DISPONIVEL)('Token efêmero de contexto de empresa (Fase ERP-1A, PostgreSQL + RLS)', () => {
  let b: BancoEfemero;
  let app: FastifyInstance;
  let tenantA: string;
  let tenantB: string;
  let tenantEncerrado: string;
  const filialA = randomUUID();
  const filialB = randomUUID();
  let saMasterId: string;
  let saAnalistaId: string;
  let deslocamentoMs = 0;
  const relogio: Relogio = { agora: () => new Date(relogioDoSistema.agora().getTime() + deslocamentoMs) };

  const emailMaster = 'master-erp1a@exemplo.invalid';
  const emailAnalista = 'analista-erp1a@exemplo.invalid';
  const emailTroca = 'troca-erp1a@exemplo.invalid';
  const emailTotp = 'totp-erp1a@exemplo.invalid';

  beforeAll(async () => {
    b = await criarBancoEfemero();
    tenantA = await criarTenant(b.admin, 'am1101', ['cadastros']);
    tenantB = await criarTenant(b.admin, 'am1102', ['cadastros', 'pedido']);
    tenantEncerrado = await criarTenant(b.admin, 'am1103', ['cadastros']);
    await b.admin.query("UPDATE plataforma.tenant SET situacao = 'encerrado' WHERE id = $1", [tenantEncerrado]);

    await inserirFilialDeTeste(b.admin, tenantA, { id: filialA, cnpj: '11222333000181', nome: 'Matriz Empresa A' });
    await inserirFilialDeTeste(b.admin, tenantB, { id: filialB, cnpj: '11444777000161', nome: 'Matriz Empresa B' });

    const hash = await gerarHashSenha(SENHA_DE_TESTE, ARGON2_RAPIDO);
    const m = await b.admin.query<{ id: string }>(
      `INSERT INTO plataforma.superadmin (email, nome, senha_hash, perfil, deve_trocar_senha, ativo, foto_data_url)
       VALUES ($1, 'Master ERP1A', $2, 'superadmin', false, true, $3) RETURNING id`,
      [emailMaster, hash, FOTO_VALIDA],
    );
    saMasterId = m.rows[0]!.id;

    const a = await b.admin.query<{ id: string }>(
      `INSERT INTO plataforma.superadmin (email, nome, senha_hash, perfil, deve_trocar_senha, ativo)
       VALUES ($1, 'Analista ERP1A', $2, 'consulta_equipe', false, true) RETURNING id`,
      [emailAnalista, hash],
    );
    saAnalistaId = a.rows[0]!.id;

    await b.admin.query(
      `INSERT INTO plataforma.superadmin (email, nome, senha_hash, perfil, deve_trocar_senha, ativo)
       VALUES ($1, 'Troca Pendente', $2, 'superadmin', true, true)`,
      [emailTroca, hash],
    );

    await b.admin.query(
      `INSERT INTO plataforma.superadmin (email, nome, senha_hash, perfil, deve_trocar_senha, ativo, totp_segredo_cifrado, totp_ativado_em)
       VALUES ($1, 'Totp Pendente', $2, 'superadmin', false, true, $3, now())`,
      [emailTotp, hash, randomBytes(48)],
    );

    ({ app } = await appPgDeTeste({ b, relogio }));
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await b?.remover();
  });

  const entrarPlataforma = async (email: string) => {
    const r = await app.inject({
      method: 'POST',
      url: `${PREFIXO_PLATAFORMA}/auth/entrar`,
      headers: CSRF,
      payload: { email, senha: SENHA_DE_TESTE },
    });
    expect(r.statusCode).toBe(200);
    return r.cookies.find((c) => c.name === COOKIE_CONFIG)!.value;
  };

  it('exige COOKIE_CONFIG + CSRF, bloqueia troca de senha/2FA pendentes e rejeita tenant inexistente ou encerrado', async () => {
    expect((await app.inject({ method: 'POST', url: CAMINHO_TOKEN_EMPRESA_PLATAFORMA, payload: { empresa_id: tenantA } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: CAMINHO_TOKEN_EMPRESA_PLATAFORMA, headers: CSRF, payload: { empresa_id: tenantA } })).statusCode).toBe(401);

    const cookieTroca = await entrarPlataforma(emailTroca);
    const rTroca = await app.inject({
      method: 'POST',
      url: CAMINHO_TOKEN_EMPRESA_PLATAFORMA,
      headers: CSRF,
      cookies: { [COOKIE_CONFIG]: cookieTroca },
      payload: { empresa_id: tenantA },
    });
    expect(rTroca.statusCode).toBe(403);
    expect(rTroca.json().codigo).toBe('TROCAR_SENHA');

    const cookieTotp = await entrarPlataforma(emailTotp);
    const rTotp = await app.inject({
      method: 'POST',
      url: CAMINHO_TOKEN_EMPRESA_PLATAFORMA,
      headers: CSRF,
      cookies: { [COOKIE_CONFIG]: cookieTotp },
      payload: { empresa_id: tenantA },
    });
    expect(rTotp.statusCode).toBe(401);

    const cookieMaster = await entrarPlataforma(emailMaster);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: CAMINHO_TOKEN_EMPRESA_PLATAFORMA,
          headers: CSRF,
          cookies: { [COOKIE_CONFIG]: cookieMaster },
          payload: { empresa_id: randomUUID() },
        })
      ).statusCode,
    ).toBe(404);

    const rEnc = await app.inject({
      method: 'POST',
      url: CAMINHO_TOKEN_EMPRESA_PLATAFORMA,
      headers: CSRF,
      cookies: { [COOKIE_CONFIG]: cookieMaster },
      payload: { empresa_id: tenantEncerrado },
    });
    expect(rEnc.statusCode).toBe(403);
    expect(rEnc.json().codigo).toBe('EMPRESA_ENCERRADA');
  });

  it('JWT sup: true funciona em /v1/auth/eu e em rotas de módulo com 100% de RLS (nunca vaza outro tenant)', async () => {
    const cookieMaster = await entrarPlataforma(emailMaster);

    // Define tenantB como empresa ativa na caixinha lateral e pede token sem empresa_id no corpo
    const def = await app.inject({
      method: 'PUT',
      url: `${PREFIXO_PLATAFORMA}${CAMINHO_EMPRESA_ATIVA_PLATAFORMA}`,
      headers: CSRF,
      cookies: { [COOKIE_CONFIG]: cookieMaster },
      payload: { empresa_id: tenantB },
    });
    expect(def.statusCode).toBe(200);

    const tokB = await app.inject({
      method: 'POST',
      url: CAMINHO_TOKEN_EMPRESA_PLATAFORMA,
      headers: CSRF,
      cookies: { [COOKIE_CONFIG]: cookieMaster },
      payload: {},
    });
    expect(tokB.statusCode).toBe(200);
    expect(tokB.headers['cache-control']).toBe('no-store');
    expect(tokB.json()).toEqual({
      token_acesso: expect.any(String),
      expira_em_segundos: 900,
      empresa_id: tenantB,
      perfil: 'administrador',
    });
    const jwtB = tokB.json<{ token_acesso: string }>().token_acesso;

    // /v1/auth/eu devolve dados do superadmin + acesso_config: true + filiais e licenças SOMENTE de tenantB
    const euB = await app.inject({ url: '/v1/auth/eu', headers: { authorization: `Bearer ${jwtB}` } });
    expect(euB.statusCode).toBe(200);
    expect(euB.json()).toEqual({
      usuario: {
        id: saMasterId,
        nome: 'Master ERP1A',
        perfil: 'administrador',
        email: emailMaster,
        foto_data_url: FOTO_VALIDA,
        deve_trocar_senha: false,
      },
      empresa: { id: tenantB, slug: 'am1102', razao_social: 'Empresa am1102', fuso: 'America/Manaus' },
      filiais: [{ id: filialB, nome: 'Matriz Empresa B', cnpj: '11444777000161' }],
      modulos: [expect.objectContaining({ id: 'core' }), expect.objectContaining({ id: 'cadastros' }), expect.objectContaining({ id: 'pedido' })],
      avisos_a1: [],
      acesso_config: true,
    });

    // Rotas de módulo sob RLS (papel macuxierp_app): enxerga SOMENTE filialB (nunca filialA)
    const filiaisB = await app.inject({ url: '/v1/cadastros/filiais', headers: { authorization: `Bearer ${jwtB}` } });
    expect(filiaisB.statusCode).toBe(200);
    expect(filiaisB.json().itens.map((f: { id: string }) => f.id)).toEqual([filialB]);

    // Troca para tenantA explicitamente e confirma isolamento total no sentido inverso
    const tokA = await app.inject({
      method: 'POST',
      url: CAMINHO_TOKEN_EMPRESA_PLATAFORMA,
      headers: CSRF,
      cookies: { [COOKIE_CONFIG]: cookieMaster },
      payload: { empresa_id: tenantA },
    });
    expect(tokA.statusCode).toBe(200);
    const jwtA = tokA.json<{ token_acesso: string }>().token_acesso;

    const filiaisA = await app.inject({ url: '/v1/cadastros/filiais', headers: { authorization: `Bearer ${jwtA}` } });
    expect(filiaisA.statusCode).toBe(200);
    expect(filiaisA.json().itens.map((f: { id: string }) => f.id)).toEqual([filialA]);

    const licencasA = await app.inject({ url: '/v1/core/licencas', headers: { authorization: `Bearer ${jwtA}` } });
    expect(licencasA.statusCode).toBe(200);
    expect(licencasA.json()).toEqual({ itens: [{ modulo: 'cadastros', ativo: true, valido_ate: null }], proximo_cursor: null });

    // ADR 0012 intacto: cookie macuxierp_config sozinho continua recusado em /v1/auth/eu e em /v1/cadastros/*
    expect((await app.inject({ url: '/v1/auth/eu', cookies: { [COOKIE_CONFIG]: cookieMaster } })).statusCode).toBe(401);
    expect((await app.inject({ url: '/v1/cadastros/filiais', cookies: { [COOKIE_CONFIG]: cookieMaster } })).statusCode).toBe(401);
  });

  it('perfil consulta_equipe recebe perfil leitura; logout e revogação no banco invalidam JWT sup: true', async () => {
    const cookieAnalista = await entrarPlataforma(emailAnalista);
    const tok = await app.inject({
      method: 'POST',
      url: CAMINHO_TOKEN_EMPRESA_PLATAFORMA,
      headers: CSRF,
      cookies: { [COOKIE_CONFIG]: cookieAnalista },
      payload: { empresa_id: tenantA },
    });
    expect(tok.statusCode).toBe(200);
    expect(tok.json()).toMatchObject({ empresa_id: tenantA, perfil: 'leitura' });
    const jwt = tok.json<{ token_acesso: string }>().token_acesso;

    // /v1/auth/eu e leitura de módulo funcionam; escrita em módulo dá 403 (perfil leitura)
    const eu = await app.inject({ url: '/v1/auth/eu', headers: { authorization: `Bearer ${jwt}` } });
    expect(eu.statusCode).toBe(200);
    expect(eu.json().usuario).toMatchObject({ id: saAnalistaId, nome: 'Analista ERP1A', perfil: 'leitura', email: emailAnalista, deve_trocar_senha: false });
    expect(eu.json().acesso_config).toBe(true);

    expect((await app.inject({ url: '/v1/cadastros/filiais', headers: { authorization: `Bearer ${jwt}` } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: '/v1/cadastros/filiais', headers: { authorization: `Bearer ${jwt}` }, payload: {} })).statusCode).toBe(403);

    // Logout da plataforma revoga imediatamente o JWT sup: true (sem esperar 30 s do cache)
    const sair = await app.inject({
      method: 'POST',
      url: `${PREFIXO_PLATAFORMA}/auth/sair`,
      headers: CSRF,
      cookies: { [COOKIE_CONFIG]: cookieAnalista },
    });
    expect(sair.statusCode).toBe(204);
    expect((await app.inject({ url: '/v1/auth/eu', headers: { authorization: `Bearer ${jwt}` } })).statusCode).toBe(401);
    expect((await app.inject({ url: '/v1/cadastros/filiais', headers: { authorization: `Bearer ${jwt}` } })).statusCode).toBe(401);

    // Revogação direta no banco (ex.: outra réplica) recusa assim que passa a janela de 30 s
    const cookieNovo = await entrarPlataforma(emailAnalista);
    const tok2 = await app.inject({
      method: 'POST',
      url: CAMINHO_TOKEN_EMPRESA_PLATAFORMA,
      headers: CSRF,
      cookies: { [COOKIE_CONFIG]: cookieNovo },
      payload: { empresa_id: tenantA },
    });
    const jwt2 = tok2.json<{ token_acesso: string }>().token_acesso;
    expect((await app.inject({ url: '/v1/cadastros/filiais', headers: { authorization: `Bearer ${jwt2}` } })).statusCode).toBe(200);

    await b.admin.query('UPDATE plataforma.sessao_superadmin SET revogada_em = now() WHERE superadmin_id = $1 AND revogada_em IS NULL', [saAnalistaId]);
    deslocamentoMs = SESSAO_TOQUE_MS + 1_000;
    try {
      expect((await app.inject({ url: '/v1/cadastros/filiais', headers: { authorization: `Bearer ${jwt2}` } })).statusCode).toBe(401);
    } finally {
      deslocamentoMs = 0;
    }
  });
});
