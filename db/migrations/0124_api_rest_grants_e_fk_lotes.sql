-- 0124 — Grants da API REST Central (/v1/...) + carga completa de estoque + FK de cadastros.entrada_lote
-- apontando para plataforma.api_credencial (T-0168 Fase 3E, ADR 0027 §5.1, §6, §9.1–§9.2; RN-INF-15..25).
--
-- 100% aditiva e reexecutável:
--   1. integracao_fdv.cliente_recebido: concede INSERT e UPDATE por coluna a macuxierp_app para /v1/pre-cadastros,
--      mantendo payload fora do SELECT de macuxierp_app (LGPD, 0057) e preservando payload_expurgado_em e colunas
--      imutáveis protegidas contra UPDATE direto;
--   2. cadastros.entrada_forma: concede SELECT, INSERT e UPDATE (sob RLS, sem DELETE) a macuxierp_app para
--      /v1/formas-pagamento (repondo escrita unitária após 0075);
--   3. cadastros.estoque_saldo: concede UPDATE (deleted_at) a macuxierp_worker para inativação lógica na carga
--      completa (RN-INF-22), mantendo todas as demais colunas bloqueadas conforme 0030 (só quantidade e deleted_at);
--   4. cadastros.entrada_lote → plataforma.api_credencial: cria índice único (tenant_id, id, conector_id) em
--      plataforma.api_credencial, executa backfill idempotente de segurança de cadastros.entrada_credencial, troca
--      a FK de cadastros.entrada_lote para plataforma.api_credencial (tenant_id, id, conector_id) e instala gatilho
--      de transição em cadastros.entrada_credencial para manter compatibilidade total com /v1/entrada legado.

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------
-- 1. integracao_fdv.cliente_recebido — escrita de /v1/pre-cadastros por macuxierp_app (LGPD preservada)
-- ---------------------------------------------------------------------------------------------------------------
-- macuxierp_app mantém SELECT apenas nas 23 colunas da 0057 (NUNCA payload). INSERT permite receber pré-cadastros
-- via POST /v1/pre-cadastros; UPDATE por coluna espelha o escopo do worker (0057) somando external_id para
-- PATCH/DELETE /v1/pre-cadastros/:id (ex.: SET payload = NULL na aprovação sem referenciar payload no RHS, e
-- exclusão lógica em deleted_at). payload_expurgado_em continua exclusivo das funções SECURITY DEFINER de expurgo.
GRANT INSERT ON integracao_fdv.cliente_recebido TO macuxierp_app;
GRANT UPDATE (
  tentativas_fdv,
  situacao,
  motivo,
  erros,
  cliente_id,
  decidido_em,
  ultima_recusa_em,
  payload,
  vendedor_external_id,
  codigo_fdv,
  external_id,
  deleted_at
) ON integracao_fdv.cliente_recebido TO macuxierp_app;

-- ---------------------------------------------------------------------------------------------------------------
-- 2. cadastros.entrada_forma — escrita sob RLS para /v1/formas-pagamento por macuxierp_app
-- ---------------------------------------------------------------------------------------------------------------
-- Reabilita escrita controlada por RLS (sem DELETE nem TRUNCATE; exclusão lógica via deleted_at) após a 0075,
-- necessária aos endpoints unitários POST/PATCH/DELETE /v1/formas-pagamento da API REST Central.
GRANT SELECT, INSERT, UPDATE ON cadastros.entrada_forma TO macuxierp_app;

-- ---------------------------------------------------------------------------------------------------------------
-- 3. cadastros.estoque_saldo — UPDATE (deleted_at) para carga completa no worker (RN-INF-22)
-- ---------------------------------------------------------------------------------------------------------------
-- Mantém o bloqueio de UPDATE em nível de tabela da 0030 (apenas quantidade + deleted_at liberadas para
-- macuxierp_worker; filial_id, produto_id, tenant_id e demais colunas continuam recusadas com 42501).
GRANT UPDATE (deleted_at) ON cadastros.estoque_saldo TO macuxierp_worker;

-- ---------------------------------------------------------------------------------------------------------------
-- 4. FK de cadastros.entrada_lote compatível com plataforma.api_credencial (+ backfill e espelhamento de transição)
-- ---------------------------------------------------------------------------------------------------------------
-- Alvo da FK composta (tenant_id, credencial_id, conector_id) de cadastros.entrada_lote.
CREATE UNIQUE INDEX IF NOT EXISTS api_credencial_tenant_id_conector_uq
  ON plataforma.api_credencial (tenant_id, id, conector_id);

