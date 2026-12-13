/**
 * RN-CORE-41 (ADR 0023, T-0141): a sessão do BKO e a do /config expiram com 60 min sem uso ou no máximo (12 h no BKO,
 * 8 h no /config). Relógio falso, repositório em memória e um banco que desfaz a transação que lança (como o
 * PostgreSQL): a revogação só persiste se o 401 sair depois do commit.
 */
import {
  CABECALHO_CSRF_CONFIG,
  CABECALHO_SEGUNDO_PLANO,
  CAMINHOS_SESSAO,
  CODIGO_SESSAO_EXPIRADA,
  COOKIE_CONFIG,
  MENSAGEM_SESSAO_INATIVIDADE,
  MENSAGEM_SESSAO_LIMITE,
  SituacaoSessaoResposta,
  type Banco,
  type BancoPlataformaComLogin,
  type Transacao,
} from '@macuxierp/platform-sdk';
import { AuditoriaMemoria, BancoMemoria, FilaDeTrabalhosMemoria, OutboxMemoria, RelogioFixo } from '@macuxierp/platform-sdk/testes';
import { afterEach, describe, expect, it } from 'vitest';
import { COOKIE_REFRESH, criarApp } from '../app';
import { ARGON2_RAPIDO, JWT_SEGREDO_DE_TESTE, SENHA_DE_TESTE } from '../apoio-teste';
import { ConferenciaInatividade, confereInatividade, marcosOuErro } from './inatividade';
import { emitirTokenAcesso, lerTokenAcesso } from './jwt';
import { RepositorioAuthMemoria } from './repositorio-memoria';
import { gerarHashSenha } from './senha';
import { CONFIG_AUTH_PADRAO } from './servico';
import type { SessaoRefresh } from './portas';

const TENANT = '0d6b6a4e-3c1f-4b8e-9d2a-5f7e8c9a1b2c';
const ADM = '1f2e3d4c-5b6a-4789-8a9b-0c1d2e3f4a5b';
const INICIO = new Date('2026-11-30T12:00:00Z');
const MIN = 60_000;
const HORA = 60 * MIN;

let hash: string | undefined;
const apps: { close(): Promise<unknown> }[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((a) => a.close()));
});

/** Banco em memória que desfaz as sessões quando a transação lança (o ROLLBACK do PostgreSQL). */
class BancoComDesfazer implements Banco {
  readonly base = new BancoMemoria();
  constructor(private readonly repo: RepositorioAuthMemoria) {}
  async comTenant<R>(tenantId: string, fn: (tx: Transacao) => Promise<R>): Promise<R> {
    const antes = this.repo.sessoes.map((s) => ({ ...s }));
    try {
      return await this.base.comTenant(tenantId, fn);
    } catch (e) {
      this.repo.sessoes.splice(0, this.repo.sessoes.length, ...antes);
      throw e;
    }
  }
  semTenant<R>(fn: (tx: Transacao) => Promise<R>): Promise<R> {
    return this.base.semTenant(fn);
  }
  ping() {
    return this.base.ping();
  }
}

/** /config: a `superadmin_sessao_situacao` e a `superadmin_sessao_por_token` de mentira, com o relógio do teste. */
class PlataformaFalsa implements BancoPlataformaComLogin {
  situacao: { estado: string; iniciada_em: Date | null; ultimo_uso_em: Date | null; expira_em: Date | null } = { estado: 'revogada', iniciada_em: null, ultimo_uso_em: null, expira_em: null };
  readonly sql: string[] = [];
  constructor(private readonly relogio: RelogioFixo) {}
  comPlataforma<R>(): Promise<R> {
    throw new Error('fora do teste');
  }
  antesDaSessao<R>(fn: (tx: Transacao) => Promise<R>): Promise<R> {
    const tx = {
      consultar: async (sql: string) => {
        this.sql.push(sql);
        const agora = this.relogio.agora();
        if (sql.includes('superadmin_sessao_situacao')) return [{ ...this.situacao, agora }] as never;
        if (sql.includes('superadmin_sessao_por_token')) {
          // a 0094: renova o uso só da sessão ativa
          if (this.situacao.estado !== 'ativa') return [] as never;
          this.situacao.ultimo_uso_em = agora;
          return [{ sessao_id: ADM, superadmin_id: ADM, nome: 'Equipe', deve_trocar_senha: false, expira_em: this.situacao.expira_em, perfil: 'superadmin' }] as never;
        }
        throw new Error(`SQL inesperado: ${sql}`);
      },
    } as Transacao;
    return fn(tx);
  }
}

