/**
 * T-0168 Fase 3E (ADR 0027 §5.1, §6, §9.1–§9.2; RN-INF-15..25), migração 0124:
 * - integracao_fdv.cliente_recebido: macuxierp_app ganha INSERT + UPDATE por coluna (/v1/pre-cadastros),
 *   mantendo payload estritamente fora do SELECT (LGPD) e protegendo payload_expurgado_em e colunas imutáveis;
 * - cadastros.entrada_forma: macuxierp_app volta a ter SELECT, INSERT e UPDATE sob RLS (/v1/formas-pagamento),
 *   mantendo sem DELETE nem TRUNCATE;
 * - cadastros.estoque_saldo: macuxierp_worker ganha UPDATE (deleted_at) para carga completa (RN-INF-22),
 *   mantendo bloqueadas todas as colunas fora de {deleted_at, quantidade} (0030);
 * - cadastros.entrada_lote → plataforma.api_credencial: índice único (tenant_id, id, conector_id), troca da FK
 *   com backfill idempotente de segurança e gatilho de transição em cadastros.entrada_credencial para coexistência
 *   com /v1/entrada legado;
 * - upgrade 0123 → 0124 preservando credenciais legadas pós-0122 e reexecução idempotente da 0124.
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
  numeros,
  pastaComMigracoesAntesDe,
  PG_DISPONIVEL,
  permitirSetRole,
  privilegiosDe,
  recusaDetalhada,
  rodarComo,
  sessaoSql,
} from './apoio.ts';
import { fixtureIntegracao, fixtureModulos, fixturePlataforma, hashSql, novoTenant } from './fixture.ts';

const MIGRACAO_0124 = fileURLToPath(new URL('../migrations/0124_api_rest_grants_e_fk_lotes.sql', import.meta.url));
const APP = 'macuxierp_app';
const WORKER = 'macuxierp_worker';
const LEITURA = 'macuxierp_leitura';
const CONFIG = 'macuxierp_config';

const SA = '5a000000-0000-4000-8000-000000001241';
const HASH_SENHA = '$argon2id$v=19$m=65536,t=3,p=4$c2FsdDAxMjRmaWN0$aGFzaDAxMjRmaWN0aWNpbw';
const HMAC_1 = `decode('${'1c'.repeat(32)}', 'hex')`;
const HMAC_2 = `decode('${'2d'.repeat(32)}', 'hex')`;
const CIF_1 = `decode('${'e1'.repeat(40)}', 'hex')`;

const A = novoTenant('api0124-a');
const B = novoTenant('api0124-b');

const FUNCOES_INTERNAS_0124 = [
  'cadastros.entrada_credencial_nome_api(uuid,uuid,text,text,boolean)',
  'cadastros.entrada_credencial_inserir_api(cadastros.entrada_credencial)',
  'cadastros.entrada_credencial_espelhar_api()',
] as const;

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — API REST grants, estoque carga completa e FK de lotes (T-0168, 0124)', () => {
  let banco: BancoDeTeste;
  let sessao: string;

  const um = <T>(sql: string, ctx?: Parameters<typeof consultar>[2]): T => consultar<T>(banco.conexao, sql, ctx)[0] as T;
  const comoConfig = (sql: string): string =>
    linhas(rodarComo(banco.conexao, `${sessaoSql(sessao)}${sql}`, { papel: CONFIG })).at(-1) ?? 'null';
  const jsonConfig = <T>(sql: string): T => JSON.parse(comoConfig(sql)) as T;

  beforeAll(() => {
    banco = criarBancoDeTeste();
    migrar(banco.conexao, { oficiais: false });
    permitirSetRole(banco.conexao);
    sessao = randomUUID();
    executar(
      banco.conexao,
      `${fixturePlataforma(A)}${fixtureModulos(A)}${fixtureIntegracao(A)}
       ${fixturePlataforma(B)}${fixtureModulos(B)}${fixtureIntegracao(B)}
       INSERT INTO plataforma.superadmin (id, email, nome, senha_hash, deve_trocar_senha, ativo, perfil)
       VALUES ('${SA}', 'sa0124@plataforma.teste', 'Admin 0124', '${HASH_SENHA}', false, true, 'superadmin');
       INSERT INTO plataforma.sessao_superadmin (id, superadmin_id, token_hash, expira_em, ultimo_uso_em)
       VALUES ('${sessao}', '${SA}', ${hashSql(sessao)}, now() + interval '8 hours', now());`,
    );
  });

  afterAll(() => banco?.remover());

  it('(a) integracao_fdv.cliente_recebido: app escreve (/v1/pre-cadastros) mantendo payload ilegível (LGPD) e colunas imutáveis protegidas', () => {
    const appA = { papel: APP, tenant: A.id };
    const appB = { papel: APP, tenant: B.id };

    // LGPD: macuxierp_app e macuxierp_leitura continuam sem SELECT em payload (SELECT payload e SELECT * falham)
    expect(
      um<{ app_sel: boolean; leitura_sel: boolean; app_ins: boolean; app_del: boolean }>(
        `SELECT has_column_privilege('${APP}', 'integracao_fdv.cliente_recebido', 'payload', 'SELECT') AS app_sel,
                has_column_privilege('${LEITURA}', 'integracao_fdv.cliente_recebido', 'payload', 'SELECT') AS leitura_sel,
                has_table_privilege('${APP}', 'integracao_fdv.cliente_recebido', 'INSERT') AS app_ins,
                has_table_privilege('${APP}', 'integracao_fdv.cliente_recebido', 'DELETE') AS app_del`,
      ),
    ).toEqual({ app_sel: false, leitura_sel: false, app_ins: true, app_del: false });

    for (const sql of [
      'SELECT payload FROM integracao_fdv.cliente_recebido;',
      'SELECT * FROM integracao_fdv.cliente_recebido;',
    ]) {
      recusaDetalhada(banco.conexao, sql, '42501', /permission denied/, appA);
    }

    // POST /v1/pre-cadastros: app insere com payload e lê RETURNING sem payload
    const clienteUuid = randomUUID();
    executar(
      banco.conexao,
      `INSERT INTO integracao_fdv.cliente_recebido (
         tenant_id, cliente_uuid, revisao, hash, codigo_fdv, razao_social, documento_mascarado,
         vendedor_external_id, payload, recebido_em, situacao, external_id
       ) VALUES (
         '${A.id}', '${clienteUuid}', 1, repeat('a', 64), '12345', 'Autopecas Ficticia 0124',
         '11.444.777/****-**', 'V1', '{"razao_social":"Autopecas Ficticia 0124"}'::jsonb,
         '2026-12-04T12:00:00.000Z', 'recebido', 'PRE-0124-1'
       );`,
      appA,
    );
    const criado = um<{ id: string; situacao: string; external_id: string | null }>(
      `SELECT id, situacao, external_id FROM integracao_fdv.cliente_recebido WHERE cliente_uuid = '${clienteUuid}'`,
      appA,
    );
    expect(criado).toMatchObject({ situacao: 'recebido', external_id: 'PRE-0124-1' });

    // SELECT ... FOR UPDATE + PATCH de aprovação (zera payload sem lê-lo) + DELETE lógico (deleted_at)
    const clienteId = randomUUID();
    executar(
      banco.conexao,
      `SELECT id, situacao FROM integracao_fdv.cliente_recebido WHERE id = '${criado.id}' FOR UPDATE;
       UPDATE integracao_fdv.cliente_recebido
          SET situacao = 'aceito',
              cliente_id = '${clienteId}',
              decidido_em = now(),
              payload = NULL,
              external_id = 'PRE-0124-1-OK'
        WHERE id = '${criado.id}';
       UPDATE integracao_fdv.cliente_recebido
          SET deleted_at = now()
        WHERE id = '${criado.id}';`,
      appA,
    );
    expect(
      um<{ situacao: string; payload_nulo: boolean; deleted: boolean; ext: string }>(
        `SELECT situacao, (payload IS NULL) AS payload_nulo, (deleted_at IS NOT NULL) AS deleted, external_id AS ext
           FROM integracao_fdv.cliente_recebido WHERE id = '${criado.id}'`,
      ),
    ).toEqual({ situacao: 'aceito', payload_nulo: true, deleted: true, ext: 'PRE-0124-1-OK' });

    // Colunas protegidas (payload_expurgado_em, hash, cliente_uuid) e DELETE físico continuam recusados (42501)
    for (const sql of [
      `UPDATE integracao_fdv.cliente_recebido SET payload_expurgado_em = now() WHERE id = '${criado.id}';`,
      `UPDATE integracao_fdv.cliente_recebido SET hash = repeat('b', 64) WHERE id = '${criado.id}';`,
      `UPDATE integracao_fdv.cliente_recebido SET cliente_uuid = gen_random_uuid() WHERE id = '${criado.id}';`,
      `DELETE FROM integracao_fdv.cliente_recebido WHERE id = '${criado.id}';`,
    ]) {
      recusaDetalhada(banco.conexao, sql, '42501', /permission denied/, appA);
    }

    // RLS: tenant B não altera linha de A e app de A não insere em B
    expect(
      numeros(
        rodarComo(
          banco.conexao,
          `WITH u AS (UPDATE integracao_fdv.cliente_recebido SET codigo_fdv = '99999' WHERE id = '${criado.id}' RETURNING 1)
           SELECT count(*) FROM u;`,
          appB,
        ),
      ),
    ).toEqual([0]);
    recusaDetalhada(
      banco.conexao,
      `INSERT INTO integracao_fdv.cliente_recebido (
         tenant_id, cliente_uuid, revisao, hash, razao_social, payload, recebido_em, situacao
       ) VALUES ('${B.id}', gen_random_uuid(), 1, repeat('c', 64), 'Cruzado', '{}'::jsonb, now(), 'recebido');`,
      '42501',
      /row-level security/,
      appA,
    );
  });

  it('(b) cadastros.entrada_forma: app tem SIU sob RLS (/v1/formas-pagamento), sem DELETE e isolado entre tenants', () => {
    const appA = { papel: APP, tenant: A.id };
    const appB = { papel: APP, tenant: B.id };

    expect([APP, WORKER, LEITURA].map((p) => privilegiosDe(banco.conexao, p, 'cadastros.entrada_forma'))).toEqual([
      'SIU',
      'SIU',
      'S',
    ]);

    executar(
      banco.conexao,
      `INSERT INTO cadastros.entrada_forma (tenant_id, conector_id, external_id, codigo, nome, tpag)
       VALUES (plataforma.tenant_atual(), 'api-rest-0124', 'FP-0124', 'PIX', 'Pix REST', '17')
       ON CONFLICT (tenant_id, external_id) DO UPDATE SET nome = EXCLUDED.nome, deleted_at = NULL;
       UPDATE cadastros.entrada_forma SET nome = 'Pix REST Atualizado', deleted_at = now(), ativo = false
        WHERE external_id = 'FP-0124';`,
      appA,
    );

    expect(
      um<{ nome: string; ativo: boolean; deleted: boolean }>(
        `SELECT nome, ativo, (deleted_at IS NOT NULL) AS deleted
           FROM cadastros.entrada_forma WHERE tenant_id = '${A.id}' AND external_id = 'FP-0124'`,
      ),
    ).toEqual({ nome: 'Pix REST Atualizado', ativo: false, deleted: true });

    // DELETE físico negado e RLS impede escrita/leitura cruzada
    recusaDetalhada(banco.conexao, `DELETE FROM cadastros.entrada_forma WHERE external_id = 'FP-0124';`, '42501', /permission denied/, appA);
    expect(
      numeros(
        rodarComo(
          banco.conexao,
          `WITH u AS (UPDATE cadastros.entrada_forma SET nome = 'Invasao' WHERE tenant_id = '${A.id}' RETURNING 1)
           SELECT count(*) FROM u;`,
          appB,
        ),
      ),
    ).toEqual([0]);
    recusaDetalhada(
      banco.conexao,
      `INSERT INTO cadastros.entrada_forma (tenant_id, conector_id, external_id, codigo, nome)
       VALUES ('${B.id}', 'api-rest-0124', 'FP-CRUZ', 'BOL', 'Cruzado');`,
      '42501',
      /row-level security/,
      appA,
    );
  });

  it('(c) cadastros.estoque_saldo: worker atualiza deleted_at (RN-INF-22) e quantidade, sem poder alterar demais colunas', () => {
    const workerA = { papel: WORKER, tenant: A.id };
    const workerB = { papel: WORKER, tenant: B.id };

    expect(privilegiosDe(banco.conexao, WORKER, 'cadastros.estoque_saldo')).toBe('SI');
    const colsWorker = consultar<{ c: string }>(
      banco.conexao,
      `SELECT a.attname AS c FROM pg_attribute a
        WHERE a.attrelid = 'cadastros.estoque_saldo'::regclass AND a.attnum > 0 AND NOT a.attisdropped
          AND has_column_privilege('${WORKER}', a.attrelid, a.attnum, 'UPDATE')
        ORDER BY 1`,
    ).map((r) => r.c);
    expect(colsWorker).toEqual(['deleted_at', 'external_id', 'quantidade']);

    // Carga completa: worker inativa e reativa logicamente pelo deleted_at no próprio tenant
    executar(
      banco.conexao,
      `UPDATE cadastros.estoque_saldo SET deleted_at = now() WHERE filial_id = '${A.filial}' AND produto_id = '${A.produto}';`,
      workerA,
    );
    expect(
      um<{ deleted: boolean }>(
        `SELECT (deleted_at IS NOT NULL) AS deleted FROM cadastros.estoque_saldo
          WHERE tenant_id = '${A.id}' AND filial_id = '${A.filial}' AND produto_id = '${A.produto}'`,
      ),
    ).toEqual({ deleted: true });
    executar(
      banco.conexao,
      `UPDATE cadastros.estoque_saldo SET deleted_at = NULL WHERE filial_id = '${A.filial}' AND produto_id = '${A.produto}';`,
      workerA,
    );

    // Colunas proibidas seguem barradas com 42501 e RLS impede tocar outro tenant
    for (const colExpr of [`filial_id = '${A.filial}'`, `produto_id = '${A.produto}'`, `created_at = now()`]) {
      recusaDetalhada(
        banco.conexao,
        `UPDATE cadastros.estoque_saldo SET ${colExpr} WHERE filial_id = '${A.filial}' AND produto_id = '${A.produto}';`,
        '42501',
        /permission denied/,
        workerA,
      );
    }
    expect(
      numeros(
        rodarComo(
          banco.conexao,
          `WITH u AS (UPDATE cadastros.estoque_saldo SET deleted_at = now() WHERE tenant_id = '${A.id}' RETURNING 1)
           SELECT count(*) FROM u;`,
          workerB,
        ),
      ),
    ).toEqual([0]);
  });

  it('(d) FK de cadastros.entrada_lote aponta para plataforma.api_credencial: credencial da 0123 e legado 0071 gravam lotes', () => {
    const appA = { papel: APP, tenant: A.id };

    // Índice único alvo da FK em plataforma.api_credencial (tenant_id, id, conector_id)
    expect(
      um<{ def: string }>(
        `SELECT indexdef AS def FROM pg_indexes
          WHERE schemaname = 'plataforma' AND indexname = 'api_credencial_tenant_id_conector_uq'`,
      ).def,
    ).toMatch(/CREATE UNIQUE INDEX api_credencial_tenant_id_conector_uq ON plataforma\.api_credencial USING btree \(tenant_id, id, conector_id\)/);

    // FK antiga para cadastros.entrada_credencial removida; FK nova entrada_lote_api_credencial_fk ativa
    const fks = consultar<{ conname: string; alvo: string }>(
      banco.conexao,
      `SELECT c.conname, c.confrelid::regclass::text AS alvo
         FROM pg_constraint c
        WHERE c.conrelid = 'cadastros.entrada_lote'::regclass AND c.contype = 'f'
        ORDER BY 1`,
    );
    expect(fks.some((f) => f.alvo === 'cadastros.entrada_credencial')).toBe(false);
    expect(fks).toContainEqual({ conname: 'entrada_lote_api_credencial_fk', alvo: 'plataforma.api_credencial' });

    // 1. Credencial criada exclusivamente via config_api_credencial_criar (0123) grava lote em cadastros.entrada_lote
    const credNova = jsonConfig<{ id: string; conector_id: string }>(
      `SELECT plataforma.config_api_credencial_criar(
         '${A.id}', 'rest-lote-0124', 'API REST Lotes 0124', ${HMAC_1}, 'mxe_1240', ${CIF_1}, 1,
         ARRAY['produtos:ler', 'produtos:escrever', 'produtos:lote']::text[], 'req-0124-criar'
       );`,
    );
    expect(
      um<{ n: number }>(`SELECT count(*)::int AS n FROM cadastros.entrada_credencial WHERE id = '${credNova.id}'`).n,
    ).toBe(0);

    const loteRestId = randomUUID();
    executar(
      banco.conexao,
      `INSERT INTO cadastros.entrada_lote (
         id, tenant_id, credencial_id, conector_id, entidade, modo,
         sessao_id, sessao_parte, sessao_ultimo, idempotency_key, hash_corpo, corpo, recebidos
       ) VALUES (
         '${loteRestId}', '${A.id}', '${credNova.id}', '${credNova.conector_id}', 'produto', 'completo',
         '${randomUUID()}', 1, true, 'idem-rest-0124-lote1', repeat('d', 64), '{"registros":[]}'::jsonb, 1
       );`,
      appA,
    );
    expect(
      um<{ id: string; credencial_id: string; conector_id: string }>(
        `SELECT id, credencial_id, conector_id FROM cadastros.entrada_lote WHERE id = '${loteRestId}'`,
        appA,
      ),
    ).toEqual({ id: loteRestId, credencial_id: credNova.id, conector_id: credNova.conector_id });

    // Conector divergente ou credencial de outro tenant recusados pela FK entrada_lote_api_credencial_fk
    recusaDetalhada(
      banco.conexao,
      `INSERT INTO cadastros.entrada_lote (
         tenant_id, credencial_id, conector_id, entidade, idempotency_key, hash_corpo, corpo, recebidos
       ) VALUES (
         '${A.id}', '${credNova.id}', 'conector-errado', 'produto', 'idem-rest-0124-err1', repeat('e', 64), '{}'::jsonb, 1
       );`,
      '23503',
      /entrada_lote_api_credencial_fk/,
      appA,
    );
    const credB = jsonConfig<{ id: string; conector_id: string }>(
      `SELECT plataforma.config_api_credencial_criar(
         '${B.id}', 'rest-lote-0124-b', 'API REST Lotes B', ${HMAC_2}, 'mxe_1241', ${CIF_1}, 1,
         ARRAY['produtos:lote']::text[], 'req-0124-b'
       );`,
    );
    recusaDetalhada(
      banco.conexao,
      `INSERT INTO cadastros.entrada_lote (
         tenant_id, credencial_id, conector_id, entidade, idempotency_key, hash_corpo, corpo, recebidos
       ) VALUES (
         '${A.id}', '${credB.id}', '${credB.conector_id}', 'produto', 'idem-rest-0124-err2', repeat('e', 64), '{}'::jsonb, 1
       );`,
      '23503',
      /entrada_lote_api_credencial_fk/,
      appA,
    );

    // 2. Compatibilidade com fluxo legado (0071/0095): portal_entrada_credencial_definir espelha em plataforma.api_credencial
    comoConfig(
      `SELECT cadastros.portal_entrada_credencial_definir('${A.id}', 'legado-0124', ${HMAC_2}, 'mxe_1242', ${CIF_1}, 1, 'req-leg-1');`,
    );
    const credLeg = um<{ id: string; ativo: boolean; cif_nulo: boolean }>(
      `SELECT a.id, a.ativo, (a.chave_cifrada IS NULL) AS cif_nulo
         FROM plataforma.api_credencial a
        WHERE a.tenant_id = '${A.id}' AND a.conector_id = 'legado-0124'`,
    );
    expect(credLeg).toMatchObject({ ativo: true, cif_nulo: true });

    executar(
      banco.conexao,
      `INSERT INTO cadastros.entrada_lote (
         tenant_id, credencial_id, conector_id, entidade, idempotency_key, hash_corpo, corpo, recebidos
       ) VALUES (
         '${A.id}', '${credLeg.id}', 'legado-0124', 'cliente', 'idem-legado-0124-1', repeat('f', 64), '{}'::jsonb, 1
       );`,
      appA,
    );

    // Revogar no legado desativa o espelho em plataforma.api_credencial
    comoConfig(`SELECT cadastros.portal_entrada_credencial_revogar('${A.id}', 'legado-0124', 'req-leg-rev');`);
    expect(
      um<{ ativo: boolean; revogada: boolean }>(
        `SELECT ativo, (revogada_em IS NOT NULL) AS revogada FROM plataforma.api_credencial WHERE id = '${credLeg.id}'`,
      ),
    ).toEqual({ ativo: false, revogada: true });

    // Segurança das funções internas da 0124: SECURITY DEFINER, search_path fixo, comentadas, sem EXECUTE para ninguém
    for (const f of FUNCOES_INTERNAS_0124) {
      const r = um<Record<string, unknown>>(
        `SELECT p.prosecdef AS definer,
                array_to_string(p.proconfig, ',') AS cfg,
                obj_description(p.oid, 'pg_proc') IS NOT NULL AS comentada,
                EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a WHERE a.grantee = 0) AS publico,
                has_function_privilege('${APP}', p.oid, 'EXECUTE') AS app,
                has_function_privilege('${WORKER}', p.oid, 'EXECUTE') AS worker,
                has_function_privilege('${LEITURA}', p.oid, 'EXECUTE') AS leitura,
                has_function_privilege('${CONFIG}', p.oid, 'EXECUTE') AS config
           FROM pg_proc p WHERE p.oid = '${f}'::regprocedure`,
      );
      expect({ f, ...r }).toEqual({
        f,
        definer: true,
        cfg: 'search_path=pg_catalog, pg_temp',
        comentada: true,
        publico: false,
        app: false,
        worker: false,
        leitura: false,
        config: false,
      });
    }
  });

  it('(e) upgrade 0123 → 0124 faz backfill de credencial legada pós-0122 antes da FK e reexecução da 0124 é idempotente', () => {
    const antes124 = pastaComMigracoesAntesDe('0124');
    const bUpg = criarBancoDeTeste();
    try {
      migrar(bUpg.conexao, { pasta: antes124.pasta, oficiais: false });
      const tU = novoTenant('upg0124');
      const credPos122 = randomUUID();
      const lotePos122 = randomUUID();
      executar(
        bUpg.conexao,
        `${fixturePlataforma(tU)}${fixtureModulos(tU)}
         -- Credencial legada gravada após a 0122 (ausente em plataforma.api_credencial antes da 0124)
         INSERT INTO cadastros.entrada_credencial (
           id, tenant_id, conector_id, chave_hmac, chave_prefixo, chave_cifrada, chave_mestra_versao, nome
         ) VALUES (
           '${credPos122}', '${tU.id}', 'pos-0122-legado', ${HMAC_1}, 'mxe_p122', ${CIF_1}, 1, 'Legado Pos 0122'
         );
         INSERT INTO cadastros.entrada_lote (
           id, tenant_id, credencial_id, conector_id, entidade, idempotency_key, hash_corpo, corpo, recebidos
         ) VALUES (
           '${lotePos122}', '${tU.id}', '${credPos122}', 'pos-0122-legado', 'produto',
           'idem-upg-0124-1', repeat('1', 64), '{}'::jsonb, 2
         );`,
      );

      const aplicadas = migrar(bUpg.conexao, { oficiais: false });
      expect(aplicadas.some((n) => n.startsWith('0124_'))).toBe(true);

      const [espelhada] = consultar<{ id: string; conector_id: string; ativo: boolean; cif_nulo: boolean }>(
        bUpg.conexao,
        `SELECT id, conector_id, ativo, (chave_cifrada IS NULL) AS cif_nulo
           FROM plataforma.api_credencial WHERE id = '${credPos122}'`,
      );
      expect(espelhada).toEqual({
        id: credPos122,
        conector_id: 'pos-0122-legado',
        ativo: true,
        cif_nulo: true,
      });

      const [lotePreservado] = consultar<{ id: string }>(
        bUpg.conexao,
        `SELECT id FROM cadastros.entrada_lote WHERE id = '${lotePos122}'`,
      );
      expect(lotePreservado).toEqual({ id: lotePos122 });

      // Reexecução idempotente da 0124 no banco migrado e no banco principal
      rodarScript(bUpg.conexao, readFileSync(MIGRACAO_0124, 'utf8'), { transacao: true });
      rodarScript(banco.conexao, readFileSync(MIGRACAO_0124, 'utf8'), { transacao: true });
    } finally {
      bUpg.remover();
      antes124.remover();
    }
  });
});
