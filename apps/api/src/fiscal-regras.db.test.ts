/**
 * v0.3.33: a escrita de /v1/fiscal/regras com a API real e o banco real (módulos de produção). O publicador de produção (`publicar` em app.ts) recusa
 * evento fora do padrão `<modulo>.<entidade>.<fato>@vN` (regra inegociável 3); o publicador falso dos testes unitários não recusava e a escrita dava 500.
 */
import { randomUUID } from 'node:crypto';
import { criarBancoEfemero, criarTenant, PG_DISPONIVEL, type BancoEfemero } from '@macuxierp/platform-sdk/pg-testes';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appPgDeTeste, inserirAdministradorDeTeste, inserirFilialDeTeste, SENHA_DE_TESTE } from './apoio-teste';

const regraBase = {
  ncm_prefixo: '2202', uf_origem: null, uf_destino: null, tipo_cliente: null, crt: null, cfop: null, codigo: '00', aliquota_icms: 180000, ajustar_mva: false,
  cst_pis: '01', aliquota_pis: 6500, cst_cofins: '01', aliquota_cofins: 30000,
  fonte: { tipo: 'convenio', referencia: 'Convênio ICMS 142/2018' }, versao: '2026.1', vigencia_inicio: '2026-01-01', vigencia_fim: null,
};

describe.skipIf(!PG_DISPONIVEL)('v0.3.33: escrita das regras fiscais na API real', () => {
  let b: BancoEfemero;
  let app: FastifyInstance;
  let token: string;
  let baseId: string;

  beforeAll(async () => {
    b = await criarBancoEfemero();
    const tenant = await criarTenant(b.admin, 'amfisc', ['fiscal']);
    const filial = randomUUID();
    await inserirFilialDeTeste(b.admin, tenant, { id: filial, cnpj: '11222333000181', nome: 'Matriz Manaus (teste)' });
    await inserirAdministradorDeTeste(b.admin, tenant, { id: randomUUID(), email: 'adm@fiscreg.teste', nome: 'Administração', filialIds: [filial] });
    const ref = (await b.admin.query('SELECT plataforma.tenant_referencia() AS id')).rows[0].id as string;
    baseId = (await b.admin.query(
      `INSERT INTO fiscal.regra_base (tenant_id, chave, titulo, tributo, codigo, aliquota_icms, ajustar_mva, fonte_tipo, fonte_referencia, versao, vigencia_inicio)
       VALUES ($1, 'icms-interno-18', 'ICMS interno 18%', 'icms', '00', 180000, null, 'convenio', 'Convênio ICMS 142/2018', '2026.1', '2026-01-01') RETURNING id`, [ref],
    )).rows[0].id as string;
    ({ app } = await appPgDeTeste({ b, modulos: 'producao' }));
    const slug = (await b.admin.query('SELECT slug FROM plataforma.tenant WHERE id = $1', [tenant])).rows[0].slug;
    const login = await app.inject({ method: 'POST', url: '/v1/auth/login', payload: { empresa: slug, email: 'adm@fiscreg.teste', senha: SENHA_DE_TESTE } });
    expect(login.statusCode, login.body).toBe(200);
    token = login.json<{ token_acesso: string }>().token_acesso;
  }, 120_000);
  afterAll(async () => {
    await app?.close();
    await b?.remover();
  });

  const h = (extra: Record<string, string> = {}) => ({ authorization: `Bearer ${token}`, ...extra });

  it('RN-FIS-04: POST, PUT (If-Match), DELETE e aplicar do catálogo respondem 201/200/204/201, nunca 500, e publicam fiscal.regra.alterada@1', async () => {
    const criada = await app.inject({ method: 'POST', url: '/v1/fiscal/regras', headers: h(), payload: regraBase });
    expect(criada.statusCode, criada.body).toBe(201);
    const { id } = criada.json<{ id: string }>();

    const alterada = await app.inject({ method: 'PUT', url: `/v1/fiscal/regras/${id}`, headers: h({ 'if-match': criada.headers.etag as string }), payload: { ...regraBase, versao: '2026.2' } });
    expect(alterada.statusCode, alterada.body).toBe(200);

    const excluida = await app.inject({ method: 'DELETE', url: `/v1/fiscal/regras/${id}`, headers: h({ 'if-match': alterada.headers.etag as string }) });
    expect(excluida.statusCode, excluida.body).toBe(204);

    const aplicada = await app.inject({ method: 'POST', url: `/v1/fiscal/catalogo/${baseId}/aplicar`, headers: h(), payload: { confirmo: true } });
    expect(aplicada.statusCode, aplicada.body).toBe(201);

    const eventos = await b.admin.query(`SELECT count(*)::int AS n FROM plataforma.evento WHERE nome = 'fiscal.regra.alterada@1'`);
    expect(eventos.rows[0].n).toBe(4);
  });
});
