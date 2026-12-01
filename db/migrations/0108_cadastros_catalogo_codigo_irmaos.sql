-- 0108 — Código do nó do catálogo único só entre irmãos (T-0162, TST-0015; decisão do gerente de 30/11/2026). A carga do
-- catálogo (T-0146) traz o mesmo código em pais diferentes (LEVE, PESADA e MOTO debaixo de PEÇAS > FREIO e de
-- PEÇAS > MOTOR; ACESSORIOS dentro de ACESSORIOS), que o único (tenant_id, codigo) da 0096 recusava.
-- Troca o índice único catalogo_no_codigo_uq (tenant_id, codigo) pelo catalogo_no_pai_codigo_uq
-- (tenant_id, pai_id, codigo) NULLS NOT DISTINCT, com o mesmo filtro deleted_at IS NULL: duas raízes (pai_id NULL) com
-- o mesmo código continuam recusadas. Aditiva no sentido do projeto: a regra nova é mais folgada que a antiga, então todo
-- dado gravado já cumpre o índice novo e a versão anterior da API roda sobre ela. Reexecutável (IF NOT EXISTS e
-- IF EXISTS). O índice novo começa por (tenant_id, pai_id) e também serve a busca da carga por (pai, código).
-- O porquê, o rollback e os testes: docs/banco/README.md, seção "Código do catálogo único entre irmãos (0108)".

-- motivo em docs/banco/README.md (T-0043)
SET LOCAL lock_timeout = '5s';

CREATE UNIQUE INDEX IF NOT EXISTS catalogo_no_pai_codigo_uq ON cadastros.catalogo_no (tenant_id, pai_id, codigo)
  NULLS NOT DISTINCT WHERE deleted_at IS NULL;

DROP INDEX IF EXISTS cadastros.catalogo_no_codigo_uq;

COMMENT ON INDEX cadastros.catalogo_no_pai_codigo_uq IS
  'Código do nó único entre irmãos (mesmo tenant e mesmo pai; raízes com pai_id NULL contam como irmãs) entre os não excluídos; troca o catalogo_no_codigo_uq da 0096. T-0162';
COMMENT ON COLUMN cadastros.catalogo_no.codigo IS
  '1 a 60; único entre irmãos (tenant_id, pai_id, codigo) entre os não excluídos, índice catalogo_no_pai_codigo_uq (0108)';
