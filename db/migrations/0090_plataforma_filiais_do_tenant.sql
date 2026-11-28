-- 0090 — plataforma.filiais_do_tenant: quais dos ids pedidos são filiais vivas do tenant da sessão (v0.3.32).
-- Aditiva e reexecutável (só CREATE OR REPLACE de função nova; sem tabela, coluna nem índice). A versão anterior da API
-- roda sobre ela: ninguém a chama antes da API nova.
-- O porquê: docs/banco/README.md, seção "Filiais do tenant da sessão (0090)".

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------
-- filiais_do_tenant: devolve, dos ids de p_ids, só os que existem em cadastros.filial no tenant da sessão
-- (plataforma.tenant_atual(), o app.tenant_id que a API fixa por transação) e não estão excluídos. O tenant vem SEMPRE
-- da sessão, nunca de parâmetro, para a função não servir de sonda entre tenants: o id de filial de outro tenant some
-- do resultado igual a um id que não existe. Sem tenant na sessão, '{}' (falha fechada). Ordem por id, sem repetição.
-- SECURITY DEFINER com search_path fixo, para quem a chama não precisar de SELECT em cadastros.filial; a leitura vai
-- pela PK (id = ANY) e confere tenant_id e deleted_at na mesma linha.
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION plataforma.filiais_do_tenant(p_ids uuid[]) RETURNS uuid[]
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT coalesce(array_agg(f.id ORDER BY f.id), '{}'::uuid[])
  FROM cadastros.filial f
  WHERE f.id = ANY (p_ids)
    AND f.tenant_id = plataforma.tenant_atual()
    AND f.deleted_at IS NULL
$$;
COMMENT ON FUNCTION plataforma.filiais_do_tenant(uuid[]) IS
  'Plataforma (0090, v0.3.32): dos ids pedidos, só as filiais não excluídas do tenant da sessão (app.tenant_id, plataforma.tenant_atual), por id e sem repetição; sem tenant na sessão, {}. O tenant nunca vem de parâmetro (não serve de sonda entre tenants). Só macuxierp_app.';

REVOKE ALL ON FUNCTION plataforma.filiais_do_tenant(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION plataforma.filiais_do_tenant(uuid[]) TO macuxierp_app;
