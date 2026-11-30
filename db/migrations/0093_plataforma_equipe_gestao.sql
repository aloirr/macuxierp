-- 0093 — Gestão da equipe Macuxi ERP pelo menu "Acesso" do /config (T-0140-B, v0.3.35; ADR 0012 com a emenda da
-- T-0140-B; decisão do Alexandre R-20261128-205823). Aditiva e reexecutável: ADD COLUMN IF NOT EXISTS, CREATE OR
-- REPLACE, DROP FUNCTION IF EXISTS + CREATE (só onde o retorno ganha coluna), COMMENT ON e REVOKE/GRANT. A versão
-- anterior da API roda sobre ela: as contas existentes ficam com perfil 'superadmin' (o padrão da coluna), e as
-- funções cujo retorno ganha coluna (equipe_listar, superadmin_sessao_por_token) a acrescentam no fim, e a API
-- anterior lê as colunas pelo nome.
-- O porquê, o rollback e os testes: docs/banco/README.md, seção "Gestão da equipe do /config (0093)".
--
-- Contrato com a API (fixado pelo gerente-projetos na T-0140-B):
--   plataforma.equipe_criar(p_nome text, p_email text, p_perfil text, p_senha_hash text, p_request_id text) RETURNS uuid
--   plataforma.equipe_editar(p_id uuid, p_nome text, p_perfil text, p_request_id text) RETURNS void   (NULL = não muda)
--   plataforma.equipe_situacao(p_id uuid, p_ativo boolean, p_request_id text) RETURNS void
--   plataforma.equipe_auditoria(p_limite integer DEFAULT 100) RETURNS TABLE (id, acao, ator_id, alvo_id, request_id,
--     ocorrido_em, antes, depois)
--   plataforma.equipe_listar() RETURNS TABLE (id, nome, email, situacao, ultimo_acesso, perfil)
-- Acréscimo (fora da lista do gerente, para o /auth/eu ler o perfil vigente sem outra ida ao banco):
--   plataforma.superadmin_sessao_por_token(...) ganha a coluna perfil no fim.
--
-- SQLSTATE (a API traduz; nenhuma mensagem leva nome, e-mail, senha nem hash):
--   MXS01  sessão de superadmin inválida (já existia, 0033)                                   → 401
--   MXS13  perfil sem permissão: consulta_equipe numa função só de administrador (novo)         → 403
--   MXS14  último administrador ativo da equipe (novo)                                          → 409 ULTIMO_ADMIN_EQUIPE
--   MXS15  e-mail já usado por outra conta de plataforma não excluída (novo; normalizado)       → 409
--   P0002  (no_data_found) membro da equipe não encontrado ou excluído                          → 404
--   23514  (check_violation) campo obrigatório, nome fora de 2..80, perfil fora da lista, hash fora do argon2id,
--          e-mail fora do formato, request_id vazio                                             → 400/422
--   MXS12  (já existia, 0076) entrada pelo BKO com sessão do BKO anterior à última inativação ou concessão de
--          Administração (nova autenticação exigida)                                            → 403 SEM_ACESSO_CONFIG

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------
-- Colunas. perfil: as contas existentes migram para 'superadmin' (Administrador da plataforma). reautenticar_desde:
-- a sessão do BKO aberta antes deste instante não abre o /config (inativação e concessão de Administração exigem
-- nova autenticação, inclusive na entrada pelo BKO, 0076).
-- ---------------------------------------------------------------------------------------------------------------
ALTER TABLE plataforma.superadmin ADD COLUMN IF NOT EXISTS perfil text NOT NULL DEFAULT 'superadmin'
  CONSTRAINT superadmin_perfil_check CHECK (perfil IN ('superadmin', 'consulta_equipe'));
ALTER TABLE plataforma.superadmin ADD COLUMN IF NOT EXISTS reautenticar_desde timestamptz;
COMMENT ON COLUMN plataforma.superadmin.perfil IS
  'Perfil de plataforma (0093, T-0140-B): superadmin (Administrador da plataforma; todas as contas anteriores) ou consulta_equipe (só a lista da equipe). Lido a cada chamada: a redução vale na próxima operação.';
