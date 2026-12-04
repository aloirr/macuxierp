-- 0122 — Fundação aditiva da API REST Central do Macuxi ERP (/v1/...; T-0168 Fase 1C, ADR 0027,
-- RF-INF-06..11, RN-INF-15..25). 100% aditiva (fase expand) e reexecutável: CREATE TABLE/INDEX IF NOT EXISTS,
-- CREATE OR REPLACE FUNCTION, DROP TRIGGER IF EXISTS + CREATE TRIGGER, INSERT ... ON CONFLICT DO NOTHING,
-- COMMENT ON e REVOKE/GRANT. Não altera nem remove cadastros.entrada_credencial, cadastros.entrada_lote ou
-- qualquer estrutura legada; a versão anterior da API continua rodando normalmente sobre este esquema.
--
-- Premissa de RLS do banco (docs/banco/README.md): toda tabela nova segue a Regra 5 (id, tenant_id,
-- created_at, updated_at, deleted_at, external_id) e chama controle.preparar_tabela(...) — ENABLE ROW LEVEL
-- SECURITY + política isolamento_tenant (app.tenant_id) + trigger tocar_updated_at + índice único
-- (tenant_id, external_id) + índice único (tenant_id, id), sem FORCE RLS para manter compatibilidade com
-- funções SECURITY DEFINER e migrações no admin sem superusuário (DBaaS / porta 5433).
--
-- Conteúdo (ADR 0027 §4, §6, §7, §9.1–§9.2):
--   1. plataforma.api_credencial (+ gatilhos de segurança, plataforma.api_autenticar e backfill idempotente
--      de cadastros.entrada_credencial com chave_cifrada = NULL conforme RN-CORE-42);
--   2. plataforma.api_webhook (+ gatilho de limpeza de segredo anterior e plataforma.worker_webhook_segredos);
--   3. plataforma.api_webhook_entrega (outbox/fila de entregas com worker_global e índices do worker/DLQ);
--   4. Índices delta (tenant_id, updated_at, id) nas tabelas dos 14 recursos da API REST.
--   Nota: Idempotency-Key reutiliza plataforma.idempotencia (0002_plataforma.sql, RN-INF-17).

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------
-- Funções auxiliares de validação de escopos e eventos públicos (usadas em CHECKs)
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION plataforma.api_escopos_validos(p_escopos text[]) RETURNS boolean
  LANGUAGE sql IMMUTABLE
  SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT p_escopos IS NOT NULL
    AND coalesce(array_ndims(p_escopos) = 1, false)
    AND cardinality(p_escopos) >= 1
    AND array_position(p_escopos, NULL) IS NULL
    AND p_escopos <@ ARRAY[
      -- Grupo A — 10 recursos de Cadastros (ler, escrever, lote, webhook = 40 escopos)
      'filiais:ler', 'filiais:escrever', 'filiais:lote', 'filiais:webhook',
      'vendedores:ler', 'vendedores:escrever', 'vendedores:lote', 'vendedores:webhook',
      'catalogo:ler', 'catalogo:escrever', 'catalogo:lote', 'catalogo:webhook',
      'formas-pagamento:ler', 'formas-pagamento:escrever', 'formas-pagamento:lote', 'formas-pagamento:webhook',
      'prazos-pagamento:ler', 'prazos-pagamento:escrever', 'prazos-pagamento:lote', 'prazos-pagamento:webhook',
      'produtos:ler', 'produtos:escrever', 'produtos:lote', 'produtos:webhook',
      'precos:ler', 'precos:escrever', 'precos:lote', 'precos:webhook',
      'estoque:ler', 'estoque:escrever', 'estoque:lote', 'estoque:webhook',
      'clientes:ler', 'clientes:escrever', 'clientes:lote', 'clientes:webhook',
      'enderecos:ler', 'enderecos:escrever', 'enderecos:lote', 'enderecos:webhook',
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
  'Validação de CHECK (0122, ADR 0027 §6, RN-INF-16, RN-INF-19): exige array 1D não vazio, sem nulos/duplicatas e estritamente contido na matriz fechada dos 51 escopos válidos (ESCOPOS_API_REST_VALIDOS).';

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
      'cadastros.cliente_endereco.alterado@v1',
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
  'Validação de CHECK (0122, ADR 0027 §7.1, RN-INF-23): exige array 1D não vazio, sem nulos/duplicatas, no formato @v[1-9][0-9]* e contido na lista fechada dos 19 eventos públicos de domínio (exclui o sintético plataforma.webhook.teste@v1).';

REVOKE ALL ON FUNCTION
  plataforma.api_escopos_validos(text[]),
  plataforma.api_eventos_validos(text[])
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
  plataforma.api_escopos_validos(text[]),
  plataforma.api_eventos_validos(text[])
  TO macuxierp_app, macuxierp_worker, macuxierp_config;

-- ---------------------------------------------------------------------------------------------------------------
-- 1. plataforma.api_credencial — credencial unificada da API REST Central (/v1/...)
-- ---------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS plataforma.api_credencial (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES plataforma.tenant (id),
  conector_id text COLLATE "C" NOT NULL CONSTRAINT api_credencial_conector_id_ck
    CHECK (conector_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$'),
  nome text NOT NULL CONSTRAINT api_credencial_nome_ck
    CHECK (nome = btrim(nome) AND char_length(nome) BETWEEN 1 AND 80 AND nome !~ '[[:cntrl:]]'),
  chave_hmac bytea NOT NULL CONSTRAINT api_credencial_chave_hmac_ck
    CHECK (length(chave_hmac) = 32),
  chave_prefixo text NOT NULL CONSTRAINT api_credencial_chave_prefixo_ck
    CHECK (chave_prefixo ~ '^[A-Za-z0-9_-]{8}$'),
  chave_cifrada bytea CONSTRAINT api_credencial_chave_cifrada_ck
    CHECK (chave_cifrada IS NULL OR length(chave_cifrada) > 28),
  chave_mestra_versao integer CONSTRAINT api_credencial_chave_mestra_versao_ck
    CHECK (chave_mestra_versao IS NULL OR chave_mestra_versao >= 1),
  escopos text[] NOT NULL CONSTRAINT api_credencial_escopos_ck
    CHECK (plataforma.api_escopos_validos(escopos)),
  ativo boolean NOT NULL DEFAULT true,
  substituida_em timestamptz(3),
  revogada_em timestamptz(3),
  ultimo_uso_em timestamptz(3),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  external_id text CHECK (length(external_id) <= 200),
  CONSTRAINT api_credencial_cifrada_versao_ck CHECK (
    chave_cifrada IS NULL OR chave_mestra_versao IS NOT NULL
  ),
  CONSTRAINT api_credencial_cifrada_so_ativa CHECK (
    chave_cifrada IS NULL OR (ativo = true AND substituida_em IS NULL AND revogada_em IS NULL AND deleted_at IS NULL)
  ),
  CONSTRAINT api_credencial_inativa_coerente CHECK (
    (substituida_em IS NULL AND revogada_em IS NULL AND deleted_at IS NULL) OR ativo = false
  )
);

SELECT controle.preparar_tabela('plataforma.api_credencial');

CREATE UNIQUE INDEX IF NOT EXISTS api_credencial_conector_ativo_uq
  ON plataforma.api_credencial (conector_id)
  WHERE ativo = true AND substituida_em IS NULL AND revogada_em IS NULL AND deleted_at IS NULL;

-- RF-INF-06 / ADR 0027 §1: nome único entre credenciais ativas da empresa (permite rotação do mesmo conector e reuso após revogação).
CREATE UNIQUE INDEX IF NOT EXISTS api_credencial_tenant_nome_ativo_uq
  ON plataforma.api_credencial (tenant_id, lower(btrim(nome)))
  WHERE ativo = true AND substituida_em IS NULL AND revogada_em IS NULL AND deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS api_credencial_conector_tenant_idx
  ON plataforma.api_credencial (conector_id, tenant_id);

CREATE INDEX IF NOT EXISTS api_credencial_tenant_ativo_idx
  ON plataforma.api_credencial (tenant_id, ativo, created_at DESC)
  WHERE deleted_at IS NULL;

COMMENT ON TABLE plataforma.api_credencial IS
  'Credencial unificada da API REST Central /v1/... (0122, T-0168, ADR 0027 §1, §6 e §9.1, RF-INF-06, RN-INF-15/16/21): guarda apenas HMAC-SHA256(pepper, chave) em chave_hmac (32 bytes), prefixo (8) e cópia AES-256-GCM opcional em chave_cifrada (subchave api.credencial.copia@v1, RN-CORE-42). Escopos granulares por recurso em escopos text[]. Nenhum papel da aplicação lê chave_hmac ou chave_cifrada diretamente.';
COMMENT ON COLUMN plataforma.api_credencial.conector_id IS
  'Identificador externo do conector enviado no cabeçalho X-Macuxi-Conector-Id (preso ao primeiro tenant que o usou).';
COMMENT ON COLUMN plataforma.api_credencial.chave_hmac IS
  'HMAC-SHA256(MACUXIERP_PEPPER_ENTRADA, chave) em 32 bytes; imutável por gatilho (troca = credencial nova).';
COMMENT ON COLUMN plataforma.api_credencial.chave_cifrada IS
  'Cópia AES-256-GCM opcional para RN-CORE-42 (nonce 12 + cifrado + tag 16, subchave api.credencial.copia@v1); nasce no INSERT e só pode ser anulada ao inativar/substituir/revogar/excluir. Nula no backfill de cadastros.entrada_credencial ("Troque uma vez para poder copiar depois.").';
COMMENT ON COLUMN plataforma.api_credencial.chave_mestra_versao IS
  'Versão da chave mestra usada em chave_cifrada (>= 1 quando chave_cifrada não for nula; nula quando sem cópia cifrada).';

-- Gatilhos de segurança de plataforma.api_credencial (espelhando 0071 + 0095)
CREATE OR REPLACE FUNCTION plataforma.api_credencial_conector_tenant_unico() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  -- serializa o uso do conector_id na plataforma (espelhando 0071_cadastros_entrada.sql)
  PERFORM pg_advisory_xact_lock(hashtextextended('plataforma.api_credencial/' || NEW.conector_id, 0));

  IF EXISTS (
    SELECT 1
      FROM plataforma.api_credencial c
     WHERE c.conector_id = NEW.conector_id
       AND c.tenant_id <> NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'conector_id da credencial já usado em outra empresa'
      USING ERRCODE = 'check_violation', DETAIL = 'conector_em_uso';
  END IF;
  RETURN NEW;
END $$;

COMMENT ON FUNCTION plataforma.api_credencial_conector_tenant_unico() IS
  'Gatilho BEFORE INSERT/UPDATE OF conector_id em plataforma.api_credencial (0122, ADR 0027 §9.1): serializa por pg_advisory_xact_lock e mantém conector_id preso ao primeiro tenant que o utilizou (23514 conector_em_uso).';

DROP TRIGGER IF EXISTS api_credencial_conector_tenant_unico ON plataforma.api_credencial;
CREATE TRIGGER api_credencial_conector_tenant_unico
  BEFORE INSERT OR UPDATE OF conector_id ON plataforma.api_credencial
  FOR EACH ROW EXECUTE FUNCTION plataforma.api_credencial_conector_tenant_unico();

CREATE OR REPLACE FUNCTION plataforma.api_credencial_hmac_imutavel() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  IF NEW.chave_hmac IS DISTINCT FROM OLD.chave_hmac THEN
    RAISE EXCEPTION 'plataforma.api_credencial: chave_hmac é imutável (troca = credencial nova)'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;

COMMENT ON FUNCTION plataforma.api_credencial_hmac_imutavel() IS
  'Gatilho BEFORE UPDATE OF chave_hmac em plataforma.api_credencial (0122, ADR 0027 §9.1): recusa (42501) alteração de chave_hmac; rotação exige nova linha.';

DROP TRIGGER IF EXISTS api_credencial_hmac_imutavel ON plataforma.api_credencial;
CREATE TRIGGER api_credencial_hmac_imutavel
  BEFORE UPDATE OF chave_hmac ON plataforma.api_credencial
  FOR EACH ROW EXECUTE FUNCTION plataforma.api_credencial_hmac_imutavel();

CREATE OR REPLACE FUNCTION plataforma.api_credencial_cifrada_so_anula() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  IF NEW.chave_cifrada IS NOT NULL AND NEW.chave_cifrada IS DISTINCT FROM OLD.chave_cifrada THEN
    RAISE EXCEPTION 'plataforma.api_credencial: chave_cifrada só pode ser anulada (troca = credencial nova)'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;

COMMENT ON FUNCTION plataforma.api_credencial_cifrada_so_anula() IS
  'Gatilho BEFORE UPDATE OF chave_cifrada em plataforma.api_credencial (0122, ADR 0027 §9.1, RN-CORE-42): recusa (42501) gravar novo valor não nulo em chave_cifrada por UPDATE.';

DROP TRIGGER IF EXISTS api_credencial_cifrada_so_anula ON plataforma.api_credencial;
CREATE TRIGGER api_credencial_cifrada_so_anula
  BEFORE UPDATE OF chave_cifrada ON plataforma.api_credencial
  FOR EACH ROW EXECUTE FUNCTION plataforma.api_credencial_cifrada_so_anula();

CREATE OR REPLACE FUNCTION plataforma.api_credencial_anula_ao_sair() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  IF NEW.substituida_em IS NOT NULL OR NEW.revogada_em IS NOT NULL OR NEW.deleted_at IS NOT NULL THEN
    NEW.ativo := false;
    NEW.chave_cifrada := NULL;
    NEW.chave_mestra_versao := NULL;
  ELSIF NEW.ativo = false THEN
    NEW.chave_cifrada := NULL;
    NEW.chave_mestra_versao := NULL;
  END IF;
  RETURN NEW;
END $$;

COMMENT ON FUNCTION plataforma.api_credencial_anula_ao_sair() IS
  'Gatilho BEFORE UPDATE em plataforma.api_credencial (0122, ADR 0027 §9.1, RN-INF-21): ao inativar, substituir, revogar ou excluir, força ativo = false e anula chave_cifrada e chave_mestra_versao na mesma transação.';

DROP TRIGGER IF EXISTS api_credencial_anula_ao_sair ON plataforma.api_credencial;
CREATE TRIGGER api_credencial_anula_ao_sair
  BEFORE UPDATE OF ativo, substituida_em, revogada_em, deleted_at ON plataforma.api_credencial
  FOR EACH ROW EXECUTE FUNCTION plataforma.api_credencial_anula_ao_sair();

-- Autenticação de máquina sem tenant (EXECUTE exclusivo de macuxierp_app)
CREATE OR REPLACE FUNCTION plataforma.api_autenticar(p_conector_id text)
  RETURNS TABLE (tenant_id uuid, credencial_id uuid, chave_hmac text, escopos text[])
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT c.tenant_id, c.id, encode(c.chave_hmac, 'hex'), c.escopos
    FROM plataforma.api_credencial c
    JOIN plataforma.tenant t ON t.id = c.tenant_id
   WHERE c.conector_id = p_conector_id
     AND c.ativo = true
     AND c.substituida_em IS NULL
     AND c.revogada_em IS NULL
     AND c.deleted_at IS NULL
     AND plataforma.empresa_visivel(t)
$$;

COMMENT ON FUNCTION plataforma.api_autenticar(text) IS
  'API REST Central /v1/... (0122, ADR 0027 §9.2, RN-INF-15): roda antes do tenant (sem app.tenant_id). Para p_conector_id (X-Macuxi-Conector-Id), devolve tenant_id, credencial_id, chave_hmac (hex minúsculo, 64) e escopos da credencial ativa de empresa visível — nunca chave_cifrada. EXECUTE exclusivo de macuxierp_app.';

-- Backfill idempotente de cadastros.entrada_credencial (se existir) preservando IDs, aplicando escopos F2 (RN-INF-25)
-- e gravando chave_cifrada = NULL / chave_mestra_versao = NULL (RN-CORE-42: entrada usa HKDF entrada.credencial.copia@v1).
DO $backfill$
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
    'clientes:ler', 'clientes:escrever', 'clientes:lote',
    'enderecos:ler', 'enderecos:escrever', 'enderecos:lote'
  ]::text[];
BEGIN
  IF to_regclass('cadastros.entrada_credencial') IS NOT NULL THEN
    WITH origem AS (
      SELECT
        c.id,
        c.tenant_id,
        c.conector_id::text AS conector_id,
        coalesce(
          nullif(btrim(regexp_replace(coalesce(c.nome, ''), '[[:cntrl:]]', '', 'g')), ''),
          left('Integração de entrada · ' || c.conector_id::text, 80)
        ) AS nome_base,
        c.chave_hmac,
        c.chave_prefixo,
        (c.substituida_em IS NULL AND c.revogada_em IS NULL AND c.deleted_at IS NULL) AS ativo,
        c.ultimo_uso_em,
        c.substituida_em,
        c.revogada_em,
        c.created_at,
        c.updated_at,
        c.deleted_at,
        c.external_id
      FROM cadastros.entrada_credencial c
    ),
    numerada AS (
      SELECT
        o.*,
        CASE
          WHEN o.ativo THEN row_number() OVER (
            PARTITION BY o.tenant_id, o.ativo, lower(btrim(o.nome_base))
            ORDER BY o.created_at ASC, o.id ASC
          )
          ELSE 1
        END AS rn_nome_ativo
      FROM origem o
    )
    INSERT INTO plataforma.api_credencial (
      id, tenant_id, conector_id, nome, chave_hmac, chave_prefixo, chave_cifrada, chave_mestra_versao,
      escopos, ativo, substituida_em, revogada_em, ultimo_uso_em,
      created_at, updated_at, deleted_at, external_id
    )
    SELECT
      n.id,
      n.tenant_id,
      n.conector_id,
      CASE
        WHEN n.rn_nome_ativo = 1 THEN n.nome_base
        ELSE left(n.nome_base, 80 - char_length(' · ' || left(n.conector_id, 24))) || ' · ' || left(n.conector_id, 24)
      END,
      n.chave_hmac,
      n.chave_prefixo,
      NULL::bytea,
      NULL::integer,
      v_escopos_f2,
      n.ativo,
      n.substituida_em,
      n.revogada_em,
      n.ultimo_uso_em,
      n.created_at,
      n.updated_at,
      n.deleted_at,
      n.external_id
    FROM numerada n
    ON CONFLICT DO NOTHING;
  END IF;
END $backfill$;

-- ---------------------------------------------------------------------------------------------------------------
-- 2. plataforma.api_webhook — assinaturas de webhooks por credencial da API REST
-- ---------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS plataforma.api_webhook (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES plataforma.tenant (id),
  credencial_id uuid NOT NULL,
  url text NOT NULL CONSTRAINT api_webhook_url_ck
    CHECK (url ~ '^https?://' AND char_length(url) <= 500 AND url !~ '[[:cntrl:][:space:]]'),
  eventos text[] NOT NULL CONSTRAINT api_webhook_eventos_ck
    CHECK (plataforma.api_eventos_validos(eventos)),
  segredo_cifrado bytea NOT NULL CONSTRAINT api_webhook_segredo_cifrado_ck
    CHECK (length(segredo_cifrado) > 28),
  segredo_anterior_cifrado bytea CONSTRAINT api_webhook_segredo_anterior_ck
    CHECK (segredo_anterior_cifrado IS NULL OR length(segredo_anterior_cifrado) > 28),
  rotacao_ate timestamptz(3),
  chave_mestra_versao integer NOT NULL DEFAULT 1 CONSTRAINT api_webhook_chave_mestra_versao_ck
    CHECK (chave_mestra_versao >= 1),
  ativo boolean NOT NULL DEFAULT true,
  falhas_consecutivas integer NOT NULL DEFAULT 0 CONSTRAINT api_webhook_falhas_consecutivas_ck
    CHECK (falhas_consecutivas >= 0),
  pausado_em timestamptz(3),
  ultimo_envio_em timestamptz(3),
  ultimo_http integer CONSTRAINT api_webhook_ultimo_http_ck
    CHECK (ultimo_http IS NULL OR ultimo_http BETWEEN 100 AND 599),
  ultima_latencia_ms integer CONSTRAINT api_webhook_ultima_latencia_ms_ck
    CHECK (ultima_latencia_ms IS NULL OR ultima_latencia_ms >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  external_id text CHECK (length(external_id) <= 200),
  CONSTRAINT api_webhook_segredo_anterior_par_ck CHECK (
    (segredo_anterior_cifrado IS NULL) = (rotacao_ate IS NULL)
  ),
  FOREIGN KEY (tenant_id, credencial_id) REFERENCES plataforma.api_credencial (tenant_id, id)
);

SELECT controle.preparar_tabela('plataforma.api_webhook');

CREATE INDEX IF NOT EXISTS api_webhook_tenant_credencial_idx
  ON plataforma.api_webhook (tenant_id, credencial_id)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS api_webhook_ativos_idx
  ON plataforma.api_webhook (tenant_id, ativo)
  WHERE ativo = true AND pausado_em IS NULL AND deleted_at IS NULL;

COMMENT ON TABLE plataforma.api_webhook IS
  'Assinatura de webhook vinculada a plataforma.api_credencial (0122, T-0168, ADR 0027 §7 e §9.1, RF-INF-09, RN-INF-23). Segredos cifrados com AES-256-GCM (subchave webhook.segredo@v1, AAD = tenant_id), com suporte a janela dupla de rotação de 24 h (rotacao_ate). Nenhum papel lê segredo_cifrado ou segredo_anterior_cifrado diretamente.';

CREATE OR REPLACE FUNCTION plataforma.api_webhook_limpar_segredo_anterior() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  IF NEW.ativo = false OR NEW.deleted_at IS NOT NULL THEN
    NEW.segredo_anterior_cifrado := NULL;
    NEW.rotacao_ate := NULL;
  END IF;
  RETURN NEW;
END $$;

COMMENT ON FUNCTION plataforma.api_webhook_limpar_segredo_anterior() IS
  'Gatilho BEFORE UPDATE em plataforma.api_webhook (0122, ADR 0027 §9.1): ao desativar ou excluir assinatura, limpa segredo_anterior_cifrado e rotacao_ate.';

DROP TRIGGER IF EXISTS api_webhook_limpar_segredo_anterior ON plataforma.api_webhook;
CREATE TRIGGER api_webhook_limpar_segredo_anterior
  BEFORE UPDATE OF ativo, deleted_at ON plataforma.api_webhook
  FOR EACH ROW EXECUTE FUNCTION plataforma.api_webhook_limpar_segredo_anterior();

-- Leitura dos segredos cifrados exclusiva do worker de webhooks (SELECT leve; só trava e limpa quando expirado)
CREATE OR REPLACE FUNCTION plataforma.worker_webhook_segredos(p_tenant_id uuid, p_webhook_id uuid)
  RETURNS TABLE (
    segredo_cifrado bytea,
    segredo_anterior_cifrado bytea,
    rotacao_ate timestamptz(3),
    chave_mestra_versao integer
  )
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_w plataforma.api_webhook;
BEGIN
  SELECT * INTO v_w
    FROM plataforma.api_webhook w
   WHERE w.tenant_id = p_tenant_id
     AND w.id = p_webhook_id
     AND w.ativo = true
     AND w.pausado_em IS NULL
     AND w.deleted_at IS NULL;

  IF v_w.id IS NULL THEN
    RETURN;
  END IF;

  IF v_w.segredo_anterior_cifrado IS NOT NULL AND v_w.rotacao_ate <= now() THEN
    SELECT * INTO v_w
      FROM plataforma.api_webhook w
     WHERE w.tenant_id = p_tenant_id
       AND w.id = p_webhook_id
       AND w.ativo = true
       AND w.pausado_em IS NULL
       AND w.deleted_at IS NULL
     FOR UPDATE;

    IF v_w.id IS NULL THEN
      RETURN;
    END IF;

    IF v_w.segredo_anterior_cifrado IS NOT NULL AND v_w.rotacao_ate <= now() THEN
      UPDATE plataforma.api_webhook
         SET segredo_anterior_cifrado = NULL,
             rotacao_ate = NULL
       WHERE tenant_id = p_tenant_id AND id = v_w.id;
      v_w.segredo_anterior_cifrado := NULL;
      v_w.rotacao_ate := NULL;
    END IF;
  END IF;

  segredo_cifrado := v_w.segredo_cifrado;
  segredo_anterior_cifrado := v_w.segredo_anterior_cifrado;
  rotacao_ate := v_w.rotacao_ate;
  chave_mestra_versao := v_w.chave_mestra_versao;
  RETURN NEXT;
END $$;

COMMENT ON FUNCTION plataforma.worker_webhook_segredos(uuid, uuid) IS
  'Worker de webhooks (0122, ADR 0027 §7.2 e §9.2, RN-INF-23): único ponto de leitura de segredo_cifrado e segredo_anterior_cifrado de uma assinatura ativa. Usa SELECT sem lock no caminho normal e só adquire FOR UPDATE para anular segredo_anterior_cifrado quando rotacao_ate <= now(). EXECUTE exclusivo de macuxierp_worker.';

-- ---------------------------------------------------------------------------------------------------------------
-- 3. plataforma.api_webhook_entrega — outbox/fila de entregas de webhooks e DLQ
-- ---------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS plataforma.api_webhook_entrega (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES plataforma.tenant (id),
  webhook_id uuid NOT NULL,
  evento_id uuid NOT NULL,
  evento_nome text NOT NULL CONSTRAINT api_webhook_entrega_evento_nome_ck
    CHECK (
      evento_nome ~ '^[a-z][a-z0-9_-]*\.[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*@v[1-9][0-9]*$'
      AND (
        evento_nome = 'plataforma.webhook.teste@v1'
        OR plataforma.api_eventos_validos(ARRAY[evento_nome])
      )
    ),
  payload jsonb CONSTRAINT api_webhook_entrega_payload_ck
    CHECK (payload IS NULL OR jsonb_typeof(payload) = 'object'),
  estado text NOT NULL DEFAULT 'pendente' CONSTRAINT api_webhook_entrega_estado_ck
    CHECK (estado IN ('pendente', 'entregando', 'entregue', 'dlq')),
  tentativas integer NOT NULL DEFAULT 0 CONSTRAINT api_webhook_entrega_tentativas_ck
    CHECK (tentativas >= 0),
  proxima_tentativa_em timestamptz(3) NOT NULL DEFAULT now(),
  ultimo_http integer CONSTRAINT api_webhook_entrega_ultimo_http_ck
    CHECK (ultimo_http IS NULL OR ultimo_http BETWEEN 100 AND 599),
  ultimo_erro_codigo text CONSTRAINT api_webhook_entrega_ultimo_erro_codigo_ck
    CHECK (ultimo_erro_codigo IS NULL OR ultimo_erro_codigo ~ '^[A-Z0-9_.:-]{1,64}$'),
  entregue_em timestamptz(3),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  external_id text CHECK (length(external_id) <= 200),
  CONSTRAINT api_webhook_entrega_entregue_em_ck CHECK (
    (estado = 'entregue') = (entregue_em IS NOT NULL)
  ),
  FOREIGN KEY (tenant_id, webhook_id) REFERENCES plataforma.api_webhook (tenant_id, id)
);

SELECT controle.preparar_tabela('plataforma.api_webhook_entrega');
SELECT controle.worker_global('plataforma.api_webhook_entrega');

CREATE UNIQUE INDEX IF NOT EXISTS api_webhook_entrega_dedup_uq
  ON plataforma.api_webhook_entrega (tenant_id, webhook_id, evento_id);

CREATE INDEX IF NOT EXISTS api_webhook_entrega_fila_worker_idx
  ON plataforma.api_webhook_entrega (estado, proxima_tentativa_em, id)
  WHERE estado = 'pendente' AND deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS api_webhook_entrega_webhook_recentes_idx
  ON plataforma.api_webhook_entrega (tenant_id, webhook_id, created_at DESC, id DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS api_webhook_entrega_dlq_idx
  ON plataforma.api_webhook_entrega (tenant_id, webhook_id, updated_at DESC)
  WHERE estado = 'dlq' AND deleted_at IS NULL;

COMMENT ON TABLE plataforma.api_webhook_entrega IS
  'Fila/outbox de entregas de webhooks (0122, T-0168, ADR 0027 §7 e §9.1, RN-INF-23): deduplicada por (tenant_id, webhook_id, evento_id), estados pendente|entregando|entregue|dlq, ultimo_erro_codigo técnico enxuto sem PII e payload anulável após entrega ou retenção LGPD. worker_global permite ao worker varrer entregas vencidas entre tenants via FOR UPDATE SKIP LOCKED.';

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Índices delta (tenant_id, updated_at, id) nos 14 recursos da API REST (ADR 0027 §4 e §9.1)
--    Incluem linhas com deleted_at IS NOT NULL para sincronização delta com incluir_inativos=true (RN-INF-18).
-- ---------------------------------------------------------------------------------------------------------------

-- Grupo A — Cadastros (10 recursos)
CREATE INDEX IF NOT EXISTS filial_delta_idx
  ON cadastros.filial (tenant_id, updated_at, id);
CREATE INDEX IF NOT EXISTS vendedor_delta_idx
  ON cadastros.vendedor (tenant_id, updated_at, id);
CREATE INDEX IF NOT EXISTS catalogo_no_delta_idx
  ON cadastros.catalogo_no (tenant_id, updated_at, id);
CREATE INDEX IF NOT EXISTS condicao_pagamento_delta_idx
  ON cadastros.condicao_pagamento (tenant_id, updated_at, id);
CREATE INDEX IF NOT EXISTS entrada_forma_delta_idx
  ON cadastros.entrada_forma (tenant_id, updated_at, id);
CREATE INDEX IF NOT EXISTS produto_delta_idx
  ON cadastros.produto (tenant_id, updated_at, id);
CREATE INDEX IF NOT EXISTS produto_unidade_delta_idx
  ON cadastros.produto_unidade (tenant_id, updated_at, id);
CREATE INDEX IF NOT EXISTS produto_referencia_delta_idx
  ON cadastros.produto_referencia (tenant_id, updated_at, id);
CREATE INDEX IF NOT EXISTS produto_oferece_junto_delta_idx
  ON cadastros.produto_oferece_junto (tenant_id, updated_at, id);
CREATE INDEX IF NOT EXISTS tabela_preco_delta_idx
  ON cadastros.tabela_preco (tenant_id, updated_at, id);
CREATE INDEX IF NOT EXISTS tabela_preco_item_delta_idx
  ON cadastros.tabela_preco_item (tenant_id, updated_at, id);
CREATE INDEX IF NOT EXISTS estoque_saldo_delta_idx
  ON cadastros.estoque_saldo (tenant_id, updated_at, id);
CREATE INDEX IF NOT EXISTS cliente_delta_idx
  ON cadastros.cliente (tenant_id, updated_at, id);
CREATE INDEX IF NOT EXISTS cliente_contato_delta_idx
  ON cadastros.cliente_contato (tenant_id, updated_at, id);
CREATE INDEX IF NOT EXISTS cliente_endereco_delta_idx
  ON cadastros.cliente_endereco (tenant_id, updated_at, id);

-- Grupo B — Operacionais (4 recursos)
CREATE INDEX IF NOT EXISTS pedido_delta_idx
  ON pedido.pedido (tenant_id, updated_at, id);
CREATE INDEX IF NOT EXISTS pedido_item_delta_idx
  ON pedido.pedido_item (tenant_id, updated_at, id);
CREATE INDEX IF NOT EXISTS cliente_recebido_delta_idx
  ON integracao_fdv.cliente_recebido (tenant_id, updated_at, id);
CREATE INDEX IF NOT EXISTS titulo_delta_idx
  ON faturamento.titulo (tenant_id, updated_at, id);
CREATE INDEX IF NOT EXISTS titulo_baixa_delta_idx
  ON faturamento.titulo_baixa (tenant_id, updated_at, id);
CREATE INDEX IF NOT EXISTS nota_delta_idx
  ON faturamento.nota (tenant_id, updated_at, id);
CREATE INDEX IF NOT EXISTS nota_item_delta_idx
  ON faturamento.nota_item (tenant_id, updated_at, id);
CREATE INDEX IF NOT EXISTS nota_evento_delta_idx
  ON faturamento.nota_evento (tenant_id, updated_at, id);

-- ---------------------------------------------------------------------------------------------------------------
-- 5. Privilégios mínimos (ADR 0012 e ADR 0027 §9.2; nada para PUBLIC; nenhum papel lê segredos; macuxierp_config
--    atua exclusivamente via funções SECURITY DEFINER de lista fechada, sem GRANT direto em tabela).
-- ---------------------------------------------------------------------------------------------------------------
REVOKE ALL ON TABLE
  plataforma.api_credencial,
  plataforma.api_webhook,
  plataforma.api_webhook_entrega
  FROM PUBLIC;

REVOKE ALL ON FUNCTION
  plataforma.api_credencial_conector_tenant_unico(),
  plataforma.api_credencial_hmac_imutavel(),
  plataforma.api_credencial_cifrada_so_anula(),
  plataforma.api_credencial_anula_ao_sair(),
  plataforma.api_autenticar(text),
  plataforma.api_webhook_limpar_segredo_anterior(),
  plataforma.worker_webhook_segredos(uuid, uuid)
  FROM PUBLIC;

GRANT EXECUTE ON FUNCTION plataforma.api_autenticar(text) TO macuxierp_app;
GRANT EXECUTE ON FUNCTION plataforma.worker_webhook_segredos(uuid, uuid) TO macuxierp_worker;

-- plataforma.api_credencial: resumo sem chave_hmac nem chave_cifrada; app atualiza apenas ultimo_uso_em.
GRANT SELECT (
  id, tenant_id, conector_id, nome, chave_prefixo, chave_mestra_versao, escopos, ativo,
  substituida_em, revogada_em, ultimo_uso_em, created_at, updated_at, deleted_at, external_id
) ON plataforma.api_credencial TO macuxierp_app, macuxierp_worker, macuxierp_leitura;
GRANT UPDATE (ultimo_uso_em) ON plataforma.api_credencial TO macuxierp_app;

-- plataforma.api_webhook: metadados sem segredo_cifrado nem segredo_anterior_cifrado; worker atualiza telemetria/pausa.
GRANT SELECT (
  id, tenant_id, credencial_id, url, eventos, rotacao_ate, chave_mestra_versao,
  ativo, falhas_consecutivas, pausado_em, ultimo_envio_em, ultimo_http, ultima_latencia_ms,
  created_at, updated_at, deleted_at, external_id
) ON plataforma.api_webhook TO macuxierp_app, macuxierp_worker, macuxierp_leitura;
GRANT UPDATE (
  falhas_consecutivas, pausado_em, ultimo_envio_em, ultimo_http, ultima_latencia_ms
) ON plataforma.api_webhook TO macuxierp_worker;

-- plataforma.api_webhook_entrega: app lê/insere e reprocessa DLQ no tenant (zera tentativas/erro/http); worker processa
-- fila global e reprocessa DLQ; /config (macuxierp_config) atua via funções SECURITY DEFINER (ADR 0012 / ADR 0027 §9.2);
-- leitura vê metadados sem payload.
GRANT SELECT, INSERT ON plataforma.api_webhook_entrega TO macuxierp_app;
GRANT UPDATE (
  estado, tentativas, proxima_tentativa_em, ultimo_http, ultimo_erro_codigo
) ON plataforma.api_webhook_entrega TO macuxierp_app;
GRANT SELECT, INSERT ON plataforma.api_webhook_entrega TO macuxierp_worker;
GRANT UPDATE (
  estado, tentativas, proxima_tentativa_em, ultimo_http, ultimo_erro_codigo, entregue_em, payload
) ON plataforma.api_webhook_entrega TO macuxierp_worker;
GRANT SELECT (
  id, tenant_id, webhook_id, evento_id, evento_nome, estado, tentativas, proxima_tentativa_em,
  ultimo_http, ultimo_erro_codigo, entregue_em, created_at, updated_at, deleted_at, external_id
) ON plataforma.api_webhook_entrega TO macuxierp_leitura;
