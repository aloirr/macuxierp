-- 0150_empresa_cadastro_completo.sql
-- T-0240 — Cadastro completo de Nova Empresa em popup amplo (960 px):
--   1. Coluna opcional inscricao_municipal em core.empresa e cadastros.filial (idempotente).
--   2. Inclui inscricao_municipal em plataforma.empresa_ficha_json e plataforma.empresa_salvar_ficha.
--   3. plataforma.empresa_inicializar_cadastro(uuid, jsonb, text): grava dados cadastrais/fiscais
--      em core.empresa, valida unicidade de CNPJ e subdomínio e cria a filial matriz emissora em
--      cadastros.filial na mesma transação (respeitando limite 60 chars NF-e).
--   4. plataforma.empresa_primeiro_admin_criar_completo(...): cria o 1º administrador permitindo
--      escolher deve_trocar_senha e vincular a filial matriz.
--   5. Atualiza plataforma.permissao_da_funcao() com as novas funções (0149 + 0150).
-- Dono: banco-dados.

SET LOCAL lock_timeout = '5s';

-- 1. Inscrição municipal opcional em core.empresa e cadastros.filial
ALTER TABLE core.empresa
  ADD COLUMN IF NOT EXISTS inscricao_municipal text CHECK (length(inscricao_municipal) <= 20);

ALTER TABLE cadastros.filial
  ADD COLUMN IF NOT EXISTS inscricao_municipal text CHECK (length(inscricao_municipal) <= 20);

-- 2. Expor inscricao_municipal na ficha JSON da empresa
CREATE OR REPLACE FUNCTION plataforma.empresa_ficha_json(p_tenant uuid) RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT jsonb_build_object(
    'nome_fantasia', e.nome_fantasia, 'ie', e.ie, 'inscricao_municipal', e.inscricao_municipal,
    'logradouro', e.logradouro, 'numero', e.numero, 'complemento', e.complemento, 'bairro', e.bairro,
    'cep', e.cep, 'municipio_ibge', e.municipio_ibge, 'uf', e.uf,
    'email_mascarado', plataforma.mascarar_email(e.email),
    'telefone_mascarado', plataforma.mascarar_telefone(e.telefone),
    'cnae_principal', e.cnae_principal, 'regime_receita', e.regime_receita,
    'situacao_cadastral', e.situacao_cadastral,
    'situacao_cadastral_data', to_char(e.situacao_cadastral_data, 'YYYY-MM-DD'),
    'data_abertura', to_char(e.data_abertura, 'YYYY-MM-DD'),
    'natureza_juridica', e.natureza_juridica, 'porte', e.porte, 'cnae_secundarios', e.cnae_secundarios,
    'receita_fonte', e.receita_fonte,
    'receita_consultada_em', plataforma.instante_iso(e.receita_consultada_em))
  FROM core.empresa e
  WHERE e.id = plataforma.empresa_core_id(p_tenant)
$$;
COMMENT ON FUNCTION plataforma.empresa_ficha_json(uuid) IS
  'Interna (0063; inscricao_municipal na 0150): a ficha da Receita da core.empresa viva do tenant, com email_mascarado e telefone_mascarado, nunca os completos; NULL sem a linha. T-0101, T-0240.';

