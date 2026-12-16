/**
 * T-0076 (v0.3.10): "Esqueci a senha" com a senha temporária e a tela única de login (desde a T-0133, ADR 0021, só e-mail e senha).
 * Tenant pelo `RepositorioAuthMemoria`; superadmin por um dublê das funções da 0033 e da 0048 (pelo nome da função no SQL,
 * com as assinaturas combinadas); nada de Postgres aqui (o consumo concorrente no banco fica no esqueci-senha.db.test.ts).
 */
import { Writable } from 'node:stream';
import {
  CABECALHO_CSRF_CONFIG,
  CODIGO_TROCAR_SENHA,
  COOKIE_CONFIG,
  definirPlugin,
  definirPluginPlataforma,
  definirRota,
  definirRotaPlataforma,
  erroSenhaForaDaRegra,
  regrasDescumpridasTemporaria,
  senhaTemporariaNoFormato,
  TAMANHO_SENHA_TEMPORARIA,
  LoginResposta,
  MENSAGEM_ESQUECI_NEUTRA,
  MENSAGEM_LOGIN_INVALIDO,
  MuitasTentativasResposta,
  SenhaATrocarResposta,
  textoMuitasTentativas,
  type BancoPlataformaComLogin,
  type Transacao,
  ContaBloqueadaResposta,
  EquipeMacuxi,
  EuPlataforma,
  PERMISSOES_SUPERADMIN,
  MATRIZ_PADRAO_PLATAFORMA,
  type MatrizPermissoesPlataforma,
  type PerfilPlataforma,
} from '@macuxierp/platform-sdk';
import { AuditoriaMemoria, BancoMemoria, FilaDeTrabalhosMemoria, OutboxMemoria, RelogioFixo, tenantDaTx } from '@macuxierp/platform-sdk/testes';
import type { InjectOptions } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COOKIE_REFRESH, criarApp } from './app';
import { ARGON2_RAPIDO, EnvioEmailMemoria, JWT_SEGREDO_DE_TESTE, modulosDeTeste, SENHA_DE_TESTE } from './apoio-teste';
import { RepositorioAuthMemoria } from './auth/repositorio-memoria';
import * as senha from './auth/senha';
import { gerarSenhaTemporaria } from './auth/senha-temporaria';
import { CONFIG_AUTH_PADRAO } from './auth/servico';

vi.mock('./auth/senha', async (original) => {
  const m = await original<typeof import('./auth/senha')>();
  return { ...m, gerarHashSenha: vi.fn(m.gerarHashSenha) };
});
const { conferirSenha, gerarHashSenha } = senha;
const hashes = vi.mocked(gerarHashSenha);

const TENANT = '0d6b6a4e-3c1f-4b8e-9d2a-5f7e8c9a1b2c';
const SUSPENSO = '7a1e2d3c-4b5a-4f6e-8d7c-9b0a1f2e3d4c';
const ADM = '1f2e3d4c-5b6a-4789-8a9b-0c1d2e3f4a5b';
const INATIVO = '2a3b4c5d-6e7f-4a8b-9c0d-1e2f3a4b5c6d';
const DO_SUSPENSO = '3b4c5d6e-7f8a-4b9c-8d0e-2f3a4b5c6d7e';
const SA = '6e7f8a9b-0c1d-4e2f-8a3b-5c6d7e8f9a0b';
const SA_INATIVO = '5d6e7f8a-9b0c-4d1e-8f2a-4b5c6d7e8f9a';
const EMAIL_SA = 'superadmin@exemplo.com';
const TEMPORARIA = 'Temp-Abc23xyz!Q';
const SENHA_NOVA = 'Nova-senha-789';
const INICIO = new Date('2026-11-23T15:00:00Z');
const H72 = 72 * 3_600_000;
const NEUTRO_401 = { codigo: 'NAO_AUTENTICADO', mensagem: MENSAGEM_LOGIN_INVALIDO };
/** Rota do tenant e rota do portal só para ver o 403 `TROCAR_SENHA` do bloqueio (o guard para antes de executar). */
const ROTA_TENANT = '/v1/cadastros/fuso';
const ROTA_PORTAL = '/v1/plataforma/empresas-teste';
const PLUGIN_TENANT = definirPlugin(modulosDeTeste().find((m) => m.manifesto.id === 'cadastros')!.manifesto, [
  definirRota({ metodo: 'GET', caminho: '/fuso', acao: 'cadastros.ver', executar: async () => ({ corpo: {} }) }),
]);
const PLUGIN_PORTAL = definirPluginPlataforma([
  definirRotaPlataforma({ metodo: 'GET', caminho: '/empresas-teste', acao: 'plataforma.empresa.ver', executar: async () => ({ status: 200, corpo: {} }) }),
]);

interface Superadmin {
  id: string;
  email: string;
  nome: string;
  senha_hash: string;
  ativo: boolean;
  falhas_login: number;
  bloqueado_ate: Date | null;
  deve_trocar_senha: boolean;
  senha_temporaria_hash: string | null;
  senha_temporaria_expira_em: Date | null;
  /** T-0140-B (0093): ausente = 'superadmin' (o DEFAULT da coluna). */
  perfil?: PerfilPlataforma;
  /** 0110: a matriz vigente (sem ela, o padrão do perfil). */
  matriz?: MatrizPermissoesPlataforma;
}

/** Dublê das funções do superadmin (0033 + 0048), pelo nome da função no SQL. */
class BancoSuperadminDuble implements BancoPlataformaComLogin {
  readonly chamadas: string[] = [];
  readonly sessoes: { token_hash: string; superadmin_id: string; expira_em: Date; sessao_id: string }[] = [];
  /** Força o consumo a perder a corrida (outra sessão consumiu antes). */
  perderCorrida = false;
  /** A função da 0158 ainda não foi instalada (42883). */
  equipeFalha = false;
  /** Último acesso de cada superadmin na lista da equipe. */
  readonly ultimoAcesso = new Map<string, Date>();
  /** Simula a função do e-mail ainda não migrada (42883 undefined_function). */
  semFuncaoEmail = false;
  constructor(
    readonly contas: Superadmin[],
    private readonly relogio: RelogioFixo,
  ) {}

  private conta(id: unknown): Superadmin {
    const sa = this.contas.find((c) => c.id === id);
    if (!sa) throw new Error('dublê: superadmin inexistente');
    return sa;
  }

  private sessaoAtual: string | null = null;

