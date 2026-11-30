/**
 * T-0140-B: gestão da equipe de plataforma no menu Acesso (`/v1/plataforma/equipe*`), com um dublê das funções da 0093
 * (pelo nome da função no SQL, com as assinaturas fixadas no briefing) e o rollback da transação simulado. Sem Postgres:
 * o banco de verdade (concorrência, revogação, auditoria) fica no equipe-gestao.db.test.ts. Dados fictícios.
 */
import { Writable } from 'node:stream';
import {
  AuditoriaEquipe,
  CABECALHO_CSRF_CONFIG,
  caminhoEquipeComId,
  CAMINHOS_EQUIPE_PLATAFORMA,
  CODIGO_EMAIL_EQUIPE_EM_USO,
  CODIGOS_IDEMPOTENCIA,
  CODIGO_ULTIMO_ADMIN_EQUIPE,
  COOKIE_CONFIG,
  CriarUsuarioEquipeResposta,
  EquipeMacuxi,
  EuPlataforma,
  MENSAGEM_EMAIL_EQUIPE_EM_USO,
  MENSAGEM_ULTIMO_ADMIN_EQUIPE,
  PREFIXO_PLATAFORMA,
  sha256Hex,
  type BancoPlataformaComLogin,
  type PerfilPlataforma,
  type Transacao,
} from '@macuxierp/platform-sdk';
import { AuditoriaMemoria, BancoMemoria, FilaDeTrabalhosMemoria, OutboxMemoria, RelogioFixo } from '@macuxierp/platform-sdk/testes';
import type { InjectOptions } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { criarApp } from './app';
import { ARGON2_RAPIDO, JWT_SEGREDO_DE_TESTE } from './apoio-teste';
import { RepositorioAuthMemoria } from './auth/repositorio-memoria';
import { CONFIG_AUTH_PADRAO } from './auth/servico';
import { SQLSTATES_EQUIPE } from './plataforma/erros';

const ADM = '6e7f8a9b-0c1d-4e2f-8a3b-5c6d7e8f9a0b';
const CONSULTA = '5d6e7f8a-9b0c-4d1e-8f2a-4b5c6d7e8f9a';
const INICIO = new Date('2026-11-30T15:00:00Z');
const TOKEN_ADM = 'a'.repeat(43);
const TOKEN_CONSULTA = 'c'.repeat(43);
const CSRF = { [CABECALHO_CSRF_CONFIG]: '1' };
const URL = (c: string) => `${PREFIXO_PLATAFORMA}${c}`;

interface Conta {
  id: string;
  nome: string;
  email: string;
  perfil: PerfilPlataforma;
  ativo: boolean;
  deve_trocar_senha: boolean;
  senha_hash: string;
}
interface Evento {
  id: string;
  acao: string;
  ator_id: string;
  alvo_id: string;
  request_id: string;
  ocorrido_em: Date;
  antes: { perfil: PerfilPlataforma; ativo: boolean } | null;
  depois: { perfil: PerfilPlataforma; ativo: boolean };
}
interface Estado {
  contas: Conta[];
  sessoes: { token_hash: string; sessao_id: string; superadmin_id: string; revogada: boolean }[];
  idem: Record<string, { hash: string; status: number | null; resposta: unknown; concluida: boolean }>;
  eventos: Evento[];
}

const pg = (code: string, message: string) => Object.assign(new Error(message), { code });

/** Dublê da 0093: guarda do ator, último administrador, e-mail normalizado, revogação e auditoria; rollback no erro. */
class BancoEquipeDuble implements BancoPlataformaComLogin {
  estado: Estado;
  readonly chamadas: string[] = [];
  /** D1: roda uma vez antes da próxima função (a outra requisição que ganhou a corrida entre a checagem e a leitura). */
  antesDaProxima: (() => void) | null = null;
  private ator: string | null = null;
  private seq = 0;

