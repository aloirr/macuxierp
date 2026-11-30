/**
 * T-0158 (v0.3.40, migrações 0106 e 0107; desenho docs/desenho/T-0158.md §4; RN-PED-09 e RN-PED-10): ajuste do
 * cabeçalho do pedido (pontos-base e centavos), rateio no item e o percentual da condição de pagamento. O banco sobe
 * até a 0105 com a massa (o legado), depois recebe a 0106 e a 0107: o pedido e a condição antigos ficam com o padrão
 * neutro, os CHECKs recusam com 23514 e as duas migrações são reexecutáveis (docs/banco/README.md). Dados fictícios.
 */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listarMigracoes, migrar } from '../src/migrar.ts';
import {
  type BancoDeTeste,
  type PastaDeMigracoes,
  consultar,
  criarBancoDeTeste,
  executar,
  PG_DISPONIVEL,
  pastaComMigracoesAntesDe,
  recusaDetalhada,
  rodarScript,
} from './apoio.ts';
import { fixtureModulos, fixturePedido, fixturePlataforma, novoTenant } from './fixture.ts';

const M0106 = '0106_pedido_ajuste_cabecalho.sql';
const M0107 = '0107_cadastros_condicao_ajuste.sql';
const A = novoTenant('ajuste-0106-a');
const APP_A = { papel: 'macuxierp_app', tenant: A.id };

const COLUNAS_PEDIDO = [
  ['acrescimo_cabecalho_centavos', 'bigint', 'NO', '0'],
  ['acrescimo_pct_bp', 'integer', 'NO', '0'],
  ['acrescimo_valor_centavos', 'bigint', 'NO', '0'],
  ['ajuste_em', 'text', 'YES', null],
  ['desconto_cabecalho_centavos', 'bigint', 'NO', '0'],
  ['desconto_pct_bp', 'integer', 'NO', '0'],
  ['desconto_valor_centavos', 'bigint', 'NO', '0'],
  ['financeiro_info_centavos', 'bigint', 'NO', '0'],
  ['financeiro_pct_bp', 'integer', 'NO', '0'],
  ['subtotal_itens_centavos', 'bigint', 'YES', null],
] as const;
const CKS = [
  'condicao_ajuste_pct_bp_ck',
  'pedido_acrescimo_cabecalho_ck',
  'pedido_acrescimo_pct_bp_ck',
  'pedido_acrescimo_valor_ck',
  'pedido_ajuste_em_ck',
  'pedido_ajuste_pct_exclusivo_ck',
  'pedido_ajuste_valor_exclusivo_ck',
  'pedido_desconto_cabecalho_ck',
  'pedido_desconto_pct_bp_ck',
  'pedido_desconto_valor_ck',
  'pedido_financeiro_pct_bp_ck',
  'pedido_item_acrescimo_rateado_ck',
  'pedido_item_desconto_rateado_ck',
  'pedido_subtotal_itens_ck',
];

let banco: BancoDeTeste;
let anteriores: PastaDeMigracoes;

