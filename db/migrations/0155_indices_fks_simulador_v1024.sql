-- ===============================================================================================================
-- 0155 — Índices prefixos de chaves estrangeiras (P2/P3) + fallback Simulador Macuxi v1.0.24 (1A-03)
-- 1) Cria índices para as FKs sem índice prefixo identificadas na auditoria PG16 (59 FKs).
-- 2) Atualiza fallback `simulador-thathyany` em `plataforma.programa_repositorio` para `v1.0.24`.
-- Aditiva e 100% idempotente.
-- ===============================================================================================================

SET LOCAL lock_timeout = '5s';

CREATE INDEX IF NOT EXISTS ix_bairro_versao_id ON cadastros.bairro (versao_id);
CREATE INDEX IF NOT EXISTS ix_carga_portal_superadmin_id ON cadastros.carga_portal (superadmin_id);
CREATE INDEX IF NOT EXISTS ix_cest_versao_id ON cadastros.cest (versao_id);
CREATE INDEX IF NOT EXISTS ix_cest_ncm_versao_id ON cadastros.cest_ncm (versao_id);
CREATE INDEX IF NOT EXISTS ix_cfop_versao_id ON cadastros.cfop (versao_id);
CREATE INDEX IF NOT EXISTS ix_classificacao_tributaria_versao_id ON cadastros.classificacao_tributaria (versao_id);
CREATE INDEX IF NOT EXISTS ix_cliente_tenant_id_condicao_pagamento_id ON cadastros.cliente (tenant_id, condicao_pagamento_id);
CREATE INDEX IF NOT EXISTS ix_cliente_tenant_id_filial_id ON cadastros.cliente (tenant_id, filial_id);
CREATE INDEX IF NOT EXISTS ix_cliente_tenant_id_tabela_preco_id ON cadastros.cliente (tenant_id, tabela_preco_id);
CREATE INDEX IF NOT EXISTS ix_cliente_categoria_liberada_tenant_id_categoria_id ON cadastros.cliente_categoria_liberada (tenant_id, categoria_id);
CREATE INDEX IF NOT EXISTS ix_cliente_contato_tenant_id_cliente_id ON cadastros.cliente_contato (tenant_id, cliente_id);
CREATE INDEX IF NOT EXISTS ix_cnae_versao_id ON cadastros.cnae (versao_id);
CREATE INDEX IF NOT EXISTS ix_cst_versao_id ON cadastros.cst (versao_id);
CREATE INDEX IF NOT EXISTS ix_entrada_cursor_tenant_id_ultimo_lote_id ON cadastros.entrada_cursor (tenant_id, ultimo_lote_id);
CREATE INDEX IF NOT EXISTS ix_entrada_lote_tenant_id_credencial_id_conector_id ON cadastros.entrada_lote (tenant_id, credencial_id, conector_id);
CREATE INDEX IF NOT EXISTS ix_estoque_movimento_tenant_id_produto_id ON cadastros.estoque_movimento (tenant_id, produto_id);
CREATE INDEX IF NOT EXISTS ix_estoque_saldo_tenant_id_produto_id ON cadastros.estoque_saldo (tenant_id, produto_id);
CREATE INDEX IF NOT EXISTS ix_municipio_versao_id ON cadastros.municipio (versao_id);
CREATE INDEX IF NOT EXISTS ix_ncm_versao_id ON cadastros.ncm (versao_id);
CREATE INDEX IF NOT EXISTS ix_produto_oferece_junto_tenant_id_item_produto_id ON cadastros.produto_oferece_junto (tenant_id, item_produto_id);
CREATE INDEX IF NOT EXISTS ix_produto_oferece_junto_tenant_id_produto_id ON cadastros.produto_oferece_junto (tenant_id, produto_id);
CREATE INDEX IF NOT EXISTS ix_produto_referencia_tenant_id_produto_id ON cadastros.produto_referencia (tenant_id, produto_id);
CREATE INDEX IF NOT EXISTS ix_produto_similar_tenant_id_produto_similar_id ON cadastros.produto_similar (tenant_id, produto_similar_id);
CREATE INDEX IF NOT EXISTS ix_tabela_preco_item_tenant_id_filial_id ON cadastros.tabela_preco_item (tenant_id, filial_id);
CREATE INDEX IF NOT EXISTS ix_tabela_preco_item_tenant_id_produto_id ON cadastros.tabela_preco_item (tenant_id, produto_id);
CREATE INDEX IF NOT EXISTS ix_uf_versao_id ON cadastros.uf (versao_id);
CREATE INDEX IF NOT EXISTS ix_vendedor_tenant_id_filial_id ON cadastros.vendedor (tenant_id, filial_id);
CREATE INDEX IF NOT EXISTS ix_aviso_a1_tenant_id_certificado_id_filial_id ON core.aviso_a1 (tenant_id, certificado_id, filial_id);
CREATE INDEX IF NOT EXISTS ix_notificacao_leitura_tenant_id_notificacao_id ON core.notificacao_leitura (tenant_id, notificacao_id);
CREATE INDEX IF NOT EXISTS ix_nota_evento_tenant_id_nota_id ON faturamento.nota_evento (tenant_id, nota_id);
CREATE INDEX IF NOT EXISTS ix_nota_item_tenant_id_nota_id ON faturamento.nota_item (tenant_id, nota_id);
CREATE INDEX IF NOT EXISTS ix_nota_xml_tenant_id_evento_id ON faturamento.nota_xml (tenant_id, evento_id);
CREATE INDEX IF NOT EXISTS ix_nota_xml_tenant_id_inutilizacao_id ON faturamento.nota_xml (tenant_id, inutilizacao_id);
CREATE INDEX IF NOT EXISTS ix_titulo_tenant_id_nota_id ON faturamento.titulo (tenant_id, nota_id);
CREATE INDEX IF NOT EXISTS ix_transmissao_tenant_id_evento_id ON faturamento.transmissao (tenant_id, evento_id);
CREATE INDEX IF NOT EXISTS ix_transmissao_tenant_id_inutilizacao_id ON faturamento.transmissao (tenant_id, inutilizacao_id);
CREATE INDEX IF NOT EXISTS ix_regra_tributaria_regra_base_id ON fiscal.regra_tributaria (regra_base_id);
CREATE INDEX IF NOT EXISTS ix_cursor_entidade_tenant_id_credencial_id ON integracao_fdv.cursor_entidade (tenant_id, credencial_id);
CREATE INDEX IF NOT EXISTS ix_lote_envio_tenant_id_credencial_id ON integracao_fdv.lote_envio (tenant_id, credencial_id);
CREATE INDEX IF NOT EXISTS ix_lote_erro_tenant_id_lote_envio_id ON integracao_fdv.lote_erro (tenant_id, lote_envio_id);
CREATE INDEX IF NOT EXISTS ix_lote_erro_tenant_id_resolvido_no_lote_envio_id ON integracao_fdv.lote_erro (tenant_id, resolvido_no_lote_envio_id);
CREATE INDEX IF NOT EXISTS ix_registro_publicado_tenant_id_ultimo_lote_envio_id ON integracao_fdv.registro_publicado (tenant_id, ultimo_lote_envio_id);
CREATE INDEX IF NOT EXISTS ix_anexo_caixa_compartilhada_id ON mail.anexo (caixa_compartilhada_id);
CREATE INDEX IF NOT EXISTS ix_anexo_conta_id ON mail.anexo (conta_id);
CREATE INDEX IF NOT EXISTS ix_mensagem_caixa_compartilhada_id ON mail.mensagem (caixa_compartilhada_id);
CREATE INDEX IF NOT EXISTS ix_mensagem_conta_id ON mail.mensagem (conta_id);
CREATE INDEX IF NOT EXISTS ix_mensagem_enviada_por_conta_id ON mail.mensagem (enviada_por_conta_id);
CREATE INDEX IF NOT EXISTS ix_subdominio_empresa_tenant_id ON mail.subdominio_empresa (tenant_id);
CREATE INDEX IF NOT EXISTS ix_assinatura_plano_id ON plataforma.assinatura (plano_id);
CREATE INDEX IF NOT EXISTS ix_assinatura_historico_assinatura_id ON plataforma.assinatura_historico (assinatura_id);
CREATE INDEX IF NOT EXISTS ix_assinatura_historico_plano_anterior_id ON plataforma.assinatura_historico (plano_anterior_id);
CREATE INDEX IF NOT EXISTS ix_assinatura_historico_plano_novo_id ON plataforma.assinatura_historico (plano_novo_id);
CREATE INDEX IF NOT EXISTS ix_assinatura_historico_superadmin_id ON plataforma.assinatura_historico (superadmin_id);
CREATE INDEX IF NOT EXISTS ix_evento_consumido_tenant_id_evento_id ON plataforma.evento_consumido (tenant_id, evento_id);
CREATE INDEX IF NOT EXISTS ix_ia_provedor_alterado_por_sa_id ON plataforma.ia_provedor (alterado_por_sa_id);
CREATE INDEX IF NOT EXISTS ix_sessao_tenant_id_usuario_id ON plataforma.sessao (tenant_id, usuario_id);
CREATE INDEX IF NOT EXISTS ix_superadmin_ultima_empresa_id ON plataforma.superadmin (ultima_empresa_id);
CREATE INDEX IF NOT EXISTS ix_usuario_superior_historico_tenant_id_alterado_por ON plataforma.usuario_superior_historico (tenant_id, alterado_por);
CREATE INDEX IF NOT EXISTS ix_usuario_superior_historico_superadmin_id ON plataforma.usuario_superior_historico (superadmin_id);

UPDATE plataforma.programa_repositorio
   SET url_download = 'https://github.com/aloirr/macuxifdv-simulador/releases/latest/download/MacuxiSimulador.zip',
       descricao = 'Simulador do banco do cliente (Windows .exe + Python) para testes e demonstrações da API REST v1 (86 endpoints).',
       versao = CASE
         WHEN versao ~ '^v1\.0\.([0-9]|1[0-9]|2[0-3])$' THEN 'v1.0.24'
         ELSE versao
       END,
       updated_at = now()
 WHERE slug = 'simulador-thathyany'
   AND deleted_at IS NULL
   AND (
     url_download = 'https://github.com/aloirr/macuxifdv-simulador/releases/latest/download/MacuxiSimulador-python.zip'
     OR versao ~ '^v1\.0\.([0-9]|1[0-9]|2[0-3])$'
   );
