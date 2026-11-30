/**
 * T-0162 (TST-0015, migração 0108): o código do nó do catálogo é único só entre irmãos. O banco sobe até a 0107 com a
 * massa e uma árvore legada (o legado), depois recebe a 0108: o catalogo_no_codigo_uq (tenant_id, codigo) sai e entra o
 * catalogo_no_pai_codigo_uq (tenant_id, pai_id, codigo) NULLS NOT DISTINCT entre os não excluídos. Mesmo código em pais
 * diferentes passa; no mesmo pai, ou em duas raízes, recusa com 23505; o outro tenant não interfere; reexecutável
 * (docs/banco/README.md, "Código do catálogo único entre irmãos (0108)"). Dados fictícios.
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
  permitirSetRole,
  recusaDetalhada,
  rodarScript,
} from './apoio.ts';
import { fixtureModulos, fixturePlataforma, novoTenant } from './fixture.ts';

const MIGRACAO = '0108_cadastros_catalogo_codigo_irmaos.sql';
const A = novoTenant('cat-0108-a');
const B = novoTenant('cat-0108-b');
const APP_A = { papel: 'macuxierp_app', tenant: A.id };
const APP_B = { papel: 'macuxierp_app', tenant: B.id };
const UQ = /catalogo_no_pai_codigo_uq/;

let banco: BancoDeTeste;
let anteriores: PastaDeMigracoes;

/** Nó do tenant; o pai é achado pelo caminho de códigos a partir da raiz (o código sozinho já não é único). */
function no(codigo: string, caminhoPai: string[] = [], tenant = A.id): string {
  if (caminhoPai.length === 0)
    return `INSERT INTO cadastros.catalogo_no (tenant_id, codigo, nome, nivel)
            VALUES ('${tenant}', '${codigo}', 'Nó ${codigo}', 1);`;
  let pai = `(SELECT id FROM cadastros.catalogo_no WHERE pai_id IS NULL AND codigo = '${caminhoPai[0]}'
              AND deleted_at IS NULL)`;
  for (const c of caminhoPai.slice(1))
    pai = `(SELECT id FROM cadastros.catalogo_no WHERE pai_id = ${pai} AND codigo = '${c}' AND deleted_at IS NULL)`;
  return `INSERT INTO cadastros.catalogo_no (tenant_id, codigo, nome, nivel, pai_id)
          VALUES ('${tenant}', '${codigo}', 'Nó ${codigo}', ${caminhoPai.length + 1}, ${pai});`;
}

const contar = (codigo: string, ctx = APP_A): number =>
  consultar<{ n: number }>(
    banco.conexao,
    `SELECT count(*)::int AS n FROM cadastros.catalogo_no WHERE codigo = '${codigo}' AND deleted_at IS NULL`,
    ctx,
  )[0]?.n ?? -1;