async function montar() {
  hash ??= await gerarHashSenha(SENHA_DE_TESTE, ARGON2_RAPIDO);
  const repo = new RepositorioAuthMemoria();
  const banco = new BancoComDesfazer(repo);
  const relogio = new RelogioFixo(INICIO);
  const plataformaFalsa = new PlataformaFalsa(relogio);
  repo.tenants.push({ id: TENANT, slug: 'am2808', razao_social: 'Empresa Ltda', fuso: 'America/Manaus', situacao: 'ativo' });
  repo.usuarios.push({ id: ADM, tenant_id: TENANT, nome: 'Pessoa', email: 'adm@exemplo.com', senha_hash: hash, perfil: 'administrador', filial_ids: [], ativo: true, falhas_login: 0, bloqueado_ate: null, deve_trocar_senha: false });
  const logs: string[] = [];
  const app = await criarApp({
    versao: '0.1.0',
    auth: { ...CONFIG_AUTH_PADRAO, jwtSegredo: JWT_SEGREDO_DE_TESTE, argon2: ARGON2_RAPIDO },
    cookieSeguro: true,
    banco,
    repoAuth: repo,
    licencas: { ler: async () => [] },
    outbox: new OutboxMemoria(),
    auditoria: new AuditoriaMemoria(),
    trabalhos: new FilaDeTrabalhosMemoria(),
    relogio,
    modulos: [],
    plataforma: { banco: plataformaFalsa, plugins: [], segredoBff: null },
    logger: { stream: { write: (c: string) => logs.push(c) } },
  });
  apps.push(app);
  const login = await app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email: 'adm@exemplo.com', senha: SENHA_DE_TESTE } });
  expect(login.statusCode).toBe(200);
  const sessao = {
    token: login.json<{ token_acesso: string }>().token_acesso,
    refresh: login.cookies.find((c) => c.name === COOKIE_REFRESH)!.value,
  };
  return { app, repo, banco, relogio, plataformaFalsa, logs, sessao };
}

type Montado = Awaited<ReturnType<typeof montar>>;

/** JWT de 24 h da família do login (o de 15 min venceria antes dos 59 min dos testes do hook). */
function tokenLongo(m: Montado): string {
  const s = lerTokenAcesso(m.sessao.token, JWT_SEGREDO_DE_TESTE, m.relogio.agora())!;
  return emitirTokenAcesso(s, JWT_SEGREDO_DE_TESTE, m.relogio.agora(), 24 * 3600).token;
}

const eu = (m: Montado, token: string, cabecalhos: Record<string, string> = {}) =>
  m.app.inject({ method: 'GET', url: '/v1/auth/eu', headers: { authorization: `Bearer ${token}`, ...cabecalhos } });
const renovar = (m: Montado, refresh = m.sessao.refresh) => m.app.inject({ method: 'POST', url: '/v1/auth/refresh', cookies: { [COOKIE_REFRESH]: refresh } });
const situacao = (m: Montado) => m.app.inject({ method: 'GET', url: CAMINHOS_SESSAO.bko.situacao, cookies: { [COOKIE_REFRESH]: m.sessao.refresh } });
const continuar = (m: Montado) => m.app.inject({ method: 'POST', url: CAMINHOS_SESSAO.bko.continuar, cookies: { [COOKIE_REFRESH]: m.sessao.refresh } });
const vivas = (m: Montado) => m.repo.sessoes.filter((s) => !s.revogada_em);
const expirada = (motivo: 'inatividade' | 'limite') => ({
  codigo: CODIGO_SESSAO_EXPIRADA,
  mensagem: motivo === 'inatividade' ? MENSAGEM_SESSAO_INATIVIDADE : MENSAGEM_SESSAO_LIMITE,
  detalhes: { motivo },
});

