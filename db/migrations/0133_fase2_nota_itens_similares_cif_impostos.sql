-- 0133 — Fase 2 (T-0222, T-0223, T-0225): produtos similares, previsão de chegada no estoque, regras comerciais / Frete
-- CIF grátis por filial e índice de consulta de notas fiscais por cliente e emissão.
-- Aditiva, reexecutável e compatível com DBaaS sem superusuário. ZERO float/double precision/numeric.
--
-- T-0223:
--   - cadastros.produto_similar: relação de produtos substitutos/similares (tenant_id, produto_id, produto_similar_id,
--     ordem, external_id <= 200, RLS ativa e forçada, FKs compostas, GRANTs mínimos).
--   - cadastros.estoque_saldo: colunas opcionais previsao_chegada_em (date), oc_numero (text <= 60) e
--     oc_quantidade_escala4 (bigint >= 0, escala 4 casas).
-- T-0225:
--   - cadastros.filial: colunas minimo_cif_cents (bigint >= 0, default 0), minimo_faturamento_cents (bigint >= 0,
--     default 0) e modalidade_frete_padrao (text: cif | fob | retira | terceiros).
-- T-0222:
--   - faturamento.nota: índice composto (tenant_id, cliente_id, emitida_em DESC) para listagem Cliente 360 por período.

SET LOCAL lock_timeout = '5s';

-- =====================================================================================================================
-- 1. cadastros.produto_similar — produtos similares/substitutos (T-0223)
-- =====================================================================================================================

CREATE TABLE IF NOT EXISTS cadastros.produto_similar (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES plataforma.tenant (id),
  produto_id uuid NOT NULL,
  produto_similar_id uuid NOT NULL,
  ordem integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  external_id text CHECK (length(external_id) <= 200),
  CONSTRAINT produto_similar_diferentes_0133_ck CHECK (produto_id <> produto_similar_id),
  CONSTRAINT produto_similar_ordem_0133_ck CHECK (ordem BETWEEN 1 AND 100),
  CONSTRAINT produto_similar_produto_0133_fk FOREIGN KEY (tenant_id, produto_id)
    REFERENCES cadastros.produto (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT produto_similar_alvo_0133_fk FOREIGN KEY (tenant_id, produto_similar_id)
    REFERENCES cadastros.produto (tenant_id, id) ON DELETE CASCADE
);

SELECT controle.preparar_tabela('cadastros.produto_similar');
ALTER TABLE cadastros.produto_similar FORCE ROW LEVEL SECURITY;

CREATE UNIQUE INDEX IF NOT EXISTS produto_similar_par_ativo_uq
  ON cadastros.produto_similar (tenant_id, produto_id, produto_similar_id)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS produto_similar_produto_idx
  ON cadastros.produto_similar (tenant_id, produto_id, ordem)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS produto_similar_delta_idx
  ON cadastros.produto_similar (tenant_id, updated_at, id);

COMMENT ON TABLE cadastros.produto_similar IS
  'Produtos similares/substitutos diretos por tenant para oferta quando o item principal está sem estoque (0133, T-0223).';
COMMENT ON COLUMN cadastros.produto_similar.produto_id IS
  'Produto principal da relação de similaridade (0133, T-0223).';
COMMENT ON COLUMN cadastros.produto_similar.produto_similar_id IS
  'Produto substituto/similar sugerido; nunca igual a produto_id (0133, T-0223).';
COMMENT ON COLUMN cadastros.produto_similar.ordem IS
  'Ordem de prioridade de exibição do substituto (1 a 100; 0133, T-0223).';

GRANT SELECT, INSERT, UPDATE ON cadastros.produto_similar TO macuxierp_app, macuxierp_worker;
GRANT SELECT ON cadastros.produto_similar TO macuxierp_leitura;

-- =====================================================================================================================
-- 2. cadastros.estoque_saldo — previsão de chegada (OC e quantidade em escala 4, ZERO float/numeric; T-0223)
-- =====================================================================================================================

ALTER TABLE cadastros.estoque_saldo ADD COLUMN IF NOT EXISTS previsao_chegada_em date;
ALTER TABLE cadastros.estoque_saldo ADD COLUMN IF NOT EXISTS oc_numero text;
ALTER TABLE cadastros.estoque_saldo ADD COLUMN IF NOT EXISTS oc_quantidade_escala4 bigint;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'cadastros.estoque_saldo'::regclass AND conname = 'estoque_saldo_oc_numero_0133_ck'
  ) THEN
    ALTER TABLE cadastros.estoque_saldo
      ADD CONSTRAINT estoque_saldo_oc_numero_0133_ck CHECK (oc_numero IS NULL OR length(oc_numero) <= 60);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'cadastros.estoque_saldo'::regclass AND conname = 'estoque_saldo_oc_quantidade_0133_ck'
  ) THEN
    ALTER TABLE cadastros.estoque_saldo
      ADD CONSTRAINT estoque_saldo_oc_quantidade_0133_ck CHECK (oc_quantidade_escala4 IS NULL OR oc_quantidade_escala4 >= 0);
  END IF;
