-- 0137 — Benchmark Mercos (Itens 1 a 4): valor mínimo por condição de pagamento, fotos de produto por hash SHA-256,
-- restrição/liberação de categorias por cliente e vínculo reversível de faturamento de nota por item do pedido.
-- Aditiva, reexecutável e compatível com DBaaS sem superusuário. Dinheiro em bigint de centavos; quantidades em Qtd4.
--
-- Item 1:
--   - cadastros.condicao_pagamento: coluna valor_minimo_cents (bigint >= 0, default 0).
-- Item 2:
--   - cadastros.produto_foto: fotos do produto com sha256 para sincronização incremental sem reenvio ao S3, RLS ativa
--     e forçada, FK composta com cadastros.produto e índices por produto e hash.
-- Item 3:
--   - cadastros.cliente: coluna restringir_categorias (boolean NOT NULL DEFAULT false — padrão = todas liberadas).
--   - cadastros.cliente_categoria_liberada: categorias (cadastros.catalogo_no) liberadas por cliente quando
--     restringir_categorias = true, com índice único parcial e RLS ativa e forçada.
-- Item 4:
--   - pedido.pedido_faturamento_nota: vínculo NF × quantidade/valor faturado por item do pedido com cancelada_em e
--     motivo_cancelamento para estorno reversível de NF cancelada e recálculo do acumulado restante do pedido.

SET LOCAL lock_timeout = '5s';

-- =====================================================================================================================
-- 1. cadastros.condicao_pagamento — valor mínimo de pedido por condição/prazo (centavos, sem ST/IPI)
-- =====================================================================================================================

ALTER TABLE cadastros.condicao_pagamento
  ADD COLUMN IF NOT EXISTS valor_minimo_cents bigint NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'cadastros.condicao_pagamento'::regclass
       AND conname = 'condicao_pagamento_valor_minimo_0137_ck'
  ) THEN
    ALTER TABLE cadastros.condicao_pagamento
      ADD CONSTRAINT condicao_pagamento_valor_minimo_0137_ck CHECK (valor_minimo_cents >= 0);
  END IF;
END $$;

COMMENT ON COLUMN cadastros.condicao_pagamento.valor_minimo_cents IS
  'Valor mínimo base do pedido (sem ST/IPI), em centavos, exigido para uso desta condição de pagamento (0 = sem mínimo; 0137).';

-- =====================================================================================================================
-- 2. cadastros.produto_foto — fotos de produto com hash SHA-256 para sincronização sem reenvio S3
-- =====================================================================================================================

CREATE TABLE IF NOT EXISTS cadastros.produto_foto (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES plataforma.tenant (id),
  produto_id uuid NOT NULL,
  ordem integer NOT NULL DEFAULT 1,
  url text NOT NULL,
  chave_s3 text,
  sha256 text NOT NULL,
  mime_type text,
  tamanho_bytes bigint,
  principal boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  external_id text CHECK (length(external_id) <= 200),
  CONSTRAINT produto_foto_ordem_0137_ck CHECK (ordem BETWEEN 1 AND 50),
  CONSTRAINT produto_foto_url_0137_ck CHECK (length(url) BETWEEN 1 AND 2048),
  CONSTRAINT produto_foto_chave_s3_0137_ck CHECK (chave_s3 IS NULL OR length(chave_s3) <= 512),
  CONSTRAINT produto_foto_sha256_0137_ck CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT produto_foto_mime_type_0137_ck CHECK (
    mime_type IS NULL OR mime_type IN ('image/jpeg', 'image/png', 'image/webp')
  ),
  CONSTRAINT produto_foto_tamanho_0137_ck CHECK (tamanho_bytes IS NULL OR tamanho_bytes > 0),
  CONSTRAINT produto_foto_produto_0137_fk FOREIGN KEY (tenant_id, produto_id)
    REFERENCES cadastros.produto (tenant_id, id) ON DELETE CASCADE
);

SELECT controle.preparar_tabela('cadastros.produto_foto');
ALTER TABLE cadastros.produto_foto FORCE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS produto_foto_produto_idx
  ON cadastros.produto_foto (tenant_id, produto_id, ordem)
  WHERE deleted_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS produto_foto_produto_sha256_uq
  ON cadastros.produto_foto (tenant_id, produto_id, sha256)
  WHERE deleted_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS produto_foto_uma_principal_uq
  ON cadastros.produto_foto (tenant_id, produto_id)
  WHERE principal AND deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS produto_foto_delta_idx
  ON cadastros.produto_foto (tenant_id, updated_at, id);

COMMENT ON TABLE cadastros.produto_foto IS
  'Fotos do produto com hash SHA-256 para sincronização incremental sem reenvio ao S3 (0137).';
COMMENT ON COLUMN cadastros.produto_foto.sha256 IS
  'Hash SHA-256 hex (64 chars minúsculos) do binário da imagem para deduplicação e sincronização sem reupload (0137).';
COMMENT ON COLUMN cadastros.produto_foto.ordem IS
  'Ordem de exibição da foto no catálogo/FDV (1 a 50; 0137).';

GRANT SELECT, INSERT, UPDATE ON cadastros.produto_foto TO macuxierp_app, macuxierp_worker;
GRANT SELECT ON cadastros.produto_foto TO macuxierp_leitura;

-- =====================================================================================================================
-- 3. cadastros.cliente + cadastros.cliente_categoria_liberada — restrição/liberação de categorias por cliente
-- =====================================================================================================================

ALTER TABLE cadastros.cliente
  ADD COLUMN IF NOT EXISTS restringir_categorias boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN cadastros.cliente.restringir_categorias IS
  'Quando false (padrão), todas as categorias ficam liberadas ao cliente; quando true, somente as listadas em cadastros.cliente_categoria_liberada (0137).';