COMMENT ON COLUMN plataforma.superadmin.reautenticar_desde IS
  'Instante da última inativação ou concessão de Administração pelo Acesso (0093, T-0140-B): a família de sessão do BKO iniciada antes dele não abre o /config (MXS12), exige nova autenticação.';

-- ---------------------------------------------------------------------------------------------------------------
-- Guardas. exigir_membro_equipe = a regra de sessão da exigir_superadmin da 0033 (qualquer perfil). A
-- exigir_superadmin passa a exigir também o perfil superadmin (MXS13 para consulta_equipe), salvo com
-- p_permitir_troca = true: esse modo só é usado pelas funções da própria conta (superadmin_sair,
-- superadmin_senha_atual, superadmin_trocar_senha, superadmin_email_da_sessao), que valem para os dois perfis.
-- Todas as funções de Empresas, Usuários, Integrações e cargas chamam exigir_superadmin() e ficam só para
-- Administrador sem mudar uma linha delas.
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION plataforma.exigir_membro_equipe(p_permitir_troca boolean DEFAULT false) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_txt text := nullif(btrim(current_setting('macuxierp.sessao_superadmin', true)), '');
  v_sa uuid;
BEGIN
  IF v_txt IS NULL OR v_txt !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'sessão de superadmin inválida' USING ERRCODE = 'MXS01';
  END IF;
  SELECT v.superadmin_id INTO v_sa FROM plataforma.sessao_superadmin_valida(v_txt::uuid, NULL, p_permitir_troca) v;
  IF v_sa IS NULL THEN
    RAISE EXCEPTION 'sessão de superadmin inválida' USING ERRCODE = 'MXS01';
  END IF;
  RETURN v_sa;
END $$;
COMMENT ON FUNCTION plataforma.exigir_membro_equipe(boolean) IS
  'Interna (0093, T-0140-B): a sessão de macuxierp.sessao_superadmin válida (sessao_superadmin_valida, renova ultimo_uso_em) de qualquer perfil de plataforma; devolve o id ou MXS01. Corpo igual ao da exigir_superadmin da 0033.';

CREATE OR REPLACE FUNCTION plataforma.exigir_superadmin(p_permitir_troca boolean DEFAULT false) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_membro_equipe(p_permitir_troca);
BEGIN
  IF NOT p_permitir_troca
     AND NOT EXISTS (SELECT 1 FROM plataforma.superadmin s WHERE s.id = v_sa AND s.perfil = 'superadmin') THEN
    RAISE EXCEPTION 'perfil de plataforma sem permissão' USING ERRCODE = 'MXS13';
  END IF;
  RETURN v_sa;
END $$;
COMMENT ON FUNCTION plataforma.exigir_superadmin(boolean) IS
  'Interna (0033; perfil na 0093): sessão válida (exigir_membro_equipe, senão MXS01) e, sem p_permitir_troca, perfil superadmin (senão MXS13). p_permitir_troca = true é só das funções da própria conta (sair, senha, e-mail da sessão), que valem para os dois perfis. ADR 0012 §4. T-0050, T-0140-B.';

-- Trava única da equipe: toda escrita do Acesso a toma ANTES de conferir a sessão e o perfil do ator e de contar os
-- administradores, até o fim da transação. Serializa último administrador, e-mail repetido e repetição idempotente;
-- e, como o ator ainda não tocou a própria sessão, quem revoga a sessão do outro não espera por ela (sem deadlock).
CREATE OR REPLACE FUNCTION plataforma.travar_equipe() RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$ SELECT pg_advisory_xact_lock(hashtextextended('plataforma.equipe', 0)) $$;
COMMENT ON FUNCTION plataforma.travar_equipe() IS
  'Interna (0093, T-0140-B): pg_advisory_xact_lock da equipe de plataforma (até o fim da transação). As escritas do Acesso a tomam antes de tudo.';

