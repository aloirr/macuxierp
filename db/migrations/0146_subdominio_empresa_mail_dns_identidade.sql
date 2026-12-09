-- 0146 — Subdomínio único por empresa, provisionamento DNS em `mail`, identidade única ERP ↔ FDV e Painel Unificado `Plataforma › Contas` (T-0238).
-- Aditiva e reexecutável: ADD COLUMN IF NOT EXISTS, CREATE TABLE/INDEX IF NOT EXISTS, CREATE OR REPLACE FUNCTION,
-- DROP POLICY/TRIGGER IF EXISTS e REVOKE/GRANT explícitos.
-- Padrão 0144: nenhuma tabela usa FORCE ROW LEVEL SECURITY (somente ENABLE ROW LEVEL SECURITY).

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Subdomínio único por empresa (`plataforma.tenant.slug_subdominio`)
-- ---------------------------------------------------------------------------------------------------------------
ALTER TABLE plataforma.tenant
  ADD COLUMN IF NOT EXISTS slug_subdominio text;

-- Função auxiliar pura para derivar um subdomínio válido (a-z, 0-9, hífen, 2..32 chars, fora da lista reservada)
CREATE OR REPLACE FUNCTION plataforma.normalizar_slug_subdominio(p_texto text) RETURNS text
  LANGUAGE plpgsql IMMUTABLE
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_limpo text;
BEGIN
  IF p_texto IS NULL THEN
    RETURN NULL;
  END IF;
  v_limpo := lower(btrim(p_texto));
  -- Remove acentos comuns em português sem depender da extensão unaccent
  v_limpo := translate(
    v_limpo,
    'áàâãäéèêëíìîïóòôõöúùûüçñýÿ',
    'aaaaaeeeeiiiiooooouuuucnyy'
  );
  v_limpo := regexp_replace(v_limpo, '[^a-z0-9]+', '-', 'g');
  v_limpo := regexp_replace(v_limpo, '^-+|-+$', '', 'g');
  v_limpo := left(v_limpo, 32);
  v_limpo := regexp_replace(v_limpo, '-+$', '', 'g');
  IF v_limpo = '' OR length(v_limpo) < 2 THEN
    RETURN NULL;
  END IF;
  RETURN v_limpo;
END $$;

COMMENT ON FUNCTION plataforma.normalizar_slug_subdominio(text) IS
  'Helper imutável (0146, T-0238): normaliza nome/slug para subdomínio DNS válido (2..32 chars, [a-z0-9-]).';

-- Backfill seguro de slug_subdominio para empresas existentes (fora tenant de referência e excluídas)
DO $$
DECLARE
  r record;
  v_base text;
  v_cand text;
  v_seq integer;
  v_reservados constant text[] := ARRAY[
    'erp', 'fdv', 'api', 'bko', 'config', 'mail', 'biblioteca', 'www', 'send', 'links',
    'macuxi', 'referencia', 'plataforma'
  ];
BEGIN
  FOR r IN
    SELECT t.id, t.slug, t.nome
      FROM plataforma.tenant t
     WHERE t.deleted_at IS NULL
       AND t.slug <> 'referencia'
       AND t.slug_subdominio IS NULL
     ORDER BY t.created_at, t.id
  LOOP
    v_base := plataforma.normalizar_slug_subdominio(r.slug);
    IF v_base IS NULL OR v_base = ANY (v_reservados) THEN
      v_base := plataforma.normalizar_slug_subdominio(r.nome);
    END IF;
    IF v_base IS NULL OR v_base = ANY (v_reservados) THEN
      v_base := 'emp-' || substr(replace(r.id::text, '-', ''), 1, 8);
    END IF;

    v_cand := v_base;
    v_seq := 2;
    WHILE v_cand = ANY (v_reservados)
       OR EXISTS (
         SELECT 1 FROM plataforma.tenant x
          WHERE x.deleted_at IS NULL
            AND x.id <> r.id
            AND lower(x.slug_subdominio) = v_cand
       ) LOOP
      v_cand := left(v_base, greatest(2, 32 - length(v_seq::text) - 1)) || '-' || v_seq::text;
      v_seq := v_seq + 1;
    END LOOP;

    UPDATE plataforma.tenant
       SET slug_subdominio = v_cand
     WHERE id = r.id;
  END LOOP;
END $$;

ALTER TABLE plataforma.tenant
  DROP CONSTRAINT IF EXISTS tenant_slug_subdominio_formato,
  ADD CONSTRAINT tenant_slug_subdominio_formato
    CHECK (
      slug_subdominio IS NULL
      OR (
        slug_subdominio = lower(btrim(slug_subdominio))
        AND slug_subdominio ~ '^[a-z0-9]([a-z0-9-]{0,30}[a-z0-9])?$'
        AND slug_subdominio NOT IN (
          'erp', 'fdv', 'api', 'bko', 'config', 'mail', 'biblioteca', 'www', 'send', 'links',
          'macuxi', 'referencia', 'plataforma'
        )
      )
    );

