-- 0123 — Portal /config da API REST Central (/v1/...) e evolução aditiva de cadastros.entrada_lote
-- para carga completa + trava 30% (T-0168 Fase 2A, ADR 0027 §5.1, §6, §7, §9.1–§9.2; RF-INF-06..11,
-- RN-INF-15..25, RN-CORE-42).
--
-- 100% aditiva e reexecutável:
--   - CREATE OR REPLACE FUNCTION (SECURITY DEFINER, SET search_path = pg_catalog, pg_temp);
--   - ALTER TABLE ... ADD COLUMN IF NOT EXISTS + atualização idempotente de constraints e índices;
--   - atualização de plataforma.permissao_da_funcao() preservando todas as entradas anteriores;
--   - REVOKE ALL FROM PUBLIC e GRANT EXECUTE exclusivo a macuxierp_config;
--   - COMMENT ON em todas as colunas, funções e constraints novas.
--
-- Nenhum papel de aplicação ganha acesso direto a chave_hmac, chave_cifrada, segredo_cifrado ou
-- segredo_anterior_cifrado; macuxierp_config permanece sem GRANT direto em tabelas (ADR 0012).
--
-- SQLSTATEs (a API traduz):
--   MXS01  sessão de superadmin inválida ou expirada                                → 401
--   MXS13  perfil de plataforma sem permissão na matriz (integracao × ver/editar/inativar) → 403
--   P0002  empresa, credencial, webhook, entrega ou lote não encontrado no tenant   → 404
--   MXC04  empresa fora de ativo (DETAIL: empresa_inativa)                          → 409
--   23505  conector_ativo_existente | nome_em_uso                                   → 409
--   23514  conector_id_invalido | nome_invalido | hmac_invalido | prefixo_invalido
--          | cifrado_invalido | versao_chave_invalida | escopos_invalidos
--          | conector_em_uso | url_invalida | eventos_invalidos
--          | segredo_cifrado_invalido | entrega_fora_de_dlq
--          | lote_nao_aguardando_confirmacao | confirmacao_expirada                 → 400 / 412

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Helpers internos do /config para API REST (sem EXECUTE para ninguém)
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION plataforma.config_api_empresa_ativa(p_tenant_id uuid) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_t plataforma.tenant;
BEGIN
  v_t := plataforma.empresa_alvo_leitura(p_tenant_id);
  IF v_t.situacao <> 'ativo' THEN
    RAISE EXCEPTION 'empresa fora de ativo' USING ERRCODE = 'MXC04', DETAIL = 'empresa_inativa';
  END IF;
  RETURN v_t.id;
END $$;

COMMENT ON FUNCTION plataforma.config_api_empresa_ativa(uuid) IS
  'Interna (0123, T-0168): trava empresa visível com FOR KEY SHARE (senão P0002) e exige situacao = ativo (senão MXC04 empresa_inativa).';

CREATE OR REPLACE FUNCTION plataforma.config_api_credencial_json(c plataforma.api_credencial) RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT jsonb_build_object(
    'id', c.id,
    'tenant_id', c.tenant_id,
    'conector_id', c.conector_id,
    'nome', c.nome,
    'chave_prefixo', c.chave_prefixo,
    'escopos', to_jsonb(c.escopos),
    'ativo', c.ativo,
    'pode_copiar', (
      c.ativo = true
      AND c.substituida_em IS NULL
      AND c.revogada_em IS NULL
      AND c.deleted_at IS NULL
      AND c.chave_cifrada IS NOT NULL
    ),
    'substituida_em', plataforma.instante_iso(c.substituida_em),
    'revogada_em', plataforma.instante_iso(c.revogada_em),
    'ultimo_uso_em', plataforma.instante_iso(c.ultimo_uso_em),
    'criada_em', plataforma.instante_iso(c.created_at),
    'atualizada_em', plataforma.instante_iso(c.updated_at)
  )
$$;

COMMENT ON FUNCTION plataforma.config_api_credencial_json(plataforma.api_credencial) IS
  'Interna (0123, T-0168): serializa resumo seguro de plataforma.api_credencial sem chave_hmac nem chave_cifrada, com flag booleana pode_copiar (RN-CORE-42).';

CREATE OR REPLACE FUNCTION plataforma.config_api_webhook_json(w plataforma.api_webhook) RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT jsonb_build_object(
    'id', w.id,
    'tenant_id', w.tenant_id,
    'credencial_id', w.credencial_id,
    'url', w.url,
    'eventos', to_jsonb(w.eventos),
    'ativo', w.ativo,
    'chave_mestra_versao', w.chave_mestra_versao,
    'rotacao_ativa', (w.segredo_anterior_cifrado IS NOT NULL AND w.rotacao_ate > now()),
    'rotacao_ate', plataforma.instante_iso(w.rotacao_ate),
    'falhas_consecutivas', w.falhas_consecutivas,
    'pausado_em', plataforma.instante_iso(w.pausado_em),
    'ultimo_envio_em', plataforma.instante_iso(w.ultimo_envio_em),
    'ultimo_http', w.ultimo_http,
    'ultima_latencia_ms', w.ultima_latencia_ms,
    'criado_em', plataforma.instante_iso(w.created_at),
    'atualizado_em', plataforma.instante_iso(w.updated_at)
  )
$$;

COMMENT ON FUNCTION plataforma.config_api_webhook_json(plataforma.api_webhook) IS
  'Interna (0123, T-0168): serializa metadados seguros de plataforma.api_webhook sem segredo_cifrado nem segredo_anterior_cifrado.';

CREATE OR REPLACE FUNCTION plataforma.config_api_webhook_entrega_json(e plataforma.api_webhook_entrega) RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT jsonb_build_object(
    'id', e.id,
    'tenant_id', e.tenant_id,
    'webhook_id', e.webhook_id,
    'evento_id', e.evento_id,
    'evento_nome', e.evento_nome,
    'estado', e.estado,
    'tentativas', e.tentativas,
    'proxima_tentativa_em', plataforma.instante_iso(e.proxima_tentativa_em),
    'ultimo_http', e.ultimo_http,
    'ultimo_erro_codigo', e.ultimo_erro_codigo,
    'entregue_em', plataforma.instante_iso(e.entregue_em),
    'criado_em', plataforma.instante_iso(e.created_at),
    'atualizado_em', plataforma.instante_iso(e.updated_at)
  )
$$;

COMMENT ON FUNCTION plataforma.config_api_webhook_entrega_json(plataforma.api_webhook_entrega) IS
  'Interna (0123, T-0168): serializa metadados de entrega/DLQ de plataforma.api_webhook_entrega sem payload (LGPD).';

CREATE OR REPLACE FUNCTION plataforma.config_api_validar_chave(
  p_chave_hmac bytea,
  p_chave_prefixo text,
  p_chave_cifrada bytea,
  p_chave_mestra_versao integer
) RETURNS integer
  LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_versao integer;
BEGIN
  IF p_chave_hmac IS NULL OR length(p_chave_hmac) <> 32 THEN
    RAISE EXCEPTION 'HMAC da chave fora do formato (32 bytes)' USING ERRCODE = 'check_violation',
      DETAIL = 'hmac_invalido';
  END IF;
  IF p_chave_prefixo IS NULL OR p_chave_prefixo !~ '^[A-Za-z0-9_-]{8}$' THEN
    RAISE EXCEPTION 'prefixo da chave fora do formato' USING ERRCODE = 'check_violation', DETAIL = 'prefixo_invalido';
  END IF;
  IF p_chave_cifrada IS NOT NULL AND length(p_chave_cifrada) <= 28 THEN
    RAISE EXCEPTION 'cifrado da chave fora do formato (mais de 28 bytes)' USING ERRCODE = 'check_violation',
      DETAIL = 'cifrado_invalido';
  END IF;
  IF p_chave_cifrada IS NULL THEN
    RETURN NULL;
  END IF;
  v_versao := coalesce(p_chave_mestra_versao, 1);
  IF v_versao < 1 THEN
    RAISE EXCEPTION 'versão da chave mestra inválida' USING ERRCODE = 'check_violation',
      DETAIL = 'versao_chave_invalida';
  END IF;
  RETURN v_versao;
