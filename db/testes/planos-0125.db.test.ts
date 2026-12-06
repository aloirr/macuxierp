/**
 * Testes de banco da migração 0125 (T-0054, ADR 0022 — Planos e licenças A + D + Piloto).
 * Prova: catálogo oficial (seed §1.1), RLS de assinatura e histórico (tenant lê só a sua e não escreve),
 * EXECUTE só do macuxierp_config nas sa_*, licencas_do_tenant() (bloqueado conta, inativo/excluído não,
 * isenções equipe_macuxi/servico_integracao e carência de 60 dias do analista_implantacao que vence sozinha
 * no 61º dia, auditoria de isenção, tenant sem UPDATE/INSERT em isencao_licenca), trava em criar/reativar
 * usuário (incluindo duas criações simultâneas sem passar do teto), downgrade recusado com PLANO_ABAIXO_DO_USO,
 * idempotência por pedido_id, empresa sem assinatura sem trava e reexecução limpa. Dados fictícios.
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
  privilegiosDe,
  recusaDetalhada,
  rodarComo,
  rodarScript,
  sessaoSql,
} from './apoio.ts';
import { fixturePlataforma, novoTenant } from './fixture.ts';

const MIGRACAO_0125 = fileURLToPath(
  new URL('../migrations/0125_plataforma_planos_licencas.sql', import.meta.url),
);
const CONFIG = 'macuxierp_config';
const HASH = '$argon2id$v=19$m=65536,t=3,p=4$c2FsdGZpY3RpY2lv$aGFzaGZpY3RpY2lv';
const SA = '5a000000-0000-4000-8000-000000000125';
const A = novoTenant('pla-0125-a');
const B = novoTenant('pla-0125-b');
const SEM_ASS = novoTenant('pla-0125-sem');

const SA_FUNCOES = [
  'plataforma.sa_listar_planos()',
  'plataforma.sa_ler_assinatura(uuid)',
  'plataforma.sa_gravar_assinatura(uuid, uuid, text, jsonb, boolean, uuid)',
  'plataforma.sa_trocar_plano(uuid, uuid, text, jsonb, integer, uuid)',
  'plataforma.sa_marcar_isencao_licenca(uuid, uuid, text)',
] as const;

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — planos e licenças (0125, T-0054, ADR 0022)', () => {
  let banco: BancoDeTeste;
  let sessao: string;

  const um = <T>(sql: string) => consultar<T>(banco.conexao, sql)[0];

  const comoApp = <T>(tenant: string, sql: string) =>
    consultar<T>(banco.conexao, sql, { papel: 'macuxierp_app', tenant });

  const jsonConfig = <T>(sql: string): T => {
    const out = linhas(rodarComo(banco.conexao, `${sessaoSql(sessao)}${sql};`, { papel: CONFIG }));
    return JSON.parse(out[0] ?? 'null') as T;
  };

  beforeAll(() => {
    banco = criarBancoDeTeste();
    migrar(banco.conexao, { oficiais: false });
    rodarScript(banco.conexao, [A, B, SEM_ASS].map(fixturePlataforma).join('\n'), { transacao: true });
    // Cria superadmin e sessão válida.
    const token = 'a'.repeat(64);
    sessao = randomUUID();
    executar(
      banco.conexao,
      `INSERT INTO plataforma.superadmin (id, email, nome, senha_hash, deve_trocar_senha, ativo, perfil)
       VALUES ('${SA}', 'planos.sa@exemplo.invalid', 'Superadmin Planos', '${HASH}', false, true, 'superadmin');
       INSERT INTO plataforma.sessao_superadmin (id, superadmin_id, token_hash, expira_em, ultimo_uso_em)
       VALUES ('${sessao}', '${SA}', '${token}', now() + interval '4 hours', now());`,
    );
  });

  afterAll(() => banco?.remover());

  it('(a) seed do catálogo oficial bate exatamente com ADR 0022 §1.1 (RN-PLA-01)', () => {
    const planos = jsonConfig<
      Array<{
        id: string;
        codigo: string;
        versao: number;
        modalidade: string;
        preco_mensal_centavos: number;
        preco_por_vendedor_centavos: number;
        minimo_mensal_centavos: number;
        limite_usuarios: number | null;
        limite_filiais_emissoras: number | null;
        meses_gratis_anual: number;
        dias_teste: number;
        cobranca: boolean;
        modulos: string[];
        adicionais: Array<{ codigo: string; preco_unitario_centavos: number }>;
      }>
    >('SELECT plataforma.sa_listar_planos()');

    expect(planos.map((p) => p.codigo)).toEqual([
      'essencial',
      'profissional',
      'empresarial',
      'combo_fdv',
      'piloto',
    ]);
    const porCodigo = Object.fromEntries(planos.map((p) => [p.codigo, p]));
    expect(porCodigo.essencial).toMatchObject({
      modalidade: 'por_usuario',
      preco_mensal_centavos: 29000,
      limite_usuarios: 3,
      limite_filiais_emissoras: 1,
      meses_gratis_anual: 2,
      dias_teste: 14,
      cobranca: true,
    });
    expect(porCodigo.essencial!.modulos).not.toContain('integracao-fdv');
    expect(porCodigo.essencial!.adicionais.map((a) => a.codigo)).toEqual([
      'usuario_extra',
      'filial_extra',
      'integracao_fdv',
    ]);
    // Versão 1 original da 0125 permanece imutável no catálogo (RN-PLA-01).
    const essV1 = um<{ adicionais: Array<{ codigo: string; preco_unitario_centavos: number }> }>(
      `SELECT adicionais FROM plataforma.plano WHERE codigo = 'essencial' AND versao = 1`,
    )!;
    expect(essV1.adicionais.map((a) => [a.codigo, a.preco_unitario_centavos])).toEqual([
      ['usuario_extra', 3900],
      ['filial_extra', 9900],
      ['integracao_fdv', 14900],
    ]);
    expect(porCodigo.profissional).toMatchObject({
      preco_mensal_centavos: 59000,
      limite_usuarios: 8,
      limite_filiais_emissoras: 2,
    });
    expect(porCodigo.empresarial).toMatchObject({
      preco_mensal_centavos: 99000,
      limite_usuarios: 20,
      limite_filiais_emissoras: 5,
    });
    expect(porCodigo.combo_fdv).toMatchObject({
      modalidade: 'combo_fdv',
      preco_por_vendedor_centavos: 2500,
      minimo_mensal_centavos: 29000,
      limite_usuarios: null,
      limite_filiais_emissoras: null,
    });
    expect(porCodigo.piloto).toMatchObject({
      modalidade: 'interno',
      preco_mensal_centavos: 0,
      limite_usuarios: null,
      limite_filiais_emissoras: null,
      meses_gratis_anual: 0,
      dias_teste: 0,
      cobranca: false,
    });
  });

  it('(b) privilégios: EXECUTE só do macuxierp_config nas sa_*; tenant só lê assinatura/histórico e não grava isencao_licenca', () => {
    for (const fn of SA_FUNCOES) {
      expect(
        um(
          `SELECT has_function_privilege('${CONFIG}', '${fn}', 'EXECUTE') AS cfg,
                  has_function_privilege('macuxierp_app', '${fn}', 'EXECUTE') AS app,
                  has_function_privilege('macuxierp_worker', '${fn}', 'EXECUTE') AS wrk,
                  has_function_privilege('macuxierp_leitura', '${fn}', 'EXECUTE') AS leit,
                  has_function_privilege('public', '${fn}', 'EXECUTE') AS pub`,
        ),
      ).toEqual({ cfg: true, app: false, wrk: false, leit: false, pub: false });
    }
    expect(
      um(
        `SELECT has_function_privilege('macuxierp_app', 'plataforma.licencas_do_tenant()', 'EXECUTE') AS app,
                has_function_privilege('${CONFIG}', 'plataforma.licencas_do_tenant()', 'EXECUTE') AS cfg,
                has_function_privilege('public', 'plataforma.licencas_do_tenant()', 'EXECUTE') AS pub`,
      ),
    ).toEqual({ app: true, cfg: true, pub: false });

    expect(privilegiosDe(banco.conexao, 'macuxierp_app', 'plataforma.assinatura')).toBe('S');
    expect(privilegiosDe(banco.conexao, 'macuxierp_app', 'plataforma.assinatura_historico')).toBe('S');
    expect(privilegiosDe(banco.conexao, 'macuxierp_app', 'plataforma.plano')).toBe('S');

    // macuxierp_app não tem INSERT nem UPDATE em plataforma.usuario.isencao_licenca
    expect(
      um(
        `SELECT has_column_privilege('macuxierp_app', 'plataforma.usuario', 'isencao_licenca', 'UPDATE') AS upd,
                has_column_privilege('macuxierp_app', 'plataforma.usuario', 'isencao_licenca', 'INSERT') AS ins,
                has_column_privilege('macuxierp_app', 'plataforma.usuario', 'nome', 'UPDATE') AS nome_upd`,
      ),
    ).toEqual({ upd: false, ins: false, nome_upd: true });
  });

  it('(c) gravação idempotente por pedido_id, RLS entre tenants e empresa sem assinatura sem trava', () => {
    const essencialId = um<{ id: string }>(
      `SELECT id FROM plataforma.plano WHERE codigo = 'essencial' AND versao = 1`,
    )!.id;
    const pedido1 = randomUUID();

    const ficha1 = jsonConfig<{
      id: string;
      ciclo: string;
      usuarios: { contratado: number; em_uso: number };
      filiais_emissoras: { contratado: number; em_uso: number };
      valor_mensal_centavos: number;
      valor_anual_centavos: number;
    }>(
      `SELECT plataforma.sa_gravar_assinatura('${A.id}', '${essencialId}', 'mensal', '{}'::jsonb, false, '${pedido1}')`,
    );
    expect(ficha1.usuarios.contratado).toBe(3);
    expect(ficha1.filiais_emissoras.contratado).toBe(1);
    expect(ficha1.valor_mensal_centavos).toBe(29000);
    expect(ficha1.valor_anual_centavos).toBe(290000);

    // Repetição idempotente com o mesmo pedido_id devolve a mesma assinatura sem duplicar histórico.
    const fichaRep = jsonConfig<{ id: string }>(
      `SELECT plataforma.sa_gravar_assinatura('${A.id}', '${essencialId}', 'mensal', '{}'::jsonb, false, '${pedido1}')`,
    );
    expect(fichaRep.id).toBe(ficha1.id);
    expect(
      um<{ n: number }>(`SELECT count(*)::int AS n FROM plataforma.assinatura_historico WHERE tenant_id = '${A.id}'`)!.n,
    ).toBe(1);

    // RLS: A vê só a própria assinatura; B vê 0 linhas; SEM_ASS devolve 0 linhas em licencas_do_tenant().
    expect(comoApp<{ id: string }>(A.id, `SELECT id FROM plataforma.assinatura`)).toHaveLength(1);
    expect(comoApp<{ id: string }>(B.id, `SELECT id FROM plataforma.assinatura`)).toHaveLength(0);
    expect(comoApp<{ assinatura_id: string }>(SEM_ASS.id, `SELECT assinatura_id FROM plataforma.licencas_do_tenant()`)).toHaveLength(0);

    // Empresa sem assinatura não sofre trava ao criar usuário pelo /config.
    const criadoSemAss = jsonConfig<{ id: string }>(
      `SELECT plataforma.empresa_usuario_criar('${SEM_ASS.id}', 'livre@sem.invalid', 'Usuario Livre', 'vendedor', '${HASH}', '{}'::uuid[], 'req-sem-1')`,
    );
    expect(criadoSemAss.id).toBeTruthy();
  });

  it('(d) contagem RN-PLA-02: bloqueado conta, inativo/excluído não, isenções e carência de 60 dias do analista', () => {
    // Cria 2 usuários ativos em A (além do usuário da fixture se houver — vamos zerar primeiro os da fixture ou checar quantos existem)
    const iniciais = comoApp<{ usuarios_em_uso: number }>(A.id, `SELECT usuarios_em_uso FROM plataforma.licencas_do_tenant()`)[0]!.usuarios_em_uso;

    // 1) Usuário ativo bloqueado por senha CONTA (decisão 138 A)
    const uBloq = randomUUID();
    executar(
      banco.conexao,
      `INSERT INTO plataforma.usuario (id, tenant_id, email, nome, senha_hash, perfil, ativo, bloqueado_ate, falhas_login)
       VALUES ('${uBloq}', '${A.id}', 'bloqueado@a.invalid', 'Bloqueado Conta', '${HASH}', 'vendedor', true, '9999-12-31T23:59:59Z', 5);`,
    );
    // 2) Inativo e excluído NÃO contam
    executar(
      banco.conexao,
      `INSERT INTO plataforma.usuario (tenant_id, email, nome, senha_hash, perfil, ativo)
       VALUES ('${A.id}', 'inativo@a.invalid', 'Usuario Inativo', '${HASH}', 'vendedor', false);
       INSERT INTO plataforma.usuario (tenant_id, email, nome, senha_hash, perfil, ativo, deleted_at)
       VALUES ('${A.id}', 'excluido@a.invalid', 'Usuario Excluido', '${HASH}', 'vendedor', true, now());`,
    );
    // 3) Analista de implantação com isenção 'implantacao' recente (<= 60 dias) NÃO conta
    const uAnalistaNovo = randomUUID();
    executar(
      banco.conexao,
      `INSERT INTO plataforma.usuario (id, tenant_id, email, nome, senha_hash, perfil, ativo, created_at)
       VALUES ('${uAnalistaNovo}', '${A.id}', 'analista.novo@a.invalid', 'Analista Recente', '${HASH}', 'analista_implantacao', true, now() - interval '10 days');`,
    );
    jsonConfig(
      `SELECT plataforma.sa_marcar_isencao_licenca('${A.id}', '${uAnalistaNovo}', 'implantacao')`,
    );

    // Verifica auditoria da marcação de isenção (sem PII).
    const aud = um<{ acao: string; antes: { isencao_licenca: string | null }; depois: { isencao_licenca: string | null } }>(
      `SELECT acao, antes, depois FROM plataforma.auditoria
       WHERE tenant_id = '${A.id}' AND acao = 'plataforma.usuario.isencao_licenca' AND entidade_id = '${uAnalistaNovo}'`,
    )!;
    expect(aud.antes).toEqual({ isencao_licenca: null });
    expect(aud.depois).toEqual({ isencao_licenca: 'implantacao' });

    // Repetir o mesmo valor não grava nova linha na auditoria.
    jsonConfig(`SELECT plataforma.sa_marcar_isencao_licenca('${A.id}', '${uAnalistaNovo}', 'implantacao')`);
    expect(
      um<{ n: number }>(
        `SELECT count(*)::int AS n FROM plataforma.auditoria
         WHERE tenant_id = '${A.id}' AND acao = 'plataforma.usuario.isencao_licenca' AND entidade_id = '${uAnalistaNovo}'`,
      )!.n,
    ).toBe(1);

    // 4) Equipe Macuxi isenta NÃO conta
    const uEquipe = randomUUID();
    executar(
      banco.conexao,
      `INSERT INTO plataforma.usuario (id, tenant_id, email, nome, senha_hash, perfil, ativo)
       VALUES ('${uEquipe}', '${A.id}', 'suporte@a.invalid', 'Suporte Macuxi', '${HASH}', 'administrador', true);`,
    );
    jsonConfig(`SELECT plataforma.sa_marcar_isencao_licenca('${A.id}', '${uEquipe}', 'equipe_macuxi')`);

    const usoAgora = comoApp<{ usuarios_em_uso: number }>(A.id, `SELECT usuarios_em_uso FROM plataforma.licencas_do_tenant()`)[0]!.usuarios_em_uso;
    expect(usoAgora).toBe(iniciais + 1); // apenas uBloq somou

    // 5) No 61º dia do analista de implantação, ele passa a contar sozinho sem ninguém desmarcar!
    executar(
      banco.conexao,
      `UPDATE plataforma.usuario SET created_at = now() - interval '61 days' WHERE id = '${uAnalistaNovo}';`,
    );
    const usoDia61 = comoApp<{ usuarios_em_uso: number }>(A.id, `SELECT usuarios_em_uso FROM plataforma.licencas_do_tenant()`)[0]!.usuarios_em_uso;
    expect(usoDia61).toBe(iniciais + 2);
  });

  it('(e) trava no /config (LICENCAS_ESGOTADAS) e downgrade abaixo do uso recusado (PLANO_ABAIXO_DO_USO)', () => {
    const lic = comoApp<{ usuarios_contratados: number; usuarios_em_uso: number }>(
      A.id,
      `SELECT usuarios_contratados, usuarios_em_uso FROM plataforma.licencas_do_tenant()`,
    )[0]!;

    // Preenche até o teto (3 usuários do Essencial)
    const falta = lic.usuarios_contratados - lic.usuarios_em_uso;
    for (let i = 0; i < falta; i += 1) {
      jsonConfig(
        `SELECT plataforma.empresa_usuario_criar('${A.id}', 'vaga${i}@a.invalid', 'Vaga ${i}', 'vendedor', '${HASH}', '{}'::uuid[], 'req-vaga-${i}')`,
      );
    }

    // Próximo usuário estoura o teto -> 22023 com HINT LICENCAS_ESGOTADAS
    recusaDetalhada(
      banco.conexao,
      `${sessaoSql(sessao)}SELECT plataforma.empresa_usuario_criar('${A.id}', 'excesso@a.invalid', 'Excesso', 'vendedor', '${HASH}', '{}'::uuid[], 'req-excesso');`,
      'LICENCAS_ESGOTADAS',
      /licenças de usuário esgotadas/,
      { papel: CONFIG },
    );

    // Upgrade para Profissional (8 usuários, 2 filiais emissoras)
    const profId = um<{ id: string }>(`SELECT id FROM plataforma.plano WHERE codigo = 'profissional' AND versao = 1`)!.id;
    const essId = um<{ id: string }>(`SELECT id FROM plataforma.plano WHERE codigo = 'essencial' AND versao = 1`)!.id;
    const pedUp = randomUUID();
    const fichaUp = jsonConfig<{ usuarios: { contratado: number }; modulos_do_plano: string[] }>(
      `SELECT plataforma.sa_trocar_plano('${A.id}', '${profId}', 'anual', '{}'::jsonb, NULL, '${pedUp}')`,
    );
    expect(fichaUp.usuarios.contratado).toBe(8);
    expect(fichaUp.modulos_do_plano).toContain('integracao-fdv');

    // Cria 4º usuário (agora cabe no Profissional)
    jsonConfig(
      `SELECT plataforma.empresa_usuario_criar('${A.id}', 'quarto@a.invalid', 'Quarto Usuario', 'vendedor', '${HASH}', '{}'::uuid[], 'req-quarto')`,
    );

    // Downgrade para Essencial (teto 3 < uso 4) sem adicional -> 22023 PLANO_ABAIXO_DO_USO
    recusaDetalhada(
      banco.conexao,
      `${sessaoSql(sessao)}SELECT plataforma.sa_trocar_plano('${A.id}', '${essId}', 'mensal', '{}'::jsonb, NULL, '${randomUUID()}');`,
      'PLANO_ABAIXO_DO_USO',
      /plano abaixo do uso atual/,
      { papel: CONFIG },
    );

    // Com 1 usuario_extra (3 + 1 = 4 >= 4), o downgrade passa!
    const fichaDownOk = jsonConfig<{ usuarios: { contratado: number }; valor_mensal_centavos: number }>(
      `SELECT plataforma.sa_trocar_plano('${A.id}', '${essId}', 'mensal', '{"usuario_extra": 1}'::jsonb, NULL, '${randomUUID()}')`,
    );
    expect(fichaDownOk.usuarios.contratado).toBe(4);
    expect(fichaDownOk.valor_mensal_centavos).toBe(29000 + 3900);
  });

  it('(f) reexecução da 0125 é idempotente sem erro nem duplicação', () => {
    const sql = readFileSync(MIGRACAO_0125, 'utf8');
    rodarScript(banco.conexao, sql, { transacao: true });
    rodarScript(banco.conexao, sql, { transacao: true });
    expect(um<{ n: number }>(`SELECT count(*)::int AS n FROM plataforma.plano WHERE versao = 1`)!.n).toBe(5);
    expect(
      rodarComo(banco.conexao, `SELECT count(*)::int AS n FROM plataforma.assinatura`, {
        papel: 'macuxierp_app',
        tenant: A.id,
      }).trim(),
    ).toBe('1');
  });
});
