/**
 * Testes de banco da migração 0140 — Cofre de provedores de IA no Superadmin (`/plataforma/ia`, paridade ADR 0090).
 * Prova:
 * - RLS ligado/forçado e zero privilégio direto na tabela `plataforma.ia_provedor` para todos os papéis de aplicação;
 * - EXECUTE das 6 funções `plataforma.ia_provedor*` exclusivo de `macuxierp_config`;
 * - apenas Master (`superadmin`) executa as funções (sem sessão → MXS01; administrador/consulta_equipe → MXS13);
 * - seed idempotente dos 3 provedores (`claude`, `chatgpt`, `gemini`) sem chave e inativos;
 * - salvar chave cifrada, ativação exclusiva (ativar um desativa o anterior), recusa ao ativar sem chave (MXI01),
 *   obter segredo, registrar teste, revogar chave (gatilho zera bytea/versão/prefixo e desativa) e auditoria sem segredo;
 * - reexecução idempotente da migração 0140. Dados fictícios.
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
  recusaDetalhada,
  rodarComo,
  rodarScript,
  sessaoSql,
} from './apoio.ts';
import { fixturePlataforma, novoTenant } from './fixture.ts';

const MIGRACAO_0140 = fileURLToPath(
  new URL('../migrations/0140_plataforma_ia_provedores.sql', import.meta.url),
);
const CONFIG = 'macuxierp_config';
const HASH = '$argon2id$v=19$m=65536,t=3,p=4$c2FsdGZpY3RpY2lv$aGFzaGZpY3RpY2lv';
const SA_MASTER = '5a000000-0000-4000-8000-000000000140';
const SA_ADMIN = '5a000000-0000-4000-8000-000000000141';
const SA_ANALISTA = '5a000000-0000-4000-8000-000000000142';
const T1 = novoTenant('ia-0140-a');
const CIFRA_FAKE_HEX = 'a1'.repeat(40); // 40 bytes >= 29 (12 nonce + dado + 16 tag)

const FUNCOES = [
  'plataforma.ia_provedores_listar()',
  'plataforma.ia_provedor_salvar(text, text, bytea, text, boolean, text)',
  'plataforma.ia_provedor_definir_ativo(text, boolean, text)',
  'plataforma.ia_provedor_obter_segredo(text)',
  'plataforma.ia_provedor_registrar_teste(text, boolean, text, text)',
  'plataforma.ia_provedor_revogar(text, text)',
] as const;

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — Cofre de provedores de IA (0140, paridade ADR 0090)', () => {
  let banco: BancoDeTeste;

  const um = <T>(sql: string) => consultar<T>(banco.conexao, sql)[0];

  const abrirSessao = (saId: string) => {
    const sId = randomUUID();
    const tok = randomUUID().replace(/-/g, '') + randomUUID().replace(/-/g, '');
    executar(
      banco.conexao,
      `INSERT INTO plataforma.sessao_superadmin (id, superadmin_id, token_hash, expira_em, ultimo_uso_em)
       VALUES ('${sId}', '${saId}', '${tok}', now() + interval '4 hours', now());`,
    );
    return { sId };
  };

  beforeAll(() => {
    banco = criarBancoDeTeste();
    migrar(banco.conexao, { oficiais: false });
    rodarScript(banco.conexao, fixturePlataforma(T1), { transacao: true });
    executar(
      banco.conexao,
      `INSERT INTO plataforma.superadmin (id, email, nome, senha_hash, deve_trocar_senha, ativo, perfil)
       VALUES
         ('${SA_MASTER}', 'master.ia@exemplo.invalid', 'Master IA', '${HASH}', false, true, 'superadmin'),
         ('${SA_ADMIN}', 'admin.ia@exemplo.invalid', 'Admin IA', '${HASH}', false, true, 'administrador'),
         ('${SA_ANALISTA}', 'analista.ia@exemplo.invalid', 'Analista IA', '${HASH}', false, true, 'consulta_equipe');`,
    );
  });

  afterAll(() => banco?.remover());

  const consultarSessao = <T>(sId: string, query: string): T[] => {
    const out = linhas(
      rodarComo(
        banco.conexao,
        `${sessaoSql(sId)}SELECT coalesce(jsonb_agg(t), '[]'::jsonb)::text FROM (${query}) t;`,
        { papel: CONFIG },
      ),
    );
    const jsonLine = [...out].reverse().find((l) => l.startsWith('[') || l.startsWith('{'));
    return JSON.parse(jsonLine ?? '[]') as T[];
  };

  it('(a) tabela plataforma.ia_provedor tem RLS ligado, política isolamento_tenant e zero privilégio direto para papéis de aplicação', () => {
    const rls = um<{ rls: boolean; tem_politica: boolean }>(
      `SELECT relrowsecurity AS rls,
              EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid AND p.polname = 'isolamento_tenant') AS tem_politica
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'plataforma' AND c.relname = 'ia_provedor'`,
    );
    expect(rls).toEqual({ rls: true, tem_politica: true });

    for (const papel of ['public', 'macuxierp_app', 'macuxierp_worker', 'macuxierp_leitura', 'macuxierp_config', 'macuxierp_mail']) {
      const priv = um<{ sel: boolean; ins: boolean; upd: boolean; del: boolean }>(
        `SELECT
           has_table_privilege('${papel}', 'plataforma.ia_provedor', 'SELECT') AS sel,
           has_table_privilege('${papel}', 'plataforma.ia_provedor', 'INSERT') AS ins,
           has_table_privilege('${papel}', 'plataforma.ia_provedor', 'UPDATE') AS upd,
           has_table_privilege('${papel}', 'plataforma.ia_provedor', 'DELETE') AS del`,
      );
      expect(priv, papel).toEqual({ sel: false, ins: false, upd: false, del: false });
    }
  });

  it('(b) EXECUTE das 6 funções é exclusivo de macuxierp_config', () => {
    for (const fn of FUNCOES) {
      const r = um<{ cfg: boolean; app: boolean; wrk: boolean; lei: boolean; pub: boolean }>(
        `SELECT
           has_function_privilege('macuxierp_config', '${fn}', 'EXECUTE') AS cfg,
           has_function_privilege('macuxierp_app', '${fn}', 'EXECUTE') AS app,
           has_function_privilege('macuxierp_worker', '${fn}', 'EXECUTE') AS wrk,
           has_function_privilege('macuxierp_leitura', '${fn}', 'EXECUTE') AS lei,
           has_function_privilege('public', '${fn}', 'EXECUTE') AS pub`,
      );
      expect(r, fn).toEqual({ cfg: true, app: false, wrk: false, lei: false, pub: false });
    }
  });

  it('(c) exige sessão (MXS01) e perfil Master (administrador e consulta_equipe → MXS13)', () => {
    recusaDetalhada(banco.conexao, 'SELECT * FROM plataforma.ia_provedores_listar();', 'MXS01', /sessão/, { papel: CONFIG });

    for (const saId of [SA_ADMIN, SA_ANALISTA]) {
      const { sId } = abrirSessao(saId);
      const pre = sessaoSql(sId);
      recusaDetalhada(banco.conexao, `${pre}SELECT * FROM plataforma.ia_provedores_listar();`, 'MXS13', /permissão/, { papel: CONFIG });
      recusaDetalhada(
        banco.conexao,
        `${pre}SELECT * FROM plataforma.ia_provedor_salvar('claude', 'claude-haiku-5-5', decode('${CIFRA_FAKE_HEX}', 'hex'), 'sk-ant-a...1234', true, 'req-1');`,
        'MXS13',
        /permissão/,
        { papel: CONFIG },
      );
    }
  });

  it('(d) ciclo completo do Master: seed 3 provedores, salvar, ativação exclusiva, MXI01 sem chave, teste e revogação', () => {
    const { sId } = abrirSessao(SA_MASTER);
    const pre = sessaoSql(sId);

    const inicial = consultarSessao<{ provedor: string; modelo_padrao: string; ativo: boolean; tem_chave: boolean }>(
      sId,
      'SELECT provedor, modelo_padrao, ativo, tem_chave FROM plataforma.ia_provedores_listar()',
    );
    expect(inicial).toEqual([
      { provedor: 'claude', modelo_padrao: 'claude-haiku-5-5', ativo: false, tem_chave: false },
      { provedor: 'chatgpt', modelo_padrao: 'gpt-4.1-mini', ativo: false, tem_chave: false },
      { provedor: 'gemini', modelo_padrao: 'gemini-2.5-flash-lite', ativo: false, tem_chave: false },
    ]);

    // Ativar sem chave recusa com MXA10
    recusaDetalhada(
      banco.conexao,
      `${pre}SELECT * FROM plataforma.ia_provedor_definir_ativo('claude', true, 'req-sem-chave');`,
      'MXA10',
      /chave/,
      { papel: CONFIG },
    );

    // Salva e ativa Claude
    const [claudeSalvo] = consultarSessao<{ provedor: string; ativo: boolean; tem_chave: boolean; chave_prefixo: string }>(
      sId,
      `SELECT provedor, ativo, tem_chave, chave_prefixo FROM plataforma.ia_provedor_salvar('claude', 'claude-sonnet-5-5', decode('${CIFRA_FAKE_HEX}', 'hex'), 'sk-ant-...9999', true, 'req-save-1')`,
    );
    expect(claudeSalvo).toEqual({ provedor: 'claude', ativo: true, tem_chave: true, chave_prefixo: 'sk-ant-...9999' });

    // Salva e ativa Gemini → Claude é desativado automaticamente (apenas 1 ativo)
    const [geminiSalvo] = consultarSessao<{ provedor: string; ativo: boolean; tem_chave: boolean }>(
      sId,
      `SELECT provedor, ativo, tem_chave FROM plataforma.ia_provedor_salvar('gemini', 'gemini-2.5-flash', decode('${CIFRA_FAKE_HEX}', 'hex'), 'AIzaSy...8888', true, 'req-save-2')`,
    );
    expect(geminiSalvo).toEqual({ provedor: 'gemini', ativo: true, tem_chave: true });

    const listaAposTroca = consultarSessao<{ provedor: string; ativo: boolean; tem_chave: boolean }>(
      sId,
      'SELECT provedor, ativo, tem_chave FROM plataforma.ia_provedores_listar()',
    );
    expect(listaAposTroca).toEqual([
      { provedor: 'claude', ativo: false, tem_chave: true },
      { provedor: 'chatgpt', ativo: false, tem_chave: false },
      { provedor: 'gemini', ativo: true, tem_chave: true },
    ]);

    // Obter segredo devolve a cifra para uso interno
    const [segredo] = consultarSessao<{ provedor: string; tam: number; chave_versao: number }>(
      sId,
      `SELECT provedor, octet_length(chave_cifrada)::int AS tam, chave_versao FROM plataforma.ia_provedor_obter_segredo('gemini')`,
    );
    expect(segredo).toEqual({ provedor: 'gemini', tam: 40, chave_versao: 1 });

    // Registrar resultado do teste
    const [testado] = consultarSessao<{ ultimo_teste_ok: boolean; ultimo_teste_mensagem: string; tem_ts: boolean }>(
      sId,
      `SELECT ultimo_teste_ok, ultimo_teste_mensagem, (testado_em IS NOT NULL) AS tem_ts FROM plataforma.ia_provedor_registrar_teste('gemini', true, 'Conexão confirmada', 'req-test-1')`,
    );
    expect(testado).toEqual({ ultimo_teste_ok: true, ultimo_teste_mensagem: 'Conexão confirmada', tem_ts: true });

    // Revogar chave zera cifra/prefixo/versão via trigger e desativa
    const [revogado] = consultarSessao<{ ativo: boolean; tem_chave: boolean; chave_prefixo: string | null }>(
      sId,
      `SELECT ativo, tem_chave, chave_prefixo FROM plataforma.ia_provedor_revogar('gemini', 'req-rev-1')`,
    );
    expect(revogado).toEqual({ ativo: false, tem_chave: false, chave_prefixo: null });

    const cru = um<{ cifra_nula: boolean; versao_nula: boolean; prefixo_nulo: boolean }>(
      `SELECT (chave_cifrada IS NULL) AS cifra_nula, (chave_versao IS NULL) AS versao_nula, (chave_prefixo IS NULL) AS prefixo_nulo
       FROM plataforma.ia_provedor WHERE provedor = 'gemini'`,
    );
    expect(cru).toEqual({ cifra_nula: true, versao_nula: true, prefixo_nulo: true });

    // Auditoria registrada sem nenhum segredo
    const aud = consultar<{ acao: string; depois: string }>(
      banco.conexao,
      `SELECT acao, depois::text AS depois FROM plataforma.auditoria WHERE entidade = 'ia_provedor' ORDER BY created_at`,
    );
    expect(aud.length).toBeGreaterThanOrEqual(4);
    for (const row of aud) {
      expect(row.depois).not.toContain('sk-ant');
      expect(row.depois).not.toContain('AIzaSy');
    }
  });

  it('(e) migração 0140 é reexecutável (idempotente)', () => {
    const sql = readFileSync(MIGRACAO_0140, 'utf8');
    expect(() => rodarScript(banco.conexao, sql, { transacao: true })).not.toThrow();
  });
});
