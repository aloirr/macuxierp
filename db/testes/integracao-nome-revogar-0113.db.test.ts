/**
 * T-0166 fase 1, migração 0113: nome editável das integrações e Revogar da integração com o Macuxi FDV.
 * - colunas nome (FDV e /entrada) e revogada_em (FDV), CHECKs, grants e a herança do nome na troca de chave;
 * - integracao_fdv.portal_credencial_renomear, integracao_fdv.portal_credencial_revogar e
 *   cadastros.portal_entrada_credencial_renomear: barreiras (MXS01, MXS13, P0002, MXI01, MXI02, 23514, MXC04),
 *   auditoria sem chave e o nome no portal_ler e no portal_entrada_ler;
 * - a revogada sai de toda leitura de "ativa" (a mesma do worker), com a chave anulada; isolamento entre empresas;
 *   privilégios e reexecução.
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
  recusaComDetalhe,
  recusaDetalhada,
  rodarComo,
  sessaoSql,
} from './apoio.ts';
import { fixturePlataforma, novoTenant } from './fixture.ts';

const MIGRACAO = fileURLToPath(new URL('../migrations/0113_integracao_nome_revogar.sql', import.meta.url));
const CONFIG = 'macuxierp_config';
/** Com cadastros e integracao-fdv. */
const A = novoTenant('nome-0113-a');
/** Com cadastros e integracao-fdv: a outra empresa. */
const B = novoTenant('nome-0113-b');
/** Sem a licença do integracao-fdv nem a do cadastros (credencial gravada direto). */
const C = novoTenant('nome-0113-c');
const SA = '5a000000-0000-4000-8000-000000001111';
const SC = '5a000000-0000-4000-8000-000000001112';
const HASH = '$argon2id$v=19$m=65536,t=3,p=4$c2FsdGZpY3RpY2lv$aGFzaGZpY3RpY2lv';
const CIFRADA_HEX = 'ab'.repeat(40);
const CIFRADA = `decode('${CIFRADA_HEX}', 'hex')`;
const HMAC = `decode('${'cd'.repeat(32)}', 'hex')`;
const CIFRADO_ENTRADA = `decode('${'ef'.repeat(40)}', 'hex')`;
const RENOMEAR = 'integracao_fdv.portal_credencial_renomear(uuid, uuid, text, text)';
const REVOGAR = 'integracao_fdv.portal_credencial_revogar(uuid, uuid, text)';
const RENOMEAR_ENTRADA = 'cadastros.portal_entrada_credencial_renomear(uuid, text, text, text)';