CREATE UNIQUE INDEX IF NOT EXISTS tenant_slug_subdominio_uq
  ON plataforma.tenant (lower(slug_subdominio))
  WHERE deleted_at IS NULL AND slug_subdominio IS NOT NULL;

COMMENT ON COLUMN plataforma.tenant.slug_subdominio IS
  'Subdomínio único da empresa sob macuxifdv.com.br (<usuario>@<slug_subdominio>.macuxifdv.com.br); nulo apenas na empresa de referência/legado. T-0238 (0146).';

-- Amplia empresa_json com slug_subdominio (mesma assinatura; 100% retrocompatível)
CREATE OR REPLACE FUNCTION plataforma.empresa_json(p_id uuid) RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT jsonb_build_object(
    'id', t.id, 'slug', t.slug, 'slug_subdominio', t.slug_subdominio, 'nome', t.nome, 'fuso', t.fuso, 'situacao', t.situacao,
    'razao_social', e.razao_social, 'cnpj', e.cnpj::text,
    'cidade', f.cidade, 'uf', f.uf,
    'modulos', plataforma.licencas_json(t.id),
    'tem_fdv', plataforma.modulo_licenciado(t.id, 'integracao-fdv'),
    'primeiro_admin', (SELECT jsonb_build_object('id', u.id, 'ativo', u.ativo,
                         'bloqueado', coalesce(u.bloqueado_ate > now(), false),
                         'email_mascarado', plataforma.mascarar_email(u.email))
                       FROM plataforma.usuario u WHERE u.id = plataforma.primeiro_admin(t.id)),
    'created_at', plataforma.instante_iso(t.created_at),
    'updated_at', plataforma.instante_iso(t.updated_at))
  FROM plataforma.tenant t
  LEFT JOIN LATERAL (
    SELECT ce.razao_social, ce.cnpj FROM core.empresa ce
    WHERE ce.tenant_id = t.id AND ce.deleted_at IS NULL
    ORDER BY ce.created_at, ce.id LIMIT 1
  ) e ON true
  LEFT JOIN LATERAL (
    SELECT cf.uf,
      (SELECT m.nome FROM cadastros.municipio m
       WHERE m.tenant_id = plataforma.tenant_referencia() AND m.codigo = cf.municipio_ibge AND m.deleted_at IS NULL
         AND m.vigencia_inicio <= current_date AND (m.vigencia_fim IS NULL OR m.vigencia_fim >= current_date)
       ORDER BY m.vigencia_inicio DESC LIMIT 1) AS cidade
    FROM cadastros.filial cf
    WHERE cf.tenant_id = t.id AND cf.padrao AND cf.deleted_at IS NULL
    ORDER BY cf.created_at, cf.id LIMIT 1
  ) f ON true
  WHERE t.id = p_id
$$;

-- Atualiza empresa_criar (mesma assinatura) para já derivar e gravar slug_subdominio válido
CREATE OR REPLACE FUNCTION plataforma.empresa_criar(p_slug text, p_nome text, p_fuso text, p_request_id text,
  p_uf text DEFAULT NULL)
  RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  v_slug text := lower(btrim(p_slug));
  v_uf text := lower(btrim(p_uf));
  v_fuso text := coalesce(nullif(btrim(p_fuso), ''), 'America/Manaus');
  v_id uuid := gen_random_uuid();
  v_base text;
  v_sub text;
  v_seq integer := 2;
  v_reservados constant text[] := ARRAY[
    'erp', 'fdv', 'api', 'bko', 'config', 'mail', 'biblioteca', 'www', 'send', 'links',
    'macuxi', 'referencia', 'plataforma'
  ];
BEGIN
  IF v_slug IN ('referencia', 'config', 'plataforma') THEN
    RAISE EXCEPTION 'slug reservado' USING ERRCODE = 'check_violation';
  END IF;
  IF v_slug = 'macuxi' THEN
    RAISE EXCEPTION 'slug reservado' USING ERRCODE = 'check_violation', DETAIL = 'codigo_reservado_superadmin';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names z WHERE z.name = v_fuso) THEN
    RAISE EXCEPTION 'fuso desconhecido' USING ERRCODE = 'check_violation';
  END IF;
  IF v_slug IS NOT NULL THEN
    IF v_uf IS NOT NULL AND (v_uf = '' OR left(v_slug, length(v_uf)) <> v_uf) THEN
      RAISE EXCEPTION 'uf difere do codigo' USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    v_slug := plataforma.sortear_slug(v_uf);
  END IF;

  v_base := plataforma.normalizar_slug_subdominio(p_nome);
  IF v_base IS NULL OR v_base = ANY (v_reservados) THEN
    v_base := plataforma.normalizar_slug_subdominio(v_slug);
  END IF;
  IF v_base IS NULL OR v_base = ANY (v_reservados) THEN
    v_base := 'emp-' || substr(replace(v_id::text, '-', ''), 1, 8);
  END IF;
  v_sub := v_base;
  WHILE v_sub = ANY (v_reservados)
     OR EXISTS (
       SELECT 1 FROM plataforma.tenant x
        WHERE x.deleted_at IS NULL AND lower(x.slug_subdominio) = v_sub
     ) LOOP
    v_sub := left(v_base, greatest(2, 32 - length(v_seq::text) - 1)) || '-' || v_seq::text;
    v_seq := v_seq + 1;
  END LOOP;

  INSERT INTO plataforma.tenant (id, tenant_id, slug, slug_subdominio, nome, fuso, situacao)
  VALUES (v_id, v_id, v_slug, v_sub, btrim(p_nome), v_fuso, 'ativo');
  INSERT INTO plataforma.tenant_modulo (tenant_id, modulo, ativo) VALUES (v_id, 'core', true);
  PERFORM plataforma.auditar_superadmin(v_id, v_sa, 'plataforma.empresa.criar', 'tenant', v_id, NULL,
    jsonb_build_object('slug', v_slug, 'slug_subdominio', v_sub, 'situacao', 'ativo', 'modulos', jsonb_build_array('core')), p_request_id);
  RETURN plataforma.empresa_json(v_id);
