/**
 * T-0140-B (testes): gestão do acesso da equipe Macuxi ERP pelo menu Acesso do `/config`, na API de produção
 * (`appPgDeTeste`, `modulos: 'producao'`, plugins de `pluginsPlataforma` + os da equipe e dos perfis) sobre o PostgreSQL
 * efêmero migrado até a 0110. Complementa `apps/api/src/equipe-gestao*.test.ts` e `db/testes/equipe-gestao-0093.db.test.ts`
 * sem repeti-los:
 * - matriz pelo CONTRATO do SDK (`CAMINHOS_EQUIPE_PLATAFORMA`, todas as chaves e métodos) para Master, Analista, JWT real
 *   de tenant, cookie de refresh do tenant e sem sessão; e o Analista em TODA rota de plataforma montada (Empresas,
 *   Integrações, Cargas, Usuários, Equipe e Perfis): o esperado de cada rota sai de `permiteRotaPlataforma` com a
 *   `MATRIZ_PADRAO_PLATAFORMA` (§2 da emenda §1-C da ADR 0012, RN-CORE-55), nunca de uma lista escrita aqui; fora da
 *   matriz é 403 `PERFIL_SEM_PERMISSAO` e nada muda;
 * - o web usa os caminhos do SDK (`CAMINHOS_EQUIPE_PLATAFORMA` em `apps/web/src/lib/config/api.ts`, W1): coberto, chave a
 *   chave e em todo método, por `tests/integracao/rotas/contrato-caminhos.db.test.ts`;
 * - isolamento: o cookie do Analista não abre rota de módulo (`/v1/<modulo>`) e a lista não traz dado de tenant;
 * - concorrência (RN-CORE-53 e 54), pela rota: dois Administradores rebaixando um ao outro, e rebaixar × inativar, em
 *   paralelo, gravam um só, nada pela metade; o Master nunca muda pela tela (403 `HIERARQUIA`, e a função da 0110 revalida
 *   com o MXS16); a mesma Idempotency-Key em paralelo cria uma conta só e manda UM e-mail de boas-vindas;
 * - revogação pela entrada do BKO (`POST /v1/auth/config`) ao promover a Administrador e ao inativar; promover a Master
 *   saiu da tela (o contrato recusa; RN-CORE-53) e não derruba nada;
 * - RN-CORE-58: nenhuma resposta da API, em toda a suíte, devolve senha de ninguém (as temporárias só no e-mail);
 * - LGPD: nenhum nome, e-mail, senha ou hash em log (nível debug), na auditoria da equipe (pela rota) nem em
 *   `plataforma.auditoria`, com a troca de e-mail e a senha temporária pela rota (RN-CORE-56 e 57); auditoria sem "@";
 * - reenvio da Idempotency-Key × e-mail repetido: os dois são 409 `CONFLITO`, separados pelo `detalhes.codigo` do SDK
 *   (`CODIGOS_IDEMPOTENCIA.jaAtendido` × `CODIGO_EMAIL_EQUIPE_EM_USO`, com `ehConflitoIdempotencia`/`ehEmailEquipeEmUso`).
 * Dados fictícios (exemplo.com). Sem Postgres pula; com MACUXI_PG_EXIGIR=1 falha.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  AuditoriaEquipe,
  CAMINHO_ENTRAR_PELO_BKO,
  CAMINHOS_EQUIPE_PLATAFORMA,
  CAMINHOS_INTEGRACAO_FDV_PLATAFORMA,
  CODIGO_EMAIL_EQUIPE_EM_USO,
  CODIGO_HIERARQUIA,
  CODIGO_SEM_ACESSO_CONFIG,
  CODIGOS_IDEMPOTENCIA,
  COOKIE_CONFIG,
  CriarUsuarioEquipeEnviada,
  EditarUsuarioEquipeEntrada,
  ehConflitoIdempotencia,
  ehEmailEquipeEmUso,
  EmailEnviadoResposta,
  EquipeMacuxi,
  EuPlataforma,
  MATRIZ_PADRAO_PLATAFORMA,
  MENSAGEM_EMAIL_EQUIPE_EM_USO,
  permiteRotaPlataforma,
  PREFIXO_PLATAFORMA,
  senhaTemporariaNoFormato,
  type AcaoPlataforma,
  type MetodoHttp,
  type PluginModulo,
} from '../../../packages/platform-sdk/src/index';
import { criarBancoEfemero, criarTenant, PG_DISPONIVEL, type BancoEfemero } from '../../../packages/platform-sdk/src/pg-testes';
import { RepositorioCoreSql } from '../../../modules/core/api/index';
import { appPgDeTeste, ARGON2_RAPIDO, destinoDeLogs, EnvioEmailMemoria, inserirAdministradorDeTeste, SENHA_DE_TESTE } from '../../../apps/api/src/apoio-teste';
import { COOKIE_REFRESH } from '../../../apps/api/src/app';
import { gerarHashSenha } from '../../../apps/api/src/auth/senha';
import { pluginsPlataforma } from '../../../apps/api/src/modulos';
import { pluginEquipePlataforma } from '../../../apps/api/src/plataforma/equipe';
import { pluginPerfisPlataforma } from '../../../apps/api/src/plataforma/perfis';
import { atalhosPortal, comoPapel, CSRF, novoIp, PAPEL_CONFIG, SENHA_SA, sha256, type AppPortal, type MetodoPortal, type RespostaPortal } from '../../apoio/portal-pg';

type Chave = keyof typeof CAMINHOS_EQUIPE_PLATAFORMA;
/** O método de cada chave do contrato (o SDK documenta o método no comentário). `Record` exaustivo: chave nova no SDK
 *  não compila sem entrar aqui, e a matriz a cobre sozinha. */
