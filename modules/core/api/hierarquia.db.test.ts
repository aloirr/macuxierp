/**
 * T-0151 (ADR 0025, migração 0097): o adaptador SQL da hierarquia contra o PostgreSQL real, no papel `macuxierp_app` e
 * com `app.tenant_id` (RLS valendo). Cada teste roda numa transação que termina em ROLLBACK. Sem Postgres o teste pula
 * (falha com `MACUXI_PG_EXIGIR=1`). Local: `bash db/scripts/pg-local.sh`.
 */
import { randomUUID } from 'node:crypto';
import type { Transacao } from '@macuxierp/platform-sdk';
import { criarBancoEfemero, criarTenant, PG_DISPONIVEL, type BancoEfemero } from '@macuxierp/platform-sdk/pg-testes';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RepositorioCoreSql } from './repositorio-sql';
import type { NovoUsuario } from './portas';

const AGORA = new Date('2026-11-30T15:00:00Z');
const FILIAL = randomUUID();

describe.skipIf(!PG_DISPONIVEL)('hierarquia de usuários no PostgreSQL real (0097, RN-CORE-43 a 47)', () => {
  let b: BancoEfemero;
  let T: string;
  let T2: string;
  const repo = new RepositorioCoreSql();
  const [ADM, GER, SUP, VEN, VEN2] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];

  /** Transação do app no tenant; sempre desfaz (nada vaza entre os testes). */
  async function noTenant<R>(tenant: string, fn: (tx: Transacao) => Promise<R>, papel: 'macuxierp_app' | 'macuxierp_worker' = 'macuxierp_app'): Promise<R> {
    const c = await b.admin.connect();
    try {
      await c.query('BEGIN');
      await c.query(`SET LOCAL ROLE ${papel}`);
      await c.query("SELECT set_config('app.tenant_id', $1, true)", [tenant]);
      const tx: Transacao = { consultar: async <L>(sql: string, p: readonly unknown[] = []) => (await c.query(sql, p as unknown[])).rows as L[] };
      return await fn(tx);
    } finally {
      await c.query('ROLLBACK').catch(() => undefined);
      c.release();
    }
  }

  const novo = (id: string, nome: string, perfil: NovoUsuario['perfil'], extra: Partial<NovoUsuario> = {}): NovoUsuario => ({
    id, nome, email: `${nome.toLowerCase().replace(/\W/g, '')}@piloto.test`, perfil, filial_ids: [FILIAL], ativo: true, external_id: null,
    senha_hash: '$argon2id$x', acessa_sistema: true, telefone: null, superior_id: null, ...extra,
  });

  /** Gerente > supervisor > vendedor, e um vendedor sem acesso direto no gerente. */
  async function semear(tx: Transacao): Promise<void> {
    await repo.criarUsuario(tx, novo(ADM, 'Admin', 'administrador'));
    await repo.criarUsuario(tx, novo(GER, 'Gerente', 'gerente'));
    await repo.definirAutor(tx, ADM);
    await repo.criarUsuario(tx, novo(SUP, 'Supervisor', 'supervisor', { superior_id: GER }));
    await repo.criarUsuario(tx, novo(VEN, 'Vendedor', 'vendedor', { superior_id: SUP, telefone: '92999990000' }));
    await repo.criarUsuario(tx, novo(VEN2, 'Vendedor Sem Acesso', 'vendedor', { superior_id: GER, acessa_sistema: false, email: null, senha_hash: null }));
  }

  beforeAll(async () => {
    b = await criarBancoEfemero();
    T = await criarTenant(b.admin, 'empresa-hier');
    T2 = await criarTenant(b.admin, 'outra-hier');
  }, 120_000);
  afterAll(async () => {
    await b?.remover();
  });

  it('RN-CORE-45: o trio do momento vem da função do banco; o gerente é herdado do supervisor', async () => {
    await noTenant(T, async (tx) => {
      await semear(tx);
      const h = await repo.hierarquias(tx, [VEN, VEN2, GER]);
      const por = new Map(h.map((x) => [x.usuario_id, x]));
      expect(por.get(VEN)).toMatchObject({ superior_id: SUP, supervisor_id: SUP, gerente_id: GER });
      expect(por.get(VEN2)).toMatchObject({ superior_id: GER, supervisor_id: null, gerente_id: GER });
      expect(por.get(GER)).toMatchObject({ superior_id: null, gerente_id: null });
      expect((await repo.resumos(tx, [GER, SUP])).map((r) => r.nome).sort()).toEqual(['Gerente', 'Supervisor']);
    });
  });

  it('RN-CORE-47: subordinados diretos e indiretos, com filtro de perfil; contagem dos diretos', async () => {
    await noTenant(T, async (tx) => {
      await semear(tx);
      expect((await repo.subordinados(tx, GER)).sort()).toEqual([SUP, VEN, VEN2].sort());
      expect(await repo.subordinados(tx, GER, 'vendedor')).toHaveLength(2);
      expect(await repo.subordinados(tx, SUP)).toEqual([VEN]);
      expect(await repo.subordinados(tx, VEN)).toEqual([]);
      expect(await repo.contarSubordinadosDiretos(tx, GER)).toBe(2);
      const equipe = await repo.listarUsuarios(tx, { limite: 50, inativos: true, restrito_a: await repo.subordinados(tx, SUP) });
      expect(equipe.map((u) => u.id)).toEqual([VEN]);
    });
  });

  it('RN-CORE-46: usuário sem acesso grava sem e-mail e sem senha; o filtro acessa_sistema e a criação idempotente do vendedor funcionam', async () => {
    await noTenant(T, async (tx) => {
      await semear(tx);
      const sem = await repo.listarUsuarios(tx, { limite: 50, inativos: true, acessa_sistema: false });
      expect(sem.map((u) => [u.id, u.email, u.acessa_sistema])).toEqual([[VEN2, null, false]]);
      const id = randomUUID();
      const d = { id, nome: 'Vendedor da Carga', filial_id: FILIAL, external_id: 'V-1', ativo: true };
      await repo.garantirVendedorSemAcesso(tx, d);
      await repo.garantirVendedorSemAcesso(tx, { ...d, nome: 'Outro Nome' });
      const u = await repo.usuarioPorId(tx, id);
      expect(u).toMatchObject({ nome: 'Vendedor da Carga', perfil: 'vendedor', acessa_sistema: false, email: null });
    });
  });

  it('RN-CORE-46: vendedor inativo vira usuário inativo; ativo omitido = ativo', async () => {
    await noTenant(T, async (tx) => {
      const inativo = randomUUID();
      const omitido = randomUUID();
      await repo.garantirVendedorSemAcesso(tx, { id: inativo, nome: 'Vendedor Inativo', filial_id: FILIAL, external_id: 'V-I1', ativo: false });
      await repo.garantirVendedorSemAcesso(tx, { id: omitido, nome: 'Vendedor Omitido', filial_id: FILIAL, external_id: 'V-I2' });
      expect(await repo.usuarioPorId(tx, inativo)).toMatchObject({ ativo: false, acessa_sistema: false });
      expect(await repo.usuarioPorId(tx, omitido)).toMatchObject({ ativo: true, acessa_sistema: false });
    });
  });

  it('RN-CORE-46: o papel worker (sem INSERT em plataforma.usuario) garante o vendedor pela função, e repetir não duplica', async () => {
    const id = randomUUID();
    const d = { id, nome: 'Vendedor do Worker', filial_id: FILIAL, external_id: 'V-W1', ativo: true };
    await noTenant(
      T,
      async (tx) => {
        await repo.garantirVendedorSemAcesso(tx, d);
        await repo.garantirVendedorSemAcesso(tx, { ...d, nome: 'Outro Nome' });
        // A 0158 reserva a recuperação de acesso para a API. O worker só lê os dados necessários ao vendedor.
        const linhas = await tx.consultar(
          'SELECT nome, perfil, acessa_sistema, email FROM plataforma.usuario WHERE id = $1',
          [id],
        );
        expect(linhas).toEqual([{ nome: 'Vendedor do Worker', perfil: 'vendedor', acessa_sistema: false, email: null }]);
        const permissoes = await tx.consultar(
          "SELECT has_column_privilege('plataforma.usuario', 'data_nascimento', 'SELECT') AS nascimento, has_column_privilege('plataforma.usuario', 'email_recuperacao', 'SELECT') AS recuperacao",
        );
        expect(permissoes).toEqual([{ nascimento: false, recuperacao: false }]);
      },
      'macuxierp_worker',
    );
  });

  it('RN-CORE-46: nome fora do formato vira 422 (MXU21) e o id de outro tenant vira erro interno sem dado pessoal (MXU22)', async () => {
    const outro = randomUUID();
    const T3 = await criarTenant(b.admin, 'dono-do-id-hier'); // tenant só deste teste: o histórico do usuário é só de inserção
    await b.admin.query(
      `INSERT INTO plataforma.usuario (id, tenant_id, nome, perfil, acessa_sistema, email, senha_hash) VALUES ($1, $2, 'Alheio Secreto', 'vendedor', false, NULL, NULL)`,
      [outro, T3],
    );
    await noTenant(T, async (tx) => {
      await expect(repo.garantirVendedorSemAcesso(tx, { id: randomUUID(), nome: 'X', filial_id: FILIAL, external_id: null, ativo: true })).rejects.toMatchObject({ status: 422 });
    });
    await noTenant(T, async (tx) => {
      const falha = await repo.garantirVendedorSemAcesso(tx, { id: outro, nome: 'Vendedor Tentativa', filial_id: FILIAL, external_id: 'V-X', ativo: true }).catch((e: Error) => e);
      expect(falha).toBeInstanceOf(Error);
      expect((falha as Error).message).toContain('MXU22');
      expect((falha as Error).message).not.toMatch(/Tentativa|V-X|Alheio/);
    });
  });

  it('RN-CORE-46: desligar o acesso apaga a senha e revoga as sessões; ligar de novo com e-mail e senha volta a acessar', async () => {
    await noTenant(T, async (tx) => {
      await semear(tx);
      const off = await repo.atualizarUsuario(tx, VEN, { acessa_sistema: false }, AGORA);
      expect(off).toMatchObject({ acessa_sistema: false });
      const [r] = await tx.consultar<{ senha_hash: string | null }>('SELECT senha_hash FROM plataforma.usuario WHERE id = $1', [VEN]);
      expect(r?.senha_hash).toBeNull();
      const on = await repo.atualizarUsuario(tx, VEN, { acessa_sistema: true, senha_hash: '$argon2id$novo' }, AGORA);
      expect(on).toMatchObject({ acessa_sistema: true });
    });
  });

  it('RN-CORE-46: o banco recusa perfil que precisa de acesso sem acesso (CHECK), mesmo que a API falhasse', async () => {
    await noTenant(T, async (tx) => {
      await semear(tx);
      await expect(repo.atualizarUsuario(tx, ADM, { acessa_sistema: false }, AGORA)).rejects.toMatchObject({ code: '23514' });
    });
  });

  it('RN-CORE-43: telefone e superior nulos explícitos limpam o valor; o que não veio não muda', async () => {
    await noTenant(T, async (tx) => {
      await semear(tx);
      const a = await repo.atualizarUsuario(tx, VEN, { telefone: null, superior_id: null }, AGORA);
      expect(a).toMatchObject({ telefone: null, superior_id: null, nome: 'Vendedor' });
      const b2 = await repo.atualizarUsuario(tx, VEN, { nome: 'Vendedor B' }, AGORA);
      expect(b2).toMatchObject({ superior_id: null, nome: 'Vendedor B' });
    });
  });

  it('RN-CORE-44: o gatilho do banco recusa o ciclo (23514, MXU10) mesmo sem a checagem da API', async () => {
    await noTenant(T, async (tx) => {
      await semear(tx);
      // gerente sob o próprio vendedor fecha GER > SUP > VEN > GER
      await expect(repo.atualizarUsuario(tx, GER, { superior_id: VEN }, AGORA)).rejects.toMatchObject({ code: '23514' });
    });
  });

  it('ADR 0025 §1.2: o histórico grava a criação e cada troca, com o autor de app.usuario_id, e pagina por cursor (uuid)', async () => {
    await noTenant(T, async (tx) => {
      await semear(tx);
      await repo.definirAutor(tx, GER);
      await repo.atualizarUsuario(tx, VEN, { superior_id: GER }, AGORA);
      await repo.atualizarUsuario(tx, VEN, { nome: 'Sem troca de superior' }, AGORA);
      const h = await repo.historicoSuperior(tx, VEN, { limite: 10 });
      // Tudo na mesma transação: o now() do banco é igual nas duas linhas, então a ordem entre elas é só pelo id; confere como conjunto.
      const linhas = h.map((x) => [x.superior_de?.nome ?? null, x.superior_para?.nome ?? null, x.alterado_por_nome, x.perfil].join('|')).sort();
      expect(linhas).toEqual(['Supervisor|Gerente|Gerente|vendedor', '|Supervisor|Admin|vendedor'].sort());
      const pagina1 = await repo.historicoSuperior(tx, VEN, { limite: 1 });
      const pagina2 = await repo.historicoSuperior(tx, VEN, { limite: 1, cursor: pagina1[0]?.id });
      expect(pagina2).toHaveLength(1);
      expect(pagina2[0]?.id).not.toBe(pagina1[0]?.id);
    });
  });

  it('RN-CORE-43: candidatos a superior só ativos e vivos dos perfis pedidos', async () => {
    await noTenant(T, async (tx) => {
      await semear(tx);
      await repo.atualizarUsuario(tx, SUP, { ativo: false }, AGORA);
      expect((await repo.candidatosSuperior(tx, ['supervisor', 'gerente'])).map((c) => c.id)).toEqual([GER]);
      expect(await repo.candidatosSuperior(tx, [])).toEqual([]);
    });
  });

  it('RLS: outra empresa não enxerga a hierarquia nem a equipe', async () => {
    // Grava (e confirma) pelo admin do banco, fora da RLS, duas linhas da empresa T; a empresa T2 não pode vê-las.
    const [g, v] = [randomUUID(), randomUUID()];
    await b.admin.query("INSERT INTO plataforma.usuario (id, tenant_id, email, nome, senha_hash, perfil) VALUES ($1, $2, 'g@rls.test', 'Gerente Rls', '$argon2id$x', 'gerente')", [g, T]);
    await b.admin.query("INSERT INTO plataforma.usuario (id, tenant_id, email, nome, senha_hash, perfil, superior_id) VALUES ($1, $2, 'v@rls.test', 'Vendedor Rls', '$argon2id$x', 'vendedor', $3)", [v, T, g]);
    await noTenant(T, async (tx) => {
      expect(await repo.subordinados(tx, g)).toEqual([v]);
    });
    await noTenant(T2, async (tx) => {
      expect(await repo.hierarquias(tx, [v, g])).toEqual([]);
      expect(await repo.subordinados(tx, g)).toEqual([]);
      expect(await repo.resumos(tx, [v])).toEqual([]);
    });
  });
});
