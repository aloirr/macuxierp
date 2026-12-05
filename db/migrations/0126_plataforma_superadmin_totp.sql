-- 0126 — MFA / TOTP obrigatório do superadmin e papel macuxierp_config com LOGIN próprio
-- (T-0090; ADR 0012 Emenda §7-A, decisão 130 A).
-- Aditiva e reexecutável. Sem MACUXIERP_SENHA_CONFIG (e sem macuxierp.totp_obrigatorio = 'on'), o /config segue
-- funcionando normalmente para superadmins ainda sem TOTP; com TOTP ativo ou obrigatório, exigir_superadmin recusa
-- a sessão sem segundo_fator_em com MXS01.

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Papel macuxierp_config com LOGIN próprio (sem senha na migração; sem BYPASSRLS, sem CREATEROLE, sem GRANT em tabela).
-- ---------------------------------------------------------------------------------------------------------------
DO $$
BEGIN
  -- Serializa alteração no catálogo global pg_authid quando múltiplos bancos migram em paralelo no mesmo cluster.
  PERFORM pg_advisory_xact_lock(hashtext('macuxierp.0126.macuxierp_config_login'));
  -- No DBaaS (PostgreSQL 16, admin sem SUPERUSER mas com CREATEROLE), passar NOSUPERUSER/NOBYPASSRLS/NOREPLICATION
  -- em ALTER ROLE falha com "permission denied to alter role". Os atributos restritivos já foram fixados no CREATE ROLE
  -- da 0033; aqui alteramos apenas LOGIN quando ainda estiver NOLOGIN.
  IF EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname = 'macuxierp_config'
      AND NOT rolcanlogin
  ) THEN
    ALTER ROLE macuxierp_config LOGIN;
  END IF;
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO macuxierp_config', current_database());
END $$;
GRANT USAGE ON SCHEMA plataforma TO macuxierp_config;

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Colunas de TOTP e códigos de recuperação em plataforma.superadmin e segundo_fator_em em sessao_superadmin.
-- ---------------------------------------------------------------------------------------------------------------
ALTER TABLE plataforma.superadmin
  ADD COLUMN IF NOT EXISTS totp_segredo_cifrado bytea,
  ADD COLUMN IF NOT EXISTS totp_ativado_em timestamptz,
  ADD COLUMN IF NOT EXISTS totp_ultimo_passo bigint,
  ADD COLUMN IF NOT EXISTS totp_falhas integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS recuperacao_hashes text[];

ALTER TABLE plataforma.superadmin DROP CONSTRAINT IF EXISTS superadmin_totp_falhas_ck,
  ADD CONSTRAINT superadmin_totp_falhas_ck CHECK (totp_falhas >= 0);

COMMENT ON COLUMN plataforma.superadmin.totp_segredo_cifrado IS
  'Segredo TOTP de 20 bytes cifrado com AES-256-GCM (MACUXIERP_CHAVE_TOTP). Nunca em claro no banco, log ou tela depois do cadastro (ADR 0012 §7-A). T-0090.';
COMMENT ON COLUMN plataforma.superadmin.totp_ativado_em IS
  'Instante em que o TOTP foi confirmado com um código válido; NULL = sem TOTP ativo (ADR 0012 §7-A). T-0090.';
COMMENT ON COLUMN plataforma.superadmin.totp_ultimo_passo IS
  'Último passo de 30 s aceito no TOTP, impedindo reuso do mesmo código (ADR 0012 §7-A). T-0090.';
COMMENT ON COLUMN plataforma.superadmin.totp_falhas IS
  'Falhas seguidas do segundo fator; na 5ª bloqueia a conta sem prazo e revoga a sessão (ADR 0012 §7-A §4). T-0090.';
COMMENT ON COLUMN plataforma.superadmin.recuperacao_hashes IS
  'Hashes argon2id dos 10 códigos de recuperação de uso único; o usado é removido do array (ADR 0012 §7-A). T-0090.';

ALTER TABLE plataforma.sessao_superadmin
  ADD COLUMN IF NOT EXISTS segundo_fator_em timestamptz;
