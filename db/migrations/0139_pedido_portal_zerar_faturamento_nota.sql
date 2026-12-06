-- 0139: inclui pedido.pedido_faturamento_nota (criada na 0137) na limpeza filho -> pai de pedido.portal_zerar
-- Mantém contrato de retorno {apagados: [pedido, pedido_item, pedido_evento, aprovacao]} e privilégio exclusivo de macuxierp_config.

SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION pedido.portal_zerar(p_tenant uuid, p_plano jsonb, p_request_id text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  v_t uuid := plataforma.portal_empresa_licenciada(p_tenant, 'pedido');
  v_ids uuid[];
  v_vivos integer;
  v_faturados integer;
  v_fdv integer;
  v_uso jsonb;
  v_n_pedido integer := 0;
  v_n_item integer := 0;
  v_n_evento integer := 0;
  v_n_aprovacao integer := 0;
  v_apagados jsonb;
BEGIN
  PERFORM plataforma.portal_refs_uuid(p_plano, ARRAY['apagar']);
  v_ids := ARRAY(SELECT DISTINCT x::uuid FROM jsonb_array_elements_text(coalesce(p_plano -> 'apagar', '[]')) x ORDER BY 1);

  IF cardinality(v_ids) > 0 THEN
    -- (1)
    SELECT count(*) FILTER (WHERE s.deleted_at IS NULL), count(*) FILTER (WHERE s.status IN ('faturado', 'faturado_parcial')),
           count(*) FILTER (WHERE s.origem = 'fdv')
      INTO v_vivos, v_faturados, v_fdv
      FROM (SELECT x.deleted_at, x.status, x.origem FROM pedido.pedido x
             WHERE x.tenant_id = v_t AND x.id = ANY (v_ids) ORDER BY x.id FOR UPDATE) s;
    IF v_vivos <> cardinality(v_ids) THEN
      RAISE EXCEPTION 'o estado mudou; recarregue' USING ERRCODE = 'MXC03', DETAIL = 'sumiu', HINT = 'pedido';
    END IF;
    IF v_faturados > 0 THEN
      RAISE EXCEPTION 'o estado mudou; recarregue' USING ERRCODE = 'MXC03', DETAIL = 'em_uso', HINT = 'pedido';
    END IF;

    -- (2)
    v_uso := faturamento.pedidos_com_uso(v_t, v_ids);
    IF jsonb_array_length(v_uso -> 'com_nota') > 0 OR jsonb_array_length(v_uso -> 'com_titulo') > 0 THEN
      RAISE EXCEPTION 'o estado mudou; recarregue' USING ERRCODE = 'MXC03', DETAIL = 'em_uso', HINT = 'pedido';
    END IF;

    -- (3) DELETE de fato, filho -> pai; inclui pedido_faturamento_nota (0137) antes de pedido_item e pedido
    BEGIN
      PERFORM set_config('macuxierp.pedido_zerar', 'on', true);
      DELETE FROM pedido.aprovacao WHERE tenant_id = v_t AND pedido_id = ANY (v_ids);
      GET DIAGNOSTICS v_n_aprovacao = ROW_COUNT;
      DELETE FROM pedido.pedido_evento WHERE tenant_id = v_t AND pedido_id = ANY (v_ids);
      GET DIAGNOSTICS v_n_evento = ROW_COUNT;
      DELETE FROM pedido.pedido_faturamento_nota WHERE tenant_id = v_t AND pedido_id = ANY (v_ids);
      DELETE FROM pedido.pedido_item WHERE tenant_id = v_t AND pedido_id = ANY (v_ids);
      GET DIAGNOSTICS v_n_item = ROW_COUNT;
      DELETE FROM pedido.pedido WHERE tenant_id = v_t AND id = ANY (v_ids);
      GET DIAGNOSTICS v_n_pedido = ROW_COUNT;
      PERFORM set_config('macuxierp.pedido_zerar', '', true);
    EXCEPTION WHEN foreign_key_violation THEN
      RAISE EXCEPTION 'o estado mudou; recarregue' USING ERRCODE = 'MXC03', DETAIL = 'referencia', HINT = 'pedido';
    END;
  END IF;

  -- (4)
  v_apagados := jsonb_build_array(
    jsonb_build_object('tabela', 'pedido', 'quantidade', v_n_pedido),
    jsonb_build_object('tabela', 'pedido_item', 'quantidade', v_n_item),
    jsonb_build_object('tabela', 'pedido_evento', 'quantidade', v_n_evento),
    jsonb_build_object('tabela', 'aprovacao', 'quantidade', v_n_aprovacao));
  PERFORM plataforma.auditar_superadmin(v_t, v_sa, 'pedido.dados.zerar', 'empresa', v_t, NULL,
    jsonb_build_object('apagados', v_apagados, 'apagados_fdv', coalesce(v_fdv, 0)), p_request_id);
  RETURN jsonb_build_object('apagados', v_apagados);
END $$;

COMMENT ON FUNCTION pedido.portal_zerar(uuid, jsonb, text) IS
  'Portal /config (0064, 0139, RN-CAD-10): p_plano = {apagar: [uuid]} (fora do formato = check_violation). Remove pedido_faturamento_nota (0137) antes de pedido_item e pedido. MXC03 sumiu ou em_uso (HINT = pedido); MXS01, P0002, MXC04. Devolve {apagados: [{tabela, quantidade}]}. Só macuxierp_config. T-0093.';

REVOKE ALL ON FUNCTION pedido.portal_zerar(uuid, jsonb, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pedido.portal_zerar(uuid, jsonb, text) TO macuxierp_config;
