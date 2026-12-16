-- 0158 — Recuperação inteligente unificada (3 passos + data de nascimento + e-mail de recuperação + trava 5 falhas/15 min),
-- conta permanente `superadmin@macuxifdv.com.br` no ERP e no Macuxi Mail, e credencial unificada ERP <-> Mail.
-- Aditiva e reexecutável: ADD COLUMN IF NOT EXISTS, DROP/ADD CONSTRAINT, CREATE OR REPLACE FUNCTION,
-- DROP TRIGGER IF EXISTS e REVOKE/GRANT explícitos (espelhados em db/sql/reaplicar-grants-pos-restore.sql).
-- Isolamento estrito mantido: `macuxierp_mail` segue com ZERO acesso direto ao schema `plataforma`.

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Novas colunas e CHECKs em `plataforma.usuario`, `plataforma.superadmin` e `mail.conta`
-- ---------------------------------------------------------------------------------------------------------------
ALTER TABLE plataforma.usuario
  ADD COLUMN IF NOT EXISTS data_nascimento date,
  ADD COLUMN IF NOT EXISTS email_recuperacao text,
  ADD COLUMN IF NOT EXISTS recuperacao_falhas smallint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS recuperacao_bloqueado_ate timestamptz;

ALTER TABLE plataforma.usuario
  DROP CONSTRAINT IF EXISTS usuario_email_recuperacao_chk,
  ADD CONSTRAINT usuario_email_recuperacao_chk
    CHECK (
      email_recuperacao IS NULL
      OR (
        email_recuperacao = lower(btrim(email_recuperacao))
        AND email_recuperacao IS DISTINCT FROM email
        AND position('@' IN email_recuperacao) > 1
        AND char_length(email_recuperacao) <= 180
      )
    );

ALTER TABLE plataforma.usuario
  DROP CONSTRAINT IF EXISTS usuario_recuperacao_falhas_chk,
  ADD CONSTRAINT usuario_recuperacao_falhas_chk
    CHECK (recuperacao_falhas >= 0);

COMMENT ON COLUMN plataforma.usuario.data_nascimento IS
  'Data de nascimento do usuário (YYYY-MM-DD), usada como fator de validação no 1º cadastro de e-mail de recuperação. 0158.';
COMMENT ON COLUMN plataforma.usuario.email_recuperacao IS
  'E-mail pessoal externo para receber senha temporária do "Esqueci minha senha"; minúsculo, trim, <= 180 chars e distinto do e-mail de acesso. 0158.';
COMMENT ON COLUMN plataforma.usuario.recuperacao_falhas IS
  'Contador de tentativas falhas de validação na recuperação de senha (bloqueio 15 min ao atingir 5). 0158.';
COMMENT ON COLUMN plataforma.usuario.recuperacao_bloqueado_ate IS
  'Prazo de trava temporária da recuperação de senha após 5 tentativas inválidas consecutivas. 0158.';

-- CRÍTICO (0125 usa GRANT por coluna em plataforma.usuario para macuxierp_app):
GRANT INSERT (data_nascimento, email_recuperacao) ON TABLE plataforma.usuario TO macuxierp_app;
GRANT UPDATE (data_nascimento, email_recuperacao, recuperacao_falhas, recuperacao_bloqueado_ate) ON TABLE plataforma.usuario TO macuxierp_app;

ALTER TABLE plataforma.superadmin
  ADD COLUMN IF NOT EXISTS data_nascimento date,
  ADD COLUMN IF NOT EXISTS email_recuperacao text,
  ADD COLUMN IF NOT EXISTS permanente boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS recuperacao_falhas smallint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS recuperacao_bloqueado_ate timestamptz;

ALTER TABLE plataforma.superadmin
  DROP CONSTRAINT IF EXISTS superadmin_email_recuperacao_chk,
  ADD CONSTRAINT superadmin_email_recuperacao_chk
    CHECK (
      email_recuperacao IS NULL
      OR (
        email_recuperacao = lower(btrim(email_recuperacao))
        AND email_recuperacao IS DISTINCT FROM email
        AND position('@' IN email_recuperacao) > 1
        AND char_length(email_recuperacao) <= 180
      )
    );

ALTER TABLE plataforma.superadmin
  DROP CONSTRAINT IF EXISTS superadmin_recuperacao_falhas_chk,
  ADD CONSTRAINT superadmin_recuperacao_falhas_chk
    CHECK (recuperacao_falhas >= 0);

COMMENT ON COLUMN plataforma.superadmin.data_nascimento IS
  'Data de nascimento do membro da equipe (YYYY-MM-DD), usada como fator de validação no 1º cadastro de e-mail de recuperação. 0158.';
COMMENT ON COLUMN plataforma.superadmin.email_recuperacao IS
  'E-mail pessoal externo para receber senha temporária do "Esqueci minha senha"; distinto do e-mail de acesso. 0158.';
COMMENT ON COLUMN plataforma.superadmin.permanente IS
  'Marca conta institucional permanente (ex.: superadmin@macuxifdv.com.br) que não pode ser inativada, excluída nem ter e-mail alterado. 0158.';
COMMENT ON COLUMN plataforma.superadmin.recuperacao_falhas IS
  'Contador de tentativas falhas de validação na recuperação de senha (bloqueio 15 min ao atingir 5). 0158.';
COMMENT ON COLUMN plataforma.superadmin.recuperacao_bloqueado_ate IS
  'Prazo de trava temporária da recuperação de senha após 5 tentativas inválidas consecutivas. 0158.';

ALTER TABLE mail.conta
  ADD COLUMN IF NOT EXISTS permanente boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS recuperacao_falhas smallint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS recuperacao_bloqueado_ate timestamptz;

ALTER TABLE mail.conta
  DROP CONSTRAINT IF EXISTS mail_conta_recuperacao_falhas_chk,
  ADD CONSTRAINT mail_conta_recuperacao_falhas_chk
    CHECK (recuperacao_falhas >= 0);

COMMENT ON COLUMN mail.conta.permanente IS
  'Marca extensão de e-mail institucional permanente (ex.: superadmin@macuxifdv.com.br) protegida contra inativação/exclusão. 0158.';
COMMENT ON COLUMN mail.conta.recuperacao_falhas IS
  'Contador de falhas de recuperação para contas legadas sem vínculo em plataforma.usuario/superadmin. 0158.';
COMMENT ON COLUMN mail.conta.recuperacao_bloqueado_ate IS
  'Trava temporária (15 min) da recuperação para contas legadas sem vínculo no ERP. 0158.';

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Proteção da conta permanente `superadmin@macuxifdv.com.br` (ERP + Mail) e promoção idempotente de caixa compartilhada
-- ---------------------------------------------------------------------------------------------------------------
UPDATE plataforma.superadmin
   SET permanente = true
 WHERE lower(email) = 'superadmin@macuxifdv.com.br'
   AND deleted_at IS NULL
   AND NOT permanente;

CREATE OR REPLACE FUNCTION plataforma.proteger_superadmin_permanente() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.permanente THEN
      RAISE EXCEPTION 'conta permanente não pode ser excluída'
        USING ERRCODE = 'check_violation', DETAIL = 'conta_permanente';
    END IF;
    RETURN OLD;
  END IF;

  IF OLD.permanente THEN
    IF NEW.ativo IS FALSE THEN
      RAISE EXCEPTION 'conta permanente não pode ser inativada'
        USING ERRCODE = 'check_violation', DETAIL = 'conta_permanente';
    END IF;
    IF NEW.deleted_at IS NOT NULL THEN
      RAISE EXCEPTION 'conta permanente não pode ser excluída'
        USING ERRCODE = 'check_violation', DETAIL = 'conta_permanente';
    END IF;
    IF lower(NEW.email) IS DISTINCT FROM lower(OLD.email) THEN
      RAISE EXCEPTION 'e-mail de conta permanente não pode ser alterado'
        USING ERRCODE = 'check_violation', DETAIL = 'conta_permanente';
    END IF;
    IF NEW.permanente IS FALSE THEN
      RAISE EXCEPTION 'marca permanente não pode ser removida'
        USING ERRCODE = 'check_violation', DETAIL = 'conta_permanente';
    END IF;
  END IF;
  RETURN NEW;
END $$;
COMMENT ON FUNCTION plataforma.proteger_superadmin_permanente() IS
  'Trigger (0158): impede inativar, excluir, trocar e-mail ou remover marca permanente de superadmin permanente.';

DROP TRIGGER IF EXISTS proteger_superadmin_permanente ON plataforma.superadmin;
CREATE TRIGGER proteger_superadmin_permanente
  BEFORE UPDATE OR DELETE ON plataforma.superadmin
  FOR EACH ROW
  EXECUTE FUNCTION plataforma.proteger_superadmin_permanente();

CREATE OR REPLACE FUNCTION mail.proteger_conta_permanente() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.permanente THEN
      RAISE EXCEPTION 'conta de e-mail permanente não pode ser excluída'
        USING ERRCODE = 'check_violation', DETAIL = 'conta_permanente';
    END IF;
    RETURN OLD;
  END IF;

  IF OLD.permanente THEN
    IF NEW.ativa IS FALSE THEN
      RAISE EXCEPTION 'conta de e-mail permanente não pode ser inativada'
        USING ERRCODE = 'check_violation', DETAIL = 'conta_permanente';
    END IF;
    IF NEW.deleted_at IS NOT NULL THEN
      RAISE EXCEPTION 'conta de e-mail permanente não pode ser excluída'
        USING ERRCODE = 'check_violation', DETAIL = 'conta_permanente';
    END IF;
    IF lower(NEW.email) IS DISTINCT FROM lower(OLD.email) THEN
      RAISE EXCEPTION 'e-mail de conta permanente não pode ser alterado'
        USING ERRCODE = 'check_violation', DETAIL = 'conta_permanente';
    END IF;
    IF NEW.permanente IS FALSE THEN
      RAISE EXCEPTION 'marca permanente não pode ser removida'
        USING ERRCODE = 'check_violation', DETAIL = 'conta_permanente';
    END IF;
  END IF;
  RETURN NEW;
END $$;
COMMENT ON FUNCTION mail.proteger_conta_permanente() IS
  'Trigger (0158): impede inativar, excluir, trocar e-mail ou remover marca permanente de conta permanente no Macuxi Mail.';

DROP TRIGGER IF EXISTS proteger_conta_permanente ON mail.conta;
CREATE TRIGGER proteger_conta_permanente
  BEFORE UPDATE OR DELETE ON mail.conta
  FOR EACH ROW
  EXECUTE FUNCTION mail.proteger_conta_permanente();

