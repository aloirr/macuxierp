/**
 * Regressão DB (2A-02, PostgreSQL 16 real):
 * Prova que inativar (`POST /usuarios/:id/inativar`, `DELETE /usuarios/:id`, `PATCH /usuarios/:id { ativo: false }`),
 * excluir (`POST /usuarios/:id/excluir`) e redefinir senha (`POST /usuarios/:id/redefinir-senha`) pelo BKO (`modulo-core`)
 * revogam imediatamente 100% das sessões vivas (`revogada_em IS NOT NULL`) do usuário em `plataforma.sessao` na mesma transação,
 * respeitando RLS, preservando sessões de outros usuários/tenants e respeitando RN-CORE-01, RN-CORE-56 e RN-CORE-57.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { ArmazenamentoMemoria, criarEvento, type ContextoRota, type Transacao } from '@macuxierp/platform-sdk';
import { criarBancoEfemero, criarTenant, PG_DISPONIVEL, type BancoEfemero } from '@macuxierp/platform-sdk/pg-testes';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { contasDeTeste } from './contas-teste';
import { lerChaveA1 } from './index';
import { PfxInvalido } from './portas';
import { RepositorioCoreSql } from './repositorio-sql';
import { criarPluginCore } from './rotas';

interface Conexao {
  query(sql: string, parametros?: unknown[]): Promise<{ rows: unknown[] }>;
  release(): void;
}

class TransacaoApp implements Transacao {
  private aberta = true;
  private constructor(private readonly c: Conexao) {}

  static async abrir(b: BancoEfemero, tenant: string): Promise<TransacaoApp> {
    const c: Conexao = await b.admin.connect();
    await c.query('BEGIN');
    await c.query('SET LOCAL ROLE macuxierp_app');
    await c.query("SELECT set_config('app.tenant_id', $1, true)", [tenant]);
    return new TransacaoApp(c);
  }

  async consultar<L>(sql: string, p: readonly unknown[] = []): Promise<L[]> {
    return (await this.c.query(sql, p as unknown[])).rows as L[];
  }

  async confirmar(): Promise<void> {
    await this.c.query('COMMIT').finally(() => this.fechar());
  }

  async descartar(): Promise<void> {
    if (!this.aberta) return;
    await this.c.query('ROLLBACK').catch(() => undefined);
    this.fechar();
  }

  private fechar(): void {
    if (!this.aberta) return;
    this.aberta = false;
    this.c.release();
  }
}

const hashRefresh = (semente: string) => createHash('sha256').update(semente).digest('hex');

describe.skipIf(!PG_DISPONIVEL)('2A-02: revogação de sessões vivas em plataforma.sessao pelo modulo-core (PostgreSQL real)', () => {
  let b: BancoEfemero;
  let T1: string;
  let T2: string;
  const ADM_T1 = randomUUID();
  const TESTEMUNHA_T1 = randomUUID();
  const ADM_T2 = randomUUID();
  const repo = new RepositorioCoreSql();
  const abertas: TransacaoApp[] = [];

  const abrir = async (tenant = T1) => {
    const tx = await TransacaoApp.abrir(b, tenant);
    abertas.push(tx);
    return tx;
  };

  const criarUsuarioPg = async (tenant: string, email: string, nome: string, perfil: 'administrador' | 'vendedor' = 'vendedor') => {
    const id = randomUUID();
    await b.admin.query(
      "INSERT INTO plataforma.usuario (id, tenant_id, email, nome, senha_hash, perfil, ativo) VALUES ($1, $2, $3, $4, '$argon2id$hash-inicial', $5, true)",
      [id, tenant, email, nome, perfil],
    );
    return id;
  };

  const AGORA_TESTE = new Date('2026-12-13T03:00:00Z');
  const EXPIRA_TESTE = new Date(AGORA_TESTE.getTime() + 30 * 24 * 3_600_000);

  const criarSessaoPg = async (tenant: string, usuarioId: string, revogadaEm: Date | null = null) => {
    const id = randomUUID();
    const familia = randomUUID();
    await b.admin.query(
      `INSERT INTO plataforma.sessao (id, tenant_id, usuario_id, familia, refresh_hash, expira_em, revogada_em)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [id, tenant, usuarioId, familia, hashRefresh(`${id}:${randomUUID()}`), EXPIRA_TESTE, revogadaEm],
    );
    return id;
  };

  const sessoesDoUsuario = async (usuarioId: string) => {
    const { rows } = await b.admin.query(
      'SELECT id, revogada_em FROM plataforma.sessao WHERE usuario_id = $1 ORDER BY created_at, id',
      [usuarioId],
    );
    return rows as { id: string; revogada_em: Date | null }[];
  };

  const chamarRota = async (
    metodo: string,
    caminho: string,
    o: { tenant?: string; ator?: string; corpo?: unknown; params?: Record<string, string>; agora?: Date } = {},
  ) => {
    const tenant = o.tenant ?? T1;
    const ator = o.ator ?? ADM_T1;
    const agora = o.agora ?? AGORA_TESTE;
    const contas = contasDeTeste();
    const plugin = criarPluginCore({
      ...contas.deps,
      repo,
      hashSenha: async (s) => `$argon2id$teste$${s.length}`,
      leitorPfx: { abrir: async () => { throw new PfxInvalido('x'); } },
      chaveA1: lerChaveA1(randomBytes(32).toString('hex')),
      armazenamento: new ArmazenamentoMemoria(),
    });
    const rota = plugin.rotas.find((r) => r.metodo === metodo && r.caminho === caminho);
    if (!rota) throw new Error(`rota inexistente ${metodo} ${caminho}`);
    const tx = await abrir(tenant);
    try {
      const fuso = await repo.fusoDoTenant(tx);
      const c = {
        sessao: { usuario_id: ator, tenant_id: tenant, perfil: 'administrador', filial_ids: [] },
        tx,
        request_id: `req-${randomUUID()}`,
        agora,
        fuso,
        publicar: async (e: Parameters<ContextoRota['publicar']>[0]) =>
          criarEvento({ ...e, tenant_id: tenant, ator, request_id: 'req-2a02' }, agora),
        auditar: async () => undefined,
        auditarForaDaTransacao: () => undefined,
        enfileirar: async () => undefined,
      } as unknown as ContextoRota;
      const corpo = rota.corpo ? rota.corpo.parse(o.corpo) : undefined;
      const res = await rota.executar(c, { corpo, consulta: undefined, params: o.params ?? {}, cabecalhos: {}, arquivos: {}, todosArquivos: {} } as never);
      await tx.confirmar();
      return res;
    } catch (e) {
      await tx.descartar();
      throw e;
    }
  };

  beforeAll(async () => {
    b = await criarBancoEfemero();
    T1 = await criarTenant(b.admin, 'empresa-2a02-a');
    T2 = await criarTenant(b.admin, 'empresa-2a02-b');
    await b.admin.query("INSERT INTO core.empresa (tenant_id, razao_social, cnpj) VALUES ($1, 'Empresa A LTDA', '11222333000181')", [T1]);
    await b.admin.query("INSERT INTO core.empresa (tenant_id, razao_social, cnpj) VALUES ($1, 'Empresa B LTDA', '22333444000109')", [T2]);
    await b.admin.query(
      "INSERT INTO plataforma.usuario (id, tenant_id, email, nome, senha_hash, perfil, ativo) VALUES ($1, $2, 'adm@a.test', 'Admin A', '$argon2id$x', 'administrador', true)",
      [ADM_T1, T1],
    );
    await b.admin.query(
      "INSERT INTO plataforma.usuario (id, tenant_id, email, nome, senha_hash, perfil, ativo) VALUES ($1, $2, 'testemunha@a.test', 'Testemunha A', '$argon2id$x', 'vendedor', true)",
      [TESTEMUNHA_T1, T1],
    );
    await b.admin.query(
      "INSERT INTO plataforma.usuario (id, tenant_id, email, nome, senha_hash, perfil, ativo) VALUES ($1, $2, 'adm@b.test', 'Admin B', '$argon2id$x', 'administrador', true)",
      [ADM_T2, T2],
    );
    await criarSessaoPg(T1, TESTEMUNHA_T1);
    await criarSessaoPg(T2, ADM_T2);
  }, 120_000);

  afterAll(async () => {
    await Promise.all(abertas.map((s) => s.descartar().catch(() => undefined)));
    await b?.remover();
  });

  it('2A-02: POST /usuarios/:id/inativar revoga 100% das sessões vivas do usuário, preserva revogada_em antigo e não afeta outros usuários/tenants', async () => {
    const alvo = await criarUsuarioPg(T1, 'inativar-post@a.test', 'Alvo Inativar Post');
    const antiga = new Date('2026-01-10T10:00:00Z');
    const sViva1 = await criarSessaoPg(T1, alvo);
    const sViva2 = await criarSessaoPg(T1, alvo);
    const sAntiga = await criarSessaoPg(T1, alvo, antiga);

    await chamarRota('POST', '/usuarios/:id/inativar', { params: { id: alvo } });

    const todas = await sessoesDoUsuario(alvo);
    expect(todas).toHaveLength(3);
    expect(todas.find((s) => s.id === sViva1)?.revogada_em).toBeInstanceOf(Date);
    expect(todas.find((s) => s.id === sViva2)?.revogada_em).toBeInstanceOf(Date);
    expect(todas.find((s) => s.id === sAntiga)?.revogada_em?.getTime()).toBe(antiga.getTime());

    // Sessões de testemunha no mesmo tenant e no outro tenant continuam vivas
    expect((await sessoesDoUsuario(TESTEMUNHA_T1)).every((s) => s.revogada_em === null)).toBe(true);
    expect((await sessoesDoUsuario(ADM_T2)).every((s) => s.revogada_em === null)).toBe(true);
  });

  it('2A-02: DELETE /usuarios/:id e PATCH /usuarios/:id { ativo: false } revogam 100% das sessões vivas (inclusive re-inativação idempotente)', async () => {
    const alvoDel = await criarUsuarioPg(T1, 'inativar-del@a.test', 'Alvo Delete');
    await criarSessaoPg(T1, alvoDel);
    await criarSessaoPg(T1, alvoDel);

    const resDel = await chamarRota('DELETE', '/usuarios/:id', { params: { id: alvoDel } });
    expect(resDel.status).toBe(204);
    expect((await sessoesDoUsuario(alvoDel)).every((s) => s.revogada_em !== null)).toBe(true);

    // Sessão zumbi legada num usuário já inativo também é revogada em chamada idempotente de inativar
    const sZumbi = await criarSessaoPg(T1, alvoDel);
    await chamarRota('POST', '/usuarios/:id/inativar', { params: { id: alvoDel } });
    expect((await sessoesDoUsuario(alvoDel)).find((s) => s.id === sZumbi)?.revogada_em).toBeInstanceOf(Date);

    // PATCH com ativo: false
    const alvoPatch = await criarUsuarioPg(T1, 'inativar-patch@a.test', 'Alvo Patch');
    await criarSessaoPg(T1, alvoPatch);
    await criarSessaoPg(T1, alvoPatch);
    await chamarRota('PATCH', '/usuarios/:id', { params: { id: alvoPatch }, corpo: { ativo: false } });
    expect((await sessoesDoUsuario(alvoPatch)).every((s) => s.revogada_em !== null)).toBe(true);
  });

  it('2A-02: POST /usuarios/:id/excluir marca deleted_at e revoga 100% das sessões vivas do usuário na mesma transação', async () => {
    const alvo = await criarUsuarioPg(T1, 'excluir@a.test', 'Alvo Excluir');
    await criarSessaoPg(T1, alvo);
    await criarSessaoPg(T1, alvo);

    const res = await chamarRota('POST', '/usuarios/:id/excluir', { params: { id: alvo } });
    expect(res.corpo).toEqual({ id: alvo, situacao: 'excluido' });

    const { rows } = await b.admin.query('SELECT ativo, deleted_at FROM plataforma.usuario WHERE id = $1', [alvo]);
    expect(rows[0]).toMatchObject({ ativo: false });
    expect((rows[0] as { deleted_at: Date | null }).deleted_at).toBeInstanceOf(Date);
    expect((await sessoesDoUsuario(alvo)).every((s) => s.revogada_em !== null)).toBe(true);
    expect((await sessoesDoUsuario(TESTEMUNHA_T1)).every((s) => s.revogada_em === null)).toBe(true);
  });

  it('2A-02: POST /usuarios/:id/redefinir-senha revoga 100% das sessões vivas do usuário na mesma transação', async () => {
    const alvo = await criarUsuarioPg(T1, 'redefinir@a.test', 'Alvo Redefinir');
    await criarSessaoPg(T1, alvo);
    await criarSessaoPg(T1, alvo);

    const res = await chamarRota('POST', '/usuarios/:id/redefinir-senha', { params: { id: alvo } });
    expect(res.corpo).toEqual({ email_enviado: true });

    const todas = await sessoesDoUsuario(alvo);
    expect(todas).toHaveLength(2);
    expect(todas.every((s) => s.revogada_em !== null)).toBe(true);
    expect((await sessoesDoUsuario(TESTEMUNHA_T1)).every((s) => s.revogada_em === null)).toBe(true);
  });

  it('2A-02 (RN-CORE-57, RN-CORE-01, atomicidade): senha-temporaria, edição comum, recusa e ROLLBACK não revogam sessões', async () => {
    const alvo = await criarUsuarioPg(T1, 'preserva@a.test', 'Alvo Preserva');
    await criarSessaoPg(T1, alvo);

    // Edição de nome não revoga
    await chamarRota('PATCH', '/usuarios/:id', { params: { id: alvo }, corpo: { nome: 'Alvo Renomeado' } });
    expect((await sessoesDoUsuario(alvo)).every((s) => s.revogada_em === null)).toBe(true);

    // RN-CORE-57: senha temporária em paralelo não revoga
    await chamarRota('POST', '/usuarios/:id/senha-temporaria', { params: { id: alvo } });
    expect((await sessoesDoUsuario(alvo)).every((s) => s.revogada_em === null)).toBe(true);

    // RN-CORE-01: tentativa recusada de excluir último admin de T2 não revoga sessão dele
    await expect(
      chamarRota('POST', '/usuarios/:id/excluir', { tenant: T2, ator: randomUUID(), params: { id: ADM_T2 } }),
    ).rejects.toMatchObject({ status: 422, codigo: 'RN-CORE-01' });
    expect((await sessoesDoUsuario(ADM_T2)).every((s) => s.revogada_em === null)).toBe(true);

    // Atomicidade na mesma transação: ROLLBACK desfaz a revogação
    const txRollback = await abrir(T1);
    await repo.definirSenha(txRollback, alvo, '$argon2id$descartado');
    // Dentro da transação ainda não confirmada, a linha está revogada; após ROLLBACK volta a ficar viva
    const dentro = await txRollback.consultar<{ revogada_em: Date | null }>(
      'SELECT revogada_em FROM plataforma.sessao WHERE usuario_id = $1',
      [alvo],
    );
    expect(dentro.every((s) => s.revogada_em !== null)).toBe(true);
    await txRollback.descartar();
    expect((await sessoesDoUsuario(alvo)).every((s) => s.revogada_em === null)).toBe(true);
  });
});
