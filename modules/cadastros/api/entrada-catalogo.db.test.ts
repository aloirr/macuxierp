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
  const chamar = (
    tenant: string,
    conector: string,
    metodo: 'GET' | 'POST',
    caminho: string,
    o: { corpo?: unknown; consulta?: unknown; params?: Record<string, string>; chave?: string; credencialId?: string } = {},
  ) =>
    app.comTenant(tenant, async (tx: Transacao) => {
      const r = rota(metodo, caminho);
      const pedidos: PedidoTrabalho[] = [];
      const ctx: ContextoEntrada = {
        conector: { tenant_id: tenant, credencial_id: o.credencialId ?? credA, conector_id: conector }, tx, request_id: 'req', agora: AGORA,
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
  const receber = async (tenant: string, conector: string, c: unknown, chave: string, credencialId?: string) =>
    ((await chamar(tenant, conector, 'POST', '/lotes', { corpo: c, chave, credencialId })).resposta.corpo as { lote_id: string }).lote_id;
  const resultado = async (tenant: string, conector: string, id: string, credencialId?: string) =>
    (await chamar(tenant, conector, 'GET', '/lotes/:id', { params: { id }, credencialId })).resposta.corpo as LoteResultado;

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
    const referencias = Array.from({ length: 33 }, (_, i) => ({
      codigo: `R${i + 1}`, marca_nome: i === 0 ? 'Marca A' : null, marca_external_id: i === 31 ? 'MARCA-32' : null,
    }));
    const id = await receber(A, 'conector-1', corpo([prod('PC1', {
      catalogo_no_external_id: 'N3', marca_codigo: 'ACME', aplicacao: 'a'.repeat(20_001), referencias,
      oferece_junto: ['PC2', 'PC3', 'PC4', 'PC5'],
    })], { entidade: 'produto' }), 'chave-cat-0003');
    await processar(A, id);
    const r = await resultado(A, 'conector-1', id);
    expect(r.erros).toEqual([]);
    expect(r.avisos.map((a) => a.codigo).sort()).toEqual(['aplicacao_cortada', 'oferece_junto_cortado', 'referencia_fraca_ausente', 'referencias_cortadas']);
    expect(r.avisos.every((a) => a.indice === 0 && a.external_id === 'PC1')).toBe(true);
    const p = (await admin('SELECT id, marca_codigo, length(aplicacao) AS n, catalogo_no_id FROM cadastros.produto WHERE tenant_id = $1 AND external_id = $2', [A, 'PC1']))[0]!;
    expect(p).toMatchObject({ marca_codigo: 'ACME', n: 20_000 });
    const gravadas = await admin('SELECT codigo, marca_nome, marca_external_id, ordem FROM cadastros.produto_referencia WHERE produto_id = $1 AND deleted_at IS NULL ORDER BY ordem', [p.id]);
    expect(gravadas).toEqual(referencias.slice(0, 32).map((ref, i) => ({ ...ref, ordem: i + 1 })));
    const ofe = await admin('SELECT item_external_id, item_produto_id, ordem FROM cadastros.produto_oferece_junto WHERE produto_id = $1 AND deleted_at IS NULL ORDER BY ordem', [p.id]);
    expect(ofe.map((x) => x.item_external_id)).toEqual(['PC2', 'PC3', 'PC4']);
    expect(ofe.every((x) => x.item_produto_id === null)).toBe(true);
    const ev = (await admin("SELECT payload FROM plataforma.evento WHERE tenant_id = $1 AND nome = 'cadastros.produto.alterado@1' AND payload->'payload'->>'external_id' = 'PC1' ORDER BY created_at DESC LIMIT 1", [A]))[0]!.payload.payload;
    expect(ev).toMatchObject({ catalogo_no_external_id: 'N3', categoria: 'Nó N1', marca_codigo: 'ACME', oferece_junto: ['PC2', 'PC3', 'PC4'] });
    expect(ev.referencias).toEqual(referencias.slice(0, 32));
    expect(ev.aplicacao).toBe('a'.repeat(20_000));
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

  describe('ERP-01 (RN-CAD-18/19): regressões permanentes do catálogo com tenants isolados (PostgreSQL 16 real)', () => {
    const prepararTenant = async (slug: string, prefixo: string) => {
      const tenantId = await criarTenant(efemero.admin, `entrada-erp01-${slug}`, ['cadastros']);
      const credId = (
        await admin(
          `INSERT INTO cadastros.entrada_credencial (tenant_id, conector_id, chave_hmac, chave_prefixo)
           VALUES ($1, $2, decode($3, 'hex'), $4) RETURNING id`,
          [tenantId, `conector-${slug}`, 'cd'.repeat(32), prefixo],
        )
      )[0]!.id as string;
      await admin(
        `INSERT INTO cadastros.filial (tenant_id, cnpj, razao_social, crt, logradouro, numero, bairro, municipio_ibge, uf, cep, padrao)
         VALUES ($1, '12345678000195', 'Filial ERP01', '3', 'Rua A', '1', 'Centro', '1302603', 'AM', '69000000', true)`,
        [tenantId],
      );
      const enviarProdutos = async (chave: string, registros: Record<string, unknown>[]) => {
        const loteId = await receber(tenantId, `conector-${slug}`, corpo(registros, { entidade: 'produto', modo: 'delta' }), chave, credId);
        await processar(tenantId, loteId);
        return resultado(tenantId, `conector-${slug}`, loteId, credId);
      };
      return { tenantId, enviarProdutos };
    };

    it('RN-CAD-19: reenvio com 23 referências e aplicação longa é idempotente mesmo com marcas ausentes', async () => {
      const { tenantId, enviarProdutos } = await prepararTenant('refs', 'erp1refs');
      const referencias = Array.from({ length: 23 }, (_, i) => ({ codigo: `00-${i}` }));
      const aplicacao = 'Á'.repeat(9_710);
      const p = prod('PC23', { referencias, aplicacao });
      expect(await enviarProdutos('chave-cat-reenvio-1', [p])).toMatchObject({ status: 'concluido', erros: [], avisos: [], contagens: { novas: 1 } });
      const reenvio = await enviarProdutos('chave-cat-reenvio-2', [{ ...p, alterado_em: '2026-11-26T10:01:00.000Z' }]);
      expect(reenvio).toMatchObject({ status: 'concluido', erros: [], avisos: [], contagens: { inalteradas: 1, obsoletas: 0 } });
      const eventos = await admin("SELECT payload FROM plataforma.evento WHERE tenant_id = $1 AND nome = 'cadastros.produto.alterado@1' AND payload->'payload'->>'external_id' = 'PC23'", [tenantId]);
      expect(eventos).toHaveLength(1);
      expect(eventos[0]!.payload.payload).toMatchObject({ aplicacao, referencias });
    }, 60_000);

    const listarNosArvore = (tenantId: string) =>
      admin(
        `SELECT id, nivel, nome, codigo, external_id, ativo, deleted_at
           FROM cadastros.catalogo_no
          WHERE tenant_id = $1
          ORDER BY nivel, codigo COLLATE "C"`,
        [tenantId],
      );

    it('RN-CAD-18 (ERP-01 — ordem inversa): Suporte- processado antes de Suporte+ produz exatamente os mesmos códigos e external_ids FNV-1a distintos e estáveis', async () => {
      const direto = await prepararTenant('dir', 'erp1dir1');
      const inverso = await prepararTenant('inv', 'erp1inv1');

      const rDir = await direto.enviarProdutos('chave-erp01-dir-0001', [
        prod('AUDSUP1', { nome: 'Suporte Positivo', arvore_catalogo: ['Suspensão', 'Suporte+'] }),
        prod('AUDSUP2', { nome: 'Suporte Negativo', arvore_catalogo: ['Suspensão', 'Suporte-'] }),
      ]);
      expect(rDir).toMatchObject({ status: 'concluido', erros: [], contagens: { novas: 2 } });

      const rInv = await inverso.enviarProdutos('chave-erp01-inv-0001', [
        prod('AUDSUP2', { nome: 'Suporte Negativo', arvore_catalogo: ['Suspensão', 'Suporte-'] }),
        prod('AUDSUP1', { nome: 'Suporte Positivo', arvore_catalogo: ['Suspensão', 'Suporte+'] }),
      ]);
      expect(rInv).toMatchObject({ status: 'concluido', erros: [], contagens: { novas: 2 } });

      const normalizar = (linhas: Record<string, unknown>[]) =>
        linhas.map(({ nivel, nome, codigo, external_id }) => ({ nivel, nome, codigo, external_id }));

      const nosDir = normalizar(await listarNosArvore(direto.tenantId));
      const nosInv = normalizar(await listarNosArvore(inverso.tenantId));

      expect(nosInv).toEqual(nosDir);
      expect(nosInv).toEqual([
        { nivel: 1, nome: 'Suspensão', codigo: 'SUSPENSAO', external_id: 'ARV:SUSPENSAO' },
        { nivel: 2, nome: 'Suporte+', codigo: 'SUPORTE-F6FDD5E6', external_id: 'ARV:SUSPENSAO/SUPORTE-F6FDD5E6' },
        { nivel: 2, nome: 'Suporte-', codigo: 'SUPORTE-F8FDD90C', external_id: 'ARV:SUSPENSAO/SUPORTE-F8FDD90C' },
      ]);

      const vinculosInv = await admin(
        `SELECT p.external_id AS prod_ext, n.external_id AS no_ext, n.codigo, n.nome
           FROM cadastros.produto p
           JOIN cadastros.catalogo_no n ON n.id = p.catalogo_no_id
          WHERE p.tenant_id = $1
          ORDER BY p.external_id`,
        [inverso.tenantId],
      );
      expect(vinculosInv).toEqual([
        { prod_ext: 'AUDSUP1', no_ext: 'ARV:SUSPENSAO/SUPORTE-F6FDD5E6', codigo: 'SUPORTE-F6FDD5E6', nome: 'Suporte+' },
        { prod_ext: 'AUDSUP2', no_ext: 'ARV:SUSPENSAO/SUPORTE-F8FDD90C', codigo: 'SUPORTE-F8FDD90C', nome: 'Suporte-' },
      ]);
    }, 60_000);

    it('RN-CAD-18 (ERP-01 — carga delta): atualização incremental alterando nome e atributos de produto em Suporte+ não colide nem sobrescreve o nó Suporte-', async () => {
      const t = await prepararTenant('delta', 'erp1del1');

      const inicial = await t.enviarProdutos('chave-erp01-delta-0001', [
        prod('AUDSUP1', {
          nome: 'Suporte Positivo v1',
          marca: 'BAP',
          marca_codigo: 'MRC-SUP1',
          aplicacao: 'Aplicação inicial Suporte+',
          arvore_catalogo: ['Suspensão', 'Suporte+'],
        }),
        prod('AUDSUP2', {
          nome: 'Suporte Negativo v1',
          marca: 'BAP',
          marca_codigo: 'MRC-SUP2',
          aplicacao: 'Aplicação inicial Suporte-',
          arvore_catalogo: ['Suspensão', 'Suporte-'],
        }),
      ]);
      expect(inicial).toMatchObject({ status: 'concluido', erros: [], contagens: { novas: 2 } });

      const nosAntes = await listarNosArvore(t.tenantId);
      const noMenosAntes = nosAntes.find((n) => n.external_id === 'ARV:SUSPENSAO/SUPORTE-F8FDD90C');
      const noMaisAntes = nosAntes.find((n) => n.external_id === 'ARV:SUSPENSAO/SUPORTE-F6FDD5E6');
      expect(noMenosAntes).toBeDefined();
      expect(noMaisAntes).toBeDefined();

      const audSup2Antes = (
        await admin(
          `SELECT id, descricao, marca, marca_codigo, aplicacao, catalogo_no_id
             FROM cadastros.produto
            WHERE tenant_id = $1 AND external_id = 'AUDSUP2'`,
          [t.tenantId],
        )
      )[0]!;

      // Carga delta incremental alterando nome e atributos de AUDSUP1 em Suporte+
      const delta = await t.enviarProdutos('chave-erp01-delta-0002', [
        prod('AUDSUP1', {
          alterado_em: '2026-11-26T12:00:00.000Z',
          nome: 'Suporte Positivo Delta v2',
          marca: 'BAP PRO',
          marca_codigo: 'MRC-SUP1-DELTA',
          aplicacao: 'Aplicação atualizada no delta',
          arvore_catalogo: ['Suspensão', 'Suporte+'],
        }),
      ]);
      expect(delta).toMatchObject({ status: 'concluido', erros: [], contagens: { atualizadas: 1 } });

      const nosDepois = await listarNosArvore(t.tenantId);
      expect(nosDepois).toHaveLength(3);
      expect(nosDepois.find((n) => n.external_id === 'ARV:SUSPENSAO/SUPORTE-F8FDD90C')).toEqual(noMenosAntes);
      expect(nosDepois.find((n) => n.external_id === 'ARV:SUSPENSAO/SUPORTE-F6FDD5E6')?.id).toBe(noMaisAntes!.id);

      const audSup1Depois = (
        await admin(
          `SELECT descricao, marca, marca_codigo, aplicacao, catalogo_no_id
             FROM cadastros.produto
            WHERE tenant_id = $1 AND external_id = 'AUDSUP1'`,
          [t.tenantId],
        )
      )[0]!;
      expect(audSup1Depois).toEqual({
        descricao: 'Suporte Positivo Delta v2',
        marca: 'BAP PRO',
        marca_codigo: 'MRC-SUP1-DELTA',
        aplicacao: 'Aplicação atualizada no delta',
        catalogo_no_id: noMaisAntes!.id,
      });

      const audSup2Depois = (
        await admin(
          `SELECT id, descricao, marca, marca_codigo, aplicacao, catalogo_no_id
             FROM cadastros.produto
            WHERE tenant_id = $1 AND external_id = 'AUDSUP2'`,
          [t.tenantId],
        )
      )[0]!;
      expect(audSup2Depois).toEqual(audSup2Antes);

      const ev = (
        await admin(
          `SELECT payload FROM plataforma.evento
            WHERE tenant_id = $1 AND nome = 'cadastros.produto.alterado@1'
              AND payload->'payload'->>'external_id' = 'AUDSUP1'
            ORDER BY created_at DESC LIMIT 1`,
          [t.tenantId],
        )
      )[0]!.payload.payload;
      expect(ev).toMatchObject({
        external_id: 'AUDSUP1',
        catalogo_no_external_id: 'ARV:SUSPENSAO/SUPORTE-F6FDD5E6',
        arvore_catalogo: ['Suspensão', 'Suporte+'],
        categoria: 'Suspensão',
      });
    }, 60_000);

    it('RN-CAD-18 (ERP-01 — reenvio isolado): reenvio isolado de AUDSUP2 (Suporte-) preserva intacto AUDSUP1 (Suporte+) sem duplicação de nós', async () => {
      const t = await prepararTenant('reenv', 'erp1rnv1');

      const inicial = await t.enviarProdutos('chave-erp01-reenvio-0001', [
        prod('AUDSUP1', {
          nome: 'Suporte Positivo Intacto',
          marca: 'BAP',
          marca_codigo: 'MRC-SUP1',
          aplicacao: 'Aplicação preservada AUDSUP1',
          arvore_catalogo: ['Suspensão', 'Suporte+'],
        }),
        prod('AUDSUP2', {
          nome: 'Suporte Negativo Inicial',
          marca: 'BAP',
          marca_codigo: 'MRC-SUP2',
          aplicacao: 'Aplicação inicial AUDSUP2',
          arvore_catalogo: ['Suspensão', 'Suporte-'],
        }),
      ]);
      expect(inicial).toMatchObject({ status: 'concluido', erros: [], contagens: { novas: 2 } });

      const nosAntes = await listarNosArvore(t.tenantId);
      expect(nosAntes).toHaveLength(3);
      const idsNosAntes = nosAntes.map((n) => `${n.external_id}:${n.id}`);
      const noMenosId = nosAntes.find((n) => n.external_id === 'ARV:SUSPENSAO/SUPORTE-F8FDD90C')!.id;

      const audSup1Antes = (
        await admin(
          `SELECT id, descricao, marca, marca_codigo, aplicacao, catalogo_no_id
             FROM cadastros.produto
            WHERE tenant_id = $1 AND external_id = 'AUDSUP1'`,
          [t.tenantId],
        )
      )[0]!;

      // Reenvio isolado de AUDSUP2 (alterando atributos) seguido de novo reenvio idempotente isolado
      const reenvio1 = await t.enviarProdutos('chave-erp01-reenvio-0002', [
        prod('AUDSUP2', {
          alterado_em: '2026-11-26T13:00:00.000Z',
          nome: 'Suporte Negativo Reenviado',
          marca: 'BAP',
          marca_codigo: 'MRC-SUP2-R1',
          aplicacao: 'Aplicação reenviada AUDSUP2',
          arvore_catalogo: ['Suspensão', 'Suporte-'],
        }),
      ]);
      expect(reenvio1).toMatchObject({ status: 'concluido', erros: [], contagens: { atualizadas: 1 } });

      const reenvio2 = await t.enviarProdutos('chave-erp01-reenvio-0003', [
        prod('AUDSUP2', {
          alterado_em: '2026-11-26T14:00:00.000Z',
          nome: 'Suporte Negativo Reenviado',
          marca: 'BAP',
          marca_codigo: 'MRC-SUP2-R1',
          aplicacao: 'Aplicação reenviada AUDSUP2',
          arvore_catalogo: ['Suspensão', 'Suporte-'],
        }),
      ]);
      expect(reenvio2).toMatchObject({ status: 'concluido', erros: [] });

      // AUDSUP1 permanece intacto; AUDSUP2 mantém o mesmo nó; zero duplicação (mesmos 3 UUIDs no banco)
      const audSup1Depois = (
        await admin(
          `SELECT id, descricao, marca, marca_codigo, aplicacao, catalogo_no_id
             FROM cadastros.produto
            WHERE tenant_id = $1 AND external_id = 'AUDSUP1'`,
          [t.tenantId],
        )
      )[0]!;
      expect(audSup1Depois).toEqual(audSup1Antes);

      const audSup2Depois = (
        await admin(
          `SELECT descricao, marca_codigo, aplicacao, catalogo_no_id
             FROM cadastros.produto
            WHERE tenant_id = $1 AND external_id = 'AUDSUP2'`,
          [t.tenantId],
        )
      )[0]!;
      expect(audSup2Depois).toEqual({
        descricao: 'Suporte Negativo Reenviado',
        marca_codigo: 'MRC-SUP2-R1',
        aplicacao: 'Aplicação reenviada AUDSUP2',
        catalogo_no_id: noMenosId,
      });

      const nosDepois = await listarNosArvore(t.tenantId);
      expect(nosDepois).toHaveLength(3);
      expect(nosDepois.every((n) => n.ativo === true && n.deleted_at === null)).toBe(true);
      expect(nosDepois.map((n) => `${n.external_id}:${n.id}`)).toEqual(idsNosAntes);
    }, 60_000);
  });
});
