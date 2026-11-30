-- 0101 — Sino de notificações do BKO (T-0153, v0.3.38; RN-CORE-48 a 50). Comunicados do time Macuxi (lancamento,
-- versao, aviso) por empresa, "lida" por usuário e as funções de publicação do /config. Aditiva e reexecutável:
-- CREATE ... IF NOT EXISTS, CREATE OR REPLACE, DROP TRIGGER IF EXISTS e REVOKE/GRANT. A versão anterior da API roda
-- sobre ela: nada que existe muda.
-- O porquê e os testes: docs/banco/README.md, seção "Sino de notificações (0101)".
--
-- Desenho (sem exceção à regra 5): "todas as empresas" grava uma linha por empresa ativa com o mesmo publicacao_id;
-- toda linha tem tenant_id e RLS. Empresa criada depois não recebe comunicado antigo.
--
-- Contrato com a API (fixado pelo gerente-projetos na T-0153; o modulo-core codifica contra estes nomes):
--   core.notificacao, core.notificacao_leitura (app: SELECT nas duas; INSERT ... ON CONFLICT DO NOTHING na leitura)
--   plataforma.notificacao_publicar(p_publicacao_id uuid, p_tipo text, p_titulo text, p_texto text, p_link text,
--     p_tenant_id uuid, p_request_id text) RETURNS integer
--   plataforma.notificacao_retirar(p_publicacao_id uuid, p_request_id text) RETURNS integer
--   plataforma.notificacoes_listar(p_cursor text, p_limite integer) RETURNS TABLE (publicacao_id, tipo, titulo,
--     texto, link, publicado_em, empresas, retirada, cursor)   -- cursor: acréscimo no fim (o da próxima página)
--
-- SQLSTATE (a API traduz; nenhuma mensagem leva o texto do comunicado):
--   MXS01  sessão de superadmin inválida (0033)                                      → 401
--   MXS13  perfil consulta_equipe (0093)                                             → 403
--   P0002  (no_data_found) empresa de destino ou publicação inexistente              → 404
--   23514  (check_violation) tipo, título, texto, link, request_id, cursor inválidos; empresa fora de ativo ou
--          suspenso; edição de comunicado publicado (notificacao_sem_edicao)        → 400/422
--   23503  (foreign_key_violation) leitura de notificação ou usuário de outra empresa → 404

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------
-- 1. core.notificacao (RN-CORE-48 e 49): o comunicado na empresa. Só as funções da plataforma gravam.
-- ---------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS core.notificacao (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES plataforma.tenant (id),
  publicacao_id uuid NOT NULL,
  tipo text NOT NULL CONSTRAINT notificacao_tipo_ck CHECK (tipo IN ('lancamento', 'versao', 'aviso')),
  titulo text NOT NULL CONSTRAINT notificacao_titulo_ck CHECK (char_length(titulo) BETWEEN 1 AND 80),
  texto text NOT NULL DEFAULT '' CONSTRAINT notificacao_texto_ck CHECK (char_length(texto) <= 280),
  link text CONSTRAINT notificacao_link_ck CHECK (link ~ '^/' OR link ~ '^https://'),
  publicado_em timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  external_id text CHECK (length(external_id) <= 64),
  CONSTRAINT notificacao_publicacao_uq UNIQUE (tenant_id, publicacao_id)
);
SELECT controle.preparar_tabela('core.notificacao');
CREATE INDEX IF NOT EXISTS notificacao_recentes_idx ON core.notificacao (tenant_id, publicado_em DESC, id DESC)
  WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS notificacao_publicacao_idx ON core.notificacao (publicacao_id);
COMMENT ON TABLE core.notificacao IS
  'Comunicado do time Macuxi no sino do BKO (RN-CORE-48 e 49, T-0153, 0101): lancamento, versao ou aviso; uma linha por empresa com o mesmo publicacao_id. Publicado não é editado (gatilho notificacao_sem_edicao); retirar = deleted_at. Só plataforma.notificacao_publicar e notificacao_retirar gravam; o app só lê o próprio tenant (RLS). Sem dado pessoal.';