CREATE TABLE IF NOT EXISTS cadastros.cliente_categoria_liberada (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES plataforma.tenant (id),
  cliente_id uuid NOT NULL,
  categoria_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  external_id text CHECK (length(external_id) <= 200),
  CONSTRAINT cliente_categoria_liberada_cliente_0137_fk FOREIGN KEY (tenant_id, cliente_id)
    REFERENCES cadastros.cliente (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT cliente_categoria_liberada_categoria_0137_fk FOREIGN KEY (tenant_id, categoria_id)
    REFERENCES cadastros.catalogo_no (tenant_id, id) ON DELETE CASCADE
);

SELECT controle.preparar_tabela('cadastros.cliente_categoria_liberada');
ALTER TABLE cadastros.cliente_categoria_liberada FORCE ROW LEVEL SECURITY;

CREATE UNIQUE INDEX IF NOT EXISTS cliente_categoria_liberada_uq
  ON cadastros.cliente_categoria_liberada (tenant_id, cliente_id, categoria_id)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS cliente_categoria_liberada_cliente_idx
  ON cadastros.cliente_categoria_liberada (tenant_id, cliente_id)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS cliente_categoria_liberada_delta_idx
  ON cadastros.cliente_categoria_liberada (tenant_id, updated_at, id);

COMMENT ON TABLE cadastros.cliente_categoria_liberada IS
  'Categorias (nós de cadastros.catalogo_no) explicitamente liberadas ao cliente quando restringir_categorias = true (0137).';

GRANT SELECT, INSERT, UPDATE ON cadastros.cliente_categoria_liberada TO macuxierp_app, macuxierp_worker;
GRANT SELECT ON cadastros.cliente_categoria_liberada TO macuxierp_leitura;

-- =====================================================================================================================
-- 4. pedido.pedido_faturamento_nota — vínculo reversível NF × quantidade faturada por item do pedido
-- =====================================================================================================================

CREATE TABLE IF NOT EXISTS pedido.pedido_faturamento_nota (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES plataforma.tenant (id),
  pedido_id uuid NOT NULL,
  pedido_item_id uuid NOT NULL,
  nota_id uuid NOT NULL,
  nota_numero integer,
  nota_serie smallint,
  nota_chave text,
  quantidade_faturada bigint NOT NULL,
  valor_faturado_centavos bigint NOT NULL DEFAULT 0,
  cancelada_em timestamptz,
  motivo_cancelamento text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  external_id text CHECK (length(external_id) <= 64),
  CONSTRAINT pedido_faturamento_nota_numero_0137_ck CHECK (nota_numero IS NULL OR nota_numero BETWEEN 1 AND 999999999),
  CONSTRAINT pedido_faturamento_nota_serie_0137_ck CHECK (nota_serie IS NULL OR nota_serie BETWEEN 0 AND 999),
  CONSTRAINT pedido_faturamento_nota_chave_0137_ck CHECK (nota_chave IS NULL OR nota_chave ~ '^[0-9]{44}$'),
  CONSTRAINT pedido_faturamento_nota_qtd_0137_ck CHECK (quantidade_faturada > 0),
  CONSTRAINT pedido_faturamento_nota_valor_0137_ck CHECK (valor_faturado_centavos >= 0),
  CONSTRAINT pedido_faturamento_nota_motivo_0137_ck CHECK (
    motivo_cancelamento IS NULL OR (length(trim(motivo_cancelamento)) > 0 AND length(motivo_cancelamento) <= 500)
  ),
  CONSTRAINT pedido_faturamento_nota_pedido_0137_fk FOREIGN KEY (tenant_id, pedido_id)
    REFERENCES pedido.pedido (tenant_id, id),
  CONSTRAINT pedido_faturamento_nota_item_0137_fk FOREIGN KEY (tenant_id, pedido_item_id)
    REFERENCES pedido.pedido_item (tenant_id, id)
);

SELECT controle.preparar_tabela('pedido.pedido_faturamento_nota');
ALTER TABLE pedido.pedido_faturamento_nota FORCE ROW LEVEL SECURITY;

CREATE UNIQUE INDEX IF NOT EXISTS pedido_faturamento_nota_item_nota_uq
  ON pedido.pedido_faturamento_nota (tenant_id, pedido_item_id, nota_id)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS pedido_faturamento_nota_pedido_idx
  ON pedido.pedido_faturamento_nota (tenant_id, pedido_id, nota_id)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS pedido_faturamento_nota_nota_idx
  ON pedido.pedido_faturamento_nota (tenant_id, nota_id)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS pedido_faturamento_nota_delta_idx
  ON pedido.pedido_faturamento_nota (tenant_id, updated_at, id);

COMMENT ON TABLE pedido.pedido_faturamento_nota IS
  'Vínculo reversível entre NF (nota_id opaco do schema faturamento) e quantidade/valor faturado por item do pedido para estorno seletivo ao cancelar NF (0137).';
COMMENT ON COLUMN pedido.pedido_faturamento_nota.nota_id IS
  'UUID opaco da NF no schema faturamento (sem FK entre schemas; 0137).';
COMMENT ON COLUMN pedido.pedido_faturamento_nota.cancelada_em IS
  'Instante UTC do estorno/cancelamento da NF vinculada; quando preenchido, a quantidade não entra mais no acumulado do pedido (0137).';
COMMENT ON COLUMN pedido.pedido_faturamento_nota.motivo_cancelamento IS
  'Motivo/justificativa do cancelamento da NF que gerou o estorno reversível (0137).';

GRANT SELECT, INSERT, UPDATE ON pedido.pedido_faturamento_nota TO macuxierp_app, macuxierp_worker;
GRANT SELECT ON pedido.pedido_faturamento_nota TO macuxierp_leitura;
