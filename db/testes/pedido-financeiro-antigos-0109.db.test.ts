/**
 * T-0158 (v0.3.43, migração 0109; desenho docs/desenho/T-0158.md, "Desenho v0.3.43", D-6; RN-PED-10 (1)): recarga do
 * financeiro gravado (pedido.pedido.financeiro_info_centavos) dos pedidos antigos com a conta do domain (totalizarAjuste:
 * Σ valorItem(qtd, preço unitário) − valorItem(qtd, preço de tabela), só itens não excluídos com preço de tabela). O banco
 * sobe até a 0108 com pedidos legados (subtotal NULL), legados faturados, pedidos pós-0106 com 0 gravado e pedidos novos;
 * depois recebe a 0109. Confere: legado não faturado igual ao domain (1 centavo, meio para cima e negativo); (a) pós-0106
 * com 0 gravado intocado; (b) legado faturado intocado; (c) reexecução sem mudar linha nem updated_at; NOTICE com a
 * contagem; outro tenant separado. Dados fictícios.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrar } from '../src/migrar.ts';
import { ErroPsql } from '../src/psql.ts';
import {
  type BancoDeTeste,
  type PastaDeMigracoes,
  consultar,
  criarBancoDeTeste,
  executar,
  PG_DISPONIVEL,
  pastaComMigracoesAntesDe,
  rodarScript,
} from './apoio.ts';
import { fixtureModulos, fixturePedido, fixturePlataforma, novoTenant, sqlDePedido } from './fixture.ts';

const MIGRACAO = '0109_pedido_financeiro_info_antigos.sql';
const CAMINHO = fileURLToPath(new URL(`../migrations/${MIGRACAO}`, import.meta.url));
const A = novoTenant('financeiro-0109-a');
const B = novoTenant('financeiro-0109-b');

/** Cópia local do valorItem do platform-sdk (dividirArredondando meio para cima): arred(qtd4 × preço / 10 000). */
function valorItem(qtd4: number, preco: number): number {
  const bruto = BigInt(qtd4) * BigInt(preco);
  const q = bruto / 10_000n;
  return Number((bruto % 10_000n) * 2n >= 10_000n ? q + 1n : q);
}

interface Item {
  qtd: number;
  unit: number;
  tab: number | null;
  excluido?: boolean;
}
/** A conta do domain (totalizarAjuste, campo financeiro_info_centavos). */
const financeiroDoDomain = (itens: readonly Item[]): number =>
  itens
    .filter((i) => !i.excluido && i.tab !== null)
    .reduce((s, i) => s + valorItem(i.qtd, i.unit) - valorItem(i.qtd, i.tab as number), 0);

interface Caso {
  id: string;
  tenant: string;
  subtotal: number | null;
  pct: number;
  gravado: number;
  itens: Item[];
  faturado?: 'faturado' | 'faturado_parcial';
}

const CASOS = {
  // Legado (anterior à 0106) não faturado: 1,5 × 19,95 = 29,925 → 29,93 (meio para cima); 1,5 × 19,90 = 29,85; o item
  // sem tabela e o excluído não contam. Preenchido.
  antigo: {
    id: randomUUID(), tenant: A.id, subtotal: null, pct: 0, gravado: 0,
    itens: [{ qtd: 15000, unit: 1995, tab: 1990 }, { qtd: 10000, unit: 1990, tab: null },
      { qtd: 10000, unit: 5000, tab: 1000, excluido: true }],
  },
  // Legado não faturado de 1 centavo. Preenchido.
  umCentavo: {
    id: randomUUID(), tenant: A.id, subtotal: null, pct: 0, gravado: 0,
    itens: [{ qtd: 10000, unit: 1001, tab: 1000 }],
  },
  // Legado não faturado com preço abaixo da tabela: negativo, com dois meios centavos arredondados para cima. Preenchido.
  negativo: {
    id: randomUUID(), tenant: A.id, subtotal: null, pct: 0, gravado: 0,
    itens: [{ qtd: 30000, unit: 950, tab: 1000 }, { qtd: 5000, unit: 3, tab: 2 }, { qtd: 5000, unit: 1, tab: 0 }],
  },
  // (b) Legado faturado (nota autorizada): intocado, mesmo com a conta dando 1 centavo.
  faturado: {
    id: randomUUID(), tenant: A.id, subtotal: null, pct: 0, gravado: 0, faturado: 'faturado',
    itens: [{ qtd: 10000, unit: 1001, tab: 1000 }],
  },
  // (b) Legado faturado em parte (nota autorizada): intocado.
  faturadoParcial: {
    id: randomUUID(), tenant: A.id, subtotal: null, pct: 0, gravado: 0, faturado: 'faturado_parcial',
    itens: [{ qtd: 10000, unit: 2000, tab: 1000 }],
  },
  // (a) Pós-0106 com % zero e 0 gravado: os itens dariam 100, mas o valor gravado pelo domain vale; intocado.
  novoPctZero: {
    id: randomUUID(), tenant: A.id, subtotal: 1100, pct: 0, gravado: 0,
    itens: [{ qtd: 10000, unit: 1100, tab: 1000 }],
  },
  // (a) Pós-0106 com −5% e 0 gravado: os itens dariam −148; intocado.
  novoPctComZero: {
    id: randomUUID(), tenant: A.id, subtotal: 2852, pct: -500, gravado: 0,
    itens: [{ qtd: 30000, unit: 950, tab: 1000 }, { qtd: 5000, unit: 3, tab: 2 }, { qtd: 5000, unit: 1, tab: 0 }],
  },
  // Pós-0106 com a coluna preenchida pelo domain: intocado mesmo se a conta der outro valor.
  novoPreenchido: {
    id: randomUUID(), tenant: A.id, subtotal: 1030, pct: 300, gravado: 77,
    itens: [{ qtd: 10000, unit: 1030, tab: 1000 }],
  },
  // Legado sem preço de tabela: nada a somar.
  semTabela: {
    id: randomUUID(), tenant: A.id, subtotal: null, pct: 0, gravado: 0,
    itens: [{ qtd: 10000, unit: 1990, tab: null }],
  },
  // Outro tenant: preenchido só com os próprios itens.
  outroTenant: {
    id: randomUUID(), tenant: B.id, subtotal: null, pct: 0, gravado: 0,
    itens: [{ qtd: 10000, unit: 2000, tab: 1000 }],
  },
} satisfies Record<string, Caso>;
type NomeCaso = keyof typeof CASOS;

