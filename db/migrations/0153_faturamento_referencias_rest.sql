-- 0153 — Identidades públicas para o retorno de notas fiscais pela API REST (RN-INF-19/20 e RN-PED-01).
-- Cada visão consulta só seu próprio schema. A RLS e as permissões da aplicação valem para a tabela de origem.
-- Referências de cadastros inativados continuam válidas nas notas históricas.

SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE VIEW cadastros.cliente_identidade_rest WITH (security_invoker = true) AS
  SELECT id, tenant_id, external_id FROM cadastros.cliente;

CREATE OR REPLACE VIEW cadastros.produto_identidade_rest WITH (security_invoker = true) AS
  SELECT id, tenant_id, external_id FROM cadastros.produto;

CREATE OR REPLACE VIEW pedido.pedido_identidade_rest WITH (security_invoker = true) AS
  SELECT id, tenant_id, external_id,
         CASE WHEN origem = 'fdv' THEN external_id::uuid END AS pedido_uuid
    FROM pedido.pedido;

REVOKE ALL ON cadastros.cliente_identidade_rest, cadastros.produto_identidade_rest, pedido.pedido_identidade_rest FROM PUBLIC;
GRANT SELECT ON cadastros.cliente_identidade_rest, cadastros.produto_identidade_rest, pedido.pedido_identidade_rest TO macuxierp_app;

COMMENT ON VIEW cadastros.cliente_identidade_rest IS 'Referência do cliente para retorno de documentos (RN-INF-20). O UUID interno e o external_id são distintos. RLS da tabela de origem.';
COMMENT ON VIEW cadastros.produto_identidade_rest IS 'Referência do produto para retorno de documentos (RN-INF-20). O UUID interno e o external_id são distintos. RLS da tabela de origem.';
COMMENT ON VIEW pedido.pedido_identidade_rest IS 'Referência do pedido para retorno de documentos (RN-PED-01). pedido_uuid existe só nos pedidos do FDV. RLS da tabela de origem.';
