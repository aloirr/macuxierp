/**
 * Carga de CSV (T-0026) contra o PostgreSQL real, no papel macuxierp_app e com RLS: grava a fixture fictícia, regrava sem
 * duplicar nem mexer em `updated_at`, isola os tenants (A e B com os MESMOS external_id) e prova o SAVEPOINT por linha.
 * Cada carga roda numa transação só (`comTenant`), como a API faz. Sem Postgres o teste pula (`bash db/scripts/pg-local.sh`).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Transacao } from '@macuxierp/platform-sdk';
import type { BancoPg } from '@macuxierp/platform-sdk/pg';
import { criarBancoEfemero, criarTenant, PG_DISPONIVEL, type BancoEfemero } from '@macuxierp/platform-sdk/pg-testes';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RelatorioCarga } from '../contracts';
import { criarAmbiente, sessaoDe } from './apoio-teste';
import { criarPluginCadastros } from './index';
import { fontesHttp } from './fontes-http';
import type { Repositorios } from './portas';
import { repositoriosSql } from './sql';

const pasta = join(dirname(fileURLToPath(import.meta.url)), '..', 'domain', 'carga', '__fixtures__');
/** A fixture do domain usa um NCM sem ST; nas tabelas oficiais reais o 2106.90.30 exige CEST, então o teste troca por NCM + CEST oficiais. */
const comNcmOficial = (nome: string, b: Buffer): Buffer | string =>
  nome === 'produto.csv' ? b.toString('utf8').replace(';2106.90.30;;', ';22021000;0300700;').replace(';21069030;;', ';22021000;0300700;') : b;
const fixture = (exceto: string[] = []) =>
  readdirSync(pasta).filter((f) => f.endsWith('.csv') && !exceto.includes(f)).map((nome) => ({ nome, conteudo: comNcmOficial(nome, readFileSync(join(pasta, nome))) }));
const adm = sessaoDe('administrador');
const certificados = { filialTemA1Valido: async () => true };

