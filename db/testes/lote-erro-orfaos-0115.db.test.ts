/**
 * T-0166 fase 1, migração 0115 (TST-0017; RN-INF-14): saneamento único dos lote_erro órfãos da integração com o FDV,
 * sobre linhas gravadas até a 0114. Fecha o erro aberto de registro que saiu do espelho (inativo, excluído ou ausente)
 * ou que foi aceito num lote posterior ao do erro; o de registro ativo e não aceito de novo fica aberto. Dados fictícios.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrar } from '../src/migrar.ts';
import { rodarScript } from '../src/psql.ts';
import { type BancoDeTeste, consultar, criarBancoDeTeste, executar, PG_DISPONIVEL, type PastaDeMigracoes, pastaComMigracoesAntesDe } from './apoio.ts';
import { fixturePlataforma, novoTenant, type Tenant } from './fixture.ts';

const NOME = '0115_integracao_fdv_lote_erro_orfaos.sql';
const MIGRACAO = fileURLToPath(new URL(`../migrations/${NOME}`, import.meta.url));
const A = novoTenant('orfaos-0115-a');
const B = novoTenant('orfaos-0115-b');
const CIFRADA = `decode(repeat('ab', 40), 'hex')`;
const ANTIGO = '2026-11-01T00:00:00.000Z'; // hora-fixa-ok: resolvido_em de antes, só comparado a si mesmo

/** Lotes do produto: l1 concluído há 3 h, l2 há 2 h; l3 ainda em voo (aceito pelo Hub, sem conclusão), criado há 1 h. */
const lotesSql = (t: Tenant, p: string): string => `
INSERT INTO integracao_fdv.credencial (tenant_id, conector_id, ambiente, chave_cifrada, chave_prefixo)
  VALUES ('${t.id}', 'conector-0115', 'teste', ${CIFRADA}, 'pfx0115${p}');
INSERT INTO integracao_fdv.lote_envio (tenant_id, entidade, credencial_id, modo, chave_idempotencia, estado, corpo, hub_lote_id,
  enviado_em, concluido_em, created_at)
SELECT '${t.id}', 'produto', c.id, 'delta', repeat(v.k, 32), v.estado, CASE WHEN v.estado = 'aceito' THEN '{}'::jsonb END,
       gen_random_uuid(), now() - v.h * interval '1 hour',
       CASE WHEN v.estado = 'aceito' THEN NULL ELSE now() - v.h * interval '1 hour' + interval '1 minute' END, now() - v.h * interval '1 hour'
  FROM integracao_fdv.credencial c,
       (VALUES ('${p}1', 'concluido_com_erros', 3), ('${p}2', 'concluido_com_erros', 2), ('${p}3', 'aceito', 1)) v (k, estado, h)
 WHERE c.tenant_id = '${t.id}';`;

/** Espelho: registro → (ativo, excluído, confirmado_em relativo). */
const espelhoSql = (t: Tenant, p: string): string => `
INSERT INTO integracao_fdv.registro_publicado (tenant_id, entidade, registro_external_id, payload, hash, alterado_em,
  fonte_ocorrido_em, ativo, pendente, hash_confirmado, confirmado_em, deleted_at)
SELECT '${t.id}', 'produto', v.r, '{"nome": "Produto"}', repeat('1', 64), now(), now(), v.ativo, v.conf IS NULL,
       CASE WHEN v.conf IS NOT NULL THEN repeat('1', 64) END, v.conf, v.exc
  FROM (VALUES
    ('aceito-depois', true, now() - interval '30 minutes', NULL::timestamptz),
    ('recusado', true, NULL, NULL),
    ('aceito-antes', true, now() - interval '4 hours', NULL),
    ('inativo', false, now() - interval '4 hours', NULL),
    ('excluido', true, NULL, now()),
    ('erro-excluido', false, NULL, NULL),
    ('ja-resolvido', false, NULL, NULL),
    ('sem-conclusao', true, now() - interval '30 minutes', NULL),
    ('sem-conclusao-antes', true, now() - interval '90 minutes', NULL)) v (r, ativo, conf, exc);
-- aceito no próprio lote do erro (l2): confirmado_em = concluido_em do l2
INSERT INTO integracao_fdv.registro_publicado (tenant_id, entidade, registro_external_id, payload, hash, alterado_em,
  fonte_ocorrido_em, ativo, pendente, hash_confirmado, confirmado_em)
SELECT '${t.id}', 'produto', 'aceito-no-lote', '{"nome": "Produto"}', repeat('1', 64), now(), now(), true, false, repeat('1', 64), l.concluido_em
  FROM integracao_fdv.lote_envio l WHERE l.tenant_id = '${t.id}' AND l.chave_idempotencia = repeat('${p}2', 32);
-- outra entidade com a mesma chave ativa: não salva o erro do produto ausente
INSERT INTO integracao_fdv.registro_publicado (tenant_id, entidade, registro_external_id, payload, hash, alterado_em,
  fonte_ocorrido_em, ativo, pendente)
  VALUES ('${t.id}', 'cliente', 'ausente', '{"nome": "Cliente"}', repeat('2', 64), now(), now(), true, true);`;

