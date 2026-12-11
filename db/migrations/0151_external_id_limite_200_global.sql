-- 0151 — Alinhamento global do limite de external_id para 200 caracteres (T-0243, ADR 0019).
-- A migração 0054 alargou CHECK (length(external_id) <= 200) apenas no schema `cadastros`, mantendo em 64
-- as tabelas de `plataforma` (0002, 0003, 0097, 0121, 0125), `core` (0003, 0009, 0100, 0101, 0120),
-- `pedido` (0012, 0100, 0137), `faturamento` (0013, 0026, 0028, 0100), `fiscal` (0013, 0082),
-- `integracao_fdv` (0007, 0015, 0057, 0100) e `sefaz_simulador` (0025), além da porta
-- `plataforma.garantir_vendedor_sem_acesso` (0104).
-- Aditiva e 100% reexecutável: apenas alarga CHECKs (NOT VALID + VALIDATE CONSTRAINT) sem reescrever dados.

SET LOCAL lock_timeout = '5s';

DO $$
DECLARE
  r record;
  v_rel regclass;
  v_nome text;
BEGIN
  FOR r IN
    SELECT n.nspname AS esquema,
           c.relname AS tabela,
           k.conname AS restricao
      FROM pg_constraint k
      JOIN pg_class c ON c.oid = k.conrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname IN ('plataforma', 'core', 'pedido', 'faturamento', 'fiscal', 'integracao_fdv', 'sefaz_simulador')
       AND k.contype = 'c'
       AND pg_get_constraintdef(k.oid) = 'CHECK ((length(external_id) <= 64))'
     ORDER BY 1, 2, 3
  LOOP
    v_rel := format('%I.%I', r.esquema, r.tabela)::regclass;
    v_nome := format('%s_external_id_check', r.tabela);
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', v_rel, r.restricao);
    IF NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conrelid = v_rel AND k.conname = v_nome) THEN
      EXECUTE format(
        'ALTER TABLE %s ADD CONSTRAINT %I CHECK (length(external_id) <= 200) NOT VALID',
        v_rel,
        v_nome
      );
      EXECUTE format('ALTER TABLE %s VALIDATE CONSTRAINT %I', v_rel, v_nome);
    END IF;
  END LOOP;
END $$;

-- Alinha também a porta SECURITY DEFINER de vendedor sem acesso (0104) ao limite de 200 caracteres da ADR 0019.
CREATE OR REPLACE FUNCTION plataforma.garantir_vendedor_sem_acesso(
  p_id uuid,
  p_nome text,
  p_filial_id uuid,
  p_external_id text,
  p_ativo boolean DEFAULT true
) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_t uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
  v_nome text := btrim(p_nome);
  v_ext text := nullif(btrim(p_external_id), '');
  v_dono uuid;
BEGIN
  IF v_t IS NULL THEN
    RAISE EXCEPTION 'sem tenant na transação' USING ERRCODE = 'insufficient_privilege', DETAIL = 'MXU20';
  END IF;
  IF p_id IS NULL OR v_nome IS NULL OR length(v_nome) NOT BETWEEN 2 AND 80
     OR (v_ext IS NOT NULL AND length(v_ext) > 200) THEN
    RAISE EXCEPTION 'vendedor fora do formato' USING ERRCODE = 'check_violation', DETAIL = 'MXU21';
  END IF;

  INSERT INTO plataforma.usuario (id, tenant_id, nome, perfil, acessa_sistema, ativo, email, senha_hash, filial_ids,
    external_id)
  SELECT p_id, v_t, v_nome, 'vendedor', false, coalesce(p_ativo, true), NULL, NULL,
    CASE WHEN p_filial_id IS NULL THEN '{}'::uuid[] ELSE ARRAY[p_filial_id] END,
    CASE WHEN v_ext IS NOT NULL AND NOT EXISTS (SELECT 1 FROM plataforma.usuario x
           WHERE x.tenant_id = v_t AND x.external_id = v_ext) THEN v_ext END
  ON CONFLICT (id) DO NOTHING;

  SELECT u.tenant_id INTO v_dono FROM plataforma.usuario u WHERE u.id = p_id;
  IF v_dono IS DISTINCT FROM v_t THEN
    RAISE EXCEPTION 'id de usuário indisponível' USING ERRCODE = 'unique_violation', DETAIL = 'MXU22';
  END IF;
  RETURN p_id;
END $$;

REVOKE ALL ON FUNCTION plataforma.garantir_vendedor_sem_acesso(uuid, text, uuid, text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION plataforma.garantir_vendedor_sem_acesso(uuid, text, uuid, text, boolean)
  TO macuxierp_app, macuxierp_worker;

COMMENT ON FUNCTION plataforma.garantir_vendedor_sem_acesso(uuid, text, uuid, text, boolean) IS
  'Porta do core (0102/0104; 0151 alinha external_id <= 200 pela ADR 0019; RN-CORE-46): no tenant de app.tenant_id, cria o usuário vendedor sem acesso com o id dado, ON CONFLICT (id) DO NOTHING, e devolve o id; external_id até 200 caracteres só se livre no tenant. Sem tenant 42501/MXU20; formato 23514/MXU21; id de outro tenant 23505/MXU22. EXECUTE do app e do worker. T-0243.';