CREATE OR REPLACE FUNCTION plataforma.exigir_outro_admin_equipe(p_id uuid) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  PERFORM plataforma.travar_equipe();
  IF NOT EXISTS (SELECT 1 FROM plataforma.superadmin s
                 WHERE s.id <> p_id AND s.perfil = 'superadmin' AND s.ativo AND s.deleted_at IS NULL) THEN
    RAISE EXCEPTION 'último administrador ativo da equipe' USING ERRCODE = 'MXS14';
  END IF;
END $$;
COMMENT ON FUNCTION plataforma.exigir_outro_admin_equipe(uuid) IS
  'Interna (0093, T-0140-B): trava a equipe e dá MXS14 se, fora p_id, não há superadmin com perfil superadmin, ativo e não excluído. VOLATILE: conta depois da trava (READ COMMITTED).';

CREATE OR REPLACE FUNCTION plataforma.exigir_request_id(p_request_id text) RETURNS void
  LANGUAGE plpgsql IMMUTABLE
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  IF nullif(btrim(p_request_id), '') IS NULL THEN
    RAISE EXCEPTION 'campo obrigatório: request_id' USING ERRCODE = 'check_violation';
  END IF;
END $$;
COMMENT ON FUNCTION plataforma.exigir_request_id(text) IS
  'Interna (0093, T-0140-B): 23514 se o request_id da escrita do Acesso é nulo ou vazio (a auditoria da equipe sempre o tem).';

CREATE OR REPLACE FUNCTION plataforma.estado_equipe(s plataforma.superadmin) RETURNS jsonb
  LANGUAGE sql IMMUTABLE
  SET search_path = pg_catalog, pg_temp
  AS $$ SELECT jsonb_build_object('perfil', s.perfil, 'ativo', s.ativo) $$;
COMMENT ON FUNCTION plataforma.estado_equipe(plataforma.superadmin) IS
  'Interna (0093, T-0140-B): o estado auditado do membro, só {perfil, ativo}; nunca nome, e-mail, senha nem hash (LGPD).';

CREATE OR REPLACE FUNCTION plataforma.revogar_sessoes_equipe(p_id uuid) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_n integer;
BEGIN
  UPDATE plataforma.sessao_superadmin SET revogada_em = now()
  WHERE superadmin_id = p_id AND revogada_em IS NULL;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  UPDATE plataforma.superadmin SET reautenticar_desde = now() WHERE id = p_id;
  RETURN v_n;
END $$;
COMMENT ON FUNCTION plataforma.revogar_sessoes_equipe(uuid) IS
  'Interna (0093, T-0140-B): revoga todas as sessões do /config do membro (login com senha e entrada pelo BKO) e grava reautenticar_desde = now(), que barra a reentrada pela sessão do BKO já aberta. Devolve quantas revogou.';

-- ---------------------------------------------------------------------------------------------------------------
-- Leitura: lista (os dois perfis) e auditoria (só Administrador).
-- ---------------------------------------------------------------------------------------------------------------
DROP FUNCTION IF EXISTS plataforma.equipe_listar();
CREATE FUNCTION plataforma.equipe_listar()
  RETURNS TABLE (id uuid, nome text, email text, situacao text, ultimo_acesso timestamptz, perfil text)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_membro_equipe();
  v_admin boolean;
BEGIN
  SELECT s.perfil = 'superadmin' INTO v_admin FROM plataforma.superadmin s WHERE s.id = v_sa;
  RETURN QUERY
  SELECT s.id, s.nome, s.email,
    CASE WHEN NOT s.ativo THEN 'inativo'
         WHEN s.bloqueado_ate > now() THEN 'bloqueado'
         WHEN s.deve_trocar_senha THEN 'troca_de_senha'
         ELSE 'ativo' END,
    s.ultimo_acesso_em,
    CASE WHEN v_admin THEN s.perfil END
  FROM plataforma.superadmin s
  WHERE s.deleted_at IS NULL
  ORDER BY s.nome, s.id;
