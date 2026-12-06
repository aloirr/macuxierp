-- 0131 — Schema isolado `mail` e papel dedicado `macuxierp_mail` para o Macuxi Mail (Frente E, ADR 0029).
-- Aditiva e reexecutável: CREATE SCHEMA/TABLE/INDEX IF NOT EXISTS, CREATE OR REPLACE FUNCTION,
-- DROP POLICY/TRIGGER IF EXISTS e REVOKE/GRANT explícitos.
-- Isolamento estrito:
--   - `macuxierp_mail`: LOGIN, sem SUPERUSER/BYPASSRLS/CREATEDB/CREATEROLE, zero acesso aos schemas do ERP.
--   - Todas as tabelas de `mail` têm RLS ligada; acesso de funcionário exige `SET LOCAL app.mail_conta_id = '<uuid>'`.
--   - `macuxierp_config`: sem GRANT em tabela; gestão do Superadmin (`/plataforma/email`) via funções SECURITY DEFINER
--     `plataforma.mail_*` que exigem exclusivamente o perfil Master (`plataforma.exigir_perfil_master()` → MXS01/MXS13).

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Schema e papel dedicado `macuxierp_mail`
-- ---------------------------------------------------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS mail;

DO $$
BEGIN
  -- Serializa operações no catálogo global pg_authid quando múltiplos bancos efêmeros migram em paralelo no CI.
  PERFORM pg_advisory_xact_lock(hashtext('macuxierp_mail_role'));

  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'macuxierp_mail') THEN
    BEGIN
      CREATE ROLE macuxierp_mail
        LOGIN
        NOSUPERUSER
        NOCREATEDB
        NOCREATEROLE
        NOINHERIT
        NOBYPASSRLS
        NOREPLICATION;
    EXCEPTION WHEN duplicate_object OR unique_violation THEN
      NULL;
    END;
  ELSIF EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles
    WHERE rolname = 'macuxierp_mail'
      AND (NOT rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolbypassrls OR rolreplication)
  ) THEN
    ALTER ROLE macuxierp_mail
      LOGIN
      NOSUPERUSER
      NOCREATEDB
      NOCREATEROLE
      NOINHERIT
      NOBYPASSRLS
      NOREPLICATION;
  END IF;
END $$;

REVOKE ALL ON SCHEMA mail FROM PUBLIC;
REVOKE ALL ON SCHEMA mail FROM macuxierp_app, macuxierp_worker, macuxierp_leitura, macuxierp_config;
GRANT USAGE ON SCHEMA mail TO macuxierp_mail;

-- Garante que macuxierp_mail nunca receba acesso a nenhum schema do ERP.
DO $$
DECLARE
  v_schema text;
BEGIN
  FOREACH v_schema IN ARRAY ARRAY[
    'plataforma', 'core', 'cadastros', 'pedido', 'faturamento', 'fiscal', 'integracao_fdv', 'controle'
  ] LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_namespace WHERE nspname = v_schema) THEN
      EXECUTE format('REVOKE ALL ON SCHEMA %I FROM macuxierp_mail', v_schema);
    END IF;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Tabelas do schema `mail` (histórico permanente, independente da retenção de 30 dias do Resend)
-- ---------------------------------------------------------------------------------------------------------------

