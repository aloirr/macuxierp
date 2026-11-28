-- 0091 — plataforma.superadmin_email_da_sessao: o e-mail do superadmin da sessão, para o Meu perfil do /config
-- (EuPlataforma.superadmin.email, v0.3.33). Aditiva e reexecutável (só CREATE OR REPLACE de função nova; sem tabela,
-- coluna nem índice). A versão anterior da API roda sobre ela: ninguém a chama antes da API nova.
-- O porquê: docs/banco/README.md, seção "E-mail do superadmin da sessão (0091)".

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------
-- superadmin_email_da_sessao: exigir_superadmin(true) primeiro (aceita a troca de senha pendente, como o /eu do
-- portal; sem sessão válida, MXS01, que já recusa superadmin inativo ou excluído) e devolve o email de
-- plataforma.superadmin do id da sessão, sem deleted_at. Só o próprio e-mail: não recebe parâmetro de id. O e-mail
-- nunca entra em RAISE, log nem auditoria (LGPD).
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION plataforma.superadmin_email_da_sessao() RETURNS text
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin(true);
BEGIN
  RETURN (SELECT s.email FROM plataforma.superadmin s WHERE s.id = v_sa AND s.deleted_at IS NULL);
END $$;
COMMENT ON FUNCTION plataforma.superadmin_email_da_sessao() IS
  'Portal /config (0091, v0.3.33): o e-mail do superadmin da sessão (exigir_superadmin(true), aceita troca de senha pendente; sem sessão válida, MXS01), sem deleted_at; só o próprio, sem parâmetro. O e-mail nunca vai a erro, log nem auditoria. Só macuxierp_config.';

REVOKE ALL ON FUNCTION plataforma.superadmin_email_da_sessao() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION plataforma.superadmin_email_da_sessao() TO macuxierp_config;
