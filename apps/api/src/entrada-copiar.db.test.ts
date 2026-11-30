/**
 * "Copiar chave" da `/entrada/v1` no portal `/config` (T-0143, ADR 0024, RN-CORE-42, migração 0095) contra o PostgreSQL
 * migrado, com as dependências de produção (`appPgDeTeste`): gera → copia com a senha → autentica com a chave copiada
 * (critério 8); a senha errada (400; a ordem e o limite estão em confirmar-senha.test.ts); o `:id` em maiúsculas; o
 * cifrado com a subchave da finalidade; trocar e revogar anulam a cópia (pelo HTTP);
 * chave sem cópia = 422 `RN-CORE-42`; sem chave mestra = 503. A chave e a senha nunca vão a log nem a auditoria.
 * Pepper e chave mestra gerados a cada execução (nenhum segredo fixo). Dados fictícios. Sem Postgres pula; com
 * MACUXI_PG_EXIGIR=1 falha.
 */
import { randomBytes } from 'node:crypto';
import {
  CABECALHO_CONECTOR_ID_ENTRADA,
  CABECALHO_CSRF_CONFIG,
  CAMINHOS_ENTRADA_PLATAFORMA as C,
  ChaveIntegracaoCopiada,
  COOKIE_CONFIG,
  CredencialEntradaCriada,
  decifrarCampo,
  derivarSubchave,
  FINALIDADE_COPIA_ENTRADA,
  MENSAGEM_SENHA_NAO_CONFERE,
  MENSAGEM_TROQUE_PARA_COPIAR,
  PREFIXO_ENTRADA,
  PREFIXO_PLATAFORMA,
  RN_COPIAR_CHAVE,
} from '@macuxierp/platform-sdk';
import { criarBancoEfemero, criarTenant, PG_DISPONIVEL, type BancoEfemero } from '@macuxierp/platform-sdk/pg-testes';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ARGON2_RAPIDO, appPgDeTeste, destinoDeLogs } from './apoio-teste';
import { gerarHashSenha } from './auth/senha';

const SENHA = 'senha-do-superadmin-de-teste';
const CSRF = { [CABECALHO_CSRF_CONFIG]: '1' };
const PEPPER = randomBytes(32);
const MESTRA = randomBytes(32);

const url = (caminho: string, id: string) => `${PREFIXO_PLATAFORMA}${caminho.replace(':id', id)}`;

