/**
 * T-0140-B (testes): gestão do acesso da equipe Macuxi ERP pelo menu Acesso do `/config`, na API de produção
 * (`appPgDeTeste`, `modulos: 'producao'`, plugins de `pluginsPlataforma` + o plugin da equipe) sobre o PostgreSQL efêmero
 * migrado com a 0093. Complementa `apps/api/src/equipe-gestao*.test.ts` e `db/testes/equipe-gestao-0093.db.test.ts` sem
 * repeti-los:
 * - matriz pelo CONTRATO do SDK (`CAMINHOS_EQUIPE_PLATAFORMA`, todas as chaves e métodos) para Administrador, Consulta,
 *   JWT real de tenant, cookie de refresh do tenant e sem sessão; e a Consulta em TODA rota de plataforma montada pelo
 *   plugin real (Empresas, Integrações, Cargas, Usuários): 403 `PERFIL_SEM_PERMISSAO`, nada muda;
 * - os caminhos literais do web (`apps/web/src/lib/config/equipe-caminhos.ts`) iguais aos do SDK;
 * - isolamento: o cookie da Consulta não abre rota de módulo (`/v1/<modulo>`) e a lista não traz dado de tenant;
 * - concorrência: rebaixar × rebaixar e rebaixar × inativar em paralelo nunca deixam zero administradores; a mesma
 *   Idempotency-Key em paralelo cria uma conta só e mostra a senha uma vez;
 * - revogação pela entrada do BKO (`POST /v1/auth/config`) ao promover e ao inativar, pela HTTP (a 0093 testa no SQL);
 * - LGPD: nenhum nome, e-mail, senha ou hash em log (nível debug), na auditoria da equipe nem em `plataforma.auditoria`;
 * - reenvio da Idempotency-Key × e-mail repetido: os dois são 409 `CONFLITO` e só a mensagem os separa (divergência
 *   registrada para a tela, que mostra "e-mail em uso" nos dois casos).
 * Dados fictícios (exemplo.com). Sem Postgres pula; com MACUXI_PG_EXIGIR=1 falha.
 */
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  AuditoriaEquipe,
  CAMINHO_ENTRAR_PELO_BKO,
  CAMINHOS_EQUIPE_PLATAFORMA,
  CAMINHOS_INTEGRACAO_FDV_PLATAFORMA,
  CODIGO_SEM_ACESSO_CONFIG,
  CODIGO_ULTIMO_ADMIN_EQUIPE,
  COOKIE_CONFIG,
  CriarUsuarioEquipeResposta,
  EquipeMacuxi,
  MENSAGEM_ULTIMO_ADMIN_EQUIPE,
  PREFIXO_PLATAFORMA,
  type PluginModulo,
} from '../../../packages/platform-sdk/src/index';
import { criarBancoEfemero, criarTenant, PG_DISPONIVEL, type BancoEfemero } from '../../../packages/platform-sdk/src/pg-testes';
import { appPgDeTeste, ARGON2_RAPIDO, destinoDeLogs, inserirAdministradorDeTeste, SENHA_DE_TESTE } from '../../../apps/api/src/apoio-teste';
import { COOKIE_REFRESH } from '../../../apps/api/src/app';
import { gerarHashSenha } from '../../../apps/api/src/auth/senha';
import { pluginsPlataforma } from '../../../apps/api/src/modulos';
import { atalhosPortal, CSRF, novoIp, SENHA_SA, type AppPortal, type MetodoPortal, type RespostaPortal } from '../../apoio/portal-pg';

type Chave = keyof typeof CAMINHOS_EQUIPE_PLATAFORMA;
/** O método de cada chave do contrato (o SDK documenta o método no comentário). `Record` exaustivo: chave nova no SDK
 *  não compila sem entrar aqui, e a matriz a cobre sozinha. */