  constructor(contas: Conta[]) {
    this.estado = {
      contas,
      sessoes: [
        { token_hash: sha256Hex(TOKEN_ADM), sessao_id: '90000000-0000-4000-8000-000000000001', superadmin_id: ADM, revogada: false },
        { token_hash: sha256Hex(TOKEN_CONSULTA), sessao_id: '90000000-0000-4000-8000-000000000002', superadmin_id: CONSULTA, revogada: false },
      ],
      idem: {},
      eventos: [],
    };
  }

  conta(id: unknown): Conta | undefined {
    return this.estado.contas.find((c) => c.id === id);
  }

  private exigirAtor(perfil?: PerfilPlataforma): Conta {
    const a = this.conta(this.ator);
    if (!a || !a.ativo) throw pg('MXS01', 'sessão de superadmin inválida');
    if (perfil && a.perfil !== perfil) throw pg(SQLSTATES_EQUIPE.semPermissao, 'sem permissão');
    return a;
  }

  private novoId(): string {
    this.seq += 1;
    return `7${String(this.seq).padStart(7, '0')}-0000-4000-8000-000000000000`;
  }

  private auditar(acao: string, alvo: Conta, antes: Evento['antes'], request_id: string) {
    this.estado.eventos.push({ id: this.novoId(), acao, ator_id: this.ator!, alvo_id: alvo.id, request_id, ocorrido_em: INICIO, antes, depois: { perfil: alvo.perfil, ativo: alvo.ativo } });
  }

  private revogar(id: string) {
    for (const s of this.estado.sessoes) if (s.superadmin_id === id) s.revogada = true;
  }

  private exigirOutroAdmin(alvo: Conta, depois: { perfil: PerfilPlataforma; ativo: boolean }) {
    const restantes = this.estado.contas.filter((c) => c.ativo && c.perfil === 'superadmin' && c.id !== alvo.id).length;
    if (alvo.ativo && alvo.perfil === 'superadmin' && !(depois.ativo && depois.perfil === 'superadmin') && restantes === 0) {
      throw pg(SQLSTATES_EQUIPE.ultimoAdmin, 'último administrador');
    }
  }

