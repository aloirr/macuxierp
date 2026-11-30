/**
 * Ligação da hierarquia na API (T-0151 lote 2; ADR 0025 §5 e §9 linha 2), no PostgreSQL migrado (papel `macuxierp_app`,
 * RLS): a `PortaHierarquia` do core chega ao cadastros e ao pedido (a carteira deixa de responder 503), a projeção do
 * vendedor roda como ouvinte do core na transação da gravação do usuário (mesmo UUID, RN-CORE-46, com o
 * `cadastros.vendedor.alterado@1` na outbox), o `garantirVendedorSemAcesso` não chama o ouvinte e o login ignora o usuário
 * sem acesso (RN-CORE-46, ADR 0025 §7). Dados fictícios. Sem Postgres pula (`bash db/scripts/pg-local.sh`).
 */
import { randomUUID } from 'node:crypto';
import { RepositorioCoreSql } from '@macuxierp/core/api';
import { criarBancoEfemero, criarTenant, PG_DISPONIVEL, type BancoEfemero } from '@macuxierp/platform-sdk/pg-testes';
import { naTransacao } from '@macuxierp/platform-sdk/transacao-corrente';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ARGON2_RAPIDO, appPgDeTeste, inserirAdministradorDeTeste, inserirFilialDeTeste, SENHA_DE_TESTE } from './apoio-teste';
import { RepositorioAuthPg } from './auth/repositorio-pg';
import { gerarHashSenha } from './auth/senha';
import { hierarquiaDoCore } from './modulos';

const EMPRESA = 'am0151';
const EMAIL_ADM = `adm@${EMPRESA}.teste`;
const EMAIL_SEM_ACESSO = `sem-acesso@${EMPRESA}.teste`;

describe.skipIf(!PG_DISPONIVEL)('T-0151 lote 2: hierarquia ligada na API (PostgreSQL)', () => {
  let b: BancoEfemero;
  let app: FastifyInstance;
  let tenant: string;
  const filial = randomUUID();

  beforeAll(async () => {
    b = await criarBancoEfemero();
    tenant = await criarTenant(b.admin, EMPRESA, ['cadastros', 'pedido']);
    await inserirFilialDeTeste(b.admin, tenant, { id: filial, cnpj: '11222333000181', nome: 'Filial Hierarquia' });
    await inserirAdministradorDeTeste(b.admin, tenant, { id: randomUUID(), email: EMAIL_ADM, nome: 'Administradora', filialIds: [filial] });
    ({ app } = await appPgDeTeste({ b }));
  }, 120_000);
  afterAll(async () => {
    await app?.close();
    await b?.remover();
  });

  async function token(email = EMAIL_ADM, senha = SENHA_DE_TESTE) {
    return app.inject({ method: 'POST', url: '/v1/auth/login', payload: { empresa: EMPRESA, email, senha } });
  }
  const auth = async () => `Bearer ${(await token()).json<{ token_acesso: string }>().token_acesso}`;

  it('ADR 0025 §5.2 e RN-CORE-46: criar usuário vendedor cria o cadastros.vendedor com o mesmo UUID e publica o vendedor.alterado; a carteira dele responde sem 503', async () => {
    const authorization = await auth();
    const r = await app.inject({
      method: 'POST', url: '/v1/core/usuarios', headers: { authorization },
      payload: { nome: 'Vendedor Sem Acesso', perfil: 'vendedor', filial_ids: [filial], acessa_sistema: false },
    });
    expect(r.statusCode, r.body).toBe(201);
    const id = r.json<{ id: string }>().id;

    const v = await b.admin.query<{ id: string; usuario_id: string; filial_id: string; nome: string }>(
      'SELECT id, usuario_id, filial_id, nome FROM cadastros.vendedor WHERE tenant_id = $1 AND deleted_at IS NULL', [tenant],
    );
    expect(v.rows).toEqual([{ id, usuario_id: id, filial_id: filial, nome: 'Vendedor Sem Acesso' }]);
    const ev = await b.admin.query<{ nome: string }>(
      "SELECT nome FROM plataforma.evento WHERE tenant_id = $1 AND agregado_id = $2 AND nome LIKE 'cadastros.vendedor.%'", [tenant, id],
    );
    expect(ev.rows.map((l) => l.nome)).toEqual(['cadastros.vendedor.alterado@1']);

    for (const caminho of [`/v1/cadastros/carteira/${id}`, `/v1/cadastros/carteira/${id}/resumo`, `/v1/cadastros/carteira/${id}/historico`]) {
      const c = await app.inject({ url: caminho, headers: { authorization } });
      expect(c.statusCode, `${caminho}: ${c.body}`).toBe(200);
    }
    const pedidos = await app.inject({ url: '/v1/pedido/pedidos', headers: { authorization } });
    expect(pedidos.statusCode, pedidos.body).toBe(200);
  });

  it('RN-CORE-46: garantirVendedorSemAcesso (carga e integração) não chama o ouvinte nem projeta de volta', async () => {
    const id = randomUUID();
    const porta = hierarquiaDoCore(new RepositorioCoreSql());
    await b.banco('macuxierp_app').comTenant(tenant, (tx) =>
      naTransacao({ tx, tenant_id: tenant, ator: 'sistema', request_id: 'teste', agora: new Date() }, () =>
        porta.garantirVendedorSemAcesso({ id, nome: 'Vendedor da Carga', filial_id: filial, external_id: null, ativo: true }),
      ),
    );
    const u = await b.admin.query('SELECT acessa_sistema FROM plataforma.usuario WHERE id = $1', [id]);
    expect(u.rows).toEqual([{ acessa_sistema: false }]);
    expect((await b.admin.query('SELECT 1 FROM cadastros.vendedor WHERE id = $1 OR usuario_id = $1', [id])).rowCount).toBe(0);
    expect((await b.admin.query('SELECT 1 FROM plataforma.evento WHERE agregado_id = $1', [id])).rowCount).toBe(0);
  });

  it('RN-CORE-46 (ADR 0025 §7): o usuário sem acesso não é achado pelo login do tenant e a resposta é a da credencial inválida', async () => {
    const id = randomUUID();
    await b.admin.query(
      `INSERT INTO plataforma.usuario (id, tenant_id, email, nome, senha_hash, perfil, filial_ids, acessa_sistema)
       VALUES ($1, $2, $3, 'Sem Acesso', $4, 'vendedor', $5::uuid[], false)`,
      [id, tenant, EMAIL_SEM_ACESSO, await gerarHashSenha(SENHA_DE_TESTE, ARGON2_RAPIDO), [filial]],
    );
    const lido = await b.banco('macuxierp_app').comTenant(tenant, (tx) => new RepositorioAuthPg().usuarioPorEmail(tx, EMAIL_SEM_ACESSO));
    expect(lido).toBeNull();
    const semAcesso = await token(EMAIL_SEM_ACESSO);
    const senhaErrada = await token(EMAIL_ADM, 'senha-errada-de-teste');
    expect(semAcesso.statusCode).toBe(401);
    expect(semAcesso.json()).toEqual(senhaErrada.json());
  });
});
