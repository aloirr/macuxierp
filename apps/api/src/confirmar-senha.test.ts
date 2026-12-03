/**
 * T-0143 (ADR 0024 §3, RN-CORE-42): bandeira `confirmarSenha` das rotas de plataforma, com um dublê das funções de sessão
 * da 0033/0093 (pelo nome da função no SQL) e uma rota de teste no lugar do "Copiar chave" (que entra com a 0095). Sem
 * Postgres. Ordem: sessão (401) → perfil (403) → senha (400, sem contar como falha de login) → limite 5/15 min (429);
 * a senha nunca chega ao `executar`, a log nem à resposta, e a resposta sai `no-store`. Dados fictícios.
 */
import { Writable } from 'node:stream';
import {
  CABECALHO_CSRF_CONFIG,
  COOKIE_CONFIG,
  definirPluginPlataforma,
  definirRotaPlataforma,
  LIMITE_CONFIRMAR_SENHA,
  MENSAGEM_SENHA_NAO_CONFERE,
  PREFIXO_PLATAFORMA,
  sha256Hex,
  type BancoPlataformaComLogin,
  type PerfilPlataforma,
  type PluginPlataforma,
  type Transacao,
} from '@macuxierp/platform-sdk';
import { AuditoriaMemoria, BancoMemoria, FilaDeTrabalhosMemoria, OutboxMemoria, RelogioFixo } from '@macuxierp/platform-sdk/testes';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { criarApp } from './app';
import { ARGON2_RAPIDO, JWT_SEGREDO_DE_TESTE } from './apoio-teste';
import { RepositorioAuthMemoria } from './auth/repositorio-memoria';
import { gerarHashSenha } from './auth/senha';
import { CONFIG_AUTH_PADRAO } from './auth/servico';

const ADM = '6e7f8a9b-0c1d-4e2f-8a3b-5c6d7e8f9a0b';
const ADM2 = '4c5d6e7f-8a9b-4c0d-9e1f-3a4b5c6d7e8f';
const CONSULTA = '5d6e7f8a-9b0c-4d1e-8f2a-4b5c6d7e8f9a';
const EMPRESA = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const INICIO = new Date('2026-11-30T19:00:00Z');
const TOKEN = { [ADM]: 'a'.repeat(43), [ADM2]: 'b'.repeat(43), [CONSULTA]: 'c'.repeat(43) } as const;
const SENHA = 'Senha-certa-1!';
const CAMINHO = '/empresas/:id/teste/credencial/copiar';
const URL = `${PREFIXO_PLATAFORMA}/empresas/${EMPRESA}/teste/credencial/copiar`;

let HASH = '';
beforeAll(async () => {
  HASH = await gerarHashSenha(SENHA, ARGON2_RAPIDO);
});

const pg = (code: string, message: string) => Object.assign(new Error(message), { code });

interface Recusa {
  params: readonly unknown[];
  /** Nº da transação de plataforma em que a 0105 rodou (1, 2, ...). */
  transacao: number;
  superadmin_id: string | null;
}

/**
 * Dublê mínimo: sessão por token (com perfil), hash da senha da sessão, registro das funções chamadas e a 0105 com
 * commit/rollback (a recusa só fica em `recusas` se a transação em que rodou terminou sem erro).
 */
class BancoDuble implements BancoPlataformaComLogin {
  readonly chamadas: string[] = [];
  readonly perfis: Record<string, PerfilPlataforma> = { [ADM]: 'superadmin', [ADM2]: 'superadmin', [CONSULTA]: 'consulta_equipe' };
  trocaPendente = false;
  /** Faz a 0105 falhar (SQLSTATE dado), para provar que a resposta sai igual. */
  falharRecusa: string | null = null;
  readonly recusas: Recusa[] = [];
  /** Transação de plataforma em que a senha foi conferida (a da rota). */
  readonly conferidaEm: number[] = [];
  private ator: string | null = null;
  private transacoes = 0;
  private pendentes: Recusa[] = [];

