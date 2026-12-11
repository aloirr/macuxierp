-- ===============================================================================================================
-- 0152 — Duas correções de produção no portal Plataforma:
-- 1) Filtra usuários sem e-mail válido (ex.: vendedores sem acesso com email = NULL da 0102/0104/0151) em
--    `plataforma.contas_unificadas_listar()` (0146) e `plataforma.identidade_listar_contas_hub()` (0147),
--    evitando crash HTTP 500 em `Plataforma › Contas` e `Plataforma › E-mail` (usuários elegíveis).
-- 2) Atualiza o link e a descrição do registro padrão `simulador-thathyany` em `plataforma.programa_repositorio`
--    do arquivo antigo `MacuxiSimulador-python.zip` (404 desde a unificação do pacote) para o pacote oficial
--    único `MacuxiSimulador.zip` (v1.0.22+, contendo .exe + .bat + Python + mockup-data).
--
-- Aditiva e 100% idempotente.
-- ===============================================================================================================

SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION plataforma.contas_unificadas_listar() RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_contas jsonb;
  v_empresas jsonb;
BEGIN
  PERFORM plataforma.exigir_superadmin();

  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'usuario_id', u.id,
      'nome', u.nome,
      'email', lower(btrim(u.email)),
      'tenant_id', u.tenant_id,
      'empresa_nome', t.nome,
      'slug_subdominio', t.slug_subdominio,
      'erp_ativo', u.ativo,
      'erp_perfil', u.perfil,
      'erp_modulos', coalesce((
        SELECT jsonb_agg(tm.modulo ORDER BY tm.modulo)
          FROM plataforma.tenant_modulo tm
         WHERE tm.tenant_id = u.tenant_id
           AND tm.ativo
           AND tm.deleted_at IS NULL
           AND (tm.valido_ate IS NULL OR tm.valido_ate > now())
      ), '[]'::jsonb),
      'email_corporativo_ativo', coalesce(mc.ativa, false),
      'mail_conta_id', mc.id,
      'mail_totp_status', CASE
        WHEN mc.totp_ativo THEN 'ativo'
        WHEN mc.totp_pendente THEN 'pendente'
        ELSE 'desligado'
      END,
      'mail_cargo', coalesce(mc.cargo, ''),
      'mail_email_secundario', mc.email_secundario,
      'ativo', u.ativo
    ) ORDER BY lower(t.nome) ASC, lower(u.nome) ASC
  ), '[]'::jsonb)
  INTO v_contas
  FROM plataforma.usuario u
  JOIN plataforma.tenant t ON t.id = u.tenant_id AND t.deleted_at IS NULL
  LEFT JOIN mail.conta mc ON lower(mc.email) = lower(btrim(u.email)) AND mc.deleted_at IS NULL
  WHERE u.deleted_at IS NULL
    AND t.slug <> 'referencia'
    AND u.email IS NOT NULL
    AND btrim(u.email) <> ''
    AND lower(btrim(u.email)) NOT LIKE '%@sem-email.invalid'
    AND btrim(u.email) ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$';

  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'id', t.id,
      'nome', t.nome,
      'slug_subdominio', t.slug_subdominio,
      'situacao', t.situacao,
      'modulos_erp', coalesce((
        SELECT jsonb_agg(tm.modulo ORDER BY tm.modulo)
          FROM plataforma.tenant_modulo tm
         WHERE tm.tenant_id = t.id
           AND tm.ativo
           AND tm.deleted_at IS NULL
           AND (tm.valido_ate IS NULL OR tm.valido_ate > now())
      ), '[]'::jsonb)
    ) ORDER BY lower(t.nome) ASC
  ), '[]'::jsonb)
  INTO v_empresas
  FROM plataforma.tenant t
  WHERE t.deleted_at IS NULL
    AND t.slug <> 'referencia';

  RETURN jsonb_build_object(
    'contas', v_contas,
    'empresas', v_empresas
  );
END $$;

REVOKE ALL ON FUNCTION plataforma.contas_unificadas_listar() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION plataforma.contas_unificadas_listar() TO macuxierp_config;

COMMENT ON FUNCTION plataforma.contas_unificadas_listar() IS
  'Painel Unificado Plataforma › Contas (0146; 0152 filtra usuários sem e-mail válido, como vendedores sem acesso com email IS NULL): lista contas com e-mail válido e empresas do ERP. Só macuxierp_config.';

