-- 0140 — Cofre de provedores de Assistente IA no Superadmin (`/plataforma/ia`, paridade ADR 0090).
-- Aditiva e reexecutável: CREATE TABLE/INDEX IF NOT EXISTS, CREATE OR REPLACE FUNCTION,
-- DROP TRIGGER IF EXISTS e REVOKE/GRANT explícitos.
-- Segurança e isolamento:
--   - Tabela `plataforma.ia_provedor` no tenant de referência, Regra 5, RLS ligado e forçado, zero GRANT
--     direto a qualquer papel de aplicação (`macuxierp_app`, `macuxierp_worker`, `macuxierp_leitura`,
--     `macuxierp_config`, `macuxierp_mail`).
--   - Acesso exclusivo via funções `SECURITY DEFINER` `plataforma.ia_provedor*` concedidas APENAS a
--     `macuxierp_config` e protegidas por `plataforma.exigir_perfil_master()` (MXS01/MXS13).
--   - Chave cifrada em AES-256-GCM com subchave HKDF-SHA256 derivada de `MACUXIERP_CHAVE_IA`
--     (`plataforma.ia_provedor.chave_api@v1`); gatilho zera cifra/versão/prefixo ao revogar ou excluir.
--   - No máximo 1 provedor ativo globalmente por vez (`ia_provedor_unico_ativo_uq`).

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Tabela `plataforma.ia_provedor`
-- ---------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS plataforma.ia_provedor (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL DEFAULT plataforma.tenant_referencia() REFERENCES plataforma.tenant (id),
  provedor text NOT NULL CHECK (provedor IN ('claude', 'chatgpt', 'gemini')),
  modelo_padrao text NOT NULL CHECK (length(btrim(modelo_padrao)) BETWEEN 2 AND 120),
  ativo boolean NOT NULL DEFAULT false,
  chave_prefixo text CHECK (chave_prefixo IS NULL OR length(btrim(chave_prefixo)) BETWEEN 4 AND 24),
  chave_cifrada bytea CHECK (chave_cifrada IS NULL OR octet_length(chave_cifrada) BETWEEN 29 AND 8192),
  chave_versao smallint CHECK (chave_versao IS NULL OR chave_versao >= 1),
  chave_revogada_em timestamptz,
  testado_em timestamptz,
  ultimo_teste_ok boolean,
  ultimo_teste_mensagem text CHECK (ultimo_teste_mensagem IS NULL OR length(ultimo_teste_mensagem) <= 240),
  alterado_por_sa_id uuid REFERENCES plataforma.superadmin (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  external_id text CHECK (length(external_id) <= 64),
  CONSTRAINT ia_provedor_tenant_referencia CHECK (tenant_id = plataforma.tenant_referencia()),
  CONSTRAINT ia_provedor_cifra_consistente CHECK (
    (chave_cifrada IS NULL) = (chave_versao IS NULL)
    AND (chave_cifrada IS NULL OR chave_prefixo IS NOT NULL)
  ),
  CONSTRAINT ia_provedor_revogada_limpa CHECK (
    (chave_revogada_em IS NULL AND deleted_at IS NULL)
    OR (chave_cifrada IS NULL AND chave_versao IS NULL AND chave_prefixo IS NULL)
  ),
  CONSTRAINT ia_provedor_ativo_exige_chave CHECK (NOT ativo OR chave_cifrada IS NOT NULL)
);

SELECT controle.preparar_tabela('plataforma.ia_provedor');

CREATE UNIQUE INDEX IF NOT EXISTS ia_provedor_provedor_uq
  ON plataforma.ia_provedor (provedor) WHERE deleted_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS ia_provedor_unico_ativo_uq
  ON plataforma.ia_provedor ((true)) WHERE ativo = true AND deleted_at IS NULL;

-- Gatilho de proteção: ao revogar ou soft-deletar, zera sempre a cifra, a versão e o prefixo.
CREATE OR REPLACE FUNCTION plataforma.ia_provedor_limpar_cifra() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  IF NEW.chave_revogada_em IS NOT NULL OR NEW.deleted_at IS NOT NULL THEN
    NEW.chave_cifrada := NULL;
    NEW.chave_versao := NULL;
    NEW.chave_prefixo := NULL;
    NEW.ativo := false;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS ia_provedor_limpar_cifra_tg ON plataforma.ia_provedor;
CREATE TRIGGER ia_provedor_limpar_cifra_tg
  BEFORE INSERT OR UPDATE ON plataforma.ia_provedor
  FOR EACH ROW EXECUTE FUNCTION plataforma.ia_provedor_limpar_cifra();

COMMENT ON TABLE plataforma.ia_provedor IS
  'Cofre de chaves corporativas dos provedores de IA (claude, chatgpt, gemini) no Superadmin (paridade ADR 0090). Sem GRANT direto a papéis de aplicação; acesso exclusivo por funções SECURITY DEFINER para macuxierp_config.';

-- Nenhum papel de aplicação lê ou grava diretamente na tabela do cofre.
REVOKE ALL ON TABLE plataforma.ia_provedor FROM PUBLIC, macuxierp_app, macuxierp_worker, macuxierp_leitura, macuxierp_config;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'macuxierp_mail') THEN
    EXECUTE 'REVOKE ALL ON TABLE plataforma.ia_provedor FROM macuxierp_mail';
  END IF;
