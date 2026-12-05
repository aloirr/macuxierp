-- 0130 — Telemetria, auditoria e snapshot de Superadmin para o módulo `/plataforma › Banco de Dados`
-- (Frente D, ADR 0028, RF-BD-01..12, RN-BD-01, RN-BD-09, RN-BD-13).
-- Aditiva e reexecutável: só CREATE OR REPLACE FUNCTION, COMMENT ON e REVOKE/GRANT.
-- Todas as funções exigem exclusivamente o perfil Master (`plataforma.exigir_perfil_master()` → MXS01/MXS13)
-- e concedem EXECUTE apenas ao papel `macuxierp_config` (sem GRANT em tabela).

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Telemetria SQL de monitoramento (lista fechada, leitura apenas do banco atual).
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION plataforma.bd_monitoramento() RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_banco text := current_database();
  v_versao text := current_setting('server_version');
  v_tamanho bigint := pg_database_size(current_database());
  v_conexoes_ativas integer;
  v_conexoes_totais integer;
  v_conexoes_max integer := current_setting('max_connections')::integer;
  v_tls_ativo boolean := false;
  v_tls_versao text := NULL;
  v_migracao jsonb := NULL;
  v_tabelas jsonb := '[]'::jsonb;
  v_papeis jsonb := '[]'::jsonb;
BEGIN
  PERFORM plataforma.exigir_perfil_master();

  SELECT
    count(*) FILTER (WHERE a.state = 'active')::integer,
    count(*)::integer
  INTO v_conexoes_ativas, v_conexoes_totais
  FROM pg_catalog.pg_stat_activity a
  WHERE a.datname = v_banco;

  SELECT coalesce(s.ssl, false), s.version
  INTO v_tls_ativo, v_tls_versao
  FROM pg_catalog.pg_stat_ssl s
  WHERE s.pid = pg_catalog.pg_backend_pid();

  SELECT jsonb_build_object(
    'nome', m.nome,
    'aplicada_em', to_char(m.aplicada_em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  )
  INTO v_migracao
  FROM controle.migracao m
  ORDER BY m.nome DESC
  LIMIT 1;

  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'schema', t.schema_nome,
        'tabela', t.tabela_nome,
        'tamanho_bytes', t.tamanho_bytes,
        'linhas_estimadas', t.linhas_estimadas
      )
      ORDER BY t.tamanho_bytes DESC, t.schema_nome ASC, t.tabela_nome ASC
    ),
    '[]'::jsonb
  )
  INTO v_tabelas
  FROM (
    SELECT
      n.nspname AS schema_nome,
      c.relname AS tabela_nome,
      pg_catalog.pg_total_relation_size(c.oid)::bigint AS tamanho_bytes,
      greatest(c.reltuples::bigint, 0) AS linhas_estimadas
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r', 'p')
      AND n.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast')
      AND n.nspname NOT LIKE 'pg_temp_%'
      AND n.nspname NOT LIKE 'pg_toast_temp_%'
    ORDER BY pg_catalog.pg_total_relation_size(c.oid) DESC, n.nspname ASC, c.relname ASC
    LIMIT 15
  ) t;

  WITH RECURSIVE
    alvos(papel) AS (
      VALUES
        ('macuxierp_app'),
        ('macuxierp_worker'),
        ('macuxierp_leitura'),
        ('macuxierp_config')
    ),
    cadeia(membro, papel) AS (
      SELECT m.member, m.roleid
      FROM pg_catalog.pg_auth_members m
      UNION
      SELECT c.membro, m.roleid
      FROM cadeia c
      JOIN pg_catalog.pg_auth_members m ON m.member = c.papel
    ),
    cruzados AS (
      SELECT DISTINCT a.rolname AS papel_membro
      FROM cadeia c
      JOIN pg_catalog.pg_roles a ON a.oid = c.membro
      JOIN pg_catalog.pg_roles b ON b.oid = c.papel
      WHERE a.rolname <> b.rolname
        AND (
          (
            a.rolname IN ('macuxierp_app', 'macuxierp_worker', 'macuxierp_leitura')
            AND b.rolname IN ('macuxierp_app', 'macuxierp_worker', 'macuxierp_leitura')
          )
          OR (
            a.rolname = 'macuxierp_config'
            AND b.rolname IN ('macuxierp_app', 'macuxierp_worker', 'macuxierp_leitura')
          )
          OR (
            a.rolname IN ('macuxierp_worker', 'macuxierp_leitura')
            AND b.rolname = 'macuxierp_config'
          )
        )
    )
  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'papel', al.papel,
        'existe', (r.oid IS NOT NULL),
        'login', coalesce(r.rolcanlogin, false),
        'superuser', coalesce(r.rolsuper, false),
        'bypassrls', coalesce(r.rolbypassrls, false),
        'createdb', coalesce(r.rolcreatedb, false),
        'createrole', coalesce(r.rolcreaterole, false),
        'membro_cruzado', (cz.papel_membro IS NOT NULL),
        'integro', (
          r.oid IS NOT NULL
          AND r.rolcanlogin
          AND NOT r.rolsuper
          AND NOT r.rolbypassrls
          AND NOT r.rolcreatedb
          AND NOT r.rolcreaterole
          AND cz.papel_membro IS NULL
        )
      )
      ORDER BY al.papel ASC
    ),
    '[]'::jsonb
  )
  INTO v_papeis
  FROM alvos al
  LEFT JOIN pg_catalog.pg_roles r ON r.rolname = al.papel
  LEFT JOIN cruzados cz ON cz.papel_membro = al.papel;

  RETURN jsonb_build_object(
    'banco', v_banco,
    'versao_pg', v_versao,
    'tamanho_bytes', v_tamanho,
    'conexoes_ativas', coalesce(v_conexoes_ativas, 0),
    'conexoes_totais', coalesce(v_conexoes_totais, 0),
    'conexoes_maximas', v_conexoes_max,
    'tls_ativo', coalesce(v_tls_ativo, false),
    'tls_versao', v_tls_versao,
    'ultima_migracao', v_migracao,
    'maiores_tabelas', v_tabelas,
    'papeis', v_papeis
  );
