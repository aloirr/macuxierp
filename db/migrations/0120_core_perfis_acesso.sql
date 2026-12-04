-- 0120 — Perfis de acesso editáveis por empresa (P2, P1P2-SIM aprovado 03/12/2026; prints 04..06, 08):
-- tabela core.perfil_acesso com os 8 perfis padrão semeados por tenant + suporte a personalização e perfis
-- criados a partir de um padrão (base_perfil), além da coluna opcional perfil_acesso_id em plataforma.usuario
-- mantendo compatibilidade 100% com a coluna perfil (hierarquia, superior e API anterior).
-- Aditiva e reexecutável: CREATE TABLE/INDEX IF NOT EXISTS, ADD COLUMN IF NOT EXISTS, CREATE OR REPLACE FUNCTION,
-- DROP TRIGGER IF EXISTS + CREATE TRIGGER, INSERT ... ON CONFLICT DO NOTHING, COMMENT ON e REVOKE/GRANT.
--
-- Matriz (jsonb): 7 módulos × 4 verbos (ver, criar, editar, inativar):
--   empresa, cadastros, precos_credito, pedidos, faturamento, fiscal, integracao_fdv.
-- Travas garantidas no banco (RN-CORE-60):
--   - O perfil padrão 'administrador' nunca pode ser inativado nem excluído (deleted_at IS NULL AND ativo = true).
--   - RLS ligado via controle.preparar_tabela('core.perfil_acesso'); tenant só enxerga os próprios perfis.
--   - Todo tenant existente recebe os 8 perfis padrão nesta migração e todo tenant novo os recebe via gatilho.

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Tabela core.perfil_acesso (regra 5: id, tenant_id, created_at, updated_at, deleted_at, external_id + RLS)
-- ---------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS core.perfil_acesso (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES plataforma.tenant (id) ON DELETE CASCADE,
  codigo text NOT NULL CONSTRAINT perfil_acesso_codigo_ck CHECK (codigo ~ '^[a-z0-9][a-z0-9_-]{1,59}$'),
  nome text NOT NULL CONSTRAINT perfil_acesso_nome_ck CHECK (char_length(btrim(nome)) BETWEEN 2 AND 60),
  origem text NOT NULL CONSTRAINT perfil_acesso_origem_ck CHECK (origem IN ('padrao', 'personalizado')),
  base_perfil text NOT NULL CONSTRAINT perfil_acesso_base_ck CHECK (
    base_perfil IN ('administrador', 'administrativo', 'faturista', 'fiscal', 'gerente', 'leitura', 'supervisor', 'vendedor')
  ),
  escopo text NOT NULL DEFAULT '' CONSTRAINT perfil_acesso_escopo_ck CHECK (char_length(escopo) <= 160),
  permissoes jsonb NOT NULL CONSTRAINT perfil_acesso_permissoes_ck CHECK (jsonb_typeof(permissoes) = 'object'),
  ativo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  external_id text CHECK (length(external_id) <= 64),
  CONSTRAINT perfil_acesso_admin_sempre_ativo_ck CHECK (
    codigo <> 'administrador' OR (ativo = true AND deleted_at IS NULL AND base_perfil = 'administrador')
  )
);
SELECT controle.preparar_tabela('core.perfil_acesso');

