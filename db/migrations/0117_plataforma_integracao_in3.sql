-- T-0166 IN3. Preserva as permissões da 0110, o contrato das rotas do SDK e a guarda da 0116.
CREATE OR REPLACE FUNCTION plataforma.permissao_da_funcao() RETURNS TABLE (funcao text, assunto text, verbo text)
  LANGUAGE sql IMMUTABLE
  SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT * FROM (VALUES
    -- Idempotency-Key de toda escrita do /config: qualquer membro (a rota já checou a permissão dela).
    ('plataforma.idem_plataforma_reservar', NULL::text, NULL::text),
    ('plataforma.idem_plataforma_concluir', NULL, NULL),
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
    ('integracao_fdv.portal_reprocessar', 'integracao', 'editar'),
    ('integracao_fdv.portal_credencial_copiar', 'integracao', 'editar'),
    ('cadastros.portal_entrada_credencial_definir', 'integracao', 'editar'),
    ('cadastros.portal_entrada_credencial_copiar', 'integracao', 'editar'),
    ('cadastros.portal_entrada_credencial_revogar', 'integracao', 'inativar'),
    -- IN3: leituras da entrada, nomes das duas integrações e revogação do FDV.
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
