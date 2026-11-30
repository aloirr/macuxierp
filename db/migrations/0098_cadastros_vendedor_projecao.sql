-- 0098 — O vendedor vira projeção do usuário e a carteira ganha histórico, schema cadastros (T-0151, v0.3.38; ADR 0025,
-- seções 1.3, 1.4 e 2; RN-CAD-21, RN-CORE-46). Depende da 0097 (usuário sem acesso, sem e-mail nem senha).
-- Aditiva e reexecutável: tabela nova, gatilhos com CREATE OR REPLACE/DROP IF EXISTS, migração de dados com
-- ON CONFLICT DO NOTHING e SET NOT NULL idempotente. A versão anterior da API roda sobre ela: o vendedor gravado sem
-- usuario_id (rota antiga, carga, /entrada/v1) recebe usuario_id = id pelo gatilho vendedor_usuario_padrao, em vez de
-- cair no NOT NULL.
-- O porquê e os testes: docs/banco/README.md, seção "Hierarquia de usuários (0097 a 0099)".

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Histórico da carteira (ADR 0025 §1.4): só INSERT, gravado por gatilho
-- ---------------------------------------------------------------------------------------------------------------
-- Desvio do ADR 0025 §1.4, de propósito: sem FK para cliente e vendedor. O histórico é imutável e não pode segurar
-- nem perder linha no zerar do /config (0043, DELETE de fato de cliente e vendedor); os ids ficam opacos, como no
-- plataforma.auditoria.
CREATE TABLE IF NOT EXISTS cadastros.carteira_movimento (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES plataforma.tenant (id),
  cliente_id uuid NOT NULL,
  vendedor_de uuid,
  vendedor_para uuid,
  movimento text NOT NULL CONSTRAINT carteira_movimento_movimento_ck
    CHECK (movimento IN ('transferir', 'acrescentar', 'retirar', 'cadastro')),
  lote_id uuid,
  ocorrido_em timestamptz NOT NULL DEFAULT now(),
  autor_id uuid,
  origem text NOT NULL CONSTRAINT carteira_movimento_origem_ck
    CHECK (origem IN ('bko', 'carga', 'integracao', 'migracao')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  external_id text CHECK (length(external_id) <= 200),
  CONSTRAINT carteira_movimento_de_para_ck CHECK (vendedor_de IS DISTINCT FROM vendedor_para)
);
SELECT controle.preparar_tabela('cadastros.carteira_movimento');
SELECT controle.somente_insercao('cadastros.carteira_movimento');
CREATE INDEX IF NOT EXISTS carteira_movimento_de_idx
  ON cadastros.carteira_movimento (tenant_id, vendedor_de, ocorrido_em DESC);
CREATE INDEX IF NOT EXISTS carteira_movimento_para_idx
  ON cadastros.carteira_movimento (tenant_id, vendedor_para, ocorrido_em DESC);
CREATE INDEX IF NOT EXISTS carteira_movimento_cliente_idx
  ON cadastros.carteira_movimento (tenant_id, cliente_id, ocorrido_em DESC);
CREATE INDEX IF NOT EXISTS carteira_movimento_lote_idx
  ON cadastros.carteira_movimento (tenant_id, lote_id) WHERE lote_id IS NOT NULL;
-- Uma linha de migração por cliente: a migração de dados (seção 4) reexecutada não duplica.
CREATE UNIQUE INDEX IF NOT EXISTS carteira_movimento_migracao_uq
  ON cadastros.carteira_movimento (tenant_id, cliente_id) WHERE origem = 'migracao';
COMMENT ON TABLE cadastros.carteira_movimento IS
  'Histórico da carteira (RN-CAD-21, ADR 0025 §1.4): por cliente, de, para, quando, quem, lote e origem. Só INSERT, e só pelo gatilho cliente_registrar_carteira (o app e o worker só leem). Ids opacos, sem FK (o zerar do /config apaga cliente e vendedor). T-0151 (0098).';

-- movimento: INSERT com vendedor = cadastro; nulo -> valor = acrescentar; valor -> nulo = retirar; valor -> valor =
-- transferir. lote_id, autor_id e origem de app.carteira_lote, app.usuario_id e app.carteira_origem (postos pela API
-- com set_config(..., true)); valor fora do formato é ignorado. Sem origem: bko com autor, carga sem autor.
CREATE OR REPLACE FUNCTION cadastros.cliente_registrar_carteira() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  c_uuid CONSTANT text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  v_de uuid := CASE WHEN TG_OP = 'UPDATE' THEN OLD.vendedor_id END;
  v_lote text := nullif(btrim(current_setting('app.carteira_lote', true)), '');
  v_autor text := nullif(btrim(current_setting('app.usuario_id', true)), '');
  v_origem text := nullif(btrim(current_setting('app.carteira_origem', true)), '');
  v_autor_id uuid;
BEGIN
  IF v_de IS NOT DISTINCT FROM NEW.vendedor_id THEN
    RETURN NULL;
  END IF;
  IF v_autor ~* c_uuid THEN
    v_autor_id := v_autor::uuid;
  END IF;
  IF v_origem IS NULL OR v_origem NOT IN ('bko', 'carga', 'integracao', 'migracao') THEN
    v_origem := CASE WHEN v_autor_id IS NULL THEN 'carga' ELSE 'bko' END;
  END IF;
  INSERT INTO cadastros.carteira_movimento (tenant_id, cliente_id, vendedor_de, vendedor_para, movimento, lote_id,
    autor_id, origem)
  VALUES (NEW.tenant_id, NEW.id, v_de, NEW.vendedor_id,
    CASE WHEN TG_OP = 'INSERT' THEN 'cadastro' WHEN v_de IS NULL THEN 'acrescentar'
         WHEN NEW.vendedor_id IS NULL THEN 'retirar' ELSE 'transferir' END,
    CASE WHEN v_lote ~* c_uuid THEN v_lote::uuid END, v_autor_id, v_origem);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION cadastros.cliente_registrar_carteira() FROM PUBLIC;
COMMENT ON FUNCTION cadastros.cliente_registrar_carteira() IS
  'Gatilho (0098, RN-CAD-21, ADR 0025 §1.4): todo cliente gravado com vendedor (cadastro) e toda troca de vendedor_id (acrescentar, retirar, transferir) vão a cadastros.carteira_movimento, com lote, autor e origem de app.carteira_lote, app.usuario_id e app.carteira_origem (sem origem: bko com autor, carga sem). SECURITY DEFINER: o histórico não tem INSERT para o app nem para o worker. T-0151.';
DROP TRIGGER IF EXISTS cliente_registrar_carteira ON cadastros.cliente;
CREATE TRIGGER cliente_registrar_carteira AFTER INSERT OR UPDATE OF vendedor_id ON cadastros.cliente
  FOR EACH ROW EXECUTE FUNCTION cadastros.cliente_registrar_carteira();

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Todo vendedor é um usuário (ADR 0025 §1.3 e §2; RN-CORE-46)
-- ---------------------------------------------------------------------------------------------------------------
-- Interna: cria o usuário vendedor sem acesso com o id do vendedor (mesmo UUID), se ainda não existe. O external_id
-- vai junto só se estiver livre no tenant. O vendedor excluído leva o mesmo deleted_at e fica inativo.
CREATE OR REPLACE FUNCTION cadastros.garantir_usuario_do_vendedor(p_id uuid, p_tenant uuid, p_nome text,
  p_filial uuid, p_external_id text, p_created_at timestamptz, p_deleted_at timestamptz) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  INSERT INTO plataforma.usuario (id, tenant_id, nome, perfil, acessa_sistema, email, senha_hash, filial_ids, ativo,
    external_id, created_at, deleted_at)
  SELECT p_id, p_tenant, p_nome, 'vendedor', false, NULL, NULL, ARRAY[p_filial], p_deleted_at IS NULL,
    CASE WHEN p_external_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM plataforma.usuario x
           WHERE x.tenant_id = p_tenant AND x.external_id = p_external_id) THEN p_external_id END,
    coalesce(p_created_at, now()), p_deleted_at
  ON CONFLICT (id) DO NOTHING
