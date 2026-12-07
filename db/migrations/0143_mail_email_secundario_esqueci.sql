-- 0143 — Macuxi Mail: e-mail secundário de recuperação e "Esqueci minha senha" com senha temporária (paridade 1:1 com 0048/RN-CORE-13/RN-CORE-15).
-- Aditiva e reexecutável: ADD COLUMN IF NOT EXISTS, DROP/ADD CONSTRAINT, DROP/CREATE FUNCTION com DEFAULT retrocompatível,
-- REVOKE/GRANT explícitos e trigger de limpeza da temporária ao gravar senha definitiva.

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Novas colunas e CHECKs em `mail.conta`
-- ---------------------------------------------------------------------------------------------------------------
ALTER TABLE mail.conta
  ADD COLUMN IF NOT EXISTS email_secundario text,
  ADD COLUMN IF NOT EXISTS senha_temporaria_hash text,
  ADD COLUMN IF NOT EXISTS senha_temporaria_expira_em timestamptz;

ALTER TABLE mail.conta
  DROP CONSTRAINT IF EXISTS mail_conta_email_secundario_chk,
  ADD CONSTRAINT mail_conta_email_secundario_chk
    CHECK (
      email_secundario IS NULL
      OR (
        email_secundario = lower(btrim(email_secundario))
        AND email_secundario <> email
        AND position('@' IN email_secundario) > 1
        AND char_length(email_secundario) <= 180
      )
    );

ALTER TABLE mail.conta
  DROP CONSTRAINT IF EXISTS mail_conta_senha_temporaria_par,
  ADD CONSTRAINT mail_conta_senha_temporaria_par
    CHECK ((senha_temporaria_hash IS NULL) = (senha_temporaria_expira_em IS NULL));

ALTER TABLE mail.conta
  DROP CONSTRAINT IF EXISTS mail_conta_senha_temporaria_formato,
  ADD CONSTRAINT mail_conta_senha_temporaria_formato
    CHECK (senha_temporaria_hash IS NULL OR length(senha_temporaria_hash) >= 20);

COMMENT ON COLUMN mail.conta.email_secundario IS
  'E-mail externo (secundário) para receber a senha temporária do "Esqueci minha senha" no Macuxi Mail; nunca pode ser igual ao e-mail da conta. 0143.';
COMMENT ON COLUMN mail.conta.senha_temporaria_hash IS
  'Hash Argon2id da senha temporária do "Esqueci minha senha" no Macuxi Mail; vale em paralelo à senha atual, desbloqueia a conta no uso e é limpa ao gravar a senha definitiva. 0143.';
COMMENT ON COLUMN mail.conta.senha_temporaria_expira_em IS
  'Validade da senha temporária (72 h enviados pela aplicação); NULL junto com senha_temporaria_hash. 0143.';

-- Garante que qualquer gravação de nova senha definitiva em mail.conta (por função ou UPDATE direto sob RLS) limpe a temporária.
CREATE OR REPLACE FUNCTION mail.limpar_senha_temporaria_ao_trocar() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  IF OLD.senha_hash IS DISTINCT FROM NEW.senha_hash THEN
    NEW.senha_temporaria_hash := NULL;
    NEW.senha_temporaria_expira_em := NULL;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS limpar_senha_temporaria_ao_trocar ON mail.conta;
CREATE TRIGGER limpar_senha_temporaria_ao_trocar
  BEFORE UPDATE OF senha_hash ON mail.conta
  FOR EACH ROW
  EXECUTE FUNCTION mail.limpar_senha_temporaria_ao_trocar();

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Funções SECURITY DEFINER do motor e autenticação (`macuxierp_mail`)
-- ---------------------------------------------------------------------------------------------------------------
DROP FUNCTION IF EXISTS mail.autenticar_por_email(text);
CREATE FUNCTION mail.autenticar_por_email(p_email text)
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
      c.id, c.nome, c.email, c.senha_hash, c.deve_trocar_senha,
      c.totp_ativo, c.totp_pendente, c.totp_segredo_cifrado, c.totp_ultimo_passo,
      c.ativa, c.falhas_login, c.bloqueada_ate,
      c.email_secundario, c.senha_temporaria_hash, c.senha_temporaria_expira_em
    FROM mail.conta c
    WHERE lower(c.email) = lower(btrim(p_email))
      AND c.deleted_at IS NULL
    LIMIT 1;
  $$;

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
BEGIN
  IF p_expira_em IS NULL OR p_expira_em <= now() THEN
    RAISE EXCEPTION 'validade da senha temporária precisa ser futura' USING ERRCODE = 'check_violation';
  END IF;

  RETURN QUERY
  UPDATE mail.conta c
     SET senha_temporaria_hash = p_hash,
         senha_temporaria_expira_em = p_expira_em,
         updated_at = now()
   WHERE lower(c.email) = lower(btrim(p_email))
     AND c.ativa
     AND c.deleted_at IS NULL
     AND c.email_secundario IS NOT NULL
  RETURNING c.id AS conta_id, c.email, c.email_secundario;
END $$;

COMMENT ON FUNCTION mail.gravar_senha_temporaria(text, text, timestamptz) IS
  'Macuxi Mail (0143): grava hash e validade (72 h) da senha temporária para conta ativa com email_secundario, sem alterar senha_hash nem bloqueada_ate; reemitir substitui. Retorna 0 linhas quando inexistente, inativa ou sem email_secundario. Só macuxierp_mail.';

CREATE OR REPLACE FUNCTION mail.consumir_senha_temporaria(p_conta_id uuid)
  RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_id uuid;
