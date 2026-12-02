/**
 * T-0166 fase 1, migrações 0111 e 0112 (EP1 e CT1 do Alexandre; RN-INF-14, RN-INF-13).
 * - 0111: portal_cadastros.com_erro = erros por linha abertos (o total_erros do portal_log, o que o "Ver erros" mostra);
 *   portal_ler (portal_estado) ganha envio_parado_motivo (pausa; senão último lote recusado/falhou; senão nulo).
 * - 0112: contração do catalogo_no: a lista oficial (portal_entidades_f2) tem os 11, com o catalogo_no depois do
 *   vendedor, e a conferência perde o caso provisório.
 * Conferem os números, a precedência do motivo, o isolamento entre empresas, os privilégios e a reexecução.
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

const MIGRACOES = ['0111_integracao_fdv_com_erro_envio_parado', '0112_integracao_fdv_catalogo_no_oficial'].map((m) =>
  fileURLToPath(new URL(`../migrations/${m}.sql`, import.meta.url)),
);
const CONFIG = 'macuxierp_config';
/** ENTIDADES_ENVIO_FDV do SDK depois da contração (o teste do db não importa o SDK: trava a cópia aqui). */
const OFICIAIS = ['filial', 'vendedor', 'catalogo_no', 'forma_pagamento', 'prazo_pagamento', 'produto', 'produto_unidade', 'preco', 'estoque', 'cliente', 'cliente_endereco'];
const A = novoTenant('ifdv-0111-a');
const B = novoTenant('ifdv-0111-b');
const SA = '5a000000-0000-4000-8000-000000001091';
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
  em: number;
}
interface Cadastro {
  entidade: string;
  com_erro: number;
  lotes: number;
}
interface Estado {
  credencial: { nome: string | null } | null;
  cadastros: { entidade: string; pausada_motivo: string | null; envio_parado_motivo: string | null; erros_abertos: number; ultimo_lote: { estado: string } | null }[];
}

const iso = (ms: number): string => new Date(BASE + ms).toISOString();

