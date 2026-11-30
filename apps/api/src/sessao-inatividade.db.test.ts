/**
 * RN-CORE-41 (ADR 0023, T-0141) no PostgreSQL migrado (0094), com os adaptadores de produção no papel `macuxierp_app`
 * (RLS valendo) e o portal no `macuxierp_config`: a `sessao_tocar` real no pedido do BKO, no refresh, na situação e no
 * "Continuar", e a `superadmin_sessao_situacao` no /config. O tempo anda pelas colunas (`now() - interval`).
 * O ponto central: a revogação feita pela função persiste depois do 401 (o commit sai antes da resposta).
 */
import { randomUUID } from 'node:crypto';
import { CABECALHO_CSRF_CONFIG, CABECALHO_SEGUNDO_PLANO, CAMINHOS_SESSAO, CODIGO_SESSAO_EXPIRADA, COOKIE_CONFIG } from '@macuxierp/platform-sdk';
import { criarBancoEfemero, criarTenant, PG_DISPONIVEL, type BancoEfemero } from '@macuxierp/platform-sdk/pg-testes';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { COOKIE_REFRESH } from './app';
import { appPgDeTeste, ARGON2_RAPIDO, inserirAdministradorDeTeste, SENHA_DE_TESTE } from './apoio-teste';
import { gerarHashSenha } from './auth/senha';

const EMAIL = 'adm@loja-inatividade.teste';
const EMAIL_SA = 'sa-inatividade@exemplo.invalid';