-- Promoção idempotente de `superadmin@macuxifdv.com.br` no Mail (de caixa compartilhada para conta pessoal permanente)
DO $$
DECLARE
  v_email constant text := 'superadmin@macuxifdv.com.br';
  v_hash_fallback constant text := '$argon2id$v=19$m=65536,t=3,p=4$c2VuaGFpbnV0aWxpemF2ZWxtYWls$aGFzaGludXRpbGl6YXZlbG1haWwwMDAw';
  v_sa record;
  v_cx record;
  v_conta_id uuid;
  v_nome text;
  v_hash text;
  v_email_sec text;
  v_deve_trocar boolean;
BEGIN
  SELECT id, nome, senha_hash, email_recuperacao, deve_trocar_senha
    INTO v_sa
    FROM plataforma.superadmin
   WHERE lower(email) = v_email
     AND deleted_at IS NULL
   ORDER BY created_at ASC
   LIMIT 1;

  SELECT id, nome, assinatura_texto, assinatura_html
    INTO v_cx
    FROM mail.caixa_compartilhada
   WHERE lower(email) = v_email
     AND deleted_at IS NULL
   LIMIT 1;

  SELECT id INTO v_conta_id
    FROM mail.conta
   WHERE lower(email) = v_email
     AND deleted_at IS NULL
   LIMIT 1;

  IF v_conta_id IS NOT NULL THEN
    UPDATE mail.conta
       SET permanente = true,
           ativa = true,
           senha_hash = coalesce(v_sa.senha_hash, senha_hash),
           email_secundario = coalesce(v_sa.email_recuperacao, email_secundario)
     WHERE id = v_conta_id;
  ELSIF v_cx.id IS NOT NULL OR v_sa.id IS NOT NULL THEN
    v_nome := coalesce(nullif(btrim(v_sa.nome), ''), nullif(btrim(v_cx.nome), ''), 'Superadmin Macuxi');
    v_hash := coalesce(v_sa.senha_hash, v_hash_fallback);
    v_email_sec := v_sa.email_recuperacao;
    v_deve_trocar := coalesce(v_sa.deve_trocar_senha, false);

    INSERT INTO mail.conta (
      nome, email, email_secundario, senha_hash, deve_trocar_senha,
      assinatura_texto, assinatura_html, ativa, permanente
    )
    VALUES (
      v_nome, v_email, v_email_sec, v_hash, v_deve_trocar,
      coalesce(v_cx.assinatura_texto, ''), coalesce(v_cx.assinatura_html, ''), true, true
    )
    RETURNING id INTO v_conta_id;
  END IF;

  IF v_cx.id IS NOT NULL AND v_conta_id IS NOT NULL THEN
    -- Move threads, mensagens (evitando colisão de resend_email_id) e anexos da caixa compartilhada para a conta pessoal permanente
    UPDATE mail.thread
       SET conta_id = v_conta_id,
           caixa_compartilhada_id = NULL
     WHERE caixa_compartilhada_id = v_cx.id;

    UPDATE mail.mensagem m
       SET conta_id = v_conta_id,
           caixa_compartilhada_id = NULL
     WHERE m.caixa_compartilhada_id = v_cx.id
       AND (
         m.resend_email_id IS NULL
         OR NOT EXISTS (
           SELECT 1
             FROM mail.mensagem dup
            WHERE dup.conta_id = v_conta_id
              AND dup.resend_email_id = m.resend_email_id
         )
       );

    UPDATE mail.mensagem
       SET deleted_at = now()
     WHERE caixa_compartilhada_id = v_cx.id
       AND deleted_at IS NULL;

    UPDATE mail.anexo
       SET conta_id = v_conta_id,
           caixa_compartilhada_id = NULL
     WHERE caixa_compartilhada_id = v_cx.id;

    UPDATE mail.caixa_membro
       SET ativo = false,
           deleted_at = now()
     WHERE caixa_compartilhada_id = v_cx.id
       AND deleted_at IS NULL;

    UPDATE mail.caixa_compartilhada
       SET ativa = false,
           deleted_at = now()
     WHERE id = v_cx.id;
  END IF;
END $$;

-- Backfill idempotente de `senha_hash` e `email_secundario` para TODAS as `mail.conta` pré-existentes vinculadas
-- a `plataforma.superadmin` / `plataforma.usuario` ativos (prioridade superadmin > usuario).
UPDATE mail.conta c
   SET senha_hash = sa.senha_hash,
       email_secundario = coalesce(sa.email_recuperacao, c.email_secundario),
       updated_at = now()
  FROM plataforma.superadmin sa
 WHERE lower(sa.email) = lower(c.email)
   AND sa.ativo
   AND sa.deleted_at IS NULL
   AND c.deleted_at IS NULL
   AND (
     c.senha_hash IS DISTINCT FROM sa.senha_hash
     OR (sa.email_recuperacao IS NOT NULL AND c.email_secundario IS DISTINCT FROM sa.email_recuperacao)
   );

UPDATE mail.conta c
   SET senha_hash = u.senha_hash,
       email_secundario = coalesce(u.email_recuperacao, c.email_secundario),
       updated_at = now()
  FROM plataforma.usuario u
 WHERE lower(u.email) = lower(c.email)
   AND u.acessa_sistema
   AND u.ativo
   AND u.deleted_at IS NULL
   AND c.deleted_at IS NULL
   AND NOT EXISTS (
     SELECT 1
       FROM plataforma.superadmin sa
      WHERE lower(sa.email) = lower(c.email)
        AND sa.ativo
        AND sa.deleted_at IS NULL
   )
   AND (
     c.senha_hash IS DISTINCT FROM u.senha_hash
     OR (u.email_recuperacao IS NOT NULL AND c.email_secundario IS DISTINCT FROM u.email_recuperacao)
   );

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Sincronização automática ERP -> Mail ao trocar senha, temporária ou e-mail de recuperação (zero acesso direto de macuxierp_mail)
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION plataforma.sincronizar_mail_da_identidade() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_email text;
  v_acessa boolean := true;
BEGIN
  IF pg_trigger_depth() > 1 THEN
    RETURN NEW;
  END IF;

  IF TG_TABLE_NAME = 'usuario' THEN
    v_acessa := coalesce(NEW.acessa_sistema, false);
  END IF;

  v_email := lower(btrim(coalesce(NEW.email, '')));
  IF v_email = '' OR NOT v_acessa OR NEW.deleted_at IS NOT NULL THEN
    RETURN NEW;
  END IF;

  IF OLD.senha_hash IS DISTINCT FROM NEW.senha_hash THEN
    UPDATE mail.conta
       SET senha_hash = NEW.senha_hash,
           deve_trocar_senha = NEW.deve_trocar_senha,
           falhas_login = 0,
           bloqueada_ate = NULL,
           senha_temporaria_hash = NEW.senha_temporaria_hash,
           senha_temporaria_expira_em = NEW.senha_temporaria_expira_em,
           updated_at = now()
     WHERE lower(email) = v_email
       AND deleted_at IS NULL
       AND (
         senha_hash IS DISTINCT FROM NEW.senha_hash
         OR deve_trocar_senha IS DISTINCT FROM NEW.deve_trocar_senha
         OR senha_temporaria_hash IS DISTINCT FROM NEW.senha_temporaria_hash
         OR senha_temporaria_expira_em IS DISTINCT FROM NEW.senha_temporaria_expira_em
       );
  ELSIF OLD.senha_temporaria_hash IS DISTINCT FROM NEW.senha_temporaria_hash
     OR OLD.senha_temporaria_expira_em IS DISTINCT FROM NEW.senha_temporaria_expira_em THEN
    UPDATE mail.conta
       SET senha_temporaria_hash = NEW.senha_temporaria_hash,
           senha_temporaria_expira_em = NEW.senha_temporaria_expira_em,
           updated_at = now()
     WHERE lower(email) = v_email
       AND deleted_at IS NULL
       AND (
         senha_temporaria_hash IS DISTINCT FROM NEW.senha_temporaria_hash
         OR senha_temporaria_expira_em IS DISTINCT FROM NEW.senha_temporaria_expira_em
       );
  END IF;

  IF OLD.email_recuperacao IS DISTINCT FROM NEW.email_recuperacao THEN
    UPDATE mail.conta
       SET email_secundario = NEW.email_recuperacao,
           updated_at = now()
     WHERE lower(email) = v_email
       AND deleted_at IS NULL
       AND email_secundario IS DISTINCT FROM NEW.email_recuperacao;
  END IF;

  RETURN NEW;
END $$;
COMMENT ON FUNCTION plataforma.sincronizar_mail_da_identidade() IS
  'Trigger SECURITY DEFINER (0158): espelha troca de senha, senha temporária e e-mail de recuperação de plataforma.superadmin / plataforma.usuario para mail.conta correspondente.';

DROP TRIGGER IF EXISTS sincronizar_mail_da_identidade ON plataforma.superadmin;
CREATE TRIGGER sincronizar_mail_da_identidade
  AFTER UPDATE OF senha_hash, email_recuperacao, senha_temporaria_hash, senha_temporaria_expira_em ON plataforma.superadmin
  FOR EACH ROW
  EXECUTE FUNCTION plataforma.sincronizar_mail_da_identidade();

