-- 0129 — Frente B (Cadastros): IBGE completo (UF + Município + tabela oficial de Bairros + 3 tipos únicos de endereço
-- por cliente), Caixa Master em cadastros.produto (com migração de cadastros.produto_unidade), unidade obrigatória e
-- nova chave única em cadastros.tabela_preco_item, e remoção do recurso redundante `enderecos` da matriz de escopos e
-- eventos da API REST v1.
--
-- 100% reexecutável, DBaaS-safe (sem comandos de superusuário) e compatível com RLS (Regra 5).
-- Documentação e rollback: docs/banco/README.md (0129).

SET LOCAL lock_timeout = '5s';

-- ===============================================================================================================
-- 1. Tabela oficial de bairros IBGE (cadastros.bairro) — mesmo padrão de cadastros.uf e cadastros.municipio (0005)
-- ===============================================================================================================
CREATE TABLE IF NOT EXISTS cadastros.bairro (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL DEFAULT plataforma.tenant_referencia() REFERENCES plataforma.tenant (id),
  codigo text NOT NULL CHECK (codigo ~ '^[0-9]{10}$'),
  nome text NOT NULL,
  municipio_codigo text NOT NULL CHECK (municipio_codigo ~ '^[0-9]{7}$'),
  uf_codigo text NOT NULL CHECK (uf_codigo ~ '^[0-9]{2}$'),
  vigencia_inicio date NOT NULL,
  vigencia_fim date,
  versao_id uuid NOT NULL REFERENCES cadastros.tabela_oficial_versao (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  external_id text CHECK (length(external_id) <= 200),
  UNIQUE (tenant_id, codigo, vigencia_inicio)
);
SELECT controle.preparar_tabela('cadastros.bairro', true);
CREATE INDEX IF NOT EXISTS bairro_municipio_idx ON cadastros.bairro (municipio_codigo, nome);
CREATE INDEX IF NOT EXISTS bairro_uf_idx ON cadastros.bairro (uf_codigo, municipio_codigo);

GRANT SELECT ON cadastros.bairro TO macuxierp_app, macuxierp_worker, macuxierp_leitura;

COMMENT ON TABLE cadastros.bairro IS
  'Tabela oficial de bairros do IBGE (Censo / malha de bairros, 0129). Municípios sem registros nesta tabela liberam digitação livre no campo Bairro.';

-- ===============================================================================================================
-- 2. IBGE completo em cadastros.cliente_endereco (codigo_uf, codigo_municipio) e unicidade por tipo ativo
-- ===============================================================================================================
ALTER TABLE cadastros.cliente_endereco ADD COLUMN IF NOT EXISTS codigo_uf text;
ALTER TABLE cadastros.cliente_endereco ADD COLUMN IF NOT EXISTS codigo_municipio text;

-- Backfill idempotente a partir de municipio_ibge já existente
UPDATE cadastros.cliente_endereco
   SET codigo_municipio = coalesce(codigo_municipio, municipio_ibge),
       codigo_uf = coalesce(codigo_uf, left(coalesce(codigo_municipio, municipio_ibge), 2))
 WHERE codigo_uf IS NULL OR codigo_municipio IS NULL;

-- Gatilho que mantém codigo_municipio <-> municipio_ibge e deriva codigo_uf = left(codigo_municipio, 2)
CREATE OR REPLACE FUNCTION cadastros.cliente_endereco_sincronizar_ibge() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.codigo_municipio IS DISTINCT FROM OLD.codigo_municipio AND NEW.codigo_municipio IS NOT NULL THEN
      NEW.municipio_ibge := NEW.codigo_municipio;
    ELSIF NEW.municipio_ibge IS DISTINCT FROM OLD.municipio_ibge AND NEW.municipio_ibge IS NOT NULL THEN
      NEW.codigo_municipio := NEW.municipio_ibge;
    END IF;
  END IF;

  IF NEW.codigo_municipio IS NULL AND NEW.municipio_ibge IS NOT NULL THEN
    NEW.codigo_municipio := NEW.municipio_ibge;
  ELSIF NEW.municipio_ibge IS NULL AND NEW.codigo_municipio IS NOT NULL THEN
    NEW.municipio_ibge := NEW.codigo_municipio;
  END IF;

  IF NEW.codigo_uf IS NULL AND NEW.codigo_municipio IS NOT NULL AND NEW.codigo_municipio ~ '^[0-9]{7}$' THEN
    NEW.codigo_uf := left(NEW.codigo_municipio, 2);
  ELSIF TG_OP = 'UPDATE'
    AND NEW.codigo_municipio IS DISTINCT FROM OLD.codigo_municipio
    AND NEW.codigo_uf IS NOT DISTINCT FROM OLD.codigo_uf
    AND NEW.codigo_municipio ~ '^[0-9]{7}$'
  THEN
    NEW.codigo_uf := left(NEW.codigo_municipio, 2);
  END IF;

  RETURN NEW;
END $$;

COMMENT ON FUNCTION cadastros.cliente_endereco_sincronizar_ibge() IS
  'Gatilho (0129): mantém codigo_municipio sincronizado com municipio_ibge e deriva codigo_uf = left(codigo_municipio, 2) quando omitido.';

DROP TRIGGER IF EXISTS cliente_endereco_sincronizar_ibge_tg ON cadastros.cliente_endereco;
CREATE TRIGGER cliente_endereco_sincronizar_ibge_tg
  BEFORE INSERT OR UPDATE ON cadastros.cliente_endereco
  FOR EACH ROW EXECUTE FUNCTION cadastros.cliente_endereco_sincronizar_ibge();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'cadastros.cliente_endereco'::regclass
       AND conname = 'cliente_endereco_codigo_uf_ck'
  ) THEN
    ALTER TABLE cadastros.cliente_endereco
      ADD CONSTRAINT cliente_endereco_codigo_uf_ck CHECK (codigo_uf ~ '^[0-9]{2}$');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'cadastros.cliente_endereco'::regclass
       AND conname = 'cliente_endereco_codigo_municipio_ck'
  ) THEN
    ALTER TABLE cadastros.cliente_endereco
      ADD CONSTRAINT cliente_endereco_codigo_municipio_ck CHECK (codigo_municipio ~ '^[0-9]{7}$');
  END IF;
