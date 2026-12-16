/**
 * Testes de banco da migração 0158 (recuperação unificada com data de nascimento, e-mail de recuperação,
 * trava brute-force 5 falhas / 15 min, conta permanente superadmin@macuxifdv.com.br e credencial unificada ERP <-> Mail).
 * Dados 100% fictícios.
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
  tabelasDos,
} from './apoio.ts';
import { fixturePlataforma, novoTenant } from './fixture.ts';

const MIGRACAO_0158 = fileURLToPath(
  new URL('../migrations/0158_recuperacao_unificada_data_nascimento_mail.sql', import.meta.url),
);
const CONFIG = 'macuxierp_config';
const MAIL = 'macuxierp_mail';
const APP = 'macuxierp_app';
const HASH_1 = '$argon2id$v=19$m=65536,t=3,p=4$c2FsdGZpY3RpY2lvMQ$aGFzaGZpY3RpY2lvMQ';
const HASH_2 = '$argon2id$v=19$m=65536,t=3,p=4$c2FsdGZpY3RpY2lvMg$aGFzaGZpY3RpY2lvMg';
const HASH_3 = '$argon2id$v=19$m=65536,t=3,p=4$c2FsdGZpY3RpY2lvMw$aGFzaGZpY3RpY2lvMw';
const HASH_TEMP = '$argon2id$v=19$m=65536,t=3,p=4$dGVtcG9yYXJpYTE1OA$aGFzaHRlbXBvcmFyaWExNTg';
const SA_MASTER = '5a000000-0000-4000-8000-000000000158';
const T1 = novoTenant('rec-0158-a');

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — recuperação unificada e conta permanente (0158)', () => {
  let banco: BancoDeTeste;
  let preMaster: string;

  const um = <T>(sql: string) => consultar<T>(banco.conexao, sql)[0];

  beforeAll(() => {
    banco = criarBancoDeTeste();
    migrar(banco.conexao, { oficiais: false });
    rodarScript(banco.conexao, fixturePlataforma(T1), { transacao: true });
    executar(
      banco.conexao,
      `INSERT INTO plataforma.superadmin (id, email, nome, senha_hash, deve_trocar_senha, ativo, perfil, data_nascimento)
       VALUES ('${SA_MASTER}', 'superadmin@macuxifdv.com.br', 'Superadmin Ficticio', '${HASH_1}', false, true, 'superadmin', '1990-05-15');`,
    );
    // Simula caixa compartilhada legada com mensagem e thread antes de reexecutar a 0158
    const cxId = randomUUID();
    const thId = randomUUID();
    const msgId = randomUUID();
    executar(
      banco.conexao,
      `INSERT INTO mail.caixa_compartilhada (id, nome, email, ativa)
       VALUES ('${cxId}', 'Superadmin Caixa', 'superadmin@macuxifdv.com.br', true);
       INSERT INTO mail.thread (id, caixa_compartilhada_id, assunto, assunto_normalizado, total_mensagens)
       VALUES ('${thId}', '${cxId}', 'Assunto migrado', 'assunto migrado', 1);
       INSERT INTO mail.mensagem (id, thread_id, caixa_compartilhada_id, direcao, remetente_email, assunto, corpo_texto)
       VALUES ('${msgId}', '${thId}', '${cxId}', 'entrada', 'externo@exemplo.invalid', 'Assunto migrado', 'Corpo migrado');`,
    );
    // Reexecuta 0158 (idempotente) para promover superadmin@macuxifdv.com.br de caixa compartilhada para conta permanente
    executar(banco.conexao, readFileSync(MIGRACAO_0158, 'utf8'));
    executar(banco.conexao, readFileSync(MIGRACAO_0158, 'utf8'));

    const sId = randomUUID();
    const tok = randomUUID().replace(/-/g, '') + randomUUID().replace(/-/g, '');
    executar(
      banco.conexao,
      `INSERT INTO plataforma.sessao_superadmin (id, superadmin_id, token_hash, expira_em, ultimo_uso_em)
       VALUES ('${sId}', '${SA_MASTER}', '${tok}', now() + interval '4 hours', now());`,
    );
    preMaster = sessaoSql(sId);
  });

  afterAll(() => banco?.remover());

  it('(a) promove superadmin@macuxifdv.com.br de caixa compartilhada para conta permanente e bloqueia inativação/exclusão', () => {
    const sa = um<{ permanente: boolean }>(`SELECT permanente FROM plataforma.superadmin WHERE id = '${SA_MASTER}'`);
    expect(sa?.permanente).toBe(true);

    const conta = um<{ id: string; permanente: boolean; ativa: boolean }>(
      `SELECT id, permanente, ativa FROM mail.conta WHERE lower(email) = 'superadmin@macuxifdv.com.br' AND deleted_at IS NULL`,
    );
    expect(conta?.permanente).toBe(true);
    expect(conta?.ativa).toBe(true);

    const cxAtiva = um<{ n: number }>(
      `SELECT count(*)::int AS n FROM mail.caixa_compartilhada WHERE lower(email) = 'superadmin@macuxifdv.com.br' AND deleted_at IS NULL`,
    );
    expect(cxAtiva?.n).toBe(0);

    const threadsMovidas = um<{ n: number }>(
      `SELECT count(*)::int AS n FROM mail.thread WHERE conta_id = '${conta!.id}'::uuid AND caixa_compartilhada_id IS NULL`,
    );
    expect(threadsMovidas?.n).toBe(1);

    // Bloqueia inativar via plataforma.mail_conta_atualizar e via UPDATE direto
    recusaDetalhada(
      banco.conexao,
      `${preMaster}SELECT plataforma.mail_conta_atualizar('${conta!.id}'::uuid, NULL, NULL, NULL, false, 'req-perm-1');`,
      '23514',
      /permanente/,
      { papel: CONFIG },
    );
    recusaDetalhada(
      banco.conexao,
      `UPDATE plataforma.superadmin SET ativo = false WHERE id = '${SA_MASTER}';`,
      '23514',
      /permanente/,
    );
    recusaDetalhada(
      banco.conexao,
      `UPDATE plataforma.superadmin SET email = 'outro@macuxifdv.com.br' WHERE id = '${SA_MASTER}';`,
      '23514',
      /permanente/,
    );
  });

  it('(b) isolamento estrito: macuxierp_mail mantém zero privilégios no schema plataforma', () => {
    expect(
      um<{ uso: boolean }>(`SELECT has_schema_privilege('${MAIL}', 'plataforma', 'USAGE') AS uso`)?.uso,
    ).toBe(false);
    for (const tab of tabelasDos(banco.conexao, ['plataforma'])) {
      expect(privilegiosDe(banco.conexao, MAIL, `${tab.esquema}.${tab.tabela}`)).toBe('-');
    }
  });

  it('(c) credencial unificada ERP <-> Mail sincroniza senha e login entre os dois sistemas', () => {
    const uId = randomUUID();
    const email = 'unificado@empresa.invalid';
    executar(
      banco.conexao,
      `INSERT INTO plataforma.usuario (id, tenant_id, email, nome, senha_hash, perfil, filial_ids, ativo, acessa_sistema, deve_trocar_senha, data_nascimento)
       VALUES ('${uId}', '${T1.id}', '${email}', 'Usuario Unificado', '${HASH_1}', 'administrativo', '{}', true, true, false, '1995-08-20');`,
    );

    const contaId = linhas(
      rodarComo(
        banco.conexao,
        `${preMaster}SELECT plataforma.mail_conta_ativar_com_hash('${email}', 'Usuario Unificado', 'Operador', '${T1.id}'::uuid, '${HASH_1}', '', '', NULL, 'req-unif-1');`,
        { papel: CONFIG },
      ),
    )[0]!;

    // 1) Troca senha no ERP -> reflete no mail.autenticar_por_email
    executar(
      banco.conexao,
      `UPDATE plataforma.usuario SET senha_hash = '${HASH_2}' WHERE id = '${uId}';`,
    );
    const authPosErp = JSON.parse(
      linhas(
        rodarComo(banco.conexao, `SELECT to_jsonb(r) FROM mail.autenticar_por_email('${email}') r;`, { papel: MAIL }),
      )[0]!,
    ) as { senha_hash: string };
    expect(authPosErp.senha_hash).toBe(HASH_2);

    // 2) Troca senha no Mail via mail.trocar_senha -> reflete em plataforma.usuario
    rodarComo(banco.conexao, `SELECT mail.trocar_senha('${contaId}'::uuid, '${HASH_3}');`, { papel: MAIL });
    const erpHash = um<{ senha_hash: string }>(`SELECT senha_hash FROM plataforma.usuario WHERE id = '${uId}'`);
    expect(erpHash?.senha_hash).toBe(HASH_3);

    // 3) GRANT por coluna de macuxierp_app funciona para data_nascimento e email_recuperacao
    rodarComo(
      banco.conexao,
      `SET LOCAL app.tenant_id = '${T1.id}';
       UPDATE plataforma.usuario SET data_nascimento = '1995-08-21', email_recuperacao = 'pessoal.unif@exemplo.invalid' WHERE id = '${uId}';`,
      { papel: APP },
    );
    const uAtual = um<{ data_nascimento: string; email_recuperacao: string }>(
      `SELECT to_char(data_nascimento, 'YYYY-MM-DD') AS data_nascimento, email_recuperacao FROM plataforma.usuario WHERE id = '${uId}'`,
    );
    expect(uAtual).toEqual({
      data_nascimento: '1995-08-21',
      email_recuperacao: 'pessoal.unif@exemplo.invalid',
    });
  });

  it('(d) recuperação inteligente Cenário B (data_nascimento + cadastrar email pessoal), Cenário A (confirmar email) e brute-force 5 falhas / 15 min', () => {
    const email = 'superadmin@macuxifdv.com.br';
    // 1) Sem email_recuperacao -> consultar_recuperacao retorna tem_email_recuperacao=false, possui_data_nascimento=true
    const c1 = JSON.parse(
      linhas(
        rodarComo(banco.conexao, `SELECT to_jsonb(r) FROM mail.consultar_recuperacao('${email}') r;`, { papel: MAIL }),
      )[0]!,
    ) as { encontrada: boolean; tem_email_recuperacao: boolean; possui_data_nascimento: boolean };
    expect(c1.encontrada).toBe(true);
    expect(c1.tem_email_recuperacao).toBe(false);
    expect(c1.possui_data_nascimento).toBe(true);

    // 2) 4 tentativas erradas de data_nascimento -> dados_nao_conferem; 5ª tentativa -> bloqueada por 15 min
    for (let i = 1; i <= 4; i++) {
      const rErr = JSON.parse(
        linhas(
          rodarComo(
            banco.conexao,
            `SELECT to_jsonb(r) FROM mail.validar_e_gravar_senha_temporaria('${email}', 'rec.sa@exemplo.invalid', '1999-01-01'::date, '${HASH_TEMP}', now() + interval '72 hours') r;`,
            { papel: MAIL },
          ),
        )[0]!,
      ) as { status: string; bloqueada_ate: string | null };
      expect(rErr.status).toBe('dados_nao_conferem');
      expect(rErr.bloqueada_ate).toBeNull();
    }
    const r5 = JSON.parse(
      linhas(
        rodarComo(
          banco.conexao,
          `SELECT to_jsonb(r) FROM mail.validar_e_gravar_senha_temporaria('${email}', 'rec.sa@exemplo.invalid', '1999-01-01'::date, '${HASH_TEMP}', now() + interval '72 hours') r;`,
          { papel: MAIL },
        ),
      )[0]!,
    ) as { status: string; bloqueada_ate: string | null };
    expect(r5.status).toBe('bloqueada');
    expect(r5.bloqueada_ate).toBeTruthy();

    // Mesmo acertando durante o bloqueio, continua bloqueada
    const rBloq = JSON.parse(
      linhas(
        rodarComo(
          banco.conexao,
          `SELECT to_jsonb(r) FROM mail.validar_e_gravar_senha_temporaria('${email}', 'rec.sa@exemplo.invalid', '1990-05-15'::date, '${HASH_TEMP}', now() + interval '72 hours') r;`,
          { papel: MAIL },
        ),
      )[0]!,
    ) as { status: string };
    expect(rBloq.status).toBe('bloqueada');

    // Expira o bloqueio e testa Cenário B com data_nascimento correta
    executar(
      banco.conexao,
      `UPDATE plataforma.superadmin SET recuperacao_bloqueado_ate = now() - interval '1 minute' WHERE id = '${SA_MASTER}';`,
    );
    const rOkB = JSON.parse(
      linhas(
        rodarComo(
          banco.conexao,
          `SELECT to_jsonb(r) FROM mail.validar_e_gravar_senha_temporaria('${email}', 'rec.sa@exemplo.invalid', '1990-05-15'::date, '${HASH_TEMP}', now() + interval '72 hours') r;`,
          { papel: MAIL },
        ),
      )[0]!,
    ) as { status: string; email_destino: string };
    expect(rOkB.status).toBe('ok');
    expect(rOkB.email_destino).toBe('rec.sa@exemplo.invalid');

    // 3) Agora Cenário A: consultar_recuperacao traz tem_email_recuperacao=true e email_recuperacao
    const c2 = JSON.parse(
      linhas(
        rodarComo(banco.conexao, `SELECT to_jsonb(r) FROM mail.consultar_recuperacao('${email}') r;`, { papel: MAIL }),
      )[0]!,
    ) as { tem_email_recuperacao: boolean; email_recuperacao: string };
    expect(c2.tem_email_recuperacao).toBe(true);
    expect(c2.email_recuperacao).toBe('rec.sa@exemplo.invalid');

    // Cenário A com e-mail diferente -> dados_nao_conferem
    const rErrA = JSON.parse(
      linhas(
        rodarComo(
          banco.conexao,
          `SELECT to_jsonb(r) FROM mail.validar_e_gravar_senha_temporaria('${email}', 'outro@exemplo.invalid', NULL, '${HASH_TEMP}', now() + interval '72 hours') r;`,
          { papel: MAIL },
        ),
      )[0]!,
    ) as { status: string };
    expect(rErrA.status).toBe('dados_nao_conferem');

    // Cenário A com e-mail exato -> ok
    const rOkA = JSON.parse(
      linhas(
        rodarComo(
          banco.conexao,
          `SELECT to_jsonb(r) FROM mail.validar_e_gravar_senha_temporaria('${email}', 'REC.SA@exemplo.invalid', NULL, '${HASH_TEMP}', now() + interval '72 hours') r;`,
          { papel: MAIL },
        ),
      )[0]!,
    ) as { status: string; email_destino: string };
    expect(rOkA.status).toBe('ok');
    expect(rOkA.email_destino).toBe('rec.sa@exemplo.invalid');
  });
});