BEGIN
  UPDATE mail.conta
     SET deve_trocar_senha = true,
         bloqueada_ate = NULL,
         falhas_login = 0,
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
  'Macuxi Mail (0143, paridade RN-CORE-15): ao entrar com senha temporária válida, marca deve_trocar_senha = true e desbloqueia a conta (bloqueada_ate = NULL, falhas_login = 0). A temporária é limpa na gravação da senha definitiva. Só macuxierp_mail.';

CREATE OR REPLACE FUNCTION mail.trocar_senha(p_conta_id uuid, p_senha_hash text)
  RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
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
     AND deleted_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'conta de e-mail não encontrada ou inativa' USING ERRCODE = 'no_data_found';
  END IF;
END $$;

COMMENT ON FUNCTION mail.trocar_senha(uuid, text) IS
  'Macuxi Mail (0143): grava nova senha definitiva, desliga deve_trocar_senha, zera trava de login e limpa senha_temporaria_hash/expira_em. Só macuxierp_mail.';

REVOKE ALL ON FUNCTION mail.autenticar_por_email(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION mail.gravar_senha_temporaria(text, text, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION mail.consumir_senha_temporaria(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION mail.trocar_senha(uuid, text) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION mail.autenticar_por_email(text) TO macuxierp_mail;
GRANT EXECUTE ON FUNCTION mail.gravar_senha_temporaria(text, text, timestamptz) TO macuxierp_mail;
GRANT EXECUTE ON FUNCTION mail.consumir_senha_temporaria(uuid) TO macuxierp_mail;
GRANT EXECUTE ON FUNCTION mail.trocar_senha(uuid, text) TO macuxierp_mail;

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Funções SECURITY DEFINER do Superadmin (`macuxierp_config`) — 100% retrocompatíveis com 0131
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
      'email_secundario', c.email_secundario,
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

DROP FUNCTION IF EXISTS plataforma.mail_conta_criar(text, text, text, text, text, text);
DROP FUNCTION IF EXISTS plataforma.mail_conta_criar(text, text, text, text, text, text, text);
CREATE FUNCTION plataforma.mail_conta_criar(
  p_nome text,
  p_email text,
  p_senha_hash text,
  p_assinatura_texto text,
  p_assinatura_html text,
  p_request_id text,
  p_email_secundario text DEFAULT NULL
) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_perfil_master();
  v_email text := lower(btrim(p_email));
  v_email_secundario text := lower(btrim(nullif(btrim(coalesce(p_email_secundario, '')), '')));
  v_id uuid;
BEGIN
  IF v_email_secundario IS NOT NULL AND v_email_secundario = v_email THEN
    RAISE EXCEPTION 'e-mail secundário não pode ser igual ao e-mail da conta'
      USING ERRCODE = 'check_violation', DETAIL = 'email_secundario_igual';
  END IF;

  IF EXISTS (SELECT 1 FROM mail.caixa_compartilhada WHERE lower(email) = v_email AND deleted_at IS NULL) THEN
    RAISE EXCEPTION 'e-mail já usado por uma caixa compartilhada'
      USING ERRCODE = 'unique_violation', DETAIL = 'email_em_uso';
  END IF;

  INSERT INTO mail.conta (
    nome, email, email_secundario, senha_hash, deve_trocar_senha,
    assinatura_texto, assinatura_html, ativa
  )
  VALUES (
    btrim(p_nome), v_email, v_email_secundario, p_senha_hash, true,
    coalesce(p_assinatura_texto, ''), coalesce(p_assinatura_html, ''), true
  )
  RETURNING id INTO v_id;

  PERFORM plataforma.auditar_superadmin(
    plataforma.tenant_referencia(), v_sa, 'plataforma.email.conta_criar', 'mail_conta', v_id,
    NULL, jsonb_build_object('ativa', true, 'tem_email_secundario', v_email_secundario IS NOT NULL), p_request_id
  );
  RETURN v_id;
END $$;

DROP FUNCTION IF EXISTS plataforma.mail_conta_atualizar(uuid, text, text, text, boolean, text);
DROP FUNCTION IF EXISTS plataforma.mail_conta_atualizar(uuid, text, text, text, boolean, text, text, boolean);
CREATE FUNCTION plataforma.mail_conta_atualizar(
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
  v_email text;
  v_limpar boolean := coalesce(p_limpar_email_secundario, false);
  v_email_secundario text := lower(btrim(nullif(btrim(coalesce(p_email_secundario, '')), '')));
BEGIN
  SELECT ativa, email INTO v_antes_ativa, v_email
    FROM mail.conta
   WHERE id = p_id AND deleted_at IS NULL
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'conta de e-mail não encontrada' USING ERRCODE = 'no_data_found';
  END IF;

  IF NOT v_limpar AND v_email_secundario IS NOT NULL AND v_email_secundario = v_email THEN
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
         bloqueada_ate = NULL,
         senha_temporaria_hash = NULL,
         senha_temporaria_expira_em = NULL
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

REVOKE ALL ON FUNCTION plataforma.mail_painel() FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.mail_conta_criar(text, text, text, text, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.mail_conta_atualizar(uuid, text, text, text, boolean, text, text, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.mail_conta_redefinir_senha(uuid, text, text) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION plataforma.mail_painel() TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.mail_conta_criar(text, text, text, text, text, text, text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.mail_conta_atualizar(uuid, text, text, text, boolean, text, text, boolean) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.mail_conta_redefinir_senha(uuid, text, text) TO macuxierp_config;
