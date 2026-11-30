-- 0097 — Hierarquia de usuários, schema plataforma (T-0151, v0.3.38; ADR 0025, seções 1.1, 1.2 e 7; RN-CORE-43 a 46).
-- O usuário é o mestre: dois perfis novos (supervisor e administrativo), "Acessa o sistema", telefone, superior
-- imediato com histórico gravado por gatilho, defesa contra ciclo e as funções da hierarquia (o gerente é calculado,
-- nunca coluna). Aditiva e reexecutável: ADD COLUMN IF NOT EXISTS, DROP/ADD CONSTRAINT, CREATE OR REPLACE e
-- CREATE ... IF NOT EXISTS. A versão anterior da API roda sobre ela: toda linha que já existe fica com
-- acessa_sistema = true (com e-mail e senha, como hoje) e superior_id nulo; a API anterior não grava as colunas novas.
-- O porquê e os testes: docs/banco/README.md, seção "Hierarquia de usuários (0097 a 0099)".
--
-- SQLSTATE (a API traduz; nenhuma mensagem leva nome, e-mail, telefone nem hash):
--   23514 (check_violation) usuario_acesso_ck, usuario_sem_acesso_perfil_ck, usuario_telefone_ck,
--         usuario_superior_ck e o gatilho usuario_sem_ciclo (CONSTRAINT usuario_sem_ciclo, DETAIL MXU10)   → 422
--   23503 (foreign_key_violation) superior de outro tenant ou inexistente                                → 422

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------
-- 1. plataforma.usuario (ADR 0025 §1.1)
-- ---------------------------------------------------------------------------------------------------------------
ALTER TABLE plataforma.usuario
  ADD COLUMN IF NOT EXISTS acessa_sistema boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS telefone text,
  ADD COLUMN IF NOT EXISTS superior_id uuid;

-- E-mail e senha passam a aceitar nulo (usuário sem acesso); os CHECKs de formato da 0002 continuam valendo quando
-- preenchidos (CHECK com nulo passa). O índice usuario_email_global_uq (0079) não muda: nulo não colide.
ALTER TABLE plataforma.usuario ALTER COLUMN email DROP NOT NULL;
ALTER TABLE plataforma.usuario ALTER COLUMN senha_hash DROP NOT NULL;

-- RN-CORE-01 com os dois perfis novos (lista da 0033 + supervisor e administrativo).
ALTER TABLE plataforma.usuario DROP CONSTRAINT IF EXISTS usuario_perfil_check,
  ADD CONSTRAINT usuario_perfil_check CHECK (perfil IN ('administrador', 'gerente', 'faturista', 'fiscal', 'vendedor',
    'leitura', 'analista_implantacao', 'supervisor', 'administrativo'));

-- RN-CORE-46: quem acessa tem e-mail e senha; só vendedor, supervisor, gerente e administrativo podem não acessar
-- (administrador, faturista, fiscal, leitura e analista sempre acessam: a trava do último administrador, 0081, segue certa).
ALTER TABLE plataforma.usuario DROP CONSTRAINT IF EXISTS usuario_acesso_ck,
  ADD CONSTRAINT usuario_acesso_ck CHECK (NOT acessa_sistema OR (email IS NOT NULL AND senha_hash IS NOT NULL));
ALTER TABLE plataforma.usuario DROP CONSTRAINT IF EXISTS usuario_sem_acesso_perfil_ck,
  ADD CONSTRAINT usuario_sem_acesso_perfil_ck
    CHECK (acessa_sistema OR perfil IN ('vendedor', 'supervisor', 'gerente', 'administrativo'));
ALTER TABLE plataforma.usuario DROP CONSTRAINT IF EXISTS usuario_telefone_ck,
  ADD CONSTRAINT usuario_telefone_ck CHECK (telefone ~ '^[0-9]{10,11}$');
ALTER TABLE plataforma.usuario DROP CONSTRAINT IF EXISTS usuario_superior_ck,
  ADD CONSTRAINT usuario_superior_ck CHECK (superior_id <> id);