const METODO: Readonly<Record<Chave, MetodoPortal>> = { listar: 'GET', criar: 'POST', editar: 'PATCH', senhaTemporaria: 'POST', situacao: 'POST', auditoria: 'GET' };
const CHAVES = Object.keys(METODO) as Chave[];
const ESCRITAS = new Set<MetodoPortal>(['POST', 'PUT', 'PATCH', 'DELETE']);
const urlEquipe = (k: Chave, id: string = randomUUID()) => `${PREFIXO_PLATAFORMA}${CAMINHOS_EQUIPE_PLATAFORMA[k].replace(':id', id)}`;
const urlDe = (prefixo: string, caminho: string) => `${prefixo}${caminho.replace(/:[A-Za-z_]+/g, () => randomUUID())}`;
const URL_EU = `${PREFIXO_PLATAFORMA}/auth/eu`;
const PARECE_HASH = /\$argon2/;
/** A temporária no texto do e-mail (boas-vindas e "Enviar senha temporária"). */
const senhaDoEmail = (texto: string) => /Senha temporária: (\S+)/.exec(texto)?.[1] ?? '';
/** Chaves de JSON que seriam senha ou hash (RN-CORE-58); `deve_trocar_senha` e afins não casam. */
const CHAVE_DE_SENHA = /^(senha|senha_.*|.*_senha_provisoria|temporaria|.*_hash)$/;
/** A ação de cada rota, como o servidor a monta (o esperado do perfil sai do SDK, `permiteRotaPlataforma`). */
type RotaMontada = { metodo: MetodoPortal; caminho: string; acao: AcaoPlataforma };
const rotasDe = (plugins: readonly { rotas: readonly { metodo: string; caminho: string; acao: AcaoPlataforma }[] }[]): RotaMontada[] =>
  plugins.flatMap((pl) => pl.rotas.map((r) => ({ metodo: r.metodo as MetodoPortal, caminho: r.caminho, acao: r.acao })));
const ROTAS_EQUIPE = rotasDe([pluginEquipePlataforma()]);
/** A lista da equipe é montada pela apps/api fora do plugin (como o /auth/eu), com a ação `plataforma.equipe.ver` do SDK. */
const ACAO_LISTAR_EQUIPE: AcaoPlataforma = 'plataforma.equipe.ver';
const acaoDaChave = (k: Chave): AcaoPlataforma => {
  if (k === 'listar') return ACAO_LISTAR_EQUIPE;
  const r = ROTAS_EQUIPE.find((x) => x.metodo === METODO[k] && x.caminho === CAMINHOS_EQUIPE_PLATAFORMA[k]);
  if (!r) throw new Error(`rota da equipe não montada: ${METODO[k]} ${CAMINHOS_EQUIPE_PLATAFORMA[k]}`);
  return r.acao;
};
/** O Analista pode a rota no padrão do §2 (RN-CORE-55)? */
const analistaPode = (r: { acao: AcaoPlataforma; metodo: MetodoPortal }) =>
  permiteRotaPlataforma('consulta_equipe', { acao: r.acao, metodo: r.metodo as MetodoHttp }, MATRIZ_PADRAO_PLATAFORMA.consulta_equipe);
const TUDO = { ver: true, criar: true, editar: true, inativar: true };

