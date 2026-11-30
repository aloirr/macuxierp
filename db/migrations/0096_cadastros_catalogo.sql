-- 0096 — Catálogo do produto publicado ao Hub do Macuxi FDV (T-0146; decisão do Alexandre de 30/11/2026: o ERP passa
-- a ser a fonte do catálogo). Nomes e tetos do contrato do Hub do FDV (modules/integracao/contracts/entidades.ts do
-- aloirr/macuxifdv, main 40f5752, conferido pelo gerente). Aditiva e reexecutável: tabelas novas, colunas novas
-- opcionais no produto e catalogo_no no domínio entidade_hub; a versão anterior da API roda sobre ela.
-- O porquê e os testes: docs/banco/README.md, seção "Catálogo do produto (0096)".

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Árvore do catálogo
-- ---------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cadastros.catalogo_no (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES plataforma.tenant (id),
  codigo text NOT NULL CONSTRAINT catalogo_no_codigo_ck CHECK (length(codigo) BETWEEN 1 AND 60),
  nome text NOT NULL CONSTRAINT catalogo_no_nome_ck CHECK (length(nome) BETWEEN 1 AND 120),
  pai_id uuid,
  nivel smallint NOT NULL CONSTRAINT catalogo_no_nivel_ck CHECK (nivel BETWEEN 1 AND 8),
  ordem integer NOT NULL DEFAULT 0,
  ativo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  external_id text CHECK (length(external_id) <= 200),
  CONSTRAINT catalogo_no_pai_ck CHECK (pai_id <> id),
  CONSTRAINT catalogo_no_raiz_ck CHECK ((pai_id IS NULL) = (nivel = 1))
);
SELECT controle.preparar_tabela('cadastros.catalogo_no');

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conrelid = 'cadastros.catalogo_no'::regclass AND conname = 'catalogo_no_pai_fk') THEN
    ALTER TABLE cadastros.catalogo_no ADD CONSTRAINT catalogo_no_pai_fk
      FOREIGN KEY (tenant_id, pai_id) REFERENCES cadastros.catalogo_no (tenant_id, id);
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS catalogo_no_codigo_uq ON cadastros.catalogo_no (tenant_id, codigo)
  WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS catalogo_no_pai_idx ON cadastros.catalogo_no (tenant_id, pai_id);

-- Nível do nó = nível do pai + 1, e nível dos filhos = nível do nó + 1. Roda no fim da transação (adiado) sobre o
-- estado final; SECURITY INVOKER, então só enxerga o próprio tenant (o pai e os filhos são do mesmo tenant pela FK).
CREATE OR REPLACE FUNCTION cadastros.catalogo_no_conferir_nivel() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_nivel smallint;
  v_pai uuid;
  v_nivel_pai smallint;
BEGIN
  SELECT n.nivel, n.pai_id INTO v_nivel, v_pai FROM cadastros.catalogo_no n WHERE n.id = NEW.id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF v_pai IS NOT NULL THEN
    SELECT p.nivel INTO v_nivel_pai FROM cadastros.catalogo_no p WHERE p.tenant_id = NEW.tenant_id AND p.id = v_pai;
    IF v_nivel IS DISTINCT FROM v_nivel_pai + 1 THEN
      RAISE EXCEPTION 'catalogo_no_nivel: o nível do nó deve ser o nível do pai + 1'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'catalogo_no_nivel', TABLE = 'catalogo_no',
              SCHEMA = 'cadastros';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM cadastros.catalogo_no f
             WHERE f.tenant_id = NEW.tenant_id AND f.pai_id = NEW.id AND f.nivel <> v_nivel + 1) THEN
    RAISE EXCEPTION 'catalogo_no_nivel: o nível dos filhos deve ser o nível do nó + 1'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'catalogo_no_nivel', TABLE = 'catalogo_no', SCHEMA = 'cadastros';
  END IF;
  RETURN NULL;
END $$;
COMMENT ON FUNCTION cadastros.catalogo_no_conferir_nivel() IS
  'Gatilho adiado (0096): nível do nó = nível do pai + 1 e nível dos filhos = nível do nó + 1; 23514 catalogo_no_nivel. T-0146.';

DROP TRIGGER IF EXISTS catalogo_no_nivel ON cadastros.catalogo_no;
CREATE CONSTRAINT TRIGGER catalogo_no_nivel AFTER INSERT OR UPDATE OF pai_id, nivel ON cadastros.catalogo_no
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION cadastros.catalogo_no_conferir_nivel();

COMMENT ON TABLE cadastros.catalogo_no IS
  'Árvore do catálogo publicada ao Hub do Macuxi FDV (T-0146): raiz no nível 1, filho = pai + 1, até 8 níveis.';
COMMENT ON COLUMN cadastros.catalogo_no.nivel IS
  '1 a 8; raiz (pai_id NULL) = 1; filho = nível do pai + 1 (gatilho adiado catalogo_no_nivel)';
