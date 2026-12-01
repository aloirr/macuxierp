-- 0110 — Perfis Master, Administrador e Analista; matriz de permissões editável pelo Master; e-mail editável com HMAC
-- na auditoria; senha temporária de 24 h enviada pela equipe (T-0165, v0.3.44; ADR 0012 emenda §1-C §8 "Banco";
-- RN-CORE-53 a RN-CORE-59). Decisões do Alexandre (01/12/2026, ~08h12, Manaus): "T65 aprovado / D1 sim / D3 trava fixa
-- / D6 sim / D7 sim"; D4 = A (só HMAC); D5 = A (24 h no envio pela equipe; o Esqueci segue com 72 h).
-- Aditiva e reexecutável: CREATE TABLE/INDEX IF NOT EXISTS, DROP/ADD CONSTRAINT, INSERT ... ON CONFLICT DO NOTHING,
-- CREATE OR REPLACE, DROP FUNCTION IF EXISTS + CREATE (só onde o retorno ganha coluna ou o parâmetro muda de nome),
-- overloads novos ao lado dos antigos, COMMENT ON e REVOKE/GRANT. A API anterior roda sobre ela: as assinaturas que ela
-- chama continuam (equipe_criar com 5 textos, equipe_editar com 4 argumentos, empresa_usuario_editar com 4,
-- superadmin_sessao_por_token com a coluna nova no fim, lida pelo nome). Risco aceito: a conta que o D1 passa a
-- 'administrador' recebe da API anterior o perfil que o SDK anterior não conhece, até a API nova subir (mesma janela da
-- publicação; ADR §8, a apps/web sai junto).
-- O porquê, o rollback e os testes: docs/banco/README.md, seção "Perfis da plataforma, e-mail e senha temporária (0110)".
--
-- =================================================================================================================
-- CONTRATO SQL (engenheiro-software e modulo-core codam contra ele). Todas SECURITY DEFINER, search_path fixo
-- (pg_catalog, pg_temp), EXECUTE só do macuxierp_config; a sessão vem do SET LOCAL macuxierp.sessao_superadmin.
-- Auditoria na mesma transação, no tenant de referência (equipe e perfis) ou no da empresa (usuários dos clientes),
-- nunca com e-mail, nome, senha ou hash. "Repetição" = mesmo request_id (e alvo): nada muda e devolve o mesmo.
-- Assuntos: empresas, usuarios_plataforma, usuarios_clientes, integracao, auditoria, notificacoes.
-- Verbos: ver, criar, editar, inativar. Perfis: superadmin (Master, nível 3), administrador (2), consulta_equipe
-- (Analista, 1). Matriz (jsonb): {"<assunto>": {"ver": bool, "criar": bool, "editar": bool, "inativar": bool}, ...},
-- sempre com os 6 assuntos e os 4 verbos. HMAC: hex minúsculo de 32 caracteres (HMAC-SHA256 truncado, ADR §4, D4 A).
--
--   plataforma.equipe_criar(p_nome text, p_email text, p_perfil text, p_temporaria_hash text, p_request_id text)
--     RETURNS uuid. Perfil administrador|consulta_equipe; a conta nasce com senha_hash inutilizável (ninguém a conhece),
--     a temporária (argon2id, gerada e enviada pela API) válida por 24 h e deve_trocar_senha. Usuários da plataforma ×
--     criar. A API anterior passa aqui a senha provisória que exibe: ela vira a temporária de 24 h.
--   plataforma.equipe_editar(p_id uuid, p_nome text, p_perfil text, p_email text, p_email_atual text, p_hmac_de text,
--     p_hmac_para text, p_request_id text) RETURNS void. NULL = não muda. Trocar o e-mail exige p_email_atual (o que a
--     API leu e usou no HMAC de) e os dois HMAC. Usuários da plataforma × editar. Audita plataforma.equipe.editar
--     {perfil, ativo} (nome ou perfil) e plataforma.equipe.trocar_email {de_hmac, para_hmac} (e-mail).
--   plataforma.equipe_editar(p_id uuid, p_nome text, p_perfil text, p_request_id text) RETURNS void (0093, mantida
--     para a API anterior: chama a de cima sem e-mail).
--   plataforma.equipe_situacao(p_id uuid, p_ativo boolean, p_request_id text) RETURNS void (0093; agora com a matriz,
--     Usuários da plataforma × inativar, e as travas).
--   plataforma.equipe_enviar_senha_temporaria(p_id uuid, p_temporaria_hash text, p_request_id text)
--     RETURNS timestamptz (expira_em = agora + 24 h). Substitui a anterior; não mexe na senha atual nem nas sessões.
--     Usuários da plataforma × editar. Audita plataforma.equipe.enviar_senha_temporaria {validade_horas: 24}.
--   plataforma.usuario_enviar_senha_temporaria(p_id uuid, p_usuario uuid, p_temporaria_hash text, p_request_id text)
--     RETURNS timestamptz. p_id = empresa. Usuários dos clientes × editar. Audita, no tenant da empresa,
--     plataforma.usuario.enviar_senha_temporaria {validade_horas: 24}.
--   plataforma.empresa_usuario_editar(p_id uuid, p_usuario uuid, p_patch jsonb, p_email_atual text, p_hmac_de text,
--     p_hmac_para text, p_request_id text) RETURNS jsonb (usuario_json). p_patch aceita nome, perfil, filial_ids e
--     email. Usuários dos clientes × editar. Audita plataforma.usuario.editar {campos} e
--     plataforma.usuario.trocar_email {de_hmac, para_hmac}. A de 4 argumentos (0078) chama esta sem e-mail.
--   plataforma.empresa_usuario_email(p_id uuid, p_usuario uuid) RETURNS text. O e-mail do usuário do cliente para a
--     janela Editar e o HMAC de. Usuários dos clientes × editar. Audita plataforma.usuario.revelar_email sem o e-mail.
--   plataforma.perfis_ler() RETURNS TABLE (perfil text, assunto text, verbo text, permitido boolean, travado boolean).
--     As 48 linhas de administrador e consulta_equipe. Só o Master.
--   plataforma.perfis_editar(p_perfil text, p_permissoes jsonb, p_request_id text) RETURNS jsonb (a matriz vigente
--     do perfil). p_permissoes no formato da matriz, parcial (só os pares enviados mudam). Só o Master. Audita
--     plataforma.perfil.editar com antes e depois {perfil, pares: {"<assunto>.<verbo>": bool}}, só os pares mudados.
--   plataforma.superadmin_sessao_por_token(p_token_hash plataforma.sha256_hex) RETURNS TABLE (sessao_id, superadmin_id,
--     nome, deve_trocar_senha, expira_em, perfil, permissoes jsonb): a coluna nova no fim é a matriz vigente do perfil
--     (o Master com tudo), lida do banco a cada chamada (RN-CORE-55).
--   Internas (sem EXECUTE para ninguém): exigir_permissao_plataforma(p_assunto, p_verbo) RETURNS uuid;
--   exigir_pode_agir(p_alvo_perfil text, p_alvo_id uuid DEFAULT NULL) RETURNS uuid; exigir_perfil_master();
--   matriz_do_perfil(text); nivel_perfil_plataforma(text); par_travado(text, text, text); permissao_da_funcao();
--   senha_inutilizavel(); exigir_hmac_email(text, text). A exigir_superadmin() (sem argumento) passa a ler a matriz
--   pelo par da função que a chamou (permissao_da_funcao); com true, segue a da própria conta (0093).
--
-- SQLSTATE (a API traduz; nenhuma mensagem leva nome, e-mail, senha nem hash):
--   MXS01  sessão do /config inválida (0033)                                                        → 401
--   MXS13  perfil sem a permissão na matriz vigente; Perfis só para o Master (0093, ampliado)         → 403
--   MXS16  trava fixa da hierarquia (novo): conta Master pela tela; alvo ou perfil concedido acima do
--          nível do ator; a própria conta; o Analista sobre conta da plataforma (D3)                  → 403 HIERARQUIA
--   MXS17  p_email_atual diferente do e-mail vigente do alvo (o HMAC de não confere; recarregar) (novo) → 409
--   MXS15  e-mail já usado por outra conta da plataforma não excluída (0093)                          → 409
--   23505  email_em_uso entre os usuários dos clientes (0079)                                         → 409
--   MXU01  último administrador ativo do cliente (0078)                                               → 409
--   P0002  alvo (membro, empresa ou usuário) não encontrado ou excluído                               → 404
--   23514  campo obrigatório ou fora da lista; DETAIL: perfil_invalido, email_invalido, hmac_invalido,
--          hash_invalido, alvo_inativo, permissao_invalida, par_travado                               → 400/422
-- =================================================================================================================

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Perfil administrador (RN-CORE-53). O padrão da coluna segue 'superadmin': o operador.sh cria o Master por INSERT
--    sem a coluna (ADR 0012 §5).
-- ---------------------------------------------------------------------------------------------------------------
ALTER TABLE plataforma.superadmin DROP CONSTRAINT IF EXISTS superadmin_perfil_check,
  ADD CONSTRAINT superadmin_perfil_check CHECK (perfil IN ('superadmin', 'administrador', 'consulta_equipe'));
