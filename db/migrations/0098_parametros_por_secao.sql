-- 0098 — Parâmetros por seção (T-0152, v0.3.38; ADR 0026; desenho docs/desenho/T-0152.md, seções 3.1, 3.2 e 5, PR 3).
-- Decisão do Alexandre de 30/11/2026 (~12h15, Manaus): "N7 a" e "N8 a" (o parâmetro novo entra com o padrão de hoje).
-- Aditiva e reexecutável: 4 tabelas novas, 1 função nova e uma carga com ON CONFLICT DO NOTHING; a API anterior não
-- lê nada disso e roda sobre ela.
-- O porquê, o rollback e os testes: docs/banco/README.md, seção "Parâmetros por seção (0098)".
--
-- Contrato com os módulos (ADR 0026, item 3):
--   <schema>.parametro (cadastros, pedido, faturamento, integracao_fdv): chave/valor jsonb, molde do core.parametro
--     (0003), com as colunas padrão e RLS. Chave '<seção>.<campo>' (ex.: 'vendas-e-pedido.prefixo',
--     'fiscal.envia_st_ipi'). Uma linha viva por (tenant_id, chave); excluir = deleted_at. Cada módulo lê e grava só a
--     do próprio schema (regra 1).
--   plataforma.gravar_fuso(p_fuso text) RETURNS text (o fuso anterior)
--     SECURITY DEFINER, EXECUTE só do macuxierp_app. Grava plataforma.tenant.fuso só do tenant da sessão
--     (plataforma.tenant_atual()); não recebe tenant. Mesmo valor = não grava (updated_at não muda).
--
-- SQLSTATE (a API traduz):
--   22023 (invalid_parameter_value) fuso nulo ou fora do catálogo IANA do servidor (pg_timezone_names)   → 400
--   42501 (insufficient_privilege)  sem tenant na sessão                                                  → 500
--   P0002 (no_data_found)           tenant da sessão inexistente, excluído ou de referência               → 500

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Tabelas de parâmetros do módulo dono: cadastros.parametro, pedido.parametro, faturamento.parametro e
--    integracao_fdv.parametro (mesma forma nas quatro, criadas pelo laço). external_id até 200 no cadastros (o schema
--    recebe chave do Hub, 0054) e até 64 nos demais, como o resto de cada schema.
-- ---------------------------------------------------------------------------------------------------------------
DO $$
DECLARE
  s text;
BEGIN
  FOREACH s IN ARRAY ARRAY['cadastros', 'pedido', 'faturamento', 'integracao_fdv'] LOOP
    EXECUTE format($f$
      CREATE TABLE IF NOT EXISTS %1$I.parametro (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id uuid NOT NULL REFERENCES plataforma.tenant (id),
        chave text NOT NULL CONSTRAINT parametro_chave_ck
          CHECK (chave ~ '^[a-z][a-z0-9-]{0,39}\.[a-z][a-z0-9_]{0,59}$'),
        valor jsonb NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        deleted_at timestamptz,
        external_id text CHECK (length(external_id) <= %2$s)
      )$f$, s, CASE s WHEN 'cadastros' THEN 200 ELSE 64 END);
    PERFORM controle.preparar_tabela(format('%I.parametro', s)::regclass);
    EXECUTE format('CREATE UNIQUE INDEX IF NOT EXISTS parametro_chave_uq ON %I.parametro (tenant_id, chave) '
      'WHERE deleted_at IS NULL', s);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I.parametro TO macuxierp_app', s);
    EXECUTE format('GRANT SELECT ON %I.parametro TO macuxierp_worker, macuxierp_leitura', s);
    EXECUTE format($c$COMMENT ON TABLE %1$I.parametro IS
      'Parâmetros do módulo por seção da tela (0098, ADR 0026, T-0152): chave <seção>.<campo>, valor jsonb; sem linha = padrão do contrato (.default() do Zod). Uma linha viva por (tenant_id, chave); excluir = deleted_at. Lido e gravado só pelo módulo dono do schema %1$s. App: SELECT, INSERT, UPDATE; worker e leitura: SELECT.'$c$,
      s);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Fuso do tenant (Parâmetros › Geral): plataforma.tenant.fuso, que a API já lê em toda rota (c.fuso).
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION plataforma.gravar_fuso(p_fuso text) RETURNS text
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_tenant uuid := plataforma.tenant_atual();
  v_antes text;
