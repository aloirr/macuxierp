/**
 * T-0145a, migração 0103: a tela da integração com o Macuxi FDV por cadastro no /config (RN-INF-13, RN-INF-14).
 * - integracao_fdv.portal_cadastros(uuid): a última carga por cadastro (lotes até 10 min antes do mais recente);
 * - integracao_fdv.portal_log(uuid, text): cada envio ganha id e aceitos, e segue sem registro_external_id;
 * - integracao_fdv.portal_lote_erros(uuid, uuid): o "Ver erros" de um lote, com o documento mascarado na função.
 * Conferem os privilégios (só macuxierp_config), as barreiras, a janela da carga, o mascaramento, o limite de 200, o
 * isolamento entre empresas (lote de outra empresa = P0002) e a reexecução.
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

const MIGRACAO = fileURLToPath(new URL('../migrations/0103_integracao_fdv_portal_cadastros.sql', import.meta.url));
/** A 0109 (T-0166) troca o portal_cadastros depois da 0103: volta o estado final depois de reexecutar a 0103. */
const MIGRACAO_0109 = fileURLToPath(new URL('../migrations/0109_integracao_fdv_com_erro_envio_parado.sql', import.meta.url));
const CONFIG = 'macuxierp_config';
const FUNCOES = [
  'integracao_fdv.portal_cadastros(uuid)',
  'integracao_fdv.portal_log(uuid, text)',
  'integracao_fdv.portal_lote_erros(uuid, uuid)',
] as const;
/** Cargas, lotes de borda e os erros por linha. */
const A = novoTenant('ifdv-0103-a');
/** Outra empresa com lote e erro: não aparece em A. */
const B = novoTenant('ifdv-0103-b');
/** Licenciada, sem credencial nem lote. */
const D = novoTenant('ifdv-0103-d');
const SA = '5a000000-0000-4000-8000-000000001031';
const HASH = '$argon2id$v=19$m=65536,t=3,p=4$c2FsdGZpY3RpY2lv$aGFzaGZpY3RpY2lv';
const CIFRADA = `decode(repeat('ab', 40), 'hex')`;
// hora-fixa-ok: instantes só gravados e devolvidos em ISO, nunca comparados ao relógio
const BASE = Date.parse('2026-11-30T15:00:00.000Z');
const MIN = 60_000;
const EM_VOO = ['montado', 'enviando', 'aceito'];
const COM_HUB = ['aceito', 'concluido', 'concluido_com_erros'];

interface Lote {
  chave: string;
  entidade: string;
  estado: string;
  /** Deslocamento do enviado_em (e do created_at) em ms a partir de BASE. */
  em: number;
  contagens: string;
  repetido?: boolean;
  excluido?: boolean;
  /** Sem enviado_em: a carga usa o created_at. */
  semEnvio?: boolean;
}
interface Cadastro {
  entidade: string;
  ultima_carga_em: string | null;
  lotes: number;
  registros: number;
  aceitos: number;
  com_erro: number;
  enviando: boolean;
}
interface LoteErros {
  lote: { id: string; entidade: string; em: string; registros: number; com_erro: number };
  total_erros: number;
  erros: { registro: string | null; codigo: string; campo: string | null }[];
}

const iso = (ms: number): string => new Date(BASE + ms).toISOString();

