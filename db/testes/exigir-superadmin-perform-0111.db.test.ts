/**
 * v0.3.44, migração 0111 (T-0165, etapa 2, onda B4): a exigir_superadmin() acha a chamadora também quando ela usa
 * PERFORM (linha `SQL statement` no PG_CONTEXT). O Analista (consulta_equipe) passa pela Idempotency-Key e pelas
 * funções de senha do cliente (usuarios_clientes × editar) e continua barrado nas da equipe (trava D3, MXS16).
 * Dados fictícios.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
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
  recusaDetalhada,
  rodarComo,
  sessaoSql,
} from './apoio.ts';
import { fixturePlataforma, hashSql, novoTenant } from './fixture.ts';

const CONFIG = 'macuxierp_config';
const HASH = '$argon2id$v=19$m=65536,t=3,p=4$c2FsdDAxMTFmaWN0$aGFzaDAxMTFmaWN0aWNpbw';
const NOVA = '$argon2id$v=19$m=65536,t=3,p=4$bm92YTAxMTE$bm92YXNlbmhhMDExMQ';
const MASTER = '5a000000-0000-4000-8000-000000001111';
const ANALISTA = '5a000000-0000-4000-8000-000000001112';
const ANALISTA_2 = '5a000000-0000-4000-8000-000000001113';
const EMPRESA = novoTenant('emp0111');
const MIGRACAO = new URL('../migrations/0111_plataforma_exigir_superadmin_perform.sql', import.meta.url);

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — exigir_superadmin com PERFORM (0111, T-0165)', () => {
  let banco: BancoDeTeste;
  let sMaster: string;
  let sAna: string;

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
  const membro = (id: string, email: string, perfil: string): string =>
    `INSERT INTO plataforma.superadmin (id, email, nome, senha_hash, deve_trocar_senha, ativo, perfil)
     VALUES ('${id}', '${email}', 'Membro Ficticio', '${HASH}', false, true, '${perfil}');`;
  const comSessao = (s: string | null, sql: string): string[] =>
    linhas(rodarComo(banco.conexao, `${sessaoSql(s)}${sql}`, { papel: CONFIG }));
  const recusa = (s: string | null, sql: string, codigo: string, padrao: RegExp): void =>
    recusaDetalhada(banco.conexao, `${sessaoSql(s)}${sql}`, codigo, padrao, { papel: CONFIG });
  const reservar = (chave: string, rota: string): string =>
    `SELECT situacao || ':' || coalesce(status::text, '-')
       FROM plataforma.idem_plataforma_reservar('${chave}', '${rota}', repeat('d', 64));`;
  const concluir = (chave: string, rota: string): string =>
    `SELECT 'ok' FROM plataforma.idem_plataforma_concluir('${chave}', '${rota}', 200, NULL);`;
  const rotaAdmin = `POST /v1/plataforma/empresas/${EMPRESA.id}/primeiro-admin/senha`;
  const rotaUsuario = `POST /v1/plataforma/empresas/${EMPRESA.id}/usuarios/${EMPRESA.usuario}/senha`;
  const parUsuarioEditar = (permitido: boolean): string =>
    `UPDATE plataforma.perfil_permissao SET permitido = ${permitido}
      WHERE perfil = 'consulta_equipe' AND assunto = 'usuarios_clientes' AND verbo = 'editar';`;

  beforeAll(() => {
    banco = criarBancoDeTeste();
    migrar(banco.conexao, { oficiais: false });
    permitirSetRole(banco.conexao);
    executar(
      banco.conexao,
      [
        membro(MASTER, 'master-0111@macuxi.teste', 'superadmin'),
        membro(ANALISTA, 'analista-0111@macuxi.teste', 'consulta_equipe'),
        membro(ANALISTA_2, 'analista2-0111@macuxi.teste', 'consulta_equipe'),
        fixturePlataforma(EMPRESA),
        // chamadora fora da permissao_da_funcao() que usa PERFORM: cai no padrão (só Master e Administrador)
        `CREATE FUNCTION plataforma.teste_0111_fora_da_lista() RETURNS boolean
           LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
           AS $$ BEGIN PERFORM plataforma.exigir_superadmin(); RETURN true; END $$;
         GRANT EXECUTE ON FUNCTION plataforma.teste_0111_fora_da_lista() TO ${CONFIG};`,
      ].join('\n'),
    );
    sMaster = novaSessao(MASTER);
    sAna = novaSessao(ANALISTA);
  });

  afterAll(() => {
    banco?.remover();
  });

  it('Idempotency-Key: o Analista reserva e conclui (PERFORM acha a chamadora); sem sessão, MXS01', () => {
    for (const rota of [rotaAdmin, rotaUsuario]) {
      const chave = randomUUID();
      expect(comSessao(sAna, reservar(chave, rota))).toEqual(['nova:-']);
      expect(comSessao(sAna, concluir(chave, rota))).toEqual(['ok']);
      expect(comSessao(sAna, reservar(chave, rota))).toEqual(['concluida:200']);
    }
    recusa(null, reservar(randomUUID(), rotaAdmin), 'MXS01', /sess/);
    recusa(null, concluir(randomUUID(), rotaAdmin), 'MXS01', /sess/);
  });

  it('senha do cliente (usuarios_clientes × editar): o Analista redefine a do 1º administrador e a de um usuário', () => {
    expect(
      comSessao(
        sAna,
        `SELECT plataforma.empresa_primeiro_admin_senha('${EMPRESA.id}', '${NOVA}', '${randomUUID()}');`,
      ),
    ).toEqual([EMPRESA.usuario]);
    expect(
      comSessao(
        sAna,
        `SELECT plataforma.empresa_usuario_redefinir_senha('${EMPRESA.id}', '${EMPRESA.usuario}', '${NOVA}',
          '${randomUUID()}') IS NOT NULL;`,
      ),
    ).toEqual(['t']);
    expect(
      um(
        `SELECT senha_hash = '${NOVA}' AS nova, deve_trocar_senha AS troca
         FROM plataforma.usuario WHERE id = '${EMPRESA.usuario}'`,
      ),
    ).toEqual({ nova: true, troca: true });
  });

  it('a matriz continua mandando: sem usuarios_clientes × editar, MXS13 na senha, mas a idempotência passa', () => {
    executar(banco.conexao, parUsuarioEditar(false));
    try {
      expect(comSessao(sAna, reservar(randomUUID(), rotaAdmin))).toEqual(['nova:-']);
      recusa(
        sAna,
        `SELECT plataforma.empresa_primeiro_admin_senha('${EMPRESA.id}', '${NOVA}', '${randomUUID()}');`,
        'MXS13',
        /sem permissão/,
      );
    } finally {
      executar(banco.conexao, parUsuarioEditar(true));
    }
  });

  it('trava do Analista (D3): continua barrado nas funções da equipe (MXS16) e na criação de empresa (MXS13)', () => {
    for (const sql of [
      `SELECT plataforma.equipe_situacao('${ANALISTA_2}', false, '${randomUUID()}');`,
      `SELECT plataforma.equipe_enviar_senha_temporaria('${ANALISTA_2}', '${NOVA}', '${randomUUID()}');`,
      `SELECT plataforma.equipe_criar('Nova Ficticia', 'nova-0111@macuxi.teste', 'consulta_equipe', '${NOVA}',
        '${randomUUID()}');`,
    ])
      recusa(sAna, sql, 'MXS16', /trava da hierarquia/);
    recusa(sAna, 'SELECT plataforma.empresa_criar(NULL, NULL, NULL, NULL, NULL);', 'MXS13', /sem permissão/);
    expect(
      um(
        `SELECT ativo, senha_temporaria_hash IS NULL AS sem_temp FROM plataforma.superadmin WHERE id = '${ANALISTA_2}'`,
      ),
    ).toEqual({ ativo: true, sem_temp: true });
  });

  it('chamadora fora da lista, com PERFORM: só Master e Administrador (o Analista recebe MXS13)', () => {
    expect(comSessao(sMaster, 'SELECT plataforma.teste_0111_fora_da_lista();')).toEqual(['t']);
    recusa(sAna, 'SELECT plataforma.teste_0111_fora_da_lista();', 'MXS13', /sem permissão/);
  });

  it('privilégios iguais: interna sem EXECUTE para ninguém; SECURITY DEFINER e search_path fixo; reexecutável', () => {
    const f = 'plataforma.exigir_superadmin(boolean)';
    const retrato = (): unknown =>
      um(
        `SELECT has_function_privilege('public', '${f}', 'EXECUTE') AS publico,
           has_function_privilege('macuxierp_app', '${f}', 'EXECUTE') AS app,
           has_function_privilege('macuxierp_worker', '${f}', 'EXECUTE') AS worker,
           has_function_privilege('macuxierp_leitura', '${f}', 'EXECUTE') AS leitura,
           has_function_privilege('${CONFIG}', '${f}', 'EXECUTE') AS config,
           p.prosecdef AS definer, array_to_string(p.proconfig, ',') AS caminho, md5(p.prosrc) AS corpo
         FROM pg_proc p WHERE p.oid = '${f}'::regprocedure`,
      );
    const antes = retrato();
    expect(antes).toMatchObject({
      publico: false,
      app: false,
      worker: false,
      leitura: false,
      config: false,
      definer: true,
      caminho: 'search_path=pg_catalog, pg_temp',
    });
    executar(banco.conexao, `BEGIN;\n${readFileSync(MIGRACAO, 'utf8')}\nCOMMIT;`);
    expect(retrato()).toEqual(antes);
  });
});
