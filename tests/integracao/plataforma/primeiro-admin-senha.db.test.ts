/**
 * RN-CORE-58: o primeiro administrador recebe a temporária por e-mail. O portal devolve o
 * recibo de envio; senha e hash ficam fora de HTTP, auditoria, idempotência e logs.
 * O reenvio não altera a senha primária, destrava a conta ou derruba sessões no momento do envio.
 */
import { RepositorioCoreSql } from '../../../modules/core/api/index';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CABECALHOS_SENHA_PROVISORIA, COOKIE_CONFIG } from '../../../packages/platform-sdk/src/index';
import { criarBancoEfemero, PG_DISPONIVEL, type BancoEfemero } from '../../../packages/platform-sdk/src/pg-testes';
import { EnvioEmailMemoria, appPgDeTeste, destinoDeLogs } from '../../../apps/api/src/apoio-teste';
import { COOKIE_REFRESH } from '../../../apps/api/src/app';
import { conferirSenha } from '../../../apps/api/src/auth/senha';
import { atalhosPortal, inserirSuperadmin, novoIp, SENHA_SA, type AppPortal, type RespostaPortal } from '../../apoio/portal-pg';

const EMAIL_SA = 'sa-e6-primeiro-admin@exemplo.invalid';
const SLUG = 'e6-primeiro-admin';
const NOME_EMPRESA = 'Empresa Fictícia Primeiro Admin E6';
const EMAIL_ADM = 'adm-e6-primeiro@exemplo.invalid';
const NOME_ADM = 'Pessoa Administradora Fictícia';

