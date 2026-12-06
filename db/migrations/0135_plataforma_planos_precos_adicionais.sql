-- 0135 — Catálogo oficial de planos v2 (adicionais +15% sobre unitário do pacote, HALF_UP em centavos inteiros)
-- e função segura para o administrador do tenant ajustar licenças/adicionais e trocar plano no BKO
-- (RN-PLA-01, RN-PLA-05, RN-PLA-06; ADR 0022).
-- Aditiva e reexecutável. Zero float/numeric em colunas. Preço da v1 preservado imutável na plataforma.plano.

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Catálogo oficial v2 (por_usuario): unitário no pacote somando exatamente o preço mensal oficial
--    e adicional com acréscimo de +15% (HALF_UP em centavos inteiros: floor((unit * 115 + 50) / 100)):
--    - Essencial    (29000): 3 Usuários × 6000 (+15% = 6900) + 1 Filial × 11000 (+15% = 12650); Integração 14900
--    - Profissional (59000): 8 Usuários × 5000 (+15% = 5750) + 2 Filiais × 9500 (+15% = 10925); Integração inclusa
--    - Empresarial  (99000): 20 Usuários × 3400 (+15% = 3910) + 5 Filiais × 6200 (+15% = 7130); Integração inclusa
-- ---------------------------------------------------------------------------------------------------------------
INSERT INTO plataforma.plano (
  codigo, versao, nome, ordem, ativo, modalidade,
  preco_mensal_centavos, preco_por_vendedor_centavos, minimo_mensal_centavos,
  limite_usuarios, limite_filiais_emissoras, modulos, adicionais,
  meses_gratis_anual, dias_teste, cobranca
) VALUES
  (
    'essencial', 2, 'Essencial', 1, true, 'por_usuario',
    29000, 0, 0,
    3, 1, ARRAY['core', 'cadastros', 'pedido', 'faturamento', 'fiscal']::text[],
    '[{"codigo":"usuario_extra","preco_unitario_centavos":6900,"unit_plano_centavos":6000,"incluidos":0},{"codigo":"filial_extra","preco_unitario_centavos":12650,"unit_plano_centavos":11000,"incluidos":0},{"codigo":"integracao_fdv","preco_unitario_centavos":14900,"incluidos":0}]'::jsonb,
    2, 14, true
  ),
  (
    'profissional', 2, 'Profissional', 2, true, 'por_usuario',
    59000, 0, 0,
    8, 2, ARRAY['core', 'cadastros', 'pedido', 'faturamento', 'fiscal', 'integracao-fdv']::text[],
    '[{"codigo":"usuario_extra","preco_unitario_centavos":5750,"unit_plano_centavos":5000,"incluidos":0},{"codigo":"filial_extra","preco_unitario_centavos":10925,"unit_plano_centavos":9500,"incluidos":0}]'::jsonb,
    2, 14, true
  ),
  (
    'empresarial', 2, 'Empresarial', 3, true, 'por_usuario',
    99000, 0, 0,
    20, 5, ARRAY['core', 'cadastros', 'pedido', 'faturamento', 'fiscal', 'integracao-fdv']::text[],
    '[{"codigo":"usuario_extra","preco_unitario_centavos":3910,"unit_plano_centavos":3400,"incluidos":0},{"codigo":"filial_extra","preco_unitario_centavos":7130,"unit_plano_centavos":6200,"incluidos":0}]'::jsonb,
    2, 14, true
  )
ON CONFLICT (codigo, versao) DO NOTHING;

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Função segura para o tenant (macuxierp_app) ajustar adicionais ou trocar plano da própria empresa no BKO.
--    Isolada por app.tenant_id (RLS), com FOR UPDATE, recusa downgrade abaixo do uso (22023 PLANO_ABAIXO_DO_USO),
--    recusa migrar para plano interno (Piloto), idempotente por pedido_id, grava histórico e liga módulos novos.
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION plataforma.tenant_alterar_assinatura(
  p_plano_id uuid,
  p_ciclo text,
  p_adicionais jsonb,
  p_vendedores_fdv integer,
  p_pedido_id uuid
) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_tenant uuid;
  a plataforma.assinatura;
  p_novo plataforma.plano;
  v_adicionais jsonb;
  v_lic record;
  v_novo_u_lim integer;
  v_novo_f_lim integer;
  v_violacoes jsonb := '[]'::jsonb;
  v_mod text;
  v_modulos text[];
