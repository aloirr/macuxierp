-- 0094 — A sessão expira por inatividade no BKO e no /config (T-0141, v0.3.35; RN-CORE-41; ADR 0023; decisão do
-- Alexandre 30/11/2026: "L1 sim / L2 sim / coloque 1 hora sem uso para eles, e ai desloga", "S2 sim", "S3 A").
-- Aditiva e reexecutável: ADD COLUMN só quando a coluna falta (com o backfill no mesmo passo, que não se repete),
-- CREATE OR REPLACE com as assinaturas de antes, CREATE OR REPLACE das funções novas, COMMENT ON e REVOKE/GRANT.
-- A API anterior roda sobre ela: as colunas novas têm DEFAULT now() e nenhuma assinatura existente muda.
-- O porquê, o rollback e os testes: docs/banco/README.md, seção "Sessão por inatividade (0094)".
--
-- Contrato com a API (nomes do desenho da T-0141, sem mudança):
--   plataforma.sessao.iniciada_em   timestamptz NOT NULL DEFAULT now()  -- login da família; o giro copia
--   plataforma.sessao.ultimo_uso_em timestamptz NOT NULL DEFAULT now()  -- último uso real; o giro copia (refresh não conta)
--   plataforma.sessao_tocar(p_familia uuid, p_contar_uso boolean, p_ociosidade interval, p_maximo interval)
--     RETURNS TABLE (estado text, iniciada_em timestamptz, ultimo_uso_em timestamptz, agora timestamptz)
--     SECURITY INVOKER, EXECUTE só do macuxierp_app, dentro da RLS do tenant (app.tenant_id).
--     estado: 'ativa' | 'limite' | 'inatividade' | 'revogada' (sempre uma linha; datas nulas em 'revogada').
--   plataforma.superadmin_sessao_situacao(p_token_hash plataforma.sha256_hex)
--     RETURNS TABLE (estado text, iniciada_em timestamptz, ultimo_uso_em timestamptz, expira_em timestamptz,
--       agora timestamptz)
--     SECURITY DEFINER, EXECUTE só do macuxierp_config; não renova o ultimo_uso_em (sempre uma linha).
--   plataforma.sessao_superadmin_valida(uuid, text, boolean): mesma assinatura, ociosidade de 30 para 60 min.
--   plataforma.superadmin_abrir_sessao_pelo_bko(...): mesma assinatura; exige a sessão do BKO ativa (1 h e 12 h).
-- Internas (sem assinatura pública; RD-2476):
--   plataforma.sessao_tempos() → (ociosa, maxima_bko, maxima_config, toque): os tempos num lugar só no SQL, espelho
--     de SESSAO_OCIOSA_MAX_MS, SESSAO_MAXIMA_BKO_MS, SESSAO_MAXIMA_CONFIG_MS e SESSAO_TOQUE_MS do platform-sdk.
--   plataforma.sessao_familia_estado(p_tenant, p_familia, p_ociosidade, p_maximo) → (estado, iniciada_em,
--     ultimo_uso_em): a regra da família (menor início, maior uso; limite antes de inatividade), sem gravar nada.
--
-- SQLSTATE (a API traduz):
--   23514  (check_violation) sessao_tocar com p_contar_uso, p_ociosidade ou p_maximo nulo, ou intervalo <= 0  → 500
--          (erro de programação da API, nunca do usuário)
--   As outras recusas continuam as da 0033/0076/0093 (MXS01, MXS11, MXS12, 23514, 23505). A sessão do BKO ociosa
--   ou no limite dá "nenhuma linha" na superadmin_abrir_sessao_pelo_bko, como a sessão do BKO inválida de hoje.

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------
-- BKO: início e último uso da família (plataforma.sessao tem uma linha por giro do refresh).
-- ---------------------------------------------------------------------------------------------------------------
-- O backfill roda só quando a coluna é criada: a reexecução não estende a ociosidade nem mexe no início.
-- S3 A: iniciada_em = menor created_at da família (o login real); a sessão aberta há mais de 12 h cai no primeiro
-- refresh depois da publicação. ultimo_uso_em = now() (o DEFAULT): quem está logado ganha 1 h a partir daqui.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'plataforma.sessao'::regclass
                 AND attname = 'iniciada_em' AND NOT attisdropped) THEN
    ALTER TABLE plataforma.sessao
      ADD COLUMN iniciada_em timestamptz NOT NULL DEFAULT now(),
      ADD COLUMN IF NOT EXISTS ultimo_uso_em timestamptz NOT NULL DEFAULT now();
    UPDATE plataforma.sessao s SET iniciada_em = f.inicio
    FROM (SELECT b.tenant_id, b.familia, min(b.created_at) AS inicio FROM plataforma.sessao b
          GROUP BY b.tenant_id, b.familia) f
    WHERE s.tenant_id = f.tenant_id AND s.familia = f.familia
      AND s.revogada_em IS NULL AND s.deleted_at IS NULL AND s.expira_em > now();
  END IF;