END $$;

COMMENT ON FUNCTION plataforma.config_api_validar_chave(bytea, text, bytea, integer) IS
  'Interna (0123, T-0168): valida HMAC (32 bytes), prefixo (8), chave_cifrada opcional (> 28 bytes) e devolve chave_mestra_versao normalizada (NULL sem cifrado; >= 1 com cifrado).';

CREATE OR REPLACE FUNCTION plataforma.config_api_validar_segredo_webhook(
  p_segredo_cifrado bytea,
  p_chave_mestra_versao integer
) RETURNS integer
  LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_versao integer := coalesce(p_chave_mestra_versao, 1);
BEGIN
  IF p_segredo_cifrado IS NULL OR length(p_segredo_cifrado) <= 28 THEN
    RAISE EXCEPTION 'segredo cifrado do webhook inválido'
      USING ERRCODE = 'check_violation', DETAIL = 'segredo_cifrado_invalido';
  END IF;
  IF v_versao < 1 THEN
    RAISE EXCEPTION 'versão da chave mestra inválida'
      USING ERRCODE = 'check_violation', DETAIL = 'versao_chave_invalida';
  END IF;
  RETURN v_versao;
END $$;

COMMENT ON FUNCTION plataforma.config_api_validar_segredo_webhook(bytea, integer) IS
  'Interna (0123, T-0168): valida segredo_cifrado obrigatório (> 28 bytes) e chave_mestra_versao (>= 1) para webhooks, devolvendo a versão normalizada.';

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Funções SECURITY DEFINER do /config — Credenciais da API REST (ADR 0027 §9.2)
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION plataforma.config_api_credencial_listar(p_tenant_id uuid) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  v_t uuid := (plataforma.empresa_alvo_leitura(p_tenant_id)).id;
BEGIN
  RETURN jsonb_build_object(
    'itens', coalesce((
      SELECT jsonb_agg(
               plataforma.config_api_credencial_json(c)
               ORDER BY c.ativo DESC, c.created_at DESC, c.conector_id ASC, c.id DESC
             )
        FROM (
          SELECT DISTINCT ON (y.conector_id) y.*
            FROM plataforma.api_credencial y
           WHERE y.tenant_id = v_t
             AND y.deleted_at IS NULL
           ORDER BY y.conector_id, y.ativo DESC, y.created_at DESC, y.id DESC
        ) c
    ), '[]'::jsonb)
  );
END $$;

COMMENT ON FUNCTION plataforma.config_api_credencial_listar(uuid) IS
  'Portal /config (0123, T-0168, ADR 0027 §9.2): lista a linha atual (ativa ou última revogada) de cada conector_id da empresa visível em plataforma.api_credencial, sem chave_hmac nem chave_cifrada, com pode_copiar (chave_cifrada IS NOT NULL). Sem auditoria. Permissão integracao × ver. EXECUTE exclusivo macuxierp_config.';

CREATE OR REPLACE FUNCTION plataforma.config_api_credencial_criar(
  p_tenant_id uuid,
  p_conector_id text,
  p_nome text,
  p_chave_hmac bytea,
  p_chave_prefixo text,
  p_chave_cifrada bytea,
  p_chave_mestra_versao integer,
  p_escopos text[],
  p_request_id text DEFAULT NULL
) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  v_t uuid := plataforma.config_api_empresa_ativa(p_tenant_id);
  v_nome text := plataforma.portal_nome_integracao(p_nome);
  v_versao integer;
  v_req text := coalesce(nullif(btrim(p_request_id), ''), 'config-api');
  v_nova plataforma.api_credencial;
