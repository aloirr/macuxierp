-- Rotina SQL idempotente oficial de reaplicação de GRANTs e papéis pós-restore (BD-02).
-- Reaplica papéis, privilégios de banco, schemas, tabelas, visões, colunas, sequências e funções
-- exatamente conforme o modelo de privilégio mínimo das migrações do Macuxi ERP, revogando
-- acessos indevidos de PUBLIC após `pg_restore --no-owner --no-privileges`.
-- Compatível com admin de DBaaS (CREATEDB + CREATEROLE, sem SUPERUSER) e 100% reexecutável.

-- ---------------------------------------------------------------------------
-- 1. Papéis do cluster (idempotente; nunca altera senhas existentes)
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  p text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('macuxierp.grants_pos_restore.papeis'));
  FOREACH p IN ARRAY ARRAY[
    'macuxierp_app',
    'macuxierp_worker',
    'macuxierp_leitura',
    'macuxierp_config',
    'macuxierp_mail'
  ] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = p) THEN
      BEGIN
        EXECUTE format('CREATE ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS', p);
      EXCEPTION WHEN duplicate_object OR unique_violation THEN
        NULL;
      END;
    ELSIF NOT (SELECT rolcanlogin FROM pg_roles WHERE rolname = p) THEN
      EXECUTE format('ALTER ROLE %I LOGIN', p);
    END IF;
  END LOOP;

  BEGIN
    GRANT macuxierp_config TO macuxierp_app WITH INHERIT FALSE, SET TRUE;
  EXCEPTION WHEN OTHERS THEN
    IF NOT EXISTS (
      SELECT 1
      FROM pg_auth_members m
      WHERE m.roleid = 'macuxierp_config'::regrole
        AND m.member = 'macuxierp_app'::regrole
        AND m.set_option
        AND NOT m.inherit_option
    ) THEN
      RAISE;
    END IF;
  END;
END $$;

-- ---------------------------------------------------------------------------
-- 2. Privilégios no banco atual (current_database()) e limpeza de PUBLIC
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_schema text;
BEGIN
  EXECUTE format('REVOKE ALL ON DATABASE %I FROM PUBLIC', current_database());
  EXECUTE format(
    'GRANT CONNECT, TEMPORARY ON DATABASE %I TO macuxierp_app, macuxierp_worker, macuxierp_leitura',
    current_database()
  );
  EXECUTE format(
    'GRANT CONNECT ON DATABASE %I TO macuxierp_config, macuxierp_mail',
    current_database()
  );

  -- Revoga CREATE em public de PUBLIC quando o usuário atual possui permissão (seguro em DBaaS sem SUPERUSER).
  BEGIN
    REVOKE CREATE ON SCHEMA public FROM PUBLIC;
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  -- Reseta privilégios de PUBLIC e dos papéis em todos os schemas do ERP para reaplicação determinística.
  FOREACH v_schema IN ARRAY ARRAY[
    'controle',
    'plataforma',
    'core',
    'cadastros',
    'pedido',
    'faturamento',
    'fiscal',
    'integracao_fdv',
    'sefaz_simulador',
    'mail'
  ] LOOP
    IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = v_schema) THEN
      EXECUTE format(
        'REVOKE ALL ON SCHEMA %I FROM PUBLIC, macuxierp_app, macuxierp_worker, macuxierp_leitura, macuxierp_config, macuxierp_mail',
        v_schema
      );
      EXECUTE format(
        'REVOKE ALL ON ALL TABLES IN SCHEMA %I FROM PUBLIC, macuxierp_app, macuxierp_worker, macuxierp_leitura, macuxierp_config, macuxierp_mail',
        v_schema
      );
      EXECUTE format(
        'REVOKE ALL ON ALL SEQUENCES IN SCHEMA %I FROM PUBLIC, macuxierp_app, macuxierp_worker, macuxierp_leitura, macuxierp_config, macuxierp_mail',
        v_schema
      );
      EXECUTE format(
        'REVOKE ALL ON ALL FUNCTIONS IN SCHEMA %I FROM PUBLIC, macuxierp_app, macuxierp_worker, macuxierp_leitura, macuxierp_config, macuxierp_mail',
        v_schema
      );
    END IF;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 3. GRANT USAGE ON SCHEMA
-- ---------------------------------------------------------------------------
GRANT USAGE ON SCHEMA cadastros TO macuxierp_app;
GRANT USAGE ON SCHEMA cadastros TO macuxierp_config;
GRANT USAGE ON SCHEMA cadastros TO macuxierp_leitura;
GRANT USAGE ON SCHEMA cadastros TO macuxierp_worker;
GRANT USAGE ON SCHEMA core TO macuxierp_app;
GRANT USAGE ON SCHEMA core TO macuxierp_config;
GRANT USAGE ON SCHEMA core TO macuxierp_leitura;
GRANT USAGE ON SCHEMA core TO macuxierp_worker;
GRANT USAGE ON SCHEMA faturamento TO macuxierp_app;
GRANT USAGE ON SCHEMA faturamento TO macuxierp_config;
GRANT USAGE ON SCHEMA faturamento TO macuxierp_leitura;
GRANT USAGE ON SCHEMA faturamento TO macuxierp_worker;
GRANT USAGE ON SCHEMA fiscal TO macuxierp_app;
GRANT USAGE ON SCHEMA fiscal TO macuxierp_leitura;
GRANT USAGE ON SCHEMA fiscal TO macuxierp_worker;
GRANT USAGE ON SCHEMA integracao_fdv TO macuxierp_app;
GRANT USAGE ON SCHEMA integracao_fdv TO macuxierp_config;
GRANT USAGE ON SCHEMA integracao_fdv TO macuxierp_leitura;
GRANT USAGE ON SCHEMA integracao_fdv TO macuxierp_worker;
GRANT USAGE ON SCHEMA mail TO macuxierp_mail;
GRANT USAGE ON SCHEMA pedido TO macuxierp_app;
GRANT USAGE ON SCHEMA pedido TO macuxierp_config;
GRANT USAGE ON SCHEMA pedido TO macuxierp_leitura;
GRANT USAGE ON SCHEMA pedido TO macuxierp_worker;
GRANT USAGE ON SCHEMA plataforma TO macuxierp_app;
GRANT USAGE ON SCHEMA plataforma TO macuxierp_config;
GRANT USAGE ON SCHEMA plataforma TO macuxierp_leitura;
GRANT USAGE ON SCHEMA plataforma TO macuxierp_worker;
GRANT USAGE ON SCHEMA sefaz_simulador TO macuxierp_worker;

