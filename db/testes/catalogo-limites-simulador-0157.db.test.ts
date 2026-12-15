import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrar } from '../src/migrar.ts';
import {
  type BancoDeTeste,
  consultar,
  criarBancoDeTeste,
  executar,
  pastaComMigracoesAntesDe,
  PG_DISPONIVEL,
  permitirSetRole,
  recusaDetalhada,
  retratoDoTenant,
} from './apoio.ts';
import { fixtureModulos, fixturePlataforma, novoTenant } from './fixture.ts';

const NOME = '0157_catalogo_limites_simulador_v1025.sql';
const SQL = readFileSync(new URL(`../migrations/${NOME}`, import.meta.url), 'utf8');
const A = novoTenant('catalogo-0157');
const B = novoTenant('catalogo-0157-b');
const APP = { papel: 'macuxierp_app', tenant: A.id };
const URL_OFICIAL = 'https://github.com/aloirr/macuxifdv-simulador/releases/latest/download/MacuxiSimulador.zip';

describe.skipIf(!PG_DISPONIVEL)('0157 — catálogo do produto e versão de reserva do Simulador', () => {
  let banco: BancoDeTeste;
  let cursorAnterior: string;
  const dados = () => retratoDoTenant(banco.conexao, A.id, [
    { esquema: 'cadastros', tabela: 'produto' },
    { esquema: 'cadastros', tabela: 'produto_referencia' },
  ]);
  const simulador = () => consultar(banco.conexao, `
    SELECT versao, descricao, url_download, updated_at, deleted_at
      FROM plataforma.programa_repositorio WHERE slug = 'simulador-thathyany'`)[0];

  beforeAll(() => {
    banco = criarBancoDeTeste();
    const anteriores = pastaComMigracoesAntesDe('0157');
    try {
      migrar(banco.conexao, { pasta: anteriores.pasta, oficiais: false });
    } finally {
      anteriores.remover();
    }
    permitirSetRole(banco.conexao);
    executar(banco.conexao, fixturePlataforma(A) + fixtureModulos(A));
    executar(banco.conexao, `UPDATE cadastros.produto SET aplicacao = repeat('á', 2000) WHERE id = '${A.produto}'`, APP);
    executar(banco.conexao, fixturePlataforma(B) + `
      WITH produtos AS (
        INSERT INTO cadastros.produto (tenant_id, codigo, descricao, ncm, unidade_comercial, unidade_tributavel,
                                      grupo_tributacao, deleted_at)
          SELECT '${B.id}', codigo, 'Peça', '22021000', 'UN', 'UN', 'padrao',
                 CASE WHEN codigo = 'excluido' THEN now() END
            FROM unnest(ARRAY['sem-marca','com-id','com-nome','excluido','ref-excluida']) codigo
          RETURNING id, codigo
      )
      INSERT INTO cadastros.produto_referencia (tenant_id, produto_id, ordem, codigo, marca_external_id, marca_nome, deleted_at)
        SELECT '${B.id}', id, 1, 'R-1', CASE WHEN codigo = 'com-id' THEN 'M' END,
               CASE WHEN codigo = 'com-nome' THEN 'Marca' END, CASE WHEN codigo = 'ref-excluida' THEN now() END
          FROM produtos;`);
    cursorAnterior = consultar<{ cursor: string }>(banco.conexao,
      `SELECT max(updated_at)::text AS cursor FROM cadastros.produto WHERE tenant_id = '${B.id}'`)[0]!.cursor;
    const originais = dados();
    expect(simulador()).toMatchObject({ versao: 'v1.0.24', url_download: URL_OFICIAL });
    expect(migrar(banco.conexao, { oficiais: false })).toContain(NOME);
    expect(dados()).toEqual(originais);
    expect(simulador()).toMatchObject({ versao: 'v1.0.25', url_download: URL_OFICIAL });
  });
  afterAll(() => banco?.remover());

  it('o delta REST reapresenta uma única vez o produto vivo com referência sem marca viva', () => {
    const delta = () => consultar(banco.conexao,
      `SELECT codigo, updated_at FROM cadastros.produto WHERE updated_at > '${cursorAnterior}'::timestamptz`,
      { papel: 'macuxierp_app', tenant: B.id });
    const apos = delta();
    expect(apos).toEqual([{ codigo: 'sem-marca', updated_at: expect.any(String) }]);
    executar(banco.conexao, SQL);
    expect(delta()).toEqual(apos);
  });

  it('preserva 32 referências e 20.000 caracteres ao reexecutar e recusa os limites antigos sem perda', () => {
    executar(banco.conexao, `
      -- A fixture já traz REF-1 da Marca X. O mesmo código pode vir de outra marca ou sem marca.
      INSERT INTO cadastros.produto_referencia (tenant_id, produto_id, ordem, marca_nome, codigo)
        VALUES ('${A.id}', '${A.produto}', 2, 'Marca Y', 'REF-1'), ('${A.id}', '${A.produto}', 3, NULL, 'REF-1');
      INSERT INTO cadastros.produto_referencia (tenant_id, produto_id, ordem, codigo)
        SELECT '${A.id}', '${A.produto}', n, 'REF-' || n FROM generate_series(4, 32) n;
      UPDATE cadastros.produto SET aplicacao = repeat('ç', 20000) WHERE id = '${A.produto}';`, APP);
    expect(consultar(banco.conexao, `
      SELECT length(p.aplicacao) AS tamanho, count(r.id)::int AS total FROM cadastros.produto p
        JOIN cadastros.produto_referencia r ON r.produto_id = p.id WHERE p.id = '${A.produto}' GROUP BY p.id`, APP))
      .toEqual([{ tamanho: 20000, total: 32 }]);
    const gravados = dados();
    executar(banco.conexao, SQL);
    // No ERP a reversão exigiria uma migração nova. Os CHECKs da 0096 precisam validar todas as linhas.
    recusaDetalhada(banco.conexao,
      'ALTER TABLE cadastros.produto ADD CONSTRAINT teste_aplicacao_ck CHECK (length(aplicacao) BETWEEN 1 AND 2000)',
      '23514', /teste_aplicacao_ck/);
    recusaDetalhada(banco.conexao,
      'ALTER TABLE cadastros.produto_referencia ADD CONSTRAINT teste_ordem_ck CHECK (ordem BETWEEN 1 AND 3)',
      '23514', /teste_ordem_ck/);
    expect(dados()).toEqual(gravados);
  });

  it.each([
    ['v1.0.25', URL_OFICIAL, false],
    ['v1.0.26', URL_OFICIAL, false],
    ['v1.0.24-local', URL_OFICIAL, false],
    ['v1.0.24', 'https://exemplo.teste/privado.zip', false],
    ['v1.0.24', URL_OFICIAL, true],
  ] as const)('mantém intacto o registro %s, URL %s, excluído %s', (versao, url, excluido) => {
    executar(banco.conexao, `
      UPDATE plataforma.programa_repositorio SET versao = '${versao}', url_download = '${url}',
             descricao = 'Descrição personalizada', deleted_at = ${excluido ? 'now()' : 'NULL'}
       WHERE slug = 'simulador-thathyany'`);
    const antes = simulador();
    executar(banco.conexao, SQL);
    expect(simulador()).toEqual(antes);
  });
});
