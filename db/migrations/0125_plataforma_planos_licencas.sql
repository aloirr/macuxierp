-- 0125 — Planos e licenças do ERP (A + D + Piloto): catálogo como dado, assinatura, histórico, isenção de licença,
-- contagem e trava de usuários/filiais emissoras, funções sa_* da lista fechada e seed do catálogo oficial
-- (T-0054; ADR 0022; RN-PLA-01, RN-PLA-02, RN-PLA-04, RN-PLA-05, RN-PLA-06).
-- Aditiva e reexecutável. Sem limite de NF-e. Nenhuma escrita direta pelo macuxierp_app nas tabelas de plano/assinatura
-- nem na coluna plataforma.usuario.isencao_licenca.

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Catálogo de planos (RN-PLA-01): uma linha por código e versão; preço muda por versão nova, nunca UPDATE.
-- ---------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS plataforma.plano (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL DEFAULT plataforma.tenant_referencia() REFERENCES plataforma.tenant (id),
  codigo text NOT NULL CHECK (codigo ~ '^[a-z][a-z0-9_]{1,39}$'),
  versao integer NOT NULL DEFAULT 1 CHECK (versao >= 1),
  nome text NOT NULL CHECK (length(btrim(nome)) BETWEEN 2 AND 80),
  ordem integer NOT NULL DEFAULT 0,
  ativo boolean NOT NULL DEFAULT true,
  modalidade text NOT NULL CHECK (modalidade IN ('por_usuario', 'combo_fdv', 'interno')),
  preco_mensal_centavos integer NOT NULL DEFAULT 0 CHECK (preco_mensal_centavos >= 0),
  preco_por_vendedor_centavos integer NOT NULL DEFAULT 0 CHECK (preco_por_vendedor_centavos >= 0),
  minimo_mensal_centavos integer NOT NULL DEFAULT 0 CHECK (minimo_mensal_centavos >= 0),
  limite_usuarios integer CHECK (limite_usuarios IS NULL OR limite_usuarios >= 1),
  limite_filiais_emissoras integer CHECK (limite_filiais_emissoras IS NULL OR limite_filiais_emissoras >= 1),
  modulos text[] NOT NULL CHECK ('core' = ANY(modulos)),
  adicionais jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(adicionais) = 'array'),
  meses_gratis_anual integer NOT NULL DEFAULT 0 CHECK (meses_gratis_anual BETWEEN 0 AND 11),
  dias_teste integer NOT NULL DEFAULT 0 CHECK (dias_teste >= 0),
  cobranca boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  external_id text CHECK (length(external_id) <= 64),
  UNIQUE (codigo, versao),
  CONSTRAINT plano_tenant_referencia CHECK (tenant_id = plataforma.tenant_referencia())
);
SELECT controle.preparar_tabela('plataforma.plano');
DROP POLICY IF EXISTS plano_leitura_catalogo ON plataforma.plano;
CREATE POLICY plano_leitura_catalogo ON plataforma.plano
  FOR SELECT TO macuxierp_app, macuxierp_leitura
  USING (deleted_at IS NULL);
COMMENT ON TABLE plataforma.plano IS
  'Catálogo comercial de planos do Macuxi ERP (RN-PLA-01, ADR 0022): dado oficial por (codigo, versao), no tenant de referência. Sem limite de NF-e. Somente leitura para o app; escrita só por migração. T-0054.';

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Assinatura viva por tenant (ADR 0022 §3) e histórico somente-inserção.
-- ---------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS plataforma.assinatura (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES plataforma.tenant (id),
  plano_id uuid NOT NULL REFERENCES plataforma.plano (id),
  ciclo text NOT NULL CHECK (ciclo IN ('mensal', 'anual')),
  adicionais jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(adicionais) = 'object'),
  teste_ate date,
  paga boolean NOT NULL DEFAULT false,
  vendedores_fdv integer CHECK (vendedores_fdv IS NULL OR vendedores_fdv >= 0),
  vendedores_fdv_em timestamptz,
  pedido_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  external_id text CHECK (length(external_id) <= 64)
);
SELECT controle.preparar_tabela('plataforma.assinatura');
CREATE UNIQUE INDEX IF NOT EXISTS assinatura_tenant_ativa_uq
  ON plataforma.assinatura (tenant_id) WHERE deleted_at IS NULL;
COMMENT ON TABLE plataforma.assinatura IS
  'Assinatura comercial viva de cada empresa (ADR 0022 §3): uma por tenant, RLS ligado. O tenant só lê; criação e troca de plano só pelas funções sa_* do macuxierp_config. T-0054.';

CREATE TABLE IF NOT EXISTS plataforma.assinatura_historico (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES plataforma.tenant (id),
  assinatura_id uuid NOT NULL REFERENCES plataforma.assinatura (id),
  evento text NOT NULL CHECK (evento IN ('criar', 'trocar')),
  plano_anterior_id uuid REFERENCES plataforma.plano (id),
  plano_novo_id uuid NOT NULL REFERENCES plataforma.plano (id),
  ciclo_anterior text CHECK (ciclo_anterior IS NULL OR ciclo_anterior IN ('mensal', 'anual')),
  ciclo_novo text NOT NULL CHECK (ciclo_novo IN ('mensal', 'anual')),
  adicionais_antes jsonb,
  adicionais_depois jsonb NOT NULL DEFAULT '{}'::jsonb,
  vendedores_fdv integer CHECK (vendedores_fdv IS NULL OR vendedores_fdv >= 0),
  pedido_id uuid,
  superadmin_id uuid REFERENCES plataforma.superadmin (id),
  ocorrido_em timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  external_id text CHECK (length(external_id) <= 64)
);
SELECT controle.preparar_tabela('plataforma.assinatura_historico');
SELECT controle.somente_insercao('plataforma.assinatura_historico');
CREATE INDEX IF NOT EXISTS assinatura_historico_tenant_idx
  ON plataforma.assinatura_historico (tenant_id, ocorrido_em DESC);
CREATE UNIQUE INDEX IF NOT EXISTS assinatura_historico_pedido_uq
  ON plataforma.assinatura_historico (tenant_id, pedido_id) WHERE pedido_id IS NOT NULL;
COMMENT ON TABLE plataforma.assinatura_historico IS
  'Histórico somente-inserção de criação e troca de plano por tenant (ADR 0022 §3). Idempotência por (tenant_id, pedido_id). O tenant só lê sob RLS. T-0054.';