-- Helper interno: calcula nome válido (1..80, sem espaços nas pontas/controle) desambiguado contra credenciais
-- ativas do mesmo tenant em plataforma.api_credencial.
CREATE OR REPLACE FUNCTION cadastros.entrada_credencial_nome_api(
  p_tenant_id uuid,
  p_credencial_id uuid,
  p_conector_id text,
  p_nome text,
  p_ativo boolean
) RETURNS text
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_nome text := coalesce(
    nullif(btrim(regexp_replace(coalesce(p_nome, ''), '[[:cntrl:]]', '', 'g')), ''),
    left('Integração de entrada · ' || p_conector_id, 80)
  );
  v_sufixo text;
BEGIN
  IF p_ativo AND EXISTS (
    SELECT 1
      FROM plataforma.api_credencial x
     WHERE x.tenant_id = p_tenant_id
       AND x.id <> p_credencial_id
       AND lower(btrim(x.nome)) = lower(btrim(v_nome))
       AND x.ativo = true
       AND x.substituida_em IS NULL
       AND x.revogada_em IS NULL
       AND x.deleted_at IS NULL
  ) THEN
    v_sufixo := ' · ' || left(p_conector_id, 24);
    v_nome := btrim(left(v_nome, 80 - char_length(v_sufixo))) || v_sufixo;
    IF EXISTS (
      SELECT 1
        FROM plataforma.api_credencial x
       WHERE x.tenant_id = p_tenant_id
         AND x.id <> p_credencial_id
         AND lower(btrim(x.nome)) = lower(btrim(v_nome))
         AND x.ativo = true
         AND x.substituida_em IS NULL
         AND x.revogada_em IS NULL
         AND x.deleted_at IS NULL
    ) THEN
      v_sufixo := ' · ' || left(p_credencial_id::text, 8);
      v_nome := btrim(left(v_nome, 80 - char_length(v_sufixo))) || v_sufixo;
    END IF;
  END IF;
  RETURN v_nome;
END $$;

COMMENT ON FUNCTION cadastros.entrada_credencial_nome_api(uuid, uuid, text, text, boolean) IS
  'Interna (0124, T-0168): normaliza e desambigua o nome de credencial legada de cadastros.entrada_credencial para espelhamento em plataforma.api_credencial sem violar api_credencial_tenant_nome_ativo_uq. Sem EXECUTE para PUBLIC nem papéis da aplicação.';

-- Helper interno: insere uma linha de cadastros.entrada_credencial em plataforma.api_credencial (idempotente por id,
-- chave_cifrada = NULL conforme RN-CORE-42, escopos F2 conforme RN-INF-25).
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
    'clientes:ler', 'clientes:escrever', 'clientes:lote',
    'enderecos:ler', 'enderecos:escrever', 'enderecos:lote'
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
  'Interna (0124, T-0168, ADR 0027): insere idempotentemente uma credencial legada de cadastros.entrada_credencial em plataforma.api_credencial preservando (id, tenant_id, conector_id), com chave_cifrada = NULL (RN-CORE-42) e escopos F2 (RN-INF-25). Sem EXECUTE para PUBLIC nem papéis da aplicação.';

-- Gatilho de transição em cadastros.entrada_credencial: espelha novas credenciais e atualizações de estado/uso/nome
-- da tabela legada para plataforma.api_credencial, garantindo que lotes do fluxo legado satisfaçam a FK nova.
CREATE OR REPLACE FUNCTION cadastros.entrada_credencial_espelhar_api() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_ativo boolean := (NEW.substituida_em IS NULL AND NEW.revogada_em IS NULL AND NEW.deleted_at IS NULL);
  v_nome text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.nome IS DISTINCT FROM OLD.nome THEN
      v_nome := cadastros.entrada_credencial_nome_api(
        NEW.tenant_id, NEW.id, NEW.conector_id::text, NEW.nome, v_ativo
      );
    END IF;

    UPDATE plataforma.api_credencial a
       SET nome = CASE WHEN NEW.nome IS DISTINCT FROM OLD.nome THEN v_nome ELSE a.nome END,
           ativo = CASE WHEN NOT v_ativo THEN false ELSE a.ativo END,
           substituida_em = CASE
             WHEN NEW.substituida_em IS NOT NULL THEN coalesce(a.substituida_em, NEW.substituida_em)
             ELSE a.substituida_em
           END,
           revogada_em = CASE
             WHEN NEW.revogada_em IS NOT NULL THEN coalesce(a.revogada_em, NEW.revogada_em)
             ELSE a.revogada_em
           END,
           deleted_at = CASE
             WHEN NEW.deleted_at IS NOT NULL THEN coalesce(a.deleted_at, NEW.deleted_at)
             WHEN OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS NULL THEN NULL
             ELSE a.deleted_at
           END,
           ultimo_uso_em = CASE
             WHEN NEW.ultimo_uso_em IS NULL THEN a.ultimo_uso_em
             WHEN a.ultimo_uso_em IS NULL THEN NEW.ultimo_uso_em
             ELSE greatest(a.ultimo_uso_em, NEW.ultimo_uso_em)
           END
     WHERE a.tenant_id = NEW.tenant_id
       AND a.id = NEW.id;

    IF FOUND THEN
      RETURN NEW;
    END IF;
  END IF;

  PERFORM cadastros.entrada_credencial_inserir_api(NEW);
  RETURN NEW;
