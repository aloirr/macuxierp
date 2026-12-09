-- 0149_fix_suporte_e_permissoes.sql
-- Alinha plataforma.suporte_chamado à Regra 5 (tenant_id de referência, external_id, RLS isolamento_tenant,
-- trigger tocar_updated_at e índice único (tenant_id, external_id)) e inclui na matriz plataforma.permissao_da_funcao()
-- as 3 funções de subdomínio/contas unificadas adicionadas na 0146.
-- Dono: banco-dados.

SET LOCAL lock_timeout = '5s';

-- 1. Regra 5 em plataforma.suporte_chamado (mantendo NO FORCE RLS da 0144 e zero acesso direto)
ALTER TABLE plataforma.suporte_chamado
  ADD COLUMN IF NOT EXISTS tenant_id uuid NOT NULL DEFAULT plataforma.tenant_referencia() REFERENCES plataforma.tenant (id);

ALTER TABLE plataforma.suporte_chamado
  ADD COLUMN IF NOT EXISTS external_id text;

SELECT controle.preparar_tabela('plataforma.suporte_chamado');

ALTER TABLE plataforma.suporte_chamado NO FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE plataforma.suporte_chamado
  FROM PUBLIC, macuxierp_app, macuxierp_config, macuxierp_worker, macuxierp_leitura;

-- 2. Matriz completa plataforma.permissao_da_funcao() (inclui as 3 funções da 0146)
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
    -- Usuários dos clientes e Painel Unificado de Contas (0146)
    ('plataforma.empresa_usuarios_listar', 'usuarios_clientes', 'ver'),
    ('plataforma.empresa_primeiro_admin_email', 'usuarios_clientes', 'ver'),
    ('plataforma.contas_unificadas_listar', 'usuarios_clientes', 'ver'),
    ('plataforma.empresa_usuario_criar', 'usuarios_clientes', 'criar'),
    ('plataforma.empresa_primeiro_admin_criar', 'usuarios_clientes', 'criar'),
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

REVOKE ALL ON FUNCTION plataforma.permissao_da_funcao() FROM PUBLIC;