DROP TRIGGER IF EXISTS sincronizar_mail_da_identidade ON plataforma.usuario;
CREATE TRIGGER sincronizar_mail_da_identidade
  AFTER UPDATE OF senha_hash, email_recuperacao, senha_temporaria_hash, senha_temporaria_expira_em ON plataforma.usuario
  FOR EACH ROW
  EXECUTE FUNCTION plataforma.sincronizar_mail_da_identidade();

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Credencial unificada no Macuxi Mail (`SECURITY DEFINER`, EXECUTE exclusivo de `macuxierp_mail`)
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
    bloqueada_ate timestamptz,
    email_secundario text,
    senha_temporaria_hash text,
    senha_temporaria_expira_em timestamptz
  )
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT
      c.id,
      c.nome,
      c.email,
      coalesce(sa.senha_hash, u.senha_hash, c.senha_hash) AS senha_hash,
      CASE
        WHEN sa.id IS NOT NULL THEN sa.deve_trocar_senha
        WHEN u.id IS NOT NULL THEN u.deve_trocar_senha
        ELSE c.deve_trocar_senha
      END AS deve_trocar_senha,
      c.totp_ativo,
      c.totp_pendente,
      c.totp_segredo_cifrado,
      c.totp_ultimo_passo,
      CASE
        WHEN sa.id IS NOT NULL THEN (c.ativa AND sa.ativo)
        WHEN u.id IS NOT NULL THEN (c.ativa AND u.ativo)
        ELSE c.ativa
      END AS ativa,
      CASE
        WHEN sa.id IS NOT NULL THEN sa.falhas_login
        WHEN u.id IS NOT NULL THEN u.falhas_login
        ELSE c.falhas_login
      END AS falhas_login,
      CASE
        WHEN sa.id IS NOT NULL THEN sa.bloqueado_ate
        WHEN u.id IS NOT NULL THEN u.bloqueado_ate
        ELSE c.bloqueada_ate
      END AS bloqueada_ate,
      coalesce(sa.email_recuperacao, u.email_recuperacao, c.email_secundario) AS email_secundario,
      CASE
        WHEN sa.id IS NOT NULL THEN sa.senha_temporaria_hash
        WHEN u.id IS NOT NULL THEN u.senha_temporaria_hash
        ELSE c.senha_temporaria_hash
      END AS senha_temporaria_hash,
      CASE
        WHEN sa.id IS NOT NULL THEN sa.senha_temporaria_expira_em
        WHEN u.id IS NOT NULL THEN u.senha_temporaria_expira_em
        ELSE c.senha_temporaria_expira_em
      END AS senha_temporaria_expira_em
    FROM mail.conta c
    LEFT JOIN LATERAL (
      SELECT s.id, s.senha_hash, s.deve_trocar_senha, s.ativo, s.falhas_login, s.bloqueado_ate,
             s.email_recuperacao, s.senha_temporaria_hash, s.senha_temporaria_expira_em
        FROM plataforma.superadmin s
       WHERE lower(s.email) = lower(c.email)
         AND s.deleted_at IS NULL
       LIMIT 1
    ) sa ON true
    LEFT JOIN LATERAL (
      SELECT pu.id, pu.senha_hash, pu.deve_trocar_senha, pu.ativo, pu.falhas_login, pu.bloqueado_ate,
             pu.email_recuperacao, pu.senha_temporaria_hash, pu.senha_temporaria_expira_em
        FROM plataforma.usuario pu
       WHERE lower(pu.email) = lower(c.email)
         AND pu.acessa_sistema
         AND pu.deleted_at IS NULL
       LIMIT 1
    ) u ON sa.id IS NULL
    WHERE lower(c.email) = lower(btrim(p_email))
      AND c.deleted_at IS NULL
    LIMIT 1;
  $$;
COMMENT ON FUNCTION mail.autenticar_por_email(text) IS
  'Macuxi Mail (0131; 0143; credencial unificada ERP na 0158): resolve conta Mail usando identidade canônica (plataforma.superadmin > plataforma.usuario > fallback mail.conta). Só macuxierp_mail.';

CREATE OR REPLACE FUNCTION mail.registrar_tentativa_login(p_conta_id uuid, p_sucesso boolean)
  RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_email text;
  v_sa_id uuid;
  v_u_id uuid;
BEGIN
  IF p_sucesso THEN
    UPDATE mail.conta
       SET falhas_login = 0,
           bloqueada_ate = NULL,
           ultimo_acesso_em = now()
     WHERE id = p_conta_id AND deleted_at IS NULL
     RETURNING email INTO v_email;
  ELSE
    UPDATE mail.conta
       SET falhas_login = falhas_login + 1,
           bloqueada_ate = CASE
             WHEN falhas_login + 1 >= 5 THEN now() + interval '15 minutes'
             ELSE bloqueada_ate
           END
     WHERE id = p_conta_id AND deleted_at IS NULL
     RETURNING email INTO v_email;
  END IF;

  IF v_email IS NULL THEN
    RETURN;
  END IF;

  SELECT s.id INTO v_sa_id
    FROM plataforma.superadmin s
   WHERE lower(s.email) = lower(v_email) AND s.deleted_at IS NULL
   LIMIT 1;

  IF v_sa_id IS NOT NULL THEN
    IF p_sucesso THEN
      UPDATE plataforma.superadmin
         SET falhas_login = 0, bloqueado_ate = NULL
       WHERE id = v_sa_id;
    ELSE
      UPDATE plataforma.superadmin
         SET falhas_login = falhas_login + 1,
             bloqueado_ate = CASE
               WHEN falhas_login + 1 >= 5 THEN now() + interval '15 minutes'
               ELSE bloqueado_ate
             END
       WHERE id = v_sa_id;
    END IF;
    RETURN;
  END IF;

  SELECT u.id INTO v_u_id
    FROM plataforma.usuario u
   WHERE lower(u.email) = lower(v_email) AND u.acessa_sistema AND u.deleted_at IS NULL
   LIMIT 1;

  IF v_u_id IS NOT NULL THEN
    IF p_sucesso THEN
      UPDATE plataforma.usuario
         SET falhas_login = 0, bloqueado_ate = NULL
       WHERE id = v_u_id;
    ELSE
      UPDATE plataforma.usuario
         SET falhas_login = falhas_login + 1,
             bloqueado_ate = CASE
               WHEN falhas_login + 1 >= 5 THEN now() + interval '15 minutes'
               ELSE bloqueado_ate
             END
       WHERE id = v_u_id;
    END IF;
  END IF;
END $$;
COMMENT ON FUNCTION mail.registrar_tentativa_login(uuid, boolean) IS
  'Macuxi Mail (0131; sincronizado com identidade ERP na 0158): registra tentativa de login na conta Mail e na identidade canônica (superadmin ou usuario). Só macuxierp_mail.';

CREATE OR REPLACE FUNCTION mail.consumir_senha_temporaria(p_conta_id uuid)
  RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_email text;
  v_id uuid;
  v_sa_id uuid;
  v_u_id uuid;
BEGIN
  SELECT c.email INTO v_email
    FROM mail.conta c
   WHERE c.id = p_conta_id
     AND c.ativa
     AND c.deleted_at IS NULL
   FOR UPDATE;

  IF v_email IS NULL THEN
    RETURN false;
  END IF;

  SELECT s.id INTO v_sa_id
    FROM plataforma.superadmin s
   WHERE lower(s.email) = lower(v_email)
     AND s.deleted_at IS NULL
   LIMIT 1;

  IF v_sa_id IS NOT NULL THEN
    UPDATE plataforma.superadmin
       SET deve_trocar_senha = true,
           bloqueado_ate = NULL,
           falhas_login = 0,
           totp_falhas = 0,
           senha_temporaria_hash = NULL,
           senha_temporaria_expira_em = NULL,
           updated_at = now()
     WHERE id = v_sa_id
       AND ativo
       AND deleted_at IS NULL
       AND senha_temporaria_hash IS NOT NULL
       AND senha_temporaria_expira_em > now()
     RETURNING id INTO v_id;

    IF v_id IS NULL THEN
      RETURN false;
    END IF;

    UPDATE mail.conta
       SET deve_trocar_senha = true,
           bloqueada_ate = NULL,
           falhas_login = 0,
           ultimo_acesso_em = now(),
           updated_at = now()
     WHERE id = p_conta_id;
    RETURN true;
  END IF;

  SELECT u.id INTO v_u_id
    FROM plataforma.usuario u
   WHERE lower(u.email) = lower(v_email)
     AND u.acessa_sistema
     AND u.deleted_at IS NULL
   LIMIT 1;

  IF v_u_id IS NOT NULL THEN
    UPDATE plataforma.usuario
       SET deve_trocar_senha = true,
           bloqueado_ate = NULL,
           falhas_login = 0,
           senha_temporaria_hash = NULL,
           senha_temporaria_expira_em = NULL,
           updated_at = now()
     WHERE id = v_u_id
       AND ativo
       AND deleted_at IS NULL
       AND senha_temporaria_hash IS NOT NULL
       AND senha_temporaria_expira_em > now()
     RETURNING id INTO v_id;

    IF v_id IS NULL THEN
      RETURN false;
    END IF;

    UPDATE mail.conta
       SET deve_trocar_senha = true,
           bloqueada_ate = NULL,
           falhas_login = 0,
           ultimo_acesso_em = now(),
           updated_at = now()
     WHERE id = p_conta_id;
    RETURN true;
  END IF;

  -- Fallback legado (conta só no Mail, sem identidade ERP): uso único limpa hash/expiração
  UPDATE mail.conta
     SET deve_trocar_senha = true,
         bloqueada_ate = NULL,
         falhas_login = 0,
         senha_temporaria_hash = NULL,
         senha_temporaria_expira_em = NULL,
         ultimo_acesso_em = now(),
         updated_at = now()
   WHERE id = p_conta_id
     AND ativa
     AND deleted_at IS NULL
     AND senha_temporaria_hash IS NOT NULL
     AND senha_temporaria_expira_em > now()
  RETURNING id INTO v_id;

  RETURN v_id IS NOT NULL;
END $$;
COMMENT ON FUNCTION mail.consumir_senha_temporaria(uuid) IS
  'Macuxi Mail (0143; unificado com ERP na 0158): consome senha temporária válida na identidade canônica (ou fallback mail.conta com uso único), marca deve_trocar_senha e desbloqueia. Só macuxierp_mail.';

CREATE OR REPLACE FUNCTION mail.obter_hashes_para_troca(p_conta_id uuid)
  RETURNS TABLE (
    senha_hash text,
    senha_temporaria_hash text,
    senha_temporaria_expira_em timestamptz
  )
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT
      coalesce(sa.senha_hash, u.senha_hash, c.senha_hash) AS senha_hash,
      CASE
        WHEN sa.id IS NOT NULL THEN sa.senha_temporaria_hash
        WHEN u.id IS NOT NULL THEN u.senha_temporaria_hash
        ELSE c.senha_temporaria_hash
      END AS senha_temporaria_hash,
      CASE
        WHEN sa.id IS NOT NULL THEN sa.senha_temporaria_expira_em
        WHEN u.id IS NOT NULL THEN u.senha_temporaria_expira_em
        ELSE c.senha_temporaria_expira_em
      END AS senha_temporaria_expira_em
    FROM mail.conta c
    LEFT JOIN LATERAL (
      SELECT s.id, s.senha_hash, s.senha_temporaria_hash, s.senha_temporaria_expira_em
        FROM plataforma.superadmin s
       WHERE lower(s.email) = lower(c.email)
         AND s.deleted_at IS NULL
       LIMIT 1
    ) sa ON true
    LEFT JOIN LATERAL (
      SELECT pu.id, pu.senha_hash, pu.senha_temporaria_hash, pu.senha_temporaria_expira_em
        FROM plataforma.usuario pu
       WHERE lower(pu.email) = lower(c.email)
         AND pu.acessa_sistema
         AND pu.deleted_at IS NULL
       LIMIT 1
    ) u ON sa.id IS NULL
    WHERE c.id = p_conta_id
      AND c.ativa
      AND c.deleted_at IS NULL
    LIMIT 1;
  $$;
COMMENT ON FUNCTION mail.obter_hashes_para_troca(uuid) IS
  'Macuxi Mail (0158): devolve hashes canônicos (plataforma.superadmin > plataforma.usuario > fallback mail.conta) para conferência em POST /api/mail/auth/trocar-senha. Só macuxierp_mail.';