END $$;
COMMENT ON FUNCTION plataforma.bd_monitoramento() IS
  'Portal /config (0130, Frente D, ADR 0028): devolve telemetria de monitoramento do banco atual (versão PG, tamanho, conexões, TLS da conexão atual, última migração, até 15 maiores tabelas dos schemas da aplicação e integridade dos 4 papéis macuxierp_*). Exige Master via exigir_perfil_master() (MXS01/MXS13). Nunca retorna senhas nem strings de conexão. Só macuxierp_config.';

REVOKE ALL ON FUNCTION plataforma.bd_monitoramento() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION plataforma.bd_monitoramento() TO macuxierp_config;

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Auditoria das operações de Banco de Dados (lista fechada + proteção contra segredos).
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION plataforma.bd_auditar(
  p_acao text,
  p_detalhes jsonb,
  p_request_id text
) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_perfil_master();
  v_detalhes jsonb := coalesce(p_detalhes, '{}'::jsonb);
  v_texto text;
  v_chave text;
BEGIN
  IF p_acao IS NULL OR p_acao NOT IN (
    'plataforma.banco.status',
    'plataforma.banco.testar',
    'plataforma.banco.preparar',
    'plataforma.banco.copiar',
    'plataforma.banco.ativar',
    'plataforma.banco.reverter',
    'plataforma.banco.rollback'
  ) THEN
    RAISE EXCEPTION 'ação de banco de dados fora da lista fechada'
      USING ERRCODE = 'check_violation', DETAIL = 'acao_invalida';
  END IF;

  IF jsonb_typeof(v_detalhes) <> 'object' THEN
    RAISE EXCEPTION 'detalhes de auditoria devem ser objeto JSON'
      USING ERRCODE = 'check_violation', DETAIL = 'detalhes_invalidos';
  END IF;

  -- Defesa em profundidade (Regra 9 / RN-BD-13): recusa chaves ou valores que aparentem segredos.
  FOR v_chave IN SELECT k FROM jsonb_object_keys(v_detalhes) AS k LOOP
    IF lower(v_chave) ~ '(senha|password|secret|segredo|token|chave|ca_pem|private_key|dsn|connection_string|pgpassword)' THEN
      RAISE EXCEPTION 'detalhes de auditoria contêm campo sensível'
        USING ERRCODE = 'check_violation', DETAIL = 'detalhes_sensiveis';
    END IF;
  END LOOP;

  v_texto := v_detalhes::text;
  IF v_texto ~* '(postgres(ql)?://|BEGIN[[:space:]]+[A-Z0-9 ]*PRIVATE KEY|PGPASSWORD=)' THEN
    RAISE EXCEPTION 'detalhes de auditoria contêm conteúdo sensível'
      USING ERRCODE = 'check_violation', DETAIL = 'detalhes_sensiveis';
  END IF;

  PERFORM plataforma.auditar_superadmin(
    plataforma.tenant_referencia(),
    v_sa,
    p_acao,
    'banco_dados',
    v_sa,
    NULL,
    v_detalhes,
    p_request_id
  );
