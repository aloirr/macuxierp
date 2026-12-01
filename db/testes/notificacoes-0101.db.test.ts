/**
 * v0.3.38, migração 0101 (T-0153; RN-CORE-48 a 50): sino de notificações do BKO. core.notificacao (uma linha por
 * empresa com o mesmo publicacao_id, só leitura para o app), core.notificacao_leitura ("lida" por usuário, o app
 * insere) e as funções do /config notificacao_publicar, notificacao_retirar e notificacoes_listar. Isolamento entre
 * empresas, leitura por usuário, publicação em todas as empresas ativas, idempotência, retirada e perfis. Dados
 * fictícios.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrar } from '../src/migrar.ts';
import {
  type BancoDeTeste,
  consultar,
  criarBancoDeTeste,
  executar,
  falha,
  linhas,
  PG_DISPONIVEL,
  permitirSetRole,
  privilegiosDe,
  recusaDetalhada,
  rodarComo,
  sessaoSql,
} from './apoio.ts';
import { fixtureModulos, fixturePlataforma, hashSql, novoTenant } from './fixture.ts';

const CONFIG = 'macuxierp_config';
const APP = 'macuxierp_app';
const HASH = '$argon2id$v=19$m=65536,t=3,p=4$c2FsdGZpY3RpY2lv$aGFzaGZpY3RpY2lv';
const ADM = '5a000000-0000-4000-8000-000000001011';
const CONSULTA = '5a000000-0000-4000-8000-000000001012';
const FUNCOES = [
  'plataforma.notificacao_publicar(uuid, text, text, text, text, uuid, text)',
  'plataforma.notificacao_retirar(uuid, text)',
  'plataforma.notificacoes_listar(text, integer)',
] as const;
const txt = (v: string | null): string => (v === null ? 'NULL' : `'${v.replace(/'/g, "''")}'`);

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — sino de notificações (0101, T-0153)', () => {
  let banco: BancoDeTeste;
  let sAdm: string;
  let sConsulta: string;
  const A = novoTenant('sino-a');
  const B = novoTenant('sino-b');
  const S = novoTenant('sino-suspensa');
  const U2 = randomUUID(); // segundo usuário da empresa A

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
  const comSessao = (s: string | null, sql: string): string[] =>
    linhas(rodarComo(banco.conexao, `${sessaoSql(s)}${sql}`, { papel: CONFIG }));
  const recusa = (s: string | null, sql: string, codigo: string, padrao: RegExp): void =>
    recusaDetalhada(banco.conexao, `${sessaoSql(s)}${sql}`, codigo, padrao, { papel: CONFIG });
  const publicarSql = (
    pub: string,
    destino: string | null,
    campos: { tipo?: string; titulo?: string; texto?: string | null; link?: string | null } = {},
  ): string =>
    `SELECT plataforma.notificacao_publicar('${pub}', ${txt(campos.tipo ?? 'versao')}, ${txt(
      campos.titulo ?? 'Macuxi ERP v0.3.38',
    )}, ${txt(campos.texto === undefined ? 'Novidades da versão.' : campos.texto)}, ${txt(
      campos.link === undefined ? '/notificacoes' : campos.link,
    )}, ${destino === null ? 'NULL' : `'${destino}'`}, '${randomUUID()}');`;
  const publicar = (pub: string, destino: string | null, campos = {}): number =>
    Number(comSessao(sAdm, publicarSql(pub, destino, campos))[0]);
  const retirar = (pub: string): number =>
    Number(comSessao(sAdm, `SELECT plataforma.notificacao_retirar('${pub}', '${randomUUID()}');`)[0]);
  const linhasDa = (pub: string): { tenant_id: string; deleted_at: string | null }[] =>
    consultar(
      banco.conexao,
      `SELECT tenant_id, deleted_at FROM core.notificacao WHERE publicacao_id = '${pub}'`,
    );
  const idEm = (pub: string, tenant: string): string =>
    um<{ id: string }>(
      `SELECT id FROM core.notificacao WHERE publicacao_id = '${pub}' AND tenant_id = '${tenant}'`,
    ).id;
  /** Não lidas do usuário (a consulta da API do core): vivas, sem leitura do usuário. */
  const naoLidas = (tenant: string, usuario: string): number =>
    consultar<{ n: number }>(
      banco.conexao,
      `SELECT count(*)::int AS n FROM core.notificacao n
        WHERE n.deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM core.notificacao_leitura l
          WHERE l.notificacao_id = n.id AND l.usuario_id = '${usuario}')`,
      { papel: APP, tenant },
    )[0]!.n;
  const marcarSql = (notificacao: string, usuario: string): string =>
    `INSERT INTO core.notificacao_leitura (tenant_id, notificacao_id, usuario_id)
       VALUES (plataforma.tenant_atual(), '${notificacao}', '${usuario}') ON CONFLICT DO NOTHING;`;

  beforeAll(() => {
    banco = criarBancoDeTeste();
    migrar(banco.conexao, { oficiais: false });
    permitirSetRole(banco.conexao);
    executar(
      banco.conexao,
      `${[A, B, S].map((t) => fixturePlataforma(t) + fixtureModulos(t)).join('\n')}
       UPDATE plataforma.tenant SET situacao = 'suspenso' WHERE id = '${S.id}';
       INSERT INTO plataforma.usuario (id, tenant_id, email, nome, senha_hash, perfil)
         VALUES ('${U2}', '${A.id}', 'u2@sino-a.teste', 'Usuario Dois', '${HASH}', 'faturista');
       INSERT INTO plataforma.superadmin (id, email, nome, senha_hash, deve_trocar_senha, ativo, perfil)
         VALUES ('${ADM}', 'adm-0101@example.com', 'Adm Ficticio', '${HASH}', false, true, 'superadmin'),
                ('${CONSULTA}', 'consulta-0101@example.com', 'Consulta Ficticia', '${HASH}', false, true,
                 'consulta_equipe');`,
    );
    sAdm = novaSessao(ADM);
    sConsulta = novaSessao(CONSULTA);
  });

  afterAll(() => {
    banco?.remover();
  });

  it('estrutura: colunas comuns, RLS ligada nas duas tabelas e privilégios (app só lê a notificação)', () => {
    for (const t of ['core.notificacao', 'core.notificacao_leitura']) {
      expect(um(`SELECT relrowsecurity AS rls FROM pg_class WHERE oid = '${t}'::regclass`)).toEqual({
        rls: true,
      });
      const colunas = consultar<{ c: string }>(
        banco.conexao,
        `SELECT column_name AS c FROM information_schema.columns
          WHERE table_schema || '.' || table_name = '${t}'
            AND column_name IN ('id', 'tenant_id', 'created_at', 'updated_at', 'deleted_at', 'external_id')`,
      );
      expect(colunas).toHaveLength(6);
    }
    expect(privilegiosDe(banco.conexao, APP, 'core.notificacao')).toBe('S');
    expect(privilegiosDe(banco.conexao, APP, 'core.notificacao_leitura')).toBe('SI');
    expect(privilegiosDe(banco.conexao, 'macuxierp_worker', 'core.notificacao')).toBe('S');
    expect(privilegiosDe(banco.conexao, 'macuxierp_leitura', 'core.notificacao_leitura')).toBe('S');
  });

  it('privilégios: as funções só para o macuxierp_config, SECURITY DEFINER e search_path fixo', () => {
    for (const f of FUNCOES) {
      expect({
        f,
        ...um<Record<string, unknown>>(
          `SELECT has_function_privilege('public', '${f}', 'EXECUTE') AS publico,
             has_function_privilege('${APP}', '${f}', 'EXECUTE') AS app,
             has_function_privilege('macuxierp_worker', '${f}', 'EXECUTE') AS worker,
             has_function_privilege('${CONFIG}', '${f}', 'EXECUTE') AS config,
             p.prosecdef AS definer, array_to_string(p.proconfig, ',') AS caminho
             FROM pg_proc p WHERE p.oid = '${f}'::regprocedure`,
        ),
      }).toEqual({
        f,
        publico: false,
        app: false,
        worker: false,
        config: true,
        definer: true,
        caminho: 'search_path=pg_catalog, pg_temp',
      });
    }
  });

  it('RN-CORE-49: publicar em "todas" cria uma linha por empresa ativa (a suspensa e a de referência ficam fora)', () => {
    const pub = randomUUID();
    expect(publicar(pub, null)).toBe(2);
    expect(
      linhasDa(pub)
        .map((l) => l.tenant_id)
        .sort(),
    ).toEqual([A.id, B.id].sort());
    const [aud] = consultar<{ depois: unknown; superadmin_id: string; tenant_id: string }>(
      banco.conexao,
      `SELECT depois, superadmin_id, tenant_id FROM plataforma.auditoria
        WHERE acao = 'plataforma.notificacao.publicar' AND entidade_id = '${pub}'`,
    );
    expect(aud).toEqual({
      depois: { tipo: 'versao', tenant_id: null, empresas: 2 },
      superadmin_id: ADM,
      tenant_id: '00000000-0000-0000-0000-000000000000',
    });
  });

  it('RN-CORE-49: publicar numa empresa grava só nela; a suspensa pode receber; inexistente = P0002', () => {
    const pub = randomUUID();
    expect(publicar(pub, S.id)).toBe(1);
    expect(linhasDa(pub).map((l) => l.tenant_id)).toEqual([S.id]);
    recusa(sAdm, publicarSql(randomUUID(), randomUUID()), 'P0002', /empresa não encontrada/);
  });

  it('RN-CORE-49: idempotente por publicacao_id (a repetição não duplica e devolve a contagem existente)', () => {
    const pub = randomUUID();
    expect(publicar(pub, null)).toBe(2);
    expect(publicar(pub, null, { titulo: 'Outro título' })).toBe(2);
    expect(publicar(pub, A.id)).toBe(2);
    expect(linhasDa(pub)).toHaveLength(2);
    expect(
      um<{ n: number }>(
        `SELECT count(*)::int AS n FROM plataforma.auditoria
          WHERE acao = 'plataforma.notificacao.publicar' AND entidade_id = '${pub}'`,
      ).n,
    ).toBe(1);
  });

  it('RN-CORE-49: tipo, título (1..80), texto (até 280) e link (/... ou https://) inválidos = 23514, sem gravar', () => {
    for (const campos of [
      { tipo: 'pendencia' },
      { titulo: '   ' },
      { titulo: 'x'.repeat(81) },
      { texto: 'x'.repeat(281) },
      { link: 'http://exemplo.com' },
      { link: 'javascript:alert(1)' },
    ]) {
      const pub = randomUUID();
      recusa(sAdm, publicarSql(pub, A.id, campos), '23514', /notificacao_|check/);
      expect(linhasDa(pub)).toEqual([]);
    }
    const pub = randomUUID();
    expect(
      publicar(pub, A.id, { titulo: 'x'.repeat(80), texto: null, link: 'https://macuxifdv.com.br' }),
    ).toBe(1);
    expect(um(`SELECT texto, link FROM core.notificacao WHERE publicacao_id = '${pub}'`)).toEqual({
      texto: '',
      link: 'https://macuxifdv.com.br',
    });
  });

  it('RN-CORE-49: não superadmin não publica nem retira (MXS13 e MXS01), sem gravar; o Analista lista (0110)', () => {
    const pub = randomUUID();
    recusa(sConsulta, publicarSql(pub, null), 'MXS13', /perfil de plataforma sem permissão/);
    recusa(null, publicarSql(pub, null), 'MXS01', /sessão de superadmin inválida/);
    recusa(sConsulta, `SELECT plataforma.notificacao_retirar('${pub}', 'r1');`, 'MXS13', /sem permissão/);
    // Desde a 0110 (T-0165, ADR 0012 §1-C §2), o Analista vê as notificações (Notificações × ver no padrão da matriz).
    rodarComo(
      banco.conexao,
      `${sessaoSql(sConsulta)}SELECT * FROM plataforma.notificacoes_listar(NULL, 10);`,
      {
        papel: CONFIG,
      },
    );
    expect(linhasDa(pub)).toEqual([]);
    // O app não chama as funções do /config.
    expect(
      falha(() => executar(banco.conexao, publicarSql(pub, null), { papel: APP, tenant: A.id })),
    ).toMatch(/permission denied/);
  });

  it('RN-CORE-49: o app não insere, não edita nem apaga notificação; o comunicado publicado não é editado', () => {
    const pub = randomUUID();
    publicar(pub, A.id);
    const id = idEm(pub, A.id);
    expect(
      falha(() =>
        executar(
          banco.conexao,
          `INSERT INTO core.notificacao (tenant_id, publicacao_id, tipo, titulo)
             VALUES ('${A.id}', gen_random_uuid(), 'aviso', 'Falso');`,
          { papel: APP, tenant: A.id },
        ),
      ),
    ).toMatch(/permission denied/);
    for (const sql of [
      `UPDATE core.notificacao SET titulo = 'Editado' WHERE id = '${id}';`,
      `DELETE FROM core.notificacao WHERE id = '${id}';`,
    ])
      expect(falha(() => executar(banco.conexao, sql, { papel: APP, tenant: A.id }))).toMatch(
        /permission denied/,
      );
    // Nem o dono edita o conteúdo publicado (gatilho notificacao_sem_edicao).
    expect(
      falha(() =>
        executar(banco.conexao, `UPDATE core.notificacao SET titulo = 'Editado' WHERE id = '${id}';`),
      ),
    ).toMatch(/não é editado/);
  });

  it('RN-CORE-50: isolamento entre empresas — A não vê nem marca a notificação de B (23503)', () => {
    const pub = randomUUID();
    publicar(pub, B.id);
    const deB = idEm(pub, B.id);
    expect(
      consultar(banco.conexao, `SELECT id FROM core.notificacao WHERE id = '${deB}'`, {
        papel: APP,
        tenant: A.id,
      }),
    ).toEqual([]);
    expect(
      consultar(banco.conexao, `SELECT tenant_id FROM core.notificacao`, { papel: APP, tenant: A.id }).every(
        (l) => l.tenant_id === A.id,
      ),
    ).toBe(true);
    expect(consultar(banco.conexao, `SELECT id FROM core.notificacao`, { papel: APP, tenant: null })).toEqual(
      [],
    );
    expect(
      falha(() => executar(banco.conexao, marcarSql(deB, A.usuario), { papel: APP, tenant: A.id })),
    ).toMatch(/notificacao_leitura_notificacao_fk/);
    // Nem gravando a leitura com o tenant de B (RLS).
    expect(
      falha(() =>
        executar(
          banco.conexao,
          `INSERT INTO core.notificacao_leitura (tenant_id, notificacao_id, usuario_id)
             VALUES ('${B.id}', '${deB}', '${B.usuario}');`,
          { papel: APP, tenant: A.id },
        ),
      ),
    ).toMatch(/row-level security/);
    expect(
      um<{ n: number }>(
        `SELECT count(*)::int AS n FROM core.notificacao_leitura WHERE notificacao_id = '${deB}'`,
      ).n,
    ).toBe(0);
  });

  it('RN-CORE-50: "lida" é por usuário — o usuário 2 continua com a não lida; repetir não duplica', () => {
    const pub = randomUUID();
    publicar(pub, A.id);
    const id = idEm(pub, A.id);
    const antes1 = naoLidas(A.id, A.usuario);
    const antes2 = naoLidas(A.id, U2);
    executar(banco.conexao, marcarSql(id, A.usuario) + marcarSql(id, A.usuario), {
      papel: APP,
      tenant: A.id,
    });
    expect(naoLidas(A.id, A.usuario)).toBe(antes1 - 1);
    expect(naoLidas(A.id, U2)).toBe(antes2);
    expect(
      um<{ n: number }>(
        `SELECT count(*)::int AS n FROM core.notificacao_leitura WHERE notificacao_id = '${id}'`,
      ).n,
    ).toBe(1);
    // Usuário de outra empresa não marca na empresa A (FK composta).
    expect(
      falha(() => executar(banco.conexao, marcarSql(id, B.usuario), { papel: APP, tenant: A.id })),
    ).toMatch(/notificacao_leitura_usuario_fk/);
  });

  it('RN-CORE-49 e 50: retirar some da contagem de não lidas e da de empresas; repetir devolve 0; inexistente = P0002', () => {
    const pub = randomUUID();
    publicar(pub, null);
    const antes = naoLidas(A.id, U2);
    expect(retirar(pub)).toBe(2);
    expect(naoLidas(A.id, U2)).toBe(antes - 1);
    expect(linhasDa(pub).every((l) => l.deleted_at !== null)).toBe(true);
    expect(retirar(pub)).toBe(0);
    expect(publicar(pub, null)).toBe(2); // republicar a chave retirada não a revive
    expect(linhasDa(pub).every((l) => l.deleted_at !== null)).toBe(true);
    recusa(
      sAdm,
      `SELECT plataforma.notificacao_retirar('${randomUUID()}', 'r1');`,
      'P0002',
      /não encontrada/,
    );
    const [item] = comSessao(sAdm, `SELECT row_to_json(x) FROM plataforma.notificacoes_listar(NULL, 201) x;`)
      .map((l) => JSON.parse(l) as { publicacao_id: string; empresas: number; retirada: boolean })
      .filter((x) => x.publicacao_id === pub);
    expect(item).toMatchObject({ empresas: 0, retirada: true });
  });

  it('RN-CORE-49: listar dá uma linha por publicação, da mais nova para a mais antiga, com cursor estável', () => {
    const pubs = [randomUUID(), randomUUID(), randomUUID()];
    for (const p of pubs) publicar(p, null);
    // Mesmo instante em duas publicações: o desempate é o publicacao_id.
    executar(
      banco.conexao,
      `ALTER TABLE core.notificacao DISABLE TRIGGER notificacao_sem_edicao;
       UPDATE core.notificacao SET publicado_em = '2099-01-01T00:00:00.123456Z' WHERE publicacao_id IN ('${pubs[0]}', '${pubs[1]}');
       UPDATE core.notificacao SET publicado_em = '2098-01-01T00:00:00Z' WHERE publicacao_id = '${pubs[2]}';
       ALTER TABLE core.notificacao ENABLE TRIGGER notificacao_sem_edicao;`,
    );
    type Item = { publicacao_id: string; empresas: number; retirada: boolean; cursor: string; tipo: string };
    const pagina = (cursor: string | null, limite: number): Item[] =>
      comSessao(
        sAdm,
        `SELECT row_to_json(x) FROM plataforma.notificacoes_listar(${txt(cursor)}, ${limite}) x;`,
      ).map((l) => JSON.parse(l) as Item);
    const todas = pagina(null, 201);
    expect(new Set(todas.map((x) => x.publicacao_id)).size).toBe(todas.length);
    const esperado = [...pubs.slice(0, 2)].sort().reverse().concat(pubs[2]!);
    expect(todas.slice(0, 3).map((x) => x.publicacao_id)).toEqual(esperado);
    expect(todas[0]).toMatchObject({ empresas: 2, retirada: false, tipo: 'versao' });
    // Página a página (limite 1) dá a mesma ordem, sem repetir nem pular.
    const vistas: string[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < todas.length + 1; i++) {
      const p = pagina(cursor, 1);
      if (p.length === 0) break;
      vistas.push(p[0]!.publicacao_id);
      cursor = p[0]!.cursor;
    }
    expect(vistas).toEqual(todas.map((x) => x.publicacao_id));
    recusa(sAdm, `SELECT * FROM plataforma.notificacoes_listar('abc', 10);`, '23514', /cursor inválido/);
  });
});