describe.skipIf(!PG_DISPONIVEL)('carga de CSV no PostgreSQL real', () => {
  let efemero: BancoEfemero;
  let app: BancoPg;
  let A: string;
  let B: string;
  const admin = async (sql: string, p: unknown[] = []): Promise<Record<string, any>[]> => (await efemero.admin.query(sql, p)).rows; // eslint-disable-line @typescript-eslint/no-explicit-any
  const plugin = (repositorios: (tx: Transacao) => Repositorios = repositoriosSql) => criarPluginCadastros({ repositorios, fontes: fontesHttp(), certificados });

  /** Uma carga = uma transação do tenant (a da rota). Devolve o relatório e os eventos publicados. */
  async function carregar(tenant: string, modo: 'validar' | 'gravar', arquivos = fixture(), repositorios?: (tx: Transacao) => Repositorios) {
    return app.comTenant(tenant, async (tx) => {
      const amb = criarAmbiente(plugin(repositorios), new Date('2026-11-21T15:00:00Z'), tx);
      const r = await amb.chamar('POST', '/cargas', { sessao: adm, corpo: { modo }, arquivos });
      return { status: r.status, rel: r.corpo as RelatorioCarga, eventos: amb.eventos, auditoria: amb.auditoria };
    });
  }
  const contar = async (tabela: string, tenant: string) => (await admin(`SELECT count(*)::int AS n FROM cadastros.${tabela} WHERE tenant_id = $1`, [tenant]))[0]!.n as number;
  const TABELAS = ['filial', 'vendedor', 'condicao_pagamento', 'produto', 'produto_unidade', 'tabela_preco', 'tabela_preco_item', 'cliente', 'cliente_endereco', 'estoque_saldo', 'estoque_movimento'];
  const fotos = async (tenant: string) => Object.fromEntries(await Promise.all(TABELAS.map(async (t) => [t, await admin(`SELECT id, updated_at FROM cadastros.${t} WHERE tenant_id = $1 ORDER BY id`, [tenant])])));

  beforeAll(async () => {
    efemero = await criarBancoEfemero();
    app = efemero.banco('macuxierp_app');
    A = await criarTenant(efemero.admin, 'carga-a', ['cadastros']);
    B = await criarTenant(efemero.admin, 'carga-b', ['cadastros']);
  }, 120_000);
  afterAll(async () => {
    await efemero?.remover();
  });

  it('RF-CAD-11: baixa vínculos existentes após os pais, sem aceitar criação ou reativação órfã', async () => {
    const t = await criarTenant(efemero.admin, 'baixas', ['cadastros']);
    expect((await carregar(t, 'gravar')).rel.erros).toEqual([]);
    for (const tabela of ['vendedor', 'produto']) {
      await admin(`UPDATE cadastros.${tabela} SET deleted_at = updated_at WHERE tenant_id = $1`, [t]);
    }
    const dependentes = fixture().filter((a) => ['cliente.csv', 'estoque.csv', 'preco.csv'].includes(a.nome));
    const baixas = dependentes.map(({ nome, conteudo }) => ({
      nome, conteudo: conteudo.toString().replaceAll(';sim;', ';nao;').replace(';10;;', ';0;;').replace(';4;;', ';0;;'),
    }));
    for (let i = 0; i < 2; i++) expect((await carregar(t, 'gravar', baixas)).rel.erros).toEqual([]);
    expect((await admin('SELECT quantidade::float8 AS saldo FROM cadastros.estoque_saldo WHERE tenant_id = $1', [t]))).toEqual([{ saldo: 0 }]);
    for (const tabela of ['cliente', 'tabela_preco_item']) {
      expect(await admin(`SELECT id FROM cadastros.${tabela} WHERE tenant_id = $1 AND deleted_at IS NULL`, [t])).toEqual([]);
    }
    const invalidas = await carregar(t, 'gravar', dependentes);
    expect(invalidas.rel.erros.length).toBeGreaterThan(0);
    expect(invalidas.rel.erros.every((e) => e.codigo === 'CARGA_DEPENDENCIA')).toBe(true);
    const novo = baixas.find((a) => a.nome === 'preco.csv')!;
    const tentativa = await carregar(t, 'gravar', [{ ...novo, conteudo: novo.conteudo.replace('PR-EX-01', 'INEXISTENTE') }]);
    expect(tentativa.rel.erros).toMatchObject([{ codigo: 'CARGA_DEPENDENCIA' }]);
  }, 120_000);

  it('validar no banco real prevê e não grava nada', async () => {
    const v = await carregar(A, 'validar');
    expect(v.status).toBe(200);
    expect(v.rel.erros).toEqual([]);
    expect(v.rel.entidades.find((e) => e.entidade === 'cliente')).toMatchObject({ lidas: 3, inseridas: 3 });
    for (const t of TABELAS) expect(await contar(t, A), t).toBe(0);
    expect(v.eventos).toHaveLength(0);
  }, 120_000);

  it('gravar cria os 8 arquivos; regravar não duplica, não publica e não mexe em updated_at', async () => {
    const g = await carregar(A, 'gravar');
    expect(g.rel.erros).toEqual([]);
    expect(await contar('filial', A)).toBe(1);
    expect(await contar('cliente', A)).toBe(2);
    expect(await contar('cliente_endereco', A)).toBe(3);
    expect((await admin('SELECT external_id FROM cadastros.cliente_endereco WHERE tenant_id = $1 ORDER BY external_id', [A])).map((l) => l.external_id)).toEqual(['C-EX-01:entrega:1', 'C-EX-01:principal', 'C-EX-02:principal']);
    expect(await contar('condicao_pagamento', A)).toBe(3);
    expect(await contar('tabela_preco_item', A)).toBe(2);
    expect((await admin('SELECT quantidade::float8 AS q FROM cadastros.estoque_saldo WHERE tenant_id = $1', [A]))[0]!.q).toBe(140_000);
    expect((await admin('SELECT desconto_maximo_bp FROM cadastros.tabela_preco_item WHERE tenant_id = $1 ORDER BY preco_centavos', [A])).map((l) => l.desconto_maximo_bp)).toEqual([1250, 0]);
    expect(g.eventos.length).toBeGreaterThan(10);
    const antes = await fotos(A);
    const r = await carregar(A, 'gravar');
    expect(r.rel.erros).toEqual([]);
    for (const e of r.rel.entidades.filter((x) => x.situacao === 'processado')) expect({ e: e.entidade, i: e.inseridas, a: e.atualizadas, s: e.sem_mudanca }).toEqual({ e: e.entidade, i: 0, a: 0, s: e.lidas });
    expect(r.eventos).toHaveLength(0);
    expect(await fotos(A)).toEqual(antes);
  }, 180_000);

  it('ADR 0010 / RN-CORE-05 (C-10): depois da carga com chaves do kit, preço, unidade e endereço saem com external_id; a adoção leva external_id_anterior nulo no preço', async () => {
    const T = await criarTenant(efemero.admin, 'carga-c10', ['cadastros']);
    const g = await carregar(T, 'gravar');
    expect(g.rel.erros).toEqual([]);
    const de = (n: string) => g.eventos.filter((e) => e.nome === n).map((e) => e.payload as Record<string, any>); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(de('cadastros.preco.alterado@1').map((p) => p.external_id).sort()).toEqual(['PR-EX-01', 'PR-EX-02']);
    expect(de('cadastros.produto.alterado@1').flatMap((p) => p.unidades.map((u: { external_id: string }) => u.external_id))).toContain('PU-EX-01');
    expect(de('cadastros.cliente.alterado@1').flatMap((p) => p.enderecos.map((e: { external_id: string }) => e.external_id))).toContain('C-EX-01:entrega:1');
    // adoção: zera a chave dos itens e recarrega
    await admin('UPDATE cadastros.tabela_preco_item SET external_id = NULL WHERE tenant_id = $1', [T]);
    const r = await carregar(T, 'gravar');
    expect(r.rel.erros).toEqual([]);
    const adotados = r.eventos.filter((e) => e.nome === 'cadastros.preco.alterado@1').map((e) => e.payload as Record<string, unknown>);
    expect(adotados).toHaveLength(2);
    for (const p of adotados) expect(p).toMatchObject({ external_id: expect.stringMatching(/^PR-EX-0[12]$/), external_id_anterior: null });
  }, 180_000);

  it('multi-tenant: B com os MESMOS external_id; a carga em A não lê nem altera B (linhas e updated_at)', async () => {
    const b = await carregar(B, 'gravar');
    expect(b.rel.erros).toEqual([]);
    expect(await contar('cliente', B)).toBe(2);
    const fotoB = await fotos(B);
    const vend = readFileSync(join(pasta, 'vendedor.csv'), 'utf8').replace('Vendedor Exemplo 01', 'Vendedor So Do A');
    const r = await carregar(A, 'gravar', [{ nome: 'vendedor.csv', conteudo: vend }]);
    expect(r.rel.entidades.find((e) => e.entidade === 'vendedor')).toMatchObject({ atualizadas: 1 });
    expect(await fotos(B)).toEqual(fotoB);
    expect((await admin('SELECT nome FROM cadastros.vendedor WHERE tenant_id = $1', [B]))[0]!.nome).toBe('Vendedor Exemplo 01');
    expect((await admin('SELECT nome FROM cadastros.vendedor WHERE tenant_id = $1', [A]))[0]!.nome).toBe('Vendedor So Do A');
  }, 180_000);

  it('multi-tenant: a carga não enxerga cadastros do outro tenant (RF-CAD-11: a referência a ele cai como CARGA_DEPENDENCIA, pois o arquivo da dependência não veio no lote)', async () => {
    const T = await criarTenant(efemero.admin, 'carga-c', ['cadastros']);
    const r = await carregar(T, 'gravar', fixture().filter((a) => ['vendedor.csv', 'preco.csv'].includes(a.nome)));
    expect(r.rel.erros.filter((e) => e.codigo === 'CARGA_DEPENDENCIA').map((e) => e.arquivo).sort()).toContain('vendedor.csv');
    expect(await contar('vendedor', T)).toBe(0);
    expect(await contar('tabela_preco_item', T)).toBe(0);
  }, 120_000);

  it('RF-CAD-11: dependência já no banco não gera aviso; ausente do banco e do lote gera CARGA_DEPENDENCIA sem o valor', async () => {
    await carregar(A, 'gravar');
    const ok = await carregar(A, 'validar', fixture().filter((a) => a.nome === 'vendedor.csv'));
    expect(ok.rel.erros).toEqual([]);
    const T = await criarTenant(efemero.admin, 'carga-dep', ['cadastros']);
    const r = await carregar(T, 'validar', fixture().filter((a) => a.nome === 'produto_unidade.csv'));
    expect(r.rel.erros).toContainEqual(expect.objectContaining({ codigo: 'CARGA_DEPENDENCIA', campo: 'produto_external_id', motivo: 'Unidade do produto produto_external_id não encontrado: carregue o cadastro de produtos ou corrija a coluna produto_external_id.', entidade_faltante: 'produto' }));
    expect(r.rel.erros.filter((e) => e.codigo !== 'CARGA_DEPENDENCIA').every((e) => e.entidade_faltante === undefined)).toBe(true);
  }, 120_000);

  it('D4: adota pela chave natural o cadastro feito sem external_id, sem duplicar', async () => {
    const T = await criarTenant(efemero.admin, 'carga-d', ['cadastros']);
    await carregar(T, 'gravar');
    await admin('UPDATE cadastros.filial SET external_id = NULL WHERE tenant_id = $1', [T]);
    const r = await carregar(T, 'gravar', fixture().filter((a) => ['filial.csv'].includes(a.nome)));
    expect(r.rel.entidades.find((e) => e.entidade === 'filial')).toMatchObject({ atualizadas: 1, inseridas: 0 });
    expect(await contar('filial', T)).toBe(1);
    expect((await admin('SELECT external_id FROM cadastros.filial WHERE tenant_id = $1', [T]))[0]!.external_id).toBe('F-EX-01');
  }, 120_000);

  it('D7: erro depois da escrita numa linha desfaz só ela (SAVEPOINT); as outras ficam e a chamada segue', async () => {
    const T = await criarTenant(efemero.admin, 'carga-e', ['cadastros']);
    const prod = comNcmOficial('produto.csv', readFileSync(join(pasta, 'produto.csv')));
    // o evento do produto lê as unidades: a falha injetada vem DEPOIS do INSERT do P-EX-02, dentro do mesmo SAVEPOINT
    const falha = (tx: Transacao): Repositorios => {
      const r = repositoriosSql(tx);
      const listar = r.produtos.unidades.listar.bind(r.produtos.unidades);
      r.produtos.unidades.listar = async (paiId) => {
        const [p] = await tx.consultar<{ codigo: string }>('SELECT codigo FROM cadastros.produto WHERE id = $1', [paiId]);
        if (p?.codigo === 'SKU-EX-02') throw new Error('falha injetada');
        return listar(paiId);
      };
      return r;
    };
    const r = await carregar(T, 'gravar', [{ nome: 'produto.csv', conteudo: prod }], falha);
    expect(r.status).toBe(200);
    expect(r.rel.erros).toEqual([expect.objectContaining({ arquivo: 'produto.csv', linha: 3, codigo: 'CARGA_BANCO' })]);
    expect(r.rel.entidades.find((e) => e.entidade === 'produto')).toMatchObject({ inseridas: 1, recusadas: 1 });
    expect((await admin('SELECT codigo FROM cadastros.produto WHERE tenant_id = $1', [T])).map((l) => l.codigo)).toEqual(['SKU-EX-01']);
  }, 120_000);

  it('RN-CAD-17: a carga grava fator 1,5 em KG (× 10^4) e recusa 1,5 em UN sem gravar', async () => {
    const T = await criarTenant(efemero.admin, 'carga-fator', ['cadastros']);
    await carregar(T, 'gravar');
    const csv = (un: string, fator: string) => readFileSync(join(pasta, 'produto_unidade.csv'), 'utf8').replace(';cx;12;', `;${un};${fator};`);
    const un = await carregar(T, 'gravar', [{ nome: 'produto_unidade.csv', conteudo: csv('UN', '1,5') }]);
    expect(un.rel.erros).toContainEqual(expect.objectContaining({ codigo: 'RN-CAD-17', campo: 'fator' }));
    expect((await admin('SELECT fator::int AS f FROM cadastros.produto_unidade WHERE tenant_id = $1', [T]))[0]!.f).toBe(120_000);
    const kg = await carregar(T, 'gravar', [{ nome: 'produto_unidade.csv', conteudo: csv('KG', '1,5') }]);
    expect(kg.rel.erros).toEqual([]);
    expect((await admin('SELECT unidade, fator::int AS f FROM cadastros.produto_unidade WHERE tenant_id = $1', [T]))[0]).toMatchObject({ unidade: 'KG', f: 15_000 });
  }, 120_000);
  it('RN-CAD-08: ativo = não inativa (deleted_at) e ativo = sim reativa, sem apagar', async () => {
    const T = await criarTenant(efemero.admin, 'carga-f', ['cadastros']);
    await carregar(T, 'gravar');
    const vend = (ativo: string) => readFileSync(join(pasta, 'vendedor.csv'), 'utf8').replace(';sim;', `;${ativo};`);
    await carregar(T, 'gravar', [{ nome: 'vendedor.csv', conteudo: vend('nao') }]);
    expect((await admin('SELECT deleted_at IS NOT NULL AS i FROM cadastros.vendedor WHERE tenant_id = $1', [T]))[0]!.i).toBe(true);
    await carregar(T, 'gravar', [{ nome: 'vendedor.csv', conteudo: vend('sim') }]);
    expect((await admin('SELECT deleted_at IS NOT NULL AS i FROM cadastros.vendedor WHERE tenant_id = $1', [T]))[0]!.i).toBe(false);
  }, 120_000);
  it('RN-CAD-09/RN-CAD-15: reativar pela carga um cartão legado sem parcelas deriva parcelas_cartao dos prazos gravados e mantém o prazo médio nulo (Incompleto)', async () => {
    const T = await criarTenant(efemero.admin, 'carga-g', ['cadastros']);
    await admin(
      `INSERT INTO cadastros.condicao_pagamento (tenant_id, codigo, descricao, forma_tpag, prazos_dias, deleted_at, external_id, forma_external_id, forma_codigo, forma_nome)
       VALUES ($1, 'CC1', 'Cartão antigo', '03', '{30,60}', now(), 'PZ-CC1', 'FP-CC', 'CARTAO', 'Cartão')`,
      [T],
    );
    const csv = 'external_id;codigo;parcelas_dias;prazo_medio_dias;forma_codigo;forma_nome;forma_external_id;ativo\nPZ-CC1;CC1;;;CARTAO;Cartão;FP-CC;sim\n';
    const r = await carregar(T, 'gravar', [{ nome: 'condicoes_pagamento.csv', conteudo: csv }]);
    expect(r.status).toBe(200);
    expect(r.rel.erros).toEqual([]);
    expect((await admin('SELECT deleted_at IS NOT NULL AS i, parcelas_cartao, prazo_medio_dias FROM cadastros.condicao_pagamento WHERE tenant_id = $1', [T]))[0]).toEqual({ i: false, parcelas_cartao: 2, prazo_medio_dias: null });
  }, 120_000);
  it('RN-CAD-15/RN-CAD-16: a carga grava o prazo médio do prazo e do cliente no PostgreSQL real; à vista com prazo médio 5 vira erro de linha', async () => {
    const T = await criarTenant(efemero.admin, 'carga-pm', ['cadastros']);
    await carregar(T, 'gravar');
    const cond = await admin('SELECT external_id, prazo_medio_dias FROM cadastros.condicao_pagamento WHERE tenant_id = $1 ORDER BY external_id', [T]);
    expect(cond.map((c) => [c.external_id, c.prazo_medio_dias])).toEqual([['PZ-EX-01', 30], ['PZ-EX-02', 45], ['PZ-EX-03', 0]]);
    const cli = readFileSync(join(pasta, 'cliente.csv'), 'utf8').split('\n');
    const cab = `${cli[0]};prazo_medio_dias`;
    const com = [cab, ...cli.slice(1).filter((l) => l.trim() !== '').map((l) => `${l};60`)].join('\n');
    const r = await carregar(T, 'gravar', [{ nome: 'cliente.csv', conteudo: com }]);
    expect(r.rel.erros).toEqual([]);
    expect((await admin('SELECT DISTINCT prazo_medio_dias FROM cadastros.cliente WHERE tenant_id = $1', [T])).map((c) => c.prazo_medio_dias)).toEqual([60]);
    const ruim = 'external_id;codigo;parcelas_dias;prazo_medio_dias;forma_codigo;forma_nome;forma_external_id\nPZ-AV;AV9;0;5;PIX;Pix Exemplo;FP-EX-02\n';
    const e = await carregar(T, 'gravar', [{ nome: 'condicoes_pagamento.csv', conteudo: ruim }]);
    expect(e.rel.erros).toEqual([expect.objectContaining({ codigo: 'RN-CAD-15', campo: 'prazo_medio_dias' })]);
  }, 120_000);
  it('RN-CAD-09: o 23514 real dos CHECKs 0017/0019 (gravação que burla o domain) vira 422 RN-CAD-09 e a transação segue utilizável', async () => {
    const T = await criarTenant(efemero.admin, 'carga-h', ['cadastros']);
    const tentar = (dados: Record<string, unknown>) =>
      app.comTenant(T, async (tx) => repositoriosSql(tx).condicoesPagamento.inserir({ codigo: 'H1', descricao: 'H', ...dados } as never).catch((e: unknown) => e));
    for (const dados of [{ forma_tpag: '01', prazos_dias: [0], parcelas_cartao: 3 }, { forma_tpag: '03', prazos_dias: [30], parcelas_cartao: null }]) {
      const e = (await tentar(dados)) as { status?: number; codigo?: string };
      expect({ status: e.status, codigo: e.codigo }).toEqual({ status: 422, codigo: 'RN-CAD-09' });
    }
  }, 120_000);
  it('RN-CAD-11: preço antes do produto, em lotes separados: o item herdado recebe o desconto do produto e o próprio fica', async () => {
    const T = await criarTenant(efemero.admin, 'carga-desc', ['cadastros']);
    const sem = fixture(['produto.csv', 'preco.csv']);
    const prod = fixture().filter((a) => a.nome === 'produto.csv')[0]!;
    const semDesconto = { nome: 'produto.csv', conteudo: prod.conteudo.toString().replace(';12,5;', ';;') };
    const preco = fixture().filter((a) => a.nome === 'preco.csv')[0]!;
    await carregar(T, 'gravar', sem.filter((a) => a.nome === 'filial.csv'));
    await carregar(T, 'gravar', [semDesconto]);
    await carregar(T, 'gravar', [preco]);
    await admin("UPDATE cadastros.tabela_preco_item SET desconto_maximo_bp = 300, desconto_herdado = false WHERE tenant_id = $1 AND external_id = 'PR-EX-02'", [T]);
    const r = await carregar(T, 'gravar', [prod]);
    expect(r.rel.erros).toEqual([]);
    const d = await admin('SELECT external_id, desconto_maximo_bp, desconto_herdado FROM cadastros.tabela_preco_item WHERE tenant_id = $1 ORDER BY external_id', [T]);
    expect(d.map((l) => [l.external_id, l.desconto_maximo_bp, l.desconto_herdado])).toEqual([['PR-EX-01', 1250, true], ['PR-EX-02', 300, false]]);
    expect(r.eventos.filter((e) => e.nome === 'cadastros.preco.alterado@1')).toHaveLength(1);
  }, 120_000);
});
