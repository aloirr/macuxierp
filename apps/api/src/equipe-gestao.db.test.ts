/**
 * T-0140-B: gestão da equipe de plataforma (`/v1/plataforma/equipe*` e `/auth/eu`) com as dependências de produção sobre
 * o PostgreSQL migrado com a 0093 (banco-dados): matriz dos dois perfis e do JWT de tenant, idempotência sem reexibir a
 * senha provisória, e-mail repetido, último administrador (inclusive concorrente), revogação ao inativar e ao promover,
 * perfil vigente lido a cada chamada e auditoria sem dado pessoal. Dados fictícios. Sem Postgres pula; com
 * MACUXI_PG_EXIGIR=1 falha.
 */
import {
  AuditoriaEquipe,
  CABECALHO_CSRF_CONFIG,
  caminhoEquipeComId,
  CAMINHOS_EQUIPE_PLATAFORMA,
  CODIGO_ULTIMO_ADMIN_EQUIPE,
  COOKIE_CONFIG,
  CriarUsuarioEquipeResposta,
  EquipeMacuxi,
  EuPlataforma,
  PREFIXO_PLATAFORMA,
  type PerfilPlataforma,
} from '@macuxierp/platform-sdk';
import { criarBancoEfemero, PG_DISPONIVEL, type BancoEfemero } from '@macuxierp/platform-sdk/pg-testes';
import type { FastifyInstance, InjectOptions } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ARGON2_RAPIDO, appPgDeTeste, destinoDeLogs } from './apoio-teste';
import { gerarHashSenha } from './auth/senha';

const SENHA = 'senha-da-equipe-de-teste';
const CSRF = { [CABECALHO_CSRF_CONFIG]: '1' };
const C = CAMINHOS_EQUIPE_PLATAFORMA;
const URL = (c: string) => `${PREFIXO_PLATAFORMA}${c}`;

