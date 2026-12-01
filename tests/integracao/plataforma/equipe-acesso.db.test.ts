/**
 * T-0140-B (testes): gestão do acesso da equipe Macuxi ERP pelo menu Acesso do `/config`, na API de produção
 * (`appPgDeTeste`, `modulos: 'producao'`, plugins de `pluginsPlataforma` + o plugin da equipe) sobre o PostgreSQL efêmero
 * migrado com a 0093. Complementa `apps/api/src/equipe-gestao*.test.ts` e `db/testes/equipe-gestao-0093.db.test.ts` sem
 * repeti-los:
 * - matriz pelo CONTRATO do SDK (`CAMINHOS_EQUIPE_PLATAFORMA`, todas as chaves e métodos) para Administrador, Consulta,
 *   JWT real de tenant, cookie de refresh do tenant e sem sessão; e a Consulta em TODA rota de plataforma montada pelo
 *   plugin real (Empresas, Integrações, Cargas, Usuários): 403 `PERFIL_SEM_PERMISSAO`, nada muda;
 * - o web usa os caminhos do SDK (`CAMINHOS_EQUIPE_PLATAFORMA` em `apps/web/src/lib/config/api.ts`, W1): coberto, chave a
 *   chave e em todo método, por `tests/integracao/rotas/contrato-caminhos.db.test.ts`;
 * - isolamento: o cookie da Consulta não abre rota de módulo (`/v1/<modulo>`) e a lista não traz dado de tenant;
 * - concorrência (0110, RN-CORE-53 e 54): dois Administradores rebaixando um ao outro, e rebaixar × inativar, em
 *   paralelo, gravam um só, nada pela metade; o Master nunca muda pela tela (MXS16); a mesma Idempotency-Key em paralelo
 *   cria uma conta só e mostra a senha uma vez;
 * - revogação pela entrada do BKO (`POST /v1/auth/config`) ao promover a Administrador e ao inativar; promover a Master
 *   pela tela é recusado (RN-CORE-53) e não derruba nada;
 * - LGPD: nenhum nome, e-mail, senha ou hash em log (nível debug), na auditoria da equipe nem em `plataforma.auditoria`,
 *   com a troca de e-mail e a senha temporária da 0110 na trilha (RN-CORE-56 e 57);
 * T-0165 (onda B): a 0110 entrega o perfil `administrador`, o MXS16 e a matriz; a API anterior não conhece o
 * `administrador` (sessão nula, 500 no contrato da linha e da auditoria) nem traduz o MXS16 (500). Por isso as escritas
 * que tocam um Administrador ou esperam o MXS16 vão às funções da 0110 no papel `macuxierp_config` com a sessão do Master
 * (`comoPapel`, como a API faz), e a sessão é lida pela `superadmin_sessao_por_token`. A volta à HTTP (403 `HIERARQUIA`,
 * auditoria pela rota, matriz por perfil) é da onda D, com a API nova.
 * - reenvio da Idempotency-Key × e-mail repetido: os dois são 409 `CONFLITO`, separados pelo `detalhes.codigo` do SDK
 *   (`CODIGOS_IDEMPOTENCIA.jaAtendido` × `CODIGO_EMAIL_EQUIPE_EM_USO`, com `ehConflitoIdempotencia`/`ehEmailEquipeEmUso`).
 * Dados fictícios (exemplo.com). Sem Postgres pula; com MACUXI_PG_EXIGIR=1 falha.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CAMINHO_ENTRAR_PELO_BKO,
  CAMINHOS_EQUIPE_PLATAFORMA,
  CAMINHOS_INTEGRACAO_FDV_PLATAFORMA,
  CODIGO_EMAIL_EQUIPE_EM_USO,
  CODIGO_SEM_ACESSO_CONFIG,
  CODIGOS_IDEMPOTENCIA,
  COOKIE_CONFIG,
  CriarUsuarioEquipeResposta,
  ehConflitoIdempotencia,
  ehEmailEquipeEmUso,
  EquipeMacuxi,
  MENSAGEM_EMAIL_EQUIPE_EM_USO,
  PREFIXO_PLATAFORMA,
  type PluginModulo,
} from '../../../packages/platform-sdk/src/index';
import { criarBancoEfemero, criarTenant, PG_DISPONIVEL, type BancoEfemero } from '../../../packages/platform-sdk/src/pg-testes';
import { appPgDeTeste, ARGON2_RAPIDO, destinoDeLogs, inserirAdministradorDeTeste, SENHA_DE_TESTE } from '../../../apps/api/src/apoio-teste';
import { COOKIE_REFRESH } from '../../../apps/api/src/app';
import { gerarHashSenha } from '../../../apps/api/src/auth/senha';
import { pluginsPlataforma } from '../../../apps/api/src/modulos';
import { atalhosPortal, comoPapel, CSRF, novoIp, PAPEL_CONFIG, SENHA_SA, sha256, type AppPortal, type MetodoPortal, type RespostaPortal } from '../../apoio/portal-pg';

type Chave = keyof typeof CAMINHOS_EQUIPE_PLATAFORMA;
/** O método de cada chave do contrato (o SDK documenta o método no comentário). `Record` exaustivo: chave nova no SDK
 *  não compila sem entrar aqui, e a matriz a cobre sozinha. */