describe('RN-CORE-41: JWT com a família (sid)', () => {
  it('o login põe a família do refresh no JWT; o refresh mantém a mesma família', async () => {
    const m = await montar();
    const lida = lerTokenAcesso(m.sessao.token, JWT_SEGREDO_DE_TESTE, m.relogio.agora())!;
    expect(lida.sessao_id).toBe(m.repo.sessoes[0]!.familia);
    const r = await renovar(m);
    expect(r.statusCode).toBe(200);
    expect(lerTokenAcesso(r.json<{ token_acesso: string }>().token_acesso, JWT_SEGREDO_DE_TESTE, m.relogio.agora())!.sessao_id).toBe(lida.sessao_id);
  });

  it('token sem sid (emitido antes da v0.3.35) passa sem conferência até vencer', async () => {
    const m = await montar();
    const { sessao_id: _sem, ...semSid } = lerTokenAcesso(m.sessao.token, JWT_SEGREDO_DE_TESTE, m.relogio.agora())!;
    const antigo = emitirTokenAcesso(semSid, JWT_SEGREDO_DE_TESTE, m.relogio.agora(), 24 * 3600).token;
    m.relogio.avancar(2 * HORA);
    expect((await eu(m, antigo)).statusCode).toBe(200);
  });
});

describe('RN-CORE-41: conferência a cada pedido do BKO (60 min sem uso)', () => {
  it('59 min sem uso: segue e o pedido conta como uso; mais 59 min: segue de novo', async () => {
    const m = await montar();
    const token = tokenLongo(m);
    m.relogio.avancar(59 * MIN);
    expect((await eu(m, token)).statusCode).toBe(200);
    expect(vivas(m)[0]!.ultimo_uso_em).toEqual(m.relogio.agora());
    m.relogio.avancar(59 * MIN);
    expect((await eu(m, token)).statusCode).toBe(200);
  });

  it('61 min sem uso: 401 SESSAO_EXPIRADA (inatividade), a família fica revogada depois do 401 e o log leva só ids e o motivo', async () => {
    const m = await montar();
    const token = tokenLongo(m);
    m.relogio.avancar(61 * MIN);
    const r = await eu(m, token);
    expect(r.statusCode).toBe(401);
    expect(r.json()).toEqual(expirada('inatividade'));
    // a revogação sobreviveu ao 401 (o banco de teste desfaz a transação que lança)
    expect(vivas(m)).toHaveLength(0);
    const log = m.logs.map((l) => JSON.parse(l) as Record<string, unknown>).find((l) => l.evento === 'sessao.expirada');
    expect(log).toMatchObject({ tenant_id: TENANT, usuario_id: ADM, motivo: 'inatividade', modulo: 'core' });
    expect(JSON.stringify(log)).not.toContain('adm@exemplo.com');
    // depois: o refresh da família revogada é o 401 comum
    expect((await renovar(m)).json()).toMatchObject({ codigo: 'NAO_AUTENTICADO' });
  });

  it('60 min exatos já é expirado (o instante do fim conta)', async () => {
    const m = await montar();
    const token = tokenLongo(m);
    m.relogio.avancar(60 * MIN);
    expect((await eu(m, token)).json()).toEqual(expirada('inatividade'));
  });

  it('12 h desde o login, mesmo em uso: 401 SESSAO_EXPIRADA (limite); 11h59 ainda segue', async () => {
    const m = await montar();
    const token = tokenLongo(m);
    for (let i = 0; i < 23; i++) {
      m.relogio.avancar(30 * MIN);
      expect((await eu(m, token)).statusCode).toBe(200);
    }
    m.relogio.avancar(29 * MIN); // 11h59
    expect((await eu(m, token)).statusCode).toBe(200);
    m.relogio.avancar(MIN); // 12 h
    const r = await eu(m, token);
    expect(r.statusCode).toBe(401);
    expect(r.json()).toEqual(expirada('limite'));
    expect(vivas(m)).toHaveLength(0);
  });

  it('GET em segundo plano não conta uso (e expira em 60 min); POST com o cabeçalho conta', async () => {
    const m = await montar();
    const token = tokenLongo(m);
    m.relogio.avancar(50 * MIN);
    expect((await eu(m, token, { [CABECALHO_SEGUNDO_PLANO]: '1' })).statusCode).toBe(200);
    expect(vivas(m)[0]!.ultimo_uso_em).toEqual(INICIO);
    m.relogio.avancar(11 * MIN);
    expect((await eu(m, token, { [CABECALHO_SEGUNDO_PLANO]: '1' })).json()).toEqual(expirada('inatividade'));
  });

  it('o cache de 30 s evita o banco; o cache de um toque sem uso não engole o pedido que conta', async () => {
    const m = await montar();
    const token = tokenLongo(m);
    m.relogio.avancar(40 * MIN);
    const aberturas = () => m.banco.base.aberturas.length;
    await eu(m, token, { [CABECALHO_SEGUNDO_PLANO]: '1' });
    let antes = aberturas();
    await eu(m, token); // conta: o cache sem uso não serve, toca o banco
    expect(aberturas() - antes).toBe(2); // o toque e a transação do /eu
    expect(vivas(m)[0]!.ultimo_uso_em).toEqual(m.relogio.agora());
    antes = aberturas();
    m.relogio.avancar(10_000);
    await eu(m, token);
    expect(aberturas() - antes).toBe(1); // só a do /eu
  });

  it('o sair funciona com a sessão vencida (limpa o cookie, 204)', async () => {
    const m = await montar();
    const token = tokenLongo(m);
    m.relogio.avancar(2 * HORA);
    const r = await m.app.inject({ method: 'POST', url: '/v1/auth/sair', headers: { authorization: `Bearer ${token}` }, cookies: { [COOKIE_REFRESH]: m.sessao.refresh } });
    expect(r.statusCode).toBe(204);
  });
});