END $$;
COMMENT ON FUNCTION plataforma.equipe_listar() IS
  'Portal /config (0092; perfil na 0093, T-0140-B): a equipe Macuxi ERP (superadmins não excluídos) por nome: id, nome, email, situacao (inativo, bloqueado, troca_de_senha ou ativo), ultimo_acesso (ultimo_acesso_em) e perfil (só para quem tem perfil superadmin; nulo para consulta_equipe). Aceita os dois perfis (exigir_membro_equipe, MXS01 sem sessão). Só leitura. Só macuxierp_config.';

CREATE OR REPLACE FUNCTION plataforma.equipe_auditoria(p_limite integer DEFAULT 100)
  RETURNS TABLE (id uuid, acao text, ator_id uuid, alvo_id uuid, request_id text, ocorrido_em timestamptz,
    antes jsonb, depois jsonb)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
BEGIN
  RETURN QUERY
  SELECT a.id, a.acao, a.superadmin_id, a.entidade_id, a.request_id, a.ocorrido_em,
    CASE WHEN a.antes IS NULL THEN NULL
         ELSE jsonb_build_object('perfil', a.antes -> 'perfil', 'ativo', a.antes -> 'ativo') END,
    CASE WHEN a.depois IS NULL THEN NULL
         ELSE jsonb_build_object('perfil', a.depois -> 'perfil', 'ativo', a.depois -> 'ativo') END
  FROM plataforma.auditoria a
  WHERE a.tenant_id = plataforma.tenant_referencia()
    AND a.acao IN ('plataforma.equipe.criar', 'plataforma.equipe.editar', 'plataforma.equipe.situacao')
    AND a.deleted_at IS NULL
  ORDER BY a.ocorrido_em DESC, a.id DESC
  LIMIT greatest(1, least(coalesce(p_limite, 100), 100));
END $$;
COMMENT ON FUNCTION plataforma.equipe_auditoria(integer) IS
  'Portal /config (0093, T-0140-B): os eventos do Acesso (plataforma.equipe.criar, editar e situacao) do tenant de referência, mais recentes primeiro, limite 1..100 (nulo = 100): id, acao, ator_id (superadmin autor), alvo_id, request_id, ocorrido_em, antes e depois só com {perfil, ativo}. Só perfil superadmin (MXS13 para consulta_equipe, MXS01 sem sessão). Só macuxierp_config.';

-- ---------------------------------------------------------------------------------------------------------------
-- Escrita (só Administrador). Ordem fixa: trava da equipe, sessão e perfil do ator (exigir_superadmin, depois da
-- trava: quem foi rebaixado ou inativado por uma escrita concorrente já recebe MXS13 ou MXS01), request_id,
-- repetição idempotente (mesmo request_id = nada muda), alvo FOR UPDATE, guarda do último administrador, gravação e
-- auditoria na mesma transação, no tenant de referência, só com {perfil, ativo}.
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION plataforma.equipe_criar(p_nome text, p_email text, p_perfil text, p_senha_hash text,
  p_request_id text) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_ref uuid := plataforma.tenant_referencia();
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_sa uuid;
  v_id uuid;
  s plataforma.superadmin;
BEGIN
  PERFORM plataforma.travar_equipe();
  v_sa := plataforma.exigir_superadmin();
  PERFORM plataforma.exigir_request_id(p_request_id);
  v_id := plataforma.auditoria_repetida(v_ref, 'plataforma.equipe.criar', p_request_id, NULL);
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;
  IF nullif(btrim(p_nome), '') IS NULL OR p_perfil IS NULL OR v_email = '' THEN
    RAISE EXCEPTION 'campo obrigatório: %',
      CASE WHEN p_perfil IS NULL THEN 'perfil' WHEN v_email = '' THEN 'email' ELSE 'nome' END
      USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM plataforma.superadmin x WHERE x.email = v_email AND x.deleted_at IS NULL) THEN
    RAISE EXCEPTION 'email_em_uso' USING ERRCODE = 'MXS15';
  END IF;
  BEGIN
    INSERT INTO plataforma.superadmin (email, nome, senha_hash, perfil, deve_trocar_senha, ativo)
    VALUES (v_email, btrim(p_nome), p_senha_hash, p_perfil, true, true)
    RETURNING * INTO s;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'email_em_uso' USING ERRCODE = 'MXS15';
  END;
  PERFORM plataforma.auditar_superadmin(v_ref, v_sa, 'plataforma.equipe.criar', 'superadmin', s.id, NULL,
    plataforma.estado_equipe(s), p_request_id);
  RETURN s.id;