  private readonly tx: Transacao = {
    consultar: async <L,>(sql: string, p: readonly unknown[] = []): Promise<L[]> => {
      const funcao = /plataforma\.(\w+)\(/.exec(sql)?.[1] ?? sql;
      this.chamadas.push(funcao);
      switch (funcao) {
        case 'superadmin_sessao_por_token': {
          const id = Object.entries(TOKEN).find(([, t]) => sha256Hex(t) === p[0])?.[0];
          if (!id) return [];
          return [{ sessao_id: '90000000-0000-4000-8000-000000000001', superadmin_id: id, nome: 'Pessoa', deve_trocar_senha: this.trocaPendente, expira_em: new Date(INICIO.getTime() + 3_600_000), perfil: this.perfis[id] }] as L[];
        }
        case 'superadmin_senha_atual':
          if (!this.ator) throw pg('MXS01', 'sessão de superadmin inválida');
          this.conferidaEm.push(this.transacoes);
          return [{ h: HASH }] as L[];
        case 'superadmin_confirmar_senha_recusada':
          if (!this.ator) throw pg('MXS01', 'sessão de superadmin inválida');
          if (this.falharRecusa) throw pg(this.falharRecusa, `falha simulada com ${SENHA}`);
          this.pendentes.push({ params: [...p], transacao: this.transacoes, superadmin_id: this.ator });
          return [{}] as L[];
        default:
          throw new Error(`dublê: função não esperada (${funcao})`);
      }
    },
  };

  antesDaSessao<R>(fn: (tx: Transacao) => Promise<R>): Promise<R> {
    this.ator = null;
    return fn(this.tx);
  }
  async comPlataforma<R>(s: { superadmin_id: string }, fn: (tx: Transacao) => Promise<R>): Promise<R> {
    this.ator = s.superadmin_id;
    this.transacoes += 1;
    this.pendentes = [];
    try {
      const r = await fn(this.tx);
      this.recusas.push(...this.pendentes); // commit
      return r;
    } finally {
      this.pendentes = []; // rollback do que não foi confirmado
      this.ator = null;
    }
  }
}

const apps: { close(): Promise<unknown> }[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((a) => a.close()));
});

async function montar(outros?: readonly PluginPlataforma[]) {
  const banco = new BancoDuble();
  const relogio = new RelogioFixo(INICIO);
  const logs: string[] = [];
  const recebidos: unknown[] = [];
  const plugin = definirPluginPlataforma([
    definirRotaPlataforma({
      metodo: 'POST',
      caminho: CAMINHO,
      acao: 'plataforma.cadastros.entrada',
      confirmarSenha: true,
      corpo: z.object({ conector_id: z.string().min(1) }).strict(),
      async executar(_c, { corpo }) {
        recebidos.push(corpo);
        return { corpo: { chave: 'chave-de-teste-copiada' } };
      },
    }),
  ]);
  const app = await criarApp({
    versao: '0.3.36',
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
    plataforma: { banco, plugins: outros ?? [plugin], segredoBff: null, bancoTenant: { comTenant: () => Promise.reject(new Error('dublê: sem tenant')) } },
    logger: { level: 'trace', stream: new Writable({ write: (c, _e, cb) => (logs.push(String(c)), cb()) }) },
  });
  apps.push(app);
  const copiar = (quem: string | null, payload: unknown, csrf = true) =>
    app.inject({ method: 'POST', url: URL, headers: csrf ? { [CABECALHO_CSRF_CONFIG]: '1' } : {}, ...(quem ? { cookies: { [COOKIE_CONFIG]: TOKEN[quem as keyof typeof TOKEN] } } : {}), payload: payload as object });
  return { app, banco, relogio, logs, recebidos, copiar };
}