END $$;

CREATE OR REPLACE FUNCTION plataforma.empresa_definir_subdominio(
  p_id uuid,
  p_slug_subdominio text,
  p_request_id text
) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  v_sub text := lower(btrim(coalesce(p_slug_subdominio, '')));
  v_antes text;
  v_reservados constant text[] := ARRAY[
    'erp', 'fdv', 'api', 'bko', 'config', 'mail', 'biblioteca', 'www', 'send', 'links',
    'macuxi', 'referencia', 'plataforma'
  ];
BEGIN
  IF v_sub = '' OR v_sub !~ '^[a-z0-9]([a-z0-9-]{0,30}[a-z0-9])?$' THEN
    RAISE EXCEPTION 'subdomínio inválido' USING ERRCODE = 'check_violation', DETAIL = 'subdominio_invalido';
  END IF;
  IF v_sub = ANY (v_reservados) THEN
    RAISE EXCEPTION 'subdomínio reservado' USING ERRCODE = 'check_violation', DETAIL = 'subdominio_reservado';
  END IF;

  SELECT t.slug_subdominio INTO v_antes
    FROM plataforma.tenant t
   WHERE t.id = p_id AND t.deleted_at IS NULL AND t.slug <> 'referencia'
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'empresa não encontrada' USING ERRCODE = 'no_data_found';
  END IF;

  UPDATE plataforma.tenant
     SET slug_subdominio = v_sub
   WHERE id = p_id;

  PERFORM plataforma.auditar_superadmin(
    p_id, v_sa, 'plataforma.empresa.subdominio', 'tenant', p_id,
    jsonb_build_object('slug_subdominio', v_antes),
    jsonb_build_object('slug_subdominio', v_sub),
    p_request_id
  );
  RETURN plataforma.empresa_json(p_id);
END $$;

CREATE OR REPLACE FUNCTION plataforma.tenant_subdominio(p_tenant_id uuid DEFAULT NULL) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT t.slug_subdominio
    FROM plataforma.tenant t
   WHERE t.id = coalesce(p_tenant_id, plataforma.tenant_atual())
     AND t.deleted_at IS NULL
   LIMIT 1
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Schema `mail`: Token de API DNS, `mail.subdominio_empresa` e vínculo com empresa/cargo
-- ---------------------------------------------------------------------------------------------------------------
ALTER TABLE mail.config_resend
  ADD COLUMN IF NOT EXISTS dns_api_token_cifrado bytea,
  ADD COLUMN IF NOT EXISTS dns_api_token_mascara text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS dns_zone_id text;