END $$;
COMMENT ON FUNCTION plataforma.equipe_criar(text, text, text, text, text) IS
  'Portal /config (0093, T-0140-B): cria o membro da equipe (e-mail normalizado trim + minúsculas, nome com trim, perfil superadmin ou consulta_equipe, hash argon2id da senha provisória, troca obrigatória) e audita plataforma.equipe.criar {perfil, ativo}. Repetição com o mesmo request_id devolve o mesmo id e não grava nada (a API não reexibe a senha). MXS13 (ator consulta_equipe), MXS01, MXS15 (e-mail de outra conta de plataforma não excluída; o de usuário de empresa não conta), 23514. Só macuxierp_config.';

CREATE OR REPLACE FUNCTION plataforma.equipe_editar(p_id uuid, p_nome text, p_perfil text, p_request_id text)
  RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_ref uuid := plataforma.tenant_referencia();
  v_sa uuid;
  a plataforma.superadmin;
  d plataforma.superadmin;
BEGIN
  PERFORM plataforma.travar_equipe();
  v_sa := plataforma.exigir_superadmin();
  PERFORM plataforma.exigir_request_id(p_request_id);
  IF plataforma.auditoria_repetida(v_ref, 'plataforma.equipe.editar', p_request_id, p_id) IS NOT NULL THEN
    RETURN;
  END IF;
  IF p_nome IS NULL AND p_perfil IS NULL THEN
    RAISE EXCEPTION 'campo obrigatório: nome ou perfil' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO a FROM plataforma.superadmin x WHERE x.id = p_id AND x.deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'membro da equipe não encontrado' USING ERRCODE = 'no_data_found';
  END IF;
  IF a.perfil = 'superadmin' AND a.ativo AND coalesce(p_perfil, a.perfil) <> 'superadmin' THEN
    PERFORM plataforma.exigir_outro_admin_equipe(a.id);
  END IF;
  UPDATE plataforma.superadmin x
  SET nome = coalesce(btrim(p_nome), x.nome), perfil = coalesce(p_perfil, x.perfil), updated_at = now()
  WHERE x.id = a.id
  RETURNING * INTO d;
  -- Conceder Administração exige nova autenticação (decisão do Alexandre): revoga as sessões do alvo.
  IF a.perfil <> 'superadmin' AND d.perfil = 'superadmin' THEN
    PERFORM plataforma.revogar_sessoes_equipe(a.id);
  END IF;
  PERFORM plataforma.auditar_superadmin(v_ref, v_sa, 'plataforma.equipe.editar', 'superadmin', a.id,
    plataforma.estado_equipe(a), plataforma.estado_equipe(d), p_request_id);
END $$;
COMMENT ON FUNCTION plataforma.equipe_editar(uuid, text, text, text) IS
  'Portal /config (0093, T-0140-B): muda nome e/ou perfil (NULL = não muda; e-mail fixo) do membro não excluído e audita plataforma.equipe.editar com antes e depois {perfil, ativo}. Tirar o perfil superadmin do último administrador ativo: MXS14, sem gravar. Conceder superadmin a consulta_equipe revoga as sessões do alvo (nova autenticação, inclusive pelo BKO). Reduzir vale na próxima operação. Repetição com o mesmo request_id e alvo não grava. MXS13, MXS01, P0002, 23514. Só macuxierp_config.';

