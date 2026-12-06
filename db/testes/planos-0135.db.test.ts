/**
 * Testes de banco da migração 0135 (Catálogo de planos v2 com adicionais +15% em centavos inteiros
 * e função segura `plataforma.tenant_alterar_assinatura` para o BKO).
 * Prova: composição exata dos 3 planos por_usuario (Essencial 29000, Profissional 59000, Empresarial 99000),
 * fórmula +15% HALF_UP, privilégios da função (EXECUTE só macuxierp_app, SECURITY DEFINER, search_path fixo),
 * alteração de adicionais sem mudar o plano, isolamento por app.tenant_id, recusa de downgrade abaixo do uso
 * (PLANO_ABAIXO_DO_USO), recusa de plano interno (PLANO_INATIVO), idempotência por pedido_id e reexecução limpa.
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

const MIGRACAO_0135 = fileURLToPath(
  new URL('../migrations/0135_plataforma_planos_precos_adicionais.sql', import.meta.url),
);
const CONFIG = 'macuxierp_config';
const HASH = '$argon2id$v=19$m=65536,t=3,p=4$c2FsdGZpY3RpY2lv$aGFzaGZpY3RpY2lv';
const SA = '5a000000-0000-4000-8000-000000000135';
const A = novoTenant('pla-0135-a');
const B = novoTenant('pla-0135-b');

interface AdicionalDb {
  codigo: string;
  preco_unitario_centavos: number;
  unit_plano_centavos?: number;
  incluidos: number;
}

interface PlanoDb {
  id: string;
  codigo: string;
  versao: number;
  preco_mensal_centavos: number;
  limite_usuarios: number | null;
  limite_filiais_emissoras: number | null;
  adicionais: AdicionalDb[];
}

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — catálogo v2 +15% e tenant_alterar_assinatura (0135)', () => {
  let banco: BancoDeTeste;
  let sessao: string;

  const um = <T>(sql: string) => consultar<T>(banco.conexao, sql)[0];
  const jsonConfig = <T>(sql: string): T => {
    const out = linhas(rodarComo(banco.conexao, `${sessaoSql(sessao)}${sql};`, { papel: CONFIG }));
    return JSON.parse(out[0] ?? 'null') as T;
  };
  const jsonApp = <T>(tenant: string, sql: string): T => {
    const out = linhas(rodarComo(banco.conexao, `${sql};`, { papel: 'macuxierp_app', tenant }));
    return JSON.parse(out[0] ?? 'null') as T;
  };

  beforeAll(() => {
    banco = criarBancoDeTeste();
    migrar(banco.conexao, { oficiais: false });
    rodarScript(banco.conexao, [A, B].map(fixturePlataforma).join('\n'), { transacao: true });
    const token = 'b'.repeat(64);
    sessao = randomUUID();
    executar(
      banco.conexao,
      `INSERT INTO plataforma.superadmin (id, email, nome, senha_hash, deve_trocar_senha, ativo, perfil)
       VALUES ('${SA}', 'planos135.sa@exemplo.invalid', 'Superadmin 0135', '${HASH}', false, true, 'superadmin');
       INSERT INTO plataforma.sessao_superadmin (id, superadmin_id, token_hash, expira_em, ultimo_uso_em)
       VALUES ('${sessao}', '${SA}', '${token}', now() + interval '4 hours', now());`,
    );
  });

  afterAll(() => banco?.remover());

  it('(a) catálogo v2 soma exatamente o preço oficial de cada plano e aplica +15% HALF_UP nos adicionais (RN-PLA-01, RN-PLA-06)', () => {
    const planos = jsonConfig<PlanoDb[]>('SELECT plataforma.sa_listar_planos()');
    const porCodigo = Object.fromEntries(planos.map((p) => [p.codigo, p]));

    const conferidos: Array<[string, number, number, number, number, number]> = [
      // codigo, mensal, limU, limF, unitU, unitF
      ['essencial', 29000, 3, 1, 6000, 11000],
      ['profissional', 59000, 8, 2, 5000, 9500],
      ['empresarial', 99000, 20, 5, 3400, 6200],
    ];

    for (const [cod, mensal, limU, limF, unitU, unitF] of conferidos) {
      const p = porCodigo[cod]!;
      expect(p.versao).toBe(2);
      expect(p.preco_mensal_centavos).toBe(mensal);
      expect(p.limite_usuarios).toBe(limU);
      expect(p.limite_filiais_emissoras).toBe(limF);
      // Composição exata do pacote
      expect(limU * unitU + limF * unitF).toBe(mensal);

      const uExtra = p.adicionais.find((a) => a.codigo === 'usuario_extra')!;
      const fExtra = p.adicionais.find((a) => a.codigo === 'filial_extra')!;
      expect(uExtra.unit_plano_centavos).toBe(unitU);
      expect(uExtra.preco_unitario_centavos).toBe(Math.floor((unitU * 115 + 50) / 100));
      expect(fExtra.unit_plano_centavos).toBe(unitF);
      expect(fExtra.preco_unitario_centavos).toBe(Math.floor((unitF * 115 + 50) / 100));
    }

    // Essencial mantém Integração avulsa em 14900
    const intAvulsa = porCodigo.essencial!.adicionais.find((a) => a.codigo === 'integracao_fdv')!;
    expect(intAvulsa.preco_unitario_centavos).toBe(14900);
  });

  it('(b) privilégios de tenant_alterar_assinatura: SECURITY DEFINER, search_path fixo, comentada, EXECUTE só macuxierp_app', () => {
    const fn = 'plataforma.tenant_alterar_assinatura(uuid, text, jsonb, integer, uuid)';
    expect(
      um(
        `SELECT has_function_privilege('macuxierp_app', '${fn}', 'EXECUTE') AS app,
                has_function_privilege('${CONFIG}', '${fn}', 'EXECUTE') AS cfg,
                has_function_privilege('macuxierp_worker', '${fn}', 'EXECUTE') AS wrk,
                has_function_privilege('macuxierp_leitura', '${fn}', 'EXECUTE') AS leit,
                has_function_privilege('public', '${fn}', 'EXECUTE') AS pub`,
      ),
    ).toEqual({ app: true, cfg: false, wrk: false, leit: false, pub: false });

    const meta = um<{ definer: boolean; cfg: string; comentario: string | null }>(
      `SELECT p.prosecdef AS definer, array_to_string(p.proconfig, ',') AS cfg,
              obj_description(p.oid, 'pg_proc') AS comentario
         FROM pg_proc p
        WHERE p.oid = '${fn}'::regprocedure`,
    )!;
    expect(meta.definer).toBe(true);
    expect(meta.cfg).toContain('search_path=pg_catalog, pg_temp');
    expect(meta.comentario).toBeTruthy();
  });

  it('(c) tenant altera adicionais mantendo o mesmo plano, calcula total exato +15%, respeita isolamento, recusa abaixo do uso e plano interno (RN-PLA-05, RN-PLA-06)', () => {
    const essV2 = um<{ id: string }>(`SELECT id FROM plataforma.plano WHERE codigo = 'essencial' AND versao = 2`)!.id;
    const profV2 = um<{ id: string }>(`SELECT id FROM plataforma.plano WHERE codigo = 'profissional' AND versao = 2`)!.id;
    const piloto = um<{ id: string }>(`SELECT id FROM plataforma.plano WHERE codigo = 'piloto' AND versao = 1`)!.id;

    // Superadmin grava assinatura Essencial v2 para tenant A
    jsonConfig(
      `SELECT plataforma.sa_gravar_assinatura('${A.id}', '${essV2}', 'mensal', '{}'::jsonb, false, '${randomUUID()}')`,
    );

    // Tenant A aumenta para +3 usuários, +1 filial e +1 integração SEM mudar o plano (permanece Essencial v2)
    const ped1 = randomUUID();
    const ficha1 = jsonApp<{
      plano: { id: string; codigo: string; versao: number };
      adicionais: Record<string, number>;
      usuarios: { contratado: number; em_uso: number };
      filiais_emissoras: { contratado: number; em_uso: number };
      valor_mensal_centavos: number;
      valor_anual_centavos: number;
    }>(
      A.id,
      `SELECT plataforma.tenant_alterar_assinatura('${essV2}', 'mensal', '{"usuario_extra":3,"filial_extra":1,"integracao_fdv":1}'::jsonb, NULL, '${ped1}')`,
    );

    expect(ficha1.plano.id).toBe(essV2);
    expect(ficha1.plano.codigo).toBe('essencial');
    expect(ficha1.usuarios.contratado).toBe(6);
    expect(ficha1.filiais_emissoras.contratado).toBe(2);
    // 29000 + 3*6900 (20700) + 1*12650 + 14900 = 77250 (exatamente a simulação aprovada!)
    expect(ficha1.valor_mensal_centavos).toBe(77250);
    expect(ficha1.valor_anual_centavos).toBe(772500);

    // Repetição idempotente com mesmo pedido_id não duplica histórico
    const nAntes = um<{ n: number }>(`SELECT count(*)::int AS n FROM plataforma.assinatura_historico WHERE tenant_id = '${A.id}'`)!.n;
    jsonApp(
      A.id,
      `SELECT plataforma.tenant_alterar_assinatura('${essV2}', 'mensal', '{"usuario_extra":3,"filial_extra":1,"integracao_fdv":1}'::jsonb, NULL, '${ped1}')`,
    );
    const nDepois = um<{ n: number }>(`SELECT count(*)::int AS n FROM plataforma.assinatura_historico WHERE tenant_id = '${A.id}'`)!.n;
    expect(nDepois).toBe(nAntes);

    // Tenant A tenta migrar para plano interno (Piloto) -> 22023 PLANO_INATIVO
    recusaDetalhada(
      banco.conexao,
      `SELECT plataforma.tenant_alterar_assinatura('${piloto}', 'mensal', '{}'::jsonb, NULL, '${randomUUID()}');`,
      'PLANO_INATIVO',
      /plano inativo ou indisponível/,
      { papel: 'macuxierp_app', tenant: A.id },
    );

    // Cria 4 usuários ativos em A e tenta voltar para usuario_extra=0 (teto 3 < 4) -> 22023 PLANO_ABAIXO_DO_USO
    const emUsoInicial = ficha1.usuarios.em_uso;
    for (let i = 0; i < 4 - emUsoInicial; i += 1) {
      executar(
        banco.conexao,
        `INSERT INTO plataforma.usuario (tenant_id, email, nome, senha_hash, perfil, ativo)
         VALUES ('${A.id}', 'u135-${i}@a.invalid', 'User ${i}', '${HASH}', 'vendedor', true)`,
      );
    }
    recusaDetalhada(
      banco.conexao,
      `SELECT plataforma.tenant_alterar_assinatura('${essV2}', 'mensal', '{}'::jsonb, NULL, '${randomUUID()}');`,
      'PLANO_ABAIXO_DO_USO',
      /plano abaixo do uso atual/,
      { papel: 'macuxierp_app', tenant: A.id },
    );

    // Tenant A pode trocar explicitamente para Profissional v2 (8 usuários >= 4)
    const fichaProf = jsonApp<{ plano: { codigo: string }; valor_mensal_centavos: number }>(
      A.id,
      `SELECT plataforma.tenant_alterar_assinatura('${profV2}', 'mensal', '{}'::jsonb, NULL, '${randomUUID()}')`,
    );
    expect(fichaProf.plano.codigo).toBe('profissional');
    expect(fichaProf.valor_mensal_centavos).toBe(59000);

    // Tenant B (sem assinatura) não consegue afetar tenant A
    expect(() =>
      rodarComo(
        banco.conexao,
        `SELECT plataforma.tenant_alterar_assinatura('${essV2}', 'mensal', '{}'::jsonb, NULL, '${randomUUID()}');`,
        { papel: 'macuxierp_app', tenant: B.id },
      ),
    ).toThrow(/assinatura não encontrada/);
  });

  it('(d) reexecução da 0135 é idempotente sem erro nem duplicação', () => {
    const sql = readFileSync(MIGRACAO_0135, 'utf8');
    rodarScript(banco.conexao, sql, { transacao: true });
    rodarScript(banco.conexao, sql, { transacao: true });
    expect(um<{ n: number }>(`SELECT count(*)::int AS n FROM plataforma.plano WHERE versao = 2`)!.n).toBe(3);
  });
});
