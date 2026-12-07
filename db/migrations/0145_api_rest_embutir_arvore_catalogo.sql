-- 0145 — Remoção do recurso REST `catalogo` da matriz fechada de escopos e eventos da API REST v1
-- (árvore de catálogo passa a trafegar embutida em `/v1/produtos`).
-- 100% idempotente e reexecutável: sanitização condicional de registros existentes + CREATE OR REPLACE FUNCTION
-- + COMMENT ON. NÃO remove nem altera a tabela `cadastros.catalogo_no`, que continua existindo no banco para
-- navegação rápida por pastas/subpastas.

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Sanitização prévia de credenciais e webhooks já gravados com escopos/eventos de `catalogo`
-- ---------------------------------------------------------------------------------------------------------------
UPDATE plataforma.api_credencial
   SET escopos = CASE
     WHEN coalesce(cardinality(ARRAY(
       SELECT e FROM unnest(escopos) AS e WHERE e NOT LIKE 'catalogo:%'
     )), 0) >= 1 THEN
       ARRAY(SELECT e FROM unnest(escopos) AS e WHERE e NOT LIKE 'catalogo:%')
     ELSE
       ARRAY['produtos:ler']::text[]
   END
 WHERE EXISTS (SELECT 1 FROM unnest(escopos) AS e WHERE e LIKE 'catalogo:%');

UPDATE plataforma.api_webhook
   SET eventos = CASE
     WHEN coalesce(cardinality(ARRAY(
       SELECT e FROM unnest(eventos) AS e WHERE e <> 'cadastros.catalogo_no.alterado@v1'
     )), 0) >= 1 THEN
       ARRAY(SELECT e FROM unnest(eventos) AS e WHERE e <> 'cadastros.catalogo_no.alterado@v1')
     ELSE
       ARRAY['cadastros.produto.alterado@v1']::text[]
   END
 WHERE 'cadastros.catalogo_no.alterado@v1' = ANY(eventos);

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Matriz fechada atualizada: 43 escopos (12 recursos) e 17 eventos públicos de domínio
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
      -- Grupo A — 8 recursos de Cadastros (endereços em /v1/clientes; árvore de catálogo e Caixa Master em /v1/produtos)
      'filiais:ler', 'filiais:escrever', 'filiais:lote', 'filiais:webhook',
      'vendedores:ler', 'vendedores:escrever', 'vendedores:lote', 'vendedores:webhook',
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
  'Validação de CHECK (0145, ADR 0027 §6, RN-INF-16, RN-INF-19): exige array 1D não vazio, sem nulos/duplicatas e estritamente contido na matriz fechada dos 43 escopos válidos (12 recursos, sem enderecos nem catalogo).';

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
  'Validação de CHECK (0145, ADR 0027 §7.1, RN-INF-23): exige array 1D não vazio, sem nulos/duplicatas, no formato @v[1-9][0-9]* e contido na lista fechada dos 17 eventos públicos de domínio (sem cadastros.cliente_endereco.alterado@v1 nem cadastros.catalogo_no.alterado@v1).';

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Atualiza o helper de espelhamento legado (0124/0129) para não incluir mais escopos de `catalogo:*`
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION cadastros.entrada_credencial_inserir_api(r cadastros.entrada_credencial) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_escopos_f2 text[] := ARRAY[
    'filiais:ler', 'filiais:escrever', 'filiais:lote',
    'vendedores:ler', 'vendedores:escrever', 'vendedores:lote',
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
  'Interna (0145, T-0168, ADR 0027): insere idempotentemente uma credencial legada de cadastros.entrada_credencial em plataforma.api_credencial preservando (id, tenant_id, conector_id), com chave_cifrada = NULL (RN-CORE-42) e os 24 escopos F2 (sem enderecos nem catalogo). Sem EXECUTE para PUBLIC nem papéis da aplicação.';
