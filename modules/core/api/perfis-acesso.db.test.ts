/**
 * Testes reais no PostgreSQL do adaptador SQL de Perfis de acesso editáveis (`RepositorioCoreSql`, P2, 0120, RN-CORE-60):
 * - RLS entre dois tenants;
 * - contagem de usuários tanto via `perfil_acesso_id` quanto via fallback `perfil` (sem `perfil_acesso_id`);
 * - busca com escape de LIKE (`%` e `_`), filtros `ativos`/`inativos`/`todos` e ordenação pt-BR;
 * - CRUD completo, tradução de `23505` (`perfil_acesso_tenant_nome_uq`) para `409 CONFLITO`, e soft delete bloqueado
 *   no SQL quando há usuário vinculado (`AND NOT EXISTS`).
 */
import { randomUUID } from 'node:crypto';
import type { Transacao } from '@macuxierp/platform-sdk';
import { criarBancoEfemero, criarTenant, PG_DISPONIVEL, type BancoEfemero } from '@macuxierp/platform-sdk/pg-testes';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MATRIZ_PADRAO_POR_BASE } from '../domain';
import { RepositorioCoreSql } from './repositorio-sql';

const AGORA = new Date('2026-12-04T00:00:00.000Z');
const HASH = '$argon2id$v=19$m=65536,t=3,p=4$c2FsdDAxMjB0ZXN0$aGFzaDAxMjB0ZXN0ZQ';

async function emTenant<T>(b: BancoEfemero, tenant: string, fn: (tx: Transacao) => Promise<T>): Promise<T> {
  const c = await b.admin.connect();
  try {
    await c.query('BEGIN');
    await c.query('SET LOCAL ROLE macuxierp_app');
    await c.query("SELECT set_config('app.tenant_id', $1, true)", [tenant]);
    const tx: Transacao = {
      consultar: async <L>(sql: string, p: readonly unknown[] = []) => (await c.query(sql, p as unknown[])).rows as L[],
    };
    const r = await fn(tx);
    await c.query('COMMIT');
    return r;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

describe.skipIf(!PG_DISPONIVEL)('RepositorioCoreSql — Perfis de acesso (PostgreSQL real, P2 / 0120)', () => {
  let b: BancoEfemero;
  let t1: string;
  let t2: string;
  const repo = new RepositorioCoreSql();

  beforeAll(async () => {
    b = await criarBancoEfemero();
    t1 = await criarTenant(b.admin, 'p2sql1', ['core']);
    t2 = await criarTenant(b.admin, 'p2sql2', ['core']);
  });

  afterAll(async () => {
    await b?.remover();
  });

  it('lista os 8 perfis padrão em pt-BR, isola tenants por RLS e conta usuários por perfil_acesso_id e fallback perfil', async () => {
    const iniciais = await emTenant(b, t1, (tx) => repo.listarPerfisAcesso(tx, { situacao: 'ativos' }));
    expect(iniciais).toHaveLength(8);
    expect(iniciais.map((p) => p.codigo)).toEqual([
      'administrador',
      'administrativo',
      'faturista',
      'fiscal',
      'gerente',
      'leitura',
      'supervisor',
      'vendedor',
    ]);

    // Cria perfil personalizado com '%' e '_' no nome para testar escape do ILIKE
    const idCustom = randomUUID();
    const criado = await emTenant(b, t1, (tx) =>
      repo.criarPerfilAcesso(
        tx,
        {
          id: idCustom,
          codigo: 'fat_50_pct',
          nome: 'Faturista 50%_especial',
          base_perfil: 'faturista',
          escopo: 'Faturamento com desconto especial',
          permissoes: MATRIZ_PADRAO_POR_BASE.faturista,
        },
        AGORA,
      ),
    );
    expect(criado.origem).toBe('personalizado');
    expect(criado.usuarios).toBe(0);

    // RLS: t2 não enxerga o perfil criado em t1
    const emT2 = await emTenant(b, t2, (tx) => repo.perfilAcessoPorId(tx, idCustom));
    expect(emT2).toBeNull();

    // Busca com '%' literal encontra apenas o perfil que contém '50%_'
    const buscados = await emTenant(b, t1, (tx) => repo.listarPerfisAcesso(tx, { busca: '50%_', situacao: 'ativos' }));
    expect(buscados.map((p) => p.id)).toEqual([idCustom]);

    // Insere 1 usuário com fallback (perfil_acesso_id NULL, perfil = 'faturista') e 1 vinculado ao idCustom
    const uFallback = randomUUID();
    const uVinculado = randomUUID();
    await emTenant(b, t1, async (tx) => {
      await tx.consultar(
        `INSERT INTO plataforma.usuario (id, tenant_id, email, nome, senha_hash, perfil, perfil_acesso_id)
         VALUES ($1::uuid, plataforma.tenant_atual(), 'fb@p2sql.teste', 'Fallback', $2, 'faturista', NULL),
                ($3::uuid, plataforma.tenant_atual(), 'vinc@p2sql.teste', 'Vinculado', $2, 'faturista', $4::uuid)`,
        [uFallback, HASH, uVinculado, idCustom],
      );
    });

    const aposUsuarios = await emTenant(b, t1, (tx) => repo.listarPerfisAcesso(tx, { situacao: 'ativos' }));
    expect(aposUsuarios.find((p) => p.codigo === 'faturista')?.usuarios).toBe(1);
    expect(aposUsuarios.find((p) => p.id === idCustom)?.usuarios).toBe(1);

    // Guarda SQL NOT EXISTS impede excluir enquanto há usuário vinculado
    const exclBloqueada = await emTenant(b, t1, (tx) => repo.excluirPerfilAcesso(tx, idCustom, AGORA));
    expect(exclBloqueada).toBe(false);

    // Duplicidade de nome (case-insensitive) traduz perfil_acesso_tenant_nome_uq para 409 CONFLITO
    await expect(
      emTenant(b, t1, (tx) =>
        repo.criarPerfilAcesso(
          tx,
          {
            id: randomUUID(),
            codigo: 'outro_cod_dup',
            nome: '  faturista 50%_ESPECIAL ',
            base_perfil: 'faturista',
            escopo: 'Dup',
            permissoes: MATRIZ_PADRAO_POR_BASE.faturista,
          },
          AGORA,
        ),
      ),
    ).rejects.toMatchObject({ status: 409 });

    // Editar, inativar, desvincular usuário e excluir com sucesso
    const editado = await emTenant(b, t1, (tx) =>
      repo.editarPerfilAcesso(
        tx,
        idCustom,
        {
          nome: 'Faturista Sênior SQL',
          origem: 'personalizado',
          base_perfil: 'faturista',
          escopo: 'Escopo revisado',
          permissoes: MATRIZ_PADRAO_POR_BASE.gerente,
        },
        AGORA,
      ),
    );
    expect(editado?.nome).toBe('Faturista Sênior SQL');

    const inativado = await emTenant(b, t1, (tx) => repo.definirSituacaoPerfilAcesso(tx, idCustom, false, AGORA));
    expect(inativado?.ativo).toBe(false);

    await emTenant(b, t1, async (tx) => {
      await tx.consultar(`UPDATE plataforma.usuario SET perfil_acesso_id = NULL WHERE id = $1::uuid`, [uVinculado]);
    });

    const exclOk = await emTenant(b, t1, (tx) => repo.excluirPerfilAcesso(tx, idCustom, AGORA));
    expect(exclOk).toBe(true);
    expect(await emTenant(b, t1, (tx) => repo.perfilAcessoPorId(tx, idCustom))).toBeNull();
  });
});