GRANT SELECT ON plataforma.plano, plataforma.assinatura, plataforma.assinatura_historico
  TO macuxierp_app, macuxierp_leitura;

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Coluna plataforma.usuario.isencao_licenca (ADR 0022 §2): tenant nunca escreve nela.
-- ---------------------------------------------------------------------------------------------------------------
ALTER TABLE plataforma.usuario ADD COLUMN IF NOT EXISTS isencao_licenca text;
ALTER TABLE plataforma.usuario DROP CONSTRAINT IF EXISTS usuario_isencao_licenca_ck,
  ADD CONSTRAINT usuario_isencao_licenca_ck
    CHECK (isencao_licenca IS NULL OR isencao_licenca IN ('equipe_macuxi', 'servico_integracao', 'implantacao'));
ALTER TABLE plataforma.usuario DROP CONSTRAINT IF EXISTS usuario_isencao_implantacao_perfil_ck,
  ADD CONSTRAINT usuario_isencao_implantacao_perfil_ck
    CHECK (isencao_licenca IS DISTINCT FROM 'implantacao' OR perfil = 'analista_implantacao');
COMMENT ON COLUMN plataforma.usuario.isencao_licenca IS
  'Isenção da contagem de licenças de usuário (RN-PLA-02, ADR 0022 §2): equipe_macuxi, servico_integracao ou implantacao (60 dias a partir de created_at; só perfil analista_implantacao). Só o superadmin grava pela sa_marcar_isencao_licenca; macuxierp_app sem INSERT/UPDATE nesta coluna. T-0054.';

-- O app não pode gravar nem alterar isencao_licenca (lista fechada por coluna, igual à auditoria da 0033).
REVOKE INSERT, UPDATE ON plataforma.usuario FROM macuxierp_app;
GRANT INSERT (id, tenant_id, email, nome, senha_hash, perfil, filial_ids, ativo, falhas_login, bloqueado_ate,
  ultimo_acesso_em, created_at, updated_at, deleted_at, external_id, deve_trocar_senha,
  senha_temporaria_hash, senha_temporaria_expira_em, acessa_sistema, telefone, superior_id, perfil_acesso_id)
  ON plataforma.usuario TO macuxierp_app;
GRANT UPDATE (email, nome, senha_hash, perfil, filial_ids, ativo, falhas_login, bloqueado_ate,
  ultimo_acesso_em, updated_at, deleted_at, external_id, deve_trocar_senha,
  senha_temporaria_hash, senha_temporaria_expira_em, acessa_sistema, telefone, superior_id, perfil_acesso_id)
  ON plataforma.usuario TO macuxierp_app;

-- Atualiza usuario_json (interna do /config) para expor isencao_licenca na lista do portal.
CREATE OR REPLACE FUNCTION plataforma.usuario_json(u plataforma.usuario) RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT jsonb_build_object('id', u.id, 'nome', u.nome, 'email_mascarado', plataforma.mascarar_email(u.email),
    'perfil', u.perfil, 'filial_ids', to_jsonb(u.filial_ids), 'situacao', plataforma.usuario_situacao(u),
    'ultimo_acesso_em', plataforma.instante_iso(u.ultimo_acesso_em), 'deve_trocar_senha', u.deve_trocar_senha,
    'isencao_licenca', u.isencao_licenca,
    'ultimo_admin_ativo', u.perfil = 'administrador' AND u.ativo AND u.deleted_at IS NULL
      AND NOT plataforma.ha_outro_admin(u.tenant_id, u.id))
$$;
COMMENT ON FUNCTION plataforma.usuario_json(plataforma.usuario) IS
  'Interna (0078; isencao_licenca na 0125): o item da listagem do /config, sem o e-mail aberto (LGPD). RN-CORE-01, RN-CORE-17, RN-PLA-02.';

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Seed do catálogo oficial (ADR 0022 §1.1, R-20261123-112038-alexandre) + Piloto na am2808 se existir.
-- ---------------------------------------------------------------------------------------------------------------
INSERT INTO plataforma.plano (
  codigo, versao, nome, ordem, ativo, modalidade,
  preco_mensal_centavos, preco_por_vendedor_centavos, minimo_mensal_centavos,
  limite_usuarios, limite_filiais_emissoras, modulos, adicionais,
  meses_gratis_anual, dias_teste, cobranca
) VALUES
  (
    'essencial', 1, 'Essencial', 1, true, 'por_usuario',
    29000, 0, 0,
    3, 1, ARRAY['core', 'cadastros', 'pedido', 'faturamento', 'fiscal']::text[],
    '[{"codigo":"usuario_extra","preco_unitario_centavos":3900,"incluidos":0},{"codigo":"filial_extra","preco_unitario_centavos":9900,"incluidos":0},{"codigo":"integracao_fdv","preco_unitario_centavos":14900,"incluidos":0}]'::jsonb,
    2, 14, true
  ),
  (
    'profissional', 1, 'Profissional', 2, true, 'por_usuario',
    59000, 0, 0,
    8, 2, ARRAY['core', 'cadastros', 'pedido', 'faturamento', 'fiscal', 'integracao-fdv']::text[],
    '[{"codigo":"usuario_extra","preco_unitario_centavos":3900,"incluidos":0},{"codigo":"filial_extra","preco_unitario_centavos":9900,"incluidos":0}]'::jsonb,
    2, 14, true
  ),
  (
    'empresarial', 1, 'Empresarial', 3, true, 'por_usuario',
    99000, 0, 0,
    20, 5, ARRAY['core', 'cadastros', 'pedido', 'faturamento', 'fiscal', 'integracao-fdv']::text[],
    '[{"codigo":"usuario_extra","preco_unitario_centavos":3900,"incluidos":0},{"codigo":"filial_extra","preco_unitario_centavos":9900,"incluidos":0}]'::jsonb,
    2, 14, true
  ),
  (
    'combo_fdv', 1, 'Combo FDV', 4, true, 'combo_fdv',
    0, 2500, 29000,
    NULL, NULL, ARRAY['core', 'cadastros', 'pedido', 'faturamento', 'fiscal', 'integracao-fdv']::text[],
    '[]'::jsonb,
    2, 14, true
  ),
  (
    'piloto', 1, 'Piloto', 5, true, 'interno',
    0, 0, 0,
    NULL, NULL, ARRAY['core', 'cadastros', 'pedido', 'faturamento', 'fiscal', 'integracao-fdv']::text[],
    '[]'::jsonb,
    0, 0, false
  )
ON CONFLICT (codigo, versao) DO NOTHING;

-- Empresa piloto (am2808 / antiga thathyany): entra no plano Piloto pelo seed, sem teste e com paga = true.
DO $$
DECLARE
  v_tenant uuid;
  v_piloto uuid;
  v_ass uuid;