-- O superior é do mesmo tenant (FK composta sobre o usuario_tenant_id_uq de controle.preparar_tabela).
ALTER TABLE plataforma.usuario DROP CONSTRAINT IF EXISTS usuario_superior_fk,
  ADD CONSTRAINT usuario_superior_fk FOREIGN KEY (tenant_id, superior_id) REFERENCES plataforma.usuario (tenant_id, id);
CREATE INDEX IF NOT EXISTS usuario_superior_idx ON plataforma.usuario (tenant_id, superior_id)
  WHERE deleted_at IS NULL;

COMMENT ON COLUMN plataforma.usuario.acessa_sistema IS
  'RN-CORE-46 (ADR 0025): false = usuário sem acesso (sem senha, e-mail opcional, não entra no BKO nem no /config, não conta licença) e só nos perfis vendedor, supervisor, gerente e administrativo. As linhas anteriores à 0097 ficam true. T-0151.';
COMMENT ON COLUMN plataforma.usuario.telefone IS
  'Telefone só com dígitos (10 ou 11). Dado pessoal: nunca em log, evento nem auditoria; fora do SELECT da leitura. T-0151 (0097).';
COMMENT ON COLUMN plataforma.usuario.superior_id IS
  'Superior imediato (RN-CORE-43), do mesmo tenant; o gerente é calculado (RN-CORE-45, plataforma.hierarquia_do_usuario), nunca coluna. Toda troca vai a plataforma.usuario_superior_historico por gatilho. T-0151 (0097).';
COMMENT ON CONSTRAINT usuario_acesso_ck ON plataforma.usuario IS
  'RN-CORE-46: quem acessa o sistema tem e-mail e senha (ADR 0025 §1.1).';
COMMENT ON CONSTRAINT usuario_sem_acesso_perfil_ck ON plataforma.usuario IS
  'RN-CORE-46: "Acessa o sistema: não" só para vendedor, supervisor, gerente e administrativo (ADR 0025 §1.1).';

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Sem ciclo (RN-CORE-44, defesa em profundidade; a API recusa antes, com 422)
-- ---------------------------------------------------------------------------------------------------------------
-- Sobe a cadeia a partir do superior novo, no máximo 10 passos (a hierarquia tem 3 níveis), e recusa se voltar ao
-- próprio usuário. SECURITY INVOKER: quem grava já lê o próprio tenant (o superior é do mesmo tenant pela FK).
CREATE OR REPLACE FUNCTION plataforma.usuario_sem_ciclo() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_atual uuid := NEW.superior_id;
  v_passos integer := 0;
BEGIN
  WHILE v_atual IS NOT NULL AND v_passos < 10 LOOP
    IF v_atual = NEW.id THEN
      RAISE EXCEPTION 'esse superior criaria um ciclo na hierarquia' USING ERRCODE = 'check_violation',
        CONSTRAINT = 'usuario_sem_ciclo', DETAIL = 'MXU10';
    END IF;
    SELECT u.superior_id INTO v_atual FROM plataforma.usuario u
     WHERE u.tenant_id = NEW.tenant_id AND u.id = v_atual;
    v_passos := v_passos + 1;
  END LOOP;
  RETURN NEW;
END $$;
COMMENT ON FUNCTION plataforma.usuario_sem_ciclo() IS
  'Gatilho (0097, RN-CORE-44, ADR 0025 §1.1): sobe a cadeia do superior novo (até 10 passos) e recusa com check_violation (CONSTRAINT usuario_sem_ciclo, DETAIL MXU10) se voltar ao próprio usuário. T-0151.';