END $$;

ALTER TABLE cadastros.cliente_endereco
  ALTER COLUMN codigo_uf SET NOT NULL,
  ALTER COLUMN codigo_municipio SET NOT NULL;

-- Deduplicação segura de eventuais endereços ativos repetidos do mesmo tipo (mantém o mais recente)
WITH ranqueados AS (
  SELECT id,
         row_number() OVER (PARTITION BY tenant_id, cliente_id, tipo ORDER BY updated_at DESC, created_at DESC, id DESC) AS rn
    FROM cadastros.cliente_endereco
   WHERE deleted_at IS NULL
)
UPDATE cadastros.cliente_endereco ce
   SET deleted_at = now()
  FROM ranqueados r
 WHERE ce.id = r.id
   AND r.rn > 1
   AND ce.deleted_at IS NULL;

-- Índice único garantindo no máximo 1 endereço ativo por tipo ('principal', 'cobranca', 'entrega') por cliente
CREATE UNIQUE INDEX IF NOT EXISTS cliente_endereco_tipo_ativo_uq
  ON cadastros.cliente_endereco (tenant_id, cliente_id, tipo)
  WHERE deleted_at IS NULL;

COMMENT ON COLUMN cadastros.cliente_endereco.codigo_uf IS
  'Código IBGE da UF (2 dígitos, ex.: 13 = AM, 0129).';
COMMENT ON COLUMN cadastros.cliente_endereco.codigo_municipio IS
  'Código IBGE do município (7 dígitos, espelhado em municipio_ibge, 0129).';

