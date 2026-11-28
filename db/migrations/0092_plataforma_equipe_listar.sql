-- 0092 — plataforma.equipe_listar: a equipe Macuxi ERP (os superadmins) para o menu "Acesso" do /config, só leitura
-- (v0.3.33). Aditiva e reexecutável (só CREATE OR REPLACE de função nova; sem tabela, coluna nem índice). A versão
-- anterior da API roda sobre ela: ninguém a chama antes da API nova.
-- O porquê: docs/banco/README.md, seção "Equipe do /config (0092)".

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------
-- equipe_listar: exigir_superadmin() primeiro (sem sessão válida ou com troca de senha pendente, MXS01) e os
-- superadmins não excluídos por nome (e id, para empate). situacao sai de colunas que já existem, no vocabulário da
-- plataforma.usuario_situacao (0078): inativo (ativo = false), bloqueado (bloqueado_ate no futuro), troca_de_senha
-- (deve_trocar_senha) ou ativo. ultimo_acesso = plataforma.superadmin.ultimo_acesso_em, gravado no login do /config
-- (0033); a entrada pelo BKO (0076) não o muda. O e-mail sai só no resultado, nunca em erro, log nem auditoria.
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION plataforma.equipe_listar()
  RETURNS TABLE (id uuid, nome text, email text, situacao text, ultimo_acesso timestamptz)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
BEGIN
  RETURN QUERY
  SELECT s.id, s.nome, s.email,
    CASE WHEN NOT s.ativo THEN 'inativo'
         WHEN s.bloqueado_ate > now() THEN 'bloqueado'
         WHEN s.deve_trocar_senha THEN 'troca_de_senha'
         ELSE 'ativo' END,
    s.ultimo_acesso_em
  FROM plataforma.superadmin s
  WHERE s.deleted_at IS NULL
  ORDER BY s.nome, s.id;
END $$;
COMMENT ON FUNCTION plataforma.equipe_listar() IS
  'Portal /config (0092, v0.3.33): a equipe Macuxi ERP (superadmins não excluídos) por nome, só leitura: id, nome, email, situacao (inativo, bloqueado, troca_de_senha ou ativo, de ativo, bloqueado_ate e deve_trocar_senha) e ultimo_acesso (ultimo_acesso_em, gravado no login do /config). Exige sessão de superadmin (MXS01). Só macuxierp_config.';

REVOKE ALL ON FUNCTION plataforma.equipe_listar() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION plataforma.equipe_listar() TO macuxierp_config;