COMMENT ON COLUMN plataforma.sessao_superadmin.segundo_fator_em IS
  'Instante em que o segundo fator (TOTP ou código de recuperação) foi validado nesta sessão; NULL = sessão pendente de segundo fator (ADR 0012 §7-A). T-0090.';

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Validação de sessão com segundo fator (sessao_superadmin_valida + exigir_sessao_fator).
-- ---------------------------------------------------------------------------------------------------------------
-- Quando p_permitir_troca = false (todas as operações normais do portal):
--   - recusa se a.totp_ativado_em IS NOT NULL AND x.segundo_fator_em IS NULL;
--   - recusa se macuxierp.totp_obrigatorio = 'on' AND a.totp_ativado_em IS NULL.
-- Quando p_permitir_troca = true (sair, trocar senha, e-mail da própria conta, sessao_por_token):
--   - aceita a sessão ainda sem segundo_fator_em para permitir sair / trocar senha / consultar estado.
CREATE OR REPLACE FUNCTION plataforma.sessao_superadmin_valida(p_sessao uuid, p_token_hash text,
  p_permitir_troca boolean)
  RETURNS TABLE (sessao_id uuid, superadmin_id uuid, nome text, deve_trocar_senha boolean, expira_em timestamptz)
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  UPDATE plataforma.sessao_superadmin x SET ultimo_uso_em = now()
  FROM plataforma.superadmin a
  WHERE ((p_sessao IS NOT NULL AND x.id = p_sessao) OR (p_token_hash IS NOT NULL AND x.token_hash = p_token_hash))
    AND a.id = x.superadmin_id
    AND x.revogada_em IS NULL AND x.deleted_at IS NULL AND x.expira_em > now()
    AND x.ultimo_uso_em > now() - (plataforma.sessao_tempos()).ociosa
    AND a.ativo AND a.deleted_at IS NULL
    AND (
      p_permitir_troca
      OR (
        NOT a.deve_trocar_senha
        AND (
          x.segundo_fator_em IS NOT NULL
          OR (
            a.totp_ativado_em IS NULL
            AND coalesce(nullif(current_setting('macuxierp.totp_obrigatorio', true), ''), 'off') <> 'on'
          )
        )
      )
    )
  RETURNING x.id, x.superadmin_id, a.nome, a.deve_trocar_senha, x.expira_em
$$;
COMMENT ON FUNCTION plataforma.sessao_superadmin_valida(uuid, text, boolean) IS
  'Interna (0033; 60 min na 0094; segundo fator na 0126): regra única de sessão de superadmin válida. Sem p_permitir_troca, exige NOT deve_trocar_senha e segundo_fator_em preenchido quando o superadmin tem TOTP ativo ou macuxierp.totp_obrigatorio = on. ADR 0012 §7-A. T-0090.';

-- Interna para a classe de sessão "fator" (senha conferida, sem troca de senha pendente, segundo fator ainda pendente ou já feito).
CREATE OR REPLACE FUNCTION plataforma.exigir_sessao_fator()
  RETURNS TABLE (sessao_id uuid, superadmin_id uuid)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_txt text := nullif(btrim(current_setting('macuxierp.sessao_superadmin', true)), '');
  v_reg record;
BEGIN
  IF v_txt IS NULL OR v_txt !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'sessão de superadmin inválida' USING ERRCODE = 'MXS01';
  END IF;
  SELECT v.sessao_id, v.superadmin_id, v.deve_trocar_senha INTO v_reg
  FROM plataforma.sessao_superadmin_valida(v_txt::uuid, NULL, true) v;
  IF NOT FOUND OR v_reg.deve_trocar_senha THEN
    RAISE EXCEPTION 'sessão de superadmin inválida' USING ERRCODE = 'MXS01';
  END IF;
  RETURN QUERY SELECT v_reg.sessao_id, v_reg.superadmin_id;
END $$;
COMMENT ON FUNCTION plataforma.exigir_sessao_fator() IS
  'Interna (0126, ADR 0012 §7-A): valida a sessão da classe "fator" (válida, superadmin ativo, sem troca de senha pendente, aceita segundo_fator_em nulo); senão MXS01. T-0090.';