  private readonly tx: Transacao = {
    consultar: async <L,>(sql: string, p: readonly unknown[] = []): Promise<L[]> => {
      const funcao = /plataforma\.(\w+)\(/.exec(sql)?.[1] ?? sql;
      this.chamadas.push(funcao);
      switch (funcao) {
        case 'superadmin_para_login':
          return this.contas.filter((c) => c.email === p[0]).map((c) => ({ ...c })) as L[];
        case 'superadmin_registrar_falha':
          Object.assign(this.conta(p[0]), { falhas_login: p[1], bloqueado_ate: p[2] });
          return [];
        case 'superadmin_consumir_temporaria': {
          const sa = this.conta(p[0]);
          const ok = !this.perderCorrida && !!sa.senha_temporaria_hash && !!sa.senha_temporaria_expira_em && sa.senha_temporaria_expira_em > this.relogio.agora();
          // 0051: o consumo zera também a trava.
          if (ok) Object.assign(sa, { senha_temporaria_hash: null, senha_temporaria_expira_em: null, deve_trocar_senha: true, falhas_login: 0, bloqueado_ate: null });
          return [{ ok }] as L[];
        }
        case 'superadmin_emitir_temporaria':
          Object.assign(this.conta(p[0]), { senha_temporaria_hash: p[1], senha_temporaria_expira_em: p[2] });
          return [];
        case 'superadmin_abrir_sessao': {
          // 0033: a conta travada dá MXS01; senão zera a contagem e a trava.
          const sa = this.conta(p[0]);
          if (sa.bloqueado_ate && sa.bloqueado_ate > this.relogio.agora()) throw Object.assign(new Error('sessão de superadmin inválida'), { code: 'MXS01' });
          Object.assign(sa, { falhas_login: 0, bloqueado_ate: null });
          this.sessoes.push({ superadmin_id: p[0] as string, token_hash: p[1] as string, expira_em: p[2] as Date, sessao_id: `9${String(this.sessoes.length).padStart(7, '0')}-0000-4000-8000-000000000000` });
          return [];
        }
        case 'superadmin_sessao_por_token': {
          const s = this.sessoes.find((x) => x.token_hash === p[0]);
          if (!s) return [];
          const sa = this.conta(s.superadmin_id);
          this.sessaoAtual = s.superadmin_id;
          // 0093: o perfil vigente sai com a sessão
          const perfil = sa.perfil ?? 'superadmin';
          // 0110: a matriz vigente sai com a sessão
          return [{ sessao_id: s.sessao_id, superadmin_id: sa.id, nome: sa.nome, deve_trocar_senha: sa.deve_trocar_senha, expira_em: s.expira_em, perfil, permissoes: sa.matriz ?? MATRIZ_PADRAO_PLATAFORMA[perfil] }] as L[];
        }
        case 'equipe_listar_completo': {
          // A 0158 exige uma sessão válida antes de listar a equipe.
          if (!this.sessaoAtual) throw Object.assign(new Error('sessão de superadmin inválida'), { code: 'MXS01' });
          if (this.equipeFalha) throw Object.assign(new Error('função inexistente'), { code: '42883' });
          // 0093: o perfil dos membros só vem quando o ator é superadmin
          const admin = (this.conta(this.sessaoAtual).perfil ?? 'superadmin') === 'superadmin';
          return [...this.contas]
            .sort((a, b) => a.nome.localeCompare(b.nome))
            .map((c) => ({
              id: c.id,
              nome: c.nome,
              email: c.email,
              // a mesma ordem do CASE da 0158
              situacao: !c.ativo ? 'inativo' : c.bloqueado_ate && c.bloqueado_ate > this.relogio.agora() ? 'bloqueado' : c.deve_trocar_senha ? 'troca_de_senha' : 'ativo',
              ultimo_acesso: this.ultimoAcesso.get(c.id) ?? null,
              perfil: admin ? (c.perfil ?? 'superadmin') : null,
              senha_hash: c.senha_hash, senha_temporaria_hash: c.senha_temporaria_hash, totp_segredo: 'segredo-do-dublê', mfa_ativo: true })) as L[];
        }
        case 'superadmin_senha_atual':
          return [{ h: this.conta(this.sessaoAtual).senha_hash }] as L[];
        case 'superadmin_email_da_sessao':
          // v0.3.33: o e-mail do próprio superadmin da sessão (exigir_superadmin(true) no banco)
          if (this.semFuncaoEmail) throw Object.assign(new Error('função inexistente'), { code: '42883' });
          return [{ email: this.conta(this.sessaoAtual).email }] as L[];
        case 'superadmin_trocar_senha': {
          const sa = this.conta(this.sessaoAtual);
          if (p[0] !== sa.senha_hash) throw Object.assign(new Error('senha mudou'), { code: '23514' });
          Object.assign(sa, { senha_hash: p[1], deve_trocar_senha: false, senha_temporaria_hash: null, senha_temporaria_expira_em: null });
          return [];
        }
        default:
          throw new Error(`dublê: função não esperada (${funcao})`);
      }
    },
  };

  antesDaSessao<R>(fn: (tx: Transacao) => Promise<R>): Promise<R> {
    return fn(this.tx);
  }
  comPlataforma<R>(s: { superadmin_id: string }, fn: (tx: Transacao) => Promise<R>): Promise<R> {
    this.sessaoAtual = s.superadmin_id;
    return fn(this.tx);
  }
}

const apps: { close(): Promise<unknown> }[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((a) => a.close()));
});
beforeEach(() => {
  hashes.mockClear();
});

async function montar(o: { semEmail?: boolean; semPlataforma?: boolean } = {}) {
  const relogio = new RelogioFixo(INICIO);
  const hash = await gerarHashSenha(SENHA_DE_TESTE, ARGON2_RAPIDO);
  const repo = new RepositorioAuthMemoria(() => relogio.agora());
  repo.tenants.push(
    { id: TENANT, slug: 'am2808', razao_social: 'Loja Exemplo Ltda', fuso: 'America/Manaus', situacao: 'ativo' },
    { id: SUSPENSO, slug: 'am1234', razao_social: 'Suspensa Ltda', fuso: 'America/Manaus', situacao: 'suspenso' },
  );
  const base = { nome: 'Pessoa', senha_hash: hash, perfil: 'administrador' as const, filial_ids: [], ativo: true, falhas_login: 0, bloqueado_ate: null, deve_trocar_senha: false };
  repo.usuarios.push(
    { ...base, id: ADM, tenant_id: TENANT, email: 'adm@exemplo.com' },
    { ...base, id: INATIVO, tenant_id: TENANT, email: 'inativo@exemplo.com', ativo: false },
    { ...base, id: DO_SUSPENSO, tenant_id: SUSPENSO, email: 'susp@exemplo.com' },
  );
  const sa: Superadmin = { id: SA, email: EMAIL_SA, nome: 'Operação', senha_hash: hash, ativo: true, falhas_login: 0, bloqueado_ate: null, deve_trocar_senha: false, senha_temporaria_hash: null, senha_temporaria_expira_em: null };
  const saInativo: Superadmin = { ...sa, id: SA_INATIVO, email: 'antigo@exemplo.com', ativo: false };
  const plataforma = new BancoSuperadminDuble([sa, saInativo], relogio);
  // a `conta_por_email` (0079) acha os superadmins pelo e-mail (ADR 0021 §5)
  repo.superadmins.push(sa.email, saInativo.email);
  const banco = new BancoMemoria();
  let respondido = false;
  const envio = new EnvioEmailMemoria(() => respondido);
  const auditoria = new AuditoriaMemoria();
  const logs: string[] = [];
  // Dublê do `emitirSenhaTemporaria` do `RepositorioCore` sobre os usuários do repositório de auth em memória, com a RLS do tenant.
  const repoCore = {
    async emitirSenhaTemporaria(tx: Transacao, usuarioId: string, hash: string, expiraEm: Date) {
      const u = repo.usuarios.find((x) => x.id === usuarioId && x.tenant_id === tenantDaTx(tx));
      if (!u) throw new Error('usuário fora do tenant');
      Object.assign(u, { senha_temporaria_hash: hash, senha_temporaria_expira_em: expiraEm });
    },
  };
  const app = await criarApp({
    versao: '0.3.10',
    auth: { ...CONFIG_AUTH_PADRAO, jwtSegredo: JWT_SEGREDO_DE_TESTE, argon2: ARGON2_RAPIDO },
    cookieSeguro: true,
    banco,
    repoAuth: repo,
    licencas: { ler: async () => [] },
    outbox: new OutboxMemoria(),
    auditoria,
    trabalhos: new FilaDeTrabalhosMemoria(),
    relogio,
    modulos: [PLUGIN_TENANT],
    ...(o.semPlataforma ? {} : { plataforma: { banco: plataforma, plugins: [PLUGIN_PORTAL], segredoBff: null } }),
    ...(o.semEmail ? {} : { esqueci: { envio, repoCore } }),
    logger: { level: 'info', stream: new Writable({ write: (c, _e, cb) => (logs.push(String(c)), cb()) }) },
  });
  apps.push(app);
  /** `inject` que marca o instante da resposta: o envio que rodar antes disso fica com `depoisDaResposta: false`. */
  const chamar = async (p: InjectOptions) => {
    respondido = false;
    const r = await app.inject(p);
    respondido = true;
    return r;
  };
  const adm = repo.usuarios.find((u) => u.id === ADM)!;
  return { app, chamar, repo, adm, sa, plataforma, banco, envio, auditoria, logs, relogio };
}

type Montado = Awaited<ReturnType<typeof montar>>;
const csrf = { [CABECALHO_CSRF_CONFIG]: '1' };
/** Login pela tela única, como a web manda: sempre com o `CABECALHO_CSRF_CONFIG` (ADR 0018 §5). */
/** Desde a ADR 0021 a tela manda só e-mail e senha: a conta (usuário de empresa ou superadmin) sai do e-mail. */
const login = (m: Montado, email: string, s: string, ip = '203.0.113.1', headers: Record<string, string> = csrf) =>
  m.chamar({ method: 'POST', url: '/v1/auth/login', headers: { ...headers, 'cf-connecting-ip': ip }, payload: { email, senha: s } });
const esqueci = (m: Montado, email: string, ip = '203.0.113.7') =>
  m.chamar({ method: 'POST', url: '/v1/auth/esqueci', headers: { 'cf-connecting-ip': ip }, payload: { email } });