ALTER TABLE mail.conta
  ADD COLUMN IF NOT EXISTS cargo text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS tenant_id uuid REFERENCES plataforma.tenant(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS mail_conta_tenant_idx
  ON mail.conta (tenant_id) WHERE tenant_id IS NOT NULL AND deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS mail.subdominio_empresa (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid REFERENCES plataforma.tenant(id) ON DELETE SET NULL,
  slug_subdominio text CHECK (
    slug_subdominio IS NULL
    OR (
      slug_subdominio = lower(btrim(slug_subdominio))
      AND slug_subdominio ~ '^[a-z0-9]([a-z0-9-]{0,30}[a-z0-9])?$'
      AND slug_subdominio NOT IN (
        'erp', 'fdv', 'api', 'bko', 'config', 'mail', 'biblioteca', 'www', 'send', 'links',
        'macuxi', 'referencia', 'plataforma'
      )
    )
  ),
  dominio text NOT NULL CHECK (dominio = lower(btrim(dominio)) AND dominio ~ '^[a-z0-9.-]+\.[a-z]{2,}$'),
  escopo_nome text NOT NULL DEFAULT '',
  provedor_domain_id text,
  regiao text NOT NULL DEFAULT 'sa-east-1',
  envio_habilitado boolean NOT NULL DEFAULT true,
  recebimento_habilitado boolean NOT NULL DEFAULT true,
  registros_dns jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(registros_dns) = 'array'),
  situacao text NOT NULL DEFAULT 'pendente' CHECK (situacao IN ('pendente', 'verificado', 'erro')),
  ultimo_erro text,
  ultima_verificacao_em timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS mail_subdominio_empresa_dominio_uq
  ON mail.subdominio_empresa (lower(dominio)) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS mail_subdominio_empresa_slug_uq
  ON mail.subdominio_empresa (lower(slug_subdominio)) WHERE deleted_at IS NULL AND slug_subdominio IS NOT NULL;

ALTER TABLE mail.subdominio_empresa ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS mail_subdominio_empresa_nenhum_acesso ON mail.subdominio_empresa;
CREATE POLICY mail_subdominio_empresa_nenhum_acesso ON mail.subdominio_empresa
  FOR ALL TO macuxierp_mail
  USING (false) WITH CHECK (false);

REVOKE ALL ON TABLE mail.subdominio_empresa FROM PUBLIC, macuxierp_app, macuxierp_worker, macuxierp_leitura, macuxierp_config, macuxierp_mail;

DROP TRIGGER IF EXISTS mail_subdominio_empresa_updated_at ON mail.subdominio_empresa;
CREATE TRIGGER mail_subdominio_empresa_updated_at
  BEFORE UPDATE ON mail.subdominio_empresa
  FOR EACH ROW
  EXECUTE FUNCTION plataforma.tocar_updated_at();

COMMENT ON TABLE mail.subdominio_empresa IS
  'Subdomínios corporativos provisionados para envio e recebimento Inbound sob macuxifdv.com.br; gerido exclusivamente via funções SECURITY DEFINER do Master. T-0238 (0146).';

-- Atualiza mail_painel (mesma assinatura!) acrescentando DNS token, subdomínios, cargo e tenant_id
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
      'empresa_nome', t.nome,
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
  LEFT JOIN plataforma.tenant t ON t.id = c.tenant_id AND t.deleted_at IS NULL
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

  -- Lista consolidada de subdomínios (provisionados + empresas ativas pendentes)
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

CREATE OR REPLACE FUNCTION plataforma.mail_dns_config_salvar(
  p_dns_api_token_cifrado bytea,
  p_dns_api_token_mascara text,
  p_dns_zone_id text,
  p_limpar_token boolean,
  p_request_id text
) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_perfil_master();
  v_id uuid;
  v_zone text := nullif(btrim(coalesce(p_dns_zone_id, '')), '');
  v_limpar boolean := coalesce(p_limpar_token, false);
BEGIN
  SELECT id INTO v_id FROM mail.config_resend WHERE ativa AND deleted_at IS NULL LIMIT 1 FOR UPDATE;
  IF v_id IS NULL THEN
    INSERT INTO mail.config_resend (
      dominio, dns_api_token_cifrado, dns_api_token_mascara, dns_zone_id, ativa
    )
    VALUES (
      'macuxifdv.com.br',
      CASE WHEN v_limpar THEN NULL ELSE p_dns_api_token_cifrado END,
      CASE WHEN v_limpar THEN '' ELSE coalesce(p_dns_api_token_mascara, '') END,
      v_zone,
      true
    )
    RETURNING id INTO v_id;
  ELSE
    UPDATE mail.config_resend
       SET dns_api_token_cifrado = CASE
             WHEN v_limpar THEN NULL
             WHEN p_dns_api_token_cifrado IS NOT NULL THEN p_dns_api_token_cifrado
             ELSE dns_api_token_cifrado
           END,
           dns_api_token_mascara = CASE
             WHEN v_limpar THEN ''
             WHEN p_dns_api_token_cifrado IS NOT NULL THEN coalesce(p_dns_api_token_mascara, '')
             ELSE dns_api_token_mascara
           END,
           dns_zone_id = coalesce(v_zone, dns_zone_id)
     WHERE id = v_id;
  END IF;

  PERFORM plataforma.auditar_superadmin(
    plataforma.tenant_referencia(), v_sa, 'plataforma.email.dns_config_salvar', 'mail_config_resend', v_id,
    NULL,
    jsonb_build_object(
      'dns_token_atualizado', (p_dns_api_token_cifrado IS NOT NULL),
      'dns_token_limpo', v_limpar,
      'tem_zone_id', (v_zone IS NOT NULL)
    ),
    p_request_id
  );
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION plataforma.mail_dns_config_ler_cifrada()
  RETURNS TABLE (
    id uuid,
    dominio text,
    dns_api_token_cifrado bytea,
    dns_zone_id text
  )
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  PERFORM plataforma.exigir_perfil_master();
  RETURN QUERY
  SELECT r.id, r.dominio, r.dns_api_token_cifrado, r.dns_zone_id
    FROM mail.config_resend r
   WHERE r.ativa AND r.deleted_at IS NULL
   LIMIT 1;
END $$;

CREATE OR REPLACE FUNCTION plataforma.mail_subdominio_listar() RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  PERFORM plataforma.exigir_perfil_master();
  RETURN coalesce((plataforma.mail_painel())->'subdominios', '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION plataforma.mail_subdominio_salvar(
  p_tenant_id uuid,
  p_slug_subdominio text,
  p_dominio text,
  p_escopo_nome text,
  p_provedor_domain_id text,
  p_regiao text,
  p_registros_dns jsonb,
  p_situacao text,
  p_ultimo_erro text,
  p_request_id text
) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_perfil_master();
  v_slug text := nullif(lower(btrim(coalesce(p_slug_subdominio, ''))), '');
  v_dominio text := lower(btrim(coalesce(p_dominio, '')));
  v_escopo text := btrim(coalesce(p_escopo_nome, ''));
  v_regiao text := coalesce(nullif(btrim(coalesce(p_regiao, '')), ''), 'sa-east-1');
  v_registros jsonb := coalesce(p_registros_dns, '[]'::jsonb);
  v_situacao text := coalesce(nullif(btrim(coalesce(p_situacao, '')), ''), 'pendente');
  v_row mail.subdominio_empresa%ROWTYPE;
BEGIN
  IF v_dominio = '' THEN
    RAISE EXCEPTION 'domínio obrigatório' USING ERRCODE = 'check_violation';
  END IF;
  IF v_situacao NOT IN ('pendente', 'verificado', 'erro') THEN
    RAISE EXCEPTION 'situação inválida' USING ERRCODE = 'check_violation';
  END IF;

  INSERT INTO mail.subdominio_empresa (
    tenant_id, slug_subdominio, dominio, escopo_nome, provedor_domain_id,
    regiao, envio_habilitado, recebimento_habilitado, registros_dns,
    situacao, ultimo_erro, ultima_verificacao_em
  )
  VALUES (
    p_tenant_id, v_slug, v_dominio, v_escopo, nullif(btrim(coalesce(p_provedor_domain_id, '')), ''),
    v_regiao, true, true, v_registros,
    v_situacao, left(nullif(btrim(coalesce(p_ultimo_erro, '')), ''), 400), now()
  )
  ON CONFLICT (lower(dominio)) WHERE deleted_at IS NULL
  DO UPDATE SET
    tenant_id = coalesce(EXCLUDED.tenant_id, mail.subdominio_empresa.tenant_id),
    slug_subdominio = coalesce(EXCLUDED.slug_subdominio, mail.subdominio_empresa.slug_subdominio),
    escopo_nome = coalesce(nullif(EXCLUDED.escopo_nome, ''), mail.subdominio_empresa.escopo_nome),
    provedor_domain_id = coalesce(EXCLUDED.provedor_domain_id, mail.subdominio_empresa.provedor_domain_id),
    regiao = EXCLUDED.regiao,
    registros_dns = EXCLUDED.registros_dns,
    situacao = EXCLUDED.situacao,
    ultimo_erro = EXCLUDED.ultimo_erro,
    ultima_verificacao_em = now()
  RETURNING * INTO v_row;

  PERFORM plataforma.auditar_superadmin(
    coalesce(v_row.tenant_id, plataforma.tenant_referencia()), v_sa,
    'plataforma.email.subdominio_provisionar', 'mail_subdominio_empresa', v_row.id,
    NULL, jsonb_build_object('dominio', v_row.dominio, 'situacao', v_row.situacao), p_request_id
  );

  RETURN jsonb_build_object(
    'id', v_row.id,
    'tenant_id', v_row.tenant_id,
    'slug_subdominio', v_row.slug_subdominio,
    'dominio', v_row.dominio,
    'escopo_nome', v_row.escopo_nome,
    'provedor_domain_id', v_row.provedor_domain_id,
    'regiao', v_row.regiao,
    'envio_habilitado', v_row.envio_habilitado,
    'recebimento_habilitado', v_row.recebimento_habilitado,
    'registros_dns', v_row.registros_dns,
    'situacao', v_row.situacao,
    'ultimo_erro', v_row.ultimo_erro,
    'ultima_verificacao_em', to_char(v_row.ultima_verificacao_em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  );
END $$;

-- Ativa conta de e-mail reaproveitando senha_hash Argon2id atual do usuário (deve_trocar_senha = false, zero redigitação)
CREATE OR REPLACE FUNCTION plataforma.mail_conta_ativar_com_hash(
  p_email text,
  p_nome text,
  p_cargo text,
  p_tenant_id uuid,
  p_senha_hash text,
  p_assinatura_texto text,
  p_assinatura_html text,
  p_email_secundario text,
  p_request_id text
) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_perfil_master();
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_nome text := btrim(coalesce(p_nome, ''));
  v_cargo text := btrim(coalesce(p_cargo, ''));
  v_sec text := lower(btrim(nullif(btrim(coalesce(p_email_secundario, '')), '')));
  v_id uuid;
BEGIN
  IF v_email = '' OR v_nome = '' THEN
    RAISE EXCEPTION 'e-mail e nome são obrigatórios' USING ERRCODE = 'check_violation';
  END IF;
  IF p_senha_hash IS NULL OR p_senha_hash NOT LIKE '$argon2id$%' THEN
    RAISE EXCEPTION 'senha_hash Argon2id obrigatório' USING ERRCODE = 'check_violation';
  END IF;
  IF v_sec IS NOT NULL AND v_sec = v_email THEN
    RAISE EXCEPTION 'e-mail secundário não pode ser igual ao e-mail da conta'
      USING ERRCODE = 'check_violation', DETAIL = 'email_secundario_igual';
  END IF;
  IF EXISTS (SELECT 1 FROM mail.caixa_compartilhada WHERE lower(email) = v_email AND deleted_at IS NULL) THEN
    RAISE EXCEPTION 'e-mail já usado por uma caixa compartilhada'
      USING ERRCODE = 'unique_violation', DETAIL = 'email_em_uso';
  END IF;

  SELECT id INTO v_id FROM mail.conta WHERE lower(email) = v_email AND deleted_at IS NULL FOR UPDATE;
  IF v_id IS NULL THEN
    INSERT INTO mail.conta (
      nome, email, cargo, tenant_id, email_secundario, senha_hash,
      deve_trocar_senha, assinatura_texto, assinatura_html, ativa
    )
    VALUES (
      v_nome, v_email, v_cargo, p_tenant_id, v_sec, p_senha_hash,
      false, coalesce(p_assinatura_texto, ''), coalesce(p_assinatura_html, ''), true
    )
    RETURNING id INTO v_id;
  ELSE
    UPDATE mail.conta
       SET nome = v_nome,
           cargo = v_cargo,
           tenant_id = coalesce(p_tenant_id, tenant_id),
           email_secundario = coalesce(v_sec, email_secundario),
           senha_hash = p_senha_hash,
           deve_trocar_senha = false,
           assinatura_texto = coalesce(nullif(p_assinatura_texto, ''), assinatura_texto),
           assinatura_html = coalesce(nullif(p_assinatura_html, ''), assinatura_html),
           ativa = true,
           falhas_login = 0,
           bloqueada_ate = NULL
     WHERE id = v_id;
  END IF;

  PERFORM plataforma.auditar_superadmin(
    coalesce(p_tenant_id, plataforma.tenant_referencia()), v_sa,
    'plataforma.email.conta_ativar_unificada', 'mail_conta', v_id,
    NULL, jsonb_build_object('ativa', true, 'deve_trocar_senha', false), p_request_id
  );
  RETURN v_id;
END $$;

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Diretório de Identidades (Hub HMAC) e Painel Unificado `Plataforma › Contas`
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION plataforma.identidade_consultar_por_email(p_email text) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_res jsonb;
BEGIN
  IF v_email = '' THEN
    RETURN jsonb_build_object('encontrada', false);
  END IF;

  SELECT jsonb_build_object(
    'encontrada', true,
    'sistema', 'erp',
    'usuario_id', u.id,
    'tenant_id', u.tenant_id,
    'slug_subdominio', t.slug_subdominio,
    'empresa_nome', t.nome,
    'email', u.email,
    'nome', u.nome,
    'cargo', u.perfil,
    'perfil', u.perfil,
    'senha_hash_argon2id', u.senha_hash,
    'sistemas_ativos', CASE
      WHEN mc.id IS NOT NULL AND mc.ativa THEN jsonb_build_array('erp', 'email')
      ELSE jsonb_build_array('erp')
    END,
    'modulos_erp', coalesce((
      SELECT jsonb_agg(tm.modulo ORDER BY tm.modulo)
        FROM plataforma.tenant_modulo tm
       WHERE tm.tenant_id = u.tenant_id
         AND tm.ativo
         AND tm.deleted_at IS NULL
         AND (tm.valido_ate IS NULL OR tm.valido_ate > now())
    ), '[]'::jsonb),
    'ativa', u.ativo,
    'email_corporativo_ativo', coalesce(mc.ativa, false),
    'mail_conta_id', mc.id
  )
  INTO v_res
  FROM plataforma.usuario u
  JOIN plataforma.tenant t ON t.id = u.tenant_id AND t.deleted_at IS NULL
  LEFT JOIN mail.conta mc ON lower(mc.email) = lower(u.email) AND mc.deleted_at IS NULL
  WHERE lower(u.email) = v_email
    AND u.deleted_at IS NULL
  LIMIT 1;

  IF v_res IS NULL THEN
    RETURN jsonb_build_object('encontrada', false);
  END IF;
  RETURN v_res;
END $$;

CREATE OR REPLACE FUNCTION plataforma.identidade_liberar_acesso(
  p_tenant_id uuid,
  p_email text,
  p_nome text,
  p_perfil text,
  p_senha_hash text,
  p_filial_ids uuid[],
  p_request_id text
) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_nome text := btrim(coalesce(p_nome, ''));
  v_perfil text := coalesce(nullif(btrim(coalesce(p_perfil, '')), ''), 'operador');
  t plataforma.tenant%ROWTYPE;
  u plataforma.usuario%ROWTYPE;
BEGIN
  IF v_email = '' OR v_nome = '' THEN
    RAISE EXCEPTION 'e-mail e nome obrigatórios' USING ERRCODE = 'check_violation';
  END IF;
  IF p_senha_hash IS NULL OR p_senha_hash NOT LIKE '$argon2id$%' THEN
    RAISE EXCEPTION 'senha_hash Argon2id obrigatório' USING ERRCODE = 'check_violation';
  END IF;

  SELECT * INTO t FROM plataforma.tenant WHERE id = p_tenant_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'empresa não encontrada' USING ERRCODE = 'no_data_found';
  END IF;

  IF t.slug_subdominio IS NOT NULL AND split_part(v_email, '@', 2) <> (t.slug_subdominio || '.macuxifdv.com.br') THEN
    RAISE EXCEPTION 'e-mail deve pertencer ao subdomínio da empresa'
      USING ERRCODE = 'check_violation', DETAIL = 'subdominio_incompativel';
  END IF;

  IF EXISTS (
    SELECT 1 FROM plataforma.usuario x
     WHERE lower(x.email) = v_email AND x.deleted_at IS NULL AND x.tenant_id <> p_tenant_id
  ) THEN
    RAISE EXCEPTION 'e-mail já utilizado em outra empresa'
      USING ERRCODE = 'unique_violation', DETAIL = 'email_em_outra_empresa';
  END IF;

  SELECT * INTO u
    FROM plataforma.usuario x
   WHERE lower(x.email) = v_email AND x.tenant_id = p_tenant_id AND x.deleted_at IS NULL
   FOR UPDATE;

  IF FOUND THEN
    UPDATE plataforma.usuario
       SET nome = v_nome,
           perfil = v_perfil,
           senha_hash = p_senha_hash,
           deve_trocar_senha = false,
           acessa_sistema = true,
           ativo = true,
           filial_ids = coalesce(p_filial_ids, filial_ids)
     WHERE id = u.id
     RETURNING * INTO u;
  ELSE
    INSERT INTO plataforma.usuario (
      tenant_id, email, nome, senha_hash, perfil, filial_ids,
      deve_trocar_senha, acessa_sistema, ativo
    )
    VALUES (
      p_tenant_id, v_email, v_nome, p_senha_hash, v_perfil, coalesce(p_filial_ids, '{}'),
      false, true, true
    )
    RETURNING * INTO u;
  END IF;

  RETURN jsonb_build_object(
    'id', u.id,
    'tenant_id', u.tenant_id,
    'email', u.email,
    'nome', u.nome,
    'perfil', u.perfil,
    'ativo', u.ativo,
    'deve_trocar_senha', u.deve_trocar_senha
  );
END $$;

CREATE OR REPLACE FUNCTION plataforma.identidade_sincronizar_local(
  p_email text,
  p_senha_hash text,
  p_ativa boolean,
  p_nome text
) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_u plataforma.usuario%ROWTYPE;
  v_m_id uuid;
  v_erp_atualizado boolean := false;
  v_mail_atualizado boolean := false;
BEGIN
  IF v_email = '' THEN
    RETURN jsonb_build_object('erp_atualizado', false, 'mail_atualizado', false);
  END IF;
  IF p_senha_hash IS NOT NULL AND p_senha_hash NOT LIKE '$argon2id$%' THEN
    RAISE EXCEPTION 'senha_hash Argon2id obrigatório' USING ERRCODE = 'check_violation';
  END IF;

  SELECT * INTO v_u
    FROM plataforma.usuario
   WHERE lower(email) = v_email AND deleted_at IS NULL
   FOR UPDATE;

  IF FOUND THEN
    UPDATE plataforma.usuario
       SET senha_hash = coalesce(p_senha_hash, senha_hash),
           deve_trocar_senha = CASE WHEN p_senha_hash IS NOT NULL THEN false ELSE deve_trocar_senha END,
           ativo = coalesce(p_ativa, ativo),
           nome = coalesce(nullif(btrim(coalesce(p_nome, '')), ''), nome)
     WHERE id = v_u.id;
    IF p_ativa IS FALSE THEN
      PERFORM plataforma.revogar_sessoes_usuario(v_u.tenant_id, v_u.id);
    END IF;
    v_erp_atualizado := true;
  END IF;

  SELECT id INTO v_m_id
    FROM mail.conta
   WHERE lower(email) = v_email AND deleted_at IS NULL
   FOR UPDATE;

  IF FOUND THEN
    UPDATE mail.conta
       SET senha_hash = coalesce(p_senha_hash, senha_hash),
           deve_trocar_senha = CASE WHEN p_senha_hash IS NOT NULL THEN false ELSE deve_trocar_senha END,
           ativa = coalesce(p_ativa, ativa),
           nome = coalesce(nullif(btrim(coalesce(p_nome, '')), ''), nome)
     WHERE id = v_m_id;
    IF p_ativa IS FALSE THEN
      UPDATE mail.sessao SET revogada_em = now() WHERE conta_id = v_m_id AND revogada_em IS NULL;
    END IF;
    v_mail_atualizado := true;
  END IF;

  RETURN jsonb_build_object(
    'erp_atualizado', v_erp_atualizado,
    'mail_atualizado', v_mail_atualizado
  );
END $$;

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
BEGIN
  PERFORM plataforma.exigir_perfil_master();
  RETURN QUERY
  SELECT
    u.email,
    u.nome,
    u.perfil AS cargo,
    u.tenant_id,
    t.slug_subdominio,
    t.nome AS empresa_nome,
    u.senha_hash,
    u.ativo AS ativa
  FROM plataforma.usuario u
  JOIN plataforma.tenant t ON t.id = u.tenant_id AND t.deleted_at IS NULL
  WHERE lower(u.email) = lower(btrim(p_email))
    AND u.deleted_at IS NULL
  LIMIT 1;
END $$;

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

CREATE OR REPLACE FUNCTION plataforma.conta_erp_atualizar_acesso(
  p_email text,
  p_ativa boolean,
  p_perfil text,
  p_modulos_tenant text[],
  p_request_id text
) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_u plataforma.usuario%ROWTYPE;
  v_mod text;
BEGIN
  SELECT * INTO v_u
    FROM plataforma.usuario
   WHERE lower(email) = v_email AND deleted_at IS NULL
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'conta não encontrada no ERP' USING ERRCODE = 'no_data_found';
  END IF;

  UPDATE plataforma.usuario
     SET ativo = coalesce(p_ativa, ativo),
         perfil = coalesce(nullif(btrim(coalesce(p_perfil, '')), ''), perfil)
   WHERE id = v_u.id
   RETURNING * INTO v_u;

  IF p_ativa IS FALSE THEN
    PERFORM plataforma.revogar_sessoes_usuario(v_u.tenant_id, v_u.id);
  END IF;

  IF p_modulos_tenant IS NOT NULL THEN
    -- Garante que `core` permaneça ativo
    INSERT INTO plataforma.tenant_modulo (tenant_id, modulo, ativo)
    VALUES (v_u.tenant_id, 'core', true)
    ON CONFLICT (tenant_id, modulo) WHERE deleted_at IS NULL
    DO UPDATE SET ativo = true;

    UPDATE plataforma.tenant_modulo
       SET ativo = (modulo = 'core' OR modulo = ANY (p_modulos_tenant))
     WHERE tenant_id = v_u.tenant_id AND deleted_at IS NULL;

    FOREACH v_mod IN ARRAY p_modulos_tenant LOOP
      IF v_mod IN ('core', 'cadastros', 'pedido', 'faturamento', 'fiscal', 'integracao-fdv') THEN
        INSERT INTO plataforma.tenant_modulo (tenant_id, modulo, ativo)
        VALUES (v_u.tenant_id, v_mod, true)
        ON CONFLICT (tenant_id, modulo) WHERE deleted_at IS NULL
        DO UPDATE SET ativo = true;
      END IF;
    END LOOP;
  END IF;

  PERFORM plataforma.auditar_superadmin(
    v_u.tenant_id, v_sa, 'plataforma.contas.atualizar_erp', 'usuario', v_u.id,
    NULL, jsonb_build_object('ativo', v_u.ativo, 'perfil', v_u.perfil), p_request_id
  );

  RETURN jsonb_build_object(
    'usuario_id', v_u.id,
    'tenant_id', v_u.tenant_id,
    'email', v_u.email,
    'ativo', v_u.ativo,
    'perfil', v_u.perfil
  );
END $$;

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Privilégios explícitos (mínimo privilégio)
-- ---------------------------------------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION plataforma.normalizar_slug_subdominio(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.empresa_json(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.empresa_criar(text, text, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.empresa_definir_subdominio(uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.tenant_subdominio(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.mail_painel() FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.mail_dns_config_salvar(bytea, text, text, boolean, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.mail_dns_config_ler_cifrada() FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.mail_subdominio_listar() FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.mail_subdominio_salvar(uuid, text, text, text, text, text, jsonb, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.mail_conta_ativar_com_hash(text, text, text, uuid, text, text, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.identidade_consultar_por_email(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.identidade_liberar_acesso(uuid, text, text, text, text, uuid[], text) FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.identidade_sincronizar_local(text, text, boolean, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.conta_obter_hash_por_email(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.contas_unificadas_listar() FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.conta_erp_atualizar_acesso(text, boolean, text, text[], text) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION plataforma.normalizar_slug_subdominio(text) TO macuxierp_app, macuxierp_config, macuxierp_leitura, macuxierp_worker;
GRANT EXECUTE ON FUNCTION plataforma.empresa_criar(text, text, text, text, text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.empresa_definir_subdominio(uuid, text, text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.tenant_subdominio(uuid) TO macuxierp_app, macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.mail_painel() TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.mail_dns_config_salvar(bytea, text, text, boolean, text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.mail_dns_config_ler_cifrada() TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.mail_subdominio_listar() TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.mail_subdominio_salvar(uuid, text, text, text, text, text, jsonb, text, text, text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.mail_conta_ativar_com_hash(text, text, text, uuid, text, text, text, text, text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.identidade_consultar_por_email(text) TO macuxierp_app, macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.identidade_liberar_acesso(uuid, text, text, text, text, uuid[], text) TO macuxierp_app, macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.identidade_sincronizar_local(text, text, boolean, text) TO macuxierp_app, macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.conta_obter_hash_por_email(text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.contas_unificadas_listar() TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.conta_erp_atualizar_acesso(text, boolean, text, text[], text) TO macuxierp_config;