BEGIN
  IF p_conector_id IS NULL OR p_conector_id !~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$' THEN
    RAISE EXCEPTION 'conector_id fora do formato' USING ERRCODE = 'check_violation', DETAIL = 'conector_id_invalido';
  END IF;
  v_versao := plataforma.config_api_validar_chave(p_chave_hmac, p_chave_prefixo, p_chave_cifrada, p_chave_mestra_versao);
  IF NOT plataforma.api_escopos_validos(p_escopos) THEN
    RAISE EXCEPTION 'escopos da credencial inválidos' USING ERRCODE = 'check_violation', DETAIL = 'escopos_invalidos';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('plataforma.api_credencial/' || p_conector_id, 0));

  IF EXISTS (
    SELECT 1 FROM plataforma.api_credencial c
     WHERE c.tenant_id = v_t AND c.conector_id = p_conector_id
       AND c.ativo = true AND c.substituida_em IS NULL AND c.revogada_em IS NULL AND c.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'já existe credencial ativa para este conector_id'
      USING ERRCODE = 'unique_violation', DETAIL = 'conector_ativo_existente';
  END IF;

  IF EXISTS (
    SELECT 1 FROM plataforma.api_credencial c
     WHERE c.tenant_id = v_t AND lower(btrim(c.nome)) = lower(v_nome)
       AND c.ativo = true AND c.substituida_em IS NULL AND c.revogada_em IS NULL AND c.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'já existe credencial ativa com este nome na empresa'
      USING ERRCODE = 'unique_violation', DETAIL = 'nome_em_uso';
  END IF;

  INSERT INTO plataforma.api_credencial (
    tenant_id, conector_id, nome, chave_hmac, chave_prefixo, chave_cifrada, chave_mestra_versao, escopos
  ) VALUES (
    v_t, p_conector_id, v_nome, p_chave_hmac, p_chave_prefixo, p_chave_cifrada, v_versao, p_escopos
  )
  RETURNING * INTO v_nova;

  PERFORM plataforma.auditar_superadmin(
    v_t, v_sa, 'plataforma.api.credencial.criar', 'api_credencial', v_nova.id,
    NULL,
    jsonb_build_object('conector_id', v_nova.conector_id, 'nome', v_nova.nome, 'escopos', to_jsonb(v_nova.escopos)),
    v_req
  );

  RETURN plataforma.config_api_credencial_json(v_nova);
END $$;

COMMENT ON FUNCTION plataforma.config_api_credencial_criar(uuid, text, text, bytea, text, bytea, integer, text[], text) IS
  'Portal /config (0123, T-0168, ADR 0027 §9.2): cria credencial da API REST validando nome único ativo na empresa, conector_id globalmente preso ao tenant, 51 escopos válidos, HMAC (32 bytes), prefixo (8) e chave_cifrada opcional (> 28 bytes). Audita sem segredos nem prefixo e devolve o resumo seguro. Permissão integracao × editar. EXECUTE exclusivo macuxierp_config.';

CREATE OR REPLACE FUNCTION plataforma.config_api_credencial_editar(
  p_tenant_id uuid,
  p_credencial_id uuid,
  p_nome text DEFAULT NULL,
  p_escopos text[] DEFAULT NULL,
  p_request_id text DEFAULT NULL
) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  v_t uuid := plataforma.config_api_empresa_ativa(p_tenant_id);
  v_req text := coalesce(nullif(btrim(p_request_id), ''), 'config-api');
  v_c plataforma.api_credencial;
  v_nome text;
  v_escopos text[];
  v_antes jsonb;
BEGIN
  IF p_nome IS NOT NULL THEN
    v_nome := plataforma.portal_nome_integracao(p_nome);
  END IF;
  IF p_escopos IS NOT NULL AND NOT plataforma.api_escopos_validos(p_escopos) THEN
    RAISE EXCEPTION 'escopos da credencial inválidos' USING ERRCODE = 'check_violation', DETAIL = 'escopos_invalidos';
  END IF;

  SELECT * INTO v_c
    FROM plataforma.api_credencial c
   WHERE c.tenant_id = v_t
     AND c.id = p_credencial_id
     AND c.ativo = true
     AND c.substituida_em IS NULL
     AND c.revogada_em IS NULL
     AND c.deleted_at IS NULL
   FOR UPDATE;

  IF v_c.id IS NULL THEN
    RAISE EXCEPTION 'credencial não encontrada' USING ERRCODE = 'no_data_found';
  END IF;

  v_nome := coalesce(v_nome, v_c.nome);
  v_escopos := coalesce(p_escopos, v_c.escopos);

  IF lower(btrim(v_nome)) <> lower(btrim(v_c.nome)) AND EXISTS (
    SELECT 1 FROM plataforma.api_credencial x
     WHERE x.tenant_id = v_t AND x.id <> v_c.id AND lower(btrim(x.nome)) = lower(btrim(v_nome))
       AND x.ativo = true AND x.substituida_em IS NULL AND x.revogada_em IS NULL AND x.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'já existe credencial ativa com este nome na empresa'
      USING ERRCODE = 'unique_violation', DETAIL = 'nome_em_uso';
  END IF;

  IF v_nome IS DISTINCT FROM v_c.nome OR v_escopos IS DISTINCT FROM v_c.escopos THEN
    v_antes := jsonb_build_object('conector_id', v_c.conector_id, 'nome', v_c.nome, 'escopos', to_jsonb(v_c.escopos));
    UPDATE plataforma.api_credencial
       SET nome = v_nome,
           escopos = v_escopos
     WHERE tenant_id = v_t AND id = v_c.id
    RETURNING * INTO v_c;

    PERFORM plataforma.auditar_superadmin(
      v_t, v_sa, 'plataforma.api.credencial.editar', 'api_credencial', v_c.id,
      v_antes,
      jsonb_build_object('conector_id', v_c.conector_id, 'nome', v_c.nome, 'escopos', to_jsonb(v_c.escopos)),
      v_req
    );
  END IF;

  RETURN plataforma.config_api_credencial_json(v_c);
END $$;

COMMENT ON FUNCTION plataforma.config_api_credencial_editar(uuid, uuid, text, text[], text) IS
  'Portal /config (0123, T-0168, ADR 0027 §9.2): atualiza nome e/ou escopos de credencial ativa do tenant (valida nome único ativo e 51 escopos válidos; sem alteração = não audita). Permissão integracao × editar. EXECUTE exclusivo macuxierp_config.';

CREATE OR REPLACE FUNCTION plataforma.config_api_credencial_rotacionar(
  p_tenant_id uuid,
  p_credencial_id uuid,
  p_chave_hmac bytea,
  p_chave_prefixo text,
  p_chave_cifrada bytea,
  p_chave_mestra_versao integer,
  p_request_id text DEFAULT NULL
) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  v_t uuid := plataforma.config_api_empresa_ativa(p_tenant_id);
  v_req text := coalesce(nullif(btrim(p_request_id), ''), 'config-api');
  v_em timestamptz(3) := now();
  v_versao integer;
  v_ant plataforma.api_credencial;
  v_nova plataforma.api_credencial;
BEGIN
  v_versao := plataforma.config_api_validar_chave(p_chave_hmac, p_chave_prefixo, p_chave_cifrada, p_chave_mestra_versao);

  SELECT * INTO v_ant
    FROM plataforma.api_credencial c
   WHERE c.tenant_id = v_t
     AND c.id = p_credencial_id
     AND c.ativo = true
     AND c.substituida_em IS NULL
     AND c.revogada_em IS NULL
     AND c.deleted_at IS NULL
   FOR UPDATE;

  IF v_ant.id IS NULL THEN
    RAISE EXCEPTION 'credencial não encontrada' USING ERRCODE = 'no_data_found';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('plataforma.api_credencial/' || v_ant.conector_id, 0));

  UPDATE plataforma.api_credencial
     SET ativo = false,
         substituida_em = v_em,
         chave_cifrada = NULL,
         chave_mestra_versao = NULL
   WHERE tenant_id = v_t AND id = v_ant.id;

  INSERT INTO plataforma.api_credencial (
    tenant_id, conector_id, nome, chave_hmac, chave_prefixo, chave_cifrada, chave_mestra_versao, escopos
  ) VALUES (
    v_t, v_ant.conector_id, v_ant.nome, p_chave_hmac, p_chave_prefixo, p_chave_cifrada, v_versao, v_ant.escopos
  )
  RETURNING * INTO v_nova;

  -- Preserva continuidade dos webhooks vinculados à integração rotacionada
  UPDATE plataforma.api_webhook
     SET credencial_id = v_nova.id
   WHERE tenant_id = v_t
     AND credencial_id = v_ant.id
     AND deleted_at IS NULL;

  PERFORM plataforma.auditar_superadmin(
    v_t, v_sa, 'plataforma.api.credencial.rotacionar', 'api_credencial', v_nova.id,
    jsonb_build_object('credencial_anterior_id', v_ant.id, 'conector_id', v_ant.conector_id),
    jsonb_build_object('conector_id', v_nova.conector_id, 'nome', v_nova.nome),
    v_req
  );

  RETURN plataforma.config_api_credencial_json(v_nova);
END $$;

COMMENT ON FUNCTION plataforma.config_api_credencial_rotacionar(uuid, uuid, bytea, text, bytea, integer, text) IS
  'Portal /config (0123, T-0168, ADR 0027 §9.2, RN-CORE-42): substitui credencial ativa na mesma transação (ativo = false, substituida_em = now(), chave_cifrada = NULL, chave_mestra_versao = NULL), insere nova preservando conector_id, nome e escopos, e religa webhooks não excluídos da anterior à nova. Audita sem segredos. Permissão integracao × editar. EXECUTE exclusivo macuxierp_config.';

CREATE OR REPLACE FUNCTION plataforma.config_api_credencial_revogar(
  p_tenant_id uuid,
  p_credencial_id uuid,
  p_request_id text DEFAULT NULL
) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  v_t uuid := (plataforma.empresa_alvo_leitura(p_tenant_id)).id;
  v_req text := coalesce(nullif(btrim(p_request_id), ''), 'config-api');
  v_em timestamptz(3) := now();
  v_c plataforma.api_credencial;
BEGIN
  SELECT * INTO v_c
    FROM plataforma.api_credencial c
   WHERE c.tenant_id = v_t
     AND c.id = p_credencial_id
     AND c.ativo = true
     AND c.substituida_em IS NULL
     AND c.revogada_em IS NULL
     AND c.deleted_at IS NULL
   FOR UPDATE;

  IF v_c.id IS NULL THEN
    RAISE EXCEPTION 'credencial não encontrada' USING ERRCODE = 'no_data_found';
  END IF;

  UPDATE plataforma.api_credencial
     SET ativo = false,
         revogada_em = v_em,
         chave_cifrada = NULL,
         chave_mestra_versao = NULL
   WHERE tenant_id = v_t AND id = v_c.id
  RETURNING * INTO v_c;

  PERFORM plataforma.auditar_superadmin(
    v_t, v_sa, 'plataforma.api.credencial.revogar', 'api_credencial', v_c.id,
    jsonb_build_object('conector_id', v_c.conector_id, 'nome', v_c.nome),
    jsonb_build_object('conector_id', v_c.conector_id, 'nome', v_c.nome, 'revogada', true),
    v_req
  );

  RETURN plataforma.config_api_credencial_json(v_c);
END $$;

COMMENT ON FUNCTION plataforma.config_api_credencial_revogar(uuid, uuid, text) IS
  'Portal /config (0123, T-0168, ADR 0027 §9.2): revoga credencial ativa imediatamente (ativo = false, revogada_em = now(), chave_cifrada = NULL, chave_mestra_versao = NULL). Vale para qualquer empresa visível, mesmo suspensa (segurança). Audita sem segredos. Permissão integracao × inativar. EXECUTE exclusivo macuxierp_config.';

CREATE OR REPLACE FUNCTION plataforma.config_api_credencial_copiar(
  p_tenant_id uuid,
  p_credencial_id uuid,
  p_request_id text DEFAULT NULL
)
  RETURNS TABLE (
    credencial_id uuid,
    conector_id text,
    chave_cifrada bytea,
    chave_mestra_versao integer
  )
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  v_t uuid := plataforma.config_api_empresa_ativa(p_tenant_id);
  v_req text := coalesce(nullif(btrim(p_request_id), ''), 'config-api');
  v_c plataforma.api_credencial;
BEGIN
  SELECT * INTO v_c
    FROM plataforma.api_credencial c
   WHERE c.tenant_id = v_t
     AND c.id = p_credencial_id
     AND c.ativo = true
     AND c.substituida_em IS NULL
     AND c.revogada_em IS NULL
     AND c.deleted_at IS NULL
   FOR SHARE;

  IF v_c.id IS NULL THEN
    RAISE EXCEPTION 'credencial não encontrada' USING ERRCODE = 'no_data_found';
  END IF;

  IF v_c.chave_cifrada IS NOT NULL THEN
    PERFORM plataforma.auditar_superadmin(
      v_t, v_sa, 'plataforma.api.credencial.copiar', 'api_credencial', v_c.id,
      NULL,
      jsonb_build_object('conector_id', v_c.conector_id),
      v_req
    );
  END IF;

  credencial_id := v_c.id;
  conector_id := v_c.conector_id;
  chave_cifrada := v_c.chave_cifrada;
  chave_mestra_versao := v_c.chave_mestra_versao;
  RETURN NEXT;
END $$;

COMMENT ON FUNCTION plataforma.config_api_credencial_copiar(uuid, uuid, text) IS
  'Portal /config (0123, T-0168, ADR 0027 §9.2, RN-CORE-42): único caminho de leitura de plataforma.api_credencial.chave_cifrada e chave_mestra_versao (somente credencial ativa; nunca devolve chave_hmac). Com cifrado presente, audita plataforma.api.credencial.copiar sem segredos; com cifrado nulo (ex.: backfill), devolve nulo sem auditar para a API responder 422 RN-CORE-42. Permissão integracao × editar. EXECUTE exclusivo macuxierp_config.';

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Funções SECURITY DEFINER do /config — Webhooks e DLQ (ADR 0027 §7 e §9.2)
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION plataforma.config_api_webhook_listar(
  p_tenant_id uuid,
  p_credencial_id uuid DEFAULT NULL
) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  v_t uuid := (plataforma.empresa_alvo_leitura(p_tenant_id)).id;
BEGIN
  RETURN jsonb_build_object(
    'itens', coalesce((
      SELECT jsonb_agg(
               plataforma.config_api_webhook_json(w)
               ORDER BY w.ativo DESC, w.created_at DESC, w.id DESC
             )
        FROM plataforma.api_webhook w
       WHERE w.tenant_id = v_t
         AND w.deleted_at IS NULL
         AND (p_credencial_id IS NULL OR w.credencial_id = p_credencial_id)
    ), '[]'::jsonb)
  );
END $$;

COMMENT ON FUNCTION plataforma.config_api_webhook_listar(uuid, uuid) IS
  'Portal /config (0123, T-0168, ADR 0027 §9.2): lista assinaturas de webhooks do tenant (opcionalmente filtradas por credencial_id), sem segredo_cifrado nem segredo_anterior_cifrado. Sem auditoria. Permissão integracao × ver. EXECUTE exclusivo macuxierp_config.';

CREATE OR REPLACE FUNCTION plataforma.config_api_webhook_salvar(
  p_tenant_id uuid,
  p_webhook_id uuid,
  p_credencial_id uuid,
  p_url text,
  p_eventos text[],
  p_ativo boolean,
  p_segredo_cifrado bytea DEFAULT NULL,
  p_chave_mestra_versao integer DEFAULT 1,
  p_request_id text DEFAULT NULL
) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  v_t uuid := plataforma.config_api_empresa_ativa(p_tenant_id);
  v_req text := coalesce(nullif(btrim(p_request_id), ''), 'config-api');
  v_url text := btrim(coalesce(p_url, ''));
  v_ativo boolean := coalesce(p_ativo, true);
  v_versao integer;
  v_credencial_id uuid;
  v_w plataforma.api_webhook;
  v_antes jsonb;
BEGIN
  IF v_url = '' OR v_url !~ '^https?://' OR char_length(v_url) > 500 OR v_url ~ '[[:cntrl:][:space:]]' THEN
    RAISE EXCEPTION 'URL do webhook inválida' USING ERRCODE = 'check_violation', DETAIL = 'url_invalida';
  END IF;
  IF NOT plataforma.api_eventos_validos(p_eventos) THEN
    RAISE EXCEPTION 'eventos do webhook inválidos' USING ERRCODE = 'check_violation', DETAIL = 'eventos_invalidos';
  END IF;
  IF p_webhook_id IS NULL OR p_segredo_cifrado IS NOT NULL THEN
    v_versao := plataforma.config_api_validar_segredo_webhook(p_segredo_cifrado, p_chave_mestra_versao);
  END IF;

  IF p_webhook_id IS NULL THEN
    IF p_credencial_id IS NULL OR NOT EXISTS (
      SELECT 1 FROM plataforma.api_credencial c
       WHERE c.tenant_id = v_t AND c.id = p_credencial_id
         AND c.ativo = true AND c.substituida_em IS NULL AND c.revogada_em IS NULL AND c.deleted_at IS NULL
    ) THEN
      RAISE EXCEPTION 'credencial não encontrada' USING ERRCODE = 'no_data_found';
    END IF;

    INSERT INTO plataforma.api_webhook (
      tenant_id, credencial_id, url, eventos, segredo_cifrado, chave_mestra_versao, ativo
    ) VALUES (
      v_t, p_credencial_id, v_url, p_eventos, p_segredo_cifrado, v_versao, v_ativo
    )
    RETURNING * INTO v_w;

    PERFORM plataforma.auditar_superadmin(
      v_t, v_sa, 'plataforma.api.webhook.criar', 'api_webhook', v_w.id,
      NULL,
      jsonb_build_object('credencial_id', v_w.credencial_id, 'url', v_w.url, 'eventos', to_jsonb(v_w.eventos), 'ativo', v_w.ativo),
      v_req
    );
  ELSE
    SELECT * INTO v_w
      FROM plataforma.api_webhook w
     WHERE w.tenant_id = v_t AND w.id = p_webhook_id AND w.deleted_at IS NULL
     FOR UPDATE;

    IF v_w.id IS NULL THEN
      RAISE EXCEPTION 'webhook não encontrado' USING ERRCODE = 'no_data_found';
    END IF;

    v_credencial_id := coalesce(p_credencial_id, v_w.credencial_id);
    IF v_credencial_id <> v_w.credencial_id THEN
      IF NOT EXISTS (
        SELECT 1 FROM plataforma.api_credencial c
         WHERE c.tenant_id = v_t AND c.id = v_credencial_id
           AND c.ativo = true AND c.substituida_em IS NULL AND c.revogada_em IS NULL AND c.deleted_at IS NULL
      ) THEN
        RAISE EXCEPTION 'credencial não encontrada' USING ERRCODE = 'no_data_found';
      END IF;
    END IF;

    IF v_credencial_id IS DISTINCT FROM v_w.credencial_id
       OR v_url IS DISTINCT FROM v_w.url
       OR p_eventos IS DISTINCT FROM v_w.eventos
       OR v_ativo IS DISTINCT FROM v_w.ativo
       OR p_segredo_cifrado IS NOT NULL
       OR (v_ativo = true AND v_w.pausado_em IS NOT NULL)
    THEN
      v_antes := jsonb_build_object(
        'credencial_id', v_w.credencial_id,
        'url', v_w.url,
        'eventos', to_jsonb(v_w.eventos),
        'ativo', v_w.ativo
      );

      UPDATE plataforma.api_webhook
         SET credencial_id = v_credencial_id,
             url = v_url,
             eventos = p_eventos,
             ativo = v_ativo,
             segredo_cifrado = coalesce(p_segredo_cifrado, segredo_cifrado),
             chave_mestra_versao = CASE WHEN p_segredo_cifrado IS NOT NULL THEN v_versao ELSE chave_mestra_versao END,
             segredo_anterior_cifrado = CASE WHEN p_segredo_cifrado IS NOT NULL THEN NULL ELSE segredo_anterior_cifrado END,
             rotacao_ate = CASE WHEN p_segredo_cifrado IS NOT NULL THEN NULL ELSE rotacao_ate END,
             pausado_em = CASE WHEN v_ativo = true THEN NULL ELSE pausado_em END,
             falhas_consecutivas = CASE WHEN v_ativo = true AND pausado_em IS NOT NULL THEN 0 ELSE falhas_consecutivas END
       WHERE tenant_id = v_t AND id = v_w.id
      RETURNING * INTO v_w;

      PERFORM plataforma.auditar_superadmin(
        v_t, v_sa, 'plataforma.api.webhook.editar', 'api_webhook', v_w.id,
        v_antes,
        jsonb_build_object('credencial_id', v_w.credencial_id, 'url', v_w.url, 'eventos', to_jsonb(v_w.eventos), 'ativo', v_w.ativo),
        v_req
      );
    END IF;
  END IF;

  RETURN plataforma.config_api_webhook_json(v_w);
END $$;

COMMENT ON FUNCTION plataforma.config_api_webhook_salvar(uuid, uuid, uuid, text, text[], boolean, bytea, integer, text) IS
  'Portal /config (0123, T-0168, ADR 0027 §7 e §9.2): cria (p_webhook_id NULL) ou edita assinatura de webhook (url, eventos, ativo, segredo_cifrado opcional na edição; trocar segredo encerra eventual rotação ativa anulando segredo_anterior_cifrado e rotacao_ate; sem alteração não atualiza nem audita). Audita sem segredos e devolve resumo seguro. Permissão integracao × editar. EXECUTE exclusivo macuxierp_config.';

CREATE OR REPLACE FUNCTION plataforma.config_api_webhook_rotacionar_segredo(
  p_tenant_id uuid,
  p_webhook_id uuid,
  p_novo_segredo_cifrado bytea,
  p_chave_mestra_versao integer DEFAULT 1,
  p_request_id text DEFAULT NULL
) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  v_t uuid := plataforma.config_api_empresa_ativa(p_tenant_id);
  v_req text := coalesce(nullif(btrim(p_request_id), ''), 'config-api');
  v_versao integer;
  v_w plataforma.api_webhook;
BEGIN
  v_versao := plataforma.config_api_validar_segredo_webhook(p_novo_segredo_cifrado, p_chave_mestra_versao);

  SELECT * INTO v_w
    FROM plataforma.api_webhook w
   WHERE w.tenant_id = v_t
     AND w.id = p_webhook_id
     AND w.ativo = true
     AND w.deleted_at IS NULL
   FOR UPDATE;

  IF v_w.id IS NULL THEN
    RAISE EXCEPTION 'webhook não encontrado' USING ERRCODE = 'no_data_found';
  END IF;

  UPDATE plataforma.api_webhook
     SET segredo_anterior_cifrado = segredo_cifrado,
         segredo_cifrado = p_novo_segredo_cifrado,
         rotacao_ate = now() + interval '24 hours',
         chave_mestra_versao = v_versao
   WHERE tenant_id = v_t AND id = v_w.id
  RETURNING * INTO v_w;

  PERFORM plataforma.auditar_superadmin(
    v_t, v_sa, 'plataforma.api.webhook.rotacionar_segredo', 'api_webhook', v_w.id,
    NULL,
    jsonb_build_object('webhook_id', v_w.id, 'rotacao_ate', plataforma.instante_iso(v_w.rotacao_ate)),
    v_req
  );

  RETURN plataforma.config_api_webhook_json(v_w);
END $$;

COMMENT ON FUNCTION plataforma.config_api_webhook_rotacionar_segredo(uuid, uuid, bytea, integer, text) IS
  'Portal /config (0123, T-0168, ADR 0027 §7.2 e §9.2, RN-INF-23): move segredo_cifrado atual para segredo_anterior_cifrado, grava novo segredo cifrado e abre janela dupla de rotação de 24 horas (rotacao_ate = now() + 24h). Audita sem segredos. Permissão integracao × editar. EXECUTE exclusivo macuxierp_config.';

CREATE OR REPLACE FUNCTION plataforma.config_api_webhook_dlq_listar(
  p_tenant_id uuid,
  p_webhook_id uuid DEFAULT NULL,
  p_limite integer DEFAULT 50
) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  v_t uuid := (plataforma.empresa_alvo_leitura(p_tenant_id)).id;
  v_limite integer := least(greatest(coalesce(p_limite, 50), 1), 200);
BEGIN
  RETURN jsonb_build_object(
    'itens', coalesce((
      SELECT jsonb_agg(
               plataforma.config_api_webhook_entrega_json(e)
               ORDER BY e.updated_at DESC, e.id DESC
             )
        FROM (
          SELECT x.*
            FROM plataforma.api_webhook_entrega x
           WHERE x.tenant_id = v_t
             AND x.estado = 'dlq'
             AND x.deleted_at IS NULL
             AND (p_webhook_id IS NULL OR x.webhook_id = p_webhook_id)
           ORDER BY x.updated_at DESC, x.id DESC
           LIMIT v_limite
        ) e
    ), '[]'::jsonb)
  );
END $$;

COMMENT ON FUNCTION plataforma.config_api_webhook_dlq_listar(uuid, uuid, integer) IS
  'Portal /config (0123, T-0168, ADR 0027 §7.3 e §9.2): lista entregas em estado dlq da empresa visível (opcionalmente por webhook_id, limite 1..200), sem payload (LGPD). Sem auditoria. Permissão integracao × ver. EXECUTE exclusivo macuxierp_config.';

CREATE OR REPLACE FUNCTION plataforma.config_api_webhook_dlq_reprocessar(
  p_tenant_id uuid,
  p_entrega_id uuid,
  p_request_id text DEFAULT NULL
) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  v_t uuid := plataforma.config_api_empresa_ativa(p_tenant_id);
  v_req text := coalesce(nullif(btrim(p_request_id), ''), 'config-api');
  v_e plataforma.api_webhook_entrega;
  v_antes jsonb;
BEGIN
  SELECT * INTO v_e
    FROM plataforma.api_webhook_entrega e
   WHERE e.tenant_id = v_t
     AND e.id = p_entrega_id
     AND e.deleted_at IS NULL
   FOR UPDATE;

  IF v_e.id IS NULL THEN
    RAISE EXCEPTION 'entrega de webhook não encontrada' USING ERRCODE = 'no_data_found';
  END IF;

  IF v_e.estado <> 'dlq' THEN
    RAISE EXCEPTION 'entrega não está em DLQ'
      USING ERRCODE = 'check_violation', DETAIL = 'entrega_fora_de_dlq';
  END IF;

  v_antes := jsonb_build_object(
    'estado', v_e.estado,
    'tentativas', v_e.tentativas,
    'ultimo_http', v_e.ultimo_http,
    'ultimo_erro_codigo', v_e.ultimo_erro_codigo
  );

  UPDATE plataforma.api_webhook_entrega
     SET estado = 'pendente',
         tentativas = 0,
         proxima_tentativa_em = now(),
         ultimo_http = NULL,
         ultimo_erro_codigo = NULL
   WHERE tenant_id = v_t AND id = v_e.id
  RETURNING * INTO v_e;

  -- Se o webhook pai estava pausado pelo circuit breaker (50 falhas consecutivas), libera a retomada
  UPDATE plataforma.api_webhook
     SET pausado_em = NULL,
         falhas_consecutivas = 0
   WHERE tenant_id = v_t
     AND id = v_e.webhook_id
     AND ativo = true
     AND pausado_em IS NOT NULL
     AND deleted_at IS NULL;

  PERFORM plataforma.auditar_superadmin(
    v_t, v_sa, 'plataforma.api.webhook.dlq_reprocessar', 'api_webhook_entrega', v_e.id,
    v_antes,
    jsonb_build_object('webhook_id', v_e.webhook_id, 'estado', v_e.estado, 'tentativas', v_e.tentativas),
    v_req
  );

  RETURN plataforma.config_api_webhook_entrega_json(v_e);
END $$;

COMMENT ON FUNCTION plataforma.config_api_webhook_dlq_reprocessar(uuid, uuid, text) IS
  'Portal /config (0123, T-0168, ADR 0027 §7.3 e §9.2): recoloca entrega em estado dlq como pendente (tentativas = 0, proxima_tentativa_em = now(), ultimo_http = NULL, ultimo_erro_codigo = NULL) e despausa o webhook pai se estiver pausado pelo circuit breaker. Permissão integracao × editar. EXECUTE exclusivo macuxierp_config.';

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Evolução aditiva de cadastros.entrada_lote para carga completa + trava 30% (ADR 0027 §5.1, §9.1, RN-INF-22)
-- ---------------------------------------------------------------------------------------------------------------
ALTER TABLE cadastros.entrada_lote
  ADD COLUMN IF NOT EXISTS sessao_id uuid,
  ADD COLUMN IF NOT EXISTS sessao_parte integer,
  ADD COLUMN IF NOT EXISTS sessao_ultimo boolean,
  ADD COLUMN IF NOT EXISTS confirmacao_token_hash plataforma.sha256_hex,
  ADD COLUMN IF NOT EXISTS confirmacao_expira_em timestamptz(3),
  ADD COLUMN IF NOT EXISTS confirmado_em timestamptz(3),
  ADD COLUMN IF NOT EXISTS inativacao_resumo jsonb,
  ADD COLUMN IF NOT EXISTS inativadas integer NOT NULL DEFAULT 0;

COMMENT ON COLUMN cadastros.entrada_lote.sessao_id IS
  'Identificador da sessão de carga completa (0123, ADR 0027 §5.1, RN-INF-22): obrigatório quando modo = completo; nulo em modo = delta.';
COMMENT ON COLUMN cadastros.entrada_lote.sessao_parte IS
  'Número sequencial (>= 1) da parte dentro da sessão de carga completa (0123, RN-INF-22); nulo em modo = delta.';
COMMENT ON COLUMN cadastros.entrada_lote.sessao_ultimo IS
  'Indica a última parte da sessão de carga completa (0123, RN-INF-22), que dispara avaliação da trava de inativação de 30%; nulo em modo = delta.';
COMMENT ON COLUMN cadastros.entrada_lote.confirmacao_token_hash IS
  'SHA-256 hex (64) do token de uso único para confirmar inativação acima de 30% via POST /v1/lotes/:id/confirmar-inativacao (0123, RN-INF-22); anulado ao confirmar ou expirar.';
COMMENT ON COLUMN cadastros.entrada_lote.confirmacao_expira_em IS
  'Validade máxima (7 dias) do token de confirmação de inativação acima de 30% (0123, RN-INF-22).';
COMMENT ON COLUMN cadastros.entrada_lote.confirmado_em IS
  'Instante em que a inativação acima de 30% foi confirmada pelo /config ou via API (0123, RN-INF-22).';
COMMENT ON COLUMN cadastros.entrada_lote.inativacao_resumo IS
  'Metadados seguros da avaliação da trava de 30% (situacao, motivo, candidatos, total_ativos, percentual, expira_em, confirmacao_requerida; sem PII, 0123, RN-INF-22).';
COMMENT ON COLUMN cadastros.entrada_lote.inativadas IS
  'Quantidade de registros inativados logicamente ao concluir carga completa (0123, RN-INF-22).';

DO $constraints_lote$
BEGIN
  -- Subsumida por entrada_lote_modo_check (mantém o DROP para limpeza idempotente)
  ALTER TABLE cadastros.entrada_lote DROP CONSTRAINT IF EXISTS entrada_lote_sessao_parte_ck;

  ALTER TABLE cadastros.entrada_lote DROP CONSTRAINT IF EXISTS entrada_lote_inativacao_resumo_ck;
  ALTER TABLE cadastros.entrada_lote ADD CONSTRAINT entrada_lote_inativacao_resumo_ck
    CHECK (inativacao_resumo IS NULL OR jsonb_typeof(inativacao_resumo) = 'object');

  ALTER TABLE cadastros.entrada_lote DROP CONSTRAINT IF EXISTS entrada_lote_inativadas_ck;
  ALTER TABLE cadastros.entrada_lote ADD CONSTRAINT entrada_lote_inativadas_ck
    CHECK (inativadas >= 0);

  -- Mantém o nome entrada_lote_modo_check (0071): delta exige sessão nula; completo exige sessao_id, sessao_parte >= 1 e sessao_ultimo.
  ALTER TABLE cadastros.entrada_lote DROP CONSTRAINT IF EXISTS entrada_lote_modo_check;
  ALTER TABLE cadastros.entrada_lote ADD CONSTRAINT entrada_lote_modo_check
    CHECK (
      (modo = 'delta' AND sessao_id IS NULL AND sessao_parte IS NULL AND sessao_ultimo IS NULL)
      OR (modo = 'completo' AND sessao_id IS NOT NULL AND sessao_parte >= 1 AND sessao_ultimo IS NOT NULL)
    );

  ALTER TABLE cadastros.entrada_lote DROP CONSTRAINT IF EXISTS entrada_lote_estado_check;
  ALTER TABLE cadastros.entrada_lote ADD CONSTRAINT entrada_lote_estado_check
    CHECK (estado IN ('recebido', 'processando', 'aguardando_confirmacao', 'concluido', 'concluido_com_erros', 'falhou'));

  ALTER TABLE cadastros.entrada_lote DROP CONSTRAINT IF EXISTS entrada_lote_final;
  ALTER TABLE cadastros.entrada_lote ADD CONSTRAINT entrada_lote_final
    CHECK (
      (estado IN ('recebido', 'processando') AND concluido_em IS NULL)
      OR (estado IN ('concluido', 'concluido_com_erros', 'falhou') AND concluido_em IS NOT NULL)
      OR (estado = 'aguardando_confirmacao')
    );

  ALTER TABLE cadastros.entrada_lote DROP CONSTRAINT IF EXISTS entrada_lote_confirmacao_ck;
  ALTER TABLE cadastros.entrada_lote ADD CONSTRAINT entrada_lote_confirmacao_ck
    CHECK (
      (confirmacao_token_hash IS NULL) = (confirmacao_expira_em IS NULL)
      AND (confirmacao_token_hash IS NULL OR (estado = 'aguardando_confirmacao' AND confirmado_em IS NULL))
      AND (confirmado_em IS NULL OR (modo = 'completo' AND sessao_ultimo = true))
      AND (
        estado <> 'aguardando_confirmacao'
        OR (
          modo = 'completo'
          AND sessao_ultimo = true
          AND inativacao_resumo IS NOT NULL
          AND (confirmacao_token_hash IS NOT NULL OR confirmado_em IS NOT NULL)
        )
      )
    );
END $constraints_lote$;

CREATE UNIQUE INDEX IF NOT EXISTS entrada_lote_sessao_parte_uq
  ON cadastros.entrada_lote (tenant_id, conector_id, entidade, sessao_id, sessao_parte)
  WHERE sessao_id IS NOT NULL AND deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS entrada_lote_aguardando_confirmacao_idx
  ON cadastros.entrada_lote (tenant_id, confirmacao_expira_em)
  WHERE estado = 'aguardando_confirmacao' AND deleted_at IS NULL;

-- Grants mínimos por coluna nova em cadastros.entrada_lote (preserva has_table_privilege de 0071: app = SI, worker = S; estado já concedido na 0071)
GRANT UPDATE (
  confirmacao_token_hash, confirmacao_expira_em, confirmado_em, inativacao_resumo, inativadas
) ON cadastros.entrada_lote TO macuxierp_worker;

GRANT UPDATE (
  confirmacao_token_hash, confirmacao_expira_em, confirmado_em, inativacao_resumo
) ON cadastros.entrada_lote TO macuxierp_app;

-- Confirmação de inativação acima de 30% pelo portal /config (ADR 0027 §5.1 e §9.2, RN-INF-22)
CREATE OR REPLACE FUNCTION plataforma.config_api_lote_confirmar_inativacao(
  p_tenant_id uuid,
  p_lote_id uuid,
  p_request_id text DEFAULT NULL
) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  v_t uuid := plataforma.config_api_empresa_ativa(p_tenant_id);
  v_req text := coalesce(nullif(btrim(p_request_id), ''), 'config-api');
  v_em timestamptz(3) := now();
  v_l cadastros.entrada_lote;
BEGIN
  SELECT * INTO v_l
    FROM cadastros.entrada_lote l
   WHERE l.tenant_id = v_t
     AND l.id = p_lote_id
     AND l.deleted_at IS NULL
   FOR UPDATE;

  IF v_l.id IS NULL THEN
    RAISE EXCEPTION 'lote não encontrado' USING ERRCODE = 'no_data_found';
  END IF;

  IF v_l.estado <> 'aguardando_confirmacao' OR v_l.confirmado_em IS NOT NULL THEN
    RAISE EXCEPTION 'lote não está aguardando confirmação de inativação'
      USING ERRCODE = 'check_violation', DETAIL = 'lote_nao_aguardando_confirmacao';
  END IF;

  IF v_l.confirmacao_expira_em IS NULL OR v_l.confirmacao_expira_em <= v_em THEN
    RAISE EXCEPTION 'prazo de confirmação de inativação expirado'
      USING ERRCODE = 'check_violation', DETAIL = 'confirmacao_expirada';
  END IF;

  UPDATE cadastros.entrada_lote
     SET confirmado_em = v_em,
         confirmacao_token_hash = NULL,
         confirmacao_expira_em = NULL,
         inativacao_resumo = coalesce(inativacao_resumo, '{}'::jsonb) || jsonb_build_object(
           'situacao', 'confirmada',
           'confirmada_em', plataforma.instante_iso(v_em),
           'confirmada_via', 'config',
           'confirmacao_requerida', false
         )
   WHERE tenant_id = v_t AND id = v_l.id
  RETURNING * INTO v_l;

  PERFORM plataforma.auditar_superadmin(
    v_t, v_sa, 'plataforma.api.lote.confirmar_inativacao', 'entrada_lote', v_l.id,
    jsonb_build_object('estado', 'aguardando_confirmacao', 'conector_id', v_l.conector_id, 'entidade', v_l.entidade),
    jsonb_build_object('confirmado_em', plataforma.instante_iso(v_em), 'conector_id', v_l.conector_id, 'entidade', v_l.entidade),
    v_req
  );

  RETURN jsonb_build_object(
    'lote_id', v_l.id,
    'conector_id', v_l.conector_id,
    'entidade', v_l.entidade,
    'estado', v_l.estado,
    'confirmado_em', plataforma.instante_iso(v_l.confirmado_em),
    'inativacao_resumo', v_l.inativacao_resumo
  );
END $$;

COMMENT ON FUNCTION plataforma.config_api_lote_confirmar_inativacao(uuid, uuid, text) IS
  'Portal /config (0123, T-0168, ADR 0027 §5.1 e §9.2, RN-INF-22): confirma a inativação de carga completa acima de 30% para lote em estado aguardando_confirmacao dentro da janela de 7 dias, consumindo o token de uso único (anula confirmacao_token_hash e confirmacao_expira_em) e gravando confirmado_em + auditoria sem PII. Permissão integracao × editar. EXECUTE exclusivo macuxierp_config.';

-- ---------------------------------------------------------------------------------------------------------------
-- 5. Matriz de permissões do /config (amplia a 0119 com as 12 funções da 0123 sob integracao)
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION plataforma.permissao_da_funcao() RETURNS TABLE (funcao text, assunto text, verbo text)
  LANGUAGE sql IMMUTABLE
  SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT * FROM (VALUES
    -- Idempotency-Key, contexto de empresas e listagem de programas: qualquer membro da equipe
    ('plataforma.idem_plataforma_reservar', NULL::text, NULL::text),
    ('plataforma.idem_plataforma_concluir', NULL, NULL),
    ('plataforma.superadmin_contexto_empresas', NULL, NULL),
    ('plataforma.superadmin_empresa_ativa_definir', NULL, NULL),
    ('plataforma.programas_listar', NULL, NULL),
    -- Repositórios de programas (REP, 0119)
    ('plataforma.programa_criar', 'integracao', 'editar'),
    ('plataforma.programa_editar', 'integracao', 'editar'),
    ('plataforma.programa_excluir', 'integracao', 'editar'),
    -- API REST Central, Webhooks, DLQ e trava de carga completa (T-0168, 0123)
    ('plataforma.config_api_credencial_listar', 'integracao', 'ver'),
    ('plataforma.config_api_credencial_criar', 'integracao', 'editar'),
    ('plataforma.config_api_credencial_editar', 'integracao', 'editar'),
    ('plataforma.config_api_credencial_rotacionar', 'integracao', 'editar'),
    ('plataforma.config_api_credencial_revogar', 'integracao', 'inativar'),
    ('plataforma.config_api_credencial_copiar', 'integracao', 'editar'),
    ('plataforma.config_api_webhook_listar', 'integracao', 'ver'),
    ('plataforma.config_api_webhook_salvar', 'integracao', 'editar'),
    ('plataforma.config_api_webhook_rotacionar_segredo', 'integracao', 'editar'),
    ('plataforma.config_api_webhook_dlq_listar', 'integracao', 'ver'),
    ('plataforma.config_api_webhook_dlq_reprocessar', 'integracao', 'editar'),
    ('plataforma.config_api_lote_confirmar_inativacao', 'integracao', 'editar'),
    -- Empresas
    ('plataforma.empresas_listar', 'empresas', 'ver'),
    ('plataforma.empresa_ler', 'empresas', 'ver'),
    ('plataforma.empresa_filiais_listar', 'empresas', 'ver'),
    ('plataforma.empresa_contato_revelar', 'empresas', 'ver'),
    ('cadastros.portal_carga_situacao', 'empresas', 'ver'),
    ('cadastros.portal_zeragem_fatos', 'empresas', 'ver'),
    ('pedido.portal_zeragem_fatos', 'empresas', 'ver'),
    ('pedido.portal_usos_cadastros', 'empresas', 'ver'),
    ('faturamento.portal_usos_cadastros', 'empresas', 'ver'),
    ('faturamento.portal_pedidos_com_uso', 'empresas', 'ver'),
    ('core.portal_usos_filiais', 'empresas', 'ver'),
    ('plataforma.empresa_criar', 'empresas', 'criar'),
    ('plataforma.empresa_modulos', 'empresas', 'editar'),
    ('plataforma.empresa_gravar_receita', 'empresas', 'editar'),
    ('plataforma.empresa_salvar_ficha', 'empresas', 'editar'),
    ('plataforma.empresa_trocar_cnpj', 'empresas', 'editar'),
    ('cadastros.portal_carga_iniciar', 'empresas', 'editar'),
    ('cadastros.portal_carga_concluir', 'empresas', 'editar'),
    ('plataforma.empresa_situacao', 'empresas', 'inativar'),
    ('cadastros.portal_zerar', 'empresas', 'inativar'),
    ('pedido.portal_zerar', 'empresas', 'inativar'),
    ('faturamento.portal_descartar_a_faturar', 'empresas', 'inativar'),
    ('integracao_fdv.portal_zerar_espelho', 'empresas', 'inativar'),
    ('integracao_fdv.portal_liberar_reenvio_pedidos', 'empresas', 'inativar'),
    ('plataforma.portal_tirar_filiais_dos_usuarios', 'empresas', 'inativar'),
    -- Usuários dos clientes
    ('plataforma.empresa_usuarios_listar', 'usuarios_clientes', 'ver'),
    ('plataforma.empresa_primeiro_admin_email', 'usuarios_clientes', 'ver'),
    ('plataforma.empresa_usuario_criar', 'usuarios_clientes', 'criar'),
    ('plataforma.empresa_primeiro_admin_criar', 'usuarios_clientes', 'criar'),
    ('plataforma.empresa_usuario_redefinir_senha', 'usuarios_clientes', 'editar'),
    ('plataforma.empresa_primeiro_admin_senha', 'usuarios_clientes', 'editar'),
    ('plataforma.usuario_mudar_situacao', 'usuarios_clientes', 'inativar'),
    -- Integração FDV e entrada
    ('integracao_fdv.portal_ler', 'integracao', 'ver'),
    ('integracao_fdv.portal_monitor', 'integracao', 'ver'),
    ('integracao_fdv.portal_log', 'integracao', 'ver'),
    ('integracao_fdv.portal_estado_entidades', 'integracao', 'ver'),
    ('integracao_fdv.portal_ligacoes', 'integracao', 'ver'),
    ('integracao_fdv.portal_cadastros', 'integracao', 'ver'),
    ('integracao_fdv.portal_lote_erros', 'integracao', 'ver'),
    ('cadastros.portal_entrada_ler', 'integracao', 'ver'),
    ('integracao_fdv.portal_credencial_definir', 'integracao', 'editar'),
    ('integracao_fdv.portal_testar', 'integracao', 'ver'),
    ('integracao_fdv.portal_carga_completa', 'integracao', 'editar'),
    ('integracao_fdv.portal_retomar', 'integracao', 'editar'),
    ('integracao_fdv.portal_configurar', 'integracao', 'editar'),
    ('integracao_fdv.portal_configurar_credencial', 'integracao', 'editar'),
    ('integracao_fdv.portal_reprocessar', 'integracao', 'editar'),
    ('integracao_fdv.portal_credencial_copiar', 'integracao', 'editar'),
    ('integracao_fdv.portal_credencial_copiar_id', 'integracao', 'editar'),
    ('cadastros.portal_entrada_credencial_definir', 'integracao', 'editar'),
    ('cadastros.portal_entrada_credencial_copiar', 'integracao', 'editar'),
    ('cadastros.portal_entrada_credencial_revogar', 'integracao', 'inativar'),
    ('cadastros.portal_entrada_entidades', 'integracao', 'ver'),
    ('cadastros.portal_entrada_log', 'integracao', 'ver'),
    ('cadastros.portal_entrada_lote_erros', 'integracao', 'ver'),
    ('cadastros.portal_entrada_credencial_renomear', 'integracao', 'editar'),
    ('integracao_fdv.portal_credencial_renomear', 'integracao', 'editar'),
    ('integracao_fdv.portal_credencial_revogar', 'integracao', 'editar'),
    -- Notificações
    ('plataforma.notificacoes_listar', 'notificacoes', 'ver'),
    ('plataforma.notificacao_publicar', 'notificacoes', 'criar'),
    ('plataforma.notificacao_retirar', 'notificacoes', 'inativar')
  ) m (funcao, assunto, verbo)
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- 6. Privilégios mínimos: nada para PUBLIC; funções internas sem EXECUTE; funções /config só para macuxierp_config
-- ---------------------------------------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION
  plataforma.config_api_empresa_ativa(uuid),
  plataforma.config_api_credencial_json(plataforma.api_credencial),
  plataforma.config_api_webhook_json(plataforma.api_webhook),
  plataforma.config_api_webhook_entrega_json(plataforma.api_webhook_entrega),
  plataforma.config_api_validar_chave(bytea, text, bytea, integer),
  plataforma.config_api_validar_segredo_webhook(bytea, integer),
  plataforma.config_api_credencial_listar(uuid),
  plataforma.config_api_credencial_criar(uuid, text, text, bytea, text, bytea, integer, text[], text),
  plataforma.config_api_credencial_editar(uuid, uuid, text, text[], text),
  plataforma.config_api_credencial_rotacionar(uuid, uuid, bytea, text, bytea, integer, text),
  plataforma.config_api_credencial_revogar(uuid, uuid, text),
  plataforma.config_api_credencial_copiar(uuid, uuid, text),
  plataforma.config_api_webhook_listar(uuid, uuid),
  plataforma.config_api_webhook_salvar(uuid, uuid, uuid, text, text[], boolean, bytea, integer, text),
  plataforma.config_api_webhook_rotacionar_segredo(uuid, uuid, bytea, integer, text),
  plataforma.config_api_webhook_dlq_listar(uuid, uuid, integer),
  plataforma.config_api_webhook_dlq_reprocessar(uuid, uuid, text),
  plataforma.config_api_lote_confirmar_inativacao(uuid, uuid, text)
  FROM PUBLIC;

GRANT EXECUTE ON FUNCTION
  plataforma.config_api_credencial_listar(uuid),
  plataforma.config_api_credencial_criar(uuid, text, text, bytea, text, bytea, integer, text[], text),
  plataforma.config_api_credencial_editar(uuid, uuid, text, text[], text),
  plataforma.config_api_credencial_rotacionar(uuid, uuid, bytea, text, bytea, integer, text),
  plataforma.config_api_credencial_revogar(uuid, uuid, text),
  plataforma.config_api_credencial_copiar(uuid, uuid, text),
  plataforma.config_api_webhook_listar(uuid, uuid),
  plataforma.config_api_webhook_salvar(uuid, uuid, uuid, text, text[], boolean, bytea, integer, text),
  plataforma.config_api_webhook_rotacionar_segredo(uuid, uuid, bytea, integer, text),
  plataforma.config_api_webhook_dlq_listar(uuid, uuid, integer),
  plataforma.config_api_webhook_dlq_reprocessar(uuid, uuid, text),
  plataforma.config_api_lote_confirmar_inativacao(uuid, uuid, text)
  TO macuxierp_config;