let banco: BancoDeTeste;
let anteriores: PastaDeMigracoes;

function massa(): string {
  const porTenant = { [A.id]: sqlDePedido(A.id, 10), [B.id]: sqlDePedido(B.id, 10) };
  return Object.values(CASOS as Record<string, Caso>)
    .map((c) => {
      const total = c.itens.filter((i) => !i.excluido).reduce((s, i) => s + valorItem(i.qtd, i.unit), 0);
      const sql = [
        (porTenant[c.tenant] as ReturnType<typeof sqlDePedido>).pedidoSql({ id: c.id, tenant: c.tenant, total }),
        `UPDATE pedido.pedido SET subtotal_itens_centavos = ${c.subtotal ?? 'NULL'}, financeiro_pct_bp = ${c.pct},
           financeiro_info_centavos = ${c.gravado} WHERE id = '${c.id}';`,
        ...c.itens.map(
          (i, k) => `INSERT INTO pedido.pedido_item (tenant_id, pedido_id, sequencia, produto_id, produto_retrato, quantidade,
             preco_unitario_centavos, preco_tabela_centavos, total_centavos, deleted_at)
           VALUES ('${c.tenant}', '${c.id}', ${k + 1}, gen_random_uuid(), '{"codigo": "P1"}', ${i.qtd}, ${i.unit},
             ${i.tab ?? 'NULL'}, ${valorItem(i.qtd, i.unit)}, ${i.excluido ? 'now()' : 'NULL'});`,
        ),
      ];
      if (c.faturado)
        sql.push(`UPDATE pedido.pedido SET status = 'aprovado' WHERE id = '${c.id}';
          UPDATE pedido.pedido SET status = '${c.faturado}', valor_faturado_centavos = ${total} WHERE id = '${c.id}';`);
      return sql.join('\n');
    })
    .join('\n');
}