-- 2.1 Contas pessoais (@macuxifdv.com.br)
CREATE TABLE IF NOT EXISTS mail.conta (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nome text NOT NULL CHECK (length(trim(nome)) BETWEEN 2 AND 120),
  email text NOT NULL CHECK (email = lower(trim(email)) AND email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  senha_hash text NOT NULL CHECK (length(senha_hash) >= 20),
  deve_trocar_senha boolean NOT NULL DEFAULT true,
  totp_segredo_cifrado bytea,
  totp_ativo boolean NOT NULL DEFAULT false,
  totp_pendente boolean NOT NULL DEFAULT false,
  totp_ultimo_passo bigint,
  assinatura_texto text NOT NULL DEFAULT '',
  assinatura_html text NOT NULL DEFAULT '',
  ativa boolean NOT NULL DEFAULT true,
  falhas_login integer NOT NULL DEFAULT 0 CHECK (falhas_login >= 0),
  bloqueada_ate timestamptz,
  ultimo_acesso_em timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS mail_conta_email_uq
  ON mail.conta (lower(email)) WHERE deleted_at IS NULL;

-- 2.2 Caixas compartilhadas (suporte@, financeiro@, comercial@)
CREATE TABLE IF NOT EXISTS mail.caixa_compartilhada (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nome text NOT NULL CHECK (length(trim(nome)) BETWEEN 2 AND 120),
  email text NOT NULL CHECK (email = lower(trim(email)) AND email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  assinatura_nome text NOT NULL DEFAULT '',
  assinatura_texto text NOT NULL DEFAULT '',
  assinatura_html text NOT NULL DEFAULT '',
  ativa boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS mail_caixa_compartilhada_email_uq
  ON mail.caixa_compartilhada (lower(email)) WHERE deleted_at IS NULL;

-- 2.3 Membros de caixas compartilhadas
CREATE TABLE IF NOT EXISTS mail.caixa_membro (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  caixa_compartilhada_id uuid NOT NULL REFERENCES mail.caixa_compartilhada(id) ON DELETE CASCADE,
  conta_id uuid NOT NULL REFERENCES mail.conta(id) ON DELETE CASCADE,
  papel text NOT NULL DEFAULT 'envio' CHECK (papel IN ('leitura', 'envio')),
  ativo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (caixa_compartilhada_id, conta_id)
);
CREATE INDEX IF NOT EXISTS mail_caixa_membro_conta_idx
  ON mail.caixa_membro (conta_id) WHERE ativo AND deleted_at IS NULL;

-- 2.4 Fios de conversa (threads)
CREATE TABLE IF NOT EXISTS mail.thread (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conta_id uuid REFERENCES mail.conta(id) ON DELETE CASCADE,
  caixa_compartilhada_id uuid REFERENCES mail.caixa_compartilhada(id) ON DELETE CASCADE,
  assunto text NOT NULL DEFAULT '',
  assunto_normalizado text NOT NULL DEFAULT '',
  pasta text NOT NULL DEFAULT 'entrada'
    CHECK (pasta IN ('entrada', 'enviados', 'rascunhos', 'arquivados', 'lixeira')),
  nao_lidas integer NOT NULL DEFAULT 0 CHECK (nao_lidas >= 0),
  total_mensagens integer NOT NULL DEFAULT 0 CHECK (total_mensagens >= 0),
  tem_anexo boolean NOT NULL DEFAULT false,
  ultimo_remetente_nome text NOT NULL DEFAULT '',
  ultimo_remetente_email text NOT NULL DEFAULT '',
  trecho text NOT NULL DEFAULT '',
  ultima_mensagem_em timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CONSTRAINT mail_thread_dono_chk CHECK ((conta_id IS NOT NULL) <> (caixa_compartilhada_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS mail_thread_conta_pasta_idx
  ON mail.thread (conta_id, pasta, ultima_mensagem_em DESC)
  WHERE conta_id IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS mail_thread_caixa_pasta_idx
  ON mail.thread (caixa_compartilhada_id, pasta, ultima_mensagem_em DESC)
  WHERE caixa_compartilhada_id IS NOT NULL AND deleted_at IS NULL;

-- 2.5 Mensagens da thread
CREATE TABLE IF NOT EXISTS mail.mensagem (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id uuid NOT NULL REFERENCES mail.thread(id) ON DELETE CASCADE,
  conta_id uuid REFERENCES mail.conta(id) ON DELETE CASCADE,
  caixa_compartilhada_id uuid REFERENCES mail.caixa_compartilhada(id) ON DELETE CASCADE,
  direcao text NOT NULL CHECK (direcao IN ('entrada', 'saida', 'rascunho')),
  message_id text,
  in_reply_to text,
  references_ids text[] NOT NULL DEFAULT '{}'::text[],
  resend_email_id text,
  remetente_nome text NOT NULL DEFAULT '',
  remetente_email text NOT NULL,
  para jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(para) = 'array'),
  cc jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(cc) = 'array'),
  cco jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(cco) = 'array'),
  assunto text NOT NULL DEFAULT '',
  corpo_texto text NOT NULL DEFAULT '',
  corpo_html_sanitizado text NOT NULL DEFAULT '',
  tem_imagem_externa boolean NOT NULL DEFAULT false,
  lida boolean NOT NULL DEFAULT false,
  enviada_por_conta_id uuid REFERENCES mail.conta(id) ON DELETE SET NULL,
  enviada_em timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CONSTRAINT mail_mensagem_dono_chk CHECK ((conta_id IS NOT NULL) <> (caixa_compartilhada_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS mail_mensagem_thread_idx
  ON mail.mensagem (thread_id, enviada_em ASC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS mail_mensagem_message_id_idx
  ON mail.mensagem (message_id) WHERE message_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS mail_mensagem_resend_conta_uq
  ON mail.mensagem (resend_email_id, conta_id)
  WHERE resend_email_id IS NOT NULL AND conta_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS mail_mensagem_resend_caixa_uq
  ON mail.mensagem (resend_email_id, caixa_compartilhada_id)
  WHERE resend_email_id IS NOT NULL AND caixa_compartilhada_id IS NOT NULL;

-- 2.6 Anexos (metadados no PG, binário no S3 sob mail/anexos/{ano}/{mes}/{uuid})
CREATE TABLE IF NOT EXISTS mail.anexo (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mensagem_id uuid NOT NULL REFERENCES mail.mensagem(id) ON DELETE CASCADE,
  conta_id uuid REFERENCES mail.conta(id) ON DELETE CASCADE,
  caixa_compartilhada_id uuid REFERENCES mail.caixa_compartilhada(id) ON DELETE CASCADE,
  nome_arquivo text NOT NULL CHECK (length(trim(nome_arquivo)) BETWEEN 1 AND 255),
  mime_type text NOT NULL CHECK (length(trim(mime_type)) BETWEEN 3 AND 160),
  tamanho_bytes bigint NOT NULL CHECK (tamanho_bytes >= 0 AND tamanho_bytes <= 15728640),
  chave_s3 text NOT NULL CHECK (chave_s3 LIKE 'mail/anexos/%'),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CONSTRAINT mail_anexo_dono_chk CHECK ((conta_id IS NOT NULL) <> (caixa_compartilhada_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS mail_anexo_mensagem_idx
  ON mail.anexo (mensagem_id) WHERE deleted_at IS NULL;

-- 2.7 Configuração ativa do Resend (chaves cifradas com AES-256-GCM + HKDF no cofre da aplicação)
CREATE TABLE IF NOT EXISTS mail.config_resend (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dominio text NOT NULL DEFAULT 'macuxifdv.com.br'
    CHECK (dominio = lower(trim(dominio)) AND dominio ~ '^[a-z0-9.-]+\.[a-z]{2,}$'),
  api_key_cifrada bytea,
  api_key_mascara text NOT NULL DEFAULT '',
  webhook_secret_cifrado bytea,
  webhook_secret_mascara text NOT NULL DEFAULT '',
  aviso_externo_email text,
  assinatura_padrao_texto text NOT NULL DEFAULT '',
  assinatura_padrao_html text NOT NULL DEFAULT '',
  limite_diario integer NOT NULL DEFAULT 100 CHECK (limite_diario > 0),
  limite_mensal integer NOT NULL DEFAULT 3000 CHECK (limite_mensal > 0),
  dominio_verificado boolean NOT NULL DEFAULT false,
  mx_ativo boolean NOT NULL DEFAULT false,
  ultimo_teste_em timestamptz,
  ultimo_teste_ok boolean,
  ultimo_teste_mensagem text,
  ativa boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS mail_config_resend_ativa_uq
  ON mail.config_resend (ativa) WHERE ativa AND deleted_at IS NULL;

-- 2.8 Telemetria de entregas e eventos do webhook Resend (idempotente por resend_email_id + tipo_evento)
CREATE TABLE IF NOT EXISTS mail.evento_entrega (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  resend_email_id text NOT NULL CHECK (length(trim(resend_email_id)) > 0),
  tipo_evento text NOT NULL
    CHECK (tipo_evento IN ('sent', 'delivered', 'bounced', 'complained', 'received', 'failed')),
  svix_id text,
  remetente_email text NOT NULL DEFAULT '',
  destinatario_email text NOT NULL DEFAULT '',
  assunto text NOT NULL DEFAULT '',
  codigo_erro text,
  motivo text,
  payload_resumo jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(payload_resumo) = 'object'),
  ocorrido_em timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (resend_email_id, tipo_evento)
);
CREATE INDEX IF NOT EXISTS mail_evento_entrega_ocorrido_idx
  ON mail.evento_entrega (ocorrido_em DESC);
CREATE INDEX IF NOT EXISTS mail_evento_entrega_tipo_idx
  ON mail.evento_entrega (tipo_evento, ocorrido_em DESC);

-- 2.9 Sessões isoladas de funcionário no webmail (`mx_mail`, sem qualquer vínculo com o BKO ou Superadmin)
CREATE TABLE IF NOT EXISTS mail.sessao (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conta_id uuid NOT NULL REFERENCES mail.conta(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE CHECK (length(token_hash) >= 32),
  segundo_fator_pendente boolean NOT NULL DEFAULT false,
  expira_em timestamptz NOT NULL,
  ultimo_uso_em timestamptz NOT NULL DEFAULT now(),
  revogada_em timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);
CREATE INDEX IF NOT EXISTS mail_sessao_conta_idx
  ON mail.sessao (conta_id) WHERE revogada_em IS NULL AND deleted_at IS NULL;

-- Triggers de updated_at em todas as tabelas do schema mail
DO $$
DECLARE
  v_tab text;
BEGIN
  FOREACH v_tab IN ARRAY ARRAY[
    'conta', 'caixa_compartilhada', 'caixa_membro', 'thread', 'mensagem',
    'anexo', 'config_resend', 'evento_entrega', 'sessao'
  ] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS tocar_updated_at ON mail.%I', v_tab);
    EXECUTE format(
      'CREATE TRIGGER tocar_updated_at BEFORE UPDATE ON mail.%I FOR EACH ROW EXECUTE FUNCTION plataforma.tocar_updated_at()',
      v_tab
    );
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Funções de contexto e políticas RLS por `app.mail_conta_id` (falha fechada)
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION mail.conta_atual() RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT nullif(current_setting('app.mail_conta_id', true), '')::uuid $$;
COMMENT ON FUNCTION mail.conta_atual() IS
  'Macuxi Mail (0131): lê app.mail_conta_id da transação corrente; ausente = NULL (falha fechada na RLS).';

CREATE OR REPLACE FUNCTION mail.pode_acessar_caixa(p_conta_id uuid, p_caixa_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT CASE
      WHEN mail.conta_atual() IS NULL THEN false
      WHEN p_conta_id IS NOT NULL AND p_caixa_id IS NULL THEN
        p_conta_id = mail.conta_atual()
        AND EXISTS (
          SELECT 1 FROM mail.conta c
          WHERE c.id = p_conta_id AND c.ativa AND c.deleted_at IS NULL
        )
      WHEN p_caixa_id IS NOT NULL AND p_conta_id IS NULL THEN
        EXISTS (
          SELECT 1
          FROM mail.caixa_membro m
          JOIN mail.caixa_compartilhada cx ON cx.id = m.caixa_compartilhada_id
          JOIN mail.conta ct ON ct.id = m.conta_id
          WHERE m.caixa_compartilhada_id = p_caixa_id
            AND m.conta_id = mail.conta_atual()
            AND m.ativo AND m.deleted_at IS NULL
            AND cx.ativa AND cx.deleted_at IS NULL
            AND ct.ativa AND ct.deleted_at IS NULL
        )
      ELSE false
    END;
  $$;
COMMENT ON FUNCTION mail.pode_acessar_caixa(uuid, uuid) IS
  'Macuxi Mail (0131): verifica se app.mail_conta_id é dono da caixa pessoal ou membro ativo da caixa compartilhada.';

CREATE OR REPLACE FUNCTION mail.pode_enviar_caixa(p_conta_id uuid, p_caixa_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT CASE
      WHEN mail.conta_atual() IS NULL THEN false
      WHEN p_conta_id IS NOT NULL AND p_caixa_id IS NULL THEN
        p_conta_id = mail.conta_atual()
        AND EXISTS (
          SELECT 1 FROM mail.conta c
          WHERE c.id = p_conta_id AND c.ativa AND c.deleted_at IS NULL
        )
      WHEN p_caixa_id IS NOT NULL AND p_conta_id IS NULL THEN
        EXISTS (
          SELECT 1
          FROM mail.caixa_membro m
          JOIN mail.caixa_compartilhada cx ON cx.id = m.caixa_compartilhada_id
          JOIN mail.conta ct ON ct.id = m.conta_id
          WHERE m.caixa_compartilhada_id = p_caixa_id
            AND m.conta_id = mail.conta_atual()
            AND m.papel = 'envio'
            AND m.ativo AND m.deleted_at IS NULL
            AND cx.ativa AND cx.deleted_at IS NULL
            AND ct.ativa AND ct.deleted_at IS NULL
        )
      ELSE false
    END;
  $$;

REVOKE ALL ON FUNCTION mail.conta_atual() FROM PUBLIC;
REVOKE ALL ON FUNCTION mail.pode_acessar_caixa(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION mail.pode_enviar_caixa(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION mail.conta_atual() TO macuxierp_mail;
GRANT EXECUTE ON FUNCTION mail.pode_acessar_caixa(uuid, uuid) TO macuxierp_mail;
GRANT EXECUTE ON FUNCTION mail.pode_enviar_caixa(uuid, uuid) TO macuxierp_mail;

-- Habilita RLS em todas as 9 tabelas do schema `mail`
ALTER TABLE mail.conta ENABLE ROW LEVEL SECURITY;
ALTER TABLE mail.caixa_compartilhada ENABLE ROW LEVEL SECURITY;
ALTER TABLE mail.caixa_membro ENABLE ROW LEVEL SECURITY;
ALTER TABLE mail.thread ENABLE ROW LEVEL SECURITY;
ALTER TABLE mail.mensagem ENABLE ROW LEVEL SECURITY;
ALTER TABLE mail.anexo ENABLE ROW LEVEL SECURITY;
ALTER TABLE mail.config_resend ENABLE ROW LEVEL SECURITY;
ALTER TABLE mail.evento_entrega ENABLE ROW LEVEL SECURITY;
ALTER TABLE mail.sessao ENABLE ROW LEVEL SECURITY;

-- Políticas RLS
DROP POLICY IF EXISTS isolamento_mail_conta ON mail.conta;
CREATE POLICY isolamento_mail_conta ON mail.conta
  USING (id = mail.conta_atual())
  WITH CHECK (id = mail.conta_atual());

DROP POLICY IF EXISTS isolamento_mail_caixa_compartilhada ON mail.caixa_compartilhada;
CREATE POLICY isolamento_mail_caixa_compartilhada ON mail.caixa_compartilhada
  USING (mail.pode_acessar_caixa(NULL, id))
  WITH CHECK (false);

DROP POLICY IF EXISTS isolamento_mail_caixa_membro ON mail.caixa_membro;
CREATE POLICY isolamento_mail_caixa_membro ON mail.caixa_membro
  USING (conta_id = mail.conta_atual())
  WITH CHECK (false);

DROP POLICY IF EXISTS isolamento_mail_thread ON mail.thread;
CREATE POLICY isolamento_mail_thread ON mail.thread
  USING (mail.pode_acessar_caixa(conta_id, caixa_compartilhada_id))
  WITH CHECK (mail.pode_acessar_caixa(conta_id, caixa_compartilhada_id));

DROP POLICY IF EXISTS isolamento_mail_mensagem ON mail.mensagem;
CREATE POLICY isolamento_mail_mensagem ON mail.mensagem
  USING (mail.pode_acessar_caixa(conta_id, caixa_compartilhada_id))
  WITH CHECK (mail.pode_acessar_caixa(conta_id, caixa_compartilhada_id));

DROP POLICY IF EXISTS isolamento_mail_anexo ON mail.anexo;
CREATE POLICY isolamento_mail_anexo ON mail.anexo
  USING (mail.pode_acessar_caixa(conta_id, caixa_compartilhada_id))
  WITH CHECK (mail.pode_acessar_caixa(conta_id, caixa_compartilhada_id));

DROP POLICY IF EXISTS isolamento_mail_config_resend ON mail.config_resend;
CREATE POLICY isolamento_mail_config_resend ON mail.config_resend
  USING (false)
  WITH CHECK (false);

DROP POLICY IF EXISTS isolamento_mail_evento_entrega ON mail.evento_entrega;
CREATE POLICY isolamento_mail_evento_entrega ON mail.evento_entrega
  USING (false)
  WITH CHECK (false);

DROP POLICY IF EXISTS isolamento_mail_sessao ON mail.sessao;
CREATE POLICY isolamento_mail_sessao ON mail.sessao
  USING (conta_id = mail.conta_atual())
  WITH CHECK (conta_id = mail.conta_atual());

-- Grants mínimos por tabela para `macuxierp_mail` (e zero grants para os demais papéis)
REVOKE ALL ON ALL TABLES IN SCHEMA mail FROM PUBLIC, macuxierp_app, macuxierp_worker, macuxierp_leitura, macuxierp_config, macuxierp_mail;
GRANT SELECT, UPDATE ON mail.conta TO macuxierp_mail;
GRANT SELECT ON mail.caixa_compartilhada TO macuxierp_mail;
GRANT SELECT ON mail.caixa_membro TO macuxierp_mail;
GRANT SELECT, INSERT, UPDATE, DELETE ON mail.thread TO macuxierp_mail;
GRANT SELECT, INSERT, UPDATE, DELETE ON mail.mensagem TO macuxierp_mail;
GRANT SELECT, INSERT, UPDATE, DELETE ON mail.anexo TO macuxierp_mail;
GRANT SELECT, UPDATE, DELETE ON mail.sessao TO macuxierp_mail;

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Funções SECURITY DEFINER do motor e autenticação do webmail (EXECUTE exclusivo de `macuxierp_mail`)
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION mail.autenticar_por_email(p_email text)
  RETURNS TABLE (
    id uuid,
    nome text,
    email text,
    senha_hash text,
    deve_trocar_senha boolean,
    totp_ativo boolean,
    totp_pendente boolean,
    totp_segredo_cifrado bytea,
    totp_ultimo_passo bigint,
    ativa boolean,
    falhas_login integer,
    bloqueada_ate timestamptz
  )
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT
      c.id, c.nome, c.email, c.senha_hash, c.deve_trocar_senha,
      c.totp_ativo, c.totp_pendente, c.totp_segredo_cifrado, c.totp_ultimo_passo,
      c.ativa, c.falhas_login, c.bloqueada_ate
    FROM mail.conta c
    WHERE lower(c.email) = lower(trim(p_email))
      AND c.deleted_at IS NULL
    LIMIT 1;
  $$;

CREATE OR REPLACE FUNCTION mail.registrar_tentativa_login(p_conta_id uuid, p_sucesso boolean)
  RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_falhas integer;
BEGIN
  IF p_sucesso THEN
    UPDATE mail.conta
       SET falhas_login = 0,
           bloqueada_ate = NULL,
           ultimo_acesso_em = now()
     WHERE id = p_conta_id AND deleted_at IS NULL;
  ELSE
    UPDATE mail.conta
       SET falhas_login = falhas_login + 1,
           bloqueada_ate = CASE
             WHEN falhas_login + 1 >= 5 THEN now() + interval '15 minutes'
             ELSE bloqueada_ate
           END
     WHERE id = p_conta_id AND deleted_at IS NULL
     RETURNING falhas_login INTO v_falhas;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION mail.criar_sessao(
  p_conta_id uuid,
  p_token_hash text,
  p_segundo_fator_pendente boolean,
  p_expira_em timestamptz
) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_id uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM mail.conta WHERE id = p_conta_id AND ativa AND deleted_at IS NULL) THEN
    RAISE EXCEPTION 'conta de e-mail inativa ou inexistente' USING ERRCODE = 'insufficient_privilege';
  END IF;
  INSERT INTO mail.sessao (conta_id, token_hash, segundo_fator_pendente, expira_em, ultimo_uso_em)
  VALUES (p_conta_id, p_token_hash, coalesce(p_segundo_fator_pendente, false), p_expira_em, now())
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION mail.sessao_por_token(p_token_hash text)
  RETURNS TABLE (
    sessao_id uuid,
    conta_id uuid,
    nome text,
    email text,
    deve_trocar_senha boolean,
    totp_ativo boolean,
    totp_pendente boolean,
    segundo_fator_pendente boolean,
    expira_em timestamptz
  )
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  RETURN QUERY
  WITH ativa AS (
    UPDATE mail.sessao s
       SET ultimo_uso_em = now()
      FROM mail.conta c
     WHERE s.conta_id = c.id
       AND s.token_hash = p_token_hash
       AND s.revogada_em IS NULL
       AND s.deleted_at IS NULL
       AND s.expira_em > now()
       AND c.ativa
       AND c.deleted_at IS NULL
    RETURNING
      s.id AS sessao_id,
      c.id AS conta_id,
      c.nome,
      c.email,
      c.deve_trocar_senha,
      c.totp_ativo,
      c.totp_pendente,
      s.segundo_fator_pendente,
      s.expira_em
  )
  SELECT * FROM ativa;
END $$;

CREATE OR REPLACE FUNCTION mail.confirmar_segundo_fator_sessao(p_sessao_id uuid, p_passo bigint)
  RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_conta_id uuid;
  v_ultimo bigint;
BEGIN
  SELECT s.conta_id, c.totp_ultimo_passo
    INTO v_conta_id, v_ultimo
    FROM mail.sessao s
    JOIN mail.conta c ON c.id = s.conta_id
   WHERE s.id = p_sessao_id
     AND s.revogada_em IS NULL
     AND s.deleted_at IS NULL
     AND s.expira_em > now()
     AND c.ativa
     AND c.deleted_at IS NULL
   FOR UPDATE;

  IF v_conta_id IS NULL THEN
    RAISE EXCEPTION 'sessão de e-mail inválida' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF v_ultimo IS NOT NULL AND p_passo <= v_ultimo THEN
    RAISE EXCEPTION 'código 2FA já utilizado' USING ERRCODE = 'invalid_parameter_value', DETAIL = 'CODIGO_REUSADO';
  END IF;

  UPDATE mail.conta SET totp_ultimo_passo = p_passo WHERE id = v_conta_id;
  UPDATE mail.sessao SET segundo_fator_pendente = false, ultimo_uso_em = now() WHERE id = p_sessao_id;
END $$;

CREATE OR REPLACE FUNCTION mail.ler_config_ativa_motor()
  RETURNS TABLE (
    id uuid,
    dominio text,
    api_key_cifrada bytea,
    webhook_secret_cifrado bytea,
    aviso_externo_email text,
    assinatura_padrao_texto text,
    assinatura_padrao_html text,
    limite_diario integer,
    limite_mensal integer,
    dominio_verificado boolean,
    mx_ativo boolean
  )
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT
      r.id, r.dominio, r.api_key_cifrada, r.webhook_secret_cifrado, r.aviso_externo_email,
      r.assinatura_padrao_texto, r.assinatura_padrao_html, r.limite_diario, r.limite_mensal,
      r.dominio_verificado, r.mx_ativo
    FROM mail.config_resend r
    WHERE r.ativa AND r.deleted_at IS NULL
    LIMIT 1;
  $$;

CREATE OR REPLACE FUNCTION mail.registrar_evento_entrega(
  p_resend_email_id text,
  p_tipo_evento text,
  p_svix_id text,
  p_remetente_email text,
  p_destinatario_email text,
  p_assunto text,
  p_codigo_erro text,
  p_motivo text,
  p_payload_resumo jsonb,
  p_ocorrido_em timestamptz
) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_inserido uuid;
BEGIN
  INSERT INTO mail.evento_entrega (
    resend_email_id, tipo_evento, svix_id, remetente_email, destinatario_email,
    assunto, codigo_erro, motivo, payload_resumo, ocorrido_em
  )
  VALUES (
    trim(p_resend_email_id),
    p_tipo_evento,
    nullif(trim(coalesce(p_svix_id, '')), ''),
    lower(trim(coalesce(p_remetente_email, ''))),
    lower(trim(coalesce(p_destinatario_email, ''))),
    coalesce(p_assunto, ''),
    nullif(trim(coalesce(p_codigo_erro, '')), ''),
    nullif(trim(coalesce(p_motivo, '')), ''),
    coalesce(p_payload_resumo, '{}'::jsonb),
    coalesce(p_ocorrido_em, now())
  )
  ON CONFLICT (resend_email_id, tipo_evento) DO NOTHING
  RETURNING id INTO v_inserido;

  RETURN v_inserido IS NOT NULL;
END $$;

CREATE OR REPLACE FUNCTION mail.resolver_destinatarios(p_emails text[])
  RETURNS TABLE (
    tipo text,
    conta_id uuid,
    caixa_compartilhada_id uuid,
    email text
  )
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    WITH normalizados AS (
      SELECT DISTINCT lower(trim(e)) AS email
      FROM unnest(coalesce(p_emails, '{}'::text[])) AS e
      WHERE length(trim(e)) > 0
    )
    SELECT 'conta'::text AS tipo, c.id AS conta_id, NULL::uuid AS caixa_compartilhada_id, c.email
    FROM mail.conta c
    JOIN normalizados n ON lower(c.email) = n.email
    WHERE c.ativa AND c.deleted_at IS NULL
    UNION ALL
    SELECT 'caixa_compartilhada'::text AS tipo, NULL::uuid AS conta_id, cx.id AS caixa_compartilhada_id, cx.email
    FROM mail.caixa_compartilhada cx
    JOIN normalizados n ON lower(cx.email) = n.email
    WHERE cx.ativa AND cx.deleted_at IS NULL;
  $$;

CREATE OR REPLACE FUNCTION mail.entregar_mensagem_inbound(
  p_conta_id uuid,
  p_caixa_compartilhada_id uuid,
  p_resend_email_id text,
  p_message_id text,
  p_in_reply_to text,
  p_references_ids text[],
  p_remetente_nome text,
  p_remetente_email text,
  p_para jsonb,
  p_cc jsonb,
  p_assunto text,
  p_corpo_texto text,
  p_corpo_html_sanitizado text,
  p_tem_imagem_externa boolean,
  p_enviada_em timestamptz,
  p_anexos jsonb
) RETURNS TABLE (
  thread_id uuid,
  mensagem_id uuid,
  duplicada boolean
)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_existente_msg uuid;
  v_existente_thread uuid;
  v_thread_id uuid;
  v_msg_id uuid;
  v_assunto_norm text;
  v_trecho text;
  v_tem_anexo boolean := (jsonb_typeof(coalesce(p_anexos, '[]'::jsonb)) = 'array' AND jsonb_array_length(coalesce(p_anexos, '[]'::jsonb)) > 0);
  v_refs text[] := coalesce(p_references_ids, '{}'::text[]);
  v_item jsonb;
BEGIN
  IF (p_conta_id IS NOT NULL) = (p_caixa_compartilhada_id IS NOT NULL) THEN
    RAISE EXCEPTION 'destinatário deve informar exatamente uma caixa (pessoal ou compartilhada)'
      USING ERRCODE = 'check_violation';
  END IF;

  -- Idempotência por resend_email_id + caixa dona
  IF p_resend_email_id IS NOT NULL AND length(trim(p_resend_email_id)) > 0 THEN
    SELECT m.id, m.thread_id
      INTO v_existente_msg, v_existente_thread
      FROM mail.mensagem m
     WHERE m.resend_email_id = trim(p_resend_email_id)
       AND ((p_conta_id IS NOT NULL AND m.conta_id = p_conta_id)
         OR (p_caixa_compartilhada_id IS NOT NULL AND m.caixa_compartilhada_id = p_caixa_compartilhada_id))
     LIMIT 1;
    IF v_existente_msg IS NOT NULL THEN
      RETURN QUERY SELECT v_existente_thread, v_existente_msg, true;
      RETURN;
    END IF;
  END IF;

  IF p_in_reply_to IS NOT NULL AND length(trim(p_in_reply_to)) > 0 THEN
    v_refs := array_append(v_refs, trim(p_in_reply_to));
  END IF;

  v_assunto_norm := lower(trim(regexp_replace(coalesce(p_assunto, ''), '^\s*((re|fwd|enc|res)\s*:\s*)+', '', 'i')));
  v_trecho := left(regexp_replace(trim(coalesce(p_corpo_texto, '')), '\s+', ' ', 'g'), 220);

  -- Busca thread existente por In-Reply-To / References na mesma caixa
  IF array_length(v_refs, 1) > 0 THEN
    SELECT m.thread_id
      INTO v_thread_id
      FROM mail.mensagem m
     WHERE m.message_id = ANY (v_refs)
       AND m.deleted_at IS NULL
       AND ((p_conta_id IS NOT NULL AND m.conta_id = p_conta_id)
         OR (p_caixa_compartilhada_id IS NOT NULL AND m.caixa_compartilhada_id = p_caixa_compartilhada_id))
     ORDER BY m.enviada_em DESC
     LIMIT 1;
  END IF;

  IF v_thread_id IS NULL THEN
    INSERT INTO mail.thread (
      conta_id, caixa_compartilhada_id, assunto, assunto_normalizado, pasta,
      nao_lidas, total_mensagens, tem_anexo, ultimo_remetente_nome, ultimo_remetente_email,
      trecho, ultima_mensagem_em
    )
    VALUES (
      p_conta_id, p_caixa_compartilhada_id, coalesce(p_assunto, '(sem assunto)'), v_assunto_norm, 'entrada',
      1, 1, v_tem_anexo, coalesce(p_remetente_nome, ''), lower(trim(p_remetente_email)),
      v_trecho, coalesce(p_enviada_em, now())
    )
    RETURNING id INTO v_thread_id;
  ELSE
    UPDATE mail.thread
       SET pasta = CASE WHEN pasta = 'lixeira' THEN pasta ELSE 'entrada' END,
           nao_lidas = nao_lidas + 1,
           total_mensagens = total_mensagens + 1,
           tem_anexo = tem_anexo OR v_tem_anexo,
           ultimo_remetente_nome = coalesce(p_remetente_nome, ''),
           ultimo_remetente_email = lower(trim(p_remetente_email)),
           trecho = v_trecho,
           ultima_mensagem_em = greatest(ultima_mensagem_em, coalesce(p_enviada_em, now()))
     WHERE id = v_thread_id;
  END IF;

  INSERT INTO mail.mensagem (
    thread_id, conta_id, caixa_compartilhada_id, direcao, message_id, in_reply_to,
    references_ids, resend_email_id, remetente_nome, remetente_email, para, cc, cco,
    assunto, corpo_texto, corpo_html_sanitizado, tem_imagem_externa, lida, enviada_em
  )
  VALUES (
    v_thread_id, p_conta_id, p_caixa_compartilhada_id, 'entrada',
    nullif(trim(coalesce(p_message_id, '')), ''),
    nullif(trim(coalesce(p_in_reply_to, '')), ''),
    coalesce(p_references_ids, '{}'::text[]),
    nullif(trim(coalesce(p_resend_email_id, '')), ''),
    coalesce(p_remetente_nome, ''),
    lower(trim(p_remetente_email)),
    coalesce(p_para, '[]'::jsonb),
    coalesce(p_cc, '[]'::jsonb),
    '[]'::jsonb,
    coalesce(p_assunto, '(sem assunto)'),
    coalesce(p_corpo_texto, ''),
    coalesce(p_corpo_html_sanitizado, ''),
    coalesce(p_tem_imagem_externa, false),
    false,
    coalesce(p_enviada_em, now())
  )
  RETURNING id INTO v_msg_id;

  IF v_tem_anexo THEN
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_anexos) LOOP
      INSERT INTO mail.anexo (
        mensagem_id, conta_id, caixa_compartilhada_id,
        nome_arquivo, mime_type, tamanho_bytes, chave_s3, sha256
      )
      VALUES (
        v_msg_id,
        p_conta_id,
        p_caixa_compartilhada_id,
        v_item->>'nome_arquivo',
        v_item->>'mime_type',
        (v_item->>'tamanho_bytes')::bigint,
        v_item->>'chave_s3',
        v_item->>'sha256'
      );
    END LOOP;
  END IF;

  RETURN QUERY SELECT v_thread_id, v_msg_id, false;
END $$;

REVOKE ALL ON FUNCTION mail.autenticar_por_email(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION mail.registrar_tentativa_login(uuid, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION mail.criar_sessao(uuid, text, boolean, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION mail.sessao_por_token(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION mail.confirmar_segundo_fator_sessao(uuid, bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION mail.ler_config_ativa_motor() FROM PUBLIC;
REVOKE ALL ON FUNCTION mail.registrar_evento_entrega(text, text, text, text, text, text, text, text, jsonb, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION mail.resolver_destinatarios(text[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION mail.entregar_mensagem_inbound(uuid, uuid, text, text, text, text[], text, text, jsonb, jsonb, text, text, text, boolean, timestamptz, jsonb) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION mail.autenticar_por_email(text) TO macuxierp_mail;
GRANT EXECUTE ON FUNCTION mail.registrar_tentativa_login(uuid, boolean) TO macuxierp_mail;
GRANT EXECUTE ON FUNCTION mail.criar_sessao(uuid, text, boolean, timestamptz) TO macuxierp_mail;
GRANT EXECUTE ON FUNCTION mail.sessao_por_token(text) TO macuxierp_mail;
GRANT EXECUTE ON FUNCTION mail.confirmar_segundo_fator_sessao(uuid, bigint) TO macuxierp_mail;
GRANT EXECUTE ON FUNCTION mail.ler_config_ativa_motor() TO macuxierp_mail;
GRANT EXECUTE ON FUNCTION mail.registrar_evento_entrega(text, text, text, text, text, text, text, text, jsonb, timestamptz) TO macuxierp_mail;
GRANT EXECUTE ON FUNCTION mail.resolver_destinatarios(text[]) TO macuxierp_mail;
GRANT EXECUTE ON FUNCTION mail.entregar_mensagem_inbound(uuid, uuid, text, text, text, text[], text, text, jsonb, jsonb, text, text, text, boolean, timestamptz, jsonb) TO macuxierp_mail;

-- ---------------------------------------------------------------------------------------------------------------
-- 5. Funções SECURITY DEFINER do Superadmin (`/plataforma/email`, EXECUTE exclusivo de `macuxierp_config`)
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION plataforma.mail_painel() RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_contas jsonb;
  v_caixas jsonb;
  v_config jsonb;
  v_eventos jsonb;
  v_envios_hoje integer;
  v_envios_mes integer;
  v_entregues integer;
  v_bounces integer;
BEGIN
  PERFORM plataforma.exigir_perfil_master();

  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'id', c.id,
      'nome', c.nome,
      'email', c.email,
      'totp_status', CASE
        WHEN c.totp_ativo THEN 'ativo'
        WHEN c.totp_pendente THEN 'pendente'
        ELSE 'desligado'
      END,
      'ativa', c.ativa,
      'deve_trocar_senha', c.deve_trocar_senha,
      'assinatura_texto', c.assinatura_texto,
      'assinatura_html', c.assinatura_html,
      'ultimo_acesso_em', CASE WHEN c.ultimo_acesso_em IS NULL THEN NULL ELSE to_char(c.ultimo_acesso_em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END,
      'created_at', to_char(c.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    ) ORDER BY c.ativa DESC, lower(c.nome) ASC
  ), '[]'::jsonb)
  INTO v_contas
  FROM mail.conta c
  WHERE c.deleted_at IS NULL;

  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'id', cx.id,
      'nome', cx.nome,
      'email', cx.email,
      'assinatura_nome', cx.assinatura_nome,
      'assinatura_texto', cx.assinatura_texto,
      'assinatura_html', cx.assinatura_html,
      'ativa', cx.ativa,
      'membros', coalesce((
        SELECT jsonb_agg(
          jsonb_build_object(
            'conta_id', ct.id,
            'nome', ct.nome,
            'email', ct.email,
            'papel', m.papel
          ) ORDER BY lower(ct.nome) ASC
        )
        FROM mail.caixa_membro m
        JOIN mail.conta ct ON ct.id = m.conta_id AND ct.deleted_at IS NULL
        WHERE m.caixa_compartilhada_id = cx.id AND m.ativo AND m.deleted_at IS NULL
      ), '[]'::jsonb)
    ) ORDER BY cx.ativa DESC, lower(cx.email) ASC
  ), '[]'::jsonb)
  INTO v_caixas
  FROM mail.caixa_compartilhada cx
  WHERE cx.deleted_at IS NULL;

  SELECT jsonb_build_object(
    'dominio', r.dominio,
    'api_key_configurada', (r.api_key_cifrada IS NOT NULL),
    'api_key_mascara', r.api_key_mascara,
    'webhook_secret_configurado', (r.webhook_secret_cifrado IS NOT NULL),
    'webhook_secret_mascara', r.webhook_secret_mascara,
    'aviso_externo_email', r.aviso_externo_email,
    'assinatura_padrao_texto', r.assinatura_padrao_texto,
    'assinatura_padrao_html', r.assinatura_padrao_html,
    'limite_diario', r.limite_diario,
    'limite_mensal', r.limite_mensal,
    'dominio_verificado', r.dominio_verificado,
    'mx_ativo', r.mx_ativo,
    'ultimo_teste_em', CASE WHEN r.ultimo_teste_em IS NULL THEN NULL ELSE to_char(r.ultimo_teste_em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END,
    'ultimo_teste_ok', r.ultimo_teste_ok,
    'ultimo_teste_mensagem', r.ultimo_teste_mensagem
  )
  INTO v_config
  FROM mail.config_resend r
  WHERE r.ativa AND r.deleted_at IS NULL
  LIMIT 1;

  IF v_config IS NULL THEN
    v_config := jsonb_build_object(
      'dominio', 'macuxifdv.com.br',
      'api_key_configurada', false,
      'api_key_mascara', '',
      'webhook_secret_configurado', false,
      'webhook_secret_mascara', '',
      'aviso_externo_email', NULL,
      'assinatura_padrao_texto', '',
      'assinatura_padrao_html', '',
      'limite_diario', 100,
      'limite_mensal', 3000,
      'dominio_verificado', false,
      'mx_ativo', false,
      'ultimo_teste_em', NULL,
      'ultimo_teste_ok', NULL,
      'ultimo_teste_mensagem', NULL
    );
  END IF;

  SELECT
    count(*) FILTER (
      WHERE e.tipo_evento = 'sent'
        AND e.ocorrido_em >= date_trunc('day', now() AT TIME ZONE 'America/Manaus') AT TIME ZONE 'America/Manaus'
    )::integer,
    count(*) FILTER (
      WHERE e.tipo_evento = 'sent'
        AND e.ocorrido_em >= date_trunc('month', now() AT TIME ZONE 'America/Manaus') AT TIME ZONE 'America/Manaus'
    )::integer,
    count(*) FILTER (
      WHERE e.tipo_evento = 'delivered'
        AND e.ocorrido_em >= now() - interval '30 days'
    )::integer,
    count(*) FILTER (
      WHERE e.tipo_evento IN ('bounced', 'complained', 'failed')
        AND e.ocorrido_em >= now() - interval '30 days'
    )::integer
  INTO v_envios_hoje, v_envios_mes, v_entregues, v_bounces
  FROM mail.evento_entrega e
  WHERE e.deleted_at IS NULL;

  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'id', t.id,
      'resend_email_id', t.resend_email_id,
      'tipo_evento', t.tipo_evento,
      'remetente_email', t.remetente_email,
      'destinatario_email', t.destinatario_email,
      'assunto', t.assunto,
      'codigo_erro', t.codigo_erro,
      'motivo', t.motivo,
      'ocorrido_em', to_char(t.ocorrido_em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    ) ORDER BY t.ocorrido_em DESC
  ), '[]'::jsonb)
  INTO v_eventos
  FROM (
    SELECT e.*
    FROM mail.evento_entrega e
    WHERE e.deleted_at IS NULL
      AND e.tipo_evento IN ('delivered', 'bounced', 'complained', 'failed')
    ORDER BY e.ocorrido_em DESC
    LIMIT 20
  ) t;

  RETURN jsonb_build_object(
    'contas', v_contas,
    'caixas_compartilhadas', v_caixas,
    'config', v_config,
    'metricas', jsonb_build_object(
      'envios_hoje', coalesce(v_envios_hoje, 0),
      'envios_mes', coalesce(v_envios_mes, 0),
      'entregues_30d', coalesce(v_entregues, 0),
      'bounces_30d', coalesce(v_bounces, 0)
    ),
    'ultimos_eventos', v_eventos
  );
END $$;

CREATE OR REPLACE FUNCTION plataforma.mail_conta_criar(
  p_nome text,
  p_email text,
  p_senha_hash text,
  p_assinatura_texto text,
  p_assinatura_html text,
  p_request_id text
) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_perfil_master();
  v_email text := lower(trim(p_email));
  v_id uuid;
BEGIN
  IF EXISTS (SELECT 1 FROM mail.caixa_compartilhada WHERE lower(email) = v_email AND deleted_at IS NULL) THEN
    RAISE EXCEPTION 'e-mail já usado por uma caixa compartilhada'
      USING ERRCODE = 'unique_violation', DETAIL = 'email_em_uso';
  END IF;

  INSERT INTO mail.conta (nome, email, senha_hash, deve_trocar_senha, assinatura_texto, assinatura_html, ativa)
  VALUES (trim(p_nome), v_email, p_senha_hash, true, coalesce(p_assinatura_texto, ''), coalesce(p_assinatura_html, ''), true)
  RETURNING id INTO v_id;

  PERFORM plataforma.auditar_superadmin(
    plataforma.tenant_referencia(), v_sa, 'plataforma.email.conta_criar', 'mail_conta', v_id,
    NULL, jsonb_build_object('ativa', true), p_request_id
  );
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION plataforma.mail_conta_atualizar(
  p_id uuid,
  p_nome text,
  p_assinatura_texto text,
  p_assinatura_html text,
  p_ativa boolean,
  p_request_id text
) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_perfil_master();
  v_antes_ativa boolean;
BEGIN
  SELECT ativa INTO v_antes_ativa FROM mail.conta WHERE id = p_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'conta de e-mail não encontrada' USING ERRCODE = 'no_data_found';
  END IF;

  UPDATE mail.conta
     SET nome = coalesce(nullif(trim(p_nome), ''), nome),
         assinatura_texto = coalesce(p_assinatura_texto, assinatura_texto),
         assinatura_html = coalesce(p_assinatura_html, assinatura_html),
         ativa = coalesce(p_ativa, ativa)
   WHERE id = p_id;

  IF p_ativa IS FALSE THEN
    UPDATE mail.sessao SET revogada_em = now() WHERE conta_id = p_id AND revogada_em IS NULL;
  END IF;

  PERFORM plataforma.auditar_superadmin(
    plataforma.tenant_referencia(), v_sa, 'plataforma.email.conta_editar', 'mail_conta', p_id,
    jsonb_build_object('ativa', v_antes_ativa),
    jsonb_build_object('ativa', coalesce(p_ativa, v_antes_ativa)),
    p_request_id
  );
END $$;

CREATE OR REPLACE FUNCTION plataforma.mail_conta_redefinir_senha(
  p_id uuid,
  p_senha_hash text,
  p_request_id text
) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_perfil_master();
BEGIN
  UPDATE mail.conta
     SET senha_hash = p_senha_hash,
         deve_trocar_senha = true,
         falhas_login = 0,
         bloqueada_ate = NULL
   WHERE id = p_id AND deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'conta de e-mail não encontrada' USING ERRCODE = 'no_data_found';
  END IF;

  UPDATE mail.sessao SET revogada_em = now() WHERE conta_id = p_id AND revogada_em IS NULL;

  PERFORM plataforma.auditar_superadmin(
    plataforma.tenant_referencia(), v_sa, 'plataforma.email.conta_redefinir_senha', 'mail_conta', p_id,
    NULL, jsonb_build_object('deve_trocar_senha', true), p_request_id
  );
END $$;

CREATE OR REPLACE FUNCTION plataforma.mail_caixa_criar(
  p_nome text,
  p_email text,
  p_assinatura_nome text,
  p_assinatura_texto text,
  p_assinatura_html text,
  p_membros jsonb,
  p_request_id text
) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_perfil_master();
  v_email text := lower(trim(p_email));
  v_id uuid;
  v_m jsonb;
BEGIN
  IF EXISTS (SELECT 1 FROM mail.conta WHERE lower(email) = v_email AND deleted_at IS NULL) THEN
    RAISE EXCEPTION 'e-mail já usado por uma conta pessoal'
      USING ERRCODE = 'unique_violation', DETAIL = 'email_em_uso';
  END IF;

  INSERT INTO mail.caixa_compartilhada (nome, email, assinatura_nome, assinatura_texto, assinatura_html, ativa)
  VALUES (
    trim(p_nome), v_email,
    coalesce(nullif(trim(p_assinatura_nome), ''), trim(p_nome)),
    coalesce(p_assinatura_texto, ''),
    coalesce(p_assinatura_html, ''),
    true
  )
  RETURNING id INTO v_id;

  IF p_membros IS NOT NULL AND jsonb_typeof(p_membros) = 'array' THEN
    FOR v_m IN SELECT * FROM jsonb_array_elements(p_membros) LOOP
      INSERT INTO mail.caixa_membro (caixa_compartilhada_id, conta_id, papel, ativo)
      VALUES (v_id, (v_m->>'conta_id')::uuid, coalesce(nullif(v_m->>'papel', ''), 'envio'), true)
      ON CONFLICT (caixa_compartilhada_id, conta_id)
      DO UPDATE SET papel = EXCLUDED.papel, ativo = true, deleted_at = NULL;
    END LOOP;
  END IF;

  PERFORM plataforma.auditar_superadmin(
    plataforma.tenant_referencia(), v_sa, 'plataforma.email.caixa_criar', 'mail_caixa_compartilhada', v_id,
    NULL, jsonb_build_object('ativa', true), p_request_id
  );
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION plataforma.mail_caixa_atualizar(
  p_id uuid,
  p_nome text,
  p_assinatura_nome text,
  p_assinatura_texto text,
  p_assinatura_html text,
  p_ativa boolean,
  p_request_id text
) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_perfil_master();
  v_antes_ativa boolean;
BEGIN
  SELECT ativa INTO v_antes_ativa FROM mail.caixa_compartilhada WHERE id = p_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'caixa compartilhada não encontrada' USING ERRCODE = 'no_data_found';
  END IF;

  UPDATE mail.caixa_compartilhada
     SET nome = coalesce(nullif(trim(p_nome), ''), nome),
         assinatura_nome = coalesce(p_assinatura_nome, assinatura_nome),
         assinatura_texto = coalesce(p_assinatura_texto, assinatura_texto),
         assinatura_html = coalesce(p_assinatura_html, assinatura_html),
         ativa = coalesce(p_ativa, ativa)
   WHERE id = p_id;

  PERFORM plataforma.auditar_superadmin(
    plataforma.tenant_referencia(), v_sa, 'plataforma.email.caixa_editar', 'mail_caixa_compartilhada', p_id,
    jsonb_build_object('ativa', v_antes_ativa),
    jsonb_build_object('ativa', coalesce(p_ativa, v_antes_ativa)),
    p_request_id
  );
END $$;

CREATE OR REPLACE FUNCTION plataforma.mail_caixa_definir_membros(
  p_caixa_id uuid,
  p_membros jsonb,
  p_request_id text
) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_perfil_master();
  v_m jsonb;
  v_ativos uuid[] := '{}'::uuid[];
BEGIN
  IF NOT EXISTS (SELECT 1 FROM mail.caixa_compartilhada WHERE id = p_caixa_id AND deleted_at IS NULL) THEN
    RAISE EXCEPTION 'caixa compartilhada não encontrada' USING ERRCODE = 'no_data_found';
  END IF;
  IF p_membros IS NULL OR jsonb_typeof(p_membros) <> 'array' THEN
    RAISE EXCEPTION 'lista de membros inválida' USING ERRCODE = 'check_violation';
  END IF;

  FOR v_m IN SELECT * FROM jsonb_array_elements(p_membros) LOOP
    v_ativos := array_append(v_ativos, (v_m->>'conta_id')::uuid);
    INSERT INTO mail.caixa_membro (caixa_compartilhada_id, conta_id, papel, ativo)
    VALUES (p_caixa_id, (v_m->>'conta_id')::uuid, coalesce(nullif(v_m->>'papel', ''), 'envio'), true)
    ON CONFLICT (caixa_compartilhada_id, conta_id)
    DO UPDATE SET papel = EXCLUDED.papel, ativo = true, deleted_at = NULL;
  END LOOP;

  UPDATE mail.caixa_membro
     SET ativo = false
   WHERE caixa_compartilhada_id = p_caixa_id
     AND NOT (conta_id = ANY (v_ativos));

  PERFORM plataforma.auditar_superadmin(
    plataforma.tenant_referencia(), v_sa, 'plataforma.email.caixa_membros', 'mail_caixa_compartilhada', p_caixa_id,
    NULL, jsonb_build_object('total_membros', coalesce(array_length(v_ativos, 1), 0)), p_request_id
  );
END $$;

CREATE OR REPLACE FUNCTION plataforma.mail_assinatura_padrao_salvar(
  p_texto text,
  p_html text,
  p_request_id text
) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_perfil_master();
  v_id uuid;
BEGIN
  SELECT id INTO v_id FROM mail.config_resend WHERE ativa AND deleted_at IS NULL LIMIT 1 FOR UPDATE;
  IF v_id IS NULL THEN
    INSERT INTO mail.config_resend (dominio, assinatura_padrao_texto, assinatura_padrao_html, ativa)
    VALUES ('macuxifdv.com.br', coalesce(p_texto, ''), coalesce(p_html, ''), true)
    RETURNING id INTO v_id;
  ELSE
    UPDATE mail.config_resend
       SET assinatura_padrao_texto = coalesce(p_texto, ''),
           assinatura_padrao_html = coalesce(p_html, '')
     WHERE id = v_id;
  END IF;

  PERFORM plataforma.auditar_superadmin(
    plataforma.tenant_referencia(), v_sa, 'plataforma.email.assinatura_salvar', 'mail_config_resend', v_id,
    NULL, jsonb_build_object('assinatura_atualizada', true), p_request_id
  );
END $$;

CREATE OR REPLACE FUNCTION plataforma.mail_config_salvar(
  p_dominio text,
  p_api_key_cifrada bytea,
  p_api_key_mascara text,
  p_webhook_secret_cifrado bytea,
  p_webhook_secret_mascara text,
  p_aviso_externo_email text,
  p_limite_diario integer,
  p_limite_mensal integer,
  p_request_id text
) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_perfil_master();
  v_id uuid;
  v_dominio text := lower(trim(coalesce(nullif(p_dominio, ''), 'macuxifdv.com.br')));
BEGIN
  SELECT id INTO v_id FROM mail.config_resend WHERE ativa AND deleted_at IS NULL LIMIT 1 FOR UPDATE;
  IF v_id IS NULL THEN
    INSERT INTO mail.config_resend (
      dominio, api_key_cifrada, api_key_mascara,
      webhook_secret_cifrado, webhook_secret_mascara,
      aviso_externo_email, limite_diario, limite_mensal, ativa
    )
    VALUES (
      v_dominio, p_api_key_cifrada, coalesce(p_api_key_mascara, ''),
      p_webhook_secret_cifrado, coalesce(p_webhook_secret_mascara, ''),
      nullif(lower(trim(coalesce(p_aviso_externo_email, ''))), ''),
      coalesce(p_limite_diario, 100), coalesce(p_limite_mensal, 3000), true
    )
    RETURNING id INTO v_id;
  ELSE
    UPDATE mail.config_resend
       SET dominio = v_dominio,
           api_key_cifrada = coalesce(p_api_key_cifrada, api_key_cifrada),
           api_key_mascara = CASE WHEN p_api_key_cifrada IS NOT NULL THEN coalesce(p_api_key_mascara, '') ELSE api_key_mascara END,
           webhook_secret_cifrado = coalesce(p_webhook_secret_cifrado, webhook_secret_cifrado),
           webhook_secret_mascara = CASE WHEN p_webhook_secret_cifrado IS NOT NULL THEN coalesce(p_webhook_secret_mascara, '') ELSE webhook_secret_mascara END,
           aviso_externo_email = nullif(lower(trim(coalesce(p_aviso_externo_email, ''))), ''),
           limite_diario = coalesce(p_limite_diario, limite_diario),
           limite_mensal = coalesce(p_limite_mensal, limite_mensal)
     WHERE id = v_id;
  END IF;

  PERFORM plataforma.auditar_superadmin(
    plataforma.tenant_referencia(), v_sa, 'plataforma.email.config_salvar', 'mail_config_resend', v_id,
    NULL,
    jsonb_build_object(
      'dominio', v_dominio,
      'api_key_atualizada', (p_api_key_cifrada IS NOT NULL),
      'webhook_secret_atualizado', (p_webhook_secret_cifrado IS NOT NULL)
    ),
    p_request_id
  );
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION plataforma.mail_config_ler_cifrada()
  RETURNS TABLE (
    id uuid,
    dominio text,
    api_key_cifrada bytea,
    webhook_secret_cifrado bytea
  )
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  PERFORM plataforma.exigir_perfil_master();
  RETURN QUERY
  SELECT r.id, r.dominio, r.api_key_cifrada, r.webhook_secret_cifrado
  FROM mail.config_resend r
  WHERE r.ativa AND r.deleted_at IS NULL
  LIMIT 1;
END $$;

CREATE OR REPLACE FUNCTION plataforma.mail_config_registrar_teste(
  p_dominio_verificado boolean,
  p_mx_ativo boolean,
  p_ok boolean,
  p_mensagem text,
  p_request_id text
) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_perfil_master();
  v_id uuid;
BEGIN
  SELECT id INTO v_id FROM mail.config_resend WHERE ativa AND deleted_at IS NULL LIMIT 1 FOR UPDATE;
  IF v_id IS NULL THEN
    RAISE EXCEPTION 'configuração Resend não encontrada' USING ERRCODE = 'no_data_found';
  END IF;

  UPDATE mail.config_resend
     SET dominio_verificado = coalesce(p_dominio_verificado, dominio_verificado),
         mx_ativo = coalesce(p_mx_ativo, mx_ativo),
         ultimo_teste_em = now(),
         ultimo_teste_ok = coalesce(p_ok, false),
         ultimo_teste_mensagem = left(coalesce(p_mensagem, ''), 300)
   WHERE id = v_id;

  PERFORM plataforma.auditar_superadmin(
    plataforma.tenant_referencia(), v_sa, 'plataforma.email.config_testar', 'mail_config_resend', v_id,
    NULL, jsonb_build_object('ok', coalesce(p_ok, false), 'dominio_verificado', coalesce(p_dominio_verificado, false)), p_request_id
  );
END $$;

CREATE OR REPLACE FUNCTION plataforma.mail_config_revogar(p_request_id text) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_perfil_master();
  v_id uuid;
BEGIN
  SELECT id INTO v_id FROM mail.config_resend WHERE ativa AND deleted_at IS NULL LIMIT 1 FOR UPDATE;
  IF v_id IS NULL THEN
    RETURN;
  END IF;

  UPDATE mail.config_resend
     SET api_key_cifrada = NULL,
         api_key_mascara = '',
         webhook_secret_cifrado = NULL,
         webhook_secret_mascara = '',
         dominio_verificado = false,
         mx_ativo = false,
         ultimo_teste_em = NULL,
         ultimo_teste_ok = NULL,
         ultimo_teste_mensagem = NULL
   WHERE id = v_id;

  PERFORM plataforma.auditar_superadmin(
    plataforma.tenant_referencia(), v_sa, 'plataforma.email.config_revogar', 'mail_config_resend', v_id,
    NULL, jsonb_build_object('revogado', true), p_request_id
  );
END $$;

CREATE OR REPLACE FUNCTION plataforma.mail_entregas_listar(
  p_tipo text DEFAULT NULL,
  p_busca text DEFAULT NULL,
  p_limite integer DEFAULT 50
) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_lim integer := greatest(1, least(coalesce(p_limite, 50), 200));
  v_tipo text := nullif(trim(coalesce(p_tipo, '')), '');
  v_busca text := nullif(trim(coalesce(p_busca, '')), '');
  v_itens jsonb;
BEGIN
  PERFORM plataforma.exigir_perfil_master();

  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'id', t.id,
      'resend_email_id', t.resend_email_id,
      'tipo_evento', t.tipo_evento,
      'remetente_email', t.remetente_email,
      'destinatario_email', t.destinatario_email,
      'assunto', t.assunto,
      'codigo_erro', t.codigo_erro,
      'motivo', t.motivo,
      'ocorrido_em', to_char(t.ocorrido_em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    ) ORDER BY t.ocorrido_em DESC
  ), '[]'::jsonb)
  INTO v_itens
  FROM (
    SELECT e.*
    FROM mail.evento_entrega e
    WHERE e.deleted_at IS NULL
      AND (v_tipo IS NULL OR e.tipo_evento = v_tipo)
      AND (
        v_busca IS NULL
        OR e.remetente_email ILIKE '%' || v_busca || '%'
        OR e.destinatario_email ILIKE '%' || v_busca || '%'
        OR e.assunto ILIKE '%' || v_busca || '%'
      )
    ORDER BY e.ocorrido_em DESC
    LIMIT v_lim
  ) t;

  RETURN jsonb_build_object('eventos', v_itens);
END $$;

REVOKE ALL ON FUNCTION plataforma.mail_painel() FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.mail_conta_criar(text, text, text, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.mail_conta_atualizar(uuid, text, text, text, boolean, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.mail_conta_redefinir_senha(uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.mail_caixa_criar(text, text, text, text, text, jsonb, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.mail_caixa_atualizar(uuid, text, text, text, text, boolean, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.mail_caixa_definir_membros(uuid, jsonb, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.mail_assinatura_padrao_salvar(text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.mail_config_salvar(text, bytea, text, bytea, text, text, integer, integer, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.mail_config_ler_cifrada() FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.mail_config_registrar_teste(boolean, boolean, boolean, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.mail_config_revogar(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.mail_entregas_listar(text, text, integer) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION plataforma.mail_painel() TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.mail_conta_criar(text, text, text, text, text, text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.mail_conta_atualizar(uuid, text, text, text, boolean, text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.mail_conta_redefinir_senha(uuid, text, text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.mail_caixa_criar(text, text, text, text, text, jsonb, text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.mail_caixa_atualizar(uuid, text, text, text, text, boolean, text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.mail_caixa_definir_membros(uuid, jsonb, text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.mail_assinatura_padrao_salvar(text, text, text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.mail_config_salvar(text, bytea, text, bytea, text, text, integer, integer, text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.mail_config_ler_cifrada() TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.mail_config_registrar_teste(boolean, boolean, boolean, text, text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.mail_config_revogar(text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.mail_entregas_listar(text, text, integer) TO macuxierp_config;