describe.skipIf(!PG_DISPONIVEL)('RN-CORE-41: sessão por inatividade no PostgreSQL (0094)', () => {
  let b: BancoEfemero;
  let app: FastifyInstance;
  const usuario = randomUUID();

  beforeAll(async () => {
    b = await criarBancoEfemero();
    const tenant = await criarTenant(b.admin, 'am0141', ['cadastros']);
    await inserirAdministradorDeTeste(b.admin, tenant, { id: usuario, email: EMAIL, nome: 'Administradora', filialIds: [] });
    await b.admin.query(`INSERT INTO plataforma.superadmin (email, nome, senha_hash, deve_trocar_senha, ativo) VALUES ($1, 'Equipe', $2, false, true)`, [
      EMAIL_SA,
      await gerarHashSenha(SENHA_DE_TESTE, ARGON2_RAPIDO),
    ]);
    ({ app } = await appPgDeTeste({ b }));
  }, 180_000);
  afterAll(async () => {
    await app?.close();
    await b?.remover();
  });
  beforeEach(async () => {
    await b.admin.query('UPDATE plataforma.sessao SET revogada_em = now() WHERE usuario_id = $1 AND revogada_em IS NULL', [usuario]);
  });

  const entrar = async () => {
    const r = await app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email: EMAIL, senha: SENHA_DE_TESTE } });
    expect(r.statusCode).toBe(200);
    const refresh = r.cookies.find((c) => c.name === COOKIE_REFRESH)!.value;
    const [l] = (await b.admin.query<{ familia: string }>('SELECT familia FROM plataforma.sessao WHERE usuario_id = $1 AND revogada_em IS NULL', [usuario])).rows;
    return { token: r.json<{ token_acesso: string }>().token_acesso, refresh, familia: l!.familia };
  };
  /** Anda o relógio da família: o último uso e o início ficam `uso` e `inicio` atrás do `now()`. */
  const recuar = (familia: string, uso: string, inicio = uso) =>
    b.admin.query(`UPDATE plataforma.sessao SET ultimo_uso_em = now() - $2::interval, iniciada_em = now() - $3::interval WHERE familia = $1`, [familia, uso, inicio]);
  const linha = async (familia: string) =>
    (await b.admin.query<{ vivas: number; uso_recente: boolean }>(
      `SELECT count(*) FILTER (WHERE revogada_em IS NULL)::int AS vivas, bool_or(ultimo_uso_em > now() - interval '1 minute') AS uso_recente
         FROM plataforma.sessao WHERE familia = $1`,
      [familia],
    )).rows[0]!;
  const eu = (token: string, cabecalhos: Record<string, string> = {}) => app.inject({ url: '/v1/auth/eu', headers: { authorization: `Bearer ${token}`, ...cabecalhos } });
  const renovar = (refresh: string) => app.inject({ method: 'POST', url: '/v1/auth/refresh', cookies: { [COOKIE_REFRESH]: refresh } });

  it('BKO: 59 min sem uso segue e o pedido conta como uso', async () => {
    const s = await entrar();
    await recuar(s.familia, '59 minutes');
    expect((await eu(s.token)).statusCode).toBe(200);
    expect(await linha(s.familia)).toEqual({ vivas: 1, uso_recente: true });
  });

  it('BKO: 61 min sem uso = 401 SESSAO_EXPIRADA (inatividade) e a família fica revogada no banco depois do 401', async () => {
    const s = await entrar();
    await recuar(s.familia, '61 minutes');
    const r = await eu(s.token);
    expect(r.statusCode).toBe(401);
    expect(r.json()).toMatchObject({ codigo: CODIGO_SESSAO_EXPIRADA, detalhes: { motivo: 'inatividade' } });
    expect((await linha(s.familia)).vivas).toBe(0);
  });

  it('BKO: 12 h desde o login, mesmo em uso = 401 (limite), revogação gravada', async () => {
    const s = await entrar();
    await recuar(s.familia, '1 minute', '12 hours');
    const r = await eu(s.token);
    expect(r.json()).toMatchObject({ codigo: CODIGO_SESSAO_EXPIRADA, detalhes: { motivo: 'limite' } });
    expect((await linha(s.familia)).vivas).toBe(0);
  });

  it('BKO: GET em segundo plano não conta uso', async () => {
    const s = await entrar();
    await recuar(s.familia, '50 minutes');
    expect((await eu(s.token, { [CABECALHO_SEGUNDO_PLANO]: '1' })).statusCode).toBe(200);
    expect((await linha(s.familia)).uso_recente).toBe(false);
  });

  it('refresh: não conta uso, copia o início e o último uso para a linha nova; aos 61 min = 401 e a família revogada', async () => {
    const s = await entrar();
    await recuar(s.familia, '59 minutes', '2 hours');
    const r = await renovar(s.refresh);
    expect(r.statusCode).toBe(200);
    const nova = await b.admin.query<{ ocioso: boolean; antiga: boolean }>(
      `SELECT ultimo_uso_em < now() - interval '58 minutes' AS ocioso, iniciada_em < now() - interval '119 minutes' AS antiga
         FROM plataforma.sessao WHERE familia = $1 AND revogada_em IS NULL`,
      [s.familia],
    );
    expect(nova.rows).toEqual([{ ocioso: true, antiga: true }]);
    await recuar(s.familia, '61 minutes', '2 hours');
    const r2 = await renovar(r.cookies.find((c) => c.name === COOKIE_REFRESH)!.value);
    expect(r2.statusCode).toBe(401);
    expect(r2.json()).toMatchObject({ codigo: CODIGO_SESSAO_EXPIRADA, detalhes: { motivo: 'inatividade' } });
    expect((await linha(s.familia)).vivas).toBe(0);
  });

  it('situação não conta uso; "Continuar" renova; expirada = 401 e revogada', async () => {
    const s = await entrar();
    await recuar(s.familia, '58 minutes');
    const sit = await app.inject({ url: CAMINHOS_SESSAO.bko.situacao, cookies: { [COOKIE_REFRESH]: s.refresh } });
    expect(sit.statusCode).toBe(200);
    expect((await linha(s.familia)).uso_recente).toBe(false);
    const cont = await app.inject({ method: 'POST', url: CAMINHOS_SESSAO.bko.continuar, cookies: { [COOKIE_REFRESH]: s.refresh } });
    expect(cont.statusCode).toBe(200);
    expect((await linha(s.familia)).uso_recente).toBe(true);
    await recuar(s.familia, '61 minutes');
    const fim = await app.inject({ url: CAMINHOS_SESSAO.bko.situacao, cookies: { [COOKIE_REFRESH]: s.refresh } });
    expect(fim.json()).toMatchObject({ codigo: CODIGO_SESSAO_EXPIRADA, detalhes: { motivo: 'inatividade' } });
    expect((await linha(s.familia)).vivas).toBe(0);
  });

  it('/config: situação sem tocar o uso; 61 min = 401 SESSAO_EXPIRADA; 8 h = limite; "Continuar" renova', async () => {
    const login = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      headers: { [CABECALHO_CSRF_CONFIG]: '1', 'cf-connecting-ip': '10.41.0.1' },
      payload: { email: EMAIL_SA, senha: SENHA_DE_TESTE },
    });
    expect(login.statusCode).toBe(200);
    const token = login.cookies.find((c) => c.name === COOKIE_CONFIG)!.value;
    const cookies = { [COOKIE_CONFIG]: token };
    const ajustar = (sql: string) => b.admin.query(`UPDATE plataforma.sessao_superadmin SET ${sql} WHERE revogada_em IS NULL`);
    const usoRecente = async () => (await b.admin.query<{ r: boolean }>(`SELECT bool_or(ultimo_uso_em > now() - interval '1 minute') AS r FROM plataforma.sessao_superadmin WHERE revogada_em IS NULL`)).rows[0]!.r;

    await ajustar(`ultimo_uso_em = now() - interval '59 minutes'`);
    expect((await app.inject({ url: CAMINHOS_SESSAO.config.situacao, cookies })).statusCode).toBe(200);
    expect(await usoRecente()).toBe(false);
    const cont = await app.inject({ method: 'POST', url: CAMINHOS_SESSAO.config.continuar, headers: { [CABECALHO_CSRF_CONFIG]: '1' }, cookies });
    expect(cont.statusCode).toBe(200);
    expect(await usoRecente()).toBe(true);

    await ajustar(`ultimo_uso_em = now() - interval '61 minutes'`);
    const ociosa = await app.inject({ url: CAMINHOS_SESSAO.config.situacao, cookies });
    expect(ociosa.statusCode).toBe(401);
    expect(ociosa.json()).toMatchObject({ codigo: CODIGO_SESSAO_EXPIRADA, detalhes: { motivo: 'inatividade' } });
    // as outras rotas do portal seguem com o 401 de sempre
    expect((await app.inject({ url: '/v1/plataforma/auth/eu', cookies })).statusCode).toBe(401);

    await ajustar(`ultimo_uso_em = now(), expira_em = now() - interval '1 second'`);
    expect((await app.inject({ url: CAMINHOS_SESSAO.config.situacao, cookies })).json()).toMatchObject({ codigo: CODIGO_SESSAO_EXPIRADA, detalhes: { motivo: 'limite' } });
  });
});