describe('confirmarSenha (T-0143, ADR 0024 §3, RN-CORE-42)', () => {
  it('senha certa: 200 no-store, o executar recebe o corpo sem a senha e a senha não vai a log nem à resposta', async () => {
    const m = await montar();
    const r = await m.copiar(ADM, { conector_id: 'erp-1', senha: SENHA });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.json()).toEqual({ chave: 'chave-de-teste-copiada' });
    expect(m.recebidos).toEqual([{ conector_id: 'erp-1' }]);
    expect(r.body).not.toContain(SENHA);
    expect(m.logs.join('\n')).not.toContain(SENHA);
    expect(m.banco.chamadas).toContain('superadmin_senha_atual');
  });

  it('401 sem sessão e 403 ORIGEM_RECUSADA sem o anti-CSRF, antes de ler a senha', async () => {
    const m = await montar();
    expect((await m.copiar(null, { conector_id: 'erp-1', senha: SENHA })).statusCode).toBe(401);
    const semCsrf = await m.copiar(ADM, { conector_id: 'erp-1', senha: SENHA }, false);
    expect([semCsrf.statusCode, semCsrf.json().codigo]).toEqual([403, 'ORIGEM_RECUSADA']);
    expect(m.banco.chamadas).not.toContain('superadmin_senha_atual');
  });

  it('perfil Consulta: 403 PERFIL_SEM_PERMISSAO antes de conferir a senha e sem gastar o limite', async () => {
    const m = await montar();
    for (let i = 0; i < LIMITE_CONFIRMAR_SENHA.maximo + 2; i += 1) {
      const r = await m.copiar(CONSULTA, { conector_id: 'erp-1', senha: 'qualquer' });
      expect([r.statusCode, r.json().codigo]).toEqual([403, 'PERFIL_SEM_PERMISSAO']);
    }
    expect(m.banco.chamadas).not.toContain('superadmin_senha_atual');
    expect(m.recebidos).toEqual([]);
  });

  it('troca de senha pendente: 403 TROCAR_SENHA antes da senha', async () => {
    const m = await montar();
    m.banco.trocaPendente = true;
    const r = await m.copiar(ADM, { conector_id: 'erp-1', senha: SENHA });
    expect([r.statusCode, r.json().codigo]).toEqual([403, 'TROCAR_SENHA']);
    expect(m.banco.chamadas).not.toContain('superadmin_senha_atual');
  });

  it('senha errada ou ausente: 400 VALIDACAO em campos.senha, sem executar e sem registrar falha de login', async () => {
    const m = await montar();
    const errada = await m.copiar(ADM, { conector_id: 'erp-1', senha: 'Senha-errada-1!' });
    expect(errada.statusCode).toBe(400);
    expect(errada.json()).toMatchObject({ codigo: 'VALIDACAO', campos: { senha: MENSAGEM_SENHA_NAO_CONFERE } });
    expect(errada.body).not.toContain('Senha-errada-1!');
    const ausente = await m.copiar(ADM, { conector_id: 'erp-1' });
    expect(ausente.json()).toMatchObject({ codigo: 'VALIDACAO', campos: { senha: MENSAGEM_SENHA_NAO_CONFERE } });
    expect(m.recebidos).toEqual([]);
    expect(m.banco.chamadas).not.toContain('superadmin_registrar_falha');
    expect(m.logs.join('\n')).not.toContain('Senha-errada-1!');
  });

  it('senha certa com corpo da rota inválido: 400 do corpo, depois da senha', async () => {
    const m = await montar();
    const r = await m.copiar(ADM, { senha: SENHA, outro: 1 });
    expect(r.statusCode).toBe(400);
    expect(m.banco.chamadas).toContain('superadmin_senha_atual');
    expect(m.recebidos).toEqual([]);
  });

  it('limite: 5 tentativas (certas ou erradas) por superadmin em 15 min; a 6ª é 429 sem conferir a senha; outro superadmin segue; a janela vence', async () => {
    const m = await montar();
    const respostas: number[] = [];
    for (let i = 0; i < LIMITE_CONFIRMAR_SENHA.maximo; i += 1) respostas.push((await m.copiar(ADM, { conector_id: 'erp-1', senha: i % 2 ? SENHA : 'errada' })).statusCode);
    expect(respostas).toEqual([400, 200, 400, 200, 400]);
    const conferidas = m.banco.chamadas.filter((f) => f === 'superadmin_senha_atual').length;
    const sexta = await m.copiar(ADM, { conector_id: 'erp-1', senha: SENHA });
    expect(sexta.statusCode).toBe(429);
    expect(sexta.json()).toMatchObject({ codigo: 'MUITAS_TENTATIVAS', detalhes: { retry_after_s: 900 } });
    expect(sexta.headers['retry-after']).toBe('900');
    expect(m.banco.chamadas.filter((f) => f === 'superadmin_senha_atual')).toHaveLength(conferidas);
    expect((await m.copiar(ADM2, { conector_id: 'erp-1', senha: SENHA })).statusCode).toBe(200);
    m.relogio.avancar(LIMITE_CONFIRMAR_SENHA.janela_s * 1000);
    expect((await m.copiar(ADM, { conector_id: 'erp-1', senha: SENHA })).statusCode).toBe(200);
  });

  it('recusa motivo senha (0105): gravada numa transação própria, depois do rollback da rota, sem a senha nos parâmetros', async () => {
    const m = await montar();
    const errada = await m.copiar(ADM, { conector_id: 'erp-1', senha: 'Senha-errada-1!' });
    expect(errada.statusCode).toBe(400);
    expect(m.banco.recusas).toHaveLength(1);
    const [r] = m.banco.recusas;
    expect(r!.params).toEqual(['senha', 'plataforma.cadastros.entrada', expect.any(String)]);
    expect(r!.params[2]).not.toBe('');
    expect(r!.superadmin_id).toBe(ADM);
    expect(m.banco.conferidaEm).toHaveLength(1);
    expect(r!.transacao).toBeGreaterThan(m.banco.conferidaEm[0]!);
    expect(JSON.stringify(r!.params)).not.toContain('Senha-errada-1!');
    expect(JSON.stringify(r!.params)).not.toContain(HASH);
  });

  it('senha certa, senha ausente e corpo inválido não gravam recusa', async () => {
    const m = await montar();
    expect((await m.copiar(ADM, { conector_id: 'erp-1', senha: SENHA })).statusCode).toBe(200);
    expect((await m.copiar(ADM, { conector_id: 'erp-1' })).statusCode).toBe(400);
    expect((await m.copiar(ADM, { senha: SENHA, outro: 1 })).statusCode).toBe(400);
    expect(m.banco.recusas).toEqual([]);
    expect(m.banco.chamadas).not.toContain('superadmin_confirmar_senha_recusada');
  });

  it('recusa motivo limite (0105): a 6ª tentativa grava limite sem conferir a senha e a senha não vai nos parâmetros', async () => {
    const m = await montar();
    for (let i = 0; i < LIMITE_CONFIRMAR_SENHA.maximo; i += 1) await m.copiar(ADM, { conector_id: 'erp-1', senha: SENHA });
    const conferidas = m.banco.conferidaEm.length;
    const sexta = await m.copiar(ADM, { conector_id: 'erp-1', senha: SENHA });
    expect(sexta.statusCode).toBe(429);
    expect(m.banco.conferidaEm).toHaveLength(conferidas);
    expect(m.banco.recusas.map((r) => r.params.slice(0, 2))).toEqual([['limite', 'plataforma.cadastros.entrada']]);
    expect(JSON.stringify(m.banco.recusas)).not.toContain(SENHA);
  });

  it('gravação da recusa falha: 400 e 429 saem iguais, com warn sem senha nem mensagem do banco', async () => {
    const m = await montar();
    m.banco.falharRecusa = '40001';
    const errada = await m.copiar(ADM, { conector_id: 'erp-1', senha: 'Senha-errada-1!' });
    expect(errada.statusCode).toBe(400);
    expect(errada.json()).toMatchObject({ codigo: 'VALIDACAO', campos: { senha: MENSAGEM_SENHA_NAO_CONFERE } });
    for (let i = 1; i < LIMITE_CONFIRMAR_SENHA.maximo; i += 1) await m.copiar(ADM, { conector_id: 'erp-1', senha: SENHA });
    const sexta = await m.copiar(ADM, { conector_id: 'erp-1', senha: SENHA });
    expect([sexta.statusCode, sexta.headers['retry-after']]).toEqual([429, '900']);
    expect(m.banco.recusas).toEqual([]);
    const avisos = m.logs.filter((l) => l.includes('confirmar_senha_recusada_sem_auditoria')).map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(avisos.map((a) => [a.level, a.motivo, a.acao, a.codigo])).toEqual([
      [40, 'senha', 'plataforma.cadastros.entrada', '40001'],
      [40, 'limite', 'plataforma.cadastros.entrada', '40001'],
    ]);
    const tudo = m.logs.join('\n');
    expect(tudo).not.toContain('Senha-errada-1!');
    expect(tudo).not.toContain(SENHA);
    expect(tudo).not.toContain('falha simulada');
  });

  it('🟡3: plugin montado sem o definirPluginPlataforma com rota por etapa e confirmarSenha: a API não sobe (a senha seria pulada)', async () => {
    const cru = {
      rotas: [{ metodo: 'POST', caminho: '/empresas/:id/teste/etapa', acao: 'plataforma.cadastros.carga', transacoes: 'por_etapa', confirmarSenha: true, executar: async () => ({}) }],
    } as unknown as PluginPlataforma;
    await expect(montar([cru])).rejects.toThrow('plataforma: rota por etapa POST /empresas/:id/teste/etapa com confirmação de senha');
  });
});