  private readonly tx: Transacao = {
    consultar: async <L,>(sql: string, p: readonly unknown[] = []): Promise<L[]> => {
      const funcao = /plataforma\.(\w+)\(/.exec(sql)?.[1] ?? sql;
      this.chamadas.push(funcao);
      if (funcao.startsWith('equipe_') && this.antesDaProxima) {
        const corrida = this.antesDaProxima;
        this.antesDaProxima = null;
        corrida();
      }
      const e = this.estado;
      switch (funcao) {
        case 'superadmin_sessao_por_token': {
          const s = e.sessoes.find((x) => x.token_hash === p[0] && !x.revogada);
          const c = s && this.conta(s.superadmin_id);
          if (!s || !c?.ativo) return [];
          return [{ sessao_id: s.sessao_id, superadmin_id: c.id, nome: c.nome, deve_trocar_senha: c.deve_trocar_senha, expira_em: new Date(INICIO.getTime() + 3_600_000), perfil: c.perfil }] as L[];
        }
        case 'superadmin_email_da_sessao':
          return [{ email: this.exigirAtor().email }] as L[];
        case 'equipe_listar': {
          // 0093: os dois perfis; o perfil dos membros só quando o ator é superadmin
          const admin = this.exigirAtor().perfil === 'superadmin';
          return [...e.contas]
            .sort((a, b) => a.nome.localeCompare(b.nome))
            .map((c) => ({ id: c.id, nome: c.nome, email: c.email, situacao: !c.ativo ? 'inativo' : c.deve_trocar_senha ? 'troca_de_senha' : 'ativo', ultimo_acesso: null, perfil: admin ? c.perfil : null, senha_hash: c.senha_hash })) as L[];
        }
        case 'equipe_criar': {
          this.exigirAtor('superadmin');
          const [nome, email, perfil, senha_hash, request_id] = p as [string, string, PerfilPlataforma, string, string];
          const normal = email.trim().toLowerCase();
          if (e.contas.some((c) => c.email.trim().toLowerCase() === normal)) throw pg(SQLSTATES_EQUIPE.emailEmUso, `e-mail ${normal} em uso`);
          const c: Conta = { id: this.novoId(), nome, email: normal, perfil, ativo: true, deve_trocar_senha: true, senha_hash };
          e.contas.push(c);
          this.auditar('plataforma.equipe.criar', c, null, request_id);
          return [{ id: c.id }] as L[];
        }
        case 'equipe_editar': {
          this.exigirAtor('superadmin');
          const [id, nome, perfil, request_id] = p as [string, string | null, PerfilPlataforma | null, string];
          const alvo = this.conta(id);
          if (!alvo) throw pg('P0002', 'não encontrado');
          const antes = { perfil: alvo.perfil, ativo: alvo.ativo };
          if (perfil) this.exigirOutroAdmin(alvo, { perfil, ativo: alvo.ativo });
          if (nome) alvo.nome = nome;
          if (perfil) {
            if (alvo.perfil === 'consulta_equipe' && perfil === 'superadmin') this.revogar(alvo.id);
            alvo.perfil = perfil;
          }
          this.auditar('plataforma.equipe.editar', alvo, antes, request_id);
          return [];
        }
        case 'equipe_situacao': {
          this.exigirAtor('superadmin');
          const [id, ativo, request_id] = p as [string, boolean, string];
          const alvo = this.conta(id);
          if (!alvo) throw pg('P0002', 'não encontrado');
          const antes = { perfil: alvo.perfil, ativo: alvo.ativo };
          this.exigirOutroAdmin(alvo, { perfil: alvo.perfil, ativo });
          alvo.ativo = ativo;
          if (!ativo) this.revogar(alvo.id);
          this.auditar('plataforma.equipe.situacao', alvo, antes, request_id);
          return [];
        }
        case 'equipe_auditoria':
          this.exigirAtor('superadmin');
          return [...e.eventos].reverse().slice(0, Number(p[0])) as L[];
        case 'idem_plataforma_reservar': {
          const [chave, rota, hash] = p as [string, string, string];
          const k = `${rota} ${chave}`;
          const r = e.idem[k];
          if (!r) {
            e.idem[k] = { hash, status: null, resposta: null, concluida: false };
            return [{ situacao: 'nova', status: null, resposta: null, sem_corpo: true }] as L[];
          }
          if (r.hash !== hash) return [{ situacao: 'conflito', status: null, resposta: null, sem_corpo: true }] as L[];
          if (!r.concluida) return [{ situacao: 'em_andamento', status: null, resposta: null, sem_corpo: true }] as L[];
          return [{ situacao: 'concluida', status: r.status, resposta: r.resposta, sem_corpo: r.resposta === null }] as L[];
        }
        case 'idem_plataforma_concluir': {
          const [chave, rota, status, corpo] = p as [string, string, number, string | null];
          Object.assign(e.idem[`${rota} ${chave}`]!, { status, resposta: corpo === null ? null : JSON.parse(corpo), concluida: true });
          return [];
        }
        default:
          throw new Error(`dublê: função não esperada (${funcao})`);
      }
    },
  };

  antesDaSessao<R>(fn: (tx: Transacao) => Promise<R>): Promise<R> {
    return this.transacao(null, fn);
  }
  comPlataforma<R>(s: { superadmin_id: string }, fn: (tx: Transacao) => Promise<R>): Promise<R> {
    return this.transacao(s.superadmin_id, fn);
  }
  private async transacao<R>(ator: string | null, fn: (tx: Transacao) => Promise<R>): Promise<R> {
    const antes = structuredClone(this.estado);
    this.ator = ator;
    try {
      return await fn(this.tx);
    } catch (e) {
      this.estado = antes;
      throw e;
    } finally {
      this.ator = null;
    }
  }
}

const apps: { close(): Promise<unknown> }[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((a) => a.close()));
});