-- ---------------------------------------------------------------------------------------------------------------
-- 4. superadmin_sessao_por_token passa a devolver segundo_fator_pendente e totp_ativo.
-- ---------------------------------------------------------------------------------------------------------------
DROP FUNCTION IF EXISTS plataforma.superadmin_sessao_por_token(plataforma.sha256_hex);
CREATE FUNCTION plataforma.superadmin_sessao_por_token(p_token_hash plataforma.sha256_hex)
  RETURNS TABLE (
    sessao_id uuid,
    superadmin_id uuid,
    nome text,
    deve_trocar_senha boolean,
    expira_em timestamptz,
    perfil text,
    permissoes jsonb,
    segundo_fator_pendente boolean,
    totp_ativo boolean
  )
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT
    v.sessao_id,
    v.superadmin_id,
    v.nome,
    v.deve_trocar_senha,
    v.expira_em,
    s.perfil,
    plataforma.matriz_do_perfil(s.perfil),
    (
      x.segundo_fator_em IS NULL
      AND (
        s.totp_ativado_em IS NOT NULL
        OR coalesce(nullif(current_setting('macuxierp.totp_obrigatorio', true), ''), 'off') = 'on'
      )
    ) AS segundo_fator_pendente,
    (s.totp_ativado_em IS NOT NULL) AS totp_ativo
  FROM plataforma.sessao_superadmin_valida(NULL, p_token_hash, true) v
  JOIN plataforma.sessao_superadmin x ON x.id = v.sessao_id
  JOIN plataforma.superadmin s ON s.id = v.superadmin_id
$$;
COMMENT ON FUNCTION plataforma.superadmin_sessao_por_token(plataforma.sha256_hex) IS
  'Portal /config (0033; perfil 0093; permissoes 0110; segundo_fator_pendente e totp_ativo na 0126): sessão válida do hash do token (aceita troca e segundo fator pendentes), com ultimo_uso_em atualizado, perfil, matriz vigente e estado do TOTP. Só macuxierp_config. T-0090.';

-- Senha temporária (0051) passa a zerar também totp_falhas, sem nunca dispensar o segundo fator (ADR 0012 §7-A §4).
CREATE OR REPLACE FUNCTION plataforma.superadmin_consumir_temporaria(p_id uuid) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid;
BEGIN
  UPDATE plataforma.superadmin
  SET senha_temporaria_hash = NULL,
      senha_temporaria_expira_em = NULL,
      deve_trocar_senha = true,
      falhas_login = 0,
      totp_falhas = 0,
      bloqueado_ate = NULL
  WHERE id = p_id AND senha_temporaria_hash IS NOT NULL AND senha_temporaria_expira_em > now()
    AND ativo AND deleted_at IS NULL
  RETURNING id INTO v_sa;
  IF v_sa IS NULL THEN
    RETURN false;
  END IF;
  PERFORM plataforma.auditar_superadmin(plataforma.tenant_referencia(), v_sa,
    'plataforma.superadmin.senha_temporaria_usada', 'superadmin', v_sa, NULL, NULL, NULL);
  RETURN true;
END $$;
COMMENT ON FUNCTION plataforma.superadmin_consumir_temporaria(uuid) IS
  'Portal /config (0048; 0051 destrava; 0126 zera totp_falhas): consome a senha temporária (uso único), zera falhas_login, totp_falhas e bloqueado_ate, liga deve_trocar_senha e audita. Nunca dispensa o TOTP. Só macuxierp_config. T-0076, T-0090.';

-- ---------------------------------------------------------------------------------------------------------------
-- 5. Seis funções novas da lista fechada de TOTP (ADR 0012 §7-A §2).
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION plataforma.superadmin_totp_para_conferir()
  RETURNS TABLE (
    totp_segredo_cifrado bytea,
    totp_ultimo_passo bigint,
    totp_ativado_em timestamptz,
    recuperacao_hashes text[]
  )
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_f record;
BEGIN
  SELECT * INTO v_f FROM plataforma.exigir_sessao_fator();
  RETURN QUERY
  SELECT s.totp_segredo_cifrado, s.totp_ultimo_passo, s.totp_ativado_em, s.recuperacao_hashes
  FROM plataforma.superadmin s
  WHERE s.id = v_f.superadmin_id AND s.ativo AND s.deleted_at IS NULL;