-- 3. Incluir inscricao_municipal em plataforma.empresa_salvar_ficha
CREATE OR REPLACE FUNCTION plataforma.empresa_salvar_ficha(p_id uuid, p_ficha jsonb, p_request_id text)
  RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  v_colunas CONSTANT text[] := ARRAY['razao_social', 'nome_fantasia', 'ie', 'inscricao_municipal',
    'logradouro', 'numero', 'complemento', 'bairro', 'cep', 'municipio_ibge', 'uf', 'email', 'telefone',
    'cnae_principal', 'regime_receita', 'situacao_cadastral', 'situacao_cadastral_data',
    'data_abertura', 'natureza_juridica', 'porte', 'cnae_secundarios'];
  v_chaves CONSTANT text[] := v_colunas || ARRAY['fonte', 'consultado_em'];
  v_ufs CONSTANT text[] := ARRAY['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA',
    'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];
  t plataforma.tenant;
  e core.empresa;
  n core.empresa;
  v_fora text;
  v_fonte text := p_ficha ->> 'fonte';
  v_quando timestamptz;
  v_bruto text;
  v_txt text;
  v_alterados text[];
BEGIN
  IF p_ficha IS NULL OR jsonb_typeof(p_ficha) <> 'object' THEN
    RAISE EXCEPTION 'ficha inválida' USING ERRCODE = 'check_violation';
  END IF;
  SELECT string_agg(k, ', ' ORDER BY k) INTO v_fora FROM jsonb_object_keys(p_ficha) k WHERE k <> ALL (v_chaves);
  IF v_fora IS NOT NULL THEN
    RAISE EXCEPTION 'campo fora da lista fechada da ficha: %', v_fora USING ERRCODE = 'check_violation';
  END IF;
  IF v_fonte IS NULL OR v_fonte NOT IN ('brasilapi', 'viacep', 'receita-aberta', 'cache', 'sefaz', 'manual') THEN
    RAISE EXCEPTION 'fonte inválida' USING ERRCODE = 'check_violation';
  END IF;
  BEGIN
    v_quando := coalesce((p_ficha ->> 'consultado_em')::timestamptz, now());
  EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format OR invalid_text_representation THEN
    RAISE EXCEPTION 'consultado_em inválido' USING ERRCODE = 'check_violation';
  END;
  IF v_quando > now() + interval '5 minutes' THEN
    RAISE EXCEPTION 'consultado_em no futuro' USING ERRCODE = 'check_violation';
  END IF;

  t := plataforma.empresa_alvo(p_id, false);
  e := plataforma.empresa_travada(t.id);

  IF p_request_id IS NOT NULL THEN
    SELECT a.depois -> 'campos' INTO v_txt FROM plataforma.auditoria a
     WHERE a.tenant_id = t.id AND a.entidade = 'empresa' AND a.entidade_id = e.id
       AND a.acao = 'plataforma.empresa.salvar_ficha' AND a.request_id = p_request_id
     ORDER BY a.ocorrido_em LIMIT 1;
    IF FOUND THEN
      RETURN jsonb_build_object('ficha', plataforma.empresa_ficha_json(t.id), 'alterados', v_txt::jsonb);
    END IF;
  END IF;

  n := e;
  IF p_ficha ? 'razao_social' THEN
    v_txt := plataforma.receita_texto('razao_social', p_ficha ->> 'razao_social', 150);
    IF v_txt IS NULL OR length(v_txt) < 2 THEN
      RAISE EXCEPTION 'campo obrigatório: razao_social' USING ERRCODE = 'check_violation';
    END IF;
    n.razao_social := v_txt;
  END IF;
  IF p_ficha ? 'nome_fantasia' THEN
    n.nome_fantasia := plataforma.receita_texto('nome_fantasia', p_ficha ->> 'nome_fantasia', 150);
  END IF;
  IF p_ficha ? 'ie' THEN
    v_bruto := p_ficha ->> 'ie';
    v_txt := upper(regexp_replace(coalesce(v_bruto, ''), '[.\-/[:space:]]', '', 'g'));
    n.ie := plataforma.ficha_exigir('ie', v_bruto, CASE WHEN v_txt ~ '^([0-9]{2,14}|ISENTO)$' THEN v_txt END);
  END IF;
  IF p_ficha ? 'inscricao_municipal' THEN
    n.inscricao_municipal := plataforma.receita_texto('inscricao_municipal', p_ficha ->> 'inscricao_municipal', 20);
  END IF;
  IF p_ficha ? 'logradouro' THEN
    n.logradouro := plataforma.receita_texto('logradouro', p_ficha ->> 'logradouro', 120);
  END IF;
  IF p_ficha ? 'numero' THEN n.numero := plataforma.receita_texto('numero', p_ficha ->> 'numero', 20); END IF;
  IF p_ficha ? 'complemento' THEN
    n.complemento := plataforma.receita_texto('complemento', p_ficha ->> 'complemento', 120);
  END IF;
  IF p_ficha ? 'bairro' THEN n.bairro := plataforma.receita_texto('bairro', p_ficha ->> 'bairro', 80); END IF;
  IF p_ficha ? 'situacao_cadastral' THEN
    n.situacao_cadastral := plataforma.receita_texto('situacao_cadastral', p_ficha ->> 'situacao_cadastral', 60);
  END IF;
  IF p_ficha ? 'natureza_juridica' THEN
    n.natureza_juridica := plataforma.receita_texto('natureza_juridica', p_ficha ->> 'natureza_juridica', 120);
  END IF;
  IF p_ficha ? 'porte' THEN n.porte := plataforma.receita_texto('porte', p_ficha ->> 'porte', 60); END IF;
  IF p_ficha ? 'cep' THEN
    v_bruto := p_ficha ->> 'cep';
    n.cep := plataforma.ficha_exigir('cep', v_bruto, plataforma.receita_digitos(v_bruto, '^[0-9]{8}$'));
  END IF;
  IF p_ficha ? 'municipio_ibge' THEN
    v_bruto := p_ficha ->> 'municipio_ibge';
    n.municipio_ibge := plataforma.ficha_exigir('municipio_ibge', v_bruto,
      plataforma.receita_digitos(v_bruto, '^[0-9]{7}$'));
  END IF;
  IF p_ficha ? 'uf' THEN
    v_bruto := p_ficha ->> 'uf';
    v_txt := upper(btrim(v_bruto));
    n.uf := plataforma.ficha_exigir('uf', v_bruto, CASE WHEN v_txt = ANY (v_ufs) THEN v_txt END);
  END IF;
  IF p_ficha ? 'email' THEN
    v_bruto := p_ficha ->> 'email';
    v_txt := lower(btrim(v_bruto));
    n.email := plataforma.ficha_exigir('email', v_bruto,
      CASE WHEN length(v_txt) <= 254 AND v_txt ~ '^[^@[:space:]]+@[^@[:space:]]+$' THEN v_txt END);
  END IF;
  IF p_ficha ? 'telefone' THEN
    v_bruto := p_ficha ->> 'telefone';
    n.telefone := plataforma.ficha_exigir('telefone', v_bruto, plataforma.receita_digitos(v_bruto, '^[0-9]{10,11}$'));
  END IF;
  IF p_ficha ? 'cnae_principal' THEN
    v_bruto := p_ficha ->> 'cnae_principal';
    n.cnae_principal := plataforma.ficha_exigir('cnae_principal', v_bruto,
      lpad(plataforma.receita_digitos(v_bruto, '^[0-9]{6,7}$'), 7, '0'));
  END IF;
  IF p_ficha ? 'regime_receita' THEN
    v_bruto := p_ficha ->> 'regime_receita';
    v_txt := lower(btrim(v_bruto));
    n.regime_receita := plataforma.ficha_exigir('regime_receita', v_bruto,
      CASE WHEN v_txt IN ('mei', 'simples', 'normal') THEN v_txt END);
  END IF;
  IF p_ficha ? 'situacao_cadastral_data' THEN
    v_bruto := p_ficha ->> 'situacao_cadastral_data';
    n.situacao_cadastral_data := plataforma.ficha_exigir('situacao_cadastral_data', v_bruto,
      plataforma.receita_data(v_bruto));
  END IF;
  IF p_ficha ? 'data_abertura' THEN
    v_bruto := p_ficha ->> 'data_abertura';
    n.data_abertura := plataforma.ficha_exigir('data_abertura', v_bruto, plataforma.receita_data(v_bruto));
  END IF;
  IF p_ficha ? 'cnae_secundarios' THEN
    IF jsonb_typeof(p_ficha -> 'cnae_secundarios') = 'null' THEN
      n.cnae_secundarios := NULL;
    ELSIF jsonb_typeof(p_ficha -> 'cnae_secundarios') <> 'array'
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_ficha -> 'cnae_secundarios') i (valor)
                   WHERE plataforma.receita_digitos(i.valor #>> '{}', '^[0-9]{6,7}$') IS NULL) THEN
      RAISE EXCEPTION 'campo inválido: cnae_secundarios' USING ERRCODE = 'check_violation';
    ELSE
      n.cnae_secundarios := (SELECT coalesce(jsonb_agg(c.codigo ORDER BY c.ordem), '[]'::jsonb)
         FROM (SELECT DISTINCT ON (v.codigo) v.codigo, v.ordem
                 FROM (SELECT lpad(plataforma.receita_digitos(i.valor #>> '{}', '^[0-9]{6,7}$'), 7, '0') AS codigo, i.ordem
                         FROM jsonb_array_elements(p_ficha -> 'cnae_secundarios') WITH ORDINALITY i (valor, ordem)) v
                ORDER BY v.codigo, v.ordem) c);
    END IF;
  END IF;

  SELECT coalesce(array_agg(k ORDER BY k), '{}') INTO v_alterados
    FROM unnest(v_colunas) k WHERE to_jsonb(e) -> k IS DISTINCT FROM to_jsonb(n) -> k;

  IF cardinality(v_alterados) = 0 THEN
    RETURN jsonb_build_object('ficha', plataforma.empresa_ficha_json(t.id), 'alterados', '[]'::jsonb);
  END IF;

  UPDATE core.empresa SET razao_social = n.razao_social, nome_fantasia = n.nome_fantasia, ie = n.ie,
      inscricao_municipal = n.inscricao_municipal,
      logradouro = n.logradouro, numero = n.numero, complemento = n.complemento, bairro = n.bairro, cep = n.cep,
      municipio_ibge = n.municipio_ibge, uf = n.uf, email = n.email, telefone = n.telefone,
      cnae_principal = n.cnae_principal, regime_receita = n.regime_receita,
      situacao_cadastral = n.situacao_cadastral, situacao_cadastral_data = n.situacao_cadastral_data,
      data_abertura = n.data_abertura, natureza_juridica = n.natureza_juridica, porte = n.porte,
      cnae_secundarios = n.cnae_secundarios, receita_fonte = v_fonte, receita_consultada_em = v_quando
    WHERE id = e.id;

  PERFORM plataforma.auditar_superadmin(t.id, v_sa, 'plataforma.empresa.salvar_ficha', 'empresa', e.id, NULL,
    jsonb_build_object('campos', to_jsonb(v_alterados), 'quantidade', cardinality(v_alterados)), p_request_id);
  RETURN jsonb_build_object('ficha', plataforma.empresa_ficha_json(t.id), 'alterados', to_jsonb(v_alterados));
END $$;

-- 4. Inicialização atômica do cadastro da empresa (core.empresa + subdomínio + filial matriz emissora)
CREATE OR REPLACE FUNCTION plataforma.empresa_inicializar_cadastro(
  p_id uuid,
  p_dados jsonb,
  p_request_id text
) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  v_ufs CONSTANT text[] := ARRAY['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA',
    'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];
  v_reservados CONSTANT text[] := ARRAY[
    'erp', 'fdv', 'api', 'bko', 'config', 'mail', 'biblioteca', 'www', 'send', 'links',
    'macuxi', 'referencia', 'plataforma'
  ];
  t plataforma.tenant;
  v_cnpj plataforma.cnpj;
  v_cnpj_dig text;
  v_razao text;
  v_fantasia text;
  v_ie text;
  v_im text;
  v_logradouro text;
  v_numero text;
  v_complemento text;
  v_bairro text;
  v_cep text;
  v_municipio_ibge text;
  v_uf text;
  v_email text;
  v_telefone text;
  v_cnae_principal text;
  v_cnae_secundarios jsonb;
  v_regime text;
  v_crt text;
  v_situacao_cadastral text;
  v_situacao_data date;
  v_data_abertura date;
  v_natureza text;
  v_porte text;
  v_fonte text;
  v_quando timestamptz;
  v_sub text;
  v_bruto text;
  v_txt text;
  v_criar_filial boolean := true;
  v_empresa_id uuid;
  v_filial_id uuid;
BEGIN
  IF p_dados IS NULL OR jsonb_typeof(p_dados) <> 'object' THEN
    RAISE EXCEPTION 'dados da empresa inválidos' USING ERRCODE = 'check_violation';
  END IF;

  t := plataforma.empresa_alvo(p_id, true);

  -- Idempotência pelo request_id
  IF p_request_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM plataforma.auditoria a
     WHERE a.tenant_id = t.id AND a.acao = 'plataforma.empresa.inicializar_cadastro'
       AND a.request_id = p_request_id
  ) THEN
    SELECT f.id INTO v_filial_id
      FROM cadastros.filial f
     WHERE f.tenant_id = t.id AND f.padrao AND f.deleted_at IS NULL
     LIMIT 1;
    RETURN jsonb_build_object(
      'empresa', plataforma.empresa_ler(t.id),
      'filial_matriz_id', v_filial_id
    );
  END IF;

  -- Subdomínio explícito (opcional, se enviado)
  IF p_dados ? 'slug_subdominio' AND nullif(btrim(p_dados ->> 'slug_subdominio'), '') IS NOT NULL THEN
    v_sub := lower(btrim(p_dados ->> 'slug_subdominio'));
    IF v_sub !~ '^[a-z0-9]([a-z0-9-]{0,30}[a-z0-9])?$' THEN
      RAISE EXCEPTION 'subdomínio inválido' USING ERRCODE = 'check_violation', DETAIL = 'subdominio_invalido';
    END IF;
    IF v_sub = ANY (v_reservados) THEN
      RAISE EXCEPTION 'subdomínio reservado' USING ERRCODE = 'check_violation', DETAIL = 'subdominio_reservado';
    END IF;
    IF EXISTS (
      SELECT 1 FROM plataforma.tenant x
       WHERE x.deleted_at IS NULL AND x.id <> t.id AND lower(x.slug_subdominio) = v_sub
    ) THEN
      RAISE EXCEPTION 'subdomínio já cadastrado' USING ERRCODE = 'unique_violation', DETAIL = 'subdominio_duplicado';
    END IF;
    UPDATE plataforma.tenant SET slug_subdominio = v_sub WHERE id = t.id;
  END IF;

  -- CNPJ obrigatório e único entre empresas ativas
  v_cnpj_dig := plataforma.receita_digitos(p_dados ->> 'cnpj', '^[0-9]{14}$');
  IF v_cnpj_dig IS NULL THEN
    RAISE EXCEPTION 'campo obrigatório ou inválido: cnpj' USING ERRCODE = 'check_violation', DETAIL = 'cnpj_invalido';
  END IF;
  v_cnpj := v_cnpj_dig::plataforma.cnpj;

  IF EXISTS (
    SELECT 1 FROM core.empresa e
     WHERE e.deleted_at IS NULL AND e.tenant_id <> t.id AND e.cnpj = v_cnpj
  ) THEN
    RAISE EXCEPTION 'cnpj já cadastrado' USING ERRCODE = 'unique_violation', DETAIL = 'cnpj_duplicado';
  END IF;

  -- Razão social obrigatória
  v_razao := plataforma.receita_texto('razao_social', coalesce(p_dados ->> 'razao_social', t.nome), 150);
  IF v_razao IS NULL OR length(v_razao) < 2 THEN
    RAISE EXCEPTION 'campo obrigatório: razao_social' USING ERRCODE = 'check_violation';
  END IF;

  v_fantasia := plataforma.receita_texto('nome_fantasia', p_dados ->> 'nome_fantasia', 150);

  IF p_dados ? 'ie' AND nullif(btrim(p_dados ->> 'ie'), '') IS NOT NULL THEN
    v_bruto := p_dados ->> 'ie';
    v_txt := upper(regexp_replace(coalesce(v_bruto, ''), '[.\-/[:space:]]', '', 'g'));
    v_ie := plataforma.ficha_exigir('ie', v_bruto, CASE WHEN v_txt ~ '^([0-9]{2,14}|ISENTO)$' THEN v_txt END);
  END IF;

  IF p_dados ? 'inscricao_municipal' AND nullif(btrim(p_dados ->> 'inscricao_municipal'), '') IS NOT NULL THEN
    v_im := plataforma.receita_texto('inscricao_municipal', p_dados ->> 'inscricao_municipal', 20);
  END IF;

  v_logradouro := plataforma.receita_texto('logradouro', p_dados ->> 'logradouro', 120);
  v_numero := plataforma.receita_texto('numero', p_dados ->> 'numero', 20);
  v_complemento := plataforma.receita_texto('complemento', p_dados ->> 'complemento', 120);
  v_bairro := plataforma.receita_texto('bairro', p_dados ->> 'bairro', 80);

  IF p_dados ? 'cep' AND nullif(btrim(p_dados ->> 'cep'), '') IS NOT NULL THEN
    v_bruto := p_dados ->> 'cep';
    v_cep := plataforma.ficha_exigir('cep', v_bruto, plataforma.receita_digitos(v_bruto, '^[0-9]{8}$'));
  END IF;

  IF p_dados ? 'municipio_ibge' AND nullif(btrim(p_dados ->> 'municipio_ibge'), '') IS NOT NULL THEN
    v_bruto := p_dados ->> 'municipio_ibge';
    v_municipio_ibge := plataforma.ficha_exigir('municipio_ibge', v_bruto,
      plataforma.receita_digitos(v_bruto, '^[0-9]{7}$'));
  END IF;

  IF p_dados ? 'uf' AND nullif(btrim(p_dados ->> 'uf'), '') IS NOT NULL THEN
    v_bruto := p_dados ->> 'uf';
    v_txt := upper(btrim(v_bruto));
    v_uf := plataforma.ficha_exigir('uf', v_bruto, CASE WHEN v_txt = ANY (v_ufs) THEN v_txt END);
  END IF;

  IF p_dados ? 'email' AND nullif(btrim(p_dados ->> 'email'), '') IS NOT NULL THEN
    v_bruto := p_dados ->> 'email';
    v_txt := lower(btrim(v_bruto));
    v_email := plataforma.ficha_exigir('email', v_bruto,
      CASE WHEN length(v_txt) <= 254 AND v_txt ~ '^[^@[:space:]]+@[^@[:space:]]+$' THEN v_txt END);
  END IF;

  IF p_dados ? 'telefone' AND nullif(btrim(p_dados ->> 'telefone'), '') IS NOT NULL THEN
    v_bruto := p_dados ->> 'telefone';
    v_telefone := plataforma.ficha_exigir('telefone', v_bruto, plataforma.receita_digitos(v_bruto, '^[0-9]{10,11}$'));
  END IF;

  IF p_dados ? 'cnae_principal' AND nullif(btrim(p_dados ->> 'cnae_principal'), '') IS NOT NULL THEN
    v_bruto := p_dados ->> 'cnae_principal';
    v_cnae_principal := plataforma.ficha_exigir('cnae_principal', v_bruto,
      lpad(plataforma.receita_digitos(v_bruto, '^[0-9]{6,7}$'), 7, '0'));
  END IF;

  IF p_dados ? 'cnae_secundarios' AND jsonb_typeof(p_dados -> 'cnae_secundarios') <> 'null' THEN
    IF jsonb_typeof(p_dados -> 'cnae_secundarios') <> 'array'
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_dados -> 'cnae_secundarios') i (valor)
                   WHERE plataforma.receita_digitos(i.valor #>> '{}', '^[0-9]{6,7}$') IS NULL) THEN
      RAISE EXCEPTION 'campo inválido: cnae_secundarios' USING ERRCODE = 'check_violation';
    END IF;
    v_cnae_secundarios := (SELECT coalesce(jsonb_agg(c.codigo ORDER BY c.ordem), '[]'::jsonb)
       FROM (SELECT DISTINCT ON (v.codigo) v.codigo, v.ordem
               FROM (SELECT lpad(plataforma.receita_digitos(i.valor #>> '{}', '^[0-9]{6,7}$'), 7, '0') AS codigo, i.ordem
                       FROM jsonb_array_elements(p_dados -> 'cnae_secundarios') WITH ORDINALITY i (valor, ordem)) v
              ORDER BY v.codigo, v.ordem) c);
  END IF;

  IF p_dados ? 'regime_receita' AND nullif(btrim(p_dados ->> 'regime_receita'), '') IS NOT NULL THEN
    v_bruto := p_dados ->> 'regime_receita';
    v_txt := lower(btrim(v_bruto));
    v_regime := plataforma.ficha_exigir('regime_receita', v_bruto,
      CASE WHEN v_txt IN ('mei', 'simples', 'normal') THEN v_txt END);
  END IF;

  IF p_dados ? 'crt' AND nullif(btrim(p_dados ->> 'crt'), '') IS NOT NULL THEN
    v_bruto := p_dados ->> 'crt';
    v_txt := btrim(v_bruto);
    v_crt := plataforma.ficha_exigir('crt', v_bruto, CASE WHEN v_txt IN ('1', '2', '3', '4') THEN v_txt END);
  ELSE
    v_crt := CASE v_regime WHEN 'mei' THEN '4' WHEN 'normal' THEN '3' ELSE '1' END;
  END IF;

  IF v_regime IS NULL AND v_crt IS NOT NULL THEN
    v_regime := CASE v_crt WHEN '4' THEN 'mei' WHEN '3' THEN 'normal' ELSE 'simples' END;
  END IF;

  v_situacao_cadastral := plataforma.receita_texto('situacao_cadastral', p_dados ->> 'situacao_cadastral', 60);
  v_situacao_data := plataforma.receita_data(p_dados ->> 'situacao_cadastral_data');
  v_data_abertura := plataforma.receita_data(p_dados ->> 'data_abertura');
  v_natureza := plataforma.receita_texto('natureza_juridica', p_dados ->> 'natureza_juridica', 120);
  v_porte := plataforma.receita_texto('porte', p_dados ->> 'porte', 60);

  v_fonte := coalesce(nullif(btrim(p_dados ->> 'fonte'), ''), 'manual');
  IF v_fonte NOT IN ('brasilapi', 'viacep', 'receita-aberta', 'cache', 'sefaz', 'manual') THEN
    RAISE EXCEPTION 'fonte inválida' USING ERRCODE = 'check_violation';
  END IF;
  BEGIN
    v_quando := coalesce((p_dados ->> 'consultado_em')::timestamptz, now());
  EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format OR invalid_text_representation THEN
    RAISE EXCEPTION 'consultado_em inválido' USING ERRCODE = 'check_violation';
  END;
  IF v_quando > now() + interval '5 minutes' THEN
    RAISE EXCEPTION 'consultado_em no futuro' USING ERRCODE = 'check_violation';
  END IF;

  IF p_dados ? 'criar_filial_matriz' AND jsonb_typeof(p_dados -> 'criar_filial_matriz') = 'boolean' THEN
    v_criar_filial := (p_dados ->> 'criar_filial_matriz')::boolean;
  END IF;

  INSERT INTO core.empresa (
    tenant_id, razao_social, nome_fantasia, cnpj, ie, inscricao_municipal, fuso,
    logradouro, numero, complemento, bairro, cep, municipio_ibge, uf,
    email, telefone, cnae_principal, cnae_secundarios, regime_receita,
    situacao_cadastral, situacao_cadastral_data, data_abertura,
    natureza_juridica, porte, receita_fonte, receita_consultada_em
  ) VALUES (
    t.id, v_razao, v_fantasia, v_cnpj, v_ie, v_im, t.fuso,
    v_logradouro, v_numero, v_complemento, v_bairro, v_cep, v_municipio_ibge, v_uf,
    v_email, v_telefone, v_cnae_principal, v_cnae_secundarios, v_regime,
    v_situacao_cadastral, v_situacao_data, v_data_abertura,
    v_natureza, v_porte, v_fonte, v_quando
  )
  ON CONFLICT (tenant_id) DO UPDATE SET
    razao_social = EXCLUDED.razao_social,
    nome_fantasia = EXCLUDED.nome_fantasia,
    cnpj = EXCLUDED.cnpj,
    ie = EXCLUDED.ie,
    inscricao_municipal = EXCLUDED.inscricao_municipal,
    fuso = EXCLUDED.fuso,
    logradouro = EXCLUDED.logradouro,
    numero = EXCLUDED.numero,
    complemento = EXCLUDED.complemento,
    bairro = EXCLUDED.bairro,
    cep = EXCLUDED.cep,
    municipio_ibge = EXCLUDED.municipio_ibge,
    uf = EXCLUDED.uf,
    email = EXCLUDED.email,
    telefone = EXCLUDED.telefone,
    cnae_principal = EXCLUDED.cnae_principal,
    cnae_secundarios = EXCLUDED.cnae_secundarios,
    regime_receita = EXCLUDED.regime_receita,
    situacao_cadastral = EXCLUDED.situacao_cadastral,
    situacao_cadastral_data = EXCLUDED.situacao_cadastral_data,
    data_abertura = EXCLUDED.data_abertura,
    natureza_juridica = EXCLUDED.natureza_juridica,
    porte = EXCLUDED.porte,
    receita_fonte = EXCLUDED.receita_fonte,
    receita_consultada_em = EXCLUDED.receita_consultada_em,
    deleted_at = NULL
  RETURNING id INTO v_empresa_id;

  -- Cria filial matriz emissora quando endereço completo está disponível
  IF v_criar_filial
     AND v_logradouro IS NOT NULL
     AND v_numero IS NOT NULL
     AND v_bairro IS NOT NULL
     AND v_municipio_ibge IS NOT NULL
     AND v_uf IS NOT NULL
     AND v_cep IS NOT NULL THEN
    SELECT f.id INTO v_filial_id
      FROM cadastros.filial f
     WHERE f.tenant_id = t.id AND f.padrao AND f.deleted_at IS NULL
     LIMIT 1;
    IF v_filial_id IS NULL THEN
      INSERT INTO cadastros.filial (
        tenant_id, cnpj, ie, inscricao_municipal,
        razao_social, nome_fantasia, crt,
        logradouro, numero, complemento, bairro,
        municipio_ibge, uf, cep, pais_bacen, padrao, emissora
      ) VALUES (
        t.id, v_cnpj, v_ie, v_im,
        left(v_razao, 60), left(v_fantasia, 60), v_crt,
        left(v_logradouro, 60), left(v_numero, 60), left(v_complemento, 60), left(v_bairro, 60),
        v_municipio_ibge, v_uf, v_cep, '1058', true, true
      )
      RETURNING id INTO v_filial_id;
    END IF;
  END IF;

  PERFORM plataforma.auditar_superadmin(
    t.id, v_sa, 'plataforma.empresa.inicializar_cadastro', 'empresa', v_empresa_id, NULL,
    jsonb_build_object(
      'fonte', v_fonte,
      'crt', v_crt,
      'filial_matriz_criada', v_filial_id IS NOT NULL,
      'subdominio_definido', v_sub IS NOT NULL
    ),
    p_request_id
  );

  RETURN jsonb_build_object(
    'empresa', plataforma.empresa_ler(t.id),
    'filial_matriz_id', v_filial_id
  );
END $$;
COMMENT ON FUNCTION plataforma.empresa_inicializar_cadastro(uuid, jsonb, text) IS
  'Portal /config (0150, T-0240): inicializa core.empresa (validando CNPJ único e subdomínio) e cria a filial matriz emissora em cadastros.filial quando endereço completo é informado. Idempotente por request_id. Só macuxierp_config.';

-- 5. Criação do 1º administrador com opções de troca de senha e vínculo às filiais
CREATE OR REPLACE FUNCTION plataforma.empresa_primeiro_admin_criar_completo(
  p_id uuid,
  p_email text,
  p_nome text,
  p_senha_hash text,
  p_deve_trocar_senha boolean,
  p_filial_ids uuid[],
  p_request_id text
) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  t plataforma.tenant;
  v_existente uuid;
  v_usuario uuid := gen_random_uuid();
  v_email text := lower(btrim(coalesce(p_email, '')));
BEGIN
  t := plataforma.empresa_alvo(p_id, true);
  v_existente := plataforma.auditoria_repetida(t.id, 'plataforma.admin.criar', p_request_id, NULL);
  IF v_existente IS NOT NULL THEN
    RETURN v_existente;
  END IF;
  IF plataforma.primeiro_admin(t.id) IS NOT NULL THEN
    RAISE EXCEPTION 'a empresa já tem administrador' USING ERRCODE = 'unique_violation';
  END IF;
  IF nullif(btrim(p_nome), '') IS NULL THEN
    RAISE EXCEPTION 'campo obrigatório: nome' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM plataforma.exigir_email_livre(v_email);
  INSERT INTO plataforma.usuario (id, tenant_id, email, nome, senha_hash, perfil, filial_ids, deve_trocar_senha)
  VALUES (
    v_usuario,
    t.id,
    v_email,
    btrim(p_nome),
    p_senha_hash,
    'administrador',
    coalesce(p_filial_ids, '{}'),
    coalesce(p_deve_trocar_senha, true)
  );
  PERFORM plataforma.auditar_superadmin(
    t.id, v_sa, 'plataforma.admin.criar', 'usuario', v_usuario, NULL,
    jsonb_build_object(
      'perfil', 'administrador',
      'ativo', true,
      'deve_trocar_senha', coalesce(p_deve_trocar_senha, true)
    ),
    p_request_id
  );
  RETURN v_usuario;
END $$;
COMMENT ON FUNCTION plataforma.empresa_primeiro_admin_criar_completo(uuid, text, text, text, boolean, uuid[], text) IS
  'Portal /config (0150, T-0240): cria o 1º administrador da empresa permitindo definir deve_trocar_senha e filial_ids; idempotente por request_id. Só macuxierp_config.';

-- 6. Matriz completa plataforma.permissao_da_funcao() (0149 + 2 novas funções da 0150)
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
    ('plataforma.empresa_inicializar_cadastro', 'empresas', 'criar'),
    ('plataforma.empresa_modulos', 'empresas', 'editar'),
    ('plataforma.empresa_gravar_receita', 'empresas', 'editar'),
    ('plataforma.empresa_salvar_ficha', 'empresas', 'editar'),
    ('plataforma.empresa_trocar_cnpj', 'empresas', 'editar'),
    ('plataforma.empresa_definir_subdominio', 'empresas', 'editar'),
    ('cadastros.portal_carga_iniciar', 'empresas', 'editar'),
    ('cadastros.portal_carga_concluir', 'empresas', 'editar'),
    ('plataforma.empresa_situacao', 'empresas', 'inativar'),
    ('cadastros.portal_zerar', 'empresas', 'inativar'),
    ('pedido.portal_zerar', 'empresas', 'inativar'),
    ('faturamento.portal_descartar_a_faturar', 'empresas', 'inativar'),
    ('integracao_fdv.portal_zerar_espelho', 'empresas', 'inativar'),
    ('integracao_fdv.portal_liberar_reenvio_pedidos', 'empresas', 'inativar'),
    ('plataforma.portal_tirar_filiais_dos_usuarios', 'empresas', 'inativar'),
    -- Usuários dos clientes e Painel Unificado de Contas (0146 / 0150)
    ('plataforma.empresa_usuarios_listar', 'usuarios_clientes', 'ver'),
    ('plataforma.empresa_primeiro_admin_email', 'usuarios_clientes', 'ver'),
    ('plataforma.contas_unificadas_listar', 'usuarios_clientes', 'ver'),
    ('plataforma.empresa_usuario_criar', 'usuarios_clientes', 'criar'),
    ('plataforma.empresa_primeiro_admin_criar', 'usuarios_clientes', 'criar'),
    ('plataforma.empresa_primeiro_admin_criar_completo', 'usuarios_clientes', 'criar'),
    ('plataforma.empresa_usuario_redefinir_senha', 'usuarios_clientes', 'editar'),
    ('plataforma.empresa_primeiro_admin_senha', 'usuarios_clientes', 'editar'),
    ('plataforma.conta_erp_atualizar_acesso', 'usuarios_clientes', 'editar'),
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

-- 7. Privilégios estritos
REVOKE ALL ON FUNCTION plataforma.permissao_da_funcao() FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.empresa_ficha_json(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.empresa_inicializar_cadastro(uuid, jsonb, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION plataforma.empresa_primeiro_admin_criar_completo(uuid, text, text, text, boolean, uuid[], text) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION plataforma.empresa_inicializar_cadastro(uuid, jsonb, text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.empresa_primeiro_admin_criar_completo(uuid, text, text, text, boolean, uuid[], text) TO macuxierp_config;