END $$;

-- Seed idempotente dos 3 provedores oficiais (inativos e sem chave até configuração no portal).
INSERT INTO plataforma.ia_provedor (tenant_id, provedor, modelo_padrao, ativo)
VALUES
  (plataforma.tenant_referencia(), 'claude', 'claude-haiku-5-5', false),
  (plataforma.tenant_referencia(), 'chatgpt', 'gpt-4.1-mini', false),
  (plataforma.tenant_referencia(), 'gemini', 'gemini-2.5-flash-lite', false)
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Funções SECURITY DEFINER (exclusivas do Master / macuxierp_config)
-- ---------------------------------------------------------------------------------------------------------------

-- 2.1 Listar provedores (NUNCA retorna chave_cifrada).
CREATE OR REPLACE FUNCTION plataforma.ia_provedores_listar()
  RETURNS TABLE (
    id uuid,
    provedor text,
    modelo_padrao text,
    ativo boolean,
    tem_chave boolean,
    chave_prefixo text,
    testado_em timestamptz,
    ultimo_teste_ok boolean,
    ultimo_teste_mensagem text,
    updated_at timestamptz
  )
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  PERFORM plataforma.exigir_perfil_master();

  RETURN QUERY
  SELECT
    p.id,
    p.provedor,
    p.modelo_padrao,
    p.ativo,
    (p.chave_cifrada IS NOT NULL) AS tem_chave,
    p.chave_prefixo,
    p.testado_em,
    p.ultimo_teste_ok,
    p.ultimo_teste_mensagem,
    p.updated_at
  FROM plataforma.ia_provedor p
  WHERE p.tenant_id = plataforma.tenant_referencia()
    AND p.deleted_at IS NULL
  ORDER BY CASE p.provedor WHEN 'claude' THEN 1 WHEN 'chatgpt' THEN 2 WHEN 'gemini' THEN 3 ELSE 9 END;
END $$;
COMMENT ON FUNCTION plataforma.ia_provedores_listar() IS
  'Portal /plataforma/ia (0140): lista os provedores de IA sem expor a chave cifrada. Exige Master (MXS01/MXS13). Só macuxierp_config.';

-- 2.2 Salvar configuração e/ou chave cifrada de um provedor.
CREATE OR REPLACE FUNCTION plataforma.ia_provedor_salvar(
  p_provedor text,
  p_modelo_padrao text,
  p_chave_cifrada bytea DEFAULT NULL,
  p_chave_prefixo text DEFAULT NULL,
  p_ativar boolean DEFAULT NULL,
  p_request_id text DEFAULT NULL
) RETURNS TABLE (
    id uuid,
    provedor text,
    modelo_padrao text,
    ativo boolean,
    tem_chave boolean,
    chave_prefixo text,
    testado_em timestamptz,
    ultimo_teste_ok boolean,
    ultimo_teste_mensagem text,
    updated_at timestamptz
  )
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_perfil_master();
  v_prov text := lower(btrim(coalesce(p_provedor, '')));
  v_mod text := btrim(coalesce(p_modelo_padrao, ''));
  v_pref text := NULLIF(btrim(coalesce(p_chave_prefixo, '')), '');
  v_atual plataforma.ia_provedor%ROWTYPE;
  v_novo_ativo boolean;
  v_tem_chave boolean;
  v_mudou_chave boolean := (p_chave_cifrada IS NOT NULL);