END $$;
COMMENT ON FUNCTION plataforma.superadmin_totp_para_conferir() IS
  'Portal /config (0126, ADR 0012 §7-A): devolve o segredo TOTP cifrado, o último passo, totp_ativado_em e os hashes de recuperação do superadmin da sessão "fator" corrente. Só macuxierp_config. T-0090.';

CREATE OR REPLACE FUNCTION plataforma.superadmin_totp_confirmar(p_passo bigint) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_f record;
  s plataforma.superadmin;
  v_restantes integer;
BEGIN
  IF p_passo IS NULL OR p_passo < 0 THEN
    RAISE EXCEPTION 'passo TOTP inválido' USING ERRCODE = '22023', HINT = 'PASSO_INVALIDO';
  END IF;
  SELECT * INTO v_f FROM plataforma.exigir_sessao_fator();
  SELECT * INTO s FROM plataforma.superadmin x WHERE x.id = v_f.superadmin_id FOR UPDATE;
  IF NOT FOUND OR s.totp_ativado_em IS NULL THEN
    RAISE EXCEPTION 'TOTP não está ativo' USING ERRCODE = '22023', HINT = 'TOTP_NAO_ATIVO';
  END IF;
  IF s.totp_ultimo_passo IS NOT NULL AND p_passo <= s.totp_ultimo_passo THEN
    RAISE EXCEPTION 'código TOTP já utilizado' USING ERRCODE = '22023', HINT = 'CODIGO_REUSADO';
  END IF;

  UPDATE plataforma.superadmin
  SET totp_falhas = 0, totp_ultimo_passo = p_passo
  WHERE id = s.id;

  UPDATE plataforma.sessao_superadmin
  SET segundo_fator_em = now()
  WHERE id = v_f.sessao_id;

  v_restantes := coalesce(array_length(s.recuperacao_hashes, 1), 0);
  PERFORM plataforma.auditar_superadmin(
    plataforma.tenant_referencia(), s.id, 'plataforma.superadmin.segundo_fator', 'superadmin', s.id, NULL,
    jsonb_build_object('meio', 'totp', 'recuperacao_restantes', v_restantes),
    NULL
  );
END $$;
COMMENT ON FUNCTION plataforma.superadmin_totp_confirmar(bigint) IS
  'Portal /config (0126, ADR 0012 §7-A): confirma o código TOTP na sessão "fator", grava segundo_fator_em, zera totp_falhas, avança totp_ultimo_passo (recusa <= último com 22023 CODIGO_REUSADO) e audita sem código nem segredo. Só macuxierp_config. T-0090.';

CREATE OR REPLACE FUNCTION plataforma.superadmin_totp_registrar_falha()
  RETURNS TABLE (falhas integer, bloqueada boolean)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_f record;
  v_falhas integer;
  v_bloq boolean := false;
BEGIN
  SELECT * INTO v_f FROM plataforma.exigir_sessao_fator();
  UPDATE plataforma.superadmin
  SET totp_falhas = totp_falhas + 1
  WHERE id = v_f.superadmin_id
  RETURNING totp_falhas INTO v_falhas;

  IF v_falhas >= 5 THEN
    v_bloq := true;
    -- Emenda de 26/11 (BLOQUEIO_SEM_PRAZO) + revogação da sessão "fator".
    UPDATE plataforma.superadmin
    SET bloqueado_ate = '9999-12-31T23:59:59Z'::timestamptz
    WHERE id = v_f.superadmin_id;
    UPDATE plataforma.sessao_superadmin
    SET revogada_em = now()
    WHERE id = v_f.sessao_id AND revogada_em IS NULL;
  END IF;

  PERFORM plataforma.auditar_superadmin(
    plataforma.tenant_referencia(), v_f.superadmin_id, 'plataforma.superadmin.segundo_fator_falha', 'superadmin',
    v_f.superadmin_id, NULL, jsonb_build_object('falhas', v_falhas, 'bloqueada', v_bloq), NULL
  );

  RETURN QUERY SELECT v_falhas, v_bloq;
