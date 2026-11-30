/**
 * v0.3.33, migração 0092: plataforma.equipe_listar() lista a equipe Macuxi ERP (os superadmins não excluídos) por nome,
 * só leitura, para o menu "Acesso" do /config. situacao vem de ativo, bloqueado_ate e deve_trocar_senha; ultimo_acesso
 * de ultimo_acesso_em. Exige sessão de superadmin; só o macuxierp_config executa. Dados fictícios.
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
  falhaDetalhada,
  linhas,
  type PastaDeMigracoes,
  pastaComMigracoesAntesDe,
  PG_DISPONIVEL,
  permitirSetRole,
  rodarComo,
  rodarScript,
  sessaoSql,
  verboso,
} from './apoio.ts';

const SQL_0092 = readFileSync(
  fileURLToPath(new URL('../migrations/0092_plataforma_equipe_listar.sql', import.meta.url)),
  'utf8',
);
const CONFIG = 'macuxierp_config';
const FUNCAO = 'plataforma.equipe_listar()';
const HASH = '$argon2id$v=19$m=65536,t=3,p=4$c2FsdGZpY3RpY2lv$aGFzaGZpY3RpY2lv';
const ACESSO = '2026-11-27T14:00:00.000Z';

/** Nomes fora da ordem de inserção, para conferir a ordem por nome. */
const SA = {
  bruna: {
    id: '5a000000-0000-4000-8000-000000000921',
    nome: 'Bruna Ficticia',
    email: 'bruna-0092@plataforma.teste',
  },
  ana: {
    id: '5a000000-0000-4000-8000-000000000922',
    nome: 'Ana Ficticia',
    email: 'ana-0092@plataforma.teste',
  },
  caio: {
    id: '5a000000-0000-4000-8000-000000000923',
    nome: 'Caio Ficticio',
    email: 'caio-0092@plataforma.teste',
  },
  davi: {
    id: '5a000000-0000-4000-8000-000000000924',
    nome: 'Davi Ficticio',
    email: 'davi-0092@plataforma.teste',
  },
  edu: {
    id: '5a000000-0000-4000-8000-000000000925',
    nome: 'Edu Ficticio',
    email: 'edu-0092@plataforma.teste',
  },
  zeca: {
    id: '5a000000-0000-4000-8000-000000000926',
    nome: 'Zeca Excluido',
    email: 'zeca-0092@plataforma.teste',
  },
};
const SESSAO = randomUUID();

