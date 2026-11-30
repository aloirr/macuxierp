/**
 * T-0146 (migração 0096): catálogo do produto publicado ao Hub do Macuxi FDV. cadastros.catalogo_no (árvore, nível 1 a
 * 8, filho = pai + 1 pelo gatilho adiado catalogo_no_nivel), colunas novas do produto, cadastros.produto_referencia e
 * cadastros.produto_oferece_junto (até 3, RN-CAD-20); RLS (sem FORCE, premissa) e grants; catalogo_no no domínio
 * integracao_fdv.entidade_hub; exclusão física do produto (zerar); reexecução (docs/banco/README.md, "Catálogo do
 * produto (0096)").
 */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listarMigracoes, migrar } from '../src/migrar.ts';
import {
  type BancoDeTeste,
  consultar,
  criarBancoDeTeste,
  erroDe,
  executar,
  falhaDetalhada,
  PG_DISPONIVEL,
  permitirSetRole,
  privilegiosDe,
  rodarScript,
  verboso,
} from './apoio.ts';
import { fixtureIntegracao, fixtureModulos, fixturePlataforma, novoTenant } from './fixture.ts';

const MIGRACAO = '0096_cadastros_catalogo.sql';
const A = novoTenant('cat-0096-a');
const B = novoTenant('cat-0096-b');
const APP_A = { papel: 'macuxierp_app', tenant: A.id };
const APP_B = { papel: 'macuxierp_app', tenant: B.id };
const WORKER_A = { papel: 'macuxierp_worker', tenant: A.id };
const TABELAS = ['catalogo_no', 'produto_referencia', 'produto_oferece_junto'] as const;

type Ctx = { papel?: string; tenant?: string | null };

let banco: BancoDeTeste;

const um = (sql: string, ctx: Ctx = APP_A): Record<string, unknown> | undefined =>
  consultar(banco.conexao, sql, ctx)[0];

/** Recusa com SQLSTATE e nome da restrição. */
function recusa(sql: string, codigo: string, restricao: string, ctx: Ctx = APP_A): void {
  const e = falhaDetalhada(() => executar(banco.conexao, verboso(sql), ctx));
  expect({ sql, saida: e.saida }).toMatchObject({ sql, saida: expect.stringContaining(codigo) });
  expect({ sql, mensagem: e.mensagem }).toMatchObject({ sql, mensagem: expect.stringContaining(restricao) });
}

const no = (codigo: string, nivel: number, pai: string | null = null, tenant = A.id): string =>
  `INSERT INTO cadastros.catalogo_no (tenant_id, codigo, nome, nivel, pai_id)
   VALUES ('${tenant}', '${codigo}', 'Nó ${codigo}', ${nivel}, ${
     pai === null
       ? 'NULL'
       : `(SELECT id FROM cadastros.catalogo_no WHERE codigo = '${pai}' AND deleted_at IS NULL)`
   });`;

const produtoSql = (codigo: string, extra = ''): string =>
  `INSERT INTO cadastros.produto (tenant_id, codigo, descricao, ncm, unidade_comercial, unidade_tributavel,
     grupo_tributacao${extra ? `, ${extra.split('=')[0]}` : ''})
   VALUES ('${A.id}', '${codigo}', 'Produto ${codigo}', '22021000', 'UN', 'UN', 'padrao'${
     extra ? `, ${extra.split('=').slice(1).join('=')}` : ''
   });`;