-- Trava imutável no perfil padrão 'administrador': não pode mudar codigo nem base_perfil para burlar o CHECK.
CREATE OR REPLACE FUNCTION core.perfil_acesso_proteger_admin() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  IF OLD.codigo = 'administrador' AND (
    NEW.codigo IS DISTINCT FROM 'administrador'
    OR NEW.base_perfil IS DISTINCT FROM 'administrador'
    OR NEW.ativo IS DISTINCT FROM true
    OR NEW.deleted_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'perfil administrador padrão não pode ser renomeado, inativado ou excluído'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'perfil_acesso_admin_sempre_ativo_ck';
  END IF;
  RETURN NEW;
END $$;

COMMENT ON FUNCTION core.perfil_acesso_proteger_admin() IS
  'Gatilho BEFORE UPDATE em core.perfil_acesso (0120, RN-CORE-60): impede renomear codigo/base_perfil, inativar ou excluir o perfil administrador padrão.';
REVOKE ALL ON FUNCTION core.perfil_acesso_proteger_admin() FROM PUBLIC;

DROP TRIGGER IF EXISTS perfil_acesso_proteger_admin ON core.perfil_acesso;
CREATE TRIGGER perfil_acesso_proteger_admin
  BEFORE UPDATE ON core.perfil_acesso
  FOR EACH ROW EXECUTE FUNCTION core.perfil_acesso_proteger_admin();

CREATE UNIQUE INDEX IF NOT EXISTS perfil_acesso_tenant_codigo_uq
  ON core.perfil_acesso (tenant_id, codigo)
  WHERE deleted_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS perfil_acesso_tenant_nome_uq
  ON core.perfil_acesso (tenant_id, lower(btrim(nome)))
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS perfil_acesso_tenant_ativo_idx
  ON core.perfil_acesso (tenant_id, ativo)
  WHERE deleted_at IS NULL;

COMMENT ON TABLE core.perfil_acesso IS
  'Perfis de acesso editáveis por empresa (P2, 0120, RN-CORE-60): os 8 perfis padrão do ERP e os perfis personalizados criados a partir de um base_perfil, com matriz de 7 módulos × 4 verbos em permissoes (jsonb). O perfil administrador nunca pode ser inativado ou excluído. RLS por tenant.';
COMMENT ON COLUMN core.perfil_acesso.origem IS
  'padrao (matriz original sem alteração) ou personalizado (perfil padrão editado ou novo perfil criado pela empresa).';
COMMENT ON COLUMN core.perfil_acesso.base_perfil IS
  'Perfil estrutural herdado em plataforma.usuario.perfil para compatibilidade com hierarquia, superior e escopo de equipe.';
COMMENT ON COLUMN core.perfil_acesso.permissoes IS
  'Matriz jsonb dos 7 módulos (empresa, cadastros, precos_credito, pedidos, faturamento, fiscal, integracao_fdv) × 4 verbos (ver, criar, editar, inativar).';

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Vínculo opcional em plataforma.usuario (FK composta no tenant)
-- ---------------------------------------------------------------------------------------------------------------
ALTER TABLE plataforma.usuario
  ADD COLUMN IF NOT EXISTS perfil_acesso_id uuid;

DO $fk$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'plataforma.usuario'::regclass
       AND conname = 'usuario_perfil_acesso_fk'
  ) THEN
    ALTER TABLE plataforma.usuario
      ADD CONSTRAINT usuario_perfil_acesso_fk
      FOREIGN KEY (tenant_id, perfil_acesso_id)
      REFERENCES core.perfil_acesso (tenant_id, id);
  END IF;
END $fk$;

CREATE INDEX IF NOT EXISTS usuario_perfil_acesso_idx
  ON plataforma.usuario (tenant_id, perfil_acesso_id)
  WHERE deleted_at IS NULL AND perfil_acesso_id IS NOT NULL;