-- ===============================================================================================================
-- 3. Caixa Master diretamente em cadastros.produto (com migração idempotente de cadastros.produto_unidade)
-- ===============================================================================================================
ALTER TABLE cadastros.produto ADD COLUMN IF NOT EXISTS caixa_master_unidade text;
ALTER TABLE cadastros.produto ADD COLUMN IF NOT EXISTS caixa_master_quantidade bigint;
ALTER TABLE cadastros.produto ADD COLUMN IF NOT EXISTS caixa_master_ean text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'cadastros.produto'::regclass
       AND conname = 'produto_caixa_master_unidade_ck'
  ) THEN
    ALTER TABLE cadastros.produto
      ADD CONSTRAINT produto_caixa_master_unidade_ck
      CHECK (caixa_master_unidade IS NULL OR length(caixa_master_unidade) BETWEEN 1 AND 10);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'cadastros.produto'::regclass
       AND conname = 'produto_caixa_master_quantidade_ck'
  ) THEN
    ALTER TABLE cadastros.produto
      ADD CONSTRAINT produto_caixa_master_quantidade_ck
      CHECK (caixa_master_quantidade IS NULL OR caixa_master_quantidade > 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'cadastros.produto'::regclass
       AND conname = 'produto_caixa_master_ean_ck'
  ) THEN
    ALTER TABLE cadastros.produto
      ADD CONSTRAINT produto_caixa_master_ean_ck
      CHECK (caixa_master_ean IS NULL OR caixa_master_ean ~ '^([0-9]{8}|[0-9]{12,14}|SEM GTIN)$');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'cadastros.produto'::regclass
       AND conname = 'produto_caixa_master_coerencia_ck'
  ) THEN
    ALTER TABLE cadastros.produto
      ADD CONSTRAINT produto_caixa_master_coerencia_ck
      CHECK (
        (caixa_master_unidade IS NULL AND caixa_master_quantidade IS NULL AND caixa_master_ean IS NULL)
        OR (caixa_master_unidade IS NOT NULL AND caixa_master_quantidade IS NOT NULL)
      );
  END IF;
END $$;

-- Migração idempotente de registros ativos existentes em cadastros.produto_unidade para cadastros.produto
-- (escala × 10^4, mesmo padrão de produto.fator_tributavel e produto_unidade.fator).
WITH unidade_escolhida AS (
  SELECT DISTINCT ON (pu.tenant_id, pu.produto_id)
         pu.tenant_id,
         pu.produto_id,
         upper(btrim(pu.unidade)) AS unidade,
         pu.fator AS quantidade,
         pu.ean
    FROM cadastros.produto_unidade pu
    JOIN cadastros.produto p
      ON p.tenant_id = pu.tenant_id AND p.id = pu.produto_id
   WHERE pu.deleted_at IS NULL
     AND pu.fator > 0
     AND upper(btrim(pu.unidade)) <> upper(btrim(p.unidade_comercial))
   ORDER BY pu.tenant_id, pu.produto_id, pu.updated_at DESC, pu.created_at DESC, pu.id DESC
)
UPDATE cadastros.produto p
   SET caixa_master_unidade = u.unidade,
       caixa_master_quantidade = u.quantidade,
       caixa_master_ean = u.ean
  FROM unidade_escolhida u
 WHERE p.tenant_id = u.tenant_id
   AND p.id = u.produto_id
   AND p.caixa_master_unidade IS NULL
   AND p.caixa_master_quantidade IS NULL;

COMMENT ON COLUMN cadastros.produto.caixa_master_unidade IS
  'Sigla/nome da embalagem Caixa Master (ex.: CX, CAIXA, FD, FARDO; 1..10 caracteres, 0129).';
COMMENT ON COLUMN cadastros.produto.caixa_master_quantidade IS
  'Quantidade de unidades base contidas em 1 Caixa Master em escala 4 (× 10^4, > 0, ex.: 120000 = 12 unidades; 0129).';
COMMENT ON COLUMN cadastros.produto.caixa_master_ean IS
  'Código de barras EAN/GTIN opcional da Caixa Master (8, 12..14 dígitos ou SEM GTIN, 0129).';

-- ===============================================================================================================
-- 4. Unidade obrigatória em cadastros.tabela_preco_item e nova chave única com unidade
-- ===============================================================================================================
ALTER TABLE cadastros.tabela_preco_item ADD COLUMN IF NOT EXISTS unidade text;

-- Backfill idempotente com a unidade_comercial do produto (sem tocar updated_at, mesmo padrão da 0041)
ALTER TABLE cadastros.tabela_preco_item DISABLE TRIGGER tocar_updated_at;
UPDATE cadastros.tabela_preco_item i
   SET unidade = upper(coalesce(nullif(btrim(p.unidade_comercial), ''), 'UN'))
  FROM cadastros.produto p
 WHERE p.tenant_id = i.tenant_id
   AND p.id = i.produto_id
   AND (i.unidade IS NULL OR btrim(i.unidade) = '');

UPDATE cadastros.tabela_preco_item
   SET unidade = 'UN'
 WHERE unidade IS NULL OR btrim(unidade) = '';
ALTER TABLE cadastros.tabela_preco_item ENABLE TRIGGER tocar_updated_at;

