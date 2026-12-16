/**
 * T-0140-B e T-0165: gestão da equipe de plataforma no menu Acesso (`/v1/plataforma/equipe*`) e a tela Perfis
 * (`/v1/plataforma/perfis`), com um dublê das funções da 0110 (pelo nome da função no SQL, com as assinaturas do contrato
 * no topo da migração) e o rollback da transação simulado. Sem Postgres: o banco de verdade (concorrência, revogação,
 * auditoria) fica no equipe-gestao.db.test.ts. Dados fictícios. RN-CORE-53 a RN-CORE-58.
 */
import { Writable } from 'node:stream';
import { randomBytes } from 'node:crypto';
import {
  AuditoriaEquipe,
  CABECALHO_CSRF_CONFIG,
  caminhoEquipeComId,
  CAMINHOS_EQUIPE_PLATAFORMA,
  CAMINHOS_PERFIS_PLATAFORMA,
  CODIGO_EMAIL_EQUIPE_EM_USO,
  CODIGO_HIERARQUIA,
  CODIGOS_IDEMPOTENCIA,
  COOKIE_CONFIG,
  CriarUsuarioEquipeEnviada,
  EquipeMacuxi,
  EuPlataforma,
  LIMITE_CONFIRMAR_SENHA,
  MATRIZ_PADRAO_PLATAFORMA,
  MENSAGEM_EMAIL_EQUIPE_EM_USO,
  montarMatrizPlataforma,
  NIVEL_PERFIL_PLATAFORMA,
  parTravadoPlataforma,
  PerfisPlataformaResposta,
  PREFIXO_PLATAFORMA,
  sha256Hex,
  type BancoPlataformaComLogin,
  type MatrizPermissoesPlataforma,
  type PerfilPlataforma,
  type Transacao,
} from '@macuxierp/platform-sdk';
import { AuditoriaMemoria, BancoMemoria, FilaDeTrabalhosMemoria, OutboxMemoria, RelogioFixo } from '@macuxierp/platform-sdk/testes';
import type { InjectOptions } from 'fastify';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { criarApp } from './app';
import { ARGON2_RAPIDO, JWT_SEGREDO_DE_TESTE } from './apoio-teste';
import { RepositorioAuthMemoria } from './auth/repositorio-memoria';
import { conferirSenha, gerarHashSenha } from './auth/senha';
import { CONFIG_AUTH_PADRAO } from './auth/servico';
import type { MensagemEmail } from './email/porta';
import { SQLSTATES_EQUIPE } from './plataforma/erros';

const MASTER = '6e7f8a9b-0c1d-4e2f-8a3b-5c6d7e8f9a0b';
const ADMIN = '7a8b9c0d-1e2f-4a3b-8c4d-6e7f8a9b0c1d';
const ANALISTA = '5d6e7f8a-9b0c-4d1e-8f2a-4b5c6d7e8f9a';
const INICIO = new Date('2026-11-30T15:00:00Z');
const TOKEN: Record<string, string> = { [MASTER]: 'a'.repeat(43), [ADMIN]: 'b'.repeat(43), [ANALISTA]: 'c'.repeat(43) };
const SENHA = 'senha-da-equipe-de-teste';
const CSRF = { [CABECALHO_CSRF_CONFIG]: '1' };
const URL = (c: string) => `${PREFIXO_PLATAFORMA}${c}`;
let HASH_SENHA = '';

beforeAll(async () => {
  HASH_SENHA = await gerarHashSenha(SENHA, ARGON2_RAPIDO);
});

interface Conta {
  id: string;
  nome: string;
  email: string;
  perfil: PerfilPlataforma;
  ativo: boolean;
  deve_trocar_senha: boolean;
  senha_hash: string;
  temporaria_hash: string | null;
}
interface Evento {
  id: string;
  acao: string;
  ator_id: string;
  alvo_id: string;
  request_id: string;
  ocorrido_em: Date;
  antes: Record<string, unknown> | null;
  depois: Record<string, unknown> | null;
}
interface Estado {
  contas: Conta[];
  sessoes: { token_hash: string; sessao_id: string; superadmin_id: string; revogada: boolean }[];
  idem: Record<string, { hash: string; status: number | null; resposta: unknown; concluida: boolean }>;
  eventos: Evento[];
  matrizes: Record<'administrador' | 'consulta_equipe', MatrizPermissoesPlataforma>;
  recusas: unknown[][];
}