describe.skipIf(!PG_DISPONIVEL)('T-0140-B: gestão da equipe no PostgreSQL (0093)', () => {
  let b: BancoEfemero;
  let app: FastifyInstance;
  const logs: string[] = [];
  let seq = 0;

  async function inserir(perfil: PerfilPlataforma, nome: string): Promise<{ id: string; email: string }> {
    seq += 1;
    const email = `equipe-${seq}-${perfil}@exemplo.com`;
    const r = await b.admin.query<{ id: string }>(
      `INSERT INTO plataforma.superadmin (email, nome, senha_hash, deve_trocar_senha, ativo, perfil) VALUES ($1, $2, $3, false, true, $4) RETURNING id`,
      [email, nome, await gerarHashSenha(SENHA, ARGON2_RAPIDO), perfil],
    );
    return { id: r.rows[0]!.id, email };
  }

  async function entrar(email: string): Promise<string> {
    const r = await app.inject({ method: 'POST', url: URL('/auth/entrar'), headers: CSRF, payload: { email, senha: SENHA } });
    expect(r.statusCode, r.body).toBe(200);
    return r.cookies.find((c) => c.name === COOKIE_CONFIG)!.value;
  }

  const chamar = (token: string | null, p: InjectOptions) =>
    app.inject({ ...p, headers: { ...CSRF, ...(p.headers ?? {}) }, ...(token ? { cookies: { [COOKIE_CONFIG]: token } } : {}) });
  const contas = async () => Number((await b.admin.query<{ n: string }>('SELECT count(*) AS n FROM plataforma.superadmin')).rows[0]!.n);
  const conta = async (id: string) =>
    (await b.admin.query<{ perfil: string; ativo: boolean; nome: string }>('SELECT perfil, ativo, nome FROM plataforma.superadmin WHERE id = $1', [id])).rows[0]!;

  beforeAll(async () => {
    b = await criarBancoEfemero();
    ({ app } = await appPgDeTeste({ b, modulos: 'producao', logger: { level: 'info', stream: destinoDeLogs(logs) } }));
  }, 120_000);
  afterAll(async () => {
    await app?.close();
    await b?.remover();
  });

  it('matriz: superadmin faz tudo; consulta só lista (403 nas escritas, na auditoria e em Empresas); JWT de tenant é 401; nada muda', async () => {
    const adm = await inserir('superadmin', 'Ana Matriz');
    const cons = await inserir('consulta_equipe', 'Caio Matriz');
    const tAdm = await entrar(adm.email);
    const tCons = await entrar(cons.email);

    const lista = await chamar(tCons, { method: 'GET', url: URL(C.listar) });
    expect(lista.statusCode, lista.body).toBe(200);
    for (const u of EquipeMacuxi.parse(lista.json()).usuarios) expect(u).not.toHaveProperty('perfil');
    const listaAdm = EquipeMacuxi.parse((await chamar(tAdm, { method: 'GET', url: URL(C.listar) })).json());
    expect(listaAdm.usuarios.find((u) => u.id === cons.id)?.perfil).toBe('consulta_equipe');

    const antes = await contas();
    const negados = [
      await chamar(tCons, { method: 'POST', url: URL(C.criar), headers: { 'idempotency-key': 'matriz-cons-01' }, payload: { nome: 'Nova Pessoa', email: 'nova-matriz@exemplo.com', perfil: 'superadmin' } }),
      await chamar(tCons, { method: 'PATCH', url: URL(caminhoEquipeComId(C.editar, cons.id)), payload: { perfil: 'superadmin' } }),
      await chamar(tCons, { method: 'POST', url: URL(caminhoEquipeComId(C.situacao, adm.id)), payload: { ativo: false } }),
      await chamar(tCons, { method: 'GET', url: URL(C.auditoria) }),
      await chamar(tCons, { method: 'GET', url: URL('/empresas') }),
    ];
    for (const r of negados) expect([r.statusCode, r.json().codigo]).toEqual([403, 'PERFIL_SEM_PERMISSAO']);
    expect(await contas()).toBe(antes);
    expect(await conta(cons.id)).toMatchObject({ perfil: 'consulta_equipe', ativo: true });
    expect(await conta(adm.id)).toMatchObject({ perfil: 'superadmin', ativo: true });

    const jwt = await chamar(null, { method: 'GET', url: URL(C.listar), headers: { authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.e30.x' } });
    expect(jwt.statusCode).toBe(401);

    const euCons = EuPlataforma.parse((await chamar(tCons, { method: 'GET', url: URL('/auth/eu') })).json());
    expect(euCons.superadmin.perfil).toBe('consulta_equipe');
    expect(euCons.permissoes).toEqual(['plataforma.acesso']);
    const euAdm = EuPlataforma.parse((await chamar(tAdm, { method: 'GET', url: URL('/auth/eu') })).json());
    expect(euAdm.superadmin.perfil).toBe('superadmin');
    expect(euAdm.permissoes).toEqual(['plataforma.empresas', 'plataforma.integracoes', 'plataforma.acesso']);
    expect((await chamar(tAdm, { method: 'GET', url: URL('/empresas') })).statusCode).toBe(200);
  });

  it('criar: 201 no-store com a senha uma vez; reenvio com a mesma chave é 409 sem a senha e sem outra conta; e-mail repetido (caixa e espaços) é 409; o log não tem senha, nome nem e-mail', async () => {
    const adm = await inserir('superadmin', 'Ana Criação');
    const tAdm = await entrar(adm.email);
    const corpo = { nome: 'Bia Criada', email: '  Bia.Criada@Exemplo.com ', perfil: 'consulta_equipe' };
    const r = await chamar(tAdm, { method: 'POST', url: URL(C.criar), headers: { 'idempotency-key': 'criar-0001' }, payload: corpo });
    expect(r.statusCode, r.body).toBe(201);
    expect(r.headers['cache-control']).toBe('no-store');
    const criado = CriarUsuarioEquipeResposta.parse(r.json());
    expect(criado.usuario).toMatchObject({ email: 'bia.criada@exemplo.com', perfil: 'consulta_equipe', situacao: 'troca_de_senha' });
    const n = await contas();

    const repetido = await chamar(tAdm, { method: 'POST', url: URL(C.criar), headers: { 'idempotency-key': 'criar-0001' }, payload: corpo });
    expect(repetido.statusCode).toBe(409);
    expect(repetido.body).not.toContain(criado.senha_provisoria);
    expect(await contas()).toBe(n);

    const mesmoEmail = await chamar(tAdm, { method: 'POST', url: URL(C.criar), headers: { 'idempotency-key': 'criar-0002' }, payload: { ...corpo, email: 'BIA.CRIADA@exemplo.com' } });
    expect(mesmoEmail.statusCode).toBe(409);
    expect(mesmoEmail.json().codigo).toBe('CONFLITO');
    expect(await contas()).toBe(n);

    // O titular entra com a provisória e cai na troca obrigatória.
    const login = await app.inject({ method: 'POST', url: URL('/auth/entrar'), headers: CSRF, payload: { email: 'bia.criada@exemplo.com', senha: criado.senha_provisoria } });
    expect(login.statusCode, login.body).toBe(200);
    const tBia = login.cookies.find((c) => c.name === COOKIE_CONFIG)!.value;
    expect((await chamar(tBia, { method: 'GET', url: URL(C.listar) })).json().codigo).toBe('TROCAR_SENHA');

    const tudo = logs.join('\n');
    for (const proibido of [criado.senha_provisoria, 'bia.criada@exemplo.com', 'Bia Criada']) expect(tudo).not.toContain(proibido);
  });

  it('último administrador: rebaixar ou inativar o único superadmin ativo é 409 ULTIMO_ADMIN_EQUIPE sem gravar; em paralelo, dois admins se inativando deixam um ativo', async () => {
    // Banco isolado do resto: inativa os superadmins dos outros testes para o "último" ser real aqui.
    await b.admin.query(`UPDATE plataforma.superadmin SET ativo = false WHERE perfil = 'superadmin'`);
    const a = await inserir('superadmin', 'Ana Única');
    const tA = await entrar(a.email);
    const rebaixar = await chamar(tA, { method: 'PATCH', url: URL(caminhoEquipeComId(C.editar, a.id)), payload: { perfil: 'consulta_equipe' } });
    expect([rebaixar.statusCode, rebaixar.json().codigo]).toEqual([409, CODIGO_ULTIMO_ADMIN_EQUIPE]);
    const inativar = await chamar(tA, { method: 'POST', url: URL(caminhoEquipeComId(C.situacao, a.id)), payload: { ativo: false } });
    expect([inativar.statusCode, inativar.json().codigo]).toEqual([409, CODIGO_ULTIMO_ADMIN_EQUIPE]);
    expect(await conta(a.id)).toMatchObject({ perfil: 'superadmin', ativo: true });

    const bb = await inserir('superadmin', 'Beto Segundo');
    const tB = await entrar(bb.email);
    const [x, y] = await Promise.all([
      chamar(tA, { method: 'POST', url: URL(caminhoEquipeComId(C.situacao, bb.id)), payload: { ativo: false } }),
      chamar(tB, { method: 'POST', url: URL(caminhoEquipeComId(C.situacao, a.id)), payload: { ativo: false } }),
    ]);
    const status = [x.statusCode, y.statusCode].sort();
    // Um passa; o outro é 409 (último admin) ou 401 (a sessão do ator foi revogada pela inativação que passou antes).
    expect(status.filter((s) => s === 200)).toHaveLength(1);
    expect(status.filter((s) => s === 409 || s === 401)).toHaveLength(1);
    const ativos = await b.admin.query(`SELECT 1 FROM plataforma.superadmin WHERE perfil = 'superadmin' AND ativo AND deleted_at IS NULL`);
    expect(ativos.rowCount).toBe(1);
  });

  it('inativar revoga as sessões do alvo; promover consulta a superadmin revoga e exige nova autenticação; reduzir vale na próxima chamada; auditoria sem dado pessoal', async () => {
    const adm = await inserir('superadmin', 'Ana Revoga');
    const cons = await inserir('consulta_equipe', 'Caio Revoga');
    const tAdm = await entrar(adm.email);
    let tCons = await entrar(cons.email);

    const inativar = await chamar(tAdm, { method: 'POST', url: URL(caminhoEquipeComId(C.situacao, cons.id)), payload: { ativo: false } });
    expect(inativar.statusCode, inativar.body).toBe(200);
    expect(inativar.json().situacao).toBe('inativo');
    expect((await chamar(tCons, { method: 'GET', url: URL(C.listar) })).statusCode).toBe(401);
    expect((await chamar(tAdm, { method: 'POST', url: URL(caminhoEquipeComId(C.situacao, cons.id)), payload: { ativo: true } })).statusCode).toBe(200);

    tCons = await entrar(cons.email);
    const promover = await chamar(tAdm, { method: 'PATCH', url: URL(caminhoEquipeComId(C.editar, cons.id)), payload: { perfil: 'superadmin' } });
    expect(promover.statusCode, promover.body).toBe(200);
    expect((await chamar(tCons, { method: 'GET', url: URL(C.listar) })).statusCode).toBe(401);
    const tPromovido = await entrar(cons.email);
    expect((await chamar(tPromovido, { method: 'GET', url: URL(C.auditoria) })).statusCode).toBe(200);

    // Reduzir: a sessão aberta segue, mas a próxima chamada já usa o perfil novo.
    const reduzir = await chamar(tAdm, { method: 'PATCH', url: URL(caminhoEquipeComId(C.editar, cons.id)), payload: { perfil: 'consulta_equipe', nome: 'Caio Reduzido' } });
    expect(reduzir.statusCode, reduzir.body).toBe(200);
    const depois = await chamar(tPromovido, { method: 'GET', url: URL(C.auditoria) });
    expect([depois.statusCode, depois.json().codigo]).toEqual([403, 'PERFIL_SEM_PERMISSAO']);

    const aud = await chamar(tAdm, { method: 'GET', url: URL(C.auditoria) });
    expect(aud.statusCode, aud.body).toBe(200);
    const { eventos } = AuditoriaEquipe.parse(aud.json());
    const doAlvo = eventos.filter((e) => e.alvo_id === cons.id);
    expect(doAlvo.map((e) => e.acao)).toEqual(['plataforma.equipe.editar', 'plataforma.equipe.editar', 'plataforma.equipe.situacao', 'plataforma.equipe.situacao']);
    expect(doAlvo[0]).toMatchObject({ ator_id: adm.id, antes: { perfil: 'superadmin', ativo: true }, depois: { perfil: 'consulta_equipe', ativo: true } });
    for (const e of doAlvo) expect(e.request_id.length).toBeGreaterThan(0);
    for (const proibido of ['Caio', cons.email, '$argon2']) expect(aud.body).not.toContain(proibido);
  });
});