COMMENT ON COLUMN core.notificacao.publicacao_id IS
  'Chave da publicação (idempotência, RN-CORE-49): a mesma em todas as empresas de um "todas as empresas".';

-- RN-CORE-49: comunicado publicado não é editado; só a retirada (deleted_at, uma vez) e o updated_at mudam.
CREATE OR REPLACE FUNCTION core.notificacao_sem_edicao() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  IF (NEW.id, NEW.tenant_id, NEW.publicacao_id, NEW.tipo, NEW.titulo, NEW.texto, NEW.link, NEW.publicado_em,
      NEW.created_at, NEW.external_id)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.publicacao_id, OLD.tipo, OLD.titulo, OLD.texto, OLD.link,
      OLD.publicado_em, OLD.created_at, OLD.external_id)
     OR (OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS DISTINCT FROM OLD.deleted_at) THEN
    RAISE EXCEPTION 'comunicado publicado não é editado (só retirado)' USING ERRCODE = 'check_violation',
      CONSTRAINT = 'notificacao_sem_edicao';
  END IF;
  RETURN NEW;
END $$;
COMMENT ON FUNCTION core.notificacao_sem_edicao() IS
  'Gatilho (0101, RN-CORE-49): recusa com check_violation (CONSTRAINT notificacao_sem_edicao) toda mudança no comunicado publicado, salvo a retirada (deleted_at de nulo para um instante) e o updated_at. T-0153.';
REVOKE ALL ON FUNCTION core.notificacao_sem_edicao() FROM PUBLIC;
DROP TRIGGER IF EXISTS notificacao_sem_edicao ON core.notificacao;
CREATE TRIGGER notificacao_sem_edicao BEFORE UPDATE ON core.notificacao
  FOR EACH ROW EXECUTE FUNCTION core.notificacao_sem_edicao();

-- ---------------------------------------------------------------------------------------------------------------
-- 2. core.notificacao_leitura (RN-CORE-50): "lida" por usuário. O app insere (ON CONFLICT DO NOTHING) e lê; FKs
--    compostas prendem a notificação e o usuário ao tenant da linha (outra empresa = 23503).
-- ---------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS core.notificacao_leitura (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES plataforma.tenant (id),
  notificacao_id uuid NOT NULL,
  usuario_id uuid NOT NULL,
  lida_em timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  external_id text CHECK (length(external_id) <= 64),
  CONSTRAINT notificacao_leitura_uq UNIQUE (notificacao_id, usuario_id),
  CONSTRAINT notificacao_leitura_notificacao_fk FOREIGN KEY (tenant_id, notificacao_id)
    REFERENCES core.notificacao (tenant_id, id),
  CONSTRAINT notificacao_leitura_usuario_fk FOREIGN KEY (tenant_id, usuario_id)
    REFERENCES plataforma.usuario (tenant_id, id)
);
SELECT controle.preparar_tabela('core.notificacao_leitura');
CREATE INDEX IF NOT EXISTS notificacao_leitura_usuario_idx ON core.notificacao_leitura (tenant_id, usuario_id);
COMMENT ON TABLE core.notificacao_leitura IS
  'Comunicado lido pelo usuário (RN-CORE-50, T-0153, 0101): uma linha por (notificação, usuário); "marcar todas" grava só as do próprio usuário. O app faz SELECT e INSERT ... ON CONFLICT DO NOTHING; sem UPDATE nem DELETE.';

GRANT SELECT ON core.notificacao TO macuxierp_app, macuxierp_worker, macuxierp_leitura;
GRANT SELECT, INSERT ON core.notificacao_leitura TO macuxierp_app;
GRANT SELECT ON core.notificacao_leitura TO macuxierp_worker, macuxierp_leitura;

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Funções do /config (RN-CORE-49), lista fechada da ADR 0012 §4: SECURITY DEFINER, search_path fixo, sessão e
--    perfil superadmin (exigir_superadmin), EXECUTE só do macuxierp_config, auditoria no tenant de referência na
--    mesma transação, sem título nem texto. Citam core.notificacao: a tabela é do core, a escrita entre empresas só
--    existe no papel da plataforma (como a empresa_json, a exceção fica registrada no README).
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION plataforma.notificacao_publicar(p_publicacao_id uuid, p_tipo text, p_titulo text,
  p_texto text, p_link text, p_tenant_id uuid, p_request_id text) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  v_n integer;
