/**
 * Escopo da equipe nas notas (T-0151, RN-CORE-47) ligado na API: `dependenciasFaturamento` entrega ao faturamento a hierarquia do core
 * e a tradução usuário -> vendedor do cadastros. No PostgreSQL migrado (papel `macuxierp_app`, RLS): o administrador vê todas as notas,
 * o gerente só as dos vendedores abaixo dele e o vendedor só as da própria carteira (a de fora é 404 no detalhe). Notas semeadas como
 * admin com os gatilhos de estado desligados só na conexão do INSERT. Dados fictícios. Sem Postgres pula (`bash db/scripts/pg-local.sh`).
 */
import { randomUUID } from 'node:crypto';
import { criarBancoEfemero, criarTenant, PG_DISPONIVEL, type BancoEfemero } from '@macuxierp/platform-sdk/pg-testes';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ARGON2_RAPIDO, appPgDeTeste, inserirAdministradorDeTeste, inserirFilialDeTeste, SENHA_DE_TESTE } from './apoio-teste';
import { gerarHashSenha } from './auth/senha';

const EMPRESA = 'am0151n';
const email = (quem: string) => `${quem}@${EMPRESA}.teste`;

describe.skipIf(!PG_DISPONIVEL)('T-0151: escopo da equipe nas notas do faturamento (RN-CORE-47, PostgreSQL)', () => {
  let b: BancoEfemero;
  let app: FastifyInstance;
  let tenant: string;
  const filial = randomUUID();
  const gerente = randomUUID();
  const daEquipe = randomUUID();
  const deFora = randomUUID();
  const notas: Record<string, string> = {};
  let seq = 0;

  async function usuario(id: string, quem: string, perfil: string, superior: string | null): Promise<void> {
    await b.admin.query(
      `INSERT INTO plataforma.usuario (id, tenant_id, email, nome, senha_hash, perfil, filial_ids, superior_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7::uuid[], $8)`,
      [id, tenant, email(quem), `Usuario ${quem}`, await gerarHashSenha(SENHA_DE_TESTE, ARGON2_RAPIDO), perfil, [filial], superior],
    );
    if (perfil === 'vendedor') {
      await b.admin.query('INSERT INTO cadastros.vendedor (id, tenant_id, codigo, nome, filial_id, usuario_id) VALUES ($1, $2, $3, $4, $5, $1)', [id, tenant, quem, `Vendedor ${quem}`, filial]);
    }
  }

  async function nota(vendedor: string | null): Promise<string> {
    seq += 1;
    const id = randomUUID();
    const cnf = String(10_000_000 + seq);
    const c = await b.admin.connect();
    try {
      await c.query("SET session_replication_role = 'replica'");
      await c.query(
        `INSERT INTO faturamento.nota (id, tenant_id, filial_id, cliente_id, ambiente, serie, numero, chave_acesso, c_nf, status, natureza_operacao, idempotencia_chave, protocolo, autorizada_em, tipo_emissao, vendedor_id)
         VALUES ($1, $2, $3, $4, 'homologacao', 1, $5, $6, $7, 'autorizada', 'Venda', $8, '113260000000001', $9, 1, $10)`,
        [id, tenant, filial, randomUUID(), seq, `1326111234567800019555001${String(seq).padStart(9, '0')}1${cnf}1`, cnf, `idem-escopo-${seq}`, new Date('2026-11-20T12:00:00Z'), vendedor],
      );
    } finally {
      await c.query('RESET session_replication_role');
      c.release();
    }
    return id;
  }

  beforeAll(async () => {
    b = await criarBancoEfemero();
    tenant = await criarTenant(b.admin, EMPRESA, ['cadastros', 'pedido', 'faturamento']);
    await inserirFilialDeTeste(b.admin, tenant, { id: filial, cnpj: '11222333000181', nome: 'Filial Escopo' });
    await inserirAdministradorDeTeste(b.admin, tenant, { id: randomUUID(), email: email('adm'), nome: 'Administradora', filialIds: [filial] });
    await usuario(gerente, 'ger', 'gerente', null);
    await usuario(daEquipe, 'ven1', 'vendedor', gerente);
    await usuario(deFora, 'ven2', 'vendedor', null);
    notas.equipe = await nota(daEquipe);
    notas.fora = await nota(deFora);
    notas.sem = await nota(null);
    ({ app } = await appPgDeTeste({ b }));
  }, 120_000);
  afterAll(async () => {
    await app?.close();
    await b?.remover();
  });

  async function auth(quem: string): Promise<string> {
    const r = await app.inject({ method: 'POST', url: '/v1/auth/login', payload: { empresa: EMPRESA, email: email(quem), senha: SENHA_DE_TESTE } });
    expect(r.statusCode, r.body).toBe(200);
    return `Bearer ${r.json<{ token_acesso: string }>().token_acesso}`;
  }
  async function idsDasNotas(quem: string): Promise<string[]> {
    const r = await app.inject({ url: '/v1/faturamento/notas?limite=50', headers: { authorization: await auth(quem) } });
    expect(r.statusCode, r.body).toBe(200);
    return r.json<{ itens: { id: string }[] }>().itens.map((i) => i.id).sort();
  }

  it('RN-CORE-47: o administrador vê todas as notas, inclusive a sem vendedor', async () => {
    expect(await idsDasNotas('adm')).toEqual([notas.equipe!, notas.fora!, notas.sem!].sort());
  });

  it('RN-CORE-47: o gerente vê só as notas dos vendedores da equipe', async () => {
    expect(await idsDasNotas('ger')).toEqual([notas.equipe!]);
  });

  it('RN-CORE-47: o vendedor vê só a própria carteira; a nota de outro vendedor é 404 no detalhe', async () => {
    expect(await idsDasNotas('ven1')).toEqual([notas.equipe!]);
    expect(await idsDasNotas('ven2')).toEqual([notas.fora!]);
    const authorization = await auth('ven1');
    expect((await app.inject({ url: `/v1/faturamento/notas/${notas.fora}`, headers: { authorization } })).statusCode).toBe(404);
    expect((await app.inject({ url: `/v1/faturamento/notas/${notas.equipe}`, headers: { authorization } })).statusCode).toBe(200);
  });
});