BEGIN
  IF v_prov NOT IN ('claude', 'chatgpt', 'gemini') THEN
    RAISE EXCEPTION 'provedor de IA inválido'
      USING ERRCODE = 'check_violation', DETAIL = 'provedor_invalido';
  END IF;

  IF length(v_mod) < 2 OR length(v_mod) > 120 THEN
    RAISE EXCEPTION 'modelo padrão de IA inválido'
      USING ERRCODE = 'check_violation', DETAIL = 'modelo_invalido';
  END IF;

  IF v_mudou_chave THEN
    IF octet_length(p_chave_cifrada) < 29 OR octet_length(p_chave_cifrada) > 8192 THEN
      RAISE EXCEPTION 'chave cifrada de IA fora do tamanho permitido'
        USING ERRCODE = 'check_violation', DETAIL = 'cifra_invalida';
    END IF;
    IF v_pref IS NULL OR length(v_pref) < 4 OR length(v_pref) > 24 THEN
      RAISE EXCEPTION 'prefixo mascarado da chave de IA inválido'
        USING ERRCODE = 'check_violation', DETAIL = 'prefixo_invalido';
    END IF;
  END IF;

  SELECT * INTO v_atual
  FROM plataforma.ia_provedor p
  WHERE p.tenant_id = plataforma.tenant_referencia()
    AND p.provedor = v_prov
    AND p.deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'provedor de IA não encontrado'
      USING ERRCODE = 'no_data_found', DETAIL = 'provedor_nao_encontrado';
  END IF;

  v_tem_chave := v_mudou_chave OR (v_atual.chave_cifrada IS NOT NULL);
  v_novo_ativo := coalesce(p_ativar, v_atual.ativo);

  IF v_novo_ativo AND NOT v_tem_chave THEN
    RAISE EXCEPTION 'cadastre a chave de API antes de ativar o provedor'
      USING ERRCODE = 'MXA10', DETAIL = 'ia_sem_chave';
  END IF;

  IF v_novo_ativo THEN
    UPDATE plataforma.ia_provedor
       SET ativo = false,
           alterado_por_sa_id = v_sa
     WHERE tenant_id = plataforma.tenant_referencia()
       AND deleted_at IS NULL
       AND plataforma.ia_provedor.provedor <> v_prov
       AND plataforma.ia_provedor.ativo = true;
  END IF;

  UPDATE plataforma.ia_provedor
     SET modelo_padrao = v_mod,
         ativo = v_novo_ativo,
         chave_cifrada = CASE WHEN v_mudou_chave THEN p_chave_cifrada ELSE plataforma.ia_provedor.chave_cifrada END,
         chave_prefixo = CASE WHEN v_mudou_chave THEN v_pref ELSE plataforma.ia_provedor.chave_prefixo END,
         chave_versao = CASE WHEN v_mudou_chave THEN 1 ELSE plataforma.ia_provedor.chave_versao END,
         chave_revogada_em = CASE WHEN v_mudou_chave THEN NULL ELSE plataforma.ia_provedor.chave_revogada_em END,
         testado_em = CASE WHEN v_mudou_chave THEN NULL ELSE plataforma.ia_provedor.testado_em END,
         ultimo_teste_ok = CASE WHEN v_mudou_chave THEN NULL ELSE plataforma.ia_provedor.ultimo_teste_ok END,
         ultimo_teste_mensagem = CASE WHEN v_mudou_chave THEN NULL ELSE plataforma.ia_provedor.ultimo_teste_mensagem END,
         alterado_por_sa_id = v_sa
   WHERE plataforma.ia_provedor.id = v_atual.id;

  PERFORM plataforma.auditar_superadmin(
    plataforma.tenant_referencia(),
    v_sa,
    'plataforma.ia.provedor_salvar',
    'ia_provedor',
    v_atual.id,
    NULL,
    jsonb_build_object(
      'provedor', v_prov,
      'modelo_padrao', v_mod,
      'ativo', v_novo_ativo,
      'chave_atualizada', v_mudou_chave
    ),
    p_request_id
  );

  RETURN QUERY
  SELECT
    p.id,
    p.provedor,
    p.modelo_padrao,
    p.ativo,
    (p.chave_cifrada IS NOT NULL) AS tem_chave,
    p.chave_prefixo,
    p.testado_em,
    p.ultimo_teste_ok,
    p.ultimo_teste_mensagem,
    p.updated_at
  FROM plataforma.ia_provedor p
  WHERE p.id = v_atual.id;
