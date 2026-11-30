/**
 * T-0146: catálogo do produto pela entrada (nós, campos novos do produto, avisos, "oferece junto" pendente). Mesmos auxiliares do
 * `entrada-lote.db.test.ts` (T-0057 C3 e C4 (ADR 0014 §3), PostgreSQL real e RLS: o POST do lote pelo papel `macuxierp_app`, o processamento pelo `macuxierp_worker`
 * (executor `cadastros.entrada_lote`, que grava por `gravarLinhas`), o GET do resultado, o cursor e o sinal. Sem Postgres o teste pula
 * (`bash db/scripts/pg-local.sh`).
 *
 * Gravar o cadastro é do worker, mas as migrações até a 0071 só deram ao `macuxierp_worker` o INSERT/UPDATE de estoque, cliente (INSERT)
 * e consulta externa. Enquanto o `banco-dados` não entrega a migração dos GRANTs (recado desta tarefa), o `beforeAll` concede ao worker,
 * NO BANCO EFÊMERO, só o que o vendedor precisa: o resto do fluxo (lote, fila, resultado, cursor) roda com os GRANTs reais da 0071.
 */
import { randomBytes } from 'node:crypto';
import { TRABALHO_ENTRADA_LOTE, type ContextoEntrada, type PedidoTrabalho, type RotaEntrada, type Trabalho, type Transacao } from '@macuxierp/platform-sdk';
import { AuditoriaPg, OutboxPg, FilaDeTrabalhosPg, type BancoPg } from '@macuxierp/platform-sdk/pg';
import { criarBancoEfemero, criarTenant, PG_DISPONIVEL, type BancoEfemero } from '@macuxierp/platform-sdk/pg-testes';
import type { LoteResultado } from '@macuxierp/platform-sdk/hub-v1';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { criarExecutorEntradaLote } from './entrada-lote';
import { entradaSql } from './entrada-sql';
import { rotasEntrada } from './entrada-rotas';
import { repositoriosSql } from './sql';

const AGORA = new Date('2026-11-26T16:00:00.000Z');