END $$;
ALTER TABLE plataforma.sessao ADD COLUMN IF NOT EXISTS ultimo_uso_em timestamptz NOT NULL DEFAULT now();
COMMENT ON COLUMN plataforma.sessao.iniciada_em IS
  'Login que abriu a família (0094, RN-CORE-41): a linha nova do giro copia o da anterior. A sessão termina em iniciada_em + 12 h (sessao_tocar). Backfill: menor created_at da família (S3 A). T-0141.';
COMMENT ON COLUMN plataforma.sessao.ultimo_uso_em IS
  'Último uso real da família (0094, RN-CORE-41): o giro do refresh copia, não renova. Gravado pela sessao_tocar com p_contar_uso, no máximo a cada 30 s. A sessão termina 1 h depois. T-0141.';

-- Os tempos da RN-CORE-41 num lugar só no SQL. Espelho do platform-sdk (sessao-inatividade.ts); o teste da 0094
-- confere os valores. Mudar aqui é migração nova, junto com o SDK.
CREATE OR REPLACE FUNCTION plataforma.sessao_tempos(OUT ociosa interval, OUT maxima_bko interval,
  OUT maxima_config interval, OUT toque interval)
  LANGUAGE sql IMMUTABLE PARALLEL SAFE SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
  AS $$ SELECT interval '60 minutes', interval '12 hours', interval '8 hours', interval '30 seconds' $$;
COMMENT ON FUNCTION plataforma.sessao_tempos() IS
  'Interna (0094, RN-CORE-41, T-0141, RD-2476): os tempos da sessão num lugar só no SQL, espelho do platform-sdk: ociosa = SESSAO_OCIOSA_MAX_MS (60 min, BKO e /config), maxima_bko = SESSAO_MAXIMA_BKO_MS (12 h), maxima_config = SESSAO_MAXIMA_CONFIG_MS (8 h), toque = SESSAO_TOQUE_MS (30 s). Só leitura de constantes. EXECUTE do macuxierp_app (a sessao_tocar é SECURITY INVOKER).';

-- A regra da família do BKO (RN-CORE-41), uma só para a sessao_tocar e a superadmin_abrir_sessao_pelo_bko: sobre a
-- família toda (as linhas giradas contam), o menor início e o maior uso; limite antes de inatividade; o instante
-- exato já expira. Não trava nem grava (quem chama trava e revoga). SECURITY INVOKER: no app, dentro da RLS.
CREATE OR REPLACE FUNCTION plataforma.sessao_familia_estado(p_tenant uuid, p_familia uuid, p_ociosidade interval,
  p_maximo interval)
  RETURNS TABLE (estado text, iniciada_em timestamptz, ultimo_uso_em timestamptz)
  LANGUAGE sql STABLE SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT CASE WHEN f.inicio <= now() - p_maximo THEN 'limite'
              WHEN f.uso <= now() - p_ociosidade THEN 'inatividade'
              ELSE 'ativa' END,
    f.inicio, f.uso
  FROM (SELECT min(s.iniciada_em) AS inicio, max(s.ultimo_uso_em) AS uso FROM plataforma.sessao s
        WHERE s.tenant_id = p_tenant AND s.familia = p_familia AND s.deleted_at IS NULL) f
$$;
COMMENT ON FUNCTION plataforma.sessao_familia_estado(uuid, uuid, interval, interval) IS
  'Interna (0094, RN-CORE-41, T-0141, RD-2476): a regra única da família da sessão do BKO, sem travar nem gravar. Menor iniciada_em e maior ultimo_uso_em da família (linhas giradas contam, excluídas não); estado limite (inicio <= now() - p_maximo), senão inatividade (uso <= now() - p_ociosidade), senão ativa. Família sem linha = estado ativa com datas nulas: quem chama confere antes as linhas vivas. Chamada pela sessao_tocar e pela superadmin_abrir_sessao_pelo_bko. EXECUTE do macuxierp_app (SECURITY INVOKER, RLS do tenant).';

-- RN-CORE-41: confere e toca a sessão do BKO pela família. Limite antes de inatividade; o instante exato já expira.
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
  'BKO (0094, RN-CORE-41, T-0141): confere a família da sessão do tenant atual (RLS, SECURITY INVOKER). Sem linha viva = revogada. Menor iniciada_em <= agora - p_maximo = limite; maior ultimo_uso_em <= agora - p_ociosidade = inatividade; nos dois casos revoga a família na mesma transação (a API faz o commit antes do 401). Senão ativa; com p_contar_uso grava ultimo_uso_em = now() se o último tiver mais de 30 s. Sempre uma linha. 23514 em parâmetro nulo ou intervalo <= 0. Só macuxierp_app.';

