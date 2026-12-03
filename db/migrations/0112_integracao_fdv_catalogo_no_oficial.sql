-- 0112 — Contração do catalogo_no da T-0146 (T-0166 fase 1, decisão CT1 do Alexandre: "Árvore do catálogo" com linha
-- própria). Reexecutável: só CREATE OR REPLACE e COMMENT; não muda linha, tabela, domínio, RLS nem grant.
-- Motivo, ordem de publicação e rollback em docs/banco/README.md (0112).
--
-- O que muda:
-- - portal_entidades_f2(): a lista oficial passa a ter os 11 cadastros, na ordem de carga do FDV (40f5752) com o
--   catalogo_no depois do vendedor (o ENTIDADES_ENVIO_FDV_CATALOGO do SDK, que vira o ENTIDADES_ENVIO_FDV na contração).
--   Com isso o portal_ler (portal_estado), o portal_cadastros, o portal_log, a carga completa, o retomar, o
--   reprocessar, o zerar e a ordem do portal_inativar_espelho passam a conhecer o catalogo_no como os outros 10.
-- - portal_conferir_entidades(text[]): sai o caso provisório "|| 'catalogo_no'" da 0096; a lista é só a oficial.
-- - O domínio integracao_fdv.entidade_hub e o cadastros.entrada_entidade já aceitam catalogo_no desde a 0096 (nada a
--   mudar); o padrão vazio de credencial.entidades_habilitadas (0042) e o DEFAULT do portal_credencial_definir ficam:
--   nada liga sozinho.
-- Publicação: só junto com a API cujo SDK tem catalogo_no no ENTIDADES_ENVIO_FDV (a API anterior recusa a linha nova do
-- portal_ler no Zod). Por isso a contração fica nesta migração própria.

SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION integracao_fdv.portal_entidades_f2() RETURNS text[]
  LANGUAGE sql IMMUTABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$ SELECT ARRAY['filial', 'vendedor', 'catalogo_no', 'forma_pagamento', 'prazo_pagamento', 'produto',
                     'produto_unidade', 'preco', 'estoque', 'cliente', 'cliente_endereco']::text[] $$;
COMMENT ON FUNCTION integracao_fdv.portal_entidades_f2() IS
  'Interna (0038; catalogo_no na 0112): os 11 cadastros oficiais na ordem de carga do FDV, com o catalogo_no depois do vendedor (espelho de ENTIDADES_ENVIO_FDV do SDK depois da contração da T-0146; o teste da 0112 trava a lista). T-0056, T-0166.';

CREATE OR REPLACE FUNCTION integracao_fdv.portal_conferir_entidades(p_entidades text[]) RETURNS void
  LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  IF p_entidades IS NULL OR array_position(p_entidades, NULL) IS NOT NULL
     OR NOT (p_entidades <@ integracao_fdv.portal_entidades_f2())
     OR cardinality(p_entidades) <> (SELECT count(DISTINCT e) FROM unnest(p_entidades) e) THEN
    RAISE EXCEPTION 'entidades fora da F2, repetidas ou nulas' USING ERRCODE = 'check_violation';
  END IF;
END $$;
COMMENT ON FUNCTION integracao_fdv.portal_conferir_entidades(text[]) IS
  'Interna (0043; 0096; contração na 0112): entidades só da lista oficial (portal_entidades_f2, com o catalogo_no), sem nulo nem repetição (lista vazia vale); senão check_violation. T-0058, T-0166.';
