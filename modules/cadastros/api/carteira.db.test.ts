/**
 * Carteira e projeção do vendedor contra o PostgreSQL real (ADR 0025 §1.3, §1.4, §5.2, §5.3.1; RN-CAD-21, RN-CORE-47).
 * As rotas rodam numa transação só (como na API): o `set_config(..., true)` do lote precisa chegar ao gatilho da 0098.
 * Mesmo banco efêmero do `sql.db.test.ts` (todas as migrações, inclusive a 0098).
 */
import { randomUUID } from 'node:crypto';
import { escopoDoPerfil } from '@macuxierp/core/contracts';
import type { PortaHierarquia } from '@macuxierp/core/contracts';
import type { BancoPg } from '@macuxierp/platform-sdk/pg';
import { criarBancoEfemero, criarTenant, PG_DISPONIVEL, type BancoEfemero } from '@macuxierp/platform-sdk/pg-testes';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { criarAmbiente, semearVendedorSql, sessaoDe, transacaoDe } from './apoio-teste';
import { CNPJ_A, CNPJ_B, clienteValido, filialValida } from './fixtures-teste';
import { fontesHttp } from './fontes-http';
import { criarPluginCadastros } from './index';
import { criarProjecaoVendedor } from './projecao-vendedor';
import { repositoriosSql } from './sql';

const GERENTE = '77777777-7777-4777-8777-777777777777';
const UA = '33333333-3333-4333-8333-333333333333';
const UB = '44444444-4444-4444-8444-444444444444';
const UC = '55555555-5555-4555-8555-555555555555';