END $$;

COMMENT ON COLUMN cadastros.estoque_saldo.previsao_chegada_em IS
  'Data civil prevista de chegada de reposição de estoque na filial (AAAA-MM-DD; 0133, T-0223).';
COMMENT ON COLUMN cadastros.estoque_saldo.oc_numero IS
  'Número da Ordem de Compra (OC) de reposição vinculada à previsão de chegada (até 60 chars; 0133, T-0223).';
COMMENT ON COLUMN cadastros.estoque_saldo.oc_quantidade_escala4 IS
  'Quantidade prevista na OC em inteiros de escala 4 (10000 = 1,0000 unidade; 0133, T-0223).';

-- =====================================================================================================================
-- 3. cadastros.filial — regras comerciais e gatilho de Frete CIF grátis (centavos inteiros; T-0225)
-- =====================================================================================================================

ALTER TABLE cadastros.filial ADD COLUMN IF NOT EXISTS minimo_cif_cents bigint NOT NULL DEFAULT 0;
ALTER TABLE cadastros.filial ADD COLUMN IF NOT EXISTS minimo_faturamento_cents bigint NOT NULL DEFAULT 0;
ALTER TABLE cadastros.filial ADD COLUMN IF NOT EXISTS modalidade_frete_padrao text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'cadastros.filial'::regclass AND conname = 'filial_minimo_cif_0133_ck'
  ) THEN
    ALTER TABLE cadastros.filial
      ADD CONSTRAINT filial_minimo_cif_0133_ck CHECK (minimo_cif_cents >= 0);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'cadastros.filial'::regclass AND conname = 'filial_minimo_faturamento_0133_ck'
  ) THEN
    ALTER TABLE cadastros.filial
      ADD CONSTRAINT filial_minimo_faturamento_0133_ck CHECK (minimo_faturamento_cents >= 0);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'cadastros.filial'::regclass AND conname = 'filial_modalidade_frete_0133_ck'
  ) THEN
    ALTER TABLE cadastros.filial
      ADD CONSTRAINT filial_modalidade_frete_0133_ck CHECK (
        modalidade_frete_padrao IS NULL
        OR modalidade_frete_padrao IN ('cif', 'fob', 'retira', 'terceiros')
      );
  END IF;
END $$;

COMMENT ON COLUMN cadastros.filial.minimo_cif_cents IS
  'Valor mínimo de pedido em centavos para concessão de Frete CIF grátis na filial (0 = sem gatilho; 0133, T-0225).';
COMMENT ON COLUMN cadastros.filial.minimo_faturamento_cents IS
  'Valor mínimo de pedido em centavos para faturamento na filial (0 = sem mínimo; 0133, T-0225).';
COMMENT ON COLUMN cadastros.filial.modalidade_frete_padrao IS
  'Modalidade padrão de frete da filial (cif, fob, retira ou terceiros; 0133, T-0225).';

-- =====================================================================================================================
-- 4. faturamento.nota — índice auxiliar para consulta de notas por cliente e período (90/180/todas; T-0222)
-- =====================================================================================================================

CREATE INDEX IF NOT EXISTS nota_cliente_emitida_idx
  ON faturamento.nota (tenant_id, cliente_id, emitida_em DESC)
  WHERE deleted_at IS NULL;