COMMENT ON COLUMN plataforma.superadmin.perfil IS
  'Perfil de plataforma (0093; três na 0110, RN-CORE-53): superadmin (Master, nível 3, só pelo operador.sh), administrador (2) ou consulta_equipe (Analista, 1). Lido a cada chamada. O padrão (superadmin) é o do INSERT do operador.';

-- ---------------------------------------------------------------------------------------------------------------
-- 2. D1: as contas superadmin criadas ou promovidas pela tela viram administrador; as do operador (auditoria
--    plataforma.superadmin.criar) e as sem origem na tela ficam Master. Uma auditoria por conta, sem autor (é a
--    migração), só com {perfil}. Reexecutada, não acha mais nada.
-- ---------------------------------------------------------------------------------------------------------------
DO $d1$
DECLARE
  r record;
  v_n integer := 0;
BEGIN
  FOR r IN
    SELECT s.id FROM plataforma.superadmin s
     WHERE s.perfil = 'superadmin'
       AND NOT EXISTS (SELECT 1 FROM plataforma.auditoria a
                        WHERE a.acao = 'plataforma.superadmin.criar' AND a.entidade_id = s.id)
       AND EXISTS (SELECT 1 FROM plataforma.auditoria a
                    WHERE a.acao IN ('plataforma.equipe.criar', 'plataforma.equipe.editar') AND a.entidade_id = s.id
                      AND a.depois ->> 'perfil' = 'superadmin')
     ORDER BY s.id
     FOR UPDATE
  LOOP
    UPDATE plataforma.superadmin SET perfil = 'administrador', updated_at = now() WHERE id = r.id;
    INSERT INTO plataforma.auditoria (tenant_id, usuario_id, superadmin_id, acao, entidade, entidade_id, antes, depois,
      request_id)
    VALUES (plataforma.tenant_referencia(), NULL, NULL, 'plataforma.equipe.migrar_perfil', 'superadmin', r.id,
      jsonb_build_object('perfil', 'superadmin'), jsonb_build_object('perfil', 'administrador'), '0110');
    v_n := v_n + 1;
  END LOOP;
  RAISE NOTICE '0110 (D1): % conta(s) superadmin da tela passaram a administrador', v_n;
END $d1$;

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Matriz (RN-CORE-55): uma linha por perfil editável × assunto × verbo, no tenant de referência. Regra 5 e RLS
--    (preparar_tabela, sem FORCE, molde da 0033); sem GRANT a papel nenhum: só as funções desta migração leem e
--    gravam. O Master não tem linha (tem tudo, sempre). A trava D3 também fica no CHECK.
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION plataforma.assuntos_plataforma() RETURNS text[]
  LANGUAGE sql IMMUTABLE
  SET search_path = pg_catalog, pg_temp
  AS $$ SELECT ARRAY['empresas', 'usuarios_plataforma', 'usuarios_clientes', 'integracao', 'auditoria',
    'notificacoes']::text[] $$;
COMMENT ON FUNCTION plataforma.assuntos_plataforma() IS
  'Interna (0110, T-0165): os assuntos da matriz da plataforma, na ordem da tela Perfis (ADR 0012 §1-C §2).';

CREATE OR REPLACE FUNCTION plataforma.verbos_plataforma() RETURNS text[]
  LANGUAGE sql IMMUTABLE
  SET search_path = pg_catalog, pg_temp
  AS $$ SELECT ARRAY['ver', 'criar', 'editar', 'inativar']::text[] $$;
COMMENT ON FUNCTION plataforma.verbos_plataforma() IS
  'Interna (0110, T-0165): os verbos da matriz da plataforma, na ordem da tela Perfis.';

CREATE OR REPLACE FUNCTION plataforma.nivel_perfil_plataforma(p_perfil text) RETURNS integer
  LANGUAGE sql IMMUTABLE
  SET search_path = pg_catalog, pg_temp
  AS $$ SELECT CASE p_perfil WHEN 'superadmin' THEN 3 WHEN 'administrador' THEN 2 WHEN 'consulta_equipe' THEN 1 END $$;
COMMENT ON FUNCTION plataforma.nivel_perfil_plataforma(text) IS
  'Interna (0110, RN-CORE-54): Master (superadmin) 3 > Administrador 2 > Analista (consulta_equipe) 1; fora da lista, NULL.';

CREATE OR REPLACE FUNCTION plataforma.par_travado(p_perfil text, p_assunto text, p_verbo text) RETURNS boolean
  LANGUAGE sql IMMUTABLE
  SET search_path = pg_catalog, pg_temp
  AS $$ SELECT coalesce(p_perfil = 'consulta_equipe' AND p_assunto = 'usuarios_plataforma' AND p_verbo <> 'ver', false) $$;
COMMENT ON FUNCTION plataforma.par_travado(text, text, text) IS
  'Interna (0110, D3 trava fixa, RN-CORE-54): o Analista nunca cria, edita ou inativa conta da plataforma; nem o Master liga o par.';

CREATE TABLE IF NOT EXISTS plataforma.perfil_permissao (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL DEFAULT plataforma.tenant_referencia() REFERENCES plataforma.tenant (id),
  perfil text NOT NULL CHECK (perfil IN ('administrador', 'consulta_equipe')),
  assunto text NOT NULL CHECK (assunto = ANY (plataforma.assuntos_plataforma())),
  verbo text NOT NULL CHECK (verbo = ANY (plataforma.verbos_plataforma())),
  permitido boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  external_id text CHECK (length(external_id) <= 64),
  CONSTRAINT perfil_permissao_tenant_referencia CHECK (tenant_id = plataforma.tenant_referencia()),
  CONSTRAINT perfil_permissao_trava_analista CHECK (NOT (permitido AND plataforma.par_travado(perfil, assunto, verbo)))
);
SELECT controle.preparar_tabela('plataforma.perfil_permissao');
CREATE UNIQUE INDEX IF NOT EXISTS perfil_permissao_par_uq ON plataforma.perfil_permissao (tenant_id, perfil, assunto, verbo)
  WHERE deleted_at IS NULL;
COMMENT ON TABLE plataforma.perfil_permissao IS
  'Matriz de permissões da plataforma (0110, T-0165, RN-CORE-55): Administrador e Analista × assunto × verbo, no tenant de referência; o Master edita pela tela Perfis (perfis_editar). O Master não tem linha (tudo, sempre). Sem GRANT: só as funções SECURITY DEFINER da 0110 leem e gravam. Lida a cada chamada.';
COMMENT ON CONSTRAINT perfil_permissao_trava_analista ON plataforma.perfil_permissao IS
  'D3 (trava fixa): o Analista nunca tem criar, editar ou inativar em usuarios_plataforma (par_travado).';

-- Padrão da ADR 0012 §1-C §2. ON CONFLICT DO NOTHING: reexecutar não desfaz o que o Master mudou.
INSERT INTO plataforma.perfil_permissao (perfil, assunto, verbo, permitido)
SELECT p.perfil, a.assunto, v.verbo,
  CASE WHEN p.perfil = 'administrador' THEN true
       WHEN a.assunto = 'usuarios_clientes' THEN true
       ELSE v.verbo = 'ver' END
FROM (VALUES ('administrador'), ('consulta_equipe')) p (perfil)
CROSS JOIN unnest(plataforma.assuntos_plataforma()) a (assunto)
CROSS JOIN unnest(plataforma.verbos_plataforma()) v (verbo)
ON CONFLICT (tenant_id, perfil, assunto, verbo) WHERE deleted_at IS NULL DO NOTHING;

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Guardas.
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION plataforma.matriz_do_perfil(p_perfil text) RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT jsonb_object_agg(a.assunto, (
           SELECT jsonb_object_agg(v.verbo,
                    p_perfil = 'superadmin'
                    OR (NOT plataforma.par_travado(p_perfil, a.assunto, v.verbo)
                        AND coalesce((SELECT pp.permitido FROM plataforma.perfil_permissao pp
                                       WHERE pp.tenant_id = plataforma.tenant_referencia() AND pp.perfil = p_perfil
                                         AND pp.assunto = a.assunto AND pp.verbo = v.verbo
                                         AND pp.deleted_at IS NULL), false)))
             FROM unnest(plataforma.verbos_plataforma()) v (verbo)))
  FROM unnest(plataforma.assuntos_plataforma()) a (assunto)