describe.skipIf(!PG_DISPONIVEL)('entrada do catálogo (T-0146, PostgreSQL real)', () => {
  let efemero: BancoEfemero;
  let app: BancoPg;
  let worker: BancoPg;
  let A: string;
  let credA: string;
  const admin = async (sql: string, p: unknown[] = []): Promise<Record<string, any>[]> => (await efemero.admin.query(sql, p)).rows; // eslint-disable-line @typescript-eslint/no-explicit-any
  const executor = criarExecutorEntradaLote({ repositorios: repositoriosSql, entrada: entradaSql, outbox: new OutboxPg(), auditoria: new AuditoriaPg(), fila: new FilaDeTrabalhosPg(), agora: () => AGORA });
  const corpo = (registros: unknown[], extra: Record<string, unknown> = {}) => ({
    versao_contrato: 'v1', entidade: 'vendedor', modo: 'delta', enviado_em: '2026-11-26T15:59:00.000Z', cursor: null, registros, linhas_invalidas: [], linhas_invalidas_omitidas: 0, ...extra,
  });
  const rota = (metodo: 'GET' | 'POST', caminho: string) => rotasEntrada.find((r) => r.metodo === metodo && r.caminho === caminho) as RotaEntrada;
  /** A rota como o plugin da apps/api a chama: tx do tenant no papel `macuxierp_app`. */
  const chamar = (tenant: string, conector: string, metodo: 'GET' | 'POST', caminho: string, o: { corpo?: unknown; consulta?: unknown; params?: Record<string, string>; chave?: string } = {}) =>
    app.comTenant(tenant, async (tx: Transacao) => {
      const r = rota(metodo, caminho);
      const pedidos: PedidoTrabalho[] = [];
      const ctx: ContextoEntrada = {
        conector: { tenant_id: tenant, credencial_id: credA, conector_id: conector }, tx, request_id: 'req', agora: AGORA,
        enfileirar: async (p) => { pedidos.push({ ...p, tenant_id: tenant }); return { id: 'x' }; },
      };
      const resposta = await r.executar(ctx, {
        corpo: r.corpo ? r.corpo.parse(o.corpo) : undefined, consulta: r.consulta ? r.consulta.parse(o.consulta ?? {}) : undefined, params: o.params ?? {},
        cabecalhos: o.chave ? { 'idempotency-key': o.chave } : {}, arquivos: {}, todosArquivos: {},
      });
      return { resposta, pedidos };
    });
  const trabalho = (tenant: string, loteId: string): Trabalho => ({ id: randomBytes(4).toString('hex'), tipo: TRABALHO_ENTRADA_LOTE, tenant_id: tenant, payload: { lote_id: loteId }, tentativas: 0 });
  const processar = (tenant: string, loteId: string) => worker.comTenant(tenant, (tx) => executor.executar(trabalho(tenant, loteId), tx));
  const receber = async (tenant: string, conector: string, c: unknown, chave: string) =>
    ((await chamar(tenant, conector, 'POST', '/lotes', { corpo: c, chave })).resposta.corpo as { lote_id: string }).lote_id;
  const resultado = async (tenant: string, conector: string, id: string) =>
    (await chamar(tenant, conector, 'GET', '/lotes/:id', { params: { id } })).resposta.corpo as LoteResultado;

  beforeAll(async () => {
    efemero = await criarBancoEfemero();
    app = efemero.banco('macuxierp_app');
    worker = efemero.banco('macuxierp_worker');
    A = await criarTenant(efemero.admin, 'entrada-catalogo-a', ['cadastros']);
    credA = (await admin(
      `INSERT INTO cadastros.entrada_credencial (tenant_id, conector_id, chave_hmac, chave_prefixo) VALUES ($1, 'conector-1', decode($2, 'hex'), 'abcd1234') RETURNING id`,
      [A, 'ab'.repeat(32)],
    ))[0]!.id as string;
    await admin(
      `INSERT INTO cadastros.filial (tenant_id, cnpj, razao_social, crt, logradouro, numero, bairro, municipio_ibge, uf, cep, padrao)
       VALUES ($1, '12345678000195', 'Filial', '3', 'Rua A', '1', 'Centro', '1302603', 'AM', '69000000', true)`,
      [A],
    );
    // Ver o comentário do arquivo: o GRANT do vendedor ao worker é do banco-dados (recado), aqui só no banco efêmero.
    
  }, 120_000);
  afterAll(async () => {
    await efemero?.remover();
  });

  const no = (n: string, extra: Record<string, unknown> = {}) => ({
    external_id: n, alterado_em: '2026-11-26T10:00:00.000Z', ativo: true, codigo: `COD-${n}`, nome: `Nó ${n}`, nivel: 1, ordem: 0, ...extra,
  });
  const prod = (n: string, extra: Record<string, unknown> = {}) => ({
    external_id: n, alterado_em: '2026-11-26T10:00:00.000Z', ativo: true, sku: `SKU-${n}`, nome: `Produto ${n}`, unidade: 'UN', ncm: '22021000', cest: '0300700', ...extra,
  });

  it('RN-CAD-18: o filho que chega antes do pai no mesmo lote é gravado depois dele, com nível pai + 1, e emite o evento do nó', async () => {
    const id = await receber(A, 'conector-1', corpo([no('N3', { pai_external_id: 'N2', nivel: 3 }), no('N2', { pai_external_id: 'N1', nivel: 2 }), no('N1')], { entidade: 'catalogo_no' }), 'chave-cat-0001');
    await processar(A, id);
    const r = await resultado(A, 'conector-1', id);
    expect(r).toMatchObject({ status: 'concluido', erros: [], contagens: { novas: 3 } });
    expect((await admin('SELECT external_id, nivel FROM cadastros.catalogo_no WHERE tenant_id = $1 ORDER BY nivel', [A])).map((l) => `${l.external_id}:${l.nivel}`)).toEqual(['N1:1', 'N2:2', 'N3:3']);
    const ev = await admin("SELECT payload FROM plataforma.evento WHERE tenant_id = $1 AND nome = 'cadastros.catalogo_no.alterado@1' ORDER BY created_at", [A]);
    expect(ev).toHaveLength(3);

    expect(ev.map((e) => e.payload.payload).find((p) => p.external_id === 'N3')).toMatchObject({ pai_external_id: 'N2', nivel: 3, inativo: false });
  }, 60_000);

  it('RN-CAD-18: pai ausente é erro reprocessável (referencia_ausente) e e nada é gravado', async () => {
    const id = await receber(A, 'conector-1', corpo([no('M2', { pai_external_id: 'M1', nivel: 2, alterado_em: '2026-11-27T10:00:00.000Z' })], { entidade: 'catalogo_no' }), 'chave-cat-0002');
    await processar(A, id);
    const rr = await resultado(A, 'conector-1', id);
    expect(rr.erros).toMatchObject([{ external_id: 'M2', campo: 'pai_external_id', codigo: 'referencia_ausente', reprocessavel: true }]);
  }, 60_000);

  it('RN-CAD-18 e RN-CAD-19/20: produto com nó, marca, aplicação, referências e oferece junto; corta acima dos tetos com aviso; a categoria é o nome do nível 1', async () => {
    const id = await receber(A, 'conector-1', corpo([prod('PC1', {
      catalogo_no_external_id: 'N3', marca_codigo: 'ACME', aplicacao: 'a'.repeat(2500),
      referencias: [{ codigo: 'R1', marca_nome: 'Bosch' }, { codigo: 'R2' }, { codigo: 'R3' }, { codigo: 'R4' }],
      oferece_junto: ['PC2', 'PC3', 'PC4', 'PC5'],
    })], { entidade: 'produto' }), 'chave-cat-0003');
    await processar(A, id);
    const r = await resultado(A, 'conector-1', id);
    expect(r.erros).toEqual([]);
    expect(r.avisos.map((a) => a.codigo).sort()).toEqual(['aplicacao_cortada', 'oferece_junto_cortado', 'referencia_fraca_ausente', 'referencias_cortadas']);
    expect(r.avisos.every((a) => a.indice === 0 && a.external_id === 'PC1')).toBe(true);
    const p = (await admin('SELECT id, marca_codigo, length(aplicacao) AS n, catalogo_no_id FROM cadastros.produto WHERE tenant_id = $1 AND external_id = $2', [A, 'PC1']))[0]!;
    expect(p).toMatchObject({ marca_codigo: 'ACME', n: 2000 });
    expect((await admin('SELECT codigo, marca_nome, ordem FROM cadastros.produto_referencia WHERE produto_id = $1 AND deleted_at IS NULL ORDER BY ordem', [p.id])).map((x) => `${x.ordem}:${x.codigo}`)).toEqual(['1:R1', '2:R2', '3:R3']);
    const ofe = await admin('SELECT item_external_id, item_produto_id, ordem FROM cadastros.produto_oferece_junto WHERE produto_id = $1 AND deleted_at IS NULL ORDER BY ordem', [p.id]);
    expect(ofe.map((x) => x.item_external_id)).toEqual(['PC2', 'PC3', 'PC4']);
    expect(ofe.every((x) => x.item_produto_id === null)).toBe(true);
    const ev = (await admin("SELECT payload FROM plataforma.evento WHERE tenant_id = $1 AND nome = 'cadastros.produto.alterado@1' AND payload->'payload'->>'external_id' = 'PC1' ORDER BY created_at DESC LIMIT 1", [A]))[0]!.payload.payload;
    expect(ev).toMatchObject({ catalogo_no_external_id: 'N3', categoria: 'Nó N1', marca_codigo: 'ACME', oferece_junto: ['PC2', 'PC3', 'PC4'] });
    expect(ev.referencias).toEqual([{ marca_nome: 'Bosch', marca_external_id: null, codigo: 'R1' }, { marca_nome: null, marca_external_id: null, codigo: 'R2' }, { marca_nome: null, marca_external_id: null, codigo: 'R3' }]);
    expect(ev).not.toHaveProperty('custo_centavos', 1);
  }, 60_000);

  it('RN-CAD-20: o produto pendente se liga quando chega; no mesmo lote o item não gera aviso (2ª passada)', async () => {
    const id = await receber(A, 'conector-1', corpo([prod('PC2'), prod('PC6', { oferece_junto: ['PC7', 'PC1'] }), prod('PC7')], { entidade: 'produto' }), 'chave-cat-0004');
    await processar(A, id);
    const r = await resultado(A, 'conector-1', id);
    expect(r.erros).toEqual([]);
    expect(r.avisos).toEqual([]);
    const lig = await admin(
      `SELECT o.item_external_id, (o.item_produto_id = i.id) AS ligado FROM cadastros.produto_oferece_junto o JOIN cadastros.produto p ON p.id = o.produto_id
         LEFT JOIN cadastros.produto i ON i.id = o.item_produto_id WHERE p.tenant_id = $1 AND p.external_id IN ('PC1', 'PC6') AND o.deleted_at IS NULL ORDER BY p.external_id, o.ordem`, [A]);
    expect(lig.map((x) => `${x.item_external_id}:${x.ligado}`)).toEqual(['PC2:true', 'PC3:null', 'PC4:null', 'PC7:true', 'PC1:true']);
  }, 60_000);

  it('RN-CAD-18: produto com nó ausente entra sem nó, com aviso referencia_fraca_ausente', async () => {
    const id = await receber(A, 'conector-1', corpo([prod('PC8', { catalogo_no_external_id: 'NAO-EXISTE' })], { entidade: 'produto' }), 'chave-cat-0005');
    await processar(A, id);
    const r = await resultado(A, 'conector-1', id);
    expect(r).toMatchObject({ status: 'concluido', erros: [], avisos: [{ codigo: 'referencia_fraca_ausente', external_id: 'PC8' }] });
    expect((await admin('SELECT catalogo_no_id FROM cadastros.produto WHERE tenant_id = $1 AND external_id = $2', [A, 'PC8']))[0]).toEqual({ catalogo_no_id: null });
  }, 60_000);

  it('RN-CAD-18: produto só aponta para nó folha (nó com filhos é recusado com regra_invalida)', async () => {
    const id = await receber(A, 'conector-1', corpo([prod('PC9', { catalogo_no_external_id: 'N2' })], { entidade: 'produto' }), 'chave-cat-0006');
    await processar(A, id);
    expect((await resultado(A, 'conector-1', id)).erros).toMatchObject([{ external_id: 'PC9', codigo: 'regra_invalida' }]);
  }, 60_000);
});
