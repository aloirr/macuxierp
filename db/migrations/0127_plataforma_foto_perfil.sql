-- 0127 — Foto de perfil do usuário (BKO) e do superadmin (/plataforma) (T-0171).
-- Aditiva e reexecutável. Armazena imagem compacta validada (data:image/(png|jpeg|webp);base64,... até 400 KB)
-- sem depender de storage externo, respeitando RLS no BKO e lista fechada SECURITY DEFINER no /plataforma.

SET LOCAL lock_timeout = '5s';

-- 1. Coluna foto_data_url em plataforma.usuario (BKO) com GRANT UPDATE apenas nessa coluna para macuxierp_app.
ALTER TABLE plataforma.usuario ADD COLUMN IF NOT EXISTS foto_data_url text;
ALTER TABLE plataforma.usuario DROP CONSTRAINT IF EXISTS usuario_foto_data_url_ck,
  ADD CONSTRAINT usuario_foto_data_url_ck CHECK (
    foto_data_url IS NULL
    OR (
      length(foto_data_url) <= 400000
      AND foto_data_url ~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$'
    )
  );
COMMENT ON COLUMN plataforma.usuario.foto_data_url IS
  'Foto de perfil do usuário em data URL base64 (PNG/JPEG/WebP, até 400 KB). T-0171.';

GRANT UPDATE (foto_data_url) ON plataforma.usuario TO macuxierp_app;

-- 2. Coluna foto_data_url em plataforma.superadmin (/plataforma) + funções da própria conta (só macuxierp_config).
ALTER TABLE plataforma.superadmin ADD COLUMN IF NOT EXISTS foto_data_url text;
ALTER TABLE plataforma.superadmin DROP CONSTRAINT IF EXISTS superadmin_foto_data_url_ck,
  ADD CONSTRAINT superadmin_foto_data_url_ck CHECK (
    foto_data_url IS NULL
    OR (
      length(foto_data_url) <= 400000
      AND foto_data_url ~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$'
    )
  );
COMMENT ON COLUMN plataforma.superadmin.foto_data_url IS
  'Foto de perfil do superadmin em data URL base64 (PNG/JPEG/WebP, até 400 KB). T-0171.';

CREATE OR REPLACE FUNCTION plataforma.superadmin_foto_perfil_ler() RETURNS text
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin(true);
BEGIN
  RETURN (SELECT s.foto_data_url FROM plataforma.superadmin s WHERE s.id = v_sa AND s.deleted_at IS NULL);
END $$;
COMMENT ON FUNCTION plataforma.superadmin_foto_perfil_ler() IS
  'Portal /config (0127, T-0171): lê a foto de perfil da própria conta do superadmin autenticado (exigir_superadmin(true)). Só macuxierp_config.';

CREATE OR REPLACE FUNCTION plataforma.superadmin_foto_perfil_gravar(p_foto text) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin(true);
BEGIN
  IF p_foto IS NOT NULL AND (
    length(p_foto) > 400000
    OR p_foto !~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$'
  ) THEN
    RAISE EXCEPTION 'foto de perfil inválida' USING ERRCODE = '22023', HINT = 'FOTO_INVALIDA';
  END IF;
  UPDATE plataforma.superadmin SET foto_data_url = p_foto WHERE id = v_sa AND deleted_at IS NULL;
END $$;
COMMENT ON FUNCTION plataforma.superadmin_foto_perfil_gravar(text) IS
  'Portal /config (0127, T-0171): grava ou remove (NULL) a foto de perfil da própria conta do superadmin autenticado (exigir_superadmin(true)). Só macuxierp_config.';

REVOKE ALL ON FUNCTION plataforma.superadmin_foto_perfil_ler() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION plataforma.superadmin_foto_perfil_ler() TO macuxierp_config;
REVOKE ALL ON FUNCTION plataforma.superadmin_foto_perfil_gravar(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION plataforma.superadmin_foto_perfil_gravar(text) TO macuxierp_config;