$$;
REVOKE ALL ON FUNCTION cadastros.garantir_usuario_do_vendedor(uuid, uuid, text, uuid, text, timestamptz, timestamptz)
  FROM PUBLIC;
COMMENT ON FUNCTION cadastros.garantir_usuario_do_vendedor(uuid, uuid, text, uuid, text, timestamptz, timestamptz) IS
  'Interna (0098, ADR 0025 §2, RN-CORE-46): cria o plataforma.usuario vendedor sem acesso com o id do vendedor, se não existe (ON CONFLICT (id) DO NOTHING); external_id só se livre no tenant; excluído = inativo com o mesmo deleted_at. Sem EXECUTE para ninguém. T-0151.';

-- Gatilho: vendedor gravado sem usuario_id (rota antiga, carga do /config, /entrada/v1) recebe usuario_id = id (mesmo
-- UUID), para o NOT NULL valer com a versão anterior da API. Só preenche: o usuário sem acesso é da porta do core
-- (PortaHierarquia.garantirVendedorSemAcesso, ADR 0025 §5.3), chamada pelo cadastros antes de gravar. Criar o usuário
-- aqui mudaria, na mesma versão, a contagem de usuários que outros fluxos leem (o zerar do /config, por exemplo).
CREATE OR REPLACE FUNCTION cadastros.vendedor_usuario_padrao() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  NEW.usuario_id := NEW.id;
  RETURN NEW;