COMMENT ON COLUMN plataforma.usuario.perfil_acesso_id IS
  'Referência opcional ao perfil de acesso editável (core.perfil_acesso, 0120, P2). Quando nulo, o usuário herda o perfil padrão cujo codigo = plataforma.usuario.perfil.';

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Seed idempotente dos 8 perfis padrão por tenant + gatilho em plataforma.tenant
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION core.semear_perfis_acesso(p_tenant_id uuid) RETURNS integer
  LANGUAGE plpgsql VOLATILE
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_inseridos integer := 0;
BEGIN
  IF p_tenant_id IS NULL THEN
    RETURN 0;
  END IF;

  INSERT INTO core.perfil_acesso (tenant_id, codigo, nome, origem, base_perfil, escopo, permissoes, ativo)
  VALUES
    (
      p_tenant_id, 'administrador', 'Administrador', 'padrao', 'administrador',
      'Acesso total na empresa',
      jsonb_build_object(
        'empresa',        jsonb_build_object('ver', true,  'criar', true,  'editar', true,  'inativar', true),
        'cadastros',      jsonb_build_object('ver', true,  'criar', true,  'editar', true,  'inativar', true),
        'precos_credito', jsonb_build_object('ver', true,  'criar', false, 'editar', true,  'inativar', false),
        'pedidos',        jsonb_build_object('ver', true,  'criar', true,  'editar', true,  'inativar', true),
        'faturamento',    jsonb_build_object('ver', true,  'criar', true,  'editar', true,  'inativar', true),
        'fiscal',         jsonb_build_object('ver', true,  'criar', true,  'editar', true,  'inativar', true),
        'integracao_fdv', jsonb_build_object('ver', true,  'criar', false, 'editar', true,  'inativar', false)
      ),
      true
    ),
    (
      p_tenant_id, 'administrativo', 'Administrativo', 'padrao', 'administrativo',
      'Clientes, produtos e estoque',
      jsonb_build_object(
        'empresa',        jsonb_build_object('ver', true,  'criar', false, 'editar', false, 'inativar', false),
        'cadastros',      jsonb_build_object('ver', true,  'criar', true,  'editar', true,  'inativar', false),
        'precos_credito', jsonb_build_object('ver', true,  'criar', false, 'editar', false, 'inativar', false),
        'pedidos',        jsonb_build_object('ver', true,  'criar', false, 'editar', false, 'inativar', false),
        'faturamento',    jsonb_build_object('ver', true,  'criar', false, 'editar', false, 'inativar', false),
        'fiscal',         jsonb_build_object('ver', false, 'criar', false, 'editar', false, 'inativar', false),
        'integracao_fdv', jsonb_build_object('ver', true,  'criar', false, 'editar', false, 'inativar', false)
      ),
      true
    ),
    (
      p_tenant_id, 'faturista', 'Faturista', 'padrao', 'faturista',
      'Cadastros, pedidos e emissão de NF-e',
      jsonb_build_object(
        'empresa',        jsonb_build_object('ver', true,  'criar', false, 'editar', false, 'inativar', false),
        'cadastros',      jsonb_build_object('ver', true,  'criar', true,  'editar', true,  'inativar', false),
        'precos_credito', jsonb_build_object('ver', true,  'criar', false, 'editar', false, 'inativar', false),
        'pedidos',        jsonb_build_object('ver', true,  'criar', true,  'editar', true,  'inativar', false),
        'faturamento',    jsonb_build_object('ver', true,  'criar', true,  'editar', true,  'inativar', false),
        'fiscal',         jsonb_build_object('ver', true,  'criar', false, 'editar', false, 'inativar', false),
        'integracao_fdv', jsonb_build_object('ver', true,  'criar', false, 'editar', false, 'inativar', false)
      ),
      true
    ),
    (
      p_tenant_id, 'fiscal', 'Fiscal', 'padrao', 'fiscal',
      'Regras fiscais, XML e eventos NF-e',
      jsonb_build_object(
        'empresa',        jsonb_build_object('ver', true,  'criar', false, 'editar', false, 'inativar', false),
        'cadastros',      jsonb_build_object('ver', true,  'criar', false, 'editar', true,  'inativar', false),
        'precos_credito', jsonb_build_object('ver', false, 'criar', false, 'editar', false, 'inativar', false),
        'pedidos',        jsonb_build_object('ver', true,  'criar', false, 'editar', false, 'inativar', false),
        'faturamento',    jsonb_build_object('ver', true,  'criar', true,  'editar', true,  'inativar', true),
        'fiscal',         jsonb_build_object('ver', true,  'criar', true,  'editar', true,  'inativar', true),
        'integracao_fdv', jsonb_build_object('ver', false, 'criar', false, 'editar', false, 'inativar', false)
      ),
      true
    ),
    (
      p_tenant_id, 'gerente', 'Gerente', 'padrao', 'gerente',
      'Cadastros, preços, pedidos e faturamento',
      jsonb_build_object(
        'empresa',        jsonb_build_object('ver', true,  'criar', false, 'editar', false, 'inativar', false),
        'cadastros',      jsonb_build_object('ver', true,  'criar', true,  'editar', true,  'inativar', true),
        'precos_credito', jsonb_build_object('ver', true,  'criar', false, 'editar', true,  'inativar', false),
        'pedidos',        jsonb_build_object('ver', true,  'criar', true,  'editar', true,  'inativar', true),
        'faturamento',    jsonb_build_object('ver', true,  'criar', true,  'editar', true,  'inativar', false),
        'fiscal',         jsonb_build_object('ver', true,  'criar', false, 'editar', false, 'inativar', false),
        'integracao_fdv', jsonb_build_object('ver', true,  'criar', false, 'editar', true,  'inativar', false)
      ),
      true
    ),
    (
      p_tenant_id, 'leitura', 'Leitura', 'padrao', 'leitura',
      'Somente consulta operacional',
      jsonb_build_object(
        'empresa',        jsonb_build_object('ver', true,  'criar', false, 'editar', false, 'inativar', false),
        'cadastros',      jsonb_build_object('ver', true,  'criar', false, 'editar', false, 'inativar', false),
        'precos_credito', jsonb_build_object('ver', true,  'criar', false, 'editar', false, 'inativar', false),
        'pedidos',        jsonb_build_object('ver', true,  'criar', false, 'editar', false, 'inativar', false),
        'faturamento',    jsonb_build_object('ver', true,  'criar', false, 'editar', false, 'inativar', false),
        'fiscal',         jsonb_build_object('ver', true,  'criar', false, 'editar', false, 'inativar', false),
        'integracao_fdv', jsonb_build_object('ver', true,  'criar', false, 'editar', false, 'inativar', false)
      ),
      true
    ),
    (
      p_tenant_id, 'supervisor', 'Supervisor', 'padrao', 'supervisor',
      'Consulta operacional e carteira',
      jsonb_build_object(
        'empresa',        jsonb_build_object('ver', true,  'criar', false, 'editar', false, 'inativar', false),
        'cadastros',      jsonb_build_object('ver', true,  'criar', false, 'editar', false, 'inativar', false),
        'precos_credito', jsonb_build_object('ver', true,  'criar', false, 'editar', false, 'inativar', false),
        'pedidos',        jsonb_build_object('ver', true,  'criar', true,  'editar', true,  'inativar', false),
        'faturamento',    jsonb_build_object('ver', true,  'criar', false, 'editar', false, 'inativar', false),
        'fiscal',         jsonb_build_object('ver', false, 'criar', false, 'editar', false, 'inativar', false),
        'integracao_fdv', jsonb_build_object('ver', false, 'criar', false, 'editar', false, 'inativar', false)
      ),
      true
    ),
    (
      p_tenant_id, 'vendedor', 'Vendedor', 'padrao', 'vendedor',
      'Pedidos e consulta de clientes',
      jsonb_build_object(
        'empresa',        jsonb_build_object('ver', false, 'criar', false, 'editar', false, 'inativar', false),
        'cadastros',      jsonb_build_object('ver', true,  'criar', false, 'editar', false, 'inativar', false),
        'precos_credito', jsonb_build_object('ver', true,  'criar', false, 'editar', false, 'inativar', false),
        'pedidos',        jsonb_build_object('ver', true,  'criar', true,  'editar', true,  'inativar', false),
        'faturamento',    jsonb_build_object('ver', false, 'criar', false, 'editar', false, 'inativar', false),
        'fiscal',         jsonb_build_object('ver', false, 'criar', false, 'editar', false, 'inativar', false),
        'integracao_fdv', jsonb_build_object('ver', false, 'criar', false, 'editar', false, 'inativar', false)
      ),
      true
    )
  ON CONFLICT DO NOTHING;

  GET DIAGNOSTICS v_inseridos = ROW_COUNT;
  RETURN v_inseridos;