const pg = (code: string, message: string, detail?: string) => Object.assign(new Error(message), { code, ...(detail ? { detail } : {}) });
const nivel = (p: PerfilPlataforma) => NIVEL_PERFIL_PLATAFORMA[p];
const ASSUNTO_VERBO: Record<string, [string, string]> = {
  equipe_criar: ['usuarios_plataforma', 'criar'],
  equipe_editar: ['usuarios_plataforma', 'editar'],
  equipe_enviar_senha_temporaria: ['usuarios_plataforma', 'editar'],
  equipe_situacao: ['usuarios_plataforma', 'inativar'],
  equipe_listar_completo: ['usuarios_plataforma', 'ver'],
  equipe_auditoria: ['auditoria', 'ver'],
};

/** Dublê da 0110: matriz, hierarquia (MXS16), e-mail (MXS15, MXS17, HMAC), revogação e auditoria; rollback no erro. */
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
      sessoes: contas.map((c, i) => ({ token_hash: sha256Hex(TOKEN[c.id]!), sessao_id: `90000000-0000-4000-8000-00000000000${i + 1}`, superadmin_id: c.id, revogada: false })),
      idem: {},
      eventos: [],
      matrizes: { administrador: MATRIZ_PADRAO_PLATAFORMA.administrador, consulta_equipe: MATRIZ_PADRAO_PLATAFORMA.consulta_equipe },
      recusas: [],
    };
  }

  conta(id: unknown): Conta | undefined {
    return this.estado.contas.find((c) => c.id === id);
  }

  matriz(perfil: PerfilPlataforma): MatrizPermissoesPlataforma {
    return perfil === 'superadmin' ? montarMatrizPlataforma(() => true) : this.estado.matrizes[perfil];
  }

  private exigirAtor(): Conta {
    const a = this.conta(this.ator);
    if (!a || !a.ativo) throw pg('MXS01', 'sessão de superadmin inválida');
    return a;
  }

  /** `exigir_permissao_plataforma` da 0110. */
  private exigirPar(funcao: string): Conta {
    const a = this.exigirAtor();
    const [assunto, verbo] = ASSUNTO_VERBO[funcao]!;
    if (a.perfil === 'superadmin') return a;
    if (parTravadoPlataforma(a.perfil, { assunto, verbo } as never)) throw pg('MXS16', 'trava');
    if (!(this.matriz(a.perfil) as Record<string, Record<string, boolean>>)[assunto]![verbo]) throw pg(SQLSTATES_EQUIPE.semPermissao, 'sem permissão');
    return a;
  }

  /** `exigir_pode_agir` da 0110. */
  private exigirPodeAgir(ator: Conta, alvoPerfil: PerfilPlataforma, alvoId?: string): void {
    if (alvoPerfil === 'superadmin' || ator.perfil === 'consulta_equipe' || nivel(alvoPerfil) > nivel(ator.perfil) || alvoId === ator.id) throw pg('MXS16', 'trava');
  }

  private novoId(): string {
    this.seq += 1;
    return `7${String(this.seq).padStart(7, '0')}-0000-4000-8000-000000000000`;
  }

  private auditar(acao: string, alvo: Conta, antes: Evento['antes'], depois: Evento['depois'], request_id: string) {
    this.estado.eventos.push({ id: this.novoId(), acao, ator_id: this.ator!, alvo_id: alvo.id, request_id, ocorrido_em: INICIO, antes, depois });
  }

  private revogar(id: string) {
    for (const s of this.estado.sessoes) if (s.superadmin_id === id) s.revogada = true;
  }

  private alvo(id: unknown): Conta {
    const a = this.conta(id);
    if (!a) throw pg('P0002', 'não encontrado');
    return a;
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
          return [{ sessao_id: s.sessao_id, superadmin_id: c.id, nome: c.nome, deve_trocar_senha: c.deve_trocar_senha, expira_em: new Date(INICIO.getTime() + 3_600_000), perfil: c.perfil, permissoes: this.matriz(c.perfil) }] as L[];
        }
        case 'superadmin_email_da_sessao':
          return [{ email: this.exigirAtor().email }] as L[];
        case 'superadmin_senha_atual':
          return [{ h: this.exigirAtor().senha_hash }] as L[];
        case 'superadmin_confirmar_senha_recusada':
          this.exigirAtor();
          e.recusas.push([...p]);
          return [{}] as L[];
        case 'equipe_listar_completo': {
          const a = this.exigirPar(funcao);
          return [...e.contas]
            .sort((x, y) => x.nome.localeCompare(y.nome))
            .map((c) => ({ id: c.id, nome: c.nome, email: c.email, situacao: !c.ativo ? 'inativo' : c.deve_trocar_senha ? 'troca_de_senha' : 'ativo', ultimo_acesso: null, perfil: nivel(a.perfil) >= 2 ? c.perfil : null, senha_hash: c.senha_hash })) as L[];
        }
        case 'equipe_criar': {
          const a = this.exigirPar(funcao);
          const [nome, email, perfil, hash, request_id] = p as [string, string, PerfilPlataforma, string, string];
          this.exigirPodeAgir(a, perfil);
          if (!hash.startsWith('$argon2id$')) throw pg('23514', 'hash', 'hash_invalido');
          const normal = email.trim().toLowerCase();
          if (e.contas.some((c) => c.email === normal)) throw pg(SQLSTATES_EQUIPE.emailEmUso, `e-mail ${normal} em uso`);
          const c: Conta = { id: this.novoId(), nome, email: normal, perfil, ativo: true, deve_trocar_senha: true, senha_hash: '$argon2id$inutilizavel', temporaria_hash: hash };
          e.contas.push(c);
          this.auditar('plataforma.equipe.criar', c, null, { perfil, ativo: true }, request_id);
          return [{ id: c.id }] as L[];
        }
        case 'equipe_editar': {
          const a = this.exigirPar(funcao);
          const [id, nome, perfil, email, emailAtual, de, para, request_id] = p as [string, string | null, PerfilPlataforma | null, string | null, string | null, string | null, string | null, string];
          const alvo = this.alvo(id);
          this.exigirPodeAgir(a, alvo.perfil, alvo.id);
          if (perfil) this.exigirPodeAgir(a, perfil);
          const troca = email !== null && email.trim().toLowerCase() !== alvo.email;
          if (troca) {
            if (emailAtual?.trim().toLowerCase() !== alvo.email) throw pg('MXS17', 'divergente');
            if (!/^[0-9a-f]{32}$/.test(de ?? '') || !/^[0-9a-f]{32}$/.test(para ?? '')) throw pg('23514', 'hmac', 'hmac_invalido');
            if (e.contas.some((c) => c.email === email!.trim().toLowerCase())) throw pg(SQLSTATES_EQUIPE.emailEmUso, 'em uso');
          }
          const antes = { perfil: alvo.perfil, ativo: alvo.ativo };
          if (nome) alvo.nome = nome;
          if (perfil) {
            if (nivel(perfil) > nivel(alvo.perfil)) this.revogar(alvo.id);
            alvo.perfil = perfil;
          }
          if (nome || perfil) this.auditar('plataforma.equipe.editar', alvo, antes, { perfil: alvo.perfil, ativo: alvo.ativo }, request_id);
          if (troca) {
            alvo.email = email!.trim().toLowerCase();
            this.auditar('plataforma.equipe.trocar_email', alvo, null, { de_hmac: de, para_hmac: para }, request_id);
          }
          return [];
        }
        case 'equipe_situacao': {
          const a = this.exigirPar(funcao);
          const [id, ativo, request_id] = p as [string, boolean, string];
          const alvo = this.alvo(id);
          this.exigirPodeAgir(a, alvo.perfil, alvo.id);
          const antes = { perfil: alvo.perfil, ativo: alvo.ativo };
          alvo.ativo = ativo;
          if (!ativo) this.revogar(alvo.id);
          this.auditar('plataforma.equipe.situacao', alvo, antes, { perfil: alvo.perfil, ativo }, request_id);
          return [];
        }
        case 'equipe_enviar_senha_temporaria': {
          const a = this.exigirPar(funcao);
          const [id, hash, request_id] = p as [string, string, string];
          const alvo = this.alvo(id);
          this.exigirPodeAgir(a, alvo.perfil, alvo.id);
          if (!alvo.ativo) throw pg('23514', 'inativa', 'alvo_inativo');
          alvo.temporaria_hash = hash;
          this.auditar('plataforma.equipe.enviar_senha_temporaria', alvo, null, { validade_horas: 24 }, request_id);
          return [{ expira_em: new Date(INICIO.getTime() + 86_400_000) }] as L[];
        }
        case 'equipe_auditoria': {
          this.exigirPar(funcao);
          const projetar = (ev: Evento, x: Evento['antes']) => (x === null || ev.acao.endsWith('trocar_email') || ev.acao.endsWith('enviar_senha_temporaria') ? null : x);
          return [...e.eventos].reverse().slice(0, Number(p[0])).map((ev) => ({ ...ev, antes: projetar(ev, ev.antes), depois: projetar(ev, ev.depois) })) as L[];
        }
        case 'perfis_ler':
        case 'perfis_editar': {
          if (this.exigirAtor().perfil !== 'superadmin') throw pg(SQLSTATES_EQUIPE.semPermissao, 'só o Master');
          if (funcao === 'perfis_editar') {
            const [perfil, json] = p as ['administrador' | 'consulta_equipe', string];
            const mudanca = JSON.parse(json) as Record<string, Record<string, boolean>>;
            const atual = structuredClone(e.matrizes[perfil]) as Record<string, Record<string, boolean>>;
            for (const [assunto, verbos] of Object.entries(mudanca)) {
              for (const [verbo, v] of Object.entries(verbos)) {
                if (v && parTravadoPlataforma(perfil, { assunto, verbo } as never)) throw pg('23514', 'travado', 'par_travado');
                atual[assunto]![verbo] = v;
              }
            }
            e.matrizes[perfil] = atual as MatrizPermissoesPlataforma;
            return [{}] as L[];
          }
          return (['administrador', 'consulta_equipe'] as const).flatMap((perfil) =>
            Object.entries(e.matrizes[perfil]).flatMap(([assunto, verbos]) =>
              Object.entries(verbos).map(([verbo, permitido]) => ({ perfil, assunto, verbo, permitido, travado: parTravadoPlataforma(perfil, { assunto, verbo } as never) })),
            ),
          ) as L[];
        }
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

