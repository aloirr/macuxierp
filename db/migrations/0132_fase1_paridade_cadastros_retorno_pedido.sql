-- 0132 — Fase 1 (T-0218 e T-0220): paridade de contratos de clientes e produtos + retorno operacional de pedido.
-- Aditiva, reexecutável e compatível com DBaaS sem superusuário.
--
-- T-0218:
--   - cadastros.cliente: amplia razao_social (60 → 160) e nome_fantasia (60 → 160); adiciona colunas opcionais
--     telefone, email, latitude, longitude, observacao, credito_disponivel_cents e credito_devolucao_cents (NCC separado).
--   - cadastros.cliente_contato: amplia nome (80 → 120), papel (40 → 80) e telefone (<= 30) para paridade com FDV.
--   - cadastros.produto: amplia descricao (120 → 200) e marca (60 → 80); adiciona colunas opcionais
--     desconto_maximo_pct e etiquetas.
-- T-0220:
--   - pedido.pedido: adiciona colunas opcionais/com default posicao_operacional, criticas (jsonb array) e
--     itens_cortados (jsonb array) para retorno estruturado com estágios operacionais, críticas e cortes.

SET LOCAL lock_timeout = '5s';

-- =====================================================================================================================
-- 1. cadastros.cliente — ampliação de razao_social/nome_fantasia (160) + campos de paridade e crédito/NCC (T-0218)
-- =====================================================================================================================

DO $$
DECLARE
  r record;
BEGIN
  -- Remove CHECKs antigos de tamanho em razao_social / nome_fantasia (exceto os definitivos desta migração)
  FOR r IN
    SELECT conname
      FROM pg_constraint
     WHERE conrelid = 'cadastros.cliente'::regclass
       AND contype = 'c'
       AND conname NOT IN ('cliente_razao_social_0132_ck', 'cliente_nome_fantasia_0132_ck')
       AND (
         pg_get_constraintdef(oid) ~ 'length\(razao_social\)'
         OR pg_get_constraintdef(oid) ~ 'length\(nome_fantasia\)'
       )
  LOOP
    EXECUTE format('ALTER TABLE cadastros.cliente DROP CONSTRAINT %I', r.conname);
  END LOOP;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'cadastros.cliente'::regclass AND conname = 'cliente_razao_social_0132_ck'
  ) THEN
    ALTER TABLE cadastros.cliente
      ADD CONSTRAINT cliente_razao_social_0132_ck CHECK (length(razao_social) BETWEEN 2 AND 160);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'cadastros.cliente'::regclass AND conname = 'cliente_nome_fantasia_0132_ck'
  ) THEN
    ALTER TABLE cadastros.cliente
      ADD CONSTRAINT cliente_nome_fantasia_0132_ck CHECK (nome_fantasia IS NULL OR length(nome_fantasia) <= 160);
  END IF;
END $$;

ALTER TABLE cadastros.cliente ADD COLUMN IF NOT EXISTS telefone text;
ALTER TABLE cadastros.cliente ADD COLUMN IF NOT EXISTS email text;
ALTER TABLE cadastros.cliente ADD COLUMN IF NOT EXISTS latitude numeric(9,6);
ALTER TABLE cadastros.cliente ADD COLUMN IF NOT EXISTS longitude numeric(9,6);
ALTER TABLE cadastros.cliente ADD COLUMN IF NOT EXISTS observacao text;
ALTER TABLE cadastros.cliente ADD COLUMN IF NOT EXISTS credito_disponivel_cents bigint;
ALTER TABLE cadastros.cliente ADD COLUMN IF NOT EXISTS credito_devolucao_cents bigint;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'cadastros.cliente'::regclass AND conname = 'cliente_telefone_0132_ck') THEN
    ALTER TABLE cadastros.cliente ADD CONSTRAINT cliente_telefone_0132_ck CHECK (telefone IS NULL OR length(telefone) <= 30);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'cadastros.cliente'::regclass AND conname = 'cliente_email_0132_ck') THEN
    ALTER TABLE cadastros.cliente ADD CONSTRAINT cliente_email_0132_ck CHECK (email IS NULL OR length(email) <= 254);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'cadastros.cliente'::regclass AND conname = 'cliente_latitude_0132_ck') THEN
    ALTER TABLE cadastros.cliente ADD CONSTRAINT cliente_latitude_0132_ck CHECK (latitude IS NULL OR (latitude BETWEEN -90 AND 90));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'cadastros.cliente'::regclass AND conname = 'cliente_longitude_0132_ck') THEN
    ALTER TABLE cadastros.cliente ADD CONSTRAINT cliente_longitude_0132_ck CHECK (longitude IS NULL OR (longitude BETWEEN -180 AND 180));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'cadastros.cliente'::regclass AND conname = 'cliente_observacao_0132_ck') THEN
    ALTER TABLE cadastros.cliente ADD CONSTRAINT cliente_observacao_0132_ck CHECK (observacao IS NULL OR length(observacao) <= 1000);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'cadastros.cliente'::regclass AND conname = 'cliente_credito_disponivel_0132_ck') THEN
    ALTER TABLE cadastros.cliente ADD CONSTRAINT cliente_credito_disponivel_0132_ck CHECK (credito_disponivel_cents IS NULL OR credito_disponivel_cents >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'cadastros.cliente'::regclass AND conname = 'cliente_credito_devolucao_0132_ck') THEN
    ALTER TABLE cadastros.cliente ADD CONSTRAINT cliente_credito_devolucao_0132_ck CHECK (credito_devolucao_cents IS NULL OR credito_devolucao_cents >= 0);
  END IF;