describe.skipIf(!PG_DISPONIVEL)('carteira e projeção do vendedor (PostgreSQL real)', () => {
  let efemero: BancoEfemero;
  let app: BancoPg;
  let A: string;
  let B: string;
  const adm = sessaoDe('administrador');
  const gerente = sessaoDe('gerente', GERENTE);
  const admin = async (sql: string, p: unknown[] = []) => (await efemero.admin.query(sql, p)).rows;
  const ids: Record<string, string> = {};
  const hierarquia: PortaHierarquia = {
    async hierarquiaDe(id) { return { usuario_id: id, perfil: 'vendedor', superior_id: null, supervisor_id: null, gerente_id: null }; },
    async subordinados(id) { return id === GERENTE ? [UA, UB] : []; },
    async escopoDe(a) { const e = escopoDoPerfil(a.perfil); return e === 'tudo' ? { tipo: 'tudo' } : e === 'propria' ? { tipo: 'propria', id: a.id } : { tipo: 'equipe', ids: await this.subordinados(a.id) }; },
    async resumos(i) { return i.map((x) => ({ id: x, nome: ({ [UA]: 'Ana', [UB]: 'Beto', [GERENTE]: 'Gerente' } as Record<string, string>)[x] ?? 'Outro', external_id: null })); },
    async garantirVendedorSemAcesso() {},
  };
  const plugin = criarPluginCadastros({ repositorios: repositoriosSql, fontes: fontesHttp(), certificados: { filialTemA1Valido: async () => true }, hierarquia });
  /** Uma rota por transação do tenant (como a API), para o `set_config` chegar ao gatilho. */
  const chamar = (tenant: string, metodo: 'GET' | 'POST', caminho: string, o: { sessao?: typeof adm; corpo?: unknown; consulta?: Record<string, unknown> } = {}) =>
    app.comTenant(tenant, (tx) => criarAmbiente(plugin, new Date('2026-11-30T15:00:00Z'), tx).chamar(metodo, caminho, { cabecalhos: { 'idempotency-key': randomUUID() }, sessao: adm, ...o }));

  beforeAll(async () => {
    efemero = await criarBancoEfemero();
    app = efemero.banco('macuxierp_app');
    A = await criarTenant(efemero.admin, 'empresa-a', ['cadastros']);
    B = await criarTenant(efemero.admin, 'empresa-b', ['cadastros']);
    const a = criarAmbiente(plugin, new Date('2026-11-30T15:00:00Z'), transacaoDe(app, A));
    const post = async (rota: string, corpo: unknown) => {
      const r = await a.chamar('POST', rota, { sessao: adm, corpo });
      expect(r.status, rota).toBe(201);
      return r.corpo as { id: string };
    };
    ids.filial = (await post('/filiais', filialValida())).id;
    ids.vAna = (await semearVendedorSql(app, A, { codigo: 'V1', nome: 'Ana', filial_id: ids.filial, usuario_id: UA })).corpo.id;
    ids.vBeto = (await semearVendedorSql(app, A, { codigo: 'V2', nome: 'Beto', filial_id: ids.filial, usuario_id: UB })).corpo.id;
    ids.vCaio = (await semearVendedorSql(app, A, { codigo: 'V3', nome: 'Caio', filial_id: ids.filial, usuario_id: UC })).corpo.id;
    ids.c1 = (await post('/clientes', clienteValido(ids.filial, { documento: CNPJ_A, razao_social: 'Mercado Um', vendedor_id: ids.vAna }))).id;
    ids.c2 = (await post('/clientes', clienteValido(ids.filial, { documento: CNPJ_B, razao_social: 'Padaria Dois', vendedor_id: ids.vAna }))).id;
    ids.c3 = (await post('/clientes', clienteValido(ids.filial, { documento: '21333444000119', razao_social: 'Bar Tres', vendedor_id: ids.vBeto }))).id;
    ids.cpf = (await post('/clientes', clienteValido(ids.filial, { tipo_pessoa: 'PF', documento: '52998224725', razao_social: 'Pessoa Fisica', vendedor_id: ids.vAna }))).id;
    ids.livre = (await post('/clientes', clienteValido(ids.filial, { documento: '00360305000104', razao_social: 'Sem Dono' }))).id;
  }, 120_000);
  afterAll(async () => {
    await efemero?.remover();
  });

  it('vendedor.usuario_id é o do cadastro e o gatilho da 0098 já guardou o "cadastro" no histórico', async () => {
    const l = await admin("SELECT movimento, vendedor_de, vendedor_para, origem, autor_id FROM cadastros.carteira_movimento WHERE cliente_id = $1", [ids.c1]);
    expect(l).toEqual([{ movimento: 'cadastro', vendedor_de: null, vendedor_para: ids.vAna, origem: 'carga', autor_id: null }]);
  });

  it('listar, resumo e busca por prefixo de CNPJ; o CPF nunca sai; a cidade vem da tabela do IBGE', async () => {
    const l = await chamar(A, 'GET', `/carteira/${UA}`);
    expect(l.status).toBe(200);
    expect(l.corpo.itens).toHaveLength(3);
    const pj = l.corpo.itens.find((i: { id: string }) => i.id === ids.c1);
    expect(pj).toMatchObject({ nome: 'Mercado Um', documento: CNPJ_A, uf: 'AM', bloqueado: false, inativo: false });
    expect(l.corpo.itens.find((i: { id: string }) => i.id === ids.cpf).documento).toBeNull();
    expect(JSON.stringify(l.corpo)).not.toContain('52998224725');
    const r = await chamar(A, 'GET', `/carteira/${UA}/resumo`, { consulta: { busca: CNPJ_A.slice(0, 6) } });
    expect(r.corpo).toEqual({ total: 3, encontrados: 1, bloqueados: 0 });
    const nome = await chamar(A, 'GET', `/carteira/${UA}/resumo`, { consulta: { busca: 'padaria' } });
    expect(nome.corpo.encontrados).toBe(1);
    const pag = await chamar(A, 'GET', `/carteira/${UA}`, { consulta: { limite: 2 } });
    expect(pag.corpo.itens).toHaveLength(2);
    expect(pag.corpo.proximo_cursor).toBe(pag.corpo.itens[1].id);
  });

  it('inativos=true traz o cliente inativo com a marca; sem ele, o inativo some da lista e do resumo', async () => {
    await admin('UPDATE cadastros.cliente SET deleted_at = now() WHERE id = $1', [ids.cpf]); // hora-fixa-ok: só marca o cliente como inativo, nunca comparada
    const sem = await chamar(A, 'GET', `/carteira/${UA}`);
    expect(sem.corpo.itens.map((i: { id: string }) => i.id)).not.toContain(ids.cpf);
    const com = await chamar(A, 'GET', `/carteira/${UA}`, { consulta: { inativos: 'true' } });
    expect(com.corpo.itens.find((i: { id: string }) => i.id === ids.cpf)).toMatchObject({ inativo: true });
    expect((await chamar(A, 'GET', `/carteira/${UA}/resumo`, { consulta: { inativos: 'true' } })).corpo).toEqual({ total: 2, encontrados: 3, bloqueados: 0 });
    await admin('UPDATE cadastros.cliente SET deleted_at = NULL WHERE id = $1', [ids.cpf]);
  });

  it('RN-CAD-21: transferir grava o lote, o autor e a origem bko no histórico, numa linha só por lote', async () => {
    const r = await chamar(A, 'POST', `/carteira/${UA}/transferir`, { sessao: gerente, corpo: { para_usuario_id: UB, cliente_ids: [ids.c1, ids.c2] } });
    expect(r.status).toBe(200);
    expect(r.corpo.quantidade).toBe(2);
    const lote = r.corpo.lote_id as string;
    const l = await admin('SELECT movimento, vendedor_de, vendedor_para, origem, autor_id FROM cadastros.carteira_movimento WHERE lote_id = $1 ORDER BY cliente_id', [lote]);
    expect(l).toHaveLength(2);
    expect(l[0]).toEqual({ movimento: 'transferir', vendedor_de: ids.vAna, vendedor_para: ids.vBeto, origem: 'bko', autor_id: GERENTE });
    expect((await admin('SELECT vendedor_id FROM cadastros.cliente WHERE id = $1', [ids.c1]))[0]?.vendedor_id).toBe(ids.vBeto);
    const h = await chamar(A, 'GET', `/carteira/${UB}/historico`, { sessao: gerente });
    expect(h.corpo.itens[0]).toMatchObject({ id: lote, lote_id: lote, movimento: 'transferir', quantidade: 2, origem: 'bko', autor_nome: 'Gerente', de: { id: UA, nome: 'Ana' }, para: { id: UB, nome: 'Beto' } });
    expect(h.corpo.itens.map((i: { origem: string }) => i.origem)).toContain('carga');
    const hAna = await chamar(A, 'GET', `/carteira/${UA}/historico`);
    expect(hAna.corpo.itens[0]).toMatchObject({ id: lote, quantidade: 2 });
  });

  it('RN-CAD-21: retirar e acrescentar caem no histórico com o movimento certo', async () => {
    const retirar = await chamar(A, 'POST', `/carteira/${UB}/retirar`, { sessao: gerente, corpo: { cliente_ids: [ids.c3] } });
    expect(retirar.corpo.quantidade).toBe(1);
    expect((await admin('SELECT movimento, vendedor_de, vendedor_para FROM cadastros.carteira_movimento WHERE lote_id = $1', [retirar.corpo.lote_id]))[0]).toEqual({ movimento: 'retirar', vendedor_de: ids.vBeto, vendedor_para: null });
    const acrescentar = await chamar(A, 'POST', `/carteira/${UA}/acrescentar`, { sessao: gerente, corpo: { cliente_ids: [ids.c3, ids.livre] } });
    expect(acrescentar.corpo.quantidade).toBe(2);
    const mov = await admin('SELECT movimento, vendedor_de, vendedor_para FROM cadastros.carteira_movimento WHERE lote_id = $1 ORDER BY vendedor_de NULLS LAST', [acrescentar.corpo.lote_id]);
    expect(mov.map((m) => m.movimento)).toEqual(['acrescentar', 'acrescentar']);
    expect(mov.every((m) => m.vendedor_para === ids.vAna)).toBe(true);
    const h = await chamar(A, 'GET', `/carteira/${UA}/historico`, { sessao: gerente });
    expect(h.corpo.itens[0]).toMatchObject({ movimento: 'acrescentar', quantidade: 2, de: null });
  });

  it('RN-CORE-47: fora da equipe é 403 e nada é gravado; a rota respeita o tenant', async () => {
    const antes = (await admin('SELECT count(*)::int AS n FROM cadastros.carteira_movimento'))[0]?.n;
    const r = await chamar(A, 'POST', `/carteira/${UA}/transferir`, { sessao: gerente, corpo: { para_usuario_id: UC } });
    expect(r.status).toBe(403);
    expect((await admin('SELECT count(*)::int AS n FROM cadastros.carteira_movimento'))[0]?.n).toBe(antes);
    const outro = await chamar(B, 'GET', `/carteira/${UA}`);
    expect(outro.status).toBe(404);
    const rl = await app.comTenant(B, (tx) => repositoriosSql(tx).carteira.historico(ids.vAna as string, { limite: 50 }));
    expect(rl.itens).toEqual([]);
  });

  it('RN-CORE-47: a lista e o detalhe de clientes do gerente são só da equipe, e cada tenant lê só o seu', async () => {
    const ver = (tenant: string, caminho: string) => chamar(tenant, 'GET', caminho, { sessao: gerente });
    const caio = await chamar(A, 'POST', '/clientes', { corpo: clienteValido(ids.filial as string, { documento: '45997418000153', razao_social: 'Loja do Caio', vendedor_id: ids.vCaio }) });
    expect(caio.status).toBe(201);
    const lista = await ver(A, '/clientes');
    expect(lista.status).toBe(200);
    const doGerente = (lista.corpo.itens as { id: string }[]).map((c) => c.id);
    expect(doGerente).toEqual(expect.arrayContaining([ids.c1, ids.c3]));
    expect(doGerente).not.toContain(caio.corpo.id);
    expect(doGerente).toContain(ids.livre); // H6: o gerente vê o cliente sem vendedor (vendedor_id IS NULL)
    expect((await ver(A, `/clientes/${ids.livre}`)).status).toBe(200);
    expect((await ver(A, `/clientes/${caio.corpo.id}`)).status).toBe(404);
    // outro tenant: a mesma equipe (mesmos usuários) não traz cliente do tenant A, e o cliente do A é 404 no B
    const b = criarAmbiente(plugin, new Date('2026-11-30T15:00:00Z'), transacaoDe(app, B));
    const fB = (await b.chamar('POST', '/filiais', { sessao: adm, corpo: filialValida() })).corpo.id as string;
    const vB = (await semearVendedorSql(app, B, { codigo: 'V1', nome: 'Ana B', filial_id: fB, usuario_id: UA })).corpo.id as string;
    const cB = (await b.chamar('POST', '/clientes', { sessao: adm, corpo: clienteValido(fB, { documento: CNPJ_A, razao_social: 'Cliente do B', vendedor_id: vB }) })).corpo.id as string;
    const listaB = (await ver(B, '/clientes')).corpo.itens as { id: string }[];
    expect(listaB.map((c) => c.id)).toEqual([cB]);
    expect((await ver(B, `/clientes/${ids.c1}`)).status).toBe(404);
    expect((await ver(B, `/clientes/${ids.livre}`)).status).toBe(404); // o sem vendedor do tenant A não vaza para o B
    expect(((await ver(A, '/clientes')).corpo.itens as { id: string }[]).map((c) => c.id)).not.toContain(cB);
  });

  it('ADR 0025 §1.4: a carga e a integração marcam a origem e não levam o autor da sessão anterior', async () => {
    await app.comTenant(A, async (tx) => {
      const r = repositoriosSql(tx);
      await r.carteira.posicionar({ origem: 'integracao' });
      await r.carteira.mover(ids.vCaio as string, [ids.c2 as string]);
    });
    const l = await admin('SELECT origem, autor_id, lote_id FROM cadastros.carteira_movimento WHERE cliente_id = $1 AND vendedor_para = $2', [ids.c2, ids.vCaio]);
    expect(l).toEqual([{ origem: 'integracao', autor_id: null, lote_id: null }]);
  });

  describe('projeção do vendedor (SQL)', () => {
    const projetar = (tenant: string, f: (o: ReturnType<typeof criarProjecaoVendedor>) => Promise<void>) =>
      app.comTenant(tenant, async (tx) => f(criarProjecaoVendedor({ repositorios: repositoriosSql, hierarquia, contexto: () => ({ tx, publicar: async () => undefined }) })));
    const usuario = (extra: Record<string, unknown> = {}) => ({
      id: randomUUID(), perfil: 'vendedor' as const, perfil_anterior: null, nome: 'Davi Vendedor', filial_ids: [ids.filial as string], ativo: true, excluido: false, external_id: null, so_hierarquia: false, ...extra,
    });

    it('RN-CORE-46: cria o vendedor com o mesmo UUID, código = maior numérico + 1 (V1 e V2, alfanuméricos, não contam) e a filial da lista', async () => {
      await admin("UPDATE cadastros.vendedor SET codigo = '41' WHERE id = $1", [ids.vCaio]);
      const u = usuario();
      await projetar(A, (o) => o.usuarioGravado(u));
      const [v] = await admin('SELECT id, usuario_id, codigo, nome, filial_id, deleted_at FROM cadastros.vendedor WHERE id = $1', [u.id]);
      expect(v).toMatchObject({ id: u.id, usuario_id: u.id, codigo: '42', nome: 'Davi Vendedor', filial_id: ids.filial, deleted_at: null });
    });

    it('RN-CORE-46: dois usuários gravados ao mesmo tempo recebem códigos diferentes (advisory lock)', async () => {
      const [a, b] = [usuario({ nome: 'Eva' }), usuario({ nome: 'Fabio' })];
      await Promise.all([projetar(A, (o) => o.usuarioGravado(a)), projetar(A, (o) => o.usuarioGravado(b))]);
      const l = await admin('SELECT codigo FROM cadastros.vendedor WHERE id = ANY($1::uuid[]) ORDER BY codigo', [[a.id, b.id]]);
      expect(new Set(l.map((x) => x.codigo)).size).toBe(2);
    });

    it('RN-CAD-21: sair do perfil vendedor com carteira é 422 e o vendedor continua; sem carteira, fica excluído', async () => {
      const u = usuario({ nome: 'Gabi' });
      await projetar(A, (o) => o.usuarioGravado(u));
      await admin('UPDATE cadastros.cliente SET vendedor_id = $1 WHERE id = $2', [u.id, ids.livre]);
      await expect(projetar(A, (o) => o.usuarioGravado({ ...u, perfil: 'gerente', perfil_anterior: 'vendedor' }))).rejects.toMatchObject({ status: 422, codigo: 'RN-CAD-21' });
      expect((await admin('SELECT deleted_at FROM cadastros.vendedor WHERE id = $1', [u.id]))[0]?.deleted_at).toBeNull();
      await admin('UPDATE cadastros.cliente SET vendedor_id = NULL WHERE id = $1', [ids.livre]);
      await projetar(A, (o) => o.usuarioGravado({ ...u, perfil: 'gerente', perfil_anterior: 'vendedor' }));
      expect((await admin('SELECT deleted_at FROM cadastros.vendedor WHERE id = $1', [u.id]))[0]?.deleted_at).not.toBeNull();
    });

    it('RN-CAD-21: excluir ou inativar o usuário vendedor com carteira é 422 e o vendedor continua', async () => {
      const u = usuario({ nome: 'Hugo' });
      await projetar(A, (o) => o.usuarioGravado(u));
      await admin('UPDATE cadastros.cliente SET vendedor_id = $1 WHERE id = $2', [u.id, ids.livre]);
      await expect(projetar(A, (o) => o.usuarioGravado({ ...u, excluido: true }))).rejects.toMatchObject({ status: 422, codigo: 'RN-CAD-21' });
      await expect(projetar(A, (o) => o.usuarioGravado({ ...u, ativo: false }))).rejects.toMatchObject({ status: 422, codigo: 'RN-CAD-21' });
      expect((await admin('SELECT deleted_at FROM cadastros.vendedor WHERE id = $1', [u.id]))[0]?.deleted_at).toBeNull();
      await admin('UPDATE cadastros.cliente SET vendedor_id = NULL WHERE id = $1', [ids.livre]);
      await projetar(A, (o) => o.usuarioGravado({ ...u, excluido: true }));
      expect((await admin('SELECT deleted_at FROM cadastros.vendedor WHERE id = $1', [u.id]))[0]?.deleted_at).not.toBeNull();
    });
  });
});