-- ---------------------------------------------------------------------------------------------------------------
-- /config: ociosidade de 30 para 60 min (mesma assinatura e mesmo corpo da 0033).
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION plataforma.sessao_superadmin_valida(p_sessao uuid, p_token_hash text,
  p_permitir_troca boolean)
  RETURNS TABLE (sessao_id uuid, superadmin_id uuid, nome text, deve_trocar_senha boolean, expira_em timestamptz)
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  UPDATE plataforma.sessao_superadmin x SET ultimo_uso_em = now()
  FROM plataforma.superadmin a
  WHERE ((p_sessao IS NOT NULL AND x.id = p_sessao) OR (p_token_hash IS NOT NULL AND x.token_hash = p_token_hash))
    AND a.id = x.superadmin_id
    AND x.revogada_em IS NULL AND x.deleted_at IS NULL AND x.expira_em > now()
    AND x.ultimo_uso_em > now() - (plataforma.sessao_tempos()).ociosa
    AND a.ativo AND a.deleted_at IS NULL
    AND (p_permitir_troca OR NOT a.deve_trocar_senha)
  RETURNING x.id, x.superadmin_id, a.nome, a.deve_trocar_senha, x.expira_em
$$;
COMMENT ON FUNCTION plataforma.sessao_superadmin_valida(uuid, text, boolean) IS
  'Interna (0033; 60 min na 0094, RN-CORE-41): a regra única de sessão de superadmin válida (pelo id ou pelo hash do token): não revogada, não excluída, expira_em > now() (máximo de 8 h), menos de 60 min ociosa, superadmin ativo e não excluído e, salvo p_permitir_troca, sem troca de senha pendente; renova ultimo_uso_em. Vazio se inválida. ADR 0012 §1 e §4, ADR 0023. T-0050, T-0141.';
COMMENT ON TABLE plataforma.sessao_superadmin IS
  'Sessão do portal /config (ADR 0012, ADR 0023): token só em SHA-256; expira com 60 min sem uso (ultimo_uso_em) ou no expira_em (máximo de 8 h), RN-CORE-41 (0094); vencida, ociosa ou revogada há mais de 30 dias sai em superadmin_abrir_sessao. Sem GRANT a papel nenhum. T-0050, T-0141.';