async function montar(o: { semChave?: boolean } = {}) {
  const conta = (id: string, nome: string, email: string, perfil: PerfilPlataforma): Conta => ({ id, nome, email, perfil, ativo: true, deve_trocar_senha: false, senha_hash: HASH_SENHA, temporaria_hash: null });
  const plataforma = new BancoEquipeDuble([
    conta(MASTER, 'Ana Master', 'ana@exemplo.com', 'superadmin'),
    conta(ADMIN, 'Beto Administrador', 'beto@exemplo.com', 'administrador'),
    conta(ANALISTA, 'Caio Analista', 'caio@exemplo.com', 'consulta_equipe'),
  ]);
  const relogio = new RelogioFixo(INICIO);
  const logs: string[] = [];
  const emails: MensagemEmail[] = [];
  const app = await criarApp({
    versao: '0.3.44',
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
    esqueci: { envio: { enviar: async (m) => void emails.push(m) }, repoCore: { emitirSenhaTemporaria: async () => undefined } },
    plataforma: { banco: plataforma, plugins: [], segredoBff: null, chaveIntegracao: o.semChave ? null : randomBytes(32) },
    logger: { level: 'info', stream: new Writable({ write: (c, _e, cb) => (logs.push(String(c)), cb()) }) },
  });
  apps.push(app);
  const chamar = (quem: string | null, p: InjectOptions) =>
    app.inject({ ...p, headers: { ...CSRF, ...(p.headers ?? {}) }, ...(quem ? { cookies: { [COOKIE_CONFIG]: TOKEN[quem]! } } : {}) });
  /** Os e-mails saem no `setImmediate` depois da resposta. */
  const enviados = async () => {
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    return emails;
  };
  return { app, plataforma, chamar, logs, enviados, relogio };
}