async function montar() {
  const contas: Conta[] = [
    { id: ADM, nome: 'Ana Administração', email: 'ana@exemplo.com', perfil: 'superadmin', ativo: true, deve_trocar_senha: false, senha_hash: '$argon2id$dublê' },
    { id: CONSULTA, nome: 'Caio Consulta', email: 'caio@exemplo.com', perfil: 'consulta_equipe', ativo: true, deve_trocar_senha: false, senha_hash: '$argon2id$dublê' },
  ];
  const plataforma = new BancoEquipeDuble(contas);
  const relogio = new RelogioFixo(INICIO);
  const logs: string[] = [];
  const app = await criarApp({
    versao: '0.3.35',
    auth: { ...CONFIG_AUTH_PADRAO, jwtSegredo: JWT_SEGREDO_DE_TESTE, argon2: ARGON2_RAPIDO },
    cookieSeguro: true,
    banco: new BancoMemoria(),
    repoAuth: new RepositorioAuthMemoria(() => relogio.agora()),
    licencas: { ler: async () => [] },
    outbox: new OutboxMemoria(),
    auditoria: new AuditoriaMemoria(),
    trabalhos: new FilaDeTrabalhosMemoria(),
    relogio,
    modulos: [],
    plataforma: { banco: plataforma, plugins: [], segredoBff: null },
    logger: { level: 'info', stream: new Writable({ write: (c, _e, cb) => (logs.push(String(c)), cb()) }) },
  });
  apps.push(app);
  const chamar = (token: string | null, p: InjectOptions) =>
    app.inject({ ...p, headers: { ...CSRF, ...(p.headers ?? {}) }, ...(token ? { cookies: { [COOKIE_CONFIG]: token } } : {}) });
  return { app, plataforma, chamar, logs };
}

const C = CAMINHOS_EQUIPE_PLATAFORMA;
const novo = { nome: 'Bia Nova', email: '  Bia.Nova@Exemplo.com ', perfil: 'consulta_equipe' };
const criar = (m: Awaited<ReturnType<typeof montar>>, token: string | null, chave = 'chave-0001', payload: object = novo) =>
  m.chamar(token, { method: 'POST', url: URL(C.criar), headers: { 'idempotency-key': chave }, payload });

