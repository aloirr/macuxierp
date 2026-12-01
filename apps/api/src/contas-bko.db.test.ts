/**
 * T-0165: as portas do core ligadas na API de produção (`montarDependenciasProducao`) contra o PostgreSQL: a senha
 * temporária do BKO sai por e-mail depois do COMMIT (RN-CORE-57 e 58) e a troca de e-mail com a senha errada de quem
 * edita é 400 sem e-mail nenhum (RN-CORE-56). Antes da T-0165 (portas sem ligar) as duas respondiam 503.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { criarBancoEfemero, criarTenant, PG_DISPONIVEL, type BancoEfemero } from '@macuxierp/platform-sdk/pg-testes';
import { RepositorioCoreSql } from '@macuxierp/core/api';
import { appPgDeTeste, destinoDeLogs, EnvioEmailMemoria, inserirAdministradorDeTeste, SENHA_DE_TESTE } from './apoio-teste';

describe.skipIf(!PG_DISPONIVEL)('T-0165: portas das contas do BKO na API de produção (PostgreSQL)', () => {
  let b: BancoEfemero;
  let app: FastifyInstance;
  let tenant = '';
  let token = '';
  const ator = randomUUID();
  const alvo = randomUUID();
  const envio = new EnvioEmailMemoria();
  const logs: string[] = [];

  beforeAll(async () => {
    b = await criarBancoEfemero();
    const r = await appPgDeTeste({ b, modulos: 'producao', chaveIntegracao: randomBytes(32), esqueci: { envio, repoCore: new RepositorioCoreSql() }, logger: { level: 'debug', stream: destinoDeLogs(logs) } });
    app = r.app;
    tenant = await criarTenant(b.admin, 'contas-bko', r.modulos.map((m) => m.manifesto.id));
    await inserirAdministradorDeTeste(b.admin, tenant, { id: ator, email: 'ator-contas-bko@exemplo.com', nome: 'Ator Fictício', filialIds: [] });
    await inserirAdministradorDeTeste(b.admin, tenant, { id: alvo, email: 'alvo-contas-bko@exemplo.com', nome: 'Alvo Fictício', filialIds: [] });
    const login = await app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email: 'ator-contas-bko@exemplo.com', senha: SENHA_DE_TESTE } });
    expect(login.statusCode, login.body).toBe(200);
    token = login.json<{ token_acesso: string }>().token_acesso;
  }, 180_000);
  afterAll(async () => {
    await app?.close();
    await b?.remover();
  });

  const pedir = (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) =>
    app.inject({ method, url, headers: { authorization: `Bearer ${token}` }, ...(payload ? { payload } : {}) });

  it('Enviar senha temporária (RN-CORE-57): 2xx, o e-mail vai ao titular depois da resposta, e a resposta não traz senha', async () => {
    const r = await pedir('POST', `/v1/core/usuarios/${alvo}/senha-temporaria`);
    expect(r.statusCode, r.body).toBeLessThan(300);
    await envio.esperar();
    const emails = envio.enviados.filter((m) => m.para === 'alvo-contas-bko@exemplo.com');
    expect(emails).toHaveLength(1);
    expect(emails[0]!.depoisDaResposta).toBe(true);
    expect(r.body).not.toMatch(/senha"\s*:|\$argon2/);
  });

  it('troca de e-mail com a senha errada de quem edita (RN-CORE-56): 400, nada muda e nenhum e-mail sai', async () => {
    const antes = envio.enviados.length;
    const atual = await pedir('GET', `/v1/core/usuarios/${alvo}`);
    expect(atual.statusCode, atual.body).toBe(200);
    const updated_at = atual.json<{ updated_at: string }>().updated_at;
    const r = await pedir('PATCH', `/v1/core/usuarios/${alvo}`, { email: 'novo-contas-bko@exemplo.com', senha_confirmacao: 'Senha-Errada-1', updated_at });
    expect(r.statusCode, r.body).toBe(400);
    await envio.esperar();
    expect(envio.enviados.length).toBe(antes);
    const e = await b.admin.query<{ email: string }>('SELECT email FROM plataforma.usuario WHERE id = $1', [alvo]);
    expect(e.rows[0]!.email).toBe('alvo-contas-bko@exemplo.com');
  });

  it('LGPD: nenhum e-mail das contas em log', () => {
    for (const l of logs) expect(l).not.toMatch(/contas-bko@exemplo\.com/);
  });
});
