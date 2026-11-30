/**
 * T-0151 (v0.3.38, ADR 0025 §7), lote 1 do testes: RN-CORE-46, o usuário sem acesso, conferido de fora na API de
 * produção (`appPgDeTeste`, módulos de produção) sobre o PostgreSQL efêmero migrado com a 0097
 * (`plataforma.conta_por_email` só com `acessa_sistema`).
 * - o usuário sem acesso, mesmo com e-mail, não loga: o corpo é o mesmo do e-mail inexistente (credencial inválida);
 * - desligar o acesso apaga a senha e revoga as sessões na mesma gravação, e o login seguinte responde igual;
 * - o banco não aceita "sem acesso" no administrador nem "com acesso" sem senha.
 * As rotas de usuário com "Acessa o sistema" (core) entram no lote 2. Dados fictícios (domínios .invalid).
 * Sem Postgres pula; com MACUXI_PG_EXIGIR=1 falha.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { criarBancoEfemero, criarTenant, PG_DISPONIVEL, type BancoEfemero } from '../../../packages/platform-sdk/src/pg-testes';
import { RepositorioCoreSql } from '../../../modules/core/api/index';
import { appPgDeTeste, EnvioEmailMemoria, inserirAdministradorDeTeste, SENHA_DE_TESTE } from '../../../apps/api/src/apoio-teste';
import { CSRF, novoIp, type AppPortal, type RespostaPortal } from '../../apoio/portal-pg';
import { esperarRecusaUnica } from '../../apoio/portal-pg-expect';

const DOMINIO = 'sem-acesso-t0151.invalid';
const EMAIL_VENDEDOR = `vera.vendedora@${DOMINIO}`;
const EMAIL_SEM_SENHA = `sergio.supervisor@${DOMINIO}`;

describe.skipIf(!PG_DISPONIVEL)('T-0151: RN-CORE-46, usuário sem acesso não loga (API real, ADR 0025 §7)', () => {
  let b: BancoEfemero;
  let app: AppPortal;
  let tenant = '';
  const vendedora = randomUUID();

  const login = (email: string, senha: string): Promise<RespostaPortal> =>
    app.inject({ method: 'POST', url: '/v1/auth/login', remoteAddress: novoIp(), headers: CSRF, payload: { email, senha } });
  const linha = async (id: string) =>
    (
      await b.admin.query<{ acessa_sistema: boolean; senha_hash: string | null; sessoes_vivas: number }>(
        `SELECT u.acessa_sistema, u.senha_hash,
                (SELECT count(*)::int FROM plataforma.sessao s WHERE s.usuario_id = u.id AND s.revogada_em IS NULL) AS sessoes_vivas
           FROM plataforma.usuario u WHERE u.id = $1`,
        [id],
      )
    ).rows[0]!;

  beforeAll(async () => {
    b = await criarBancoEfemero();
    tenant = await criarTenant(b.admin, 'tq0151', ['cadastros']);
    // A vendedora entra com acesso (e-mail e senha) e depois perde o acesso; o administrador garante a trava do último.
    await inserirAdministradorDeTeste(b.admin, tenant, { id: randomUUID(), email: `adm@${DOMINIO}`, nome: 'Adm Ficticio', filialIds: [] });
    await inserirAdministradorDeTeste(b.admin, tenant, { id: vendedora, email: EMAIL_VENDEDOR, nome: 'Vera Ficticia', filialIds: [] });
    await b.admin.query("UPDATE plataforma.usuario SET perfil = 'vendedor' WHERE id = $1", [vendedora]);
    // Supervisor sem acesso com e-mail (RN-CORE-46: e-mail opcional, sem senha).
    await b.admin.query(
      "INSERT INTO plataforma.usuario (id, tenant_id, nome, perfil, acessa_sistema, email) VALUES ($1, $2, 'Sergio Ficticio', 'supervisor', false, $3)",
      [randomUUID(), tenant, EMAIL_SEM_SENHA],
    );
    ({ app } = await appPgDeTeste({ b, modulos: 'producao', esqueci: { envio: new EnvioEmailMemoria(), repoCore: new RepositorioCoreSql() } }));
  }, 180_000);
  afterAll(async () => {
    await app?.close();
    await b?.remover();
  });

  it('RN-CORE-46: o usuário sem acesso com e-mail não loga, com o mesmo corpo do e-mail inexistente', async () => {
    const semAcesso = await login(EMAIL_SEM_SENHA, SENHA_DE_TESTE);
    esperarRecusaUnica(semAcesso);
    const ninguem = await login(`ninguem@${DOMINIO}`, SENHA_DE_TESTE);
    expect(semAcesso.body).toBe(ninguem.body);
  });

  it('RN-CORE-46: desligar o acesso apaga a senha e revoga as sessões na mesma gravação; o login seguinte é credencial inválida', async () => {
    const antes = await login(EMAIL_VENDEDOR, SENHA_DE_TESTE);
    expect(antes.statusCode, antes.body).toBe(200);
    expect(await linha(vendedora)).toMatchObject({ acessa_sistema: true, senha_hash: expect.any(String), sessoes_vivas: 1 });

    await b.admin.query('UPDATE plataforma.usuario SET acessa_sistema = false WHERE id = $1', [vendedora]);
    expect(await linha(vendedora)).toEqual({ acessa_sistema: false, senha_hash: null, sessoes_vivas: 0 });

    const depois = await login(EMAIL_VENDEDOR, SENHA_DE_TESTE);
    esperarRecusaUnica(depois);
    expect(depois.body).toBe((await login(`ninguem@${DOMINIO}`, SENHA_DE_TESTE)).body);
  });

  it('RN-CORE-46: o banco recusa "sem acesso" no administrador e "com acesso" sem senha (23514)', async () => {
    const codigo = async (sql: string, params: unknown[]) => {
      try {
        await b.admin.query(sql, params);
        return null;
      } catch (e) {
        return `${(e as { code?: string }).code} ${(e as { constraint?: string }).constraint}`;
      }
    };
    expect(
      await codigo("INSERT INTO plataforma.usuario (id, tenant_id, nome, perfil, acessa_sistema) VALUES ($1, $2, 'Adm Sem Acesso', 'administrador', false)", [randomUUID(), tenant]),
    ).toBe('23514 usuario_sem_acesso_perfil_ck');
    expect(
      await codigo("INSERT INTO plataforma.usuario (id, tenant_id, nome, perfil, acessa_sistema, email) VALUES ($1, $2, 'Vendedor Sem Senha', 'vendedor', true, $3)", [randomUUID(), tenant, `outro@${DOMINIO}`]),
    ).toBe('23514 usuario_acesso_ck');
  });
});
