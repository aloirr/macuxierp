/**
 * T-0151 (v0.3.38, ADR 0025), lote 1 do testes: a hierarquia de usuários no banco migrado inteiro (0097 a 0099 sobre
 * todas as anteriores), gravada e lida no papel real da API (`macuxierp_app`, RLS valendo, como o core grava).
 * - RN-CORE-43: superior gravado pelo app, com o histórico só de inclusão (de, para e quem, por gatilho);
 * - RN-CORE-44: o banco recusa o ciclo (de 1, 2 e 3 passos) como defesa, mesmo que a API deixe passar;
 * - RN-CORE-45: supervisor e gerente calculados, e trocar o gerente do supervisor muda o do vendedor na hora;
 * - multi-tenant: superior de outro tenant recusado (FK composta), e o histórico do superior sob a RLS.
 * O perfil aceito por perfil (vendedor → supervisor ou gerente etc., 422 da API) é do domain do core e entra no lote 2,
 * com as rotas; o banco não confere perfil do superior. O que o banco-dados já cobre (CHECKs um a um, migração de dados,
 * reexecução, privilégios por coluna) fica em db/testes/hierarquia-0097.db.test.ts.
 * Dados fictícios. Sem Postgres, pula; com MACUXI_PG_EXIGIR=1, falha.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { criarBancoEfemero, PG_DISPONIVEL, type BancoEfemero } from '../../../packages/platform-sdk/src/pg-testes';
import { fixtureModulos, fixturePlataforma, novoTenant } from '../../../db/testes/fixture';
import { comoPapel, type ClientePg } from '../../apoio/portal-pg';

const APP = 'macuxierp_app';
const A = novoTenant('t0151-hier-a');
const B = novoTenant('t0151-hier-b');

describe.skipIf(!PG_DISPONIVEL)('T-0151: hierarquia de usuários no banco, no papel do app (RN-CORE-43 a 45)', () => {
  let b: BancoEfemero;

  /** Roda como o app no tenant, com o autor em app.usuario_id (como o core põe), e confirma. */
  const noApp = <T>(tenant: string, fn: (c: ClientePg) => Promise<T>, autor?: string): Promise<T> =>
    comoPapel(b, APP, { tenant, confirmar: true }, async (c) => {
      if (autor) await c.query("SELECT set_config('app.usuario_id', $1, true)", [autor]);
      return fn(c);
    });
  /** SQLSTATE e constraint do erro de `sql` no app (desfeito), ou null se passou. */
  const recusaNoApp = async (tenant: string, sql: string, params: unknown[] = []): Promise<string | null> => {
    try {
      await comoPapel(b, APP, { tenant }, (c) => c.query(sql, params));
      return null;
    } catch (e) {
      const x = e as { code?: string; constraint?: string };
      return `${x.code ?? String(e)}${x.constraint ? ` ${x.constraint}` : ''}`;
    }
  };
  /** Usuário sem acesso (RN-CORE-46: sem e-mail nem senha) gravado pelo app; devolve o id. */
  const novoUsuario = async (tenant: string, perfil: string, superior: string | null = null, autor?: string): Promise<string> => {
    const id = randomUUID();
    await noApp(
      tenant,
      (c) => c.query('INSERT INTO plataforma.usuario (id, tenant_id, nome, perfil, acessa_sistema, superior_id) VALUES ($1, $2, $3, $4, false, $5)', [id, tenant, `Usuario ${perfil} ficticio`, perfil, superior]),
      autor,
    );
    return id;
  };
  const hierarquia = (tenant: string, id: string) =>
    noApp(tenant, async (c) => (await c.query('SELECT supervisor_id, gerente_id FROM plataforma.hierarquia_do_usuario($1)', [id])).rows[0] as { supervisor_id: string | null; gerente_id: string | null } | undefined);

  beforeAll(async () => {
    b = await criarBancoEfemero();
    await b.admin.query([A, B].map((t) => fixturePlataforma(t) + fixtureModulos(t)).join('\n'));
  });
  afterAll(async () => {
    await b?.remover();
  });

  it('RN-CORE-43 e RN-CORE-45: o app grava vendedor → supervisor → gerente, e o banco calcula supervisor e gerente', async () => {
    const gerente = await novoUsuario(A.id, 'gerente');
    const supervisor = await novoUsuario(A.id, 'supervisor', gerente);
    const vendedor = await novoUsuario(A.id, 'vendedor', supervisor);
    const direto = await novoUsuario(A.id, 'vendedor', gerente);
    const administrativo = await novoUsuario(A.id, 'administrativo', supervisor);
    expect(await hierarquia(A.id, vendedor)).toEqual({ supervisor_id: supervisor, gerente_id: gerente });
    expect(await hierarquia(A.id, direto)).toEqual({ supervisor_id: null, gerente_id: gerente });
    expect(await hierarquia(A.id, administrativo)).toEqual({ supervisor_id: supervisor, gerente_id: gerente });
    expect(await hierarquia(A.id, gerente)).toEqual({ supervisor_id: null, gerente_id: null });
    const abaixo = await noApp(A.id, async (c) => (await c.query('SELECT s::text AS id FROM plataforma.subordinados($1) s ORDER BY 1', [gerente])).rows.map((r) => r.id));
    expect(abaixo).toEqual([supervisor, vendedor, direto, administrativo].sort());
  });

  it('RN-CORE-45: trocar o gerente do supervisor muda na hora o gerente de todos os vendedores dele', async () => {
    const g1 = await novoUsuario(A.id, 'gerente');
    const g2 = await novoUsuario(A.id, 'gerente');
    const sup = await novoUsuario(A.id, 'supervisor', g1);
    const v1 = await novoUsuario(A.id, 'vendedor', sup);
    const v2 = await novoUsuario(A.id, 'vendedor', sup);
    await noApp(A.id, (c) => c.query('UPDATE plataforma.usuario SET superior_id = $1 WHERE id = $2', [g2, sup]), A.usuario);
    for (const v of [v1, v2]) expect(await hierarquia(A.id, v)).toEqual({ supervisor_id: sup, gerente_id: g2 });
  });

  it('RN-CORE-43: toda troca de superior vai ao histórico (de, para, perfil e quem), e o app não edita nem apaga o histórico', async () => {
    const g1 = await novoUsuario(A.id, 'gerente');
    const g2 = await novoUsuario(A.id, 'gerente');
    const sup = await novoUsuario(A.id, 'supervisor', g1, A.usuario);
    await noApp(A.id, (c) => c.query('UPDATE plataforma.usuario SET superior_id = $1 WHERE id = $2', [g2, sup]), A.usuario);
    await noApp(A.id, (c) => c.query('UPDATE plataforma.usuario SET superior_id = NULL WHERE id = $1', [sup]), A.usuario);
    // Salvar sem mudar o superior não grava linha.
    await noApp(A.id, (c) => c.query("UPDATE plataforma.usuario SET nome = 'Supervisor renomeado' WHERE id = $1", [sup]), A.usuario);
    const linhas = await noApp(A.id, async (c) =>
      (await c.query('SELECT superior_de, superior_para, perfil, alterado_por FROM plataforma.usuario_superior_historico WHERE usuario_id = $1 ORDER BY alterado_em, created_at', [sup])).rows,
    );
    expect(linhas).toHaveLength(3);
    expect(linhas).toEqual(
      expect.arrayContaining([
        { superior_de: null, superior_para: g1, perfil: 'supervisor', alterado_por: A.usuario },
        { superior_de: g1, superior_para: g2, perfil: 'supervisor', alterado_por: A.usuario },
        { superior_de: g2, superior_para: null, perfil: 'supervisor', alterado_por: A.usuario },
      ]),
    );
    for (const sql of [
      'UPDATE plataforma.usuario_superior_historico SET superior_para = NULL WHERE usuario_id = $1',
      'DELETE FROM plataforma.usuario_superior_historico WHERE usuario_id = $1',
    ]) {
      expect(await recusaNoApp(A.id, sql, [sup]), sql).toBe('42501');
    }
    expect(
      await recusaNoApp(A.id, 'INSERT INTO plataforma.usuario_superior_historico (tenant_id, usuario_id, perfil) VALUES ($1, $2, $3)', [A.id, sup, 'supervisor']),
    ).toBe('42501');
  });

  it('RN-CORE-44: o banco recusa o ciclo de 1, 2 e 3 passos (23514), e nada muda', async () => {
    const g = await novoUsuario(A.id, 'gerente');
    const s = await novoUsuario(A.id, 'supervisor', g);
    const v = await novoUsuario(A.id, 'vendedor', s);
    // Superior de si mesmo: o gatilho (BEFORE) recusa antes do CHECK usuario_superior_ck; os dois são 23514.
    expect(await recusaNoApp(A.id, 'UPDATE plataforma.usuario SET superior_id = id WHERE id = $1', [g])).toMatch(/^23514 usuario_(sem_ciclo|superior_ck)$/);
    expect(await recusaNoApp(A.id, 'UPDATE plataforma.usuario SET superior_id = $1 WHERE id = $2', [s, g])).toBe('23514 usuario_sem_ciclo');
    expect(await recusaNoApp(A.id, 'UPDATE plataforma.usuario SET superior_id = $1 WHERE id = $2', [v, g])).toBe('23514 usuario_sem_ciclo');
    expect(await hierarquia(A.id, v)).toEqual({ supervisor_id: s, gerente_id: g });
    expect(await hierarquia(A.id, g)).toEqual({ supervisor_id: null, gerente_id: null });
  });

  it('multi-tenant: superior de outro tenant é recusado (23503), na criação e na troca', async () => {
    const gerenteB = await novoUsuario(B.id, 'gerente');
    const vendedorA = await novoUsuario(A.id, 'vendedor');
    expect(
      await recusaNoApp(A.id, 'INSERT INTO plataforma.usuario (id, tenant_id, nome, perfil, acessa_sistema, superior_id) VALUES ($1, $2, $3, $4, false, $5)', [randomUUID(), A.id, 'Vendedor ficticio', 'vendedor', gerenteB]),
    ).toBe('23503 usuario_superior_fk');
    expect(await recusaNoApp(A.id, 'UPDATE plataforma.usuario SET superior_id = $1 WHERE id = $2', [gerenteB, vendedorA])).toBe('23503 usuario_superior_fk');
    // Sob a RLS do tenant A, as funções da hierarquia não enxergam o usuário de B.
    expect(await hierarquia(A.id, gerenteB)).toBeUndefined();
  });

  it('multi-tenant: o histórico do superior fica sob a RLS (A não lê linha de B nem grava com o tenant de B)', async () => {
    const gB = await novoUsuario(B.id, 'gerente');
    await novoUsuario(B.id, 'supervisor', gB);
    const deB = await noApp(A.id, async (c) => (await c.query('SELECT count(*)::int AS n FROM plataforma.usuario_superior_historico WHERE tenant_id = $1', [B.id])).rows[0].n);
    expect(deB).toBe(0);
    const proprias = await noApp(B.id, async (c) => (await c.query('SELECT count(*)::int AS n FROM plataforma.usuario_superior_historico')).rows[0].n);
    expect(proprias).toBeGreaterThanOrEqual(2);
    // O app em A não grava usuário no tenant B (a política recusa antes do gatilho).
    expect(
      await recusaNoApp(A.id, 'INSERT INTO plataforma.usuario (id, tenant_id, nome, perfil, acessa_sistema) VALUES ($1, $2, $3, $4, false)', [randomUUID(), B.id, 'Vendedor ficticio', 'vendedor']),
    ).toBe('42501');
  });
});
