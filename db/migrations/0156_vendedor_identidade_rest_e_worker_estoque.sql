-- 0156: view de identidade REST de vendedores (para /v1/notas-fiscais expor vendedor_external_id via RLS, 2B-06)
-- e permissão de UPDATE(external_id) em cadastros.estoque_saldo para macuxierp_worker (1D-05 via carga CSV/lote).

CREATE OR REPLACE VIEW cadastros.vendedor_identidade_rest
WITH (security_invoker = true) AS
SELECT id, tenant_id, external_id
FROM cadastros.vendedor;

REVOKE ALL ON cadastros.vendedor_identidade_rest FROM PUBLIC;
GRANT SELECT ON cadastros.vendedor_identidade_rest TO macuxierp_app;
GRANT SELECT ON cadastros.vendedor_identidade_rest TO macuxierp_leitura;

GRANT UPDATE (external_id) ON cadastros.estoque_saldo TO macuxierp_worker;