const esqueciConfig = (m: Montado, email: string, ip = '203.0.113.7') =>
  m.chamar({ method: 'POST', url: '/v1/plataforma/auth/esqueci', headers: { ...csrf, 'cf-connecting-ip': ip }, payload: { email } });
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
const cookie = (r: { cookies: { name: string; value: string }[] }, nome: string) => r.cookies.find((c) => c.name === nome)?.value;

async function comTemporaria<T extends { senha_temporaria_hash?: string | null; senha_temporaria_expira_em?: Date | null }>(conta: T, validadeMs = H72): Promise<T> {
  conta.senha_temporaria_hash = await gerarHashSenha(TEMPORARIA, ARGON2_RAPIDO);
  conta.senha_temporaria_expira_em = new Date(INICIO.getTime() + validadeMs);
  return conta;
}

describe('T-0076 e 44 B: senha temporária do SDK (a mesma do operador.sh)', () => {
  it('18 letras e números do alfabeto do SDK, uma de cada classe, isenta só da regra "especial"', () => {
    const vistas = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const s = gerarSenhaTemporaria();
      expect(senhaTemporariaNoFormato(s), s).toBe(true);
      expect(regrasDescumpridasTemporaria(s)).toEqual([]);
      expect(erroSenhaForaDaRegra(s)?.detalhes).toEqual(['especial']);
      vistas.add(s);
    }
    expect(vistas.size).toBe(200);
  });
});

describe('T-0076: login do tenant com a temporária', () => {
  it('a senha atual vale com a temporária pendente (200, destino bko) e não a consome', async () => {
    const m = await montar();
    await comTemporaria(m.adm);
    const r = await login(m, 'adm@exemplo.com', SENHA_DE_TESTE);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ token_acesso: expect.any(String), expira_em: expect.any(String), destino: 'bko' });
    expect(LoginResposta.parse(r.json())).toMatchObject({ destino: 'bko' });
    expect(m.adm.senha_temporaria_hash).toBeTruthy();
  });

  it('com a temporária: o login é 200 LoginResposta bko com a sessão; as outras rotas dão 403 SenhaATrocarResposta (motivo temporaria, expira_em = fim das 72 h); as colunas zeram; o segundo uso dá 401; a antiga ainda vale', async () => {
    const m = await montar();
    await comTemporaria(m.adm);
    const fim = m.adm.senha_temporaria_expira_em!.toISOString();
    const r = await login(m, 'adm@exemplo.com', TEMPORARIA, '203.0.113.1', {});
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ destino: 'bko', token_acesso: expect.any(String), expira_em: expect.any(String) });
    expect(LoginResposta.parse(r.json())).toMatchObject({ destino: 'bko' });
    expect(cookie(r, COOKIE_REFRESH)).toMatch(new RegExp(`\\.t${Date.parse(fim) / 1000}$`));
    expect(m.adm).toMatchObject({ senha_temporaria_hash: null, senha_temporaria_expira_em: null, deve_trocar_senha: true });
    const token = r.json<{ token_acesso: string }>().token_acesso;
    const eu = await m.app.inject({ url: '/v1/auth/eu', headers: bearer(token) });
    expect(eu.json().usuario).toMatchObject({ deve_trocar_senha: true, motivo_troca: 'temporaria' });
    const bloqueada = await m.app.inject({ url: ROTA_TENANT, headers: bearer(token) });
    expect(bloqueada.statusCode).toBe(403);
    expect(bloqueada.json()).toEqual({ codigo: CODIGO_TROCAR_SENHA, mensagem: expect.any(String), motivo: 'temporaria', expira_em: fim });
    expect(SenhaATrocarResposta.parse(bloqueada.json())).toEqual(bloqueada.json());
    const segundo = await login(m, 'adm@exemplo.com', TEMPORARIA);
    expect(segundo.statusCode).toBe(401);
    expect(segundo.json()).toEqual(NEUTRO_401);
    expect((await login(m, 'adm@exemplo.com', SENHA_DE_TESTE)).statusCode).toBe(200);
  });

  it('temporária vencida: 401 neutro, conta como falha e não liga a troca', async () => {
    const m = await montar();
    await comTemporaria(m.adm, 60_000);
    m.relogio.avancar(60_000);
    const r = await login(m, 'adm@exemplo.com', TEMPORARIA);
    expect(r.statusCode).toBe(401);
    expect(r.json()).toEqual(NEUTRO_401);
    expect(m.adm).toMatchObject({ falhas_login: 1, deve_trocar_senha: false });
  });

  it('temporária errada conta em falhas_login e na trava, igual à senha errada', async () => {
    const m = await montar();
    await comTemporaria(m.adm);
    for (let i = 0; i < 5; i++) expect((await login(m, 'adm@exemplo.com', 'Temp-errada-9!')).statusCode).toBe(401);
    expect(m.adm.bloqueado_ate).not.toBeNull();
  });

  it('corrida do consumo: quem perde recebe 401 neutro e nenhuma sessão abre', async () => {
    const m = await montar();
    await comTemporaria(m.adm);
    const consumir = m.repo.consumirTemporaria.bind(m.repo);
    // a outra sessão consome entre a leitura e o UPDATE
    m.repo.consumirTemporaria = async (tx, id) => (await consumir(tx, id), consumir(tx, id));
    const r = await login(m, 'adm@exemplo.com', TEMPORARIA);
    expect(r.statusCode).toBe(401);
    expect(r.json()).toEqual(NEUTRO_401);
    expect(m.repo.sessoes).toHaveLength(0);
    expect(m.adm.falhas_login).toBe(0);
  });

  it('troca com o motivo temporaria sem a senha atual (também depois do refresh); depois só a nova e a antiga não valem', async () => {
    const m = await montar();
    await comTemporaria(m.adm);
    const r = await login(m, 'adm@exemplo.com', TEMPORARIA);
    const renovado = await m.app.inject({ method: 'POST', url: '/v1/auth/refresh', cookies: { [COOKIE_REFRESH]: cookie(r, COOKIE_REFRESH)! } });
    expect(renovado.statusCode).toBe(200);
    expect(cookie(renovado, COOKIE_REFRESH)).toMatch(/\.t\d+$/);
    const token = renovado.json<{ token_acesso: string }>().token_acesso;
    // o refresh leva o motivo e o fim da temporária: o 403 do bloqueio continua com o mesmo expira_em
    expect((await m.app.inject({ url: ROTA_TENANT, headers: bearer(token) })).json()).toMatchObject({ motivo: 'temporaria', expira_em: new Date(INICIO.getTime() + H72).toISOString() });
    const troca = await m.app.inject({ method: 'POST', url: '/v1/auth/senha', headers: bearer(token), cookies: { [COOKIE_REFRESH]: cookie(renovado, COOKIE_REFRESH)! }, payload: { senha_nova: SENHA_NOVA } });
    expect(troca.statusCode).toBe(204);
    expect(m.adm).toMatchObject({ deve_trocar_senha: false, senha_temporaria_hash: null, senha_temporaria_expira_em: null });
    expect((await login(m, 'adm@exemplo.com', SENHA_NOVA)).statusCode).toBe(200);
    expect((await login(m, 'adm@exemplo.com', SENHA_DE_TESTE)).statusCode).toBe(401);
  });

  it('fora do motivo temporaria (senha provisória comum), a troca sem a senha atual é 400 em senha_atual', async () => {
    const m = await montar();
    m.adm.deve_trocar_senha = true;
    const r = await login(m, 'adm@exemplo.com', SENHA_DE_TESTE);
    const token = r.json<{ token_acesso: string }>().token_acesso;
    // o bloqueio da provisória: motivo provisoria, sem expira_em
    expect((await m.app.inject({ url: ROTA_TENANT, headers: bearer(token) })).json()).toEqual({ codigo: CODIGO_TROCAR_SENHA, mensagem: expect.any(String), motivo: 'provisoria' });
    const troca = await m.app.inject({ method: 'POST', url: '/v1/auth/senha', headers: bearer(token), payload: { senha_nova: SENHA_NOVA } });
    expect(troca.statusCode).toBe(400);
    expect(troca.json()).toMatchObject({ codigo: 'VALIDACAO', campos: { senha_atual: expect.any(String) } });
    expect(m.adm.deve_trocar_senha).toBe(true);
  });

  it('sessão comum (sem troca pendente): a troca sem a senha atual é 400 VALIDACAO em senha_atual', async () => {
    const m = await montar();
    const token = (await login(m, 'adm@exemplo.com', SENHA_DE_TESTE)).json<{ token_acesso: string }>().token_acesso;
    const troca = await m.app.inject({ method: 'POST', url: '/v1/auth/senha', headers: bearer(token), payload: { senha_nova: SENHA_NOVA } });
    expect(troca.statusCode).toBe(400);
    expect(troca.json()).toMatchObject({ codigo: 'VALIDACAO', campos: { senha_atual: expect.any(String) } });
  });
});