DROP TRIGGER IF EXISTS usuario_sem_ciclo ON plataforma.usuario;
CREATE TRIGGER usuario_sem_ciclo BEFORE INSERT OR UPDATE OF superior_id ON plataforma.usuario
  FOR EACH ROW WHEN (NEW.superior_id IS NOT NULL) EXECUTE FUNCTION plataforma.usuario_sem_ciclo();

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Desligar o acesso revoga (RN-CORE-46)
-- ---------------------------------------------------------------------------------------------------------------
-- Na mesma transação: sem senha (nem a temporária da 0048), sem troca pendente e as sessões vivas revogadas.
CREATE OR REPLACE FUNCTION plataforma.usuario_sem_acesso_revoga() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  NEW.senha_hash := NULL;
  NEW.senha_temporaria_hash := NULL;
  NEW.senha_temporaria_expira_em := NULL;
  NEW.deve_trocar_senha := false;
  UPDATE plataforma.sessao SET revogada_em = now()
   WHERE tenant_id = NEW.tenant_id AND usuario_id = NEW.id AND revogada_em IS NULL;
  RETURN NEW;
END $$;
COMMENT ON FUNCTION plataforma.usuario_sem_acesso_revoga() IS
  'Gatilho (0097, RN-CORE-46, ADR 0025 §1.1): quando acessa_sistema vai a false, apaga a senha (e a temporária), zera deve_trocar_senha e revoga as sessões vivas do usuário, na mesma transação. T-0151.';