END $$;

COMMENT ON FUNCTION cadastros.entrada_credencial_espelhar_api() IS
  'Gatilho de transição AFTER INSERT/UPDATE em cadastros.entrada_credencial (0124, T-0168, ADR 0027): espelha credenciais legadas em plataforma.api_credencial com os mesmos (id, tenant_id, conector_id) e chave_cifrada = NULL (RN-CORE-42), mantendo compatibilidade da FK entrada_lote_api_credencial_fk durante a coexistência com /v1/entrada. Sem EXECUTE para PUBLIC nem papéis da aplicação.';

REVOKE ALL ON FUNCTION
  cadastros.entrada_credencial_nome_api(uuid, uuid, text, text, boolean),
  cadastros.entrada_credencial_inserir_api(cadastros.entrada_credencial),
  cadastros.entrada_credencial_espelhar_api()
  FROM PUBLIC;

-- Backfill idempotente de segurança: garante que toda credencial gravada em cadastros.entrada_credencial após a
-- 0122 exista em plataforma.api_credencial com os mesmos (id, tenant_id, conector_id) antes de trocar a FK.
DO $backfill_0124$
DECLARE
  r cadastros.entrada_credencial;
BEGIN
  IF to_regclass('cadastros.entrada_credencial') IS NULL THEN
    RETURN;
  END IF;

  FOR r IN
    SELECT c.*
      FROM cadastros.entrada_credencial c
     WHERE NOT EXISTS (
       SELECT 1 FROM plataforma.api_credencial a WHERE a.id = c.id
     )
     ORDER BY c.created_at ASC, c.id ASC
  LOOP
    PERFORM cadastros.entrada_credencial_inserir_api(r);
  END LOOP;
END $backfill_0124$;

-- Troca a FK de cadastros.entrada_lote: deixa de exigir cadastros.entrada_credencial e passa a apontar para
-- plataforma.api_credencial (tenant_id, id, conector_id), compatível com /v1/<recurso>/lotes e /v1/entrada legado.
DO $fk_entrada_lote$
DECLARE
  v_fk record;
BEGIN
  FOR v_fk IN
    SELECT c.conname
      FROM pg_constraint c
     WHERE c.conrelid = 'cadastros.entrada_lote'::regclass
       AND c.contype = 'f'
       AND c.confrelid = 'cadastros.entrada_credencial'::regclass
  LOOP
    EXECUTE format('ALTER TABLE cadastros.entrada_lote DROP CONSTRAINT %I', v_fk.conname);
  END LOOP;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint c
     WHERE c.conrelid = 'cadastros.entrada_lote'::regclass
       AND c.contype = 'f'
       AND c.conname = 'entrada_lote_api_credencial_fk'
  ) THEN
    ALTER TABLE cadastros.entrada_lote
      ADD CONSTRAINT entrada_lote_api_credencial_fk
      FOREIGN KEY (tenant_id, credencial_id, conector_id)
      REFERENCES plataforma.api_credencial (tenant_id, id, conector_id);
  END IF;
END $fk_entrada_lote$;

COMMENT ON CONSTRAINT entrada_lote_api_credencial_fk ON cadastros.entrada_lote IS
  'FK composta da 0124 (T-0168, ADR 0027): vincula o lote a plataforma.api_credencial (tenant_id, id, conector_id), atendendo /v1/<recurso>/lotes e o fluxo legado /v1/entrada espelhado durante a transição.';

DROP TRIGGER IF EXISTS entrada_credencial_espelhar_api ON cadastros.entrada_credencial;
CREATE TRIGGER entrada_credencial_espelhar_api
  AFTER INSERT OR UPDATE OF nome, substituida_em, revogada_em, ultimo_uso_em, deleted_at
  ON cadastros.entrada_credencial
  FOR EACH ROW EXECUTE FUNCTION cadastros.entrada_credencial_espelhar_api();
