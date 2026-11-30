/**
 * T-0143, migração 0105: plataforma.superadmin_confirmar_senha_recusada(p_motivo, p_acao, p_request_id). A API chama
 * quando a senha pedida antes de copiar uma chave de integração não confere ('senha') ou o limite estoura ('limite').
 * Audita plataforma.superadmin.confirmar_senha_recusada no tenant de referência, com {motivo, acao}, sem senha, hash,
 * IP nem e-mail. SECURITY DEFINER, EXECUTE só do macuxierp_config; sem sessão do /config, MXS01.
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
  PG_DISPONIVEL,
  permitirSetRole,
  recusaComDetalhe,
  recusaDetalhada,
  rodarComo,
  sessaoSql,
} from './apoio.ts';

const MIGRACAO = fileURLToPath(new URL('../migrations/0105_plataforma_confirmar_senha_recusada.sql', import.meta.url));
const FUNCAO = 'plataforma.superadmin_confirmar_senha_recusada(text, text, text)';
const ACAO_AUDITADA = 'plataforma.superadmin.confirmar_senha_recusada';
const CONFIG = 'macuxierp_config';
const PAPEIS = ['macuxierp_app', 'macuxierp_worker', 'macuxierp_leitura', CONFIG] as const;
const REFERENCIA = '00000000-0000-0000-0000-000000000000';
const SA = '5a000000-0000-4000-8000-000000001051';
/** Perfil Consulta (consulta_equipe, 0093), com troca de senha pendente: a confirmação vale para a própria conta. */
const SC = '5a000000-0000-4000-8000-000000001052';
const EMAIL_SA = 'sa0105@plataforma.teste';
const EMAIL_SC = 'sc0105@plataforma.teste';
const HASH = '$argon2id$v=19$m=65536,t=3,p=4$c2FsdDAxMDVmaWN0$aGFzaDAxMDVmaWN0aWNpbw';