const lerTodos = (): Record<string, { fin: number; atualizado: string }> => {
  const linhas = consultar<{ id: string; fin: number; atualizado: string }>(
    banco.conexao,
    `SELECT id, financeiro_info_centavos AS fin, updated_at::text AS atualizado FROM pedido.pedido`,
  );
  return Object.fromEntries(linhas.map((l) => [l.id, { fin: l.fin, atualizado: l.atualizado }]));
};
const fin = (nome: NomeCaso): number | undefined => lerTodos()[CASOS[nome].id]?.fin;

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — financeiro gravado dos pedidos antigos (T-0158, 0109)', () => {
  let antes: Record<string, { fin: number; atualizado: string }>;
  let aviso: string;

  /** stderr da 0109 (NOTICE): o psql só o devolve no erro, então um erro no fim desfaz tudo (-1) e traz a saída. */
  const avisosDaMigracao = (): string => {
    try {
      rodarScript(banco.conexao, `${readFileSync(CAMINHO, 'utf8')}\nSELECT 1 / 0;`, { transacao: true });
    } catch (e) {
      if (e instanceof ErroPsql) return e.saida;
      throw e;
    }
    throw new Error('a 0109 com 1/0 no fim deveria falhar');
  };

  beforeAll(() => {
    banco = criarBancoDeTeste();
    anteriores = pastaComMigracoesAntesDe('0109');
    const ate0108 = migrar(banco.conexao, { pasta: anteriores.pasta, oficiais: false });
    expect(ate0108).not.toContain(MIGRACAO);
    executar(
      banco.conexao,
      fixturePlataforma(A) + fixtureModulos(A) + fixturePedido(A) + fixturePlataforma(B) + massa(),
    );
    antes = lerTodos();
    aviso = avisosDaMigracao();
    expect(lerTodos()).toEqual(antes);
    expect(migrar(banco.conexao, { oficiais: false })).toContain(MIGRACAO);
  });

  afterAll(() => {
    banco?.remover();
    anteriores?.remover();
  });

  it('legado não faturado preenchido igual ao domain (RN-PED-10 (1)): meio para cima, 1 centavo e negativo', () => {
    expect([fin('antigo'), fin('umCentavo'), fin('negativo'), fin('outroTenant')]).toEqual([8, 1, -148, 1000]);
    for (const nome of ['antigo', 'umCentavo', 'negativo', 'outroTenant'] as const)
      expect(fin(nome), nome).toBe(financeiroDoDomain(CASOS[nome].itens));
    const depois = lerTodos();
    expect(depois[CASOS.antigo.id]?.atualizado).not.toBe(antes[CASOS.antigo.id]?.atualizado);
  });

  it('NOTICE com a contagem dos 4 preenchidos, sem id nem dado pessoal', () => {
    expect(aviso).toMatch(/NOTICE: {2}0109: 4 pedido\(s\) preenchido\(s\)/);
    expect(aviso).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
  });

  it('(a) pedido posterior à 0106 com 0 gravado e itens que dariam ≠ 0 fica intocado (valor e updated_at)', () => {
    const depois = lerTodos();
    for (const nome of ['novoPctZero', 'novoPctComZero'] as const) {
      expect(financeiroDoDomain(CASOS[nome].itens), nome).not.toBe(0);
      expect(depois[CASOS[nome].id], nome).toEqual(antes[CASOS[nome].id]);
      expect(fin(nome), nome).toBe(0);
    }
  });

  it('(b) pedido anterior à 0106 faturado ou faturado em parte fica intocado (valor e updated_at)', () => {
    const depois = lerTodos();
    for (const nome of ['faturado', 'faturadoParcial'] as const) {
      expect(financeiroDoDomain(CASOS[nome].itens), nome).not.toBe(0);
      expect(depois[CASOS[nome].id], nome).toEqual(antes[CASOS[nome].id]);
      expect(fin(nome), nome).toBe(0);
    }
    const status = consultar<{ status: string }>(
      banco.conexao,
      `SELECT status FROM pedido.pedido WHERE id IN ('${CASOS.faturado.id}', '${CASOS.faturadoParcial.id}') ORDER BY status`,
    );
    expect(status.map((l) => l.status)).toEqual(['faturado', 'faturado_parcial']);
  });

  it('coluna já preenchida, sem preço de tabela e a massa comum ficam intocados', () => {
    const depois = lerTodos();
    const intocados = [CASOS.novoPreenchido.id, CASOS.semTabela.id, A.pedido, A.pedidoBko];
    expect(intocados.map((id) => depois[id])).toEqual(intocados.map((id) => antes[id]));
    expect([fin('novoPreenchido'), fin('semTabela')]).toEqual([77, 0]);
  });

  it('cada tenant vê só o próprio pedido preenchido (RLS)', () => {
    const ver = (tenant: string): unknown =>
      consultar(
        banco.conexao,
        `SELECT financeiro_info_centavos AS fin FROM pedido.pedido WHERE financeiro_info_centavos <> 0
         ORDER BY financeiro_info_centavos`,
        { papel: 'macuxierp_app', tenant },
      );
    expect(ver(A.id)).toEqual([{ fin: -148 }, { fin: 1 }, { fin: 8 }, { fin: 77 }]);
    expect(ver(B.id)).toEqual([{ fin: 1000 }]);
  });

  it('(c) a 0109 é idempotente: rodar de novo não muda valor nem updated_at, conta 0 e o registro não a reexecuta', () => {
    const primeira = lerTodos();
    expect(avisosDaMigracao()).toMatch(/NOTICE: {2}0109: 0 pedido\(s\) preenchido\(s\)/);
    rodarScript(banco.conexao, `BEGIN;\n${readFileSync(CAMINHO, 'utf8')}\nCOMMIT;`);
    expect(lerTodos()).toEqual(primeira);
    expect(migrar(banco.conexao, { oficiais: false })).not.toContain(MIGRACAO);
  });
});
