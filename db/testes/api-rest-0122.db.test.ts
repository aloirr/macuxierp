/**
 * T-0168 Fase 1C (ADR 0027 §4, §6, §7, §9.1–§9.2; RF-INF-06..11, RN-INF-15..25), migração 0122:
 * - plataforma.api_credencial, api_webhook e api_webhook_entrega (Regra 5 + RLS + grants mínimos; sem api_idempotencia);
 * - matriz fechada dos 51 escopos válidos (api_escopos_validos) e 19+1 eventos canônicos @v1 (api_eventos_validos);
 * - travas de segurança (chave_hmac imutável, chave_cifrada só anulável, conector_id preso ao 1º tenant com advisory lock,
 *   unicidade de nome ativo por empresa, limpeza de segredo anterior na desativação/expiração);
 * - backfill idempotente a partir de cadastros.entrada_credencial com chave_cifrada = NULL (RN-CORE-42) sem alterar legado;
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
  privilegiosDe,
  recusaComDetalhe,
  recusaDetalhada,
  rodarComo,
} from './apoio.ts';
import { fixturePlataforma, novoTenant } from './fixture.ts';

const MIGRACAO_0122 = fileURLToPath(new URL('../migrations/0122_plataforma_api_rest_v1.sql', import.meta.url));
const APP = 'macuxierp_app';
const WORKER = 'macuxierp_worker';
const LEITURA = 'macuxierp_leitura';
const CONFIG = 'macuxierp_config';
const HMAC_A = `decode('${'11'.repeat(32)}', 'hex')`;
const HMAC_B = `decode('${'22'.repeat(32)}', 'hex')`;
const CIF_A = `decode('${'aa'.repeat(36)}', 'hex')`;
const CIF_B = `decode('${'bb'.repeat(36)}', 'hex')`;

const ESCOPOS_51 = [
  'filiais:ler', 'filiais:escrever', 'filiais:lote', 'filiais:webhook',
  'vendedores:ler', 'vendedores:escrever', 'vendedores:lote', 'vendedores:webhook',
  'catalogo:ler', 'catalogo:escrever', 'catalogo:lote', 'catalogo:webhook',
  'formas-pagamento:ler', 'formas-pagamento:escrever', 'formas-pagamento:lote', 'formas-pagamento:webhook',
  'prazos-pagamento:ler', 'prazos-pagamento:escrever', 'prazos-pagamento:lote', 'prazos-pagamento:webhook',
  'produtos:ler', 'produtos:escrever', 'produtos:lote', 'produtos:webhook',
  'precos:ler', 'precos:escrever', 'precos:lote', 'precos:webhook',
  'estoque:ler', 'estoque:escrever', 'estoque:lote', 'estoque:webhook',
  'clientes:ler', 'clientes:escrever', 'clientes:lote', 'clientes:webhook',
  'enderecos:ler', 'enderecos:escrever', 'enderecos:lote', 'enderecos:webhook',
  'pedidos:ler', 'pedidos:escrever', 'pedidos:webhook',
  'pre-cadastros:ler', 'pre-cadastros:escrever', 'pre-cadastros:webhook',
  'titulos:ler', 'titulos:escrever', 'titulos:webhook',
  'notas-fiscais:ler', 'notas-fiscais:webhook',
] as const;

const EVENTOS_19 = [
  'cadastros.filial.alterada@v1',
  'cadastros.vendedor.alterado@v1',
  'cadastros.catalogo_no.alterado@v1',
  'cadastros.condicao_pagamento.alterada@v1',
  'cadastros.produto.alterado@v1',
  'cadastros.preco.alterado@v1',
  'cadastros.estoque.alterado@v1',
  'cadastros.cliente.alterado@v1',
  'cadastros.cliente_endereco.alterado@v1',
  'cadastros.pre_cadastro.decidido@v1',
  'pedido.pedido.recebido@v1',
  'pedido.pedido.aprovado@v1',
  'pedido.pedido.recusado@v1',
  'pedido.pedido.cancelado@v1',
  'pedido.pedido.faturado@v1',
  'faturamento.titulo.gerado@v1',
  'faturamento.titulo.baixado@v1',
  'faturamento.nota.autorizada@v1',
  'faturamento.nota.cancelada@v1',
] as const;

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

  it('(a) grants mínimos: nenhum papel lê chave_hmac, chave_cifrada ou segredo*_cifrado; RLS isola tenants e reprocessamento DLQ funciona', () => {
    const segredos = [
      ['plataforma.api_credencial', 'chave_hmac'],
      ['plataforma.api_credencial', 'chave_cifrada'],
      ['plataforma.api_webhook', 'segredo_cifrado'],
      ['plataforma.api_webhook', 'segredo_anterior_cifrado'],
    ] as const;

    for (const [tabela, coluna] of segredos) {
      for (const papel of [APP, WORKER, LEITURA, CONFIG]) {
        const [r] = consultar<{ sel: boolean }>(
          banco.conexao,
          `SELECT has_column_privilege('${papel}', '${tabela}', '${coluna}', 'SELECT') AS sel`,
        );
        expect({ papel, tabela, coluna, sel: r?.sel }).toEqual({ papel, tabela, coluna, sel: false });
      }
    }

    // macuxierp_config não recebe privilégio direto em tabelas (ADR 0012 / ADR 0027 §9.2)
    for (const tabela of ['plataforma.api_credencial', 'plataforma.api_webhook', 'plataforma.api_webhook_entrega']) {
      const [r] = consultar<{ tem_col: boolean }>(
        banco.conexao,
        `SELECT has_any_column_privilege('${CONFIG}', '${tabela}', 'SELECT,INSERT,UPDATE') AS tem_col`,
      );
      expect({ tabela, tab: privilegiosDe(banco.conexao, CONFIG, tabela), tem_col: r?.tem_col }).toEqual({
        tabela,
        tab: '-',
        tem_col: false,
      });
    }

    // plataforma.api_idempotencia e criada_por_usuario_id não existem (RN-INF-17 usa plataforma.idempotencia; ADR 0027 §9.1)
    const [semExtras] = consultar<{ idem: string | null; col_criada: number; idx_red: number }>(
      banco.conexao,
      `SELECT to_regclass('plataforma.api_idempotencia')::text AS idem,
              (SELECT count(*)::int FROM information_schema.columns
                WHERE table_schema = 'plataforma' AND table_name = 'api_credencial' AND column_name = 'criada_por_usuario_id') AS col_criada,
              (SELECT count(*)::int FROM pg_indexes
                WHERE schemaname = 'plataforma' AND indexname = 'api_credencial_tenant_id_codigo_uq') AS idx_red`,
    );
    expect(semExtras).toEqual({ idem: null, col_criada: 0, idx_red: 0 });

    // app enxerga apenas a própria credencial e consegue atualizar ultimo_uso_em (valida EXECUTE de api_escopos_validos)
    const idsA = como(APP, A.id, 'SELECT id FROM plataforma.api_credencial;');
    expect(idsA).toHaveLength(1);
    const idsOutro = como(APP, A.id, `SELECT count(*) FROM plataforma.api_credencial WHERE tenant_id = '${B.id}';`);
    expect(idsOutro).toEqual(['0']);
    const semTenant = como(APP, null, 'SELECT count(*) FROM plataforma.api_credencial;');
    expect(semTenant).toEqual(['0']);

    como(APP, A.id, `UPDATE plataforma.api_credencial SET ultimo_uso_em = now() WHERE id = '${idsA[0]}';`);

    // worker enxerga entregas de ambos os tenants (worker_global) e atualiza telemetria no webhook do tenant
    const entregasWorker = como(WORKER, null, 'SELECT count(*) FROM plataforma.api_webhook_entrega;');
    expect(Number(entregasWorker[0])).toBeGreaterThanOrEqual(2);

    const [whA] = como(WORKER, A.id, 'SELECT id FROM plataforma.api_webhook LIMIT 1;');
    como(
      WORKER,
      A.id,
      `UPDATE plataforma.api_webhook SET ultimo_envio_em = now(), ultimo_http = 200, ultima_latencia_ms = 42 WHERE id = '${whA}';`,
    );

    // Reprocessamento de DLQ: worker coloca em dlq e app (no tenant) ou worker consegue resetar estado/tentativas/proxima_tentativa_em/ultimo_http/ultimo_erro_codigo
    const [entA] = como(APP, A.id, 'SELECT id FROM plataforma.api_webhook_entrega LIMIT 1;');
    como(
      WORKER,
      null,
      `UPDATE plataforma.api_webhook_entrega
          SET estado = 'dlq', tentativas = 10, ultimo_http = 502, ultimo_erro_codigo = 'HTTP_502'
        WHERE id = '${entA}';`,
    );
    como(
      APP,
      A.id,
      `UPDATE plataforma.api_webhook_entrega
          SET estado = 'pendente', tentativas = 0, proxima_tentativa_em = now(), ultimo_http = NULL, ultimo_erro_codigo = NULL
        WHERE id = '${entA}';`,
    );
    const [reproc] = consultar<{ estado: string; tentativas: number; ultimo_http: number | null; ultimo_erro_codigo: string | null }>(
      banco.conexao,
      `SELECT estado, tentativas, ultimo_http, ultimo_erro_codigo FROM plataforma.api_webhook_entrega WHERE id = '${entA}'`,
    );
    expect(reproc).toEqual({ estado: 'pendente', tentativas: 0, ultimo_http: null, ultimo_erro_codigo: null });
  });

  it('(b) matriz dos 51 escopos, travas de plataforma.api_credencial, unicidade de nome e plataforma.api_autenticar', () => {
    // Matriz completa dos 51 escopos válidos aceita; inválidos/vazio/nulos/duplicatas recusados
    const sql51 = `ARRAY[${ESCOPOS_51.map((e) => `'${e}'`).join(', ')}]::text[]`;
    const [ok51] = consultar<{ ok: boolean; qtd: number }>(
      banco.conexao,
      `SELECT plataforma.api_escopos_validos(${sql51}) AS ok, cardinality(${sql51})::int AS qtd`,
    );
    expect(ok51).toEqual({ ok: true, qtd: 51 });

    const escoposInvalidos = [
      "ARRAY['banana:ler']::text[]",
      "ARRAY['pedidos:lote']::text[]",
      "ARRAY['pre-cadastros:lote']::text[]",
      "ARRAY['titulos:lote']::text[]",
      "ARRAY['notas-fiscais:escrever']::text[]",
      "ARRAY['notas-fiscais:lote']::text[]",
      "ARRAY[]::text[]",
      "ARRAY['clientes:ler', NULL]::text[]",
      "ARRAY['clientes:ler', 'clientes:ler']::text[]",
    ];
    for (const expr of escoposInvalidos) {
      recusaDetalhada(
        banco.conexao,
        `INSERT INTO plataforma.api_credencial (tenant_id, conector_id, nome, chave_hmac, chave_prefixo, escopos)
         VALUES ('${A.id}', 'inv-${randomUUID().slice(0, 8)}', 'Inv ${randomUUID().slice(0, 8)}', ${HMAC_A}, 'mxe_9991', ${expr});`,
        '23514',
        /api_credencial_escopos_ck/,
      );
    }

    // chave_cifrada exige chave_mestra_versao não nula
    recusaDetalhada(
      banco.conexao,
      `INSERT INTO plataforma.api_credencial (tenant_id, conector_id, nome, chave_hmac, chave_prefixo, chave_cifrada, escopos)
       VALUES ('${A.id}', 'sem-versao-0122', 'Sem Versao', ${HMAC_A}, 'mxe_9990', ${CIF_A}, ARRAY['clientes:ler']::text[]);`,
      '23514',
      /api_credencial_cifrada_versao_ck/,
    );

    const credId = randomUUID();
    executar(
      banco.conexao,
      `INSERT INTO plataforma.api_credencial (
         id, tenant_id, conector_id, nome, chave_hmac, chave_prefixo, chave_cifrada, chave_mestra_versao, escopos
       ) VALUES (
         '${credId}', '${A.id}', 'fdv-matriz-0122', 'Macuxi FDV Matriz',
         ${HMAC_A}, 'mxe_1234', ${CIF_A}, 1, ARRAY['clientes:ler', 'pedidos:escrever', 'notas-fiscais:ler', 'notas-fiscais:webhook']::text[]
       );`,
    );

    // Unicidade de nome ativo na mesma empresa (case-insensitive, RF-INF-06 / ADR 0027 §1)
    recusaDetalhada(
      banco.conexao,
      `INSERT INTO plataforma.api_credencial (tenant_id, conector_id, nome, chave_hmac, chave_prefixo, escopos)
       VALUES ('${A.id}', 'fdv-matriz-dup', 'macuxi fdv matriz', ${HMAC_B}, 'mxe_1235', ARRAY['clientes:ler']::text[]);`,
      '23505',
      /api_credencial_tenant_nome_ativo_uq/,
    );
    // Outra empresa pode usar o mesmo nome
    executar(
      banco.conexao,
      `INSERT INTO plataforma.api_credencial (tenant_id, conector_id, nome, chave_hmac, chave_prefixo, escopos)
       VALUES ('${B.id}', 'fdv-matriz-b', 'Macuxi FDV Matriz', ${HMAC_B}, 'mxe_1236', ARRAY['clientes:ler']::text[]);`,
    );

    // api_autenticar funciona sem tenant para macuxierp_app e devolve chave_hmac hex + escopos (nunca chave_cifrada)
    const auth = consultar<{ tenant_id: string; credencial_id: string; chave_hmac: string; escopos: string[] }>(
      banco.conexao,
      `SELECT tenant_id, credencial_id, chave_hmac, escopos FROM plataforma.api_autenticar('fdv-matriz-0122')`,
      { papel: APP },
    );
    expect(auth).toEqual([
      {
        tenant_id: A.id,
        credencial_id: credId,
        chave_hmac: '11'.repeat(32),
        escopos: ['clientes:ler', 'pedidos:escrever', 'notas-fiscais:ler', 'notas-fiscais:webhook'],
      },
    ]);

    // chave_hmac imutável (42501) e chave_cifrada não aceita valor novo por UPDATE (42501)
    recusaDetalhada(
      banco.conexao,
      `UPDATE plataforma.api_credencial SET chave_hmac = ${HMAC_B} WHERE id = '${credId}';`,
      '42501',
      /chave_hmac é imutável/,
    );
    recusaDetalhada(
      banco.conexao,
      `UPDATE plataforma.api_credencial SET chave_cifrada = ${CIF_B} WHERE id = '${credId}';`,
      '42501',
      /chave_cifrada só pode ser anulada/,
    );

    // conector_id fica preso ao primeiro tenant (mesmo após revogar)
    recusaComDetalhe(
      banco.conexao,
      `INSERT INTO plataforma.api_credencial (tenant_id, conector_id, nome, chave_hmac, chave_prefixo, escopos)
       VALUES ('${B.id}', 'fdv-matriz-0122', 'Roubo Conector', ${HMAC_B}, 'mxe_8888', ARRAY['clientes:ler']::text[]);`,
      '23514',
      'conector_em_uso',
    );

    // Revogar força ativo = false, anula chave_cifrada e chave_mestra_versao e tira de api_autenticar
    executar(banco.conexao, `UPDATE plataforma.api_credencial SET revogada_em = now() WHERE id = '${credId}';`);
    const [rev] = consultar<{ ativo: boolean; cif_nulo: boolean; ver_nulo: boolean }>(
      banco.conexao,
      `SELECT ativo, (chave_cifrada IS NULL) AS cif_nulo, (chave_mestra_versao IS NULL) AS ver_nulo
         FROM plataforma.api_credencial WHERE id = '${credId}'`,
    );
    expect(rev).toEqual({ ativo: false, cif_nulo: true, ver_nulo: true });
    expect(
      consultar(banco.conexao, `SELECT * FROM plataforma.api_autenticar('fdv-matriz-0122')`, { papel: APP }),
    ).toEqual([]);

    // Após revogar, a própria empresa pode reutilizar o nome e o mesmo conector_id (rotação/recriação)
    executar(
      banco.conexao,
      `INSERT INTO plataforma.api_credencial (tenant_id, conector_id, nome, chave_hmac, chave_prefixo, escopos)
       VALUES ('${A.id}', 'fdv-matriz-0122', 'Macuxi FDV Matriz', ${HMAC_B}, 'mxe_1237', ARRAY['clientes:ler']::text[]);`,
    );

    // Mesmo após revogação/recriação, outro tenant nunca pode sequestrar o mesmo conector_id
    recusaComDetalhe(
      banco.conexao,
      `INSERT INTO plataforma.api_credencial (tenant_id, conector_id, nome, chave_hmac, chave_prefixo, escopos)
       VALUES ('${B.id}', 'fdv-matriz-0122', 'Roubo Pos Revog', ${HMAC_B}, 'mxe_8889', ARRAY['clientes:ler']::text[]);`,
      '23514',
      'conector_em_uso',
    );
  });

  it('(c) backfill idempotente de cadastros.entrada_credencial (0121 → 0122) grava chave_cifrada = NULL (RN-CORE-42) e preserva legado', () => {
    const antes122 = pastaComMigracoesAntesDe('0122');
    const bUpgrade = criarBancoDeTeste();
    try {
      migrar(bUpgrade.conexao, { pasta: antes122.pasta, oficiais: false });
      const tU = novoTenant('upg0122');
      const idSubstituida = randomUUID();
      const idAtiva = randomUUID();
      const idAtivaMesmoNome = randomUUID();
      const idRevogada = randomUUID();
      executar(
        bUpgrade.conexao,
        `${fixturePlataforma(tU)}
         INSERT INTO cadastros.entrada_credencial (
           id, tenant_id, conector_id, chave_hmac, chave_prefixo, nome, substituida_em, created_at
         ) VALUES (
           '${idSubstituida}', '${tU.id}', 'simulador-norte', ${HMAC_B}, 'sim_0000', 'Simulador Principal', now() - interval '2 days', now() - interval '3 days'
         );
         INSERT INTO cadastros.entrada_credencial (
           id, tenant_id, conector_id, chave_hmac, chave_prefixo, chave_cifrada, chave_mestra_versao, nome, ultimo_uso_em, created_at
         ) VALUES (
           '${idAtiva}', '${tU.id}', 'simulador-norte', ${HMAC_A}, 'sim_0001', ${CIF_A}, 1, 'Simulador Principal', now() - interval '5 minutes', now() - interval '1 day'
         );
         INSERT INTO cadastros.entrada_credencial (
           id, tenant_id, conector_id, chave_hmac, chave_prefixo, chave_cifrada, chave_mestra_versao, nome, created_at
         ) VALUES (
           '${idAtivaMesmoNome}', '${tU.id}', 'simulador-filial', ${HMAC_B}, 'sim_0003', ${CIF_B}, 1, 'Simulador Principal', now() - interval '1 hour'
         );
         INSERT INTO cadastros.entrada_credencial (
           id, tenant_id, conector_id, chave_hmac, chave_prefixo, nome, revogada_em
         ) VALUES (
           '${idRevogada}', '${tU.id}', 'simulador-antigo', ${HMAC_B}, 'sim_0002', NULL, now() - interval '1 day'
         );`,
      );

      const aplicadas = migrar(bUpgrade.conexao, { oficiais: false });
      expect(aplicadas.some((n) => n.startsWith('0122_'))).toBe(true);

      // Legado 100% intacto (inclusive chave_cifrada original)
      const [legado] = consultar<{ n: number; cifradas: number }>(
        bUpgrade.conexao,
        `SELECT count(*)::int AS n, count(chave_cifrada)::int AS cifradas
           FROM cadastros.entrada_credencial WHERE tenant_id = '${tU.id}'`,
      );
      expect(legado).toEqual({ n: 4, cifradas: 2 });

      // Backfill grava chave_cifrada = NULL e chave_mestra_versao = NULL (RN-CORE-42: HKDF diferente) e desambigua nome duplicado ativo
      const migradas = consultar<{
        id: string;
        conector_id: string;
        nome: string;
        ativo: boolean;
        chave_cifrada_nula: boolean;
        chave_mestra_nula: boolean;
        qtd_escopos: number;
      }>(
        bUpgrade.conexao,
        `SELECT id, conector_id, nome, ativo,
                (chave_cifrada IS NULL) AS chave_cifrada_nula,
                (chave_mestra_versao IS NULL) AS chave_mestra_nula,
                cardinality(escopos)::int AS qtd_escopos
           FROM plataforma.api_credencial
          WHERE tenant_id = '${tU.id}'
          ORDER BY conector_id, ativo`,
      );
      expect(migradas).toEqual([
        {
          id: idRevogada,
          conector_id: 'simulador-antigo',
          nome: 'Integração de entrada · simulador-antigo',
          ativo: false,
          chave_cifrada_nula: true,
          chave_mestra_nula: true,
          qtd_escopos: 30,
        },
        {
          id: idAtivaMesmoNome,
          conector_id: 'simulador-filial',
          nome: 'Simulador Principal · simulador-filial',
          ativo: true,
          chave_cifrada_nula: true,
          chave_mestra_nula: true,
          qtd_escopos: 30,
        },
        {
          id: idSubstituida,
          conector_id: 'simulador-norte',
          nome: 'Simulador Principal',
          ativo: false,
          chave_cifrada_nula: true,
          chave_mestra_nula: true,
          qtd_escopos: 30,
        },
        {
          id: idAtiva,
          conector_id: 'simulador-norte',
          nome: 'Simulador Principal',
          ativo: true,
          chave_cifrada_nula: true,
          chave_mestra_nula: true,
          qtd_escopos: 30,
        },
      ]);

      // Reexecução idempotente da 0122 não duplica nem altera nada
      rodarScript(bUpgrade.conexao, readFileSync(MIGRACAO_0122, 'utf8'), { transacao: true });
      const [apos] = consultar<{ n: number }>(
        bUpgrade.conexao,
        `SELECT count(*)::int AS n FROM plataforma.api_credencial WHERE tenant_id = '${tU.id}'`,
      );
      expect(apos?.n).toBe(4);
    } finally {
      bUpgrade.remover();
      antes122.remover();
    }
  });

  it('(d) webhooks, eventos @v1, worker_webhook_segredos (rotação 24 h) e outbox de entregas (dedup/estados/erro técnico)', () => {
    const [credA] = consultar<{ id: string }>(
      banco.conexao,
      `SELECT id FROM plataforma.api_credencial WHERE tenant_id = '${A.id}' AND ativo = true LIMIT 1`,
    );

    // Todos os 19 eventos de domínio são válidos em api_webhook.eventos
    const sql19 = `ARRAY[${EVENTOS_19.map((e) => `'${e}'`).join(', ')}]::text[]`;
    const [ok19] = consultar<{ ok: boolean; qtd: number }>(
      banco.conexao,
      `SELECT plataforma.api_eventos_validos(${sql19}) AS ok, cardinality(${sql19})::int AS qtd`,
    );
    expect(ok19).toEqual({ ok: true, qtd: 19 });

    // Eventos inválidos em api_webhook.eventos: @1, @v0, sintético teste@v1, desconhecido, vazio e duplicado
    const eventosInvalidosAssinatura = [
      "ARRAY['pedido.pedido.faturado@1']::text[]",
      "ARRAY['pedido.pedido.faturado@v0']::text[]",
      "ARRAY['plataforma.webhook.teste@v1']::text[]",
      "ARRAY['foo.bar.baz@v1']::text[]",
      "ARRAY[]::text[]",
      "ARRAY['pedido.pedido.faturado@v1', 'pedido.pedido.faturado@v1']::text[]",
    ];
    for (const expr of eventosInvalidosAssinatura) {
      recusaDetalhada(
        banco.conexao,
        `INSERT INTO plataforma.api_webhook (tenant_id, credencial_id, url, eventos, segredo_cifrado)
         VALUES ('${A.id}', '${credA!.id}', 'https://api.parceiro.teste/wh-inv', ${expr}, ${CIF_A});`,
        '23514',
        /api_webhook_eventos_ck/,
      );
    }

    const whId = randomUUID();
    executar(
      banco.conexao,
      `INSERT INTO plataforma.api_webhook (
         id, tenant_id, credencial_id, url, eventos, segredo_cifrado,
         segredo_anterior_cifrado, rotacao_ate
       ) VALUES (
         '${whId}', '${A.id}', '${credA!.id}', 'https://api.parceiro.teste/webhooks',
         ARRAY['pedido.pedido.faturado@v1', 'faturamento.nota.autorizada@v1']::text[],
         ${CIF_A}, ${CIF_B}, now() + interval '12 hours'
       );`,
    );

    // Dentro da janela de 24 h, worker_webhook_segredos devolve ambos os segredos (sem lock incondicional)
    const [segVigente] = consultar<{ tem_atual: boolean; tem_ant: boolean; tem_rotacao: boolean }>(
      banco.conexao,
      `SELECT (segredo_cifrado IS NOT NULL) AS tem_atual,
              (segredo_anterior_cifrado IS NOT NULL) AS tem_ant,
              (rotacao_ate IS NOT NULL) AS tem_rotacao
         FROM plataforma.worker_webhook_segredos('${A.id}', '${whId}')`,
      { papel: WORKER },
    );
    expect(segVigente).toEqual({ tem_atual: true, tem_ant: true, tem_rotacao: true });

    // Após expirar a janela, worker_webhook_segredos adquire lock e anula segredo_anterior_cifrado e rotacao_ate
    executar(
      banco.conexao,
      `UPDATE plataforma.api_webhook SET rotacao_ate = now() - interval '1 minute' WHERE id = '${whId}';`,
    );
    const [segExpirado] = consultar<{ tem_atual: boolean; tem_ant: boolean; tem_rotacao: boolean }>(
      banco.conexao,
      `SELECT (segredo_cifrado IS NOT NULL) AS tem_atual,
              (segredo_anterior_cifrado IS NOT NULL) AS tem_ant,
              (rotacao_ate IS NOT NULL) AS tem_rotacao
         FROM plataforma.worker_webhook_segredos('${A.id}', '${whId}')`,
      { papel: WORKER },
    );
    expect(segExpirado).toEqual({ tem_atual: true, tem_ant: false, tem_rotacao: false });

    // Entrega: aceita evento de domínio e o sintético plataforma.webhook.teste@v1; rejeita @1, @v0 e desconhecido
    for (const evInvalido of ['pedido.pedido.faturado@1', 'pedido.pedido.faturado@v0', 'foo.bar.baz@v1']) {
      recusaDetalhada(
        banco.conexao,
        `INSERT INTO plataforma.api_webhook_entrega (tenant_id, webhook_id, evento_id, evento_nome, payload)
         VALUES ('${A.id}', '${whId}', '${randomUUID()}', '${evInvalido}', '{"id":"1"}'::jsonb);`,
        '23514',
        /api_webhook_entrega_evento_nome_ck/,
      );
    }
    executar(
      banco.conexao,
      `INSERT INTO plataforma.api_webhook_entrega (tenant_id, webhook_id, evento_id, evento_nome, payload)
       VALUES ('${A.id}', '${whId}', '${randomUUID()}', 'plataforma.webhook.teste@v1', '{"teste":true}'::jsonb);`,
    );

    // Deduplicação (tenant_id, webhook_id, evento_id), estados válidos (sem 'falha'), ultimo_erro_codigo técnico e entregue_em
    const evId = randomUUID();
    executar(
      banco.conexao,
      `INSERT INTO plataforma.api_webhook_entrega (tenant_id, webhook_id, evento_id, evento_nome, payload, estado)
       VALUES ('${A.id}', '${whId}', '${evId}', 'pedido.pedido.faturado@v1', '{"id":"1"}'::jsonb, 'pendente');`,
    );
    recusaDetalhada(
      banco.conexao,
      `INSERT INTO plataforma.api_webhook_entrega (tenant_id, webhook_id, evento_id, evento_nome, payload, estado)
       VALUES ('${A.id}', '${whId}', '${evId}', 'pedido.pedido.faturado@v1', '{"id":"1"}'::jsonb, 'pendente');`,
      '23505',
      /api_webhook_entrega_dedup_uq/,
    );
    recusaDetalhada(
      banco.conexao,
      `UPDATE plataforma.api_webhook_entrega SET estado = 'falha'
        WHERE tenant_id = '${A.id}' AND webhook_id = '${whId}' AND evento_id = '${evId}';`,
      '23514',
      /api_webhook_entrega_estado_ck/,
    );
    recusaDetalhada(
      banco.conexao,
      `UPDATE plataforma.api_webhook_entrega SET ultimo_erro_codigo = 'erro livre com espaco e CPF 123'
        WHERE tenant_id = '${A.id}' AND webhook_id = '${whId}' AND evento_id = '${evId}';`,
      '23514',
      /api_webhook_entrega_ultimo_erro_codigo_ck/,
    );
    recusaDetalhada(
      banco.conexao,
      `UPDATE plataforma.api_webhook_entrega SET estado = 'entregue', entregue_em = NULL
        WHERE tenant_id = '${A.id}' AND webhook_id = '${whId}' AND evento_id = '${evId}';`,
      '23514',
      /api_webhook_entrega_entregue_em_ck/,
    );

    // Transição válida: entregando → pendente (backoff) → dlq → entregue (com entregue_em e payload zerado)
    executar(
      banco.conexao,
      `UPDATE plataforma.api_webhook_entrega SET estado = 'entregando', tentativas = 1
        WHERE tenant_id = '${A.id}' AND webhook_id = '${whId}' AND evento_id = '${evId}';
       UPDATE plataforma.api_webhook_entrega SET estado = 'pendente', ultimo_http = 502, ultimo_erro_codigo = 'HTTP_502'
        WHERE tenant_id = '${A.id}' AND webhook_id = '${whId}' AND evento_id = '${evId}';
       UPDATE plataforma.api_webhook_entrega SET estado = 'dlq', tentativas = 10, ultimo_erro_codigo = 'MAX_TENTATIVAS'
        WHERE tenant_id = '${A.id}' AND webhook_id = '${whId}' AND evento_id = '${evId}';
       UPDATE plataforma.api_webhook_entrega SET estado = 'entregue', entregue_em = now(), payload = NULL, ultimo_http = 200, ultimo_erro_codigo = NULL
        WHERE tenant_id = '${A.id}' AND webhook_id = '${whId}' AND evento_id = '${evId}';`,
    );

    // Desativar webhook limpa segredo_anterior_cifrado e rotacao_ate
    executar(
      banco.conexao,
      `UPDATE plataforma.api_webhook
          SET segredo_anterior_cifrado = ${CIF_B}, rotacao_ate = now() + interval '12 hours'
        WHERE id = '${whId}';
       UPDATE plataforma.api_webhook SET ativo = false WHERE id = '${whId}';`,
    );
    const [whDesat] = consultar<{ ant_nulo: boolean; rot_nulo: boolean }>(
      banco.conexao,
      `SELECT (segredo_anterior_cifrado IS NULL) AS ant_nulo, (rotacao_ate IS NULL) AS rot_nulo
         FROM plataforma.api_webhook WHERE id = '${whId}'`,
    );
    expect(whDesat).toEqual({ ant_nulo: true, rot_nulo: true });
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