const C = CAMINHOS_EQUIPE_PLATAFORMA;
const novo = { nome: 'Bia Nova', email: '  Bia.Nova@Exemplo.com ', perfil: 'consulta_equipe' };
const criar = (m: Awaited<ReturnType<typeof montar>>, quem: string | null, chave = 'chave-0001', payload: object = novo) =>
  m.chamar(quem, { method: 'POST', url: URL(C.criar), headers: { 'idempotency-key': chave }, payload });
const senhaDoEmail = (m: MensagemEmail) => /Senha temporária: (\S+)/.exec(m.texto)?.[1] ?? '';

describe('T-0165: POST /v1/plataforma/equipe (criar, RN-CORE-58)', () => {
  it('Master cria: 201 sem senha (email_enviado), no-store; a temporária de 24 h vai só no e-mail de boas-vindas; o reenvio é 409 sem outro e-mail', async () => {
    const m = await montar();
    const r = await criar(m, MASTER);
    expect(r.statusCode, r.body).toBe(201);
    expect(r.headers['cache-control']).toBe('no-store');
    const corpo = CriarUsuarioEquipeEnviada.parse(r.json());
    expect(corpo).toMatchObject({ email_enviado: true, usuario: { nome: 'Bia Nova', email: 'bia.nova@exemplo.com', perfil: 'consulta_equipe', situacao: 'troca_de_senha' } });
    expect(r.json()).not.toHaveProperty('senha_provisoria');
    expect(r.body).not.toContain('argon2');
    const emails = await m.enviados();
    expect(emails).toHaveLength(1);
    expect(emails[0]).toMatchObject({ para: 'bia.nova@exemplo.com', assunto: 'Boas-vindas ao Macuxi ERP' });
    const senha = senhaDoEmail(emails[0]!);
    expect(senha).toHaveLength(18);
    const conta = m.plataforma.conta(corpo.usuario.id)!;
    expect(await conferirSenha(senha, conta.temporaria_hash!)).toBe(true);

    const repetido = await criar(m, MASTER);
    expect(repetido.statusCode).toBe(409);
    expect(repetido.json()).toMatchObject({ codigo: 'CONFLITO', detalhes: { codigo: CODIGOS_IDEMPOTENCIA.jaAtendido } });
    expect(await m.enviados()).toHaveLength(1);
    expect(m.plataforma.estado.contas).toHaveLength(4);
    const log = m.logs.join('\n');
    for (const proibido of [senha, 'bia.nova@exemplo.com', 'Bia Nova']) expect(log).not.toContain(proibido);
  });

  it('o Administrador cria Administrador; Master no corpo é 400 (fora da tela); e-mail repetido é 409 sem e-mail enviado', async () => {
    const m = await montar();
    const adm = await criar(m, ADMIN, 'chave-0002', { ...novo, perfil: 'administrador' });
    expect(adm.statusCode, adm.body).toBe(201);
    const master = await criar(m, ADMIN, 'chave-0003', { ...novo, email: 'x@exemplo.com', perfil: 'superadmin' });
    expect(master.statusCode).toBe(400);
    const r = await criar(m, MASTER, 'chave-0004', { ...novo, email: ' CAIO@exemplo.COM' });
    expect(r.statusCode).toBe(409);
    expect(r.json()).toMatchObject({ codigo: 'CONFLITO', mensagem: MENSAGEM_EMAIL_EQUIPE_EM_USO, detalhes: { codigo: CODIGO_EMAIL_EQUIPE_EM_USO } });
    expect((await m.enviados()).map((e) => e.para)).toEqual(['bia.nova@exemplo.com']);
  });

  it('D3: o Analista é 403 antes do corpo e da chave, mesmo com a matriz toda ligada; sem sessão é 401; nada é gravado', async () => {
    const m = await montar();
    m.plataforma.estado.matrizes.consulta_equipe = montarMatrizPlataforma(() => true);
    const r = await criar(m, ANALISTA, 'chave-0005', { lixo: true });
    expect([r.statusCode, r.json().codigo]).toEqual([403, 'PERFIL_SEM_PERMISSAO']);
    expect((await criar(m, null)).statusCode).toBe(401);
    expect(m.plataforma.chamadas).not.toContain('equipe_criar');
    expect(m.plataforma.chamadas).not.toContain('idem_plataforma_reservar');
  });
});