CREATE OR REPLACE FUNCTION cadastros.tabela_preco_item_preencher_unidade() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_un text;
BEGIN
  IF NEW.unidade IS NULL OR btrim(NEW.unidade) = '' THEN
    SELECT upper(nullif(btrim(p.unidade_comercial), ''))
      INTO v_un
      FROM cadastros.produto p
     WHERE p.tenant_id = NEW.tenant_id
       AND p.id = NEW.produto_id
     LIMIT 1;
    NEW.unidade := coalesce(v_un, 'UN');
  ELSE
    NEW.unidade := upper(btrim(NEW.unidade));
  END IF;
  RETURN NEW;
END $$;

COMMENT ON FUNCTION cadastros.tabela_preco_item_preencher_unidade() IS
  'Gatilho (0129): normaliza unidade (maiúsculas, sem espaços nas pontas) e preenche com produto.unidade_comercial quando omitida.';

DROP TRIGGER IF EXISTS tabela_preco_item_preencher_unidade_tg ON cadastros.tabela_preco_item;
CREATE TRIGGER tabela_preco_item_preencher_unidade_tg
  BEFORE INSERT OR UPDATE ON cadastros.tabela_preco_item
  FOR EACH ROW EXECUTE FUNCTION cadastros.tabela_preco_item_preencher_unidade();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'cadastros.tabela_preco_item'::regclass
       AND conname = 'tabela_preco_item_unidade_ck'
  ) THEN
    ALTER TABLE cadastros.tabela_preco_item
      ADD CONSTRAINT tabela_preco_item_unidade_ck CHECK (length(unidade) BETWEEN 1 AND 10);
  END IF;
END $$;

ALTER TABLE cadastros.tabela_preco_item ALTER COLUMN unidade SET NOT NULL;

-- Troca da chave única de (tenant_id, tabela_preco_id, filial_id, produto_id)
-- para (tenant_id, tabela_preco_id, filial_id, produto_id, unidade)
DO $$
DECLARE
  v_old_uq text;
BEGIN
  SELECT c.conname
    INTO v_old_uq
    FROM pg_constraint c
   WHERE c.conrelid = 'cadastros.tabela_preco_item'::regclass
     AND c.contype = 'u'
     AND (
       SELECT array_agg(a.attname::text ORDER BY u.ord)
         FROM unnest(c.conkey) WITH ORDINALITY AS u(attnum, ord)
         JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = u.attnum
     ) = ARRAY['tenant_id', 'tabela_preco_id', 'filial_id', 'produto_id']::text[];

  IF v_old_uq IS NOT NULL THEN
    EXECUTE format('ALTER TABLE cadastros.tabela_preco_item DROP CONSTRAINT %I', v_old_uq);
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint c
     WHERE c.conrelid = 'cadastros.tabela_preco_item'::regclass
       AND c.contype = 'u'
       AND (
         SELECT array_agg(a.attname::text ORDER BY u.ord)
           FROM unnest(c.conkey) WITH ORDINALITY AS u(attnum, ord)
           JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = u.attnum
       ) = ARRAY['tenant_id', 'tabela_preco_id', 'filial_id', 'produto_id', 'unidade']::text[]
  ) THEN
    ALTER TABLE cadastros.tabela_preco_item
      ADD CONSTRAINT tabela_preco_item_unidade_uq
      UNIQUE (tenant_id, tabela_preco_id, filial_id, produto_id, unidade);
  END IF;
END $$;

COMMENT ON COLUMN cadastros.tabela_preco_item.unidade IS
  'Unidade de venda do item de preço (unidade base ou Caixa Master do produto, 0129).';

-- ===============================================================================================================
-- 5. Remoção do recurso redundante `enderecos` da matriz fechada de escopos e eventos da API REST v1
-- ===============================================================================================================
-- Sanitização prévia de credenciais e webhooks já gravados com escopos/eventos de enderecos
UPDATE plataforma.api_credencial
   SET escopos = CASE
     WHEN coalesce(cardinality(ARRAY(
       SELECT e FROM unnest(escopos) AS e WHERE e NOT LIKE 'enderecos:%'
     )), 0) >= 1 THEN
       ARRAY(SELECT e FROM unnest(escopos) AS e WHERE e NOT LIKE 'enderecos:%')
     ELSE
       ARRAY['clientes:ler']::text[]
   END
 WHERE escopos && ARRAY['enderecos:ler', 'enderecos:escrever', 'enderecos:lote', 'enderecos:webhook']::text[];