DROP TRIGGER IF EXISTS usuario_sem_acesso_revoga ON plataforma.usuario;
CREATE TRIGGER usuario_sem_acesso_revoga BEFORE UPDATE OF acessa_sistema ON plataforma.usuario
  FOR EACH ROW WHEN (OLD.acessa_sistema AND NOT NEW.acessa_sistema)
  EXECUTE FUNCTION plataforma.usuario_sem_acesso_revoga();

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Histórico de superior (ADR 0025 §1.2): só INSERT, gravado por gatilho
-- ---------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS plataforma.usuario_superior_historico (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES plataforma.tenant (id),
  usuario_id uuid NOT NULL,
  superior_de uuid,
  superior_para uuid,
  perfil text NOT NULL,
  alterado_em timestamptz NOT NULL DEFAULT now(),
  alterado_por uuid,
  superadmin_id uuid REFERENCES plataforma.superadmin (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  external_id text CHECK (length(external_id) <= 64),
  CONSTRAINT usuario_superior_historico_um_autor CHECK (alterado_por IS NULL OR superadmin_id IS NULL),
  CONSTRAINT usuario_superior_historico_usuario_fk FOREIGN KEY (tenant_id, usuario_id)
    REFERENCES plataforma.usuario (tenant_id, id),
  CONSTRAINT usuario_superior_historico_autor_fk FOREIGN KEY (tenant_id, alterado_por)
    REFERENCES plataforma.usuario (tenant_id, id)
);
SELECT controle.preparar_tabela('plataforma.usuario_superior_historico');
SELECT controle.somente_insercao('plataforma.usuario_superior_historico');
CREATE INDEX IF NOT EXISTS usuario_superior_historico_usuario_idx
  ON plataforma.usuario_superior_historico (tenant_id, usuario_id, alterado_em DESC);
COMMENT ON TABLE plataforma.usuario_superior_historico IS
  'Histórico do superior imediato (RN-CORE-43, ADR 0025 §1.2): de, para, perfil do usuário na hora, quando e quem (usuário do tenant OU superadmin, um só). Só INSERT, e só pelo gatilho usuario_registrar_superior (o app e o worker só leem). Guarda ids; o nome sai na leitura. T-0151 (0097).';

-- Autor: app.usuario_id (posto pela API do core com set_config(..., true), ao lado do app.tenant_id), conferido como
-- usuário do mesmo tenant; senão, a sessão de superadmin viva de macuxierp.sessao_superadmin (0033); senão, nulo
-- (migração, carga, integração). Valor fora do formato é ignorado (nunca derruba a gravação do usuário).
CREATE OR REPLACE FUNCTION plataforma.usuario_registrar_superior() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  c_uuid CONSTANT text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  v_txt text := nullif(btrim(current_setting('app.usuario_id', true)), '');
  v_autor uuid;
  v_sa uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.superior_id IS NOT DISTINCT FROM OLD.superior_id THEN
    RETURN NULL;
  END IF;
  IF v_txt ~* c_uuid THEN
    SELECT u.id INTO v_autor FROM plataforma.usuario u WHERE u.tenant_id = NEW.tenant_id AND u.id = v_txt::uuid;
  END IF;
  IF v_autor IS NULL THEN
    v_txt := nullif(btrim(current_setting('macuxierp.sessao_superadmin', true)), '');
    IF v_txt ~* c_uuid THEN
      SELECT s.superadmin_id INTO v_sa FROM plataforma.sessao_superadmin s
       WHERE s.id = v_txt::uuid AND s.revogada_em IS NULL AND s.deleted_at IS NULL;
    END IF;
  END IF;
  INSERT INTO plataforma.usuario_superior_historico (tenant_id, usuario_id, superior_de, superior_para, perfil,
    alterado_por, superadmin_id)
  VALUES (NEW.tenant_id, NEW.id, CASE WHEN TG_OP = 'UPDATE' THEN OLD.superior_id END, NEW.superior_id, NEW.perfil,
    v_autor, v_sa);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION plataforma.usuario_registrar_superior() FROM PUBLIC;
COMMENT ON FUNCTION plataforma.usuario_registrar_superior() IS
  'Gatilho (0097, ADR 0025 §1.2): na criação do usuário (superior_de nulo, a linha "Criado") e em toda troca de superior_id, grava o histórico com o autor de app.usuario_id (usuário do mesmo tenant) ou da sessão de superadmin viva; sem os dois, nulo. SECURITY DEFINER: o histórico não tem INSERT para o app nem para o worker. T-0151.';
DROP TRIGGER IF EXISTS usuario_registrar_superior ON plataforma.usuario;
CREATE TRIGGER usuario_registrar_superior AFTER INSERT OR UPDATE OF superior_id ON plataforma.usuario
  FOR EACH ROW EXECUTE FUNCTION plataforma.usuario_registrar_superior();

-- Linha "Criado" dos usuários que já existiam (reexecutar não duplica: só quem ainda não tem histórico).
INSERT INTO plataforma.usuario_superior_historico (tenant_id, usuario_id, superior_de, superior_para, perfil,
  alterado_em)
SELECT u.tenant_id, u.id, NULL, u.superior_id, u.perfil, u.created_at FROM plataforma.usuario u
 WHERE NOT EXISTS (SELECT 1 FROM plataforma.usuario_superior_historico h
                    WHERE h.tenant_id = u.tenant_id AND h.usuario_id = u.id);

-- ---------------------------------------------------------------------------------------------------------------
-- 5. Funções da hierarquia (RN-CORE-45; ADR 0025 §1.1). SQL, STABLE, SECURITY INVOKER: valem sob a RLS de quem chama.
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION plataforma.hierarquia_do_usuario(p_id uuid)
  RETURNS TABLE (usuario_id uuid, perfil text, superior_id uuid, supervisor_id uuid, gerente_id uuid)
  LANGUAGE sql STABLE SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT u.id, u.perfil, u.superior_id,
    CASE WHEN s.perfil = 'supervisor' THEN s.id WHEN ss.perfil = 'supervisor' THEN ss.id END,
    CASE WHEN s.perfil = 'gerente' THEN s.id WHEN ss.perfil = 'gerente' THEN ss.id END
    FROM plataforma.usuario u
    LEFT JOIN plataforma.usuario s ON s.tenant_id = u.tenant_id AND s.id = u.superior_id AND s.deleted_at IS NULL
    LEFT JOIN plataforma.usuario ss ON ss.tenant_id = s.tenant_id AND ss.id = s.superior_id AND ss.deleted_at IS NULL
   WHERE u.id = p_id
$$;
COMMENT ON FUNCTION plataforma.hierarquia_do_usuario(uuid) IS
  'RN-CORE-45 (ADR 0025 §1.1): o usuário, o perfil, o superior imediato e o supervisor e o gerente calculados (o superior, se tiver o perfil; senão o superior do superior, se tiver; senão nulo; superiores excluídos não contam). Vazio se o usuário não existe no tenant da sessão (RLS). Só a API do core chama. T-0151 (0097).';

CREATE OR REPLACE FUNCTION plataforma.subordinados(p_id uuid) RETURNS SETOF uuid
  LANGUAGE sql STABLE SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
  AS $$
  WITH RECURSIVE abaixo (id, nivel) AS (
    SELECT u.id, 1 FROM plataforma.usuario u WHERE u.superior_id = p_id AND u.deleted_at IS NULL
    UNION
    SELECT u.id, a.nivel + 1 FROM plataforma.usuario u JOIN abaixo a ON u.superior_id = a.id
     WHERE u.deleted_at IS NULL AND a.nivel < 10
  )
  SELECT DISTINCT id FROM abaixo WHERE id <> p_id
$$;
COMMENT ON FUNCTION plataforma.subordinados(uuid) IS
  'RN-CAD-21 e RN-CORE-45 (ADR 0025 §1.1): ids vivos abaixo do usuário (diretos e indiretos), até 10 níveis, sob a RLS de quem chama. Só a API do core chama (porta da hierarquia). T-0151 (0097).';

REVOKE ALL ON FUNCTION plataforma.hierarquia_do_usuario(uuid), plataforma.subordinados(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION plataforma.hierarquia_do_usuario(uuid), plataforma.subordinados(uuid)
  TO macuxierp_app, macuxierp_worker;

-- ---------------------------------------------------------------------------------------------------------------
-- 6. Login (ADR 0025 §7): o usuário sem acesso não aparece; a resposta é a da credencial inválida
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION plataforma.conta_por_email(p_email text)
  RETURNS TABLE (tipo text, tenant_id uuid, suspensa boolean)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT x.tipo, x.tenant_id, x.suspensa FROM (
    SELECT 'usuario'::text AS tipo, u.tenant_id, t.situacao = 'suspenso' AS suspensa, 1 AS ordem
      FROM plataforma.usuario u JOIN plataforma.tenant t ON t.id = u.tenant_id
     WHERE u.email = lower(btrim(p_email)) AND u.deleted_at IS NULL AND u.acessa_sistema
       AND t.deleted_at IS NULL AND t.situacao IN ('ativo', 'suspenso')
    UNION ALL
    SELECT 'superadmin', NULL, false, 2
      FROM plataforma.superadmin s
     WHERE s.email = lower(btrim(p_email)) AND s.deleted_at IS NULL
  ) x ORDER BY x.ordem
$$;
COMMENT ON FUNCTION plataforma.conta_por_email(text) IS
  'Login sem o código da empresa (0079, T-0133, ADR 0021): as contas do e-mail, o usuário antes do superadmin; desde a 0097 (ADR 0025 §7, RN-CORE-46), só o usuário com acessa_sistema. Regras e retorno: docs/banco/README.md. Só macuxierp_app.';

-- ---------------------------------------------------------------------------------------------------------------
-- 7. Privilégios. O app grava usuario por tabela (0002), então as colunas novas já entram; o histórico é só leitura
--    para todos (o gatilho grava). Worker (exportação LGPD) e leitura leem por coluna: telefone só o worker.
-- ---------------------------------------------------------------------------------------------------------------
GRANT SELECT (acessa_sistema, superior_id) ON plataforma.usuario TO macuxierp_worker, macuxierp_leitura;
GRANT SELECT (telefone) ON plataforma.usuario TO macuxierp_worker;
GRANT SELECT ON plataforma.usuario_superior_historico TO macuxierp_app, macuxierp_worker, macuxierp_leitura;

-- Rollback (só com a API anterior no ar e sem usuário sem acesso): DROP TRIGGER usuario_registrar_superior,
-- usuario_sem_acesso_revoga e usuario_sem_ciclo; DROP TABLE plataforma.usuario_superior_historico; DROP FUNCTION das
-- seções 2 a 5; a conta_por_email da 0079; DROP CONSTRAINT das seções 1; DROP COLUMN acessa_sistema, telefone e
-- superior_id; SET NOT NULL em email e senha_hash; o usuario_perfil_check da 0033.