describe('T-0165: PATCH /equipe/:id, situação e hierarquia (RN-CORE-53 e 54)', () => {
  it('edita nome e perfil; ninguém age sobre o Master nem sobre a própria conta (403 HIERARQUIA, sem gravar)', async () => {
    const m = await montar();
    const r = await m.chamar(MASTER, { method: 'PATCH', url: URL(caminhoEquipeComId(C.editar, ANALISTA)), payload: { nome: 'Caio Renomeado' } });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.json()).toMatchObject({ id: ANALISTA, nome: 'Caio Renomeado', perfil: 'consulta_equipe' });
    for (const [quem, alvo, motivo] of [
      [ADMIN, MASTER, 'alvo_master'],
      [MASTER, MASTER, 'alvo_master'],
      [ADMIN, ADMIN, 'propria_conta'],
    ] as const) {
      const negado = await m.chamar(quem, { method: 'PATCH', url: URL(caminhoEquipeComId(C.editar, alvo)), payload: { nome: 'Outro nome' } });
      expect([negado.statusCode, negado.json().codigo, negado.json().detalhes?.motivo], negado.body).toEqual([403, CODIGO_HIERARQUIA, motivo]);
      const situacao = await m.chamar(quem, { method: 'POST', url: URL(caminhoEquipeComId(C.situacao, alvo)), payload: { ativo: false } });
      expect(situacao.statusCode).toBe(403);
    }
    expect(m.plataforma.conta(MASTER)!).toMatchObject({ nome: 'Ana Master', ativo: true });
    const analista = await m.chamar(ANALISTA, { method: 'PATCH', url: URL(caminhoEquipeComId(C.editar, ADMIN)), payload: { nome: 'X Y' } });
    expect(analista.statusCode).toBe(403);
  });

  it('promover o Analista a Administrador revoga a sessão dele; inativar revoga; reativar volta; :id fora do UUID é 400 e inexistente é 404', async () => {
    const m = await montar();
    const promover = await m.chamar(ADMIN, { method: 'PATCH', url: URL(caminhoEquipeComId(C.editar, ANALISTA)), payload: { perfil: 'administrador' } });
    expect(promover.statusCode, promover.body).toBe(200);
    expect(promover.json().perfil).toBe('administrador');
    expect((await m.chamar(ANALISTA, { method: 'GET', url: URL(C.listar) })).statusCode).toBe(401);
    const inativar = await m.chamar(MASTER, { method: 'POST', url: URL(caminhoEquipeComId(C.situacao, ADMIN)), payload: { ativo: false } });
    expect(inativar.statusCode, inativar.body).toBe(200);
    expect(inativar.json()).toMatchObject({ situacao: 'inativo' });
    const reativar = await m.chamar(MASTER, { method: 'POST', url: URL(caminhoEquipeComId(C.situacao, ADMIN)), payload: { ativo: true } });
    expect(reativar.json()).toMatchObject({ situacao: 'ativo' });
    expect((await m.chamar(MASTER, { method: 'POST', url: URL('/equipe/xyz/situacao'), payload: { ativo: true } })).statusCode).toBe(400);
    const sumido = await m.chamar(MASTER, { method: 'POST', url: URL(caminhoEquipeComId(C.situacao, '0d6b6a4e-3c1f-4b8e-9d2a-5f7e8c9a1b2c')), payload: { ativo: true } });
    expect(sumido.statusCode).toBe(404);
  });

  it('D1: o ator rebaixado (ou inativado) pela outra requisição entre a checagem da rota e a leitura recebe 403 (ou 401), nunca 500, sem gravar', async () => {
    for (const corrida of ['rebaixado', 'inativado'] as const) {
      const m = await montar();
      m.plataforma.antesDaProxima = () => {
        const beto = m.plataforma.conta(ADMIN)!;
        if (corrida === 'rebaixado') beto.perfil = 'consulta_equipe';
        else beto.ativo = false;
      };
      const r = await m.chamar(ADMIN, { method: 'PATCH', url: URL(caminhoEquipeComId(C.editar, ANALISTA)), payload: { nome: 'Caio Novo' } });
      if (corrida === 'rebaixado') expect([r.statusCode, r.json<{ codigo: string }>().codigo], r.body).toEqual([403, 'PERFIL_SEM_PERMISSAO']);
      else expect(r.statusCode, r.body).toBe(401);
      expect(m.plataforma.chamadas.filter((nome) => nome.startsWith('equipe_listar'))).toEqual(['equipe_listar_completo']);
      expect(m.plataforma.conta(ANALISTA)!.nome).toBe('Caio Analista');
      expect(m.plataforma.estado.eventos).toEqual([]);
    }
  });
});