describe('RN-CORE-41: refresh', () => {
  it('o refresh não conta uso: login, refresh aos 59 min (segue) e refresh aos 61 min sem uso = 401 inatividade, revogação gravada', async () => {
    const m = await montar();
    m.relogio.avancar(59 * MIN);
    const r1 = await renovar(m);
    expect(r1.statusCode).toBe(200);
    const novo = r1.cookies.find((c) => c.name === COOKIE_REFRESH)!.value;
    // a linha nova copia o início e o último uso da família (não renova)
    expect(vivas(m)).toHaveLength(1);
    expect(vivas(m)[0]).toMatchObject({ iniciada_em: INICIO, ultimo_uso_em: INICIO });
    m.relogio.avancar(2 * MIN);
    const r2 = await renovar(m, novo);
    expect(r2.statusCode).toBe(401);
    expect(r2.json()).toEqual(expirada('inatividade'));
    expect(vivas(m)).toHaveLength(0);
    expect(m.logs.some((l) => l.includes('"evento":"sessao.expirada"'))).toBe(true);
  });

  it('refresh com uso no meio: segue até 12 h e cai no limite', async () => {
    const m = await montar();
    let refresh = m.sessao.refresh;
    for (let i = 0; i < 24; i++) {
      m.relogio.avancar(30 * MIN);
      const r = await renovar(m, refresh);
      if (i === 23) {
        expect(r.json()).toEqual(expirada('limite'));
        break;
      }
      expect(r.statusCode).toBe(200);
      refresh = r.cookies.find((c) => c.name === COOKIE_REFRESH)!.value;
      // uso real a cada meia hora
      expect((await eu(m, r.json<{ token_acesso: string }>().token_acesso)).statusCode).toBe(200);
    }
    expect(vivas(m)).toHaveLength(0);
  });
});