COMMENT ON COLUMN cadastros.catalogo_no.ordem IS 'Ordem de exibição entre os irmãos (menor primeiro)';

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Colunas novas do produto (todas opcionais)
-- ---------------------------------------------------------------------------------------------------------------
ALTER TABLE cadastros.produto
  ADD COLUMN IF NOT EXISTS catalogo_no_id uuid,
  ADD COLUMN IF NOT EXISTS marca_codigo text,
  ADD COLUMN IF NOT EXISTS aplicacao text;

DO $$
DECLARE
  c record;
BEGIN
  FOR c IN SELECT * FROM (VALUES
      ('produto_marca_codigo_ck', 'CHECK (length(marca_codigo) BETWEEN 1 AND 30)'),
      ('produto_aplicacao_ck', 'CHECK (length(aplicacao) BETWEEN 1 AND 2000)'),
      ('produto_catalogo_no_fk',
       'FOREIGN KEY (tenant_id, catalogo_no_id) REFERENCES cadastros.catalogo_no (tenant_id, id)')
    ) AS v (nome, def)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                   WHERE conrelid = 'cadastros.produto'::regclass AND conname = c.nome) THEN
      EXECUTE format('ALTER TABLE cadastros.produto ADD CONSTRAINT %I %s', c.nome, c.def);
    END IF;
  END LOOP;
END $$;

CREATE INDEX IF NOT EXISTS produto_catalogo_no_idx ON cadastros.produto (tenant_id, catalogo_no_id)
  WHERE catalogo_no_id IS NOT NULL;

COMMENT ON COLUMN cadastros.produto.catalogo_no_id IS
  'Nó do catálogo (cadastros.catalogo_no), opcional; a categoria do Hub é o nome do nó de nível 1 acima dele. T-0146';
COMMENT ON COLUMN cadastros.produto.marca_codigo IS 'Código da marca, até 30 caracteres (contrato do Hub). T-0146';
COMMENT ON COLUMN cadastros.produto.aplicacao IS
  'Aplicação do produto, até 2000 caracteres (teto de negócio; a entrada corta antes). T-0146';

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Referências cruzadas
-- ---------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cadastros.produto_referencia (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES plataforma.tenant (id),
  produto_id uuid NOT NULL,
  ordem smallint NOT NULL CONSTRAINT produto_referencia_ordem_ck CHECK (ordem BETWEEN 1 AND 3),
  marca_external_id text CONSTRAINT produto_referencia_marca_external_id_ck CHECK (length(marca_external_id) BETWEEN 1 AND 200),
  marca_nome text CONSTRAINT produto_referencia_marca_nome_ck CHECK (length(marca_nome) BETWEEN 1 AND 120),
  codigo text NOT NULL CONSTRAINT produto_referencia_codigo_ck CHECK (length(codigo) BETWEEN 1 AND 30),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  external_id text CHECK (length(external_id) <= 200),
  CONSTRAINT produto_referencia_produto_fk FOREIGN KEY (tenant_id, produto_id)
    REFERENCES cadastros.produto (tenant_id, id) ON DELETE CASCADE
);
SELECT controle.preparar_tabela('cadastros.produto_referencia');
CREATE UNIQUE INDEX IF NOT EXISTS produto_referencia_ordem_uq ON cadastros.produto_referencia (produto_id, ordem)
  WHERE deleted_at IS NULL;