describe('T-0165: trocar o e-mail de outra pessoa (RN-CORE-56)', () => {
  const trocar = (m: Awaited<ReturnType<typeof montar>>, quem: string, alvo: string, payload: object) =>
    m.chamar(quem, { method: 'PATCH', url: URL(caminhoEquipeComId(C.editar, alvo)), payload });

  it('exige a senha de quem edita; com ela, troca, audita só o HMAC de/para e avisa o e-mail antigo sem citar o novo', async () => {
    const m = await montar();
    const sem = await trocar(m, MASTER, ADMIN, { email: 'beto.novo@exemplo.com' });
    expect([sem.statusCode, Object.keys(sem.json().campos ?? {})]).toEqual([400, ['senha_confirmacao']]);
    const errada = await trocar(m, MASTER, ADMIN, { email: 'beto.novo@exemplo.com', senha_confirmacao: 'senha-errada' });
    expect([errada.statusCode, Object.keys(errada.json().campos ?? {})]).toEqual([400, ['senha_confirmacao']]);
    expect(m.plataforma.estado.recusas).toEqual([['senha', 'plataforma.equipe.editar', expect.any(String)]]);
    expect(m.plataforma.conta(ADMIN)!.email).toBe('beto@exemplo.com');

    const r = await trocar(m, MASTER, ADMIN, { email: ' Beto.Novo@Exemplo.com ', senha_confirmacao: SENHA });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.json()).toMatchObject({ id: ADMIN, email: 'beto.novo@exemplo.com' });
    const ev = m.plataforma.estado.eventos.find((e) => e.acao === 'plataforma.equipe.trocar_email')!;
    expect(ev.depois).toEqual({ de_hmac: expect.stringMatching(/^[0-9a-f]{32}$/), para_hmac: expect.stringMatching(/^[0-9a-f]{32}$/) });
    expect(JSON.stringify(m.plataforma.estado.eventos)).not.toContain('@exemplo.com');
    const emails = await m.enviados();
    expect(emails).toHaveLength(1);
    expect(emails[0]).toMatchObject({ para: 'beto@exemplo.com', assunto: 'Seu e-mail de acesso foi alterado' });
    expect(emails[0]!.texto + emails[0]!.html).not.toContain('beto.novo');
    const log = m.logs.join('\n');
    for (const proibido of [SENHA, 'senha-errada', 'beto.novo@exemplo.com', 'beto@exemplo.com']) expect(log).not.toContain(proibido);
    // a auditoria da tela não mostra o HMAC
    const aud = await m.chamar(MASTER, { method: 'GET', url: URL(C.auditoria) });
    expect(AuditoriaEquipe.parse(aud.json()).eventos[0]).toMatchObject({ acao: 'plataforma.equipe.trocar_email', antes: null, depois: null });
    expect(aud.body).not.toContain(ev.depois!.de_hmac as string);
  });

  it(`limite da RN-CORE-42: ${LIMITE_CONFIRMAR_SENHA.maximo} tentativas por pessoa, certas ou erradas; depois 429 sem conferir`, async () => {
    const m = await montar();
    for (let i = 0; i < LIMITE_CONFIRMAR_SENHA.maximo; i++) expect((await trocar(m, MASTER, ADMIN, { email: `x${i}@exemplo.com`, senha_confirmacao: 'errada' })).statusCode).toBe(400);
    const r = await trocar(m, MASTER, ADMIN, { email: 'y@exemplo.com', senha_confirmacao: SENHA });
    expect(r.statusCode).toBe(429);
    expect(r.headers['retry-after']).toBeDefined();
  });

  it('D7: o próprio e-mail fica fora (403 HIERARQUIA); o Analista não troca e-mail da equipe; sem a chave do servidor é 503 sem gravar', async () => {
    const m = await montar();
    const proprio = await trocar(m, ADMIN, ADMIN, { email: 'eu@exemplo.com', senha_confirmacao: SENHA });
    expect([proprio.statusCode, proprio.json().codigo]).toEqual([403, CODIGO_HIERARQUIA]);
    expect((await trocar(m, ANALISTA, ADMIN, { email: 'eu@exemplo.com', senha_confirmacao: SENHA })).statusCode).toBe(403);
    const semChave = await montar({ semChave: true });
    const r = await trocar(semChave, MASTER, ADMIN, { email: 'novo@exemplo.com', senha_confirmacao: SENHA });
    expect(r.statusCode).toBe(503);
    expect(semChave.plataforma.conta(ADMIN)!.email).toBe('beto@exemplo.com');
  });
});

