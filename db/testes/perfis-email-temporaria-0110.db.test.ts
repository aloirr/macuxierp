/**
 * v0.3.44, migração 0110 (T-0165; ADR 0012 emenda §1-C §8 "Banco"; RN-CORE-53 a RN-CORE-59; decisões do Alexandre de
 * 01/12/2026: D1 sim, D3 trava fixa, D4 A, D5 A, D7 sim). Perfis Master (superadmin), Administrador e Analista
 * (consulta_equipe); matriz plataforma.perfil_permissao lida a cada chamada; travas fixas (MXS16); e-mail editável com
 * HMAC na auditoria; senha temporária de 24 h e uso único. Dados fictícios.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrar } from '../src/migrar.ts';
import {
  type BancoDeTeste,
  consultar,
  criarBancoDeTeste,
  executar,
  linhas,
  PG_DISPONIVEL,
  type PastaDeMigracoes,
  pastaComMigracoesAntesDe,
  permitirSetRole,
  recusaComDetalhe,
  recusaDetalhada,
  rodarComo,
  sessaoSql,
} from './apoio.ts';
import { fixturePlataforma, hashSql, novoTenant } from './fixture.ts';

const CONFIG = 'macuxierp_config';
const REFERENCIA = '00000000-0000-0000-0000-000000000000';
const HASH = '$argon2id$v=19$m=65536,t=3,p=4$c2FsdDAxMTBmaWN0$aGFzaDAxMTBmaWN0aWNpbw';
const TEMP_1 = '$argon2id$v=19$m=65536,t=3,p=4$dGVtcDE$dGVtcG9yYXJpYTE';
const TEMP_2 = '$argon2id$v=19$m=65536,t=3,p=4$dGVtcDI$dGVtcG9yYXJpYTI';
const HMAC_DE = 'a'.repeat(32);
const HMAC_PARA = 'b'.repeat(32);

// D1: Master do operador, Master sem origem na tela, criado pela tela e promovido pela tela (os dois viram administrador).
const MASTER = '5a000000-0000-4000-8000-000000001101';
const MASTER_SEM_ORIGEM = '5a000000-0000-4000-8000-000000001102';
const CRIADO_TELA = '5a000000-0000-4000-8000-000000001103';
const PROMOVIDO_TELA = '5a000000-0000-4000-8000-000000001104';
const ANALISTA = '5a000000-0000-4000-8000-000000001105';
const ANALISTA_2 = '5a000000-0000-4000-8000-000000001106';
const EMPRESA = novoTenant('emp0110');
const USUARIO_CLIENTE = '5a000000-0000-4000-8000-000000001110';
const EMAIL_CLIENTE = 'cliente-0110@emp0110.teste';

const FUNCOES_PORTAL = [
  'plataforma.equipe_listar()',
  'plataforma.equipe_auditoria(integer)',
  'plataforma.equipe_criar(text, text, text, text, text)',
  'plataforma.equipe_editar(uuid, text, text, text, text, text, text, text)',
  'plataforma.equipe_editar(uuid, text, text, text)',
  'plataforma.equipe_situacao(uuid, boolean, text)',
  'plataforma.equipe_enviar_senha_temporaria(uuid, text, text)',
  'plataforma.empresa_usuario_criar_completo(uuid, text, text, text, text, uuid[], text, date, text)',
  'plataforma.empresa_usuario_editar(uuid, uuid, jsonb, text, text, text, text)',
  'plataforma.empresa_usuario_editar(uuid, uuid, jsonb, text)',
  'plataforma.empresa_usuario_email(uuid, uuid)',
  'plataforma.usuario_enviar_senha_temporaria(uuid, uuid, text, text)',
  'plataforma.perfis_ler()',
  'plataforma.perfis_editar(text, jsonb, text)',
  'plataforma.superadmin_sessao_por_token(plataforma.sha256_hex)',
] as const;
const FUNCOES_INTERNAS = [
  'plataforma.assuntos_plataforma()',
  'plataforma.verbos_plataforma()',
  'plataforma.nivel_perfil_plataforma(text)',
  'plataforma.par_travado(text, text, text)',
  'plataforma.matriz_do_perfil(text)',
  'plataforma.exigir_permissao_plataforma(text, text)',
  'plataforma.exigir_perfil_master()',
  'plataforma.exigir_pode_agir(text, uuid)',
  'plataforma.exigir_hmac_email(text, text)',
  'plataforma.senha_inutilizavel()',
  'plataforma.permissao_da_funcao()',
  'plataforma.exigir_superadmin(boolean)',
] as const;

const txt = (v: string | null): string => (v === null ? 'NULL' : `'${v.replace(/'/g, "''")}'`);

describe.skipIf(!PG_DISPONIVEL)(
  'banco macuxierp — perfis, matriz, e-mail e senha temporária (0110, T-0165)',
  () => {
    let banco: BancoDeTeste;
    let anteriores: PastaDeMigracoes;
    let sMaster: string;
    let sAdm: string;
    let sAdm2: string;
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
    const auditoriaSql = (acao: string, id: string, depois: string | null): string =>
      `INSERT INTO plataforma.auditoria (tenant_id, acao, entidade, entidade_id, depois, request_id)
       VALUES ('${REFERENCIA}', '${acao}', 'superadmin', '${id}', ${depois === null ? 'NULL' : `'${depois}'`}, 'r-${id}');`;
    const comSessao = (s: string | null, sql: string): string[] =>
      linhas(rodarComo(banco.conexao, `${sessaoSql(s)}${sql}`, { papel: CONFIG }));
    const recusa = (s: string | null, sql: string, codigo: string, padrao: RegExp): void =>
      recusaDetalhada(banco.conexao, `${sessaoSql(s)}${sql}`, codigo, padrao, { papel: CONFIG });
    const recusaDetalhe = (s: string | null, sql: string, codigo: string, detalhe: string): void =>
      recusaComDetalhe(banco.conexao, `${sessaoSql(s)}${sql}`, codigo, detalhe, { papel: CONFIG });
    const perfilDe = (id: string): string =>
      um<{ p: string }>(`SELECT perfil AS p FROM plataforma.superadmin WHERE id = '${id}'`).p;
    const retratoEquipe = (): unknown =>
      consultar(
        banco.conexao,
        `SELECT id, nome, email, perfil, ativo, senha_hash, senha_temporaria_hash, updated_at
         FROM plataforma.superadmin ORDER BY id`,
      );
    const contaAuditoria = (): number =>
      um<{ n: number }>(`SELECT count(*)::int AS n FROM plataforma.auditoria`).n;

    const criarSql = (perfil: string, email: string, req = randomUUID()): string =>
      `SELECT plataforma.equipe_criar('Nova Ficticia', '${email}', '${perfil}', '${TEMP_1}', '${req}');`;
    const editarSql = (
      id: string,
      o: { nome?: string; perfil?: string; email?: string; atual?: string; de?: string; para?: string },
      req = randomUUID(),
    ): string =>
      `SELECT plataforma.equipe_editar('${id}', ${txt(o.nome ?? null)}, ${txt(o.perfil ?? null)}, ${txt(o.email ?? null)},
       ${txt(o.atual ?? null)}, ${txt(o.de ?? null)}, ${txt(o.para ?? null)}, '${req}');`;
    const situacaoSql = (id: string, ativo: boolean, req = randomUUID()): string =>
      `SELECT plataforma.equipe_situacao('${id}', ${ativo}, '${req}');`;
    const enviarSql = (id: string, hash = TEMP_1, req = randomUUID()): string =>
      `SELECT plataforma.equipe_enviar_senha_temporaria('${id}', '${hash}', '${req}');`;
    const perfisEditarSql = (perfil: string, matriz: object, req = randomUUID()): string =>
      `SELECT plataforma.perfis_editar('${perfil}', '${JSON.stringify(matriz)}', '${req}');`;

    beforeAll(() => {
      banco = criarBancoDeTeste();
      anteriores = pastaComMigracoesAntesDe('0110');
      migrar(banco.conexao, { pasta: anteriores.pasta, oficiais: false });
      permitirSetRole(banco.conexao);
      executar(
        banco.conexao,
        [
          membro(MASTER, 'master-0110@macuxi.teste', 'superadmin'),
          auditoriaSql('plataforma.superadmin.criar', MASTER, null),
          membro(MASTER_SEM_ORIGEM, 'semorigem-0110@macuxi.teste', 'superadmin'),
          membro(CRIADO_TELA, 'criado-0110@macuxi.teste', 'superadmin'),
          auditoriaSql('plataforma.equipe.criar', CRIADO_TELA, '{"perfil": "superadmin", "ativo": true}'),
          membro(PROMOVIDO_TELA, 'promovido-0110@macuxi.teste', 'superadmin'),
          auditoriaSql(
            'plataforma.equipe.criar',
            PROMOVIDO_TELA,
            '{"perfil": "consulta_equipe", "ativo": true}',
          ),
          auditoriaSql('plataforma.equipe.editar', PROMOVIDO_TELA, '{"perfil": "superadmin", "ativo": true}'),
          membro(ANALISTA, 'analista-0110@macuxi.teste', 'consulta_equipe'),
          membro(ANALISTA_2, 'analista2-0110@macuxi.teste', 'consulta_equipe'),
          fixturePlataforma(EMPRESA),
          `INSERT INTO plataforma.usuario (id, tenant_id, email, nome, senha_hash, perfil)
           VALUES ('${USUARIO_CLIENTE}', '${EMPRESA.id}', '${EMAIL_CLIENTE}', 'Cliente Ficticio', '${HASH}', 'administrador');`,
        ].join('\n'),
      );
      migrar(banco.conexao, { oficiais: false });
      sMaster = novaSessao(MASTER);
      sAdm = novaSessao(CRIADO_TELA);
      sAdm2 = novaSessao(PROMOVIDO_TELA);
      sAna = novaSessao(ANALISTA);
    });

    afterAll(() => {
      anteriores?.remover();
      banco?.remover();
    });

    it('estrutura: CHECK com administrador; perfil_permissao com a regra 5, RLS, sem GRANT, semeada com o padrão (48 pares)', () => {
      expect(() =>
        executar(
          banco.conexao,
          `UPDATE plataforma.superadmin SET perfil = 'dono' WHERE id = '${ANALISTA_2}';`,
        ),
      ).toThrow(/superadmin_perfil_check/);
      const colunas = consultar<{ c: string }>(
        banco.conexao,
        `SELECT column_name AS c FROM information_schema.columns
        WHERE table_schema = 'plataforma' AND table_name = 'perfil_permissao' ORDER BY ordinal_position`,
      ).map((r) => r.c);
      expect(colunas).toEqual(
        expect.arrayContaining(['id', 'tenant_id', 'created_at', 'updated_at', 'deleted_at', 'external_id']),
      );
      expect(colunas).toEqual(expect.arrayContaining(['perfil', 'assunto', 'verbo', 'permitido']));
      expect(
        um(`SELECT relrowsecurity AS rls FROM pg_class WHERE oid = 'plataforma.perfil_permissao'::regclass`),
      ).toEqual({ rls: true });
      for (const papel of ['macuxierp_app', 'macuxierp_worker', 'macuxierp_leitura', CONFIG])
        expect({
          papel,
          ...um<{ p: boolean }>(
            `SELECT has_table_privilege('${papel}', 'plataforma.perfil_permissao', 'SELECT, INSERT, UPDATE, DELETE') AS p`,
          ),
        }).toEqual({ papel, p: false });
      expect(
        consultar(
          banco.conexao,
          `SELECT perfil, count(*)::int AS n, count(*) FILTER (WHERE permitido)::int AS sim
           FROM plataforma.perfil_permissao WHERE tenant_id = '${REFERENCIA}' GROUP BY perfil ORDER BY perfil`,
        ),
      ).toEqual([
        { perfil: 'administrador', n: 24, sim: 24 },
        // Analista: ver nos 6 assuntos + criar, editar e inativar em usuarios_clientes (ADR §2)
        { perfil: 'consulta_equipe', n: 24, sim: 9 },
      ]);
      // D3 também no CHECK: nem o dono da tabela liga o par travado.
      expect(() =>
        executar(
          banco.conexao,
          `UPDATE plataforma.perfil_permissao SET permitido = true
          WHERE perfil = 'consulta_equipe' AND assunto = 'usuarios_plataforma' AND verbo = 'criar';`,
        ),
      ).toThrow(/perfil_permissao_trava_analista/);
    });

    it('privilégios: as do portal só para o macuxierp_config; as internas para ninguém; SECURITY DEFINER e search_path fixo', () => {
      for (const f of [...FUNCOES_PORTAL, ...FUNCOES_INTERNAS]) {
        const r = um<Record<string, unknown>>(
          `SELECT has_function_privilege('public', '${f}', 'EXECUTE') AS publico,
           has_function_privilege('macuxierp_app', '${f}', 'EXECUTE') AS app,
           has_function_privilege('macuxierp_worker', '${f}', 'EXECUTE') AS worker,
           has_function_privilege('macuxierp_leitura', '${f}', 'EXECUTE') AS leitura,
           has_function_privilege('${CONFIG}', '${f}', 'EXECUTE') AS config,
           (SELECT array_to_string(p.proconfig, ',') = 'search_path=pg_catalog, pg_temp'
              FROM pg_proc p WHERE p.oid = '${f}'::regprocedure) AS caminho`,
        );
        expect({ f, ...r }).toEqual({
          f,
          publico: false,
          app: false,
          worker: false,
          leitura: false,
          config: (FUNCOES_PORTAL as readonly string[]).includes(f),
          caminho: true,
        });
      }
      expect(
        consultar(
          banco.conexao,
          `SELECT p.oid::regprocedure::text AS f FROM pg_proc p
          WHERE p.oid IN (${FUNCOES_PORTAL.map((f) => `'${f}'::regprocedure`).join(', ')}) AND NOT p.prosecdef`,
        ),
      ).toEqual([]);
    });

    it('D1: o Master do operador e o sem origem na tela ficam Master; os criados ou promovidos pela tela viram administrador, com auditoria sem e-mail', () => {
      expect([MASTER, MASTER_SEM_ORIGEM, CRIADO_TELA, PROMOVIDO_TELA, ANALISTA].map(perfilDe)).toEqual([
        'superadmin',
        'superadmin',
        'administrador',
        'administrador',
        'consulta_equipe',
      ]);
      expect(
        consultar(
          banco.conexao,
          `SELECT entidade_id, superadmin_id, antes, depois, request_id FROM plataforma.auditoria
          WHERE acao = 'plataforma.equipe.migrar_perfil' ORDER BY entidade_id`,
        ),
      ).toEqual(
        [CRIADO_TELA, PROMOVIDO_TELA].map((id) => ({
          entidade_id: id,
          superadmin_id: null,
          antes: { perfil: 'superadmin' },
          depois: { perfil: 'administrador' },
          request_id: '0110',
        })),
      );
    });

    it('sessão: superadmin_sessao_por_token devolve o perfil e a matriz vigente (Master com tudo; coluna nova no fim)', () => {
      const eu = (s: string): { perfil: string; permissoes: Record<string, Record<string, boolean>> } =>
        um(`SELECT perfil, permissoes FROM plataforma.superadmin_sessao_por_token(${hashSql(s)})`);
      const master = eu(sMaster);
      expect(master.perfil).toBe('superadmin');
      expect(Object.values(master.permissoes).flatMap((v) => Object.values(v))).toEqual(Array(24).fill(true));
      const ana = eu(sAna);
      expect(ana.perfil).toBe('consulta_equipe');
      expect(ana.permissoes.usuarios_plataforma).toEqual({
        ver: true,
        criar: false,
        editar: false,
        inativar: false,
      });
      expect(ana.permissoes.usuarios_clientes).toEqual({
        ver: true,
        criar: true,
        editar: true,
        inativar: true,
      });
      expect(ana.permissoes.empresas).toEqual({ ver: true, criar: false, editar: false, inativar: false });
      expect(eu(sAdm).perfil).toBe('administrador');
      expect(
        um<{ c: string[] }>(
          `SELECT p.proargnames[1 + p.pronargs:] AS c FROM pg_proc p
          WHERE p.oid = 'plataforma.superadmin_sessao_por_token(plataforma.sha256_hex)'::regprocedure`,
        ).c,
      ).toEqual([
        'sessao_id',
        'superadmin_id',
        'nome',
        'deve_trocar_senha',
        'expira_em',
        'perfil',
        'permissoes',
        'segundo_fator_pendente',
        'totp_ativo',
      ]);
    });

    it('Master intocável pela tela (RN-CORE-53): nem o Master nem o Administrador editam, inativam, trocam e-mail ou mandam temporária a um Master; ninguém cria nem promove Master', () => {
      const antes = retratoEquipe();
      const n = contaAuditoria();
      for (const s of [sMaster, sAdm]) {
        for (const sql of [
          editarSql(MASTER_SEM_ORIGEM, { nome: 'Outro Nome' }),
          editarSql(MASTER_SEM_ORIGEM, {
            email: 'novo-master@macuxi.teste',
            atual: 'semorigem-0110@macuxi.teste',
            de: HMAC_DE,
            para: HMAC_PARA,
          }),
          situacaoSql(MASTER_SEM_ORIGEM, false),
          enviarSql(MASTER_SEM_ORIGEM),
          criarSql('superadmin', 'outro-master@macuxi.teste'),
          editarSql(ANALISTA_2, { perfil: 'superadmin' }),
        ])
          recusa(s, sql, 'MXS16', /trava da hierarquia/);
      }
      // o próprio Master pela tela também não (a própria conta e o perfil Master)
      recusa(sMaster, editarSql(MASTER, { nome: 'Eu Mesmo' }), 'MXS16', /trava da hierarquia/);
      recusa(sMaster, situacaoSql(MASTER, false), 'MXS16', /trava da hierarquia/);
      expect(retratoEquipe()).toEqual(antes);
      expect(contaAuditoria()).toBe(n);
    });

    it('hierarquia (RN-CORE-54, MXS16): o Administrador age sobre Administrador e Analista, nunca sobre si; subir de nível revoga as sessões do alvo', () => {
      recusa(sAdm, editarSql(CRIADO_TELA, { nome: 'Eu Mesmo' }), 'MXS16', /trava da hierarquia/);
      recusa(sAdm, situacaoSql(CRIADO_TELA, false), 'MXS16', /trava da hierarquia/);
      recusa(sAdm, enviarSql(CRIADO_TELA), 'MXS16', /trava da hierarquia/);
      comSessao(sAdm, editarSql(PROMOVIDO_TELA, { nome: 'Adm Dois Ficticio' }));
      comSessao(sAdm2, editarSql(CRIADO_TELA, { nome: 'Adm Um Ficticio' }));
      expect(um(`SELECT nome FROM plataforma.superadmin WHERE id = '${CRIADO_TELA}'`)).toEqual({
        nome: 'Adm Um Ficticio',
      });
      expect(um(`SELECT nome FROM plataforma.superadmin WHERE id = '${PROMOVIDO_TELA}'`)).toEqual({
        nome: 'Adm Dois Ficticio',
      });
      // Administrador cria Administrador e Analista
      const [novoAdm] = comSessao(sAdm, criarSql('administrador', 'novoadm-0110@macuxi.teste'));
      const [novaAna] = comSessao(sAdm, criarSql('consulta_equipe', 'novaana-0110@macuxi.teste'));
      expect([perfilDe(novoAdm!), perfilDe(novaAna!)]).toEqual(['administrador', 'consulta_equipe']);
      // Analista → Administrador: revoga as sessões do alvo (nova autenticação); a matriz do alvo muda na hora
      const sNova = novaSessao(novaAna!);
      comSessao(sAdm, editarSql(novaAna!, { perfil: 'administrador' }));
      expect(
        um(
          `SELECT count(*)::int AS n FROM plataforma.sessao_superadmin WHERE superadmin_id = '${novaAna}' AND revogada_em IS NULL`,
        ),
      ).toEqual({ n: 0 });
      recusa(
        sNova,
        'SELECT count(*) FROM plataforma.equipe_listar();',
        'MXS01',
        /sessão de superadmin inválida/,
      );
    });

    it('nível acima: o Administrador não age sobre Master nem concede Master; perfil fora da lista é 23514 perfil_invalido', () => {
      recusa(sAdm, editarSql(MASTER, { nome: 'X Ficticio' }), 'MXS16', /trava da hierarquia/);
      recusaDetalhe(sAdm, criarSql('dono', 'dono-0110@macuxi.teste'), '23514', 'perfil_invalido');
      recusaDetalhe(sAdm, editarSql(ANALISTA_2, { perfil: 'dono' }), '23514', 'perfil_invalido');
    });

    it('trava do Analista (D3): nunca cria, edita, inativa, troca e-mail ou manda temporária a conta da plataforma, nem com o Master tentando ligar', () => {
      const antes = retratoEquipe();
      const n = contaAuditoria();
      for (const sql of [
        criarSql('consulta_equipe', 'ana3-0110@macuxi.teste'),
        editarSql(ANALISTA_2, { nome: 'Outro Nome' }),
        editarSql(ANALISTA, { perfil: 'administrador' }),
        editarSql(ANALISTA_2, {
          email: 'x-0110@macuxi.teste',
          atual: 'analista2-0110@macuxi.teste',
          de: HMAC_DE,
          para: HMAC_PARA,
        }),
        situacaoSql(ANALISTA_2, false),
        enviarSql(ANALISTA_2),
      ])
        recusa(sAna, sql, 'MXS16', /trava da hierarquia/);
      recusaDetalhe(
        sMaster,
        perfisEditarSql('consulta_equipe', { usuarios_plataforma: { criar: true } }),
        '23514',
        'par_travado',
      );
      expect(retratoEquipe()).toEqual(antes);
      expect(contaAuditoria()).toBe(n);
      // o que o Analista faz: lista a equipe (sem o perfil dos outros), entra na empresa e cuida dos usuários do cliente
      const lista = comSessao(sAna, 'SELECT row_to_json(e) FROM plataforma.equipe_listar() e;').map(
        (l) => JSON.parse(l) as { perfil: string | null },
      );
      expect(lista.length).toBeGreaterThan(3);
      expect(lista.every((m) => m.perfil === null)).toBe(true);
      expect(comSessao(sAna, `SELECT (plataforma.empresa_ler('${EMPRESA.id}')) IS NOT NULL;`)).toEqual(['t']);
      expect(
        comSessao(sAna, `SELECT plataforma.empresa_usuarios_listar('${EMPRESA.id}') IS NOT NULL;`),
      ).toEqual(['t']);
      recusa(
        sAna,
        'SELECT plataforma.empresa_criar(NULL, NULL, NULL, NULL, NULL);',
        'MXS13',
        /sem permissão/,
      );
    });

    it('matriz lida a cada chamada (RN-CORE-55): o Master desliga e liga um par e a mesma sessão sente na próxima chamada; só o Master lê e edita Perfis', () => {
      const ler = `SELECT (plataforma.empresa_ler('${EMPRESA.id}')) IS NOT NULL;`;
      expect(comSessao(sAna, ler)).toEqual(['t']);
      const n = contaAuditoria();
      const req = randomUUID();
      const matriz = JSON.parse(
        comSessao(
          sMaster,
          perfisEditarSql('consulta_equipe', { empresas: { ver: false, criar: false } }, req),
        )[0]!,
      ) as Record<string, Record<string, boolean>>;
      expect(matriz.empresas).toEqual({ ver: false, criar: false, editar: false, inativar: false });
      recusa(sAna, ler, 'MXS13', /sem permissão/);
      // auditoria: só o par mudado (criar já era false); a repetição não grava
      expect(contaAuditoria()).toBe(n + 1);
      expect(
        um(`SELECT superadmin_id, entidade, antes, depois FROM plataforma.auditoria
           WHERE acao = 'plataforma.perfil.editar' AND request_id = '${req}'`),
      ).toEqual({
        superadmin_id: MASTER,
        entidade: 'perfil',
        antes: { perfil: 'consulta_equipe', pares: { 'empresas.ver': true } },
        depois: { perfil: 'consulta_equipe', pares: { 'empresas.ver': false } },
      });
      comSessao(sMaster, perfisEditarSql('consulta_equipe', { empresas: { ver: false } }, req));
      expect(contaAuditoria()).toBe(n + 1);
      comSessao(sMaster, perfisEditarSql('consulta_equipe', { empresas: { ver: true } }));
      expect(comSessao(sAna, ler)).toEqual(['t']);
      // o Administrador também segue a matriz (Notificações × ver)
      const notif = `SELECT count(*) >= 0 FROM plataforma.notificacoes_listar(NULL, 10);`;
      comSessao(sAdm, notif);
      comSessao(sMaster, perfisEditarSql('administrador', { notificacoes: { ver: false } }));
      recusa(sAdm, notif, 'MXS13', /sem permissão/);
      comSessao(sMaster, perfisEditarSql('administrador', { notificacoes: { ver: true } }));
      comSessao(sAdm, notif);
      // Perfis: só o Master; o Master não se edita; formato fechado
      for (const s of [sAdm, sAna]) {
        recusa(s, 'SELECT * FROM plataforma.perfis_ler();', 'MXS13', /sem permissão/);
        recusa(s, perfisEditarSql('consulta_equipe', { empresas: { ver: true } }), 'MXS13', /sem permissão/);
      }
      expect(comSessao(sMaster, 'SELECT count(*) FROM plataforma.perfis_ler();')).toEqual(['48']);
      recusaDetalhe(
        sMaster,
        perfisEditarSql('superadmin', { empresas: { ver: false } }),
        '23514',
        'perfil_invalido',
      );
      recusaDetalhe(
        sMaster,
        perfisEditarSql('administrador', { perfis: { ver: true } }),
        '23514',
        'permissao_invalida',
      );
      recusaDetalhe(
        sMaster,
        perfisEditarSql('administrador', { empresas: { apagar: true } }),
        '23514',
        'permissao_invalida',
      );
    });

    it('0159: criar usuário com recuperação exige o mesmo par da criação simples e respeita a matriz atual', () => {
      expect(consultar(banco.conexao,
        "SELECT assunto, verbo FROM plataforma.permissao_da_funcao() WHERE funcao = 'plataforma.empresa_usuario_criar_completo'",
      )).toEqual([{ assunto: 'usuarios_clientes', verbo: 'criar' }]);
      const sql = `SELECT plataforma.empresa_usuario_criar_completo(
        '${EMPRESA.id}', 'novo-0159@empresa.teste', 'Pessoa Ficticia', 'vendedor', '${HASH}',
        '{}', '${randomUUID()}', '1990-04-05', 'pessoal-0159@exemplo.invalid') IS NOT NULL;`;
      const direito = (criar: boolean) => perfisEditarSql('administrador', { usuarios_clientes: { criar } });
      recusa(null, sql, 'MXS01', /sessão/);
      comSessao(sMaster, direito(false));
      try {
        const antes = contaAuditoria();
        recusa(sAdm, sql, 'MXS13', /sem permissão/);
        expect(contaAuditoria()).toBe(antes);
      } finally {
        comSessao(sMaster, direito(true));
      }
      expect(comSessao(sAdm, sql)).toEqual(['t']);
    });

    it('toda função do /config que chama exigir_superadmin() tem par na permissao_da_funcao (nenhuma cai no padrão)', () => {
      const semPar = consultar<{ f: string }>(
        banco.conexao,
        `SELECT p.oid::regprocedure::text AS f FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
        WHERE p.prosrc ~ 'exigir_superadmin\\(\\)' AND ns.nspname NOT IN ('pg_catalog', 'information_schema')
          AND (ns.nspname || '.' || p.proname) NOT IN (SELECT funcao FROM plataforma.permissao_da_funcao())`,
      );
      expect(semPar).toEqual([]);
      // e a lista não tem nome solto (toda entrada existe)
      expect(
        consultar(
          banco.conexao,
          `SELECT m.funcao FROM plataforma.permissao_da_funcao() m
          WHERE NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
                             WHERE ns.nspname || '.' || p.proname = m.funcao)`,
        ),
      ).toEqual([]);
    });

    it('e-mail da equipe (RN-CORE-56): troca com e-mail atual e HMAC; MXS17, hmac_invalido e MXS15; auditoria só com HMAC', () => {
      const alvo = PROMOVIDO_TELA;
      const atual = 'promovido-0110@macuxi.teste';
      recusa(
        sAdm,
        editarSql(alvo, {
          email: 'novo-0110@macuxi.teste',
          atual: 'errado@macuxi.teste',
          de: HMAC_DE,
          para: HMAC_PARA,
        }),
        'MXS17',
        /divergente/,
      );
      recusaDetalhe(
        sAdm,
        editarSql(alvo, { email: 'novo-0110@macuxi.teste', atual, de: 'XYZ', para: HMAC_PARA }),
        '23514',
        'hmac_invalido',
      );
      recusaDetalhe(
        sAdm,
        editarSql(alvo, { email: 'sem-arroba', atual, de: HMAC_DE, para: HMAC_PARA }),
        '23514',
        'email_invalido',
      );
      recusa(
        sAdm,
        editarSql(alvo, { email: 'analista-0110@macuxi.teste', atual, de: HMAC_DE, para: HMAC_PARA }),
        'MXS15',
        /email_em_uso/,
      );
      const sessoes = um<{ n: number }>(
        `SELECT count(*)::int AS n FROM plataforma.sessao_superadmin WHERE superadmin_id = '${alvo}' AND revogada_em IS NULL`,
      ).n;
      const req = randomUUID();
      comSessao(
        sAdm,
        editarSql(alvo, { email: '  Novo-0110@Macuxi.TESTE ', atual, de: HMAC_DE, para: HMAC_PARA }, req),
      );
      expect(um(`SELECT email FROM plataforma.superadmin WHERE id = '${alvo}'`)).toEqual({
        email: 'novo-0110@macuxi.teste',
      });
      // repetição: nada muda (o e-mail atual já é outro, e não dá MXS17)
      comSessao(
        sAdm,
        editarSql(alvo, { email: 'novo-0110@macuxi.teste', atual, de: HMAC_DE, para: HMAC_PARA }, req),
      );
      expect(
        consultar(
          banco.conexao,
          `SELECT acao, superadmin_id, antes, depois FROM plataforma.auditoria WHERE request_id = '${req}'`,
        ),
      ).toEqual([
        {
          acao: 'plataforma.equipe.trocar_email',
          superadmin_id: CRIADO_TELA,
          antes: null,
          depois: { de_hmac: HMAC_DE, para_hmac: HMAC_PARA },
        },
      ]);
      // não revoga sessões
      expect(
        um<{ n: number }>(
          `SELECT count(*)::int AS n FROM plataforma.sessao_superadmin WHERE superadmin_id = '${alvo}' AND revogada_em IS NULL`,
        ).n,
      ).toBe(sessoes);
      // a auditoria da equipe mostra a troca sem o HMAC
      const ev = comSessao(
        sMaster,
        `SELECT row_to_json(a) FROM plataforma.equipe_auditoria() a WHERE a.request_id = '${req}';`,
      ).map((l) => JSON.parse(l) as Record<string, unknown>);
      expect(ev).toMatchObject([{ acao: 'plataforma.equipe.trocar_email', antes: null, depois: null }]);
    });

    it('e-mail do usuário do cliente (RN-CORE-56): a janela Editar lê o e-mail (auditado sem ele); troca com HMAC; 23505 e MXS17; a de 4 argumentos recusa email', () => {
      const editar = (patch: object, atual: string | null, req = randomUUID()): string =>
        `SELECT plataforma.empresa_usuario_editar('${EMPRESA.id}', '${USUARIO_CLIENTE}', '${JSON.stringify(patch)}',
         ${txt(atual)}, '${HMAC_DE}', '${HMAC_PARA}', '${req}');`;
      expect(
        comSessao(sAna, `SELECT plataforma.empresa_usuario_email('${EMPRESA.id}', '${USUARIO_CLIENTE}');`),
      ).toEqual([EMAIL_CLIENTE]);
      expect(
        um(
          `SELECT depois FROM plataforma.auditoria WHERE acao = 'plataforma.usuario.revelar_email' AND superadmin_id = '${ANALISTA}'`,
        ),
      ).toEqual({ depois: null });
      recusa(sAna, editar({ email: 'outro-0110@emp0110.teste' }, 'errado@x.teste'), 'MXS17', /divergente/);
      recusa(sAna, editar({ email: `adm@${EMPRESA.slug}.teste` }, EMAIL_CLIENTE), '23505', /email_em_uso/);
      const req = randomUUID();
      const r = JSON.parse(
        comSessao(
          sAna,
          editar({ email: 'Outro-0110@emp0110.teste', nome: 'Cliente Novo' }, EMAIL_CLIENTE, req),
        )[0]!,
      ) as Record<string, unknown>;
      expect(r).toMatchObject({ id: USUARIO_CLIENTE, nome: 'Cliente Novo' });
      expect(um(`SELECT email FROM plataforma.usuario WHERE id = '${USUARIO_CLIENTE}'`)).toEqual({
        email: 'outro-0110@emp0110.teste',
      });
      expect(
        consultar(
          banco.conexao,
          `SELECT tenant_id, acao, depois FROM plataforma.auditoria WHERE request_id = '${req}' ORDER BY acao`,
        ),
      ).toEqual([
        { tenant_id: EMPRESA.id, acao: 'plataforma.usuario.editar', depois: { campos: ['nome'] } },
        {
          tenant_id: EMPRESA.id,
          acao: 'plataforma.usuario.trocar_email',
          depois: { de_hmac: HMAC_DE, para_hmac: HMAC_PARA },
        },
      ]);
      recusa(
        sAna,
        `SELECT plataforma.empresa_usuario_editar('${EMPRESA.id}', '${USUARIO_CLIENTE}', '{"email": "y@y.teste"}', '${randomUUID()}');`,
        '23514',
        /campo fora da lista: email/,
      );
      // a de 4 argumentos (API anterior) segue para nome
      comSessao(
        sAna,
        `SELECT plataforma.empresa_usuario_editar('${EMPRESA.id}', '${USUARIO_CLIENTE}', '{"nome": "Cliente Velho"}', '${randomUUID()}');`,
      );
      expect(um(`SELECT nome FROM plataforma.usuario WHERE id = '${USUARIO_CLIENTE}'`)).toEqual({
        nome: 'Cliente Velho',
      });
    });

    it('temporária da equipe (RN-CORE-57 e 58): criar nasce sem senha conhecida e com a temporária de 24 h; enviar substitui, vale 24 h e é de uso único', () => {
      const req = randomUUID();
      const [id] = comSessao(sAdm, criarSql('consulta_equipe', 'temp-0110@macuxi.teste', req));
      const conta = (): Record<string, unknown> =>
        um(`SELECT senha_hash, senha_temporaria_hash AS temp, deve_trocar_senha AS troca,
                 senha_temporaria_expira_em - now() BETWEEN interval '23 hours 58 minutes' AND interval '24 hours' AS h24
            FROM plataforma.superadmin WHERE id = '${id}'`);
      const c = conta();
      expect(c).toMatchObject({ temp: TEMP_1, troca: true, h24: true });
      expect(c.senha_hash).toMatch(
        /^\$argon2id\$v=19\$m=65536,t=3,p=4\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/,
      );
      expect(c.senha_hash).not.toBe(TEMP_1);
      // repetição: mesmo id
      expect(comSessao(sAdm, criarSql('consulta_equipe', 'temp-0110@macuxi.teste', req))).toEqual([id]);
      // a API anterior (equipe_criar posicional com a senha exibida) segue criando
      const [velho] = comSessao(
        sAdm,
        `SELECT plataforma.equipe_criar('Velha Ficticia', 'velha-0110@macuxi.teste', 'consulta_equipe', '${TEMP_2}', '${randomUUID()}');`,
      );
      expect(perfilDe(velho!)).toBe('consulta_equipe');
      // uso único
      expect(
        linhas(
          rodarComo(banco.conexao, `SELECT plataforma.superadmin_consumir_temporaria('${id}');`, {
            papel: CONFIG,
          }),
        ),
      ).toEqual(['t']);
      expect(
        linhas(
          rodarComo(banco.conexao, `SELECT plataforma.superadmin_consumir_temporaria('${id}');`, {
            papel: CONFIG,
          }),
        ),
      ).toEqual(['f']);
      // enviar: substitui, 24 h, sem mexer na senha atual nem nas sessões
      const senhaAntes = conta().senha_hash;
      const sAlvo = novaSessao(id!);
      executar(
        banco.conexao,
        `UPDATE plataforma.superadmin SET deve_trocar_senha = false WHERE id = '${id}';`,
      );
      const reqEnvio = randomUUID();
      const [exp1] = comSessao(sAdm, enviarSql(id!, TEMP_1, reqEnvio));
      expect(exp1).toMatch(/^\d{4}-/);
      comSessao(sMaster, enviarSql(id!, TEMP_2));
      expect(conta()).toMatchObject({ temp: TEMP_2, h24: true, senha_hash: senhaAntes });
      expect(comSessao(sAlvo, 'SELECT count(*) > 0 FROM plataforma.equipe_listar();')).toEqual(['t']);
      // repetição do primeiro envio: devolve a validade gravada e não volta ao TEMP_1 nem audita de novo
      const n = contaAuditoria();
      comSessao(sAdm, enviarSql(id!, TEMP_1, reqEnvio));
      expect(conta()).toMatchObject({ temp: TEMP_2 });
      expect(contaAuditoria()).toBe(n);
      expect(um(`SELECT antes, depois FROM plataforma.auditoria WHERE request_id = '${reqEnvio}'`)).toEqual({
        antes: null,
        depois: { validade_horas: 24 },
      });
      // hash fora do argon2id e conta inativa
      recusaDetalhe(sAdm, enviarSql(id!, 'texto-puro'), '23514', 'hash_invalido');
      comSessao(sAdm, situacaoSql(id!, false));
      recusaDetalhe(sAdm, enviarSql(id!), '23514', 'alvo_inativo');
    });

    it('temporária do usuário do cliente (RN-CORE-57): 24 h, substitui, não mexe na senha nem nas sessões; inativo recusado', () => {
      const enviar = (hash: string, req = randomUUID()): string =>
        `SELECT plataforma.usuario_enviar_senha_temporaria('${EMPRESA.id}', '${USUARIO_CLIENTE}', '${hash}', '${req}');`;
      const estado = (): Record<string, unknown> =>
        um(`SELECT senha_hash, senha_temporaria_hash AS temp,
                 senha_temporaria_expira_em - now() BETWEEN interval '23 hours 58 minutes' AND interval '24 hours' AS h24
            FROM plataforma.usuario WHERE id = '${USUARIO_CLIENTE}'`);
      comSessao(sAna, enviar(TEMP_1));
      expect(estado()).toEqual({ senha_hash: HASH, temp: TEMP_1, h24: true });
      const req = randomUUID();
      comSessao(sAna, enviar(TEMP_2, req));
      expect(estado()).toEqual({ senha_hash: HASH, temp: TEMP_2, h24: true });
      expect(
        um(`SELECT tenant_id, superadmin_id, depois FROM plataforma.auditoria WHERE request_id = '${req}'`),
      ).toEqual({ tenant_id: EMPRESA.id, superadmin_id: ANALISTA, depois: { validade_horas: 24 } });
      executar(banco.conexao, `UPDATE plataforma.usuario SET ativo = false WHERE id = '${USUARIO_CLIENTE}';`);
      recusaDetalhe(sAna, enviar(TEMP_1), '23514', 'alvo_inativo');
      executar(banco.conexao, `UPDATE plataforma.usuario SET ativo = true WHERE id = '${USUARIO_CLIENTE}';`);
    });

    it('auditoria sem e-mail, senha nem hash (LGPD): nenhuma linha da 0110 leva "@" ou "$argon2"', () => {
      const vazamentos = consultar<{ acao: string }>(
        banco.conexao,
        `SELECT acao FROM plataforma.auditoria
        WHERE (acao LIKE 'plataforma.equipe.%' OR acao LIKE 'plataforma.perfil.%' OR acao LIKE 'plataforma.usuario.%')
          AND (coalesce(antes::text, '') || coalesce(depois::text, '') ~ '@|argon2')`,
      );
      expect(vazamentos).toEqual([]);
      expect(
        um<{ n: number }>(
          `SELECT count(*)::int AS n FROM plataforma.auditoria
          WHERE acao IN ('plataforma.equipe.trocar_email', 'plataforma.usuario.trocar_email',
                         'plataforma.equipe.enviar_senha_temporaria', 'plataforma.usuario.enviar_senha_temporaria')`,
        ).n,
      ).toBeGreaterThanOrEqual(4);
    });
  },
);