COMMENT ON TABLE cadastros.produto_referencia IS
  'Referências cruzadas do produto (até 3, ordem 1 a 3), publicadas ao Hub do Macuxi FDV. T-0146';

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Oferece junto
-- ---------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cadastros.produto_oferece_junto (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES plataforma.tenant (id),
  produto_id uuid NOT NULL,
  ordem smallint NOT NULL CONSTRAINT produto_oferece_junto_ordem_ck CHECK (ordem BETWEEN 1 AND 3),
  item_external_id text NOT NULL
    CONSTRAINT produto_oferece_junto_item_external_id_ck CHECK (length(item_external_id) BETWEEN 1 AND 200),
  item_produto_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  external_id text CHECK (length(external_id) <= 200),
  CONSTRAINT produto_oferece_junto_proprio_ck CHECK (item_produto_id <> produto_id),
  CONSTRAINT produto_oferece_junto_produto_fk FOREIGN KEY (tenant_id, produto_id)
    REFERENCES cadastros.produto (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT produto_oferece_junto_item_fk FOREIGN KEY (tenant_id, item_produto_id)
    REFERENCES cadastros.produto (tenant_id, id) ON DELETE SET NULL (item_produto_id)
);
SELECT controle.preparar_tabela('cadastros.produto_oferece_junto');
CREATE UNIQUE INDEX IF NOT EXISTS produto_oferece_junto_ordem_uq ON cadastros.produto_oferece_junto (produto_id, ordem)
  WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS produto_oferece_junto_item_uq ON cadastros.produto_oferece_junto
  (produto_id, item_external_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS produto_oferece_junto_item_external_idx ON cadastros.produto_oferece_junto
  (tenant_id, item_external_id);
COMMENT ON TABLE cadastros.produto_oferece_junto IS
  'Produtos sugeridos junto (até 3, ordem 1 a 3, RN-CAD-20), publicados ao Hub do Macuxi FDV. T-0146';
COMMENT ON COLUMN cadastros.produto_oferece_junto.item_external_id IS
  'external_id do produto sugerido; referência fraca: pode chegar antes do produto. T-0146';
COMMENT ON COLUMN cadastros.produto_oferece_junto.item_produto_id IS
  'Produto sugerido, preenchido quando ele existir (busca por tenant_id e item_external_id); nunca o próprio. T-0146';

-- ---------------------------------------------------------------------------------------------------------------
-- 5. Privilégios
-- ---------------------------------------------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE ON cadastros.catalogo_no, cadastros.produto_referencia, cadastros.produto_oferece_junto
  TO macuxierp_app, macuxierp_worker;
GRANT SELECT ON cadastros.catalogo_no, cadastros.produto_referencia, cadastros.produto_oferece_junto
  TO macuxierp_leitura;

-- ---------------------------------------------------------------------------------------------------------------
-- 6. Entidade do Hub. NOT VALID porque o Postgres não revalida domínio usado em coluna de array
--    (credencial.entidades_habilitadas, 0015): "cannot alter type ... because column ... uses it". Não perde nada: a
--    lista nova contém a antiga, e todo valor novo (INSERT, UPDATE, cast) é conferido.
-- ---------------------------------------------------------------------------------------------------------------
ALTER DOMAIN integracao_fdv.entidade_hub DROP CONSTRAINT IF EXISTS entidade_hub_check;
ALTER DOMAIN integracao_fdv.entidade_hub ADD CONSTRAINT entidade_hub_check CHECK (VALUE IN ('filial', 'vendedor',
  'forma_pagamento', 'prazo_pagamento', 'produto', 'produto_unidade', 'preco', 'estoque', 'cliente', 'cliente_endereco',
  'titulo', 'nota', 'catalogo_no')) NOT VALID;

-- ---------------------------------------------------------------------------------------------------------------
-- 7. Entrada (/v1/entrada, 0071). O domínio não é usado em array, então a constraint nova é validada nas linhas já
--    gravadas.
-- ---------------------------------------------------------------------------------------------------------------
ALTER DOMAIN cadastros.entrada_entidade DROP CONSTRAINT IF EXISTS entrada_entidade_check;
ALTER DOMAIN cadastros.entrada_entidade ADD CONSTRAINT entrada_entidade_check CHECK (VALUE IN ('filial', 'vendedor',
  'forma_pagamento', 'prazo_pagamento', 'produto', 'produto_unidade', 'preco', 'estoque', 'cliente', 'cliente_endereco',
  'catalogo_no'));

-- ---------------------------------------------------------------------------------------------------------------
-- 8. Portal /config. A lista de entidades é conferida só na portal_conferir_entidades; a portal_conferir_config a
--    chama e confere só o limite. O CREATE OR REPLACE mantém o ACL (sem EXECUTE para ninguém).
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION integracao_fdv.portal_conferir_config(p_entidades text[], p_limite integer) RETURNS void
  LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  PERFORM integracao_fdv.portal_conferir_entidades(p_entidades);
  IF p_limite IS NULL OR p_limite NOT BETWEEN 1 AND 5000 THEN
    RAISE EXCEPTION 'limite de registros por lote fora de 1 a 5000' USING ERRCODE = 'check_violation';
  END IF;
END $$;
COMMENT ON FUNCTION integracao_fdv.portal_conferir_config(text[], integer) IS
  'Interna (0038, 0096): entidades pela portal_conferir_entidades e limite de 1 a 5.000; senão check_violation. T-0056.';

CREATE OR REPLACE FUNCTION integracao_fdv.portal_conferir_entidades(p_entidades text[]) RETURNS void
  LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  IF p_entidades IS NULL OR array_position(p_entidades, NULL) IS NOT NULL
     OR NOT (p_entidades <@ (integracao_fdv.portal_entidades_f2() || ARRAY['catalogo_no']::text[]))
     OR cardinality(p_entidades) <> (SELECT count(DISTINCT e) FROM unnest(p_entidades) e) THEN
    RAISE EXCEPTION 'entidades fora da F2, repetidas ou nulas' USING ERRCODE = 'check_violation';
  END IF;
END $$;
COMMENT ON FUNCTION integracao_fdv.portal_conferir_entidades(text[]) IS
  'Interna (0043, 0096): entidades só da F2 (portal_entidades_f2) ou catalogo_no (T-0146), sem nulo nem repetição (lista vazia vale); senão check_violation. T-0058.';