$$;
COMMENT ON FUNCTION plataforma.matriz_do_perfil(text) IS
  'Interna (0110, RN-CORE-55): a matriz vigente do perfil {assunto: {verbo: bool}} com os 6 assuntos e os 4 verbos; o Master (superadmin) com tudo; par sem linha = false; a trava D3 sempre false. Perfil desconhecido = tudo false.';

CREATE OR REPLACE FUNCTION plataforma.exigir_permissao_plataforma(p_assunto text, p_verbo text) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid;
  v_perfil text;
BEGIN
  IF p_assunto IS NULL OR NOT (p_assunto = ANY (plataforma.assuntos_plataforma()))
     OR p_verbo IS NULL OR NOT (p_verbo = ANY (plataforma.verbos_plataforma())) THEN
    RAISE EXCEPTION 'par de permissão fora da lista' USING ERRCODE = 'check_violation', DETAIL = 'permissao_invalida';
  END IF;
  v_sa := plataforma.exigir_membro_equipe();
  SELECT s.perfil INTO v_perfil FROM plataforma.superadmin s WHERE s.id = v_sa;
  IF v_perfil = 'superadmin' THEN
    RETURN v_sa;
  END IF;
  IF plataforma.par_travado(v_perfil, p_assunto, p_verbo) THEN
    RAISE EXCEPTION 'trava da hierarquia da plataforma' USING ERRCODE = 'MXS16';
  END IF;
  IF NOT coalesce((SELECT pp.permitido FROM plataforma.perfil_permissao pp
                    WHERE pp.tenant_id = plataforma.tenant_referencia() AND pp.perfil = v_perfil
                      AND pp.assunto = p_assunto AND pp.verbo = p_verbo AND pp.deleted_at IS NULL), false) THEN
    RAISE EXCEPTION 'perfil de plataforma sem permissão' USING ERRCODE = 'MXS13';
  END IF;
  RETURN v_sa;
END $$;
COMMENT ON FUNCTION plataforma.exigir_permissao_plataforma(text, text) IS
  'Interna (0110, RN-CORE-55): sessão válida do /config (exigir_membro_equipe, MXS01) e o par (assunto, verbo) permitido ao perfil vigente na matriz lida agora (perfil_permissao); o Master passa sempre. Par travado (D3): MXS16; sem permissão: MXS13; par fora da lista: 23514 permissao_invalida. Devolve o id do ator.';

CREATE OR REPLACE FUNCTION plataforma.exigir_perfil_master() RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_membro_equipe();
BEGIN
  IF NOT EXISTS (SELECT 1 FROM plataforma.superadmin s WHERE s.id = v_sa AND s.perfil = 'superadmin') THEN
    RAISE EXCEPTION 'perfil de plataforma sem permissão' USING ERRCODE = 'MXS13';
  END IF;
  RETURN v_sa;
END $$;
COMMENT ON FUNCTION plataforma.exigir_perfil_master() IS
  'Interna (0110, RN-CORE-55): sessão válida (MXS01) do Master (perfil superadmin); senão MXS13. Tela Perfis.';

CREATE OR REPLACE FUNCTION plataforma.exigir_pode_agir(p_alvo_perfil text, p_alvo_id uuid DEFAULT NULL) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_membro_equipe();
  v_perfil text;
BEGIN
  SELECT s.perfil INTO v_perfil FROM plataforma.superadmin s WHERE s.id = v_sa;
  IF plataforma.nivel_perfil_plataforma(p_alvo_perfil) IS NULL THEN
    RAISE EXCEPTION 'perfil fora da lista' USING ERRCODE = 'check_violation', DETAIL = 'perfil_invalido';
  END IF;
  -- RN-CORE-53: o Master só pelo operador.sh. RN-CORE-54 (D3): o Analista nunca age sobre conta da plataforma;
  -- ninguém age sobre nível acima do seu nem sobre a própria conta.
  IF p_alvo_perfil = 'superadmin' OR v_perfil = 'consulta_equipe'
     OR plataforma.nivel_perfil_plataforma(p_alvo_perfil) > plataforma.nivel_perfil_plataforma(v_perfil)
     OR p_alvo_id = v_sa THEN
    RAISE EXCEPTION 'trava da hierarquia da plataforma' USING ERRCODE = 'MXS16';
  END IF;
  RETURN v_sa;
END $$;
COMMENT ON FUNCTION plataforma.exigir_pode_agir(text, uuid) IS
  'Interna (0110, RN-CORE-53 e 54; trava fixa, fora da matriz): MXS16 se o alvo (ou o perfil concedido) é Master, se o ator é Analista (D3), se o nível do alvo passa o do ator ou se p_alvo_id é o próprio ator. Perfil fora da lista: 23514 perfil_invalido. Sessão inválida: MXS01. Devolve o id do ator.';

CREATE OR REPLACE FUNCTION plataforma.exigir_hmac_email(p_de text, p_para text) RETURNS void
  LANGUAGE plpgsql IMMUTABLE
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  IF p_de IS NULL OR p_para IS NULL OR p_de !~ '^[0-9a-f]{32}$' OR p_para !~ '^[0-9a-f]{32}$' THEN
    RAISE EXCEPTION 'HMAC do e-mail fora do formato' USING ERRCODE = 'check_violation', DETAIL = 'hmac_invalido';
  END IF;
END $$;
COMMENT ON FUNCTION plataforma.exigir_hmac_email(text, text) IS
  'Interna (0110, D4 A): os dois HMAC (de, para) em hex minúsculo de 32 caracteres; senão 23514 hmac_invalido. O banco nunca vê a chave.';

CREATE OR REPLACE FUNCTION plataforma.senha_inutilizavel() RETURNS text
  LANGUAGE sql VOLATILE
  SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT '$argon2id$v=19$m=65536,t=3,p=4$' || rtrim(encode(uuid_send(gen_random_uuid()), 'base64'), '=') || '$'
    || rtrim(encode(uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid()), 'base64'), '=')
$$;
COMMENT ON FUNCTION plataforma.senha_inutilizavel() IS
  'Interna (0110, RN-CORE-58): um argon2id bem formado de sal e resumo aleatórios, sem senha conhecida: a conta criada pela tela só entra pela temporária enviada por e-mail.';