CREATE OR REPLACE FUNCTION plataforma.identidade_listar_contas_hub() RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_contas jsonb;
  v_empresas jsonb;
BEGIN
  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'usuario_id', u.id,
      'nome', u.nome,
      'email', lower(btrim(u.email)),
      'tenant_id', u.tenant_id,
      'empresa_nome', t.nome,
      'slug_subdominio', t.slug_subdominio,
      'erp_ativo', u.ativo,
      'erp_perfil', u.perfil,
      'erp_modulos', coalesce((
        SELECT jsonb_agg(tm.modulo ORDER BY tm.modulo)
          FROM plataforma.tenant_modulo tm
         WHERE tm.tenant_id = u.tenant_id
           AND tm.ativo
           AND tm.deleted_at IS NULL
           AND (tm.valido_ate IS NULL OR tm.valido_ate > now())
      ), '[]'::jsonb),
      'email_corporativo_ativo', coalesce(mc.ativa, false),
      'mail_conta_id', mc.id,
      'ativo', u.ativo
    ) ORDER BY lower(t.nome), lower(u.nome)
  ), '[]'::jsonb)
  INTO v_contas
  FROM plataforma.usuario u
  JOIN plataforma.tenant t ON t.id = u.tenant_id AND t.deleted_at IS NULL
  LEFT JOIN mail.conta mc ON lower(mc.email) = lower(btrim(u.email)) AND mc.deleted_at IS NULL
  WHERE u.deleted_at IS NULL
    AND t.slug <> 'referencia'
    AND u.email IS NOT NULL
    AND btrim(u.email) <> ''
    AND lower(btrim(u.email)) NOT LIKE '%@sem-email.invalid'
    AND btrim(u.email) ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$';

  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'id', t.id,
      'nome', t.nome,
      'slug_subdominio', t.slug_subdominio,
      'situacao', t.situacao,
      'modulos_erp', coalesce((
        SELECT jsonb_agg(tm.modulo ORDER BY tm.modulo)
          FROM plataforma.tenant_modulo tm
         WHERE tm.tenant_id = t.id
           AND tm.ativo
           AND tm.deleted_at IS NULL
           AND (tm.valido_ate IS NULL OR tm.valido_ate > now())
      ), '[]'::jsonb)
    ) ORDER BY lower(t.nome)
  ), '[]'::jsonb)
  INTO v_empresas
  FROM plataforma.tenant t
  WHERE t.deleted_at IS NULL
    AND t.slug <> 'referencia';

  RETURN jsonb_build_object(
    'contas', v_contas,
    'empresas', v_empresas
  );
END $$;

REVOKE ALL ON FUNCTION plataforma.identidade_listar_contas_hub() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION plataforma.identidade_listar_contas_hub() TO macuxierp_app, macuxierp_config;

COMMENT ON FUNCTION plataforma.identidade_listar_contas_hub() IS
  'Hub de Identidades ERP ↔ FDV (0147; 0152 filtra usuários sem e-mail válido, como vendedores sem acesso com email IS NULL): lista contas com e-mail válido e empresas do ERP para consolidação no FDV.';

-- 2) Atualiza URL de download do Simulador Macuxi (`MacuxiSimulador-python.zip` -> `MacuxiSimulador.zip`) e fallback `v1.0.22`
UPDATE plataforma.programa_repositorio
   SET url_download = 'https://github.com/aloirr/macuxifdv-simulador/releases/latest/download/MacuxiSimulador.zip',
       descricao = 'Simulador do banco do cliente (Windows .exe + Python) para testes e demonstrações da API REST v1 (86 endpoints).',
       versao = CASE
         WHEN versao ~ '^v1\.0\.([0-9]|1[0-9]|2[01])$' THEN 'v1.0.22'
         ELSE versao
       END,
       updated_at = now()
 WHERE slug = 'simulador-thathyany'
   AND deleted_at IS NULL
   AND (
     url_download = 'https://github.com/aloirr/macuxifdv-simulador/releases/latest/download/MacuxiSimulador-python.zip'
     OR versao ~ '^v1\.0\.([0-9]|1[0-9]|2[01])$'
   );
