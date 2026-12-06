/**
 * Testes de banco da migração 0130 (Frente D, ADR 0028 — Banco de Dados no Superadmin).
 * Prova:
 * - EXECUTE das 3 funções novas é exclusivo de `macuxierp_config`;
 * - apenas Master (`superadmin`) executa `bd_monitoramento`, `bd_auditar` e `bd_snapshot_superadmin` (Administrador e
 *   Analista recebem MXS13; sem sessão recebe MXS01);
 * - `bd_monitoramento()` devolve versão PG, tamanho, conexões, última migração, maiores tabelas (até 15) e integridade
 *   dos 4 papéis `macuxierp_*`;
 * - `bd_auditar()` grava na `plataforma.auditoria` no tenant de referência, rejeita ação fora da lista fechada e
 *   recusa detalhes com chaves/conteúdo sensíveis (Regra 9 / RN-BD-13);
 * - `bd_snapshot_superadmin()` devolve apenas o registro do próprio Master autenticado;
 * - reexecução idempotente da 0130. Dados fictícios.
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
  recusaComDetalhe,
  recusaDetalhada,
  rodarComo,
  rodarScript,
  sessaoSql,
} from './apoio.ts';
import { fixturePlataforma, novoTenant } from './fixture.ts';

const MIGRACAO_0130 = fileURLToPath(
  new URL('../migrations/0130_plataforma_banco_dados.sql', import.meta.url),
);
const CONFIG = 'macuxierp_config';
const HASH = '$argon2id$v=19$m=65536,t=3,p=4$c2FsdGZpY3RpY2lv$aGFzaGZpY3RpY2lv';
const SA_MASTER = '5a000000-0000-4000-8000-000000000130';
const SA_ADMIN = '5a000000-0000-4000-8000-000000000131';
const SA_ANALISTA = '5a000000-0000-4000-8000-000000000132';
const T1 = novoTenant('bd-0130-a');

const FUNCOES = [
  'plataforma.bd_monitoramento()',
  'plataforma.bd_auditar(text, jsonb, text)',
  'plataforma.bd_snapshot_superadmin()',
] as const;

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — Banco de Dados no Superadmin (0130, Frente D, ADR 0028)', () => {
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
    return { sId, tok };
  };

  beforeAll(() => {
    banco = criarBancoDeTeste();
    migrar(banco.conexao, { oficiais: false });
    rodarScript(banco.conexao, fixturePlataforma(T1), { transacao: true });
    executar(
      banco.conexao,
      `INSERT INTO plataforma.superadmin (id, email, nome, senha_hash, deve_trocar_senha, ativo, perfil)
       VALUES
         ('${SA_MASTER}', 'master.bd@exemplo.invalid', 'Master BD', '${HASH}', false, true, 'superadmin'),
         ('${SA_ADMIN}', 'admin.bd@exemplo.invalid', 'Admin BD', '${HASH}', false, true, 'administrador'),
         ('${SA_ANALISTA}', 'analista.bd@exemplo.invalid', 'Analista BD', '${HASH}', false, true, 'consulta_equipe');`,
    );
  });

  afterAll(() => banco?.remover());

  it('(a) EXECUTE das 3 funções é exclusivo de macuxierp_config (negado a public, app, worker, leitura)', () => {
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

  it('(b) RN-BD-01: bloqueia sem sessão (MXS01) e perfis não-Master (administrador e consulta_equipe → MXS13)', () => {
    recusaDetalhada(banco.conexao, 'SELECT plataforma.bd_monitoramento();', 'MXS01', /sessão/, { papel: CONFIG });

    for (const saId of [SA_ADMIN, SA_ANALISTA]) {
      const { sId } = abrirSessao(saId);
      const pre = sessaoSql(sId);
      recusaDetalhada(banco.conexao, `${pre}SELECT plataforma.bd_monitoramento();`, 'MXS13', /permissão/, { papel: CONFIG });
      recusaDetalhada(
        banco.conexao,
        `${pre}SELECT plataforma.bd_auditar('plataforma.banco.status', '{}'::jsonb, 'req-1');`,
        'MXS13',
        /permissão/,
        { papel: CONFIG },
      );
      recusaDetalhada(banco.conexao, `${pre}SELECT * FROM plataforma.bd_snapshot_superadmin();`, 'MXS13', /permissão/, { papel: CONFIG });
    }
  });

  it('(c) Master lê telemetria real em bd_monitoramento() com banco, versão PG 16, maiores tabelas e 4 papéis íntegros', () => {
    const { sId } = abrirSessao(SA_MASTER);
    const out = linhas(rodarComo(banco.conexao, `${sessaoSql(sId)}SELECT plataforma.bd_monitoramento();`, { papel: CONFIG }));
    const dados = JSON.parse(out[0] ?? 'null') as {
      banco: string;
      versao_pg: string;
      tamanho_bytes: number;
      conexoes_ativas: number;
      conexoes_totais: number;
      conexoes_maximas: number;
      ultima_migracao: { nome: string; aplicada_em: string } | null;
      maiores_tabelas: Array<{ schema: string; tabela: string; tamanho_bytes: number; linhas_estimadas: number }>;
      papeis: Array<{ papel: string; existe: boolean; login: boolean; superuser: boolean; bypassrls: boolean; membro_cruzado: boolean; integro: boolean }>;
    };

    expect(dados.banco).toBe(banco.conexao.banco);
    expect(dados.versao_pg).toMatch(/^16\./);
    expect(dados.tamanho_bytes).toBeGreaterThan(0);
    expect(dados.conexoes_maximas).toBeGreaterThan(0);
    expect(dados.ultima_migracao?.nome).toMatch(/^\d{4}_.+\.sql$/);
    expect((dados.ultima_migracao?.nome ?? '') >= '0130_plataforma_banco_dados.sql').toBe(true);
    expect(dados.maiores_tabelas.length).toBeGreaterThan(0);
    expect(dados.maiores_tabelas.length).toBeLessThanOrEqual(15);
    expect(dados.papeis.map((p) => p.papel)).toEqual([
      'macuxierp_app',
      'macuxierp_config',
      'macuxierp_leitura',
      'macuxierp_worker',
    ]);
    for (const p of dados.papeis) {
      expect(p.existe, p.papel).toBe(true);
      expect(p.login, p.papel).toBe(true);
      expect(p.superuser, p.papel).toBe(false);
      expect(p.bypassrls, p.papel).toBe(false);
      expect(p.membro_cruzado, p.papel).toBe(false);
      expect(p.integro, p.papel).toBe(true);
    }
  });

  it('(d) RN-BD-13: bd_auditar() grava na plataforma.auditoria e recusa ação inválida ou detalhes com segredos', () => {
    const { sId } = abrirSessao(SA_MASTER);
    const pre = sessaoSql(sId);

    rodarComo(
      banco.conexao,
      `${pre}SELECT plataforma.bd_auditar('plataforma.banco.testar', '{"host":"10.0.0.12","porta":5432,"banco":"macuxierp","resultado":"ok"}'::jsonb, 'req-bd-0130');`,
      { papel: CONFIG },
    );

    const linha = um<{ acao: string; entidade: string; superadmin_id: string; depois: Record<string, unknown>; request_id: string }>(
      `SELECT acao, entidade, superadmin_id, depois, request_id
       FROM plataforma.auditoria
       WHERE request_id = 'req-bd-0130'`,
    );
    expect(linha).toEqual({
      acao: 'plataforma.banco.testar',
      entidade: 'banco_dados',
      superadmin_id: SA_MASTER,
      depois: { host: '10.0.0.12', porta: 5432, banco: 'macuxierp', resultado: 'ok' },
      request_id: 'req-bd-0130',
    });

    // Ação fora da lista fechada
    recusaComDetalhe(
      banco.conexao,
      `${pre}SELECT plataforma.bd_auditar('plataforma.banco.drop_all', '{}'::jsonb, 'req-2');`,
      '23514',
      'acao_invalida',
      { papel: CONFIG },
    );

    // Chave sensível (senha)
    recusaComDetalhe(
      banco.conexao,
      `${pre}SELECT plataforma.bd_auditar('plataforma.banco.testar', '{"admin_senha":"segredo"}'::jsonb, 'req-3');`,
      '23514',
      'detalhes_sensiveis',
      { papel: CONFIG },
    );

    // Conteúdo sensível (connection string)
    recusaComDetalhe(
      banco.conexao,
      `${pre}SELECT plataforma.bd_auditar('plataforma.banco.testar', '{"erro":"postgres://u:s@10.0.0.1/db"}'::jsonb, 'req-4');`,
      '23514',
      'detalhes_sensiveis',
      { papel: CONFIG },
    );
  });

  it('(e) RN-BD-09: bd_snapshot_superadmin() devolve apenas a conta Master autenticada e a 0130 é reexecutável', () => {
    const { sId } = abrirSessao(SA_MASTER);
    const out = linhas(
      rodarComo(banco.conexao, `${sessaoSql(sId)}SELECT to_jsonb(s) FROM plataforma.bd_snapshot_superadmin() s;`, { papel: CONFIG }),
    );
    expect(out).toHaveLength(1);
    const snap = JSON.parse(out[0]!) as { id: string; email: string; perfil: string; ativo: boolean };
    expect(snap.id).toBe(SA_MASTER);
    expect(snap.email).toBe('master.bd@exemplo.invalid');
    expect(snap.perfil).toBe('superadmin');
    expect(snap.ativo).toBe(true);

    // Reexecução idempotente
    rodarScript(banco.conexao, readFileSync(MIGRACAO_0130, 'utf8'), { transacao: true });
  });
});