const LOTES: Record<'A' | 'B', Lote[]> = {
  A: [
    // produto: a carga é L4 (BASE) e L2 (BASE - 10 min, borda incluída); L3 (1 ms antes da janela) e L1 ficam fora
    { chave: 'a1', entidade: 'produto', estado: 'concluido', em: -30 * MIN, contagens: '{"registros": 100, "hub": {"recebidas": 100, "com_erro": 0}}' },
    { chave: 'a3', entidade: 'produto', estado: 'concluido', em: -10 * MIN - 1, contagens: '{"registros": 7, "hub": {"recebidas": 7, "com_erro": 0}}' },
    { chave: 'a2', entidade: 'produto', estado: 'concluido_com_erros', em: -10 * MIN, contagens: '{"registros": 50, "hub": {"recebidas": 50, "com_erro": 5}}' },
    { chave: 'a4', entidade: 'produto', estado: 'concluido_com_erros', em: 0, contagens: '{"registros": 20, "invalidas": 1, "hub": {"recebidas": 20, "com_erro": 2}}' },
    // fora da conta: repetido, excluído e falhou (este é o mais novo, mas não foi ao Hub)
    { chave: 'a5', entidade: 'produto', estado: 'concluido', em: -1 * MIN, repetido: true, contagens: '{"registros": 1000, "hub": {"recebidas": 1000}}' },
    { chave: 'a6', entidade: 'produto', estado: 'concluido', em: -2 * MIN, excluido: true, contagens: '{"registros": 1000, "hub": {"recebidas": 1000}}' },
    { chave: 'a7', entidade: 'produto', estado: 'falhou', em: 1 * MIN, contagens: '{"registros": 99}' },
    // cliente: um lote em voo (enviando) é a carga, sem o retorno do Hub
    { chave: 'a8', entidade: 'cliente', estado: 'enviando', em: -5 * MIN, contagens: '{"registros": 5}' },
    // filial: recebidas acima dos registros (o teto é o total de registros), sem enviado_em (usa o created_at), texto no lugar de número
    { chave: 'a9', entidade: 'filial', estado: 'concluido', em: -3 * MIN, semEnvio: true, contagens: '{"registros": 4, "hub": {"recebidas": 9, "com_erro": 1}}' },
    { chave: 'aa', entidade: 'filial', estado: 'concluido', em: -4 * MIN, contagens: '{"registros": "7", "hub": {"recebidas": "7", "com_erro": "1"}}' },
  ],
  B: [{ chave: 'b1', entidade: 'produto', estado: 'concluido_com_erros', em: 0, contagens: '{"registros": 3, "hub": {"recebidas": 3, "com_erro": 1}}' }],
};

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — tela da integração FDV por cadastro no /config (T-0145a, RN-INF-14, 0103)', () => {
  let banco: BancoDeTeste;
  let sessao: string;
  const cred: Record<string, string> = {};
  const lote: Record<string, string> = {};

  const comoConfig = (sql: string, s: string | null = sessao): string =>
    linhas(rodarComo(banco.conexao, `${sessaoSql(s)}${sql}`, { papel: CONFIG }))[0] ?? 'null';
  const cadastros = (t: string): { lido_em: string; cadastros: Cadastro[] } =>
    JSON.parse(comoConfig(`SELECT integracao_fdv.portal_cadastros('${t}');`)) as { lido_em: string; cadastros: Cadastro[] };
  const doCadastro = (t: string, e: string): Cadastro | undefined => cadastros(t).cadastros.find((c) => c.entidade === e);
  const loteErrosSql = (t: string, l: string): string => `SELECT integracao_fdv.portal_lote_erros('${t}', '${l}');`;
  const loteErros = (t: string, l: string): LoteErros => JSON.parse(comoConfig(loteErrosSql(t, l))) as LoteErros;
  const um = <T>(sql: string): T => consultar<T>(banco.conexao, sql)[0] as T;
  const inserirLotes = (t: string, lotes: readonly Lote[]): string =>
    lotes
      .map((l) => {
        const voo = EM_VOO.includes(l.estado);
        const em = `'${iso(l.em)}'`;
        return `INSERT INTO integracao_fdv.lote_envio (tenant_id, entidade, credencial_id, modo, chave_idempotencia, estado, repetido,
  contagens, corpo, hub_lote_id, enviado_em, concluido_em, ultimo_erro_codigo, created_at, deleted_at) VALUES
  ('${t}', '${l.entidade}', '${cred[t]}', 'delta', repeat('${l.chave}', 32), '${l.estado}', ${l.repetido ?? false},
   '${l.contagens}'::jsonb, ${voo ? `'{}'` : 'NULL'}, ${COM_HUB.includes(l.estado) ? 'gen_random_uuid()' : 'NULL'},
   ${l.semEnvio ? 'NULL' : em}, ${voo ? 'NULL' : em}, ${['falhou', 'recusado'].includes(l.estado) ? `'rede'` : 'NULL'}, ${em},
   ${l.excluido ? 'now()' : 'NULL'});\n`;
      })
      .join('');

  beforeAll(() => {
    banco = criarBancoDeTeste();
    migrar(banco.conexao, { oficiais: false });
    permitirSetRole(banco.conexao);
    sessao = randomUUID();
    executar(
      banco.conexao,
      // hora-fixa-ok: a validade da sessão de superadmin só precisa estar no futuro
      `${[A, B, D].map(fixturePlataforma).join('')}
INSERT INTO plataforma.tenant_modulo (tenant_id, modulo) VALUES ('${A.id}', 'integracao-fdv'), ('${B.id}', 'integracao-fdv'), ('${D.id}', 'integracao-fdv');
INSERT INTO plataforma.superadmin (id, email, nome, senha_hash, deve_trocar_senha, ativo)
  VALUES ('${SA}', 'sa0103@plataforma.teste', 'Superadmin Ficticio', '${HASH}', false, true);
INSERT INTO plataforma.sessao_superadmin (id, superadmin_id, token_hash, expira_em, ultimo_uso_em)
  VALUES ('${sessao}', '${SA}', encode(sha256(convert_to('${sessao}', 'UTF8')), 'hex'), now() + interval '8 hours', now());`,
    );
    for (const [t, prefixo] of [
      [A.id, 'pfxa0103'],
      [B.id, 'pfxb0103'],
    ] as const) {
      comoConfig(
        `SELECT integracao_fdv.portal_credencial_definir('${t}', NULL, 'conector-0103', 'teste', ${CIFRADA}, '${prefixo}', 1, false, NULL, 'req-def', ARRAY['produto', 'cliente', 'filial']::text[]);`,
      );
      cred[t] = um<{ id: string }>(`SELECT id FROM integracao_fdv.credencial WHERE tenant_id = '${t}' AND substituida_em IS NULL`).id;
    }
    executar(banco.conexao, `${inserirLotes(A.id, LOTES.A)}${inserirLotes(B.id, LOTES.B)}`);
    for (const r of consultar<{ chave: string; id: string }>(
      banco.conexao,
      `SELECT left(chave_idempotencia, 2) AS chave, id FROM integracao_fdv.lote_envio WHERE tenant_id IN ('${A.id}', '${B.id}')`,
    )) {
      lote[r.chave] = r.id;
    }
    // Erros do lote a4 (A): CPF, CNPJ formatado, código interno, 12 dígitos (mascarado também), sem registro, excluído e
    // resolvido. Bordas da máscara no a8 (RD-2800). 205 erros no a1 (limite de 200). Um erro no b1 (B).
    executar(
      banco.conexao,
      `INSERT INTO integracao_fdv.lote_erro (tenant_id, lote_envio_id, indice, origem, entidade, registro_external_id, codigo, campo, resolvido_em, deleted_at) VALUES
  ('${A.id}', '${lote.a4}', 3, 'hub', 'produto', NULL, 'lote_invalido', NULL, NULL, NULL),
  ('${A.id}', '${lote.a4}', 0, 'hub', 'produto', '12345678901', 'campo_invalido', 'nome', NULL, NULL),
  ('${A.id}', '${lote.a4}', 2, 'hub', 'produto', '900000000012', 'campo_invalido', 'preco', NULL, NULL),
  ('${A.id}', '${lote.a4}', 2, 'erp', 'produto', 'SKU-001', 'campo_obrigatorio', 'sku', NULL, NULL),
  ('${A.id}', '${lote.a4}', 1, 'hub', 'produto', '12.345.678/0001-99', 'referencia_ausente', NULL, NULL, NULL),
  ('${A.id}', '${lote.a4}', 4, 'hub', 'produto', '98765432100', 'campo_invalido', 'nome', NULL, now()),
  ('${A.id}', '${lote.a4}', 5, 'hub', 'produto', '11222333000181', 'campo_invalido', 'nome', now(), NULL);
INSERT INTO integracao_fdv.lote_erro (tenant_id, lote_envio_id, indice, origem, entidade, registro_external_id, codigo, campo) VALUES
  ('${A.id}', '${lote.a8}', 0, 'hub', 'cliente', '2345678901', 'campo_invalido', 'cpf'),
  ('${A.id}', '${lote.a8}', 1, 'hub', 'cliente', '1222333000181', 'campo_invalido', 'cnpj'),
  ('${A.id}', '${lote.a8}', 2, 'hub', 'cliente', 'CPF 12345678901', 'campo_invalido', 'cpf'),
  ('${A.id}', '${lote.a8}', 3, 'hub', 'cliente', '11222333000181-matriz', 'campo_invalido', 'cnpj'),
  ('${A.id}', '${lote.a8}', 4, 'hub', 'cliente', '123.456.789-01', 'campo_invalido', 'cpf'),
  ('${A.id}', '${lote.a8}', 5, 'hub', 'cliente', 'P-0001', 'campo_invalido', 'nome'),
  ('${A.id}', '${lote.a8}', 6, 'hub', 'cliente', 'C-12345678', 'campo_invalido', 'nome'),
  ('${A.id}', '${lote.a8}', 7, 'hub', 'cliente', 'C-123456789', 'campo_invalido', 'nome');
INSERT INTO integracao_fdv.lote_erro (tenant_id, lote_envio_id, indice, origem, entidade, registro_external_id, codigo, campo)
  SELECT '${A.id}', '${lote.a1}', i, 'hub', 'produto', 'P-' || i, 'campo_invalido', 'nome' FROM generate_series(0, 204) i;
INSERT INTO integracao_fdv.lote_erro (tenant_id, lote_envio_id, indice, origem, entidade, registro_external_id, codigo, campo)
  VALUES ('${B.id}', '${lote.b1}', 0, 'hub', 'produto', 'B-SEGREDO', 'campo_invalido', 'nome');`,
    );
  });

  afterAll(() => banco?.remover());

  it('(a) EXECUTE só do config; SECURITY DEFINER, search_path fixo, comentadas, sem PUBLIC; app, worker e leitura não executam', () => {
    for (const f of FUNCOES) {
      const r = um<Record<string, unknown>>(
        `SELECT p.prosecdef AS definer, array_to_string(p.proconfig, ',') AS cfg,
           obj_description(p.oid, 'pg_proc') ~ 'T-0145a' AS comentado,
           EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a WHERE a.grantee = 0) AS publico,
           has_function_privilege('macuxierp_app', p.oid, 'EXECUTE') AS app,
           has_function_privilege('macuxierp_worker', p.oid, 'EXECUTE') AS worker,
           has_function_privilege('macuxierp_leitura', p.oid, 'EXECUTE') AS leitura,
           has_function_privilege('${CONFIG}', p.oid, 'EXECUTE') AS config
         FROM pg_proc p WHERE p.oid = '${f}'::regprocedure`,
      );
      expect({ f, r }).toEqual({
        f,
        r: { definer: true, cfg: 'search_path=pg_catalog, pg_temp', comentado: true, publico: false, app: false, worker: false, leitura: false, config: true },
      });
    }
  });

  it('(b) barreiras: sem sessão MXS01; empresa inexistente P0002', () => {
    for (const sql of [`SELECT integracao_fdv.portal_cadastros('${A.id}');`, loteErrosSql(A.id, lote.a4 ?? '')]) {
      recusaDetalhada(banco.conexao, sql, 'MXS01', /sessão de superadmin inválida/, { papel: CONFIG });
    }
    const x = randomUUID();
    for (const sql of [`SELECT integracao_fdv.portal_cadastros('${x}');`, loteErrosSql(x, lote.a4 ?? '')]) {
      recusaDetalhada(banco.conexao, `${sessaoSql(sessao)}${sql}`, 'P0002', /empresa não encontrada/, { papel: CONFIG });
    }
  });

  it('(c) portal_cadastros: um por cadastro da F2, na ordem; janela de 10 min da carga; regra de aceitos da 0088', () => {
    const r = cadastros(A.id);
    expect(Object.keys(r).sort()).toEqual(['cadastros', 'lido_em']);
    expect(r.lido_em).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    const f2 = um<{ f: string[] }>(`SELECT integracao_fdv.portal_entidades_f2() AS f`).f;
    expect(r.cadastros.map((c) => c.entidade)).toEqual(f2);
    for (const c of r.cadastros) expect(Object.keys(c).sort()).toEqual(['aceitos', 'com_erro', 'entidade', 'enviando', 'lotes', 'registros', 'ultima_carga_em']);
    // a4 + a2 (borda de 10 min exatos); fora: a3 (1 ms antes), a1, o repetido, o excluído e o falhou.
    // com_erro desde a 0109 (T-0166, EP1): os erros por linha abertos de qualquer lote (= total_erros do portal_log):
    // 4 do a4 (sem o excluído, o resolvido e o sem registro) + 205 do a1 = 209; 8 do a8 no cliente; nenhum na filial
    expect(doCadastro(A.id, 'produto')).toEqual({ entidade: 'produto', ultima_carga_em: iso(0), lotes: 2, registros: 70, aceitos: 63, com_erro: 209, enviando: false });
    expect(doCadastro(A.id, 'cliente')).toEqual({ entidade: 'cliente', ultima_carga_em: iso(-5 * MIN), lotes: 1, registros: 5, aceitos: 0, com_erro: 8, enviando: true });
    // a9 sem enviado_em usa o created_at; recebidas 9 acima dos registros: o teto é o total (4); o texto não entra na soma
    expect(doCadastro(A.id, 'filial')).toEqual({ entidade: 'filial', ultima_carga_em: iso(-3 * MIN), lotes: 2, registros: 4, aceitos: 4, com_erro: 0, enviando: false });
    for (const c of r.cadastros.filter((x) => !['produto', 'cliente', 'filial'].includes(x.entidade))) {
      expect(c).toEqual({ entidade: c.entidade, ultima_carga_em: null, lotes: 0, registros: 0, aceitos: 0, com_erro: 0, enviando: false });
    }
  });

  it('(d) portal_cadastros: sem credencial nem lote tudo zerado; um tenant não vê o do outro', () => {
    expect(cadastros(D.id).cadastros.every((c) => c.ultima_carga_em === null && c.lotes === 0 && !c.enviando)).toBe(true);
    expect(doCadastro(B.id, 'produto')).toEqual({ entidade: 'produto', ultima_carga_em: iso(0), lotes: 1, registros: 3, aceitos: 2, com_erro: 1, enviando: false });
    expect(doCadastro(B.id, 'cliente')).toMatchObject({ lotes: 0, enviando: false });
  });

  it('(e) portal_log: id e aceitos em cada envio; continua sem registro_external_id nem o código do registro', () => {
    const saida = comoConfig(`SELECT integracao_fdv.portal_log('${A.id}', 'produto');`);
    for (const p of ['registro_external_id', '12345678901', 'SKU-001', 'P-1', 'B-SEGREDO', 'payload', 'fonte_refs']) {
      expect({ p, achou: saida.includes(p) }).toEqual({ p, achou: false });
    }
    const log = JSON.parse(saida) as { envios: { id: string; aceitos: number | null; registros: number; com_erro: number; estado: string }[] };
    for (const e of log.envios) expect(Object.keys(e).sort()).toEqual(['aceitos', 'com_erro', 'em', 'estado', 'id', 'origem', 'registros']);
    // ordem por created_at: a7 (falhou), a4, a5 (repetido), a2, a3, a1 (o excluído fica fora)
    expect(log.envios.map((e) => e.id)).toEqual([lote.a7, lote.a4, lote.a5, lote.a2, lote.a3, lote.a1]);
    expect(log.envios.map((e) => e.aceitos)).toEqual([null, 18, 1000, 45, 7, 100]);
    expect(log.envios[1]).toMatchObject({ registros: 21, com_erro: 6 });
  });

  it('(f) portal_lote_erros: resumo do lote, erros por indice e origem com o documento mascarado; sem o excluído', () => {
    const r = loteErros(A.id, lote.a4 ?? '');
    expect(Object.keys(r).sort()).toEqual(['erros', 'lote', 'total_erros']);
    expect(r.lote).toEqual({ id: lote.a4, entidade: 'produto', em: iso(0), registros: 21, com_erro: 6 });
    expect(r.total_erros).toBe(6);
    expect(r.erros).toEqual([
      { registro: '***8901', codigo: 'campo_invalido', campo: 'nome' },
      { registro: '***0199', codigo: 'referencia_ausente', campo: null },
      { registro: 'SKU-001', codigo: 'campo_obrigatorio', campo: 'sku' },
      { registro: '***0012', codigo: 'campo_invalido', campo: 'preco' },
      { registro: null, codigo: 'lote_invalido', campo: null },
      { registro: '***0181', codigo: 'campo_invalido', campo: 'nome' },
    ]);
    const texto = JSON.stringify(r);
    for (const p of ['12345678901', '0001-99', '98765432100', '11222333000181', '900000000012', 'registro_external_id', 'payload']) {
      expect({ p, achou: texto.includes(p) }).toEqual({ p, achou: false });
    }
  });

  it('(f2) portal_lote_erros: 9 ou mais dígitos no total = *** + 4 últimos, com prefixo, sufixo ou máscara; até 8 sai como está (RD-2800)', () => {
    const r = loteErros(A.id, lote.a8 ?? '');
    expect(r.erros.map((e) => e.registro)).toEqual([
      '***8901', // CPF de 10 dígitos (zero à esquerda perdido)
      '***0181', // CNPJ de 13 dígitos
      '***8901', // "CPF 12345678901"
      '***0181', // sufixo "-matriz"
      '***8901', // formatado 123.456.789-01
      'P-0001', // código curto
      'C-12345678', // 8 dígitos: o limite, sai como está
      '***6789', // 9 dígitos: mascarado
    ]);
    const texto = JSON.stringify(r);
    for (const p of ['2345678901', '1222333000181', 'CPF', 'matriz', '123.456', '123456789']) {
      expect({ p, achou: texto.includes(p) }).toEqual({ p, achou: false });
    }
  });

  it('(g) portal_lote_erros: até 200 erros com o total; lote de outra empresa, excluído ou inexistente = P0002', () => {
    const r = loteErros(A.id, lote.a1 ?? '');
    expect(r.total_erros).toBe(205);
    expect(r.erros).toHaveLength(200);
    expect(r.erros[0]?.registro).toBe('P-0');
    expect(r.erros[199]?.registro).toBe('P-199');
    for (const l of [lote.b1, lote.a6, randomUUID()]) {
      recusaDetalhada(banco.conexao, `${sessaoSql(sessao)}${loteErrosSql(A.id, l ?? '')}`, 'P0002', /lote não encontrado/, { papel: CONFIG });
    }
    expect(loteErros(B.id, lote.b1 ?? '').erros).toEqual([{ registro: 'B-SEGREDO', codigo: 'campo_invalido', campo: 'nome' }]);
  });

  it('(h) reexecutar a 0103 não muda dado, privilégio nem resultado', () => {
    const privilegios = (): unknown =>
      consultar(
        banco.conexao,
        `SELECT p.oid::regprocedure::text AS f, pg_get_userbyid(p.proowner) AS dono, p.prosecdef, p.proconfig, p.proacl::text AS acl
           FROM pg_proc p WHERE p.oid = ANY (ARRAY[${FUNCOES.map((f) => `'${f}'::regprocedure`).join(', ')}]::oid[]) ORDER BY 1`,
      );
    const contar = (): unknown => um(`SELECT (SELECT count(*) FROM integracao_fdv.lote_envio)::int AS l, (SELECT count(*) FROM integracao_fdv.lote_erro)::int AS e`);
    const antes = { p: privilegios(), n: contar(), c: cadastros(A.id).cadastros, e: loteErros(A.id, lote.a4 ?? '') };
    rodarScript(banco.conexao, readFileSync(MIGRACAO, 'utf8'), { transacao: true });
    rodarScript(banco.conexao, readFileSync(MIGRACAO_0109, 'utf8'), { transacao: true });
    expect({ p: privilegios(), n: contar(), c: cadastros(A.id).cadastros, e: loteErros(A.id, lote.a4 ?? '') }).toEqual(antes);
  });
});