END $$;
COMMENT ON FUNCTION plataforma.superadmin_totp_registrar_falha() IS
  'Portal /config (0126, ADR 0012 §7-A §4): incrementa totp_falhas; na 5ª falha seguida bloqueia a conta sem prazo e revoga a sessão "fator". Audita sem código. Só macuxierp_config. T-0090.';

CREATE OR REPLACE FUNCTION plataforma.superadmin_recuperacao_usar(p_indice integer) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_f record;
  s plataforma.superadmin;
  v_len integer;
  v_novos text[] := '{}';
  v_i integer;
BEGIN
  SELECT * INTO v_f FROM plataforma.exigir_sessao_fator();
  SELECT * INTO s FROM plataforma.superadmin x WHERE x.id = v_f.superadmin_id FOR UPDATE;
  v_len := coalesce(array_length(s.recuperacao_hashes, 1), 0);
  IF p_indice IS NULL OR p_indice < 1 OR p_indice > v_len THEN
    RAISE EXCEPTION 'índice de código de recuperação inválido' USING ERRCODE = '22023', HINT = 'INDICE_INVALIDO';
  END IF;

  FOR v_i IN 1 .. v_len LOOP
    IF v_i <> p_indice THEN
      v_novos := array_append(v_novos, s.recuperacao_hashes[v_i]);
    END IF;
  END LOOP;

  UPDATE plataforma.superadmin
  SET recuperacao_hashes = v_novos, totp_falhas = 0
  WHERE id = s.id;

  UPDATE plataforma.sessao_superadmin
  SET segundo_fator_em = now()
  WHERE id = v_f.sessao_id;

  PERFORM plataforma.auditar_superadmin(
    plataforma.tenant_referencia(), s.id, 'plataforma.superadmin.segundo_fator', 'superadmin', s.id, NULL,
    jsonb_build_object('meio', 'recuperacao', 'recuperacao_restantes', coalesce(array_length(v_novos, 1), 0)),
    NULL
  );

  RETURN coalesce(array_length(v_novos, 1), 0);
END $$;
COMMENT ON FUNCTION plataforma.superadmin_recuperacao_usar(integer) IS
  'Portal /config (0126, ADR 0012 §7-A): remove o hash de índice 1-based usado do array recuperacao_hashes, grava segundo_fator_em, zera totp_falhas, audita sem o código nem o hash e devolve quantos restam. Só macuxierp_config. T-0090.';

CREATE OR REPLACE FUNCTION plataforma.superadmin_totp_cadastrar(p_segredo_cifrado bytea) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_f record;
  s plataforma.superadmin;
BEGIN
  IF p_segredo_cifrado IS NULL OR octet_length(p_segredo_cifrado) < 28 THEN
    RAISE EXCEPTION 'segredo TOTP cifrado inválido' USING ERRCODE = '22023', HINT = 'SEGREDO_INVALIDO';
  END IF;
  SELECT * INTO v_f FROM plataforma.exigir_sessao_fator();
  SELECT * INTO s FROM plataforma.superadmin x WHERE x.id = v_f.superadmin_id FOR UPDATE;
  IF NOT FOUND OR s.totp_ativado_em IS NOT NULL THEN
    RAISE EXCEPTION 'TOTP já está ativo' USING ERRCODE = '22023', HINT = 'TOTP_JA_ATIVO';
  END IF;

  UPDATE plataforma.superadmin
  SET totp_segredo_cifrado = p_segredo_cifrado
  WHERE id = s.id;
END $$;
COMMENT ON FUNCTION plataforma.superadmin_totp_cadastrar(bytea) IS
  'Portal /config (0126, ADR 0012 §7-A): grava o segredo TOTP cifrado pendente (substitui pendente anterior); recusa se o TOTP já estiver ativo (22023 TOTP_JA_ATIVO). Só macuxierp_config. T-0090.';

CREATE OR REPLACE FUNCTION plataforma.superadmin_totp_ativar(p_passo bigint, p_recuperacao_hashes text[]) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_f record;
  s plataforma.superadmin;
  v_h text;