-- A exigir_superadmin() das funções do /config anteriores à 0110 passa a ler a matriz pelo par da função que a chamou
-- (sem reescrever ~60 funções). Função fora da lista: só Master e Administrador (como na 0093). A migração que tocar
-- uma delas troca a chamada pela exigir_permissao_plataforma(assunto, verbo) explícita. O teste da 0110 trava que
-- toda chamadora está na lista.
CREATE OR REPLACE FUNCTION plataforma.permissao_da_funcao() RETURNS TABLE (funcao text, assunto text, verbo text)
  LANGUAGE sql IMMUTABLE
  SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT * FROM (VALUES
    -- Idempotency-Key de toda escrita do /config: qualquer membro (a rota já checou a permissão dela).
    ('plataforma.idem_plataforma_reservar', NULL::text, NULL::text),
    ('plataforma.idem_plataforma_concluir', NULL, NULL),
    -- Empresas
    ('plataforma.empresas_listar', 'empresas', 'ver'),
    ('plataforma.empresa_ler', 'empresas', 'ver'),
    ('plataforma.empresa_filiais_listar', 'empresas', 'ver'),
    ('plataforma.empresa_contato_revelar', 'empresas', 'ver'),
    ('cadastros.portal_carga_situacao', 'empresas', 'ver'),
    ('cadastros.portal_zeragem_fatos', 'empresas', 'ver'),
    ('pedido.portal_zeragem_fatos', 'empresas', 'ver'),
    ('pedido.portal_usos_cadastros', 'empresas', 'ver'),
    ('faturamento.portal_usos_cadastros', 'empresas', 'ver'),
    ('faturamento.portal_pedidos_com_uso', 'empresas', 'ver'),
    ('core.portal_usos_filiais', 'empresas', 'ver'),
    ('plataforma.empresa_criar', 'empresas', 'criar'),
    ('plataforma.empresa_modulos', 'empresas', 'editar'),
    ('plataforma.empresa_gravar_receita', 'empresas', 'editar'),
    ('plataforma.empresa_salvar_ficha', 'empresas', 'editar'),
    ('plataforma.empresa_trocar_cnpj', 'empresas', 'editar'),
    ('cadastros.portal_carga_iniciar', 'empresas', 'editar'),
    ('cadastros.portal_carga_concluir', 'empresas', 'editar'),
    ('plataforma.empresa_situacao', 'empresas', 'inativar'),
    ('cadastros.portal_zerar', 'empresas', 'inativar'),
    ('pedido.portal_zerar', 'empresas', 'inativar'),
    ('faturamento.portal_descartar_a_faturar', 'empresas', 'inativar'),
    ('integracao_fdv.portal_zerar_espelho', 'empresas', 'inativar'),
    ('integracao_fdv.portal_liberar_reenvio_pedidos', 'empresas', 'inativar'),
    ('plataforma.portal_tirar_filiais_dos_usuarios', 'empresas', 'inativar'),
    -- Usuários dos clientes
    ('plataforma.empresa_usuarios_listar', 'usuarios_clientes', 'ver'),
    ('plataforma.empresa_primeiro_admin_email', 'usuarios_clientes', 'ver'),
    ('plataforma.empresa_usuario_criar', 'usuarios_clientes', 'criar'),
    ('plataforma.empresa_primeiro_admin_criar', 'usuarios_clientes', 'criar'),
    ('plataforma.empresa_usuario_redefinir_senha', 'usuarios_clientes', 'editar'),
    ('plataforma.empresa_primeiro_admin_senha', 'usuarios_clientes', 'editar'),
    ('plataforma.usuario_mudar_situacao', 'usuarios_clientes', 'inativar'),
    -- Integração FDV e entrada
    ('integracao_fdv.portal_ler', 'integracao', 'ver'),
    ('integracao_fdv.portal_monitor', 'integracao', 'ver'),
    ('integracao_fdv.portal_log', 'integracao', 'ver'),
    ('integracao_fdv.portal_estado_entidades', 'integracao', 'ver'),
    ('integracao_fdv.portal_ligacoes', 'integracao', 'ver'),
    ('integracao_fdv.portal_cadastros', 'integracao', 'ver'),
    ('integracao_fdv.portal_lote_erros', 'integracao', 'ver'),
    ('cadastros.portal_entrada_ler', 'integracao', 'ver'),
    ('integracao_fdv.portal_credencial_definir', 'integracao', 'editar'),
    ('integracao_fdv.portal_testar', 'integracao', 'editar'),
    ('integracao_fdv.portal_carga_completa', 'integracao', 'editar'),
    ('integracao_fdv.portal_retomar', 'integracao', 'editar'),
    ('integracao_fdv.portal_configurar', 'integracao', 'editar'),
    ('integracao_fdv.portal_reprocessar', 'integracao', 'editar'),
    ('integracao_fdv.portal_credencial_copiar', 'integracao', 'editar'),
    ('cadastros.portal_entrada_credencial_definir', 'integracao', 'editar'),
    ('cadastros.portal_entrada_credencial_copiar', 'integracao', 'editar'),
    ('cadastros.portal_entrada_credencial_revogar', 'integracao', 'inativar'),
    -- Notificações
    ('plataforma.notificacoes_listar', 'notificacoes', 'ver'),
    ('plataforma.notificacao_publicar', 'notificacoes', 'criar'),
    ('plataforma.notificacao_retirar', 'notificacoes', 'inativar')
  ) m (funcao, assunto, verbo)
$$;
COMMENT ON FUNCTION plataforma.permissao_da_funcao() IS
  'Interna (0110, T-0165): o par (assunto, verbo) de cada função do /config anterior à 0110 que chama exigir_superadmin(); assunto nulo = qualquer membro da equipe (Idempotency-Key). Nome com schema, sem argumentos (vale para os overloads).';

CREATE OR REPLACE FUNCTION plataforma.exigir_superadmin(p_permitir_troca boolean DEFAULT false) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_ctx text;
  v_funcao text;
  m record;
  v_sa uuid;
BEGIN
  IF p_permitir_troca THEN
    RETURN plataforma.exigir_membro_equipe(true);
  END IF;
  -- Linha 1 do contexto = esta função; linha 2 = a chamadora (SECURITY DEFINER do /config, dona = migração).
  GET DIAGNOSTICS v_ctx = PG_CONTEXT;
  v_funcao := substring(split_part(v_ctx, E'\n', 2)
    FROM '^PL/pgSQL function ([a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*)\(');
  SELECT p.assunto, p.verbo INTO m FROM plataforma.permissao_da_funcao() p WHERE p.funcao = v_funcao;
  IF FOUND THEN
    IF m.assunto IS NULL THEN
      RETURN plataforma.exigir_membro_equipe();
    END IF;
    RETURN plataforma.exigir_permissao_plataforma(m.assunto, m.verbo);
  END IF;
  v_sa := plataforma.exigir_membro_equipe();
  IF NOT EXISTS (SELECT 1 FROM plataforma.superadmin s
                  WHERE s.id = v_sa AND s.perfil IN ('superadmin', 'administrador')) THEN
    RAISE EXCEPTION 'perfil de plataforma sem permissão' USING ERRCODE = 'MXS13';
  END IF;
  RETURN v_sa;
END $$;
COMMENT ON FUNCTION plataforma.exigir_superadmin(boolean) IS
  'Interna (0033; perfil na 0093; matriz na 0110): com p_permitir_troca, a sessão válida de qualquer perfil (funções da própria conta). Sem ele, o par da função chamadora em permissao_da_funcao() vai à exigir_permissao_plataforma (MXS01, MXS13, MXS16); chamadora fora da lista: só Master e Administrador (senão MXS13). Função nova usa exigir_permissao_plataforma direto.';

-- ---------------------------------------------------------------------------------------------------------------
-- 5. Equipe da plataforma (Usuários da plataforma). Ordem fixa: trava da equipe, permissão na matriz, request_id,
--    repetição, alvo FOR UPDATE, travas da hierarquia (MXS16), gravação e auditoria na mesma transação.
-- ---------------------------------------------------------------------------------------------------------------
DROP FUNCTION IF EXISTS plataforma.equipe_listar();
CREATE FUNCTION plataforma.equipe_listar()
  RETURNS TABLE (id uuid, nome text, email text, situacao text, ultimo_acesso timestamptz, perfil text)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_permissao_plataforma('usuarios_plataforma', 'ver');
  v_ve_perfil boolean;
BEGIN
  SELECT plataforma.nivel_perfil_plataforma(s.perfil) >= 2 INTO v_ve_perfil FROM plataforma.superadmin s WHERE s.id = v_sa;
  RETURN QUERY
  SELECT s.id, s.nome, s.email,
    CASE WHEN NOT s.ativo THEN 'inativo'
         WHEN s.bloqueado_ate > now() THEN 'bloqueado'
         WHEN s.deve_trocar_senha THEN 'troca_de_senha'
         ELSE 'ativo' END,
    s.ultimo_acesso_em,
    CASE WHEN v_ve_perfil THEN s.perfil END
  FROM plataforma.superadmin s
  WHERE s.deleted_at IS NULL
  ORDER BY s.nome, s.id;
END $$;
COMMENT ON FUNCTION plataforma.equipe_listar() IS
  'Portal /config (0092; perfil na 0093; matriz na 0110): a equipe Macuxi ERP não excluída por nome: id, nome, email, situacao, ultimo_acesso e perfil (só para Master e Administrador; nulo para o Analista). Usuários da plataforma × ver (MXS13), MXS01. Só macuxierp_config.';

CREATE OR REPLACE FUNCTION plataforma.equipe_auditoria(p_limite integer DEFAULT 100)
  RETURNS TABLE (id uuid, acao text, ator_id uuid, alvo_id uuid, request_id text, ocorrido_em timestamptz,
    antes jsonb, depois jsonb)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_permissao_plataforma('auditoria', 'ver');
BEGIN
  RETURN QUERY
  SELECT a.id, a.acao, a.superadmin_id, a.entidade_id, a.request_id, a.ocorrido_em,
    CASE WHEN a.antes IS NULL OR a.acao IN ('plataforma.equipe.trocar_email',
                                            'plataforma.equipe.enviar_senha_temporaria') THEN NULL
         ELSE jsonb_build_object('perfil', a.antes -> 'perfil', 'ativo', a.antes -> 'ativo') END,
    CASE WHEN a.depois IS NULL OR a.acao IN ('plataforma.equipe.trocar_email',
                                             'plataforma.equipe.enviar_senha_temporaria') THEN NULL
         ELSE jsonb_build_object('perfil', a.depois -> 'perfil', 'ativo', a.depois -> 'ativo') END
  FROM plataforma.auditoria a
  WHERE a.tenant_id = plataforma.tenant_referencia()
    AND a.acao IN ('plataforma.equipe.criar', 'plataforma.equipe.editar', 'plataforma.equipe.situacao',
                   'plataforma.equipe.trocar_email', 'plataforma.equipe.enviar_senha_temporaria',
                   'plataforma.equipe.migrar_perfil')
    AND a.deleted_at IS NULL
  ORDER BY a.ocorrido_em DESC, a.id DESC
  LIMIT greatest(1, least(coalesce(p_limite, 100), 100));
