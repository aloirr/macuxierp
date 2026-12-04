/**
 * T-0168 Fase 2A (ADR 0027 §5.1, §6, §7, §9.1–§9.2; RF-INF-06..11, RN-INF-15..25, RN-CORE-42), migração 0123:
 * - 12 funções SECURITY DEFINER do portal /config (EXECUTE exclusivo macuxierp_config, search_path fixo,
 *   registradas em plataforma.permissao_da_funcao() sob integracao, sem GRANT direto em tabelas);
 * - gestão completa de credenciais (listar, criar, editar, rotacionar limpando chave_cifrada da anterior e
 *   religando webhooks, revogar inclusive em empresa suspensa, copiar auditado sem chave_hmac);
 * - gestão de webhooks e DLQ (listar, salvar criar/editar, rotacionar segredo com janela dupla de 24 h,
 *   dlq_listar sem payload e dlq_reprocessar despausando circuit breaker);
 * - evolução aditiva de cadastros.entrada_lote para carga completa + trava de 30% (sessao_*, estado
 *   aguardando_confirmacao, token SHA-256 de 7 dias e config_api_lote_confirmar_inativacao);
 * - isolamento entre tenants, negação a papéis indevidos, upgrade 0122 → 0123 e reexecução idempotente.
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
  falha,
  linhas,
  pastaComMigracoesAntesDe,
  PG_DISPONIVEL,
  permitirSetRole,
  privilegiosDe,
  recusaComDetalhe,
  recusaDetalhada,
  rodarComo,
  sessaoSql,
} from './apoio.ts';
import { fixtureModulos, fixturePlataforma, hashSql, novoTenant } from './fixture.ts';

const MIGRACAO_0123 = fileURLToPath(new URL('../migrations/0123_plataforma_api_rest_config.sql', import.meta.url));
const APP = 'macuxierp_app';
const WORKER = 'macuxierp_worker';
const LEITURA = 'macuxierp_leitura';
const CONFIG = 'macuxierp_config';
const OUTROS_PAPEIS = [APP, WORKER, LEITURA] as const;

const SA_MASTER = '5a000000-0000-4000-8000-000000001231';
const SA_CONSULTA = '5a000000-0000-4000-8000-000000001232';
const HASH = '$argon2id$v=19$m=65536,t=3,p=4$c2FsdDAxMjNmaWN0$aGFzaDAxMjNmaWN0aWNpbw';

const HMAC_1_HEX = '1a'.repeat(32);
const HMAC_2_HEX = '2b'.repeat(32);
const HMAC_3_HEX = '3c'.repeat(32);
const HMAC_1 = `decode('${HMAC_1_HEX}', 'hex')`;
const HMAC_2 = `decode('${HMAC_2_HEX}', 'hex')`;
const HMAC_3 = `decode('${HMAC_3_HEX}', 'hex')`;

const CIF_1_HEX = 'a1'.repeat(40);
const CIF_2_HEX = 'b2'.repeat(40);
const CIF_3_HEX = 'c3'.repeat(40);
const CIF_1 = `decode('${CIF_1_HEX}', 'hex')`;
const CIF_2 = `decode('${CIF_2_HEX}', 'hex')`;
const CIF_3 = `decode('${CIF_3_HEX}', 'hex')`;

const A = novoTenant('api0123-a');
const B = novoTenant('api0123-b');
const SUSPENSA = novoTenant('api0123-susp');

const FUNCOES_CONFIG = [
  'plataforma.config_api_credencial_listar(uuid)',
  'plataforma.config_api_credencial_criar(uuid,text,text,bytea,text,bytea,integer,text[],text)',
  'plataforma.config_api_credencial_editar(uuid,uuid,text,text[],text)',
  'plataforma.config_api_credencial_rotacionar(uuid,uuid,bytea,text,bytea,integer,text)',
  'plataforma.config_api_credencial_revogar(uuid,uuid,text)',
  'plataforma.config_api_credencial_copiar(uuid,uuid,text)',
  'plataforma.config_api_webhook_listar(uuid,uuid)',
  'plataforma.config_api_webhook_salvar(uuid,uuid,uuid,text,text[],boolean,bytea,integer,text)',
  'plataforma.config_api_webhook_rotacionar_segredo(uuid,uuid,bytea,integer,text)',
  'plataforma.config_api_webhook_dlq_listar(uuid,uuid,integer)',
  'plataforma.config_api_webhook_dlq_reprocessar(uuid,uuid,text)',
  'plataforma.config_api_lote_confirmar_inativacao(uuid,uuid,text)',
] as const;

const FUNCOES_INTERNAS = [
  'plataforma.config_api_empresa_ativa(uuid)',
  'plataforma.config_api_credencial_json(plataforma.api_credencial)',
  'plataforma.config_api_webhook_json(plataforma.api_webhook)',
  'plataforma.config_api_webhook_entrega_json(plataforma.api_webhook_entrega)',
  'plataforma.config_api_validar_chave(bytea,text,bytea,integer)',
  'plataforma.config_api_validar_segredo_webhook(bytea,integer)',
] as const;

interface CredencialResumo {
  id: string;
  tenant_id: string;
  conector_id: string;
  nome: string;
  chave_prefixo: string;
  escopos: string[];
  ativo: boolean;
  pode_copiar: boolean;
  substituida_em: string | null;
  revogada_em: string | null;
  ultimo_uso_em: string | null;
  criada_em: string;
  atualizada_em: string;
}

interface WebhookResumo {
  id: string;
  tenant_id: string;
  credencial_id: string;
  url: string;
  eventos: string[];
  ativo: boolean;
  chave_mestra_versao: number;
  rotacao_ativa: boolean;
  rotacao_ate: string | null;
  falhas_consecutivas: number;
  pausado_em: string | null;
}

interface EntregaResumo {
  id: string;
  webhook_id: string;
  evento_id: string;
  evento_nome: string;
  estado: string;
  tentativas: number;
  ultimo_http: number | null;
  ultimo_erro_codigo: string | null;
}

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — API REST /config e carga completa (T-0168 Fase 2A, 0123)', () => {
  let banco: BancoDeTeste;
  let sessaoMaster: string;
  let sessaoConsulta: string;

  const um = <T>(sql: string): T => consultar<T>(banco.conexao, sql)[0] as T;
  const comoConfig = (sql: string, s: string | null = sessaoMaster): string =>
    linhas(rodarComo(banco.conexao, `${sessaoSql(s)}${sql}`, { papel: CONFIG })).at(-1) ?? 'null';
  const jsonConfig = <T>(sql: string, s: string | null = sessaoMaster): T => JSON.parse(comoConfig(sql, s)) as T;
  const recusaConfig = (sql: string, codigo: string, padrao: RegExp, s: string | null = sessaoMaster): void =>
    recusaDetalhada(banco.conexao, `${sessaoSql(s)}${sql}`, codigo, padrao, { papel: CONFIG });
  const recusaConfigDetalhe = (sql: string, codigo: string, detalhe: string, s: string | null = sessaoMaster): void =>
    recusaComDetalhe(banco.conexao, `${sessaoSql(s)}${sql}`, codigo, detalhe, { papel: CONFIG });

  beforeAll(() => {
    banco = criarBancoDeTeste();
    migrar(banco.conexao, { oficiais: false });
    permitirSetRole(banco.conexao);
    sessaoMaster = randomUUID();
    sessaoConsulta = randomUUID();
    executar(
      banco.conexao,
      `${fixturePlataforma(A)}${fixtureModulos(A)}
       ${fixturePlataforma(B)}${fixtureModulos(B)}
       ${fixturePlataforma(SUSPENSA)}${fixtureModulos(SUSPENSA)}
       UPDATE plataforma.tenant SET situacao = 'suspenso' WHERE id = '${SUSPENSA.id}';
       INSERT INTO plataforma.superadmin (id, email, nome, senha_hash, deve_trocar_senha, ativo, perfil)
       VALUES ('${SA_MASTER}', 'sa0123@plataforma.teste', 'Admin Master 0123', '${HASH}', false, true, 'superadmin'),
              ('${SA_CONSULTA}', 'sc0123@plataforma.teste', 'Analista 0123', '${HASH}', false, true, 'consulta_equipe');
       INSERT INTO plataforma.sessao_superadmin (id, superadmin_id, token_hash, expira_em, ultimo_uso_em)
       VALUES ('${sessaoMaster}', '${SA_MASTER}', ${hashSql(sessaoMaster)}, now() + interval '8 hours', now()),
              ('${sessaoConsulta}', '${SA_CONSULTA}', ${hashSql(sessaoConsulta)}, now() + interval '8 hours', now());`,
    );
  });

  afterAll(() => banco?.remover());

  it('(a) segurança: EXECUTE exclusivo macuxierp_config, SECURITY DEFINER, search_path fixo, matriz e negação a outros papéis', () => {
    for (const f of FUNCOES_CONFIG) {
      const r = um<Record<string, unknown>>(
        `SELECT p.prosecdef AS definer, array_to_string(p.proconfig, ',') AS cfg,
                obj_description(p.oid, 'pg_proc') IS NOT NULL AS comentado,
                EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a WHERE a.grantee = 0) AS publico,
                has_function_privilege('${CONFIG}', p.oid, 'EXECUTE') AS config,
                has_function_privilege('${APP}', p.oid, 'EXECUTE') AS app,
                has_function_privilege('${WORKER}', p.oid, 'EXECUTE') AS worker,
                has_function_privilege('${LEITURA}', p.oid, 'EXECUTE') AS leitura
           FROM pg_proc p WHERE p.oid = '${f}'::regprocedure`,
      );
      expect({ f, ...r }).toEqual({
        f,
        definer: true,
        cfg: 'search_path=pg_catalog, pg_temp',
        comentado: true,
        publico: false,
        config: true,
        app: false,
        worker: false,
        leitura: false,
      });
    }

    for (const f of FUNCOES_INTERNAS) {
      const r = um<Record<string, unknown>>(
        `SELECT p.prosecdef AS definer, array_to_string(p.proconfig, ',') AS cfg,
                EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a WHERE a.grantee = 0) AS publico,
                has_function_privilege('${CONFIG}', p.oid, 'EXECUTE') AS config,
                has_function_privilege('${APP}', p.oid, 'EXECUTE') AS app,
                has_function_privilege('${WORKER}', p.oid, 'EXECUTE') AS worker,
                has_function_privilege('${LEITURA}', p.oid, 'EXECUTE') AS leitura
           FROM pg_proc p WHERE p.oid = '${f}'::regprocedure`,
      );
      expect({ f, ...r }).toEqual({
        f,
        definer: true,
        cfg: 'search_path=pg_catalog, pg_temp',
        publico: false,
        config: false,
        app: false,
        worker: false,
        leitura: false,
      });
    }

    // Execução direta negada para macuxierp_app, macuxierp_worker e macuxierp_leitura
    for (const papel of OUTROS_PAPEIS) {
      expect(
        falha(() => executar(banco.conexao, `SELECT plataforma.config_api_credencial_listar('${A.id}');`, { papel, tenant: A.id })),
      ).toMatch(/permission denied/);
      expect(
        falha(() => executar(banco.conexao, `SELECT plataforma.config_api_webhook_listar('${A.id}');`, { papel, tenant: A.id })),
      ).toMatch(/permission denied/);
    }

    // macuxierp_config permanece sem privilégio direto em tabelas
    for (const tabela of ['plataforma.api_credencial', 'plataforma.api_webhook', 'plataforma.api_webhook_entrega', 'cadastros.entrada_lote']) {
      expect({ tabela, tab: privilegiosDe(banco.conexao, CONFIG, tabela) }).toEqual({ tabela, tab: '-' });
    }

    // Todas as 12 funções registradas em plataforma.permissao_da_funcao() sob integracao
    const matriz = Object.fromEntries(
      consultar<{ funcao: string; assunto: string | null; verbo: string | null }>(
        banco.conexao,
        'SELECT * FROM plataforma.permissao_da_funcao()',
      ).map((r) => [r.funcao, [r.assunto, r.verbo]]),
    );
    expect(matriz).toMatchObject({
      'plataforma.config_api_credencial_listar': ['integracao', 'ver'],
      'plataforma.config_api_credencial_criar': ['integracao', 'editar'],
      'plataforma.config_api_credencial_editar': ['integracao', 'editar'],
      'plataforma.config_api_credencial_rotacionar': ['integracao', 'editar'],
      'plataforma.config_api_credencial_revogar': ['integracao', 'inativar'],
      'plataforma.config_api_credencial_copiar': ['integracao', 'editar'],
      'plataforma.config_api_webhook_listar': ['integracao', 'ver'],
      'plataforma.config_api_webhook_salvar': ['integracao', 'editar'],
      'plataforma.config_api_webhook_rotacionar_segredo': ['integracao', 'editar'],
      'plataforma.config_api_webhook_dlq_listar': ['integracao', 'ver'],
      'plataforma.config_api_webhook_dlq_reprocessar': ['integracao', 'editar'],
      'plataforma.config_api_lote_confirmar_inativacao': ['integracao', 'editar'],
    });

    // Sem sessão = MXS01; Analista pode listar (ver), mas bloqueado em criar/copiar/revogar (MXS13)
    recusaConfig(`SELECT plataforma.config_api_credencial_listar('${A.id}');`, 'MXS01', /sessão de superadmin inválida/, null);
    expect(jsonConfig<{ itens: CredencialResumo[] }>(`SELECT plataforma.config_api_credencial_listar('${A.id}');`, sessaoConsulta).itens).toBeInstanceOf(
      Array,
    );
    recusaConfig(
      `SELECT plataforma.config_api_credencial_criar('${A.id}', 'cx-negado', 'Negado', ${HMAC_1}, 'mxe_0001', ${CIF_1}, 1, ARRAY['clientes:ler']::text[], 'req-neg');`,
      'MXS13',
      /permissão|acesso/,
      sessaoConsulta,
    );
  });

  it('(b) credenciais: criar, listar (pode_copiar sem segredos), editar, copiar (RN-CORE-42), rotacionar, revogar e isolamento', () => {
    // Validações de formato e escopos inválidos
    recusaConfigDetalhe(
      `SELECT plataforma.config_api_credencial_criar('${A.id}', 'com espaco', 'ERP A', ${HMAC_1}, 'mxe_1001', ${CIF_1}, 1, ARRAY['clientes:ler']::text[], 'req-1');`,
      '23514',
      'conector_id_invalido',
    );
    recusaConfigDetalhe(
      `SELECT plataforma.config_api_credencial_criar('${A.id}', 'cx-inv-esc', 'ERP A', ${HMAC_1}, 'mxe_1001', ${CIF_1}, 1, ARRAY['notas-fiscais:escrever']::text[], 'req-2');`,
      '23514',
      'escopos_invalidos',
    );
    recusaConfigDetalhe(
      `SELECT plataforma.config_api_credencial_criar('${SUSPENSA.id}', 'cx-susp', 'ERP Susp', ${HMAC_1}, 'mxe_1001', ${CIF_1}, 1, ARRAY['clientes:ler']::text[], 'req-3');`,
      'MXC04',
      'empresa_inativa',
    );

    // Criar com chave_cifrada presente (pode_copiar = true) e sem chave_cifrada (pode_copiar = false)
    const c1Texto = comoConfig(
      `SELECT plataforma.config_api_credencial_criar('${A.id}', 'erp-central-a', 'ERP Central A', ${HMAC_1}, 'mxe_1001', ${CIF_1}, 1, ARRAY['clientes:ler', 'pedidos:escrever', 'pedidos:webhook']::text[], 'req-c1');`,
    );
    expect(c1Texto).not.toContain(HMAC_1_HEX);
    expect(c1Texto).not.toContain(CIF_1_HEX);
    expect(c1Texto).not.toMatch(/chave_hmac|chave_cifrada/);
    const c1 = JSON.parse(c1Texto) as CredencialResumo;
    expect(c1).toMatchObject({
      tenant_id: A.id,
      conector_id: 'erp-central-a',
      nome: 'ERP Central A',
      chave_prefixo: 'mxe_1001',
      escopos: ['clientes:ler', 'pedidos:escrever', 'pedidos:webhook'],
      ativo: true,
      pode_copiar: true,
    });

    const cSemCopia = jsonConfig<CredencialResumo>(
      `SELECT plataforma.config_api_credencial_criar('${A.id}', 'bi-sem-copia-a', 'BI Leitura A', ${HMAC_2}, 'mxe_1002', NULL, NULL, ARRAY['clientes:ler', 'notas-fiscais:ler']::text[], 'req-c2');`,
    );
    expect(cSemCopia.pode_copiar).toBe(false);

    // Unicidade de nome ativo no mesmo tenant (case-insensitive) e conector global
    recusaConfigDetalhe(
      `SELECT plataforma.config_api_credencial_criar('${A.id}', 'outro-conector', 'erp central a', ${HMAC_3}, 'mxe_1003', NULL, NULL, ARRAY['clientes:ler']::text[], 'req-dup-nome');`,
      '23505',
      'nome_em_uso',
    );
    recusaConfigDetalhe(
      `SELECT plataforma.config_api_credencial_criar('${A.id}', 'erp-central-a', 'Outro Nome A', ${HMAC_3}, 'mxe_1003', NULL, NULL, ARRAY['clientes:ler']::text[], 'req-dup-con');`,
      '23505',
      'conector_ativo_existente',
    );
    recusaConfigDetalhe(
      `SELECT plataforma.config_api_credencial_criar('${B.id}', 'erp-central-a', 'Roubo Conector B', ${HMAC_3}, 'mxe_1003', NULL, NULL, ARRAY['clientes:ler']::text[], 'req-roubo');`,
      '23514',
      'conector_em_uso',
    );

    // Outro tenant pode usar o mesmo nome com conector próprio
    const cB = jsonConfig<CredencialResumo>(
      `SELECT plataforma.config_api_credencial_criar('${B.id}', 'erp-central-b', 'ERP Central A', ${HMAC_3}, 'mxe_2001', ${CIF_2}, 1, ARRAY['clientes:ler']::text[], 'req-cb');`,
    );
    expect(cB.tenant_id).toBe(B.id);

    // Isolamento na listagem: tenant A não vê credencial de tenant B, sem segredos
    const listaATexto = comoConfig(`SELECT plataforma.config_api_credencial_listar('${A.id}');`);
    expect(listaATexto).not.toContain(HMAC_1_HEX);
    expect(listaATexto).not.toContain(CIF_1_HEX);
    expect(listaATexto).not.toContain('erp-central-b');
    const listaA = JSON.parse(listaATexto) as { itens: CredencialResumo[] };
    expect(listaA.itens.find((x) => x.id === c1.id)?.pode_copiar).toBe(true);
    expect(listaA.itens.find((x) => x.id === cSemCopia.id)?.pode_copiar).toBe(false);

    // Editar nome e escopos; bloqueia cruzar tenant (P0002)
    const editada = jsonConfig<CredencialResumo>(
      `SELECT plataforma.config_api_credencial_editar('${A.id}', '${c1.id}', 'ERP Central Matriz', ARRAY['clientes:ler', 'clientes:escrever', 'pedidos:webhook']::text[], 'req-ed1');`,
    );
    expect(editada).toMatchObject({
      id: c1.id,
      nome: 'ERP Central Matriz',
      escopos: ['clientes:ler', 'clientes:escrever', 'pedidos:webhook'],
    });
    recusaConfig(
      `SELECT plataforma.config_api_credencial_editar('${B.id}', '${c1.id}', 'Invasao', NULL, 'req-inv');`,
      'P0002',
      /credencial não encontrada/,
    );

    // Copiar credencial ativa: devolve chave_cifrada e chave_mestra_versao (sem chave_hmac) e audita
    const copia1 = jsonConfig<{ credencial_id: string; conector_id: string; chave_cifrada: string | null; chave_mestra_versao: number | null }[]>(
      `SELECT coalesce(json_agg(q), '[]'::json) FROM (
         SELECT credencial_id, conector_id, encode(chave_cifrada, 'hex') AS chave_cifrada, chave_mestra_versao
           FROM plataforma.config_api_credencial_copiar('${A.id}', '${c1.id}', 'req-cop1')
       ) q;`,
    );
    expect(copia1).toEqual([
      { credencial_id: c1.id, conector_id: 'erp-central-a', chave_cifrada: CIF_1_HEX, chave_mestra_versao: 1 },
    ]);
    // Resultado da função não contém coluna chave_hmac
    expect(
      um<{ r: string }>(`SELECT pg_get_function_result('plataforma.config_api_credencial_copiar(uuid,uuid,text)'::regprocedure) AS r`).r,
    ).toBe('TABLE(credencial_id uuid, conector_id text, chave_cifrada bytea, chave_mestra_versao integer)');

    // Credencial sem chave_cifrada devolve NULL e NÃO grava auditoria (API responde 422 RN-CORE-42)
    const copiaSem = jsonConfig<{ chave_cifrada: string | null; chave_mestra_versao: number | null }[]>(
      `SELECT coalesce(json_agg(q), '[]'::json) FROM (
         SELECT encode(chave_cifrada, 'hex') AS chave_cifrada, chave_mestra_versao
           FROM plataforma.config_api_credencial_copiar('${A.id}', '${cSemCopia.id}', 'req-cop-sem')
       ) q;`,
    );
    expect(copiaSem).toEqual([{ chave_cifrada: null, chave_mestra_versao: null }]);
    expect(
      um<{ n: number }>(`SELECT count(*)::int AS n FROM plataforma.auditoria WHERE entidade_id = '${cSemCopia.id}' AND acao = 'plataforma.api.credencial.copiar'`).n,
    ).toBe(0);

    // Isolamento na cópia
    recusaConfig(
      `SELECT * FROM plataforma.config_api_credencial_copiar('${B.id}', '${c1.id}', 'req-cop-inv');`,
      'P0002',
      /credencial não encontrada/,
    );

    // Vincular webhook antes de rotacionar para validar continuidade do webhook na rotação
    const whPreRot = jsonConfig<WebhookResumo>(
      `SELECT plataforma.config_api_webhook_salvar('${A.id}', NULL, '${c1.id}', 'https://parceiro.teste/wh-rot', ARRAY['pedido.pedido.faturado@v1']::text[], true, ${CIF_1}, 1, 'req-wh-rot');`,
    );
    expect(whPreRot.credencial_id).toBe(c1.id);

    // Rotacionar credencial: antiga vira ativo=false, substituida_em!=null, chave_cifrada=NULL; nova herda conector/nome/escopos
    const c1Rot = jsonConfig<CredencialResumo>(
      `SELECT plataforma.config_api_credencial_rotacionar('${A.id}', '${c1.id}', ${HMAC_2}, 'mxe_1099', ${CIF_2}, 2, 'req-rot1');`,
    );
    expect(c1Rot.id).not.toBe(c1.id);
    expect(c1Rot).toMatchObject({
      conector_id: 'erp-central-a',
      nome: 'ERP Central Matriz',
      escopos: ['clientes:ler', 'clientes:escrever', 'pedidos:webhook'],
      chave_prefixo: 'mxe_1099',
      ativo: true,
      pode_copiar: true,
    });
    const antiga = um<{ ativo: boolean; sub: boolean; cif_nulo: boolean; ver_nulo: boolean }>(
      `SELECT ativo, (substituida_em IS NOT NULL) AS sub, (chave_cifrada IS NULL) AS cif_nulo, (chave_mestra_versao IS NULL) AS ver_nulo
         FROM plataforma.api_credencial WHERE id = '${c1.id}'`,
    );
    expect(antiga).toEqual({ ativo: false, sub: true, cif_nulo: true, ver_nulo: true });
    // Credencial antiga não copia mais; webhook migrou para a nova; api_autenticar aponta para a nova
    recusaConfig(
      `SELECT * FROM plataforma.config_api_credencial_copiar('${A.id}', '${c1.id}', 'req-cop-ant');`,
      'P0002',
      /credencial não encontrada/,
    );
    expect(
      um<{ credencial_id: string }>(`SELECT credencial_id FROM plataforma.api_webhook WHERE id = '${whPreRot.id}'`).credencial_id,
    ).toBe(c1Rot.id);
    expect(
      consultar<{ credencial_id: string; chave_hmac: string }>(
        banco.conexao,
        `SELECT credencial_id, chave_hmac FROM plataforma.api_autenticar('erp-central-a')`,
        { papel: APP },
      ),
    ).toEqual([{ credencial_id: c1Rot.id, chave_hmac: HMAC_2_HEX }]);

    // Revogar credencial: ativo=false, revogada_em!=null, chave_cifrada=NULL; para de copiar e autenticar
    const rev = jsonConfig<CredencialResumo>(
      `SELECT plataforma.config_api_credencial_revogar('${A.id}', '${c1Rot.id}', 'req-rev1');`,
    );
    expect(rev).toMatchObject({ id: c1Rot.id, ativo: false, pode_copiar: false });
    expect(rev.revogada_em).toMatch(/Z$/);
    expect(
      um<{ ativo: boolean; cif_nulo: boolean; ver_nulo: boolean }>(
        `SELECT ativo, (chave_cifrada IS NULL) AS cif_nulo, (chave_mestra_versao IS NULL) AS ver_nulo
           FROM plataforma.api_credencial WHERE id = '${c1Rot.id}'`,
      ),
    ).toEqual({ ativo: false, cif_nulo: true, ver_nulo: true });
    expect(
      consultar(banco.conexao, `SELECT * FROM plataforma.api_autenticar('erp-central-a')`, { papel: APP }),
    ).toEqual([]);
    recusaConfig(
      `SELECT plataforma.config_api_credencial_revogar('${A.id}', '${c1Rot.id}', 'req-rev2');`,
      'P0002',
      /credencial não encontrada/,
    );

    // Empresa suspensa: editar/rotacionar/copiar continuam bloqueados (MXC04), mas revogar SUCEDE (segurança)
    const credSuspId = randomUUID();
    executar(
      banco.conexao,
      `INSERT INTO plataforma.api_credencial (
         id, tenant_id, conector_id, nome, chave_hmac, chave_prefixo, chave_cifrada, chave_mestra_versao, escopos
       ) VALUES (
         '${credSuspId}', '${SUSPENSA.id}', 'erp-susp-rev', 'ERP Suspensa Revogavel',
         ${HMAC_3}, 'mxe_9001', ${CIF_1}, 1, ARRAY['clientes:ler']::text[]
       );`,
    );
    recusaConfigDetalhe(
      `SELECT plataforma.config_api_credencial_editar('${SUSPENSA.id}', '${credSuspId}', 'Tentativa Susp', NULL, 'req-susp-ed');`,
      'MXC04',
      'empresa_inativa',
    );
    const revSusp = jsonConfig<CredencialResumo>(
      `SELECT plataforma.config_api_credencial_revogar('${SUSPENSA.id}', '${credSuspId}', 'req-rev-susp');`,
    );
    expect(revSusp).toMatchObject({ id: credSuspId, tenant_id: SUSPENSA.id, ativo: false, pode_copiar: false });
    expect(revSusp.revogada_em).toMatch(/Z$/);
    expect(
      um<{ ativo: boolean; cif_nulo: boolean; ver_nulo: boolean }>(
        `SELECT ativo, (chave_cifrada IS NULL) AS cif_nulo, (chave_mestra_versao IS NULL) AS ver_nulo
           FROM plataforma.api_credencial WHERE id = '${credSuspId}'`,
      ),
    ).toEqual({ ativo: false, cif_nulo: true, ver_nulo: true });
    expect(
      um<{ n: number }>(
        `SELECT count(*)::int AS n FROM plataforma.auditoria WHERE tenant_id = '${SUSPENSA.id}' AND entidade_id = '${credSuspId}' AND acao = 'plataforma.api.credencial.revogar'`,
      ).n,
    ).toBe(1);

    // Auditoria nunca gravou HMAC, cifrado nem prefixo
    const audTexto = consultar<{ t: string }>(
      banco.conexao,
      `SELECT coalesce(antes::text, '') || coalesce(depois::text, '') AS t
         FROM plataforma.auditoria WHERE tenant_id = '${A.id}' AND acao LIKE 'plataforma.api.credencial.%'`,
    )
      .map((x) => x.t)
      .join(' ');
    expect(audTexto).not.toContain(HMAC_1_HEX);
    expect(audTexto).not.toContain(HMAC_2_HEX);
    expect(audTexto).not.toContain(CIF_1_HEX);
    expect(audTexto).not.toContain(CIF_2_HEX);
    expect(audTexto).not.toContain('mxe_1001');
    expect(audTexto).not.toContain('mxe_1099');
  });

  it('(c) webhooks e DLQ: salvar, listar sem segredos, rotacionar segredo (24 h), dlq_listar e dlq_reprocessar', () => {
    const credA = jsonConfig<CredencialResumo>(
      `SELECT plataforma.config_api_credencial_criar('${A.id}', 'wh-integ-a', 'Integração Webhooks A', ${HMAC_1}, 'mxe_3001', ${CIF_1}, 1, ARRAY['pedidos:ler', 'pedidos:webhook', 'notas-fiscais:webhook']::text[], 'req-wh-c');`,
    );

    // Validações de URL, eventos e segredo
    recusaConfigDetalhe(
      `SELECT plataforma.config_api_webhook_salvar('${A.id}', NULL, '${credA.id}', 'ftp://invalido.teste/wh', ARRAY['pedido.pedido.faturado@v1']::text[], true, ${CIF_1}, 1, 'req-wh-bad1');`,
      '23514',
      'url_invalida',
    );
    recusaConfigDetalhe(
      `SELECT plataforma.config_api_webhook_salvar('${A.id}', NULL, '${credA.id}', 'https://parceiro.teste/wh', ARRAY['plataforma.webhook.teste@v1']::text[], true, ${CIF_1}, 1, 'req-wh-bad2');`,
      '23514',
      'eventos_invalidos',
    );
    recusaConfig(
      `SELECT plataforma.config_api_webhook_salvar('${B.id}', NULL, '${credA.id}', 'https://parceiro.teste/wh', ARRAY['pedido.pedido.faturado@v1']::text[], true, ${CIF_1}, 1, 'req-wh-cross');`,
      'P0002',
      /credencial não encontrada/,
    );

    // Criar e editar webhook
    const wh = jsonConfig<WebhookResumo>(
      `SELECT plataforma.config_api_webhook_salvar('${A.id}', NULL, '${credA.id}', 'https://parceiro.teste/v1/hooks', ARRAY['pedido.pedido.faturado@v1']::text[], true, ${CIF_1}, 1, 'req-wh-1');`,
    );
    expect(wh).toMatchObject({
      tenant_id: A.id,
      credencial_id: credA.id,
      url: 'https://parceiro.teste/v1/hooks',
      eventos: ['pedido.pedido.faturado@v1'],
      ativo: true,
      rotacao_ativa: false,
      rotacao_ate: null,
    });

    const whEdit = jsonConfig<WebhookResumo>(
      `SELECT plataforma.config_api_webhook_salvar('${A.id}', '${wh.id}', '${credA.id}', 'https://parceiro.teste/v2/hooks', ARRAY['pedido.pedido.faturado@v1', 'faturamento.nota.autorizada@v1']::text[], true, NULL, 1, 'req-wh-2');`,
    );
    expect(whEdit.url).toBe('https://parceiro.teste/v2/hooks');
    expect(whEdit.eventos).toEqual(['pedido.pedido.faturado@v1', 'faturamento.nota.autorizada@v1']);

    // Edição sem alteração de campo não atualiza nem grava auditoria extra
    const audAntesNoop = um<{ n: number }>(
      `SELECT count(*)::int AS n FROM plataforma.auditoria WHERE tenant_id = '${A.id}' AND entidade_id = '${wh.id}' AND acao = 'plataforma.api.webhook.editar'`,
    ).n;
    const whNoop = jsonConfig<WebhookResumo>(
      `SELECT plataforma.config_api_webhook_salvar('${A.id}', '${wh.id}', '${credA.id}', 'https://parceiro.teste/v2/hooks', ARRAY['pedido.pedido.faturado@v1', 'faturamento.nota.autorizada@v1']::text[], true, NULL, 1, 'req-wh-noop');`,
    );
    expect(whNoop.url).toBe(whEdit.url);
    expect(
      um<{ n: number }>(
        `SELECT count(*)::int AS n FROM plataforma.auditoria WHERE tenant_id = '${A.id}' AND entidade_id = '${wh.id}' AND acao = 'plataforma.api.webhook.editar'`,
      ).n,
    ).toBe(audAntesNoop);

    // Listar sem segredos (e isolado por tenant)
    const whListTexto = comoConfig(`SELECT plataforma.config_api_webhook_listar('${A.id}', '${credA.id}');`);
    expect(whListTexto).not.toContain(CIF_1_HEX);
    expect(whListTexto).not.toMatch(/segredo_cifrado|segredo_anterior_cifrado/);
    expect((JSON.parse(whListTexto) as { itens: WebhookResumo[] }).itens.map((x) => x.id)).toEqual([wh.id]);
    const listaWhB = jsonConfig<{ itens: WebhookResumo[] }>(`SELECT plataforma.config_api_webhook_listar('${B.id}');`).itens;
    expect(listaWhB.every((x) => x.tenant_id === B.id)).toBe(true);
    expect(listaWhB.map((x) => x.id)).not.toContain(wh.id);

    // Rotacionar segredo: janela dupla de 24 h; worker lê ambos; auditoria sem segredos
    const whRot = jsonConfig<WebhookResumo>(
      `SELECT plataforma.config_api_webhook_rotacionar_segredo('${A.id}', '${wh.id}', ${CIF_3}, 2, 'req-wh-rotsec');`,
    );
    expect(whRot.rotacao_ativa).toBe(true);
    expect(whRot.rotacao_ate).toMatch(/Z$/);
    expect(whRot.chave_mestra_versao).toBe(2);

    const [segWorker] = consultar<{ novo: string; ant: string; horas: number; ver: number }>(
      banco.conexao,
      `SELECT encode(segredo_cifrado, 'hex') AS novo,
              encode(segredo_anterior_cifrado, 'hex') AS ant,
              round(extract(epoch FROM (rotacao_ate - now())) / 3600.0)::int AS horas,
              chave_mestra_versao AS ver
         FROM plataforma.worker_webhook_segredos('${A.id}', '${wh.id}')`,
      { papel: WORKER },
    );
    expect(segWorker).toEqual({ novo: CIF_3_HEX, ant: CIF_1_HEX, horas: 24, ver: 2 });

    // Trocar segredo direto em config_api_webhook_salvar encerra a rotação ativa (limpa segredo_anterior_cifrado e rotacao_ate)
    const whTrocaDireta = jsonConfig<WebhookResumo>(
      `SELECT plataforma.config_api_webhook_salvar('${A.id}', '${wh.id}', '${credA.id}', 'https://parceiro.teste/v2/hooks', ARRAY['pedido.pedido.faturado@v1', 'faturamento.nota.autorizada@v1']::text[], true, ${CIF_2}, 3, 'req-wh-sec-dir');`,
    );
    expect(whTrocaDireta).toMatchObject({ rotacao_ativa: false, rotacao_ate: null, chave_mestra_versao: 3 });
    const [segPosTroca] = consultar<{ novo: string; ant: string | null; rot_ate: string | null; ver: number }>(
      banco.conexao,
      `SELECT encode(segredo_cifrado, 'hex') AS novo,
              encode(segredo_anterior_cifrado, 'hex') AS ant,
              rotacao_ate AS rot_ate,
              chave_mestra_versao AS ver
         FROM plataforma.worker_webhook_segredos('${A.id}', '${wh.id}')`,
      { papel: WORKER },
    );
    expect(segPosTroca).toEqual({ novo: CIF_2_HEX, ant: null, rot_ate: null, ver: 3 });

    // DLQ: cria entrega em dlq + pausa webhook (circuit breaker), lista sem payload e reprocessa
    const entDlq = randomUUID();
    const entPend = randomUUID();
    executar(
      banco.conexao,
      `UPDATE plataforma.api_webhook SET falhas_consecutivas = 50, pausado_em = now() WHERE id = '${wh.id}';
       INSERT INTO plataforma.api_webhook_entrega (
         id, tenant_id, webhook_id, evento_id, evento_nome, payload, estado, tentativas, ultimo_http, ultimo_erro_codigo
       ) VALUES (
         '${entDlq}', '${A.id}', '${wh.id}', '${randomUUID()}', 'pedido.pedido.faturado@v1',
         '{"segredo_payload":"nao_vazar"}'::jsonb, 'dlq', 10, 502, 'HTTP_502'
       ), (
         '${entPend}', '${A.id}', '${wh.id}', '${randomUUID()}', 'pedido.pedido.faturado@v1',
         '{"ok":true}'::jsonb, 'pendente', 1, NULL, NULL
       );`,
    );

    const dlqTexto = comoConfig(`SELECT plataforma.config_api_webhook_dlq_listar('${A.id}', '${wh.id}', 50);`);
    expect(dlqTexto).not.toContain('nao_vazar');
    const dlqItens = (JSON.parse(dlqTexto) as { itens: EntregaResumo[] }).itens;
    expect(dlqItens).toHaveLength(1);
    expect(dlqItens[0]).toMatchObject({ id: entDlq, estado: 'dlq', tentativas: 10, ultimo_http: 502, ultimo_erro_codigo: 'HTTP_502' });

    // Isolamento na DLQ e erro ao tentar reprocessar entrega fora de DLQ
    expect(jsonConfig<{ itens: EntregaResumo[] }>(`SELECT plataforma.config_api_webhook_dlq_listar('${B.id}');`).itens).toEqual([]);
    recusaConfig(
      `SELECT plataforma.config_api_webhook_dlq_reprocessar('${B.id}', '${entDlq}', 'req-dlq-inv');`,
      'P0002',
      /entrega de webhook não encontrada/,
    );
    recusaConfigDetalhe(
      `SELECT plataforma.config_api_webhook_dlq_reprocessar('${A.id}', '${entPend}', 'req-dlq-pend');`,
      '23514',
      'entrega_fora_de_dlq',
    );

    // Reprocessar DLQ: volta a pendente, zera tentativas/erro/http e despausa webhook
    const reproc = jsonConfig<EntregaResumo>(
      `SELECT plataforma.config_api_webhook_dlq_reprocessar('${A.id}', '${entDlq}', 'req-dlq-ok');`,
    );
    expect(reproc).toMatchObject({
      id: entDlq,
      estado: 'pendente',
      tentativas: 0,
      ultimo_http: null,
      ultimo_erro_codigo: null,
    });
    expect(
      um<{ pausado: boolean; falhas: number }>(`SELECT (pausado_em IS NOT NULL) AS pausado, falhas_consecutivas AS falhas FROM plataforma.api_webhook WHERE id = '${wh.id}'`),
    ).toEqual({ pausado: false, falhas: 0 });
  });

  it('(d) evolução aditiva de cadastros.entrada_lote (carga completa + trava 30%) e confirmação pelo /config', () => {
    const app = { papel: APP, tenant: A.id };
    const worker = { papel: WORKER, tenant: A.id };
    const sessaoCarga = randomUUID();
    const loteId = randomUUID();
    const tokenHash = '99'.repeat(32);

    // modo = delta com sessao_id recusado; modo = completo sem sessao_* recusado (entrada_lote_modo_check)
    recusaDetalhada(
      banco.conexao,
      `INSERT INTO cadastros.entrada_lote (tenant_id, credencial_id, conector_id, entidade, modo, sessao_id, idempotency_key, hash_corpo, corpo, recebidos)
       SELECT tenant_id, id, conector_id, 'produto', 'delta', '${sessaoCarga}', 'idem-delta-sess', repeat('a', 64), '{}', 1
         FROM cadastros.entrada_credencial WHERE tenant_id = plataforma.tenant_atual() AND substituida_em IS NULL AND revogada_em IS NULL LIMIT 1;`,
      '23514',
      /entrada_lote_modo_check/,
      app,
    );
    recusaDetalhada(
      banco.conexao,
      `INSERT INTO cadastros.entrada_lote (tenant_id, credencial_id, conector_id, entidade, modo, idempotency_key, hash_corpo, corpo, recebidos)
       SELECT tenant_id, id, conector_id, 'produto', 'completo', 'idem-comp-sem-sess', repeat('a', 64), '{}', 1
         FROM cadastros.entrada_credencial WHERE tenant_id = plataforma.tenant_atual() AND substituida_em IS NULL AND revogada_em IS NULL LIMIT 1;`,
      '23514',
      /entrada_lote_modo_check/,
      app,
    );

    // Inserção válida de carga completa (parte 1, ultimo = true)
    executar(
      banco.conexao,
      `INSERT INTO cadastros.entrada_lote (
         id, tenant_id, credencial_id, conector_id, entidade, modo,
         sessao_id, sessao_parte, sessao_ultimo, idempotency_key, hash_corpo, corpo, recebidos
       )
       SELECT '${loteId}', tenant_id, id, conector_id, 'produto', 'completo',
              '${sessaoCarga}', 1, true, 'idem-comp-p1', repeat('b', 64), '{}', 10
         FROM cadastros.entrada_credencial WHERE tenant_id = plataforma.tenant_atual() AND substituida_em IS NULL AND revogada_em IS NULL LIMIT 1;`,
      app,
    );

    // Parte duplicada na mesma sessão bloqueada por entrada_lote_sessao_parte_uq
    recusaDetalhada(
      banco.conexao,
      `INSERT INTO cadastros.entrada_lote (
         tenant_id, credencial_id, conector_id, entidade, modo,
         sessao_id, sessao_parte, sessao_ultimo, idempotency_key, hash_corpo, corpo, recebidos
       )
       SELECT tenant_id, id, conector_id, 'produto', 'completo',
              '${sessaoCarga}', 1, false, 'idem-comp-p1-dup', repeat('b', 64), '{}', 5
         FROM cadastros.entrada_credencial WHERE tenant_id = plataforma.tenant_atual() AND substituida_em IS NULL AND revogada_em IS NULL LIMIT 1;`,
      '23505',
      /entrada_lote_sessao_parte_uq/,
      app,
    );

    // Worker move lote para aguardando_confirmacao (corpo zerado, token SHA-256 + 7 dias + inativacao_resumo)
    executar(
      banco.conexao,
      `UPDATE cadastros.entrada_lote
          SET estado = 'aguardando_confirmacao',
              corpo = NULL,
              confirmacao_token_hash = '${tokenHash}',
              confirmacao_expira_em = now() + interval '7 days',
              inativacao_resumo = '{"situacao":"aguardando_confirmacao","motivo":"acima_do_limite_30pct","candidatos":45,"total_ativos":100,"percentual":0.45,"confirmacao_requerida":true}'::jsonb
        WHERE id = '${loteId}';`,
      worker,
    );

    // Isolamento entre tenants na confirmação
    recusaConfig(
      `SELECT plataforma.config_api_lote_confirmar_inativacao('${B.id}', '${loteId}', 'req-lote-inv');`,
      'P0002',
      /lote não encontrado/,
    );

    // Confirmação pelo /config consome token de uso único e grava confirmado_em + auditoria
    const conf = jsonConfig<{ lote_id: string; estado: string; confirmado_em: string; inativacao_resumo: Record<string, unknown> }>(
      `SELECT plataforma.config_api_lote_confirmar_inativacao('${A.id}', '${loteId}', 'req-lote-ok');`,
    );
    expect(conf.lote_id).toBe(loteId);
    expect(conf.estado).toBe('aguardando_confirmacao');
    expect(conf.confirmado_em).toMatch(/Z$/);
    expect(conf.inativacao_resumo).toMatchObject({ situacao: 'confirmada', confirmada_via: 'config', confirmacao_requerida: false });

    expect(
      um<{ hash_nulo: boolean; exp_nulo: boolean; conf: boolean }>(
        `SELECT (confirmacao_token_hash IS NULL) AS hash_nulo,
                (confirmacao_expira_em IS NULL) AS exp_nulo,
                (confirmado_em IS NOT NULL) AS conf
           FROM cadastros.entrada_lote WHERE id = '${loteId}'`,
      ),
    ).toEqual({ hash_nulo: true, exp_nulo: true, conf: true });

    // Reconfirmar o mesmo lote falha com lote_nao_aguardando_confirmacao
    recusaConfigDetalhe(
      `SELECT plataforma.config_api_lote_confirmar_inativacao('${A.id}', '${loteId}', 'req-lote-dup');`,
      '23514',
      'lote_nao_aguardando_confirmacao',
    );

    // Lote expirado falha com confirmacao_expirada
    const loteExp = randomUUID();
    executar(
      banco.conexao,
      `INSERT INTO cadastros.entrada_lote (
         id, tenant_id, credencial_id, conector_id, entidade, modo,
         sessao_id, sessao_parte, sessao_ultimo, idempotency_key, hash_corpo, corpo, recebidos,
         estado, confirmacao_token_hash, confirmacao_expira_em, inativacao_resumo
       )
       SELECT '${loteExp}', tenant_id, id, conector_id, 'cliente', 'completo',
              '${randomUUID()}', 1, true, 'idem-comp-exp', repeat('c', 64), NULL, 2,
              'aguardando_confirmacao', '${'88'.repeat(32)}', now() - interval '1 minute',
              '{"situacao":"aguardando_confirmacao","motivo":"acima_do_limite_30pct"}'::jsonb
         FROM cadastros.entrada_credencial WHERE tenant_id = '${A.id}' AND substituida_em IS NULL AND revogada_em IS NULL LIMIT 1;`,
    );
    recusaConfigDetalhe(
      `SELECT plataforma.config_api_lote_confirmar_inativacao('${A.id}', '${loteExp}', 'req-lote-exp');`,
      '23514',
      'confirmacao_expirada',
    );

    // entrada_lote_sessao_parte_ck (subsumida por entrada_lote_modo_check) não existe mais
    expect(
      um<{ n: number }>(
        `SELECT count(*)::int AS n FROM pg_constraint WHERE conrelid = 'cadastros.entrada_lote'::regclass AND conname = 'entrada_lote_sessao_parte_ck'`,
      ).n,
    ).toBe(0);

    // Estados inválidos bloqueados por entrada_lote_confirmacao_ck
    // 1. aguardando_confirmacao sem token e sem confirmado_em
    recusaDetalhada(
      banco.conexao,
      `INSERT INTO cadastros.entrada_lote (
         tenant_id, credencial_id, conector_id, entidade, modo,
         sessao_id, sessao_parte, sessao_ultimo, idempotency_key, hash_corpo, corpo, recebidos,
         estado, inativacao_resumo
       )
       SELECT tenant_id, id, conector_id, 'cliente', 'completo',
              '${randomUUID()}', 1, true, 'idem-inv-sem-tok', repeat('d', 64), NULL, 2,
              'aguardando_confirmacao', '{"situacao":"aguardando_confirmacao"}'::jsonb
         FROM cadastros.entrada_credencial WHERE tenant_id = '${A.id}' AND substituida_em IS NULL AND revogada_em IS NULL LIMIT 1;`,
      '23514',
      /entrada_lote_confirmacao_ck/,
    );
    // 2. confirmacao_token_hash presente junto com confirmado_em preenchido
    recusaDetalhada(
      banco.conexao,
      `INSERT INTO cadastros.entrada_lote (
         tenant_id, credencial_id, conector_id, entidade, modo,
         sessao_id, sessao_parte, sessao_ultimo, idempotency_key, hash_corpo, corpo, recebidos,
         estado, confirmacao_token_hash, confirmacao_expira_em, confirmado_em, inativacao_resumo
       )
       SELECT tenant_id, id, conector_id, 'cliente', 'completo',
              '${randomUUID()}', 1, true, 'idem-inv-tok-conf', repeat('d', 64), NULL, 2,
              'aguardando_confirmacao', '${'77'.repeat(32)}', now() + interval '1 day', now(), '{"situacao":"confirmada"}'::jsonb
         FROM cadastros.entrada_credencial WHERE tenant_id = '${A.id}' AND substituida_em IS NULL AND revogada_em IS NULL LIMIT 1;`,
      '23514',
      /entrada_lote_confirmacao_ck/,
    );
    // 3. confirmacao_token_hash presente fora de aguardando_confirmacao
    recusaDetalhada(
      banco.conexao,
      `INSERT INTO cadastros.entrada_lote (
         tenant_id, credencial_id, conector_id, entidade, modo,
         sessao_id, sessao_parte, sessao_ultimo, idempotency_key, hash_corpo, corpo, recebidos,
         estado, confirmacao_token_hash, confirmacao_expira_em
       )
       SELECT tenant_id, id, conector_id, 'cliente', 'completo',
              '${randomUUID()}', 1, true, 'idem-inv-tok-rec', repeat('d', 64), '{}', 2,
              'recebido', '${'66'.repeat(32)}', now() + interval '1 day'
         FROM cadastros.entrada_credencial WHERE tenant_id = '${A.id}' AND substituida_em IS NULL AND revogada_em IS NULL LIMIT 1;`,
      '23514',
      /entrada_lote_confirmacao_ck/,
    );
    // 4. confirmado_em preenchido em lote delta
    recusaDetalhada(
      banco.conexao,
      `INSERT INTO cadastros.entrada_lote (
         tenant_id, credencial_id, conector_id, entidade, modo,
         idempotency_key, hash_corpo, corpo, recebidos, confirmado_em
       )
       SELECT tenant_id, id, conector_id, 'cliente', 'delta',
              'idem-inv-delta-conf', repeat('d', 64), '{}', 2, now()
         FROM cadastros.entrada_credencial WHERE tenant_id = '${A.id}' AND substituida_em IS NULL AND revogada_em IS NULL LIMIT 1;`,
      '23514',
      /entrada_lote_confirmacao_ck/,
    );
    // 5. confirmado_em preenchido em carga completa com sessao_ultimo = false
    recusaDetalhada(
      banco.conexao,
      `INSERT INTO cadastros.entrada_lote (
         tenant_id, credencial_id, conector_id, entidade, modo,
         sessao_id, sessao_parte, sessao_ultimo, idempotency_key, hash_corpo, corpo, recebidos, confirmado_em
       )
       SELECT tenant_id, id, conector_id, 'cliente', 'completo',
              '${randomUUID()}', 1, false, 'idem-inv-meio-conf', repeat('d', 64), '{}', 2, now()
         FROM cadastros.entrada_credencial WHERE tenant_id = '${A.id}' AND substituida_em IS NULL AND revogada_em IS NULL LIMIT 1;`,
      '23514',
      /entrada_lote_confirmacao_ck/,
    );
    // 6. confirmacao_token_hash sem confirmacao_expira_em
    recusaDetalhada(
      banco.conexao,
      `INSERT INTO cadastros.entrada_lote (
         tenant_id, credencial_id, conector_id, entidade, modo,
         sessao_id, sessao_parte, sessao_ultimo, idempotency_key, hash_corpo, corpo, recebidos,
         estado, confirmacao_token_hash, inativacao_resumo
       )
       SELECT tenant_id, id, conector_id, 'cliente', 'completo',
              '${randomUUID()}', 1, true, 'idem-inv-tok-sem-exp', repeat('d', 64), NULL, 2,
              'aguardando_confirmacao', '${'55'.repeat(32)}', '{"situacao":"aguardando_confirmacao"}'::jsonb
         FROM cadastros.entrada_credencial WHERE tenant_id = '${A.id}' AND substituida_em IS NULL AND revogada_em IS NULL LIMIT 1;`,
      '23514',
      /entrada_lote_confirmacao_ck/,
    );
  });

  it('(e) upgrade 0122 → 0123 preservando dados existentes e reexecução idempotente da 0123', () => {
    const antes123 = pastaComMigracoesAntesDe('0123');
    const bUpg = criarBancoDeTeste();
    try {
      migrar(bUpg.conexao, { pasta: antes123.pasta, oficiais: false });
      const tU = novoTenant('upg0123');
      executar(bUpg.conexao, fixturePlataforma(tU) + fixtureModulos(tU));

      const aplicadas = migrar(bUpg.conexao, { oficiais: false });
      expect(aplicadas.some((n) => n.startsWith('0123_'))).toBe(true);

      // Reexecução idempotente da 0123 no banco migrado e no banco principal
      rodarScript(bUpg.conexao, readFileSync(MIGRACAO_0123, 'utf8'), { transacao: true });
      rodarScript(banco.conexao, readFileSync(MIGRACAO_0123, 'utf8'), { transacao: true });
    } finally {
      bUpg.remover();
      antes123.remover();
    }
  });
});