END $$;
COMMENT ON FUNCTION plataforma.bd_auditar(text, jsonb, text) IS
  'Portal /config (0130, Frente D, ADR 0028): grava auditoria das operações de gestão de banco de dados no tenant de referência. Exige Master (exigir_perfil_master), valida lista fechada de ações plataforma.banco.* e recusa qualquer chave/conteúdo sensível (Regra 9 / RN-BD-13). Só macuxierp_config.';

REVOKE ALL ON FUNCTION plataforma.bd_auditar(text, jsonb, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION plataforma.bd_auditar(text, jsonb, text) TO macuxierp_config;

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Snapshot da conta Master autenticada para o modo de preparo "apenas conta Superadmin atual" (RN-BD-09).
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION plataforma.bd_snapshot_superadmin()
  RETURNS TABLE (
    id uuid,
    email text,
    nome text,
    senha_hash text,
    perfil text,
    ativo boolean,
    deve_trocar_senha boolean,
    totp_segredo_cifrado bytea,
    totp_ativado_em timestamptz,
    totp_ultimo_passo bigint,
    recuperacao_hashes text[]
  )
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_perfil_master();
BEGIN
  RETURN QUERY
  SELECT
    s.id,
    s.email,
    s.nome,
    s.senha_hash,
    s.perfil,
    s.ativo,
    s.deve_trocar_senha,
    s.totp_segredo_cifrado,
    s.totp_ativado_em,
    s.totp_ultimo_passo,
    s.recuperacao_hashes
  FROM plataforma.superadmin s
  WHERE s.id = v_sa
    AND s.ativo
    AND s.deleted_at IS NULL;
END $$;
COMMENT ON FUNCTION plataforma.bd_snapshot_superadmin() IS
  'Portal /config (0130, Frente D, ADR 0028, RN-BD-09): devolve exclusivamente o registro do Master autenticado (com hashes e TOTP já cifrado) para replicação local no macuxi-dbctl ao preparar um banco zerado. Nunca expor em HTTP ou logs. Só macuxierp_config.';

REVOKE ALL ON FUNCTION plataforma.bd_snapshot_superadmin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION plataforma.bd_snapshot_superadmin() TO macuxierp_config;

-- ---------------------------------------------------------------------------------------------------------------
-- Rollback (numa transação, depois de retirar o consumidor da API):
--   DROP FUNCTION IF EXISTS plataforma.bd_snapshot_superadmin();
--   DROP FUNCTION IF EXISTS plataforma.bd_auditar(text, jsonb, text);
--   DROP FUNCTION IF EXISTS plataforma.bd_monitoramento();
-- ---------------------------------------------------------------------------------------------------------------