BEGIN
  IF p_passo IS NULL OR p_passo < 0 THEN
    RAISE EXCEPTION 'passo TOTP inválido' USING ERRCODE = '22023', HINT = 'PASSO_INVALIDO';
  END IF;
  IF p_recuperacao_hashes IS NULL OR array_length(p_recuperacao_hashes, 1) <> 10 THEN
    RAISE EXCEPTION 'são exigidos exatamente 10 hashes de recuperação' USING ERRCODE = '22023', HINT = 'HASHES_INVALIDOS';
  END IF;
  FOREACH v_h IN ARRAY p_recuperacao_hashes LOOP
    IF v_h IS NULL OR v_h NOT LIKE '$argon2id$%' THEN
      RAISE EXCEPTION 'hash de recuperação fora do formato argon2id' USING ERRCODE = '22023', HINT = 'HASHES_INVALIDOS';
    END IF;
  END LOOP;

  SELECT * INTO v_f FROM plataforma.exigir_sessao_fator();
  SELECT * INTO s FROM plataforma.superadmin x WHERE x.id = v_f.superadmin_id FOR UPDATE;
  IF NOT FOUND OR s.totp_ativado_em IS NOT NULL THEN
    RAISE EXCEPTION 'TOTP já está ativo' USING ERRCODE = '22023', HINT = 'TOTP_JA_ATIVO';
  END IF;
  IF s.totp_segredo_cifrado IS NULL THEN
    RAISE EXCEPTION 'cadastre o segredo TOTP antes de ativar' USING ERRCODE = '22023', HINT = 'SEGREDO_PENDENTE_AUSENTE';
  END IF;

  UPDATE plataforma.superadmin
  SET totp_ativado_em = now(),
      totp_ultimo_passo = p_passo,
      totp_falhas = 0,
      recuperacao_hashes = p_recuperacao_hashes
  WHERE id = s.id;

  UPDATE plataforma.sessao_superadmin
  SET segundo_fator_em = now()
  WHERE id = v_f.sessao_id;

  PERFORM plataforma.auditar_superadmin(
    plataforma.tenant_referencia(), s.id, 'plataforma.superadmin.totp_ativar', 'superadmin', s.id, NULL,
    jsonb_build_object('recuperacao_total', 10),
    NULL
  );
END $$;
COMMENT ON FUNCTION plataforma.superadmin_totp_ativar(bigint, text[]) IS
  'Portal /config (0126, ADR 0012 §7-A): confirma o segredo pendente, grava totp_ativado_em, totp_ultimo_passo, os 10 hashes argon2id e segundo_fator_em na sessão, e audita plataforma.superadmin.totp_ativar sem segredo nem hashes. Só macuxierp_config. T-0090.';

-- ---------------------------------------------------------------------------------------------------------------
-- 6. Privilégios mínimos: nada para PUBLIC; internas sem EXECUTE; funções TOTP só macuxierp_config.
-- ---------------------------------------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION
  plataforma.sessao_superadmin_valida(uuid, text, boolean),
  plataforma.exigir_sessao_fator(),
  plataforma.superadmin_sessao_por_token(plataforma.sha256_hex),
  plataforma.superadmin_consumir_temporaria(uuid),
  plataforma.superadmin_totp_para_conferir(),
  plataforma.superadmin_totp_confirmar(bigint),
  plataforma.superadmin_totp_registrar_falha(),
  plataforma.superadmin_recuperacao_usar(integer),
  plataforma.superadmin_totp_cadastrar(bytea),
  plataforma.superadmin_totp_ativar(bigint, text[])
  FROM PUBLIC;

GRANT EXECUTE ON FUNCTION
  plataforma.superadmin_sessao_por_token(plataforma.sha256_hex),
  plataforma.superadmin_consumir_temporaria(uuid),
  plataforma.superadmin_totp_para_conferir(),
  plataforma.superadmin_totp_confirmar(bigint),
  plataforma.superadmin_totp_registrar_falha(),
  plataforma.superadmin_recuperacao_usar(integer),
  plataforma.superadmin_totp_cadastrar(bytea),
  plataforma.superadmin_totp_ativar(bigint, text[])
  TO macuxierp_config;
