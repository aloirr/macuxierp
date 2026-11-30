/**
 * T-0153 (testes): o sino do BKO, integrado, na API de produção (`appPgDeTeste` com `modulos: 'producao'` e o plugin de
 * plataforma do `montarDependenciasProducao`) sobre o PostgreSQL efêmero migrado até a 0101 (tabelas e funções do sino).
 * Os caminhos são os da tarefa (`GET /v1/core/notificacoes`, `POST /v1/core/notificacoes/:id/lida`,
 * `POST /v1/core/notificacoes/lidas`, `GET|POST /v1/plataforma/notificacoes`, `DELETE /v1/plataforma/notificacoes/:publicacao_id`)
 * e o corpo é o do contrato `core.notificacao@v1` (`{ itens, nao_lidas, proximo_cursor }`).
 * - RN-CORE-49: só o superadministrador publica (a Consulta da equipe leva 403 e nada é gravado); "todas" grava uma linha
 *   por empresa ativa e é idempotente pelo `publicacao_id` (a segunda vez não grava linha nova; o 200 `repetida` é defeito conhecido, `it.fails`);
 *   comunicado retirado some da lista e da contagem.
 * - RN-CORE-50: cada empresa vê só os próprios comunicados (o item de outra empresa é 404, inclusive ao marcar como lido);
 *   "lida" é por usuário; "marcar todas como lidas" muda só o usuário da sessão; todo perfil vê o sino, inclusive o
 *   analista de implantação; a lista vem da mais nova para a mais antiga.
 * Dados fictícios (exemplo.invalid). Sem Postgres pula; com MACUXI_PG_EXIGIR=1 falha.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Perfil } from '../../../packages/platform-sdk/src/index';
import { criarBancoEfemero, criarTenant, PG_DISPONIVEL, type BancoEfemero } from '../../../packages/platform-sdk/src/pg-testes';
import { appPgDeTeste, ARGON2_RAPIDO, inserirAdministradorDeTeste, JWT_SEGREDO_DE_TESTE } from '../../../apps/api/src/apoio-teste';
import { emitirTokenAcesso } from '../../../apps/api/src/auth/jwt';
import { gerarHashSenha } from '../../../apps/api/src/auth/senha';
import { atalhosPortal, inserirSuperadmin, SENHA_SA, type AppPortal } from '../../apoio/portal-pg';

const BKO = '/v1/core/notificacoes';
const PORTAL = '/v1/plataforma/notificacoes';
const EMAIL_SA = 'sa-t0153-sino@exemplo.invalid';
const EMAIL_CONSULTA = 'consulta-t0153-sino@exemplo.invalid';

interface Item {
  id: string;
  tipo: 'lancamento' | 'versao' | 'aviso';
  titulo: string;
  texto: string;
  link: string | null;
  publicado_em: string;
  lida: boolean;
}
interface Lista {
  itens: Item[];
  nao_lidas: number;
  proximo_cursor: string | null;
}
interface Publicada {
  publicacao_id: string;
  empresas: number;
  repetida: boolean;
}
type Quem = 'a1' | 'a2' | 'b1';

describe.skipIf(!PG_DISPONIVEL)('T-0153: sino do BKO na API real (RN-CORE-49 e RN-CORE-50, migração 0101)', () => {
  let b: BancoEfemero;
  let app: AppPortal;
  let p: ReturnType<typeof atalhosPortal>;
  let tSa = '';
  let tConsulta = '';
  const tenant = { A: '', B: '' };
  const usuario: Record<Quem, { id: string; tenant: string }> = { a1: { id: '', tenant: '' }, a2: { id: '', tenant: '' }, b1: { id: '', tenant: '' } };

  const auth = (q: Quem, perfil: Perfil = 'administrador') => ({
    authorization: `Bearer ${emitirTokenAcesso({ usuario_id: usuario[q].id, tenant_id: usuario[q].tenant, perfil, filial_ids: [] }, JWT_SEGREDO_DE_TESTE, new Date(), 900).token}`,
  });
  const listar = async (q: Quem, perfil?: Perfil, consulta = ''): Promise<Lista> => {
    const r = await app.inject({ method: 'GET', url: `${BKO}${consulta}`, headers: auth(q, perfil) });
    expect(r.statusCode, `GET ${BKO}${consulta} (${q}): ${r.body}`).toBe(200);
    return r.json<Lista>();
  };
  const marcar = (q: Quem, id: string) => app.inject({ method: 'POST', url: `${BKO}/${id}/lida`, headers: auth(q) });
  const marcarTodas = (q: Quem) => app.inject({ method: 'POST', url: `${BKO}/lidas`, headers: auth(q) });
  const publicar = (token: string, corpo: Record<string, unknown>) => p.pedir('POST', PORTAL, { token, corpo, chave: randomUUID() });
  const comunicado = (destino: string | null, titulo: string, tipo: Item['tipo'] = 'aviso') => ({
    publicacao_id: randomUUID(),
    tipo,
    titulo,
    texto: 'Texto fictício do comunicado de teste.',
    link: null,
    tenant_id: destino,
  });
  const linhasDaPublicacao = async (publicacao: string) =>
    Number((await b.admin.query<{ n: string }>('SELECT count(*) AS n FROM core.notificacao WHERE publicacao_id = $1', [publicacao])).rows[0]!.n);

  beforeAll(async () => {
    b = await criarBancoEfemero();
    for (const k of ['A', 'B'] as const) {
      tenant[k] = await criarTenant(b.admin, `t0153-${k.toLowerCase()}-${randomUUID().slice(0, 8)}`, ['cadastros']);
      await b.admin.query('INSERT INTO core.empresa (tenant_id, razao_social, cnpj) VALUES ($1, $2, $3)', [tenant[k], `Empresa Fictícia ${k}`, '11222333000181']);
    }
    for (const [q, k] of [['a1', 'A'], ['a2', 'A'], ['b1', 'B']] as const) {
      usuario[q] = { id: randomUUID(), tenant: tenant[k] };
      await inserirAdministradorDeTeste(b.admin, tenant[k], { id: usuario[q].id, email: `${q}-t0153@exemplo.invalid`, nome: `Pessoa Fictícia ${q}`, filialIds: [] });
    }
    await inserirSuperadmin(b, EMAIL_SA);
    await b.admin.query(
      "INSERT INTO plataforma.superadmin (email, nome, senha_hash, deve_trocar_senha, ativo, perfil) VALUES ($1, 'Consulta Fictícia T-0153', $2, false, true, 'consulta_equipe')",
      [EMAIL_CONSULTA, await gerarHashSenha(SENHA_SA, ARGON2_RAPIDO)],
    );
    ({ app } = await appPgDeTeste({ b, versao: 't0153-sino', modulos: 'producao' }));
    p = atalhosPortal(app);
    tSa = await p.sessao(EMAIL_SA);
    tConsulta = await p.sessao(EMAIL_CONSULTA);
  });

  afterAll(async () => {
    await app?.close();
    await b?.remover();
  });

  it('RN-CORE-49: a Consulta da equipe (não superadministrador) leva 403 PERFIL_SEM_PERMISSAO ao publicar e ao retirar, e nada é gravado', async () => {
    const corpo = comunicado(null, 'Publicação recusada da Consulta');
    const r = await publicar(tConsulta, corpo);
    expect([r.statusCode, r.json<{ codigo: string }>().codigo]).toEqual([403, 'PERFIL_SEM_PERMISSAO']);
    expect(await linhasDaPublicacao(corpo.publicacao_id)).toBe(0);
    const ret = await p.pedir('DELETE', `${PORTAL}/${randomUUID()}`, { token: tConsulta });
    expect([ret.statusCode, ret.json<{ codigo: string }>().codigo]).toEqual([403, 'PERFIL_SEM_PERMISSAO']);
    // o JWT do BKO não vale no portal (ADR 0012): mesmo o administrador da empresa não publica
    const bko = await app.inject({ method: 'POST', url: PORTAL, headers: { ...auth('a1'), 'idempotency-key': randomUUID(), 'x-macuxierp-config': '1' }, payload: corpo });
    expect(bko.statusCode).toBe(401);
    expect(await linhasDaPublicacao(corpo.publicacao_id)).toBe(0);
  });

  it('RN-CORE-49: publicação para "todas" grava uma linha por empresa ativa; repetir o mesmo publicacao_id (outra chave de idempotência) não grava linha nova', async () => {
    const corpo = comunicado(null, 'Versão nova do ERP para todas', 'versao');
    const r1 = await publicar(tSa, corpo);
    expect(r1.statusCode, r1.body).toBe(201);
    const p1 = r1.json<Publicada>();
    expect(p1).toMatchObject({ publicacao_id: corpo.publicacao_id, repetida: false });
    expect(p1.empresas).toBeGreaterThanOrEqual(2);
    expect(await linhasDaPublicacao(corpo.publicacao_id)).toBe(p1.empresas);
    const r2 = await publicar(tSa, { ...corpo, titulo: 'Outro título com a mesma publicação' });
    expect([200, 201], r2.body).toContain(r2.statusCode);
    expect(await linhasDaPublicacao(corpo.publicacao_id)).toBe(p1.empresas);
    // cada empresa vê o comunicado uma vez só, com o conteúdo da primeira publicação
    for (const q of ['a1', 'b1'] as const) {
      const l = await listar(q);
      expect(l.itens.filter((i) => i.titulo === corpo.titulo)).toHaveLength(1);
      expect(l.itens.some((i) => i.titulo === 'Outro título com a mesma publicação')).toBe(false);
    }
  });

  // DEFEITO conhecido (T-0153, recado ao modulo-core): a 0101 devolve, na repetição, o total de linhas já gravadas
  // (comentário de `plataforma.notificacao_publicar`), mas a rota trata só `0` como repetida
  // (modules/core/api/notificacoes-plataforma.ts, `status: empresas > 0 ? 201 : 200`): a repetição sai 201
  // `{ empresas: 2, repetida: false }`. Quando a rota for corrigida, este caso fica vermelho: troque `it.fails` por `it`.
  it.fails('RN-CORE-49 (defeito conhecido): repetir o mesmo publicacao_id responde 200 com repetida = true e empresas = 0', async () => {
    const corpo = comunicado(null, 'Publicação repetida do contrato');
    expect((await publicar(tSa, corpo)).statusCode).toBe(201);
    const r2 = await publicar(tSa, corpo);
    expect(r2.statusCode, r2.body).toBe(200);
    expect(r2.json<Publicada>()).toMatchObject({ publicacao_id: corpo.publicacao_id, empresas: 0, repetida: true });
  });

  it('RN-CORE-50: item de outra empresa não aparece na lista e é 404 ao marcar como lido; a contagem da outra empresa não muda', async () => {
    const corpo = comunicado(tenant.B, 'Aviso só da empresa B');
    expect((await publicar(tSa, corpo)).statusCode).toBe(201);
    const doB = (await listar('b1')).itens.find((i) => i.titulo === corpo.titulo);
    expect(doB, 'a empresa B não recebeu o próprio aviso').toBeDefined();
    expect((await listar('a1')).itens.some((i) => i.id === doB!.id || i.titulo === corpo.titulo)).toBe(false);
    const antesB = (await listar('b1')).nao_lidas;
    const r = await marcar('a1', doB!.id);
    expect([r.statusCode, r.json<{ codigo: string }>().codigo]).toEqual([404, 'NAO_ENCONTRADO']);
    expect((await listar('b1')).nao_lidas).toBe(antesB);
    expect((await listar('b1')).itens.find((i) => i.id === doB!.id)?.lida).toBe(false);
  });

  it('RN-CORE-50: "lida" é por usuário (a1 lê, a2 da mesma empresa continua com o item não lido); marcar de novo é idempotente', async () => {
    const corpo = comunicado(tenant.A, 'Lançamento do app para a empresa A', 'lancamento');
    expect((await publicar(tSa, corpo)).statusCode).toBe(201);
    const item = (await listar('a1')).itens.find((i) => i.titulo === corpo.titulo)!;
    expect(item.lida).toBe(false);
    const [antes1, antes2] = [(await listar('a1')).nao_lidas, (await listar('a2')).nao_lidas];
    const r = await marcar('a1', item.id);
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ id: item.id, lida: true, nao_lidas: antes1 - 1 });
    const de1 = await listar('a1');
    expect(de1.nao_lidas).toBe(antes1 - 1);
    expect(de1.itens.find((i) => i.id === item.id)?.lida).toBe(true);
    const de2 = await listar('a2');
    expect(de2.nao_lidas).toBe(antes2);
    expect(de2.itens.find((i) => i.id === item.id)?.lida).toBe(false);
    const deNovo = await marcar('a1', item.id);
    expect(deNovo.statusCode).toBe(200);
    expect((await listar('a1')).nao_lidas).toBe(antes1 - 1);
    // id inexistente: 404 de regra, sem efeito
    expect((await marcar('a1', randomUUID())).statusCode).toBe(404);
  });

  it('RN-CORE-50: "marcar todas como lidas" zera só o usuário da sessão; o colega da mesma empresa e a outra empresa seguem com as não lidas', async () => {
    expect((await publicar(tSa, comunicado(null, 'Aviso geral antes de marcar todas'))).statusCode).toBe(201);
    const [antes2, antesB] = [(await listar('a2')).nao_lidas, (await listar('b1')).nao_lidas];
    expect(antes2).toBeGreaterThan(0);
    expect(antesB).toBeGreaterThan(0);
    const r = await marcarTodas('a1');
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ nao_lidas: 0 });
    const de1 = await listar('a1');
    expect(de1.nao_lidas).toBe(0);
    expect(de1.itens.every((i) => i.lida)).toBe(true);
    expect((await listar('a2')).nao_lidas).toBe(antes2);
    expect((await listar('b1')).nao_lidas).toBe(antesB);
  });

  it('RN-CORE-49 e RN-CORE-50: comunicado retirado sai da lista e da contagem de não lidas de toda empresa', async () => {
    const corpo = comunicado(null, 'Aviso que será retirado');
    expect((await publicar(tSa, corpo)).statusCode).toBe(201);
    const [antesA, antesB] = [(await listar('a2')).nao_lidas, (await listar('b1')).nao_lidas];
    const r = await p.pedir('DELETE', `${PORTAL}/${corpo.publicacao_id}`, { token: tSa });
    expect(r.statusCode, r.body).toBe(200);
    for (const [q, antes] of [['a2', antesA], ['b1', antesB]] as const) {
      const l = await listar(q);
      expect(l.itens.some((i) => i.titulo === corpo.titulo), q).toBe(false);
      expect(l.nao_lidas, q).toBe(antes - 1);
    }
    expect((await p.pedir('DELETE', `${PORTAL}/${randomUUID()}`, { token: tSa })).statusCode).toBe(404);
  });

  it('RN-CORE-50: todo perfil vê o sino da própria empresa, inclusive o analista de implantação; a lista vem da mais nova para a mais antiga', async () => {
    for (const perfil of ['vendedor', 'analista_implantacao'] as const) {
      const l = await listar('a2', perfil);
      expect(l.itens.length).toBeGreaterThan(0);
      const datas = l.itens.map((i) => Date.parse(i.publicado_em));
      expect(datas, perfil).toEqual([...datas].sort((x, y) => y - x));
    }
  });

  it('RN-CORE-50: a paginação por cursor percorre tudo sem repetir item, e a lista do portal traz a publicação uma vez só', async () => {
    const todos = (await listar('a2', undefined, '?limite=50')).itens.map((i) => i.id);
    const vistos: string[] = [];
    let cursor: string | null = null;
    do {
      const l: Lista = await listar('a2', undefined, `?limite=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
      expect(l.itens.length).toBeLessThanOrEqual(1);
      vistos.push(...l.itens.map((i) => i.id));
      cursor = l.proximo_cursor;
    } while (cursor && vistos.length <= todos.length);
    expect(vistos).toEqual(todos);
    const portal = await p.pedir('GET', PORTAL, { token: tSa });
    expect(portal.statusCode, portal.body).toBe(200);
    const ids = portal.json<{ itens: { publicacao_id: string }[] }>().itens.map((i) => i.publicacao_id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