const LOTES: Record<'A' | 'B', Lote[]> = {
  A: [
    // produto: dois lotes com erro aberto (um registro repete o erro nos dois: conta uma vez); o mais novo concluiu
    { chave: 'a1', entidade: 'produto', estado: 'concluido_com_erros', em: -60 * MIN },
    { chave: 'a2', entidade: 'produto', estado: 'concluido_com_erros', em: 0 },
    // cliente: o último lote foi recusado (sem pausa): Envio parado lote_recusado, sem erro por linha
    { chave: 'c1', entidade: 'cliente', estado: 'concluido', em: -30 * MIN },
    { chave: 'c2', entidade: 'cliente', estado: 'recusado', em: 0 },
    // filial: falhou e depois concluiu: o motivo some
    { chave: 'f1', entidade: 'filial', estado: 'falhou', em: -30 * MIN },
    { chave: 'f2', entidade: 'filial', estado: 'concluido', em: 0 },
    // preco: falhou por último
    { chave: 'b3', entidade: 'preco', estado: 'falhou', em: 0 },
    // estoque: pausado (versao) e o último lote recusado: a pausa vem antes
    { chave: 'e1', entidade: 'estoque', estado: 'recusado', em: 0 },
    // catalogo_no: um lote concluído com erro aberto (a 0112 o põe na lista oficial)
    { chave: 'd1', entidade: 'catalogo_no', estado: 'concluido_com_erros', em: 0 },
  ],
  B: [{ chave: 'b1', entidade: 'produto', estado: 'recusado', em: 0 }],
};

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — Com erro, Envio parado e catalogo_no oficial (T-0166, 0111 e 0112)', () => {
  let banco: BancoDeTeste;
  let sessao: string;
  const cred: Record<string, string> = {};
  const lote: Record<string, string> = {};

  const comoConfig = (sql: string): string => linhas(rodarComo(banco.conexao, `${sessaoSql(sessao)}${sql}`, { papel: CONFIG }))[0] ?? 'null';
  const cadastros = (t: string): Cadastro[] => (JSON.parse(comoConfig(`SELECT integracao_fdv.portal_cadastros('${t}');`)) as { cadastros: Cadastro[] }).cadastros;
  const comErro = (t: string): Record<string, number> => Object.fromEntries(cadastros(t).map((c) => [c.entidade, c.com_erro]));
  const ler = (t: string): Estado => JSON.parse(comoConfig(`SELECT integracao_fdv.portal_ler('${t}');`)) as Estado;
  const motivos = (t: string): Record<string, string | null> => Object.fromEntries(ler(t).cadastros.map((c) => [c.entidade, c.envio_parado_motivo]));
  const totalLog = (t: string, e: string): number =>
    (JSON.parse(comoConfig(`SELECT integracao_fdv.portal_log('${t}', '${e}');`)) as { total_erros: number }).total_erros;
  const um = <T>(sql: string): T => consultar<T>(banco.conexao, sql)[0] as T;
  const inserirLotes = (t: string, lotes: readonly Lote[]): string =>
    lotes
      .map((l) => {
        const voo = EM_VOO.includes(l.estado);
        const em = `'${iso(l.em)}'`;
        return `INSERT INTO integracao_fdv.lote_envio (tenant_id, entidade, credencial_id, modo, chave_idempotencia, estado,
  contagens, corpo, hub_lote_id, enviado_em, concluido_em, ultimo_erro_codigo, created_at) VALUES
  ('${t}', '${l.entidade}', '${cred[t]}', 'delta', repeat('${l.chave}', 32), '${l.estado}', '{"registros": 3}'::jsonb,
   ${voo ? `'{}'` : 'NULL'}, ${COM_HUB.includes(l.estado) ? 'gen_random_uuid()' : 'NULL'}, ${em}, ${voo ? 'NULL' : em},
   ${['falhou', 'recusado'].includes(l.estado) ? `'rede'` : 'NULL'}, ${em});\n`;
      })
      .join('');
  const erro = (t: string, l: string, i: number, entidade: string, registro: string | null, codigo: string, campo: string | null, extra = 'NULL, NULL'): string =>
    `('${t}', '${lote[l]}', ${i}, 'hub', '${entidade}', ${registro === null ? 'NULL' : `'${registro}'`}, '${codigo}', ${campo === null ? 'NULL' : `'${campo}'`}, ${extra})`;

  beforeAll(() => {
    banco = criarBancoDeTeste();
    migrar(banco.conexao, { oficiais: false });
    permitirSetRole(banco.conexao);
    sessao = randomUUID();
    executar(
      banco.conexao,
      // hora-fixa-ok: a validade da sessão de superadmin só precisa estar no futuro
      `${[A, B].map(fixturePlataforma).join('')}
INSERT INTO plataforma.tenant_modulo (tenant_id, modulo) VALUES ('${A.id}', 'integracao-fdv'), ('${B.id}', 'integracao-fdv');
INSERT INTO plataforma.superadmin (id, email, nome, senha_hash, deve_trocar_senha, ativo)
  VALUES ('${SA}', 'sa0111@plataforma.teste', 'Superadmin Ficticio', '${HASH}', false, true);
INSERT INTO plataforma.sessao_superadmin (id, superadmin_id, token_hash, expira_em, ultimo_uso_em)
  VALUES ('${sessao}', '${SA}', encode(sha256(convert_to('${sessao}', 'UTF8')), 'hex'), now() + interval '8 hours', now());`,
    );
    for (const [t, prefixo] of [
      [A.id, 'pfxa0111'],
      [B.id, 'pfxb0111'],
    ] as const) {
      // 0112: catalogo_no entra pela lista oficial, sem o caso provisório
      comoConfig(
        `SELECT integracao_fdv.portal_credencial_definir('${t}', NULL, 'conector-0111', 'teste', ${CIFRADA}, '${prefixo}', 1, false, NULL, 'req-def', ARRAY['produto', 'cliente', 'filial', 'preco', 'estoque', 'catalogo_no']::text[]);`,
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
    executar(
      banco.conexao,
      `INSERT INTO integracao_fdv.lote_erro (tenant_id, lote_envio_id, indice, origem, entidade, registro_external_id, codigo, campo, resolvido_em, deleted_at) VALUES
  ${[
    // produto: P-1 nome nos dois lotes (conta 1), P-1 preco (outro campo: conta), P-2, P-3 resolvido, P-4 excluído, sem registro
    erro(A.id, 'a1', 0, 'produto', 'P-1', 'campo_invalido', 'nome'),
    erro(A.id, 'a2', 0, 'produto', 'P-1', 'campo_invalido', 'nome'),
    erro(A.id, 'a2', 1, 'produto', 'P-1', 'campo_invalido', 'preco'),
    erro(A.id, 'a2', 2, 'produto', 'P-2', 'referencia_ausente', null),
    erro(A.id, 'a2', 3, 'produto', 'P-3', 'campo_invalido', 'nome', 'now(), NULL'),
    erro(A.id, 'a2', 4, 'produto', 'P-4', 'campo_invalido', 'nome', 'NULL, now()'),
    erro(A.id, 'a2', 5, 'produto', null, 'lote_invalido', null),
    erro(A.id, 'd1', 0, 'catalogo_no', 'N-1', 'campo_invalido', 'nome'),
    erro(B.id, 'b1', 0, 'produto', 'B-1', 'campo_invalido', 'nome'),
    erro(B.id, 'b1', 1, 'produto', 'B-2', 'campo_invalido', 'nome'),
  ].join(',\n  ')};
INSERT INTO integracao_fdv.cursor_entidade (tenant_id, entidade, proximo_em, pausada_motivo, pausada_em)
  VALUES ('${A.id}', 'estoque', now(), 'versao', now());`,
    );
  });

  afterAll(() => banco?.remover());

  it('(a) 0111: com_erro = erros por linha abertos de qualquer lote, por (registro, codigo, campo); igual ao total_erros do portal_log', () => {
    const c = comErro(A.id);
    expect(c).toMatchObject({ produto: 3, catalogo_no: 1, cliente: 0, filial: 0, preco: 0, estoque: 0 });
    for (const e of OFICIAIS) expect({ e, n: c[e] }).toEqual({ e, n: totalLog(A.id, e) });
    // a coluna não depende da última carga: o lote a1 (fora da janela de 10 min) ainda conta o P-1 nome
    expect(cadastros(A.id).find((x) => x.entidade === 'produto')).toMatchObject({ lotes: 1, com_erro: 3 });
  });

  it('(b) 0111: envio_parado_motivo = pausa; senão o último lote recusado ou falhou; senão nulo; erros_abertos segue', () => {
    expect(motivos(A.id)).toEqual({
      filial: null, // falhou e depois concluiu
      vendedor: null,
      catalogo_no: null,
      forma_pagamento: null,
      prazo_pagamento: null,
      produto: null, // com erro por linha, mas sem pausa nem lote parado: é só "Com erro"
      produto_unidade: null,
      preco: 'lote_falhou',
      estoque: 'versao', // a pausa vem antes do lote recusado
      cliente: 'lote_recusado',
      cliente_endereco: null,
    });
    const por = Object.fromEntries(ler(A.id).cadastros.map((c) => [c.entidade, c]));
    expect(por.estoque).toMatchObject({ pausada_motivo: 'versao', ultimo_lote: { estado: 'recusado' } });
    expect(por.produto?.erros_abertos).toBe(5); // a contagem crua de antes (com o sem registro), sem mudança
  });

  it('(c) isolamento: B só vê o que é de B; nada de A aparece em B', () => {
    expect(comErro(B.id)).toMatchObject({ produto: 2, catalogo_no: 0, cliente: 0 });
    expect(motivos(B.id)).toMatchObject({ produto: 'lote_recusado', cliente: null, preco: null, estoque: null });
    const textoB = comoConfig(`SELECT integracao_fdv.portal_cadastros('${B.id}')::text || integracao_fdv.portal_ler('${B.id}')::text;`);
    expect(textoB).not.toContain(cred[A.id]);
    expect(textoB).not.toContain(A.id);
  });

  it('(d) 0112: a lista oficial tem os 11 na ordem de carga do FDV; portal_ler e portal_cadastros trazem o catalogo_no', () => {
    expect(um(`SELECT integracao_fdv.portal_entidades_f2() AS f`)).toEqual({ f: OFICIAIS });
    expect(ler(A.id).cadastros.map((c) => c.entidade)).toEqual(OFICIAIS);
    expect(cadastros(A.id).map((c) => c.entidade)).toEqual(OFICIAIS);
    // o domínio do Hub e o da entrada aceitam os 11 (desde a 0096)
    expect(um(`SELECT ARRAY(SELECT e::integracao_fdv.entidade_hub::text FROM unnest(integracao_fdv.portal_entidades_f2()) e) AS f`)).toEqual({ f: OFICIAIS });
    expect(um(`SELECT ARRAY(SELECT e::cadastros.entrada_entidade::text FROM unnest(integracao_fdv.portal_entidades_f2()) e) AS f`)).toEqual({ f: OFICIAIS });
  });

  it('(e) 0112: a conferência aceita o catalogo_no pela lista oficial e recusa o que está fora, repetido ou nulo', () => {
    executar(banco.conexao, `SELECT integracao_fdv.portal_conferir_entidades(ARRAY['catalogo_no', 'produto']);`);
    for (const lista of [`ARRAY['titulo']`, `ARRAY['catalogo_no', 'catalogo_no']`, `ARRAY['catalogo_no', NULL]`, `NULL::text[]`]) {
      recusaDetalhada(banco.conexao, `SELECT integracao_fdv.portal_conferir_entidades(${lista});`, '23514', /fora da F2, repetidas ou nulas/);
    }
    const def = um<{ d: string }>(`SELECT pg_get_functiondef('integracao_fdv.portal_conferir_entidades(text[])'::regprocedure) AS d`).d;
    expect(def).not.toContain(`|| ARRAY['catalogo_no']`);
    // o Log, o retomar e a carga completa passam a aceitar o catalogo_no como os outros
    expect(totalLog(A.id, 'catalogo_no')).toBe(1);
    recusaDetalhada(
      banco.conexao,
      `${sessaoSql(sessao)}SELECT integracao_fdv.portal_retomar('${A.id}', 'catalogo_no', 'r');`,
      'MXI03',
      /./,
      { papel: CONFIG },
    );
  });

  it('(f) privilégios: portal_cadastros só do config; portal_estado e a lista internas, de ninguém; SECURITY DEFINER e search_path fixo', () => {
    const r = consultar<Record<string, unknown>>(
      banco.conexao,
      `SELECT p.oid::regprocedure::text AS f, p.prosecdef AS definer, array_to_string(p.proconfig, ',') AS cfg,
         EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a WHERE a.grantee = 0) AS publico,
         has_function_privilege('macuxierp_app', p.oid, 'EXECUTE') AS app,
         has_function_privilege('macuxierp_worker', p.oid, 'EXECUTE') AS worker,
         has_function_privilege('macuxierp_leitura', p.oid, 'EXECUTE') AS leitura,
         has_function_privilege('${CONFIG}', p.oid, 'EXECUTE') AS config,
         obj_description(p.oid, 'pg_proc') ~ 'T-0166' AS comentado
       FROM pg_proc p WHERE p.oid = ANY (ARRAY['integracao_fdv.portal_cadastros(uuid)'::regprocedure,
         'integracao_fdv.portal_estado(uuid)'::regprocedure, 'integracao_fdv.portal_entidades_f2()'::regprocedure,
         'integracao_fdv.portal_conferir_entidades(text[])'::regprocedure]::oid[]) ORDER BY 1`,
    );
    const base = { definer: true, cfg: 'search_path=pg_catalog, pg_temp', publico: false, app: false, worker: false, leitura: false, comentado: true };
    expect(r).toEqual([
      { f: 'integracao_fdv.portal_cadastros(uuid)', ...base, config: true },
      { f: 'integracao_fdv.portal_conferir_entidades(text[])', ...base, config: false },
      { f: 'integracao_fdv.portal_entidades_f2()', ...base, config: false },
      { f: 'integracao_fdv.portal_estado(uuid)', ...base, config: false },
    ]);
    recusaDetalhada(banco.conexao, `SELECT integracao_fdv.portal_cadastros('${A.id}');`, 'MXS01', /sessão de superadmin inválida/, { papel: CONFIG });
  });

  it('(g) reexecutar a 0111 e a 0112 não muda dado, privilégio nem resultado', () => {
    const retrato = (): unknown => ({
      c: cadastros(A.id),
      m: motivos(A.id),
      l: um(`SELECT integracao_fdv.portal_entidades_f2() AS f`),
      n: um(`SELECT (SELECT count(*) FROM integracao_fdv.lote_envio)::int AS l, (SELECT count(*) FROM integracao_fdv.lote_erro)::int AS e`),
      p: consultar(
        banco.conexao,
        `SELECT p.oid::regprocedure::text AS f, p.proacl::text AS acl FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname = 'integracao_fdv' AND p.proname LIKE 'portal\\_%' ORDER BY 1`,
      ),
    });
    const antes = retrato();
    for (const m of MIGRACOES) rodarScript(banco.conexao, readFileSync(m, 'utf8'), { transacao: true });
    expect(retrato()).toEqual(antes);
  });
});
