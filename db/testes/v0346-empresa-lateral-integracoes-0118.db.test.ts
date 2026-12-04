/**
 * v0.3.46 Lote 1, migração 0118:
 * - plataforma.superadmin.ultima_empresa_id, superadmin_contexto_empresas() e superadmin_empresa_ativa_definir(uuid)
 *   com fallback em ordem alfabética pt-BR;
 * - backfill de cadastros.entrada_credencial.ultimo_uso_em e cadastros.portal_entrada_ler por conector_id;
 * - múltiplas saídas (I1) em integracao_fdv.credencial (única ativa por tenant_id + conector_id, herança de nome por
 *   conector_id, portal_estado.credenciais[], portal_configurar_credencial, portal_credencial_copiar_id, renomear e revogar
 *   isolados por credencial_id);
 * - permissao_da_funcao(), SECURITY DEFINER, search_path fixo, privilégios e reexecução idempotente.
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
  PG_DISPONIVEL,
  pastaComMigracoesAntesDe,
  permitirSetRole,
  recusaDetalhada,
  rodarComo,
  sessaoSql,
} from './apoio.ts';
import { fixturePlataforma, hashSql, novoTenant } from './fixture.ts';

const MIGRACAO = fileURLToPath(new URL('../migrations/0118_empresa_lateral_e_integracoes_multiplas.sql', import.meta.url));
const CONFIG = 'macuxierp_config';

const A = { ...novoTenant('beta-0118'), slug: 'am1182', nome: 'Beta Distribuidora Ltda' };
const B = { ...novoTenant('alpha-0118'), slug: 'am1181', nome: 'Águia Autopeças Ltda' };
const C = { ...novoTenant('zeta-0118'), slug: 'am1183', nome: 'Zeta Comércio Ltda' };
const SA = '5a000000-0000-4000-8000-000000001181';
const SC = '5a000000-0000-4000-8000-000000001182';
const HASH = '$argon2id$v=19$m=65536,t=3,p=4$c2FsdDAxMThmaWN0$aGFzaDAxMThmaWN0aWNpbw';
const CIF_A = `decode('${'aa'.repeat(40)}', 'hex')`;
const CIF_B = `decode('${'bb'.repeat(40)}', 'hex')`;
const HMAC = `decode('${'cc'.repeat(32)}', 'hex')`;

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — empresa lateral, backfill e múltiplas saídas (0118)', () => {
  let banco: BancoDeTeste;
  let sessaoMaster: string;
  let sessaoConsulta: string;

  const comoConfig = (sql: string, s: string | null = sessaoMaster): string =>
    linhas(rodarComo(banco.conexao, `${sessaoSql(s)}${sql}`, { papel: CONFIG }))[0] ?? 'null';
  const json = <T>(sql: string, s: string | null = sessaoMaster): T => JSON.parse(comoConfig(sql, s)) as T;
  const um = <T>(sql: string): T => consultar<T>(banco.conexao, sql)[0] as T;
  const recusa = (sql: string, codigo: string, padrao: RegExp, s: string | null = sessaoMaster): void =>
    recusaDetalhada(banco.conexao, `${sessaoSql(s)}${sql}`, codigo, padrao, { papel: CONFIG });

  beforeAll(() => {
    banco = criarBancoDeTeste();
    migrar(banco.conexao, { oficiais: false });
    permitirSetRole(banco.conexao);
    sessaoMaster = randomUUID();
    sessaoConsulta = randomUUID();
    executar(
      banco.conexao,
      `${[A, B, C].map(fixturePlataforma).join('')}
UPDATE plataforma.tenant SET nome = 'Beta Distribuidora Ltda' WHERE id = '${A.id}';
UPDATE plataforma.tenant SET nome = 'Águia Autopeças Ltda' WHERE id = '${B.id}';
UPDATE plataforma.tenant SET nome = 'Zeta Comércio Ltda' WHERE id = '${C.id}';
INSERT INTO plataforma.tenant_modulo (tenant_id, modulo) VALUES ('${A.id}', 'integracao-fdv'), ('${B.id}', 'integracao-fdv');
INSERT INTO plataforma.superadmin (id, email, nome, senha_hash, deve_trocar_senha, ativo, perfil)
  VALUES ('${SA}', 'sa0118@plataforma.teste', 'Admin Master', '${HASH}', false, true, 'superadmin'),
         ('${SC}', 'sc0118@plataforma.teste', 'Analista', '${HASH}', false, true, 'consulta_equipe');
INSERT INTO plataforma.sessao_superadmin (id, superadmin_id, token_hash, expira_em, ultimo_uso_em)
  VALUES ('${sessaoMaster}', '${SA}', ${hashSql(sessaoMaster)}, now() + interval '8 hours', now()),
         ('${sessaoConsulta}', '${SC}', ${hashSql(sessaoConsulta)}, now() + interval '8 hours', now());`,
    );
  });

  afterAll(() => banco?.remover());

  it('(a) superadmin_contexto_empresas e superadmin_empresa_ativa_definir ordenam em pt-BR e lembram a última escolhida', () => {
    const inicial = json<{ empresa_ativa: { id: string; codigo: string } | null; empresas: { id: string; nome: string; codigo: string }[] }>(
      'SELECT plataforma.superadmin_contexto_empresas();',
    );
    expect(inicial.empresas.map((e) => [e.nome, e.codigo])).toEqual([
      ['Águia Autopeças Ltda', 'AM1181'],
      ['Beta Distribuidora Ltda', 'AM1182'],
      ['Zeta Comércio Ltda', 'AM1183'],
    ]);
    // Sem ultima_empresa_id: abre na 1ª empresa ativa em ordem alfabética pt-BR (Águia vem antes de Beta mesmo com acento)
    expect(inicial.empresa_ativa?.id).toBe(B.id);

    // Analista e Master podem trocar e cada um mantém sua própria ultima_empresa_id
    const definida = json<{ empresa_ativa: { id: string } }>(
      `SELECT plataforma.superadmin_empresa_ativa_definir('${C.id}');`,
    );
    expect(definida.empresa_ativa.id).toBe(C.id);
    expect(
      json<{ empresa_ativa: { id: string } }>('SELECT plataforma.superadmin_contexto_empresas();', sessaoConsulta).empresa_ativa.id,
    ).toBe(B.id);
    expect(
      json<{ empresa_ativa: { id: string } }>(`SELECT plataforma.superadmin_empresa_ativa_definir('${A.id}');`, sessaoConsulta).empresa_ativa.id,
    ).toBe(A.id);
    expect(json<{ empresa_ativa: { id: string } }>('SELECT plataforma.superadmin_contexto_empresas();').empresa_ativa.id).toBe(C.id);

    // Empresa inexistente, excluída ou referência = P0002; sem sessão = MXS01
    recusa(`SELECT plataforma.superadmin_empresa_ativa_definir('${randomUUID()}');`, 'P0002', /empresa não encontrada/);
    recusa(`SELECT plataforma.superadmin_empresa_ativa_definir('00000000-0000-0000-0000-000000000000');`, 'P0002', /empresa não encontrada/);
    recusa(`SELECT plataforma.superadmin_empresa_ativa_definir('${A.id}');`, 'MXS01', /sessão de superadmin inválida/, null);

    // Se a empresa salva for excluída, volta para a 1ª ativa em pt-BR
    executar(banco.conexao, `UPDATE plataforma.tenant SET deleted_at = now() WHERE id = '${C.id}';`);
    expect(json<{ empresa_ativa: { id: string } }>('SELECT plataforma.superadmin_contexto_empresas();').empresa_ativa.id).toBe(B.id);
    executar(banco.conexao, `UPDATE plataforma.tenant SET deleted_at = NULL WHERE id = '${C.id}';`);
  });

  it('(b) backfill da 0118 preenche ultimo_uso_em nulo por lote/sinal e portal_entrada_ler isola sinal e lotes por conector_id', () => {
    const bancoAntes = criarBancoDeTeste();
    const antes118 = pastaComMigracoesAntesDe('0118');
    try {
      migrar(bancoAntes.conexao, { pasta: antes118.pasta, oficiais: false });
      permitirSetRole(bancoAntes.conexao);
      const s = randomUUID();
      executar(
        bancoAntes.conexao,
        `${fixturePlataforma(A)}
INSERT INTO plataforma.superadmin (id, email, nome, senha_hash, deve_trocar_senha, ativo, perfil)
  VALUES ('${SA}', 'sa-bf@plataforma.teste', 'Admin', '${HASH}', false, true, 'superadmin');
INSERT INTO plataforma.sessao_superadmin (id, superadmin_id, token_hash, expira_em, ultimo_uso_em)
  VALUES ('${s}', '${SA}', ${hashSql(s)}, now() + interval '8 hours', now());
INSERT INTO cadastros.entrada_credencial (id, tenant_id, conector_id, chave_hmac, chave_prefixo, created_at)
  VALUES ('10000000-0000-4000-8000-000000000001', '${A.id}', 'ent-lote', ${HMAC}, 'mxe_1111', '2026-12-01T10:00:00Z'),
         ('10000000-0000-4000-8000-000000000002', '${A.id}', 'ent-sinal', ${HMAC}, 'mxe_2222', '2026-12-01T10:00:00Z'),
         ('10000000-0000-4000-8000-000000000003', '${A.id}', 'ent-sem', ${HMAC}, 'mxe_3333', '2026-12-01T10:00:00Z');
INSERT INTO cadastros.entrada_lote (tenant_id, credencial_id, conector_id, entidade, idempotency_key, hash_corpo, corpo, recebidos, created_at)
  VALUES ('${A.id}', '10000000-0000-4000-8000-000000000001', 'ent-lote', 'produto', 'chave-backfill-1', repeat('a', 64), '{}', 5, '2026-12-02T11:01:00Z');
INSERT INTO cadastros.entrada_sinal (tenant_id, conector_id, versao_conector, ultimo_sinal_em)
  VALUES ('${A.id}', 'ent-sinal', '1.0.0', '2026-12-02T12:30:00Z');`,
      );

      // Aplica a 0118 sobre o banco antigo
      const aplicadas = migrar(bancoAntes.conexao, { oficiais: false });
      expect(aplicadas.some((n) => n.startsWith('0118_'))).toBe(true);

      const lido = JSON.parse(
        linhas(rodarComo(bancoAntes.conexao, `${sessaoSql(s)}SELECT cadastros.portal_entrada_ler('${A.id}');`, { papel: CONFIG }))[0] ?? 'null',
      ) as {
        credenciais: { conector_id: string; ultimo_uso_em: string | null; ultimo_sinal_em: string | null; ultimo_lote_em: string | null }[];
        lotes: { conector_id: string }[];
      };

      const porConector = Object.fromEntries(lido.credenciais.map((c) => [c.conector_id, c]));
      expect(porConector['ent-lote']).toMatchObject({
        ultimo_uso_em: '2026-12-02T11:01:00.000Z',
        ultimo_lote_em: '2026-12-02T11:01:00.000Z',
        ultimo_sinal_em: null,
      });
      expect(porConector['ent-sinal']).toMatchObject({
        ultimo_uso_em: '2026-12-02T12:30:00.000Z',
        ultimo_sinal_em: '2026-12-02T12:30:00.000Z',
        ultimo_lote_em: null,
      });
      expect(porConector['ent-sem']).toMatchObject({
        ultimo_uso_em: null,
        ultimo_sinal_em: null,
        ultimo_lote_em: null,
      });
      expect(lido.lotes[0]?.conector_id).toBe('ent-lote');
    } finally {
      antes118.remover();
      bancoAntes.remover();
    }
  });

  it('(c) múltiplas saídas (I1): cria, renomeia, configura, copia e revoga saídas distintas sem interferência entre elas', () => {
    const r1 = json<{ credenciais: { id: string; conector_id: string; nome: string | null }[] }>(
      `SELECT integracao_fdv.portal_credencial_definir('${A.id}', NULL, 'fdv-matriz', 'teste', ${CIF_A}, 'pfxa0118', 1, false, NULL, 'req-s1', ARRAY['filial']::text[], 1000);`,
    );
    expect(r1.credenciais).toHaveLength(1);
    const id1 = r1.credenciais[0]!.id;
    comoConfig(`SELECT integracao_fdv.portal_credencial_renomear('${A.id}', '${id1}', 'FDV Matriz', 'req-ren1');`);

    // Mesmo conector_id com p_anterior_id NULL continua recusando MXI02
    recusa(
      `SELECT integracao_fdv.portal_credencial_definir('${A.id}', NULL, 'fdv-matriz', 'teste', ${CIF_B}, 'pfxb0118', 1, false, NULL, 'req-dup');`,
      'MXI02',
      /a credencial mudou/,
    );

    // Conector_id diferente cria a 2ª saída ativa no mesmo tenant e NÃO herda o nome da 1ª
    const r2 = json<{ credenciais: { id: string; conector_id: string; nome: string | null; entidades_habilitadas: string[]; limite_registros_lote: number }[] }>(
      `SELECT integracao_fdv.portal_credencial_definir('${A.id}', NULL, 'fdv-filial', 'producao', ${CIF_B}, 'pfxb0118', 1, false, NULL, 'req-s2', ARRAY['produto']::text[], 2500);`,
    );
    expect(r2.credenciais.map((c) => [c.conector_id, c.nome, c.limite_registros_lote])).toEqual([
      ['fdv-matriz', 'FDV Matriz', 1000],
      ['fdv-filial', null, 2500],
    ]);
    const id2 = r2.credenciais[1]!.id;

    // Renomear, configurar e copiar isolados na 2ª saída
    comoConfig(`SELECT integracao_fdv.portal_credencial_renomear('${A.id}', '${id2}', 'FDV Filial Norte', 'req-ren2');`);
    const cfg2 = json<{ credenciais: { id: string; entidades_habilitadas: string[]; limite_registros_lote: number }[] }>(
      `SELECT integracao_fdv.portal_configurar_credencial('${A.id}', '${id2}', ARRAY['cliente','produto'], 1500, 'req-cfg2');`,
    );
    expect(cfg2.credenciais.find((c) => c.id === id1)?.entidades_habilitadas).toEqual(['filial']);
    expect(cfg2.credenciais.find((c) => c.id === id2)).toMatchObject({
      entidades_habilitadas: ['cliente', 'produto'],
      limite_registros_lote: 1500,
    });
    const copiada2 = json<{ credencial_id: string; hex: string }>(
      `SELECT json_build_object('credencial_id', credencial_id, 'hex', encode(chave_cifrada, 'hex')) FROM integracao_fdv.portal_credencial_copiar_id('${A.id}', '${id2}', 'req-cop2');`,
    );
    expect(copiada2).toEqual({ credencial_id: id2, hex: 'bb'.repeat(40) });

    // Trocar a 2ª saída para o conector_id já ocupado pela 1ª dá MXI02 (nunca 23505 cru)
    recusa(
      `SELECT integracao_fdv.portal_credencial_definir('${A.id}', '${id2}', 'fdv-matriz', 'producao', ${CIF_A}, 'pfxc0118', 1, false, NULL, 'req-col');`,
      'MXI02',
      /a credencial mudou/,
    );

    // Trocar a chave da 2ª saída substitui só ela e herda o nome só dela
    const trocada2 = json<{ credenciais: { id: string; conector_id: string; nome: string | null }[] }>(
      `SELECT integracao_fdv.portal_credencial_definir('${A.id}', '${id2}', 'fdv-filial', 'producao', ${CIF_A}, 'pfxc0118', 1, false, NULL, 'req-t2');`,
    );
    expect(trocada2.credenciais.map((c) => [c.conector_id, c.nome])).toEqual([
      ['fdv-matriz', 'FDV Matriz'],
      ['fdv-filial', 'FDV Filial Norte'],
    ]);
    const id2Novo = trocada2.credenciais[1]!.id;
    expect(id2Novo).not.toBe(id2);

    // Revogar a 1ª saída mantém a 2ª ativa
    comoConfig(`SELECT integracao_fdv.portal_credencial_revogar('${A.id}', '${id1}', 'req-rev1');`);
    const aposRev = json<{ credenciais: { id: string; conector_id: string }[] }>(`SELECT integracao_fdv.portal_ler('${A.id}');`);
    expect(aposRev.credenciais.map((c) => c.id)).toEqual([id2Novo]);
  });

  it('(d) permissao_da_funcao, segurança e reexecução idempotente da 0118', () => {
    const mapa = Object.fromEntries(
      consultar<{ funcao: string; assunto: string | null; verbo: string | null }>(
        banco.conexao,
        'SELECT * FROM plataforma.permissao_da_funcao()',
      ).map((x) => [x.funcao, [x.assunto, x.verbo]]),
    );
    expect(mapa['plataforma.superadmin_contexto_empresas']).toEqual([null, null]);
    expect(mapa['plataforma.superadmin_empresa_ativa_definir']).toEqual([null, null]);
    expect(mapa['integracao_fdv.portal_configurar_credencial']).toEqual(['integracao', 'editar']);
    expect(mapa['integracao_fdv.portal_credencial_copiar_id']).toEqual(['integracao', 'editar']);

    for (const f of [
      'plataforma.superadmin_contexto_empresas()',
      'plataforma.superadmin_empresa_ativa_definir(uuid)',
      'integracao_fdv.portal_configurar_credencial(uuid,uuid,text[],integer,text,jsonb,text[])',
      'integracao_fdv.portal_credencial_copiar_id(uuid,uuid,text)',
    ]) {
      const r = um<Record<string, unknown>>(
        `SELECT p.prosecdef AS definer, array_to_string(p.proconfig, ',') AS cfg,
           obj_description(p.oid, 'pg_proc') IS NOT NULL AS comentado,
           EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a WHERE a.grantee = 0) AS publico,
           has_function_privilege('${CONFIG}', p.oid, 'EXECUTE') AS config,
           has_function_privilege('macuxierp_app', p.oid, 'EXECUTE') AS app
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
      });
    }

    // Sessão com troca obrigatória de senha pendente é recusada (MXS01) em superadmin_contexto_empresas e _definir
    executar(banco.conexao, `UPDATE plataforma.superadmin SET deve_trocar_senha = true WHERE id = '${SC}';`);
    recusa('SELECT plataforma.superadmin_contexto_empresas();', 'MXS01', /sessão de superadmin inválida/, sessaoConsulta);
    recusa(`SELECT plataforma.superadmin_empresa_ativa_definir('${A.id}');`, 'MXS01', /sessão de superadmin inválida/, sessaoConsulta);
    executar(banco.conexao, `UPDATE plataforma.superadmin SET deve_trocar_senha = false WHERE id = '${SC}';`);

    // ultima_empresa_id apontando para empresa encerrada cai no fallback para a 1ª ativa em pt-BR
    comoConfig(`SELECT plataforma.superadmin_empresa_ativa_definir('${C.id}');`);
    executar(banco.conexao, `UPDATE plataforma.tenant SET situacao = 'encerrado' WHERE id = '${C.id}';`);
    const aposEnc = json<{ empresa_ativa: { id: string } | null }>('SELECT plataforma.superadmin_contexto_empresas();');
    expect(aposEnc.empresa_ativa?.id).toBe(B.id);
    executar(banco.conexao, `UPDATE plataforma.tenant SET situacao = 'ativo' WHERE id = '${C.id}';`);

    const antes = json('SELECT plataforma.superadmin_contexto_empresas();');
    rodarScript(banco.conexao, readFileSync(MIGRACAO, 'utf8'), { transacao: true });
    expect(json('SELECT plataforma.superadmin_contexto_empresas();')).toEqual(antes);
  });
});
