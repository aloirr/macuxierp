/**
 * Menu "Acesso" do `/config` (v0.3.33, T-0140): `GET /v1/plataforma/equipe` com as dependências de produção sobre o
 * PostgreSQL migrado com a 0158 (`plataforma.equipe_listar_completo()`, banco-dados). Superadmins criados pelo admin do banco de
 * teste; dados fictícios. Sem Postgres pula; com MACUXI_PG_EXIGIR=1 falha.
 */
import { CABECALHO_CSRF_CONFIG, COOKIE_CONFIG, EquipeMacuxi, PERMISSOES_SUPERADMIN } from '@macuxierp/platform-sdk';
import { criarBancoEfemero, PG_DISPONIVEL, type BancoEfemero } from '@macuxierp/platform-sdk/pg-testes';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ARGON2_RAPIDO, appPgDeTeste, destinoDeLogs } from './apoio-teste';
import { gerarHashSenha } from './auth/senha';

const SENHA_SA = 'senha-do-superadmin-de-teste';
const EMAIL_SA = 'sa-equipe@exemplo.invalid';
const EMAIL_INATIVO = 'sa-equipe-inativo@exemplo.invalid';
const EMAIL_TROCA = 'sa-equipe-troca@exemplo.invalid';

describe.skipIf(!PG_DISPONIVEL)('v0.3.33 (T-0140): GET /v1/plataforma/equipe no PostgreSQL (0158)', () => {
  let b: BancoEfemero;
  let app: FastifyInstance;
  const logs: string[] = [];

  async function inserir(email: string, nome: string, o: { ativo?: boolean; trocar?: boolean } = {}): Promise<string> {
    const r = await b.admin.query<{ id: string }>(
      `INSERT INTO plataforma.superadmin (email, nome, senha_hash, deve_trocar_senha, ativo) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [email, nome, await gerarHashSenha(SENHA_SA, ARGON2_RAPIDO), o.trocar ?? false, o.ativo ?? true],
    );
    return r.rows[0]!.id;
  }

  async function entrar(email: string): Promise<string> {
    const r = await app.inject({ method: 'POST', url: '/v1/plataforma/auth/entrar', headers: { [CABECALHO_CSRF_CONFIG]: '1' }, payload: { email, senha: SENHA_SA } });
    expect(r.statusCode, r.body).toBe(200);
    return r.cookies.find((c) => c.name === COOKIE_CONFIG)!.value;
  }

  beforeAll(async () => {
    b = await criarBancoEfemero();
    ({ app } = await appPgDeTeste({ b, modulos: 'producao', logger: { level: 'info', stream: destinoDeLogs(logs) } }));
  }, 120_000);
  afterAll(async () => {
    await app?.close();
    await b?.remover();
  });

  it('lista a equipe por nome no contrato EquipeMacuxi, com no-store, sem hash; troca pendente é 403; o log não tem e-mail', async () => {
    const sa = await inserir(EMAIL_SA, 'Ana Operação');
    const inativo = await inserir(EMAIL_INATIVO, 'Bruno Antigo', { ativo: false });
    const troca = await inserir(EMAIL_TROCA, 'Carla Nova', { trocar: true });
    const cfg = await entrar(EMAIL_SA);

    expect((await app.inject({ url: '/v1/plataforma/equipe' })).statusCode).toBe(401);
    const r = await app.inject({ url: '/v1/plataforma/equipe', cookies: { [COOKIE_CONFIG]: cfg } });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(EquipeMacuxi.parse(r.json())).toEqual(r.json());
    const usuarios = r.json<EquipeMacuxi>().usuarios;
    expect(usuarios.map((u) => [u.id, u.email, u.situacao])).toEqual([
      [sa, EMAIL_SA, 'ativo'],
      [inativo, EMAIL_INATIVO, 'inativo'],
      [troca, EMAIL_TROCA, 'troca_de_senha'],
    ]);
    expect(usuarios[0]!.ultimo_acesso_em === null || !Number.isNaN(Date.parse(usuarios[0]!.ultimo_acesso_em))).toBe(true);
    expect(usuarios[1]!.ultimo_acesso_em).toBeNull();
    for (const u of usuarios) expect(Object.keys(u).sort()).toEqual(['data_nascimento', 'email', 'email_recuperacao', 'id', 'nome', 'perfil', 'permanente', 'situacao', 'ultimo_acesso_em']);
    for (const proibido of ['senha_hash', 'senha_temporaria', 'totp', 'mfa', 'segredo', '$argon2']) expect(r.body).not.toContain(proibido);

    const eu = await app.inject({ url: '/v1/plataforma/auth/eu', cookies: { [COOKIE_CONFIG]: cfg } });
    expect(eu.json().permissoes).toEqual([...PERMISSOES_SUPERADMIN]);

    const cfgTroca = await entrar(EMAIL_TROCA);
    const bloqueada = await app.inject({ url: '/v1/plataforma/equipe', cookies: { [COOKIE_CONFIG]: cfgTroca } });
    expect(bloqueada.statusCode).toBe(403);
    expect(bloqueada.json().codigo).toBe('TROCAR_SENHA');

    // Revisão da v0.3.33: e-mail antigo que o banco aceita (0033: só '%_@_%') e o EmailUsuario não (sem ponto) sai
    // omitido só naquela linha; a lista segue 200 com os outros e-mails.
    const antigo = await inserir('sa-antigo@sem-ponto', 'Davi Antigo');
    const comAntigo = await app.inject({ url: '/v1/plataforma/equipe', cookies: { [COOKIE_CONFIG]: cfg } });
    expect(comAntigo.statusCode, comAntigo.body).toBe(200);
    const linhas = comAntigo.json<EquipeMacuxi>().usuarios;
    expect(linhas.find((u) => u.id === antigo)).toEqual({ id: antigo, nome: 'Davi Antigo', situacao: 'ativo', perfil: 'superadmin', data_nascimento: null, email_recuperacao: null, permanente: false, ultimo_acesso_em: null });
    expect(linhas.find((u) => u.id === sa)?.email).toBe(EMAIL_SA);

    const tudo = logs.join('\n');
    for (const proibido of [EMAIL_SA, EMAIL_INATIVO, EMAIL_TROCA, 'sa-antigo@sem-ponto']) expect(tudo).not.toContain(proibido);
  });
});
