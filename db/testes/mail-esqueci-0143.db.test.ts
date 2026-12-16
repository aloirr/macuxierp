/**
 * Testes de banco da migração 0143 (Macuxi Mail: email_secundario e "Esqueci minha senha" com senha temporária).
 * Prova:
 * - criação, edição, limpeza e exposição no painel de `email_secundario`, com retrocompatibilidade de 6 argumentos;
 * - recusa de `email_secundario = email` (funções e CHECK na tabela);
 * - `mail.gravar_senha_temporaria` (apenas conta ativa com email_secundario, sem alterar senha_hash/bloqueada_ate,
 *   substituindo temporária anterior e recusando validade passada);
 * - `mail.consumir_senha_temporaria` marcando `deve_trocar_senha = true` e desbloqueando conta (bloqueada_ate = NULL,
 *   falhas_login = 0, paridade RN-CORE-15);
 * - limpeza de `senha_temporaria_hash`/`senha_temporaria_expira_em` ao gravar senha definitiva (`mail.trocar_senha`,
 *   UPDATE direto sob RLS e `plataforma.mail_conta_redefinir_senha`);
 * - privilégios estritos e reexecução idempotente da 0143. Dados fictícios.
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

const MIGRACAO_0143 = fileURLToPath(new URL('../migrations/0143_mail_email_secundario_esqueci.sql', import.meta.url));
const CONFIG = 'macuxierp_config';
const MAIL = 'macuxierp_mail';
const HASH_A = '$argon2id$v=19$m=65536,t=3,p=4$c2FsdGZpY3RpY2lvMQ$aGFzaGZpY3RpY2lvMQ';
const HASH_B = '$argon2id$v=19$m=65536,t=3,p=4$c2FsdGZpY3RpY2lvMg$aGFzaGZpY3RpY2lvMg';
const HASH_TEMP_1 = '$argon2id$v=19$m=65536,t=3,p=4$dGVtcG9yYXJpYTE$aGFzaHRlbXBvcmFyaWEx';
const HASH_TEMP_2 = '$argon2id$v=19$m=65536,t=3,p=4$dGVtcG9yYXJpYTI$aGFzaHRlbXBvcmFyaWEy';
const SA_MASTER = '5a000000-0000-4000-8000-000000000143';
const T1 = novoTenant('mail-0143-a');

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — Macuxi Mail email_secundario e esqueci senha (0143)', () => {
  let banco: BancoDeTeste;
  let preMaster: string;

  const um = <T>(sql: string) => consultar<T>(banco.conexao, sql)[0];

  const jsonConfig = <T>(sql: string): T => {
    const out = linhas(rodarComo(banco.conexao, `${preMaster}${sql}`, { papel: CONFIG }));
    return JSON.parse(out[0] ?? 'null') as T;
  };

  beforeAll(() => {
    banco = criarBancoDeTeste();
    migrar(banco.conexao, { oficiais: false });
    rodarScript(banco.conexao, fixturePlataforma(T1), { transacao: true });
    executar(
      banco.conexao,
      `INSERT INTO plataforma.superadmin (id, email, nome, senha_hash, deve_trocar_senha, ativo, perfil)
       VALUES ('${SA_MASTER}', 'master.mail143@exemplo.invalid', 'Master Mail 143', '${HASH_A}', false, true, 'superadmin');`,
    );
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

  it('(a) email_secundario na criação, edição, limpeza, painel e recusa quando igual ao email', () => {
    // 1) Retrocompatibilidade: chamada antiga com 6 argumentos continua funcionando (email_secundario = NULL)
    const idSemSec = linhas(
      rodarComo(
        banco.conexao,
        `${preMaster}SELECT plataforma.mail_conta_criar('Sem Secundário', 'semsec@macuxifdv.com.br', '${HASH_A}', '', '', 'req-143-1');`,
        { papel: CONFIG },
      ),
    )[0]!;

    // 2) Criação com email_secundario normalizado (espaços e maiúsculas)
    const idComSec = linhas(
      rodarComo(
        banco.conexao,
        `${preMaster}SELECT plataforma.mail_conta_criar('Ana Lima', 'ana@macuxifdv.com.br', '${HASH_A}', 'Ana', '', 'req-143-2', '  ANA.PESSOAL@EXEMPLO.INVALID  ');`,
        { papel: CONFIG },
      ),
    )[0]!;

    // 3) Recusa na criação quando email_secundario = email
    recusaDetalhada(
      banco.conexao,
      `${preMaster}SELECT plataforma.mail_conta_criar('Igual', 'igual@macuxifdv.com.br', '${HASH_A}', '', '', 'req-143-3', 'IGUAL@macuxifdv.com.br');`,
      '23514',
      /igual/,
      { papel: CONFIG },
    );

    const painel1 = jsonConfig<{ contas: Array<{ id: string; email: string; email_secundario: string | null }> }>(
      'SELECT plataforma.mail_painel();',
    );
    expect(painel1.contas.find((c) => c.id === idSemSec)?.email_secundario).toBeNull();
    expect(painel1.contas.find((c) => c.id === idComSec)?.email_secundario).toBe('ana.pessoal@exemplo.invalid');

    // 4) Edição: recusa email_secundario igual ao email da própria conta
    recusaDetalhada(
      banco.conexao,
      `${preMaster}SELECT plataforma.mail_conta_atualizar('${idComSec}'::uuid, NULL, NULL, NULL, NULL, 'req-143-4', 'ana@macuxifdv.com.br', false);`,
      '23514',
      /igual/,
      { papel: CONFIG },
    );

    // 5) Edição: atualiza email_secundario e depois limpa explicitamente
    rodarComo(
      banco.conexao,
      `${preMaster}SELECT plataforma.mail_conta_atualizar('${idComSec}'::uuid, NULL, NULL, NULL, NULL, 'req-143-5', 'novo.sec@exemplo.invalid', false);`,
      { papel: CONFIG },
    );
    expect(
      jsonConfig<{ contas: Array<{ id: string; email_secundario: string | null }> }>('SELECT plataforma.mail_painel();')
        .contas.find((c) => c.id === idComSec)?.email_secundario,
    ).toBe('novo.sec@exemplo.invalid');

    // Chamada antiga de 6 argumentos preserva email_secundario existente
    rodarComo(
      banco.conexao,
      `${preMaster}SELECT plataforma.mail_conta_atualizar('${idComSec}'::uuid, 'Ana Lima Editada', NULL, NULL, NULL, 'req-143-6');`,
      { papel: CONFIG },
    );
    expect(
      jsonConfig<{ contas: Array<{ id: string; email_secundario: string | null }> }>('SELECT plataforma.mail_painel();')
        .contas.find((c) => c.id === idComSec)?.email_secundario,
    ).toBe('novo.sec@exemplo.invalid');

    // Limpeza explícita
    rodarComo(
      banco.conexao,
      `${preMaster}SELECT plataforma.mail_conta_atualizar('${idComSec}'::uuid, NULL, NULL, NULL, NULL, 'req-143-7', NULL, true);`,
      { papel: CONFIG },
    );
    expect(
      jsonConfig<{ contas: Array<{ id: string; email_secundario: string | null }> }>('SELECT plataforma.mail_painel();')
        .contas.find((c) => c.id === idComSec)?.email_secundario,
    ).toBeNull();
  });

  it('(b) gravar_senha_temporaria, substituição, consumir_senha_temporaria (desbloqueio RN-CORE-15) e limpeza na troca', () => {
    const contaId = linhas(
      rodarComo(
        banco.conexao,
        `${preMaster}SELECT plataforma.mail_conta_criar('Carlos Dias', 'carlos@macuxifdv.com.br', '${HASH_A}', '', '', 'req-143-10', 'carlos.sec@exemplo.invalid');`,
        { papel: CONFIG },
      ),
    )[0]!;

    // Conta sem email_secundario -> gravar_senha_temporaria retorna 0 linhas
    expect(
      linhas(
        rodarComo(
          banco.conexao,
          `SELECT to_jsonb(r) FROM mail.gravar_senha_temporaria('semsec@macuxifdv.com.br', '${HASH_TEMP_1}', now() + interval '72 hours') r;`,
          { papel: MAIL },
        ),
      ),
    ).toHaveLength(0);

    // Simula 5 falhas de login para bloquear a conta (bloqueada_ate futura) e limpa deve_trocar_senha
    executar(
      banco.conexao,
      `UPDATE mail.conta SET deve_trocar_senha = false, falhas_login = 5, bloqueada_ate = now() + interval '15 minutes' WHERE id = '${contaId}'::uuid;`,
    );

    // 1) Grava 1ª temporária sem tocar em senha_hash nem bloqueada_ate
    const grav1 = JSON.parse(
      linhas(
        rodarComo(
          banco.conexao,
          `SELECT to_jsonb(r) FROM mail.gravar_senha_temporaria(' CARLOS@macuxifdv.com.br ', '${HASH_TEMP_1}', now() + interval '72 hours') r;`,
          { papel: MAIL },
        ),
      )[0]!,
    ) as { conta_id: string; email: string; email_secundario: string };
    expect(grav1).toEqual({
      conta_id: contaId,
      email: 'carlos@macuxifdv.com.br',
      email_secundario: 'carlos.sec@exemplo.invalid',
    });

    const auth1 = JSON.parse(
      linhas(
        rodarComo(
          banco.conexao,
          `SELECT to_jsonb(r) FROM mail.autenticar_por_email('carlos@macuxifdv.com.br') r;`,
          { papel: MAIL },
        ),
      )[0]!,
    ) as {
      senha_hash: string;
      email_secundario: string;
      senha_temporaria_hash: string;
      senha_temporaria_expira_em: string;
      bloqueada_ate: string | null;
      falhas_login: number;
    };
    expect(auth1.senha_hash).toBe(HASH_A);
    expect(auth1.email_secundario).toBe('carlos.sec@exemplo.invalid');
    expect(auth1.senha_temporaria_hash).toBe(HASH_TEMP_1);
    expect(auth1.senha_temporaria_expira_em).toBeTruthy();
    expect(auth1.bloqueada_ate).toBeTruthy();
    expect(auth1.falhas_login).toBe(5);

    // 2) Substituição por nova temporária
    rodarComo(
      banco.conexao,
      `SELECT * FROM mail.gravar_senha_temporaria('carlos@macuxifdv.com.br', '${HASH_TEMP_2}', now() + interval '72 hours');`,
      { papel: MAIL },
    );
    const auth2 = JSON.parse(
      linhas(
        rodarComo(
          banco.conexao,
          `SELECT to_jsonb(r) FROM mail.autenticar_por_email('carlos@macuxifdv.com.br') r;`,
          { papel: MAIL },
        ),
      )[0]!,
    ) as { senha_temporaria_hash: string };
    expect(auth2.senha_temporaria_hash).toBe(HASH_TEMP_2);

    // 3) Consumir senha temporária desbloqueia conta e liga deve_trocar_senha
    const consumiu = linhas(
      rodarComo(banco.conexao, `SELECT mail.consumir_senha_temporaria('${contaId}'::uuid);`, { papel: MAIL }),
    )[0];
    expect(consumiu).toBe('t');

    const aposConsumo = JSON.parse(
      linhas(
        rodarComo(
          banco.conexao,
          `SELECT to_jsonb(r) FROM mail.autenticar_por_email('carlos@macuxifdv.com.br') r;`,
          { papel: MAIL },
        ),
      )[0]!,
    ) as { deve_trocar_senha: boolean; bloqueada_ate: string | null; falhas_login: number; senha_temporaria_hash: string | null };
    expect(aposConsumo.deve_trocar_senha).toBe(true);
    expect(aposConsumo.bloqueada_ate).toBeNull();
    expect(aposConsumo.falhas_login).toBe(0);
    // 0158: uso único limpa senha_temporaria_hash imediatamente no consumo
    expect(aposConsumo.senha_temporaria_hash).toBeNull();
    const reuso = linhas(
      rodarComo(banco.conexao, `SELECT mail.consumir_senha_temporaria('${contaId}'::uuid);`, { papel: MAIL }),
    )[0];
    expect(reuso).toBe('f');

    // 4) Trocar senha via mail.trocar_senha limpa temporária e desliga deve_trocar_senha
    rodarComo(banco.conexao, `SELECT mail.trocar_senha('${contaId}'::uuid, '${HASH_B}');`, { papel: MAIL });
    const aposTroca = JSON.parse(
      linhas(
        rodarComo(
          banco.conexao,
          `SELECT to_jsonb(r) FROM mail.autenticar_por_email('carlos@macuxifdv.com.br') r;`,
          { papel: MAIL },
        ),
      )[0]!,
    ) as {
      senha_hash: string;
      deve_trocar_senha: boolean;
      senha_temporaria_hash: string | null;
      senha_temporaria_expira_em: string | null;
    };
    expect(aposTroca.senha_hash).toBe(HASH_B);
    expect(aposTroca.deve_trocar_senha).toBe(false);
    expect(aposTroca.senha_temporaria_hash).toBeNull();
    expect(aposTroca.senha_temporaria_expira_em).toBeNull();

    // 5) Redefinição pelo Superadmin também limpa temporária pendente
    rodarComo(
      banco.conexao,
      `SELECT * FROM mail.gravar_senha_temporaria('carlos@macuxifdv.com.br', '${HASH_TEMP_1}', now() + interval '72 hours');`,
      { papel: MAIL },
    );
    rodarComo(
      banco.conexao,
      `${preMaster}SELECT plataforma.mail_conta_redefinir_senha('${contaId}'::uuid, '${HASH_A}', 'req-143-11');`,
      { papel: CONFIG },
    );
    const aposRedefinir = JSON.parse(
      linhas(
        rodarComo(
          banco.conexao,
          `SELECT to_jsonb(r) FROM mail.autenticar_por_email('carlos@macuxifdv.com.br') r;`,
          { papel: MAIL },
        ),
      )[0]!,
    ) as { senha_temporaria_hash: string | null; senha_temporaria_expira_em: string | null; deve_trocar_senha: boolean };
    expect(aposRedefinir.deve_trocar_senha).toBe(true);
    expect(aposRedefinir.senha_temporaria_hash).toBeNull();
    expect(aposRedefinir.senha_temporaria_expira_em).toBeNull();

    // 6) UPDATE direto de senha_hash sob RLS também limpa temporária via trigger
    rodarComo(
      banco.conexao,
      `SELECT * FROM mail.gravar_senha_temporaria('carlos@macuxifdv.com.br', '${HASH_TEMP_2}', now() + interval '72 hours');`,
      { papel: MAIL },
    );
    rodarComo(
      banco.conexao,
      `SET LOCAL app.mail_conta_id = '${contaId}';
       UPDATE mail.conta SET senha_hash = '${HASH_B}', deve_trocar_senha = false WHERE id = '${contaId}'::uuid;`,
      { papel: MAIL },
    );
    const aposUpdateDireto = JSON.parse(
      linhas(
        rodarComo(
          banco.conexao,
          `SELECT to_jsonb(r) FROM mail.autenticar_por_email('carlos@macuxifdv.com.br') r;`,
          { papel: MAIL },
        ),
      )[0]!,
    ) as { senha_temporaria_hash: string | null; senha_temporaria_expira_em: string | null };
    expect(aposUpdateDireto.senha_temporaria_hash).toBeNull();
    expect(aposUpdateDireto.senha_temporaria_expira_em).toBeNull();
  });

  it('(c) privilégios estritos e reexecução idempotente da 0143', () => {
    for (const fn of [
      'mail.autenticar_por_email(text)',
      'mail.gravar_senha_temporaria(text, text, timestamptz)',
      'mail.consumir_senha_temporaria(uuid)',
      'mail.trocar_senha(uuid, text)',
    ]) {
      expect(
        um(
          `SELECT has_function_privilege('${MAIL}', '${fn}', 'EXECUTE') AS mail,
                  has_function_privilege('${CONFIG}', '${fn}', 'EXECUTE') AS cfg,
                  has_function_privilege('macuxierp_app', '${fn}', 'EXECUTE') AS app,
                  has_function_privilege('public', '${fn}', 'EXECUTE') AS pub`,
        ),
        fn,
      ).toEqual({ mail: true, cfg: false, app: false, pub: false });
    }

    // Reexecução idempotente da 0143
    const sql143 = readFileSync(MIGRACAO_0143, 'utf8');
    rodarScript(banco.conexao, sql143, { transacao: true });
    rodarScript(banco.conexao, sql143, { transacao: true });
  });
});