describe('RN-CORE-41: situação e "Continuar" do BKO', () => {
  it('situação: não conta uso, devolve os fins em hora do servidor e não gira o refresh', async () => {
    const m = await montar();
    m.relogio.avancar(58 * MIN);
    const r = await situacao(m);
    expect(r.statusCode).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(SituacaoSessaoResposta.parse(r.json())).toEqual({
      iniciada_em: INICIO.toISOString(),
      ultimo_uso_em: INICIO.toISOString(),
      expira_ociosa_em: new Date(INICIO.getTime() + HORA).toISOString(),
      expira_maxima_em: new Date(INICIO.getTime() + 12 * HORA).toISOString(),
      agora: m.relogio.agora().toISOString(),
    });
    expect(r.cookies).toHaveLength(0);
    m.relogio.avancar(3 * MIN);
    expect((await situacao(m)).json()).toEqual(expirada('inatividade'));
    expect(vivas(m)).toHaveLength(0);
  });

  it('"Continuar" aos 58 min renova o uso: aos 61 min do login a sessão segue; sem ele cairia', async () => {
    const m = await montar();
    m.relogio.avancar(58 * MIN);
    const r = await continuar(m);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ ultimo_uso_em: m.relogio.agora().toISOString() });
    m.relogio.avancar(3 * MIN);
    expect((await situacao(m)).statusCode).toBe(200);
    expect((await renovar(m)).statusCode).toBe(200);
  });

  it('"Continuar" não reabre a sessão expirada nem passa do máximo', async () => {
    const m = await montar();
    m.relogio.avancar(61 * MIN);
    expect((await continuar(m)).json()).toEqual(expirada('inatividade'));
    expect((await continuar(m)).json()).toMatchObject({ codigo: 'NAO_AUTENTICADO' });
  });

  it('sem cookie de refresh: 401 NAO_AUTENTICADO; com a senha provisória a situação não cai no 403', async () => {
    const m = await montar();
    expect((await m.app.inject({ method: 'GET', url: CAMINHOS_SESSAO.bko.situacao })).json()).toMatchObject({ codigo: 'NAO_AUTENTICADO' });
    m.repo.usuarios[0]!.deve_trocar_senha = true;
    const provisoria = (await renovar(m)).cookies.find((c) => c.name === COOKIE_REFRESH)!.value;
    const tokenDts = emitirTokenAcesso({ ...lerTokenAcesso(m.sessao.token, JWT_SEGREDO_DE_TESTE, m.relogio.agora())!, deve_trocar_senha: true }, JWT_SEGREDO_DE_TESTE, m.relogio.agora(), 900).token;
    const r = await m.app.inject({ method: 'GET', url: CAMINHOS_SESSAO.bko.situacao, headers: { authorization: `Bearer ${tokenDts}` }, cookies: { [COOKIE_REFRESH]: provisoria } });
    expect(r.statusCode).toBe(200);
  });
});

describe('RN-CORE-41: situação e "Continuar" do /config', () => {
  const TOKEN = 'a'.repeat(43);
  const ativa = (m: Montado, usoHa: number) => {
    const agora = m.relogio.agora().getTime();
    m.plataformaFalsa.situacao = { estado: 'ativa', iniciada_em: new Date(agora - 2 * HORA), ultimo_uso_em: new Date(agora - usoHa), expira_em: new Date(agora + 6 * HORA) };
  };

  it('situação ativa: 200 sem tocar o uso (só a superadmin_sessao_situacao); o máximo é o expira_em', async () => {
    const m = await montar();
    ativa(m, 59 * MIN);
    const r = await m.app.inject({ method: 'GET', url: CAMINHOS_SESSAO.config.situacao, cookies: { [COOKIE_CONFIG]: TOKEN } });
    expect(r.statusCode).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    const s = SituacaoSessaoResposta.parse(r.json());
    expect(s.expira_maxima_em).toBe(m.plataformaFalsa.situacao.expira_em!.toISOString());
    expect(s.expira_ociosa_em).toBe(new Date(m.relogio.agora().getTime() + MIN).toISOString());
    expect(m.plataformaFalsa.sql.every((q) => q.includes('superadmin_sessao_situacao'))).toBe(true);
  });

  it.each([
    ['inatividade', 401, expirada('inatividade')],
    ['limite', 401, expirada('limite')],
    ['revogada', 401, { codigo: 'NAO_AUTENTICADO' }],
  ] as const)('situação %s: %i com o corpo do SDK', async (estado, status, corpo) => {
    const m = await montar();
    m.plataformaFalsa.situacao = { estado, iniciada_em: INICIO, ultimo_uso_em: INICIO, expira_em: INICIO };
    const r = await m.app.inject({ method: 'GET', url: CAMINHOS_SESSAO.config.situacao, cookies: { [COOKIE_CONFIG]: TOKEN } });
    expect(r.statusCode).toBe(status);
    expect(r.json()).toMatchObject(corpo);
  });

  it('sem cookie ou fora do formato: 401 sem ir ao banco', async () => {
    const m = await montar();
    for (const cookies of [{} as Record<string, string>, { [COOKIE_CONFIG]: 'curto' }]) {
      expect((await m.app.inject({ method: 'GET', url: CAMINHOS_SESSAO.config.situacao, cookies })).statusCode).toBe(401);
    }
    expect(m.plataformaFalsa.sql).toHaveLength(0);
  });

  it('"Continuar": exige o anti-CSRF, conta uso e devolve a situação; expirada = 401 com o motivo', async () => {
    const m = await montar();
    ativa(m, 58 * MIN);
    const semCsrf = await m.app.inject({ method: 'POST', url: CAMINHOS_SESSAO.config.continuar, cookies: { [COOKIE_CONFIG]: TOKEN } });
    expect(semCsrf.statusCode).toBe(403);
    const r = await m.app.inject({ method: 'POST', url: CAMINHOS_SESSAO.config.continuar, headers: { [CABECALHO_CSRF_CONFIG]: '1' }, cookies: { [COOKIE_CONFIG]: TOKEN } });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ ultimo_uso_em: m.relogio.agora().toISOString() });
    m.plataformaFalsa.situacao.estado = 'inatividade';
    const depois = await m.app.inject({ method: 'POST', url: CAMINHOS_SESSAO.config.continuar, headers: { [CABECALHO_CSRF_CONFIG]: '1' }, cookies: { [COOKIE_CONFIG]: TOKEN } });
    expect(depois.json()).toEqual(expirada('inatividade'));
  });
});