CREATE OR REPLACE FUNCTION mail.trocar_senha(p_conta_id uuid, p_senha_hash text)
  RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_email text;
BEGIN
  UPDATE mail.conta
     SET senha_hash = p_senha_hash,
         deve_trocar_senha = false,
         falhas_login = 0,
         bloqueada_ate = NULL,
         senha_temporaria_hash = NULL,
         senha_temporaria_expira_em = NULL,
         updated_at = now()
   WHERE id = p_conta_id
     AND ativa
     AND deleted_at IS NULL
   RETURNING email INTO v_email;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'conta de e-mail não encontrada ou inativa' USING ERRCODE = 'no_data_found';
  END IF;

  -- Sincroniza identidade canônica do ERP (superadmin ou usuario)
  UPDATE plataforma.superadmin
     SET senha_hash = p_senha_hash,
         deve_trocar_senha = false,
         senha_trocada_em = now(),
         falhas_login = 0,
         bloqueado_ate = NULL,
         senha_temporaria_hash = NULL,
         senha_temporaria_expira_em = NULL,
         updated_at = now()
   WHERE lower(email) = lower(v_email)
     AND deleted_at IS NULL;

  UPDATE plataforma.usuario
     SET senha_hash = p_senha_hash,
         deve_trocar_senha = false,
         falhas_login = 0,
         bloqueado_ate = NULL,
         senha_temporaria_hash = NULL,
         senha_temporaria_expira_em = NULL,
         updated_at = now()
   WHERE lower(email) = lower(v_email)
     AND acessa_sistema
     AND deleted_at IS NULL;
END $$;
COMMENT ON FUNCTION mail.trocar_senha(uuid, text) IS
  'Macuxi Mail (0143; unificado com ERP na 0158): grava nova senha definitiva em mail.conta e sincroniza plataforma.superadmin / plataforma.usuario. Só macuxierp_mail.';

CREATE OR REPLACE FUNCTION mail.gravar_senha_temporaria(
  p_email text,
  p_hash text,
  p_expira_em timestamptz
) RETURNS TABLE (
  conta_id uuid,
  email text,
  email_secundario text
)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_conta mail.conta%ROWTYPE;
  v_sa_id uuid;
  v_u_id uuid;
  v_dest text;
  v_bloq timestamptz;
BEGIN
  IF p_expira_em IS NULL OR p_expira_em <= now() THEN
    RAISE EXCEPTION 'validade da senha temporária precisa ser futura' USING ERRCODE = 'check_violation';
  END IF;

  SELECT * INTO v_conta
    FROM mail.conta c
   WHERE lower(c.email) = v_email
     AND c.ativa
     AND c.deleted_at IS NULL
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT s.id, coalesce(s.email_recuperacao, v_conta.email_secundario), s.recuperacao_bloqueado_ate
    INTO v_sa_id, v_dest, v_bloq
    FROM plataforma.superadmin s
   WHERE lower(s.email) = v_email AND s.ativo AND s.deleted_at IS NULL
   LIMIT 1;

  IF v_sa_id IS NULL THEN
    SELECT u.id, coalesce(u.email_recuperacao, v_conta.email_secundario), u.recuperacao_bloqueado_ate
      INTO v_u_id, v_dest, v_bloq
      FROM plataforma.usuario u
     WHERE lower(u.email) = v_email AND u.acessa_sistema AND u.ativo AND u.deleted_at IS NULL
     LIMIT 1;
  END IF;

  IF v_sa_id IS NULL AND v_u_id IS NULL THEN
    v_dest := v_conta.email_secundario;
    v_bloq := v_conta.recuperacao_bloqueado_ate;
  END IF;

  IF v_bloq IS NOT NULL AND v_bloq > now() THEN
    RETURN;
  END IF;

  IF v_dest IS NULL THEN
    RETURN;
  END IF;

  UPDATE mail.conta
     SET senha_temporaria_hash = p_hash,
         senha_temporaria_expira_em = p_expira_em,
         updated_at = now()
   WHERE id = v_conta.id;

  IF v_sa_id IS NOT NULL THEN
    UPDATE plataforma.superadmin
       SET senha_temporaria_hash = p_hash,
           senha_temporaria_expira_em = p_expira_em,
           updated_at = now()
     WHERE id = v_sa_id;
  ELSIF v_u_id IS NOT NULL THEN
    UPDATE plataforma.usuario
       SET senha_temporaria_hash = p_hash,
           senha_temporaria_expira_em = p_expira_em,
           updated_at = now()
     WHERE id = v_u_id;
  END IF;

  RETURN QUERY SELECT v_conta.id, v_conta.email, v_dest;
END $$;
COMMENT ON FUNCTION mail.gravar_senha_temporaria(text, text, timestamptz) IS
  'Macuxi Mail (0143; sincronizado com ERP na 0158): grava hash e validade da temporária em mail.conta e identidade canônica quando houver email de recuperação e não estiver bloqueada. Só macuxierp_mail.';

-- ---------------------------------------------------------------------------------------------------------------
-- 5. Funções SECURITY DEFINER de recuperação inteligente (3 passos + trava brute-force 5 falhas / 15 min)
-- ---------------------------------------------------------------------------------------------------------------
-- 5.1 Mail (`macuxierp_mail`, sem nenhum GRANT em `plataforma`)
CREATE OR REPLACE FUNCTION mail.consultar_recuperacao(p_email text)
  RETURNS TABLE (
    conta_id uuid,
    encontrada boolean,
    ativa boolean,
    tem_email_recuperacao boolean,
    email_recuperacao text,
    possui_data_nascimento boolean,
    bloqueada_ate timestamptz
  )
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_c mail.conta%ROWTYPE;
  v_sa plataforma.superadmin%ROWTYPE;
  v_u plataforma.usuario%ROWTYPE;
  v_tem_sa boolean := false;
  v_tem_u boolean := false;
  v_email_rec text;
  v_dn date;
  v_bloq timestamptz;
  v_ativa boolean;
BEGIN
  IF v_email = '' THEN
    RETURN QUERY SELECT NULL::uuid, false, false, false, NULL::text, false, NULL::timestamptz;
    RETURN;
  END IF;

  SELECT * INTO v_c
    FROM mail.conta c
   WHERE lower(c.email) = v_email AND c.deleted_at IS NULL
   LIMIT 1;

  IF NOT FOUND THEN
    RETURN QUERY SELECT NULL::uuid, false, false, false, NULL::text, false, NULL::timestamptz;
    RETURN;
  END IF;

  SELECT * INTO v_sa
    FROM plataforma.superadmin s
   WHERE lower(s.email) = v_email AND s.deleted_at IS NULL
   LIMIT 1;
  v_tem_sa := FOUND;

  IF NOT v_tem_sa THEN
    SELECT * INTO v_u
      FROM plataforma.usuario u
     WHERE lower(u.email) = v_email AND u.acessa_sistema AND u.deleted_at IS NULL
     LIMIT 1;
    v_tem_u := FOUND;
  END IF;

  v_ativa := v_c.ativa
    AND (NOT v_tem_sa OR v_sa.ativo)
    AND (NOT v_tem_u OR v_u.ativo);

  v_email_rec := coalesce(
    CASE WHEN v_tem_sa THEN v_sa.email_recuperacao END,
    CASE WHEN v_tem_u THEN v_u.email_recuperacao END,
    v_c.email_secundario
  );

  v_dn := coalesce(
    CASE WHEN v_tem_sa THEN v_sa.data_nascimento END,
    CASE WHEN v_tem_u THEN v_u.data_nascimento END
  );

  v_bloq := CASE
    WHEN v_tem_sa THEN v_sa.recuperacao_bloqueado_ate
    WHEN v_tem_u THEN v_u.recuperacao_bloqueado_ate
    ELSE v_c.recuperacao_bloqueado_ate
  END;

  IF v_bloq IS NOT NULL AND v_bloq <= now() THEN
    v_bloq := NULL;
  END IF;

  RETURN QUERY
  SELECT
    v_c.id,
    true,
    v_ativa,
    (v_email_rec IS NOT NULL),
    v_email_rec,
    (v_dn IS NOT NULL),
    v_bloq;
END $$;
COMMENT ON FUNCTION mail.consultar_recuperacao(text) IS
  'Macuxi Mail (0158): consulta estado de recuperação (confirmar_email vs cadastrar_recuperacao, data_nascimento e bloqueio brute-force) cruzando identidade canônica via SECURITY DEFINER. Só macuxierp_mail.';

CREATE OR REPLACE FUNCTION mail.validar_e_gravar_senha_temporaria(
  p_email text,
  p_email_recuperacao text,
  p_data_nascimento date,
  p_senha_hash text,
  p_expira_em timestamptz
) RETURNS TABLE (
  status text,
  conta_id uuid,
  email text,
  email_destino text,
  bloqueada_ate timestamptz
)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_email_rec text := lower(btrim(coalesce(p_email_recuperacao, '')));
  v_c mail.conta%ROWTYPE;
  v_sa plataforma.superadmin%ROWTYPE;
  v_u plataforma.usuario%ROWTYPE;
  v_tem_sa boolean := false;
  v_tem_u boolean := false;
  v_email_rec_atual text;
  v_dn date;
  v_falhas smallint;
  v_bloq timestamptz;
  v_novo_bloq timestamptz;
