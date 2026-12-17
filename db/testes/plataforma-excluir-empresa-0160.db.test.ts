/**
 * Migração 0160 — Exclusão permanente de empresa de teste/homologação pelo portal da Plataforma (paridade FDV ADR 0052
 * + trava fiscal Regra 7): `plataforma.empresa_excluir_previa(uuid)` e `plataforma.empresa_excluir(uuid, text, text)`.
 * Cobre prévia, exclusão completa de empresa populada em homologação (sem tocar outro tenant nem desligar triggers),
 * os 5 gatilhos da trava fiscal de produção (nota, série, inutilização, título real/produção e ambiente fiscal),
 * trava de empresa do sistema (`macuxifdv` e tenant de referência), confirmação pelo código, permissão por perfil,
 * privilégios exclusivos `macuxierp_config`, `SECURITY DEFINER` com `search_path` fixo e reexecução idempotente.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrar } from '../src/migrar.ts';
import {
  type BancoDeTeste,
  consultar,
  criarBancoDeTeste,
  executar,
  linhas,
  PG_DISPONIVEL,
  permitirSetRole,
  recusaCompleta,
  rodarComo,
  rodarScript,
  sessaoSql,
} from './apoio.ts';
import {
  fixtureFaturamento,
  fixtureIntegracao,
  fixtureModulos,
  fixturePedido,
  fixturePlataforma,
  hashSql,
  novoTenant,
} from './fixture.ts';

const MIGRACAO = fileURLToPath(
  new URL('../migrations/0160_plataforma_excluir_empresa_homologacao.sql', import.meta.url),
);
const CONFIG = 'macuxierp_config';
const REFERENCIA = '00000000-0000-0000-0000-000000000000';
const HASH = '$argon2id$v=19$m=65536,t=3,p=4$c2FsdDAxNjBmaWN0$aGFzaDAxNjBmaWN0aWNpbw';

const MASTER = '5a000000-0000-4000-8000-000000001601';
const ANALISTA = '5a000000-0000-4000-8000-000000001602';

const HOMOLOG = novoTenant('homolog0160');
const INTACTA = novoTenant('intacta0160');
const PROD_NOTA = novoTenant('prodnota0160');
const PROD_SERIE = novoTenant('prodserie0160');
const PROD_INUT = novoTenant('prodinut0160');
const PROD_TITULO = novoTenant('prodtitulo0160');
const PROD_AMB = novoTenant('prodamb0160');
const PROD_CONT = novoTenant('prodcont0160');
const SISTEMA_MACUXI = novoTenant('macuxifdv');

interface Previa {
  empresa_id: string;
  codigo: string;
  pode_excluir: boolean;
  motivo_bloqueio: 'producao_fiscal' | 'empresa_sistema' | null;
  notas_producao: number;
  notas_homologacao: number;
  pedidos: number;
  usuarios: number;
}

interface ResultadoExclusao {
  empresa_id: string;
  codigo: string;
  excluida: boolean;
  apagados: Array<{ tabela: string; quantidade: number }>;
}

describe.skipIf(!PG_DISPONIVEL)(
  'banco macuxierp — exclusão de empresa de homologação com trava fiscal (0160)',
  () => {
    let banco: BancoDeTeste;
    let sMaster: string;
    let sAnalista: string;

    const um = <T>(sql: string): T => consultar<T>(banco.conexao, sql)[0] as T;

    const novaSessao = (sa: string): string => {
      const s = randomUUID();
      executar(
        banco.conexao,
        `INSERT INTO plataforma.sessao_superadmin (id, superadmin_id, token_hash, expira_em, ultimo_uso_em)
         VALUES ('${s}', '${sa}', ${hashSql(s)}, now() + interval '8 hours', now());`,
      );
      return s;
    };

    const chamarPrevia = (sessao: string, tenantId: string): Previa =>
      JSON.parse(
        linhas(
          rodarComo(
            banco.conexao,
            `${sessaoSql(sessao)}SELECT plataforma.empresa_excluir_previa('${tenantId}');`,
            { papel: CONFIG },
          ),
        )[0] ?? 'null',
      ) as Previa;

    const chamarExcluir = (
      sessao: string,
      tenantId: string,
      codigo: string,
      reqId = 'req-0160',
    ): ResultadoExclusao =>
      JSON.parse(
        linhas(
          rodarComo(
            banco.conexao,
            `${sessaoSql(sessao)}SELECT plataforma.empresa_excluir('${tenantId}', '${codigo}', '${reqId}');`,
            { papel: CONFIG },
          ),
        )[0] ?? 'null',
      ) as ResultadoExclusao;

    const totalLinhasDoTenant = (tenantId: string): number => {
      const esquemas = ['plataforma', 'core', 'cadastros', 'pedido', 'faturamento', 'fiscal', 'integracao_fdv'];
      const tabs = consultar<{ tab: string }>(
        banco.conexao,
        `SELECT DISTINCT (n.nspname || '.' || c.relname) AS tab
           FROM pg_class c
           JOIN pg_namespace n ON n.oid = c.relnamespace
           JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'tenant_id' AND a.attnum > 0 AND NOT a.attisdropped
          WHERE c.relkind IN ('r', 'p') AND NOT c.relispartition
            AND n.nspname IN (${esquemas.map((e) => `'${e}'`).join(', ')})
          ORDER BY 1`,
      );
      if (tabs.length === 0) return 0;
      const sql = `SELECT coalesce(sum(n), 0)::int AS total FROM (${tabs
        .map((t) => `SELECT count(*) AS n FROM ${t.tab} WHERE tenant_id = '${tenantId}'`)
        .join(' UNION ALL ')}) x`;
      return um<{ total: number }>(sql).total;
    };

    beforeAll(() => {
      banco = criarBancoDeTeste();
      migrar(banco.conexao, { oficiais: false });
      permitirSetRole(banco.conexao);

      executar(
        banco.conexao,
        `INSERT INTO plataforma.superadmin (id, email, nome, senha_hash, deve_trocar_senha, perfil, ativo)
         VALUES ('${MASTER}', 'master-0160@plataforma.teste', 'Master 0160', '${HASH}', false, 'superadmin', true),
                ('${ANALISTA}', 'analista-0160@plataforma.teste', 'Analista 0160', '${HASH}', false, 'consulta_equipe', true);`,
      );
      sMaster = novaSessao(MASTER);
      sAnalista = novaSessao(ANALISTA);

      // Empresa completa de homologação (com todos os módulos + faturamento de homologação) + empresa intacta
      for (const t of [HOMOLOG, INTACTA]) {
        executar(
          banco.conexao,
          fixturePlataforma(t) +
            fixtureModulos(t) +
            fixturePedido(t) +
            fixtureFaturamento(t) +
            fixtureIntegracao(t),
        );
      }

      // Aponta ultima_empresa_id do master para HOMOLOG para comprovar desvinculação antes do DELETE em tenant
      executar(
        banco.conexao,
        `UPDATE plataforma.superadmin SET ultima_empresa_id = '${HOMOLOG.id}' WHERE id = '${MASTER}';`,
      );

      // Empresas para cada gatilho individual da trava fiscal de produção (Regra 7)
      for (const t of [PROD_NOTA, PROD_SERIE, PROD_INUT, PROD_TITULO, PROD_AMB, PROD_CONT]) {
        executar(banco.conexao, fixturePlataforma(t) + fixtureModulos(t));
      }

      // 1. Nota em produção (usa ambiente_fiscal aprovado + nota em produção; depois testa sem ambiente_fiscal também)
      executar(
        banco.conexao,
        `SELECT set_config('app.tenant_id', '${PROD_NOTA.id}', true);
         UPDATE core.ambiente_fiscal
            SET ambiente = 'producao', recado_aprovacao = 'R-20261121-120000-alexandre', alterado_por = '${PROD_NOTA.usuario}'
          WHERE tenant_id = '${PROD_NOTA.id}' AND filial_id = '${PROD_NOTA.filial}';
         INSERT INTO faturamento.nota (id, tenant_id, filial_id, serie, numero, idempotencia_chave, cliente_id,
           natureza_operacao, produtos_centavos, total_nota_centavos)
         VALUES ('${PROD_NOTA.nota}', '${PROD_NOTA.id}', '${PROD_NOTA.filial}', 1,
           faturamento.reservar_numero('${PROD_NOTA.filial}', 'producao', 1::smallint, 1),
           'prod-nota-0160', '${PROD_NOTA.cliente}', 'Venda de mercadoria', 1990, 1990);`,
      );

      // 2. Série em produção (promove para criar a série e depois volta ambiente_fiscal para homologacao para isolar o gatilho)
      executar(
        banco.conexao,
        `SELECT set_config('app.tenant_id', '${PROD_SERIE.id}', true);
         UPDATE core.ambiente_fiscal
            SET ambiente = 'producao', recado_aprovacao = 'R-20261121-120003-alexandre', alterado_por = '${PROD_SERIE.usuario}'
          WHERE tenant_id = '${PROD_SERIE.id}' AND filial_id = '${PROD_SERIE.filial}';
         INSERT INTO faturamento.serie_numeracao (tenant_id, filial_id, ambiente, serie, numero_inicial, proximo)
         VALUES ('${PROD_SERIE.id}', '${PROD_SERIE.filial}', 'producao', 1, 1, 1);
         UPDATE core.ambiente_fiscal
            SET ambiente = 'homologacao', recado_aprovacao = NULL
          WHERE tenant_id = '${PROD_SERIE.id}' AND filial_id = '${PROD_SERIE.filial}';`,
      );

      // 3. Inutilização em produção (com ambiente_fiscal revertido para homologacao após criação)
      executar(
        banco.conexao,
        `SELECT set_config('app.tenant_id', '${PROD_INUT.id}', true);
         UPDATE core.ambiente_fiscal
            SET ambiente = 'producao', recado_aprovacao = 'R-20261121-120001-alexandre', alterado_por = '${PROD_INUT.usuario}'
          WHERE tenant_id = '${PROD_INUT.id}' AND filial_id = '${PROD_INUT.filial}';
         INSERT INTO faturamento.serie_numeracao (tenant_id, filial_id, ambiente, serie, numero_inicial, proximo)
         VALUES ('${PROD_INUT.id}', '${PROD_INUT.filial}', 'producao', 1, 1, 1);
         INSERT INTO faturamento.inutilizacao (tenant_id, filial_id, ambiente, serie, ano, numero_inicial, numero_final, justificativa)
         VALUES ('${PROD_INUT.id}', '${PROD_INUT.filial}', 'producao', 1, 2026, 1, 1, 'Falha na numeração em produção');
         UPDATE core.ambiente_fiscal
            SET ambiente = 'homologacao', recado_aprovacao = NULL
          WHERE tenant_id = '${PROD_INUT.id}' AND filial_id = '${PROD_INUT.filial}';`,
      );

      // 4. Título real (conta_como_real = true em homologação, para isolar o gatilho de título real)
      executar(
        banco.conexao,
        fixtureFaturamento(PROD_TITULO) +
          `INSERT INTO faturamento.configuracao_filial (tenant_id, filial_id, faturamento_real_nfe_simulada, alterado_por)
           VALUES ('${PROD_TITULO.id}', '${PROD_TITULO.filial}', true, '${PROD_TITULO.usuario}');
           INSERT INTO faturamento.titulo (tenant_id, nota_id, parcela, total_parcelas, vencimento, valor_centavos, conta_como_real)
           VALUES ('${PROD_TITULO.id}', '${PROD_TITULO.nota}', 2, 2, '2026-12-31', 1000, true);`,
      );

      // 5. Ambiente fiscal em produção (filial promovida para produção, sem nenhuma nota/série ainda)
      executar(
        banco.conexao,
        `UPDATE core.ambiente_fiscal
            SET ambiente = 'producao', recado_aprovacao = 'R-20261121-120002-alexandre', alterado_por = '${PROD_AMB.usuario}'
          WHERE tenant_id = '${PROD_AMB.id}' AND filial_id = '${PROD_AMB.filial}';`,
      );

      // 6. Contingência em produção (com ambiente_fiscal revertido para homologacao para isolar o gatilho)
      executar(
        banco.conexao,
        `SELECT set_config('app.tenant_id', '${PROD_CONT.id}', true);
         UPDATE core.ambiente_fiscal
            SET ambiente = 'producao', recado_aprovacao = 'R-20261121-120004-alexandre', alterado_por = '${PROD_CONT.usuario}'
          WHERE tenant_id = '${PROD_CONT.id}' AND filial_id = '${PROD_CONT.filial}';
         INSERT INTO faturamento.contingencia (tenant_id, filial_id, ambiente, modalidade, motivo, inicio_em, fim_em, ligada_por, desligada_por)
         VALUES ('${PROD_CONT.id}', '${PROD_CONT.filial}', 'producao', 'svc_an', 'SEFAZ-AM instável em produção',
                 '2026-11-01T10:00:00Z', '2026-11-01T11:00:00Z', '${PROD_CONT.usuario}', '${PROD_CONT.usuario}');
         UPDATE core.ambiente_fiscal
            SET ambiente = 'homologacao', recado_aprovacao = NULL
          WHERE tenant_id = '${PROD_CONT.id}' AND filial_id = '${PROD_CONT.filial}';`,
      );

      // Empresa de sistema com slug macuxifdv (se ainda não existir)
      executar(
        banco.conexao,
        `INSERT INTO plataforma.tenant (id, tenant_id, slug, nome)
         VALUES ('${SISTEMA_MACUXI.id}', '${SISTEMA_MACUXI.id}', 'macuxifdv', 'Equipe Macuxi')
         ON CONFLICT (slug) DO NOTHING;`,
      );
    });

    afterAll(() => {
      banco?.remover();
    });

    it('prévia libera empresa de homologação populada e traz contagens reais', () => {
      const prev = chamarPrevia(sMaster, HOMOLOG.id);
      expect(prev).toEqual({
        empresa_id: HOMOLOG.id,
        codigo: 'HOMOLOG0160',
        pode_excluir: true,
        motivo_bloqueio: null,
        notas_producao: 0,
        notas_homologacao: 1,
        pedidos: 2,
        usuarios: 1,
      });
    });

    it('trava fiscal (Regra 7) bloqueia prévia e exclusão nos 6 gatilhos de produção sem apagar nada', () => {
      const casos = [
        { nome: 'nota em produção', tenant: PROD_NOTA, notasProd: 1 },
        { nome: 'série em produção', tenant: PROD_SERIE, notasProd: 0 },
        { nome: 'inutilização em produção', tenant: PROD_INUT, notasProd: 0 },
        { nome: 'título conta_como_real', tenant: PROD_TITULO, notasProd: 0 },
        { nome: 'ambiente fiscal em produção', tenant: PROD_AMB, notasProd: 0 },
        { nome: 'contingência em produção', tenant: PROD_CONT, notasProd: 0 },
      ];

      for (const caso of casos) {
        const prev = chamarPrevia(sMaster, caso.tenant.id);
        expect(prev.pode_excluir, caso.nome).toBe(false);
        expect(prev.motivo_bloqueio, caso.nome).toBe('producao_fiscal');
        expect(prev.notas_producao, caso.nome).toBe(caso.notasProd);

        const antes = totalLinhasDoTenant(caso.tenant.id);
        recusaCompleta(
          banco.conexao,
          `${sessaoSql(sMaster)}SELECT plataforma.empresa_excluir('${caso.tenant.id}', '${caso.tenant.slug.toUpperCase()}', 'req-trava');`,
          { codigo: '22023', detalhe: undefined, dica: 'EMPRESA_COM_PRODUCAO_FISCAL', mensagem: /produção/i },
          { papel: CONFIG },
        );
        expect(totalLinhasDoTenant(caso.tenant.id), caso.nome).toBe(antes);
      }
    });

    it('bloqueia empresa protegida do sistema (macuxifdv e tenant de referência)', () => {
      const idMacuxi = um<{ id: string }>(`SELECT id FROM plataforma.tenant WHERE slug = 'macuxifdv'`).id;
      const prev = chamarPrevia(sMaster, idMacuxi);
      expect(prev.pode_excluir).toBe(false);
      expect(prev.motivo_bloqueio).toBe('empresa_sistema');

      recusaCompleta(
        banco.conexao,
        `${sessaoSql(sMaster)}SELECT plataforma.empresa_excluir('${idMacuxi}', 'MACUXIFDV', 'req-sis');`,
        { codigo: '22023', detalhe: undefined, dica: 'EMPRESA_SISTEMA', mensagem: /protegida/i },
        { papel: CONFIG },
      );

      // Tenant de referência fica oculto por empresa_visivel() -> no_data_found
      recusaCompleta(
        banco.conexao,
        `${sessaoSql(sMaster)}SELECT plataforma.empresa_excluir('${REFERENCIA}', 'REFERENCIA', 'req-ref');`,
        { codigo: 'P0002', detalhe: undefined, mensagem: /não encontrada/i },
        { papel: CONFIG },
      );
    });

    it('recusa código de confirmação incorreto e empresa inexistente', () => {
      recusaCompleta(
        banco.conexao,
        `${sessaoSql(sMaster)}SELECT plataforma.empresa_excluir('${HOMOLOG.id}', 'ERRADO', 'req-cod');`,
        { codigo: '22023', detalhe: undefined, dica: 'CODIGO_CONFIRMACAO_INVALIDO', mensagem: /código/i },
        { papel: CONFIG },
      );

      recusaCompleta(
        banco.conexao,
        `${sessaoSql(sMaster)}SELECT plataforma.empresa_excluir('${randomUUID()}', 'QUALQUER', 'req-404');`,
        { codigo: 'P0002', detalhe: undefined, mensagem: /não encontrada/i },
        { papel: CONFIG },
      );
    });

    it('exige permissão empresas×inativar (analista lê prévia mas não exclui; sem sessão recusa MXS01)', () => {
      const prevAnalista = chamarPrevia(sAnalista, HOMOLOG.id);
      expect(prevAnalista.pode_excluir).toBe(true);

      recusaCompleta(
        banco.conexao,
        `${sessaoSql(sAnalista)}SELECT plataforma.empresa_excluir('${HOMOLOG.id}', 'HOMOLOG0160', 'req-ana');`,
        { codigo: 'MXS13', detalhe: undefined, mensagem: /permissão/i },
        { papel: CONFIG },
      );

      recusaCompleta(
        banco.conexao,
        `SELECT plataforma.empresa_excluir_previa('${HOMOLOG.id}');`,
        { codigo: 'MXS01', detalhe: undefined, mensagem: /sessão/i },
        { papel: CONFIG },
      );
    });

    it('exclui permanentemente a empresa de homologação, preserva outra empresa, mantém triggers ativos e audita sem PII', () => {
      const antesIntacta = totalLinhasDoTenant(INTACTA.id);
      expect(totalLinhasDoTenant(HOMOLOG.id)).toBeGreaterThan(20);

      const res = chamarExcluir(sMaster, HOMOLOG.id, 'homolog0160', 'req-excluir-ok');
      expect(res.empresa_id).toBe(HOMOLOG.id);
      expect(res.codigo).toBe('HOMOLOG0160');
      expect(res.excluida).toBe(true);
      expect(res.apagados.some((a) => a.tabela === 'plataforma.tenant' && a.quantidade === 1)).toBe(true);
      expect(res.apagados.some((a) => a.tabela === 'faturamento.nota' && a.quantidade === 1)).toBe(true);

      // 100% das linhas do tenant removidas em todos os schemas
      expect(totalLinhasDoTenant(HOMOLOG.id)).toBe(0);

      // Outra empresa permanece intacta
      expect(totalLinhasDoTenant(INTACTA.id)).toBe(antesIntacta);

      // ultima_empresa_id do superadmin foi limpa (NULL)
      const sa = um<{ u: string | null }>(
        `SELECT ultima_empresa_id::text AS u FROM plataforma.superadmin WHERE id = '${MASTER}'`,
      );
      expect(sa.u).toBeNull();

      // Nenhum trigger de usuário ficou desabilitado após a exclusão
      const desabilitados = consultar<{ tab: string; tg: string }>(
        banco.conexao,
        `SELECT tg.tgrelid::regclass::text AS tab, tg.tgname AS tg
           FROM pg_trigger tg
          WHERE NOT tg.tgisinternal AND tg.tgenabled = 'D'`,
      );
      expect(desabilitados).toEqual([]);

      // Auditoria gravada no tenant de referência, sem PII (somente código e contagens)
      const aud = um<{ acao: string; entidade_id: string; antes: Record<string, unknown>; depois: Record<string, unknown>; request_id: string }>(
        `SELECT acao, entidade_id::text, antes, depois, request_id
           FROM plataforma.auditoria
          WHERE tenant_id = '${REFERENCIA}'
            AND acao = 'plataforma.empresa.excluir'
            AND entidade_id = '${HOMOLOG.id}'`,
      );
      expect(aud.acao).toBe('plataforma.empresa.excluir');
      expect(aud.request_id).toBe('req-excluir-ok');
      expect(aud.antes).toEqual({ codigo: 'HOMOLOG0160' });
      expect(Array.isArray(aud.depois.apagados)).toBe(true);
    });

    it('SECURITY DEFINER com search_path fixo, privilégio exclusivo de macuxierp_config e reexecução idempotente', () => {
      const funcoes = [
        'plataforma.empresa_excluir_previa(uuid)',
        'plataforma.empresa_excluir(uuid, text, text)',
      ];
      for (const f of funcoes) {
        const meta = um<{ secdef: boolean; config: string[] | null; pub: boolean; cfg: boolean; app: boolean; wrk: boolean; lei: boolean }>(
          `SELECT p.prosecdef AS secdef,
                  p.proconfig AS config,
                  has_function_privilege('public', p.oid, 'EXECUTE') AS pub,
                  has_function_privilege('macuxierp_config', p.oid, 'EXECUTE') AS cfg,
                  has_function_privilege('macuxierp_app', p.oid, 'EXECUTE') AS app,
                  has_function_privilege('macuxierp_worker', p.oid, 'EXECUTE') AS wrk,
                  has_function_privilege('macuxierp_leitura', p.oid, 'EXECUTE') AS lei
             FROM pg_proc p
            WHERE p.oid = '${f}'::regprocedure`,
        );
        expect(meta.secdef, f).toBe(true);
        expect(meta.config, f).toContain('search_path=pg_catalog, pg_temp');
        expect(meta.cfg, f).toBe(true);
        expect(meta.pub, f).toBe(false);
        expect(meta.app, f).toBe(false);
        expect(meta.wrk, f).toBe(false);
        expect(meta.lei, f).toBe(false);
      }

      // Reexecução da migração é idempotente
      expect(() => rodarScript(banco.conexao, readFileSync(MIGRACAO, 'utf8'))).not.toThrow();
    });
  },
);
