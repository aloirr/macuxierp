-- ===============================================================================================================
-- 0147 — Funções SECURITY DEFINER para Hub de Identidades ERP ↔ FDV sob RLS (T-0238)
--
-- O papel `macuxierp_app` (usado pelo Hub HMAC `/v1/identidades/*`) tem RLS ativo em `plataforma.tenant` e
-- `plataforma.usuario`. Estas duas funções SECURITY DEFINER permitem:
-- 1) resolver `tenant_id` pelo `slug_subdominio` normalizado;
-- 2) listar contas e empresas do ERP para consolidação no Painel Unificado `Plataforma › Contas` do FDV.
-- ===============================================================================================================

CREATE OR REPLACE FUNCTION plataforma.identidade_tenant_por_subdominio(p_slug_subdominio text) RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT t.id
    FROM plataforma.tenant t
   WHERE lower(t.slug_subdominio) = lower(btrim(coalesce(p_slug_subdominio, '')))
     AND t.deleted_at IS NULL
     AND t.slug <> 'referencia'
   LIMIT 1
$$;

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
      'email', u.email,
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
  LEFT JOIN mail.conta mc ON lower(mc.email) = lower(u.email) AND mc.deleted_at IS NULL
  WHERE u.deleted_at IS NULL
    AND t.slug <> 'referencia';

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

  RETURN jsonb_build_object('contas', v_contas, 'empresas', v_empresas);
END $$;

REVOKE ALL ON FUNCTION plataforma.identidade_tenant_por_subdominio(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.identidade_listar_contas_hub() FROM PUBLIC;

GRANT EXECUTE ON FUNCTION plataforma.identidade_tenant_por_subdominio(text) TO macuxierp_app, macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.identidade_listar_contas_hub() TO macuxierp_app, macuxierp_config;