describe('T-0076: POST /v1/auth/esqueci (tenant)', () => {
  it('ADR 0021 §4: 202 idêntico, sem empresa, para conta existente, inexistente, inativa e de empresa suspensa; o argon2 roda em todas', async () => {
    const m = await montar();
    const casos = [' ADM@exemplo.com ', 'ninguem@exemplo.com', 'inativo@exemplo.com', 'susp@exemplo.com'];
    const respostas = [];
    for (const [i, email] of casos.entries()) {
      hashes.mockClear();
      const r = await esqueci(m, email, `198.51.100.${i + 1}`);
      expect(hashes).toHaveBeenCalledTimes(1);
      respostas.push(r);
    }
    for (const r of respostas) {
      expect(r.statusCode).toBe(202);
      expect(r.headers['cache-control']).toBe('no-store');
      expect(r.body).toBe(respostas[0]!.body);
    }
    expect(respostas[0]!.json()).toEqual({ mensagem: MENSAGEM_ESQUECI_NEUTRA });
    expect(MENSAGEM_ESQUECI_NEUTRA).toBe('Se o e-mail estiver cadastrado, enviamos as instruções.');
    await m.envio.esperar();
    // só a conta existente grava, audita e recebe
    expect(m.envio.enviados.map((e) => e.para)).toEqual(['adm@exemplo.com']);
    expect(m.repo.usuarios.filter((u) => u.senha_temporaria_hash).map((u) => u.id)).toEqual([ADM]);
    expect(m.auditoria.registros.map((a) => [a.acao, a.tenant_id, a.usuario_id, a.entidade_id])).toEqual([['core.usuario.senha_esquecida', TENANT, ADM, ADM]]);
    const [enviado] = m.envio.enviados;
    const temporaria = /Senha temporária: (\S+)/.exec(enviado!.texto)?.[1];
    expect(temporaria).toHaveLength(TAMANHO_SENHA_TEMPORARIA);
    expect(enviado!.assunto).toBe('Sua senha temporária do Macuxi ERP');
    // T-0111 + V1 (#1785): a mesma mensagem em HTML (modelo do design), com quebra limpa após `@` (`@<wbr>`); ADR 0021 §6: sem o código da empresa
    expect(enviado!.html).toContain('>adm@<wbr>exemplo.com</td>');
    expect(enviado!.texto).toContain('Vale por 72 horas');
    expect(enviado!.texto).toContain('E-mail: adm@exemplo.com');
    for (const parte of [enviado!.texto, enviado!.html]) {
      expect(parte).not.toContain('Código da empresa');
      expect(parte).not.toMatch(/AM2808/i);
    }
    expect(m.adm.senha_temporaria_hash).toMatch(/^\$argon2id\$/);
    expect(await conferirSenha(temporaria!, m.adm.senha_temporaria_hash!)).toBe(true);
    expect(m.adm.senha_temporaria_expira_em!.getTime() - INICIO.getTime()).toBe(H72);
    for (const r of respostas) expect(r.body).not.toContain(temporaria);
    // a temporária entregue entra (200), com a troca obrigatória
    expect((await login(m, 'adm@exemplo.com', temporaria!)).statusCode).toBe(200);
    expect(m.adm.deve_trocar_senha).toBe(true);
  });

  it('um pedido novo substitui o anterior: a primeira temporária deixa de valer', async () => {
    const m = await montar();
    await esqueci(m, 'adm@exemplo.com');
    await esqueci(m, 'adm@exemplo.com');
    await m.envio.esperar();
    const [primeira, segunda] = m.envio.enviados.map((e) => /Senha temporária: (\S+)/.exec(e.texto)![1]!);
    expect(primeira).not.toBe(segunda);
    expect((await login(m, 'adm@exemplo.com', primeira!)).statusCode).toBe(401);
    expect((await login(m, 'adm@exemplo.com', segunda!)).statusCode).toBe(200);
  });

  it('o envio só sai depois da resposta', async () => {
    const m = await montar();
    const r = await esqueci(m, 'adm@exemplo.com');
    expect(r.statusCode).toBe(202);
    expect(m.envio.enviados).toHaveLength(0);
    await m.envio.esperar();
    expect(m.envio.enviados).toHaveLength(1);
    expect(m.envio.enviados[0]!.depoisDaResposta).toBe(true);
  });

  it('429 por IP (20 a cada 15 min, só anti-spam) antes do banco: MuitasTentativasResposta com detalhes.retry_after_s, e no Retry-After', async () => {
    const m = await montar();
    for (let i = 0; i < 20; i++) expect((await esqueci(m, `p${i}@exemplo.com`)).statusCode).toBe(202);
    const aberturas = m.banco.aberturas.length;
    hashes.mockClear();
    const r = await esqueci(m, 'adm@exemplo.com');
    expect(r.statusCode).toBe(429);
    expect(r.json()).toEqual({ codigo: 'MUITAS_TENTATIVAS', mensagem: textoMuitasTentativas(900), detalhes: { retry_after_s: 900 } });
    expect(MuitasTentativasResposta.safeParse(r.json()).success).toBe(true);
    expect(r.headers['retry-after']).toBe('900');
    expect(m.banco.aberturas).toHaveLength(aberturas);
    expect(hashes).not.toHaveBeenCalled();
  });

  it('hotfix v0.3.16.1: sem limite por conta: a mesma conta pede de novo, de outro IP, sem 429', async () => {
    const m = await montar();
    for (let i = 0; i < 6; i++) expect((await esqueci(m, 'adm@exemplo.com', `198.51.100.${i + 10}`)).statusCode).toBe(202);
  });

  it('corpo inválido é 400 VALIDACAO só pelo e-mail; ADR 0021 §6: o campo empresa, qualquer que seja, é ignorado', async () => {
    const m = await montar();
    for (const [i, corpo] of [{ email: 'x' }, { empresa: 'MACUXI', email: 'x' }, {}].entries()) {
      const r = await m.app.inject({ method: 'POST', url: '/v1/auth/esqueci', headers: { 'cf-connecting-ip': `198.51.100.${200 + i}` }, payload: corpo });
      expect(r.statusCode).toBe(400);
      expect(r.json()).toMatchObject({ codigo: 'VALIDACAO' });
    }
    // empresa errada, de outra empresa, o código reservado ou nem texto: o pedido segue pelo e-mail
    for (const [i, empresa] of ['A', 'SP9999', 'MACUXI', 42].entries()) {
      const r = await m.app.inject({ method: 'POST', url: '/v1/auth/esqueci', headers: { 'cf-connecting-ip': `198.51.100.${210 + i}` }, payload: { empresa, email: 'adm@exemplo.com' } });
      expect(r.statusCode).toBe(202);
    }
    await m.envio.esperar();
    expect(m.envio.enviados.map((e) => e.para)).toEqual(Array(4).fill('adm@exemplo.com'));
  });

  it('nenhum e-mail nem temporária em log, nem quando o envio falha', async () => {
    const m = await montar();
    m.envio.falhar = true;
    await esqueci(m, 'adm@exemplo.com');
    await esqueci(m, EMAIL_SA, '203.0.113.9');
    // agendarEnvioEmail: 2 tentativas com 2 s entre elas; a falha final é um `warn` sem dado pessoal.
    await new Promise((r) => setTimeout(r, 2300));
    await m.envio.esperar();
    const texto = m.logs.join('\n');
    expect(texto).toContain('e-mail não enviado após as tentativas');
    expect(texto).not.toMatch(/exemplo\.com|Senha temporária/i);
  });

  describe('log do motivo e do envio (R-20261124-222933): código fixo, sem e-mail, empresa, temporária nem IP', () => {
    const IP = '198.51.100.77';
    /** Os objetos de log do pino com `evento`, na ordem. */
    const eventos = (m: Montado) =>
      m.logs.flatMap((l) => l.split('\n')).filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>).filter((o) => 'evento' in o);
    const semVazamento = (m: Montado, extras: string[] = []) => {
      const texto = m.logs.join('\n');
      const minusculo = texto.toLowerCase();
      for (const proibido of ['exemplo.com', 'am2808', 'am1234', 'xy9999', 'macuxi']) expect(minusculo).not.toContain(proibido);
      // o assunto do e-mail ("Senha temporária...") e a própria temporária
      for (const proibido of ['Senha temporária', ...extras]) expect(texto).not.toContain(proibido);
      // qualquer IPv4 (o do pedido incluído)
      expect(texto).not.toMatch(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/);
    };
    const motivos = (m: Montado) => eventos(m).filter((o) => o.evento === 'esqueci.sem_envio').map((o) => o.motivo);

    it('tenant: empresa suspensa, conta inexistente e conta inativa logam o motivo e nada sai', async () => {
      const m = await montar();
      await esqueci(m, 'susp@exemplo.com', '198.51.100.78');
      await esqueci(m, 'ninguem@exemplo.com', '198.51.100.79');
      await esqueci(m, 'inativo@exemplo.com', '198.51.100.80');
      await m.envio.esperar();
      expect(m.envio.enviados).toEqual([]);
      expect(motivos(m)).toEqual(['empresa_inexistente_ou_suspensa', 'conta_inexistente_ou_inativa', 'conta_inexistente_ou_inativa']);
      semVazamento(m);
    });

    it('superadmin (tela única e /config): e-mail sem conta ou conta inativa loga conta_inexistente_ou_inativa', async () => {
      const m = await montar();
      await esqueci(m, 'ninguem@exemplo.com', IP);
      await esqueciConfig(m, 'antigo@exemplo.com', '198.51.100.81');
      await m.envio.esperar();
      expect(m.envio.enviados).toEqual([]);
      expect(motivos(m)).toEqual(['conta_inexistente_ou_inativa', 'conta_inexistente_ou_inativa']);
      semVazamento(m);
    });

    it('e-mail desligado loga email_desligado nas duas rotas; superadmin sem o portal montado loga plataforma_indisponivel', async () => {
      const sem = await montar({ semEmail: true });
      await esqueci(sem, 'adm@exemplo.com', IP);
      await esqueci(sem, EMAIL_SA, '198.51.100.82');
      await esqueciConfig(sem, EMAIL_SA, '198.51.100.83');
      expect(motivos(sem)).toEqual(['email_desligado', 'email_desligado', 'email_desligado']);
      semVazamento(sem);
      const semPortal = await montar({ semPlataforma: true });
      expect((await esqueci(semPortal, EMAIL_SA, IP)).statusCode).toBe(202);
      expect(motivos(semPortal)).toEqual(['plataforma_indisponivel']);
      semVazamento(semPortal);
    });

    it('envio aceito: email.enviado com envio_id e nenhum sem_envio; a temporária não aparece em log', async () => {
      const m = await montar();
      await esqueci(m, 'adm@exemplo.com', IP);
      await esqueci(m, EMAIL_SA, '198.51.100.84');
      await m.envio.esperar();
      expect(m.envio.enviados).toHaveLength(2);
      expect(motivos(m)).toEqual([]);
      const enviados = eventos(m).filter((o) => o.evento === 'email.enviado');
      expect(enviados).toHaveLength(2);
      for (const o of enviados) expect(o.envio_id).toEqual(expect.stringMatching(/^[0-9a-f-]{36}$/));
      // A temporária vai só no texto do e-mail: nenhum pedaço dela no log.
      const temporarias = m.envio.enviados.map((e) => /\b([A-Za-z0-9]{18})\b/.exec(e.texto)?.[1]).filter((t): t is string => !!t);
      semVazamento(m, temporarias);
    });
  });

  it('GET /v1/auth/esqueci/situacao: true com a porta de e-mail; sem ela, false', async () => {
    const com = await montar();
    expect((await com.app.inject({ url: '/v1/auth/esqueci/situacao' })).json()).toEqual({ esqueci_disponivel: true });
    const sem = await montar({ semEmail: true });
    expect((await sem.app.inject({ url: '/v1/auth/esqueci/situacao' })).json()).toEqual({ esqueci_disponivel: false });
  });

  it('e-mail desligado: as rotas seguem montadas e respondem o mesmo 202 neutro, com o mesmo argon2, sem banco, sem temporária e sem envio', async () => {
    const sem = await montar({ semEmail: true });
    hashes.mockClear();
    const rs = [
      await esqueci(sem, 'adm@exemplo.com', '198.51.100.1'),
      await esqueci(sem, 'ninguem@exemplo.com', '198.51.100.2'),
      await esqueci(sem, EMAIL_SA, '198.51.100.3'),
      await esqueciConfig(sem, EMAIL_SA, '198.51.100.4'),
    ];
    for (const r of rs) {
      expect(r.statusCode).toBe(202);
      expect(r.json()).toEqual({ mensagem: MENSAGEM_ESQUECI_NEUTRA });
      expect(r.headers['cache-control']).toBe('no-store');
      expect(r.body).toBe(rs[0]!.body);
    }
    // O mesmo custo do pedido com e-mail: um argon2 por pedido, conta existente ou não.
    expect(hashes).toHaveBeenCalledTimes(rs.length);
    await sem.envio.esperar();
    expect(sem.envio.enviados).toEqual([]);
    expect(sem.banco.aberturas).toHaveLength(0);
    expect(sem.plataforma.chamadas).toEqual([]);
    expect(sem.adm.senha_temporaria_hash ?? null).toBeNull();
    expect(sem.sa).toMatchObject({ senha_temporaria_hash: null, senha_temporaria_expira_em: null });
  });

  it('e-mail desligado: o 429 por IP vale antes do 202 (e antes do argon2)', async () => {
    const sem = await montar({ semEmail: true });
    for (let i = 0; i < 20; i++) expect((await esqueci(sem, `p${i}@exemplo.com`)).statusCode).toBe(202);
    hashes.mockClear();
    const ip = await esqueci(sem, 'adm@exemplo.com');
    expect(ip.statusCode).toBe(429);
    expect(ip.json()).toEqual({ codigo: 'MUITAS_TENTATIVAS', mensagem: textoMuitasTentativas(900), detalhes: { retry_after_s: 900 } });
    expect(hashes).not.toHaveBeenCalled();
    expect(sem.banco.aberturas).toHaveLength(0);
    expect(sem.plataforma.chamadas).toEqual([]);
  });
});