BEGIN
  SELECT t.id INTO v_tenant FROM plataforma.tenant t WHERE t.slug = 'am2808' AND t.deleted_at IS NULL;
  SELECT p.id INTO v_piloto FROM plataforma.plano p WHERE p.codigo = 'piloto' AND p.versao = 1 AND p.deleted_at IS NULL;
  IF v_tenant IS NOT NULL AND v_piloto IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM plataforma.assinatura a WHERE a.tenant_id = v_tenant AND a.deleted_at IS NULL) THEN
    INSERT INTO plataforma.assinatura (tenant_id, plano_id, ciclo, adicionais, teste_ate, paga)
    VALUES (v_tenant, v_piloto, 'mensal', '{}'::jsonb, NULL, true)
    RETURNING id INTO v_ass;
    INSERT INTO plataforma.assinatura_historico (tenant_id, assinatura_id, evento, plano_novo_id, ciclo_novo, adicionais_depois)
    VALUES (v_tenant, v_ass, 'criar', v_piloto, 'mensal', '{}'::jsonb);
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------------------
-- 5. Funções auxiliares internas de cálculo e conferência de adicionais / licenças.
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION plataforma.adicional_qtd(p_adicionais jsonb, p_codigo text) RETURNS integer
  LANGUAGE sql IMMUTABLE
  SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT CASE
    WHEN p_adicionais IS NULL OR jsonb_typeof(p_adicionais) <> 'object' OR NOT (p_adicionais ? p_codigo) THEN 0
    WHEN jsonb_typeof(p_adicionais -> p_codigo) = 'number' AND ((p_adicionais ->> p_codigo)::numeric % 1 = 0)
      THEN greatest(0, (p_adicionais ->> p_codigo)::integer)
    ELSE 0
  END
$$;
COMMENT ON FUNCTION plataforma.adicional_qtd(jsonb, text) IS
  'Interna (0125): extrai a quantidade inteira >= 0 de um código de adicional no jsonb da assinatura. T-0054.';

CREATE OR REPLACE FUNCTION plataforma.validar_adicionais_plano(p_plano plataforma.plano, p_adicionais jsonb) RETURNS jsonb
  LANGUAGE plpgsql IMMUTABLE
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_norm jsonb := '{}'::jsonb;
  v_chave text;
  v_val jsonb;
  v_qtd integer;
BEGIN
  IF p_adicionais IS NULL THEN
    RETURN '{}'::jsonb;
  END IF;
  IF jsonb_typeof(p_adicionais) <> 'object' THEN
    RAISE EXCEPTION 'adicionais inválidos' USING ERRCODE = '22023', HINT = 'ADICIONAL_NAO_VENDIDO';
  END IF;
  FOR v_chave, v_val IN SELECT key, value FROM jsonb_each(p_adicionais) LOOP
    IF jsonb_typeof(v_val) <> 'number' OR ((v_val::text)::numeric % 1 <> 0) OR (v_val::text)::integer < 0 THEN
      RAISE EXCEPTION 'quantidade de adicional inválida: %', v_chave
        USING ERRCODE = '22023', HINT = 'ADICIONAL_NAO_VENDIDO';
    END IF;
    v_qtd := (v_val::text)::integer;
    IF v_qtd = 0 THEN
      CONTINUE;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(p_plano.adicionais) elem
      WHERE elem ->> 'codigo' = v_chave
    ) THEN
      RAISE EXCEPTION 'adicional não vendido neste plano: %', v_chave
        USING ERRCODE = '22023', HINT = 'ADICIONAL_NAO_VENDIDO';
    END IF;
    v_norm := v_norm || jsonb_build_object(v_chave, v_qtd);
  END LOOP;
  RETURN v_norm;
END $$;
COMMENT ON FUNCTION plataforma.validar_adicionais_plano(plataforma.plano, jsonb) IS
  'Interna (0125): valida e normaliza o jsonb de adicionais contra o plano (RN-PLA-01); recusa adicional não vendido com 22023 / ADICIONAL_NAO_VENDIDO. T-0054.';

CREATE OR REPLACE FUNCTION plataforma.plano_json(p plataforma.plano) RETURNS jsonb
  LANGUAGE sql IMMUTABLE
  SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT jsonb_build_object(
    'id', p.id,
    'codigo', p.codigo,
    'versao', p.versao,
    'nome', p.nome,
    'ordem', p.ordem,
    'ativo', p.ativo,
    'modalidade', p.modalidade,
    'preco_mensal_centavos', p.preco_mensal_centavos,
    'preco_por_vendedor_centavos', p.preco_por_vendedor_centavos,
    'minimo_mensal_centavos', p.minimo_mensal_centavos,
    'limite_usuarios', p.limite_usuarios,
    'limite_filiais_emissoras', p.limite_filiais_emissoras,
    'modulos', to_jsonb(p.modulos),
    'adicionais', p.adicionais,
    'meses_gratis_anual', p.meses_gratis_anual,
    'dias_teste', p.dias_teste,
    'cobranca', p.cobranca
  )
$$;
COMMENT ON FUNCTION plataforma.plano_json(plataforma.plano) IS
  'Interna (0125): serializa uma linha de plataforma.plano para o contrato do SDK. T-0054.';

-- Contagem de usuários e filiais emissoras (regra única usada por licencas_do_tenant e pelas sa_*).
-- SECURITY INVOKER: chamada sob RLS (macuxierp_app) ou como dona (dentro de funções SECURITY DEFINER do /config).
CREATE OR REPLACE FUNCTION plataforma.licencas_do_tenant()
  RETURNS TABLE (
    assinatura_id uuid,
    plano_id uuid,
    plano_codigo text,
    plano_versao integer,
    plano_nome text,
    modalidade text,
    ciclo text,
    adicionais jsonb,
    teste_ate date,
    teste_vencido boolean,
    paga boolean,
    vendedores_fdv integer,
    vendedores_fdv_em timestamptz,
    usuarios_contratados integer,
    usuarios_em_uso integer,
    filiais_emissoras_contratadas integer,
    filiais_emissoras_em_uso integer,
    modulos_do_plano text[]
  )
  LANGUAGE plpgsql VOLATILE SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_tenant_txt text := nullif(btrim(current_setting('app.tenant_id', true)), '');
  v_tenant uuid;
  v_fuso text;
  a plataforma.assinatura;
  p plataforma.plano;
  v_u_uso integer;
  v_f_uso integer;
  v_u_lim integer;
  v_f_lim integer;
  v_modulos text[];