describe('T-0140-B: POST /v1/plataforma/equipe (criar)', () => {
  it('superadmin cria: 201 no contrato, no-store, e-mail normalizado, troca pendente; o reenvio com a mesma chave é 409 sem a senha e sem outra conta', async () => {
    const m = await montar();
    const r = await criar(m, TOKEN_ADM);
    expect(r.statusCode, r.body).toBe(201);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.headers.pragma).toBe('no-cache');
    const corpo = CriarUsuarioEquipeResposta.parse(r.json());
    expect(corpo.usuario).toMatchObject({ nome: 'Bia Nova', email: 'bia.nova@exemplo.com', perfil: 'consulta_equipe', situacao: 'troca_de_senha', ultimo_acesso_em: null });
    expect(r.body).not.toContain('$argon2');
    const conta = m.plataforma.conta(corpo.usuario.id)!;
    expect(conta.senha_hash).toMatch(/^\$argon2id\$/);
    expect(conta.senha_hash).not.toContain(corpo.senha_provisoria);

    const repetido = await criar(m, TOKEN_ADM);
    expect(repetido.statusCode).toBe(409);
    // W2: o reenvio tem código próprio, distinto do e-mail em uso (CODIGO_EMAIL_EQUIPE_EM_USO)
    expect(repetido.json()).toMatchObject({ codigo: 'CONFLITO', detalhes: { codigo: CODIGOS_IDEMPOTENCIA.jaAtendido } });
    expect(repetido.body).not.toContain(corpo.senha_provisoria);
    expect(m.plataforma.estado.contas).toHaveLength(3);
    expect(m.plataforma.estado.eventos.map((e) => e.acao)).toEqual(['plataforma.equipe.criar']);
    expect(m.logs.join('\n')).not.toContain(corpo.senha_provisoria);
    for (const proibido of ['bia.nova@exemplo.com', 'Bia Nova']) expect(m.logs.join('\n')).not.toContain(proibido);
  });

  it('sem Idempotency-Key é 400; e-mail repetido (caixa e espaços) é 409 com o código do e-mail, sem gravar', async () => {
    const m = await montar();
    const sem = await m.chamar(TOKEN_ADM, { method: 'POST', url: URL(C.criar), payload: novo });
    expect(sem.statusCode).toBe(400);
    const r = await criar(m, TOKEN_ADM, 'chave-0002', { ...novo, email: ' CAIO@exemplo.COM' });
    expect(r.statusCode).toBe(409);
    expect(r.json()).toMatchObject({ codigo: 'CONFLITO', mensagem: MENSAGEM_EMAIL_EQUIPE_EM_USO, detalhes: { codigo: CODIGO_EMAIL_EQUIPE_EM_USO } });
    expect(r.body).not.toContain('caio@exemplo.com');
    expect(m.plataforma.estado.contas).toHaveLength(2);
    expect(m.plataforma.estado.idem).toEqual({});
  });

  it('consulta_equipe é 403 PERFIL_SEM_PERMISSAO antes do corpo e da chave; sem sessão (ou só com JWT de tenant) é 401; nada é gravado', async () => {
    const m = await montar();
    const r = await criar(m, TOKEN_CONSULTA, 'chave-0003', { lixo: true });
    expect(r.statusCode).toBe(403);
    expect(r.json().codigo).toBe('PERFIL_SEM_PERMISSAO');
    expect((await criar(m, null)).statusCode).toBe(401);
    const jwt = await m.chamar(null, { method: 'POST', url: URL(C.criar), headers: { authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.e30.x', 'idempotency-key': 'k-jwt-01' }, payload: novo });
    expect(jwt.statusCode).toBe(401);
    expect(m.plataforma.estado.contas).toHaveLength(2);
    expect(m.plataforma.chamadas).not.toContain('equipe_criar');
    expect(m.plataforma.chamadas).not.toContain('idem_plataforma_reservar');
  });

  it('sem o cabeçalho anti-CSRF é 403 ORIGEM_RECUSADA', async () => {
    const m = await montar();
    const r = await m.app.inject({ method: 'POST', url: URL(C.criar), headers: { 'idempotency-key': 'chave-0004' }, cookies: { [COOKIE_CONFIG]: TOKEN_ADM }, payload: novo });
    expect(r.statusCode).toBe(403);
    expect(r.json().codigo).toBe('ORIGEM_RECUSADA');
  });
});

describe('T-0140-B: PATCH /equipe/:id e POST /equipe/:id/situacao', () => {
  it('edita nome e perfil (e-mail fixo: campo a mais é 400); consulta é 403; último administrador é 409 ULTIMO_ADMIN_EQUIPE sem gravar', async () => {
    const m = await montar();
    const url = URL(caminhoEquipeComId(C.editar, CONSULTA));
    const email = await m.chamar(TOKEN_ADM, { method: 'PATCH', url, payload: { email: 'outro@exemplo.com' } });
    expect(email.statusCode).toBe(400);
    const r = await m.chamar(TOKEN_ADM, { method: 'PATCH', url, payload: { nome: 'Caio Renomeado' } });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.json()).toMatchObject({ id: CONSULTA, nome: 'Caio Renomeado', email: 'caio@exemplo.com', perfil: 'consulta_equipe' });

    const negado = await m.chamar(TOKEN_CONSULTA, { method: 'PATCH', url: URL(caminhoEquipeComId(C.editar, ADM)), payload: { perfil: 'consulta_equipe' } });
    expect(negado.statusCode).toBe(403);

    const ultimo = await m.chamar(TOKEN_ADM, { method: 'PATCH', url: URL(caminhoEquipeComId(C.editar, ADM)), payload: { perfil: 'consulta_equipe' } });
    expect(ultimo.statusCode).toBe(409);
    expect(ultimo.json()).toMatchObject({ codigo: CODIGO_ULTIMO_ADMIN_EQUIPE, mensagem: MENSAGEM_ULTIMO_ADMIN_EQUIPE });
    expect(m.plataforma.conta(ADM)!.perfil).toBe('superadmin');
    const inativar = await m.chamar(TOKEN_ADM, { method: 'POST', url: URL(caminhoEquipeComId(C.situacao, ADM)), payload: { ativo: false } });
    expect(inativar.statusCode).toBe(409);
    expect(inativar.json().codigo).toBe(CODIGO_ULTIMO_ADMIN_EQUIPE);
    expect(m.plataforma.conta(ADM)!.ativo).toBe(true);
  });

  it('promover a consulta revoga a sessão dela (nova autenticação); inativar revoga; reativar volta; :id fora do UUID é 400 e inexistente é 404', async () => {
    const m = await montar();
    const promover = await m.chamar(TOKEN_ADM, { method: 'PATCH', url: URL(caminhoEquipeComId(C.editar, CONSULTA)), payload: { perfil: 'superadmin' } });
    expect(promover.statusCode, promover.body).toBe(200);
    expect(promover.json().perfil).toBe('superadmin');
    expect((await m.chamar(TOKEN_CONSULTA, { method: 'GET', url: URL(C.listar) })).statusCode).toBe(401);

    const inativar = await m.chamar(TOKEN_ADM, { method: 'POST', url: URL(caminhoEquipeComId(C.situacao, CONSULTA)), payload: { ativo: false } });
    expect(inativar.statusCode, inativar.body).toBe(200);
    expect(inativar.json()).toMatchObject({ situacao: 'inativo' });
    const reativar = await m.chamar(TOKEN_ADM, { method: 'POST', url: URL(caminhoEquipeComId(C.situacao, CONSULTA)), payload: { ativo: true } });
    expect(reativar.json()).toMatchObject({ situacao: 'ativo' });

    expect((await m.chamar(TOKEN_ADM, { method: 'POST', url: URL('/equipe/xyz/situacao'), payload: { ativo: true } })).statusCode).toBe(400);
    const sumido = await m.chamar(TOKEN_ADM, { method: 'POST', url: URL(caminhoEquipeComId(C.situacao, '0d6b6a4e-3c1f-4b8e-9d2a-5f7e8c9a1b2c')), payload: { ativo: true } });
    expect(sumido.statusCode).toBe(404);
  });

  it('o próprio ator (com outro admin ativo): rebaixar-se responde sem reler a lista; inativar-se responde 200 e a sessão dele cai', async () => {
    const m = await montar();
    m.plataforma.conta(CONSULTA)!.perfil = 'superadmin';
    const rebaixar = await m.chamar(TOKEN_ADM, { method: 'PATCH', url: URL(caminhoEquipeComId(C.editar, ADM)), payload: { perfil: 'consulta_equipe' } });
    expect(rebaixar.statusCode, rebaixar.body).toBe(200);
    expect(rebaixar.json()).toMatchObject({ id: ADM, perfil: 'consulta_equipe', situacao: 'ativo', email: 'ana@exemplo.com' });
    expect((await m.chamar(TOKEN_ADM, { method: 'GET', url: URL(C.auditoria) })).statusCode).toBe(403);

    m.plataforma.conta(ADM)!.perfil = 'superadmin';
    const inativar = await m.chamar(TOKEN_ADM, { method: 'POST', url: URL(caminhoEquipeComId(C.situacao, ADM)), payload: { ativo: false } });
    expect(inativar.statusCode, inativar.body).toBe(200);
    expect(inativar.json()).toMatchObject({ id: ADM, situacao: 'inativo', perfil: 'superadmin' });
    expect(m.plataforma.conta(ADM)!.ativo).toBe(false);
    expect((await m.chamar(TOKEN_ADM, { method: 'GET', url: URL(C.listar) })).statusCode).toBe(401);
  });

  it('D1: o ator rebaixado (ou inativado) pela outra requisição entre a checagem da rota e a leitura recebe 403 (ou 401), nunca 500, sem gravar', async () => {
    for (const corrida of ['rebaixado', 'inativado'] as const) {
      const m = await montar();
      m.plataforma.conta(CONSULTA)!.perfil = 'superadmin';
      m.plataforma.antesDaProxima = () => {
        const ana = m.plataforma.conta(ADM)!;
        if (corrida === 'rebaixado') ana.perfil = 'consulta_equipe';
        else ana.ativo = false;
      };
      const r = await m.chamar(TOKEN_ADM, { method: 'PATCH', url: URL(caminhoEquipeComId(C.editar, CONSULTA)), payload: { perfil: 'consulta_equipe' } });
      if (corrida === 'rebaixado') expect([r.statusCode, r.json<{ codigo: string }>().codigo], r.body).toEqual([403, 'PERFIL_SEM_PERMISSAO']);
      else expect(r.statusCode, r.body).toBe(401);
      expect(m.plataforma.conta(CONSULTA)!.perfil).toBe('superadmin');
      expect(m.plataforma.estado.eventos).toEqual([]);
    }
  });

  it('o perfil reduzido vale na próxima chamada da mesma sessão (lido do banco, sem cache)', async () => {
    const m = await montar();
    m.plataforma.conta(CONSULTA)!.perfil = 'superadmin';
    const antes = await m.chamar(TOKEN_CONSULTA, { method: 'GET', url: URL(C.auditoria) });
    expect(antes.statusCode).toBe(200);
    m.plataforma.conta(CONSULTA)!.perfil = 'consulta_equipe';
    const depois = await m.chamar(TOKEN_CONSULTA, { method: 'GET', url: URL(C.auditoria) });
    expect(depois.statusCode).toBe(403);
  });
});

describe('T-0140-B: GET /equipe (perfis), /equipe/auditoria e /auth/eu', () => {
  it('a lista: superadmin vê perfil e e-mail; consulta vê e-mail sem perfil', async () => {
    const m = await montar();
    const adm = await m.chamar(TOKEN_ADM, { method: 'GET', url: URL(C.listar) });
    expect(EquipeMacuxi.parse(adm.json()).usuarios.map((u) => [u.id, u.perfil])).toEqual([
      [ADM, 'superadmin'],
      [CONSULTA, 'consulta_equipe'],
    ]);
    const consulta = await m.chamar(TOKEN_CONSULTA, { method: 'GET', url: URL(C.listar) });
    expect(consulta.statusCode).toBe(200);
    for (const u of consulta.json<EquipeMacuxi>().usuarios) expect(Object.keys(u).sort()).toEqual(['email', 'id', 'nome', 'situacao', 'ultimo_acesso_em']);
  });

  it('auditoria: só superadmin, no contrato, mais recente primeiro, sem nome nem e-mail; consulta é 403', async () => {
    const m = await montar();
    await criar(m, TOKEN_ADM);
    await m.chamar(TOKEN_ADM, { method: 'POST', url: URL(caminhoEquipeComId(C.situacao, CONSULTA)), payload: { ativo: false } });
    const r = await m.chamar(TOKEN_ADM, { method: 'GET', url: URL(C.auditoria) });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    const { eventos } = AuditoriaEquipe.parse(r.json());
    expect(eventos.map((e) => e.acao)).toEqual(['plataforma.equipe.situacao', 'plataforma.equipe.criar']);
    expect(eventos[0]).toMatchObject({ ator_id: ADM, alvo_id: CONSULTA, antes: { perfil: 'consulta_equipe', ativo: true }, depois: { perfil: 'consulta_equipe', ativo: false } });
    for (const proibido of ['Bia', 'exemplo.com', 'Caio']) expect(r.body).not.toContain(proibido);
    expect(m.plataforma.chamadas.filter((f) => f === 'equipe_auditoria')).toHaveLength(1);
  });

  it('/auth/eu: perfil e permissões do perfil vigente, no contrato EuPlataforma', async () => {
    const m = await montar();
    const adm = (await m.chamar(TOKEN_ADM, { method: 'GET', url: URL('/auth/eu') })).json();
    expect(EuPlataforma.parse(adm)).toEqual(adm);
    expect(adm).toMatchObject({ superadmin: { perfil: 'superadmin' }, permissoes: ['plataforma.empresas', 'plataforma.integracoes', 'plataforma.acesso'] });
    const consulta = (await m.chamar(TOKEN_CONSULTA, { method: 'GET', url: URL('/auth/eu') })).json();
    expect(consulta).toMatchObject({ superadmin: { perfil: 'consulta_equipe' }, permissoes: ['plataforma.acesso'] });
  });
});
