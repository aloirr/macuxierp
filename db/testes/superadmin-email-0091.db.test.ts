/**
 * v0.3.33, migração 0091: plataforma.superadmin_email_da_sessao() devolve o e-mail do superadmin da sessão para o Meu
 * perfil do /config (EuPlataforma.superadmin.email). exigir_superadmin(true) primeiro: aceita a troca de senha
 * pendente; sem sessão válida, MXS01. Superadmin excluído não devolve e-mail. Só o macuxierp_config executa. O e-mail
 * nunca aparece no erro. Dados fictícios.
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
  PG_DISPONIVEL,
  permitirSetRole,
  rodarComo,
  rodarScript,
  sessaoSql,
  verboso,
} from './apoio.ts';

const SQL_0091 = readFileSync(
  fileURLToPath(new URL('../migrations/0091_plataforma_superadmin_email_da_sessao.sql', import.meta.url)),
  'utf8',
);
const CONFIG = 'macuxierp_config';
const FUNCAO = 'plataforma.superadmin_email_da_sessao()';
const HASH = '$argon2id$v=19$m=65536,t=3,p=4$c2FsdGZpY3RpY2lv$aGFzaGZpY3RpY2lv';

/** ATIVO: sessão válida; TROCA: troca de senha pendente; EXCLUIDO: sessão válida, superadmin excluído depois. */
const SA = {
  ativo: {
    id: '5a000000-0000-4000-8000-000000000911',
    email: 'sa-ativo-0091@plataforma.teste',
    troca: false,
  },
  troca: { id: '5a000000-0000-4000-8000-000000000912', email: 'sa-troca-0091@plataforma.teste', troca: true },
  excluido: {
    id: '5a000000-0000-4000-8000-000000000913',
    email: 'sa-excluido-0091@plataforma.teste',
    troca: false,
  },
};
const SESSAO = { ativo: randomUUID(), troca: randomUUID(), excluido: randomUUID() };

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — e-mail do superadmin da sessão (0091)', () => {
  let banco: BancoDeTeste;

  const email = (sessao: string | null): string | undefined =>
    linhas(rodarComo(banco.conexao, `${sessaoSql(sessao)}SELECT ${FUNCAO};`, { papel: CONFIG }))[0];
  /** Erro esperado: MXS01, sem e-mail nenhum na saída. */
  const recusaMxs01 = (sessao: string | null): void => {
    const e = falhaDetalhada(() =>
      executar(banco.conexao, verboso(`${sessaoSql(sessao)}SELECT ${FUNCAO};`), { papel: CONFIG }),
    );
    expect(e.saida).toContain('MXS01');
    expect(e.mensagem).toMatch(/sessão de superadmin inválida/);
    expect(e.saida).not.toMatch(/@plataforma\.teste/);
  };

  beforeAll(() => {
    banco = criarBancoDeTeste();
    migrar(banco.conexao, { oficiais: false });
    permitirSetRole(banco.conexao);
    const chaves = ['ativo', 'troca', 'excluido'] as const;
    executar(
      banco.conexao,
      chaves
        .map(
          (k) => `
INSERT INTO plataforma.superadmin (id, email, nome, senha_hash, deve_trocar_senha, ativo)
  VALUES ('${SA[k].id}', '${SA[k].email}', 'Superadmin Ficticio', '${HASH}', ${SA[k].troca}, true);
INSERT INTO plataforma.sessao_superadmin (id, superadmin_id, token_hash, expira_em, ultimo_uso_em)
  VALUES ('${SESSAO[k]}', '${SA[k].id}', encode(sha256(convert_to('${SESSAO[k]}', 'UTF8')), 'hex'),
    now() + interval '8 hours', now());`,
        )
        .join(''),
    );
  });

  afterAll(() => banco?.remover());

  it('sessão de superadmin devolve o próprio e-mail; com troca de senha pendente também', () => {
    expect(email(SESSAO.ativo)).toBe(SA.ativo.email);
    expect(email(SESSAO.troca)).toBe(SA.troca.email);
  });

  it('sem sessão de superadmin: o erro da exigir_superadmin (MXS01), sem e-mail na mensagem', () => {
    recusaMxs01(null);
    recusaMxs01(randomUUID());
    recusaMxs01('nao-e-uuid');
  });

  it('superadmin excluído não devolve e-mail', () => {
    expect(email(SESSAO.excluido)).toBe(SA.excluido.email);
    executar(
      banco.conexao,
      `UPDATE plataforma.superadmin SET deleted_at = now() WHERE id = '${SA.excluido.id}';`,
    );
    recusaMxs01(SESSAO.excluido);
    // Os outros continuam.
    expect(email(SESSAO.ativo)).toBe(SA.ativo.email);
  });

  it('PUBLIC, app, worker e leitura não executam; só o config; SECURITY DEFINER e search_path fixo', () => {
    const [r] = consultar<Record<string, unknown>>(
      banco.conexao,
      `SELECT has_function_privilege('public', '${FUNCAO}', 'EXECUTE') AS publico,
       has_function_privilege('macuxierp_app', '${FUNCAO}', 'EXECUTE') AS app,
       has_function_privilege('macuxierp_worker', '${FUNCAO}', 'EXECUTE') AS worker,
       has_function_privilege('macuxierp_leitura', '${FUNCAO}', 'EXECUTE') AS leitura,
       has_function_privilege('${CONFIG}', '${FUNCAO}', 'EXECUTE') AS config,
       (SELECT p.prosecdef AND l.lanname = 'plpgsql'
               AND array_to_string(p.proconfig, ',') = 'search_path=pg_catalog, pg_temp'
          FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
          WHERE p.oid = '${FUNCAO}'::regprocedure) AS definicao`,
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
        executar(banco.conexao, `${sessaoSql(SESSAO.ativo)}SELECT ${FUNCAO};`, { papel }),
      );
      expect({ papel, mensagem: e.mensagem }).toMatchObject({
        papel,
        mensagem: expect.stringMatching(/permission denied/),
      });
    }
  });

  it('a 0091 reexecuta sem erro e mantém o resultado', () => {
    rodarScript(banco.conexao, SQL_0091, { transacao: true });
    rodarScript(banco.conexao, SQL_0091, { transacao: true });
    expect(email(SESSAO.ativo)).toBe(SA.ativo.email);
  });
});
