/**
 * T-0166 fase 1, migração 0114: a janela Entidades da integração "Sistema do cliente → ERP" (/entrada/v1).
 * - cadastros.portal_entrada_entidades(uuid, text): a última carga por entidade (janela de 10 min), aceitos só dos
 *   concluídos, recebendo e o último lote; credencial_ativa;
 * - cadastros.portal_entrada_log(uuid, text, text): os 20 lotes mais novos da entidade;
 * - cadastros.portal_entrada_lote_erros(uuid, uuid): o "Ver erros" do lote, com o external_id mascarado (RD-2800);
 * - índices da releitura a cada 15 s.
 * Conferem as barreiras, o isolamento entre empresas e conectores, a lista igual ao domínio, os privilégios e a reexecução.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrar } from '../src/migrar.ts';
import { rodarScript } from '../src/psql.ts';
import {
  type BancoDeTeste,
  consultar,
  criarBancoDeTeste,
  executar,
  linhas,
  PG_DISPONIVEL,
  permitirSetRole,
  recusaDetalhada,
  rodarComo,
  sessaoSql,
} from './apoio.ts';
import { fixturePlataforma, novoTenant } from './fixture.ts';

const MIGRACAO = fileURLToPath(new URL('../migrations/0114_cadastros_entrada_janela_entidades.sql', import.meta.url));
const CONFIG = 'macuxierp_config';
const LISTA = ['filial', 'vendedor', 'catalogo_no', 'forma_pagamento', 'prazo_pagamento', 'produto', 'produto_unidade', 'preco', 'estoque', 'cliente', 'cliente_endereco'];
const A = novoTenant('janela-0114-a');
const B = novoTenant('janela-0114-b');
const SA = '5a000000-0000-4000-8000-000000001121';
const SC = '5a000000-0000-4000-8000-000000001122';
const HASH = '$argon2id$v=19$m=65536,t=3,p=4$c2FsdGZpY3RpY2lv$aGFzaGZpY3RpY2lv';
const HMAC = `decode('${'cd'.repeat(32)}', 'hex')`;
const CA = 'ent-0114-a';
/** O segundo conector de A: os lotes dele nunca entram na janela do primeiro. */
const CA2 = 'ent-0114-a2';
const CB = 'ent-0114-b';
// hora-fixa-ok: instantes só gravados e devolvidos em ISO, nunca comparados ao relógio
const BASE = Date.parse('2026-11-30T15:00:00.000Z');
const MIN = 60_000;
const FUNCOES = ['cadastros.portal_entrada_entidades(uuid,text)', 'cadastros.portal_entrada_log(uuid,text,text)', 'cadastros.portal_entrada_lote_erros(uuid,uuid)'];

interface Lote {
  chave: string;
  conector: string;
  entidade: string;
  estado: string;
  em: number;
  recebidos: number;
  com_erro?: number;
  erros?: string;
  excluido?: boolean;
}
interface Entidade {
  entidade: string;
  ultima_carga_em: string | null;
  lotes: number;
  registros: number;
  aceitos: number;
  com_erro: number;
  recebendo: boolean;
  ultimo_lote: { id: string; estado: string; erro_codigo: string | null; em: string } | null;
}
interface Janela {
  lido_em: string;
  conector_id: string;
  credencial_ativa: boolean;
  entidades: Entidade[];
}

const iso = (ms: number): string => new Date(BASE + ms).toISOString();
const errosJson = (lista: [number, string | null, string, string | null][]): string =>
  JSON.stringify(lista.map(([indice, external_id, codigo, campo]) => ({ indice, external_id, codigo, campo })));