BEGIN
  IF p_expira_em IS NULL OR p_expira_em <= now() THEN
    RAISE EXCEPTION 'validade da senha temporária precisa ser futura' USING ERRCODE = 'check_violation';
  END IF;

  SELECT * INTO v_c
    FROM mail.conta c
   WHERE lower(c.email) = v_email AND c.deleted_at IS NULL
   FOR UPDATE;

  IF NOT FOUND OR NOT v_c.ativa THEN
    RETURN QUERY SELECT 'nao_encontrada'::text, NULL::uuid, NULL::text, NULL::text, NULL::timestamptz;
    RETURN;
  END IF;

  SELECT * INTO v_sa
    FROM plataforma.superadmin s
   WHERE lower(s.email) = v_email AND s.deleted_at IS NULL
   FOR UPDATE;
  v_tem_sa := FOUND;

  IF NOT v_tem_sa THEN
    SELECT * INTO v_u
      FROM plataforma.usuario u
     WHERE lower(u.email) = v_email AND u.acessa_sistema AND u.deleted_at IS NULL
     FOR UPDATE;
    v_tem_u := FOUND;
  END IF;

  IF (v_tem_sa AND NOT v_sa.ativo) OR (v_tem_u AND NOT v_u.ativo) THEN
    RETURN QUERY SELECT 'nao_encontrada'::text, NULL::uuid, NULL::text, NULL::text, NULL::timestamptz;
    RETURN;
  END IF;

  v_bloq := CASE
    WHEN v_tem_sa THEN v_sa.recuperacao_bloqueado_ate
    WHEN v_tem_u THEN v_u.recuperacao_bloqueado_ate
    ELSE v_c.recuperacao_bloqueado_ate
  END;

  IF v_bloq IS NOT NULL AND v_bloq > now() THEN
    RETURN QUERY SELECT 'bloqueada'::text, v_c.id, v_c.email, NULL::text, v_bloq;
    RETURN;
  END IF;

  IF v_email_rec = '' OR position('@' IN v_email_rec) <= 1 OR char_length(v_email_rec) > 180 OR v_email_rec = lower(btrim(v_c.email)) THEN
    RETURN QUERY SELECT 'email_recuperacao_invalido'::text, v_c.id, v_c.email, NULL::text, NULL::timestamptz;
    RETURN;
  END IF;

  v_email_rec_atual := lower(btrim(nullif(btrim(coalesce(
    CASE WHEN v_tem_sa THEN v_sa.email_recuperacao END,
    CASE WHEN v_tem_u THEN v_u.email_recuperacao END,
    v_c.email_secundario,
    ''
  )), '')));

  v_falhas := coalesce(
    CASE WHEN v_tem_sa THEN v_sa.recuperacao_falhas
         WHEN v_tem_u THEN v_u.recuperacao_falhas
         ELSE v_c.recuperacao_falhas END,
    0
  );
  -- Se o bloqueio anterior já expirou, recomeça a janela de tentativas
  IF v_bloq IS NOT NULL AND v_bloq <= now() THEN
    v_falhas := 0;
  END IF;

  -- Cenário A: já possui e-mail de recuperação cadastrado -> exige confirmação exata
  IF v_email_rec_atual IS NOT NULL THEN
    IF v_email_rec <> v_email_rec_atual THEN
      v_falhas := v_falhas + 1;
      v_novo_bloq := CASE WHEN v_falhas >= 5 THEN now() + interval '15 minutes' ELSE NULL END;

      IF v_tem_sa THEN
        UPDATE plataforma.superadmin
           SET recuperacao_falhas = v_falhas, recuperacao_bloqueado_ate = v_novo_bloq
         WHERE id = v_sa.id;
      ELSIF v_tem_u THEN
        UPDATE plataforma.usuario
           SET recuperacao_falhas = v_falhas, recuperacao_bloqueado_ate = v_novo_bloq
         WHERE id = v_u.id;
      ELSE
        UPDATE mail.conta
           SET recuperacao_falhas = v_falhas, recuperacao_bloqueado_ate = v_novo_bloq
         WHERE id = v_c.id;
      END IF;

      RETURN QUERY SELECT
        CASE WHEN v_novo_bloq IS NOT NULL THEN 'bloqueada'::text ELSE 'dados_nao_conferem'::text END,
        v_c.id, v_c.email, NULL::text, v_novo_bloq;
      RETURN;
    END IF;

    -- Confirmou com sucesso
    UPDATE mail.conta
       SET senha_temporaria_hash = p_senha_hash,
           senha_temporaria_expira_em = p_expira_em,
           recuperacao_falhas = 0,
           recuperacao_bloqueado_ate = NULL,
           updated_at = now()
     WHERE id = v_c.id;

    IF v_tem_sa THEN
      UPDATE plataforma.superadmin
         SET senha_temporaria_hash = p_senha_hash,
             senha_temporaria_expira_em = p_expira_em,
             recuperacao_falhas = 0,
             recuperacao_bloqueado_ate = NULL,
             updated_at = now()
       WHERE id = v_sa.id;
    ELSIF v_tem_u THEN
      UPDATE plataforma.usuario
         SET senha_temporaria_hash = p_senha_hash,
             senha_temporaria_expira_em = p_expira_em,
             recuperacao_falhas = 0,
             recuperacao_bloqueado_ate = NULL,
             updated_at = now()
       WHERE id = v_u.id;
    END IF;

    RETURN QUERY SELECT 'ok'::text, v_c.id, v_c.email, v_email_rec_atual, NULL::timestamptz;
    RETURN;
  END IF;

  -- Cenário B: sem e-mail de recuperação -> exige data_nascimento igual à cadastrada
  v_dn := CASE WHEN v_tem_sa THEN v_sa.data_nascimento WHEN v_tem_u THEN v_u.data_nascimento ELSE NULL END;
  IF v_dn IS NULL THEN
    RETURN QUERY SELECT 'sem_data_nascimento'::text, v_c.id, v_c.email, NULL::text, NULL::timestamptz;
    RETURN;
  END IF;

  IF p_data_nascimento IS NULL OR p_data_nascimento <> v_dn THEN
    v_falhas := v_falhas + 1;
    v_novo_bloq := CASE WHEN v_falhas >= 5 THEN now() + interval '15 minutes' ELSE NULL END;

    IF v_tem_sa THEN
      UPDATE plataforma.superadmin
         SET recuperacao_falhas = v_falhas, recuperacao_bloqueado_ate = v_novo_bloq
       WHERE id = v_sa.id;
    ELSIF v_tem_u THEN
      UPDATE plataforma.usuario
         SET recuperacao_falhas = v_falhas, recuperacao_bloqueado_ate = v_novo_bloq
       WHERE id = v_u.id;
    END IF;

    RETURN QUERY SELECT
      CASE WHEN v_novo_bloq IS NOT NULL THEN 'bloqueada'::text ELSE 'dados_nao_conferem'::text END,
      v_c.id, v_c.email, NULL::text, v_novo_bloq;
    RETURN;
  END IF;

  -- Data de nascimento conferiu -> grava e-mail pessoal de recuperação e senha temporária
  IF v_tem_sa THEN
    UPDATE plataforma.superadmin
       SET email_recuperacao = v_email_rec,
           senha_temporaria_hash = p_senha_hash,
           senha_temporaria_expira_em = p_expira_em,
           recuperacao_falhas = 0,
           recuperacao_bloqueado_ate = NULL,
           updated_at = now()
     WHERE id = v_sa.id;
  ELSIF v_tem_u THEN
    UPDATE plataforma.usuario
       SET email_recuperacao = v_email_rec,
           senha_temporaria_hash = p_senha_hash,
           senha_temporaria_expira_em = p_expira_em,
           recuperacao_falhas = 0,
           recuperacao_bloqueado_ate = NULL,
           updated_at = now()
     WHERE id = v_u.id;
  END IF;

  UPDATE mail.conta
     SET email_secundario = v_email_rec,
         senha_temporaria_hash = p_senha_hash,
         senha_temporaria_expira_em = p_expira_em,
         recuperacao_falhas = 0,
         recuperacao_bloqueado_ate = NULL,
         updated_at = now()
   WHERE id = v_c.id;

  RETURN QUERY SELECT 'ok'::text, v_c.id, v_c.email, v_email_rec, NULL::timestamptz;
END $$;
COMMENT ON FUNCTION mail.validar_e_gravar_senha_temporaria(text, text, date, text, timestamptz) IS
  'Macuxi Mail (0158): valida Cenário A (confirmar e-mail de recuperação) ou Cenário B (data de nascimento + cadastrar e-mail pessoal) com trava 5 falhas/15 min e grava senha temporária sincronizada ERP+Mail. Só macuxierp_mail.';

-- 5.2 Superadmin (`macuxierp_config`, preservando assinatura exata de `superadmin_para_login`)
CREATE OR REPLACE FUNCTION plataforma.superadmin_recuperacao_consultar(p_email text)
  RETURNS TABLE (
    id uuid,
    email text,
    ativo boolean,
    email_recuperacao text,
    data_nascimento date,
    recuperacao_falhas smallint,
    recuperacao_bloqueado_ate timestamptz
  )
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT s.id, s.email, s.ativo, s.email_recuperacao, s.data_nascimento,
           s.recuperacao_falhas, s.recuperacao_bloqueado_ate
      FROM plataforma.superadmin s
     WHERE s.email = lower(btrim(p_email))
       AND s.deleted_at IS NULL
     LIMIT 1;
  $$;
COMMENT ON FUNCTION plataforma.superadmin_recuperacao_consultar(text) IS
  'Portal /config (0158): lê metadados de recuperação inteligente do superadmin (sem sessão, sem alterar superadmin_para_login). Só macuxierp_config.';

CREATE OR REPLACE FUNCTION plataforma.superadmin_recuperacao_registrar_falha(p_id uuid)
  RETURNS TABLE (
    recuperacao_falhas smallint,
    recuperacao_bloqueado_ate timestamptz
  )
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_falhas smallint;
  v_bloq timestamptz;
BEGIN
  SELECT
    CASE WHEN s.recuperacao_bloqueado_ate IS NOT NULL AND s.recuperacao_bloqueado_ate <= now() THEN 1
         ELSE s.recuperacao_falhas + 1 END
    INTO v_falhas
    FROM plataforma.superadmin s
   WHERE s.id = p_id AND s.deleted_at IS NULL
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  v_bloq := CASE WHEN v_falhas >= 5 THEN now() + interval '15 minutes' ELSE NULL END;

  UPDATE plataforma.superadmin
     SET recuperacao_falhas = v_falhas,
         recuperacao_bloqueado_ate = v_bloq
   WHERE id = p_id;

  RETURN QUERY SELECT v_falhas, v_bloq;
END $$;
COMMENT ON FUNCTION plataforma.superadmin_recuperacao_registrar_falha(uuid) IS
  'Portal /config (0158): incrementa falhas de recuperação do superadmin e aplica trava de 15 min ao atingir 5 tentativas. Só macuxierp_config.';

CREATE OR REPLACE FUNCTION plataforma.superadmin_recuperacao_limpar_falhas(p_id uuid)
  RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    UPDATE plataforma.superadmin
       SET recuperacao_falhas = 0,
           recuperacao_bloqueado_ate = NULL
     WHERE id = p_id AND deleted_at IS NULL;
  $$;
COMMENT ON FUNCTION plataforma.superadmin_recuperacao_limpar_falhas(uuid) IS
  'Portal /config (0158): zera contador de falhas e trava de recuperação do superadmin após validação bem-sucedida. Só macuxierp_config.';

CREATE OR REPLACE FUNCTION plataforma.superadmin_recuperacao_salvar_email(p_id uuid, p_email_recuperacao text)
  RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_rec text := lower(btrim(coalesce(p_email_recuperacao, '')));
  v_email text;