BEGIN
  v_tenant := nullif(current_setting('app.tenant_id', true), '')::uuid;
  IF v_tenant IS NULL THEN
    RAISE EXCEPTION 'tenant não definido na sessão' USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF p_ciclo IS NULL OR p_ciclo NOT IN ('mensal', 'anual') THEN
    RAISE EXCEPTION 'ciclo inválido' USING ERRCODE = 'check_violation';
  END IF;
  IF p_vendedores_fdv IS NOT NULL AND p_vendedores_fdv < 0 THEN
    RAISE EXCEPTION 'vendedores_fdv inválido' USING ERRCODE = 'check_violation';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('plataforma.assinatura:' || v_tenant::text, 0));

  -- Idempotência por pedido_id (RN-PLA-05).
  IF p_pedido_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM plataforma.assinatura_historico h
    WHERE h.tenant_id = v_tenant AND h.pedido_id = p_pedido_id
  ) THEN
    RETURN plataforma.assinatura_ficha_json(v_tenant);
  END IF;

  SELECT * INTO a FROM plataforma.assinatura x
  WHERE x.tenant_id = v_tenant AND x.deleted_at IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'assinatura não encontrada' USING ERRCODE = 'no_data_found';
  END IF;

  SELECT * INTO p_novo FROM plataforma.plano x
  WHERE x.id = p_plano_id AND x.deleted_at IS NULL;
  IF NOT FOUND OR NOT p_novo.ativo OR (p_novo.modalidade = 'interno' AND p_novo.id <> a.plano_id) THEN
    RAISE EXCEPTION 'plano inativo ou indisponível' USING ERRCODE = '22023', HINT = 'PLANO_INATIVO';
  END IF;

  v_adicionais := plataforma.validar_adicionais_plano(p_novo, p_adicionais);

  -- RN-PLA-05: confere se o plano + adicionais comporta o uso atual (usuários e filiais emissoras).
  SELECT * INTO v_lic FROM plataforma.licencas_para_config(v_tenant);
  v_novo_u_lim := CASE
    WHEN p_novo.limite_usuarios IS NULL THEN NULL
    ELSE p_novo.limite_usuarios + plataforma.adicional_qtd(v_adicionais, 'usuario_extra')
  END;
  v_novo_f_lim := CASE
    WHEN p_novo.limite_filiais_emissoras IS NULL THEN NULL
    ELSE p_novo.limite_filiais_emissoras + plataforma.adicional_qtd(v_adicionais, 'filial_extra')
  END;

  IF v_novo_u_lim IS NOT NULL AND v_lic.usuarios_em_uso > v_novo_u_lim THEN
    v_violacoes := v_violacoes || jsonb_build_array(jsonb_build_object(
      'item', 'usuarios', 'contratado', v_novo_u_lim, 'em_uso', v_lic.usuarios_em_uso
    ));
  END IF;
  IF v_novo_f_lim IS NOT NULL AND v_lic.filiais_emissoras_em_uso > v_novo_f_lim THEN
    v_violacoes := v_violacoes || jsonb_build_array(jsonb_build_object(
      'item', 'filiais_emissoras', 'contratado', v_novo_f_lim, 'em_uso', v_lic.filiais_emissoras_em_uso
    ));
  END IF;
  IF jsonb_array_length(v_violacoes) > 0 THEN
    RAISE EXCEPTION 'plano abaixo do uso atual'
      USING ERRCODE = '22023', HINT = 'PLANO_ABAIXO_DO_USO', DETAIL = v_violacoes::text;
  END IF;

  UPDATE plataforma.assinatura
  SET plano_id = p_novo.id,
      ciclo = p_ciclo,
      adicionais = v_adicionais,
      vendedores_fdv = CASE WHEN p_vendedores_fdv IS NOT NULL THEN p_vendedores_fdv ELSE vendedores_fdv END,
      vendedores_fdv_em = CASE WHEN p_vendedores_fdv IS NOT NULL THEN now() ELSE vendedores_fdv_em END,
      pedido_id = coalesce(p_pedido_id, pedido_id)
  WHERE id = a.id;

  INSERT INTO plataforma.assinatura_historico (
    tenant_id, assinatura_id, evento, plano_anterior_id, plano_novo_id,
    ciclo_anterior, ciclo_novo, adicionais_antes, adicionais_depois,
    vendedores_fdv, pedido_id, superadmin_id
  ) VALUES (
    v_tenant, a.id, 'trocar', a.plano_id, p_novo.id,
    a.ciclo, p_ciclo, a.adicionais, v_adicionais,
    p_vendedores_fdv, p_pedido_id, NULL
  );

  -- RN-PLA-05: liga os módulos do plano/adicionais, nunca desliga módulo em uso.
  v_modulos := p_novo.modulos;
  IF plataforma.adicional_qtd(v_adicionais, 'integracao_fdv') > 0
     AND NOT ('integracao-fdv' = ANY(v_modulos)) THEN
    v_modulos := array_append(v_modulos, 'integracao-fdv');
  END IF;
  FOREACH v_mod IN ARRAY v_modulos LOOP
    INSERT INTO plataforma.tenant_modulo (tenant_id, modulo, ativo)
    VALUES (v_tenant, v_mod, true)
    ON CONFLICT (tenant_id, modulo) DO UPDATE SET ativo = true, deleted_at = NULL;
  END LOOP;

  RETURN plataforma.assinatura_ficha_json(v_tenant);
END $$;

COMMENT ON FUNCTION plataforma.tenant_alterar_assinatura(uuid, text, jsonb, integer, uuid) IS
  'BKO (0135, RN-PLA-05): altera adicionais ou plano da própria empresa (isolado por app.tenant_id), com FOR UPDATE, recusa downgrade abaixo do uso (22023 PLANO_ABAIXO_DO_USO) e plano interno (PLANO_INATIVO), idempotente por pedido_id, grava histórico e liga módulos novos. EXECUTE só macuxierp_app.';

REVOKE ALL ON FUNCTION plataforma.tenant_alterar_assinatura(uuid, text, jsonb, integer, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION plataforma.tenant_alterar_assinatura(uuid, text, jsonb, integer, uuid) TO macuxierp_app;