BEGIN
  IF v_tenant_txt IS NULL OR v_tenant_txt !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RETURN;
  END IF;
  v_tenant := v_tenant_txt::uuid;

  -- Serializa criações simultâneas no mesmo tenant sem exigir GRANT UPDATE em plataforma.assinatura para macuxierp_app.
  PERFORM pg_advisory_xact_lock(hashtextextended('plataforma.assinatura:' || v_tenant::text, 0));

  SELECT x.* INTO a
  FROM plataforma.assinatura x
  WHERE x.tenant_id = v_tenant AND x.deleted_at IS NULL;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT x.* INTO p FROM plataforma.plano x WHERE x.id = a.plano_id AND x.deleted_at IS NULL;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT t.fuso INTO v_fuso FROM plataforma.tenant t WHERE t.id = v_tenant;
  v_fuso := coalesce(v_fuso, 'America/Manaus');

  -- RN-PLA-02: todo usuário ativo conta (inclusive bloqueado por senha); fora: inativo, excluído,
  -- equipe_macuxi, servico_integracao e implantacao nos primeiros 60 dias a partir de created_at.
  SELECT count(*)::integer INTO v_u_uso
  FROM plataforma.usuario u
  WHERE u.tenant_id = v_tenant
    AND u.deleted_at IS NULL
    AND u.ativo = true
    AND (
      u.isencao_licenca IS NULL
      OR (u.isencao_licenca = 'implantacao' AND now() >= u.created_at + interval '60 days')
    );

  -- RN-PLA-02: filial viva com emissora = true.
  SELECT count(*)::integer INTO v_f_uso
  FROM cadastros.filial f
  WHERE f.tenant_id = v_tenant
    AND f.deleted_at IS NULL
    AND f.emissora = true;

  v_u_lim := CASE
    WHEN p.limite_usuarios IS NULL THEN NULL
    ELSE p.limite_usuarios + plataforma.adicional_qtd(a.adicionais, 'usuario_extra')
  END;
  v_f_lim := CASE
    WHEN p.limite_filiais_emissoras IS NULL THEN NULL
    ELSE p.limite_filiais_emissoras + plataforma.adicional_qtd(a.adicionais, 'filial_extra')
  END;

  v_modulos := p.modulos;
  IF plataforma.adicional_qtd(a.adicionais, 'integracao_fdv') > 0
     AND NOT ('integracao-fdv' = ANY(v_modulos)) THEN
    v_modulos := array_append(v_modulos, 'integracao-fdv');
  END IF;

  RETURN QUERY SELECT
    a.id,
    p.id,
    p.codigo,
    p.versao,
    p.nome,
    p.modalidade,
    a.ciclo,
    a.adicionais,
    a.teste_ate,
    (a.teste_ate IS NOT NULL AND NOT a.paga AND (now() AT TIME ZONE v_fuso)::date > a.teste_ate),
    a.paga,
    a.vendedores_fdv,
    a.vendedores_fdv_em,
    v_u_lim,
    v_u_uso,
    v_f_lim,
    v_f_uso,
    v_modulos;
END $$;
COMMENT ON FUNCTION plataforma.licencas_do_tenant() IS
  'RN-PLA-02 / RN-PLA-04 (0125, ADR 0022 §4 e §8): SECURITY INVOKER sob RLS (lê app.tenant_id), serializa por pg_advisory_xact_lock na transação, devolve assinatura + contratado + em uso de usuários e filiais emissoras; vazio se o tenant não tem assinatura. EXECUTE de macuxierp_app e macuxierp_config. T-0054.';

-- Interna SECURITY DEFINER para uso das funções do /config (não depende de app.tenant_id e faz FOR UPDATE na assinatura).
CREATE OR REPLACE FUNCTION plataforma.licencas_para_config(p_tenant_id uuid)
  RETURNS TABLE (
    assinatura_id uuid,
    plano_id uuid,
    plano_codigo text,
    plano_versao integer,
    plano_nome text,
    modalidade text,
    ciclo text,
    adicionais jsonb,
    teste_ate date,
    teste_vencido boolean,
    paga boolean,
    vendedores_fdv integer,
    vendedores_fdv_em timestamptz,
    usuarios_contratados integer,
    usuarios_em_uso integer,
    filiais_emissoras_contratadas integer,
    filiais_emissoras_em_uso integer,
    modulos_do_plano text[],
    plano jsonb
  )
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_fuso text;
  a plataforma.assinatura;
  p plataforma.plano;
  v_u_uso integer;
  v_f_uso integer;
  v_u_lim integer;
  v_f_lim integer;
  v_modulos text[];
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('plataforma.assinatura:' || p_tenant_id::text, 0));

  SELECT x.* INTO a
  FROM plataforma.assinatura x
  WHERE x.tenant_id = p_tenant_id AND x.deleted_at IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT x.* INTO p FROM plataforma.plano x WHERE x.id = a.plano_id AND x.deleted_at IS NULL;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT t.fuso INTO v_fuso FROM plataforma.tenant t WHERE t.id = p_tenant_id;
  v_fuso := coalesce(v_fuso, 'America/Manaus');

  SELECT count(*)::integer INTO v_u_uso
  FROM plataforma.usuario u
  WHERE u.tenant_id = p_tenant_id
    AND u.deleted_at IS NULL
    AND u.ativo = true
    AND (
      u.isencao_licenca IS NULL
      OR (u.isencao_licenca = 'implantacao' AND now() >= u.created_at + interval '60 days')
    );

  SELECT count(*)::integer INTO v_f_uso
  FROM cadastros.filial f
  WHERE f.tenant_id = p_tenant_id
    AND f.deleted_at IS NULL
    AND f.emissora = true;

  v_u_lim := CASE
    WHEN p.limite_usuarios IS NULL THEN NULL
    ELSE p.limite_usuarios + plataforma.adicional_qtd(a.adicionais, 'usuario_extra')
  END;
  v_f_lim := CASE
    WHEN p.limite_filiais_emissoras IS NULL THEN NULL
    ELSE p.limite_filiais_emissoras + plataforma.adicional_qtd(a.adicionais, 'filial_extra')
  END;

  v_modulos := p.modulos;
  IF plataforma.adicional_qtd(a.adicionais, 'integracao_fdv') > 0
     AND NOT ('integracao-fdv' = ANY(v_modulos)) THEN
    v_modulos := array_append(v_modulos, 'integracao-fdv');
  END IF;

  RETURN QUERY SELECT
    a.id, p.id, p.codigo, p.versao, p.nome, p.modalidade, a.ciclo, a.adicionais,
    a.teste_ate,
    (a.teste_ate IS NOT NULL AND NOT a.paga AND (now() AT TIME ZONE v_fuso)::date > a.teste_ate),
    a.paga, a.vendedores_fdv, a.vendedores_fdv_em,
    v_u_lim, v_u_uso, v_f_lim, v_f_uso, v_modulos, plataforma.plano_json(p);
END $$;
COMMENT ON FUNCTION plataforma.licencas_para_config(uuid) IS
  'Interna (0125): mesma contagem da licencas_do_tenant() para uso interno das funções SECURITY DEFINER do /config, com advisory lock + FOR UPDATE na assinatura. T-0054.';

