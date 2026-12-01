/**
 * T-0140-B e T-0165: gestão da equipe de plataforma (`/v1/plataforma/equipe*`, `/perfis` e `/auth/eu`) com as
 * dependências de produção sobre o PostgreSQL migrado com a 0110 (banco-dados): matriz dos três perfis (RN-CORE-55) e do
 * JWT de tenant, criação sem senha na resposta (boas-vindas por e-mail, RN-CORE-58), e-mail repetido, travas da
 * hierarquia (RN-CORE-53 e 54: o Master e o MXS14 nunca pela tela), troca de e-mail com HMAC na auditoria (RN-CORE-56),
 * senha temporária (RN-CORE-57), revogação ao inativar e ao promover, perfil e matriz vigentes lidos a cada chamada e
 * auditoria sem dado pessoal. Dados fictícios. Sem Postgres pula; com MACUXI_PG_EXIGIR=1 falha.
 */
import { randomBytes } from 'node:crypto';
import { RepositorioCoreSql } from '@macuxierp/core/api';
import {
  AuditoriaEquipe,
  CABECALHO_CSRF_CONFIG,
  caminhoEquipeComId,
  CAMINHOS_EQUIPE_PLATAFORMA,
  CAMINHOS_PERFIS_PLATAFORMA,
  CODIGO_HIERARQUIA,
  COOKIE_CONFIG,
  CriarUsuarioEquipeEnviada,
  EquipeMacuxi,
  EuPlataforma,
  PREFIXO_PLATAFORMA,
  type PerfilPlataforma,
} from '@macuxierp/platform-sdk';
import { criarBancoEfemero, PG_DISPONIVEL, type BancoEfemero } from '@macuxierp/platform-sdk/pg-testes';
import type { FastifyInstance, InjectOptions } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ARGON2_RAPIDO, appPgDeTeste, destinoDeLogs, EnvioEmailMemoria } from './apoio-teste';
import { gerarHashSenha } from './auth/senha';

const SENHA = 'senha-da-equipe-de-teste';
const CSRF = { [CABECALHO_CSRF_CONFIG]: '1' };
const C = CAMINHOS_EQUIPE_PLATAFORMA;
const URL = (c: string) => `${PREFIXO_PLATAFORMA}${c}`;
const senhaDoEmail = (texto: string) => /Senha temporária: (\S+)/.exec(texto)?.[1] ?? '';