const atualizarPedido = (set: string): string => `UPDATE pedido.pedido SET ${set} WHERE id = '${A.pedido}';`;
const atualizarItem = (set: string): string => `UPDATE pedido.pedido_item SET ${set} WHERE pedido_id = '${A.pedido}';`;
const atualizarCondicao = (set: string): string => `UPDATE cadastros.condicao_pagamento SET ${set} WHERE codigo = 'AV';`;

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — ajuste do cabeçalho do pedido e da condição (T-0158, 0106 e 0107)', () => {
  beforeAll(() => {
    banco = criarBancoDeTeste();
    anteriores = pastaComMigracoesAntesDe('0106');
    const ate0105 = migrar(banco.conexao, { pasta: anteriores.pasta, oficiais: false });
    expect(ate0105).not.toContain(M0106);
    expect(ate0105).not.toContain(M0107);
    // Legado: a massa comum (dois pedidos aprovados com item e a condição AV) gravada antes da 0106.
    executar(banco.conexao, fixturePlataforma(A) + fixtureModulos(A) + fixturePedido(A));
    const novas = migrar(banco.conexao, { oficiais: false });
    expect(novas).toContain(M0106);
    expect(novas).toContain(M0107);
  });

  afterAll(() => {
    banco?.remover();
    anteriores?.remover();
  });

  it('colunas com tipo, nulidade e padrão do desenho, todas comentadas; nenhuma coluna de valor de frete', () => {
    const pedido = consultar<{ c: string; tipo: string; nula: string; padrao: string | null; comentada: boolean }>(
      banco.conexao,
      `SELECT c.column_name AS c, c.data_type AS tipo, c.is_nullable AS nula, c.column_default AS padrao,
              col_description('pedido.pedido'::regclass, c.ordinal_position::int) ~ 'T-0158' AS comentada
       FROM information_schema.columns c
       WHERE c.table_schema = 'pedido' AND c.table_name = 'pedido'
         AND c.column_name IN (${COLUNAS_PEDIDO.map(([c]) => `'${c}'`).join(', ')}) ORDER BY c.column_name`,
    );
    expect(pedido).toEqual(
      COLUNAS_PEDIDO.map(([c, tipo, nula, padrao]) => ({ c, tipo, nula, padrao, comentada: true })),
    );
    const outras = consultar<{ t: string; c: string; tipo: string; nula: string; padrao: string | null; comentada: boolean }>(
      banco.conexao,
      `SELECT c.table_name AS t, c.column_name AS c, c.data_type AS tipo, c.is_nullable AS nula, c.column_default AS padrao,
              col_description(format('%I.%I', c.table_schema, c.table_name)::regclass, c.ordinal_position::int) ~ 'T-0158'
                AS comentada
       FROM information_schema.columns c
       WHERE (c.table_schema, c.table_name) IN (('pedido', 'pedido_item'), ('cadastros', 'condicao_pagamento'))
         AND c.column_name IN ('desconto_rateado_centavos', 'acrescimo_rateado_centavos', 'ajuste_pct_bp')
       ORDER BY c.table_name, c.column_name`,
    );
    expect(outras).toEqual([
      { t: 'condicao_pagamento', c: 'ajuste_pct_bp', tipo: 'integer', nula: 'NO', padrao: '0', comentada: true },
      { t: 'pedido_item', c: 'acrescimo_rateado_centavos', tipo: 'bigint', nula: 'NO', padrao: '0', comentada: true },
      { t: 'pedido_item', c: 'desconto_rateado_centavos', tipo: 'bigint', nula: 'NO', padrao: '0', comentada: true },
    ]);
    const frete = consultar<{ c: string }>(
      banco.conexao,
      `SELECT column_name AS c FROM information_schema.columns
       WHERE table_schema = 'pedido' AND table_name IN ('pedido', 'pedido_item') AND column_name ~ 'frete'`,
    );
    expect(frete).toEqual([{ c: 'frete' }]);
    const cks = consultar<{ nome: string; validada: boolean }>(
      banco.conexao,
      `SELECT conname AS nome, convalidated AS validada FROM pg_constraint
       WHERE conname IN (${CKS.map((c) => `'${c}'`).join(', ')}) ORDER BY conname`,
    );
    expect(cks).toEqual(CKS.map((nome) => ({ nome, validada: true })));
  });

  it('UPDATE por coluna das novas para o app e o worker, como a matriz da 0012; a leitura só lê', () => {
    const privs = consultar<{ papel: string; t: string; atualiza: number; le: number }>(
      banco.conexao,
      `SELECT r.papel, c.t,
              count(*) FILTER (WHERE has_column_privilege(r.papel, format('pedido.%I', c.t), c.c, 'UPDATE'))::int AS atualiza,
              count(*) FILTER (WHERE has_column_privilege(r.papel, format('pedido.%I', c.t), c.c, 'SELECT'))::int AS le
       FROM unnest(ARRAY['macuxierp_app', 'macuxierp_worker', 'macuxierp_leitura']) AS r (papel)
       CROSS JOIN (SELECT 'pedido' AS t, x AS c FROM unnest(ARRAY[${COLUNAS_PEDIDO.map(([c]) => `'${c}'`).join(', ')}]) x
                   UNION ALL SELECT 'pedido_item', x FROM unnest(ARRAY['desconto_rateado_centavos', 'acrescimo_rateado_centavos']) x) c
       GROUP BY r.papel, c.t ORDER BY r.papel, c.t`,
    );
    const n = COLUNAS_PEDIDO.length;
    expect(privs).toEqual([
      { papel: 'macuxierp_app', t: 'pedido', atualiza: n, le: n },
      { papel: 'macuxierp_app', t: 'pedido_item', atualiza: 2, le: 2 },
      { papel: 'macuxierp_leitura', t: 'pedido', atualiza: 0, le: n },
      { papel: 'macuxierp_leitura', t: 'pedido_item', atualiza: 0, le: 2 },
      { papel: 'macuxierp_worker', t: 'pedido', atualiza: n, le: n },
      { papel: 'macuxierp_worker', t: 'pedido_item', atualiza: 2, le: 2 },
    ]);
  });

  it('o pedido, o item e a condição antigos ficam com o padrão neutro e seguem gravando sem as colunas novas', () => {
    const neutro = {
      desconto_pct_bp: 0,
      acrescimo_pct_bp: 0,
      desconto_valor_centavos: 0,
      acrescimo_valor_centavos: 0,
      ajuste_em: null,
      financeiro_pct_bp: 0,
      subtotal_itens_centavos: null,
      desconto_cabecalho_centavos: 0,
      acrescimo_cabecalho_centavos: 0,
      financeiro_info_centavos: 0,
      total_centavos: 3980,
    };
    const lerPedido = (): unknown =>
      consultar(
        banco.conexao,
        `SELECT ${Object.keys(neutro).join(', ')} FROM pedido.pedido WHERE id = '${A.pedido}'`,
        APP_A,
      );
    expect(lerPedido()).toEqual([neutro]);
    expect(
      consultar(
        banco.conexao,
        `SELECT desconto_rateado_centavos AS d, acrescimo_rateado_centavos AS a, total_centavos AS t FROM pedido.pedido_item
         WHERE tenant_id = '${A.id}' ORDER BY total_centavos`,
        APP_A,
      ),
    ).toEqual([
      { d: 0, a: 0, t: 1990 },
      { d: 0, a: 0, t: 3980 },
    ]);
    executar(
      banco.conexao,
      `${atualizarPedido(`observacao = 'editado sem as colunas novas'`)}
       ${atualizarItem('aplicacao = NULL')}
       ${atualizarCondicao(`descricao = 'À vista (editada)'`)}
       INSERT INTO cadastros.condicao_pagamento (tenant_id, codigo, descricao, forma_tpag, prazos_dias)
         VALUES ('${A.id}', 'B30', 'Boleto 30', '15', '{30}');`,
      APP_A,
    );
    expect(lerPedido()).toEqual([neutro]);
    expect(
      consultar(
        banco.conexao,
        `SELECT codigo, ajuste_pct_bp AS bp FROM cadastros.condicao_pagamento WHERE codigo IN ('AV', 'B30') ORDER BY codigo`,
        APP_A,
      ),
    ).toEqual([
      { codigo: 'AV', bp: 0 },
      { codigo: 'B30', bp: 0 },
    ]);
  });

  it('CHECKs dos percentuais (RN-PED-09/10): 0..10000 no desconto e no acréscimo, -10000..10000 no financeiro e na condição', () => {
    for (const [col, ck] of [
      ['desconto_pct_bp', 'pedido_desconto_pct_bp_ck'],
      ['acrescimo_pct_bp', 'pedido_acrescimo_pct_bp_ck'],
    ] as const) {
      for (const v of ['-1', '10001']) {
        recusaDetalhada(banco.conexao, atualizarPedido(`${col} = ${v}`), '23514', new RegExp(ck), APP_A);
      }
      executar(banco.conexao, atualizarPedido(`${col} = 10000`) + atualizarPedido(`${col} = 0`), APP_A);
    }
    for (const v of ['-10001', '10001']) {
      recusaDetalhada(banco.conexao, atualizarPedido(`financeiro_pct_bp = ${v}`), '23514', /pedido_financeiro_pct_bp_ck/, APP_A);
      recusaDetalhada(banco.conexao, atualizarCondicao(`ajuste_pct_bp = ${v}`), '23514', /condicao_ajuste_pct_bp_ck/, APP_A);
    }
    executar(
      banco.conexao,
      `${atualizarPedido('financeiro_pct_bp = -250')}${atualizarCondicao('ajuste_pct_bp = 300')}
       INSERT INTO cadastros.condicao_pagamento (tenant_id, codigo, descricao, forma_tpag, prazos_dias, ajuste_pct_bp)
         VALUES ('${A.id}', 'B-MIN', 'Boleto mínimo', '15', '{30}', -10000), ('${A.id}', 'B-MAX', 'Boleto máximo', '15', '{30}', 10000);`,
      APP_A,
    );
    expect(
      consultar(
        banco.conexao,
        `SELECT codigo, ajuste_pct_bp AS bp FROM cadastros.condicao_pagamento WHERE codigo IN ('AV', 'B-MAX', 'B-MIN') ORDER BY codigo`,
        APP_A,
      ),
    ).toEqual([
      { codigo: 'AV', bp: 300 },
      { codigo: 'B-MAX', bp: 10000 },
      { codigo: 'B-MIN', bp: -10000 },
    ]);
    expect(
      consultar(banco.conexao, `SELECT financeiro_pct_bp AS f FROM pedido.pedido WHERE id = '${A.pedido}'`, APP_A),
    ).toEqual([{ f: -250 }]);
  });

  it('CHECK do ajuste_em: só pct, valor ou nulo', () => {
    for (const v of [`'PCT'`, `'reais'`, `''`]) {
      recusaDetalhada(banco.conexao, atualizarPedido(`ajuste_em = ${v}`), '23514', /pedido_ajuste_em_ck/, APP_A);
    }
    for (const v of ['pct', 'valor']) executar(banco.conexao, atualizarPedido(`ajuste_em = '${v}'`), APP_A);
    executar(banco.conexao, atualizarPedido('ajuste_em = NULL'), APP_A);
  });

  it('exclusões no par (RN-PED-09): desconto % com acréscimo % e desconto R$ com acréscimo R$ caem; um de cada passa', () => {
    recusaDetalhada(
      banco.conexao,
      atualizarPedido('desconto_pct_bp = 500, acrescimo_pct_bp = 100'),
      '23514',
      /pedido_ajuste_pct_exclusivo_ck/,
      APP_A,
    );
    recusaDetalhada(
      banco.conexao,
      atualizarPedido('desconto_valor_centavos = 100, acrescimo_valor_centavos = 50'),
      '23514',
      /pedido_ajuste_valor_exclusivo_ck/,
      APP_A,
    );
    executar(
      banco.conexao,
      atualizarPedido(`desconto_pct_bp = 500, ajuste_em = 'pct'`) +
        atualizarPedido(`desconto_pct_bp = 0, acrescimo_valor_centavos = 50, ajuste_em = 'valor'`) +
        atualizarPedido('acrescimo_valor_centavos = 0, ajuste_em = NULL'),
      APP_A,
    );
  });

  it('valores em centavos e rateio do item: negativo cai com 23514; zero e positivo passam', () => {
    for (const [set, ck] of [
      ['desconto_valor_centavos = -1', 'pedido_desconto_valor_ck'],
      ['acrescimo_valor_centavos = -1', 'pedido_acrescimo_valor_ck'],
      ['subtotal_itens_centavos = -1', 'pedido_subtotal_itens_ck'],
      ['desconto_cabecalho_centavos = -1', 'pedido_desconto_cabecalho_ck'],
      ['acrescimo_cabecalho_centavos = -1', 'pedido_acrescimo_cabecalho_ck'],
    ] as const) {
      recusaDetalhada(banco.conexao, atualizarPedido(set), '23514', new RegExp(ck), APP_A);
    }
    recusaDetalhada(banco.conexao, atualizarItem('desconto_rateado_centavos = -1'), '23514', /pedido_item_desconto_rateado_ck/, APP_A);
    recusaDetalhada(banco.conexao, atualizarItem('acrescimo_rateado_centavos = -1'), '23514', /pedido_item_acrescimo_rateado_ck/, APP_A);
    // O informativo do financeiro tem sinal (prazo com desconto deixa negativo).
    executar(
      banco.conexao,
      atualizarPedido('subtotal_itens_centavos = 3980, acrescimo_cabecalho_centavos = 50, financeiro_info_centavos = -100') +
        atualizarItem('acrescimo_rateado_centavos = 50, desconto_rateado_centavos = 0'),
      APP_A,
    );
  });

  it('a 0106 e a 0107 são reexecutáveis: rodar de novo não dá erro, não duplica CHECK nem mexe nos dados', () => {
    const retrato = (): unknown =>
      consultar(
        banco.conexao,
        `SELECT (SELECT count(*)::int FROM pg_constraint WHERE conname IN (${CKS.map((c) => `'${c}'`).join(', ')})) AS cks,
                (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM pedido.pedido p) AS pedidos,
                (SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) FROM pedido.pedido_item i) AS itens,
                (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM cadastros.condicao_pagamento c) AS condicoes`,
      );
    const antes = retrato();
    for (const nome of [M0106, M0107]) {
      const m = listarMigracoes().find((x) => x.nome === nome);
      rodarScript(banco.conexao, `BEGIN;\n${readFileSync(m?.caminho ?? '', 'utf8')}\nCOMMIT;`);
    }
    expect(retrato()).toEqual(antes);
    expect(antes).toMatchObject([{ cks: CKS.length }]);
  });
});