END $$;
COMMENT ON FUNCTION plataforma.ia_provedor_salvar(text, text, bytea, text, boolean, text) IS
  'Portal /plataforma/ia (0140): salva modelo padrão, chave cifrada e/ou estado ativo do provedor (garantindo no máximo 1 ativo). Exige Master. Só macuxierp_config.';

-- 2.3 Ativar ou desativar provedor.
CREATE OR REPLACE FUNCTION plataforma.ia_provedor_definir_ativo(
  p_provedor text,
  p_ativo boolean,
  p_request_id text DEFAULT NULL
) RETURNS TABLE (
    id uuid,
    provedor text,
    modelo_padrao text,
    ativo boolean,
    tem_chave boolean,
    chave_prefixo text,
    testado_em timestamptz,
    ultimo_teste_ok boolean,
    ultimo_teste_mensagem text,
    updated_at timestamptz
  )
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_perfil_master();
  v_prov text := lower(btrim(coalesce(p_provedor, '')));
  v_atual plataforma.ia_provedor%ROWTYPE;
BEGIN
  IF v_prov NOT IN ('claude', 'chatgpt', 'gemini') THEN
    RAISE EXCEPTION 'provedor de IA inválido'
      USING ERRCODE = 'check_violation', DETAIL = 'provedor_invalido';
  END IF;

  SELECT * INTO v_atual
  FROM plataforma.ia_provedor p
  WHERE p.tenant_id = plataforma.tenant_referencia()
    AND p.provedor = v_prov
    AND p.deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'provedor de IA não encontrado'
      USING ERRCODE = 'no_data_found', DETAIL = 'provedor_nao_encontrado';
  END IF;

  IF coalesce(p_ativo, false) AND v_atual.chave_cifrada IS NULL THEN
    RAISE EXCEPTION 'cadastre a chave de API antes de ativar o provedor'
      USING ERRCODE = 'MXA10', DETAIL = 'ia_sem_chave';
  END IF;

  IF coalesce(p_ativo, false) THEN
    UPDATE plataforma.ia_provedor
       SET ativo = false,
           alterado_por_sa_id = v_sa
     WHERE tenant_id = plataforma.tenant_referencia()
       AND deleted_at IS NULL
       AND plataforma.ia_provedor.provedor <> v_prov
       AND plataforma.ia_provedor.ativo = true;
  END IF;

  UPDATE plataforma.ia_provedor
     SET ativo = coalesce(p_ativo, false),
         alterado_por_sa_id = v_sa
   WHERE plataforma.ia_provedor.id = v_atual.id;

  PERFORM plataforma.auditar_superadmin(
    plataforma.tenant_referencia(),
    v_sa,
    'plataforma.ia.provedor_ativar',
    'ia_provedor',
    v_atual.id,
    NULL,
    jsonb_build_object('provedor', v_prov, 'ativo', coalesce(p_ativo, false)),
    p_request_id
  );

  RETURN QUERY
  SELECT
    p.id,
    p.provedor,
    p.modelo_padrao,
    p.ativo,
    (p.chave_cifrada IS NOT NULL) AS tem_chave,
    p.chave_prefixo,
    p.testado_em,
    p.ultimo_teste_ok,
    p.ultimo_teste_mensagem,
    p.updated_at
  FROM plataforma.ia_provedor p
  WHERE p.id = v_atual.id;
END $$;
COMMENT ON FUNCTION plataforma.ia_provedor_definir_ativo(text, boolean, text) IS
  'Portal /plataforma/ia (0140): ativa ou desativa provedor de IA (exclusivo, exigindo chave ao ativar). Exige Master. Só macuxierp_config.';

