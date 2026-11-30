-- 0103 — Vendedor sem acesso pela integração com a situação (T-0151; ADR 0025 §2 e §5.3; RN-CORE-46).
-- A porta da 0102 não recebia "ativo": o vendedor inativo que chega pela carga virava usuário ativo sem acesso. Esta
-- migração troca a assinatura por (p_id, p_nome, p_filial_id, p_external_id, p_ativo boolean DEFAULT true) e grava
-- ativo = p_ativo no INSERT. ON CONFLICT (id) continua DO NOTHING: quem já existe não é reativado nem desativado.
-- Aditiva: a chamada de 4 argumentos da versão anterior da API continua funcionando pelo DEFAULT (ativo = true, o
-- mesmo de antes). O Postgres não deixa o CREATE OR REPLACE acrescentar parâmetro (criaria uma sobrecarga e a chamada
-- de 4 argumentos ficaria ambígua), então a de 4 argumentos sai e a de 5 entra na mesma transação. Reexecutável.
-- Mesmos GRANTs (só macuxierp_app e macuxierp_worker), SECURITY DEFINER e search_path da 0102; mesmos SQLSTATE e DETAIL.
-- O porquê e os testes: docs/banco/README.md, seção "Vendedor sem acesso pela integração (0102)".

SET LOCAL lock_timeout = '5s';

DROP FUNCTION IF EXISTS plataforma.garantir_vendedor_sem_acesso(uuid, text, uuid, text);

CREATE OR REPLACE FUNCTION plataforma.garantir_vendedor_sem_acesso(p_id uuid, p_nome text, p_filial_id uuid,
  p_external_id text, p_ativo boolean DEFAULT true) RETURNS uuid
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
     OR (v_ext IS NOT NULL AND length(v_ext) > 64) THEN
    RAISE EXCEPTION 'vendedor fora do formato' USING ERRCODE = 'check_violation', DETAIL = 'MXU21';
  END IF;

  -- p_ativo nulo vale true (o default da coluna), para a chamada explícita com NULL não cair no NOT NULL.
  INSERT INTO plataforma.usuario (id, tenant_id, nome, perfil, acessa_sistema, ativo, email, senha_hash, filial_ids,
    external_id)
  SELECT p_id, v_t, v_nome, 'vendedor', false, coalesce(p_ativo, true), NULL, NULL,
    CASE WHEN p_filial_id IS NULL THEN '{}'::uuid[] ELSE ARRAY[p_filial_id] END,
    CASE WHEN v_ext IS NOT NULL AND NOT EXISTS (SELECT 1 FROM plataforma.usuario x
           WHERE x.tenant_id = v_t AND x.external_id = v_ext) THEN v_ext END
  ON CONFLICT (id) DO NOTHING;

  -- O id pode já existir em outro tenant: recusa sem dizer de quem (nunca devolve o id como se fosse deste tenant).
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
  'Porta do core (0102; 0103 acrescenta p_ativo; ADR 0025 §2 e §5.3, RN-CORE-46): no tenant de app.tenant_id, cria o usuário vendedor sem acesso (acessa_sistema false, ativo = p_ativo, default true, sem e-mail e senha, filial_ids da filial) com o id dado, ON CONFLICT (id) DO NOTHING (não reativa nem desativa quem existe), e devolve o id; external_id só se livre no tenant. Sem tenant 42501/MXU20; formato 23514/MXU21; id de outro tenant 23505/MXU22. EXECUTE do app e do worker, que não têm INSERT direto. T-0151.';

-- Rollback (com a API anterior no ar, que chama com 4 argumentos): rodar de novo o corpo da 0102 depois de
--   DROP FUNCTION IF EXISTS plataforma.garantir_vendedor_sem_acesso(uuid, text, uuid, text, boolean);