describe.skipIf(!PG_DISPONIVEL)('T-0140-B e T-0165: acesso da equipe no /config, integrado (API de produção + PostgreSQL 0110)', () => {
  let b: BancoEfemero;
  let app: AppPortal;
  let modulos: readonly PluginModulo[];
  let p: ReturnType<typeof atalhosPortal>;
  let tenant = '';
  let jwtTenant = '';
  let refreshTenant = '';
  const logs: string[] = [];
  /** Corpo de TODA resposta da API nesta suíte (RN-CORE-58: nenhuma devolve senha de terceiro). */
  const respostas: { rota: string; corpo: string }[] = [];
  /** A porta de e-mail em memória: as temporárias (boas-vindas e "Enviar senha temporária") só saem por ela. */
  const envio = new EnvioEmailMemoria();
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
  /** Id da sessão do cookie do /config (o que a API põe em `macuxierp.sessao_superadmin`), para a revalidação da 0110. */
  const sessaoIdDe = async (token: string) =>
    (await b.admin.query<{ id: string }>('SELECT id FROM plataforma.sessao_superadmin WHERE token_hash = $1', [sha256(token)])).rows[0]!.id;
  /** Função da 0110 no papel da API, com a sessão, confirmada; devolve o SQLSTATE da recusa ou null (o banco revalida). */
  const naFuncao = (sessaoId: string, sql: string, params: unknown[]): Promise<string | null> =>
    comoPapel(b, PAPEL_CONFIG, { sessao: sessaoId, confirmar: true }, (c) => c.query(sql, params)).then(
      () => null,
      (e: { code?: string }) => e.code ?? String(e),
    );
  const SQL_EDITAR_PERFIL = 'SELECT plataforma.equipe_editar($1::uuid, NULL, $2, $3)';
  const SQL_SITUACAO = 'SELECT plataforma.equipe_situacao($1::uuid, $2, $3)';
  /** `GET /auth/eu` do cookie: o perfil e a matriz vigentes (RN-CORE-55); undefined se a sessão caiu (401). */
  const eu = async (token: string): Promise<EuPlataforma | undefined> => {
    const r = await p.pedir('GET', URL_EU, { token });
    if (r.statusCode === 401) return undefined;
    expect(r.statusCode, r.body).toBe(200);
    return EuPlataforma.parse(r.json());
  };
  const codigoDe = (r: RespostaPortal) => [r.statusCode, r.json<{ codigo?: string }>().codigo];
  /** RN-CORE-53 e 54: a trava fixa da hierarquia pela HTTP é sempre 403 `HIERARQUIA`, sem e-mail no corpo. */
  const esperarHierarquia = (r: RespostaPortal, quem: string, email: string) => {
    expect(codigoDe(r), `${quem}: ${r.body}`).toEqual([403, CODIGO_HIERARQUIA]);
    expect(r.body, quem).not.toContain(email);
  };
  const contas = async () => Number((await b.admin.query<{ n: string }>('SELECT count(*) AS n FROM plataforma.superadmin')).rows[0]!.n);
  const fotoDaEquipe = async () => JSON.stringify((await b.admin.query('SELECT id, perfil, ativo, nome FROM plataforma.superadmin ORDER BY id')).rows);
  /** Deixa só os Master pedidos ativos (o "último" fica real no teste). */
  const isolarAdmins = (manter: string[]) => b.admin.query("UPDATE plataforma.superadmin SET ativo = false WHERE perfil = 'superadmin' AND NOT (id = ANY($1::uuid[]))", [manter]);
  /** Os e-mails que já saíram para o endereço (depois do COMMIT e da resposta), com a temporária guardada como pessoal. */
  const emailsPara = async (para: string) => {
    await envio.esperar();
    const ms = envio.enviados.filter((m) => m.para === para);
    for (const m of ms) {
      const t = senhaDoEmail(m.texto);
      if (t) pessoais.add(t);
    }
    return ms;
  };
  /** A auditoria da equipe pela rota (GET /equipe/auditoria), no contrato do SDK. */
  const auditoriaPelaRota = async (token: string) => {
    const r = await p.pedir('GET', urlEquipe('auditoria'), { token });
    expect(r.statusCode, r.body).toBe(200);
    return { corpo: r.body, eventos: AuditoriaEquipe.parse(r.json()).eventos };
  };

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
    // a chave dá o HMAC da troca de e-mail (RN-CORE-56); a porta de e-mail recebe as temporárias (RN-CORE-58)
    ({ app, modulos } = await appPgDeTeste({
      b,
      modulos: 'producao',
      chaveIntegracao: randomBytes(32),
      esqueci: { envio, repoCore: new RepositorioCoreSql() },
      logger: { level: 'debug', stream: destinoDeLogs(logs) },
    }));
    // toda resposta passa por aqui (o `inject` do Fastify, só a forma com opções, que é a única que a suíte usa)
    const injetar = app.inject.bind(app) as unknown as (o: { method?: string; url?: unknown }) => Promise<RespostaPortal>;
    app.inject = (async (o: { method?: string; url?: unknown }) => {
      const r = await injetar(o);
      respostas.push({ rota: `${o.method ?? 'GET'} ${String(o.url)}`, corpo: r.body });
      return r;
    }) as unknown as typeof app.inject;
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

  it('matriz pelo contrato do SDK: Master tudo; Analista pelo padrão do §2 (vê a lista e a auditoria, nunca escreve na equipe); JWT de tenant, refresh do tenant e sem sessão são 401; nada muda fora do Master', async () => {
    const adm = await inserir('superadmin');
    const cons = await inserir('consulta_equipe');
    const alvo = await inserir('consulta_equipe');
    const tAdm = await sessao(adm.email);
    const tCons = await sessao(cons.email);
    const esperadoAdm: Record<Chave, number> = { listar: 200, criar: 201, editar: 200, senhaTemporaria: 200, situacao: 200, auditoria: 200 };
    // a matriz que a API lê do banco para o Analista é o padrão do SDK (a semente da 0110)
    expect((await eu(tCons))?.matriz).toEqual(MATRIZ_PADRAO_PLATAFORMA.consulta_equipe);
    // o piso: no padrão, o Analista lê (lista e auditoria) e nunca escreve na equipe (D3)
    const podeAnalista = Object.fromEntries(CHAVES.map((k) => [k, analistaPode({ acao: acaoDaChave(k), metodo: METODO[k] })]));
    expect(podeAnalista).toEqual({ listar: true, criar: false, editar: false, senhaTemporaria: false, situacao: false, auditoria: true });

    const antes = await fotoDaEquipe();
    const contasAntes = await contas();
    for (const k of CHAVES) {
      const c = await pedir(k, { token: tCons, id: alvo.id });
      if (podeAnalista[k]) expect(c.statusCode, `analista ${k}: ${c.body}`).toBe(200);
      else expect(codigoDe(c), `analista ${k}`).toEqual([403, 'PERFIL_SEM_PERMISSAO']);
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
    expect(await emailsPara(alvo.email), 'nenhuma temporária saiu pela recusa').toHaveLength(0);

    for (const k of CHAVES) {
      const r = await pedir(k, { token: tAdm, id: alvo.id });
      expect(r.statusCode, `master ${METODO[k]} ${k}: ${r.body}`).toBe(esperadoAdm[k]);
      if (ESCRITAS.has(METODO[k]) || k === 'auditoria') expect(r.headers['cache-control'], k).toBe('no-store');
      if (k === 'criar') expect(CriarUsuarioEquipeEnviada.strict().parse(r.json()).email_enviado).toBe(true);
      if (k === 'senhaTemporaria') expect(EmailEnviadoResposta.strict().parse(r.json())).toEqual({ email_enviado: true });
    }
    expect(await contas()).toBe(contasAntes + 1);
    // RN-CORE-57: a temporária foi ao titular, só por e-mail
    const [temporaria, ...resto] = await emailsPara(alvo.email);
    expect(resto).toHaveLength(0);
    expect(senhaTemporariaNoFormato(senhaDoEmail(temporaria!.texto))).toBe(true);
  });

  it('o Analista em TODA rota de plataforma montada (Empresas, Integrações, Cargas, Usuários, Equipe e Perfis): fora do padrão do §2 é 403 PERFIL_SEM_PERMISSAO antes do corpo; dentro, nunca 403 nem 5xx; o envio autorizado preserva a senha e as sessões', async () => {
    const cons = await inserir('consulta_equipe');
    const tCons = await sessao(cons.email);
    const rotas = rotasDe([...pluginsPlataforma(modulos), pluginEquipePlataforma(), pluginPerfisPlataforma()]).map((r) => ({ ...r, url: urlDe(PREFIXO_PLATAFORMA, r.caminho) }));
    // o piso: Empresas, Integrações e Perfis estão na lista (não é uma lista vazia passando calada)
    expect(rotas.some((r) => r.url.endsWith('/empresas') && r.metodo === 'GET')).toBe(true);
    expect(rotas.filter((r) => r.url.includes('/integracao-fdv')).length).toBeGreaterThanOrEqual(Object.keys(CAMINHOS_INTEGRACAO_FDV_PLATAFORMA).length - 1);
    expect(rotas.filter((r) => r.caminho === '/perfis')).toHaveLength(2);
    const [podem, negadas] = [rotas.filter(analistaPode), rotas.filter((r) => !analistaPode(r))];
    // RN-CORE-55, padrão do §2: o Analista VÊ Empresas, Integração, Notificações e Auditoria; Perfis é só do Master
    for (const acao of ['plataforma.empresa.ver', 'plataforma.equipe.auditoria', 'plataforma.notificacao.ver'] as const) {
      expect(podem.some((r) => r.acao === acao && r.metodo === 'GET'), acao).toBe(true);
    }
    expect(podem.some((r) => r.url.includes('/integracao-fdv') && r.metodo === 'GET')).toBe(true);
    expect(negadas.filter((r) => r.caminho === '/perfis')).toHaveLength(2);
    expect(negadas.length).toBeGreaterThan(10);

    const audMarco = new Date((await b.admin.query<{ t: Date }>('SELECT clock_timestamp() AS t')).rows[0]!.t);
    const acessoDoAdmin = async () => (await b.admin.query(
      `SELECT u.senha_hash, u.deve_trocar_senha, s.id, s.revogada_em FROM plataforma.usuario u
       JOIN plataforma.sessao s ON s.usuario_id = u.id AND s.tenant_id = u.tenant_id
       WHERE u.tenant_id = $1 AND u.email = $2 ORDER BY s.id`, [tenant, 'adm-tenant-equipe-int@exemplo.com'],
    )).rows;
    const acessoAntes = await acessoDoAdmin();
    expect(acessoAntes.length).toBeGreaterThan(0);
    const tenantAntes = JSON.stringify((await b.admin.query('SELECT situacao, nome FROM plataforma.tenant WHERE id = $1', [tenant])).rows);
    const equipeAntes = await fotoDaEquipe();
    const pedirRota = (r: (typeof rotas)[number]) =>
      p.pedir(r.metodo, r.url.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/, tenant), {
        token: tCons,
        chave: randomUUID(),
        ...(ESCRITAS.has(r.metodo) ? { corpo: {} } : {}),
      });
    for (const r of negadas) {
      const resp = await pedirRota(r);
      expect(codigoDe(resp), `${r.metodo} ${r.url}`).toEqual([403, 'PERFIL_SEM_PERMISSAO']);
    }
    const recusadasNaMatriz: string[] = [];
    for (const r of podem) {
      const resp = await pedirRota(r);
      if (r.acao === 'plataforma.admin.redefinir_senha') {
        expect(resp.statusCode).toBe(200);
        expect(resp.json()).toEqual({ email_enviado: true });
      }
      if (codigoDe(resp)[0] === 403) recusadasNaMatriz.push(`${r.metodo} ${r.caminho} ${resp.json<{ codigo?: string }>().codigo}`);
      expect(resp.statusCode, `${r.metodo} ${r.url}: ${resp.body.slice(0, 200)}`).toBeLessThan(500);
    }
    expect(recusadasNaMatriz).toEqual([]);
    expect((await pedirRota(rotas.find((r) => r.url.endsWith('/empresas') && r.metodo === 'GET')!)).statusCode).toBe(200);
    // O envio permitido audita a leitura do destino e a temporária. A consulta explícita ao e-mail também é auditada.
    const novas = (await b.admin.query<{ acao: string }>('SELECT acao FROM plataforma.auditoria WHERE created_at > $1 ORDER BY acao', [audMarco])).rows.map((r) => r.acao);
    expect(novas).toEqual(['plataforma.admin.revelar_email', 'plataforma.usuario.enviar_senha_temporaria', 'plataforma.usuario.revelar_email']);
    expect(await acessoDoAdmin()).toEqual(acessoAntes);
    expect(JSON.stringify((await b.admin.query('SELECT situacao, nome FROM plataforma.tenant WHERE id = $1', [tenant])).rows)).toBe(tenantAntes);
    expect(await fotoDaEquipe()).toBe(equipeAntes);
  });

  it('isolamento: o cookie do Analista não abre rota de módulo do tenant (401) e a lista da equipe não traz dado de tenant', async () => {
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

  it('concorrência pela rota (RN-CORE-53 e 54): dois Administradores rebaixando um ao outro, e rebaixar × inativar, em paralelo: um só grava, o perdedor é recusado (rebaixado: 403; inativado: 401), nada pela metade; o Master nunca muda pela tela (403 HIERARQUIA)', async () => {
    const master = await inserir('superadmin');
    const tM = await sessao(master.email);
    for (const modo of ['rebaixar×rebaixar', 'rebaixar×inativar', 'inativar×rebaixar'] as const) {
      const a = await inserir('administrador');
      const bb = await inserir('administrador');
      const [tA, tB] = [await sessao(a.email), await sessao(bb.email)];
      const masters = await mastersAtivos();
      const opA = modo === 'inativar×rebaixar' ? 'inativar' : 'rebaixar';
      const opB = modo === 'rebaixar×inativar' ? 'inativar' : 'rebaixar';
      const agir = (op: 'rebaixar' | 'inativar', token: string, id: string) =>
        op === 'rebaixar'
          ? p.pedir('PATCH', urlEquipe('editar', id), { token, corpo: { perfil: 'consulta_equipe' } })
          : p.pedir('POST', urlEquipe('situacao', id), { token, corpo: { ativo: false } });
      const [x, y] = await Promise.all([agir(opA, tA, bb.id), agir(opB, tB, a.id)]);
      expect([x, y].filter((r) => r.statusCode === 200), `${modo}: ${x.statusCode} ${x.body} | ${y.statusCode} ${y.body}`).toHaveLength(1);
      const venceuA = x.statusCode === 200;
      const opVencedora = venceuA ? opA : opB;
      const perdedor = venceuA ? y : x;
      // o perdedor: rebaixado a Analista, a matriz e a trava D3 recusam (403 PERFIL_SEM_PERMISSAO, ou 403 HIERARQUIA se a
      // função da 0110 o pegou depois da checagem da rota); inativado, as sessões dele caíram (401). Nunca grava depois.
      if (opVencedora === 'rebaixar') {
        expect(perdedor.statusCode, `${modo}: ${perdedor.body}`).toBe(403);
        expect(['PERFIL_SEM_PERMISSAO', CODIGO_HIERARQUIA], modo).toContain(perdedor.json<{ codigo: string }>().codigo);
      } else expect(perdedor.statusCode, `${modo}: ${perdedor.body}`).toBe(401);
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
      // a auditoria (pela rota) tem exatamente um evento por mudança gravada
      const { eventos } = await auditoriaPelaRota(tM);
      const doPar = eventos.filter((e) => (e.alvo_id === a.id || e.alvo_id === bb.id) && ['plataforma.equipe.editar', 'plataforma.equipe.situacao'].includes(e.acao));
      expect(doPar, modo).toHaveLength(1);
      expect(doPar[0]!.ator_id, modo).toBe(venceuA ? a.id : bb.id);
    }

    // RN-CORE-53: o Master só pelo operador.sh. Um Master, pela tela, não rebaixa, não inativa nem manda temporária a
    // outro Master, nem inativa a si mesmo: 403 HIERARQUIA, nada muda e nada é auditado; a função da 0110 revalida (MXS16).
    const outroMaster = await inserir('superadmin');
    const sM = await sessaoIdDe(tM);
    const antes = await fotoDaEquipe();
    const audAntes = await totalAuditoria();
    esperarHierarquia(await p.pedir('PATCH', urlEquipe('editar', outroMaster.id), { token: tM, corpo: { perfil: 'consulta_equipe' } }), 'rebaixar outro Master', outroMaster.email);
    esperarHierarquia(await p.pedir('POST', urlEquipe('situacao', outroMaster.id), { token: tM, corpo: { ativo: false } }), 'inativar outro Master', outroMaster.email);
    esperarHierarquia(await p.pedir('POST', urlEquipe('senhaTemporaria', outroMaster.id), { token: tM }), 'temporária a outro Master', outroMaster.email);
    esperarHierarquia(await p.pedir('POST', urlEquipe('situacao', master.id), { token: tM, corpo: { ativo: false } }), 'inativar a própria conta', master.email);
    expect(await naFuncao(sM, SQL_EDITAR_PERFIL, [outroMaster.id, 'consulta_equipe', randomUUID()])).toBe('MXS16');
    expect(await naFuncao(sM, SQL_SITUACAO, [outroMaster.id, false, randomUUID()])).toBe('MXS16');
    expect(await naFuncao(sM, SQL_SITUACAO, [master.id, false, randomUUID()]), 'nem sobre a própria conta').toBe('MXS16');
    expect(await fotoDaEquipe()).toBe(antes);
    expect(await totalAuditoria()).toBe(audAntes);
    expect(await emailsPara(outroMaster.email)).toHaveLength(0);
    // a sessão do Master segue, com tudo, e a lista traz os perfis
    const lidaMaster = await eu(tM);
    expect(lidaMaster?.superadmin.perfil, 'a sessão do Master segue').toBe('superadmin');
    expect(lidaMaster?.matriz?.usuarios_plataforma).toEqual(TUDO);
    const lista = EquipeMacuxi.parse((await p.pedir('GET', urlEquipe('listar'), { token: tM })).json());
    expect(lista.usuarios.find((u) => u.id === outroMaster.id)?.perfil).toBe('superadmin');
  });

  it('idempotência em paralelo: a mesma Idempotency-Key duas vezes ao mesmo tempo cria UMA conta e manda UM e-mail de boas-vindas; nenhuma resposta traz senha; o perdedor é 409', async () => {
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
    expect(CriarUsuarioEquipeEnviada.strict().parse(ok[0]!.json()).email_enviado).toBe(true);
    const outro = rs.find((r) => r !== ok[0])!;
    const corpoOutro = outro.json<{ codigo: string; detalhes?: { codigo?: unknown } }>();
    expect([outro.statusCode, corpoOutro.codigo]).toEqual([409, 'CONFLITO']);
    expect(ehConflitoIdempotencia(outro.statusCode, corpoOutro.detalhes), outro.body).toBe(true);
    expect(await contas()).toBe(n + 1);
    // e o terceiro envio, depois, também não cria nem manda outro e-mail
    const depois = await p.pedir('POST', urlEquipe('criar'), { token: tAdm, chave, corpo });
    expect(depois.statusCode).toBe(409);
    const boasVindas = await emailsPara(corpo.email);
    expect(boasVindas).toHaveLength(1);
    const senha = senhaDoEmail(boasVindas[0]!.texto);
    expect(senhaTemporariaNoFormato(senha)).toBe(true);
    for (const r of [...rs, depois]) expect(r.body).not.toContain(senha);
  });

  it('reenvio da chave × e-mail repetido: ambos 409 CONFLITO, separados pelo detalhes.codigo do SDK (jaAtendido × e-mail da equipe em uso)', async () => {
    const adm = await inserir('superadmin');
    const tAdm = await sessao(adm.email);
    const corpo = { nome: 'Conta Reenvio Ficticia', email: 'reenvio@exemplo.com', perfil: 'consulta_equipe' };
    pessoais.add(corpo.email).add(corpo.nome);
    const chave = randomUUID();
    const primeiro = await p.pedir('POST', urlEquipe('criar'), { token: tAdm, chave, corpo });
    expect(primeiro.statusCode, primeiro.body).toBe(201);
    CriarUsuarioEquipeEnviada.strict().parse(primeiro.json());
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
    // um e-mail só: nem o reenvio nem o repetido mandam outro
    expect(await emailsPara(corpo.email)).toHaveLength(1);
  });

  it('BKO (RN-CORE-53 e 54): promover a Master saiu da tela (o contrato recusa e nada cai); promover o Analista a Administrador pela rota derruba a sessão do /config aberta pelo BKO e barra a mesma sessão do BKO (403 SEM_ACESSO_CONFIG); novo login no BKO entra como Administrador', async () => {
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
    // a sessão aberta pelo BKO é a do Analista: vê a auditoria (padrão do §2) e não escreve na equipe
    expect((await p.pedir('GET', urlEquipe('auditoria'), { token: tPeloBko })).statusCode).toBe(200);
    expect(codigoDe(await p.pedir('POST', urlEquipe('situacao', master.id), { token: tPeloBko, corpo: { ativo: false } }))).toEqual([403, 'PERFIL_SEM_PERMISSAO']);

    // RN-CORE-53: Master só pelo operador.sh; o perfil Master nem existe no contrato da tela. Nada muda, nada cai, e a
    // função da 0110 também recusa (MXS16).
    expect(EditarUsuarioEquipeEntrada.safeParse({ perfil: 'superadmin' }).success).toBe(false);
    const antes = await fotoDaEquipe();
    const audAntes = await totalAuditoria();
    const aMaster = await p.pedir('PATCH', urlEquipe('editar', cons.id), { token: tM, corpo: { perfil: 'superadmin' } });
    expect(codigoDe(aMaster), aMaster.body).toEqual([400, 'VALIDACAO']);
    expect(await naFuncao(sM, SQL_EDITAR_PERFIL, [cons.id, 'superadmin', randomUUID()])).toBe('MXS16');
    expect(await fotoDaEquipe()).toBe(antes);
    expect(await totalAuditoria()).toBe(audAntes);
    expect((await eu(tPeloBko))?.superadmin.perfil).toBe('consulta_equipe');
    expect((await p.pedir('GET', urlEquipe('listar'), { token: tPeloBko })).statusCode, 'a sessão aberta pelo BKO segue').toBe(200);

    // RN-CORE-54: Analista → Administrador sobe de nível e revoga as sessões do alvo (nova autenticação)
    const promover = await p.pedir('PATCH', urlEquipe('editar', cons.id), { token: tM, corpo: { perfil: 'administrador' } });
    expect(promover.statusCode, promover.body).toBe(200);
    expect(await eu(tPeloBko)).toBeUndefined();
    expect((await p.pedir('GET', urlEquipe('listar'), { token: tPeloBko })).statusCode).toBe(401);
    const deNovo = await abrirConfigPeloBko(refresh);
    expect([deNovo.statusCode, deNovo.json<{ codigo: string }>().codigo]).toEqual([403, CODIGO_SEM_ACESSO_CONFIG]);
    expect(cookieConfig(deNovo)).toBeUndefined();

    const novo = await abrirConfigPeloBko(await entrarNoBko(email));
    expect(novo.statusCode, novo.body).toBe(200);
    const lida = await eu(cookieConfig(novo)!);
    expect(lida?.superadmin.perfil).toBe('administrador');
    expect(lida?.matriz?.auditoria).toEqual(TUDO);
    expect(lida?.matriz?.usuarios_plataforma).toEqual(TUDO);
  });

  it('BKO (RN-CORE-54): inativar derruba a sessão do /config aberta pelo BKO; a mesma sessão do BKO continua barrada depois de reativar; reduzir o Administrador a Analista não exige novo login', async () => {
    const master = await inserir('superadmin');
    const email = 'admin-bko-inativar@exemplo.com';
    await usuarioDoTenant(email);
    const alvo = await inserir('administrador', { email });
    const tM = await sessao(master.email);
    const refresh = await entrarNoBko(email);
    const aberto = await abrirConfigPeloBko(refresh);
    expect(aberto.statusCode, aberto.body).toBe(200);
    const tPeloBko = cookieConfig(aberto)!;
    const comoAdm = await eu(tPeloBko);
    expect(comoAdm?.superadmin.perfil).toBe('administrador');
    expect(comoAdm?.matriz?.usuarios_plataforma).toEqual(TUDO);

    // reduzir (pela rota): a sessão segue, o perfil novo vale na próxima chamada (a trava do Analista, D3), e a mesma
    // sessão do BKO ainda reabre
    const reduzir = await p.pedir('PATCH', urlEquipe('editar', alvo.id), { token: tM, corpo: { perfil: 'consulta_equipe' } });
    expect(reduzir.statusCode, reduzir.body).toBe(200);
    const comoAna = await eu(tPeloBko);
    expect(comoAna?.superadmin.perfil).toBe('consulta_equipe');
    expect(comoAna?.matriz?.usuarios_plataforma).toEqual({ ver: true, criar: false, editar: false, inativar: false });
    expect((await p.pedir('GET', urlEquipe('listar'), { token: tPeloBko })).statusCode).toBe(200);
    expect(codigoDe(await p.pedir('POST', urlEquipe('situacao', master.id), { token: tPeloBko, corpo: { ativo: false } }))).toEqual([403, 'PERFIL_SEM_PERMISSAO']);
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

  it('LGPD (penúltimo; RN-CORE-56 e 57): nenhum nome, e-mail, senha ou hash em log (nível debug), na auditoria da equipe (pela rota) nem em plataforma.auditoria, com a troca de e-mail e a temporária pela rota; auditoria sem "@"', async () => {
    const master = await inserir('superadmin');
    const tM = await sessao(master.email);
    // pela rota, sobre um Administrador: troca de e-mail (só os HMAC na auditoria; aviso ao antigo) e senha temporária
    const alvo = await inserir('administrador');
    const emailNovo = 'trocado-lgpd-int@exemplo.com';
    pessoais.add(emailNovo);
    const trocar = await p.pedir('PATCH', urlEquipe('editar', alvo.id), { token: tM, corpo: { email: emailNovo, senha_confirmacao: SENHA_SA } });
    expect(trocar.statusCode, trocar.body).toBe(200);
    expect(await emailsPara(alvo.email), 'o aviso vai ao e-mail antigo').toHaveLength(1);
    const enviar = await p.pedir('POST', urlEquipe('senhaTemporaria', alvo.id), { token: tM });
    expect(enviar.statusCode, enviar.body).toBe(200);
    expect(EmailEnviadoResposta.strict().parse(enviar.json())).toEqual({ email_enviado: true });
    const [temporaria] = await emailsPara(emailNovo);
    const senha = senhaDoEmail(temporaria!.texto);
    expect(senhaTemporariaNoFormato(senha)).toBe(true);
    const hashGravado = (await b.admin.query<{ h: string }>('SELECT senha_hash AS h FROM plataforma.superadmin WHERE id = $1', [alvo.id])).rows[0]!.h;

    // a lista que a rota de auditoria serve
    const { corpo, eventos } = await auditoriaPelaRota(tM);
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
    const auditorias = { resposta_auditoria: corpo, tabela_auditoria: linhas.join('\n') };
    const tudo = { log: logs.join('\n'), ...auditorias };
    expect(pessoais.size).toBeGreaterThan(10);
    for (const [onde, texto] of Object.entries(tudo)) {
      for (const proibido of pessoais) expect(texto.includes(proibido), `${onde} contém dado pessoal ou senha`).toBe(false);
      expect(PARECE_HASH.test(texto), `${onde} contém hash`).toBe(false);
      expect(texto.includes(hashGravado), `${onde} contém o hash da temporária`).toBe(false);
      expect(texto.includes(SENHA_SA), `${onde} contém a senha`).toBe(false);
    }
    // na auditoria, nenhum e-mail de ninguém (nem de conta fora desta suíte) e nenhum campo de senha
    for (const [onde, texto] of Object.entries(auditorias)) {
      expect(texto.includes('@'), `${onde} contém e-mail`).toBe(false);
      expect(/senha"\s*:/i.test(texto), `${onde} contém campo de senha`).toBe(false);
    }
  });

  it('RN-CORE-58 (roda por último): nenhuma resposta da API nesta suíte devolveu senha de ninguém (temporária, provisória ou de login) nem hash, nem traz campo de senha', async () => {
    const temporarias = envio.enviados.map((m) => senhaDoEmail(m.texto)).filter((t) => t !== '');
    // o piso: a suíte mandou temporárias (boas-vindas e "Enviar senha temporária") e passou por todas as rotas de senha
    expect(temporarias.length).toBeGreaterThanOrEqual(4);
    expect(respostas.length).toBeGreaterThan(100);
    expect(respostas.some((r) => r.rota.includes('/senha-temporaria'))).toBe(true);
    const chavesDe = (v: unknown): string[] =>
      Array.isArray(v) ? v.flatMap(chavesDe) : v !== null && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => [k, ...chavesDe(x)]) : [];
    for (const r of respostas) {
      for (const t of temporarias) expect(r.corpo.includes(t), `${r.rota} devolveu uma temporária`).toBe(false);
      expect(r.corpo.includes(SENHA_SA), `${r.rota} devolveu a senha de login`).toBe(false);
      expect(PARECE_HASH.test(r.corpo), `${r.rota} devolveu hash`).toBe(false);
      let json: unknown = null;
      try {
        json = JSON.parse(r.corpo);
      } catch {
        json = null;
      }
      expect(chavesDe(json).filter((k) => CHAVE_DE_SENHA.test(k)), r.rota).toEqual([]);
    }
  });
});