-- Interna: aplica trava de usuário no /config (criação, reativação, retirada de isenção) quando a empresa tem assinatura.
CREATE OR REPLACE FUNCTION plataforma.exigir_vaga_usuario_config(p_tenant_id uuid) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_lic record;
BEGIN
  IF coalesce(nullif(current_setting('macuxierp.planos_ativos', true), ''), 'on') = 'off' THEN
    RETURN;
  END IF;
  SELECT * INTO v_lic FROM plataforma.licencas_para_config(p_tenant_id);
  IF NOT FOUND THEN
    RETURN;
  END IF;
  IF v_lic.teste_vencido THEN
    RAISE EXCEPTION 'teste vencido sem pagamento' USING ERRCODE = '22023', HINT = 'TESTE_VENCIDO';
  END IF;
  IF v_lic.usuarios_contratados IS NOT NULL AND v_lic.usuarios_em_uso >= v_lic.usuarios_contratados THEN
    RAISE EXCEPTION 'licenças de usuário esgotadas'
      USING ERRCODE = '22023', HINT = 'LICENCAS_ESGOTADAS',
        DETAIL = jsonb_build_object('item', 'usuarios', 'contratado', v_lic.usuarios_contratados, 'em_uso', v_lic.usuarios_em_uso)::text;
  END IF;
END $$;
COMMENT ON FUNCTION plataforma.exigir_vaga_usuario_config(uuid) IS
  'Interna (0125): confere teste_vencido e teto de usuários na mesma transação para funções do /config (RN-PLA-04). Sem assinatura ou com macuxierp.planos_ativos = off, não trava. T-0054.';

CREATE OR REPLACE FUNCTION plataforma.assinatura_ficha_json(p_tenant_id uuid) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_lic record;
  v_plano plataforma.plano;
  v_mensal integer := 0;
  v_anual integer := 0;
  v_elem jsonb;
  v_qtd integer;
BEGIN
  SELECT * INTO v_lic FROM plataforma.licencas_para_config(p_tenant_id);
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT * INTO v_plano FROM plataforma.plano WHERE id = v_lic.plano_id;

  IF v_plano.modalidade = 'interno' OR NOT v_plano.cobranca THEN
    v_mensal := 0;
    v_anual := 0;
  ELSE
    IF v_plano.modalidade = 'combo_fdv' THEN
      v_mensal := greatest(v_plano.minimo_mensal_centavos, coalesce(v_lic.vendedores_fdv, 0) * v_plano.preco_por_vendedor_centavos);
    ELSE
      v_mensal := v_plano.preco_mensal_centavos;
    END IF;
    FOR v_elem IN SELECT x.value FROM jsonb_array_elements(v_plano.adicionais) x LOOP
      v_qtd := plataforma.adicional_qtd(v_lic.adicionais, v_elem ->> 'codigo');
      IF v_qtd > 0 THEN
        v_mensal := v_mensal + v_qtd * coalesce((v_elem ->> 'preco_unitario_centavos')::integer, 0);
      END IF;
    END LOOP;
    v_anual := (12 - v_plano.meses_gratis_anual) * v_mensal;
  END IF;

  RETURN jsonb_build_object(
    'id', v_lic.assinatura_id,
    'tenant_id', p_tenant_id,
    'plano', v_lic.plano,
    'ciclo', v_lic.ciclo,
    'adicionais', v_lic.adicionais,
    'teste_ate', CASE WHEN v_lic.teste_ate IS NULL THEN NULL ELSE to_char(v_lic.teste_ate, 'YYYY-MM-DD') END,
    'teste_vencido', v_lic.teste_vencido,
    'paga', v_lic.paga,
    'vendedores_fdv', v_lic.vendedores_fdv,
    'vendedores_fdv_em', plataforma.instante_iso(v_lic.vendedores_fdv_em),
    'usuarios', jsonb_build_object('contratado', v_lic.usuarios_contratados, 'em_uso', v_lic.usuarios_em_uso),
    'filiais_emissoras', jsonb_build_object('contratado', v_lic.filiais_emissoras_contratadas, 'em_uso', v_lic.filiais_emissoras_em_uso),
    'modulos_do_plano', to_jsonb(v_lic.modulos_do_plano),
    'valor_mensal_centavos', v_mensal,
    'valor_anual_centavos', v_anual
  );
END $$;
COMMENT ON FUNCTION plataforma.assinatura_ficha_json(uuid) IS
  'Interna (0125): monta a ficha JSON completa da assinatura do tenant com contagem e valores (RN-PLA-02, RN-PLA-06). T-0054.';

-- ---------------------------------------------------------------------------------------------------------------
-- 6. Cinco funções sa_* da lista fechada (ADR 0022 §8).
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION plataforma.sa_listar_planos() RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
BEGIN
  RETURN coalesce((
    SELECT jsonb_agg(plataforma.plano_json(p) ORDER BY p.ordem, p.codigo)
    FROM (
      SELECT DISTINCT ON (codigo) *
      FROM plataforma.plano
      WHERE ativo AND deleted_at IS NULL
      ORDER BY codigo, versao DESC
    ) p
  ), '[]'::jsonb);
END $$;
COMMENT ON FUNCTION plataforma.sa_listar_planos() IS
  'Portal /config (0125, ADR 0022 §8): lista os planos ativos (última versão de cada código), ordenados por ordem e código. Só macuxierp_config. T-0054.';

CREATE OR REPLACE FUNCTION plataforma.sa_ler_assinatura(p_tenant_id uuid) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  t plataforma.tenant;
BEGIN
  SELECT * INTO t FROM plataforma.tenant x WHERE x.id = p_tenant_id AND plataforma.empresa_visivel(x);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'empresa não encontrada' USING ERRCODE = 'no_data_found';
  END IF;
  RETURN plataforma.assinatura_ficha_json(t.id);
END $$;
COMMENT ON FUNCTION plataforma.sa_ler_assinatura(uuid) IS
  'Portal /config (0125, ADR 0022 §8): devolve a ficha da assinatura do tenant (ou NULL se sem assinatura). Só macuxierp_config. T-0054.';

CREATE OR REPLACE FUNCTION plataforma.sa_gravar_assinatura(
  p_tenant_id uuid,
  p_plano_id uuid,
  p_ciclo text,
  p_adicionais jsonb,
  p_teste boolean,
  p_pedido_id uuid
) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  t plataforma.tenant;
  p plataforma.plano;
  v_adicionais jsonb;
  v_teste_ate date;
  v_paga boolean;
  v_ass uuid;
  v_mod text;
  v_modulos text[];