describe('T-0165: POST /equipe/:id/senha-temporaria (RN-CORE-57)', () => {
  const enviar = (m: Awaited<ReturnType<typeof montar>>, quem: string, alvo: string) => m.chamar(quem, { method: 'POST', url: URL(caminhoEquipeComId(C.senhaTemporaria, alvo)) });

  it('manda ao titular uma temporária de 24 h e responde só email_enviado; não mexe na senha atual; o 2º envio em 60 s ao mesmo alvo é 429', async () => {
    const m = await montar();
    const r = await enviar(m, MASTER, ADMIN);
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toEqual({ email_enviado: true });
    expect(r.headers['cache-control']).toBe('no-store');
    const [email] = await m.enviados();
    expect(email).toMatchObject({ para: 'beto@exemplo.com', assunto: 'Sua senha temporária do Macuxi ERP' });
    expect(email!.texto).toContain('Vale por 24 horas');
    const conta = m.plataforma.conta(ADMIN)!;
    expect(await conferirSenha(senhaDoEmail(email!), conta.temporaria_hash!)).toBe(true);
    expect(conta.senha_hash).toBe(HASH_SENHA);
    expect(m.plataforma.estado.eventos.at(-1)).toMatchObject({ acao: 'plataforma.equipe.enviar_senha_temporaria', depois: { validade_horas: 24 } });

    const propria = await enviar(m, ADMIN, ADMIN);
    expect(propria.statusCode).toBe(403);
    const outro = await enviar(m, MASTER, ADMIN);
    expect(outro.statusCode).toBe(429);
    expect(Number(outro.headers['retry-after'])).toBeGreaterThan(0);
    m.relogio.avancar(61_000);
    expect((await enviar(m, MASTER, ADMIN)).statusCode).toBe(200);
    expect(m.logs.join('\n')).not.toContain(senhaDoEmail(email!));
  });

  it('20 envios por hora por quem envia (429 no 21º); Master e própria conta são 403 HIERARQUIA; alvo inativo é 422 alvo_inativo', async () => {
    const m = await montar();
    for (let i = 0; i < 20; i++) {
      expect((await enviar(m, MASTER, ANALISTA)).statusCode).toBe(200);
      m.relogio.avancar(61_000);
    }
    expect((await enviar(m, MASTER, ADMIN)).statusCode).toBe(429);
    const n = await montar();
    expect((await enviar(n, ADMIN, MASTER)).json()).toMatchObject({ codigo: CODIGO_HIERARQUIA, detalhes: { motivo: 'alvo_master' } });
    expect((await enviar(n, MASTER, MASTER)).statusCode).toBe(403);
    expect((await enviar(n, ANALISTA, ADMIN)).statusCode).toBe(403);
    n.plataforma.conta(ANALISTA)!.ativo = false;
    const inativo = await enviar(n, MASTER, ANALISTA);
    expect([inativo.statusCode, inativo.json().detalhes?.codigo]).toEqual([422, 'alvo_inativo']);
    expect(await n.enviados()).toEqual([]);
  });
});