END $$;

COMMENT ON FUNCTION core.semear_perfis_acesso(uuid) IS
  'Semeia de forma idempotente os 8 perfis de acesso padrão de uma empresa em core.perfil_acesso (0120, P2).';
REVOKE ALL ON FUNCTION core.semear_perfis_acesso(uuid) FROM PUBLIC;

-- Gatilho para que toda nova empresa (exceto tenant_referencia e excluídos) já nasça com os 8 perfis padrão.
CREATE OR REPLACE FUNCTION core.tenant_apos_inserir_perfis() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  IF NEW.deleted_at IS NULL AND NEW.id <> plataforma.tenant_referencia() THEN
    PERFORM core.semear_perfis_acesso(NEW.id);
  END IF;
  RETURN NEW;
END $$;

COMMENT ON FUNCTION core.tenant_apos_inserir_perfis() IS
  'Gatilho AFTER INSERT em plataforma.tenant (0120, P2): cria os 8 perfis padrão em core.perfil_acesso para toda empresa nova (exceto tenant_referencia).';
REVOKE ALL ON FUNCTION core.tenant_apos_inserir_perfis() FROM PUBLIC;

DROP TRIGGER IF EXISTS tenant_semear_perfis_acesso ON plataforma.tenant;
CREATE TRIGGER tenant_semear_perfis_acesso
  AFTER INSERT ON plataforma.tenant
  FOR EACH ROW EXECUTE FUNCTION core.tenant_apos_inserir_perfis();

-- Backfill idempotente apenas para empresas reais ativas/vivas (nunca tenant_referencia nem excluídas).
DO $seed$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT id FROM plataforma.tenant
     WHERE deleted_at IS NULL
       AND id <> plataforma.tenant_referencia()
     ORDER BY id
  LOOP
    PERFORM core.semear_perfis_acesso(r.id);
  END LOOP;
END $seed$;

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Grants
-- ---------------------------------------------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE ON core.perfil_acesso TO macuxierp_app;
GRANT SELECT ON core.perfil_acesso TO macuxierp_worker, macuxierp_leitura;
GRANT SELECT (perfil_acesso_id) ON plataforma.usuario TO macuxierp_worker, macuxierp_leitura;