-- ---------------------------------------------------------------------------
-- 4. GRANT em tabelas, visões e sequências
-- ---------------------------------------------------------------------------
GRANT USAGE ON SEQUENCE sefaz_simulador.seq_nprot TO macuxierp_worker;
GRANT USAGE ON SEQUENCE sefaz_simulador.seq_nrec TO macuxierp_worker;
GRANT SELECT ON TABLE cadastros.bairro TO macuxierp_app;
GRANT SELECT ON TABLE cadastros.bairro TO macuxierp_leitura;
GRANT SELECT ON TABLE cadastros.bairro TO macuxierp_worker;
GRANT SELECT ON TABLE cadastros.carteira_movimento TO macuxierp_app;
GRANT SELECT ON TABLE cadastros.carteira_movimento TO macuxierp_leitura;
GRANT SELECT ON TABLE cadastros.carteira_movimento TO macuxierp_worker;
GRANT INSERT, SELECT, UPDATE ON TABLE cadastros.catalogo_no TO macuxierp_app;
GRANT SELECT ON TABLE cadastros.catalogo_no TO macuxierp_leitura;
GRANT INSERT, SELECT, UPDATE ON TABLE cadastros.catalogo_no TO macuxierp_worker;
GRANT SELECT ON TABLE cadastros.cest TO macuxierp_app;
GRANT SELECT ON TABLE cadastros.cest TO macuxierp_leitura;
GRANT SELECT ON TABLE cadastros.cest TO macuxierp_worker;
GRANT SELECT ON TABLE cadastros.cest_ncm TO macuxierp_app;
GRANT SELECT ON TABLE cadastros.cest_ncm TO macuxierp_leitura;
GRANT SELECT ON TABLE cadastros.cest_ncm TO macuxierp_worker;
GRANT SELECT ON TABLE cadastros.cfop TO macuxierp_app;
GRANT SELECT ON TABLE cadastros.cfop TO macuxierp_leitura;
GRANT SELECT ON TABLE cadastros.cfop TO macuxierp_worker;
GRANT SELECT ON TABLE cadastros.classificacao_tributaria TO macuxierp_app;
GRANT SELECT ON TABLE cadastros.classificacao_tributaria TO macuxierp_leitura;
GRANT SELECT ON TABLE cadastros.classificacao_tributaria TO macuxierp_worker;
GRANT INSERT, SELECT, UPDATE ON TABLE cadastros.cliente TO macuxierp_app;
GRANT SELECT ON TABLE cadastros.cliente TO macuxierp_leitura;
GRANT INSERT, SELECT, UPDATE ON TABLE cadastros.cliente TO macuxierp_worker;
GRANT INSERT, SELECT, UPDATE ON TABLE cadastros.cliente_categoria_liberada TO macuxierp_app;
GRANT SELECT ON TABLE cadastros.cliente_categoria_liberada TO macuxierp_leitura;
GRANT INSERT, SELECT, UPDATE ON TABLE cadastros.cliente_categoria_liberada TO macuxierp_worker;
GRANT INSERT, SELECT, UPDATE ON TABLE cadastros.cliente_contato TO macuxierp_app;
GRANT SELECT ON TABLE cadastros.cliente_contato TO macuxierp_leitura;
GRANT INSERT, SELECT, UPDATE ON TABLE cadastros.cliente_contato TO macuxierp_worker;
GRANT INSERT, SELECT, UPDATE ON TABLE cadastros.cliente_endereco TO macuxierp_app;
GRANT SELECT ON TABLE cadastros.cliente_endereco TO macuxierp_leitura;
GRANT INSERT, SELECT, UPDATE ON TABLE cadastros.cliente_endereco TO macuxierp_worker;
GRANT SELECT ON TABLE cadastros.cnae TO macuxierp_app;
GRANT SELECT ON TABLE cadastros.cnae TO macuxierp_leitura;
GRANT SELECT ON TABLE cadastros.cnae TO macuxierp_worker;
GRANT INSERT, SELECT, UPDATE ON TABLE cadastros.condicao_pagamento TO macuxierp_app;
GRANT SELECT ON TABLE cadastros.condicao_pagamento TO macuxierp_leitura;
GRANT INSERT, SELECT, UPDATE ON TABLE cadastros.condicao_pagamento TO macuxierp_worker;
GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE cadastros.consulta_externa TO macuxierp_app;
GRANT SELECT ON TABLE cadastros.consulta_externa TO macuxierp_leitura;
GRANT INSERT, SELECT, UPDATE ON TABLE cadastros.consulta_externa TO macuxierp_worker;
GRANT SELECT ON TABLE cadastros.cst TO macuxierp_app;
GRANT SELECT ON TABLE cadastros.cst TO macuxierp_leitura;
GRANT SELECT ON TABLE cadastros.cst TO macuxierp_worker;
GRANT SELECT ON TABLE cadastros.entrada_cursor TO macuxierp_app;
GRANT SELECT ON TABLE cadastros.entrada_cursor TO macuxierp_leitura;
GRANT INSERT, SELECT ON TABLE cadastros.entrada_cursor TO macuxierp_worker;
GRANT INSERT, SELECT, UPDATE ON TABLE cadastros.entrada_forma TO macuxierp_app;
GRANT SELECT ON TABLE cadastros.entrada_forma TO macuxierp_leitura;
GRANT INSERT, SELECT, UPDATE ON TABLE cadastros.entrada_forma TO macuxierp_worker;
GRANT INSERT, SELECT ON TABLE cadastros.entrada_lote TO macuxierp_app;
GRANT SELECT ON TABLE cadastros.entrada_lote TO macuxierp_leitura;
GRANT SELECT ON TABLE cadastros.entrada_lote TO macuxierp_worker;
GRANT INSERT, SELECT ON TABLE cadastros.entrada_sinal TO macuxierp_app;
GRANT SELECT ON TABLE cadastros.entrada_sinal TO macuxierp_leitura;
GRANT INSERT, SELECT ON TABLE cadastros.estoque_movimento TO macuxierp_app;
GRANT SELECT ON TABLE cadastros.estoque_movimento TO macuxierp_leitura;
GRANT INSERT, SELECT ON TABLE cadastros.estoque_movimento TO macuxierp_worker;
GRANT INSERT, SELECT, UPDATE ON TABLE cadastros.estoque_saldo TO macuxierp_app;
GRANT SELECT ON TABLE cadastros.estoque_saldo TO macuxierp_leitura;
GRANT INSERT, SELECT ON TABLE cadastros.estoque_saldo TO macuxierp_worker;
GRANT INSERT, SELECT, UPDATE ON TABLE cadastros.filial TO macuxierp_app;
GRANT SELECT ON TABLE cadastros.filial TO macuxierp_leitura;
GRANT INSERT, SELECT, UPDATE ON TABLE cadastros.filial TO macuxierp_worker;
GRANT SELECT ON TABLE cadastros.municipio TO macuxierp_app;
GRANT SELECT ON TABLE cadastros.municipio TO macuxierp_leitura;
GRANT SELECT ON TABLE cadastros.municipio TO macuxierp_worker;
GRANT SELECT ON TABLE cadastros.ncm TO macuxierp_app;
GRANT SELECT ON TABLE cadastros.ncm TO macuxierp_leitura;
GRANT SELECT ON TABLE cadastros.ncm TO macuxierp_worker;
GRANT INSERT, SELECT, UPDATE ON TABLE cadastros.parametro TO macuxierp_app;
GRANT SELECT ON TABLE cadastros.parametro TO macuxierp_leitura;
GRANT SELECT ON TABLE cadastros.parametro TO macuxierp_worker;
GRANT INSERT, SELECT, UPDATE ON TABLE cadastros.produto TO macuxierp_app;
GRANT SELECT ON TABLE cadastros.produto TO macuxierp_leitura;
GRANT INSERT, SELECT, UPDATE ON TABLE cadastros.produto TO macuxierp_worker;
GRANT INSERT, SELECT, UPDATE ON TABLE cadastros.produto_foto TO macuxierp_app;
GRANT SELECT ON TABLE cadastros.produto_foto TO macuxierp_leitura;
GRANT INSERT, SELECT, UPDATE ON TABLE cadastros.produto_foto TO macuxierp_worker;
GRANT INSERT, SELECT, UPDATE ON TABLE cadastros.produto_oferece_junto TO macuxierp_app;
GRANT SELECT ON TABLE cadastros.produto_oferece_junto TO macuxierp_leitura;
GRANT INSERT, SELECT, UPDATE ON TABLE cadastros.produto_oferece_junto TO macuxierp_worker;
GRANT INSERT, SELECT, UPDATE ON TABLE cadastros.produto_referencia TO macuxierp_app;
GRANT SELECT ON TABLE cadastros.produto_referencia TO macuxierp_leitura;
GRANT INSERT, SELECT, UPDATE ON TABLE cadastros.produto_referencia TO macuxierp_worker;
GRANT INSERT, SELECT, UPDATE ON TABLE cadastros.produto_similar TO macuxierp_app;
GRANT SELECT ON TABLE cadastros.produto_similar TO macuxierp_leitura;
GRANT INSERT, SELECT, UPDATE ON TABLE cadastros.produto_similar TO macuxierp_worker;
GRANT INSERT, SELECT, UPDATE ON TABLE cadastros.produto_unidade TO macuxierp_app;
GRANT SELECT ON TABLE cadastros.produto_unidade TO macuxierp_leitura;
GRANT INSERT, SELECT, UPDATE ON TABLE cadastros.produto_unidade TO macuxierp_worker;
GRANT SELECT ON TABLE cadastros.tabela_oficial_versao TO macuxierp_app;
GRANT SELECT ON TABLE cadastros.tabela_oficial_versao TO macuxierp_leitura;
GRANT SELECT ON TABLE cadastros.tabela_oficial_versao TO macuxierp_worker;
GRANT INSERT, SELECT, UPDATE ON TABLE cadastros.tabela_preco TO macuxierp_app;
GRANT SELECT ON TABLE cadastros.tabela_preco TO macuxierp_leitura;
GRANT INSERT, SELECT, UPDATE ON TABLE cadastros.tabela_preco TO macuxierp_worker;
GRANT INSERT, SELECT, UPDATE ON TABLE cadastros.tabela_preco_item TO macuxierp_app;
GRANT SELECT ON TABLE cadastros.tabela_preco_item TO macuxierp_leitura;
GRANT INSERT, SELECT, UPDATE ON TABLE cadastros.tabela_preco_item TO macuxierp_worker;
GRANT SELECT ON TABLE cadastros.uf TO macuxierp_app;
GRANT SELECT ON TABLE cadastros.uf TO macuxierp_leitura;
GRANT SELECT ON TABLE cadastros.uf TO macuxierp_worker;
GRANT INSERT, SELECT, UPDATE ON TABLE cadastros.vendedor TO macuxierp_app;
GRANT SELECT ON TABLE cadastros.vendedor TO macuxierp_leitura;
GRANT INSERT, SELECT, UPDATE ON TABLE cadastros.vendedor TO macuxierp_worker;
GRANT SELECT ON TABLE cadastros.vendedor_identidade_rest TO macuxierp_app;
GRANT SELECT ON TABLE cadastros.vendedor_identidade_rest TO macuxierp_leitura;
GRANT INSERT, SELECT, UPDATE ON TABLE core.ambiente_fiscal TO macuxierp_app;
GRANT SELECT ON TABLE core.ambiente_fiscal TO macuxierp_leitura;
GRANT SELECT ON TABLE core.ambiente_fiscal TO macuxierp_worker;
GRANT SELECT ON TABLE core.aviso_a1 TO macuxierp_app;
GRANT SELECT ON TABLE core.aviso_a1 TO macuxierp_leitura;
GRANT INSERT, SELECT ON TABLE core.aviso_a1 TO macuxierp_worker;
GRANT INSERT ON TABLE core.certificado TO macuxierp_app;
GRANT SELECT ON TABLE core.certificado TO macuxierp_worker;
GRANT INSERT, SELECT, UPDATE ON TABLE core.empresa TO macuxierp_app;
GRANT SELECT ON TABLE core.empresa TO macuxierp_leitura;
GRANT INSERT, SELECT ON TABLE core.empresa TO macuxierp_worker;
GRANT INSERT, SELECT, UPDATE ON TABLE core.exportacao TO macuxierp_app;
GRANT SELECT ON TABLE core.exportacao TO macuxierp_leitura;
GRANT SELECT, UPDATE ON TABLE core.exportacao TO macuxierp_worker;
GRANT SELECT ON TABLE core.notificacao TO macuxierp_app;
GRANT SELECT ON TABLE core.notificacao TO macuxierp_leitura;
GRANT SELECT ON TABLE core.notificacao TO macuxierp_worker;
GRANT INSERT, SELECT ON TABLE core.notificacao_leitura TO macuxierp_app;
GRANT SELECT ON TABLE core.notificacao_leitura TO macuxierp_leitura;
GRANT SELECT ON TABLE core.notificacao_leitura TO macuxierp_worker;
GRANT INSERT, SELECT, UPDATE ON TABLE core.parametro TO macuxierp_app;
GRANT SELECT ON TABLE core.parametro TO macuxierp_leitura;
GRANT SELECT ON TABLE core.parametro TO macuxierp_worker;
GRANT INSERT, SELECT, UPDATE ON TABLE core.perfil_acesso TO macuxierp_app;
GRANT SELECT ON TABLE core.perfil_acesso TO macuxierp_leitura;
GRANT SELECT ON TABLE core.perfil_acesso TO macuxierp_worker;
GRANT INSERT, SELECT ON TABLE faturamento.configuracao_filial TO macuxierp_app;
GRANT SELECT ON TABLE faturamento.configuracao_filial TO macuxierp_leitura;
GRANT SELECT ON TABLE faturamento.configuracao_filial TO macuxierp_worker;
GRANT SELECT ON TABLE faturamento.configuracao_filial_historico TO macuxierp_app;
GRANT SELECT ON TABLE faturamento.configuracao_filial_historico TO macuxierp_leitura;
GRANT INSERT, SELECT, UPDATE ON TABLE faturamento.contingencia TO macuxierp_app;
GRANT SELECT ON TABLE faturamento.contingencia TO macuxierp_leitura;
GRANT INSERT, SELECT, UPDATE ON TABLE faturamento.contingencia TO macuxierp_worker;
GRANT INSERT, SELECT, UPDATE ON TABLE faturamento.inutilizacao TO macuxierp_app;
GRANT SELECT ON TABLE faturamento.inutilizacao TO macuxierp_leitura;
GRANT INSERT, SELECT, UPDATE ON TABLE faturamento.inutilizacao TO macuxierp_worker;
GRANT INSERT, SELECT, UPDATE ON TABLE faturamento.nota TO macuxierp_app;
GRANT INSERT, SELECT, UPDATE ON TABLE faturamento.nota TO macuxierp_worker;
GRANT INSERT, SELECT, UPDATE ON TABLE faturamento.nota_evento TO macuxierp_app;
GRANT SELECT ON TABLE faturamento.nota_evento TO macuxierp_leitura;
GRANT INSERT, SELECT, UPDATE ON TABLE faturamento.nota_evento TO macuxierp_worker;
GRANT INSERT, SELECT, UPDATE ON TABLE faturamento.nota_item TO macuxierp_app;
GRANT SELECT ON TABLE faturamento.nota_item TO macuxierp_leitura;
GRANT INSERT, SELECT, UPDATE ON TABLE faturamento.nota_item TO macuxierp_worker;
GRANT INSERT, SELECT ON TABLE faturamento.nota_xml TO macuxierp_app;
GRANT INSERT, SELECT ON TABLE faturamento.nota_xml TO macuxierp_worker;
GRANT INSERT, SELECT, UPDATE ON TABLE faturamento.parametro TO macuxierp_app;
GRANT SELECT ON TABLE faturamento.parametro TO macuxierp_leitura;
GRANT SELECT ON TABLE faturamento.parametro TO macuxierp_worker;
GRANT INSERT, SELECT, UPDATE ON TABLE faturamento.pedido_a_faturar TO macuxierp_app;
GRANT INSERT, SELECT, UPDATE ON TABLE faturamento.pedido_a_faturar TO macuxierp_worker;
GRANT INSERT, SELECT ON TABLE faturamento.serie_numeracao TO macuxierp_app;
GRANT SELECT ON TABLE faturamento.serie_numeracao TO macuxierp_leitura;
GRANT INSERT, SELECT ON TABLE faturamento.serie_numeracao TO macuxierp_worker;
GRANT INSERT, SELECT, UPDATE ON TABLE faturamento.titulo TO macuxierp_app;
GRANT SELECT ON TABLE faturamento.titulo TO macuxierp_leitura;
GRANT INSERT, SELECT, UPDATE ON TABLE faturamento.titulo TO macuxierp_worker;
GRANT INSERT, SELECT ON TABLE faturamento.titulo_baixa TO macuxierp_app;
GRANT SELECT ON TABLE faturamento.titulo_baixa TO macuxierp_leitura;
GRANT INSERT, SELECT ON TABLE faturamento.titulo_baixa TO macuxierp_worker;
GRANT SELECT ON TABLE faturamento.titulo_geracao TO macuxierp_leitura;
GRANT INSERT, SELECT ON TABLE faturamento.titulo_geracao TO macuxierp_worker;
GRANT INSERT, SELECT ON TABLE faturamento.transmissao TO macuxierp_app;
GRANT SELECT ON TABLE faturamento.transmissao TO macuxierp_leitura;
GRANT INSERT, SELECT ON TABLE faturamento.transmissao TO macuxierp_worker;
GRANT INSERT, SELECT, UPDATE ON TABLE fiscal.carga_aproximada TO macuxierp_app;
GRANT SELECT ON TABLE fiscal.carga_aproximada TO macuxierp_leitura;
GRANT SELECT ON TABLE fiscal.regra_base TO macuxierp_app;
GRANT SELECT ON TABLE fiscal.regra_base TO macuxierp_leitura;
GRANT INSERT, SELECT, UPDATE ON TABLE fiscal.regra_tributaria TO macuxierp_app;
GRANT SELECT ON TABLE fiscal.regra_tributaria TO macuxierp_leitura;
GRANT INSERT ON TABLE integracao_fdv.cliente_recebido TO macuxierp_app;
GRANT INSERT, SELECT ON TABLE integracao_fdv.cliente_recebido TO macuxierp_worker;
GRANT SELECT ON TABLE integracao_fdv.cliente_retorno TO macuxierp_app;
GRANT SELECT ON TABLE integracao_fdv.cliente_retorno TO macuxierp_leitura;
GRANT INSERT, SELECT, UPDATE ON TABLE integracao_fdv.cliente_retorno TO macuxierp_worker;
GRANT SELECT ON TABLE integracao_fdv.conflito_chave TO macuxierp_app;
GRANT SELECT ON TABLE integracao_fdv.conflito_chave TO macuxierp_leitura;
GRANT INSERT, SELECT ON TABLE integracao_fdv.conflito_chave TO macuxierp_worker;
GRANT INSERT ON TABLE integracao_fdv.credencial TO macuxierp_app;
GRANT SELECT ON TABLE integracao_fdv.credencial TO macuxierp_worker;
GRANT INSERT, SELECT ON TABLE integracao_fdv.cursor_entidade TO macuxierp_app;
GRANT SELECT ON TABLE integracao_fdv.cursor_entidade TO macuxierp_leitura;
GRANT INSERT, SELECT, UPDATE ON TABLE integracao_fdv.cursor_entidade TO macuxierp_worker;
GRANT SELECT ON TABLE integracao_fdv.lote_envio TO macuxierp_app;
GRANT SELECT ON TABLE integracao_fdv.lote_envio TO macuxierp_leitura;
GRANT INSERT, SELECT, UPDATE ON TABLE integracao_fdv.lote_envio TO macuxierp_worker;
GRANT SELECT ON TABLE integracao_fdv.lote_erro TO macuxierp_app;
GRANT SELECT ON TABLE integracao_fdv.lote_erro TO macuxierp_leitura;
GRANT INSERT, SELECT, UPDATE ON TABLE integracao_fdv.lote_erro TO macuxierp_worker;
GRANT INSERT, SELECT, UPDATE ON TABLE integracao_fdv.parametro TO macuxierp_app;
GRANT SELECT ON TABLE integracao_fdv.parametro TO macuxierp_leitura;
GRANT SELECT ON TABLE integracao_fdv.parametro TO macuxierp_worker;
GRANT SELECT ON TABLE integracao_fdv.pedido_recebido TO macuxierp_app;
GRANT SELECT ON TABLE integracao_fdv.pedido_recebido TO macuxierp_leitura;
GRANT INSERT, SELECT, UPDATE ON TABLE integracao_fdv.pedido_recebido TO macuxierp_worker;
GRANT SELECT ON TABLE integracao_fdv.reconciliacao TO macuxierp_app;
GRANT SELECT ON TABLE integracao_fdv.reconciliacao TO macuxierp_leitura;
GRANT INSERT, SELECT, UPDATE ON TABLE integracao_fdv.reconciliacao TO macuxierp_worker;
GRANT SELECT ON TABLE integracao_fdv.referencia TO macuxierp_app;
GRANT SELECT ON TABLE integracao_fdv.referencia TO macuxierp_leitura;
GRANT INSERT, SELECT, UPDATE ON TABLE integracao_fdv.referencia TO macuxierp_worker;
GRANT SELECT ON TABLE integracao_fdv.registro_publicado TO macuxierp_app;
GRANT SELECT ON TABLE integracao_fdv.registro_publicado TO macuxierp_leitura;
GRANT INSERT, SELECT, UPDATE ON TABLE integracao_fdv.registro_publicado TO macuxierp_worker;
GRANT SELECT ON TABLE integracao_fdv.retorno_enviado TO macuxierp_app;
GRANT SELECT ON TABLE integracao_fdv.retorno_enviado TO macuxierp_leitura;
GRANT INSERT, SELECT, UPDATE ON TABLE integracao_fdv.retorno_enviado TO macuxierp_worker;
GRANT INSERT, SELECT ON TABLE integracao_fdv.sinal TO macuxierp_app;
GRANT SELECT ON TABLE integracao_fdv.sinal TO macuxierp_leitura;
GRANT INSERT, SELECT, UPDATE ON TABLE integracao_fdv.sinal TO macuxierp_worker;
GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE mail.anexo TO macuxierp_mail;
GRANT SELECT ON TABLE mail.caixa_compartilhada TO macuxierp_mail;
GRANT SELECT ON TABLE mail.caixa_membro TO macuxierp_mail;
GRANT SELECT, UPDATE ON TABLE mail.conta TO macuxierp_mail;
GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE mail.mensagem TO macuxierp_mail;
GRANT DELETE, SELECT, UPDATE ON TABLE mail.sessao TO macuxierp_mail;
GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE mail.thread TO macuxierp_mail;
GRANT INSERT, SELECT ON TABLE pedido.aprovacao TO macuxierp_app;
GRANT SELECT ON TABLE pedido.aprovacao TO macuxierp_leitura;
GRANT INSERT, SELECT ON TABLE pedido.aprovacao TO macuxierp_worker;
GRANT INSERT, SELECT ON TABLE pedido.numeracao TO macuxierp_app;
GRANT SELECT ON TABLE pedido.numeracao TO macuxierp_leitura;
GRANT INSERT, SELECT ON TABLE pedido.numeracao TO macuxierp_worker;
GRANT INSERT, SELECT, UPDATE ON TABLE pedido.parametro TO macuxierp_app;
GRANT SELECT ON TABLE pedido.parametro TO macuxierp_leitura;
GRANT SELECT ON TABLE pedido.parametro TO macuxierp_worker;
GRANT INSERT, SELECT ON TABLE pedido.pedido TO macuxierp_app;
GRANT SELECT ON TABLE pedido.pedido TO macuxierp_leitura;
GRANT INSERT, SELECT ON TABLE pedido.pedido TO macuxierp_worker;
GRANT INSERT, SELECT ON TABLE pedido.pedido_evento TO macuxierp_app;
GRANT SELECT ON TABLE pedido.pedido_evento TO macuxierp_leitura;
GRANT INSERT, SELECT ON TABLE pedido.pedido_evento TO macuxierp_worker;
GRANT INSERT, SELECT, UPDATE ON TABLE pedido.pedido_faturamento_nota TO macuxierp_app;
GRANT SELECT ON TABLE pedido.pedido_faturamento_nota TO macuxierp_leitura;
GRANT INSERT, SELECT, UPDATE ON TABLE pedido.pedido_faturamento_nota TO macuxierp_worker;
GRANT INSERT, SELECT ON TABLE pedido.pedido_item TO macuxierp_app;
GRANT SELECT ON TABLE pedido.pedido_item TO macuxierp_leitura;
GRANT INSERT, SELECT ON TABLE pedido.pedido_item TO macuxierp_worker;
GRANT INSERT, SELECT ON TABLE plataforma.api_webhook_entrega TO macuxierp_app;
GRANT INSERT, SELECT ON TABLE plataforma.api_webhook_entrega TO macuxierp_worker;
GRANT INSERT, SELECT, UPDATE ON TABLE plataforma.arquivo TO macuxierp_app;
GRANT SELECT ON TABLE plataforma.arquivo TO macuxierp_leitura;
GRANT INSERT, SELECT, UPDATE ON TABLE plataforma.arquivo TO macuxierp_worker;
GRANT SELECT ON TABLE plataforma.assinatura TO macuxierp_app;
GRANT SELECT ON TABLE plataforma.assinatura TO macuxierp_leitura;
GRANT SELECT ON TABLE plataforma.assinatura_historico TO macuxierp_app;
GRANT SELECT ON TABLE plataforma.assinatura_historico TO macuxierp_leitura;
GRANT SELECT ON TABLE plataforma.auditoria TO macuxierp_app;
GRANT SELECT ON TABLE plataforma.auditoria TO macuxierp_leitura;
GRANT SELECT ON TABLE plataforma.auditoria TO macuxierp_worker;
GRANT INSERT, SELECT ON TABLE plataforma.evento TO macuxierp_app;
GRANT SELECT ON TABLE plataforma.evento TO macuxierp_leitura;
GRANT INSERT, SELECT ON TABLE plataforma.evento TO macuxierp_worker;
GRANT INSERT, SELECT ON TABLE plataforma.evento_consumido TO macuxierp_app;
GRANT SELECT ON TABLE plataforma.evento_consumido TO macuxierp_leitura;
GRANT INSERT, SELECT ON TABLE plataforma.evento_consumido TO macuxierp_worker;
GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE plataforma.idempotencia TO macuxierp_app;
GRANT DELETE, SELECT ON TABLE plataforma.idempotencia TO macuxierp_worker;
GRANT SELECT ON TABLE plataforma.plano TO macuxierp_app;
GRANT SELECT ON TABLE plataforma.plano TO macuxierp_leitura;
GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE plataforma.sessao TO macuxierp_app;
GRANT SELECT ON TABLE plataforma.tenant TO macuxierp_app;
GRANT SELECT ON TABLE plataforma.tenant TO macuxierp_leitura;
GRANT SELECT ON TABLE plataforma.tenant TO macuxierp_worker;
GRANT SELECT ON TABLE plataforma.tenant_modulo TO macuxierp_app;
GRANT SELECT ON TABLE plataforma.tenant_modulo TO macuxierp_leitura;
GRANT SELECT ON TABLE plataforma.tenant_modulo TO macuxierp_worker;
GRANT INSERT, SELECT, UPDATE ON TABLE plataforma.trabalho TO macuxierp_app;
GRANT SELECT ON TABLE plataforma.trabalho TO macuxierp_leitura;
GRANT INSERT, SELECT, UPDATE ON TABLE plataforma.trabalho TO macuxierp_worker;
GRANT SELECT ON TABLE plataforma.usuario TO macuxierp_app;
GRANT SELECT ON TABLE plataforma.usuario_superior_historico TO macuxierp_app;
GRANT SELECT ON TABLE plataforma.usuario_superior_historico TO macuxierp_leitura;
GRANT SELECT ON TABLE plataforma.usuario_superior_historico TO macuxierp_worker;
GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE sefaz_simulador.evento TO macuxierp_worker;
GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE sefaz_simulador.inutilizacao TO macuxierp_worker;
GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE sefaz_simulador.nota TO macuxierp_worker;
GRANT DELETE, INSERT, SELECT, UPDATE ON TABLE sefaz_simulador.recibo TO macuxierp_worker;
GRANT SELECT ON TABLE cadastros.filial_resumo TO macuxierp_app;
GRANT SELECT ON TABLE cadastros.cliente_identidade_rest TO macuxierp_app;
GRANT SELECT ON TABLE cadastros.produto_identidade_rest TO macuxierp_app;
GRANT SELECT ON TABLE pedido.pedido_identidade_rest TO macuxierp_app;

