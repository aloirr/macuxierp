-- 0157 — Catálogo do produto (0096). A unicidade por ordem mantém o teto de referências
-- ativas. Os limites de oferece junto e do retrato da aplicação no pedido não mudam.
-- Reversão do código mantém esta migração. Para voltar aos limites da 0096, uma nova
-- migração deverá validar ambos os CHECKs na mesma transação, inclusive nas linhas
-- excluídas, e falhar se houver ordem > 3 ou aplicação > 2.000. Nunca cortar ou renumerar.

SET LOCAL lock_timeout = '5s';

ALTER TABLE cadastros.produto
  DROP CONSTRAINT produto_aplicacao_ck,
  ADD CONSTRAINT produto_aplicacao_ck CHECK (length(aplicacao) BETWEEN 1 AND 20000);

ALTER TABLE cadastros.produto_referencia
  DROP CONSTRAINT produto_referencia_ordem_ck,
  ADD CONSTRAINT produto_referencia_ordem_ck CHECK (ordem BETWEEN 1 AND 32);

COMMENT ON COLUMN cadastros.produto.aplicacao IS 'Aplicação do produto com até 20.000 caracteres.';
COMMENT ON TABLE cadastros.produto_referencia IS 'Até 32 referências cruzadas ativas por produto, publicadas ao Hub do Macuxi FDV.';

-- O FDV antigo descartava referências sem marca. Na API REST elas integram o
-- produto, cujo updated_at controla o delta. Reenvia só os produtos vivos afetados.
UPDATE cadastros.produto p
   SET updated_at = now()
 WHERE p.deleted_at IS NULL
   AND NOT EXISTS (SELECT 1 FROM controle.migracao WHERE nome = '0157_catalogo_limites_simulador_v1025.sql')
   AND EXISTS (
     SELECT 1 FROM cadastros.produto_referencia r
      WHERE r.tenant_id = p.tenant_id AND r.produto_id = p.id AND r.deleted_at IS NULL
        AND r.marca_nome IS NULL AND r.marca_external_id IS NULL
   );

-- Atualiza apenas a versão de reserva do download oficial. Preserva a descrição,
-- os links personalizados, as versões mais novas e os registros excluídos.
UPDATE plataforma.programa_repositorio
   SET versao = 'v1.0.25', updated_at = now()
 WHERE slug = 'simulador-thathyany'
   AND deleted_at IS NULL
   AND url_download = 'https://github.com/aloirr/macuxifdv-simulador/releases/latest/download/MacuxiSimulador.zip'
   AND versao ~ '^v1\.0\.([0-9]|1[0-9]|2[0-4])$';