END $$;

COMMENT ON COLUMN cadastros.cliente.telefone IS 'Telefone comercial/principal do cliente (dado pessoal em PF — nunca logar; 0132, T-0218).';
COMMENT ON COLUMN cadastros.cliente.email IS 'E-mail comercial/principal do cliente (dado pessoal em PF — nunca logar; 0132, T-0218).';
COMMENT ON COLUMN cadastros.cliente.latitude IS 'Latitude geográfica do cliente (-90 a 90; 0132, T-0218).';
COMMENT ON COLUMN cadastros.cliente.longitude IS 'Longitude geográfica do cliente (-180 a 180; 0132, T-0218).';
COMMENT ON COLUMN cadastros.cliente.observacao IS 'Observação comercial/cadastral do cliente (até 1.000 caracteres; 0132, T-0218).';
COMMENT ON COLUMN cadastros.cliente.credito_disponivel_cents IS 'Saldo de crédito disponível em centavos (distinto do limite total e do crédito de devolução/NCC; 0132, T-0218).';
COMMENT ON COLUMN cadastros.cliente.credito_devolucao_cents IS 'Saldo de crédito de devolução / NCC em centavos, separado do limite de crédito (0132, T-0218).';

-- =====================================================================================================================
-- 2. cadastros.cliente_contato — ampliação de nome (120), papel (80) e telefone (<= 30) para paridade com FDV (T-0218)
-- =====================================================================================================================

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT conname
      FROM pg_constraint
     WHERE conrelid = 'cadastros.cliente_contato'::regclass
       AND contype = 'c'
       AND conname NOT IN ('cliente_contato_nome_0132_ck', 'cliente_contato_papel_0132_ck', 'cliente_contato_telefone_0132_ck')
       AND (
         pg_get_constraintdef(oid) ~ 'length\(nome\)'
         OR pg_get_constraintdef(oid) ~ 'length\(papel\)'
         OR pg_get_constraintdef(oid) ~ 'telefone'
       )
  LOOP
    EXECUTE format('ALTER TABLE cadastros.cliente_contato DROP CONSTRAINT %I', r.conname);
  END LOOP;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'cadastros.cliente_contato'::regclass AND conname = 'cliente_contato_nome_0132_ck') THEN
    ALTER TABLE cadastros.cliente_contato ADD CONSTRAINT cliente_contato_nome_0132_ck CHECK (length(nome) BETWEEN 1 AND 120);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'cadastros.cliente_contato'::regclass AND conname = 'cliente_contato_papel_0132_ck') THEN
    ALTER TABLE cadastros.cliente_contato ADD CONSTRAINT cliente_contato_papel_0132_ck CHECK (papel IS NULL OR length(papel) <= 80);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'cadastros.cliente_contato'::regclass AND conname = 'cliente_contato_telefone_0132_ck') THEN
    ALTER TABLE cadastros.cliente_contato ADD CONSTRAINT cliente_contato_telefone_0132_ck CHECK (telefone IS NULL OR length(telefone) <= 30);
  END IF;
END $$;

