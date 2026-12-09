-- 0148_suporte_caixa_e_chamados.sql (T-0239)
-- Paridade 1:1 com T-0251 (FDV): tabela plataforma.suporte_chamado + garantia idempotente
-- da caixa compartilhada suporte@macuxifdv.com.br no schema mail.
-- Dono: banco-dados.

CREATE TABLE IF NOT EXISTS plataforma.suporte_chamado (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  protocolo text NOT NULL UNIQUE CHECK (length(btrim(protocolo)) BETWEEN 8 AND 40),
  usuario_email text NOT NULL CHECK (length(btrim(usuario_email)) BETWEEN 5 AND 200),
  usuario_nome text NOT NULL CHECK (length(btrim(usuario_nome)) BETWEEN 2 AND 160),
  empresa_nome text NOT NULL DEFAULT '',
  perfil text NOT NULL DEFAULT '',
  sistema text NOT NULL DEFAULT 'ERP' CHECK (sistema IN ('ERP', 'FDV', 'Biblioteca', 'E-mail')),
  categoria text NOT NULL CHECK (length(btrim(categoria)) BETWEEN 2 AND 80),
  urgencia text NOT NULL DEFAULT 'normal' CHECK (urgencia IN ('baixa', 'normal', 'alta', 'critica')),
  assunto text NOT NULL CHECK (length(btrim(assunto)) BETWEEN 3 AND 160),
  descricao text NOT NULL CHECK (length(btrim(descricao)) BETWEEN 10 AND 4000),
  email_destino text NOT NULL DEFAULT 'suporte@macuxifdv.com.br',
  status_envio text NOT NULL DEFAULT 'enviado' CHECK (status_envio IN ('enviado', 'enfileirado', 'pendente_smtp')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

CREATE INDEX IF NOT EXISTS suporte_chamado_created_ix
  ON plataforma.suporte_chamado (created_at DESC)
  WHERE deleted_at IS NULL;

-- Padrão 0144 (pg_dump compatível em DBaaS): RLS ligado sem FORCE RLS, sem acesso direto do app.
ALTER TABLE plataforma.suporte_chamado ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE plataforma.suporte_chamado FROM PUBLIC, macuxierp_app, macuxierp_config, macuxierp_worker, macuxierp_leitura;

-- Garante idempotentemente a existência da caixa compartilhada suporte@macuxifdv.com.br no Macuxi Mail.
CREATE OR REPLACE FUNCTION plataforma.suporte_garantir_caixa_interna()
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_id uuid;
BEGIN
  SELECT id INTO v_id
    FROM mail.caixa_compartilhada
   WHERE lower(email) = 'suporte@macuxifdv.com.br'
     AND deleted_at IS NULL
   LIMIT 1;

  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;

  INSERT INTO mail.caixa_compartilhada (
    nome, email, assinatura_nome, assinatura_texto, assinatura_html, ativa
  )
  VALUES (
    'Suporte Técnico Macuxi',
    'suporte@macuxifdv.com.br',
    'Suporte Técnico Macuxi',
    'Equipe de Suporte Técnico — Macuxi Sistemas',
    '<p><strong>Suporte Técnico Macuxi</strong><br/>Equipe de Suporte Técnico — Macuxi Sistemas</p>',
    true
  )
  ON CONFLICT DO NOTHING
  RETURNING id INTO v_id;

  IF v_id IS NULL THEN
    SELECT id INTO v_id
      FROM mail.caixa_compartilhada
     WHERE lower(email) = 'suporte@macuxifdv.com.br'
       AND deleted_at IS NULL
     LIMIT 1;
  END IF;

  RETURN v_id;
END;
$$;

-- Registra o chamado de Suporte Técnico e assegura a caixa suporte@macuxifdv.com.br no schema mail.
CREATE OR REPLACE FUNCTION plataforma.suporte_registrar_chamado(p jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_id uuid := gen_random_uuid();
  v_protocolo text := 'SUP-' || to_char(now() AT TIME ZONE 'America/Manaus', 'YYYYMMDD') || '-' || upper(substring(replace(v_id::text, '-', ''), 1, 6));
  v_caixa_id uuid;
  v_row plataforma.suporte_chamado%ROWTYPE;
BEGIN
  v_caixa_id := plataforma.suporte_garantir_caixa_interna();

  INSERT INTO plataforma.suporte_chamado (
    id, protocolo, usuario_email, usuario_nome, empresa_nome, perfil,
    sistema, categoria, urgencia, assunto, descricao, email_destino, status_envio
  )
  VALUES (
    v_id,
    v_protocolo,
    lower(btrim(coalesce(p->>'usuario_email', ''))),
    btrim(coalesce(p->>'usuario_nome', '')),
    btrim(coalesce(p->>'empresa_nome', '')),
    btrim(coalesce(p->>'perfil', '')),
    coalesce(nullif(btrim(p->>'sistema'), ''), 'ERP'),
    btrim(coalesce(p->>'categoria', 'Dúvida operacional')),
    coalesce(nullif(lower(btrim(p->>'urgencia')), ''), 'normal'),
    btrim(coalesce(p->>'assunto', '')),
    btrim(coalesce(p->>'descricao', '')),
    'suporte@macuxifdv.com.br',
    coalesce(nullif(lower(btrim(p->>'status_envio')), ''), 'enviado')
  )
  RETURNING * INTO v_row;

  RETURN jsonb_build_object(
    'id', v_row.id,
    'protocolo', v_row.protocolo,
    'email_destino', v_row.email_destino,
    'caixa_suporte_id', v_caixa_id,
    'status_envio', v_row.status_envio,
    'created_at', v_row.created_at
  );
END;
$$;

REVOKE ALL ON FUNCTION plataforma.suporte_garantir_caixa_interna() FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.suporte_registrar_chamado(jsonb) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION plataforma.suporte_garantir_caixa_interna() TO macuxierp_app, macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.suporte_registrar_chamado(jsonb) TO macuxierp_app, macuxierp_config;