/** Erros: [lote, registro (nulo = do lote), resolvido_em, deleted_at]. */
const ERROS: [string, string | null, string, string][] = [
  ['1', 'aceito-depois', 'NULL', 'NULL'],
  ['1', 'recusado', 'NULL', 'NULL'],
  ['2', 'aceito-antes', 'NULL', 'NULL'],
  ['2', 'aceito-no-lote', 'NULL', 'NULL'],
  ['1', 'inativo', 'NULL', 'NULL'],
  ['1', 'excluido', 'NULL', 'NULL'],
  ['1', 'ausente', 'NULL', 'NULL'],
  ['1', 'erro-excluido', 'NULL', 'now()'],
  ['1', 'ja-resolvido', `'${ANTIGO}'`, 'NULL'],
  ['3', 'sem-conclusao', 'NULL', 'NULL'],
  ['3', 'sem-conclusao-antes', 'NULL', 'NULL'],
  ['1', null, 'NULL', 'NULL'],
];
const errosSql = (t: Tenant, p: string): string => `
INSERT INTO integracao_fdv.lote_erro (tenant_id, lote_envio_id, indice, origem, entidade, registro_external_id, codigo, resolvido_em, deleted_at)
SELECT '${t.id}', l.id, v.i, 'hub', 'produto', v.r, 'campo_invalido', v.res, v.del
  FROM integracao_fdv.lote_envio l
  JOIN (VALUES ${ERROS.map(([k, r, res, del], i) => `('${p}${k}', ${i}, ${r === null ? 'NULL' : `'${r}'`}, ${res}::timestamptz, ${del}::timestamptz)`).join(', ')})
       v (k, i, r, res, del) ON l.chave_idempotencia = repeat(v.k, 32)
 WHERE l.tenant_id = '${t.id}';`;

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — saneamento dos lote_erro órfãos (T-0166, TST-0017, 0115)', () => {
  let banco: BancoDeTeste;
  let anteriores: PastaDeMigracoes;
  type Retrato = Record<string, { aberto: boolean; resolvido: string | null; no_lote: string | null; u: string }>;
  const retrato = (t: Tenant): Retrato =>
    Object.fromEntries(
      consultar<{ k: string; aberto: boolean; resolvido: string | null; no_lote: string | null; u: string }>(
        banco.conexao,
        `SELECT coalesce(registro_external_id, '(lote)') AS k, resolvido_em IS NULL AS aberto, resolvido_em::text AS resolvido,
                resolvido_no_lote_envio_id::text AS no_lote, updated_at::text AS u
           FROM integracao_fdv.lote_erro WHERE tenant_id = '${t.id}'`,
      ).map(({ k, ...v }) => [k, v]),
    );
  const abertos = (r: Retrato): string[] => Object.keys(r).filter((k) => r[k]?.aberto).sort();
  let antes: Retrato;

  beforeAll(() => {
    banco = criarBancoDeTeste();
    anteriores = pastaComMigracoesAntesDe('0115');
    expect(migrar(banco.conexao, { pasta: anteriores.pasta, oficiais: false })).not.toContain(NOME);
    executar(
      banco.conexao,
      [A, B].map((t) => fixturePlataforma(t)).join('') +
        lotesSql(A, 'a') +
        espelhoSql(A, 'a') +
        errosSql(A, 'a') +
        // B: só o lote e o erro do "recusado", sem a linha no espelho de B (a de A não o mantém aberto)
        lotesSql(B, 'b') +
        `INSERT INTO integracao_fdv.lote_erro (tenant_id, lote_envio_id, indice, origem, entidade, registro_external_id, codigo)
           SELECT '${B.id}', id, 0, 'hub', 'produto', 'recusado', 'campo_invalido' FROM integracao_fdv.lote_envio
            WHERE tenant_id = '${B.id}' AND chave_idempotencia = repeat('b1', 32);`,
    );
    antes = retrato(A);
    expect(abertos(antes)).toHaveLength(11);
    expect(migrar(banco.conexao, { oficiais: false })).toContain(NOME);
  });

  afterAll(() => {
    banco?.remover();
    anteriores?.remover();
  });

  it('(a) fecha o de registro inativo, excluído ou ausente e o aceito em lote posterior; os demais ficam abertos', () => {
    expect(abertos(retrato(A))).toEqual(['(lote)', 'aceito-antes', 'aceito-no-lote', 'erro-excluido', 'recusado', 'sem-conclusao-antes']);
  });

  it('(b) o fechado ganha resolvido_em, sem lote de resolução; o já resolvido e o intocado não mudam', () => {
    const depois = retrato(A);
    for (const k of ['aceito-depois', 'inativo', 'excluido', 'ausente', 'sem-conclusao']) {
      expect(depois[k]?.resolvido, k).not.toBeNull();
      expect(depois[k]?.no_lote, k).toBeNull();
    }
    for (const k of ['ja-resolvido', '(lote)', 'aceito-antes', 'aceito-no-lote', 'erro-excluido', 'recusado', 'sem-conclusao-antes']) {
      expect(depois[k], k).toEqual(antes[k]);
    }
  });

  it('(c) a chave é por empresa: o erro de B sem linha no espelho de B fecha, mesmo com a linha ativa em A', () => {
    expect(abertos(retrato(B))).toEqual([]);
    expect(retrato(A).recusado?.aberto).toBe(true);
  });

  it('(d) reexecutar a 0115 não muda nada', () => {
    const [a, b] = [retrato(A), retrato(B)];
    rodarScript(banco.conexao, readFileSync(MIGRACAO, 'utf8'), { transacao: true });
    expect([retrato(A), retrato(B)]).toEqual([a, b]);
  });
});