-- Situação da sessão do /config sem tocar o uso (aviso em segundo plano e motivo depois de um 401).
CREATE OR REPLACE FUNCTION plataforma.superadmin_sessao_situacao(p_token_hash plataforma.sha256_hex)
  RETURNS TABLE (estado text, iniciada_em timestamptz, ultimo_uso_em timestamptz, expira_em timestamptz,
    agora timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  WITH s AS (
    SELECT x.created_at, x.ultimo_uso_em, x.expira_em,
      x.revogada_em IS NULL AND x.deleted_at IS NULL AND a.ativo AND a.deleted_at IS NULL AS viva
    FROM plataforma.sessao_superadmin x JOIN plataforma.superadmin a ON a.id = x.superadmin_id
    WHERE p_token_hash IS NOT NULL AND x.token_hash = p_token_hash
  )
  SELECT CASE WHEN s.viva IS NOT TRUE THEN 'revogada'
              WHEN s.expira_em <= now() THEN 'limite'
              WHEN s.ultimo_uso_em <= now() - (plataforma.sessao_tempos()).ociosa THEN 'inatividade'
              ELSE 'ativa' END,
    CASE WHEN s.viva THEN s.created_at END,
    CASE WHEN s.viva THEN s.ultimo_uso_em END,
    CASE WHEN s.viva THEN s.expira_em END,
    now()
  FROM (SELECT 1) um LEFT JOIN s ON true
$$;
COMMENT ON FUNCTION plataforma.superadmin_sessao_situacao(plataforma.sha256_hex) IS
  'Portal /config (0094, RN-CORE-41, T-0141): a situação da sessão do hash do token, sem renovar o ultimo_uso_em e sem gravar nada. Sempre uma linha: revogada (sem sessão, revogada, excluída, superadmin inativo ou excluído; datas nulas), limite (expira_em <= now(), máximo de 8 h), inatividade (60 min sem uso) ou ativa; iniciada_em = created_at. Mesma ordem e mesmos 60 min da sessao_superadmin_valida. Só macuxierp_config.';

-- ---------------------------------------------------------------------------------------------------------------
-- Entrada pelo BKO (0076, 0093): igual à 0093, mais a sessão do BKO ativa (1 h sem uso e 12 h desde o login) e o
-- fim do /config no menor entre p_expira_max, o refresh, as 12 h do BKO e agora + 8 h.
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
  v_tempos record;
  v_estado text;
  v_inicio timestamptz;
BEGIN
  v_tempos := plataforma.sessao_tempos();
  -- Sessão do BKO válida: só lida e travada contra a chamada concorrente do mesmo refresh.
  SELECT x.* INTO v_bko FROM plataforma.sessao x
  WHERE x.refresh_hash = p_refresh_hash AND x.revogada_em IS NULL AND x.deleted_at IS NULL AND x.expira_em > now()
  FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  -- 0094 (RN-CORE-41): a sessão do BKO tem de estar ativa, com a regra da sessao_tocar (família toda).
  SELECT e.estado, e.iniciada_em INTO v_estado, v_inicio
  FROM plataforma.sessao_familia_estado(v_bko.tenant_id, v_bko.familia, v_tempos.ociosa, v_tempos.maxima_bko) e;
  IF v_estado <> 'ativa' THEN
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
  v_expira := least(p_expira_max, v_bko.expira_em, v_inicio + v_tempos.maxima_bko, now() + v_tempos.maxima_config);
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
  'Portal /config pelo BKO (0076; reautenticação na 0093; inatividade na 0094): pelo hash do refresh do BKO (não revogado, não excluído, não vencido; família ativa pela RN-CORE-41, com menos de 60 min sem uso e menos de 12 h desde o login; tenant ativo; usuário ativo e não excluído; senão nenhuma linha), acha o superadmin do mesmo e-mail normalizado, recusa com MXS12 a família do BKO iniciada antes de reautenticar_desde (inativação ou concessão de Administração, 0093), revoga a sessão do /config aberta antes pela mesma família do BKO, abre a nova com expira_em = least(p_expira_max, expira_em do refresh, iniciada_em do BKO + 12 h, agora + 8 h) e origem_sessao_bko, e audita plataforma.superadmin.entrar_pelo_bko no tenant de referência com {tenant_origem, usuario_id, sessao_bko_id}. Não conta como uso do BKO. MXS11 (troca pendente do usuário), MXS12 (sem superadmin apto ou reautenticação exigida), 23514 (validade), 23505 (token repetido). Só macuxierp_config.';

-- ---------------------------------------------------------------------------------------------------------------
-- Privilégios: nada para PUBLIC; sessao_tocar só do app; a situação só do config. As de CREATE OR REPLACE mantêm
-- os seus (sessao_superadmin_valida interna; superadmin_abrir_sessao_pelo_bko só do config).
-- ---------------------------------------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION plataforma.sessao_tocar(uuid, boolean, interval, interval),
  plataforma.superadmin_sessao_situacao(plataforma.sha256_hex), plataforma.sessao_tempos(),
  plataforma.sessao_familia_estado(uuid, uuid, interval, interval) FROM PUBLIC;
-- Internas: só o app, porque a sessao_tocar é SECURITY INVOKER; as SECURITY DEFINER do config rodam como o dono.
GRANT EXECUTE ON FUNCTION plataforma.sessao_tempos(),
  plataforma.sessao_familia_estado(uuid, uuid, interval, interval) TO macuxierp_app;
GRANT EXECUTE ON FUNCTION plataforma.sessao_tocar(uuid, boolean, interval, interval) TO macuxierp_app;
GRANT EXECUTE ON FUNCTION plataforma.superadmin_sessao_situacao(plataforma.sha256_hex) TO macuxierp_config;

-- Rollback (manual, numa transação; a API da T-0141 sai antes, porque chama as funções novas):
--   1. reaplicar o CREATE OR REPLACE da sessao_superadmin_valida da 0033 (30 min) com o COMMENT dela e o COMMENT
--      da tabela plataforma.sessao_superadmin da 0033;
--   2. reaplicar o CREATE OR REPLACE da superadmin_abrir_sessao_pelo_bko da 0093 com o COMMENT dela;
--   3. DROP FUNCTION plataforma.sessao_tocar(uuid, boolean, interval, interval),
--      plataforma.superadmin_sessao_situacao(plataforma.sha256_hex),
--      plataforma.sessao_familia_estado(uuid, uuid, interval, interval), plataforma.sessao_tempos();
--   4. as colunas plataforma.sessao.iniciada_em e ultimo_uso_em podem ficar (a API anterior não as lê); para tirar:
--      ALTER TABLE plataforma.sessao DROP COLUMN IF EXISTS iniciada_em, DROP COLUMN IF EXISTS ultimo_uso_em;