UPDATE plataforma.api_webhook
   SET eventos = CASE
     WHEN coalesce(cardinality(ARRAY(
       SELECT e FROM unnest(eventos) AS e WHERE e <> 'cadastros.cliente_endereco.alterado@v1'
     )), 0) >= 1 THEN
       ARRAY(SELECT e FROM unnest(eventos) AS e WHERE e <> 'cadastros.cliente_endereco.alterado@v1')
     ELSE
       ARRAY['cadastros.cliente.alterado@v1']::text[]
   END
 WHERE 'cadastros.cliente_endereco.alterado@v1' = ANY(eventos);

CREATE OR REPLACE FUNCTION plataforma.api_escopos_validos(p_escopos text[]) RETURNS boolean
  LANGUAGE sql IMMUTABLE
  SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT p_escopos IS NOT NULL
    AND coalesce(array_ndims(p_escopos) = 1, false)
    AND cardinality(p_escopos) >= 1
    AND array_position(p_escopos, NULL) IS NULL
    AND p_escopos <@ ARRAY[
      -- Grupo A — 9 recursos de Cadastros (endereços trafegam embutidos em /v1/clientes; Caixa Master em /v1/produtos)
      'filiais:ler', 'filiais:escrever', 'filiais:lote', 'filiais:webhook',
      'vendedores:ler', 'vendedores:escrever', 'vendedores:lote', 'vendedores:webhook',
      'catalogo:ler', 'catalogo:escrever', 'catalogo:lote', 'catalogo:webhook',
      'formas-pagamento:ler', 'formas-pagamento:escrever', 'formas-pagamento:lote', 'formas-pagamento:webhook',
      'prazos-pagamento:ler', 'prazos-pagamento:escrever', 'prazos-pagamento:lote', 'prazos-pagamento:webhook',
      'produtos:ler', 'produtos:escrever', 'produtos:lote', 'produtos:webhook',
      'precos:ler', 'precos:escrever', 'precos:lote', 'precos:webhook',
      'estoque:ler', 'estoque:escrever', 'estoque:lote', 'estoque:webhook',
      'clientes:ler', 'clientes:escrever', 'clientes:lote', 'clientes:webhook',
      -- Grupo B — 3 recursos Operacionais com ler, escrever, webhook (sem lote = 9 escopos)
      'pedidos:ler', 'pedidos:escrever', 'pedidos:webhook',
      'pre-cadastros:ler', 'pre-cadastros:escrever', 'pre-cadastros:webhook',
      'titulos:ler', 'titulos:escrever', 'titulos:webhook',
      -- Grupo B — notas-fiscais: imutabilidade fiscal (RN-INF-19 / Regra 7, somente ler e webhook = 2 escopos)
      'notas-fiscais:ler', 'notas-fiscais:webhook'
    ]::text[]
    AND cardinality(p_escopos) = (SELECT count(DISTINCT e)::integer FROM unnest(p_escopos) AS e)
$$;

COMMENT ON FUNCTION plataforma.api_escopos_validos(text[]) IS
  'Validação de CHECK (0129, ADR 0027 §6, RN-INF-16, RN-INF-19): exige array 1D não vazio, sem nulos/duplicatas e estritamente contido na matriz fechada dos 47 escopos válidos (13 recursos, sem enderecos).';

CREATE OR REPLACE FUNCTION plataforma.api_eventos_validos(p_eventos text[]) RETURNS boolean
  LANGUAGE sql IMMUTABLE
  SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT p_eventos IS NOT NULL
    AND coalesce(array_ndims(p_eventos) = 1, false)
    AND cardinality(p_eventos) >= 1
    AND array_position(p_eventos, NULL) IS NULL
    AND p_eventos <@ ARRAY[
      'cadastros.filial.alterada@v1',
      'cadastros.vendedor.alterado@v1',
      'cadastros.catalogo_no.alterado@v1',
      'cadastros.condicao_pagamento.alterada@v1',
      'cadastros.produto.alterado@v1',
      'cadastros.preco.alterado@v1',
      'cadastros.estoque.alterado@v1',
      'cadastros.cliente.alterado@v1',
      'cadastros.pre_cadastro.decidido@v1',
      'pedido.pedido.recebido@v1',
      'pedido.pedido.aprovado@v1',
      'pedido.pedido.recusado@v1',
      'pedido.pedido.cancelado@v1',
      'pedido.pedido.faturado@v1',
      'faturamento.titulo.gerado@v1',
      'faturamento.titulo.baixado@v1',
      'faturamento.nota.autorizada@v1',
      'faturamento.nota.cancelada@v1'
    ]::text[]
    AND NOT EXISTS (
      SELECT 1
        FROM unnest(p_eventos) AS e
       WHERE e !~ '^[a-z][a-z0-9_-]*\.[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*@v[1-9][0-9]*$'
    )
    AND cardinality(p_eventos) = (SELECT count(DISTINCT e)::integer FROM unnest(p_eventos) AS e)