END $$;
COMMENT ON FUNCTION plataforma.equipe_auditoria(integer) IS
  'Portal /config (0093; 0110): os eventos da equipe (criar, editar, situacao, trocar_email, enviar_senha_temporaria e migrar_perfil do D1) do tenant de referência, mais recentes primeiro, limite 1..100: antes e depois só com {perfil, ativo} (nulos em trocar_email e enviar_senha_temporaria; a tela mostra "E-mail alterado"). Auditoria × ver (MXS13), MXS01. Só macuxierp_config.';

DROP FUNCTION IF EXISTS plataforma.equipe_criar(text, text, text, text, text);
CREATE FUNCTION plataforma.equipe_criar(p_nome text, p_email text, p_perfil text, p_temporaria_hash text,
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
  v_sa := plataforma.exigir_permissao_plataforma('usuarios_plataforma', 'criar');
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
  PERFORM plataforma.exigir_pode_agir(p_perfil);
  IF p_temporaria_hash IS NULL OR p_temporaria_hash NOT LIKE '$argon2id$%' THEN
    RAISE EXCEPTION 'hash da senha temporária fora do argon2id' USING ERRCODE = 'check_violation',
      DETAIL = 'hash_invalido';
  END IF;
  IF v_email NOT LIKE '%_@_%' OR length(v_email) > 254 THEN
    RAISE EXCEPTION 'e-mail fora do formato' USING ERRCODE = 'check_violation', DETAIL = 'email_invalido';
  END IF;
  IF EXISTS (SELECT 1 FROM plataforma.superadmin x WHERE x.email = v_email AND x.deleted_at IS NULL) THEN
    RAISE EXCEPTION 'email_em_uso' USING ERRCODE = 'MXS15';
  END IF;
  BEGIN
    INSERT INTO plataforma.superadmin (email, nome, senha_hash, senha_temporaria_hash, senha_temporaria_expira_em,
      perfil, deve_trocar_senha, ativo)
    VALUES (v_email, btrim(p_nome), plataforma.senha_inutilizavel(), p_temporaria_hash, now() + interval '24 hours',
      p_perfil, true, true)
    RETURNING * INTO s;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'email_em_uso' USING ERRCODE = 'MXS15';
  END;
  PERFORM plataforma.auditar_superadmin(v_ref, v_sa, 'plataforma.equipe.criar', 'superadmin', s.id, NULL,
    plataforma.estado_equipe(s), p_request_id);
  RETURN s.id;
END $$;
COMMENT ON FUNCTION plataforma.equipe_criar(text, text, text, text, text) IS
  'Portal /config (0093; sem senha exibida na 0110, RN-CORE-58): cria o Administrador ou o Analista (e-mail normalizado, nome com trim) com senha_hash inutilizável, a temporária recebida (argon2id) válida por 24 h e troca obrigatória; audita plataforma.equipe.criar {perfil, ativo}. Usuários da plataforma × criar (MXS13; Analista MXS16). Perfil superadmin ou acima do ator: MXS16. MXS15, MXS01, 23514 (perfil_invalido, hash_invalido, email_invalido, obrigatórios). Repetição devolve o mesmo id. Só macuxierp_config.';

CREATE OR REPLACE FUNCTION plataforma.equipe_editar(p_id uuid, p_nome text, p_perfil text, p_email text,
  p_email_atual text, p_hmac_de text, p_hmac_para text, p_request_id text) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_ref uuid := plataforma.tenant_referencia();
  v_sa uuid;
  v_email text;
  v_troca boolean := false;
  a plataforma.superadmin;
  d plataforma.superadmin;
BEGIN
  PERFORM plataforma.travar_equipe();
  v_sa := plataforma.exigir_permissao_plataforma('usuarios_plataforma', 'editar');
  PERFORM plataforma.exigir_request_id(p_request_id);
  IF EXISTS (SELECT 1 FROM plataforma.auditoria x
              WHERE x.tenant_id = v_ref AND x.request_id = p_request_id AND x.entidade_id = p_id
                AND x.acao IN ('plataforma.equipe.editar', 'plataforma.equipe.trocar_email')) THEN
    RETURN;
  END IF;
  IF p_nome IS NULL AND p_perfil IS NULL AND p_email IS NULL THEN
    RAISE EXCEPTION 'campo obrigatório: nome, perfil ou email' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO a FROM plataforma.superadmin x WHERE x.id = p_id AND x.deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'membro da equipe não encontrado' USING ERRCODE = 'no_data_found';
  END IF;
  PERFORM plataforma.exigir_pode_agir(a.perfil, a.id);
  IF p_perfil IS NOT NULL THEN
    PERFORM plataforma.exigir_pode_agir(p_perfil);
  END IF;
  IF p_email IS NOT NULL THEN
    v_email := lower(btrim(p_email));
    IF v_email NOT LIKE '%_@_%' OR length(v_email) > 254 THEN
      RAISE EXCEPTION 'e-mail fora do formato' USING ERRCODE = 'check_violation', DETAIL = 'email_invalido';
    END IF;
    v_troca := v_email <> a.email;
  END IF;
  IF v_troca THEN
    IF p_email_atual IS NULL OR lower(btrim(p_email_atual)) <> a.email THEN
      RAISE EXCEPTION 'e-mail atual divergente' USING ERRCODE = 'MXS17';
    END IF;
    PERFORM plataforma.exigir_hmac_email(p_hmac_de, p_hmac_para);
    IF EXISTS (SELECT 1 FROM plataforma.superadmin x WHERE x.email = v_email AND x.deleted_at IS NULL) THEN
      RAISE EXCEPTION 'email_em_uso' USING ERRCODE = 'MXS15';
    END IF;
  END IF;
  BEGIN
    UPDATE plataforma.superadmin x
    SET nome = coalesce(btrim(p_nome), x.nome), perfil = coalesce(p_perfil, x.perfil),
        email = CASE WHEN v_troca THEN v_email ELSE x.email END, updated_at = now()
    WHERE x.id = a.id
    RETURNING * INTO d;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'email_em_uso' USING ERRCODE = 'MXS15';
  END;
  -- Subir de nível exige nova autenticação (decisão do Alexandre, 0093): revoga as sessões do alvo.
  IF plataforma.nivel_perfil_plataforma(d.perfil) > plataforma.nivel_perfil_plataforma(a.perfil) THEN
    PERFORM plataforma.revogar_sessoes_equipe(a.id);
  END IF;
  IF p_nome IS NOT NULL OR p_perfil IS NOT NULL THEN
    PERFORM plataforma.auditar_superadmin(v_ref, v_sa, 'plataforma.equipe.editar', 'superadmin', a.id,
      plataforma.estado_equipe(a), plataforma.estado_equipe(d), p_request_id);
  END IF;
  IF v_troca THEN
    PERFORM plataforma.auditar_superadmin(v_ref, v_sa, 'plataforma.equipe.trocar_email', 'superadmin', a.id, NULL,
      jsonb_build_object('de_hmac', p_hmac_de, 'para_hmac', p_hmac_para), p_request_id);
  END IF;
END $$;
COMMENT ON FUNCTION plataforma.equipe_editar(uuid, text, text, text, text, text, text, text) IS
  'Portal /config (0110, RN-CORE-54 e 56): muda nome, perfil (administrador ou consulta_equipe) e/ou e-mail (NULL = não muda) do Administrador ou Analista não excluído. Trocar o e-mail exige p_email_atual igual ao vigente (MXS17) e os HMAC de/para da API (23514 hmac_invalido); não revoga sessões. Subir de nível revoga as sessões do alvo. Audita plataforma.equipe.editar {perfil, ativo} e plataforma.equipe.trocar_email {de_hmac, para_hmac}. Usuários da plataforma × editar (MXS13); Master, nível acima, a própria conta e o Analista: MXS16. MXS15, MXS01, P0002, 23514. Só macuxierp_config.';

CREATE OR REPLACE FUNCTION plataforma.equipe_editar(p_id uuid, p_nome text, p_perfil text, p_request_id text)
  RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$ SELECT plataforma.equipe_editar(p_id, p_nome, p_perfil, NULL::text, NULL::text, NULL::text, NULL::text, p_request_id) $$;
COMMENT ON FUNCTION plataforma.equipe_editar(uuid, text, text, text) IS
  'Portal /config (0093; na 0110 só chama a de 8 argumentos sem e-mail, para a API anterior): muda nome e/ou perfil com as regras e os erros da nova. Só macuxierp_config.';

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
  v_sa := plataforma.exigir_permissao_plataforma('usuarios_plataforma', 'inativar');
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
  PERFORM plataforma.exigir_pode_agir(a.perfil, a.id);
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
  'Portal /config (0093; matriz e travas na 0110): inativa ou reativa o Administrador ou Analista não excluído e audita plataforma.equipe.situacao {perfil, ativo}. Inativar revoga as sessões do alvo. O Master nunca pela tela (MXS16; a plataforma nunca fica sem Master, e o operador.sh guarda o último). Usuários da plataforma × inativar (MXS13); nível acima, a própria conta e o Analista: MXS16. MXS01, P0002, 23514. Só macuxierp_config.';

CREATE OR REPLACE FUNCTION plataforma.equipe_enviar_senha_temporaria(p_id uuid, p_temporaria_hash text,
  p_request_id text) RETURNS timestamptz
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_ref uuid := plataforma.tenant_referencia();
  v_sa uuid;
  a plataforma.superadmin;
BEGIN
  PERFORM plataforma.travar_equipe();
  v_sa := plataforma.exigir_permissao_plataforma('usuarios_plataforma', 'editar');
  PERFORM plataforma.exigir_request_id(p_request_id);
  SELECT * INTO a FROM plataforma.superadmin x WHERE x.id = p_id AND x.deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'membro da equipe não encontrado' USING ERRCODE = 'no_data_found';
  END IF;
  IF plataforma.auditoria_repetida(v_ref, 'plataforma.equipe.enviar_senha_temporaria', p_request_id, p_id)
     IS NOT NULL THEN
    RETURN a.senha_temporaria_expira_em;
  END IF;
  PERFORM plataforma.exigir_pode_agir(a.perfil, a.id);
  IF NOT a.ativo THEN
    RAISE EXCEPTION 'conta inativa' USING ERRCODE = 'check_violation', DETAIL = 'alvo_inativo';
  END IF;
  IF p_temporaria_hash IS NULL OR p_temporaria_hash NOT LIKE '$argon2id$%' THEN
    RAISE EXCEPTION 'hash da senha temporária fora do argon2id' USING ERRCODE = 'check_violation',
      DETAIL = 'hash_invalido';
  END IF;
  UPDATE plataforma.superadmin x
  SET senha_temporaria_hash = p_temporaria_hash, senha_temporaria_expira_em = now() + interval '24 hours',
      updated_at = now()
  WHERE x.id = a.id
  RETURNING * INTO a;
  PERFORM plataforma.auditar_superadmin(v_ref, v_sa, 'plataforma.equipe.enviar_senha_temporaria', 'superadmin', a.id,
    NULL, jsonb_build_object('validade_horas', 24), p_request_id);
  RETURN a.senha_temporaria_expira_em;
END $$;
COMMENT ON FUNCTION plataforma.equipe_enviar_senha_temporaria(uuid, text, text) IS
  'Portal /config (0110, RN-CORE-57): grava a temporária (argon2id da API) do Administrador ou Analista ativo e não excluído, válida por 24 h e de uso único (consumida pela superadmin_consumir_temporaria, 0048), substituindo a anterior; não mexe na senha atual nem nas sessões. Devolve expira_em. Audita plataforma.equipe.enviar_senha_temporaria {validade_horas: 24}. Usuários da plataforma × editar (MXS13); Master, nível acima, a própria conta e o Analista: MXS16. MXS01, P0002, 23514 (alvo_inativo, hash_invalido). Repetição devolve a validade gravada. Só macuxierp_config.';

-- ---------------------------------------------------------------------------------------------------------------
-- 6. Usuários dos clientes (/config): e-mail editável, e-mail para a janela Editar e senha temporária.
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION plataforma.empresa_usuario_editar(p_id uuid, p_usuario uuid, p_patch jsonb,
  p_email_atual text, p_hmac_de text, p_hmac_para text, p_request_id text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_permissao_plataforma('usuarios_clientes', 'editar');
  t plataforma.tenant;
  u plataforma.usuario;
  n plataforma.usuario;
  v_chave text;
  v_alterados text[] := '{}';
  v_troca boolean := false;
BEGIN
  IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' THEN
    RAISE EXCEPTION 'alteração inválida' USING ERRCODE = 'check_violation';
  END IF;
  FOR v_chave IN SELECT jsonb_object_keys(p_patch) LOOP
    IF v_chave NOT IN ('nome', 'perfil', 'filial_ids', 'email') THEN
      RAISE EXCEPTION 'campo fora da lista: %', v_chave USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
  t := plataforma.empresa_alvo(p_id, false);
  u := plataforma.usuario_alvo(t.id, p_usuario);
  IF p_request_id IS NOT NULL AND EXISTS (
       SELECT 1 FROM plataforma.auditoria x
        WHERE x.tenant_id = t.id AND x.request_id = p_request_id AND x.entidade_id = u.id
          AND x.acao IN ('plataforma.usuario.editar', 'plataforma.usuario.trocar_email')) THEN
    RETURN plataforma.usuario_json(u);
  END IF;
  n := u;
  IF p_patch ? 'nome' THEN n.nome := btrim(p_patch ->> 'nome'); END IF;
  IF p_patch ? 'perfil' THEN n.perfil := p_patch ->> 'perfil'; END IF;
  IF p_patch ? 'filial_ids' THEN
    BEGIN
      n.filial_ids := coalesce(ARRAY(SELECT jsonb_array_elements_text(p_patch -> 'filial_ids'))::uuid[], '{}');
    EXCEPTION WHEN invalid_text_representation OR invalid_parameter_value THEN
      RAISE EXCEPTION 'campo inválido: filial_ids' USING ERRCODE = 'check_violation';
    END;
  END IF;
  IF p_patch ? 'email' THEN
    n.email := lower(btrim(coalesce(p_patch ->> 'email', '')));
    IF n.email NOT LIKE '%_@_%' OR length(n.email) > 254 THEN
      RAISE EXCEPTION 'e-mail fora do formato' USING ERRCODE = 'check_violation', DETAIL = 'email_invalido';
    END IF;
    v_troca := n.email <> u.email;
  END IF;
  IF nullif(n.nome, '') IS NULL OR n.perfil IS NULL THEN
    RAISE EXCEPTION 'campo obrigatório: %', CASE WHEN n.perfil IS NULL THEN 'perfil' ELSE 'nome' END
      USING ERRCODE = 'check_violation';
  END IF;
  IF n.nome IS DISTINCT FROM u.nome THEN v_alterados := v_alterados || 'nome'::text; END IF;
  IF n.perfil IS DISTINCT FROM u.perfil THEN v_alterados := v_alterados || 'perfil'::text; END IF;
  IF n.filial_ids IS DISTINCT FROM u.filial_ids THEN v_alterados := v_alterados || 'filial_ids'::text; END IF;
  IF cardinality(v_alterados) = 0 AND NOT v_troca THEN
    RETURN plataforma.usuario_json(u);
  END IF;
  IF v_troca THEN
    IF p_email_atual IS NULL OR lower(btrim(p_email_atual)) <> u.email THEN
      RAISE EXCEPTION 'e-mail atual divergente' USING ERRCODE = 'MXS17';
    END IF;
    PERFORM plataforma.exigir_hmac_email(p_hmac_de, p_hmac_para);
    PERFORM plataforma.exigir_email_livre(n.email);
  END IF;
  -- RN-CORE-01: tirar o perfil do último administrador ativo é recusado.
  IF u.perfil = 'administrador' AND n.perfil <> 'administrador' AND u.ativo THEN
    PERFORM plataforma.exigir_outro_admin(t.id, u.id);
  END IF;
  BEGIN
    UPDATE plataforma.usuario
    SET nome = n.nome, perfil = n.perfil, filial_ids = n.filial_ids, email = n.email
    WHERE id = u.id
    RETURNING * INTO n;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'email_em_uso' USING ERRCODE = 'unique_violation';
  END;
  IF cardinality(v_alterados) > 0 THEN
    PERFORM plataforma.auditar_superadmin(t.id, v_sa, 'plataforma.usuario.editar', 'usuario', u.id, NULL,
      jsonb_build_object('campos', to_jsonb(v_alterados)), p_request_id);
  END IF;
  IF v_troca THEN
    PERFORM plataforma.auditar_superadmin(t.id, v_sa, 'plataforma.usuario.trocar_email', 'usuario', u.id, NULL,
      jsonb_build_object('de_hmac', p_hmac_de, 'para_hmac', p_hmac_para), p_request_id);
  END IF;
  RETURN plataforma.usuario_json(n);
END $$;
COMMENT ON FUNCTION plataforma.empresa_usuario_editar(uuid, uuid, jsonb, text, text, text, text) IS
  'Portal /config (0110, RN-CORE-56): altera nome, perfil, filial_ids e/ou email do usuário não excluído da empresa. Trocar o e-mail exige p_email_atual igual ao vigente (MXS17), os HMAC de/para (23514 hmac_invalido) e o e-mail livre no sistema (23505 email_em_uso, 0079); não revoga sessões. Audita plataforma.usuario.editar {campos} e plataforma.usuario.trocar_email {de_hmac, para_hmac}. Repetição com o mesmo request_id não grava. Usuários dos clientes × editar (MXS13), MXS01, MXU01, P0002, 23514. Devolve usuario_json. Só macuxierp_config.';

CREATE OR REPLACE FUNCTION plataforma.empresa_usuario_editar(p_id uuid, p_usuario uuid, p_patch jsonb,
  p_request_id text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  IF jsonb_typeof(p_patch) = 'object' AND p_patch ? 'email' THEN
    RAISE EXCEPTION 'campo fora da lista: email' USING ERRCODE = 'check_violation';
  END IF;
  RETURN plataforma.empresa_usuario_editar(p_id, p_usuario, p_patch, NULL, NULL, NULL, p_request_id);
END $$;
COMMENT ON FUNCTION plataforma.empresa_usuario_editar(uuid, uuid, jsonb, text) IS
  'Portal /config (0078; na 0110 chama a de 7 argumentos sem e-mail, para a API anterior): altera nome, perfil e filial_ids. Só macuxierp_config. RN-CORE-01, RN-CORE-17.';

CREATE OR REPLACE FUNCTION plataforma.empresa_usuario_email(p_id uuid, p_usuario uuid) RETURNS text
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_permissao_plataforma('usuarios_clientes', 'editar');
  t plataforma.tenant := plataforma.empresa_alvo(p_id, false);
  u plataforma.usuario;
BEGIN
  SELECT * INTO u FROM plataforma.usuario x WHERE x.tenant_id = t.id AND x.id = p_usuario AND x.deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'usuário não encontrado' USING ERRCODE = 'no_data_found';
  END IF;
  PERFORM plataforma.auditar_superadmin(t.id, v_sa, 'plataforma.usuario.revelar_email', 'usuario', u.id, NULL, NULL,
    NULL);
  RETURN u.email;
END $$;
COMMENT ON FUNCTION plataforma.empresa_usuario_email(uuid, uuid) IS
  'Portal /config (0110, RN-CORE-56): o e-mail completo do usuário não excluído da empresa, para a janela Editar e o HMAC de da troca; audita plataforma.usuario.revelar_email sem o e-mail. Usuários dos clientes × editar (MXS13), MXS01, P0002. Só macuxierp_config.';

CREATE OR REPLACE FUNCTION plataforma.usuario_enviar_senha_temporaria(p_id uuid, p_usuario uuid, p_temporaria_hash text,
  p_request_id text) RETURNS timestamptz
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_permissao_plataforma('usuarios_clientes', 'editar');
  t plataforma.tenant;
  u plataforma.usuario;
BEGIN
  PERFORM plataforma.exigir_request_id(p_request_id);
  t := plataforma.empresa_alvo(p_id, false);
  u := plataforma.usuario_alvo(t.id, p_usuario);
  IF plataforma.auditoria_repetida(t.id, 'plataforma.usuario.enviar_senha_temporaria', p_request_id, u.id)
     IS NOT NULL THEN
    RETURN u.senha_temporaria_expira_em;
  END IF;
  IF NOT u.ativo THEN
    RAISE EXCEPTION 'usuário inativo' USING ERRCODE = 'check_violation', DETAIL = 'alvo_inativo';
  END IF;
  IF p_temporaria_hash IS NULL OR p_temporaria_hash NOT LIKE '$argon2id$%' THEN
    RAISE EXCEPTION 'hash da senha temporária fora do argon2id' USING ERRCODE = 'check_violation',
      DETAIL = 'hash_invalido';
  END IF;
  UPDATE plataforma.usuario
  SET senha_temporaria_hash = p_temporaria_hash, senha_temporaria_expira_em = now() + interval '24 hours'
  WHERE id = u.id
  RETURNING * INTO u;
  PERFORM plataforma.auditar_superadmin(t.id, v_sa, 'plataforma.usuario.enviar_senha_temporaria', 'usuario', u.id,
    NULL, jsonb_build_object('validade_horas', 24), p_request_id);
  RETURN u.senha_temporaria_expira_em;
END $$;
COMMENT ON FUNCTION plataforma.usuario_enviar_senha_temporaria(uuid, uuid, text, text) IS
  'Portal /config (0110, RN-CORE-57): grava a temporária (argon2id da API) do usuário ativo e não excluído da empresa, válida por 24 h e de uso único (o login do BKO a consome, 0048), substituindo a anterior; não mexe na senha atual nem nas sessões. Devolve expira_em. Audita, no tenant da empresa, plataforma.usuario.enviar_senha_temporaria {validade_horas: 24}. Usuários dos clientes × editar (MXS13), MXS01, P0002, 23514 (alvo_inativo, hash_invalido). Repetição devolve a validade gravada. Só macuxierp_config.';

-- ---------------------------------------------------------------------------------------------------------------
-- 7. Perfis (só o Master) e a sessão com a matriz vigente.
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION plataforma.perfis_ler()
  RETURNS TABLE (perfil text, assunto text, verbo text, permitido boolean, travado boolean)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_perfil_master();
BEGIN
  RETURN QUERY
  SELECT p.perfil, a.assunto, v.verbo, (plataforma.matriz_do_perfil(p.perfil) -> a.assunto ->> v.verbo)::boolean,
    plataforma.par_travado(p.perfil, a.assunto, v.verbo)
  FROM (VALUES (1, 'administrador'), (2, 'consulta_equipe')) p (ordem, perfil)
  CROSS JOIN unnest(plataforma.assuntos_plataforma()) WITH ORDINALITY a (assunto, oa)
  CROSS JOIN unnest(plataforma.verbos_plataforma()) WITH ORDINALITY v (verbo, ov)
  ORDER BY p.ordem, a.oa, v.ov;
END $$;
COMMENT ON FUNCTION plataforma.perfis_ler() IS
  'Portal /config (0110, RN-CORE-55): a matriz vigente de administrador e consulta_equipe (48 linhas, na ordem da tela): perfil, assunto, verbo, permitido e travado (D3, não muda pela tela). Só o Master (MXS13), MXS01. Só macuxierp_config.';

CREATE OR REPLACE FUNCTION plataforma.perfis_editar(p_perfil text, p_permissoes jsonb, p_request_id text)
  RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_ref uuid := plataforma.tenant_referencia();
  v_sa uuid;
  v_assunto text;
  v_verbos jsonb;
  v_verbo text;
  v_valor jsonb;
  v_atual boolean;
  v_antes jsonb := '{}';
  v_depois jsonb := '{}';
BEGIN
  PERFORM plataforma.travar_equipe();
  v_sa := plataforma.exigir_perfil_master();
  PERFORM plataforma.exigir_request_id(p_request_id);
  IF EXISTS (SELECT 1 FROM plataforma.auditoria x
              WHERE x.tenant_id = v_ref AND x.acao = 'plataforma.perfil.editar' AND x.request_id = p_request_id) THEN
    RETURN plataforma.matriz_do_perfil(p_perfil);
  END IF;
  IF p_perfil IS NULL OR p_perfil NOT IN ('administrador', 'consulta_equipe') THEN
    RAISE EXCEPTION 'perfil fora da lista editável' USING ERRCODE = 'check_violation', DETAIL = 'perfil_invalido';
  END IF;
  IF p_permissoes IS NULL OR jsonb_typeof(p_permissoes) <> 'object' THEN
    RAISE EXCEPTION 'permissões fora do formato' USING ERRCODE = 'check_violation', DETAIL = 'permissao_invalida';
  END IF;
  FOR v_assunto, v_verbos IN SELECT e.key, e.value FROM jsonb_each(p_permissoes) e LOOP
    IF NOT (v_assunto = ANY (plataforma.assuntos_plataforma())) OR jsonb_typeof(v_verbos) <> 'object' THEN
      RAISE EXCEPTION 'permissões fora do formato' USING ERRCODE = 'check_violation', DETAIL = 'permissao_invalida';
    END IF;
    FOR v_verbo, v_valor IN SELECT e.key, e.value FROM jsonb_each(v_verbos) e LOOP
      IF NOT (v_verbo = ANY (plataforma.verbos_plataforma())) OR jsonb_typeof(v_valor) <> 'boolean' THEN
        RAISE EXCEPTION 'permissões fora do formato' USING ERRCODE = 'check_violation',
          DETAIL = 'permissao_invalida';
      END IF;
      IF v_valor::boolean AND plataforma.par_travado(p_perfil, v_assunto, v_verbo) THEN
        RAISE EXCEPTION 'par travado' USING ERRCODE = 'check_violation', DETAIL = 'par_travado';
      END IF;
      SELECT pp.permitido INTO v_atual FROM plataforma.perfil_permissao pp
       WHERE pp.tenant_id = v_ref AND pp.perfil = p_perfil AND pp.assunto = v_assunto AND pp.verbo = v_verbo
         AND pp.deleted_at IS NULL
       FOR UPDATE;
      IF NOT FOUND THEN
        INSERT INTO plataforma.perfil_permissao (perfil, assunto, verbo, permitido)
        VALUES (p_perfil, v_assunto, v_verbo, v_valor::boolean);
        v_atual := false;
      ELSIF v_atual IS DISTINCT FROM v_valor::boolean THEN
        UPDATE plataforma.perfil_permissao pp SET permitido = v_valor::boolean
         WHERE pp.tenant_id = v_ref AND pp.perfil = p_perfil AND pp.assunto = v_assunto AND pp.verbo = v_verbo
           AND pp.deleted_at IS NULL;
      END IF;
      IF v_atual IS DISTINCT FROM v_valor::boolean THEN
        v_antes := v_antes || jsonb_build_object(v_assunto || '.' || v_verbo, v_atual);
        v_depois := v_depois || jsonb_build_object(v_assunto || '.' || v_verbo, v_valor);
      END IF;
    END LOOP;
  END LOOP;
  IF v_depois <> '{}'::jsonb THEN
    PERFORM plataforma.auditar_superadmin(v_ref, v_sa, 'plataforma.perfil.editar', 'perfil', NULL,
      jsonb_build_object('perfil', p_perfil, 'pares', v_antes), jsonb_build_object('perfil', p_perfil, 'pares', v_depois),
      p_request_id);
  END IF;
  RETURN plataforma.matriz_do_perfil(p_perfil);
END $$;
COMMENT ON FUNCTION plataforma.perfis_editar(text, jsonb, text) IS
  'Portal /config (0110, RN-CORE-55): o Master muda pares da matriz de administrador ou consulta_equipe (p_permissoes {assunto: {verbo: bool}}, parcial). Par travado (D3) em true: 23514 par_travado; perfil fora (inclusive superadmin): 23514 perfil_invalido; formato: 23514 permissao_invalida. Audita plataforma.perfil.editar com antes e depois {perfil, pares} só dos pares mudados (nada muda = sem auditoria). Devolve a matriz vigente do perfil. Só o Master (MXS13), MXS01. Repetição não grava. Só macuxierp_config.';

DROP FUNCTION IF EXISTS plataforma.superadmin_sessao_por_token(plataforma.sha256_hex);
CREATE FUNCTION plataforma.superadmin_sessao_por_token(p_token_hash plataforma.sha256_hex)
  RETURNS TABLE (sessao_id uuid, superadmin_id uuid, nome text, deve_trocar_senha boolean, expira_em timestamptz,
    perfil text, permissoes jsonb)
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT v.sessao_id, v.superadmin_id, v.nome, v.deve_trocar_senha, v.expira_em, s.perfil,
    plataforma.matriz_do_perfil(s.perfil)
  FROM plataforma.sessao_superadmin_valida(NULL, p_token_hash, true) v
  JOIN plataforma.superadmin s ON s.id = v.superadmin_id
$$;
COMMENT ON FUNCTION plataforma.superadmin_sessao_por_token(plataforma.sha256_hex) IS
  'Portal /config (0033; perfil na 0093; permissoes na 0110): a sessão válida do hash do token (aceita troca pendente), com ultimo_uso_em atualizado, o perfil vigente (superadmin, administrador ou consulta_equipe) e a matriz vigente dele (matriz_do_perfil, lida a cada chamada, RN-CORE-55); vazio se inválida. Só macuxierp_config.';

-- ---------------------------------------------------------------------------------------------------------------
-- 8. Privilégios: nada para PUBLIC; internas sem EXECUTE; as do portal só para o macuxierp_config.
-- ---------------------------------------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION plataforma.assuntos_plataforma(), plataforma.verbos_plataforma(),
  plataforma.nivel_perfil_plataforma(text), plataforma.par_travado(text, text, text), plataforma.matriz_do_perfil(text),
  plataforma.exigir_permissao_plataforma(text, text), plataforma.exigir_perfil_master(),
  plataforma.exigir_pode_agir(text, uuid), plataforma.exigir_hmac_email(text, text), plataforma.senha_inutilizavel(),
  plataforma.permissao_da_funcao(), plataforma.exigir_superadmin(boolean),
  plataforma.equipe_listar(), plataforma.equipe_auditoria(integer),
  plataforma.equipe_criar(text, text, text, text, text),
  plataforma.equipe_editar(uuid, text, text, text, text, text, text, text), plataforma.equipe_editar(uuid, text, text, text),
  plataforma.equipe_situacao(uuid, boolean, text), plataforma.equipe_enviar_senha_temporaria(uuid, text, text),
  plataforma.empresa_usuario_editar(uuid, uuid, jsonb, text, text, text, text),
  plataforma.empresa_usuario_editar(uuid, uuid, jsonb, text), plataforma.empresa_usuario_email(uuid, uuid),
  plataforma.usuario_enviar_senha_temporaria(uuid, uuid, text, text), plataforma.perfis_ler(),
  plataforma.perfis_editar(text, jsonb, text), plataforma.superadmin_sessao_por_token(plataforma.sha256_hex)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION plataforma.equipe_listar(), plataforma.equipe_auditoria(integer),
  plataforma.equipe_criar(text, text, text, text, text),
  plataforma.equipe_editar(uuid, text, text, text, text, text, text, text), plataforma.equipe_editar(uuid, text, text, text),
  plataforma.equipe_situacao(uuid, boolean, text), plataforma.equipe_enviar_senha_temporaria(uuid, text, text),
  plataforma.empresa_usuario_editar(uuid, uuid, jsonb, text, text, text, text),
  plataforma.empresa_usuario_editar(uuid, uuid, jsonb, text), plataforma.empresa_usuario_email(uuid, uuid),
  plataforma.usuario_enviar_senha_temporaria(uuid, uuid, text, text), plataforma.perfis_ler(),
  plataforma.perfis_editar(text, jsonb, text), plataforma.superadmin_sessao_por_token(plataforma.sha256_hex)
  TO macuxierp_config;

-- ---------------------------------------------------------------------------------------------------------------
-- Rollback (manual, numa transação, depois de tirar a API nova; a API anterior já roda sobre a 0110):
--   1. UPDATE plataforma.superadmin SET perfil = 'superadmin', updated_at = now() WHERE perfil = 'administrador';
--      (o Administrador volta ao único perfil de administração da 0093; antes, conferir com o Alexandre);
--   2. reaplicar, da 0093, o CREATE OR REPLACE da exigir_superadmin e o bloco equipe_listar, equipe_auditoria,
--      equipe_criar (DROP + CREATE, parâmetro p_senha_hash), equipe_editar(uuid, text, text, text) (plpgsql) e
--      equipe_situacao; da 0078, o corpo da empresa_usuario_editar(uuid, uuid, jsonb, text); e o bloco da
--      superadmin_sessao_por_token da 0093 (DROP + CREATE, com o REVOKE/GRANT);
--   3. DROP FUNCTION das novas: equipe_editar(8), equipe_enviar_senha_temporaria, usuario_enviar_senha_temporaria,
--      empresa_usuario_editar(7), empresa_usuario_email, perfis_ler, perfis_editar, exigir_permissao_plataforma,
--      exigir_perfil_master, exigir_pode_agir, exigir_hmac_email, senha_inutilizavel, permissao_da_funcao,
--      matriz_do_perfil;
--   4. o CHECK superadmin_perfil_check volta a ('superadmin', 'consulta_equipe') depois do passo 1; a tabela
--      plataforma.perfil_permissao e as funções par_travado, nivel_perfil_plataforma, assuntos_plataforma e
--      verbos_plataforma (usadas no CHECK dela) podem ficar; a auditoria gravada fica (só de inserção).
-- ---------------------------------------------------------------------------------------------------------------