-- =====================================================================================================================
-- 3. cadastros.produto — ampliação de descricao (200) e marca (80) + desconto_maximo_pct e etiquetas (T-0218)
-- =====================================================================================================================

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT conname
      FROM pg_constraint
     WHERE conrelid = 'cadastros.produto'::regclass
       AND contype = 'c'
       AND conname NOT IN ('produto_descricao_0132_ck', 'produto_marca_0132_ck')
       AND (
         pg_get_constraintdef(oid) ~ 'length\(descricao\)'
         OR pg_get_constraintdef(oid) ~ 'length\(marca\)'
       )
  LOOP
    EXECUTE format('ALTER TABLE cadastros.produto DROP CONSTRAINT %I', r.conname);
  END LOOP;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'cadastros.produto'::regclass AND conname = 'produto_descricao_0132_ck') THEN
    ALTER TABLE cadastros.produto ADD CONSTRAINT produto_descricao_0132_ck CHECK (length(descricao) BETWEEN 1 AND 200);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'cadastros.produto'::regclass AND conname = 'produto_marca_0132_ck') THEN
    ALTER TABLE cadastros.produto ADD CONSTRAINT produto_marca_0132_ck CHECK (marca IS NULL OR length(marca) <= 80);
  END IF;
END $$;

ALTER TABLE cadastros.produto ADD COLUMN IF NOT EXISTS desconto_maximo_pct integer;
ALTER TABLE cadastros.produto ADD COLUMN IF NOT EXISTS etiquetas text[] NOT NULL DEFAULT '{}';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'cadastros.produto'::regclass AND conname = 'produto_desconto_maximo_pct_0132_ck') THEN
    ALTER TABLE cadastros.produto ADD CONSTRAINT produto_desconto_maximo_pct_0132_ck CHECK (desconto_maximo_pct IS NULL OR desconto_maximo_pct BETWEEN 0 AND 10000);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'cadastros.produto'::regclass AND conname = 'produto_etiquetas_0132_ck') THEN
    ALTER TABLE cadastros.produto ADD CONSTRAINT produto_etiquetas_0132_ck CHECK (cardinality(etiquetas) <= 10);
  END IF;
END $$;

COMMENT ON COLUMN cadastros.produto.desconto_maximo_pct IS 'Percentual máximo de desconto comercial do produto em pontos-base (0 a 10000 = 0,00% a 100,00%; 0132, T-0218).';
COMMENT ON COLUMN cadastros.produto.etiquetas IS 'Etiquetas comerciais/catálogo do produto (até 10 itens; 0132, T-0218).';

-- =====================================================================================================================
-- 4. pedido.pedido — retorno operacional estruturado: posicao_operacional, criticas e itens_cortados (T-0220)
-- =====================================================================================================================

ALTER TABLE pedido.pedido ADD COLUMN IF NOT EXISTS posicao_operacional text;
ALTER TABLE pedido.pedido ADD COLUMN IF NOT EXISTS criticas jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE pedido.pedido ADD COLUMN IF NOT EXISTS itens_cortados jsonb NOT NULL DEFAULT '[]'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'pedido.pedido'::regclass AND conname = 'pedido_posicao_operacional_0132_ck') THEN
    ALTER TABLE pedido.pedido
      ADD CONSTRAINT pedido_posicao_operacional_0132_ck CHECK (
        posicao_operacional IS NULL
        OR posicao_operacional IN (
          'pendente',
          'bloqueado_credito',
          'bloqueado_comercial',
          'liberado',
          'em_separacao',
          'faturado_parcial',
          'faturado',
          'cancelado'
        )
      );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'pedido.pedido'::regclass AND conname = 'pedido_criticas_0132_ck') THEN
    ALTER TABLE pedido.pedido ADD CONSTRAINT pedido_criticas_0132_ck CHECK (jsonb_typeof(criticas) = 'array');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'pedido.pedido'::regclass AND conname = 'pedido_itens_cortados_0132_ck') THEN
    ALTER TABLE pedido.pedido ADD CONSTRAINT pedido_itens_cortados_0132_ck CHECK (jsonb_typeof(itens_cortados) = 'array');
  END IF;
END $$;

COMMENT ON COLUMN pedido.pedido.posicao_operacional IS 'Estágio operacional do pedido no ERP (pendente, bloqueado_credito, bloqueado_comercial, liberado, em_separacao, faturado_parcial, faturado, cancelado; 0132, T-0220).';
COMMENT ON COLUMN pedido.pedido.criticas IS 'Críticas estruturadas do pedido [{codigo, severidade, mensagem, sequencia_item?, registrado_em}] (0132, T-0220).';
COMMENT ON COLUMN pedido.pedido.itens_cortados IS 'Itens cortados no atendimento [{sequencia, produto_external_id, quantidade_pedida, quantidade_atendida, quantidade_cortada, motivo}] (0132, T-0220).';

GRANT UPDATE (posicao_operacional, criticas, itens_cortados) ON pedido.pedido TO macuxierp_app, macuxierp_worker;