BEGIN
  SELECT s.email INTO v_email FROM plataforma.superadmin s WHERE s.id = p_id AND s.deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'superadmin não encontrado' USING ERRCODE = 'no_data_found';
  END IF;
  IF v_rec = '' OR position('@' IN v_rec) <= 1 OR char_length(v_rec) > 180 OR v_rec = v_email THEN
    RAISE EXCEPTION 'e-mail de recuperação inválido' USING ERRCODE = 'check_violation', DETAIL = 'email_recuperacao_invalido';
  END IF;
  UPDATE plataforma.superadmin
     SET email_recuperacao = v_rec,
         recuperacao_falhas = 0,
         recuperacao_bloqueado_ate = NULL,
         updated_at = now()
   WHERE id = p_id;
END $$;
COMMENT ON FUNCTION plataforma.superadmin_recuperacao_salvar_email(uuid, text) IS
  'Portal /config (0158): grava email_recuperacao após validação por data de nascimento e zera falhas de recuperação. Só macuxierp_config.';

-- ---------------------------------------------------------------------------------------------------------------
-- 6. Atualizações retrocompatíveis nas funções de portal (`/config`) e Mail Painel
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION plataforma.usuario_json(u plataforma.usuario) RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT jsonb_build_object(
    'id', u.id,
    'nome', u.nome,
    'email_mascarado', plataforma.mascarar_email(u.email),
    'perfil', u.perfil,
    'filial_ids', to_jsonb(u.filial_ids),
    'situacao', plataforma.usuario_situacao(u),
    'ultimo_acesso_em', plataforma.instante_iso(u.ultimo_acesso_em),
    'deve_trocar_senha', u.deve_trocar_senha,
    'isencao_licenca', u.isencao_licenca,
    'data_nascimento', CASE WHEN u.data_nascimento IS NULL THEN NULL ELSE to_char(u.data_nascimento, 'YYYY-MM-DD') END,
    'email_recuperacao', u.email_recuperacao,
    'ultimo_admin_ativo', u.perfil = 'administrador' AND u.ativo AND u.deleted_at IS NULL
      AND NOT plataforma.ha_outro_admin(u.tenant_id, u.id)
  )
$$;
COMMENT ON FUNCTION plataforma.usuario_json(plataforma.usuario) IS
  'Interna (0078; isencao_licenca 0125; data_nascimento e email_recuperacao na 0158): item da listagem do /config, sem o e-mail principal aberto (LGPD).';

CREATE OR REPLACE FUNCTION plataforma.empresa_usuario_criar_completo(
  p_id uuid,
  p_email text,
  p_nome text,
  p_perfil text,
  p_senha_hash text,
  p_filial_ids uuid[],
  p_request_id text,
  p_data_nascimento date DEFAULT NULL,
  p_email_recuperacao text DEFAULT NULL
) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_rec text := lower(btrim(nullif(btrim(coalesce(p_email_recuperacao, '')), '')));
  t plataforma.tenant;
  u plataforma.usuario;
  v_id uuid;
BEGIN
  t := plataforma.empresa_alvo(p_id, true);
  v_id := plataforma.auditoria_repetida(t.id, 'plataforma.usuario.criar', p_request_id, NULL);
  IF v_id IS NOT NULL THEN
    SELECT * INTO u FROM plataforma.usuario x WHERE x.id = v_id;
    RETURN plataforma.usuario_json(u);
  END IF;
  IF nullif(btrim(p_nome), '') IS NULL OR p_perfil IS NULL THEN
    RAISE EXCEPTION 'campo obrigatório: %', CASE WHEN p_perfil IS NULL THEN 'perfil' ELSE 'nome' END
      USING ERRCODE = 'check_violation';
  END IF;
  IF v_rec IS NOT NULL AND (v_rec = v_email OR position('@' IN v_rec) <= 1 OR char_length(v_rec) > 180) THEN
    RAISE EXCEPTION 'e-mail de recuperação inválido' USING ERRCODE = 'check_violation', DETAIL = 'email_recuperacao_invalido';
  END IF;
  PERFORM plataforma.exigir_vaga_usuario_config(t.id);
  PERFORM plataforma.exigir_email_livre(v_email);
  INSERT INTO plataforma.usuario (
    tenant_id, email, nome, senha_hash, perfil, filial_ids, deve_trocar_senha,
    data_nascimento, email_recuperacao
  )
  VALUES (
    t.id, v_email, btrim(p_nome), p_senha_hash, p_perfil, coalesce(p_filial_ids, '{}'), true,
    p_data_nascimento, v_rec
  )
  RETURNING * INTO u;
  PERFORM plataforma.auditar_superadmin(t.id, v_sa, 'plataforma.usuario.criar', 'usuario', u.id, NULL,
    jsonb_build_object('perfil', u.perfil, 'ativo', true), p_request_id);
  RETURN plataforma.usuario_json(u);
END $$;
COMMENT ON FUNCTION plataforma.empresa_usuario_criar_completo(uuid, text, text, text, text, uuid[], text, date, text) IS
  'Portal /config (0158): cria usuário da empresa aceitando data_nascimento e email_recuperacao, preservando empresa_usuario_criar de 7 args. Só macuxierp_config.';