describe('T-0076: tela única com o e-mail de superadmin (ADR 0021 §5)', () => {
  it('login pelo e-mail só de superadmin (sem diferenciar maiúsculas): 200 com destino config e o cookie do /config, sem o refresh do tenant', async () => {
    const m = await montar();
    const r = await login(m, ` ${EMAIL_SA.toUpperCase()} `, SENHA_DE_TESTE);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ expira_em: expect.any(String), destino: 'config' });
    expect(LoginResposta.parse(r.json())).toEqual(r.json());
    expect(r.cookies.find((c) => c.name === COOKIE_CONFIG)).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Strict', path: '/v1/plataforma' });
    expect(cookie(r, COOKIE_REFRESH)).toBeUndefined();
    const eu = await m.app.inject({ url: '/v1/plataforma/auth/eu', cookies: { [COOKIE_CONFIG]: cookie(r, COOKIE_CONFIG)! } });
    expect(eu.json()).toMatchObject({ superadmin: { id: SA, email: EMAIL_SA }, deve_trocar_senha: false });
  });

  it('v0.3.33: sem a função do e-mail (ou com falha no banco) o /eu do superadmin sai 200 sem o campo, e o log não tem o e-mail', async () => {
    const m = await montar();
    const r = await login(m, EMAIL_SA, SENHA_DE_TESTE);
    const lerEu = () => m.app.inject({ url: '/v1/plataforma/auth/eu', cookies: { [COOKIE_CONFIG]: cookie(r, COOKIE_CONFIG)! } });
    m.sa.email = 'fora-do-contrato';
    const fora = await lerEu();
    expect(fora.statusCode).toBe(200);
    expect(fora.json().superadmin).not.toHaveProperty('email');
    m.sa.email = EMAIL_SA;
    m.plataforma.semFuncaoEmail = true;
    const falha = await lerEu();
    expect(falha.statusCode).toBe(200);
    expect(falha.json().superadmin).toEqual({ id: SA, nome: m.sa.nome, perfil: 'superadmin' });
    const warn = m.logs.map((l) => JSON.parse(l) as Record<string, unknown>).filter((l) => l.msg === 'email do superadmin: leitura falhou; campo omitido');
    expect(warn).toHaveLength(1);
    expect(warn[0]).toMatchObject({ err_code: '42883' });
    expect(m.logs.join('\n')).not.toContain(EMAIL_SA);
  });

  it('o 401 é idêntico nos dois lados: tenant, superadmin com senha errada, superadmin sem conta, superadmin inativo', async () => {
    const m = await montar();
    const rs = [
      await login(m, 'adm@exemplo.com', 'errada-1'),
      await login(m, 'ninguem@exemplo.com', 'errada-1'),
      await login(m, EMAIL_SA, 'errada-1'),
      await login(m, 'ninguem@exemplo.com', 'errada-1'),
      await login(m, 'antigo@exemplo.com', SENHA_DE_TESTE),
    ];
    for (const r of rs) {
      expect(r.statusCode).toBe(401);
      expect(r.body).toBe(JSON.stringify(NEUTRO_401));
    }
  });

  it('o limite de login por IP vale nos dois lados: 10 falhas a cada 15 min, somadas; o login certo não conta', async () => {
    const m = await montar();
    for (let i = 0; i < 12; i++) expect((await login(m, i % 2 ? EMAIL_SA : 'adm@exemplo.com', SENHA_DE_TESTE, '192.0.2.1')).statusCode).toBe(200);
    for (let i = 0; i < 10; i++) expect((await login(m, `p${i}@exemplo.com`, 'errada-1', '192.0.2.1')).statusCode).toBe(401);
    expect((await login(m, EMAIL_SA, SENHA_DE_TESTE, '192.0.2.1')).json()).toMatchObject({ codigo: 'MUITAS_TENTATIVAS' });
    expect((await login(m, 'adm@exemplo.com', SENHA_DE_TESTE, '192.0.2.1')).statusCode).toBe(429);
    expect((await login(m, 'adm@exemplo.com', SENHA_DE_TESTE, '192.0.2.2')).statusCode).toBe(200);
    m.relogio.avancar(15 * 60_000);
    expect((await login(m, EMAIL_SA, SENHA_DE_TESTE, '192.0.2.1')).statusCode).toBe(200);
  });

  it('ADR 0021 §7 (opção A): o mesmo e-mail num usuário e no superadmin leva sempre ao BKO; a senha do superadmin é o 401 genérico; o esqueci vai ao usuário', async () => {
    const m = await montar();
    m.sa.senha_hash = await gerarHashSenha('Senha-do-superadmin-1', ARGON2_RAPIDO);
    m.repo.usuarios.push({ ...m.adm, id: '8c9d0e1f-2a3b-4c4d-9e5f-6a7b8c9d0e1f', email: EMAIL_SA });
    const bko = await login(m, EMAIL_SA, SENHA_DE_TESTE);
    expect(bko.statusCode).toBe(200);
    expect(bko.json()).toMatchObject({ destino: 'bko', token_acesso: expect.any(String) });
    expect(cookie(bko, COOKIE_REFRESH)).toBeDefined();
    expect(cookie(bko, COOKIE_CONFIG)).toBeUndefined();
    const doSuperadmin = await login(m, EMAIL_SA, 'Senha-do-superadmin-1');
    expect(doSuperadmin.statusCode).toBe(401);
    expect(doSuperadmin.body).toBe(JSON.stringify(NEUTRO_401));
    expect(cookie(doSuperadmin, COOKIE_CONFIG)).toBeUndefined();
    expect((await esqueci(m, EMAIL_SA)).statusCode).toBe(202);
    await m.envio.esperar();
    // a senha do superadmin nunca é conferida pela tela nesse caso: nenhuma função dele foi chamada
    expect(m.plataforma.chamadas).toEqual([]);
    expect(m.envio.enviados.map((e) => e.para)).toEqual([EMAIL_SA]);
    expect(m.repo.usuarios.find((u) => u.email === EMAIL_SA)!.senha_temporaria_hash).toMatch(/^\$argon2id\$/);
  });

  it('superadmin sem o CABECALHO_CSRF_CONFIG (ADR 0018 §5): o mesmo 401 neutro, sem banco e com o argon2; o tenant não exige o cabeçalho', async () => {
    const m = await montar();
    hashes.mockClear();
    const r = await login(m, EMAIL_SA, SENHA_DE_TESTE, '203.0.113.2', {});
    expect(r.statusCode).toBe(401);
    expect(r.body).toBe(JSON.stringify(NEUTRO_401));
    expect(cookie(r, COOKIE_CONFIG)).toBeUndefined();
    expect(m.plataforma.chamadas).toEqual([]);
    expect(m.sa.falhas_login).toBe(0);
    const errado = await login(m, EMAIL_SA, SENHA_DE_TESTE, '203.0.113.2', { [CABECALHO_CSRF_CONFIG]: '0' });
    expect(errado.body).toBe(JSON.stringify(NEUTRO_401));
    expect((await login(m, 'adm@exemplo.com', SENHA_DE_TESTE, '203.0.113.2', {})).statusCode).toBe(200);
  });

  it('superadmin com a temporária: 200 LoginResposta config com o cookie; as rotas do portal dão 403 SenhaATrocarResposta (motivo temporaria, expira_em); o segundo uso dá 401; a antiga vale', async () => {
    const m = await montar();
    await comTemporaria(m.sa);
    const fim = m.sa.senha_temporaria_expira_em!.toISOString();
    const r = await login(m, EMAIL_SA, TEMPORARIA);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ destino: 'config', expira_em: expect.any(String) });
    expect(LoginResposta.parse(r.json())).toEqual(r.json());
    expect(cookie(r, COOKIE_CONFIG)).toMatch(new RegExp(`^t${Date.parse(fim) / 1000}\\.`));
    const bloqueada = await m.app.inject({ url: ROTA_PORTAL, cookies: { [COOKIE_CONFIG]: cookie(r, COOKIE_CONFIG)! } });
    expect(bloqueada.statusCode).toBe(403);
    expect(bloqueada.json()).toEqual({ codigo: CODIGO_TROCAR_SENHA, mensagem: expect.any(String), motivo: 'temporaria', expira_em: fim });
    expect(SenhaATrocarResposta.parse(bloqueada.json())).toEqual(bloqueada.json());
    expect(m.plataforma.chamadas).toContain('superadmin_consumir_temporaria');
    expect(m.sa).toMatchObject({ senha_temporaria_hash: null, senha_temporaria_expira_em: null, deve_trocar_senha: true });
    const segundo = await login(m, EMAIL_SA, TEMPORARIA);
    expect(segundo.body).toBe(JSON.stringify(NEUTRO_401));
    expect((await login(m, EMAIL_SA, SENHA_DE_TESTE)).statusCode).toBe(200);
  });

  it('superadmin: troca com o motivo temporaria sem a senha atual; sessão comum com troca pendente ainda exige a atual', async () => {
    const m = await montar();
    await comTemporaria(m.sa);
    const r = await login(m, EMAIL_SA, TEMPORARIA);
    const cfg = { [COOKIE_CONFIG]: cookie(r, COOKIE_CONFIG)! };
    expect((await m.app.inject({ url: '/v1/plataforma/auth/eu', cookies: cfg })).json()).toMatchObject({ deve_trocar_senha: true, motivo_troca: 'temporaria' });
    // a sessão comum (senha antiga) com a troca pendente não tem o motivo
    const comum = await login(m, EMAIL_SA, SENHA_DE_TESTE);
    const semAtual = await m.app.inject({ method: 'POST', url: '/v1/plataforma/auth/senha', headers: csrf, cookies: { [COOKIE_CONFIG]: cookie(comum, COOKIE_CONFIG)! }, payload: { senha_nova: SENHA_NOVA } });
    expect(semAtual.statusCode).toBe(400);
    expect(semAtual.json()).toMatchObject({ codigo: 'VALIDACAO', campos: { senha_atual: expect.any(String) } });
    // a sessão comum com a troca pendente é a provisória no bloqueio
    expect((await m.app.inject({ url: ROTA_PORTAL, cookies: { [COOKIE_CONFIG]: cookie(comum, COOKIE_CONFIG)! } })).json()).toMatchObject({ motivo: 'provisoria' });
    const troca = await m.app.inject({ method: 'POST', url: '/v1/plataforma/auth/senha', headers: csrf, cookies: cfg, payload: { senha_nova: SENHA_NOVA } });
    expect(troca.statusCode).toBe(204);
    expect(m.plataforma.chamadas).toContain('superadmin_trocar_senha');
    expect(m.sa.deve_trocar_senha).toBe(false);
    expect((await login(m, EMAIL_SA, SENHA_NOVA)).statusCode).toBe(200);
  });

  it('superadmin: temporária vencida e temporária errada contam na trava; corrida perdida = 401 sem sessão', async () => {
    const m = await montar();
    await comTemporaria(m.sa, 60_000);
    m.relogio.avancar(60_000);
    expect((await login(m, EMAIL_SA, TEMPORARIA)).statusCode).toBe(401);
    expect(m.sa.falhas_login).toBe(1);
    expect(m.plataforma.chamadas).not.toContain('superadmin_consumir_temporaria');
    for (let i = 0; i < 4; i++) await login(m, EMAIL_SA, 'Temp-errada-9!');
    expect(m.sa.bloqueado_ate).not.toBeNull();
    // RN-CORE-15 (T-0111): travado = 423 CONTA_BLOQUEADA
    expect((await login(m, EMAIL_SA, SENHA_DE_TESTE)).statusCode).toBe(423);

    const c = await montar();
    await comTemporaria(c.sa);
    c.plataforma.perderCorrida = true;
    const r = await login(c, EMAIL_SA, TEMPORARIA);
    expect(r.body).toBe(JSON.stringify(NEUTRO_401));
    expect(c.plataforma.sessoes).toHaveLength(0);
    expect(c.sa.falhas_login).toBe(0);
  });

  it('esqueci com superadmin: o mesmo 202, grava pela superadmin_emitir_temporaria (id, hash, 72 h) e envia depois da resposta', async () => {
    const m = await montar();
    const existe = await esqueci(m, EMAIL_SA);
    expect(m.envio.enviados).toHaveLength(0);
    await m.envio.esperar();
    const naoExiste = await esqueci(m, 'ninguem@exemplo.com', '203.0.113.8');
    const inativo = await esqueci(m, 'antigo@exemplo.com', '203.0.113.9');
    const tenant = await esqueci(m, 'ninguem@exemplo.com', '203.0.113.10');
    for (const r of [existe, naoExiste, inativo]) {
      expect(r.statusCode).toBe(202);
      expect(r.body).toBe(tenant.body);
    }
    await m.envio.esperar();
    expect(m.envio.enviados.map((e) => [e.para, e.depoisDaResposta])).toEqual([[EMAIL_SA, true]]);
    expect(m.plataforma.chamadas.filter((f) => f === 'superadmin_emitir_temporaria')).toHaveLength(1);
    expect(m.sa.senha_temporaria_expira_em!.getTime() - INICIO.getTime()).toBe(H72);
    const temporaria = /Senha temporária: (\S+)/.exec(m.envio.enviados[0]!.texto)![1]!;
    expect((await login(m, EMAIL_SA, temporaria)).statusCode).toBe(200);
    expect(m.sa.deve_trocar_senha).toBe(true);
  });

  it('hotfix v0.3.16.1: superadmin pela tela única e pelo /config, sem limite por conta: o 4º pedido também é 202', async () => {
    const m = await montar();
    expect((await esqueci(m, EMAIL_SA, '198.51.100.1')).statusCode).toBe(202);
    expect((await esqueci(m, EMAIL_SA, '198.51.100.2')).statusCode).toBe(202);
    expect((await esqueciConfig(m, EMAIL_SA, '198.51.100.3')).statusCode).toBe(202);
    expect((await esqueciConfig(m, ` ${EMAIL_SA.toUpperCase()}`, '198.51.100.4')).statusCode).toBe(202);
  });

  it('POST /v1/plataforma/auth/esqueci exige o anti-CSRF e responde o mesmo 202 neutro', async () => {
    const m = await montar();
    expect((await m.app.inject({ method: 'POST', url: '/v1/plataforma/auth/esqueci', payload: { email: EMAIL_SA } })).statusCode).toBe(403);
    expect((await m.app.inject({ method: 'POST', url: '/v1/plataforma/auth/esqueci', headers: csrf, payload: { email: 'x' } })).statusCode).toBe(400);
    const r = await esqueciConfig(m, EMAIL_SA);
    expect(r.statusCode).toBe(202);
    expect(r.json()).toEqual({ mensagem: MENSAGEM_ESQUECI_NEUTRA });
  });
});

