/**
 * RN-CORE-40 no BKO contra o PostgreSQL real (0090, plataforma.filiais_do_tenant): POST e PATCH /usuarios com filial de
 * outro tenant (ou excluída) são 422 e nada é gravado. A transação roda como a API: papel macuxierp_app, app.tenant_id, RLS.
 * Sem Postgres o teste pula (falha com `MACUXI_PG_EXIGIR=1`). Local: `bash db/scripts/pg-local.sh`.
 */
import { randomUUID } from 'node:crypto';
import { ErroApi, type ContextoRota, type Transacao } from '@macuxierp/platform-sdk';
import { criarBancoEfemero, criarTenant, PG_DISPONIVEL, type BancoEfemero } from '@macuxierp/platform-sdk/pg-testes';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RepositorioCoreSql } from './repositorio-sql';
import { criarPluginCore } from './rotas';

describe.skipIf(!PG_DISPONIVEL)('RN-CORE-40: filial do usuário no BKO com a 0090 real', () => {
  let b: BancoEfemero;
  let T1: string;
  let T2: string;
  let minha: string;
  let alheia: string;
  let morta: string;
  let usuario: string;
  const plugin = criarPluginCore({ repo: new RepositorioCoreSql(), hashSenha: async () => 'x' } as never);

  const filial = async (tenant: string, cnpj: string, excluida = false): Promise<string> => {
    const { rows } = await b.admin.query(
      `INSERT INTO cadastros.filial (tenant_id, cnpj, razao_social, nome_fantasia, crt, logradouro, numero, bairro, municipio_ibge, uf, cep, padrao, emissora, deleted_at)
       VALUES ($1, $2, 'Razao Teste Ltda', 'Filial Teste', '3', 'Rua Ficticia', '1', 'Centro', '1302603', 'AM', '69000000', false, false, $3) RETURNING id`,
      [tenant, cnpj, excluida ? new Date(0) : null],
    );
    return (rows[0] as { id: string }).id;
  };

  /** Uma chamada da rota numa transação própria, desfeita no fim. */
  async function chamar(metodo: string, caminho: string, corpo: unknown, params: Record<string, string> = {}) {
    const rota = plugin.rotas.find((r) => r.metodo === metodo && r.caminho === caminho);
    if (!rota) throw new Error(`rota inexistente ${metodo} ${caminho}`);
    const c = await b.admin.connect();
    try {
      await c.query('BEGIN');
      await c.query('SET LOCAL ROLE macuxierp_app');
      await c.query("SELECT set_config('app.tenant_id', $1, true)", [T1]);
      const tx: Transacao = { consultar: async (sql, p = []) => (await c.query(sql, p as unknown[])).rows as never };
      const ctx = {
        sessao: { usuario_id: usuario, tenant_id: T1, perfil: 'administrador', filial_ids: [minha] },
        tx,
        request_id: 'req-rn40',
        // hora-fixa-ok: o instante só alimenta a rota; o teste não o compara com instantes fixos
        agora: new Date(),
        publicar: async () => ({}),
        auditar: async () => {},
      } as unknown as ContextoRota;
      return await rota.executar(ctx, { corpo: rota.corpo ? rota.corpo.parse(corpo) : undefined, params, consulta: undefined, cabecalhos: {}, arquivos: {} } as never);
    } finally {
      await c.query('ROLLBACK').catch(() => undefined);
      c.release();
    }
  }

  beforeAll(async () => {
    b = await criarBancoEfemero();
    T1 = await criarTenant(b.admin, `rn40-a-${randomUUID().slice(0, 8)}`, ['core']);
    T2 = await criarTenant(b.admin, `rn40-b-${randomUUID().slice(0, 8)}`, ['core']);
    minha = await filial(T1, '11222333000181');
    alheia = await filial(T2, '11444777000161');
    morta = await filial(T1, '00000000000191', true);
    usuario = randomUUID();
    await b.admin.query(
      `INSERT INTO plataforma.usuario (id, tenant_id, email, nome, senha_hash, perfil, filial_ids, deve_trocar_senha)
       VALUES ($1, $2, 'rn40.adm@exemplo.test', 'Admin Teste', '$argon2id$v=19$m=65536,t=3,p=4$c2FsdGZpY3RpY2lv$aGFzaGZpY3RpY2lv', 'administrador', $3, false)`,
      [usuario, T1, [minha]],
    );
  }, 120_000);
  afterAll(async () => b?.remover());

  const novo = (filial_ids: string[]) => ({ nome: 'Eva Escolha', email: 'eva.rn40@exemplo.test', perfil: 'faturista', filial_ids });

  it('RN-CORE-40: POST /usuarios com filial de outro tenant ou excluída é 422 e não grava', async () => {
    for (const ids of [[alheia], [minha, alheia], [morta]]) {
      const e = await chamar('POST', '/usuarios', novo(ids)).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(ErroApi);
      expect([(e as ErroApi).status, (e as ErroApi).codigo, (e as ErroApi).message]).toEqual([422, 'RN-CORE-40', 'Escolha só filiais desta empresa.']);
    }
    const { rows } = await b.admin.query("SELECT 1 FROM plataforma.usuario WHERE email = 'eva.rn40@exemplo.test'");
    expect(rows).toHaveLength(0);
  });

  it('RN-CORE-40: PATCH /usuarios/:id com filial de outro tenant ou excluída é 422 e a filial atual fica', async () => {
    for (const ids of [[alheia], [minha, morta]]) {
      const e = await chamar('PATCH', '/usuarios/:id', { filial_ids: ids }, { id: usuario }).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(ErroApi);
      expect([(e as ErroApi).status, (e as ErroApi).codigo]).toEqual([422, 'RN-CORE-40']);
    }
    const { rows } = await b.admin.query('SELECT filial_ids FROM plataforma.usuario WHERE id = $1', [usuario]);
    expect((rows[0] as { filial_ids: string[] }).filial_ids).toEqual([minha]);
  });

  it('RN-CORE-40: a filial viva do próprio tenant passa pela conferência (a 0090 devolve só ela)', async () => {
    const r = await chamar('PATCH', '/usuarios/:id', { filial_ids: [minha] }, { id: usuario });
    expect(r.corpo).toMatchObject({ id: usuario, filial_ids: [minha] });
  });
});