BEGIN
  IF p_ciclo IS NULL OR p_ciclo NOT IN ('mensal', 'anual') THEN
    RAISE EXCEPTION 'ciclo inválido' USING ERRCODE = 'check_violation';
  END IF;
  t := plataforma.empresa_alvo(p_tenant_id, true);
  PERFORM pg_advisory_xact_lock(hashtextextended('plataforma.assinatura:' || t.id::text, 0));

  -- Idempotência por pedido_id (ADR 0022 §8).
  IF p_pedido_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM plataforma.assinatura_historico h
    WHERE h.tenant_id = t.id AND h.pedido_id = p_pedido_id
  ) THEN
    RETURN plataforma.assinatura_ficha_json(t.id);
  END IF;

  IF EXISTS (SELECT 1 FROM plataforma.assinatura a WHERE a.tenant_id = t.id AND a.deleted_at IS NULL) THEN
    RAISE EXCEPTION 'empresa já possui assinatura' USING ERRCODE = 'unique_violation';
  END IF;

  SELECT * INTO p FROM plataforma.plano x WHERE x.id = p_plano_id AND x.deleted_at IS NULL;
  IF NOT FOUND OR NOT p.ativo THEN
    RAISE EXCEPTION 'plano inativo ou inexistente' USING ERRCODE = '22023', HINT = 'PLANO_INATIVO';
  END IF;

  v_adicionais := plataforma.validar_adicionais_plano(p, p_adicionais);

  IF p.modalidade = 'interno' OR NOT p.cobranca THEN
    v_teste_ate := NULL;
    v_paga := true;
  ELSIF coalesce(p_teste, false) AND p.dias_teste > 0 THEN
    -- RN-PLA-06: hoje + dias_teste - 1 no fuso da empresa, inclusive.
    v_teste_ate := ((now() AT TIME ZONE coalesce(t.fuso, 'America/Manaus'))::date + (p.dias_teste - 1));
    v_paga := false;
  ELSE
    v_teste_ate := NULL;
    v_paga := true;
  END IF;

  INSERT INTO plataforma.assinatura (tenant_id, plano_id, ciclo, adicionais, teste_ate, paga, pedido_id)
  VALUES (t.id, p.id, p_ciclo, v_adicionais, v_teste_ate, v_paga, p_pedido_id)
  RETURNING id INTO v_ass;

  INSERT INTO plataforma.assinatura_historico (
    tenant_id, assinatura_id, evento, plano_novo_id, ciclo_novo, adicionais_depois, pedido_id, superadmin_id
  ) VALUES (
    t.id, v_ass, 'criar', p.id, p_ciclo, v_adicionais, p_pedido_id, v_sa
  );

  -- Liga os módulos do plano (e integracao-fdv se contratada como adicional), nunca desliga os existentes.
  v_modulos := p.modulos;
  IF plataforma.adicional_qtd(v_adicionais, 'integracao_fdv') > 0
     AND NOT ('integracao-fdv' = ANY(v_modulos)) THEN
    v_modulos := array_append(v_modulos, 'integracao-fdv');
  END IF;
  FOREACH v_mod IN ARRAY v_modulos LOOP
    INSERT INTO plataforma.tenant_modulo (tenant_id, modulo, ativo)
    VALUES (t.id, v_mod, true)
    ON CONFLICT (tenant_id, modulo) DO UPDATE SET ativo = true, deleted_at = NULL;
  END LOOP;

  PERFORM plataforma.auditar_superadmin(
    t.id, v_sa, 'plataforma.assinatura.criar', 'assinatura', v_ass, NULL,
    jsonb_build_object('plano', p.codigo, 'versao', p.versao, 'ciclo', p_ciclo, 'adicionais', v_adicionais,
      'teste_ate', v_teste_ate, 'paga', v_paga),
    p_pedido_id::text
  );
  RETURN plataforma.assinatura_ficha_json(t.id);
END $$;
COMMENT ON FUNCTION plataforma.sa_gravar_assinatura(uuid, uuid, text, jsonb, boolean, uuid) IS
  'Portal /config (0125, ADR 0022 §8): cria a assinatura do tenant (idempotente por pedido_id), grava histórico, liga módulos do plano e audita. Só macuxierp_config. T-0054.';

CREATE OR REPLACE FUNCTION plataforma.sa_trocar_plano(
  p_tenant_id uuid,
  p_plano_id uuid,
  p_ciclo text,
  p_adicionais jsonb,
  p_vendedores_fdv integer,
  p_pedido_id uuid
) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  t plataforma.tenant;
  a plataforma.assinatura;
  p_ant plataforma.plano;
  p_novo plataforma.plano;
  v_adicionais jsonb;
  v_lic record;
  v_novo_u_lim integer;
  v_novo_f_lim integer;
  v_violacoes jsonb := '[]'::jsonb;
  v_mod text;
  v_modulos text[];