describe('peças puras', () => {
  it('confereInatividade: só as rotas que leem o JWT do tenant, menos o sair', () => {
    expect(confereInatividade('GET', '/v1/auth/eu')).toBe(true);
    expect(confereInatividade('POST', '/v1/cadastros/clientes')).toBe(true);
    for (const [m, r] of [
      ['POST', '/v1/auth/sair'],
      ['POST', '/v1/auth/refresh'],
      ['POST', '/v1/auth/login'],
      ['GET', CAMINHOS_SESSAO.bko.situacao],
      ['POST', CAMINHOS_SESSAO.bko.continuar],
      ['GET', CAMINHOS_SESSAO.config.situacao],
      ['GET', '/v1/plataforma/auth/eu'],
    ] as const) {
      expect(confereInatividade(m, r)).toBe(false);
    }
    expect(confereInatividade('GET', undefined)).toBe(false);
  });

  it('marcosOuErro: sem linha ou revogada = NAO_AUTENTICADO; inatividade e limite = SESSAO_EXPIRADA com o motivo', () => {
    expect(marcosOuErro(null)).toMatchObject({ status: 401, codigo: 'NAO_AUTENTICADO' });
    expect(marcosOuErro({ estado: 'revogada', iniciada_em: null, ultimo_uso_em: null, agora: INICIO })).toMatchObject({ codigo: 'NAO_AUTENTICADO' });
    expect(marcosOuErro({ estado: 'limite', iniciada_em: INICIO, ultimo_uso_em: INICIO, agora: INICIO })).toMatchObject({ status: 401, codigo: CODIGO_SESSAO_EXPIRADA, detalhes: { motivo: 'limite' } });
  });

  it('o cache tem teto: cheio, sai a família mais antiga', async () => {
    const repo = new RepositorioAuthMemoria();
    const relogio = new RelogioFixo(INICIO);
    const c = new ConferenciaInatividade(new BancoMemoria(), repo, relogio, 2);
    const sessao = (familia: string): SessaoRefresh => ({ id: familia, tenant_id: TENANT, usuario_id: ADM, familia, refresh_hash: familia, expira_em: new Date(INICIO.getTime() + 30 * 24 * HORA), revogada_em: null, iniciada_em: INICIO, ultimo_uso_em: INICIO });
    const familias = ['5d6e7f8a-9b0c-4d1e-8f2a-4b5c6d7e8f91', '5d6e7f8a-9b0c-4d1e-8f2a-4b5c6d7e8f92', '5d6e7f8a-9b0c-4d1e-8f2a-4b5c6d7e8f93'];
    repo.sessoes.push(...familias.map(sessao));
    const log = { info: () => undefined };
    for (const f of familias) expect(await c.conferir({ usuario_id: ADM, tenant_id: TENANT, perfil: 'administrador', filial_ids: [], sessao_id: f }, 'GET', undefined, log)).toBeNull();
    expect(c.tamanho).toBe(2);
  });

  it('2A-03: esquecerUsuario, esquecerTenant e esquecerTodos limpam seletivamente o cache de 30s', async () => {
    const repo = new RepositorioAuthMemoria();
    const relogio = new RelogioFixo(INICIO);
    const c = new ConferenciaInatividade(new BancoMemoria(), repo, relogio, 10);
    const tenantB = '1d6b6a4e-3c1f-4b8e-9d2a-5f7e8c9a1b2d';
    const user2 = '2f2e3d4c-5b6a-4789-8a9b-0c1d2e3f4a5c';
    const f1 = '5d6e7f8a-9b0c-4d1e-8f2a-4b5c6d7e8f01';
    const f2 = '5d6e7f8a-9b0c-4d1e-8f2a-4b5c6d7e8f02';
    const f3 = '5d6e7f8a-9b0c-4d1e-8f2a-4b5c6d7e8f03';
    const f4 = '5d6e7f8a-9b0c-4d1e-8f2a-4b5c6d7e8f04';
    const mk = (familia: string, tenant_id: string, usuario_id: string): SessaoRefresh => ({
      id: familia,
      tenant_id,
      usuario_id,
      familia,
      refresh_hash: familia,
      expira_em: new Date(INICIO.getTime() + 30 * 24 * HORA),
      revogada_em: null,
      iniciada_em: INICIO,
      ultimo_uso_em: INICIO,
    });
    repo.sessoes.push(mk(f1, TENANT, ADM), mk(f2, TENANT, ADM), mk(f3, TENANT, user2), mk(f4, tenantB, user2));
    const log = { info: () => undefined };
    await c.conferir({ usuario_id: ADM, tenant_id: TENANT, perfil: 'administrador', filial_ids: [], sessao_id: f1 }, 'GET', undefined, log);
    await c.conferir({ usuario_id: ADM, tenant_id: TENANT, perfil: 'administrador', filial_ids: [], sessao_id: f2 }, 'GET', undefined, log);
    await c.conferir({ usuario_id: user2, tenant_id: TENANT, perfil: 'gerente', filial_ids: [], sessao_id: f3 }, 'GET', undefined, log);
    await c.conferir({ usuario_id: user2, tenant_id: tenantB, perfil: 'gerente', filial_ids: [], sessao_id: f4 }, 'GET', undefined, log);
    expect(c.tamanho).toBe(4);

    // esquecerUsuario preservando f1 remove apenas f2
    c.esquecerUsuario(ADM, f1);
    expect(c.tamanho).toBe(3);

    // esquecerTenant(TENANT) remove f1 e f3, mantendo f4 (tenantB)
    c.esquecerTenant(TENANT);
    expect(c.tamanho).toBe(1);

    // esquecerTodos remove o restante
    c.esquecerTodos();
    expect(c.tamanho).toBe(0);
  });

  it('2A-03: POST /v1/auth/sair sem cookie revoga a família do Bearer JWT e derruba /v1/auth/eu em 0ms; /eu rejeita tenant suspenso', async () => {
    const m = await montar();
    const token = tokenLongo(m);
    expect((await eu(m, token)).statusCode).toBe(200);

    // Sair só com Bearer (sem cookie): revoga sessão e limpa cache imediatamente
    const sair = await m.app.inject({ method: 'POST', url: '/v1/auth/sair', headers: { authorization: `Bearer ${token}` } });
    expect(sair.statusCode).toBe(204);
    expect(vivas(m)).toHaveLength(0);
    expect((await eu(m, token)).statusCode).toBe(401);
    expect((await renovar(m)).statusCode).toBe(401);

    // Novo login + tenant suspenso: /v1/auth/eu recusa imediatamente mesmo sem sid no JWT
    const m2 = await montar();
    const { sessao_id: _sem, ...semSid } = lerTokenAcesso(m2.sessao.token, JWT_SEGREDO_DE_TESTE, m2.relogio.agora())!;
    const jwtLegado = emitirTokenAcesso(semSid, JWT_SEGREDO_DE_TESTE, m2.relogio.agora(), 3600).token;
    m2.repo.tenants[0]!.situacao = 'suspenso';
    expect((await eu(m2, jwtLegado)).statusCode).toBe(401);
    expect((await renovar(m2)).statusCode).toBe(401);
  });
});
