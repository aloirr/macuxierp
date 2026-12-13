-- 0154 — Validação de usuário e tenant ativos em plataforma.sessao_tocar (achado P0 2A-02; RN-CORE-41).
-- Aditiva e reexecutável: CREATE OR REPLACE com a mesma assinatura e tipo de retorno da 0094,
-- COMMENT ON (mantendo referência à 0094) e REVOKE/GRANT idênticos.
--
-- Causa raiz corrigida:
--   plataforma.sessao_tocar conferia apenas a família da sessão (revogada_em, deleted_at, expira_em,
--   inatividade e limite máximo), sem validar se o usuário dono da sessão permanecia ativo e não excluído
--   (e com acessa_sistema = true) nem se o tenant permanecia em situacao = 'ativo' e não excluído.
--   Com esta migração, usuário inativado/excluído/sem acesso ou tenant suspenso/encerrado/excluído
--   têm a família da sessão revogada imediatamente na mesma transação e retornam estado = 'revogada'
--   com datas nulas, fazendo a API responder 401 NAO_AUTENTICADO em requisições e bloqueando o refresh.

SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION plataforma.sessao_tocar(p_familia uuid, p_contar_uso boolean, p_ociosidade interval,
  p_maximo interval)
  RETURNS TABLE (estado text, iniciada_em timestamptz, ultimo_uso_em timestamptz, agora timestamptz)
  LANGUAGE plpgsql VOLATILE SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
  AS $$
#variable_conflict use_column
DECLARE
  v_tenant uuid := plataforma.tenant_atual();
  v_agora timestamptz := now();
  v_vivas integer;
  v_estado text;
  v_inicio timestamptz;
  v_uso timestamptz;
BEGIN
  IF p_contar_uso IS NULL OR p_ociosidade IS NULL OR p_maximo IS NULL
     OR p_ociosidade <= interval '0' OR p_maximo <= interval '0' THEN
    RAISE EXCEPTION 'sessao_tocar: p_contar_uso, p_ociosidade e p_maximo obrigatórios, intervalos > 0'
      USING ERRCODE = 'check_violation';
  END IF;
  -- Linhas vivas da família, travadas contra o toque e o giro concorrentes.
  PERFORM 1 FROM plataforma.sessao s
  WHERE s.tenant_id = v_tenant AND s.familia = p_familia
    AND s.revogada_em IS NULL AND s.deleted_at IS NULL AND s.expira_em > v_agora
  FOR UPDATE;
  GET DIAGNOSTICS v_vivas = ROW_COUNT;
  IF p_familia IS NULL OR v_tenant IS NULL OR v_vivas = 0 THEN
    RETURN QUERY SELECT 'revogada'::text, NULL::timestamptz, NULL::timestamptz, v_agora;
    RETURN;
  END IF;
  -- 0154 (2A-02): tenant deve estar ativo e não excluído; usuário dono da sessão deve estar ativo,
  -- não excluído e com acessa_sistema = true. Caso contrário, revoga a família na mesma transação.
  IF NOT EXISTS (
    SELECT 1
    FROM plataforma.tenant t
    WHERE t.id = v_tenant
      AND t.situacao = 'ativo'
      AND t.deleted_at IS NULL
  ) OR EXISTS (
    SELECT 1
    FROM plataforma.sessao s
    LEFT JOIN plataforma.usuario u
      ON u.tenant_id = s.tenant_id AND u.id = s.usuario_id
    WHERE s.tenant_id = v_tenant
      AND s.familia = p_familia
      AND s.revogada_em IS NULL
      AND s.deleted_at IS NULL
      AND s.expira_em > v_agora
      AND (u.id IS NULL OR NOT u.ativo OR u.deleted_at IS NOT NULL OR NOT u.acessa_sistema)
  ) THEN
    UPDATE plataforma.sessao s SET revogada_em = v_agora
    WHERE s.tenant_id = v_tenant AND s.familia = p_familia AND s.revogada_em IS NULL;
    RETURN QUERY SELECT 'revogada'::text, NULL::timestamptz, NULL::timestamptz, v_agora;
    RETURN;
  END IF;
  SELECT e.estado, e.iniciada_em, e.ultimo_uso_em INTO v_estado, v_inicio, v_uso
  FROM plataforma.sessao_familia_estado(v_tenant, p_familia, p_ociosidade, p_maximo) e;
  IF v_estado <> 'ativa' THEN
    UPDATE plataforma.sessao s SET revogada_em = v_agora
    WHERE s.tenant_id = v_tenant AND s.familia = p_familia AND s.revogada_em IS NULL;
    RETURN QUERY SELECT v_estado, v_inicio, v_uso, v_agora;
    RETURN;
  END IF;
  IF p_contar_uso AND v_uso < v_agora - (plataforma.sessao_tempos()).toque THEN
    UPDATE plataforma.sessao s SET ultimo_uso_em = v_agora
    WHERE s.tenant_id = v_tenant AND s.familia = p_familia
      AND s.revogada_em IS NULL AND s.deleted_at IS NULL AND s.expira_em > v_agora;
    v_uso := v_agora;
  END IF;
  RETURN QUERY SELECT 'ativa'::text, v_inicio, v_uso, v_agora;
END $$;

COMMENT ON FUNCTION plataforma.sessao_tocar(uuid, boolean, interval, interval) IS
  'BKO (0094; 0154 valida usuário e tenant ativos, RN-CORE-41, T-0141, 2A-02): confere a família da sessão do tenant atual (RLS, SECURITY INVOKER). Sem linha viva, tenant não ativo/excluído ou usuário inativo/excluído/sem acesso = revoga a família na mesma transação e devolve revogada (datas nulas). Menor iniciada_em <= agora - p_maximo = limite; maior ultimo_uso_em <= agora - p_ociosidade = inatividade; nos dois casos revoga a família na mesma transação (a API faz o commit antes do 401). Senão ativa; com p_contar_uso grava ultimo_uso_em = now() se o último tiver mais de 30 s. Sempre uma linha. 23514 em parâmetro nulo ou intervalo <= 0. Só macuxierp_app.';

REVOKE ALL ON FUNCTION plataforma.sessao_tocar(uuid, boolean, interval, interval) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION plataforma.sessao_tocar(uuid, boolean, interval, interval) TO macuxierp_app;

-- Rollback (manual, numa transação):
--   reaplicar o CREATE OR REPLACE e COMMENT ON de plataforma.sessao_tocar da 0094_plataforma_sessao_inatividade.sql.