-- 2.4 Obter registro com cifra (uso exclusivo da API no servidor para testar conexão).
CREATE OR REPLACE FUNCTION plataforma.ia_provedor_obter_segredo(p_provedor text)
  RETURNS TABLE (
    id uuid,
    provedor text,
    modelo_padrao text,
    ativo boolean,
    chave_cifrada bytea,
    chave_versao smallint,
    chave_prefixo text
  )
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_prov text := lower(btrim(coalesce(p_provedor, '')));
BEGIN
  PERFORM plataforma.exigir_perfil_master();

  IF v_prov NOT IN ('claude', 'chatgpt', 'gemini') THEN
    RAISE EXCEPTION 'provedor de IA inválido'
      USING ERRCODE = 'check_violation', DETAIL = 'provedor_invalido';
  END IF;

  RETURN QUERY
  SELECT
    p.id,
    p.provedor,
    p.modelo_padrao,
    p.ativo,
    p.chave_cifrada,
    p.chave_versao,
    p.chave_prefixo
  FROM plataforma.ia_provedor p
  WHERE p.tenant_id = plataforma.tenant_referencia()
    AND p.provedor = v_prov
    AND p.deleted_at IS NULL;
END $$;
COMMENT ON FUNCTION plataforma.ia_provedor_obter_segredo(text) IS
  'Portal /plataforma/ia (0140): lê a chave cifrada de um provedor exclusivamente no servidor para teste de conexão. Exige Master. Só macuxierp_config.';

-- 2.5 Registrar resultado do teste de conexão.
CREATE OR REPLACE FUNCTION plataforma.ia_provedor_registrar_teste(
  p_provedor text,
  p_ok boolean,
  p_mensagem text,
  p_request_id text DEFAULT NULL
) RETURNS TABLE (
    id uuid,
    provedor text,
    modelo_padrao text,
    ativo boolean,
    tem_chave boolean,
    chave_prefixo text,
    testado_em timestamptz,
    ultimo_teste_ok boolean,
    ultimo_teste_mensagem text,
    updated_at timestamptz
  )
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_perfil_master();
  v_prov text := lower(btrim(coalesce(p_provedor, '')));
  v_msg text := left(btrim(coalesce(p_mensagem, '')), 240);
  v_id uuid;
BEGIN
  IF v_prov NOT IN ('claude', 'chatgpt', 'gemini') THEN
    RAISE EXCEPTION 'provedor de IA inválido'
      USING ERRCODE = 'check_violation', DETAIL = 'provedor_invalido';
  END IF;

  UPDATE plataforma.ia_provedor
     SET testado_em = now(),
         ultimo_teste_ok = coalesce(p_ok, false),
         ultimo_teste_mensagem = NULLIF(v_msg, ''),
         alterado_por_sa_id = v_sa
   WHERE tenant_id = plataforma.tenant_referencia()
     AND plataforma.ia_provedor.provedor = v_prov
     AND deleted_at IS NULL
  RETURNING plataforma.ia_provedor.id INTO v_id;

  IF v_id IS NULL THEN
    RAISE EXCEPTION 'provedor de IA não encontrado'
      USING ERRCODE = 'no_data_found', DETAIL = 'provedor_nao_encontrado';
  END IF;

  PERFORM plataforma.auditar_superadmin(
    plataforma.tenant_referencia(),
    v_sa,
    'plataforma.ia.provedor_testar',
    'ia_provedor',
    v_id,
    NULL,
    jsonb_build_object('provedor', v_prov, 'ok', coalesce(p_ok, false)),
    p_request_id
  );

  RETURN QUERY
  SELECT
    p.id,
    p.provedor,
    p.modelo_padrao,
    p.ativo,
    (p.chave_cifrada IS NOT NULL) AS tem_chave,
    p.chave_prefixo,
    p.testado_em,
    p.ultimo_teste_ok,
    p.ultimo_teste_mensagem,
    p.updated_at
  FROM plataforma.ia_provedor p
  WHERE p.id = v_id;
END $$;
COMMENT ON FUNCTION plataforma.ia_provedor_registrar_teste(text, boolean, text, text) IS
  'Portal /plataforma/ia (0140): registra timestamp e status do último teste de conexão do provedor. Exige Master. Só macuxierp_config.';