describe('T-0165: GET e PUT /perfis (RN-CORE-55) e o /auth/eu com a matriz', () => {
  it('só o Master lê e edita; a mudança vale na próxima chamada de quem tem o perfil; o par travado é 422', async () => {
    const m = await montar();
    const lido = await m.chamar(MASTER, { method: 'GET', url: URL(CAMINHOS_PERFIS_PLATAFORMA.ler) });
    expect(lido.statusCode, lido.body).toBe(200);
    const { perfis } = PerfisPlataformaResposta.parse(lido.json());
    expect(perfis.map((p) => p.perfil)).toEqual(['administrador', 'consulta_equipe']);
    expect(perfis[1]!.permissoes).toEqual(MATRIZ_PADRAO_PLATAFORMA.consulta_equipe);
    expect(perfis[1]!.travados).toHaveLength(3);
    for (const quem of [ADMIN, ANALISTA]) expect((await m.chamar(quem, { method: 'GET', url: URL(CAMINHOS_PERFIS_PLATAFORMA.ler) })).statusCode).toBe(403);

    expect((await m.chamar(ANALISTA, { method: 'GET', url: URL(C.auditoria) })).statusCode).toBe(200);
    const put = (payload: object, chave: string) => m.chamar(MASTER, { method: 'PUT', url: URL(CAMINHOS_PERFIS_PLATAFORMA.editar), headers: { 'idempotency-key': chave }, payload });
    const r = await put({ perfil: 'consulta_equipe', permissoes: { auditoria: { ver: false } } }, 'perfil-0001');
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().permissoes.auditoria.ver).toBe(false);
    expect((await m.chamar(ANALISTA, { method: 'GET', url: URL(C.auditoria) })).statusCode).toBe(403);
    const eu = (await m.chamar(ANALISTA, { method: 'GET', url: URL('/auth/eu') })).json();
    expect(eu.permissoes).not.toContain('plataforma.auditoria');

    const travado = await put({ perfil: 'consulta_equipe', permissoes: { usuarios_plataforma: { criar: true } } }, 'perfil-0002');
    expect([travado.statusCode, travado.json().detalhes?.codigo]).toEqual([422, 'par_travado']);
    expect((await put({ perfil: 'superadmin', permissoes: {} }, 'perfil-0003')).statusCode).toBe(400);
  });

  it('/auth/eu: perfil, matriz e permissões de navegação do perfil vigente, no contrato EuPlataforma', async () => {
    const m = await montar();
    const master = (await m.chamar(MASTER, { method: 'GET', url: URL('/auth/eu') })).json();
    expect(EuPlataforma.parse(master)).toEqual(master);
    expect(master.permissoes).toContain('plataforma.perfis');
    const admin = (await m.chamar(ADMIN, { method: 'GET', url: URL('/auth/eu') })).json();
    expect(admin).toMatchObject({ superadmin: { perfil: 'administrador' }, matriz: MATRIZ_PADRAO_PLATAFORMA.administrador });
    expect(admin.permissoes).not.toContain('plataforma.perfis');
  });

  it('a lista: Master e Administrador veem o perfil; o Analista vê o e-mail sem o perfil', async () => {
    const m = await montar();
    const adm = await m.chamar(ADMIN, { method: 'GET', url: URL(C.listar) });
    expect(EquipeMacuxi.parse(adm.json()).usuarios.map((u) => u.perfil)).toEqual(['superadmin', 'administrador', 'consulta_equipe']);
    const analista = await m.chamar(ANALISTA, { method: 'GET', url: URL(C.listar) });
    for (const u of analista.json<EquipeMacuxi>().usuarios) expect(Object.keys(u).sort()).toEqual(['email', 'id', 'nome', 'situacao', 'ultimo_acesso_em']);
  });
});