BEGIN
  IF p_ciclo IS NULL OR p_ciclo NOT IN ('mensal', 'anual') THEN
    RAISE EXCEPTION 'ciclo inválido' USING ERRCODE = 'check_violation';
  END IF;
  IF p_vendedores_fdv IS NOT NULL AND p_vendedores_fdv < 0 THEN
    RAISE EXCEPTION 'vendedores_fdv inválido' USING ERRCODE = 'check_violation';
  END IF;

  t := plataforma.empresa_alvo(p_tenant_id, true);
  PERFORM pg_advisory_xact_lock(hashtextextended('plataforma.assinatura:' || t.id::text, 0));

  -- Idempotência por pedido_id (ADR 0022 §5 e §8).
  IF p_pedido_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM plataforma.assinatura_historico h
    WHERE h.tenant_id = t.id AND h.pedido_id = p_pedido_id
  ) THEN
    RETURN plataforma.assinatura_ficha_json(t.id);
  END IF;

  SELECT * INTO a FROM plataforma.assinatura x WHERE x.tenant_id = t.id AND x.deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'assinatura não encontrada' USING ERRCODE = 'no_data_found';
  END IF;

  SELECT * INTO p_ant FROM plataforma.plano x WHERE x.id = a.plano_id;
  SELECT * INTO p_novo FROM plataforma.plano x WHERE x.id = p_plano_id AND x.deleted_at IS NULL;
  IF NOT FOUND OR NOT p_novo.ativo THEN
    RAISE EXCEPTION 'plano inativo ou inexistente' USING ERRCODE = '22023', HINT = 'PLANO_INATIVO';
  END IF;

  v_adicionais := plataforma.validar_adicionais_plano(p_novo, p_adicionais);

  -- RN-PLA-05: confere se o novo plano + adicionais comporta o uso atual (usuários e filiais emissoras).
  SELECT * INTO v_lic FROM plataforma.licencas_para_config(t.id);
  v_novo_u_lim := CASE
    WHEN p_novo.limite_usuarios IS NULL THEN NULL
    ELSE p_novo.limite_usuarios + plataforma.adicional_qtd(v_adicionais, 'usuario_extra')
  END;
  v_novo_f_lim := CASE
    WHEN p_novo.limite_filiais_emissoras IS NULL THEN NULL
    ELSE p_novo.limite_filiais_emissoras + plataforma.adicional_qtd(v_adicionais, 'filial_extra')
  END;

  IF v_novo_u_lim IS NOT NULL AND v_lic.usuarios_em_uso > v_novo_u_lim THEN
    v_violacoes := v_violacoes || jsonb_build_array(jsonb_build_object(
      'item', 'usuarios', 'contratado', v_novo_u_lim, 'em_uso', v_lic.usuarios_em_uso
    ));
  END IF;
  IF v_novo_f_lim IS NOT NULL AND v_lic.filiais_emissoras_em_uso > v_novo_f_lim THEN
    v_violacoes := v_violacoes || jsonb_build_array(jsonb_build_object(
      'item', 'filiais_emissoras', 'contratado', v_novo_f_lim, 'em_uso', v_lic.filiais_emissoras_em_uso
    ));
  END IF;
  IF jsonb_array_length(v_violacoes) > 0 THEN
    RAISE EXCEPTION 'plano abaixo do uso atual'
      USING ERRCODE = '22023', HINT = 'PLANO_ABAIXO_DO_USO', DETAIL = v_violacoes::text;
  END IF;

  UPDATE plataforma.assinatura
  SET plano_id = p_novo.id,
      ciclo = p_ciclo,
      adicionais = v_adicionais,
      teste_ate = CASE WHEN p_novo.modalidade = 'interno' OR NOT p_novo.cobranca THEN NULL ELSE teste_ate END,
      paga = CASE WHEN p_novo.modalidade = 'interno' OR NOT p_novo.cobranca THEN true ELSE paga END,
      vendedores_fdv = CASE WHEN p_vendedores_fdv IS NOT NULL THEN p_vendedores_fdv ELSE vendedores_fdv END,
      vendedores_fdv_em = CASE WHEN p_vendedores_fdv IS NOT NULL THEN now() ELSE vendedores_fdv_em END,
      pedido_id = coalesce(p_pedido_id, pedido_id)
  WHERE id = a.id;

  INSERT INTO plataforma.assinatura_historico (
    tenant_id, assinatura_id, evento, plano_anterior_id, plano_novo_id,
    ciclo_anterior, ciclo_novo, adicionais_antes, adicionais_depois,
    vendedores_fdv, pedido_id, superadmin_id
  ) VALUES (
    t.id, a.id, 'trocar', a.plano_id, p_novo.id,
    a.ciclo, p_ciclo, a.adicionais, v_adicionais,
    p_vendedores_fdv, p_pedido_id, v_sa
  );

  -- RN-PLA-05: liga os módulos do plano novo, nunca desliga módulo em uso.
  v_modulos := p_novo.modulos;
  IF plataforma.adicional_qtd(v_adicionais, 'integracao_fdv') > 0
     AND NOT ('integracao-fdv' = ANY(v_modulos)) THEN
    v_modulos := array_append(v_modulos, 'integracao-fdv');
  END IF;
  FOREACH v_mod IN ARRAY v_modulos LOOP
    INSERT INTO plataforma.tenant_modulo (tenant_id, modulo, ativo)
    VALUES (t.id, v_mod, true)
    ON CONFLICT (tenant_id, modulo) DO UPDATE SET ativo = true, deleted_at = NULL;
  END LOOP;

  PERFORM plataforma.auditar_superadmin(
    t.id, v_sa, 'plataforma.assinatura.trocar', 'assinatura', a.id,
    jsonb_build_object('plano', p_ant.codigo, 'versao', p_ant.versao, 'ciclo', a.ciclo, 'adicionais', a.adicionais),
    jsonb_build_object('plano', p_novo.codigo, 'versao', p_novo.versao, 'ciclo', p_ciclo, 'adicionais', v_adicionais,
      'vendedores_fdv', p_vendedores_fdv),
    p_pedido_id::text
  );
  RETURN plataforma.assinatura_ficha_json(t.id);
END $$;
COMMENT ON FUNCTION plataforma.sa_trocar_plano(uuid, uuid, text, jsonb, integer, uuid) IS
  'Portal /config (0125, ADR 0022 §5 e §8): troca o plano da empresa com FOR UPDATE, recusa downgrade abaixo do uso (22023 PLANO_ABAIXO_DO_USO), idempotente por pedido_id, grava histórico, liga módulos do plano novo e audita. Só macuxierp_config. T-0054.';

CREATE OR REPLACE FUNCTION plataforma.sa_marcar_isencao_licenca(
  p_tenant_id uuid,
  p_usuario_id uuid,
  p_isencao text
) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  t plataforma.tenant;
  u plataforma.usuario;
  v_antes text;
  v_estava_isento boolean;
  v_vai_isentar boolean;
BEGIN
  IF p_isencao IS NOT NULL AND p_isencao NOT IN ('equipe_macuxi', 'servico_integracao', 'implantacao') THEN
    RAISE EXCEPTION 'isenção inválida' USING ERRCODE = 'check_violation';
  END IF;
  t := plataforma.empresa_alvo(p_tenant_id, false);
  u := plataforma.usuario_alvo(t.id, p_usuario_id);

  -- Repetir o mesmo valor não grava nem audita (ADR 0022 §2).
  IF u.isencao_licenca IS NOT DISTINCT FROM p_isencao THEN
    RETURN plataforma.usuario_json(u);
  END IF;

  IF p_isencao = 'implantacao' AND u.perfil <> 'analista_implantacao' THEN
    RAISE EXCEPTION 'isenção implantacao só vale para perfil analista_implantacao' USING ERRCODE = 'check_violation';
  END IF;

  -- Se o usuário está ativo, estava efetivamente isento e deixará de estar, passa pela trava de licenças (RN-PLA-04).
  v_estava_isento := coalesce(
    u.isencao_licenca IN ('equipe_macuxi', 'servico_integracao')
    OR (u.isencao_licenca = 'implantacao' AND now() < u.created_at + interval '60 days'),
    false
  );
  v_vai_isentar := coalesce(
    p_isencao IN ('equipe_macuxi', 'servico_integracao')
    OR (p_isencao = 'implantacao' AND now() < u.created_at + interval '60 days'),
    false
  );
  IF u.ativo AND v_estava_isento AND NOT v_vai_isentar THEN
    PERFORM plataforma.exigir_vaga_usuario_config(t.id);
  END IF;

  v_antes := u.isencao_licenca;
  UPDATE plataforma.usuario SET isencao_licenca = p_isencao WHERE id = u.id RETURNING * INTO u;

  PERFORM plataforma.auditar_superadmin(
    t.id, v_sa, 'plataforma.usuario.isencao_licenca', 'usuario', u.id,
    jsonb_build_object('isencao_licenca', v_antes),
    jsonb_build_object('isencao_licenca', u.isencao_licenca),
    NULL
  );
  RETURN plataforma.usuario_json(u);