interface Credencial {
  id: string;
  nome: string | null;
  revogada: boolean;
  substituida: boolean;
  cifrada: boolean;
}

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — nome editável e Revogar das integrações (T-0166, 0113)', () => {
  let banco: BancoDeTeste;
  let sessao: string;
  let sessaoConsulta: string;

  const comoConfig = (sql: string, s: string | null = sessao): string =>
    linhas(rodarComo(banco.conexao, `${sessaoSql(s)}${sql}`, { papel: CONFIG }))[0] ?? 'null';
  const json = <T>(sql: string, s: string | null = sessao): T => JSON.parse(comoConfig(sql, s)) as T;
  const um = <T>(sql: string): T => consultar<T>(banco.conexao, sql)[0] as T;
  const recusa = (sql: string, codigo: string, padrao: RegExp, s: string | null = sessao): void =>
    recusaDetalhada(banco.conexao, `${sessaoSql(s)}${sql}`, codigo, padrao, { papel: CONFIG });
  const definirFdv = (t: string, anterior: string | null, prefixo = 'pfx0113'): string =>
    `SELECT integracao_fdv.portal_credencial_definir('${t}', ${anterior === null ? 'NULL' : `'${anterior}'`}, 'conector-0113', 'teste', ${CIFRADA}, '${prefixo}', 1, false, NULL, 'req-def', ARRAY['produto']::text[]);`;
  const definirEntrada = (t: string, conector: string): string =>
    `SELECT cadastros.portal_entrada_credencial_definir('${t}', '${conector}', ${HMAC}, 'mxe_0113', ${CIFRADO_ENTRADA}, 1, 'req-ent');`;
  const credenciais = (t: string): Credencial[] =>
    consultar<Credencial>(
      banco.conexao,
      `SELECT id, nome, revogada_em IS NOT NULL AS revogada, substituida_em IS NOT NULL AS substituida,
              chave_cifrada IS NOT NULL AS cifrada
         FROM integracao_fdv.credencial WHERE tenant_id = '${t}' ORDER BY created_at, id`,
    );
  const ativa = (t: string): string => um<{ id: string }>(`SELECT id FROM integracao_fdv.credencial WHERE tenant_id = '${t}' AND substituida_em IS NULL`).id;
  const renomear = (t: string, id: string, nome: string): string =>
    `SELECT integracao_fdv.portal_credencial_renomear('${t}', '${id}', ${nome === 'NULL' ? 'NULL' : `'${nome}'`}, 'req-ren');`;
  const revogar = (t: string, id: string): string => `SELECT integracao_fdv.portal_credencial_revogar('${t}', '${id}', 'req-rev');`;
  const renomearEntrada = (t: string, conector: string, nome: string): string =>
    `SELECT cadastros.portal_entrada_credencial_renomear('${t}', '${conector}', '${nome}', 'req-ren-e');`;
  const auditoria = (t: string, acao: string): { antes: unknown; depois: unknown; request_id: string; superadmin_id: string }[] =>
    consultar(
      banco.conexao,
      `SELECT antes, depois, request_id, superadmin_id FROM plataforma.auditoria WHERE tenant_id = '${t}' AND acao = '${acao}' ORDER BY ocorrido_em, id`,
    );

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
    executar(
      banco.conexao,
      `${[A, B, C].map(fixturePlataforma).join('')}
UPDATE plataforma.tenant_modulo SET ativo = false WHERE tenant_id = '${C.id}' AND modulo = 'cadastros';
INSERT INTO plataforma.tenant_modulo (tenant_id, modulo) VALUES ('${A.id}', 'integracao-fdv'), ('${B.id}', 'integracao-fdv');
INSERT INTO plataforma.superadmin (id, email, nome, senha_hash, deve_trocar_senha, ativo, perfil)
  VALUES ('${SA}', 'sa0113@plataforma.teste', 'Administracao Ficticia', '${HASH}', false, true, 'superadmin'),
         ('${SC}', 'sc0113@plataforma.teste', 'Consulta Ficticia', '${HASH}', false, true, 'consulta_equipe');
${sessaoDe(sessao, SA)}
${sessaoDe(sessaoConsulta, SC)}
INSERT INTO integracao_fdv.credencial (tenant_id, conector_id, ambiente, chave_cifrada, chave_prefixo)
  VALUES ('${C.id}', 'conector-0113-c', 'teste', ${CIFRADA}, 'pfxc0113');
INSERT INTO cadastros.entrada_credencial (tenant_id, conector_id, chave_hmac, chave_prefixo)
  VALUES ('${C.id}', 'ent-0113-c', ${HMAC}, 'mxe_0113');`,
    );
    for (const t of [A.id, B.id]) comoConfig(definirFdv(t, null));
    comoConfig(definirEntrada(A.id, 'ent-0113-a'));
    comoConfig(definirEntrada(B.id, 'ent-0113-b'));
  });

  afterAll(() => banco?.remover());

  it('(a) colunas, CHECKs e grants: o app lê nome e revogada_em; a leitura não vê a credencial; o config não lê tabela', () => {
    expect(
      consultar(
        banco.conexao,
        `SELECT conrelid::regclass::text AS t, conname, pg_get_constraintdef(oid) AS def FROM pg_constraint
          WHERE conname IN ('credencial_nome_check', 'credencial_revogada_fora', 'entrada_credencial_nome_check') ORDER BY 1, 2`,
      ),
    ).toEqual([
      {
        t: 'cadastros.entrada_credencial',
        conname: 'entrada_credencial_nome_check',
        def: `CHECK (((nome = btrim(nome)) AND ((length(nome) >= 1) AND (length(nome) <= 80)) AND (nome !~ '[[:cntrl:]]'::text)))`,
      },
      {
        t: 'integracao_fdv.credencial',
        conname: 'credencial_nome_check',
        def: `CHECK (((nome = btrim(nome)) AND ((length(nome) >= 1) AND (length(nome) <= 80)) AND (nome !~ '[[:cntrl:]]'::text)))`,
      },
      {
        t: 'integracao_fdv.credencial',
        conname: 'credencial_revogada_fora',
        def: 'CHECK (((revogada_em IS NULL) OR ((substituida_em IS NOT NULL) AND (chave_cifrada IS NULL))))',
      },
    ]);
    const priv = (papel: string, tabela: string, coluna: string): boolean =>
      um<{ ok: boolean }>(`SELECT has_column_privilege('${papel}', '${tabela}', '${coluna}', 'SELECT') AS ok`).ok;
    expect({
      appNome: priv('macuxierp_app', 'integracao_fdv.credencial', 'nome'),
      appRevogada: priv('macuxierp_app', 'integracao_fdv.credencial', 'revogada_em'),
      appCifrada: priv('macuxierp_app', 'integracao_fdv.credencial', 'chave_cifrada'),
      appNomeEntrada: priv('macuxierp_app', 'cadastros.entrada_credencial', 'nome'),
      appHmac: priv('macuxierp_app', 'cadastros.entrada_credencial', 'chave_hmac'),
      workerNome: priv('macuxierp_worker', 'integracao_fdv.credencial', 'nome'),
      leitura: priv('macuxierp_leitura', 'integracao_fdv.credencial', 'nome'),
      leituraEntrada: priv('macuxierp_leitura', 'cadastros.entrada_credencial', 'nome'),
      config: priv(CONFIG, 'integracao_fdv.credencial', 'nome'),
    }).toEqual({ appNome: true, appRevogada: true, appCifrada: false, appNomeEntrada: true, appHmac: false, workerNome: true, leitura: false, leituraEntrada: false, config: false });
    // nome nas pontas com espaço, vazio, acima de 80 ou com controle: o CHECK recusa a escrita direta também
    for (const nome of [' x', '', 'a'.repeat(81), 'a\tb']) {
      recusaDetalhada(banco.conexao, `UPDATE integracao_fdv.credencial SET nome = E'${nome.replace('\t', '\\t')}' WHERE tenant_id = '${C.id}';`, '23514', /credencial_nome_check/);
    }
    // revogada precisa estar fora da ativa e sem a chave
    recusaDetalhada(banco.conexao, `UPDATE integracao_fdv.credencial SET revogada_em = now() WHERE tenant_id = '${C.id}';`, '23514', /credencial_revogada_fora/);
  });

  it('(b) renomear do FDV: grava sem espaço nas pontas, audita antes e depois; o portal_ler traz o nome; mesmo nome não audita', () => {
    const id = ativa(A.id);
    expect(json(renomear(A.id, id, '  Força de vendas  '))).toEqual({ id, nome: 'Força de vendas' });
    expect(json(renomear(A.id, id, 'Força de vendas'))).toEqual({ id, nome: 'Força de vendas' });
    expect(auditoria(A.id, 'integracao-fdv.credencial.renomear')).toEqual([
      { antes: { nome: null }, depois: { nome: 'Força de vendas' }, request_id: 'req-ren', superadmin_id: SA },
    ]);
    expect(json<{ credencial: { nome: string } }>(`SELECT integracao_fdv.portal_ler('${A.id}');`).credencial.nome).toBe('Força de vendas');
    // o nome de A não muda o de B
    expect(credenciais(B.id).map((c) => c.nome)).toEqual([null]);
  });

  it('(c) renomear do FDV: MXS01, MXS13, P0002, MXI01, MXI02, nome inválido e empresa sem o módulo; nada muda', () => {
    const id = ativa(A.id);
    recusa(renomear(A.id, id, 'X'), 'MXS01', /sessão de superadmin inválida/, null);
    recusa(renomear(A.id, id, 'X'), 'MXS13', /perfil de plataforma sem permissão/, sessaoConsulta);
    recusa(renomear(randomUUID(), id, 'X'), 'P0002', /empresa não encontrada/);
    recusa(renomear(A.id, ativa(B.id), 'X'), 'MXI02', /a credencial mudou/);
    recusaComDetalhe(banco.conexao, `${sessaoSql(sessao)}${renomear(C.id, ativa(C.id), 'X')}`, 'MXI04', 'modulo_desligado', { papel: CONFIG });
    for (const nome of ['NULL', '   ', 'a'.repeat(81)]) {
      recusaComDetalhe(banco.conexao, `${sessaoSql(sessao)}${renomear(A.id, id, nome)}`, '23514', 'nome_invalido', { papel: CONFIG });
    }
    recusaComDetalhe(
      banco.conexao,
      `${sessaoSql(sessao)}SELECT integracao_fdv.portal_credencial_renomear('${A.id}', '${id}', E'a\\nb', 'r');`,
      '23514',
      'nome_invalido',
      { papel: CONFIG },
    );
    expect(credenciais(A.id).map((c) => c.nome)).toEqual(['Força de vendas']);
    expect(auditoria(A.id, 'integracao-fdv.credencial.renomear')).toHaveLength(1);
  });

  it('(d) trocar a chave: a credencial nova herda o nome', () => {
    const anterior = ativa(A.id);
    comoConfig(definirFdv(A.id, anterior, 'pfx0114'));
    expect(credenciais(A.id).map((c) => [c.nome, c.substituida, c.revogada])).toEqual([
      ['Força de vendas', true, false],
      ['Força de vendas', false, false],
    ]);
  });

  it('(e) revogar do FDV: sai de toda leitura de ativa (a do worker também), chave anulada, auditado sem chave; de novo = MXI01', () => {
    const id = ativa(A.id);
    recusa(revogar(A.id, id), 'MXS13', /perfil de plataforma sem permissão/, sessaoConsulta);
    recusa(revogar(A.id, ativa(B.id)), 'MXI02', /a credencial mudou/);
    const r = json<{ id: string; revogada_em: string }>(revogar(A.id, id));
    expect(r).toEqual({ id, revogada_em: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/) });
    expect(credenciais(A.id).at(-1)).toEqual({ id, nome: 'Força de vendas', revogada: true, substituida: true, cifrada: false });
    expect(um(`SELECT revogada_em = substituida_em AS igual FROM integracao_fdv.credencial WHERE id = '${id}'`)).toEqual({ igual: true });
    // a leitura do worker (conector-comum.ts) e a do portal não acham ativa
    expect(
      consultar(
        banco.conexao,
        `SELECT id FROM integracao_fdv.credencial WHERE tenant_id = '${A.id}' AND substituida_em IS NULL AND deleted_at IS NULL AND chave_cifrada IS NOT NULL`,
        { papel: 'macuxierp_worker', tenant: A.id },
      ),
    ).toEqual([]);
    expect(json<{ credencial: unknown }>(`SELECT integracao_fdv.portal_ler('${A.id}');`).credencial).toBeNull();
    const aud = auditoria(A.id, 'integracao-fdv.credencial.revogar');
    expect(aud).toEqual([
      {
        antes: { conector_id: 'conector-0113', ambiente: 'teste' },
        depois: { conector_id: 'conector-0113', ambiente: 'teste', revogada: true },
        request_id: 'req-rev',
        superadmin_id: SA,
      },
    ]);
    expect(JSON.stringify(aud)).not.toMatch(new RegExp(`${CIFRADA_HEX}|pfx0114`));
    recusa(revogar(A.id, id), 'MXI01', /cadastre a credencial do FDV antes/);
    recusa(renomear(A.id, id, 'Outro'), 'MXI01', /cadastre a credencial do FDV antes/);
    // B não muda
    expect(credenciais(B.id).map((c) => [c.revogada, c.cifrada])).toEqual([[false, true]]);
  });

  it('(f) depois de revogar: a próxima credencial nasce como a primeira (anterior nulo), sem nome e sem herança', () => {
    comoConfig(definirFdv(A.id, null, 'pfx0113'));
    expect(credenciais(A.id).at(-1)).toMatchObject({ nome: null, revogada: false, substituida: false, cifrada: true });
  });

  it('(g) revogar vale em empresa sem o módulo (medida de segurança); empresa inexistente = P0002', () => {
    const id = ativa(C.id);
    expect(json<{ id: string }>(revogar(C.id, id)).id).toBe(id);
    recusa(revogar(randomUUID(), id), 'P0002', /empresa não encontrada/);
  });

  it('(h) renomear da /entrada: grava, audita, herda na troca e aparece no portal_entrada_ler; barreiras', () => {
    expect(json(renomearEntrada(A.id, 'ent-0113-a', ' Banco do cliente '))).toEqual({ conector_id: 'ent-0113-a', nome: 'Banco do cliente' });
    expect(auditoria(A.id, 'cadastros.entrada.credencial.renomear')).toEqual([
      {
        antes: { conector_id: 'ent-0113-a', nome: null },
        depois: { conector_id: 'ent-0113-a', nome: 'Banco do cliente' },
        request_id: 'req-ren-e',
        superadmin_id: SA,
      },
    ]);
    comoConfig(definirEntrada(A.id, 'ent-0113-a'));
    const ler = (t: string): { conector_id: string; nome: string | null }[] =>
      json<{ credenciais: { conector_id: string; nome: string | null }[] }>(`SELECT cadastros.portal_entrada_ler('${t}');`).credenciais;
    expect(ler(A.id).map((c) => [c.conector_id, c.nome])).toEqual([['ent-0113-a', 'Banco do cliente']]);
    expect(ler(B.id).map((c) => [c.conector_id, c.nome])).toEqual([['ent-0113-b', null]]);
    // revogada e criada de novo com o mesmo conector_id: o identificador é o mesmo, o nome também
    comoConfig(`SELECT cadastros.portal_entrada_credencial_revogar('${A.id}', 'ent-0113-a', 'r');`);
    recusa(renomearEntrada(A.id, 'ent-0113-a', 'X'), 'P0002', /credencial não encontrada/);
    comoConfig(definirEntrada(A.id, 'ent-0113-a'));
    expect(ler(A.id).map((c) => c.nome)).toEqual(['Banco do cliente']);
    // barreiras: conector de outra empresa, sem sessão, Consulta, sem a licença do cadastros, nome inválido
    recusa(renomearEntrada(A.id, 'ent-0113-b', 'X'), 'P0002', /credencial não encontrada/);
    recusa(renomearEntrada(A.id, 'ent-0113-a', 'X'), 'MXS01', /sessão de superadmin inválida/, null);
    recusa(renomearEntrada(A.id, 'ent-0113-a', 'X'), 'MXS13', /perfil de plataforma sem permissão/, sessaoConsulta);
    recusaComDetalhe(banco.conexao, `${sessaoSql(sessao)}${renomearEntrada(C.id, 'ent-0113-c', 'X')}`, 'MXC04', 'modulo_desligado', { papel: CONFIG });
    recusaComDetalhe(banco.conexao, `${sessaoSql(sessao)}${renomearEntrada(A.id, 'ent-0113-a', '  ')}`, '23514', 'nome_invalido', { papel: CONFIG });
    expect(ler(B.id).map((c) => c.nome)).toEqual([null]);
  });

  it('(i) isolamento: o app no tenant A só vê o nome das credenciais de A', () => {
    for (const [tabela, coluna] of [
      ['integracao_fdv.credencial', 'nome'],
      ['cadastros.entrada_credencial', 'nome'],
    ] as const) {
      const r = consultar<{ tenant_id: string }>(banco.conexao, `SELECT tenant_id, ${coluna} FROM ${tabela}`, { papel: 'macuxierp_app', tenant: A.id });
      expect(r.length).toBeGreaterThan(0);
      expect(r.every((x) => x.tenant_id === A.id)).toBe(true);
      expect(consultar(banco.conexao, `SELECT ${coluna} FROM ${tabela}`, { papel: 'macuxierp_app', tenant: null })).toEqual([]);
    }
  });

  it('(j) funções: SECURITY DEFINER, search_path fixo, comentadas, sem PUBLIC; portal só do config; internas de ninguém', () => {
    const r = consultar<Record<string, unknown>>(
      banco.conexao,
      `SELECT p.oid::regprocedure::text AS f, p.prosecdef AS definer, array_to_string(p.proconfig, ',') AS cfg,
         obj_description(p.oid, 'pg_proc') ~ 'T-0166' AS comentado,
         EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a WHERE a.grantee = 0) AS publico,
         has_function_privilege('macuxierp_app', p.oid, 'EXECUTE') AS app,
         has_function_privilege('macuxierp_worker', p.oid, 'EXECUTE') AS worker,
         has_function_privilege('macuxierp_leitura', p.oid, 'EXECUTE') AS leitura,
         has_function_privilege('${CONFIG}', p.oid, 'EXECUTE') AS config
       FROM pg_proc p WHERE p.oid = ANY (ARRAY['${RENOMEAR}'::regprocedure, '${REVOGAR}'::regprocedure,
         '${RENOMEAR_ENTRADA}'::regprocedure, 'plataforma.portal_nome_integracao(text)'::regprocedure,
         'integracao_fdv.credencial_herdar_nome()'::regprocedure, 'cadastros.entrada_credencial_herdar_nome()'::regprocedure,
         'cadastros.portal_entrada_ler(uuid)'::regprocedure, 'integracao_fdv.portal_resumo(integracao_fdv.credencial)'::regprocedure]::oid[])
       ORDER BY 1`,
    );
    const base = { definer: true, cfg: 'search_path=pg_catalog, pg_temp', comentado: true, publico: false, app: false, worker: false, leitura: false };
    expect(r).toEqual([
      { f: 'cadastros.entrada_credencial_herdar_nome()', ...base, config: false },
      { f: 'cadastros.portal_entrada_credencial_renomear(uuid,text,text,text)', ...base, config: true },
      { f: 'cadastros.portal_entrada_ler(uuid)', ...base, config: true },
      { f: 'integracao_fdv.credencial_herdar_nome()', ...base, config: false },
      { f: 'integracao_fdv.portal_credencial_renomear(uuid,uuid,text,text)', ...base, config: true },
      { f: 'integracao_fdv.portal_credencial_revogar(uuid,uuid,text)', ...base, config: true },
      { f: 'integracao_fdv.portal_resumo(integracao_fdv.credencial)', ...base, config: false },
      { f: 'plataforma.portal_nome_integracao(text)', ...base, config: false },
    ]);
  });

  it('(k) reexecutar a 0113 não muda dado, restrição, gatilho nem privilégio', () => {
    const retrato = (): unknown => ({
      c: consultar(banco.conexao, `SELECT id, nome, revogada_em, substituida_em, chave_cifrada IS NULL AS sem FROM integracao_fdv.credencial ORDER BY id`),
      e: consultar(banco.conexao, `SELECT id, nome FROM cadastros.entrada_credencial ORDER BY id`),
      k: consultar(
        banco.conexao,
        `SELECT conname FROM pg_constraint WHERE conrelid IN ('integracao_fdv.credencial'::regclass, 'cadastros.entrada_credencial'::regclass) ORDER BY 1`,
      ),
      g: consultar(
        banco.conexao,
        `SELECT tgname FROM pg_trigger WHERE tgrelid IN ('integracao_fdv.credencial'::regclass, 'cadastros.entrada_credencial'::regclass) AND NOT tgisinternal ORDER BY 1`,
      ),
      p: consultar(
        banco.conexao,
        `SELECT p.oid::regprocedure::text AS f, p.proacl::text AS acl FROM pg_proc p
          WHERE p.oid = ANY (ARRAY['${RENOMEAR}'::regprocedure, '${REVOGAR}'::regprocedure, '${RENOMEAR_ENTRADA}'::regprocedure]::oid[]) ORDER BY 1`,
      ),
      a: consultar(
        banco.conexao,
        `SELECT attname, attacl::text AS acl FROM pg_attribute WHERE attrelid = 'integracao_fdv.credencial'::regclass AND attname IN ('nome', 'revogada_em') ORDER BY 1`,
      ),
    });
    const antes = retrato();
    rodarScript(banco.conexao, readFileSync(MIGRACAO, 'utf8'), { transacao: true });
    expect(retrato()).toEqual(antes);
  });
});