interface Linha {
  tenant_id: string;
  usuario_id: string | null;
  superadmin_id: string;
  acao: string;
  entidade: string;
  entidade_id: string;
  antes: unknown;
  depois: unknown;
  request_id: string | null;
  texto: string;
}

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — confirmação de senha recusada (T-0143, 0105)', () => {
  let banco: BancoDeTeste;
  let sessao: string;
  let sessaoConsulta: string;

  const um = <T>(sql: string): T => consultar<T>(banco.conexao, sql)[0] as T;
  const chamada = (motivo: string | null, acao: string | null, req = 'req-0105'): string =>
    `SELECT plataforma.superadmin_confirmar_senha_recusada(${motivo === null ? 'NULL' : `'${motivo}'`},
       ${acao === null ? 'NULL' : `'${acao}'`}, '${req}');`;
  const comoConfig = (sql: string, s: string | null = sessao): string =>
    rodarComo(banco.conexao, `${sessaoSql(s)}${sql}`, { papel: CONFIG });
  const auditoria = (): Linha[] =>
    consultar<Linha>(
      banco.conexao,
      `SELECT tenant_id, usuario_id, superadmin_id, acao, entidade, entidade_id, antes, depois, request_id,
              a::text AS texto
         FROM plataforma.auditoria a WHERE acao = '${ACAO_AUDITADA}' ORDER BY created_at, id`,
    );

  beforeAll(() => {
    banco = criarBancoDeTeste();
    migrar(banco.conexao, { oficiais: false });
    permitirSetRole(banco.conexao);
    sessao = randomUUID();
    sessaoConsulta = randomUUID();
    const sessaoDe = (id: string, sa: string): string =>
      `INSERT INTO plataforma.sessao_superadmin (id, superadmin_id, token_hash, expira_em, ultimo_uso_em)
  VALUES ('${id}', '${sa}', encode(sha256(convert_to('${id}', 'UTF8')), 'hex'), now() + interval '8 hours', now());`;
    executar(
      banco.conexao,
      `INSERT INTO plataforma.superadmin (id, email, nome, senha_hash, deve_trocar_senha, ativo, perfil)
  VALUES ('${SA}', '${EMAIL_SA}', 'Administracao Ficticia', '${HASH}', false, true, 'superadmin'),
         ('${SC}', '${EMAIL_SC}', 'Consulta Ficticia', '${HASH}', true, true, 'consulta_equipe');
${sessaoDe(sessao, SA)}
${sessaoDe(sessaoConsulta, SC)}`,
    );
  });

  afterAll(() => banco?.remover());

  it('(a) EXECUTE só do macuxierp_config; SECURITY DEFINER com search_path fixo; retorno void', () => {
    const exec = (papel: string): boolean =>
      um<{ p: boolean }>(`SELECT has_function_privilege('${papel}', '${FUNCAO}', 'EXECUTE') AS p`).p;
    expect([...PAPEIS, 'public'].map(exec)).toEqual([false, false, false, true, false]);
    expect(
      um<{ definer: boolean; config: string[]; retorno: string }>(
        `SELECT prosecdef AS definer, proconfig AS config, prorettype::regtype::text AS retorno
           FROM pg_proc WHERE oid = '${FUNCAO}'::regprocedure`,
      ),
    ).toEqual({ definer: true, config: ['search_path=pg_catalog, pg_temp'], retorno: 'void' });
    for (const papel of ['macuxierp_app', 'macuxierp_worker', 'macuxierp_leitura']) {
      recusaDetalhada(banco.conexao, `${sessaoSql(sessao)}${chamada('senha', 'cadastros.entrada.credencial.copiar')}`,
        '42501', /permission denied/, { papel });
    }
    expect(auditoria()).toEqual([]);
  });

  it('(b) sem sessão do /config (ou com sessão inválida), MXS01 e nada auditado', () => {
    recusaDetalhada(banco.conexao, chamada('senha', 'cadastros.entrada.credencial.copiar'), 'MXS01',
      /sessão de superadmin inválida/, { papel: CONFIG });
    recusaDetalhada(banco.conexao, `${sessaoSql(randomUUID())}${chamada('limite', 'integracao-fdv.credencial.copiar')}`,
      'MXS01', /sessão de superadmin inválida/, { papel: CONFIG });
    expect(auditoria()).toEqual([]);
  });

  it('(c) grava motivo senha e limite no tenant de referência, com o autor e o request_id', () => {
    comoConfig(chamada('senha', 'cadastros.entrada.credencial.copiar', 'req-0105-senha'));
    comoConfig(chamada('limite', 'integracao-fdv.credencial.copiar', 'req-0105-limite'));
    expect(auditoria().map(({ texto: _texto, ...l }) => l)).toEqual([
      {
        tenant_id: REFERENCIA,
        usuario_id: null,
        superadmin_id: SA,
        acao: ACAO_AUDITADA,
        entidade: 'superadmin',
        entidade_id: SA,
        antes: null,
        depois: { motivo: 'senha', acao: 'cadastros.entrada.credencial.copiar' },
        request_id: 'req-0105-senha',
      },
      {
        tenant_id: REFERENCIA,
        usuario_id: null,
        superadmin_id: SA,
        acao: ACAO_AUDITADA,
        entidade: 'superadmin',
        entidade_id: SA,
        antes: null,
        depois: { motivo: 'limite', acao: 'integracao-fdv.credencial.copiar' },
        request_id: 'req-0105-limite',
      },
    ]);
  });

  it('(d) vale para o perfil Consulta com troca pendente (exigir_superadmin(true)): o autor é a própria conta', () => {
    comoConfig(chamada('senha', 'cadastros.entrada.credencial.copiar', 'req-0105-consulta'), sessaoConsulta);
    const ultima = auditoria().at(-1);
    expect({ superadmin_id: ultima?.superadmin_id, entidade_id: ultima?.entidade_id, req: ultima?.request_id }).toEqual({
      superadmin_id: SC,
      entidade_id: SC,
      req: 'req-0105-consulta',
    });
  });

  it('(e) a linha da auditoria não tem senha, hash, e-mail nem IP: o depois só leva {motivo, acao}', () => {
    const todas = auditoria();
    expect(todas.length).toBe(3);
    for (const l of todas) {
      expect(Object.keys(l.depois as object).sort()).toEqual(['acao', 'motivo']);
      expect(l.antes).toBeNull();
      for (const proibido of [HASH, 'argon2', 'senha_hash', EMAIL_SA, EMAIL_SC, '@', '"ip"']) {
        expect({ proibido, contem: l.texto.includes(proibido) }).toEqual({ proibido, contem: false });
      }
    }
  });

  it('(f) recusa motivo inválido e ação inválida com 23514, sem auditar', () => {
    const antes = auditoria().length;
    for (const motivo of [null, '', 'Senha', 'outro', 'senha ']) {
      recusaComDetalhe(banco.conexao, `${sessaoSql(sessao)}${chamada(motivo, 'cadastros.entrada.credencial.copiar')}`,
        '23514', 'motivo_invalido', { papel: CONFIG });
    }
    const longa = `a.${'b'.repeat(99)}`;
    for (const acao of [null, '', 'copiar', 'Cadastros.copiar', 'cadastros..copiar', '.cadastros.copiar',
      'cadastros.copiar.', 'cadastros.1copiar', 'cadastros.copiar senha', "cadastros.copiar''x", longa]) {
      recusaComDetalhe(banco.conexao, `${sessaoSql(sessao)}${chamada('senha', acao)}`, '23514', 'acao_invalida',
        { papel: CONFIG });
    }
    // no limite de 100 caracteres ainda vale
    comoConfig(chamada('senha', `a.${'b'.repeat(98)}`, 'req-0105-cem'));
    expect(auditoria().length).toBe(antes + 1);
  });

  it('(g) reexecutar a 0105 não muda a função, os privilégios nem a auditoria', () => {
    const retrato = (): unknown =>
      consultar(
        banco.conexao,
        `SELECT md5(pg_get_functiondef('${FUNCAO}'::regprocedure)) AS def, proacl::text AS acl,
                obj_description('${FUNCAO}'::regprocedure, 'pg_proc') AS comentario,
                (SELECT count(*) FROM plataforma.auditoria WHERE acao = '${ACAO_AUDITADA}') AS n
           FROM pg_proc WHERE oid = '${FUNCAO}'::regprocedure`,
      );
    const antes = retrato();
    executar(banco.conexao, readFileSync(MIGRACAO, 'utf8'));
    expect(retrato()).toEqual(antes);
    comoConfig(chamada('limite', 'cadastros.entrada.credencial.copiar', 'req-0105-depois'));
    expect(auditoria().at(-1)?.request_id).toBe('req-0105-depois');
  });
});