CREATE OR REPLACE FUNCTION plataforma.empresa_usuario_editar(p_id uuid, p_usuario uuid, p_patch jsonb,
  p_email_atual text, p_hmac_de text, p_hmac_para text, p_request_id text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_permissao_plataforma('usuarios_clientes', 'editar');
  t plataforma.tenant;
  u plataforma.usuario;
  n plataforma.usuario;
  v_chave text;
  v_alterados text[] := '{}';
  v_troca boolean := false;
  v_dn_raw text;
  v_rec_raw text;
BEGIN
  IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' THEN
    RAISE EXCEPTION 'alteração inválida' USING ERRCODE = 'check_violation';
  END IF;
  FOR v_chave IN SELECT jsonb_object_keys(p_patch) LOOP
    IF v_chave NOT IN ('nome', 'perfil', 'filial_ids', 'email', 'data_nascimento', 'email_recuperacao') THEN
      RAISE EXCEPTION 'campo fora da lista: %', v_chave USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
  t := plataforma.empresa_alvo(p_id, false);
  u := plataforma.usuario_alvo(t.id, p_usuario);
  IF p_request_id IS NOT NULL AND EXISTS (
       SELECT 1 FROM plataforma.auditoria x
        WHERE x.tenant_id = t.id AND x.request_id = p_request_id AND x.entidade_id = u.id
          AND x.acao IN ('plataforma.usuario.editar', 'plataforma.usuario.trocar_email')) THEN
    RETURN plataforma.usuario_json(u);
  END IF;
  n := u;
  IF p_patch ? 'nome' THEN n.nome := btrim(p_patch ->> 'nome'); END IF;
  IF p_patch ? 'perfil' THEN n.perfil := p_patch ->> 'perfil'; END IF;
  IF p_patch ? 'filial_ids' THEN
    BEGIN
      n.filial_ids := coalesce(ARRAY(SELECT jsonb_array_elements_text(p_patch -> 'filial_ids'))::uuid[], '{}');
    EXCEPTION WHEN invalid_text_representation OR invalid_parameter_value THEN
      RAISE EXCEPTION 'campo inválido: filial_ids' USING ERRCODE = 'check_violation';
    END;
  END IF;
  IF p_patch ? 'email' THEN
    n.email := lower(btrim(coalesce(p_patch ->> 'email', '')));
    IF n.email NOT LIKE '%_@_%' OR length(n.email) > 254 THEN
      RAISE EXCEPTION 'e-mail fora do formato' USING ERRCODE = 'check_violation', DETAIL = 'email_invalido';
    END IF;
    v_troca := n.email <> u.email;
  END IF;
  IF p_patch ? 'data_nascimento' THEN
    v_dn_raw := nullif(btrim(coalesce(p_patch ->> 'data_nascimento', '')), '');
    BEGIN
      n.data_nascimento := CASE WHEN v_dn_raw IS NULL THEN NULL ELSE v_dn_raw::date END;
    EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
      RAISE EXCEPTION 'campo inválido: data_nascimento' USING ERRCODE = 'check_violation';
    END;
  END IF;
  IF p_patch ? 'email_recuperacao' THEN
    v_rec_raw := lower(btrim(nullif(btrim(coalesce(p_patch ->> 'email_recuperacao', '')), '')));
    IF v_rec_raw IS NOT NULL AND (v_rec_raw = n.email OR position('@' IN v_rec_raw) <= 1 OR char_length(v_rec_raw) > 180) THEN
      RAISE EXCEPTION 'e-mail de recuperação inválido' USING ERRCODE = 'check_violation', DETAIL = 'email_recuperacao_invalido';
    END IF;
    n.email_recuperacao := v_rec_raw;
  END IF;
  IF nullif(n.nome, '') IS NULL OR n.perfil IS NULL THEN
    RAISE EXCEPTION 'campo obrigatório: %', CASE WHEN n.perfil IS NULL THEN 'perfil' ELSE 'nome' END
      USING ERRCODE = 'check_violation';
  END IF;
  IF n.nome IS DISTINCT FROM u.nome THEN v_alterados := v_alterados || 'nome'::text; END IF;
  IF n.perfil IS DISTINCT FROM u.perfil THEN v_alterados := v_alterados || 'perfil'::text; END IF;
  IF n.filial_ids IS DISTINCT FROM u.filial_ids THEN v_alterados := v_alterados || 'filial_ids'::text; END IF;
  IF n.data_nascimento IS DISTINCT FROM u.data_nascimento THEN v_alterados := v_alterados || 'data_nascimento'::text; END IF;
  IF n.email_recuperacao IS DISTINCT FROM u.email_recuperacao THEN v_alterados := v_alterados || 'email_recuperacao'::text; END IF;
  IF cardinality(v_alterados) = 0 AND NOT v_troca THEN
    RETURN plataforma.usuario_json(u);
  END IF;
  IF v_troca THEN
    IF p_email_atual IS NULL OR lower(btrim(p_email_atual)) <> u.email THEN
      RAISE EXCEPTION 'e-mail atual divergente' USING ERRCODE = 'MXS17';
    END IF;
    PERFORM plataforma.exigir_hmac_email(p_hmac_de, p_hmac_para);
    PERFORM plataforma.exigir_email_livre(n.email);
  END IF;
  IF u.perfil = 'administrador' AND n.perfil <> 'administrador' AND u.ativo THEN
    PERFORM plataforma.exigir_outro_admin(t.id, u.id);
  END IF;
  BEGIN
    UPDATE plataforma.usuario
       SET nome = n.nome,
           perfil = n.perfil,
           filial_ids = n.filial_ids,
           email = n.email,
           data_nascimento = n.data_nascimento,
           email_recuperacao = n.email_recuperacao
     WHERE id = u.id
    RETURNING * INTO n;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'email_em_uso' USING ERRCODE = 'unique_violation';
  END;
  IF cardinality(v_alterados) > 0 THEN
    PERFORM plataforma.auditar_superadmin(t.id, v_sa, 'plataforma.usuario.editar', 'usuario', u.id, NULL,
      jsonb_build_object('campos', to_jsonb(v_alterados)), p_request_id);
  END IF;
  IF v_troca THEN
    PERFORM plataforma.auditar_superadmin(t.id, v_sa, 'plataforma.usuario.trocar_email', 'usuario', u.id, NULL,
      jsonb_build_object('de_hmac', p_hmac_de, 'para_hmac', p_hmac_para), p_request_id);
  END IF;
  RETURN plataforma.usuario_json(n);
END $$;
COMMENT ON FUNCTION plataforma.empresa_usuario_editar(uuid, uuid, jsonb, text, text, text, text) IS
  'Portal /config (0110; data_nascimento e email_recuperacao na 0158): altera nome, perfil, filial_ids, email, data_nascimento e/ou email_recuperacao do usuário. Só macuxierp_config.';

-- Equipe (/config): funções estendidas preservando assinaturas da 0092/0093/0110
CREATE OR REPLACE FUNCTION plataforma.equipe_listar_completo()
  RETURNS TABLE (
    id uuid,
    nome text,
    email text,
    situacao text,
    ultimo_acesso timestamptz,
    perfil text,
    data_nascimento date,
    email_recuperacao text,
    permanente boolean
  )
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_permissao_plataforma('usuarios_plataforma', 'ver');
  v_ve_perfil boolean;
BEGIN
  SELECT plataforma.nivel_perfil_plataforma(s.perfil) >= 2 INTO v_ve_perfil FROM plataforma.superadmin s WHERE s.id = v_sa;
  RETURN QUERY
  SELECT s.id, s.nome, s.email,
    CASE WHEN NOT s.ativo THEN 'inativo'
         WHEN s.bloqueado_ate > now() THEN 'bloqueado'
         WHEN s.deve_trocar_senha THEN 'troca_de_senha'
         ELSE 'ativo' END,
    s.ultimo_acesso_em,
    CASE WHEN v_ve_perfil THEN s.perfil END,
    s.data_nascimento,
    s.email_recuperacao,
    s.permanente
  FROM plataforma.superadmin s
  WHERE s.deleted_at IS NULL
  ORDER BY s.nome, s.id;
END $$;
COMMENT ON FUNCTION plataforma.equipe_listar_completo() IS
  'Portal /config (0158): versão estendida de equipe_listar incluindo data_nascimento, email_recuperacao e permanente. Só macuxierp_config.';

CREATE OR REPLACE FUNCTION plataforma.equipe_criar_completo(
  p_nome text,
  p_email text,
  p_perfil text,
  p_temporaria_hash text,
  p_request_id text,
  p_data_nascimento date DEFAULT NULL,
  p_email_recuperacao text DEFAULT NULL
) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_id uuid;
  v_rec text := lower(btrim(nullif(btrim(coalesce(p_email_recuperacao, '')), '')));
BEGIN
  v_id := plataforma.equipe_criar(p_nome, p_email, p_perfil, p_temporaria_hash, p_request_id);
  IF p_data_nascimento IS NOT NULL OR v_rec IS NOT NULL THEN
    UPDATE plataforma.superadmin
       SET data_nascimento = coalesce(p_data_nascimento, data_nascimento),
           email_recuperacao = coalesce(v_rec, email_recuperacao),
           updated_at = now()
     WHERE id = v_id;
  END IF;
  RETURN v_id;
END $$;
COMMENT ON FUNCTION plataforma.equipe_criar_completo(text, text, text, text, text, date, text) IS
  'Portal /config (0158): cria membro da equipe com data_nascimento e email_recuperacao reutilizando equipe_criar. Só macuxierp_config.';

CREATE OR REPLACE FUNCTION plataforma.equipe_editar_recuperacao(
  p_id uuid,
  p_data_nascimento date,
  p_atualizar_data_nascimento boolean,
  p_email_recuperacao text,
  p_atualizar_email_recuperacao boolean,
  p_request_id text
) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_ref uuid := plataforma.tenant_referencia();
  v_sa uuid;
  v_rec text := lower(btrim(nullif(btrim(coalesce(p_email_recuperacao, '')), '')));
  v_dn_alterada boolean;
  v_rec_alterado boolean;
  a plataforma.superadmin;
BEGIN
  PERFORM plataforma.travar_equipe();
  v_sa := plataforma.exigir_permissao_plataforma('usuarios_plataforma', 'editar');
  PERFORM plataforma.exigir_request_id(p_request_id);
  IF plataforma.auditoria_repetida(v_ref, 'plataforma.equipe.editar_recuperacao', p_request_id, p_id) IS NOT NULL THEN
    RETURN;
  END IF;
  SELECT * INTO a FROM plataforma.superadmin x WHERE x.id = p_id AND x.deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'membro da equipe não encontrado' USING ERRCODE = 'no_data_found';
  END IF;
  -- Permite ao próprio Master editar seus dados de recuperação (data_nascimento e email_recuperacao), mantendo hierarquia nos demais
  IF a.id <> v_sa THEN
    PERFORM plataforma.exigir_pode_agir(a.perfil, a.id);
  END IF;
  IF p_atualizar_email_recuperacao AND v_rec IS NOT NULL AND (v_rec = lower(btrim(a.email)) OR position('@' IN v_rec) <= 1 OR char_length(v_rec) > 180) THEN
    RAISE EXCEPTION 'e-mail de recuperação inválido' USING ERRCODE = 'check_violation', DETAIL = 'email_recuperacao_invalido';
  END IF;
  v_dn_alterada := coalesce(p_atualizar_data_nascimento, false) AND (p_data_nascimento IS DISTINCT FROM a.data_nascimento);
  v_rec_alterado := coalesce(p_atualizar_email_recuperacao, false) AND (v_rec IS DISTINCT FROM a.email_recuperacao);
  IF NOT v_dn_alterada AND NOT v_rec_alterado THEN
    RETURN;
  END IF;
  UPDATE plataforma.superadmin
     SET data_nascimento = CASE WHEN p_atualizar_data_nascimento THEN p_data_nascimento ELSE data_nascimento END,
         email_recuperacao = CASE WHEN p_atualizar_email_recuperacao THEN v_rec ELSE email_recuperacao END,
         updated_at = now()
   WHERE id = a.id;
  PERFORM plataforma.auditar_superadmin(
    v_ref,
    v_sa,
    'plataforma.equipe.editar_recuperacao',
    'superadmin',
    a.id,
    NULL,
    jsonb_build_object(
      'data_nascimento_alterada', v_dn_alterada,
      'email_recuperacao_alterado', v_rec_alterado
    ),
    p_request_id
  );
END $$;
COMMENT ON FUNCTION plataforma.equipe_editar_recuperacao(uuid, date, boolean, text, boolean, text) IS
  'Portal /config (0158): atualiza data_nascimento e/ou email_recuperacao de membro da equipe (respeitando hierarquia), com idempotência por request_id e auditoria sem PII. Só macuxierp_config.';

-- Proteção em `plataforma.mail_conta_atualizar` (mesma assinatura da 0143)
CREATE OR REPLACE FUNCTION plataforma.mail_conta_atualizar(
  p_id uuid,
  p_nome text,
  p_assinatura_texto text,
  p_assinatura_html text,
  p_ativa boolean,
  p_request_id text,
  p_email_secundario text DEFAULT NULL,
  p_limpar_email_secundario boolean DEFAULT false
) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_perfil_master();
  v_antes_ativa boolean;
  v_permanente boolean;
  v_email text;
  v_limpar boolean := coalesce(p_limpar_email_secundario, false);
  v_email_secundario text := lower(btrim(nullif(btrim(coalesce(p_email_secundario, '')), '')));
  v_novo_email_rec text;
BEGIN
  SELECT ativa, permanente, email INTO v_antes_ativa, v_permanente, v_email
    FROM mail.conta
   WHERE id = p_id AND deleted_at IS NULL
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'conta de e-mail não encontrada' USING ERRCODE = 'no_data_found';
  END IF;

  IF v_permanente AND p_ativa IS FALSE THEN
    RAISE EXCEPTION 'conta de e-mail permanente não pode ser inativada'
      USING ERRCODE = 'check_violation', DETAIL = 'conta_permanente';
  END IF;

  IF NOT v_limpar AND v_email_secundario IS NOT NULL AND v_email_secundario = lower(btrim(v_email)) THEN
    RAISE EXCEPTION 'e-mail secundário não pode ser igual ao e-mail da conta'
      USING ERRCODE = 'check_violation', DETAIL = 'email_secundario_igual';
  END IF;

  UPDATE mail.conta
     SET nome = coalesce(nullif(btrim(p_nome), ''), nome),
         assinatura_texto = coalesce(p_assinatura_texto, assinatura_texto),
         assinatura_html = coalesce(p_assinatura_html, assinatura_html),
         ativa = coalesce(p_ativa, ativa),
         email_secundario = CASE
           WHEN v_limpar THEN NULL
           WHEN v_email_secundario IS NOT NULL THEN v_email_secundario
           ELSE email_secundario
         END
   WHERE id = p_id;

  IF v_limpar OR v_email_secundario IS NOT NULL THEN
    v_novo_email_rec := CASE WHEN v_limpar THEN NULL ELSE v_email_secundario END;

    UPDATE plataforma.superadmin
       SET email_recuperacao = v_novo_email_rec,
           updated_at = now()
     WHERE lower(email) = lower(v_email)
       AND deleted_at IS NULL
       AND email_recuperacao IS DISTINCT FROM v_novo_email_rec;

    UPDATE plataforma.usuario
       SET email_recuperacao = v_novo_email_rec,
           updated_at = now()
     WHERE lower(email) = lower(v_email)
       AND deleted_at IS NULL
       AND email_recuperacao IS DISTINCT FROM v_novo_email_rec;
  END IF;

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
COMMENT ON FUNCTION plataforma.mail_conta_atualizar(uuid, text, text, text, boolean, text, text, boolean) IS
  'Portal /config (0131; 0143; proteção conta permanente e sincronização de email_recuperacao na 0158): atualiza conta do Macuxi Mail, propaga email_secundario para plataforma.superadmin/usuario e impede inativar conta permanente. Só macuxierp_config.';

-- Atualiza `plataforma.mail_painel` (mesma assinatura!) acrescentando `permanente`, `data_nascimento` e `email_recuperacao`
CREATE OR REPLACE FUNCTION plataforma.mail_painel() RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_contas jsonb;
  v_caixas jsonb;
  v_config jsonb;
  v_subdominios jsonb;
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
      'cargo', c.cargo,
      'tenant_id', c.tenant_id,
      'empresa_nome', coalesce(t.nome, CASE WHEN sa.id IS NOT NULL THEN 'Equipe Macuxi' END),
      'email_secundario', coalesce(sa.email_recuperacao, u.email_recuperacao, c.email_secundario),
      'email_recuperacao', coalesce(sa.email_recuperacao, u.email_recuperacao, c.email_secundario),
      'data_nascimento', CASE
        WHEN coalesce(sa.data_nascimento, u.data_nascimento) IS NULL THEN NULL
        ELSE to_char(coalesce(sa.data_nascimento, u.data_nascimento), 'YYYY-MM-DD')
      END,
      'permanente', c.permanente,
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
    ) ORDER BY c.permanente DESC, c.ativa DESC, lower(c.nome) ASC
  ), '[]'::jsonb)
  INTO v_contas
  FROM mail.conta c
  LEFT JOIN plataforma.tenant t ON t.id = c.tenant_id AND t.deleted_at IS NULL
  LEFT JOIN LATERAL (
    SELECT s.id, s.data_nascimento, s.email_recuperacao
      FROM plataforma.superadmin s
     WHERE lower(s.email) = lower(c.email) AND s.deleted_at IS NULL
     LIMIT 1
  ) sa ON true
  LEFT JOIN LATERAL (
    SELECT pu.id, pu.data_nascimento, pu.email_recuperacao
      FROM plataforma.usuario pu
     WHERE lower(pu.email) = lower(c.email) AND pu.acessa_sistema AND pu.deleted_at IS NULL
     LIMIT 1
  ) u ON sa.id IS NULL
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
    'dns_api_token_configurado', (r.dns_api_token_cifrado IS NOT NULL),
    'dns_api_token_mascara', r.dns_api_token_mascara,
    'dns_zone_id', r.dns_zone_id,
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
      'dns_api_token_configurado', false,
      'dns_api_token_mascara', '',
      'dns_zone_id', NULL,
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

  SELECT coalesce(jsonb_agg(item ORDER BY ordem ASC, dominio ASC), '[]'::jsonb)
  INTO v_subdominios
  FROM (
    SELECT
      CASE WHEN s.slug_subdominio IS NULL THEN 0 ELSE 1 END AS ordem,
      s.dominio,
      jsonb_build_object(
        'id', s.id,
        'tenant_id', s.tenant_id,
        'slug_subdominio', s.slug_subdominio,
        'dominio', s.dominio,
        'escopo_nome', coalesce(nullif(s.escopo_nome, ''), t.nome, 'Equipe interna'),
        'provedor_domain_id', s.provedor_domain_id,
        'regiao', s.regiao,
        'envio_habilitado', s.envio_habilitado,
        'recebimento_habilitado', s.recebimento_habilitado,
        'registros_dns', s.registros_dns,
        'situacao', s.situacao,
        'ultimo_erro', s.ultimo_erro,
        'ultima_verificacao_em', CASE WHEN s.ultima_verificacao_em IS NULL THEN NULL ELSE to_char(s.ultima_verificacao_em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END
      ) AS item
    FROM mail.subdominio_empresa s
    LEFT JOIN plataforma.tenant t ON t.id = s.tenant_id AND t.deleted_at IS NULL
    WHERE s.deleted_at IS NULL
    UNION ALL
    SELECT
      2 AS ordem,
      t.slug_subdominio || '.macuxifdv.com.br' AS dominio,
      jsonb_build_object(
        'id', NULL,
        'tenant_id', t.id,
        'slug_subdominio', t.slug_subdominio,
        'dominio', t.slug_subdominio || '.macuxifdv.com.br',
        'escopo_nome', t.nome,
        'provedor_domain_id', NULL,
        'regiao', 'sa-east-1',
        'envio_habilitado', true,
        'recebimento_habilitado', true,
        'registros_dns', '[]'::jsonb,
        'situacao', 'pendente',
        'ultimo_erro', NULL,
        'ultima_verificacao_em', NULL
      ) AS item
    FROM plataforma.tenant t
    WHERE t.deleted_at IS NULL
      AND t.slug <> 'referencia'
      AND t.slug_subdominio IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM mail.subdominio_empresa s
         WHERE s.deleted_at IS NULL
           AND lower(s.slug_subdominio) = lower(t.slug_subdominio)
      )
  ) sub;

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
    'subdominios', v_subdominios,
    'metricas', jsonb_build_object(
      'envios_hoje', coalesce(v_envios_hoje, 0),
      'envios_mes', coalesce(v_envios_mes, 0),
      'entregues_30d', coalesce(v_entregues, 0),
      'bounces_30d', coalesce(v_bounces, 0)
    ),
    'ultimos_eventos', v_eventos
  );