CREATE OR REPLACE FUNCTION plataforma.equipe_situacao(p_id uuid, p_ativo boolean, p_request_id text) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_ref uuid := plataforma.tenant_referencia();
  v_sa uuid;
  a plataforma.superadmin;
  d plataforma.superadmin;
BEGIN
  PERFORM plataforma.travar_equipe();
  v_sa := plataforma.exigir_superadmin();
  PERFORM plataforma.exigir_request_id(p_request_id);
  IF plataforma.auditoria_repetida(v_ref, 'plataforma.equipe.situacao', p_request_id, p_id) IS NOT NULL THEN
    RETURN;
  END IF;
  IF p_ativo IS NULL THEN
    RAISE EXCEPTION 'campo obrigatório: ativo' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO a FROM plataforma.superadmin x WHERE x.id = p_id AND x.deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'membro da equipe não encontrado' USING ERRCODE = 'no_data_found';
  END IF;
  IF a.perfil = 'superadmin' AND a.ativo AND NOT p_ativo THEN
    PERFORM plataforma.exigir_outro_admin_equipe(a.id);
  END IF;
  UPDATE plataforma.superadmin x SET ativo = p_ativo, updated_at = now()
  WHERE x.id = a.id
  RETURNING * INTO d;
  IF NOT p_ativo THEN
    PERFORM plataforma.revogar_sessoes_equipe(a.id);
  END IF;
  PERFORM plataforma.auditar_superadmin(v_ref, v_sa, 'plataforma.equipe.situacao', 'superadmin', a.id,
    plataforma.estado_equipe(a), plataforma.estado_equipe(d), p_request_id);
END $$;
COMMENT ON FUNCTION plataforma.equipe_situacao(uuid, boolean, text) IS
  'Portal /config (0093, T-0140-B): inativa ou reativa o membro não excluído e audita plataforma.equipe.situacao com antes e depois {perfil, ativo}. Inativar revoga todas as sessões do alvo (também a reentrada pela sessão do BKO aberta antes); inativar o último administrador ativo: MXS14, sem gravar. Reativar não reabre sessão. Repetição com o mesmo request_id e alvo não grava. MXS13, MXS01, P0002, 23514. Só macuxierp_config.';

-- ---------------------------------------------------------------------------------------------------------------
-- Sessão: o /auth/eu passa a ler o perfil vigente (coluna nova no fim; a API anterior lê as outras pelo nome).
-- ---------------------------------------------------------------------------------------------------------------
DROP FUNCTION IF EXISTS plataforma.superadmin_sessao_por_token(plataforma.sha256_hex);
CREATE FUNCTION plataforma.superadmin_sessao_por_token(p_token_hash plataforma.sha256_hex)
  RETURNS TABLE (sessao_id uuid, superadmin_id uuid, nome text, deve_trocar_senha boolean, expira_em timestamptz,
    perfil text)
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT v.sessao_id, v.superadmin_id, v.nome, v.deve_trocar_senha, v.expira_em, s.perfil
  FROM plataforma.sessao_superadmin_valida(NULL, p_token_hash, true) v
  JOIN plataforma.superadmin s ON s.id = v.superadmin_id
$$;
COMMENT ON FUNCTION plataforma.superadmin_sessao_por_token(plataforma.sha256_hex) IS
  'Portal /config (0033; perfil na 0093, T-0140-B): a sessão válida do hash do token (aceita troca de senha pendente), com ultimo_uso_em atualizado, e o perfil vigente do superadmin (superadmin ou consulta_equipe); vazio se inválida. Só macuxierp_config.';

-- ---------------------------------------------------------------------------------------------------------------
-- Entrada pelo BKO (0076): igual, mais a recusa MXS12 quando a família da sessão do BKO começou antes de
-- reautenticar_desde (inativação ou concessão de Administração): nova autenticação.
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION plataforma.superadmin_abrir_sessao_pelo_bko(p_refresh_hash plataforma.sha256_hex,
  p_token_hash plataforma.sha256_hex, p_expira_max timestamptz)
  RETURNS TABLE (superadmin_id uuid, expira_em timestamptz)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_bko plataforma.sessao;
  v_email text;
  v_deve boolean;
  v_sa uuid;
  v_expira timestamptz;
  v_sessao uuid;
  v_desde timestamptz;