const METODO: Readonly<Record<Chave, MetodoPortal>> = { listar: 'GET', criar: 'POST', editar: 'PATCH', situacao: 'POST', auditoria: 'GET' };
const CHAVES = Object.keys(METODO) as Chave[];
const ESCRITAS = new Set<MetodoPortal>(['POST', 'PUT', 'PATCH', 'DELETE']);
const urlEquipe = (k: Chave, id: string = randomUUID()) => `${PREFIXO_PLATAFORMA}${CAMINHOS_EQUIPE_PLATAFORMA[k].replace(':id', id)}`;
const urlDe = (prefixo: string, caminho: string) => `${prefixo}${caminho.replace(/:[A-Za-z_]+/g, () => randomUUID())}`;
const PARECE_HASH = /\$argon2/;

describe.skipIf(!PG_DISPONIVEL)('T-0140-B e T-0165: acesso da equipe no /config, integrado (API de produção + PostgreSQL 0093 e 0110)', () => {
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

  async function inserir(perfil: 'superadmin' | 'administrador' | 'consulta_equipe', o: { email?: string } = {}): Promise<{ id: string; email: string; nome: string }> {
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
  const mastersAtivos = async () =>
    Number((await b.admin.query<{ n: string }>("SELECT count(*) AS n FROM plataforma.superadmin WHERE perfil = 'superadmin' AND ativo AND deleted_at IS NULL")).rows[0]!.n);
  const totalAuditoria = async () => Number((await b.admin.query<{ n: string }>('SELECT count(*) AS n FROM plataforma.auditoria')).rows[0]!.n);
  /** Id da sessão do cookie do /config (o que a API põe em `macuxierp.sessao_superadmin`). */
  const sessaoIdDe = async (token: string) =>
    (await b.admin.query<{ id: string }>('SELECT id FROM plataforma.sessao_superadmin WHERE token_hash = $1', [sha256(token)])).rows[0]!.id;
  /** Sessão de 8 h gravada direto (a API anterior não abre sessão do Administrador da 0110). */
  const novaSessao = async (sa: string) =>
    (await b.admin.query<{ id: string }>(
      "INSERT INTO plataforma.sessao_superadmin (superadmin_id, token_hash, expira_em, ultimo_uso_em) VALUES ($1, $2, now() + interval '8 hours', now()) RETURNING id",
      [sa, sha256(randomUUID())],
    )).rows[0]!.id;
  /** Função da 0110 no papel da API, com a sessão, confirmada; devolve o SQLSTATE da recusa ou null. */
  const naTela = (sessaoId: string, sql: string, params: unknown[]): Promise<string | null> =>
    comoPapel(b, PAPEL_CONFIG, { sessao: sessaoId, confirmar: true }, (c) => c.query(sql, params)).then(
      () => null,
      (e: { code?: string }) => e.code ?? String(e),
    );
  const SQL_EDITAR_PERFIL = 'SELECT plataforma.equipe_editar($1::uuid, NULL, $2, $3)';
  const SQL_SITUACAO = 'SELECT plataforma.equipe_situacao($1::uuid, $2, $3)';
  type SessaoLida = { perfil: string; permissoes: Record<string, Record<'ver' | 'criar' | 'editar' | 'inativar', boolean>> };
  /** A sessão do cookie como a API a lê (perfil e matriz vigentes, RN-CORE-55); undefined se revogada ou inválida. */
  const sessaoDoCookie = async (token: string): Promise<SessaoLida | undefined> =>
    (await comoPapel(b, PAPEL_CONFIG, {}, (c) => c.query('SELECT perfil, permissoes FROM plataforma.superadmin_sessao_por_token($1)', [sha256(token)]))).rows[0];
  /** A API anterior não traduz o MXS16 (500); a nova responde 403 HIERARQUIA (a onda D afina para só o 403). */
  const RECUSA_HIERARQUIA_HTTP = [403, 500];
  const TUDO = { ver: true, criar: true, editar: true, inativar: true };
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

  it('concorrência (RN-CORE-53 e 54, 0110): dois Administradores rebaixando um ao outro, e rebaixar × inativar, em paralelo: um só grava, o perdedor cai na trava (MXS16) ou na sessão revogada (MXS01), nada pela metade; o Master nunca muda pela tela', async () => {
    const master = await inserir('superadmin');
    for (const modo of ['rebaixar×rebaixar', 'rebaixar×inativar', 'inativar×rebaixar'] as const) {
      const a = await inserir('administrador');
      const bb = await inserir('administrador');
      const [sA, sB] = [await novaSessao(a.id), await novaSessao(bb.id)];
      const masters = await mastersAtivos();
      const opA = modo === 'inativar×rebaixar' ? 'inativar' : 'rebaixar';
      const opB = modo === 'rebaixar×inativar' ? 'inativar' : 'rebaixar';
      const agir = (op: 'rebaixar' | 'inativar', s: string, id: string) =>
        op === 'rebaixar' ? naTela(s, SQL_EDITAR_PERFIL, [id, 'consulta_equipe', randomUUID()]) : naTela(s, SQL_SITUACAO, [id, false, randomUUID()]);
      const [x, y] = await Promise.all([agir(opA, sA, bb.id), agir(opB, sB, a.id)]);
      expect([x, y].filter((e) => e === null), `${modo}: ${x} | ${y}`).toHaveLength(1);
      const venceuA = x === null;
      const opVencedora = venceuA ? opA : opB;
      // o perdedor: rebaixado a Analista, o par usuarios_plataforma × editar/inativar é travado (D3, RN-CORE-54): MXS16;
      // inativado, as sessões dele caíram: MXS01. Nunca grava depois do vencedor.
      expect(venceuA ? y : x, modo).toBe(opVencedora === 'rebaixar' ? 'MXS16' : 'MXS01');
      const estado = Object.fromEntries(
        (await b.admin.query<{ id: string; perfil: string; ativo: boolean }>('SELECT id, perfil, ativo FROM plataforma.superadmin WHERE id = ANY($1::uuid[])', [[a.id, bb.id]])).rows.map((r) => [
          r.id,
          { perfil: r.perfil, ativo: r.ativo },
        ]),
      );
      const [alvoVencedor, outro] = venceuA ? [bb.id, a.id] : [a.id, bb.id];
      expect(estado[alvoVencedor], modo).toEqual(opVencedora === 'rebaixar' ? { perfil: 'consulta_equipe', ativo: true } : { perfil: 'administrador', ativo: false });
      expect(estado[outro], modo).toEqual({ perfil: 'administrador', ativo: true });
      expect(await mastersAtivos(), modo).toBe(masters);
      // a auditoria tem exatamente um evento por mudança gravada
      const ev = await b.admin.query<{ n: string }>("SELECT count(*) AS n FROM plataforma.auditoria WHERE entidade_id = ANY($1::uuid[]) AND acao IN ('plataforma.equipe.editar', 'plataforma.equipe.situacao')", [[a.id, bb.id]]);
      expect(Number(ev.rows[0]!.n), modo).toBe(1);
    }

    // RN-CORE-53: o Master só pelo operador.sh. Um Master, pela tela, não rebaixa nem inativa outro Master (o MXS14 do
    // último administrador deu lugar ao MXS16): nada muda e nada é auditado, pela HTTP e na função da 0110.
    const outroMaster = await inserir('superadmin');
    const tM = await sessao(master.email);
    const sM = await sessaoIdDe(tM);
    const antes = await fotoDaEquipe();
    const audAntes = await totalAuditoria();
    const rebaixarHttp = await p.pedir('PATCH', urlEquipe('editar', outroMaster.id), { token: tM, corpo: { perfil: 'consulta_equipe' } });
    const inativarHttp = await p.pedir('POST', urlEquipe('situacao', outroMaster.id), { token: tM, corpo: { ativo: false } });
    for (const r of [rebaixarHttp, inativarHttp]) {
      expect(RECUSA_HIERARQUIA_HTTP, r.body).toContain(r.statusCode);
      expect(r.body).not.toContain(outroMaster.email);
    }
    expect(await naTela(sM, SQL_EDITAR_PERFIL, [outroMaster.id, 'consulta_equipe', randomUUID()])).toBe('MXS16');
    expect(await naTela(sM, SQL_SITUACAO, [outroMaster.id, false, randomUUID()])).toBe('MXS16');
    expect(await naTela(sM, SQL_SITUACAO, [master.id, false, randomUUID()]), 'nem sobre a própria conta').toBe('MXS16');
    expect(await fotoDaEquipe()).toBe(antes);
    expect(await totalAuditoria()).toBe(audAntes);
    // a sessão do Master segue, com tudo (a lista pela HTTP já traz Administradores, que a API anterior não serializa)
    const lidaMaster = await sessaoDoCookie(tM);
    expect(lidaMaster?.perfil, 'a sessão do Master segue').toBe('superadmin');
    expect(lidaMaster?.permissoes.usuarios_plataforma).toEqual(TUDO);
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
    const corpoOutro = outro.json<{ codigo: string; detalhes?: { codigo?: unknown } }>();
    expect([outro.statusCode, corpoOutro.codigo]).toEqual([409, 'CONFLITO']);
    expect(ehConflitoIdempotencia(outro.statusCode, corpoOutro.detalhes), outro.body).toBe(true);
    expect(outro.body).not.toContain(senha);
    expect(await contas()).toBe(n + 1);
    // e o terceiro envio, depois, também não reexibe
    const depois = await p.pedir('POST', urlEquipe('criar'), { token: tAdm, chave, corpo });
    expect([depois.statusCode, depois.body.includes(senha)]).toEqual([409, false]);
  });

  it('reenvio da chave × e-mail repetido: ambos 409 CONFLITO, separados pelo detalhes.codigo do SDK (jaAtendido × e-mail da equipe em uso)', async () => {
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
    type Corpo409 = { codigo: string; mensagem: string; campos?: Record<string, string>; detalhes?: { codigo?: unknown } };
    const r1 = reenvio.json<Corpo409>();
    const r2 = repetido.json<Corpo409>();
    expect([reenvio.statusCode, r1.codigo, r1.detalhes?.codigo]).toEqual([409, 'CONFLITO', CODIGOS_IDEMPOTENCIA.jaAtendido]);
    expect([repetido.statusCode, r2.codigo, r2.detalhes?.codigo]).toEqual([409, 'CONFLITO', CODIGO_EMAIL_EQUIPE_EM_USO]);
    expect(r2).toMatchObject({ mensagem: MENSAGEM_EMAIL_EQUIPE_EM_USO, campos: { email: MENSAGEM_EMAIL_EQUIPE_EM_USO } });
    // os classificadores que a tela usa separam os dois sem literal
    expect([ehConflitoIdempotencia(reenvio.statusCode, r1.detalhes), ehEmailEquipeEmUso(reenvio.statusCode, r1.detalhes)]).toEqual([true, false]);
    expect([ehConflitoIdempotencia(repetido.statusCode, r2.detalhes), ehEmailEquipeEmUso(repetido.statusCode, r2.detalhes)]).toEqual([false, true]);
    expect(reenvio.body + repetido.body).not.toContain(corpo.email);
  });

  it('BKO (RN-CORE-53 e 54): promover a Master pela tela é recusado (MXS16) e nada cai; promover o Analista a Administrador derruba a sessão do /config aberta pelo BKO e barra a mesma sessão do BKO (403 SEM_ACESSO_CONFIG); novo login no BKO entra como Administrador', async () => {
    const master = await inserir('superadmin');
    const email = 'consulta-bko-promover@exemplo.com';
    await usuarioDoTenant(email);
    const cons = await inserir('consulta_equipe', { email });
    const tM = await sessao(master.email);
    const sM = await sessaoIdDe(tM);
    const refresh = await entrarNoBko(email);
    const aberto = await abrirConfigPeloBko(refresh);
    expect(aberto.statusCode, aberto.body).toBe(200);
    const tPeloBko = cookieConfig(aberto)!;
    expect((await p.pedir('GET', urlEquipe('auditoria'), { token: tPeloBko })).statusCode).toBe(403);

    // RN-CORE-53: Master só pelo operador.sh; pela tela, nem o Master promove a Master. Nada muda, nada cai.
    const antes = await fotoDaEquipe();
    const audAntes = await totalAuditoria();
    const aMaster = await p.pedir('PATCH', urlEquipe('editar', cons.id), { token: tM, corpo: { perfil: 'superadmin' } });
    expect(RECUSA_HIERARQUIA_HTTP, aMaster.body).toContain(aMaster.statusCode);
    expect(await naTela(sM, SQL_EDITAR_PERFIL, [cons.id, 'superadmin', randomUUID()])).toBe('MXS16');
    expect(await fotoDaEquipe()).toBe(antes);
    expect(await totalAuditoria()).toBe(audAntes);
    expect(await sessaoDoCookie(tPeloBko)).toMatchObject({ perfil: 'consulta_equipe' });
    expect((await p.pedir('GET', urlEquipe('listar'), { token: tPeloBko })).statusCode, 'a sessão aberta pelo BKO segue').toBe(200);

    // RN-CORE-54: Analista → Administrador sobe de nível e revoga as sessões do alvo (nova autenticação)
    expect(await naTela(sM, SQL_EDITAR_PERFIL, [cons.id, 'administrador', randomUUID()])).toBeNull();
    expect(await sessaoDoCookie(tPeloBko)).toBeUndefined();
    expect((await p.pedir('GET', urlEquipe('listar'), { token: tPeloBko })).statusCode).toBe(401);
    const deNovo = await abrirConfigPeloBko(refresh);
    expect([deNovo.statusCode, deNovo.json<{ codigo: string }>().codigo]).toEqual([403, CODIGO_SEM_ACESSO_CONFIG]);
    expect(cookieConfig(deNovo)).toBeUndefined();

    const novo = await abrirConfigPeloBko(await entrarNoBko(email));
    expect(novo.statusCode, novo.body).toBe(200);
    const lida = await sessaoDoCookie(cookieConfig(novo)!);
    expect(lida?.perfil).toBe('administrador');
    expect(lida?.permissoes.auditoria).toEqual(TUDO);
    expect(lida?.permissoes.usuarios_plataforma).toEqual(TUDO);
  });

  it('BKO (RN-CORE-54): inativar derruba a sessão do /config aberta pelo BKO; a mesma sessão do BKO continua barrada depois de reativar; reduzir o Administrador a Analista não exige novo login', async () => {
    const master = await inserir('superadmin');
    const email = 'admin-bko-inativar@exemplo.com';
    await usuarioDoTenant(email);
    const alvo = await inserir('administrador', { email });
    const tM = await sessao(master.email);
    const sM = await sessaoIdDe(tM);
    const refresh = await entrarNoBko(email);
    const aberto = await abrirConfigPeloBko(refresh);
    expect(aberto.statusCode, aberto.body).toBe(200);
    const tPeloBko = cookieConfig(aberto)!;
    const comoAdm = await sessaoDoCookie(tPeloBko);
    expect(comoAdm?.perfil).toBe('administrador');
    expect(comoAdm?.permissoes.usuarios_plataforma).toEqual(TUDO);

    // reduzir: a sessão segue, o perfil novo vale na próxima chamada (a trava do Analista, D3), e a mesma sessão do BKO
    // ainda reabre
    expect(await naTela(sM, SQL_EDITAR_PERFIL, [alvo.id, 'consulta_equipe', randomUUID()])).toBeNull();
    const comoAna = await sessaoDoCookie(tPeloBko);
    expect(comoAna?.perfil).toBe('consulta_equipe');
    expect(comoAna?.permissoes.usuarios_plataforma).toEqual({ ver: true, criar: false, editar: false, inativar: false });
    expect((await p.pedir('GET', urlEquipe('listar'), { token: tPeloBko })).statusCode).toBe(200);
    expect((await p.pedir('POST', urlEquipe('situacao', master.id), { token: tPeloBko, corpo: { ativo: false } })).statusCode).toBe(403);
    const reaberto = await abrirConfigPeloBko(refresh);
    expect(reaberto.statusCode, reaberto.body).toBe(200);
    const tReaberto = cookieConfig(reaberto)!;

    expect((await p.pedir('POST', urlEquipe('situacao', alvo.id), { token: tM, corpo: { ativo: false } })).statusCode).toBe(200);
    expect((await p.pedir('GET', urlEquipe('listar'), { token: tReaberto })).statusCode).toBe(401);
    expect((await abrirConfigPeloBko(refresh)).statusCode).toBe(403);
    expect((await p.pedir('POST', urlEquipe('situacao', alvo.id), { token: tM, corpo: { ativo: true } })).statusCode).toBe(200);
    const aindaBarrado = await abrirConfigPeloBko(refresh);
    expect([aindaBarrado.statusCode, aindaBarrado.json<{ codigo: string }>().codigo]).toEqual([403, CODIGO_SEM_ACESSO_CONFIG]);
    expect((await abrirConfigPeloBko(await entrarNoBko(email))).statusCode).toBe(200);
    expect(await mastersAtivos()).toBeGreaterThanOrEqual(1);
  });

  it('LGPD (roda por último; RN-CORE-56 e 57): nenhum nome, e-mail, senha ou hash em log (nível debug), na auditoria da equipe (a lista que a rota serve) nem em plataforma.auditoria, com a troca de e-mail e a temporária da 0110 na trilha', async () => {
    const master = await inserir('superadmin');
    const sM = await sessaoIdDe(await sessao(master.email));
    // a trilha da 0110 sobre um Administrador: troca de e-mail (só os HMAC na auditoria) e senha temporária (só a validade)
    const alvo = await inserir('administrador');
    const emailNovo = 'trocado-lgpd-int@exemplo.com';
    const temporaria = 'Temporaria-Ficticia-Lgpd-7Q';
    pessoais.add(emailNovo).add(temporaria);
    const hashTemporaria = await gerarHashSenha(temporaria, ARGON2_RAPIDO);
    expect(
      await naTela(sM, 'SELECT plataforma.equipe_editar($1::uuid, NULL, NULL, $2, $3, $4, $5, $6)', [alvo.id, emailNovo, alvo.email, '0a'.repeat(16), '1b'.repeat(16), randomUUID()]),
    ).toBeNull();
    expect(await naTela(sM, 'SELECT plataforma.equipe_enviar_senha_temporaria($1::uuid, $2, $3)', [alvo.id, hashTemporaria, randomUUID()])).toBeNull();

    // a lista que a rota de auditoria serve (equipe_auditoria da 0110, no papel da API, com a sessão do Master)
    const eventos = (await comoPapel(b, PAPEL_CONFIG, { sessao: sM }, (c) => c.query('SELECT * FROM plataforma.equipe_auditoria(100)'))).rows as { acao: string }[];
    expect(eventos.length).toBeGreaterThan(5);
    expect([...new Set(eventos.map((e) => e.acao))].sort()).toEqual([
      'plataforma.equipe.criar',
      'plataforma.equipe.editar',
      'plataforma.equipe.enviar_senha_temporaria',
      'plataforma.equipe.situacao',
      'plataforma.equipe.trocar_email',
    ]);
    const linhas = (await b.admin.query<{ l: string }>("SELECT to_jsonb(a)::text AS l FROM plataforma.auditoria a WHERE acao LIKE 'plataforma.equipe.%'")).rows.map((r) => r.l);
    expect(linhas.length).toBeGreaterThan(5);
    const auditorias = { resposta_auditoria: JSON.stringify(eventos), tabela_auditoria: linhas.join('\n') };
    const tudo = { log: logs.join('\n'), ...auditorias };
    expect(pessoais.size).toBeGreaterThan(10);
    for (const [onde, texto] of Object.entries(tudo)) {
      for (const proibido of pessoais) expect(texto.includes(proibido), `${onde} contém dado pessoal ou senha`).toBe(false);
      expect(PARECE_HASH.test(texto), `${onde} contém hash`).toBe(false);
      expect(texto.includes(hashTemporaria), `${onde} contém o hash da temporária`).toBe(false);
      expect(texto.includes(SENHA_SA), `${onde} contém a senha`).toBe(false);
    }
    // na auditoria, nenhum e-mail de ninguém (nem de conta fora desta suíte)
    for (const [onde, texto] of Object.entries(auditorias)) expect(texto.includes('@'), `${onde} contém e-mail`).toBe(false);
  });
});
