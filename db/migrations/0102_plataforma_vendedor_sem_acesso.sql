-- 0102 — Vendedor sem acesso pela integração (T-0151; ADR 0025 §2 e §5.3; RN-CORE-46).
-- O vendedor que chega pela /entrada/v1 (worker, papel macuxierp_worker) vira usuário sem acesso no core antes de ser
-- gravado no cadastros. O worker não ganha INSERT em plataforma.usuario: a porta é esta função SECURITY DEFINER
-- estreita, que só cria vendedor sem acesso (sem e-mail e sem senha) no tenant de app.tenant_id. Aditiva e
-- reexecutável (CREATE OR REPLACE, REVOKE/GRANT idempotentes); a versão anterior da API não a chama.
-- O porquê e os testes: docs/banco/README.md, seção "Vendedor sem acesso pela integração (0102)".
--
-- SQLSTATE (a API e o worker traduzem; nenhuma mensagem leva nome, external_id nem outro dado do vendedor):
--   42501 (insufficient_privilege) sem app.tenant_id na transação, DETAIL MXU20               → 500 (erro de programação)
--   23514 (check_violation) id nulo, nome fora de 2 a 80, external_id acima de 64, DETAIL MXU21 → 422
--   23505 (unique_violation) id já usado por usuário de outro tenant, DETAIL MXU22             → 409
--   23503 (foreign_key_violation) tenant inexistente                                           → 500

SET LOCAL lock_timeout = '5s';

-- Cria o plataforma.usuario vendedor sem acesso com o id dado (o mesmo UUID do cadastros.vendedor, ADR 0025 §1.3), se
-- ainda não existe; devolve o id. Existe no mesmo tenant (qualquer perfil): não muda nada e devolve o id. O external_id
-- vai junto só se estiver livre no tenant (igual à interna cadastros.garantir_usuario_do_vendedor da 0098). Sem filial:
-- filial_ids vazio. As validações vêm antes do INSERT para o erro do CHECK (que traria a linha no DETAIL) nunca sair.
CREATE OR REPLACE FUNCTION plataforma.garantir_vendedor_sem_acesso(p_id uuid, p_nome text, p_filial_id uuid,
  p_external_id text) RETURNS uuid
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

  INSERT INTO plataforma.usuario (id, tenant_id, nome, perfil, acessa_sistema, email, senha_hash, filial_ids,
    external_id)
  SELECT p_id, v_t, v_nome, 'vendedor', false, NULL, NULL,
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
REVOKE ALL ON FUNCTION plataforma.garantir_vendedor_sem_acesso(uuid, text, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION plataforma.garantir_vendedor_sem_acesso(uuid, text, uuid, text)
  TO macuxierp_app, macuxierp_worker;
COMMENT ON FUNCTION plataforma.garantir_vendedor_sem_acesso(uuid, text, uuid, text) IS
  'Porta do core (0102, ADR 0025 §2 e §5.3, RN-CORE-46): no tenant de app.tenant_id, cria o usuário vendedor sem acesso (acessa_sistema false, sem e-mail e senha, filial_ids da filial) com o id dado, ON CONFLICT (id) DO NOTHING, e devolve o id; external_id só se livre no tenant. Sem tenant 42501/MXU20; formato 23514/MXU21; id de outro tenant 23505/MXU22. EXECUTE do app e do worker, que não têm INSERT direto. T-0151.';

-- Rollback (com a API anterior no ar, que não chama a função):
--   DROP FUNCTION IF EXISTS plataforma.garantir_vendedor_sem_acesso(uuid, text, uuid, text);