END $$;
COMMENT ON FUNCTION plataforma.sa_marcar_isencao_licenca(uuid, uuid, text) IS
  'Portal /config (0125, ADR 0022 §2 e §8): marca ou tira isencao_licenca do usuário do tenant (equipe_macuxi, servico_integracao, implantacao ou NULL). Tirar de usuário ativo confere a trava (22023 LICENCAS_ESGOTADAS / TESTE_VENCIDO). Toda mudança é auditada sem PII. Só macuxierp_config. T-0054.';

-- ---------------------------------------------------------------------------------------------------------------
-- 7. Trava de licenças dentro das funções de usuário da 0078/0079 (só quando há assinatura).
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION plataforma.empresa_usuario_criar(p_id uuid, p_email text, p_nome text, p_perfil text,
  p_senha_hash text, p_filial_ids uuid[], p_request_id text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  v_email text := lower(btrim(coalesce(p_email, '')));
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
  PERFORM plataforma.exigir_vaga_usuario_config(t.id);
  PERFORM plataforma.exigir_email_livre(v_email);
  INSERT INTO plataforma.usuario (tenant_id, email, nome, senha_hash, perfil, filial_ids, deve_trocar_senha)
  VALUES (t.id, v_email, btrim(p_nome), p_senha_hash, p_perfil, coalesce(p_filial_ids, '{}'), true)
  RETURNING * INTO u;
  PERFORM plataforma.auditar_superadmin(t.id, v_sa, 'plataforma.usuario.criar', 'usuario', u.id, NULL,
    jsonb_build_object('perfil', u.perfil, 'ativo', true), p_request_id);
  RETURN plataforma.usuario_json(u);
END $$;

CREATE OR REPLACE FUNCTION plataforma.usuario_mudar_situacao(p_id uuid, p_usuario uuid, p_acao text, p_request_id text)
  RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  t plataforma.tenant;
  u plataforma.usuario;
  v_revogadas integer := 0;
  v_isento boolean;
BEGIN
  t := plataforma.empresa_alvo(p_id, false);
  IF p_acao = 'excluir' AND plataforma.auditoria_repetida(t.id, 'plataforma.usuario.excluir', p_request_id, p_usuario) IS NOT NULL THEN
    RETURN jsonb_build_object('id', p_usuario, 'situacao', 'excluido');
  END IF;
  u := plataforma.usuario_alvo(t.id, p_usuario);
  IF (p_acao = 'reativar' AND u.ativo) OR (p_acao = 'inativar' AND NOT u.ativo) THEN
    RETURN plataforma.usuario_json(u);
  END IF;
  IF p_acao IN ('inativar', 'excluir') AND u.perfil = 'administrador' AND u.ativo THEN
    PERFORM plataforma.exigir_outro_admin(t.id, u.id);
  END IF;
  IF p_acao = 'reativar' THEN
    v_isento := coalesce(
      u.isencao_licenca IN ('equipe_macuxi', 'servico_integracao')
      OR (u.isencao_licenca = 'implantacao' AND now() < u.created_at + interval '60 days'),
      false
    );
    IF NOT v_isento THEN
      PERFORM plataforma.exigir_vaga_usuario_config(t.id);
    END IF;
    UPDATE plataforma.usuario SET ativo = true WHERE id = u.id RETURNING * INTO u;
  ELSE
    UPDATE plataforma.usuario SET ativo = false,
        deleted_at = CASE WHEN p_acao = 'excluir' THEN now() END
      WHERE id = u.id RETURNING * INTO u;
    v_revogadas := plataforma.revogar_sessoes_usuario(t.id, u.id);
  END IF;
  PERFORM plataforma.auditar_superadmin(t.id, v_sa, 'plataforma.usuario.' || p_acao, 'usuario', u.id, NULL,
    jsonb_build_object('situacao', plataforma.usuario_situacao(u), 'sessoes_revogadas', v_revogadas), p_request_id);
  RETURN plataforma.usuario_json(u);
END $$;

-- ---------------------------------------------------------------------------------------------------------------
-- 8. Matriz de permissões do /config (amplia a 0123 com as 5 funções sa_* de planos).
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
    -- Planos e licenças (T-0054, 0125)
    ('plataforma.sa_listar_planos', 'empresas', 'ver'),
    ('plataforma.sa_ler_assinatura', 'empresas', 'ver'),
    ('plataforma.sa_gravar_assinatura', 'empresas', 'editar'),
    ('plataforma.sa_trocar_plano', 'empresas', 'editar'),
    ('plataforma.sa_marcar_isencao_licenca', 'usuarios_clientes', 'editar'),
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
-- 9. Privilégios mínimos: nada para PUBLIC; internas sem EXECUTE; sa_* só macuxierp_config; licencas_do_tenant app+config.
-- ---------------------------------------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION
  plataforma.adicional_qtd(jsonb, text),
  plataforma.validar_adicionais_plano(plataforma.plano, jsonb),
  plataforma.plano_json(plataforma.plano),
  plataforma.licencas_para_config(uuid),
  plataforma.exigir_vaga_usuario_config(uuid),
  plataforma.assinatura_ficha_json(uuid),
  plataforma.licencas_do_tenant(),
  plataforma.sa_listar_planos(),
  plataforma.sa_ler_assinatura(uuid),
  plataforma.sa_gravar_assinatura(uuid, uuid, text, jsonb, boolean, uuid),
  plataforma.sa_trocar_plano(uuid, uuid, text, jsonb, integer, uuid),
  plataforma.sa_marcar_isencao_licenca(uuid, uuid, text),
  plataforma.usuario_json(plataforma.usuario),
  plataforma.usuario_mudar_situacao(uuid, uuid, text, text),
  plataforma.empresa_usuario_criar(uuid, text, text, text, text, uuid[], text),
  plataforma.permissao_da_funcao()
  FROM PUBLIC;

GRANT EXECUTE ON FUNCTION plataforma.licencas_do_tenant(), plataforma.adicional_qtd(jsonb, text)
  TO macuxierp_app, macuxierp_config;

GRANT EXECUTE ON FUNCTION
  plataforma.sa_listar_planos(),
  plataforma.sa_ler_assinatura(uuid),
  plataforma.sa_gravar_assinatura(uuid, uuid, text, jsonb, boolean, uuid),
  plataforma.sa_trocar_plano(uuid, uuid, text, jsonb, integer, uuid),
  plataforma.sa_marcar_isencao_licenca(uuid, uuid, text),
  plataforma.empresa_usuario_criar(uuid, text, text, text, text, uuid[], text)
  TO macuxierp_config;