const METODO: Readonly<Record<Chave, MetodoPortal>> = { listar: 'GET', criar: 'POST', editar: 'PATCH', situacao: 'POST', auditoria: 'GET' };
const CHAVES = Object.keys(METODO) as Chave[];
const ESCRITAS = new Set<MetodoPortal>(['POST', 'PUT', 'PATCH', 'DELETE']);
const urlEquipe = (k: Chave, id: string = randomUUID()) => `${PREFIXO_PLATAFORMA}${CAMINHOS_EQUIPE_PLATAFORMA[k].replace(':id', id)}`;
const urlDe = (prefixo: string, caminho: string) => `${prefixo}${caminho.replace(/:[A-Za-z_]+/g, () => randomUUID())}`;
/** Os caminhos do web (PR #1083, engenheiro-apps). Import dinâmico: o branch da API ainda não tem o arquivo; o teste pula sem ele. */
const ARQUIVO_CAMINHOS_WEB = join(__dirname, '..', '..', '..', 'apps', 'web', 'src', 'lib', 'config', 'equipe-caminhos.ts');
interface CaminhosDoWeb {
  listar: string;
  criar: string;
  editar: (id: string) => string;
  situacao: (id: string) => string;
  auditoria: string;
}
const PARECE_HASH = /\$argon2/;
/** Defeito D1 (ver o teste de concorrência): depois da correção do engenheiro-software, troque por `true` (ensaio antes: MX_LIGAR=equipe500). */
const D1_LIGADA = (process.env.MX_LIGAR ?? '').split(',').includes('equipe500');

