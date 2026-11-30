-- 0105 — Auditoria da confirmação de senha recusada no /config (T-0143, sugestão da revisão; ADR 0024 §5). Antes de
-- copiar uma chave de integração, a API pede a senha do membro da equipe; quando a senha não confere ('senha') ou o
-- limite de tentativas estoura ('limite'), a recusa fica na plataforma.auditoria, no tenant de referência.
-- Aditiva e reexecutável: só CREATE OR REPLACE FUNCTION, COMMENT ON e REVOKE/GRANT. A API anterior roda sobre ela (não
-- a chama). O número 0103 está reservado à T-0145a (PR aberto); por isso 0105.
-- O porquê, o rollback e os testes: docs/banco/README.md, seção "Confirmação de senha recusada (0105)".
--
-- Contrato com a API (engenheiro-software):
--   plataforma.superadmin_confirmar_senha_recusada(p_motivo text, p_acao text, p_request_id text) RETURNS void
--   SECURITY DEFINER, search_path fixo, EXECUTE só do macuxierp_config.
--   p_motivo: 'senha' | 'limite'. p_acao: a ação da rota que pediu a senha (ex.: cadastros.entrada.credencial.copiar,
--   integracao-fdv.credencial.copiar): segmentos minúsculos [a-z][a-z0-9_-]* separados por ponto, 2 ou mais, até 100.
--   Nunca recebe nem grava senha, hash, IP ou e-mail.
--
-- SQLSTATE (a API traduz):
--   MXS01 sem sessão do /config válida                                                            → 401
--   23514 motivo_invalido / acao_invalida (DETAIL)                                                 → 400 (erro de programação)

SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION plataforma.superadmin_confirmar_senha_recusada(p_motivo text, p_acao text,
  p_request_id text) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  -- true: vale para os dois perfis da equipe e com troca de senha pendente (quem confirma a senha é a própria conta)
  v_sa uuid := plataforma.exigir_superadmin(true);
BEGIN
  IF p_motivo IS NULL OR p_motivo NOT IN ('senha', 'limite') THEN
    RAISE EXCEPTION 'motivo da recusa fora da lista (senha, limite)' USING ERRCODE = 'check_violation',
      DETAIL = 'motivo_invalido';
  END IF;
  IF p_acao IS NULL OR length(p_acao) > 100 OR p_acao !~ '^[a-z][a-z0-9_-]*(\.[a-z][a-z0-9_-]*)+$' THEN
    RAISE EXCEPTION 'ação fora do formato' USING ERRCODE = 'check_violation', DETAIL = 'acao_invalida';
  END IF;
  PERFORM plataforma.auditar_superadmin(plataforma.tenant_referencia(), v_sa,
    'plataforma.superadmin.confirmar_senha_recusada', 'superadmin', v_sa, NULL,
    jsonb_build_object('motivo', p_motivo, 'acao', p_acao), p_request_id);
END $$;
COMMENT ON FUNCTION plataforma.superadmin_confirmar_senha_recusada(text, text, text) IS
  'Portal /config (0105, T-0143): audita a confirmação de senha recusada antes de uma ação sensível (copiar chave de integração). Autor por exigir_superadmin(true) (sessão válida de qualquer perfil da equipe, inclusive com troca pendente; senão MXS01). p_motivo em (senha, limite), senão 23514 motivo_invalido; p_acao no formato de ação (segmentos [a-z][a-z0-9_-]* separados por ponto, 2 ou mais, até 100), senão 23514 acao_invalida. Grava plataforma.superadmin.confirmar_senha_recusada no tenant de referência (entidade superadmin, entidade_id e superadmin_id do autor, antes NULL, depois {motivo, acao}, request_id). Nunca recebe nem grava senha, hash, IP ou e-mail. Só macuxierp_config.';

REVOKE ALL ON FUNCTION plataforma.superadmin_confirmar_senha_recusada(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION plataforma.superadmin_confirmar_senha_recusada(text, text, text) TO macuxierp_config;

-- ---------------------------------------------------------------------------------------------------------------
-- Rollback (numa transação, depois de tirar a API que a chama; a API anterior já roda sobre a 0105 sem ele):
--   DROP FUNCTION IF EXISTS plataforma.superadmin_confirmar_senha_recusada(text, text, text);
--   As linhas de auditoria gravadas ficam (a plataforma.auditoria é só de inserção).
-- ---------------------------------------------------------------------------------------------------------------