BEGIN
  PERFORM plataforma.exigir_request_id(p_request_id);
  IF p_publicacao_id IS NULL THEN
    RAISE EXCEPTION 'campo obrigatório: publicacao_id' USING ERRCODE = 'check_violation';
  END IF;
  -- Uma publicação por vez por chave: a repetição concorrente espera e cai na idempotência.
  PERFORM pg_advisory_xact_lock(hashtextextended('core.notificacao:' || p_publicacao_id::text, 0));
  SELECT count(*)::integer INTO v_n FROM core.notificacao n WHERE n.publicacao_id = p_publicacao_id;
  IF v_n > 0 THEN
    RETURN v_n;
  END IF;
  IF p_tenant_id IS NOT NULL THEN
    PERFORM plataforma.empresa_alvo(p_tenant_id, true);
  END IF;
  INSERT INTO core.notificacao (tenant_id, publicacao_id, tipo, titulo, texto, link)
  SELECT t.id, p_publicacao_id, p_tipo, btrim(coalesce(p_titulo, '')), btrim(coalesce(p_texto, '')),
    nullif(btrim(p_link), '')
  FROM plataforma.tenant t
  WHERE plataforma.empresa_visivel(t)
    AND CASE WHEN p_tenant_id IS NULL THEN t.situacao = 'ativo' ELSE t.id = p_tenant_id END
  ON CONFLICT (tenant_id, publicacao_id) DO NOTHING;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  PERFORM plataforma.auditar_superadmin(plataforma.tenant_referencia(), v_sa, 'plataforma.notificacao.publicar',
    'notificacao', p_publicacao_id, NULL,
    jsonb_build_object('tipo', p_tipo, 'tenant_id', p_tenant_id, 'empresas', v_n), p_request_id);
  RETURN v_n;
END $$;
COMMENT ON FUNCTION plataforma.notificacao_publicar(uuid, text, text, text, text, uuid, text) IS
  'Portal /config (0101, RN-CORE-49, T-0153): publica o comunicado (tipo lancamento|versao|aviso, título 1..80 e texto até 280 com trim, link /... ou https:// ou nulo) na empresa p_tenant_id (ativa ou suspensa; inexistente, excluída ou de referência = P0002) ou, com p_tenant_id nulo, em todas as empresas ativas, uma linha por empresa com o mesmo publicacao_id. Devolve quantas empresas receberam. Idempotente por publicacao_id: a repetição (mesmo com outro conteúdo) não grava e devolve o total de linhas já gravadas. Audita plataforma.notificacao.publicar {tipo, tenant_id, empresas}. MXS01, MXS13, P0002, 23514. Só macuxierp_config.';

CREATE OR REPLACE FUNCTION plataforma.notificacao_retirar(p_publicacao_id uuid, p_request_id text) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  v_n integer;
BEGIN
  PERFORM plataforma.exigir_request_id(p_request_id);
  PERFORM pg_advisory_xact_lock(hashtextextended('core.notificacao:' || coalesce(p_publicacao_id::text, ''), 0));
  IF NOT EXISTS (SELECT 1 FROM core.notificacao n WHERE n.publicacao_id = p_publicacao_id) THEN
    RAISE EXCEPTION 'publicação não encontrada' USING ERRCODE = 'no_data_found';
  END IF;
  UPDATE core.notificacao n SET deleted_at = now()
  WHERE n.publicacao_id = p_publicacao_id AND n.deleted_at IS NULL;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n > 0 THEN
    PERFORM plataforma.auditar_superadmin(plataforma.tenant_referencia(), v_sa, 'plataforma.notificacao.retirar',
      'notificacao', p_publicacao_id, NULL, jsonb_build_object('empresas', v_n), p_request_id);
  END IF;
  RETURN v_n;