interface Membro {
  id: string;
  nome: string;
  email: string;
  situacao: string;
  ultimo_acesso: string | null;
}

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — equipe do /config (0092)', () => {
  let banco: BancoDeTeste;
  // A 0093 troca o retorno (perfil no fim): aqui vale a 0092 como foi aplicada; a 0093 tem o próprio teste.
  let anteriores: PastaDeMigracoes;

  const listar = (sessao: string | null = SESSAO): Membro[] =>
    linhas(
      rodarComo(banco.conexao, `${sessaoSql(sessao)}SELECT row_to_json(e) FROM ${FUNCAO} e;`, {
        papel: CONFIG,
      }),
    ).map((l) => JSON.parse(l) as Membro);

  beforeAll(() => {
    banco = criarBancoDeTeste();
    anteriores = pastaComMigracoesAntesDe('0093');
    migrar(banco.conexao, { pasta: anteriores.pasta, oficiais: false });
    permitirSetRole(banco.conexao);
    const ins = (
      k: keyof typeof SA,
      extra: {
        ativo?: boolean;
        troca?: boolean;
        bloqueado?: boolean;
        acesso?: boolean;
        excluido?: boolean;
      } = {},
    ): string => {
      // hora-fixa-ok: só marca a trava vigente (bloqueado_ate no futuro); nunca é comparado com o ACESSO.
      const trava = extra.bloqueado ? "now() + interval '1 hour'" : 'NULL';
      // hora-fixa-ok: só marca a exclusão (deleted_at preenchido); nunca é comparado com o ACESSO.
      const exclusao = extra.excluido ? 'now()' : 'NULL';
      return `
INSERT INTO plataforma.superadmin (id, email, nome, senha_hash, deve_trocar_senha, ativo, bloqueado_ate,
  ultimo_acesso_em, deleted_at)
  VALUES ('${SA[k].id}', '${SA[k].email}', '${SA[k].nome}', '${HASH}', ${extra.troca ?? false}, ${extra.ativo ?? true},
    ${trava}, ${extra.acesso ? `'${ACESSO}'` : 'NULL'}, ${exclusao});`;
    };
    executar(
      banco.conexao,
      // hora-fixa-ok: now() só deixa a sessão válida agora; nunca é comparado com o ACESSO.
      `${ins('bruna', { acesso: true })}${ins('ana', { troca: true })}${ins('caio', { ativo: false })}
${ins('davi', { bloqueado: true })}${ins('edu')}${ins('zeca', { excluido: true })}
INSERT INTO plataforma.sessao_superadmin (id, superadmin_id, token_hash, expira_em, ultimo_uso_em)
  VALUES ('${SESSAO}', '${SA.bruna.id}', encode(sha256(convert_to('${SESSAO}', 'UTF8')), 'hex'),
    now() + interval '8 hours', now());`,
    );
  });

  afterAll(() => {
    anteriores?.remover();
    banco?.remover();
  });

  it('o superadmin vê a equipe por nome, com situação e último acesso; o excluído fica fora', () => {
    const lista = listar();
    expect(lista.map((m) => m.nome)).toEqual([
      'Ana Ficticia',
      'Bruna Ficticia',
      'Caio Ficticio',
      'Davi Ficticio',
      'Edu Ficticio',
    ]);
    const por = Object.fromEntries(lista.map((m) => [m.id, m]));
    expect(por[SA.bruna.id]).toMatchObject({ email: SA.bruna.email, situacao: 'ativo' });
    expect(new Date(por[SA.bruna.id]?.ultimo_acesso ?? 0).toISOString()).toBe(ACESSO);
    expect(por[SA.ana.id]).toMatchObject({ situacao: 'troca_de_senha', ultimo_acesso: null });
    expect(por[SA.caio.id]?.situacao).toBe('inativo');
    expect(por[SA.davi.id]?.situacao).toBe('bloqueado');
    expect(por[SA.edu.id]?.situacao).toBe('ativo');
    expect(por[SA.zeca.id]).toBeUndefined();
    for (const m of lista)
      expect(Object.keys(m).sort()).toEqual(['email', 'id', 'nome', 'situacao', 'ultimo_acesso']);
  });

  it('sem sessão de superadmin: MXS01, sem e-mail na saída', () => {
    for (const sessao of [null, randomUUID()]) {
      const e = falhaDetalhada(() =>
        executar(banco.conexao, verboso(`${sessaoSql(sessao)}SELECT * FROM ${FUNCAO};`), { papel: CONFIG }),
      );
      expect(e.saida).toContain('MXS01');
      expect(e.saida).not.toMatch(/@plataforma\.teste/);
    }
  });

  it('PUBLIC, app, worker e leitura não executam; só o config; SECURITY DEFINER e search_path fixo', () => {
    const [r] = consultar<Record<string, unknown>>(
      banco.conexao,
      `SELECT has_function_privilege('public', '${FUNCAO}', 'EXECUTE') AS publico,
       has_function_privilege('macuxierp_app', '${FUNCAO}', 'EXECUTE') AS app,
       has_function_privilege('macuxierp_worker', '${FUNCAO}', 'EXECUTE') AS worker,
       has_function_privilege('macuxierp_leitura', '${FUNCAO}', 'EXECUTE') AS leitura,
       has_function_privilege('${CONFIG}', '${FUNCAO}', 'EXECUTE') AS config,
       (SELECT p.prosecdef AND array_to_string(p.proconfig, ',') = 'search_path=pg_catalog, pg_temp'
          FROM pg_proc p WHERE p.oid = '${FUNCAO}'::regprocedure) AS definicao`,
    );
    expect(r).toEqual({
      publico: false,
      app: false,
      worker: false,
      leitura: false,
      config: true,
      definicao: true,
    });
    for (const papel of ['macuxierp_app', 'macuxierp_worker', 'macuxierp_leitura']) {
      const e = falhaDetalhada(() =>
        executar(banco.conexao, `${sessaoSql(SESSAO)}SELECT * FROM ${FUNCAO};`, { papel }),
      );
      expect({ papel, mensagem: e.mensagem }).toMatchObject({
        papel,
        mensagem: expect.stringMatching(/permission denied/),
      });
    }
  });

  it('PO: sem senha, hash, segredo nem MFA no resultado; só leitura (não cria nem altera superadmin)', () => {
    const colunas = consultar<{ c: string }>(
      banco.conexao,
      `SELECT unnest(p.proargnames[1 + p.pronargs:]) AS c FROM pg_proc p WHERE p.oid = '${FUNCAO}'::regprocedure`,
    ).map((r) => r.c);
    expect(colunas).toEqual(['id', 'nome', 'email', 'situacao', 'ultimo_acesso']);
    expect(colunas.join(' ')).not.toMatch(/senha|hash|segredo|secret|mfa|totp|token/i);
    const retrato = (): unknown =>
      consultar(
        banco.conexao,
        `SELECT id, updated_at, ativo, deve_trocar_senha, falhas_login, ultimo_acesso_em, deleted_at
           FROM plataforma.superadmin ORDER BY id`,
      );
    const antes = retrato();
    listar();
    listar();
    expect(retrato()).toEqual(antes);
  });

  it('a 0092 reexecuta sem erro e mantém a lista', () => {
    rodarScript(banco.conexao, SQL_0092, { transacao: true });
    rodarScript(banco.conexao, SQL_0092, { transacao: true });
    expect(listar()).toHaveLength(5);
  });
});