/**
 * Hotfix (regra do Alexandre: "Quando eu clicar em esqueci a senha, é para desbloquear o usuario. para eu tentar com a
 * senha temporaria"); regras: `auth/servico.ts`; dublê do superadmin segue a 0051 e a 0033.
 */
describe('hotfix: a temporária entra com a conta travada e zera a trava', () => {
  const TRAVA_MS = 15 * 60_000;
  let ipN = 0;
  const ip = () => `198.18.0.${++ipN}`;
  const travar = (conta: { falhas_login: number; bloqueado_ate: Date | null }) => {
    conta.falhas_login = 5;
    conta.bloqueado_ate = new Date(INICIO.getTime() + TRAVA_MS);
    return conta.bloqueado_ate;
  };

  it('hotfix v0.3.16.1 (RN-CORE-15): com o IP no limite, a temporária válida ENTRA e desbloqueia; a senha atual certa e a errada dão 429; a temporária certa não soma no IP', async () => {
    const m = await montar();
    await comTemporaria(m.adm);
    travar(m.adm);
    const preso = ip();
    for (let i = 0; i < 10; i++) await login(m, `outro-${i}@exemplo.com`, 'errada', preso);
    const atual = await login(m, 'adm@exemplo.com', SENHA_DE_TESTE, preso);
    expect(atual.statusCode).toBe(429);
    expect(MuitasTentativasResposta.safeParse(atual.json()).success).toBe(true);
    expect((await login(m, 'adm@exemplo.com', 'Temp-errada-9!', preso)).statusCode).toBe(429);
    expect(m.adm.falhas_login).toBe(5); // a recusa do limite não soma falha na conta
    const r = await login(m, 'adm@exemplo.com', TEMPORARIA, preso);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ destino: 'bko', desbloqueou: true });
    expect(m.adm).toMatchObject({ falhas_login: 0, bloqueado_ate: null, senha_temporaria_hash: null });
    await comTemporaria(m.adm);
    const livre = ip();
    for (let i = 0; i < 9; i++) await login(m, `mais-${i}@exemplo.com`, 'errada', livre);
    expect((await login(m, 'adm@exemplo.com', TEMPORARIA, livre)).statusCode).toBe(200);
    expect((await login(m, 'ainda@exemplo.com', 'errada', livre)).statusCode).toBe(401); // a 10ª falha: a temporária certa não contou
    expect((await login(m, 'ainda@exemplo.com', 'errada', livre)).statusCode).toBe(429);
  });

  it('tenant travado com a temporária vigente: 200 bko com a troca de motivo temporaria; a trava e a temporária zeram', async () => {
    const m = await montar();
    await comTemporaria(m.adm);
    travar(m.adm);
    const fim = m.adm.senha_temporaria_expira_em!.toISOString();
    const r = await login(m, 'adm@exemplo.com', TEMPORARIA, ip());
    expect(r.statusCode).toBe(200);
    expect(LoginResposta.parse(r.json())).toMatchObject({ destino: 'bko' });
    expect(m.adm).toMatchObject({ falhas_login: 0, bloqueado_ate: null, senha_temporaria_hash: null, senha_temporaria_expira_em: null, deve_trocar_senha: true });
    const token = r.json<{ token_acesso: string }>().token_acesso;
    expect((await m.app.inject({ url: ROTA_TENANT, headers: bearer(token) })).json()).toEqual({ codigo: CODIGO_TROCAR_SENHA, mensagem: expect.any(String), motivo: 'temporaria', expira_em: fim });
  });

  it('RN-CORE-15: tenant travado: a senha atual certa, a temporária errada, a vencida e a conta sem temporária dão o mesmo 423, sem somar falha nem estender a trava', async () => {
    const m = await montar();
    const ate = travar(m.adm);
    const semTemporaria = await login(m, 'adm@exemplo.com', TEMPORARIA, ip());
    expect(semTemporaria.statusCode).toBe(423);
    expect(ContaBloqueadaResposta.parse(semTemporaria.json())).toEqual(semTemporaria.json());
    await comTemporaria(m.adm, 60_000);
    const atual = await login(m, 'adm@exemplo.com', SENHA_DE_TESTE, ip());
    const errada = await login(m, 'adm@exemplo.com', 'Temp-errada-9!', ip());
    m.relogio.avancar(60_000);
    const vencida = await login(m, 'adm@exemplo.com', TEMPORARIA, ip());
    for (const r of [atual, errada, vencida]) {
      expect(r.statusCode).toBe(423);
      expect(r.body).toBe(semTemporaria.body);
    }
    expect(m.adm).toMatchObject({ falhas_login: 5, bloqueado_ate: ate, deve_trocar_senha: false });
    expect(m.adm.senha_temporaria_hash).toBeTruthy();
    expect(m.repo.sessoes).toHaveLength(0);
  });

  it('superadmin travado com a temporária vigente: 200 config com a troca de motivo temporaria; a trava e a temporária zeram', async () => {
    const m = await montar();
    await comTemporaria(m.sa);
    travar(m.sa);
    const fim = m.sa.senha_temporaria_expira_em!.toISOString();
    const r = await login(m, EMAIL_SA, TEMPORARIA, ip());
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ destino: 'config', expira_em: expect.any(String), desbloqueou: true });
    expect(m.sa).toMatchObject({ falhas_login: 0, bloqueado_ate: null, senha_temporaria_hash: null, senha_temporaria_expira_em: null, deve_trocar_senha: true });
    const bloqueada = await m.app.inject({ url: ROTA_PORTAL, cookies: { [COOKIE_CONFIG]: cookie(r, COOKIE_CONFIG)! } });
    expect(bloqueada.json()).toEqual({ codigo: CODIGO_TROCAR_SENHA, mensagem: expect.any(String), motivo: 'temporaria', expira_em: fim });
  });

  it('RN-CORE-15: superadmin travado: a senha atual certa, a temporária errada, a vencida e a conta sem temporária dão o mesmo 423 CONTA_BLOQUEADA, sem somar falha nem estender a trava', async () => {
    const m = await montar();
    const ate = travar(m.sa);
    const semTemporaria = await login(m, EMAIL_SA, TEMPORARIA, ip());
    await comTemporaria(m.sa, 60_000);
    const atual = await login(m, EMAIL_SA, SENHA_DE_TESTE, ip());
    const errada = await login(m, EMAIL_SA, 'Temp-errada-9!', ip());
    m.relogio.avancar(60_000);
    const vencida = await login(m, EMAIL_SA, TEMPORARIA, ip());
    expect(ContaBloqueadaResposta.parse(semTemporaria.json())).toEqual(semTemporaria.json());
    for (const r of [semTemporaria, atual, errada, vencida]) {
      expect(r.statusCode).toBe(423);
      expect(r.body).toBe(semTemporaria.body);
      expect(cookie(r, COOKIE_CONFIG)).toBeUndefined();
    }
    expect(m.sa).toMatchObject({ falhas_login: 5, bloqueado_ate: ate, deve_trocar_senha: false });
    expect(m.plataforma.chamadas).not.toContain('superadmin_registrar_falha');
    expect(m.plataforma.chamadas).not.toContain('superadmin_consumir_temporaria');
    expect(m.plataforma.sessoes).toHaveLength(0);
  });
});