END $$;
COMMENT ON FUNCTION plataforma.notificacao_retirar(uuid, text) IS
  'Portal /config (0101, RN-CORE-49, T-0153): retira a publicação (deleted_at em todas as linhas vivas dela) e devolve quantas retirou; a repetição devolve 0 e não audita. Publicação inexistente = P0002. Audita plataforma.notificacao.retirar {empresas}. MXS01, MXS13, 23514. Só macuxierp_config.';

CREATE OR REPLACE FUNCTION plataforma.notificacoes_listar(p_cursor text, p_limite integer)
  RETURNS TABLE (publicacao_id uuid, tipo text, titulo text, texto text, link text, publicado_em timestamptz,
    empresas integer, retirada boolean, cursor text)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  v_cur text := nullif(btrim(p_cursor), '');
  v_em timestamptz;
  v_id uuid;
BEGIN
  -- Cursor opaco "<publicado_em em microssegundos desde 1970>.<publicacao_id>", o da coluna cursor da última linha.
  IF v_cur IS NOT NULL THEN
    IF v_cur !~* '^[0-9]{1,18}\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RAISE EXCEPTION 'cursor inválido' USING ERRCODE = 'check_violation';
    END IF;
    v_em := to_timestamp(0) + split_part(v_cur, '.', 1)::bigint * interval '1 microsecond';
    v_id := split_part(v_cur, '.', 2)::uuid;
  END IF;
  RETURN QUERY
  SELECT p.publicacao_id, p.tipo, p.titulo, p.texto, p.link, p.publicado_em, p.empresas, p.retirada,
    ((extract(epoch FROM p.publicado_em - to_timestamp(0)) * 1000000)::bigint)::text || '.' || p.publicacao_id::text
  FROM (
    SELECT n.publicacao_id, min(n.tipo) AS tipo, min(n.titulo) AS titulo, min(n.texto) AS texto, min(n.link) AS link,
      min(n.publicado_em) AS publicado_em,
      (count(*) FILTER (WHERE n.deleted_at IS NULL))::integer AS empresas,
      bool_and(n.deleted_at IS NOT NULL) AS retirada
    FROM core.notificacao n
    GROUP BY n.publicacao_id
  ) p
  WHERE v_cur IS NULL OR (p.publicado_em, p.publicacao_id) < (v_em, v_id)
  ORDER BY p.publicado_em DESC, p.publicacao_id DESC
  LIMIT greatest(1, least(coalesce(p_limite, 201), 201));
END $$;
COMMENT ON FUNCTION plataforma.notificacoes_listar(text, integer) IS
  'Portal /config (0101, RN-CORE-49, T-0153): uma linha por publicação, da mais nova para a mais antiga (publicado_em, publicacao_id): tipo, título, texto, link, publicado_em, empresas (linhas não retiradas), retirada (todas as linhas retiradas) e cursor (o da próxima página: passe o da última linha). Cursor fora do formato = 23514; limite 1..201 (nulo = 201; a API pede limite + 1). MXS01, MXS13. Só macuxierp_config.';

REVOKE ALL ON FUNCTION plataforma.notificacao_publicar(uuid, text, text, text, text, uuid, text),
  plataforma.notificacao_retirar(uuid, text), plataforma.notificacoes_listar(text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION plataforma.notificacao_publicar(uuid, text, text, text, text, uuid, text),
  plataforma.notificacao_retirar(uuid, text), plataforma.notificacoes_listar(text, integer) TO macuxierp_config;

-- Rollback (só com a API anterior no ar): DROP FUNCTION plataforma.notificacoes_listar(text, integer),
-- plataforma.notificacao_retirar(uuid, text), plataforma.notificacao_publicar(uuid, text, text, text, text, uuid,
-- text); DROP TABLE core.notificacao_leitura, core.notificacao; DROP FUNCTION core.notificacao_sem_edicao(). A
-- auditoria plataforma.notificacao.* fica.
