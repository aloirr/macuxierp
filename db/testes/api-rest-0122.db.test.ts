/**
 * T-0168 Fase 1C (ADR 0027, RF-INF-06..11, RN-INF-15..25), migração 0122:
 * - plataforma.api_credencial, api_webhook, api_webhook_entrega e api_idempotencia (Regra 5 + RLS + grants mínimos);
 * - travas de segurança (chave_hash imutável, chave_cifrada só anulável, código preso ao 1º tenant, RN-INF-19
 *   bloqueando notas-fiscais:escrever/lote, limpeza de segredo anterior na desativação/expiração);
 * - backfill idempotente a partir de cadastros.entrada_credencial sem alterar nem remover o legado (expand);
 * - funções SECURITY DEFINER (plataforma.api_autenticar para app; plataforma.worker_webhook_segredos para worker);
 * - 23 índices delta (tenant_id, updated_at, id) nos 14 recursos da API REST;
 * - reexecução idempotente da 0122.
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
  pastaComMigracoesAntesDe,
  PG_DISPONIVEL,
  permitirSetRole,
  recusaComDetalhe,
  recusaDetalhada,
  rodarComo,
} from './apoio.ts';
import { fixturePlataforma, novoTenant } from './fixture.ts';

const MIGRACAO_0122 = fileURLToPath(new URL('../migrations/0122_plataforma_api_rest_v1.sql', import.meta.url));
const APP = 'macuxierp_app';
const WORKER = 'macuxierp_worker';
const LEITURA = 'macuxierp_leitura';
const HMAC_A = `decode('${'11'.repeat(32)}', 'hex')`;
const HMAC_B = `decode('${'22'.repeat(32)}', 'hex')`;
const CIF_A = `decode('${'aa'.repeat(36)}', 'hex')`;
const CIF_B = `decode('${'bb'.repeat(36)}', 'hex')`;

const A = novoTenant('api0122-a');
const B = novoTenant('api0122-b');

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — API REST Central (T-0168 Fase 1C, 0122)', () => {
  let banco: BancoDeTeste;

  const como = (papel: string, tenant: string | null, sql: string): string[] =>
    linhas(rodarComo(banco.conexao, sql, { papel, tenant: tenant ?? undefined }));

  beforeAll(() => {
    banco = criarBancoDeTeste();
    migrar(banco.conexao, { oficiais: false });
    permitirSetRole(banco.conexao);
    executar(banco.conexao, fixturePlataforma(A) + fixturePlataforma(B));
  });

  afterAll(() => banco?.remover());

  it('(a) grants mínimos: nenhum papel lê chave_hash, chave_cifrada ou segredo*_cifrado; RLS isola tenants', () => {
    const segredos = [
      ['plataforma.api_credencial', 'chave_hash'],
      ['plataforma.api_credencial', 'chave_cifrada'],
      ['plataforma.api_webhook', 'segredo_cifrado'],
      ['plataforma.api_webhook', 'segredo_anterior_cifrado'],
    ] as const;

    for (const [tabela, coluna] of segredos) {
      for (const papel of [APP, WORKER, LEITURA, 'macuxierp_config']) {
        const [r] = consultar<{ sel: boolean }>(
          banco.conexao,
          `SELECT has_column_privilege('${papel}', '${tabela}', '${coluna}', 'SELECT') AS sel`,
        );
        expect({ papel, tabela, coluna, sel: r?.sel }).toEqual({ papel, tabela, coluna, sel: false });
      }
    }

    // app enxerga apenas a própria credencial e consegue atualizar ultimo_contato_em (valida EXECUTE de api_escopos_validos)
    const idsA = como(APP, A.id, 'SELECT id FROM plataforma.api_credencial;');
    expect(idsA).toHaveLength(1);
    const idsOutro = como(APP, A.id, `SELECT count(*) FROM plataforma.api_credencial WHERE tenant_id = '${B.id}';`);
    expect(idsOutro).toEqual(['0']);
    const semTenant = como(APP, null, 'SELECT count(*) FROM plataforma.api_credencial;');
    expect(semTenant).toEqual(['0']);

    como(APP, A.id, `UPDATE plataforma.api_credencial SET ultimo_contato_em = now() WHERE id = '${idsA[0]}';`);

    // worker enxerga entregas e idempotência de ambos os tenants (worker_global), e atualiza telemetria no webhook do tenant
    const entregasWorker = como(WORKER, null, 'SELECT count(*) FROM plataforma.api_webhook_entrega;');
    expect(Number(entregasWorker[0])).toBeGreaterThanOrEqual(2);
    const idemWorker = como(WORKER, null, 'SELECT count(*) FROM plataforma.api_idempotencia;');
    expect(Number(idemWorker[0])).toBeGreaterThanOrEqual(2);

    const [whA] = como(WORKER, A.id, 'SELECT id FROM plataforma.api_webhook LIMIT 1;');
    como(
      WORKER,
      A.id,
      `UPDATE plataforma.api_webhook SET ultimo_envio_em = now(), ultimo_status_http = 200, ultima_latencia_ms = 42 WHERE id = '${whA}';`,
    );
  });

  it('(b) travas de plataforma.api_credencial (imutabilidade, RN-INF-19, código único por tenant) e plataforma.api_autenticar', () => {
    const credId = randomUUID();
    executar(
      banco.conexao,
      `INSERT INTO plataforma.api_credencial (
         id, tenant_id, nome, codigo, chave_hash, chave_prefixo, chave_cifrada, escopos
       ) VALUES (
         '${credId}', '${A.id}', 'Macuxi FDV Matriz', 'fdv-matriz-0122',
         ${HMAC_A}, 'mxe_1234', ${CIF_A}, ARRAY['clientes:ler', 'pedidos:escrever', 'notas-fiscais:ler', 'notas-fiscais:webhook']::text[]
       );`,
    );

    // api_autenticar funciona sem tenant para macuxierp_app e devolve hash hex + escopos
    const auth = consultar<{ tenant_id: string; credencial_id: string; chave_hash: string; escopos: string[] }>(
      banco.conexao,
      `SELECT tenant_id, credencial_id, chave_hash, escopos FROM plataforma.api_autenticar('fdv-matriz-0122')`,
      { papel: APP },
    );
    expect(auth).toEqual([
      {
        tenant_id: A.id,
        credencial_id: credId,
        chave_hash: '11'.repeat(32),
        escopos: ['clientes:ler', 'pedidos:escrever', 'notas-fiscais:ler', 'notas-fiscais:webhook'],
      },
    ]);

    // RN-INF-19 / Regra 7: bloqueia notas-fiscais:escrever e notas-fiscais:lote
    recusaDetalhada(
      banco.conexao,
      `INSERT INTO plataforma.api_credencial (tenant_id, nome, codigo, chave_hash, chave_prefixo, escopos)
       VALUES ('${A.id}', 'Invalida NF', 'nf-inv-1', ${HMAC_A}, 'mxe_9991', ARRAY['notas-fiscais:escrever']::text[]);`,
      '23514',
      /api_credencial_escopos_ck/,
    );
    recusaDetalhada(
      banco.conexao,
      `INSERT INTO plataforma.api_credencial (tenant_id, nome, codigo, chave_hash, chave_prefixo, escopos)
       VALUES ('${A.id}', 'Invalida NF Lote', 'nf-inv-2', ${HMAC_A}, 'mxe_9992', ARRAY['notas-fiscais:lote']::text[]);`,
      '23514',
      /api_credencial_escopos_ck/,
    );

    // chave_hash imutável (42501) e chave_cifrada não aceita valor novo por UPDATE (42501)
    recusaDetalhada(
      banco.conexao,
      `UPDATE plataforma.api_credencial SET chave_hash = ${HMAC_B} WHERE id = '${credId}';`,
      '42501',
      /chave_hash é imutável/,
    );
    recusaDetalhada(
      banco.conexao,
      `UPDATE plataforma.api_credencial SET chave_cifrada = ${CIF_B} WHERE id = '${credId}';`,
      '42501',
      /chave_cifrada só pode ser anulada/,
    );

    // Código fica preso ao primeiro tenant (mesmo após revogar)
    recusaComDetalhe(
      banco.conexao,
      `INSERT INTO plataforma.api_credencial (tenant_id, nome, codigo, chave_hash, chave_prefixo, escopos)
       VALUES ('${B.id}', 'Roubo Codigo', 'fdv-matriz-0122', ${HMAC_B}, 'mxe_8888', ARRAY['clientes:ler']::text[]);`,
      '23514',
      'conector_em_uso',
    );

    // Revogar força ativo = false, anula chave_cifrada e tira de api_autenticar
    executar(banco.conexao, `UPDATE plataforma.api_credencial SET revogada_em = now() WHERE id = '${credId}';`);
    const [rev] = consultar<{ ativo: boolean; cif_nulo: boolean }>(
      banco.conexao,
      `SELECT ativo, (chave_cifrada IS NULL) AS cif_nulo FROM plataforma.api_credencial WHERE id = '${credId}'`,
    );
    expect(rev).toEqual({ ativo: false, cif_nulo: true });
    expect(
      consultar(banco.conexao, `SELECT * FROM plataforma.api_autenticar('fdv-matriz-0122')`, { papel: APP }),
    ).toEqual([]);

    // Mesmo revogada, outro tenant não pode sequestrar o mesmo código
    recusaComDetalhe(
      banco.conexao,
      `INSERT INTO plataforma.api_credencial (tenant_id, nome, codigo, chave_hash, chave_prefixo, escopos)
       VALUES ('${B.id}', 'Roubo Pos Revog', 'fdv-matriz-0122', ${HMAC_B}, 'mxe_8889', ARRAY['clientes:ler']::text[]);`,
      '23514',
      'conector_em_uso',
    );
  });

  it('(c) backfill idempotente de cadastros.entrada_credencial (upgrade 0121 → 0122) preserva o legado intacto', () => {
    const antes122 = pastaComMigracoesAntesDe('0122');
    const bUpgrade = criarBancoDeTeste();
    try {
      migrar(bUpgrade.conexao, { pasta: antes122.pasta, oficiais: false });
      const tU = novoTenant('upg0122');
      const idAtiva = randomUUID();
      const idRevogada = randomUUID();
      executar(
        bUpgrade.conexao,
        `${fixturePlataforma(tU)}
         INSERT INTO cadastros.entrada_credencial (
           id, tenant_id, conector_id, chave_hmac, chave_prefixo, chave_cifrada, chave_mestra_versao, nome, ultimo_uso_em
         ) VALUES (
           '${idAtiva}', '${tU.id}', 'simulador-norte', ${HMAC_A}, 'sim_0001', ${CIF_A}, 1, NULL, now() - interval '5 minutes'
         );
         INSERT INTO cadastros.entrada_credencial (
           id, tenant_id, conector_id, chave_hmac, chave_prefixo, nome, revogada_em
         ) VALUES (
           '${idRevogada}', '${tU.id}', 'simulador-antigo', ${HMAC_B}, 'sim_0002', 'ERP Legado Revogado', now() - interval '1 day'
         );`,
      );

      const aplicadas = migrar(bUpgrade.conexao, { oficiais: false });
      expect(aplicadas.some((n) => n.startsWith('0122_'))).toBe(true);

      // Legado 100% intacto
      const [legado] = consultar<{ n: number }>(
        bUpgrade.conexao,
        `SELECT count(*)::int AS n FROM cadastros.entrada_credencial WHERE tenant_id = '${tU.id}'`,
      );
      expect(legado?.n).toBe(2);

      // Backfill em plataforma.api_credencial preservando IDs, status, nome, cifrado e 30 escopos F2
      const migradas = consultar<{
        id: string;
        codigo: string;
        nome: string;
        ativo: boolean;
        tem_cifrada: boolean;
        qtd_escopos: number;
      }>(
        bUpgrade.conexao,
        `SELECT id, codigo, nome, ativo, (chave_cifrada IS NOT NULL) AS tem_cifrada, cardinality(escopos)::int AS qtd_escopos
           FROM plataforma.api_credencial
          WHERE tenant_id = '${tU.id}'
          ORDER BY codigo`,
      );
      expect(migradas).toEqual([
        {
          id: idRevogada,
          codigo: 'simulador-antigo',
          nome: 'ERP Legado Revogado',
          ativo: false,
          tem_cifrada: false,
          qtd_escopos: 30,
        },
        {
          id: idAtiva,
          codigo: 'simulador-norte',
          nome: 'Integração de entrada · simulador-norte',
          ativo: true,
          tem_cifrada: true,
          qtd_escopos: 30,
        },
      ]);

      // Reexecução idempotente da 0122 não duplica nem altera nada
      rodarScript(bUpgrade.conexao, readFileSync(MIGRACAO_0122, 'utf8'), { transacao: true });
      const [apos] = consultar<{ n: number }>(
        bUpgrade.conexao,
        `SELECT count(*)::int AS n FROM plataforma.api_credencial WHERE tenant_id = '${tU.id}'`,
      );
      expect(apos?.n).toBe(2);
    } finally {
      bUpgrade.remover();
      antes122.remover();
    }
  });

  it('(d) webhooks, worker_webhook_segredos (rotação 24 h), outbox de entregas (dedup/DLQ) e api_idempotencia', () => {
    const [credA] = consultar<{ id: string }>(
      banco.conexao,
      `SELECT id FROM plataforma.api_credencial WHERE tenant_id = '${A.id}' AND ativo = true LIMIT 1`,
    );
    const whId = randomUUID();
    executar(
      banco.conexao,
      `INSERT INTO plataforma.api_webhook (
         id, tenant_id, credencial_id, url_destino, eventos, segredo_cifrado,
         segredo_anterior_cifrado, segredo_anterior_expira_em
       ) VALUES (
         '${whId}', '${A.id}', '${credA!.id}', 'https://api.parceiro.teste/webhooks',
         ARRAY['pedido.pedido.faturado@v1', 'faturamento.nota.autorizada@v1']::text[],
         ${CIF_A}, ${CIF_B}, now() + interval '12 hours'
       );`,
    );

    // Dentro da janela de 24 h, worker_webhook_segredos devolve ambos os segredos
    const [segVigente] = consultar<{ tem_atual: boolean; tem_ant: boolean }>(
      banco.conexao,
      `SELECT (segredo_cifrado IS NOT NULL) AS tem_atual, (segredo_anterior_cifrado IS NOT NULL) AS tem_ant
         FROM plataforma.worker_webhook_segredos('${A.id}', '${whId}')`,
      { papel: WORKER },
    );
    expect(segVigente).toEqual({ tem_atual: true, tem_ant: true });

    // Após expirar a janela, worker_webhook_segredos anula automaticamente o segredo anterior
    executar(
      banco.conexao,
      `UPDATE plataforma.api_webhook SET segredo_anterior_expira_em = now() - interval '1 minute' WHERE id = '${whId}';`,
    );
    const [segExpirado] = consultar<{ tem_atual: boolean; tem_ant: boolean }>(
      banco.conexao,
      `SELECT (segredo_cifrado IS NOT NULL) AS tem_atual, (segredo_anterior_cifrado IS NOT NULL) AS tem_ant
         FROM plataforma.worker_webhook_segredos('${A.id}', '${whId}')`,
      { papel: WORKER },
    );
    expect(segExpirado).toEqual({ tem_atual: true, tem_ant: false });

    // Entrega: deduplicação (tenant_id, webhook_id, evento_id) e consistência entregue_em
    const evId = randomUUID();
    executar(
      banco.conexao,
      `INSERT INTO plataforma.api_webhook_entrega (tenant_id, webhook_id, evento_id, evento_nome, payload, status)
       VALUES ('${A.id}', '${whId}', '${evId}', 'pedido.pedido.faturado@v1', '{"id":"1"}'::jsonb, 'pendente');`,
    );
    recusaDetalhada(
      banco.conexao,
      `INSERT INTO plataforma.api_webhook_entrega (tenant_id, webhook_id, evento_id, evento_nome, payload, status)
       VALUES ('${A.id}', '${whId}', '${evId}', 'pedido.pedido.faturado@v1', '{"id":"1"}'::jsonb, 'pendente');`,
      '23505',
      /api_webhook_entrega_dedup_uq/,
    );
    recusaDetalhada(
      banco.conexao,
      `UPDATE plataforma.api_webhook_entrega SET status = 'entregue', entregue_em = NULL
        WHERE tenant_id = '${A.id}' AND webhook_id = '${whId}' AND evento_id = '${evId}';`,
      '23514',
      /api_webhook_entrega_entregue_em_ck/,
    );

    // Transição válida para falha → dlq → entregue (com entregue_em e payload zerado)
    executar(
      banco.conexao,
      `UPDATE plataforma.api_webhook_entrega SET status = 'falha', tentativas = 1, ultimo_status_http = 502, ultimo_erro = 'bad_gateway'
        WHERE tenant_id = '${A.id}' AND webhook_id = '${whId}' AND evento_id = '${evId}';
       UPDATE plataforma.api_webhook_entrega SET status = 'dlq', tentativas = 10
        WHERE tenant_id = '${A.id}' AND webhook_id = '${whId}' AND evento_id = '${evId}';
       UPDATE plataforma.api_webhook_entrega SET status = 'entregue', entregue_em = now(), payload = NULL, ultimo_status_http = 200, ultimo_erro = NULL
        WHERE tenant_id = '${A.id}' AND webhook_id = '${whId}' AND evento_id = '${evId}';`,
    );

    // Idempotência: retenção padrão ~24 h e unicidade por (tenant, credencial, metodo, rota, chave)
    executar(
      banco.conexao,
      `INSERT INTO plataforma.api_idempotencia (tenant_id, credencial_id, chave_idempotencia, metodo, rota, hash_corpo, status_http, resposta)
       VALUES ('${A.id}', '${credA!.id}', 'idem-teste-0122', 'POST', '/v1/pedidos', '${'f'.repeat(64)}', 201, '{"id":"ok"}'::jsonb);`,
    );
    const [idem] = consultar<{ horas: number }>(
      banco.conexao,
      `SELECT round(extract(epoch FROM (expira_em - created_at)) / 3600)::int AS horas
         FROM plataforma.api_idempotencia
        WHERE tenant_id = '${A.id}' AND chave_idempotencia = 'idem-teste-0122'`,
    );
    expect(idem?.horas).toBe(24);
    recusaDetalhada(
      banco.conexao,
      `INSERT INTO plataforma.api_idempotencia (tenant_id, credencial_id, chave_idempotencia, metodo, rota, hash_corpo)
       VALUES ('${A.id}', '${credA!.id}', 'idem-teste-0122', 'POST', '/v1/pedidos', '${'f'.repeat(64)}');`,
      '23505',
      /api_idempotencia_chave_uq/,
    );
  });

  it('(e) 23 índices delta (tenant_id, updated_at, id), segurança das funções e reexecução idempotente da 0122', () => {
    const esperados = [
      'cadastros.filial_delta_idx',
      'cadastros.vendedor_delta_idx',
      'cadastros.catalogo_no_delta_idx',
      'cadastros.condicao_pagamento_delta_idx',
      'cadastros.entrada_forma_delta_idx',
      'cadastros.produto_delta_idx',
      'cadastros.produto_unidade_delta_idx',
      'cadastros.produto_referencia_delta_idx',
      'cadastros.produto_oferece_junto_delta_idx',
      'cadastros.tabela_preco_delta_idx',
      'cadastros.tabela_preco_item_delta_idx',
      'cadastros.estoque_saldo_delta_idx',
      'cadastros.cliente_delta_idx',
      'cadastros.cliente_contato_delta_idx',
      'cadastros.cliente_endereco_delta_idx',
      'pedido.pedido_delta_idx',
      'pedido.pedido_item_delta_idx',
      'integracao_fdv.cliente_recebido_delta_idx',
      'faturamento.titulo_delta_idx',
      'faturamento.titulo_baixa_delta_idx',
      'faturamento.nota_delta_idx',
      'faturamento.nota_item_delta_idx',
      'faturamento.nota_evento_delta_idx',
    ];

    const encontrados = consultar<{ nome: string; def: string }>(
      banco.conexao,
      `SELECT schemaname || '.' || indexname AS nome, indexdef AS def
         FROM pg_indexes
        WHERE schemaname || '.' || indexname = ANY (ARRAY[${esperados.map((e) => `'${e}'`).join(', ')}])
        ORDER BY 1`,
    );
    expect(encontrados.map((x) => x.nome)).toEqual([...esperados].sort());
    for (const idx of encontrados) {
      expect(idx.def).toMatch(/\(tenant_id, updated_at, id\)$/);
    }

    // Segurança das funções SECURITY DEFINER
    const [aut] = consultar<{ definer: boolean; cfg: string; doc: boolean; pub: boolean; app: boolean; worker: boolean }>(
      banco.conexao,
      `SELECT p.prosecdef AS definer, array_to_string(p.proconfig, ',') AS cfg,
              obj_description(p.oid, 'pg_proc') IS NOT NULL AS doc,
              has_function_privilege('public', p.oid, 'EXECUTE') AS pub,
              has_function_privilege('${APP}', p.oid, 'EXECUTE') AS app,
              has_function_privilege('${WORKER}', p.oid, 'EXECUTE') AS worker
         FROM pg_proc p WHERE p.oid = 'plataforma.api_autenticar(text)'::regprocedure`,
    );
    expect(aut).toEqual({
      definer: true,
      cfg: 'search_path=pg_catalog, pg_temp',
      doc: true,
      pub: false,
      app: true,
      worker: false,
    });

    const [whSec] = consultar<{ definer: boolean; cfg: string; doc: boolean; pub: boolean; app: boolean; worker: boolean }>(
      banco.conexao,
      `SELECT p.prosecdef AS definer, array_to_string(p.proconfig, ',') AS cfg,
              obj_description(p.oid, 'pg_proc') IS NOT NULL AS doc,
              has_function_privilege('public', p.oid, 'EXECUTE') AS pub,
              has_function_privilege('${APP}', p.oid, 'EXECUTE') AS app,
              has_function_privilege('${WORKER}', p.oid, 'EXECUTE') AS worker
         FROM pg_proc p WHERE p.oid = 'plataforma.worker_webhook_segredos(uuid,uuid)'::regprocedure`,
    );
    expect(whSec).toEqual({
      definer: true,
      cfg: 'search_path=pg_catalog, pg_temp',
      doc: true,
      pub: false,
      app: false,
      worker: true,
    });

    // Reexecução idempotente da 0122 no banco já populado
    rodarScript(banco.conexao, readFileSync(MIGRACAO_0122, 'utf8'), { transacao: true });
  });
});