BEGIN
  IF v_tenant IS NULL THEN
    RAISE EXCEPTION 'gravar_fuso: sem tenant na sessão' USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- IANA "Área/Local" (ou UTC) do catálogo do servidor; fora ficam abreviações, deslocamentos POSIX e 'posixrules'.
  IF p_fuso IS NULL
     OR NOT (p_fuso = 'UTC' OR p_fuso ~ '^[A-Z][A-Za-z_]+(/[A-Za-z0-9_+-]+){1,2}$')
     OR NOT EXISTS (SELECT 1 FROM pg_timezone_names z WHERE z.name = p_fuso) THEN
    RAISE EXCEPTION 'gravar_fuso: fuso fora do catálogo IANA' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT t.fuso INTO v_antes FROM plataforma.tenant t
  WHERE t.id = v_tenant AND t.deleted_at IS NULL AND t.situacao <> 'referencia'
  FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'gravar_fuso: tenant da sessão não encontrado' USING ERRCODE = 'no_data_found';
  END IF;
  IF v_antes IS DISTINCT FROM p_fuso THEN
    UPDATE plataforma.tenant t SET fuso = p_fuso WHERE t.id = v_tenant;
  END IF;
  RETURN v_antes;
END $$;
COMMENT ON FUNCTION plataforma.gravar_fuso(text) IS
  'Parâmetros › Geral (0098, ADR 0026, T-0152, RN do fuso a numerar pelo PO): grava plataforma.tenant.fuso só do tenant da sessão (plataforma.tenant_atual(); não recebe tenant) e devolve o fuso anterior. Fuso IANA Área/Local ou UTC, presente em pg_timezone_names; senão 22023. Sem tenant = 42501; tenant inexistente, excluído ou de referência = P0002. Mesmo valor não grava (updated_at não muda). A auditoria (core.parametro.alterado) é da API. Só macuxierp_app.';
REVOKE ALL ON FUNCTION plataforma.gravar_fuso(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION plataforma.gravar_fuso(text) TO macuxierp_app;

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Carga de fiscal.envia_st_ipi (Parâmetros › Fiscal, dono integracao-fdv, desenho 3.2): os tenants de
--    TENANTS_ENVIA_ST_IPI (modules/integracao-fdv/domain/bandeiras.ts) recebem true. Conferida no origin/main 7ea19203
--    (30/11/2026): a lista está vazia, então a carga não grava nada. Só tenant existente; quem já tem a chave viva
--    (inclusive false gravado pelo ADM) não muda. O teste da 0098 roda este bloco duas vezes com uma lista de teste.
-- ---------------------------------------------------------------------------------------------------------------
-- carga:envia_st_ipi:inicio
INSERT INTO integracao_fdv.parametro (tenant_id, chave, valor)
SELECT t.id, 'fiscal.envia_st_ipi', 'true'::jsonb
FROM plataforma.tenant t
WHERE t.id = ANY ('{}'::uuid[])
ON CONFLICT (tenant_id, chave) WHERE deleted_at IS NULL DO NOTHING;
-- carga:envia_st_ipi:fim

-- Rollback (manual, numa transação; os PRs 5 a 9 da T-0152 saem antes, porque leem e gravam estas tabelas):
--   DROP FUNCTION IF EXISTS plataforma.gravar_fuso(text);
--   DROP TABLE IF EXISTS cadastros.parametro, pedido.parametro, faturamento.parametro, integracao_fdv.parametro;
--   (o fuso já gravado fica em plataforma.tenant.fuso, que é a coluna de antes.)