const LOTES: Lote[] = [
  // produto (A, CA): a carga é p3 (BASE), p2 (BASE - 10 min, borda) e p4 (processando); p1 fica fora; o excluído também
  { chave: 'p1', conector: CA, entidade: 'produto', estado: 'concluido', em: -30 * MIN, recebidos: 100 },
  { chave: 'p2', conector: CA, entidade: 'produto', estado: 'concluido_com_erros', em: -10 * MIN, recebidos: 50, com_erro: 5 },
  { chave: 'p3', conector: CA, entidade: 'produto', estado: 'falhou', em: -1 * MIN, recebidos: 7 },
  { chave: 'p4', conector: CA, entidade: 'produto', estado: 'processando', em: 0, recebidos: 3 },
  { chave: 'px', conector: CA, entidade: 'produto', estado: 'concluido', em: -2 * MIN, recebidos: 1000, excluido: true },
  // cliente (A, CA): um lote com erros por linha (documento, código curto, sem external_id, 9 dígitos)
  {
    chave: 'c1',
    conector: CA,
    entidade: 'cliente',
    estado: 'concluido_com_erros',
    em: -5 * MIN,
    recebidos: 10,
    com_erro: 5,
    erros: errosJson([
      [3, 'P-0001', 'campo_obrigatorio', 'nome'],
      [0, '123.456.789-01', 'campo_invalido', 'cpf'],
      [1, '11222333000181', 'campo_invalido', 'cnpj'],
      [2, null, 'linha_invalida', null],
      [4, 'C-123456789', 'campo_invalido', 'nome'],
    ]),
  },
  // cliente_endereco (A, CA): 205 erros (limite de 200)
  {
    chave: 'e1',
    conector: CA,
    entidade: 'cliente_endereco',
    estado: 'concluido_com_erros',
    em: 0,
    recebidos: 300,
    com_erro: 205,
    erros: JSON.stringify(Array.from({ length: 205 }, (_, i) => ({ indice: i, external_id: `E-${i}`, codigo: 'campo_invalido', campo: 'cep' }))),
  },
  // produto (A, CA2): outro conector da mesma empresa
  { chave: 'q1', conector: CA2, entidade: 'produto', estado: 'concluido', em: 0, recebidos: 999 },
  // produto (B)
  { chave: 'b1', conector: CB, entidade: 'produto', estado: 'concluido_com_erros', em: 0, recebidos: 4, com_erro: 1, erros: errosJson([[0, 'B-SEGREDO', 'campo_invalido', 'nome']]) },
];

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — janela Entidades da /entrada (T-0166, 0114)', () => {
  let banco: BancoDeTeste;
  let sessao: string;
  let sessaoConsulta: string;
  const lote: Record<string, string> = {};

  const comoConfig = (sql: string, s: string | null = sessao): string =>
    linhas(rodarComo(banco.conexao, `${sessaoSql(s)}${sql}`, { papel: CONFIG }))[0] ?? 'null';
  const json = <T>(sql: string): T => JSON.parse(comoConfig(sql)) as T;
  const recusa = (sql: string, codigo: string, padrao: RegExp, s: string | null = sessao): void =>
    recusaDetalhada(banco.conexao, `${sessaoSql(s)}${sql}`, codigo, padrao, { papel: CONFIG });
  const janelaSql = (t: string, c: string): string => `SELECT cadastros.portal_entrada_entidades('${t}', '${c}');`;
  const janela = (t: string, c: string): Janela => json<Janela>(janelaSql(t, c));
  const daEntidade = (t: string, c: string, e: string): Entidade | undefined => janela(t, c).entidades.find((x) => x.entidade === e);
  const logSql = (t: string, c: string, e: string): string => `SELECT cadastros.portal_entrada_log('${t}', '${c}', '${e}');`;
  const errosSql = (t: string, l: string): string => `SELECT cadastros.portal_entrada_lote_erros('${t}', '${l}');`;
  const um = <T>(sql: string): T => consultar<T>(banco.conexao, sql)[0] as T;

  beforeAll(() => {
    banco = criarBancoDeTeste();
    migrar(banco.conexao, { oficiais: false });
    permitirSetRole(banco.conexao);
    sessao = randomUUID();
    sessaoConsulta = randomUUID();
    const sessaoDe = (id: string, sa: string): string =>
      // hora-fixa-ok: a validade da sessão de superadmin só precisa estar no futuro
      `INSERT INTO plataforma.sessao_superadmin (id, superadmin_id, token_hash, expira_em, ultimo_uso_em)
  VALUES ('${id}', '${sa}', encode(sha256(convert_to('${id}', 'UTF8')), 'hex'), now() + interval '8 hours', now());`;
    const final = (e: string): boolean => !['recebido', 'processando'].includes(e);
    executar(
      banco.conexao,
      `${[A, B].map(fixturePlataforma).join('')}
INSERT INTO plataforma.superadmin (id, email, nome, senha_hash, deve_trocar_senha, ativo, perfil)
  VALUES ('${SA}', 'sa0114@plataforma.teste', 'Administracao Ficticia', '${HASH}', false, true, 'superadmin'),
         ('${SC}', 'sc0114@plataforma.teste', 'Consulta Ficticia', '${HASH}', false, true, 'consulta_equipe');
${sessaoDe(sessao, SA)}
${sessaoDe(sessaoConsulta, SC)}
INSERT INTO cadastros.entrada_credencial (tenant_id, conector_id, chave_hmac, chave_prefixo)
  VALUES ('${A.id}', '${CA}', ${HMAC}, 'mxe_0114'), ('${A.id}', '${CA2}', ${HMAC}, 'mxe_0114'), ('${B.id}', '${CB}', ${HMAC}, 'mxe_0114');
${LOTES.map((l) => {
  const t = l.conector === CB ? B.id : A.id;
  return `INSERT INTO cadastros.entrada_lote (tenant_id, credencial_id, conector_id, entidade, idempotency_key, hash_corpo, corpo,
  recebidos, com_erro, estado, erros, erro_codigo, concluido_em, created_at, deleted_at)
  SELECT '${t}', c.id, c.conector_id, '${l.entidade}', 'chave-0114-${l.chave}', repeat('e', 64),
    ${final(l.estado) ? 'NULL' : `'{"registros": []}'`}, ${l.recebidos}, ${l.com_erro ?? 0}, '${l.estado}', '${l.erros ?? '[]'}'::jsonb,
    ${l.estado === 'falhou' ? `'corpo_invalido'` : 'NULL'}, ${final(l.estado) ? `'${iso(l.em + 1000)}'` : 'NULL'}, '${iso(l.em)}',
    ${l.excluido ? 'now()' : 'NULL'}
  FROM cadastros.entrada_credencial c WHERE c.tenant_id = '${t}' AND c.conector_id = '${l.conector}';`;
}).join('\n')}`,
    );
    for (const r of consultar<{ k: string; id: string }>(banco.conexao, `SELECT right(idempotency_key, 2) AS k, id FROM cadastros.entrada_lote`)) {
      lote[r.k] = r.id;
    }
  });

  afterAll(() => banco?.remover());

  it('(a) a lista da janela = o domínio cadastros.entrada_entidade = a lista oficial do FDV, na ordem de carga', () => {
    expect(um(`SELECT cadastros.portal_entrada_entidades_lista() AS l`)).toEqual({ l: LISTA });
    expect(um(`SELECT integracao_fdv.portal_entidades_f2() AS l`)).toEqual({ l: LISTA });
    const def = um<{ d: string }>(
      `SELECT pg_get_constraintdef(c.oid) AS d FROM pg_constraint c WHERE c.contypid = 'cadastros.entrada_entidade'::regtype`,
    ).d;
    expect([...def.matchAll(/'([a-z_]+)'::text/g)].map((m) => m[1]).sort()).toEqual([...LISTA].sort());
  });

  it('(b) janela: última carga de 10 min por entidade; aceitos só dos concluídos; recebendo; último lote; nada de outro conector', () => {
    const j = janela(A.id, CA);
    expect(Object.keys(j).sort()).toEqual(['conector_id', 'credencial_ativa', 'entidades', 'lido_em']);
    expect(j).toMatchObject({ conector_id: CA, credencial_ativa: true });
    expect(j.entidades.map((e) => e.entidade)).toEqual(LISTA);
    for (const e of j.entidades) expect(Object.keys(e).sort()).toEqual(['aceitos', 'com_erro', 'entidade', 'lotes', 'recebendo', 'registros', 'ultima_carga_em', 'ultimo_lote']);
    // p4 + p3 + p2 (borda); fora: p1, o excluído e o q1 (do outro conector)
    expect(daEntidade(A.id, CA, 'produto')).toEqual({
      entidade: 'produto',
      ultima_carga_em: iso(0),
      lotes: 3,
      registros: 60,
      aceitos: 45,
      com_erro: 5,
      recebendo: true,
      ultimo_lote: { id: lote.p4, estado: 'processando', erro_codigo: null, em: iso(0) },
    });
    expect(daEntidade(A.id, CA, 'cliente')).toMatchObject({ lotes: 1, registros: 10, aceitos: 5, com_erro: 5, recebendo: false, ultimo_lote: { estado: 'concluido_com_erros', em: iso(-5 * MIN + 1000) } });
    expect(daEntidade(A.id, CA, 'filial')).toEqual({ entidade: 'filial', ultima_carga_em: null, lotes: 0, registros: 0, aceitos: 0, com_erro: 0, recebendo: false, ultimo_lote: null });
    expect(daEntidade(A.id, CA2, 'produto')).toMatchObject({ lotes: 1, registros: 999, aceitos: 999, recebendo: false });
  });

  it('(c) janela: credencial revogada = credencial_ativa false, os números ficam; conector de outra empresa ou inexistente = P0002', () => {
    comoConfig(`SELECT cadastros.portal_entrada_credencial_revogar('${A.id}', '${CA2}', 'r');`);
    expect(janela(A.id, CA2)).toMatchObject({ credencial_ativa: false });
    expect(daEntidade(A.id, CA2, 'produto')).toMatchObject({ registros: 999 });
    for (const c of [CB, 'nao-existe']) recusa(janelaSql(A.id, c), 'P0002', /credencial não encontrada/);
    recusa(janelaSql(randomUUID(), CA), 'P0002', /empresa não encontrada/);
  });

  it('(d) isolamento: B vê só o que é de B; nada de A sai na leitura de B', () => {
    expect(daEntidade(B.id, CB, 'produto')).toMatchObject({ lotes: 1, registros: 4, aceitos: 3, com_erro: 1 });
    const texto = comoConfig(`SELECT ${janelaSql(B.id, CB).slice(7, -1)}::text || ${logSql(B.id, CB, 'produto').slice(7, -1)}::text;`);
    for (const p of [A.id, CA, lote.p2 ?? '', 'P-0001']) expect({ p, achou: texto.includes(p) }).toEqual({ p, achou: false });
    recusa(errosSql(B.id, lote.c1 ?? ''), 'P0002', /lote não encontrado/);
  });

  it('(e) log: os lotes da entidade e do conector, do mais novo, com aceitos nulo fora dos concluídos; entidade fora = 23514', () => {
    const l = json<{ envios: { id: string; estado: string; registros: number; aceitos: number | null; com_erro: number; erro_codigo: string | null; em: string; concluido_em: string | null }[] }>(
      logSql(A.id, CA, 'produto'),
    );
    expect(Object.keys(l)).toEqual(['envios']);
    expect(l.envios.map((e) => e.id)).toEqual([lote.p4, lote.p3, lote.p2, lote.p1]);
    expect(l.envios.map((e) => e.aceitos)).toEqual([null, null, 45, 100]);
    expect(l.envios[1]).toEqual({ id: lote.p3, em: iso(-1 * MIN), estado: 'falhou', registros: 7, aceitos: null, com_erro: 0, erro_codigo: 'corpo_invalido', concluido_em: iso(-1 * MIN + 1000) });
    expect(json<{ envios: unknown[] }>(logSql(A.id, CA, 'filial')).envios).toEqual([]);
    recusa(logSql(A.id, CA, 'titulo'), '23514', /entidade fora da entrada/);
    recusa(logSql(A.id, CB, 'produto'), 'P0002', /credencial não encontrada/);
    // o limite de 20
    executar(
      banco.conexao,
      `INSERT INTO cadastros.entrada_lote (tenant_id, credencial_id, conector_id, entidade, idempotency_key, hash_corpo, recebidos, estado, concluido_em, created_at)
       SELECT '${A.id}', c.id, c.conector_id, 'vendedor', 'chave-0114-v' || i, repeat('e', 64), 1, 'concluido', now(), now() - i * interval '1 minute'
         FROM cadastros.entrada_credencial c, generate_series(1, 25) i WHERE c.tenant_id = '${A.id}' AND c.conector_id = '${CA}';`,
    );
    expect(json<{ envios: unknown[] }>(logSql(A.id, CA, 'vendedor')).envios).toHaveLength(20);
  });

  it('(f) Ver erros: o lote e os erros por indice com o external_id mascarado (9+ dígitos); limite de 200; P0002 fora da empresa', () => {
    const r = json<{ lote: unknown; total_erros: number; erros: unknown[] }>(errosSql(A.id, lote.c1 ?? ''));
    expect(r.lote).toEqual({ id: lote.c1, entidade: 'cliente', em: iso(-5 * MIN), estado: 'concluido_com_erros', registros: 10, com_erro: 5, erro_codigo: null });
    expect(r.total_erros).toBe(5);
    expect(r.erros).toEqual([
      { registro: '***8901', codigo: 'campo_invalido', campo: 'cpf' },
      { registro: '***0181', codigo: 'campo_invalido', campo: 'cnpj' },
      { registro: null, codigo: 'linha_invalida', campo: null },
      { registro: 'P-0001', codigo: 'campo_obrigatorio', campo: 'nome' },
      { registro: '***6789', codigo: 'campo_invalido', campo: 'nome' },
    ]);
    const texto = JSON.stringify(r);
    for (const p of ['123.456', '11222333000181', '123456789', 'external_id', 'corpo']) expect({ p, achou: texto.includes(p) }).toEqual({ p, achou: false });
    const grande = json<{ total_erros: number; erros: { registro: string }[] }>(errosSql(A.id, lote.e1 ?? ''));
    expect(grande.total_erros).toBe(205);
    expect(grande.erros).toHaveLength(200);
    expect([grande.erros[0]?.registro, grande.erros[199]?.registro]).toEqual(['E-0', 'E-199']);
    for (const l of [lote.b1, lote.px, randomUUID()]) recusa(errosSql(A.id, l ?? ''), 'P0002', /lote não encontrado/);
  });

  it('(g) IN3: as três consultas exigem sessão e integração × ver', () => {
    const janelaConsulta = janelaSql(A.id, CA);
    const logConsulta = logSql(A.id, CA, 'produto');
    const errosConsulta = errosSql(A.id, lote.c1 ?? '');
    const consultas = [janelaConsulta, logConsulta, errosConsulta];

    for (const sql of consultas) recusa(sql, 'MXS01', /sessão de superadmin inválida/, null);
    const dados = JSON.parse(comoConfig(janelaConsulta, sessaoConsulta)) as Janela;
    expect(dados.conector_id).toBe(CA);
    expect(dados.entidades).toEqual(janela(A.id, CA).entidades);
    for (const sql of [logConsulta, errosConsulta]) {
      expect(JSON.parse(comoConfig(sql, sessaoConsulta))).toEqual(json(sql));
    }

    const permissao = "WHERE perfil = 'consulta_equipe' AND assunto = 'integracao' AND verbo = 'ver'";
    executar(banco.conexao, `UPDATE plataforma.perfil_permissao SET permitido = false ${permissao}`);
    try {
      for (const sql of consultas) recusa(sql, 'MXS13', /perfil de plataforma sem permissão/, sessaoConsulta);
    } finally {
      executar(banco.conexao, `UPDATE plataforma.perfil_permissao SET permitido = true ${permissao}`);
    }
  });

  it('(h) privilégios: portal só do config; internas de ninguém; SECURITY DEFINER, search_path fixo e comentadas', () => {
    const r = consultar<Record<string, unknown>>(
      banco.conexao,
      `SELECT p.oid::regprocedure::text AS f, p.prosecdef AS definer, array_to_string(p.proconfig, ',') AS cfg,
         obj_description(p.oid, 'pg_proc') ~ 'T-0166' AS comentado,
         EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a WHERE a.grantee = 0) AS publico,
         has_function_privilege('macuxierp_app', p.oid, 'EXECUTE') AS app,
         has_function_privilege('macuxierp_worker', p.oid, 'EXECUTE') AS worker,
         has_function_privilege('macuxierp_leitura', p.oid, 'EXECUTE') AS leitura,
         has_function_privilege('${CONFIG}', p.oid, 'EXECUTE') AS config
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'cadastros' AND p.proname IN ('portal_entrada_entidades', 'portal_entrada_log', 'portal_entrada_lote_erros',
        'portal_entrada_entidades_lista', 'portal_entrada_conector') ORDER BY p.oid::regprocedure::text COLLATE "C"`,
    );
    const base = { definer: true, cfg: 'search_path=pg_catalog, pg_temp', comentado: true, publico: false, app: false, worker: false, leitura: false };
    expect(r).toEqual([
      { f: 'cadastros.portal_entrada_conector(uuid,text)', ...base, config: false },
      { f: FUNCOES[0], ...base, config: true },
      { f: 'cadastros.portal_entrada_entidades_lista()', ...base, config: false },
      { f: FUNCOES[1], ...base, config: true },
      { f: FUNCOES[2], ...base, config: true },
    ]);
  });

  it('(i) índices da releitura a cada 15 s', () => {
    expect(
      consultar(
        banco.conexao,
        `SELECT indexrelid::regclass::text AS i, pg_get_indexdef(indexrelid) ~ '\\(tenant_id, (conector_id, )?entidade, created_at\\)' AS colunas
           FROM pg_index WHERE indexrelid IN ('integracao_fdv.lote_envio_entidade_criado_idx'::regclass, 'cadastros.entrada_lote_entidade_criado_idx'::regclass)
          ORDER BY 1`,
      ),
    ).toEqual([
      { i: 'cadastros.entrada_lote_entidade_criado_idx', colunas: true },
      { i: 'integracao_fdv.lote_envio_entidade_criado_idx', colunas: true },
    ]);
  });

  it('(j) reexecutar a 0114 não muda dado, índice, privilégio nem resultado', () => {
    const retrato = (): unknown => ({
      j: janela(A.id, CA).entidades,
      n: um(`SELECT count(*)::int AS n FROM cadastros.entrada_lote`),
      i: um(`SELECT count(*)::int AS n FROM pg_indexes WHERE indexname LIKE '%entidade_criado_idx'`),
      p: consultar(banco.conexao, `SELECT p.oid::regprocedure::text AS f, p.proacl::text AS acl FROM pg_proc p WHERE p.proname LIKE 'portal\\_entrada\\_%' ORDER BY 1`),
    });
    const antes = retrato();
    rodarScript(banco.conexao, readFileSync(MIGRACAO, 'utf8'), { transacao: true });
    expect(retrato()).toEqual(antes);
  });
});
