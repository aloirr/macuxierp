/**
 * Testes de banco da migração 0131 (Frente E, ADR 0029 — Macuxi Mail: schema `mail` e papel `macuxierp_mail`).
 * Prova:
 * - papel `macuxierp_mail` tem LOGIN, sem SUPERUSER/BYPASSRLS/CREATEDB/CREATEROLE e zero acesso aos schemas do ERP;
 * - papéis do ERP (`macuxierp_app`, `macuxierp_worker`, `macuxierp_leitura`, `public`) não têm acesso ao schema `mail`;
 * - `macuxierp_config` mantém zero GRANT em tabelas (inclusive `mail.*`), operando apenas via funções `plataforma.mail_*`;
 * - todas as tabelas de `mail` têm RLS ligada e falha fechada sem `app.mail_conta_id`;
 * - isolamento estrito: funcionário nunca lê nem escreve em e-mails de outro funcionário nem em caixas compartilhadas sem vínculo ativo;
 * - entrega inbound agrupa por In-Reply-To/References e mantém idempotência por resend_email_id;
 * - eventos de entrega são idempotentes por (resend_email_id, tipo_evento);
 * - gestão do Superadmin exige perfil Master (MXS01/MXS13), nunca retorna segredo em claro no painel e audita operações;
 * - reexecução idempotente da 0131. Dados fictícios.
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

const MIGRACAO_0131 = fileURLToPath(new URL('../migrations/0131_mail_schema.sql', import.meta.url));
const MIGRACAO_0136 = fileURLToPath(new URL('../migrations/0136_mail_grant_connect.sql', import.meta.url));
const MIGRACAO_0143 = fileURLToPath(new URL('../migrations/0143_mail_email_secundario_esqueci.sql', import.meta.url));
const CONFIG = 'macuxierp_config';
const MAIL = 'macuxierp_mail';
const HASH = '$argon2id$v=19$m=65536,t=3,p=4$c2FsdGZpY3RpY2lv$aGFzaGZpY3RpY2lv';
const SA_MASTER = '5a000000-0000-4000-8000-000000000131';
const SA_ADMIN = '5a000000-0000-4000-8000-000000000132';
const T1 = novoTenant('mail-0131-a');

const TABELAS_MAIL = [
  'conta',
  'caixa_compartilhada',
  'caixa_membro',
  'thread',
  'mensagem',
  'anexo',
  'config_resend',
  'evento_entrega',
  'sessao',
] as const;

const FUNCOES_SUPERADMIN = [
  'plataforma.mail_painel()',
  'plataforma.mail_conta_criar(text, text, text, text, text, text, text)',
  'plataforma.mail_conta_atualizar(uuid, text, text, text, boolean, text, text, boolean)',
  'plataforma.mail_conta_redefinir_senha(uuid, text, text)',
  'plataforma.mail_caixa_criar(text, text, text, text, text, jsonb, text)',
  'plataforma.mail_caixa_atualizar(uuid, text, text, text, text, boolean, text)',
  'plataforma.mail_caixa_definir_membros(uuid, jsonb, text)',
  'plataforma.mail_assinatura_padrao_salvar(text, text, text)',
  'plataforma.mail_config_salvar(text, bytea, text, bytea, text, text, integer, integer, text)',
  'plataforma.mail_config_ler_cifrada()',
  'plataforma.mail_config_registrar_teste(boolean, boolean, boolean, text, text)',
  'plataforma.mail_config_revogar(text)',
  'plataforma.mail_entregas_listar(text, text, integer)',
] as const;

const contaCtx = (contaId: string) => `SET LOCAL app.mail_conta_id = '${contaId}';\n`;

describe.skipIf(!PG_DISPONIVEL)('banco macuxierp — Macuxi Mail (0131, Frente E, ADR 0029)', () => {
  let banco: BancoDeTeste;

  const um = <T>(sql: string) => consultar<T>(banco.conexao, sql)[0];

  const abrirSessaoSa = (saId: string) => {
    const sId = randomUUID();
    const tok = randomUUID().replace(/-/g, '') + randomUUID().replace(/-/g, '');
    executar(
      banco.conexao,
      `INSERT INTO plataforma.sessao_superadmin (id, superadmin_id, token_hash, expira_em, ultimo_uso_em)
       VALUES ('${sId}', '${saId}', '${tok}', now() + interval '4 hours', now());`,
    );
    return sId;
  };

  const jsonConfig = <T>(pre: string, sql: string): T => {
    const out = linhas(rodarComo(banco.conexao, `${pre}${sql}`, { papel: CONFIG }));
    return JSON.parse(out[0] ?? 'null') as T;
  };

  beforeAll(() => {
    banco = criarBancoDeTeste();
    migrar(banco.conexao, { oficiais: false });
    rodarScript(banco.conexao, fixturePlataforma(T1), { transacao: true });
    executar(
      banco.conexao,
      `INSERT INTO plataforma.superadmin (id, email, nome, senha_hash, deve_trocar_senha, ativo, perfil)
       VALUES
         ('${SA_MASTER}', 'master.mail@exemplo.invalid', 'Master Mail', '${HASH}', false, true, 'superadmin'),
         ('${SA_ADMIN}', 'admin.mail@exemplo.invalid', 'Admin Mail', '${HASH}', false, true, 'administrador');`,
    );
  });

  afterAll(() => banco?.remover());

  it('(a) papel macuxierp_mail é isolado (LOGIN, sem privilégios elevados, zero acesso aos schemas do ERP)', () => {
    expect(
      um(
        `SELECT rolcanlogin, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolreplication
         FROM pg_roles WHERE rolname = '${MAIL}'`,
      ),
    ).toEqual({
      rolcanlogin: true,
      rolsuper: false,
      rolbypassrls: false,
      rolcreaterole: false,
      rolcreatedb: false,
      rolreplication: false,
    });

    for (const schemaErp of ['plataforma', 'core', 'cadastros', 'pedido', 'faturamento', 'fiscal', 'integracao_fdv']) {
      expect(
        um<{ uso: boolean }>(`SELECT has_schema_privilege('${MAIL}', '${schemaErp}', 'USAGE') AS uso`)?.uso,
        schemaErp,
      ).toBe(false);
    }

    for (const tab of tabelasDos(banco.conexao, ['plataforma', 'core', 'cadastros'])) {
      expect(privilegiosDe(banco.conexao, MAIL, `${tab.esquema}.${tab.tabela}`)).toBe('-');
    }

    for (const papelErp of ['macuxierp_app', 'macuxierp_worker', 'macuxierp_leitura', 'macuxierp_config', 'public']) {
      expect(
        um<{ uso: boolean }>(`SELECT has_schema_privilege('${papelErp}', 'mail', 'USAGE') AS uso`)?.uso,
        papelErp,
      ).toBe(false);
    }

    for (const tab of TABELAS_MAIL) {
      expect(privilegiosDe(banco.conexao, CONFIG, `mail.${tab}`)).toBe('-');
      expect(privilegiosDe(banco.conexao, 'macuxierp_app', `mail.${tab}`)).toBe('-');
      expect(
        um<{ rls: boolean }>(
          `SELECT c.relrowsecurity AS rls
           FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = 'mail' AND c.relname = '${tab}'`,
        )?.rls,
        `RLS mail.${tab}`,
      ).toBe(true);
    }
  });

  it('(b) funções plataforma.mail_* exigem macuxierp_config + perfil Master (MXS01/MXS13)', () => {
    for (const fn of FUNCOES_SUPERADMIN) {
      expect(
        um(
          `SELECT has_function_privilege('${CONFIG}', '${fn}', 'EXECUTE') AS cfg,
                  has_function_privilege('${MAIL}', '${fn}', 'EXECUTE') AS mail,
                  has_function_privilege('macuxierp_app', '${fn}', 'EXECUTE') AS app,
                  has_function_privilege('public', '${fn}', 'EXECUTE') AS pub`,
        ),
        fn,
      ).toEqual({ cfg: true, mail: false, app: false, pub: false });
    }

    recusaDetalhada(banco.conexao, 'SELECT plataforma.mail_painel();', 'MXS01', /sessão/, { papel: CONFIG });
    const sessaoAdmin = abrirSessaoSa(SA_ADMIN);
    recusaDetalhada(banco.conexao, `${sessaoSql(sessaoAdmin)}SELECT plataforma.mail_painel();`, 'MXS13', /permissão/, {
      papel: CONFIG,
    });
  });

  it('(c) CRUD do Superadmin + isolamento estrito de RLS entre funcionários e caixas compartilhadas', () => {
    const sessaoMaster = abrirSessaoSa(SA_MASTER);
    const pre = sessaoSql(sessaoMaster);

    const contaJoao = linhas(
      rodarComo(
        banco.conexao,
        `${pre}SELECT plataforma.mail_conta_criar('João Silva', 'joao@macuxifdv.com.br', '${HASH}', 'João · Macuxi', '', 'req-1');`,
        { papel: CONFIG },
      ),
    )[0]!;
    const contaMariana = linhas(
      rodarComo(
        banco.conexao,
        `${pre}SELECT plataforma.mail_conta_criar('Mariana Costa', 'mariana@macuxifdv.com.br', '${HASH}', 'Mariana · Macuxi', '', 'req-2');`,
        { papel: CONFIG },
      ),
    )[0]!;

    const caixaSuporte = linhas(
      rodarComo(
        banco.conexao,
        `${pre}SELECT plataforma.mail_caixa_criar('Suporte Macuxi', 'suporte@macuxifdv.com.br', 'Suporte Macuxi', 'Equipe Suporte', '', '[{"conta_id":"${contaJoao}","papel":"envio"}]'::jsonb, 'req-3');`,
        { papel: CONFIG },
      ),
    )[0]!;

    // Salva config Resend cifrada e assinatura padrão
    rodarComo(
      banco.conexao,
      `${pre}SELECT plataforma.mail_config_salvar('macuxifdv.com.br', decode('deadbeef', 'hex'), 're_••••8f2a', decode('cafebabe', 'hex'), 'whsec_••••3c91', 'alertas@macuxifdv.com.br', 100, 3000, 'req-4');`,
      { papel: CONFIG },
    );
    rodarComo(
      banco.conexao,
      `${pre}SELECT plataforma.mail_assinatura_padrao_salvar('Equipe Macuxi ERP', '<p>Equipe Macuxi ERP</p>', 'req-5');`,
      { papel: CONFIG },
    );

    const painel = jsonConfig<{
      contas: Array<{ email: string }>;
      caixas_compartilhadas: Array<{ email: string; membros: Array<{ conta_id: string }> }>;
      config: { dominio: string; api_key_configurada: boolean; api_key_mascara: string };
    }>(pre, 'SELECT plataforma.mail_painel();');

    expect(painel.contas.map((c) => c.email).sort()).toEqual(['joao@macuxifdv.com.br', 'mariana@macuxifdv.com.br']);
    expect(painel.caixas_compartilhadas).toHaveLength(1);
    expect(painel.caixas_compartilhadas[0]?.membros.map((m) => m.conta_id)).toEqual([contaJoao]);
    expect(painel.config.api_key_configurada).toBe(true);
    expect(painel.config.api_key_mascara).toBe('re_••••8f2a');
    expect(JSON.stringify(painel)).not.toContain('deadbeef');

    // Entrega inbound na caixa pessoal do João e na caixa compartilhada Suporte
    const entregaJoao = linhas(
      rodarComo(
        banco.conexao,
        `SELECT to_jsonb(r) FROM mail.entregar_mensagem_inbound(
          '${contaJoao}'::uuid, NULL, 're_in_001', '<m1@externo.invalid>', NULL, '{}'::text[],
          'Cliente Externo', 'cliente@externo.invalid',
          '[{"email":"joao@macuxifdv.com.br"}]'::jsonb, '[]'::jsonb,
          'Assunto privado João', 'Mensagem privada do João', '<p>Mensagem privada do João</p>',
          false, now(), '[]'::jsonb
        ) r;`,
        { papel: MAIL },
      ),
    )[0]!;
    const msgJoao = JSON.parse(entregaJoao) as { thread_id: string; mensagem_id: string; duplicada: boolean };
    expect(msgJoao.duplicada).toBe(false);

    // Retentativa do mesmo resend_email_id é idempotente
    const dupJoao = JSON.parse(
      linhas(
        rodarComo(
          banco.conexao,
          `SELECT to_jsonb(r) FROM mail.entregar_mensagem_inbound(
            '${contaJoao}'::uuid, NULL, 're_in_001', '<m1@externo.invalid>', NULL, '{}'::text[],
            'Cliente Externo', 'cliente@externo.invalid',
            '[{"email":"joao@macuxifdv.com.br"}]'::jsonb, '[]'::jsonb,
            'Assunto privado João', 'Mensagem privada do João', '<p>Mensagem privada do João</p>',
            false, now(), '[]'::jsonb
          ) r;`,
          { papel: MAIL },
        ),
      )[0]!,
    ) as { thread_id: string; mensagem_id: string; duplicada: boolean };
    expect(dupJoao).toEqual({ ...msgJoao, duplicada: true });

    // Resposta encadeada por In-Reply-To agrupa na mesma thread
    const replyJoao = JSON.parse(
      linhas(
        rodarComo(
          banco.conexao,
          `SELECT to_jsonb(r) FROM mail.entregar_mensagem_inbound(
            '${contaJoao}'::uuid, NULL, 're_in_002', '<m2@externo.invalid>', '<m1@externo.invalid>', ARRAY['<m1@externo.invalid>'],
            'Cliente Externo', 'cliente@externo.invalid',
            '[{"email":"joao@macuxifdv.com.br"}]'::jsonb, '[]'::jsonb,
            'Re: Assunto privado João', 'Segunda mensagem na thread', '<p>Segunda mensagem na thread</p>',
            true, now() + interval '1 minute',
            '[{"nome_arquivo":"danfe.pdf","mime_type":"application/pdf","tamanho_bytes":1024,"chave_s3":"mail/anexos/2026/12/a1","sha256":"${'a'.repeat(64)}"}]'::jsonb
          ) r;`,
          { papel: MAIL },
        ),
      )[0]!,
    ) as { thread_id: string; mensagem_id: string; duplicada: boolean };
    expect(replyJoao.thread_id).toBe(msgJoao.thread_id);
    expect(replyJoao.duplicada).toBe(false);

    // Entrega inbound na caixa compartilhada suporte@ (só João é membro)
    const entregaSuporte = JSON.parse(
      linhas(
        rodarComo(
          banco.conexao,
          `SELECT to_jsonb(r) FROM mail.entregar_mensagem_inbound(
            NULL, '${caixaSuporte}'::uuid, 're_in_003', '<sup1@externo.invalid>', NULL, '{}'::text[],
            'Carlos Mendes', 'carlos@autopecas.invalid',
            '[{"email":"suporte@macuxifdv.com.br"}]'::jsonb, '[]'::jsonb,
            'Divergência NF-e 48219', 'Segue em anexo o XML', '<p>Segue em anexo o XML</p>',
            false, now(), '[]'::jsonb
          ) r;`,
          { papel: MAIL },
        ),
      )[0]!,
    ) as { thread_id: string; mensagem_id: string; duplicada: boolean };

    // 1) Falha fechada sem app.mail_conta_id: macuxierp_mail vê 0 linhas
    expect(linhas(rodarComo(banco.conexao, 'SELECT count(*)::int FROM mail.thread;', { papel: MAIL }))[0]).toBe('0');
    expect(linhas(rodarComo(banco.conexao, 'SELECT count(*)::int FROM mail.mensagem;', { papel: MAIL }))[0]).toBe('0');
    expect(linhas(rodarComo(banco.conexao, 'SELECT count(*)::int FROM mail.anexo;', { papel: MAIL }))[0]).toBe('0');

    // 2) João vê a thread pessoal (2 mensagens + 1 anexo) E a thread de suporte@ (1 mensagem)
    expect(
      linhas(rodarComo(banco.conexao, `${contaCtx(contaJoao)}SELECT count(*)::int FROM mail.thread;`, { papel: MAIL }))[0],
    ).toBe('2');
    expect(
      linhas(rodarComo(banco.conexao, `${contaCtx(contaJoao)}SELECT count(*)::int FROM mail.mensagem;`, { papel: MAIL }))[0],
    ).toBe('3');
    expect(
      linhas(rodarComo(banco.conexao, `${contaCtx(contaJoao)}SELECT count(*)::int FROM mail.anexo;`, { papel: MAIL }))[0],
    ).toBe('1');

    // 3) Mariana NÃO vê nem o e-mail pessoal do João nem o suporte@ (mesmo buscando por ID!)
    expect(
      linhas(
        rodarComo(
          banco.conexao,
          `${contaCtx(contaMariana)}SELECT count(*)::int FROM mail.thread WHERE id IN ('${msgJoao.thread_id}', '${entregaSuporte.thread_id}');`,
          { papel: MAIL },
        ),
      )[0],
    ).toBe('0');
    expect(
      linhas(rodarComo(banco.conexao, `${contaCtx(contaMariana)}SELECT count(*)::int FROM mail.anexo;`, { papel: MAIL }))[0],
    ).toBe('0');

    // 4) Mariana NÃO consegue inserir thread na caixa do João nem na caixa compartilhada suporte@ (RLS bloqueia!)
    recusaDetalhada(
      banco.conexao,
      `${contaCtx(contaMariana)}INSERT INTO mail.thread (conta_id, assunto) VALUES ('${contaJoao}', 'Tentativa indevida');`,
      '42501',
      /row-level security/,
      { papel: MAIL },
    );
    recusaDetalhada(
      banco.conexao,
      `${contaCtx(contaMariana)}INSERT INTO mail.thread (caixa_compartilhada_id, assunto) VALUES ('${caixaSuporte}', 'Tentativa indevida');`,
      '42501',
      /row-level security/,
      { papel: MAIL },
    );

    // 5) Ao adicionar Mariana como membro de suporte@, ela passa a ver suporte@ (mas ainda NÃO vê o pessoal do João)
    rodarComo(
      banco.conexao,
      `${pre}SELECT plataforma.mail_caixa_definir_membros('${caixaSuporte}'::uuid, '[{"conta_id":"${contaJoao}","papel":"envio"},{"conta_id":"${contaMariana}","papel":"leitura"}]'::jsonb, 'req-6');`,
      { papel: CONFIG },
    );
    expect(
      linhas(rodarComo(banco.conexao, `${contaCtx(contaMariana)}SELECT count(*)::int FROM mail.thread;`, { papel: MAIL }))[0],
    ).toBe('1');
    expect(
      linhas(
        rodarComo(
          banco.conexao,
          `${contaCtx(contaMariana)}SELECT mail.pode_enviar_caixa(NULL, '${caixaSuporte}'::uuid);`,
          { papel: MAIL },
        ),
      )[0],
    ).toBe('f');

    // 6) Ao inativar João, sessões são revogadas e RLS bloqueia acesso dele
    rodarComo(
      banco.conexao,
      `SELECT mail.criar_sessao('${contaJoao}'::uuid, '${'b'.repeat(64)}', false, now() + interval '4 hours');`,
      { papel: MAIL },
    );
    rodarComo(
      banco.conexao,
      `${pre}SELECT plataforma.mail_conta_atualizar('${contaJoao}'::uuid, NULL, NULL, NULL, false, 'req-7');`,
      { papel: CONFIG },
    );
    expect(
      linhas(
        rodarComo(banco.conexao, `SELECT count(*)::int FROM mail.sessao_por_token('${'b'.repeat(64)}');`, {
          papel: MAIL,
        }),
      )[0],
    ).toBe('0');
    expect(
      linhas(rodarComo(banco.conexao, `${contaCtx(contaJoao)}SELECT count(*)::int FROM mail.thread;`, { papel: MAIL }))[0],
    ).toBe('0');
  });

  it('(d) telemetria de entregas idempotente + revogação de chaves Resend + reexecução idempotente da 0131', () => {
    const sessaoMaster = abrirSessaoSa(SA_MASTER);
    const pre = sessaoSql(sessaoMaster);

    const primeiro = linhas(
      rodarComo(
        banco.conexao,
        `SELECT mail.registrar_evento_entrega('re_evt_001', 'bounced', 'msg_svix_1', 'financeiro@macuxifdv.com.br', 'invalido@exemplo.invalid', 'Boleto dezembro', '550', 'Caixa inexistente', '{}'::jsonb, now());`,
        { papel: MAIL },
      ),
    )[0];
    const repetido = linhas(
      rodarComo(
        banco.conexao,
        `SELECT mail.registrar_evento_entrega('re_evt_001', 'bounced', 'msg_svix_1', 'financeiro@macuxifdv.com.br', 'invalido@exemplo.invalid', 'Boleto dezembro', '550', 'Caixa inexistente', '{}'::jsonb, now());`,
        { papel: MAIL },
      ),
    )[0];
    expect(primeiro).toBe('t');
    expect(repetido).toBe('f');

    const entregas = jsonConfig<{ eventos: Array<{ resend_email_id: string; tipo_evento: string }> }>(
      pre,
      `SELECT plataforma.mail_entregas_listar('bounced', 'Boleto', 20);`,
    );
    expect(entregas.eventos).toHaveLength(1);
    expect(entregas.eventos[0]?.resend_email_id).toBe('re_evt_001');

    rodarComo(banco.conexao, `${pre}SELECT plataforma.mail_config_revogar('req-8');`, { papel: CONFIG });
    const painelAposRevogar = jsonConfig<{ config: { api_key_configurada: boolean; webhook_secret_configurado: boolean } }>(
      pre,
      'SELECT plataforma.mail_painel();',
    );
    expect(painelAposRevogar.config.api_key_configurada).toBe(false);
    expect(painelAposRevogar.config.webhook_secret_configurado).toBe(false);

    // Reexecução idempotente da 0131, 0136 e 0143 (a 0143 ampliou o retorno de mail.autenticar_por_email)
    executar(banco.conexao, 'DROP FUNCTION mail.autenticar_por_email(text);');
    rodarScript(banco.conexao, readFileSync(MIGRACAO_0131, 'utf8'), { transacao: true });
    executar(banco.conexao, "DO $$ BEGIN EXECUTE format('REVOKE CONNECT ON DATABASE %I FROM PUBLIC', current_database()); END $$;");
    rodarScript(banco.conexao, readFileSync(MIGRACAO_0136, 'utf8'), { transacao: true });
    rodarScript(banco.conexao, readFileSync(MIGRACAO_0136, 'utf8'), { transacao: true });
    rodarScript(banco.conexao, readFileSync(MIGRACAO_0143, 'utf8'), { transacao: true });
    expect(
      consultar(banco.conexao, "SELECT has_database_privilege('macuxierp_mail', current_database(), 'CONNECT')")[0],
    ).toEqual({ has_database_privilege: true });
  });
});