END $$;
COMMENT ON FUNCTION plataforma.mail_painel() IS
  'Portal /config (0131; 0143; 0146; permanente/data_nascimento/email_recuperacao na 0158): painel consolidado do Macuxi Mail. Só macuxierp_config.';

-- Inclui `plataforma.superadmin` em `plataforma.conta_obter_hash_por_email(text)` (mesma assinatura da 0146)
CREATE OR REPLACE FUNCTION plataforma.conta_obter_hash_por_email(p_email text)
  RETURNS TABLE (
    email text,
    nome text,
    cargo text,
    tenant_id uuid,
    slug_subdominio text,
    empresa_nome text,
    senha_hash text,
    ativa boolean
  )
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_email text := lower(btrim(coalesce(p_email, '')));
BEGIN
  PERFORM plataforma.exigir_perfil_master();
  RETURN QUERY
  SELECT x.email, x.nome, x.cargo, x.tenant_id, x.slug_subdominio, x.empresa_nome, x.senha_hash, x.ativa
  FROM (
    SELECT
      s.email,
      s.nome,
      s.perfil AS cargo,
      NULL::uuid AS tenant_id,
      NULL::text AS slug_subdominio,
      'Equipe Macuxi'::text AS empresa_nome,
      s.senha_hash,
      s.ativo AS ativa,
      1 AS ordem
    FROM plataforma.superadmin s
    WHERE lower(s.email) = v_email
      AND s.deleted_at IS NULL
    UNION ALL
    SELECT
      u.email,
      u.nome,
      u.perfil AS cargo,
      u.tenant_id,
      t.slug_subdominio,
      t.nome AS empresa_nome,
      u.senha_hash,
      u.ativo AS ativa,
      2 AS ordem
    FROM plataforma.usuario u
    JOIN plataforma.tenant t ON t.id = u.tenant_id AND t.deleted_at IS NULL
    WHERE lower(u.email) = v_email
      AND u.deleted_at IS NULL
  ) x
  ORDER BY x.ordem ASC
  LIMIT 1;
END $$;
COMMENT ON FUNCTION plataforma.conta_obter_hash_por_email(text) IS
  'Portal /config (0146; inclui plataforma.superadmin na 0158): obtém senha_hash Argon2id para ativar extensão Macuxi Mail sem redigitação. Só macuxierp_config.';

-- ---------------------------------------------------------------------------------------------------------------
-- 7. Privilégios explícitos (mínimo privilégio — espelhados em db/sql/reaplicar-grants-pos-restore.sql)
-- ---------------------------------------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION plataforma.proteger_superadmin_permanente() FROM PUBLIC;
REVOKE ALL ON FUNCTION mail.proteger_conta_permanente() FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.sincronizar_mail_da_identidade() FROM PUBLIC;
REVOKE ALL ON FUNCTION mail.autenticar_por_email(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION mail.registrar_tentativa_login(uuid, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION mail.consumir_senha_temporaria(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION mail.obter_hashes_para_troca(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION mail.trocar_senha(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION mail.gravar_senha_temporaria(text, text, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION mail.consultar_recuperacao(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION mail.validar_e_gravar_senha_temporaria(text, text, date, text, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.superadmin_recuperacao_consultar(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.superadmin_recuperacao_registrar_falha(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.superadmin_recuperacao_limpar_falhas(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.superadmin_recuperacao_salvar_email(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.usuario_json(plataforma.usuario) FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.empresa_usuario_criar_completo(uuid, text, text, text, text, uuid[], text, date, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.empresa_usuario_editar(uuid, uuid, jsonb, text, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.equipe_listar_completo() FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.equipe_criar_completo(text, text, text, text, text, date, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.equipe_editar_recuperacao(uuid, date, boolean, text, boolean, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.mail_conta_atualizar(uuid, text, text, text, boolean, text, text, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.mail_painel() FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.conta_obter_hash_por_email(text) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION plataforma.proteger_superadmin_permanente() TO macuxierp_app, macuxierp_config, macuxierp_leitura, macuxierp_worker;
GRANT EXECUTE ON FUNCTION mail.proteger_conta_permanente() TO macuxierp_mail;
GRANT EXECUTE ON FUNCTION plataforma.sincronizar_mail_da_identidade() TO macuxierp_app, macuxierp_config, macuxierp_leitura, macuxierp_worker;

GRANT EXECUTE ON FUNCTION mail.autenticar_por_email(text) TO macuxierp_mail;
GRANT EXECUTE ON FUNCTION mail.registrar_tentativa_login(uuid, boolean) TO macuxierp_mail;
GRANT EXECUTE ON FUNCTION mail.consumir_senha_temporaria(uuid) TO macuxierp_mail;
GRANT EXECUTE ON FUNCTION mail.obter_hashes_para_troca(uuid) TO macuxierp_mail;
GRANT EXECUTE ON FUNCTION mail.trocar_senha(uuid, text) TO macuxierp_mail;
GRANT EXECUTE ON FUNCTION mail.gravar_senha_temporaria(text, text, timestamptz) TO macuxierp_mail;
GRANT EXECUTE ON FUNCTION mail.consultar_recuperacao(text) TO macuxierp_mail;
GRANT EXECUTE ON FUNCTION mail.validar_e_gravar_senha_temporaria(text, text, date, text, timestamptz) TO macuxierp_mail;

GRANT EXECUTE ON FUNCTION plataforma.superadmin_recuperacao_consultar(text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.superadmin_recuperacao_registrar_falha(uuid) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.superadmin_recuperacao_limpar_falhas(uuid) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.superadmin_recuperacao_salvar_email(uuid, text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.empresa_usuario_criar_completo(uuid, text, text, text, text, uuid[], text, date, text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.empresa_usuario_editar(uuid, uuid, jsonb, text, text, text, text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.equipe_listar_completo() TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.equipe_criar_completo(text, text, text, text, text, date, text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.equipe_editar_recuperacao(uuid, date, boolean, text, boolean, text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.mail_conta_atualizar(uuid, text, text, text, boolean, text, text, boolean) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.mail_painel() TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.conta_obter_hash_por_email(text) TO macuxierp_config;