-- ---------------------------------------------------------------------------
-- 5. GRANT em colunas específicas
-- ---------------------------------------------------------------------------
GRANT UPDATE (updated_at, prazo_medio_dias, prazo_medio_calculado) ON TABLE cadastros.condicao_pagamento TO macuxierp_worker;
GRANT SELECT (id, tenant_id, conector_id, chave_prefixo, substituida_em, revogada_em, ultimo_uso_em, created_at, updated_at, deleted_at, external_id, nome) ON TABLE cadastros.entrada_credencial TO macuxierp_app;
GRANT UPDATE (ultimo_uso_em) ON TABLE cadastros.entrada_credencial TO macuxierp_app;
GRANT UPDATE (cursor_alterado_em, cursor_external_id, ultimo_lote_id) ON TABLE cadastros.entrada_cursor TO macuxierp_worker;
GRANT UPDATE (confirmacao_token_hash, confirmacao_expira_em, confirmado_em, inativacao_resumo) ON TABLE cadastros.entrada_lote TO macuxierp_app;
GRANT UPDATE (corpo, com_erro, estado, contagens, erros, erro_codigo, cursor_alterado_em, cursor_external_id, processado_em, concluido_em, confirmacao_token_hash, confirmacao_expira_em, confirmado_em, inativacao_resumo, inativadas) ON TABLE cadastros.entrada_lote TO macuxierp_worker;
GRANT UPDATE (ultimo_sinal_em, versao_conector, parado_por_versao, ip_origem) ON TABLE cadastros.entrada_sinal TO macuxierp_app;
GRANT UPDATE (quantidade, deleted_at, external_id) ON TABLE cadastros.estoque_saldo TO macuxierp_worker;
GRANT SELECT (id, tenant_id, filial_id, titular, cnpj, valido_de, valido_ate, impressao_digital, chave_versao, ativo, substituido_em, created_at, updated_at, deleted_at, external_id, origem) ON TABLE core.certificado TO macuxierp_app;
GRANT UPDATE (ativo, substituido_em, deleted_at) ON TABLE core.certificado TO macuxierp_app;
GRANT UPDATE (ativo, substituido_em) ON TABLE core.certificado TO macuxierp_worker;
GRANT UPDATE (faturamento_real_nfe_simulada, alterado_por) ON TABLE faturamento.configuracao_filial TO macuxierp_app;
GRANT SELECT (id, tenant_id, filial_id, pedido_id, cliente_id, ambiente, modelo, serie, numero, chave_acesso, c_nf, tipo_emissao, status, emitida_em, saida_em, natureza_operacao, finalidade, versao_layout, emitente_retrato, pagamento, produtos_centavos, desconto_centavos, frete_centavos, seguro_centavos, outras_centavos, bc_icms_centavos, icms_centavos, bc_icms_st_centavos, icms_st_centavos, ipi_centavos, pis_centavos, cofins_centavos, ibs_centavos, cbs_centavos, is_imposto_centavos, total_nota_centavos, protocolo, autorizada_em, c_stat, x_motivo, recibo, cancelada_em, contingencia_em, contingencia_justificativa, idempotencia_chave, created_at, updated_at, deleted_at, external_id, epec_protocolo, epec_autorizada_em, vendedor_id, supervisor_id, gerente_id, v_icms_deson_centavos, mot_des_icms, pin_suframa, suframa_status, suframa_validado_em, total_difal_dest_cents, total_fcp_dest_cents) ON TABLE faturamento.nota TO macuxierp_leitura;
GRANT SELECT (id, tenant_id, tipo, nota_id, evento_id, inutilizacao_id, chave_acesso, protocolo, sha256, tamanho_bytes, guardado_em, guardar_ate, arquivo_id, created_at, updated_at, deleted_at, external_id, versao) ON TABLE faturamento.nota_xml TO macuxierp_leitura;
GRANT SELECT (id, tenant_id, pedido_id, filial_id, cliente_id, status, recebido_em, created_at, updated_at, deleted_at, external_id) ON TABLE faturamento.pedido_a_faturar TO macuxierp_leitura;
GRANT UPDATE (proximo) ON TABLE faturamento.serie_numeracao TO macuxierp_app;
GRANT UPDATE (proximo) ON TABLE faturamento.serie_numeracao TO macuxierp_worker;
GRANT UPDATE (estornada_em) ON TABLE faturamento.titulo_baixa TO macuxierp_app;
GRANT UPDATE (estornada_em) ON TABLE faturamento.titulo_baixa TO macuxierp_worker;
GRANT UPDATE (tentativas, ultima_tentativa_em, motivo) ON TABLE faturamento.titulo_geracao TO macuxierp_worker;
GRANT UPDATE (c_stat, x_motivo, respondida_em, duracao_ms) ON TABLE faturamento.transmissao TO macuxierp_app;
GRANT UPDATE (c_stat, x_motivo, respondida_em, duracao_ms) ON TABLE faturamento.transmissao TO macuxierp_worker;
GRANT SELECT (id, tenant_id, cliente_uuid, revisao, hash, codigo_fdv, razao_social, documento_mascarado, vendedor_external_id, recebido_em, chegou_em, tentativas_fdv, situacao, motivo, erros, cliente_id, decidido_em, ultima_recusa_em, payload_expurgado_em, created_at, updated_at, deleted_at, external_id) ON TABLE integracao_fdv.cliente_recebido TO macuxierp_app;
GRANT UPDATE (codigo_fdv, vendedor_external_id, payload, tentativas_fdv, situacao, motivo, erros, cliente_id, decidido_em, ultima_recusa_em, deleted_at, external_id) ON TABLE integracao_fdv.cliente_recebido TO macuxierp_app;
GRANT SELECT (id, tenant_id, cliente_uuid, revisao, hash, codigo_fdv, razao_social, documento_mascarado, vendedor_external_id, recebido_em, chegou_em, tentativas_fdv, situacao, motivo, erros, cliente_id, decidido_em, ultima_recusa_em, payload_expurgado_em, created_at, updated_at, deleted_at, external_id) ON TABLE integracao_fdv.cliente_recebido TO macuxierp_leitura;
GRANT UPDATE (codigo_fdv, vendedor_external_id, payload, tentativas_fdv, situacao, motivo, erros, cliente_id, decidido_em, ultima_recusa_em, deleted_at) ON TABLE integracao_fdv.cliente_recebido TO macuxierp_worker;
GRANT UPDATE (resolvido_em) ON TABLE integracao_fdv.conflito_chave TO macuxierp_app;
GRANT UPDATE (resolvido_em, deleted_at) ON TABLE integracao_fdv.conflito_chave TO macuxierp_worker;
GRANT SELECT (id, tenant_id, conector_id, ambiente, chave_prefixo, chave_mestra_versao, substituida_em, criada_por, ultimo_uso_em, created_at, updated_at, deleted_at, external_id, entidades_habilitadas, limite_registros_lote, nome, revogada_em) ON TABLE integracao_fdv.credencial TO macuxierp_app;
GRANT UPDATE (substituida_em, deleted_at, entidades_habilitadas, limite_registros_lote) ON TABLE integracao_fdv.credencial TO macuxierp_app;
GRANT UPDATE (chave_cifrada, ultimo_uso_em) ON TABLE integracao_fdv.credencial TO macuxierp_worker;
GRANT UPDATE (credencial_id, cursor_alterado_em, cursor_external_id, sessao_aberta_id, pausada_motivo, pausada_em, proximo_em, deleted_at) ON TABLE integracao_fdv.cursor_entidade TO macuxierp_app;
GRANT UPDATE (pendente, hash_confirmado, confirmado_em) ON TABLE integracao_fdv.registro_publicado TO macuxierp_app;
GRANT UPDATE (proximo_sinal_em, proxima_reconciliacao_em, proxima_busca_pedidos_em, proximo_retorno_em, updated_at) ON TABLE integracao_fdv.sinal TO macuxierp_app;
GRANT UPDATE (proximo) ON TABLE pedido.numeracao TO macuxierp_app;
GRANT UPDATE (proximo) ON TABLE pedido.numeracao TO macuxierp_worker;
GRANT UPDATE (status, filial_id, cliente_id, vendedor_id, condicao_pagamento_id, tabela_preco_id, cliente_retrato, endereco_entrega, frete, observacao, total_centavos, pendencias, validado_em, deleted_at, a_vista, supervisor_id, gerente_id, hierarquia_em, desconto_pct_bp, acrescimo_pct_bp, desconto_valor_centavos, acrescimo_valor_centavos, ajuste_em, financeiro_pct_bp, subtotal_itens_centavos, desconto_cabecalho_centavos, acrescimo_cabecalho_centavos, financeiro_info_centavos, posicao_operacional, criticas, itens_cortados) ON TABLE pedido.pedido TO macuxierp_app;
GRANT UPDATE (status, filial_id, cliente_id, vendedor_id, condicao_pagamento_id, tabela_preco_id, cliente_retrato, endereco_entrega, frete, observacao, total_centavos, valor_faturado_centavos, pendencias, validado_em, deleted_at, a_vista, supervisor_id, gerente_id, hierarquia_em, desconto_pct_bp, acrescimo_pct_bp, desconto_valor_centavos, acrescimo_valor_centavos, ajuste_em, financeiro_pct_bp, subtotal_itens_centavos, desconto_cabecalho_centavos, acrescimo_cabecalho_centavos, financeiro_info_centavos, posicao_operacional, criticas, itens_cortados) ON TABLE pedido.pedido TO macuxierp_worker;
GRANT UPDATE (quantidade, unidade_venda, fator_venda, quantidade_venda, preco_unitario_centavos, preco_tabela_centavos, desconto_maximo_bp, desconto_centavos, total_centavos, aplicacao, deleted_at, desconto_rateado_centavos, acrescimo_rateado_centavos) ON TABLE pedido.pedido_item TO macuxierp_app;
GRANT UPDATE (quantidade, unidade_venda, fator_venda, quantidade_venda, preco_unitario_centavos, preco_tabela_centavos, desconto_maximo_bp, desconto_centavos, total_centavos, quantidade_faturada, aplicacao, deleted_at, desconto_rateado_centavos, acrescimo_rateado_centavos) ON TABLE pedido.pedido_item TO macuxierp_worker;
GRANT SELECT (id, tenant_id, conector_id, nome, chave_prefixo, chave_mestra_versao, escopos, ativo, substituida_em, revogada_em, ultimo_uso_em, created_at, updated_at, deleted_at, external_id) ON TABLE plataforma.api_credencial TO macuxierp_app;
GRANT UPDATE (ultimo_uso_em) ON TABLE plataforma.api_credencial TO macuxierp_app;
GRANT SELECT (id, tenant_id, conector_id, nome, chave_prefixo, chave_mestra_versao, escopos, ativo, substituida_em, revogada_em, ultimo_uso_em, created_at, updated_at, deleted_at, external_id) ON TABLE plataforma.api_credencial TO macuxierp_leitura;
GRANT SELECT (id, tenant_id, conector_id, nome, chave_prefixo, chave_mestra_versao, escopos, ativo, substituida_em, revogada_em, ultimo_uso_em, created_at, updated_at, deleted_at, external_id) ON TABLE plataforma.api_credencial TO macuxierp_worker;
GRANT SELECT (id, tenant_id, credencial_id, url, eventos, rotacao_ate, chave_mestra_versao, ativo, falhas_consecutivas, pausado_em, ultimo_envio_em, ultimo_http, ultima_latencia_ms, created_at, updated_at, deleted_at, external_id) ON TABLE plataforma.api_webhook TO macuxierp_app;
GRANT SELECT (id, tenant_id, credencial_id, url, eventos, rotacao_ate, chave_mestra_versao, ativo, falhas_consecutivas, pausado_em, ultimo_envio_em, ultimo_http, ultima_latencia_ms, created_at, updated_at, deleted_at, external_id) ON TABLE plataforma.api_webhook TO macuxierp_leitura;
GRANT SELECT (id, tenant_id, credencial_id, url, eventos, rotacao_ate, chave_mestra_versao, ativo, falhas_consecutivas, pausado_em, ultimo_envio_em, ultimo_http, ultima_latencia_ms, created_at, updated_at, deleted_at, external_id) ON TABLE plataforma.api_webhook TO macuxierp_worker;
GRANT UPDATE (falhas_consecutivas, pausado_em, ultimo_envio_em, ultimo_http, ultima_latencia_ms) ON TABLE plataforma.api_webhook TO macuxierp_worker;
GRANT UPDATE (estado, tentativas, proxima_tentativa_em, ultimo_http, ultimo_erro_codigo) ON TABLE plataforma.api_webhook_entrega TO macuxierp_app;
GRANT SELECT (id, tenant_id, webhook_id, evento_id, evento_nome, estado, tentativas, proxima_tentativa_em, ultimo_http, ultimo_erro_codigo, entregue_em, created_at, updated_at, deleted_at, external_id) ON TABLE plataforma.api_webhook_entrega TO macuxierp_leitura;
GRANT UPDATE (payload, estado, tentativas, proxima_tentativa_em, ultimo_http, ultimo_erro_codigo, entregue_em) ON TABLE plataforma.api_webhook_entrega TO macuxierp_worker;
GRANT INSERT (id, tenant_id, usuario_id, acao, entidade, entidade_id, antes, depois, request_id, ocorrido_em, created_at, updated_at, deleted_at, external_id) ON TABLE plataforma.auditoria TO macuxierp_app;
GRANT INSERT (id, tenant_id, usuario_id, acao, entidade, entidade_id, antes, depois, request_id, ocorrido_em, created_at, updated_at, deleted_at, external_id) ON TABLE plataforma.auditoria TO macuxierp_worker;
GRANT UPDATE (publicado_em, tentativas, proximo_em, erro) ON TABLE plataforma.evento TO macuxierp_worker;
GRANT SELECT (id, tenant_id, chave, rota, hash_corpo, status, expira_em, created_at, updated_at, deleted_at, external_id) ON TABLE plataforma.idempotencia TO macuxierp_leitura;
GRANT INSERT (id, tenant_id, email, nome, senha_hash, perfil, filial_ids, ativo, falhas_login, bloqueado_ate, ultimo_acesso_em, created_at, updated_at, deleted_at, external_id, deve_trocar_senha, senha_temporaria_hash, senha_temporaria_expira_em, acessa_sistema, telefone, superior_id, perfil_acesso_id, data_nascimento, email_recuperacao) ON TABLE plataforma.usuario TO macuxierp_app;
GRANT UPDATE (email, nome, senha_hash, perfil, filial_ids, ativo, falhas_login, bloqueado_ate, ultimo_acesso_em, updated_at, deleted_at, external_id, deve_trocar_senha, senha_temporaria_hash, senha_temporaria_expira_em, acessa_sistema, telefone, superior_id, perfil_acesso_id, foto_data_url, data_nascimento, email_recuperacao, recuperacao_falhas, recuperacao_bloqueado_ate) ON TABLE plataforma.usuario TO macuxierp_app;
GRANT SELECT (id, tenant_id, email, nome, perfil, filial_ids, ativo, falhas_login, bloqueado_ate, ultimo_acesso_em, created_at, updated_at, deleted_at, external_id, deve_trocar_senha, acessa_sistema, superior_id, perfil_acesso_id) ON TABLE plataforma.usuario TO macuxierp_leitura;
GRANT SELECT (id, tenant_id, email, nome, perfil, filial_ids, ativo, falhas_login, bloqueado_ate, ultimo_acesso_em, created_at, updated_at, deleted_at, external_id, deve_trocar_senha, acessa_sistema, telefone, superior_id, perfil_acesso_id) ON TABLE plataforma.usuario TO macuxierp_worker;