describe.skipIf(!PG_DISPONIVEL)('portal /config: senha provisória do 1º administrador (T-0050 E6.5, ADR 0012 §2 e §5)', () => {
  const envio = new EnvioEmailMemoria();
  let b: BancoEfemero;
  let app: AppPortal;
  let p: ReturnType<typeof atalhosPortal>;
  const logs: string[] = [];
  let token = '';
  let empresa = '';
  let usuario = '';
  const senhas: string[] = [];

  const entrarTenant = (senha: string) =>
    app.inject({ method: 'POST', url: '/v1/auth/login', remoteAddress: novoIp(), payload: { email: EMAIL_ADM, senha } });
  const refreshDe = (r: { cookies: { name: string; value: string }[] }) => r.cookies.find((c) => c.name === COOKIE_REFRESH)!.value;
  const adm = async () =>
    (
      await b.admin.query<{ senha_hash: string; senha_temporaria_hash: string; falhas_login: number; bloqueado_ate: Date | null }>(
        'SELECT senha_hash, senha_temporaria_hash, falhas_login, bloqueado_ate FROM plataforma.usuario WHERE id = $1',
        [usuario],
      )
    ).rows[0]!;
  const sessoesAbertas = async () =>
    Number((await b.admin.query('SELECT count(*) AS n FROM plataforma.sessao WHERE usuario_id = $1 AND revogada_em IS NULL', [usuario])).rows[0].n);
  /** Tudo o que o banco guardou da plataforma em texto (auditoria e idempotência), para procurar senha e hash. */
  const textoDoBanco = async () => {
    const aud = await b.admin.query('SELECT acao, antes, depois FROM plataforma.auditoria WHERE tenant_id IN ($1, plataforma.tenant_referencia())', [empresa]);
    const idem = await b.admin.query("SELECT rota, resposta FROM plataforma.idempotencia WHERE rota LIKE 'POST /v1/plataforma/%'");
    return JSON.stringify([aud.rows, idem.rows]);
  };
  const semCacheDaSenha = (r: RespostaPortal) => {
    for (const [k, v] of Object.entries(CABECALHOS_SENHA_PROVISORIA)) expect(r.headers[k], k).toBe(v);
  };

  beforeAll(async () => {
    b = await criarBancoEfemero();
    await inserirSuperadmin(b, EMAIL_SA);
    ({ app } = await appPgDeTeste({ b, esqueci: { envio, repoCore: new RepositorioCoreSql() }, modulos: 'producao', logger: { level: 'info', stream: destinoDeLogs(logs) } }));
    p = atalhosPortal(app);
    token = await p.sessao(EMAIL_SA);
    const criada = await p.pedir('POST', '/v1/plataforma/empresas', { token, corpo: { slug: SLUG, nome: NOME_EMPRESA }, chave: randomUUID() });
    expect(criada.statusCode).toBe(201);
    empresa = criada.json<{ id: string }>().id;
  }, 180_000);
  afterAll(async () => {
    await app?.close();
    await b?.remover();
  });

  async function temporariaRecebida(quantidade: number) {
    await envio.esperar();
    const mensagens = envio.enviados.filter((m) => m.para === EMAIL_ADM);
    expect(mensagens).toHaveLength(quantidade);
    const senha = /Senha temporária: (\S+)/.exec(mensagens[quantidade - 1]!.texto)?.[1] ?? '';
    expect(senha.length).toBeGreaterThanOrEqual(16);
    return senha;
  }

  let refreshInicial = '';
  it('criar envia a temporária uma única vez e devolve só o recibo', async () => {
    const chave = randomUUID();
    const url = `/v1/plataforma/empresas/${empresa}/primeiro-admin`;
    const pedido = { token, corpo: { email: EMAIL_ADM, nome: NOME_ADM }, chave };
    const r = await p.pedir('POST', url, pedido);
    expect(r.statusCode).toBe(201);
    semCacheDaSenha(r);
    expect(r.json()).toEqual({ email_enviado: true });
    const senha = await temporariaRecebida(1);
    senhas.push(senha);
    usuario = (await b.admin.query('SELECT id FROM plataforma.usuario WHERE tenant_id = $1 AND email = $2', [empresa, EMAIL_ADM])).rows[0].id;
    const { senha_hash, senha_temporaria_hash } = await adm();
    expect(await conferirSenha(senha, senha_temporaria_hash)).toBe(true);
    expect(await conferirSenha(senha, senha_hash)).toBe(false);
    const banco = await textoDoBanco();
    for (const valor of [senha, senha_hash, senha_temporaria_hash, EMAIL_ADM, NOME_ADM]) expect(banco.includes(valor)).toBe(false);
    const repetido = await p.pedir('POST', url, pedido);
    expect(repetido.statusCode).toBe(409);
    expect(repetido.body.includes(senha)).toBe(false);
    await temporariaRecebida(1);
    expect((await adm()).senha_temporaria_hash).toBe(senha_temporaria_hash);
    const login = await entrarTenant(senha);
    expect(login.statusCode).toBe(200);
    refreshInicial = refreshDe(login);
    expect((await entrarTenant(senha)).statusCode).toBe(401);
  });

  it('novo envio preserva hash primário, bloqueio e sessões; a temporária só destrava a conta no uso', async () => {
    const abertas = await sessoesAbertas();
    expect(abertas).toBeGreaterThan(0);
    await b.admin.query("UPDATE plataforma.usuario SET falhas_login = 5, bloqueado_ate = now() + interval '15 minutes' WHERE id = $1", [usuario]);
    const antes = await adm();
    const chave = randomUUID();
    const url = `/v1/plataforma/empresas/${empresa}/primeiro-admin/senha`;
    const r = await p.pedir('POST', url, { token, chave });
    expect(r.statusCode).toBe(200);
    semCacheDaSenha(r);
    expect(r.json()).toEqual({ email_enviado: true });
    const senha = await temporariaRecebida(2);
    expect(senha === senhas[0]).toBe(false);
    senhas.push(senha);
    const depois = await adm();
    expect(depois.falhas_login).toBe(antes.falhas_login);
    expect(depois.bloqueado_ate).toEqual(antes.bloqueado_ate);
    expect(depois.senha_hash === antes.senha_hash).toBe(true);
    expect(await conferirSenha(senha, depois.senha_temporaria_hash)).toBe(true);
    expect(await sessoesAbertas()).toBe(abertas);
    const renovar = await app.inject({ method: 'POST', url: '/v1/auth/refresh', cookies: { [COOKIE_REFRESH]: refreshInicial } });
    expect(renovar.statusCode).toBe(200);
    const repetido = await p.pedir('POST', url, { token, chave });
    expect(repetido.statusCode).toBe(409);
    expect(repetido.body.includes(senha)).toBe(false);
    expect((await p.pedir('POST', url, { token })).statusCode).toBe(400);
    await temporariaRecebida(2);
    expect((await adm()).senha_temporaria_hash === depois.senha_temporaria_hash).toBe(true);
    expect((await entrarTenant(senha)).statusCode).toBe(200);
    expect((await adm()).bloqueado_ate).toBeNull();
    expect((await entrarTenant(senha)).statusCode).toBe(401);
    const banco = await textoDoBanco();
    for (const valor of [...senhas, antes.senha_hash, depois.senha_temporaria_hash]) expect(banco.includes(valor)).toBe(false);
  });

  it('empresa sem administrador: redefinir não gera senha (422 RN-CORE-01, sem senha no corpo)', async () => {
    const outra = await p.pedir('POST', '/v1/plataforma/empresas', { token, corpo: { slug: 'e6-sem-admin', nome: 'Empresa Fictícia Sem Admin' }, chave: randomUUID() });
    const r = await p.pedir('POST', `/v1/plataforma/empresas/${outra.json<{ id: string }>().id}/primeiro-admin/senha`, { token, chave: randomUUID() });
    // modules/core/api/plataforma.ts: avaliarRedefinirSenhaPrimeiroAdmin → erros.regra (422), antes de gerar a senha
    expect(r.statusCode).toBe(422);
    expect(r.json<{ codigo: string }>().codigo).toBe('RN-CORE-01');
    expect(r.body).not.toContain('senha_provisoria');
  });

  it('regra 8: o log pino não traz senha provisória, e-mail, nome do admin nem nome da empresa', () => {
    const tudo = logs.join('\n');
    expect(tudo).toContain('/primeiro-admin/senha');
    expect(senhas).toHaveLength(2);
    for (const x of [...senhas, EMAIL_ADM, 'adm-e6-primeiro', NOME_ADM, NOME_EMPRESA, EMAIL_SA, SENHA_SA, COOKIE_CONFIG]) expect(tudo, `log com ${x.slice(0, 6)}…`).not.toContain(x);
    expect(tudo).not.toContain('senha_provisoria');
  });
});