describe.skipIf(!PG_DISPONIVEL)('T-0140-B e T-0165: gestão da equipe no PostgreSQL (0110)', () => {
  let b: BancoEfemero;
  let app: FastifyInstance;
  const logs: string[] = [];
  const envio = new EnvioEmailMemoria();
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

  async function entrar(email: string, senha = SENHA): Promise<string> {
    const r = await app.inject({ method: 'POST', url: URL('/auth/entrar'), headers: CSRF, payload: { email, senha } });
    expect(r.statusCode, r.body).toBe(200);
    return r.cookies.find((c) => c.name === COOKIE_CONFIG)!.value;
  }

  const chamar = (token: string | null, p: InjectOptions) =>
    app.inject({ ...p, headers: { ...CSRF, ...(p.headers ?? {}) }, ...(token ? { cookies: { [COOKIE_CONFIG]: token } } : {}) });
  const contas = async () => Number((await b.admin.query<{ n: string }>('SELECT count(*) AS n FROM plataforma.superadmin')).rows[0]!.n);
  const conta = async (id: string) =>
    (await b.admin.query<{ perfil: string; ativo: boolean; nome: string; email: string }>('SELECT perfil, ativo, nome, email FROM plataforma.superadmin WHERE id = $1', [id])).rows[0]!;

  beforeAll(async () => {
    b = await criarBancoEfemero();
    ({ app } = await appPgDeTeste({ b, modulos: 'producao', chaveIntegracao: randomBytes(32), esqueci: { envio, repoCore: new RepositorioCoreSql() }, logger: { level: 'info', stream: destinoDeLogs(logs) } }));
  }, 120_000);
  afterAll(async () => {
    await app?.close();
    await b?.remover();
  });

  it('matriz: Master e Administrador gerem a equipe; o Analista só lê (403 nas escritas, mesmo sobre outro Analista); JWT de tenant é 401; nada muda', async () => {
    const master = await inserir('superadmin', 'Ana Matriz');
    const cons = await inserir('consulta_equipe', 'Caio Matriz');
    const cons2 = await inserir('consulta_equipe', 'Davi Matriz');
    const tMaster = await entrar(master.email);
    const tCons = await entrar(cons.email);

    const lista = await chamar(tCons, { method: 'GET', url: URL(C.listar) });
    expect(lista.statusCode, lista.body).toBe(200);
    for (const u of EquipeMacuxi.parse(lista.json()).usuarios) expect(u).not.toHaveProperty('perfil');
    const listaMaster = EquipeMacuxi.parse((await chamar(tMaster, { method: 'GET', url: URL(C.listar) })).json());
    expect(listaMaster.usuarios.find((u) => u.id === cons.id)?.perfil).toBe('consulta_equipe');

    const antes = await contas();
    const negados = [
      await chamar(tCons, { method: 'POST', url: URL(C.criar), headers: { 'idempotency-key': 'matriz-cons-01' }, payload: { nome: 'Nova Pessoa', email: 'nova-matriz@exemplo.com', perfil: 'consulta_equipe' } }),
      await chamar(tCons, { method: 'PATCH', url: URL(caminhoEquipeComId(C.editar, cons2.id)), payload: { nome: 'Outro Nome' } }),
      await chamar(tCons, { method: 'POST', url: URL(caminhoEquipeComId(C.situacao, cons2.id)), payload: { ativo: false } }),
      await chamar(tCons, { method: 'POST', url: URL(caminhoEquipeComId(C.senhaTemporaria, cons2.id)) }),
      await chamar(tCons, { method: 'GET', url: URL(CAMINHOS_PERFIS_PLATAFORMA.ler) }),
    ];
    for (const r of negados) expect([r.statusCode, r.json().codigo]).toEqual([403, 'PERFIL_SEM_PERMISSAO']);
    expect(await contas()).toBe(antes);
    expect(await conta(cons2.id)).toMatchObject({ perfil: 'consulta_equipe', ativo: true, nome: 'Davi Matriz' });
    // no padrão, o Analista vê Empresas e a auditoria (RN-CORE-55)
    expect((await chamar(tCons, { method: 'GET', url: URL('/empresas') })).statusCode).toBe(200);
    expect((await chamar(tCons, { method: 'GET', url: URL(C.auditoria) })).statusCode).toBe(200);

    const jwt = await chamar(null, { method: 'GET', url: URL(C.listar), headers: { authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.e30.x' } });
    expect(jwt.statusCode).toBe(401);

    const euCons = EuPlataforma.parse((await chamar(tCons, { method: 'GET', url: URL('/auth/eu') })).json());
    expect(euCons.superadmin.perfil).toBe('consulta_equipe');
    expect(euCons.permissoes).toEqual(['plataforma.empresas', 'plataforma.integracoes', 'plataforma.acesso', 'plataforma.auditoria', 'plataforma.notificacoes']);
    expect(euCons.matriz?.usuarios_plataforma).toEqual({ ver: true, criar: false, editar: false, inativar: false });
    const euMaster = EuPlataforma.parse((await chamar(tMaster, { method: 'GET', url: URL('/auth/eu') })).json());
    expect(euMaster.superadmin.perfil).toBe('superadmin');
    expect(euMaster.permissoes).toContain('plataforma.perfis');
  });

  it('criar: 201 sem senha (boas-vindas por e-mail, 24 h); o titular entra com a temporária e cai na troca; reenvio é 409; e-mail repetido é 409; o log não tem senha, nome nem e-mail', async () => {
    const adm = await inserir('administrador', 'Ana Criação');
    const tAdm = await entrar(adm.email);
    const corpo = { nome: 'Bia Criada', email: '  Bia.Criada@Exemplo.com ', perfil: 'administrador' };
    const r = await chamar(tAdm, { method: 'POST', url: URL(C.criar), headers: { 'idempotency-key': 'criar-0001' }, payload: corpo });
    expect(r.statusCode, r.body).toBe(201);
    expect(r.headers['cache-control']).toBe('no-store');
    const criado = CriarUsuarioEquipeEnviada.parse(r.json());
    expect(criado).toMatchObject({ email_enviado: true, usuario: { email: 'bia.criada@exemplo.com', perfil: 'administrador', situacao: 'troca_de_senha' } });
    expect(r.json()).not.toHaveProperty('senha_provisoria');
    await envio.esperar();
    const boasVindas = envio.enviados.filter((m) => m.para === 'bia.criada@exemplo.com');
    expect(boasVindas.map((m) => m.assunto)).toEqual(['Boas-vindas ao Macuxi ERP']);
    const temporaria = senhaDoEmail(boasVindas[0]!.texto);
    const n = await contas();

    const repetido = await chamar(tAdm, { method: 'POST', url: URL(C.criar), headers: { 'idempotency-key': 'criar-0001' }, payload: corpo });
    expect(repetido.statusCode).toBe(409);
    const mesmoEmail = await chamar(tAdm, { method: 'POST', url: URL(C.criar), headers: { 'idempotency-key': 'criar-0002' }, payload: { ...corpo, email: 'BIA.CRIADA@exemplo.com' } });
    expect([mesmoEmail.statusCode, mesmoEmail.json().codigo]).toEqual([409, 'CONFLITO']);
    expect(await contas()).toBe(n);
    await envio.esperar();
    expect(envio.enviados.filter((m) => m.para === 'bia.criada@exemplo.com')).toHaveLength(1);

    // O titular entra com a temporária e cai na troca obrigatória (RN-CORE-10).
    const tBia = await entrar('bia.criada@exemplo.com', temporaria);
    expect((await chamar(tBia, { method: 'GET', url: URL(C.listar) })).json().codigo).toBe('TROCAR_SENHA');

    const tudo = logs.join('\n');
    for (const proibido of [temporaria, 'bia.criada@exemplo.com', 'Bia Criada']) expect(tudo).not.toContain(proibido);
  });

  it('RN-CORE-53 e 54 (0110): promover a Master e mexer no Master pela tela são 403 HIERARQUIA (o MXS14 não vem mais da tela); o Administrador não age sobre si', async () => {
    const master = await inserir('superadmin', 'Ana Única');
    const adm = await inserir('administrador', 'Beto Admin');
    const cons = await inserir('consulta_equipe', 'Caio Analista');
    const tMaster = await entrar(master.email);
    const tAdm = await entrar(adm.email);

    // promover a Master pela tela: fora do contrato (400) e, se viesse, o banco recusaria (MXS16)
    const promover = await chamar(tMaster, { method: 'PATCH', url: URL(caminhoEquipeComId(C.editar, cons.id)), payload: { perfil: 'superadmin' } });
    expect(promover.statusCode).toBe(400);

    // o próprio Master não se rebaixa nem se inativa pela tela (era o MXS14 da 0093; agora a trava fixa, MXS16)
    for (const r of [
      await chamar(tMaster, { method: 'PATCH', url: URL(caminhoEquipeComId(C.editar, master.id)), payload: { perfil: 'administrador' } }),
      await chamar(tMaster, { method: 'POST', url: URL(caminhoEquipeComId(C.situacao, master.id)), payload: { ativo: false } }),
      await chamar(tAdm, { method: 'POST', url: URL(caminhoEquipeComId(C.situacao, master.id)), payload: { ativo: false } }),
      await chamar(tAdm, { method: 'POST', url: URL(caminhoEquipeComId(C.senhaTemporaria, master.id)) }),
      await chamar(tAdm, { method: 'PATCH', url: URL(caminhoEquipeComId(C.editar, adm.id)), payload: { nome: 'Beto Eu Mesmo' } }),
    ]) {
      expect([r.statusCode, r.json().codigo], r.body).toEqual([403, CODIGO_HIERARQUIA]);
    }
    expect(await conta(master.id)).toMatchObject({ perfil: 'superadmin', ativo: true });
    expect(await conta(adm.id)).toMatchObject({ nome: 'Beto Admin' });

    // o Administrador age sobre o Analista e sobre outro Administrador
    expect((await chamar(tAdm, { method: 'PATCH', url: URL(caminhoEquipeComId(C.editar, cons.id)), payload: { perfil: 'administrador' } })).statusCode).toBe(200);
    expect((await chamar(tAdm, { method: 'POST', url: URL(caminhoEquipeComId(C.situacao, cons.id)), payload: { ativo: false } })).statusCode).toBe(200);
  });

  it('trocar e-mail: com a senha de quem edita, grava o HMAC de/para (nunca o e-mail) e avisa o e-mail antigo; senha temporária: 24 h, sem mexer na senha atual', async () => {
    const master = await inserir('superadmin', 'Ana Troca');
    const cons = await inserir('consulta_equipe', 'Caio Troca');
    const tMaster = await entrar(master.email);
    const novo = `novo-${seq}@exemplo.com`;
    const sem = await chamar(tMaster, { method: 'PATCH', url: URL(caminhoEquipeComId(C.editar, cons.id)), payload: { email: novo } });
    expect([sem.statusCode, Object.keys(sem.json().campos ?? {})]).toEqual([400, ['senha_confirmacao']]);
    const r = await chamar(tMaster, { method: 'PATCH', url: URL(caminhoEquipeComId(C.editar, cons.id)), payload: { email: novo, senha_confirmacao: SENHA } });
    expect(r.statusCode, r.body).toBe(200);
    expect(await conta(cons.id)).toMatchObject({ email: novo });
    const aud = await b.admin.query<{ depois: Record<string, string> }>(`SELECT depois FROM plataforma.auditoria WHERE acao = 'plataforma.equipe.trocar_email' AND entidade_id = $1`, [cons.id]);
    expect(aud.rows).toHaveLength(1);
    expect(aud.rows[0]!.depois).toEqual({ de_hmac: expect.stringMatching(/^[0-9a-f]{32}$/), para_hmac: expect.stringMatching(/^[0-9a-f]{32}$/) });
    expect(JSON.stringify(aud.rows)).not.toContain('@');
    await envio.esperar();
    const aviso = envio.enviados.find((m) => m.para === cons.email)!;
    expect(aviso.assunto).toBe('Seu e-mail de acesso foi alterado');
    expect(aviso.texto + aviso.html).not.toContain(novo);
    // a sessão do alvo não cai (RN-CORE-56): ele entra com o e-mail novo
    await entrar(novo);

    const env = await chamar(tMaster, { method: 'POST', url: URL(caminhoEquipeComId(C.senhaTemporaria, cons.id)) });
    expect([env.statusCode, env.json()]).toEqual([200, { email_enviado: true }]);
    await envio.esperar();
    const temp = envio.enviados.find((m) => m.para === novo && m.assunto === 'Sua senha temporária do Macuxi ERP')!;
    const { rows } = await b.admin.query<{ horas: number }>(`SELECT round(extract(epoch FROM senha_temporaria_expira_em - now()) / 3600) AS horas FROM plataforma.superadmin WHERE id = $1`, [cons.id]);
    expect(Number(rows[0]!.horas)).toBe(24);
    // as duas valem: a senha atual e a temporária (uso único, leva à troca)
    await entrar(novo);
    await entrar(novo, senhaDoEmail(temp.texto));
    const de_novo = await chamar(tMaster, { method: 'POST', url: URL(caminhoEquipeComId(C.senhaTemporaria, cons.id)) });
    expect(de_novo.statusCode).toBe(429);
    for (const proibido of [senhaDoEmail(temp.texto), novo, cons.email]) expect(logs.join('\n')).not.toContain(proibido);
  });

  it('inativar revoga as sessões do alvo; promover o Analista a Administrador revoga; a matriz e o perfil reduzidos valem na próxima chamada; auditoria sem dado pessoal', async () => {
    const master = await inserir('superadmin', 'Ana Revoga');
    const cons = await inserir('consulta_equipe', 'Caio Revoga');
    const tMaster = await entrar(master.email);
    let tCons = await entrar(cons.email);

    const inativar = await chamar(tMaster, { method: 'POST', url: URL(caminhoEquipeComId(C.situacao, cons.id)), payload: { ativo: false } });
    expect(inativar.statusCode, inativar.body).toBe(200);
    expect(inativar.json().situacao).toBe('inativo');
    expect((await chamar(tCons, { method: 'GET', url: URL(C.listar) })).statusCode).toBe(401);
    expect((await chamar(tMaster, { method: 'POST', url: URL(caminhoEquipeComId(C.situacao, cons.id)), payload: { ativo: true } })).statusCode).toBe(200);

    tCons = await entrar(cons.email);
    const promover = await chamar(tMaster, { method: 'PATCH', url: URL(caminhoEquipeComId(C.editar, cons.id)), payload: { perfil: 'administrador' } });
    expect(promover.statusCode, promover.body).toBe(200);
    expect((await chamar(tCons, { method: 'GET', url: URL(C.listar) })).statusCode).toBe(401);
    const tPromovido = await entrar(cons.email);
    expect((await chamar(tPromovido, { method: 'GET', url: URL('/empresas') })).statusCode).toBe(200);

    // O Master tira Empresas do Administrador: a sessão aberta segue, e a próxima chamada já usa a matriz nova.
    const put = await chamar(tMaster, {
      method: 'PUT',
      url: URL(CAMINHOS_PERFIS_PLATAFORMA.editar),
      headers: { 'idempotency-key': 'perfis-0001' },
      payload: { perfil: 'administrador', permissoes: { empresas: { ver: false } } },
    });
    expect(put.statusCode, put.body).toBe(200);
    expect((await chamar(tPromovido, { method: 'GET', url: URL('/empresas') })).statusCode).toBe(403);
    const devolver = await chamar(tMaster, { method: 'PUT', url: URL(CAMINHOS_PERFIS_PLATAFORMA.editar), headers: { 'idempotency-key': 'perfis-0002' }, payload: { perfil: 'administrador', permissoes: { empresas: { ver: true } } } });
    expect(devolver.statusCode).toBe(200);

    // Reduzir: a sessão aberta segue, mas a próxima chamada já usa o perfil novo.
    const reduzir = await chamar(tMaster, { method: 'PATCH', url: URL(caminhoEquipeComId(C.editar, cons.id)), payload: { perfil: 'consulta_equipe', nome: 'Caio Reduzido' } });
    expect(reduzir.statusCode, reduzir.body).toBe(200);
    const depois = await chamar(tPromovido, { method: 'POST', url: URL(caminhoEquipeComId(C.situacao, master.id)), payload: { ativo: false } });
    expect([depois.statusCode, depois.json().codigo]).toEqual([403, 'PERFIL_SEM_PERMISSAO']);

    const aud = await chamar(tMaster, { method: 'GET', url: URL(C.auditoria) });
    expect(aud.statusCode, aud.body).toBe(200);
    const { eventos } = AuditoriaEquipe.parse(aud.json());
    const doAlvo = eventos.filter((e) => e.alvo_id === cons.id);
    expect(doAlvo.map((e) => e.acao)).toEqual(['plataforma.equipe.editar', 'plataforma.equipe.editar', 'plataforma.equipe.situacao', 'plataforma.equipe.situacao']);
    expect(doAlvo[0]).toMatchObject({ ator_id: master.id, antes: { perfil: 'administrador', ativo: true }, depois: { perfil: 'consulta_equipe', ativo: true } });
    for (const e of doAlvo) expect(e.request_id.length).toBeGreaterThan(0);
    for (const proibido of ['Caio', cons.email, '$argon2']) expect(aud.body).not.toContain(proibido);
  });
});