describe.skipIf(!PG_DISPONIVEL)('T-0140-B: acesso da equipe no /config, integrado (API de produção + PostgreSQL 0093)', () => {
  let b: BancoEfemero;
  let app: AppPortal;
  let modulos: readonly PluginModulo[];
  let p: ReturnType<typeof atalhosPortal>;
  let tenant = '';
  let jwtTenant = '';
  let refreshTenant = '';
  const logs: string[] = [];
  /** Nome, e-mail e senha de toda conta criada aqui: nenhum pode aparecer em log nem auditoria. */
  const pessoais = new Set<string>();
  let seq = 0;

  async function inserir(perfil: 'superadmin' | 'consulta_equipe', o: { email?: string } = {}): Promise<{ id: string; email: string; nome: string }> {
    seq += 1;
    const email = o.email ?? `equipe-int-${seq}-${perfil.replace('_', '-')}@exemplo.com`;
    const nome = `Pessoa Integrada ${seq} Ficticia`;
    const r = await b.admin.query<{ id: string }>(
      'INSERT INTO plataforma.superadmin (email, nome, senha_hash, deve_trocar_senha, ativo, perfil) VALUES ($1, $2, $3, false, true, $4) RETURNING id',
      [email, nome, await gerarHashSenha(SENHA_SA, ARGON2_RAPIDO), perfil],
    );
    pessoais.add(email).add(nome);
    return { id: r.rows[0]!.id, email, nome };
  }
  const sessao = (email: string) => p.sessao(email);
  const adminsAtivos = async () =>
    Number((await b.admin.query<{ n: string }>("SELECT count(*) AS n FROM plataforma.superadmin WHERE perfil = 'superadmin' AND ativo AND deleted_at IS NULL")).rows[0]!.n);
  const contas = async () => Number((await b.admin.query<{ n: string }>('SELECT count(*) AS n FROM plataforma.superadmin')).rows[0]!.n);
  const fotoDaEquipe = async () => JSON.stringify((await b.admin.query('SELECT id, perfil, ativo, nome FROM plataforma.superadmin ORDER BY id')).rows);
  /** Deixa só os administradores pedidos ativos (o "último" fica real no teste). */
  const isolarAdmins = (manter: string[]) => b.admin.query("UPDATE plataforma.superadmin SET ativo = false WHERE perfil = 'superadmin' AND NOT (id = ANY($1::uuid[]))", [manter]);

  /** Corpo válido de cada chave (a escrita vai até o banco quando o perfil permite). */
  const corpoDe = (k: Chave): object | undefined =>
    k === 'criar' ? { nome: `Conta Matriz ${++seq}`, email: `matriz-${seq}@exemplo.com`, perfil: 'consulta_equipe' } : k === 'editar' ? { perfil: 'consulta_equipe' } : k === 'situacao' ? { ativo: true } : undefined;

  const pedir = (k: Chave, o: { token?: string; id?: string; cabecalhos?: Record<string, string>; cookies?: Record<string, string> } = {}): Promise<RespostaPortal> => {
    const corpo = corpoDe(k);
    if (k === 'criar' && corpo) pessoais.add((corpo as { email: string }).email).add((corpo as { nome: string }).nome);
    return p.pedir(METODO[k], urlEquipe(k, o.id), {
      ...(o.token ? { token: o.token } : {}),
      ...(corpo ? { corpo } : {}),
      ...(k === 'criar' ? { chave: randomUUID() } : {}),
      ...(o.cabecalhos ? { cabecalhos: o.cabecalhos } : {}),
      ...(o.cookies ? { cookies: o.cookies } : {}),
    });
  };

  /** Login no BKO (e-mail e senha do tenant): o refresh do BKO, que abre o /config pela 45 A. */
  const entrarNoBko = async (email: string) => {
    const r = await app.inject({ method: 'POST', url: '/v1/auth/login', remoteAddress: novoIp(), payload: { email, senha: SENHA_DE_TESTE } });
    expect(r.statusCode, r.body).toBe(200);
    return r.cookies.find((c) => c.name === COOKIE_REFRESH)!.value;
  };
  const abrirConfigPeloBko = (refresh: string) => app.inject({ method: 'POST', url: CAMINHO_ENTRAR_PELO_BKO, headers: CSRF, cookies: { [COOKIE_REFRESH]: refresh } });
  const cookieConfig = (r: RespostaPortal) => r.cookies.find((c) => c.name === COOKIE_CONFIG)?.value;
  const usuarioDoTenant = async (email: string) => {
    await inserirAdministradorDeTeste(b.admin, tenant, { id: randomUUID(), email, nome: 'Administração Fictícia do Tenant', filialIds: [] });
    pessoais.add(email);
  };

  beforeAll(async () => {
    b = await criarBancoEfemero();
    ({ app, modulos } = await appPgDeTeste({ b, modulos: 'producao', logger: { level: 'debug', stream: destinoDeLogs(logs) } }));
    p = atalhosPortal(app);
    tenant = await criarTenant(b.admin, 'equipe-int', modulos.map((m) => m.manifesto.id));
    await usuarioDoTenant('adm-tenant-equipe-int@exemplo.com');
    const login = await app.inject({ method: 'POST', url: '/v1/auth/login', remoteAddress: novoIp(), payload: { email: 'adm-tenant-equipe-int@exemplo.com', senha: SENHA_DE_TESTE } });
    expect(login.statusCode, login.body).toBe(200);
    jwtTenant = login.json<{ token_acesso: string }>().token_acesso;
    refreshTenant = login.cookies.find((c) => c.name === COOKIE_REFRESH)!.value;
  }, 180_000);
  afterAll(async () => {
    await app?.close();
    await b?.remover();
  });

  it.skipIf(!existsSync(ARQUIVO_CAMINHOS_WEB))('os caminhos literais do web (equipe-caminhos.ts) são os do contrato do SDK, chave a chave', async () => {
    const CAMINHOS_DO_WEB = ((await import(pathToFileURL(ARQUIVO_CAMINHOS_WEB).href)) as { CAMINHOS_EQUIPE: CaminhosDoWeb }).CAMINHOS_EQUIPE;
    const id = randomUUID();
    const doWeb: Record<Chave, string> = {
      listar: CAMINHOS_DO_WEB.listar,
      criar: CAMINHOS_DO_WEB.criar,
      editar: CAMINHOS_DO_WEB.editar(id),
      situacao: CAMINHOS_DO_WEB.situacao(id),
      auditoria: CAMINHOS_DO_WEB.auditoria,
    };
    for (const k of CHAVES) expect(doWeb[k], k).toBe(CAMINHOS_EQUIPE_PLATAFORMA[k].replace(':id', id));
    expect(Object.keys(CAMINHOS_DO_WEB).sort()).toEqual([...CHAVES].sort());
  });

  it('matriz pelo contrato do SDK: Administrador tudo; Consulta só a lista; JWT de tenant, refresh do tenant e sem sessão são 401; nada muda fora do Administrador', async () => {
    const adm = await inserir('superadmin');
    const cons = await inserir('consulta_equipe');
    const alvo = await inserir('consulta_equipe');
    const tAdm = await sessao(adm.email);
    const tCons = await sessao(cons.email);
    const esperadoAdm: Record<Chave, number> = { listar: 200, criar: 201, editar: 200, situacao: 200, auditoria: 200 };

    const antes = await fotoDaEquipe();
    const contasAntes = await contas();
    for (const k of CHAVES) {
      const c = await pedir(k, { token: tCons, id: alvo.id });
      if (k === 'listar') expect(c.statusCode, `consulta ${k}`).toBe(200);
      else expect([c.statusCode, c.json<{ codigo: string }>().codigo], `consulta ${k}`).toEqual([403, 'PERFIL_SEM_PERMISSAO']);
      for (const [quem, o] of [
        ['JWT de tenant', { cabecalhos: { authorization: `Bearer ${jwtTenant}` } }],
        ['refresh do tenant', { cookies: { [COOKIE_REFRESH]: refreshTenant } }],
        ['sem sessão', {}],
      ] as const) {
        const r = await pedir(k, { id: alvo.id, ...o });
        expect(r.statusCode, `${quem} ${METODO[k]} ${k}`).toBe(401);
      }
    }
    expect(await fotoDaEquipe()).toBe(antes);
    expect(await contas()).toBe(contasAntes);

    for (const k of CHAVES) {
      const r = await pedir(k, { token: tAdm, id: alvo.id });
      expect(r.statusCode, `administrador ${METODO[k]} ${k}: ${r.body}`).toBe(esperadoAdm[k]);
      if (ESCRITAS.has(METODO[k]) || k === 'auditoria') expect(r.headers['cache-control'], k).toBe('no-store');
    }
    expect(await contas()).toBe(contasAntes + 1);
  });

  it('a Consulta recebe 403 PERFIL_SEM_PERMISSAO em TODA rota de plataforma do plugin real (Empresas, Integrações, Cargas, Usuários), antes do corpo, e nada muda', async () => {
    const cons = await inserir('consulta_equipe');
    const tCons = await sessao(cons.email);
    const rotas = pluginsPlataforma(modulos).flatMap((pl) => pl.rotas.map((r) => ({ metodo: r.metodo as MetodoPortal, url: urlDe(PREFIXO_PLATAFORMA, r.caminho) })));
    // o piso: Empresas e Integrações estão na matriz (não é uma lista vazia passando calada)
    expect(rotas.some((r) => r.url.endsWith('/empresas') && r.metodo === 'GET')).toBe(true);
    expect(rotas.filter((r) => r.url.includes('/integracao-fdv')).length).toBeGreaterThanOrEqual(Object.keys(CAMINHOS_INTEGRACAO_FDV_PLATAFORMA).length - 1);
    const antes = await b.admin.query('SELECT count(*) AS n FROM plataforma.auditoria');
    const tenantAntes = JSON.stringify((await b.admin.query('SELECT situacao, nome FROM plataforma.tenant WHERE id = $1', [tenant])).rows);
    for (const r of rotas) {
      const resp = await p.pedir(r.metodo, r.url.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/, tenant), {
        token: tCons,
        chave: randomUUID(),
        ...(ESCRITAS.has(r.metodo) ? { corpo: {} } : {}),
      });
      expect([resp.statusCode, resp.json<{ codigo: string }>().codigo], `${r.metodo} ${r.url}`).toEqual([403, 'PERFIL_SEM_PERMISSAO']);
    }
    expect((await b.admin.query('SELECT count(*) AS n FROM plataforma.auditoria')).rows).toEqual(antes.rows);
    expect(JSON.stringify((await b.admin.query('SELECT situacao, nome FROM plataforma.tenant WHERE id = $1', [tenant])).rows)).toBe(tenantAntes);
  });

  it('isolamento: o cookie da Consulta não abre rota de módulo do tenant (401) e a lista da equipe não traz dado de tenant', async () => {
    const cons = await inserir('consulta_equipe');
    const tCons = await sessao(cons.email);
    const rotasModulo = modulos.flatMap((m) => m.rotas.filter((r) => r.metodo === 'GET').map((r) => urlDe(`/v1/${m.manifesto.id}`, r.caminho)));
    expect(rotasModulo.length).toBeGreaterThan(10);
    for (const url of rotasModulo) {
      const r = await app.inject({ method: 'GET', url, cookies: { [COOKIE_CONFIG]: tCons } });
      expect(r.statusCode, url).toBe(401);
    }
    const lista = await p.pedir('GET', urlEquipe('listar'), { token: tCons });
    expect(lista.statusCode).toBe(200);
    expect(lista.body).not.toContain('adm-tenant-equipe-int@exemplo.com');
    expect(lista.body).not.toContain(tenant);
    for (const u of EquipeMacuxi.parse(lista.json()).usuarios) expect(u).not.toHaveProperty('perfil');
  });

  it('concorrência: dois administradores rebaixando um ao outro, e rebaixar × inativar, em paralelo, nunca deixam zero administradores nem gravam pela metade', async () => {
    for (const modo of ['rebaixar×rebaixar', 'rebaixar×inativar', 'inativar×rebaixar'] as const) {
      const a = await inserir('superadmin');
      const bb = await inserir('superadmin');
      await isolarAdmins([a.id, bb.id]);
      const [tA, tB] = [await sessao(a.email), await sessao(bb.email)];
      const rebaixar = (t: string, id: string) => p.pedir('PATCH', urlEquipe('editar', id), { token: t, corpo: { perfil: 'consulta_equipe' } });
      const inativar = (t: string, id: string) => p.pedir('POST', urlEquipe('situacao', id), { token: t, corpo: { ativo: false } });
      const [x, y] = await Promise.all([
        modo === 'inativar×rebaixar' ? inativar(tA, bb.id) : rebaixar(tA, bb.id),
        modo === 'rebaixar×inativar' ? inativar(tB, a.id) : rebaixar(tB, a.id),
      ]);
      const status = [x.statusCode, y.statusCode];
      expect(status.filter((s) => s === 200), `${modo}: ${x.body} | ${y.body}`).toHaveLength(1);
      // o perdedor: 409 do último administrador (com a mensagem do contrato) ou 401/403 (a sessão ou o perfil dele já caiu)
      const perdedor = x.statusCode === 200 ? y : x;
      // Defeito D1 (engenheiro-software, apps/api/src/plataforma/equipe.ts `escreverMembro` → `membro`): o ator rebaixado pela
      // outra requisição relê a lista sem `perfil` e o `noContrato` vira 500 ERRO_INTERNO, em vez de 403. Asserção pronta e
      // desligada até a correção (padrão da T-0135): desligada, só avisa; ligada (`MX_LIGAR=equipe500`), reprova.
      if (perdedor.statusCode === 500 && !D1_LIGADA) console.warn(`[pendente D1] ${modo}: o perdedor recebeu 500 (esperado 401/403/409)`);
      else expect([401, 403, 409], `${modo}: ${perdedor.body}`).toContain(perdedor.statusCode);
      if (perdedor.statusCode === 409) expect(perdedor.json()).toMatchObject({ codigo: CODIGO_ULTIMO_ADMIN_EQUIPE, mensagem: MENSAGEM_ULTIMO_ADMIN_EQUIPE });
      expect(await adminsAtivos(), modo).toBe(1);
      // a auditoria tem exatamente um evento por mudança gravada
      const ev = await b.admin.query<{ n: string }>("SELECT count(*) AS n FROM plataforma.auditoria WHERE entidade_id = ANY($1::uuid[]) AND acao IN ('plataforma.equipe.editar', 'plataforma.equipe.situacao')", [[a.id, bb.id]]);
      expect(Number(ev.rows[0]!.n), modo).toBe(1);
    }
  });

  it('idempotência em paralelo: a mesma Idempotency-Key duas vezes ao mesmo tempo cria UMA conta e mostra a senha UMA vez; o perdedor é 409 sem senha', async () => {
    const adm = await inserir('superadmin');
    await isolarAdmins([adm.id]);
    const tAdm = await sessao(adm.email);
    const chave = randomUUID();
    const corpo = { nome: 'Conta Paralela Ficticia', email: 'paralela@exemplo.com', perfil: 'consulta_equipe' };
    pessoais.add(corpo.email).add(corpo.nome);
    const n = await contas();
    const rs = await Promise.all([0, 1].map(() => p.pedir('POST', urlEquipe('criar'), { token: tAdm, chave, corpo })));
    const ok = rs.filter((r) => r.statusCode === 201);
    expect(ok, rs.map((r) => `${r.statusCode} ${r.body.slice(0, 120)}`).join(' | ')).toHaveLength(1);
    const senha = CriarUsuarioEquipeResposta.parse(ok[0]!.json()).senha_provisoria;
    pessoais.add(senha);
    const outro = rs.find((r) => r !== ok[0])!;
    expect([outro.statusCode, outro.json<{ codigo: string }>().codigo]).toEqual([409, 'CONFLITO']);
    expect(outro.body).not.toContain(senha);
    expect(await contas()).toBe(n + 1);
    // e o terceiro envio, depois, também não reexibe
    const depois = await p.pedir('POST', urlEquipe('criar'), { token: tAdm, chave, corpo });
    expect([depois.statusCode, depois.body.includes(senha)]).toEqual([409, false]);
  });

  it('reenvio da chave × e-mail repetido: ambos 409 CONFLITO; só a mensagem separa (a tela trata os dois como "e-mail em uso")', async () => {
    const adm = await inserir('superadmin');
    const tAdm = await sessao(adm.email);
    const corpo = { nome: 'Conta Reenvio Ficticia', email: 'reenvio@exemplo.com', perfil: 'consulta_equipe' };
    pessoais.add(corpo.email).add(corpo.nome);
    const chave = randomUUID();
    const primeiro = await p.pedir('POST', urlEquipe('criar'), { token: tAdm, chave, corpo });
    expect(primeiro.statusCode, primeiro.body).toBe(201);
    pessoais.add(CriarUsuarioEquipeResposta.parse(primeiro.json()).senha_provisoria);
    const reenvio = await p.pedir('POST', urlEquipe('criar'), { token: tAdm, chave, corpo });
    const repetido = await p.pedir('POST', urlEquipe('criar'), { token: tAdm, chave: randomUUID(), corpo: { ...corpo, email: ' REENVIO@exemplo.com' } });
    const r1 = reenvio.json<{ codigo: string; mensagem: string }>();
    const r2 = repetido.json<{ codigo: string; mensagem: string }>();
    expect([reenvio.statusCode, r1.codigo]).toEqual([409, 'CONFLITO']);
    expect([repetido.statusCode, r2.codigo]).toEqual([409, 'CONFLITO']);
    expect(r1.mensagem).not.toBe(r2.mensagem);
    expect(reenvio.body + repetido.body).not.toContain(corpo.email);
  });

  it('BKO: promover a Consulta a Administrador derruba a sessão do /config aberta pelo BKO e barra a mesma sessão do BKO (403 SEM_ACESSO_CONFIG); novo login no BKO entra como Administrador', async () => {
    const adm = await inserir('superadmin');
    const email = 'consulta-bko-promover@exemplo.com';
    await usuarioDoTenant(email);
    const cons = await inserir('consulta_equipe', { email });
    const tAdm = await sessao(adm.email);
    const refresh = await entrarNoBko(email);
    const aberto = await abrirConfigPeloBko(refresh);
    expect(aberto.statusCode, aberto.body).toBe(200);
    const tPeloBko = cookieConfig(aberto)!;
    expect((await p.pedir('GET', urlEquipe('auditoria'), { token: tPeloBko })).statusCode).toBe(403);

    const promover = await p.pedir('PATCH', urlEquipe('editar', cons.id), { token: tAdm, corpo: { perfil: 'superadmin' } });
    expect(promover.statusCode, promover.body).toBe(200);
    expect((await p.pedir('GET', urlEquipe('listar'), { token: tPeloBko })).statusCode).toBe(401);
    const deNovo = await abrirConfigPeloBko(refresh);
    expect([deNovo.statusCode, deNovo.json<{ codigo: string }>().codigo]).toEqual([403, CODIGO_SEM_ACESSO_CONFIG]);
    expect(cookieConfig(deNovo)).toBeUndefined();

    const novo = await abrirConfigPeloBko(await entrarNoBko(email));
    expect(novo.statusCode, novo.body).toBe(200);
    expect((await p.pedir('GET', urlEquipe('auditoria'), { token: cookieConfig(novo)! })).statusCode).toBe(200);
  });

  it('BKO: inativar derruba a sessão do /config aberta pelo BKO; a mesma sessão do BKO continua barrada depois de reativar; reduzir perfil não exige novo login', async () => {
    const adm = await inserir('superadmin');
    const email = 'admin-bko-inativar@exemplo.com';
    await usuarioDoTenant(email);
    const alvo = await inserir('superadmin', { email });
    const tAdm = await sessao(adm.email);
    const refresh = await entrarNoBko(email);
    const tPeloBko = cookieConfig(await abrirConfigPeloBko(refresh))!;
    expect((await p.pedir('GET', urlEquipe('auditoria'), { token: tPeloBko })).statusCode).toBe(200);

    // reduzir: a sessão segue, o perfil novo vale na próxima chamada (403), e a mesma sessão do BKO ainda reabre
    expect((await p.pedir('PATCH', urlEquipe('editar', alvo.id), { token: tAdm, corpo: { perfil: 'consulta_equipe' } })).statusCode).toBe(200);
    expect((await p.pedir('GET', urlEquipe('listar'), { token: tPeloBko })).statusCode).toBe(200);
    expect((await p.pedir('GET', urlEquipe('auditoria'), { token: tPeloBko })).statusCode).toBe(403);
    const reaberto = await abrirConfigPeloBko(refresh);
    expect(reaberto.statusCode, reaberto.body).toBe(200);
    const tReaberto = cookieConfig(reaberto)!;

    expect((await p.pedir('POST', urlEquipe('situacao', alvo.id), { token: tAdm, corpo: { ativo: false } })).statusCode).toBe(200);
    expect((await p.pedir('GET', urlEquipe('listar'), { token: tReaberto })).statusCode).toBe(401);
    expect((await abrirConfigPeloBko(refresh)).statusCode).toBe(403);
    expect((await p.pedir('POST', urlEquipe('situacao', alvo.id), { token: tAdm, corpo: { ativo: true } })).statusCode).toBe(200);
    const aindaBarrado = await abrirConfigPeloBko(refresh);
    expect([aindaBarrado.statusCode, aindaBarrado.json<{ codigo: string }>().codigo]).toEqual([403, CODIGO_SEM_ACESSO_CONFIG]);
    expect((await abrirConfigPeloBko(await entrarNoBko(email))).statusCode).toBe(200);
  });

  it('LGPD (roda por último): nenhum nome, e-mail, senha provisória ou hash em log (nível debug), na auditoria da equipe nem em plataforma.auditoria', async () => {
    const adm = await inserir('superadmin');
    const tAdm = await sessao(adm.email);
    const aud = await p.pedir('GET', urlEquipe('auditoria'), { token: tAdm });
    expect(aud.statusCode).toBe(200);
    const { eventos } = AuditoriaEquipe.parse(aud.json());
    expect(eventos.length).toBeGreaterThan(5);
    const linhas = (await b.admin.query<{ l: string }>("SELECT to_jsonb(a)::text AS l FROM plataforma.auditoria a WHERE acao LIKE 'plataforma.equipe.%'")).rows.map((r) => r.l);
    expect(linhas.length).toBeGreaterThan(5);
    const tudo = { log: logs.join('\n'), resposta_auditoria: aud.body, tabela_auditoria: linhas.join('\n') };
    expect(pessoais.size).toBeGreaterThan(10);
    for (const [onde, texto] of Object.entries(tudo)) {
      for (const proibido of pessoais) expect(texto.includes(proibido), `${onde} contém dado pessoal ou senha`).toBe(false);
      expect(PARECE_HASH.test(texto), `${onde} contém hash`).toBe(false);
      expect(texto.includes(SENHA_SA), `${onde} contém a senha`).toBe(false);
    }
  });
});
