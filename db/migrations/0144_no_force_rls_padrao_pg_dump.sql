-- 0144 — Alinha as 4 tabelas com FORCE ROW LEVEL SECURITY (0133 e 0137) ao padrão oficial do banco
-- (`0001_base.sql`, `controle.preparar_tabela`: ENABLE ROW LEVEL SECURITY sem FORCE ROW LEVEL SECURITY).
--
-- Contexto (ADR 0028 — migração de banco em DBaaS com admin NOSUPERUSER / NOBYPASSRLS):
-- - O isolamento dos papéis da aplicação (`macuxierp_app`, `macuxierp_worker`, `macuxierp_leitura`,
--   `macuxierp_config`, `macuxierp_mail`) permanece 100% garantido por `ENABLE ROW LEVEL SECURITY`
--   e pelas políticas `isolamento_tenant` (nenhum deles é dono das tabelas nem possui SUPERUSER/BYPASSRLS).
-- - Com `FORCE ROW LEVEL SECURITY` sem política para o dono, o `pg_dump` (que executa `SET row_security = off`)
--   rodando com o admin dono das tabelas em DBaaS (`NOSUPERUSER NOBYPASSRLS`) falha com:
--   `ERROR: query would be affected by row-level security policy`.
-- - Remover o FORCE devolve ao dono (`MACUXI_PG_ADMIN_USUARIO`) a leitura integral necessária para `pg_dump`,
--   backup lógico e migrações no DBaaS, igual a todas as demais tabelas do banco.
--
-- Aditiva, 100% idempotente e reexecutável (`ALTER TABLE IF EXISTS ... NO FORCE ROW LEVEL SECURITY`).

SET LOCAL lock_timeout = '5s';

-- 0133_fase2_nota_itens_similares_cif_impostos.sql
ALTER TABLE IF EXISTS cadastros.produto_similar NO FORCE ROW LEVEL SECURITY;

-- 0137_mercos_prazo_minimo_fotos_hash_cat_estorno.sql
ALTER TABLE IF EXISTS cadastros.produto_foto NO FORCE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS cadastros.cliente_categoria_liberada NO FORCE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS pedido.pedido_faturamento_nota NO FORCE ROW LEVEL SECURITY;