describe('v0.3.33 (T-0140): menu Acesso, GET /v1/plataforma/equipe e as permissões do /auth/eu', () => {
  const lerEquipe = (m: Montado, cookieConfig?: string) =>
    m.app.inject({ url: '/v1/plataforma/equipe', ...(cookieConfig ? { cookies: { [COOKIE_CONFIG]: cookieConfig } } : {}) });

  it('sem sessão é 401; com sessão, a lista no contrato EquipeMacuxi, com no-store, situação e último acesso, sem hash', async () => {
    const m = await montar();
    expect((await lerEquipe(m)).statusCode).toBe(401);
    const cfg = cookie(await login(m, EMAIL_SA, SENHA_DE_TESTE), COOKIE_CONFIG)!;
    m.plataforma.ultimoAcesso.set(SA, new Date('2026-11-23T14:00:00Z'));
    m.sa.bloqueado_ate = new Date(INICIO.getTime() + 60_000);
    const r = await lerEquipe(m, cfg);
    expect(r.statusCode).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(EquipeMacuxi.parse(r.json())).toEqual(r.json());
    expect(r.json()).toEqual({
      usuarios: [
        { id: SA, nome: 'Operação', email: EMAIL_SA, situacao: 'bloqueado', perfil: 'superadmin', ultimo_acesso_em: '2026-11-23T14:00:00.000Z' },
        { id: SA_INATIVO, nome: 'Operação', email: 'antigo@exemplo.com', situacao: 'inativo', perfil: 'superadmin', ultimo_acesso_em: null },
      ],
    });
    for (const proibido of ['senha_hash', 'senha_temporaria', 'totp', 'mfa', 'segredo', 'em_breve']) expect(r.body).not.toContain(proibido);
  });

  it('troca de senha pendente é 403 TROCAR_SENHA, sem ler a equipe', async () => {
    const m = await montar();
    m.sa.deve_trocar_senha = true;
    const cfg = cookie(await login(m, EMAIL_SA, SENHA_DE_TESTE), COOKIE_CONFIG)!;
    const r = await lerEquipe(m, cfg);
    expect(r.statusCode).toBe(403);
    expect(r.json().codigo).toBe(CODIGO_TROCAR_SENHA);
    expect(m.plataforma.chamadas.filter((nome) => nome.startsWith('equipe_listar'))).toEqual([]);
  });

  it('falha do banco (0158 ausente) é 500 ERRO_INTERNO; o log não tem nome nem e-mail da equipe', async () => {
    const m = await montar();
    const cfg = cookie(await login(m, EMAIL_SA, SENHA_DE_TESTE), COOKIE_CONFIG)!;
    expect((await lerEquipe(m, cfg)).statusCode).toBe(200);
    m.plataforma.equipeFalha = true;
    const r = await lerEquipe(m, cfg);
    expect(r.statusCode).toBe(500);
    expect(r.json().codigo).toBe('ERRO_INTERNO');
    const tudo = m.logs.join('\n');
    expect(tudo).toContain('"modulo":"plataforma"');
    for (const proibido of [EMAIL_SA, 'antigo@exemplo.com', 'Operação']) expect(tudo).not.toContain(proibido);
  });

  it('o /auth/eu do superadmin traz o perfil e as três permissões (PERMISSOES_SUPERADMIN), no contrato EuPlataforma', async () => {
    const m = await montar();
    const cfg = cookie(await login(m, EMAIL_SA, SENHA_DE_TESTE), COOKIE_CONFIG)!;
    const eu = (await m.app.inject({ url: '/v1/plataforma/auth/eu', cookies: { [COOKIE_CONFIG]: cfg } })).json();
    expect(eu.permissoes).toEqual([...PERMISSOES_SUPERADMIN]);
    expect(eu.superadmin.perfil).toBe('superadmin');
    expect(EuPlataforma.parse(eu)).toEqual(eu);
  });

  it('T-0165: o Analista lê a lista com e-mail e sem o perfil dos membros; o /eu segue a matriz vigente, lida a cada chamada', async () => {
    const m = await montar();
    m.sa.perfil = 'consulta_equipe';
    const cfg = cookie(await login(m, EMAIL_SA, SENHA_DE_TESTE), COOKIE_CONFIG)!;
    const r = await lerEquipe(m, cfg);
    expect(r.statusCode, r.body).toBe(200);
    for (const u of r.json<EquipeMacuxi>().usuarios) {
      expect(u).not.toHaveProperty('perfil');
      expect(u.email).toBeDefined();
    }
    const eu = (await m.app.inject({ url: '/v1/plataforma/auth/eu', cookies: { [COOKIE_CONFIG]: cfg } })).json();
    expect(eu.superadmin.perfil).toBe('consulta_equipe');
    expect(eu.permissoes).toEqual(['plataforma.empresas', 'plataforma.integracoes', 'plataforma.acesso', 'plataforma.auditoria', 'plataforma.notificacoes']);
    expect(eu.matriz).toEqual(MATRIZ_PADRAO_PLATAFORMA.consulta_equipe);
    // O Master desliga Empresas do Analista: a rota de Empresas (plugin de plataforma) recusa na próxima chamada, sem executar.
    m.sa.matriz = { ...MATRIZ_PADRAO_PLATAFORMA.consulta_equipe, empresas: { ver: false, criar: false, editar: false, inativar: false } };
    const empresas = await m.app.inject({ url: ROTA_PORTAL, cookies: { [COOKIE_CONFIG]: cfg } });
    expect(empresas.statusCode).toBe(403);
    expect(empresas.json().codigo).toBe('PERFIL_SEM_PERMISSAO');
    // Promovida no banco: a mesma sessão (aqui, o dublê não revoga) passa na próxima chamada, sem cache do perfil.
    m.sa.perfil = 'superadmin';
    expect((await m.app.inject({ url: ROTA_PORTAL, cookies: { [COOKIE_CONFIG]: cfg } })).statusCode).toBe(200);
  });
});