-- ---------------------------------------------------------------------------
-- 6. GRANT EXECUTE em funções (SECURITY DEFINER, portal, API e helpers de RLS/triggers)
-- ---------------------------------------------------------------------------
GRANT EXECUTE ON FUNCTION cadastros.catalogo_no_conferir_nivel() TO macuxierp_app, macuxierp_config, macuxierp_leitura, macuxierp_worker;
GRANT EXECUTE ON FUNCTION cadastros.cliente_endereco_sincronizar_ibge() TO macuxierp_app, macuxierp_config, macuxierp_leitura, macuxierp_worker;
GRANT EXECUTE ON FUNCTION cadastros.entrada_autenticar(text) TO macuxierp_app;
GRANT EXECUTE ON FUNCTION cadastros.portal_carga_concluir(uuid,uuid,text,integer,integer,integer,text,integer) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION cadastros.portal_carga_iniciar(uuid,text,text,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION cadastros.portal_carga_situacao(uuid) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION cadastros.portal_entrada_credencial_copiar(uuid,text,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION cadastros.portal_entrada_credencial_definir(uuid,text,bytea,text,bytea,integer,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION cadastros.portal_entrada_credencial_definir(uuid,text,bytea,text,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION cadastros.portal_entrada_credencial_renomear(uuid,text,text,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION cadastros.portal_entrada_credencial_revogar(uuid,text,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION cadastros.portal_entrada_entidades(uuid,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION cadastros.portal_entrada_ler(uuid) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION cadastros.portal_entrada_log(uuid,text,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION cadastros.portal_entrada_lote_erros(uuid,uuid) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION cadastros.portal_zeragem_fatos(uuid,text[]) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION cadastros.portal_zerar(uuid,jsonb,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION cadastros.tabela_preco_item_preencher_unidade() TO macuxierp_app, macuxierp_config, macuxierp_leitura, macuxierp_worker;
GRANT EXECUTE ON FUNCTION cadastros.vendedor_usuario_padrao() TO macuxierp_app, macuxierp_config, macuxierp_leitura, macuxierp_worker;
GRANT EXECUTE ON FUNCTION core.portal_usos_filiais(uuid,uuid[]) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION faturamento.ambiente_conferido(uuid,uuid,text) TO macuxierp_app, macuxierp_config, macuxierp_leitura, macuxierp_worker;
GRANT EXECUTE ON FUNCTION faturamento.ambiente_da_filial(uuid,uuid) TO macuxierp_app, macuxierp_config, macuxierp_leitura, macuxierp_worker;
GRANT EXECUTE ON FUNCTION faturamento.buracos_numeracao(uuid,text,smallint) TO macuxierp_app, macuxierp_config, macuxierp_leitura, macuxierp_worker;
GRANT EXECUTE ON FUNCTION faturamento.coluna_alterada(jsonb,jsonb,text[]) TO macuxierp_app, macuxierp_config, macuxierp_leitura, macuxierp_worker;
GRANT EXECUTE ON FUNCTION faturamento.conferir_dh_lote_fuso(boolean,timestamp with time zone,bigint,smallint,timestamp with time zone,bigint,smallint) TO macuxierp_app, macuxierp_config, macuxierp_leitura, macuxierp_worker;
GRANT EXECUTE ON FUNCTION faturamento.conferir_reservado(faturamento.nota) TO macuxierp_app, macuxierp_config, macuxierp_leitura, macuxierp_worker;
GRANT EXECUTE ON FUNCTION faturamento.conferir_sem_buraco() TO macuxierp_app, macuxierp_config, macuxierp_leitura, macuxierp_worker;
GRANT EXECUTE ON FUNCTION faturamento.configuracao_filial_antes() TO macuxierp_app, macuxierp_config, macuxierp_leitura, macuxierp_worker;
GRANT EXECUTE ON FUNCTION faturamento.configuracao_filial_historico_antes() TO macuxierp_app, macuxierp_config, macuxierp_leitura, macuxierp_worker;
GRANT EXECUTE ON FUNCTION faturamento.contingencia_antes() TO macuxierp_app, macuxierp_config, macuxierp_leitura, macuxierp_worker;
GRANT EXECUTE ON FUNCTION faturamento.inutilizacao_antes() TO macuxierp_app, macuxierp_config, macuxierp_leitura, macuxierp_worker;
GRANT EXECUTE ON FUNCTION faturamento.inutilizacao_depois() TO macuxierp_app, macuxierp_config, macuxierp_leitura, macuxierp_worker;
GRANT EXECUTE ON FUNCTION faturamento.nota_antes_alterar() TO macuxierp_app, macuxierp_config, macuxierp_leitura, macuxierp_worker;
GRANT EXECUTE ON FUNCTION faturamento.nota_antes_inserir() TO macuxierp_app, macuxierp_config, macuxierp_leitura, macuxierp_worker;
GRANT EXECUTE ON FUNCTION faturamento.nota_evento_antes() TO macuxierp_app, macuxierp_config, macuxierp_leitura, macuxierp_worker;
GRANT EXECUTE ON FUNCTION faturamento.nota_evento_depois() TO macuxierp_app, macuxierp_config, macuxierp_leitura, macuxierp_worker;
GRANT EXECUTE ON FUNCTION faturamento.nota_item_editavel() TO macuxierp_app, macuxierp_config, macuxierp_leitura, macuxierp_worker;
GRANT EXECUTE ON FUNCTION faturamento.nota_xml_antes_inserir() TO macuxierp_app, macuxierp_config, macuxierp_leitura, macuxierp_worker;
GRANT EXECUTE ON FUNCTION faturamento.nota_xml_depois_inserir() TO macuxierp_app, macuxierp_config, macuxierp_leitura, macuxierp_worker;
GRANT EXECUTE ON FUNCTION faturamento.nota_xml_imutavel() TO macuxierp_app, macuxierp_config, macuxierp_leitura, macuxierp_worker;
GRANT EXECUTE ON FUNCTION faturamento.numero_inutilizado(uuid,uuid,text,smallint,smallint,integer,boolean) TO macuxierp_app, macuxierp_config, macuxierp_leitura, macuxierp_worker;
GRANT EXECUTE ON FUNCTION faturamento.portal_descartar_a_faturar(uuid,uuid[]) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION faturamento.portal_pedidos_com_uso(uuid,uuid[]) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION faturamento.portal_usos_cadastros(uuid,jsonb) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION faturamento.proibir_exclusao() TO macuxierp_app, macuxierp_config, macuxierp_leitura, macuxierp_worker;
GRANT EXECUTE ON FUNCTION faturamento.reservar_numero(uuid,text,smallint,integer) TO macuxierp_app, macuxierp_worker;
GRANT EXECUTE ON FUNCTION faturamento.serie_numeracao_antes() TO macuxierp_app, macuxierp_config, macuxierp_leitura, macuxierp_worker;
GRANT EXECUTE ON FUNCTION faturamento.sou_dono(oid) TO macuxierp_app, macuxierp_config, macuxierp_leitura, macuxierp_worker;
GRANT EXECUTE ON FUNCTION faturamento.titulo_antes() TO macuxierp_app, macuxierp_config, macuxierp_leitura, macuxierp_worker;
GRANT EXECUTE ON FUNCTION faturamento.titulo_baixa_antes() TO macuxierp_app, macuxierp_config, macuxierp_leitura, macuxierp_worker;
GRANT EXECUTE ON FUNCTION faturamento.titulo_baixa_depois() TO macuxierp_app, macuxierp_config, macuxierp_leitura, macuxierp_worker;
GRANT EXECUTE ON FUNCTION integracao_fdv.credencial_chave_so_anula() TO macuxierp_app, macuxierp_config, macuxierp_leitura, macuxierp_worker;
GRANT EXECUTE ON FUNCTION integracao_fdv.expurgar_pre_cadastro(timestamp with time zone) TO macuxierp_worker;
GRANT EXECUTE ON FUNCTION integracao_fdv.portal_cadastros(uuid) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION integracao_fdv.portal_carga_completa(uuid,text,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION integracao_fdv.portal_configurar(uuid,text[],integer,text,jsonb,text[]) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION integracao_fdv.portal_configurar_credencial(uuid,uuid,text[],integer,text,jsonb,text[]) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION integracao_fdv.portal_credencial_copiar(uuid,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION integracao_fdv.portal_credencial_copiar_id(uuid,uuid,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION integracao_fdv.portal_credencial_definir(uuid,uuid,text,text,bytea,text,integer,boolean,jsonb,text,text[],integer) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION integracao_fdv.portal_credencial_renomear(uuid,uuid,text,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION integracao_fdv.portal_credencial_revogar(uuid,uuid,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION integracao_fdv.portal_estado_entidades(uuid,text[]) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION integracao_fdv.portal_ler(uuid) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION integracao_fdv.portal_liberar_reenvio_pedidos(uuid,uuid[]) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION integracao_fdv.portal_ligacoes(uuid) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION integracao_fdv.portal_log(uuid,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION integracao_fdv.portal_lote_erros(uuid,uuid) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION integracao_fdv.portal_monitor(uuid) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION integracao_fdv.portal_reprocessar(uuid,text,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION integracao_fdv.portal_retomar(uuid,text,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION integracao_fdv.portal_testar(uuid,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION integracao_fdv.portal_zerar_espelho(uuid,text[],text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION mail.autenticar_por_email(text) TO macuxierp_mail;
GRANT EXECUTE ON FUNCTION mail.confirmar_segundo_fator_sessao(uuid,bigint) TO macuxierp_mail;
GRANT EXECUTE ON FUNCTION mail.consultar_recuperacao(text) TO macuxierp_mail;
GRANT EXECUTE ON FUNCTION mail.consumir_senha_temporaria(uuid) TO macuxierp_mail;
GRANT EXECUTE ON FUNCTION mail.conta_atual() TO macuxierp_mail;
GRANT EXECUTE ON FUNCTION mail.criar_sessao(uuid,text,boolean,timestamp with time zone) TO macuxierp_mail;
GRANT EXECUTE ON FUNCTION mail.entregar_mensagem_inbound(uuid,uuid,text,text,text,text[],text,text,jsonb,jsonb,text,text,text,boolean,timestamp with time zone,jsonb) TO macuxierp_mail;
GRANT EXECUTE ON FUNCTION mail.gravar_senha_temporaria(text,text,timestamp with time zone) TO macuxierp_mail;
GRANT EXECUTE ON FUNCTION mail.ler_config_ativa_motor() TO macuxierp_mail;
GRANT EXECUTE ON FUNCTION mail.limpar_senha_temporaria_ao_trocar() TO macuxierp_mail;
GRANT EXECUTE ON FUNCTION mail.obter_hashes_para_troca(uuid) TO macuxierp_mail;
GRANT EXECUTE ON FUNCTION mail.pode_acessar_caixa(uuid,uuid) TO macuxierp_mail;
GRANT EXECUTE ON FUNCTION mail.pode_enviar_caixa(uuid,uuid) TO macuxierp_mail;
GRANT EXECUTE ON FUNCTION mail.proteger_conta_permanente() TO macuxierp_mail;
GRANT EXECUTE ON FUNCTION mail.registrar_evento_entrega(text,text,text,text,text,text,text,text,jsonb,timestamp with time zone) TO macuxierp_mail;
GRANT EXECUTE ON FUNCTION mail.registrar_tentativa_login(uuid,boolean) TO macuxierp_mail;
GRANT EXECUTE ON FUNCTION mail.resolver_destinatarios(text[]) TO macuxierp_mail;
GRANT EXECUTE ON FUNCTION mail.sessao_por_token(text) TO macuxierp_mail;
GRANT EXECUTE ON FUNCTION mail.trocar_senha(uuid,text) TO macuxierp_mail;
GRANT EXECUTE ON FUNCTION mail.validar_e_gravar_senha_temporaria(text,text,date,text,timestamp with time zone) TO macuxierp_mail;
GRANT EXECUTE ON FUNCTION pedido.portal_usos_cadastros(uuid,jsonb) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION pedido.portal_zeragem_fatos(uuid) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION pedido.portal_zerar(uuid,jsonb,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION pedido.recuo_coerente(pedido.pedido) TO macuxierp_app, macuxierp_config, macuxierp_leitura, macuxierp_worker;
GRANT EXECUTE ON FUNCTION pedido.transicoes_possiveis(text) TO macuxierp_app, macuxierp_config, macuxierp_leitura, macuxierp_worker;
GRANT EXECUTE ON FUNCTION pedido.validar_status() TO macuxierp_app, macuxierp_config, macuxierp_leitura, macuxierp_worker;
GRANT EXECUTE ON FUNCTION plataforma.adicional_qtd(jsonb,text) TO macuxierp_app, macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.api_autenticar(text) TO macuxierp_app;
GRANT EXECUTE ON FUNCTION plataforma.api_escopos_validos(text[]) TO macuxierp_app, macuxierp_config, macuxierp_worker;
GRANT EXECUTE ON FUNCTION plataforma.api_eventos_validos(text[]) TO macuxierp_app, macuxierp_config, macuxierp_worker;
GRANT EXECUTE ON FUNCTION plataforma.bd_auditar(text,jsonb,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.bd_monitoramento() TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.bd_snapshot_superadmin() TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.cnae_descricoes(text[]) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.config_api_credencial_copiar(uuid,uuid,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.config_api_credencial_criar(uuid,text,text,bytea,text,bytea,integer,text[],text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.config_api_credencial_editar(uuid,uuid,text,text[],text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.config_api_credencial_listar(uuid) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.config_api_credencial_revogar(uuid,uuid,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.config_api_credencial_rotacionar(uuid,uuid,bytea,text,bytea,integer,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.config_api_lote_confirmar_inativacao(uuid,uuid,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.config_api_webhook_dlq_listar(uuid,uuid,integer) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.config_api_webhook_dlq_reprocessar(uuid,uuid,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.config_api_webhook_listar(uuid,uuid) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.config_api_webhook_rotacionar_segredo(uuid,uuid,bytea,integer,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.config_api_webhook_salvar(uuid,uuid,uuid,text,text[],boolean,bytea,integer,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.conta_erp_atualizar_acesso(text,boolean,text,text[],text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.conta_obter_hash_por_email(text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.conta_por_email(text) TO macuxierp_app;
GRANT EXECUTE ON FUNCTION plataforma.contas_unificadas_listar() TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.empresa_contato_revelar(uuid,text,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.empresa_criar(text,text,text,text,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.empresa_definir_subdominio(uuid,text,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.empresa_filiais_listar(uuid) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.empresa_gravar_receita(uuid,jsonb,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.empresa_inicializar_cadastro(uuid,jsonb,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.empresa_ler(uuid) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.empresa_excluir(uuid,text,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.empresa_excluir_previa(uuid) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.empresa_modulos(uuid,jsonb,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.empresa_primeiro_admin_criar(uuid,text,text,text,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.empresa_primeiro_admin_criar_completo(uuid,text,text,text,boolean,uuid[],text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.empresa_primeiro_admin_email(uuid,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.empresa_primeiro_admin_senha(uuid,text,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.empresa_salvar_ficha(uuid,jsonb,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.empresa_situacao(uuid,text,text,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.empresa_trocar_cnpj(uuid,text,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.empresa_usuario_criar(uuid,text,text,text,text,uuid[],text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.empresa_usuario_criar_completo(uuid,text,text,text,text,uuid[],text,date,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.empresa_usuario_editar(uuid,uuid,jsonb,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.empresa_usuario_editar(uuid,uuid,jsonb,text,text,text,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.empresa_usuario_email(uuid,uuid) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.empresa_usuario_excluir(uuid,uuid,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.empresa_usuario_inativar(uuid,uuid,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.empresa_usuario_reativar(uuid,uuid,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.empresa_usuario_redefinir_senha(uuid,uuid,text,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.empresa_usuarios_listar(uuid) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.empresas_listar(text,uuid,integer) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.equipe_auditoria(integer) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.equipe_criar(text,text,text,text,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.equipe_criar_completo(text,text,text,text,text,date,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.equipe_editar(uuid,text,text,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.equipe_editar(uuid,text,text,text,text,text,text,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.equipe_editar_recuperacao(uuid,date,boolean,text,boolean,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.equipe_enviar_senha_temporaria(uuid,text,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.equipe_listar() TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.equipe_listar_completo() TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.equipe_situacao(uuid,boolean,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.filiais_do_tenant(uuid[]) TO macuxierp_app;
GRANT EXECUTE ON FUNCTION plataforma.garantir_vendedor_sem_acesso(uuid,text,uuid,text,boolean) TO macuxierp_app, macuxierp_worker;
GRANT EXECUTE ON FUNCTION plataforma.gravar_fuso(text) TO macuxierp_app;
GRANT EXECUTE ON FUNCTION plataforma.hierarquia_do_usuario(uuid) TO macuxierp_app, macuxierp_worker;
GRANT EXECUTE ON FUNCTION plataforma.ia_provedor_definir_ativo(text,boolean,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.ia_provedor_limpar_cifra() TO macuxierp_app, macuxierp_config, macuxierp_leitura, macuxierp_worker;
GRANT EXECUTE ON FUNCTION plataforma.ia_provedor_obter_segredo(text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.ia_provedor_registrar_teste(text,boolean,text,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.ia_provedor_revogar(text,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.ia_provedor_salvar(text,text,bytea,text,boolean,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.ia_provedores_listar() TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.idem_plataforma_concluir(text,text,integer,jsonb) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.idem_plataforma_reservar(text,text,plataforma.sha256_hex) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.identidade_consultar_por_email(text) TO macuxierp_app, macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.identidade_liberar_acesso(uuid,text,text,text,text,uuid[],text) TO macuxierp_app, macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.identidade_listar_contas_hub() TO macuxierp_app, macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.identidade_sincronizar_local(text,text,boolean,text) TO macuxierp_app, macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.identidade_tenant_por_subdominio(text) TO macuxierp_app, macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.licencas_do_tenant() TO macuxierp_app, macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.mail_assinatura_padrao_salvar(text,text,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.mail_caixa_atualizar(uuid,text,text,text,text,boolean,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.mail_caixa_criar(text,text,text,text,text,jsonb,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.mail_caixa_definir_membros(uuid,jsonb,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.mail_config_ler_cifrada() TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.mail_config_registrar_teste(boolean,boolean,boolean,text,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.mail_config_revogar(text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.mail_config_salvar(text,bytea,text,bytea,text,text,integer,integer,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.mail_conta_ativar_com_hash(text,text,text,uuid,text,text,text,text,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.mail_conta_atualizar(uuid,text,text,text,boolean,text,text,boolean) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.mail_conta_criar(text,text,text,text,text,text,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.mail_conta_redefinir_senha(uuid,text,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.mail_dns_config_ler_cifrada() TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.mail_dns_config_salvar(bytea,text,text,boolean,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.mail_entregas_listar(text,text,integer) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.mail_painel() TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.mail_subdominio_listar() TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.mail_subdominio_salvar(uuid,text,text,text,text,text,jsonb,text,text,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.municipio_nomes(text[]) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.normalizar_slug_subdominio(text) TO macuxierp_app, macuxierp_config, macuxierp_leitura, macuxierp_worker;
GRANT EXECUTE ON FUNCTION plataforma.notificacao_publicar(uuid,text,text,text,text,uuid,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.notificacao_retirar(uuid,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.notificacoes_listar(text,integer) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.perfis_editar(text,jsonb,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.perfis_ler() TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.portal_tirar_filiais_dos_usuarios(uuid,uuid[]) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.programa_criar(text,text,text,text,text,integer,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.programa_editar(uuid,text,text,text,text,text,integer,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.programa_excluir(uuid,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.programas_listar() TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.proibir_alteracao() TO macuxierp_app, macuxierp_config, macuxierp_leitura, macuxierp_worker;
GRANT EXECUTE ON FUNCTION plataforma.proteger_arquivo_imutavel() TO macuxierp_app, macuxierp_config, macuxierp_leitura, macuxierp_worker;
GRANT EXECUTE ON FUNCTION plataforma.proteger_superadmin_permanente() TO macuxierp_app, macuxierp_config, macuxierp_leitura, macuxierp_worker;
GRANT EXECUTE ON FUNCTION plataforma.sa_gravar_assinatura(uuid,uuid,text,jsonb,boolean,uuid) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.sa_ler_assinatura(uuid) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.sa_listar_planos() TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.sa_marcar_isencao_licenca(uuid,uuid,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.sa_trocar_plano(uuid,uuid,text,jsonb,integer,uuid) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.sessao_familia_estado(uuid,uuid,interval,interval) TO macuxierp_app;
GRANT EXECUTE ON FUNCTION plataforma.sessao_tempos() TO macuxierp_app;
GRANT EXECUTE ON FUNCTION plataforma.sessao_tocar(uuid,boolean,interval,interval) TO macuxierp_app;
GRANT EXECUTE ON FUNCTION plataforma.sincronizar_mail_da_identidade() TO macuxierp_app, macuxierp_config, macuxierp_leitura, macuxierp_worker;
GRANT EXECUTE ON FUNCTION plataforma.subordinados(uuid) TO macuxierp_app, macuxierp_worker;
GRANT EXECUTE ON FUNCTION plataforma.superadmin_abrir_sessao(uuid,plataforma.sha256_hex,timestamp with time zone) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.superadmin_abrir_sessao_pelo_bko(plataforma.sha256_hex,plataforma.sha256_hex,timestamp with time zone) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.superadmin_acesso_pelo_bko(uuid,uuid) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.superadmin_cancelar_temporaria(uuid) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.superadmin_confirmar_senha_recusada(text,text,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.superadmin_consumir_temporaria(uuid) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.superadmin_contexto_empresas() TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.superadmin_email_da_sessao() TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.superadmin_emitir_temporaria(uuid,text,timestamp with time zone) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.superadmin_empresa_ativa_definir(uuid) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.superadmin_foto_perfil_gravar(text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.superadmin_foto_perfil_ler() TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.suporte_garantir_caixa_interna() TO macuxierp_app, macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.suporte_registrar_chamado(jsonb) TO macuxierp_app, macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.superadmin_para_login(text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.superadmin_recuperacao_consultar(text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.superadmin_recuperacao_limpar_falhas(uuid) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.superadmin_recuperacao_registrar_falha(uuid) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.superadmin_recuperacao_salvar_email(uuid,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.superadmin_recuperacao_usar(integer) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.superadmin_registrar_falha(uuid,integer,timestamp with time zone) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.superadmin_sair(uuid) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.superadmin_senha_atual() TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.superadmin_sessao_por_token(plataforma.sha256_hex) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.superadmin_sessao_situacao(plataforma.sha256_hex) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.superadmin_totp_ativar(bigint,text[]) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.superadmin_totp_cadastrar(bytea) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.superadmin_totp_confirmar(bigint) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.superadmin_totp_para_conferir() TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.superadmin_totp_registrar_falha() TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.superadmin_trocar_senha(text,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.tenant_alterar_assinatura(uuid,text,jsonb,integer,uuid) TO macuxierp_app;
GRANT EXECUTE ON FUNCTION plataforma.tenant_atual() TO macuxierp_app, macuxierp_config, macuxierp_leitura, macuxierp_worker;
GRANT EXECUTE ON FUNCTION plataforma.tenant_por_slug(text) TO macuxierp_app;
GRANT EXECUTE ON FUNCTION plataforma.tenant_referencia() TO macuxierp_app, macuxierp_config, macuxierp_leitura, macuxierp_worker;
GRANT EXECUTE ON FUNCTION plataforma.tenant_subdominio(uuid) TO macuxierp_app, macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.tenants_ativos() TO macuxierp_worker;
GRANT EXECUTE ON FUNCTION plataforma.tenants_todos() TO macuxierp_worker;
GRANT EXECUTE ON FUNCTION plataforma.tocar_updated_at() TO macuxierp_app, macuxierp_config, macuxierp_leitura, macuxierp_worker;
GRANT EXECUTE ON FUNCTION plataforma.usuario_enviar_senha_temporaria(uuid,uuid,text,text) TO macuxierp_config;
GRANT EXECUTE ON FUNCTION plataforma.usuario_sem_acesso_revoga() TO macuxierp_app, macuxierp_config, macuxierp_leitura, macuxierp_worker;
GRANT EXECUTE ON FUNCTION plataforma.usuario_sem_ciclo() TO macuxierp_app, macuxierp_config, macuxierp_leitura, macuxierp_worker;
GRANT EXECUTE ON FUNCTION plataforma.worker_webhook_segredos(uuid,uuid) TO macuxierp_worker;
GRANT EXECUTE ON FUNCTION sefaz_simulador.faixa_sobreposta(uuid,text,text,integer,text,integer,integer) TO macuxierp_worker;