$$;

COMMENT ON FUNCTION plataforma.api_eventos_validos(text[]) IS
  'Validação de CHECK (0129, ADR 0027 §7.1, RN-INF-23): exige array 1D não vazio, sem nulos/duplicatas, no formato @v[1-9][0-9]* e contido na lista fechada dos 18 eventos públicos de domínio (sem cadastros.cliente_endereco.alterado@v1).';

-- Atualiza o helper de espelhamento legado (0124) para não incluir mais escopos de `enderecos:*`
CREATE OR REPLACE FUNCTION cadastros.entrada_credencial_inserir_api(r cadastros.entrada_credencial) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_escopos_f2 text[] := ARRAY[
    'filiais:ler', 'filiais:escrever', 'filiais:lote',
    'vendedores:ler', 'vendedores:escrever', 'vendedores:lote',
    'catalogo:ler', 'catalogo:escrever', 'catalogo:lote',
    'formas-pagamento:ler', 'formas-pagamento:escrever', 'formas-pagamento:lote',
    'prazos-pagamento:ler', 'prazos-pagamento:escrever', 'prazos-pagamento:lote',
    'produtos:ler', 'produtos:escrever', 'produtos:lote',
    'precos:ler', 'precos:escrever', 'precos:lote',
    'estoque:ler', 'estoque:escrever', 'estoque:lote',
    'clientes:ler', 'clientes:escrever', 'clientes:lote'
  ]::text[];
  v_ativo boolean := (r.substituida_em IS NULL AND r.revogada_em IS NULL AND r.deleted_at IS NULL);
  v_substituida_em timestamptz(3) := r.substituida_em;
  v_nome text;
  v_external_id text;
BEGIN
  IF v_ativo AND EXISTS (
    SELECT 1
      FROM plataforma.api_credencial x
     WHERE x.conector_id = r.conector_id::text
       AND x.id <> r.id
       AND x.ativo = true
       AND x.substituida_em IS NULL
       AND x.revogada_em IS NULL
       AND x.deleted_at IS NULL
  ) THEN
    v_ativo := false;
    v_substituida_em := coalesce(v_substituida_em, now());
  END IF;

  v_nome := cadastros.entrada_credencial_nome_api(r.tenant_id, r.id, r.conector_id::text, r.nome, v_ativo);

  v_external_id := CASE
    WHEN r.external_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM plataforma.api_credencial x
       WHERE x.tenant_id = r.tenant_id AND x.external_id = r.external_id AND x.id <> r.id
    ) THEN r.external_id
    ELSE NULL
  END;

  INSERT INTO plataforma.api_credencial (
    id, tenant_id, conector_id, nome, chave_hmac, chave_prefixo, chave_cifrada, chave_mestra_versao,
    escopos, ativo, substituida_em, revogada_em, ultimo_uso_em,
    created_at, updated_at, deleted_at, external_id
  ) VALUES (
    r.id,
    r.tenant_id,
    r.conector_id::text,
    v_nome,
    r.chave_hmac,
    r.chave_prefixo,
    NULL::bytea,
    NULL::integer,
    v_escopos_f2,
    v_ativo,
    v_substituida_em,
    r.revogada_em,
    r.ultimo_uso_em,
    r.created_at,
    r.updated_at,
    r.deleted_at,
    v_external_id
  )
  ON CONFLICT (id) DO NOTHING;
END $$;

COMMENT ON FUNCTION cadastros.entrada_credencial_inserir_api(cadastros.entrada_credencial) IS
  'Interna (0129, T-0168, ADR 0027): insere idempotentemente uma credencial legada de cadastros.entrada_credencial em plataforma.api_credencial preservando (id, tenant_id, conector_id), com chave_cifrada = NULL (RN-CORE-42) e os 27 escopos F2 (sem enderecos). Sem EXECUTE para PUBLIC nem papéis da aplicação.';