END $$;
COMMENT ON FUNCTION cadastros.vendedor_usuario_padrao() IS
  'Gatilho (0098, ADR 0025 §1.3): vendedor sem usuario_id recebe usuario_id = id (mesmo UUID), para o NOT NULL valer também com a versão anterior da API. Não cria o usuário (porta do core, ADR 0025 §5.3); o passo 1 da 0098, reexecutado, cria o que faltar. T-0151.';
DROP TRIGGER IF EXISTS vendedor_usuario_padrao ON cadastros.vendedor;
CREATE TRIGGER vendedor_usuario_padrao BEFORE INSERT OR UPDATE OF usuario_id ON cadastros.vendedor
  FOR EACH ROW WHEN (NEW.usuario_id IS NULL) EXECUTE FUNCTION cadastros.vendedor_usuario_padrao();

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Migração de dados (ADR 0025 §2, passos 1 a 5). Reexecutar não cria nada.
-- ---------------------------------------------------------------------------------------------------------------
-- Passo 1: usuário sem acesso para cada vendedor sem usuário (mesmo UUID). Também cobre o vendedor gravado com
-- usuario_id = id pelo gatilho da seção 2 e ainda sem usuário (reexecutar a 0098 o cria; ON CONFLICT (id) DO NOTHING).
SELECT cadastros.garantir_usuario_do_vendedor(v.id, v.tenant_id, v.nome, v.filial_id, v.external_id, v.created_at,
  v.deleted_at)
  FROM cadastros.vendedor v WHERE v.usuario_id IS NULL OR v.usuario_id = v.id ORDER BY v.tenant_id, v.id;
-- Passo 2.
UPDATE cadastros.vendedor SET usuario_id = id WHERE usuario_id IS NULL;

-- Passo 3: vendedor ligado a usuário de outro perfil não muda; só a contagem por tenant (sem nome), para o
-- administrador decidir na tela.
DO $outro_perfil$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT v.tenant_id, count(*) AS n FROM cadastros.vendedor v
             JOIN plataforma.usuario u ON u.tenant_id = v.tenant_id AND u.id = v.usuario_id
            WHERE u.perfil <> 'vendedor' AND v.deleted_at IS NULL
            GROUP BY v.tenant_id ORDER BY v.tenant_id LOOP
    RAISE NOTICE 'ADR 0025: tenant % tem % vendedor(es) ligado(s) a usuário de outro perfil', r.tenant_id, r.n;
  END LOOP;
END $outro_perfil$;

-- Passo 4: usuario_id obrigatório e único entre os vivos (o índice parcial da 0004 vira total sobre os vivos).
ALTER TABLE cadastros.vendedor ALTER COLUMN usuario_id SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS vendedor_usuario_vivo_uq ON cadastros.vendedor (tenant_id, usuario_id)
  WHERE deleted_at IS NULL;
DROP INDEX IF EXISTS cadastros.vendedor_usuario_uq;
COMMENT ON COLUMN cadastros.vendedor.usuario_id IS
  'Usuário (plataforma.usuario, opaco, sem FK entre schemas) de que o vendedor é a projeção (ADR 0025 §1.3). Obrigatório desde a 0098; igual ao id em todo vendedor novo ou migrado (mesmo UUID); diferente só no vendedor que já estava ligado a um usuário antes da 0098. T-0151.';
COMMENT ON INDEX cadastros.vendedor_usuario_vivo_uq IS
  'Um vendedor vivo por usuário no tenant (0098, ADR 0025 §1.3; substitui o vendedor_usuario_uq parcial da 0004). T-0151.';

-- Passo 5: histórico inicial da carteira, uma linha por cliente vivo com vendedor, para a aba Carteira não nascer vazia.
INSERT INTO cadastros.carteira_movimento (tenant_id, cliente_id, vendedor_de, vendedor_para, movimento, origem)
SELECT c.tenant_id, c.id, NULL, c.vendedor_id, 'cadastro', 'migracao' FROM cadastros.cliente c
 WHERE c.vendedor_id IS NOT NULL AND c.deleted_at IS NULL
ON CONFLICT (tenant_id, cliente_id) WHERE origem = 'migracao' DO NOTHING;

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Privilégios: o histórico é só leitura para todos (o gatilho grava).
-- ---------------------------------------------------------------------------------------------------------------
GRANT SELECT ON cadastros.carteira_movimento TO macuxierp_app, macuxierp_worker, macuxierp_leitura;

-- Rollback (só com a API anterior no ar): DROP TRIGGER cliente_registrar_carteira e vendedor_usuario_padrao;
-- DROP TABLE cadastros.carteira_movimento; DROP FUNCTION das seções 1 e 2; ALTER COLUMN usuario_id DROP NOT NULL;
-- recriar o vendedor_usuario_uq parcial da 0004. Os usuários sem acesso criados ficam (são cadastro, não lixo).