const pid = (codigo: string): string => `(SELECT id FROM cadastros.produto WHERE codigo = '${codigo}')`;

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — catálogo do produto (T-0146, 0096)', () => {
  beforeAll(() => {
    banco = criarBancoDeTeste();
    migrar(banco.conexao, { oficiais: false });
    permitirSetRole(banco.conexao);
    executar(
      banco.conexao,
      fixturePlataforma(A) +
        fixtureModulos(A) +
        fixturePlataforma(B) +
        fixtureModulos(B) +
        fixtureIntegracao(A),
    );
    executar(banco.conexao, produtoSql('P2') + produtoSql('P3'), APP_A);
  });

  afterAll(() => banco?.remover());

  it('colunas padrão, RLS ligada (sem FORCE, premissa do banco), política por tenant e grants iguais aos do produto', () => {
    for (const t of TABELAS) {
      const cols = consultar<{ c: string }>(
        banco.conexao,
        `SELECT column_name AS c FROM information_schema.columns WHERE table_schema = 'cadastros' AND table_name = '${t}'`,
      ).map((x) => x.c);
      expect(cols).toEqual(
        expect.arrayContaining(['id', 'tenant_id', 'created_at', 'updated_at', 'deleted_at', 'external_id']),
      );
      expect(
        um(
          `SELECT relrowsecurity AS rls, relforcerowsecurity AS forcada FROM pg_class WHERE oid = 'cadastros.${t}'::regclass`,
          {},
        ),
      ).toEqual({ rls: true, forcada: false });
      expect(
        um(
          `SELECT count(*)::int AS n FROM pg_policies WHERE schemaname = 'cadastros' AND tablename = '${t}'
              AND policyname = 'isolamento_tenant' AND qual LIKE '%tenant_atual()%'`,
          {},
        ),
      ).toEqual({ n: 1 });
      for (const papel of ['macuxierp_app', 'macuxierp_worker', 'macuxierp_leitura']) {
        expect({ t, papel, p: privilegiosDe(banco.conexao, papel, `cadastros.${t}`) }).toEqual({
          t,
          papel,
          p: privilegiosDe(banco.conexao, papel, 'cadastros.produto'),
        });
      }
    }
  });

  it('RLS entre dois tenants nas 3 tabelas: B não lê, não altera nem grava no tenant A', () => {
    for (const t of TABELAS) {
      expect(um(`SELECT count(*)::int AS n FROM cadastros.${t}`)).toEqual({ n: 1 });
      expect(um(`SELECT count(*)::int AS n FROM cadastros.${t} WHERE tenant_id = '${A.id}'`, APP_B)).toEqual({
        n: 0,
      });
      expect(um(`SELECT count(*)::int AS n FROM cadastros.${t}`, APP_B)).toEqual({ n: 1 });
      expect(
        um(`SELECT count(*)::int AS n FROM cadastros.${t}`, { papel: 'macuxierp_leitura', tenant: A.id }),
      ).toEqual({ n: 1 });
      expect(um(`SELECT count(*)::int AS n FROM cadastros.${t}`, { papel: 'macuxierp_app' })).toEqual({
        n: 0,
      });
      executar(
        banco.conexao,
        `UPDATE cadastros.${t} SET deleted_at = now() WHERE tenant_id = '${A.id}';`,
        APP_B,
      );
      expect(um(`SELECT count(*)::int AS n FROM cadastros.${t} WHERE deleted_at IS NULL`)).toEqual({ n: 1 });
    }
    expect(erroDe(() => executar(banco.conexao, no('INVASOR', 1, null, A.id), APP_B))).toMatch(
      /row-level security/,
    );
    expect(
      erroDe(() =>
        executar(
          banco.conexao,
          `INSERT INTO cadastros.produto_referencia (tenant_id, produto_id, ordem, codigo)
           VALUES ('${A.id}', '${A.produto}', 2, 'X');`,
          APP_B,
        ),
      ),
    ).toMatch(/row-level security/);
    // A FK composta impede ligar ao produto de outro tenant.
    expect(
      erroDe(() =>
        executar(
          banco.conexao,
          `INSERT INTO cadastros.produto_oferece_junto (tenant_id, produto_id, ordem, item_external_id)
           VALUES ('${B.id}', '${A.produto}', 2, 'x');`,
          APP_B,
        ),
      ),
    ).toMatch(/produto_oferece_junto_produto_fk/);
  });

  it('catalogo_no: nível 1..8, raiz = 1, filho = pai + 1 (adiado), auto-referência e tetos', () => {
    executar(banco.conexao, no('N1', 1) + no('N2', 2, 'N1') + no('N3', 3, 'N2'), APP_A);
    recusa(no('N0', 0), '23514', 'catalogo_no_nivel_ck');
    recusa(no('N9', 9, 'N3'), '23514', 'catalogo_no_nivel_ck');
    recusa(no('RX', 2), '23514', 'catalogo_no_raiz_ck');
    recusa(no('FX', 1, 'N1'), '23514', 'catalogo_no_raiz_ck');
    recusa(no('F4', 4, 'N1'), '23514', 'catalogo_no_nivel');
    // Mudar o nível do pai sem mover os filhos falha; mover a subárvore inteira na mesma transação passa.
    recusa(
      `UPDATE cadastros.catalogo_no SET pai_id = NULL, nivel = 1 WHERE codigo = 'N2';`,
      '23514',
      'catalogo_no_nivel',
    );
    executar(
      banco.conexao,
      `UPDATE cadastros.catalogo_no SET pai_id = NULL, nivel = 1 WHERE codigo = 'N2';
       UPDATE cadastros.catalogo_no SET nivel = 2 WHERE codigo = 'N3';`,
      APP_A,
    );
    expect(
      consultar(
        banco.conexao,
        `SELECT codigo, nivel FROM cadastros.catalogo_no WHERE codigo LIKE 'N_' ORDER BY codigo`,
        APP_A,
      ),
    ).toEqual([
      { codigo: 'N1', nivel: 1 },
      { codigo: 'N2', nivel: 1 },
      { codigo: 'N3', nivel: 2 },
    ]);
    // Oito níveis passam.
    let sql = no('L1', 1);
    for (let n = 2; n <= 8; n++) sql += no(`L${n}`, n, `L${n - 1}`);
    executar(banco.conexao, sql, APP_A);
    recusa(
      `UPDATE cadastros.catalogo_no SET pai_id = id WHERE codigo = 'N3';`,
      '23514',
      'catalogo_no_pai_ck',
    );
    recusa(
      `INSERT INTO cadastros.catalogo_no (tenant_id, codigo, nome, nivel) VALUES ('${A.id}', repeat('c', 61), 'x', 1);`,
      '23514',
      'catalogo_no_codigo_ck',
    );
    recusa(
      `INSERT INTO cadastros.catalogo_no (tenant_id, codigo, nome, nivel) VALUES ('${A.id}', 'NM', repeat('n', 121), 1);`,
      '23514',
      'catalogo_no_nome_ck',
    );
    executar(
      banco.conexao,
      `INSERT INTO cadastros.catalogo_no (tenant_id, codigo, nome, nivel) VALUES ('${A.id}', repeat('c', 60), repeat('n', 120), 1);`,
      APP_A,
    );
    expect(um(`SELECT ordem, ativo FROM cadastros.catalogo_no WHERE codigo = 'N1'`)).toEqual({
      ordem: 0,
      ativo: true,
    });
  });

  it('catalogo_no: código e external_id únicos por tenant entre os não excluídos; o outro tenant repete', () => {
    recusa(no('N1', 1), '23505', 'catalogo_no_codigo_uq');
    executar(
      banco.conexao,
      `UPDATE cadastros.catalogo_no SET external_id = 'cat-1' WHERE codigo = 'N1';`,
      APP_A,
    );
    recusa(
      `UPDATE cadastros.catalogo_no SET external_id = 'cat-1' WHERE codigo = 'N2';`,
      '23505',
      'catalogo_no_external_id_uq',
    );
    executar(
      banco.conexao,
      `UPDATE cadastros.catalogo_no SET deleted_at = now() WHERE codigo = 'L8';` + no('L8', 1),
      APP_A,
    );
    executar(
      banco.conexao,
      no('N1', 1, null, B.id) + `UPDATE cadastros.catalogo_no SET external_id = 'cat-1' WHERE codigo = 'N1';`,
      APP_B,
    );
    const idx = consultar<{ d: string }>(
      banco.conexao,
      `SELECT indexdef AS d FROM pg_indexes WHERE schemaname = 'cadastros' AND indexname = 'catalogo_no_pai_idx'`,
      {},
    );
    expect(idx[0]?.d).toMatch(/\(tenant_id, pai_id\)/);
  });

  it('produto: colunas novas opcionais, tetos, sem categoria nem preço de venda e o nó do mesmo tenant', () => {
    expect(
      um(`SELECT catalogo_no_id, marca_codigo, aplicacao, desconto_maximo_bp FROM cadastros.produto
          WHERE codigo = 'P2'`),
    ).toEqual({ catalogo_no_id: null, marca_codigo: null, aplicacao: null, desconto_maximo_bp: null });
    // A categoria do Hub sai do nó de nível 1; o preço de venda não é coluna do produto.
    expect(
      consultar(
        banco.conexao,
        `SELECT column_name AS c FROM information_schema.columns WHERE table_schema = 'cadastros'
            AND table_name = 'produto' AND column_name IN ('categoria', 'preco_venda_centavos')`,
        {},
      ),
    ).toEqual([]);
    executar(
      banco.conexao,
      `UPDATE cadastros.produto SET catalogo_no_id = (SELECT id FROM cadastros.catalogo_no WHERE codigo = 'N1'),
         marca_codigo = repeat('m', 30), aplicacao = repeat('a', 2000) WHERE codigo = 'P2';`,
      APP_A,
    );
    const upd = (col: string, valor: string): string =>
      `UPDATE cadastros.produto SET ${col} = ${valor} WHERE codigo = 'P2';`;
    recusa(upd('marca_codigo', `repeat('m', 31)`), '23514', 'produto_marca_codigo_ck');
    recusa(upd('aplicacao', `repeat('a', 2001)`), '23514', 'produto_aplicacao_ck');
    const noB = consultar<{ id: string }>(
      banco.conexao,
      `SELECT id FROM cadastros.catalogo_no WHERE codigo = 'N1'`,
      APP_B,
    )[0]?.id;
    recusa(upd('catalogo_no_id', `'${noB}'`), '23503', 'produto_catalogo_no_fk');
    executar(banco.conexao, upd('marca_codigo', `'MX'`), WORKER_A);
    expect(um(`SELECT marca_codigo AS m FROM cadastros.produto WHERE codigo = 'P2'`)).toEqual({ m: 'MX' });
  });

  it('produto_referencia: ordem 1..3, tetos, único (produto, ordem) entre os não excluídos', () => {
    const ref = (ordem: number | string, codigo = `'R${ordem}'`, marca = 'NULL'): string =>
      `INSERT INTO cadastros.produto_referencia (tenant_id, produto_id, ordem, marca_nome, codigo)
       VALUES ('${A.id}', ${pid('P2')}, ${ordem}, ${marca}, ${codigo});`;
    executar(banco.conexao, ref(1) + ref(2, `repeat('r', 30)`, `repeat('m', 120)`) + ref(3), APP_A);
    recusa(ref(0), '23514', 'produto_referencia_ordem_ck');
    recusa(ref(4), '23514', 'produto_referencia_ordem_ck');
    recusa(ref(1, `repeat('r', 31)`), '23514', 'produto_referencia_codigo_ck');
    recusa(ref(1, `'X'`, `repeat('m', 121)`), '23514', 'produto_referencia_marca_nome_ck');
    recusa(ref(1, 'NULL'), '23502', 'codigo');
    recusa(ref(1), '23505', 'produto_referencia_ordem_uq');
    executar(
      banco.conexao,
      `UPDATE cadastros.produto_referencia SET deleted_at = now() WHERE ordem = 1 AND produto_id = ${pid('P2')};` +
        ref(1, `'R1B'`),
      APP_A,
    );
    expect(
      um(`SELECT count(*)::int AS n FROM cadastros.produto_referencia WHERE produto_id = ${pid('P2')}`),
    ).toEqual({
      n: 4,
    });
  });

  it('produto_oferece_junto: ordem 1..3 (RN-CAD-20), nunca o próprio produto, únicos e referência fraca', () => {
    const oj = (ordem: number, item: string, itemId = 'NULL'): string =>
      `INSERT INTO cadastros.produto_oferece_junto (tenant_id, produto_id, ordem, item_external_id, item_produto_id)
       VALUES ('${A.id}', ${pid('P2')}, ${ordem}, '${item}', ${itemId});`;
    // Referência fraca: o sugerido ainda não existe.
    executar(banco.conexao, oj(1, 'ext-futuro') + oj(3, 'ext-p3', pid('P3')), APP_A);
    recusa(oj(0, 'x0'), '23514', 'produto_oferece_junto_ordem_ck');
    recusa(oj(4, 'x4'), '23514', 'produto_oferece_junto_ordem_ck');
    recusa(oj(2, 'ext-p2', pid('P2')), '23514', 'produto_oferece_junto_proprio_ck');
    recusa(oj(1, 'outro'), '23505', 'produto_oferece_junto_ordem_uq');
    recusa(oj(2, 'ext-futuro'), '23505', 'produto_oferece_junto_item_uq');
    recusa(oj(2, 'x'.repeat(201)), '23514', 'produto_oferece_junto_item_external_id_ck');
    // Ligar o pendente quando o produto chega.
    executar(
      banco.conexao,
      produtoSql('PF', `external_id='ext-futuro'`) +
        `UPDATE cadastros.produto_oferece_junto o SET item_produto_id = p.id FROM cadastros.produto p
         WHERE o.item_produto_id IS NULL AND p.tenant_id = o.tenant_id AND p.external_id = o.item_external_id;`,
      WORKER_A,
    );
    expect(
      um(`SELECT (item_produto_id = ${pid('PF')}) AS ligado FROM cadastros.produto_oferece_junto WHERE ordem = 1
            AND produto_id = ${pid('P2')}`),
    ).toEqual({ ligado: true });
    const idx = consultar<{ d: string }>(
      banco.conexao,
      `SELECT indexdef AS d FROM pg_indexes WHERE indexname = 'produto_oferece_junto_item_external_idx'`,
      {},
    );
    expect(idx[0]?.d).toMatch(/\(tenant_id, item_external_id\)/);
    // Exclusão física do produto (só o zerar do portal): as filhas vão junto e o sugerido só perde a ligação.
    executar(banco.conexao, `DELETE FROM cadastros.produto WHERE codigo = 'P3' AND tenant_id = '${A.id}';`);
    expect(
      um(`SELECT item_produto_id AS i, item_external_id AS e FROM cadastros.produto_oferece_junto WHERE ordem = 3
            AND produto_id = ${pid('P2')}`),
    ).toEqual({ i: null, e: 'ext-p3' });
  });

  it('exclusão física do produto com nó, referências e oferece junto (zerar): as filhas vão, a árvore fica', () => {
    const contar = (sql: string): unknown => um(`SELECT count(*)::int AS n FROM ${sql}`);
    expect(contar(`cadastros.produto WHERE codigo = 'P2' AND catalogo_no_id IS NOT NULL`)).toEqual({ n: 1 });
    executar(banco.conexao, `DELETE FROM cadastros.produto WHERE codigo = 'P2' AND tenant_id = '${A.id}';`);
    expect(
      contar(`cadastros.produto_referencia WHERE produto_id NOT IN (SELECT id FROM cadastros.produto)`),
    ).toEqual({
      n: 0,
    });
    expect(
      contar(`cadastros.produto_oferece_junto WHERE produto_id NOT IN (SELECT id FROM cadastros.produto)`),
    ).toEqual({ n: 0 });
    expect(contar(`cadastros.catalogo_no WHERE codigo = 'N1'`)).toEqual({ n: 1 });
  });

  it('entidade do Hub: o espelho aceita catalogo_no; entidade fora da lista continua recusada', () => {
    const gravar = (entidade: string, externo: string): string =>
      `INSERT INTO integracao_fdv.registro_publicado (tenant_id, entidade, registro_external_id, payload, hash,
         alterado_em, fonte_ocorrido_em, ativo)
       VALUES ('${A.id}', '${entidade}', '${externo}', '{"codigo": "BEB", "nome": "Bebidas"}', repeat('a', 64),
         now(), now(), true);`;
    executar(banco.conexao, gravar('catalogo_no', 'cat-ok'), WORKER_A);
    recusa(gravar('catalogo', 'cat-x'), '23514', 'entidade_hub_check', WORKER_A);
    expect(um(`SELECT 'catalogo_no'::integracao_fdv.entidade_hub AS e`, {})).toEqual({ e: 'catalogo_no' });
    expect(um(`SELECT ARRAY['catalogo_no', 'produto']::integracao_fdv.entidade_hub[] AS a`, {})).toEqual({
      a: ['catalogo_no', 'produto'],
    });
    // As 12 entidades de antes continuam valendo.
    for (const e of [
      'filial',
      'vendedor',
      'forma_pagamento',
      'prazo_pagamento',
      'produto',
      'produto_unidade',
      'preco',
      'estoque',
      'cliente',
      'cliente_endereco',
      'titulo',
      'nota',
    ]) {
      expect(um(`SELECT '${e}'::integracao_fdv.entidade_hub AS e`, {})).toEqual({ e });
    }
  });

  it('entrada (/v1/entrada, 0071): lote e cursor com catalogo_no gravam; as 10 de antes seguem; fora da lista recusado', () => {
    // a credencial da massa (fixtureEntrada); o app não lê a entrada_credencial, então o id vem do dono
    const cred = String(
      um(
        `SELECT id FROM cadastros.entrada_credencial WHERE tenant_id = '${A.id}' AND revogada_em IS NULL`,
        {},
      )?.id,
    );
    const conector = `entrada-${A.slug}`;
    const lote = (entidade: string, chave: string): string =>
      `INSERT INTO cadastros.entrada_lote (tenant_id, credencial_id, conector_id, entidade, idempotency_key, hash_corpo,
         corpo, recebidos)
       VALUES ('${A.id}', '${cred}', '${conector}', '${entidade}', '${chave}', repeat('c', 64), '{"registros": []}', 1);`;
    executar(banco.conexao, lote('catalogo_no', 'chave-catalogo-0096'), APP_A);
    expect(
      um(
        `SELECT entidade, estado, recebidos FROM cadastros.entrada_lote WHERE idempotency_key = 'chave-catalogo-0096'`,
      ),
    ).toEqual({ entidade: 'catalogo_no', estado: 'recebido', recebidos: 1 });
    executar(
      banco.conexao,
      `INSERT INTO cadastros.entrada_cursor (tenant_id, conector_id, entidade, cursor_alterado_em, cursor_external_id)
       VALUES ('${A.id}', '${conector}', 'catalogo_no', '2026-11-30T12:00:00Z', 'N1');`,
      WORKER_A,
    );
    expect(
      um(`SELECT cursor_external_id FROM cadastros.entrada_cursor WHERE entidade = 'catalogo_no'`),
    ).toEqual({
      cursor_external_id: 'N1',
    });
    // o outro tenant não vê o lote do A
    expect(
      um(`SELECT count(*)::int AS n FROM cadastros.entrada_lote WHERE entidade = 'catalogo_no'`, APP_B),
    ).toEqual({
      n: 0,
    });
    // fora da lista continua recusado (titulo e nota são só da saída)
    recusa(lote('titulo', 'chave-titulo-0096'), '23514', 'entrada_entidade_check');
    recusa(lote('catalogo', 'chave-catalog-0096'), '23514', 'entrada_entidade_check');
    // as 10 de antes não mudam; o lote da massa (cliente) segue gravado e válido
    for (const e of [
      'filial',
      'vendedor',
      'forma_pagamento',
      'prazo_pagamento',
      'produto',
      'produto_unidade',
      'preco',
      'estoque',
      'cliente',
      'cliente_endereco',
    ]) {
      expect(um(`SELECT '${e}'::cadastros.entrada_entidade AS e`, {})).toEqual({ e });
    }
    expect(
      um(`SELECT entidade FROM cadastros.entrada_lote WHERE idempotency_key = 'chave-${A.slug}'`),
    ).toEqual({
      entidade: 'cliente',
    });
    expect(
      um(
        `SELECT bool_and(convalidated) AS validada FROM pg_constraint
          WHERE contypid = 'cadastros.entrada_entidade'::regtype AND conname = 'entrada_entidade_check'`,
        {},
      ),
    ).toEqual({ validada: true });
  });

  it('portal /config: as conferências (0038, 0043) aceitam catalogo_no; nada liga por padrão', () => {
    const conferir = (lista: string): string =>
      `SELECT integracao_fdv.portal_conferir_config(${lista}, 100);
       SELECT integracao_fdv.portal_conferir_entidades(${lista});`;
    executar(banco.conexao, conferir(`ARRAY['catalogo_no']`), {});
    executar(
      banco.conexao,
      conferir(`ARRAY['filial', 'vendedor', 'catalogo_no', 'produto', 'cliente_endereco']`),
      {},
    );
    executar(banco.conexao, conferir(`ARRAY['filial', 'produto']`), {});
    executar(banco.conexao, `SELECT integracao_fdv.portal_conferir_entidades('{}'::text[]);`, {});
    // repetido, nulo e fora da lista continuam recusados
    for (const lista of [
      `ARRAY['catalogo_no', 'catalogo_no']`,
      `ARRAY['catalogo_no', NULL]`,
      `ARRAY['catalogo_no', 'titulo']`,
      `ARRAY['catalogo']`,
    ]) {
      recusa(`SELECT integracao_fdv.portal_conferir_config(${lista}, 100);`, '23514', 'fora da F2', {});
      recusa(`SELECT integracao_fdv.portal_conferir_entidades(${lista});`, '23514', 'fora da F2', {});
    }
    recusa(`SELECT integracao_fdv.portal_conferir_config(ARRAY['catalogo_no'], 0);`, '23514', 'limite', {});
    // a lista da F2 (espelho de ENTIDADES_ENVIO_FDV, linhas do portal_ler) não muda
    expect(um(`SELECT integracao_fdv.portal_entidades_f2() AS f2`, {})).toEqual({
      f2: [
        'filial',
        'vendedor',
        'forma_pagamento',
        'prazo_pagamento',
        'produto',
        'produto_unidade',
        'preco',
        'estoque',
        'cliente',
        'cliente_endereco',
      ],
    });
    // nada liga sozinho: o padrão da credencial segue vazio (0042) e a credencial existente não ganhou catalogo_no
    expect(
      um(
        `SELECT column_default AS padrao FROM information_schema.columns
          WHERE table_schema = 'integracao_fdv' AND table_name = 'credencial' AND column_name = 'entidades_habilitadas'`,
        {},
      ),
    ).toEqual({ padrao: `'{}'::integracao_fdv.entidade_hub[]` });
    expect(
      um(
        `SELECT count(*)::int AS n FROM integracao_fdv.credencial
          WHERE 'catalogo_no'::integracao_fdv.entidade_hub = ANY (entidades_habilitadas)`,
        {},
      ),
    ).toEqual({ n: 0 });
    // sem EXECUTE para os papéis do serviço (o ACL de antes fica)
    for (const papel of ['macuxierp_app', 'macuxierp_worker', 'macuxierp_leitura']) {
      expect(
        um(
          `SELECT has_function_privilege('${papel}', 'integracao_fdv.portal_conferir_config(text[], integer)', 'EXECUTE')
              AS c, has_function_privilege('${papel}', 'integracao_fdv.portal_conferir_entidades(text[])', 'EXECUTE')
              AS e`,
          {},
        ),
      ).toEqual({ c: false, e: false });
    }
  });

  it('a 0096 é reexecutável: rodar o arquivo de novo não dá erro nem duplica restrição', () => {
    const contar = (): unknown =>
      um(
        `SELECT count(*)::int AS n FROM pg_constraint WHERE conrelid IN ('cadastros.produto'::regclass,
           'cadastros.catalogo_no'::regclass, 'cadastros.produto_referencia'::regclass,
           'cadastros.produto_oferece_junto'::regclass, 'integracao_fdv.registro_publicado'::regclass)
           OR contypid IN ('integracao_fdv.entidade_hub'::regtype, 'cadastros.entrada_entidade'::regtype)`,
        {},
      );
    const antes = contar();
    const m = listarMigracoes().find((x) => x.nome === MIGRACAO);
    rodarScript(banco.conexao, `BEGIN;\n${readFileSync(m?.caminho ?? '', 'utf8')}\nCOMMIT;`);
    expect(contar()).toEqual(antes);
    expect(migrar(banco.conexao, { oficiais: false })).not.toContain(MIGRACAO);
  });
});