BEGIN
  -- Sessão do BKO válida: só lida e travada contra a chamada concorrente do mesmo refresh.
  SELECT x.* INTO v_bko FROM plataforma.sessao x
  WHERE x.refresh_hash = p_refresh_hash AND x.revogada_em IS NULL AND x.deleted_at IS NULL AND x.expira_em > now()
  FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  -- A regra de ativo do BKO: tenant em 'ativo' e não excluído; usuário ativo e não excluído.
  SELECT u.email, u.deve_trocar_senha INTO v_email, v_deve
  FROM plataforma.usuario u JOIN plataforma.tenant t ON t.id = u.tenant_id
  WHERE u.tenant_id = v_bko.tenant_id AND u.id = v_bko.usuario_id AND u.ativo AND u.deleted_at IS NULL
    AND t.situacao = 'ativo' AND t.deleted_at IS NULL;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  IF v_deve THEN
    RAISE EXCEPTION 'troca de senha pendente no ERP' USING ERRCODE = 'MXS11';
  END IF;
  v_sa := plataforma.superadmin_apto_por_email(v_email);
  IF v_sa IS NULL THEN
    RAISE EXCEPTION 'sem acesso ao /config' USING ERRCODE = 'MXS12';
  END IF;
  -- 0093: a família do BKO iniciada antes da última inativação ou concessão de Administração exige nova autenticação.
  SELECT s.reautenticar_desde INTO v_desde FROM plataforma.superadmin s WHERE s.id = v_sa;
  IF v_desde IS NOT NULL AND (SELECT min(b.created_at) FROM plataforma.sessao b
                              WHERE b.tenant_id = v_bko.tenant_id AND b.familia = v_bko.familia) < v_desde THEN
    RAISE EXCEPTION 'sem acesso ao /config' USING ERRCODE = 'MXS12';
  END IF;
  -- least ignora NULL: o p_expira_max nulo é recusado à parte.
  v_expira := least(p_expira_max, v_bko.expira_em, now() + interval '8 hours');
  IF p_expira_max IS NULL OR v_expira <= now() THEN
    RAISE EXCEPTION 'validade da sessão fora de (agora, agora + 8 h]' USING ERRCODE = 'check_violation';
  END IF;
  -- Uma sessão do /config por sessão do BKO (a família inteira do refresh rotativo).
  UPDATE plataforma.sessao_superadmin x SET revogada_em = now()
  WHERE x.superadmin_id = v_sa AND x.revogada_em IS NULL
    AND x.origem_sessao_bko IN (SELECT b.id FROM plataforma.sessao b
                                WHERE b.tenant_id = v_bko.tenant_id AND b.familia = v_bko.familia);
  INSERT INTO plataforma.sessao_superadmin (superadmin_id, token_hash, expira_em, ultimo_uso_em, origem_sessao_bko)
  VALUES (v_sa, p_token_hash, v_expira, now(), v_bko.id)
  RETURNING id INTO v_sessao;
  PERFORM plataforma.auditar_superadmin(plataforma.tenant_referencia(), v_sa, 'plataforma.superadmin.entrar_pelo_bko',
    'superadmin', v_sa, NULL,
    jsonb_build_object('tenant_origem', v_bko.tenant_id, 'usuario_id', v_bko.usuario_id, 'sessao_bko_id', v_bko.id),
    NULL);
  superadmin_id := v_sa;
  expira_em := v_expira;
  RETURN NEXT;