-- 2.6 Revogar chave de API (zera cifra via gatilho e desativa o provedor).
CREATE OR REPLACE FUNCTION plataforma.ia_provedor_revogar(
  p_provedor text,
  p_request_id text DEFAULT NULL
) RETURNS TABLE (
    id uuid,
    provedor text,
    modelo_padrao text,
    ativo boolean,
    tem_chave boolean,
    chave_prefixo text,
    testado_em timestamptz,
    ultimo_teste_ok boolean,
    ultimo_teste_mensagem text,
    updated_at timestamptz
  )
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_perfil_master();
  v_prov text := lower(btrim(coalesce(p_provedor, '')));
  v_id uuid;
BEGIN
  IF v_prov NOT IN ('claude', 'chatgpt', 'gemini') THEN
    RAISE EXCEPTION 'provedor de IA inválido'
      USING ERRCODE = 'check_violation', DETAIL = 'provedor_invalido';
  END IF;

  UPDATE plataforma.ia_provedor
     SET chave_revogada_em = now(),
         ativo = false,
         testado_em = NULL,
         ultimo_teste_ok = NULL,
         ultimo_teste_mensagem = NULL,
         alterado_por_sa_id = v_sa
   WHERE tenant_id = plataforma.tenant_referencia()
     AND plataforma.ia_provedor.provedor = v_prov
     AND deleted_at IS NULL
  RETURNING plataforma.ia_provedor.id INTO v_id;

  IF v_id IS NULL THEN
    RAISE EXCEPTION 'provedor de IA não encontrado'
      USING ERRCODE = 'no_data_found', DETAIL = 'provedor_nao_encontrado';
  END IF;

  PERFORM plataforma.auditar_superadmin(
    plataforma.tenant_referencia(),
    v_sa,
    'plataforma.ia.provedor_revogar',
    'ia_provedor',
    v_id,
    NULL,
    jsonb_build_object('provedor', v_prov),
    p_request_id
  );

  RETURN QUERY
  SELECT
    p.id,
    p.provedor,
    p.modelo_padrao,
    p.ativo,
    (p.chave_cifrada IS NOT NULL) AS tem_chave,
    p.chave_prefixo,
    p.testado_em,
    p.ultimo_teste_ok,
    p.ultimo_teste_mensagem,
    p.updated_at
  FROM plataforma.ia_provedor p
  WHERE p.id = v_id;
END $$;
COMMENT ON FUNCTION plataforma.ia_provedor_revogar(text, text) IS
  'Portal /plataforma/ia (0140): revoga a chave cifrada de um provedor (gatilho zera bytea/versão/prefixo) e desativa. Exige Master. Só macuxierp_config.';

-- Privilégios estritos das funções: APENAS macuxierp_config.
REVOKE ALL ON FUNCTION plataforma.ia_provedores_listar() FROM PUBLIC, macuxierp_app, macuxierp_worker, macuxierp_leitura;
REVOKE ALL ON FUNCTION plataforma.ia_provedor_salvar(text, text, bytea, text, boolean, text) FROM PUBLIC, macuxierp_app, macuxierp_worker, macuxierp_leitura;
REVOKE ALL ON FUNCTION plataforma.ia_provedor_definir_ativo(text, boolean, text) FROM PUBLIC, macuxierp_app, macuxierp_worker, macuxierp_leitura;
REVOKE ALL ON FUNCTION plataforma.ia_provedor_obter_segredo(text) FROM PUBLIC, macuxierp_app, macuxierp_worker, macuxierp_leitura;
REVOKE ALL ON FUNCTION plataforma.ia_provedor_registrar_teste(text, boolean, text, text) FROM PUBLIC, macuxierp_app, macuxierp_worker, macuxierp_leitura;
REVOKE ALL ON FUNCTION plataforma.ia_provedor_revogar(text, text) FROM PUBLIC, macuxierp_app, macuxierp_worker, macuxierp_leitura;

GRANT EXECUTE ON FUNCTION plataforma.ia_provedores_listar() TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.ia_provedor_salvar(text, text, bytea, text, boolean, text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.ia_provedor_definir_ativo(text, boolean, text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.ia_provedor_obter_segredo(text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.ia_provedor_registrar_teste(text, boolean, text, text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.ia_provedor_revogar(text, text) TO macuxierp_config;
