-- v0.3.46 Lote 2 (REP aprovado, 03/12/2026): Plataforma › Repositórios de programas.
-- Guarda os programas paralelos (ex.: Simulador Macuxi em Python, sem .exe) com CRUD pelo portal /plataforma.
-- Aditiva e reexecutável: CREATE TABLE IF NOT EXISTS, INSERT ... ON CONFLICT DO NOTHING, CREATE OR REPLACE FUNCTION,
-- REVOKE ALL FROM PUBLIC e GRANT EXECUTE apenas para macuxierp_config.

CREATE TABLE IF NOT EXISTS plataforma.programa_repositorio (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text UNIQUE,
  nome text NOT NULL CHECK (btrim(nome) <> '' AND char_length(nome) <= 120),
  descricao text NOT NULL DEFAULT '' CHECK (char_length(descricao) <= 300),
  plataforma text NOT NULL CHECK (plataforma IN ('Windows', 'Web', 'Android', 'Linux')),
  versao text NOT NULL DEFAULT '' CHECK (char_length(versao) <= 40),
  url_download text NOT NULL CHECK (url_download ~ '^https://' AND char_length(url_download) <= 500),
  ordem integer NOT NULL DEFAULT 100 CHECK (ordem >= 0 AND ordem <= 99999),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

COMMENT ON TABLE plataforma.programa_repositorio IS
  'Programas e ferramentas paralelas distribuídos pela plataforma (REP, 0119). Acesso exclusivo via funções SECURITY DEFINER.';

REVOKE ALL ON TABLE plataforma.programa_repositorio FROM PUBLIC;

-- Seed idempotente do Simulador Macuxi em Python (sem .exe, Release v1.0.7+, pedido do Alexandre em 03/12/2026).
INSERT INTO plataforma.programa_repositorio (slug, nome, descricao, plataforma, versao, url_download, ordem)
VALUES (
  'simulador-thathyany',
  'Simulador Macuxi (Thathyany)',
  'Simulador do banco do cliente em Python (sem .exe) para testes e demonstrações da API de entrada.',
  'Windows',
  'v1.0.7',
  'https://github.com/aloirr/macuxifdv-simulador/releases/latest/download/MacuxiSimulador-python.zip',
  10
)
ON CONFLICT (slug) DO NOTHING;

-- ---------------------------------------------------------------------------------------------------------------
-- Funções do portal /plataforma (SECURITY DEFINER, search_path fixo, EXECUTE só macuxierp_config)
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION plataforma.programas_listar() RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  v_itens jsonb;
BEGIN
  PERFORM v_sa;
  SELECT coalesce(
           jsonb_agg(
             jsonb_build_object(
               'id', p.id,
               'slug', p.slug,
               'nome', p.nome,
               'descricao', p.descricao,
               'plataforma', p.plataforma,
               'versao', p.versao,
               'url_download', p.url_download,
               'ordem', p.ordem,
               'created_at', p.created_at,
               'updated_at', p.updated_at
             )
             ORDER BY p.ordem ASC, p.nome COLLATE "pt-BR-x-icu" ASC, p.id ASC
           ),
           '[]'::jsonb
         )
    INTO v_itens
    FROM plataforma.programa_repositorio p
   WHERE p.deleted_at IS NULL;
  RETURN jsonb_build_object('itens', v_itens);
END $$;

COMMENT ON FUNCTION plataforma.programas_listar() IS
  'Portal /plataforma (0119, REP): lista programas ativos de plataforma.programa_repositorio. Qualquer membro da equipe.';

CREATE OR REPLACE FUNCTION plataforma.programa_criar(
  p_nome text,
  p_descricao text,
  p_plataforma text,
  p_versao text,
  p_url_download text,
  p_ordem integer DEFAULT 100,
  p_request_id text DEFAULT NULL
) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  v_nome text := btrim(coalesce(p_nome, ''));
  v_desc text := btrim(coalesce(p_descricao, ''));
  v_plat text := btrim(coalesce(p_plataforma, ''));
  v_ver text := btrim(coalesce(p_versao, ''));
  v_url text := btrim(coalesce(p_url_download, ''));
  v_ord integer := coalesce(p_ordem, 100);
  v_reg plataforma.programa_repositorio;
BEGIN
  IF v_nome = '' OR char_length(v_nome) > 120 THEN
    RAISE EXCEPTION 'nome inválido' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF char_length(v_desc) > 300 THEN
    RAISE EXCEPTION 'descrição acima do limite' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF v_plat NOT IN ('Windows', 'Web', 'Android', 'Linux') THEN
    RAISE EXCEPTION 'plataforma inválida' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF char_length(v_ver) > 40 THEN
    RAISE EXCEPTION 'versão acima do limite' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF v_url !~ '^https://' OR char_length(v_url) > 500 THEN
    RAISE EXCEPTION 'url_download deve começar com https://' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF v_ord < 0 OR v_ord > 99999 THEN
    RAISE EXCEPTION 'ordem inválida' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  INSERT INTO plataforma.programa_repositorio (nome, descricao, plataforma, versao, url_download, ordem)
  VALUES (v_nome, v_desc, v_plat, v_ver, v_url, v_ord)
  RETURNING * INTO v_reg;

  INSERT INTO plataforma.auditoria (tenant_id, usuario_id, superadmin_id, acao, entidade, entidade_id, antes, depois, request_id)
  VALUES (
    plataforma.tenant_referencia(), NULL, v_sa, 'plataforma.programa.criar', 'programa_repositorio', v_reg.id,
    NULL,
    jsonb_build_object('nome', v_reg.nome, 'plataforma', v_reg.plataforma, 'versao', v_reg.versao, 'url_download', v_reg.url_download),
    coalesce(nullif(btrim(p_request_id), ''), 'rep')
  );

  RETURN jsonb_build_object(
    'id', v_reg.id, 'slug', v_reg.slug, 'nome', v_reg.nome, 'descricao', v_reg.descricao,
    'plataforma', v_reg.plataforma, 'versao', v_reg.versao, 'url_download', v_reg.url_download,
    'ordem', v_reg.ordem, 'created_at', v_reg.created_at, 'updated_at', v_reg.updated_at
  );
END $$;

COMMENT ON FUNCTION plataforma.programa_criar(text, text, text, text, text, integer, text) IS
  'Portal /plataforma (0119, REP): cria um programa em plataforma.programa_repositorio (exige integracao × editar).';

CREATE OR REPLACE FUNCTION plataforma.programa_editar(
  p_id uuid,
  p_nome text,
  p_descricao text,
  p_plataforma text,
  p_versao text,
  p_url_download text,
  p_ordem integer DEFAULT NULL,
  p_request_id text DEFAULT NULL
) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  v_ant plataforma.programa_repositorio;
  v_reg plataforma.programa_repositorio;
  v_nome text := btrim(coalesce(p_nome, ''));
  v_desc text := btrim(coalesce(p_descricao, ''));
  v_plat text := btrim(coalesce(p_plataforma, ''));
  v_ver text := btrim(coalesce(p_versao, ''));
  v_url text := btrim(coalesce(p_url_download, ''));
  v_ord integer;
BEGIN
  IF p_id IS NULL THEN
    RAISE EXCEPTION 'programa não encontrado' USING ERRCODE = 'no_data_found';
  END IF;
  SELECT * INTO v_ant FROM plataforma.programa_repositorio WHERE id = p_id AND deleted_at IS NULL FOR UPDATE;
  IF v_ant.id IS NULL THEN
    RAISE EXCEPTION 'programa não encontrado' USING ERRCODE = 'no_data_found';
  END IF;

  v_ord := coalesce(p_ordem, v_ant.ordem);
  IF v_nome = '' OR char_length(v_nome) > 120 THEN
    RAISE EXCEPTION 'nome inválido' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF char_length(v_desc) > 300 THEN
    RAISE EXCEPTION 'descrição acima do limite' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF v_plat NOT IN ('Windows', 'Web', 'Android', 'Linux') THEN
    RAISE EXCEPTION 'plataforma inválida' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF char_length(v_ver) > 40 THEN
    RAISE EXCEPTION 'versão acima do limite' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF v_url !~ '^https://' OR char_length(v_url) > 500 THEN
    RAISE EXCEPTION 'url_download deve começar com https://' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF v_ord < 0 OR v_ord > 99999 THEN
    RAISE EXCEPTION 'ordem inválida' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  UPDATE plataforma.programa_repositorio
     SET nome = v_nome,
         descricao = v_desc,
         plataforma = v_plat,
         versao = v_ver,
         url_download = v_url,
         ordem = v_ord,
         updated_at = now()
   WHERE id = p_id
   RETURNING * INTO v_reg;

  INSERT INTO plataforma.auditoria (tenant_id, usuario_id, superadmin_id, acao, entidade, entidade_id, antes, depois, request_id)
  VALUES (
    plataforma.tenant_referencia(), NULL, v_sa, 'plataforma.programa.editar', 'programa_repositorio', v_reg.id,
    jsonb_build_object('nome', v_ant.nome, 'plataforma', v_ant.plataforma, 'versao', v_ant.versao, 'url_download', v_ant.url_download),
    jsonb_build_object('nome', v_reg.nome, 'plataforma', v_reg.plataforma, 'versao', v_reg.versao, 'url_download', v_reg.url_download),
    coalesce(nullif(btrim(p_request_id), ''), 'rep')
  );

  RETURN jsonb_build_object(
    'id', v_reg.id, 'slug', v_reg.slug, 'nome', v_reg.nome, 'descricao', v_reg.descricao,
    'plataforma', v_reg.plataforma, 'versao', v_reg.versao, 'url_download', v_reg.url_download,
    'ordem', v_reg.ordem, 'created_at', v_reg.created_at, 'updated_at', v_reg.updated_at
  );
END $$;

COMMENT ON FUNCTION plataforma.programa_editar(uuid, text, text, text, text, text, integer, text) IS
  'Portal /plataforma (0119, REP): edita um programa ativo de plataforma.programa_repositorio (exige integracao × editar).';

CREATE OR REPLACE FUNCTION plataforma.programa_excluir(p_id uuid, p_request_id text DEFAULT NULL) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  v_ant plataforma.programa_repositorio;
BEGIN
  IF p_id IS NULL THEN
    RAISE EXCEPTION 'programa não encontrado' USING ERRCODE = 'no_data_found';
  END IF;
  SELECT * INTO v_ant FROM plataforma.programa_repositorio WHERE id = p_id AND deleted_at IS NULL FOR UPDATE;
  IF v_ant.id IS NULL THEN
    RAISE EXCEPTION 'programa não encontrado' USING ERRCODE = 'no_data_found';
  END IF;

  UPDATE plataforma.programa_repositorio SET deleted_at = now(), updated_at = now() WHERE id = p_id;

  INSERT INTO plataforma.auditoria (tenant_id, usuario_id, superadmin_id, acao, entidade, entidade_id, antes, depois, request_id)
  VALUES (
    plataforma.tenant_referencia(), NULL, v_sa, 'plataforma.programa.excluir', 'programa_repositorio', v_ant.id,
    jsonb_build_object('nome', v_ant.nome, 'plataforma', v_ant.plataforma, 'versao', v_ant.versao),
    NULL,
    coalesce(nullif(btrim(p_request_id), ''), 'rep')
  );
END $$;

COMMENT ON FUNCTION plataforma.programa_excluir(uuid, text) IS
  'Portal /plataforma (0119, REP): exclui (soft-delete) um programa de plataforma.programa_repositorio (exige integracao × editar).';

-- ---------------------------------------------------------------------------------------------------------------
-- Matriz de permissões (amplia a 0118 com as 4 funções da 0119)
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

REVOKE ALL ON FUNCTION
  plataforma.programas_listar(),
  plataforma.programa_criar(text, text, text, text, text, integer, text),
  plataforma.programa_editar(uuid, text, text, text, text, text, integer, text),
  plataforma.programa_excluir(uuid, text)
  FROM PUBLIC;

GRANT EXECUTE ON FUNCTION
  plataforma.programas_listar(),
  plataforma.programa_criar(text, text, text, text, text, integer, text),
  plataforma.programa_editar(uuid, text, text, text, text, text, integer, text),
  plataforma.programa_excluir(uuid, text)
  TO macuxierp_config;