describe.skipIf(!PG_DISPONIVEL)(
  'banco macuxierp — código do catálogo único entre irmãos (T-0162, 0108)',
  () => {
    beforeAll(() => {
      banco = criarBancoDeTeste();
      anteriores = pastaComMigracoesAntesDe('0108');
      expect(migrar(banco.conexao, { pasta: anteriores.pasta, oficiais: false })).not.toContain(MIGRACAO);
      permitirSetRole(banco.conexao);
      // Legado: a massa comum (nó BEB) e uma árvore gravada antes da 0108, com códigos únicos por tenant.
      executar(
        banco.conexao,
        fixturePlataforma(A) + fixtureModulos(A) + fixturePlataforma(B) + fixtureModulos(B),
      );
      executar(banco.conexao, no('PECAS') + no('FREIO', ['PECAS']) + no('MOTOR', ['PECAS']), APP_A);
      expect(migrar(banco.conexao, { oficiais: false })).toContain(MIGRACAO);
    });

    afterAll(() => {
      banco?.remover();
      anteriores?.remover();
    });

    it('troca o índice: sai o (tenant_id, codigo), entra o (tenant_id, pai_id, codigo) NULLS NOT DISTINCT parcial', () => {
      const idx = consultar<{ nome: string; def: string; comentado: boolean }>(
        banco.conexao,
        `SELECT indexname AS nome, indexdef AS def,
              obj_description(format('%I.%I', schemaname, indexname)::regclass, 'pg_class') ~ 'T-0162' AS comentado
       FROM pg_indexes WHERE schemaname = 'cadastros' AND tablename = 'catalogo_no' AND indexdef LIKE '%UNIQUE%'
         AND indexdef LIKE '%codigo%' ORDER BY indexname`,
        {},
      );
      expect(idx).toEqual([
        {
          nome: 'catalogo_no_pai_codigo_uq',
          def: expect.stringMatching(
            /\(tenant_id, pai_id, codigo\) NULLS NOT DISTINCT WHERE \(deleted_at IS NULL\)$/,
          ),
          comentado: true,
        },
      ]);
      // A árvore legada continua lá.
      expect(contar('FREIO') + contar('MOTOR') + contar('PECAS')).toBe(3);
    });

    it('mesmo código em pais diferentes passa (LEVE, PESADA e MOTO em FREIO e em MOTOR; ACESSORIOS em ACESSORIOS)', () => {
      let sql = '';
      for (const pai of ['FREIO', 'MOTOR'])
        for (const c of ['LEVE', 'PESADA', 'MOTO']) sql += no(c, ['PECAS', pai]);
      sql +=
        no('ACESSORIOS') + no('ACESSORIOS', ['ACESSORIOS']) + no('ACESSORIOS', ['ACESSORIOS', 'ACESSORIOS']);
      executar(banco.conexao, sql, APP_A);
      expect([contar('LEVE'), contar('PESADA'), contar('MOTO'), contar('ACESSORIOS')]).toEqual([2, 2, 2, 3]);
    });

    it('mesmo código no mesmo pai recusa com 23505; o excluído (deleted_at) libera o código', () => {
      recusaDetalhada(banco.conexao, no('LEVE', ['PECAS', 'FREIO']), '23505', UQ, APP_A);
      recusaDetalhada(banco.conexao, no('FREIO', ['PECAS']), '23505', UQ, APP_A);
      // Mover um nó para um pai que já tem um filho com o mesmo código também recusa.
      const filho = (pai: string): string =>
        `(SELECT id FROM cadastros.catalogo_no WHERE codigo = '${pai}' AND deleted_at IS NULL)`;
      recusaDetalhada(
        banco.conexao,
        `UPDATE cadastros.catalogo_no SET pai_id = ${filho('FREIO')} WHERE codigo = 'LEVE' AND pai_id = ${filho('MOTOR')};`,
        '23505',
        UQ,
        APP_A,
      );
      executar(
        banco.conexao,
        `UPDATE cadastros.catalogo_no SET deleted_at = now() WHERE codigo = 'MOTO'
         AND pai_id = (SELECT id FROM cadastros.catalogo_no WHERE codigo = 'MOTOR');` +
          no('MOTO', ['PECAS', 'MOTOR']),
        APP_A,
      );
      expect(contar('MOTO')).toBe(2);
    });

    it('duas raízes com o mesmo código recusam (NULLS NOT DISTINCT), inclusive o legado da massa', () => {
      recusaDetalhada(banco.conexao, no('PECAS'), '23505', UQ, APP_A);
      recusaDetalhada(banco.conexao, no('BEB'), '23505', UQ, APP_A);
      // Raiz e filho com o mesmo código não são irmãos: passa.
      executar(banco.conexao, no('PECAS', ['PECAS']), APP_A);
      expect(contar('PECAS')).toBe(2);
    });

    it('tenants diferentes não interferem: o B repete a mesma árvore e as mesmas raízes do A', () => {
      executar(
        banco.conexao,
        no('PECAS', [], B.id) +
          no('FREIO', ['PECAS'], B.id) +
          no('LEVE', ['PECAS', 'FREIO'], B.id) +
          no('ACESSORIOS', [], B.id),
        APP_B,
      );
      expect([contar('PECAS', APP_B), contar('LEVE', APP_B), contar('BEB', APP_B)]).toEqual([1, 1, 1]);
      recusaDetalhada(banco.conexao, no('PECAS', [], B.id), '23505', UQ, APP_B);
      // O A não enxerga o B (RLS) e as contagens do A não mudam.
      expect([contar('PECAS'), contar('LEVE')]).toEqual([2, 2]);
    });

    it('a 0108 é reexecutável: rodar de novo não dá erro, não recria o índice antigo nem mexe nos dados', () => {
      const retrato = (): unknown =>
        consultar(
          banco.conexao,
          `SELECT (SELECT jsonb_agg(indexname ORDER BY indexname) FROM pg_indexes
                  WHERE schemaname = 'cadastros' AND tablename = 'catalogo_no') AS indices,
                (SELECT jsonb_agg(to_jsonb(n) ORDER BY n.id) FROM cadastros.catalogo_no n) AS nos`,
          {},
        );
      const antes = retrato();
      const m = listarMigracoes().find((x) => x.nome === MIGRACAO);
      rodarScript(banco.conexao, `BEGIN;\n${readFileSync(m?.caminho ?? '', 'utf8')}\nCOMMIT;`);
      expect(retrato()).toEqual(antes);
      expect(migrar(banco.conexao, { oficiais: false })).not.toContain(MIGRACAO);
    });
  },
);