END $$;
COMMENT ON FUNCTION plataforma.superadmin_abrir_sessao_pelo_bko(plataforma.sha256_hex, plataforma.sha256_hex, timestamptz) IS
  'Portal /config pelo BKO (0076; reautenticação na 0093): pelo hash do refresh do BKO (não revogado, não excluído, não vencido; tenant ativo; usuário ativo e não excluído; senão nenhuma linha), acha o superadmin do mesmo e-mail normalizado, recusa com MXS12 a família do BKO iniciada antes de reautenticar_desde (inativação ou concessão de Administração, 0093), revoga a sessão do /config aberta antes pela mesma família do BKO, abre a nova com expira_em = least(p_expira_max, expira_em do refresh, agora + 8 h) e origem_sessao_bko, e audita plataforma.superadmin.entrar_pelo_bko no tenant de referência com {tenant_origem, usuario_id, sessao_bko_id}. MXS11 (troca pendente do usuário), MXS12 (sem superadmin apto ou reautenticação exigida), 23514 (validade), 23505 (token repetido). Só macuxierp_config.';

-- ---------------------------------------------------------------------------------------------------------------
-- Privilégios: nada para PUBLIC; internas sem EXECUTE; as do portal só para o macuxierp_config (lista fechada).
-- ---------------------------------------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION plataforma.exigir_membro_equipe(boolean), plataforma.exigir_superadmin(boolean),
  plataforma.travar_equipe(), plataforma.exigir_outro_admin_equipe(uuid), plataforma.exigir_request_id(text),
  plataforma.estado_equipe(plataforma.superadmin), plataforma.revogar_sessoes_equipe(uuid),
  plataforma.equipe_listar(), plataforma.equipe_auditoria(integer),
  plataforma.equipe_criar(text, text, text, text, text), plataforma.equipe_editar(uuid, text, text, text),
  plataforma.equipe_situacao(uuid, boolean, text), plataforma.superadmin_sessao_por_token(plataforma.sha256_hex),
  plataforma.superadmin_abrir_sessao_pelo_bko(plataforma.sha256_hex, plataforma.sha256_hex, timestamptz)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION plataforma.equipe_listar(), plataforma.equipe_auditoria(integer),
  plataforma.equipe_criar(text, text, text, text, text), plataforma.equipe_editar(uuid, text, text, text),
  plataforma.equipe_situacao(uuid, boolean, text), plataforma.superadmin_sessao_por_token(plataforma.sha256_hex),
  plataforma.superadmin_abrir_sessao_pelo_bko(plataforma.sha256_hex, plataforma.sha256_hex, timestamptz)
  TO macuxierp_config;

-- Rollback (manual, numa transação; o passo 1 vem antes de tudo, senão a consulta_equipe vira Administrador quando a
-- exigir_superadmin voltar a ignorar o perfil):
--   1. UPDATE plataforma.superadmin SET ativo = false, updated_at = now() WHERE perfil = 'consulta_equipe';
--      UPDATE plataforma.sessao_superadmin x SET revogada_em = now() FROM plataforma.superadmin s
--        WHERE s.id = x.superadmin_id AND s.perfil = 'consulta_equipe' AND x.revogada_em IS NULL;
--   2. reaplicar o CREATE OR REPLACE da exigir_superadmin da 0033 e o da superadmin_abrir_sessao_pelo_bko da 0076;
--   3. DROP FUNCTION plataforma.equipe_listar(), plataforma.superadmin_sessao_por_token(plataforma.sha256_hex) e
--      reaplicar a 0092 e o trecho da superadmin_sessao_por_token da 0033 (com o REVOKE/GRANT);
--   4. DROP FUNCTION plataforma.equipe_criar(text, text, text, text, text), plataforma.equipe_editar(uuid, text,
--      text, text), plataforma.equipe_situacao(uuid, boolean, text), plataforma.equipe_auditoria(integer),
--      plataforma.revogar_sessoes_equipe(uuid), plataforma.estado_equipe(plataforma.superadmin),
--      plataforma.exigir_request_id(text), plataforma.exigir_outro_admin_equipe(uuid), plataforma.travar_equipe(),
--      plataforma.exigir_membro_equipe(boolean);
--   5. as colunas perfil e reautenticar_desde podem ficar (a versão anterior não as lê); a auditoria da equipe fica.