describe.skipIf(!PG_DISPONIVEL)('copiar a chave da /entrada/v1 pelo /config (T-0143, ADR 0024, RN-CORE-42)', () => {
  let b: BancoEfemero;
  let app: FastifyInstance;
  let semMestra: FastifyInstance;
  let A: string;
  const logs: string[] = [];
  let seq = 0;

  /** Superadmin novo por cenário: o limite de confirmação é por superadmin e por processo. */
  async function entrar(a: FastifyInstance = app): Promise<{ id: string; token: string }> {
    seq += 1;
    const email = `sa-copiar-${seq}@exemplo.invalid`;
    const r = await b.admin.query<{ id: string }>(
      "INSERT INTO plataforma.superadmin (email, nome, senha_hash, deve_trocar_senha, ativo, perfil) VALUES ($1, $2, $3, false, true, 'superadmin') RETURNING id",
      [email, `Equipe ${seq}`, await gerarHashSenha(SENHA, ARGON2_RAPIDO)],
    );
    const login = await a.inject({ method: 'POST', url: '/v1/plataforma/auth/entrar', remoteAddress: `10.9.1.${seq}`, headers: CSRF, payload: { email, senha: SENHA } });
    expect(login.statusCode, login.body).toBe(200);
    return { id: r.rows[0]!.id, token: login.cookies.find((x) => x.name === COOKIE_CONFIG)!.value };
  }
  const portal = (a: FastifyInstance, token: string | null, method: 'POST' | 'DELETE', u: string, payload?: Record<string, unknown>) =>
    a.inject({ method, url: u, headers: CSRF, ...(token ? { cookies: { [COOKIE_CONFIG]: token } } : {}), ...(payload ? { payload } : {}) });
  const criarChave = async (a: FastifyInstance, token: string, conector: string) => {
    const r = await portal(a, token, 'POST', url(C.credencial, A), { conector_id: conector });
    expect(r.statusCode, r.body).toBe(201);
    return CredencialEntradaCriada.parse(r.json());
  };
  const copiar = (a: FastifyInstance, token: string | null, conector: string, senha?: unknown) =>
    portal(a, token, 'POST', url(C.copiar, A), { conector_id: conector, ...(senha === undefined ? {} : { senha }) });
  const cursor = (conector: string, chave: string) =>
    app.inject({ method: 'GET', url: `${PREFIXO_ENTRADA}/cursores/vendedor`, headers: { authorization: `Bearer ${chave}`, [CABECALHO_CONECTOR_ID_ENTRADA]: conector } });
  const linhas = async (conector: string) =>
    (
      await b.admin.query<{ cifrado: Buffer | null; versao: number }>(
        'SELECT chave_cifrada AS cifrado, chave_mestra_versao AS versao FROM cadastros.entrada_credencial WHERE tenant_id = $1 AND conector_id = $2 ORDER BY created_at',
        [A, conector],
      )
    ).rows;
  const auditoriasCopia = async () =>
    (await b.admin.query<{ l: string }>("SELECT to_jsonb(a)::text AS l FROM plataforma.auditoria a WHERE acao = 'cadastros.entrada.credencial.copiar'")).rows.map((x) => x.l);

  beforeAll(async () => {
    b = await criarBancoEfemero();
    A = await criarTenant(b.admin, 'entrada-copiar-a', ['core', 'cadastros']);
    const logger = { level: 'debug', stream: destinoDeLogs(logs) };
    ({ app } = await appPgDeTeste({ b, modulos: 'producao', pepperEntrada: PEPPER, chaveIntegracao: MESTRA, logger }));
    ({ app: semMestra } = await appPgDeTeste({ b, modulos: 'producao', pepperEntrada: PEPPER, chaveIntegracao: null, logger }));
  }, 120_000);
  afterAll(async () => {
    await app?.close();
    await semMestra?.close();
    await b?.remover();
  });

  it('critério 8: gera → copia com a senha (no-store, auditada sem o valor) → autentica com a chave copiada', async () => {
    const { id, token } = await entrar();
    const cred = await criarChave(app, token, 'erp-copiar-ponta');

    // o cifrado é da subchave da finalidade (AAD = tenant): abre com ela e não abre com a chave mestra crua
    const [linha] = await linhas('erp-copiar-ponta');
    expect(linha!.versao).toBe(1);
    expect(decifrarCampo({ chave: derivarSubchave(MESTRA, FINALIDADE_COPIA_ENTRADA), tenantId: A, cifrado: linha!.cifrado! }).toString('utf8')).toBe(cred.chave);
    expect(() => decifrarCampo({ chave: MESTRA, tenantId: A, cifrado: linha!.cifrado! })).toThrow();

    const r = await copiar(app, token, 'erp-copiar-ponta', SENHA);
    expect(r.statusCode, r.body).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(ChaveIntegracaoCopiada.parse(r.json())).toEqual({ chave: cred.chave });
    const autenticado = await cursor('erp-copiar-ponta', r.json<{ chave: string }>().chave);
    expect(autenticado.statusCode, autenticado.body).toBe(200);

    const auditoria = await auditoriasCopia();
    expect(auditoria).toHaveLength(1);
    expect(JSON.parse(auditoria[0]!)).toMatchObject({ superadmin_id: id, tenant_id: A });
    for (const l of [...logs, ...auditoria]) {
      expect(l).not.toContain(cred.chave);
      expect(l).not.toContain(SENHA);
    }
    expect(auditoria[0]).not.toContain(cred.prefixo);
  });

  it('senha errada na rota real: 400 VALIDACAO em campos.senha, sem a chave e sem a senha no log (a ordem e o limite estão em confirmar-senha.test.ts)', async () => {
    const { token } = await entrar();
    await criarChave(app, token, 'erp-copiar-senha');
    const r = await copiar(app, token, 'erp-copiar-senha', 'senha-errada-de-teste');
    expect([r.statusCode, r.json().codigo, r.json().campos]).toEqual([400, 'VALIDACAO', { senha: MENSAGEM_SENHA_NAO_CONFERE }]);
    for (const l of logs) expect(l).not.toContain('senha-errada-de-teste');
  });

  it('o :id da rota em maiúsculas: cria e copia nos dois formatos (AAD com o tenant em minúsculas)', async () => {
    const { token } = await entrar();
    const r = await portal(app, token, 'POST', url(C.credencial, A.toUpperCase()), { conector_id: 'erp-copiar-maiusculas' });
    expect(r.statusCode, r.body).toBe(201);
    const { chave } = CredencialEntradaCriada.parse(r.json());
    const [linha] = await linhas('erp-copiar-maiusculas');
    expect(decifrarCampo({ chave: derivarSubchave(MESTRA, FINALIDADE_COPIA_ENTRADA), tenantId: A.toLowerCase(), cifrado: linha!.cifrado! }).toString('utf8')).toBe(chave);
    for (const id of [A.toLowerCase(), A.toUpperCase()]) {
      const c = await portal(app, token, 'POST', url(C.copiar, id), { conector_id: 'erp-copiar-maiusculas', senha: SENHA });
      expect([c.statusCode, c.json().chave], c.body).toEqual([200, chave]);
    }
  });

  it('trocar: a cópia devolve a nova; revogar: sem a ativa = 404', async () => {
    const { token } = await entrar();
    const velha = await criarChave(app, token, 'erp-copiar-troca');
    const nova = await criarChave(app, token, 'erp-copiar-troca');
    const r = await copiar(app, token, 'erp-copiar-troca', SENHA);
    expect([r.statusCode, r.json().chave]).toEqual([200, nova.chave]);
    expect(r.json().chave).not.toBe(velha.chave);

    expect((await portal(app, token, 'DELETE', `${url(C.credencial, A)}?conector_id=erp-copiar-troca`)).statusCode).toBe(200);
    expect((await copiar(app, token, 'erp-copiar-troca', SENHA)).statusCode).toBe(404);
  });

  it('chave criada sem a chave mestra: 422 RN-CORE-42 sem auditoria; o servidor sem a chave mestra responde 503 ao copiar', async () => {
    const { token } = await entrar(semMestra);
    await criarChave(semMestra, token, 'erp-copiar-sem-copia');
    expect((await linhas('erp-copiar-sem-copia'))[0]!.cifrado).toBeNull();
    const antes = (await auditoriasCopia()).length;

    // a sessão vale nas duas instâncias (mesmo banco e mesmo segredo de sessão do teste)
    const r = await copiar(app, token, 'erp-copiar-sem-copia', SENHA);
    expect([r.statusCode, r.json()]).toEqual([422, { codigo: RN_COPIAR_CHAVE, mensagem: MENSAGEM_TROQUE_PARA_COPIAR }]);
    expect((await auditoriasCopia()).length).toBe(antes);

    const sem = await copiar(semMestra, token, 'erp-copiar-sem-copia', SENHA);
    expect([sem.statusCode, sem.json().codigo]).toEqual([503, 'INDISPONIVEL']);
    expect((await auditoriasCopia()).length).toBe(antes);
  });
});
