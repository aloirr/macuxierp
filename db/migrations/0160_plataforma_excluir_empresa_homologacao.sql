-- 0160 — Exclusão permanente de empresa de teste/homologação pelo portal da Plataforma (paridade FDV ADR 0052 + trava fiscal Regra 7).
-- Aditiva e reexecutável: cria `plataforma.empresa_excluir_previa(uuid)` e `plataforma.empresa_excluir(uuid, text, text)`
-- com `SECURITY DEFINER`, `search_path = pg_catalog, pg_temp`, privilégio exclusivo para `macuxierp_config` e trava fiscal
-- rígida que recusa qualquer empresa com movimento ou ambiente fiscal em `producao` (ou `conta_como_real = true`).

SET LOCAL lock_timeout = '5s';

-- ============================================================================================================
-- 1. Prévia de exclusão (somente leitura; empresas × ver)
-- ============================================================================================================
CREATE OR REPLACE FUNCTION plataforma.empresa_excluir_previa(p_tenant uuid) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_t plataforma.tenant;
  v_eh_sistema boolean;
  v_notas_producao bigint := 0;
  v_series_producao bigint := 0;
  v_inutilizacoes_producao bigint := 0;
  v_titulos_producao bigint := 0;
  v_ambientes_producao bigint := 0;
  v_contingencias_producao bigint := 0;
  v_contas_permanentes bigint := 0;
  v_notas_homologacao bigint := 0;
  v_pedidos bigint := 0;
  v_usuarios bigint := 0;
  v_motivo text := NULL;
BEGIN
  PERFORM plataforma.exigir_permissao_plataforma('empresas', 'ver');

  IF p_tenant IS NULL THEN
    RAISE EXCEPTION 'empresa não encontrada' USING ERRCODE = 'no_data_found';
  END IF;

  SELECT * INTO v_t FROM plataforma.tenant x
   WHERE x.id = p_tenant AND plataforma.empresa_visivel(x);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'empresa não encontrada' USING ERRCODE = 'no_data_found';
  END IF;

  v_eh_sistema := (v_t.id = plataforma.tenant_referencia() OR lower(btrim(v_t.slug)) = 'macuxifdv');

  SELECT count(*) INTO v_notas_producao
    FROM faturamento.nota n
   WHERE n.tenant_id = v_t.id AND n.ambiente = 'producao';

  SELECT count(*) INTO v_series_producao
    FROM faturamento.serie_numeracao s
   WHERE s.tenant_id = v_t.id AND s.ambiente = 'producao';

  SELECT count(*) INTO v_inutilizacoes_producao
    FROM faturamento.inutilizacao i
   WHERE i.tenant_id = v_t.id AND i.ambiente = 'producao';

  SELECT count(*) INTO v_titulos_producao
    FROM faturamento.titulo ti
   WHERE ti.tenant_id = v_t.id AND (ti.ambiente = 'producao' OR ti.conta_como_real);

  SELECT count(*) INTO v_ambientes_producao
    FROM core.ambiente_fiscal a
   WHERE a.tenant_id = v_t.id AND a.ambiente = 'producao' AND a.deleted_at IS NULL;

  SELECT count(*) INTO v_contingencias_producao
    FROM faturamento.contingencia c
   WHERE c.tenant_id = v_t.id AND c.ambiente = 'producao';

  IF to_regclass('mail.conta') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM mail.conta WHERE tenant_id = $1 AND permanente'
      INTO v_contas_permanentes USING v_t.id;
  END IF;

  SELECT count(*) INTO v_notas_homologacao
    FROM faturamento.nota n
   WHERE n.tenant_id = v_t.id AND n.ambiente = 'homologacao';

  SELECT count(*) INTO v_pedidos
    FROM pedido.pedido p
   WHERE p.tenant_id = v_t.id AND p.deleted_at IS NULL;

  SELECT count(*) INTO v_usuarios
    FROM plataforma.usuario u
   WHERE u.tenant_id = v_t.id AND u.deleted_at IS NULL;

  IF v_eh_sistema OR v_contas_permanentes > 0 THEN
    v_motivo := 'empresa_sistema';
  ELSIF v_notas_producao > 0
     OR v_series_producao > 0
     OR v_inutilizacoes_producao > 0
     OR v_titulos_producao > 0
     OR v_ambientes_producao > 0
     OR v_contingencias_producao > 0 THEN
    v_motivo := 'producao_fiscal';
  END IF;

  RETURN jsonb_build_object(
    'empresa_id', v_t.id,
    'codigo', upper(v_t.slug),
    'pode_excluir', (v_motivo IS NULL),
    'motivo_bloqueio', v_motivo,
    'notas_producao', v_notas_producao,
    'notas_homologacao', v_notas_homologacao,
    'pedidos', v_pedidos,
    'usuarios', v_usuarios
  );
END $$;

COMMENT ON FUNCTION plataforma.empresa_excluir_previa(uuid) IS
  'Portal /config (0160): prévia da exclusão permanente de empresa de teste/homologação. Bloqueia empresa do sistema (macuxifdv/referência/conta permanente) e qualquer empresa com nota, série, inutilização, título ou ambiente fiscal em produção (Regra 7). Só macuxierp_config.';

-- ============================================================================================================
-- 2. Exclusão permanente de empresa de teste/homologação (empresas × inativar + trava fiscal rígida)
-- ============================================================================================================
CREATE OR REPLACE FUNCTION plataforma.empresa_excluir(
  p_tenant uuid,
  p_codigo_confirmacao text,
  p_request_id text
) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_permissao_plataforma('empresas', 'inativar');
  v_t plataforma.tenant;
  v_codigo text;
  v_tem_producao boolean := false;
  v_contas_permanentes bigint := 0;
  v_tabelas oid[];
  v_restantes oid[];
  v_prontas oid[];
  v_filha oid[];
  v_mae oid[];
  v_anular text[];
  v_com_valor text[];
  v_ativa boolean[];
  v_rel oid;
  v_nome_tab text;
  v_tem_linhas boolean;
  v_tem_trigger boolean;
  v_i integer;
  v_n bigint;
  v_apagados jsonb := '[]'::jsonb;
BEGIN
  PERFORM set_config('lock_timeout', '5s', true);

  IF p_tenant IS NULL THEN
    RAISE EXCEPTION 'empresa não encontrada' USING ERRCODE = 'no_data_found';
  END IF;

  SELECT * INTO v_t FROM plataforma.tenant x
   WHERE x.id = p_tenant AND plataforma.empresa_visivel(x)
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'empresa não encontrada' USING ERRCODE = 'no_data_found';
  END IF;

  -- Trava core.ambiente_fiscal contra promoção concorrente para produção durante a exclusão.
  PERFORM 1 FROM core.ambiente_fiscal a WHERE a.tenant_id = v_t.id FOR UPDATE;

  v_codigo := upper(btrim(v_t.slug));

  IF to_regclass('mail.conta') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM mail.conta WHERE tenant_id = $1 AND permanente'
      INTO v_contas_permanentes USING v_t.id;
  END IF;

  IF v_t.id = plataforma.tenant_referencia()
     OR lower(btrim(v_t.slug)) = 'macuxifdv'
     OR v_contas_permanentes > 0 THEN
    RAISE EXCEPTION 'empresa protegida do sistema'
      USING ERRCODE = '22023', HINT = 'EMPRESA_SISTEMA';
  END IF;

  -- Trava fiscal rígida (Regra 7): jamais exclui empresa com qualquer registro fiscal de produção ou faturamento real.
  v_tem_producao :=
    EXISTS (SELECT 1 FROM faturamento.nota n WHERE n.tenant_id = v_t.id AND n.ambiente = 'producao')
    OR EXISTS (SELECT 1 FROM faturamento.serie_numeracao s WHERE s.tenant_id = v_t.id AND s.ambiente = 'producao')
    OR EXISTS (SELECT 1 FROM faturamento.inutilizacao i WHERE i.tenant_id = v_t.id AND i.ambiente = 'producao')
    OR EXISTS (SELECT 1 FROM faturamento.contingencia c WHERE c.tenant_id = v_t.id AND c.ambiente = 'producao')
    OR EXISTS (SELECT 1 FROM faturamento.titulo ti WHERE ti.tenant_id = v_t.id AND (ti.ambiente = 'producao' OR ti.conta_como_real))
    OR EXISTS (SELECT 1 FROM core.ambiente_fiscal a WHERE a.tenant_id = v_t.id AND a.ambiente = 'producao' AND a.deleted_at IS NULL);

  IF v_tem_producao THEN
    RAISE EXCEPTION 'empresa possui notas ou movimento fiscal em produção'
      USING ERRCODE = '22023', HINT = 'EMPRESA_COM_PRODUCAO_FISCAL';
  END IF;

  IF upper(btrim(coalesce(p_codigo_confirmacao, ''))) <> v_codigo THEN
    RAISE EXCEPTION 'código de confirmação inválido'
      USING ERRCODE = '22023', HINT = 'CODIGO_CONFIRMACAO_INVALIDO';
  END IF;

  -- Desvincula última empresa ativa dos superadmins e registros de e-mail modelados com ON DELETE SET NULL (0146).
  UPDATE plataforma.superadmin
     SET ultima_empresa_id = NULL
   WHERE ultima_empresa_id = v_t.id;

  IF to_regclass('mail.conta') IS NOT NULL THEN
    EXECUTE 'UPDATE mail.conta SET tenant_id = NULL WHERE tenant_id = $1' USING v_t.id;
  END IF;
  IF to_regclass('mail.subdominio_empresa') IS NOT NULL THEN
    EXECUTE 'UPDATE mail.subdominio_empresa SET tenant_id = NULL WHERE tenant_id = $1' USING v_t.id;
  END IF;

  -- 1. Lista todas as tabelas com coluna tenant_id (exceto plataforma.tenant e tabelas mail ON DELETE SET NULL) e o grafo de FKs entre elas.
  SELECT coalesce(array_agg(c.oid ORDER BY ns.nspname, c.relname), '{}') INTO v_tabelas
    FROM pg_class c
    JOIN pg_namespace ns ON ns.oid = c.relnamespace
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'tenant_id' AND a.attnum > 0 AND NOT a.attisdropped
   WHERE c.relkind IN ('r', 'p')
     AND NOT c.relispartition
     AND c.oid <> 'plataforma.tenant'::regclass
     AND NOT (ns.nspname = 'mail' AND c.relname IN ('conta', 'subdominio_empresa'))
     AND ns.nspname NOT IN ('pg_catalog', 'information_schema')
     AND ns.nspname NOT LIKE 'pg\_%';

  SELECT coalesce(array_agg(k.conrelid ORDER BY k.conname, k.oid), '{}'),
         coalesce(array_agg(k.confrelid ORDER BY k.conname, k.oid), '{}'),
         coalesce(array_agg(k.anular ORDER BY k.conname, k.oid), '{}'),
         coalesce(array_agg(k.com_valor ORDER BY k.conname, k.oid), '{}'),
         coalesce(array_agg(true ORDER BY k.conname, k.oid), '{}')
    INTO v_filha, v_mae, v_anular, v_com_valor, v_ativa
    FROM (
      SELECT con.oid, con.conname, con.conrelid, con.confrelid,
             (SELECT CASE WHEN count(*) > 0 AND bool_and(NOT at.attnotnull)
                          THEN string_agg(format('%I = NULL', at.attname), ', ' ORDER BY at.attnum) END
                FROM unnest(con.conkey) AS kk(n)
                JOIN pg_attribute at ON at.attrelid = con.conrelid AND at.attnum = kk.n
               WHERE at.attname <> 'tenant_id') AS anular,
             (SELECT string_agg(format('%I IS NOT NULL', at.attname), ' OR ' ORDER BY at.attnum)
                FROM unnest(con.conkey) AS kk(n)
                JOIN pg_attribute at ON at.attrelid = con.conrelid AND at.attnum = kk.n
               WHERE at.attname <> 'tenant_id') AS com_valor
        FROM pg_constraint con
       WHERE con.contype = 'f'
         AND con.conparentid = 0
         AND con.conrelid <> con.confrelid
         AND con.conrelid = ANY (v_tabelas)
         AND con.confrelid = ANY (v_tabelas)
    ) k;

  -- 2. Remove linhas em ordem topológica filho -> pai; só desliga triggers de usuário se a tabela tiver linhas do tenant E trigger de DELETE ativo (evita ACCESS EXCLUSIVE LOCK nas tabelas que só têm tocar_updated_at BEFORE UPDATE).
  v_restantes := v_tabelas;
  WHILE cardinality(v_restantes) > 0 LOOP
    SELECT array_agg(t.rel ORDER BY ns.nspname, c.relname) INTO v_prontas
      FROM unnest(v_restantes) AS t(rel)
      JOIN pg_class c ON c.oid = t.rel
      JOIN pg_namespace ns ON ns.oid = c.relnamespace
     WHERE NOT EXISTS (
       SELECT 1 FROM generate_subscripts(v_mae, 1) AS i
        WHERE v_ativa[i] AND v_mae[i] = t.rel AND v_filha[i] = ANY (v_restantes));

    IF v_prontas IS NOT NULL THEN
      FOREACH v_rel IN ARRAY v_prontas LOOP
        SELECT ns.nspname || '.' || c.relname INTO v_nome_tab
          FROM pg_class c JOIN pg_namespace ns ON ns.oid = c.relnamespace WHERE c.oid = v_rel;
        EXECUTE format('SELECT EXISTS (SELECT 1 FROM %s WHERE tenant_id = $1)', v_rel::regclass)
          INTO v_tem_linhas USING v_t.id;
        IF v_tem_linhas THEN
          SELECT EXISTS (
            SELECT 1 FROM pg_trigger tg
             WHERE tg.tgrelid = v_rel
               AND NOT tg.tgisinternal
               AND tg.tgenabled <> 'D'
               AND (tg.tgtype & 8) <> 0
          ) INTO v_tem_trigger;
          IF v_tem_trigger THEN
            EXECUTE format('ALTER TABLE %s DISABLE TRIGGER USER', v_rel::regclass);
          END IF;
          EXECUTE format('DELETE FROM %s WHERE tenant_id = $1', v_rel::regclass) USING v_t.id;
          GET DIAGNOSTICS v_n = ROW_COUNT;
          IF v_tem_trigger THEN
            EXECUTE format('ALTER TABLE %s ENABLE TRIGGER USER', v_rel::regclass);
          END IF;
          IF v_n > 0 THEN
            v_apagados := v_apagados || jsonb_build_array(jsonb_build_object('tabela', v_nome_tab, 'quantidade', v_n));
          END IF;
        END IF;
      END LOOP;
      v_restantes := ARRAY(SELECT t.rel FROM unnest(v_restantes) AS t(rel) WHERE t.rel <> ALL (v_prontas));
      CONTINUE;
    END IF;

    -- Quebra eventual ciclo de FK anulando a primeira FK anulável disponível entre tabelas restantes.
    SELECT i INTO v_i
      FROM generate_subscripts(v_filha, 1) AS i
     WHERE v_ativa[i]
       AND v_filha[i] = ANY (v_restantes)
       AND v_mae[i] = ANY (v_restantes)
       AND v_anular[i] IS NOT NULL
     ORDER BY i LIMIT 1;

    IF v_i IS NULL THEN
      RAISE EXCEPTION 'empresa_excluir: ciclo de chaves estrangeiras sem coluna anulável'
        USING ERRCODE = '55000';
    END IF;

    SELECT EXISTS (
      SELECT 1 FROM pg_trigger tg
       WHERE tg.tgrelid = v_filha[v_i]
         AND NOT tg.tgisinternal
         AND tg.tgenabled <> 'D'
         AND (tg.tgtype & 16) <> 0
    ) INTO v_tem_trigger;
    IF v_tem_trigger THEN
      EXECUTE format('ALTER TABLE %s DISABLE TRIGGER USER', v_filha[v_i]::regclass);
    END IF;
    EXECUTE format('UPDATE %s SET %s WHERE tenant_id = $1 AND (%s)', v_filha[v_i]::regclass, v_anular[v_i], v_com_valor[v_i])
      USING v_t.id;
    IF v_tem_trigger THEN
      EXECUTE format('ALTER TABLE %s ENABLE TRIGGER USER', v_filha[v_i]::regclass);
    END IF;
    v_ativa[v_i] := false;
  END LOOP;

  -- 3. Remove a empresa na tabela plataforma.tenant.
  DELETE FROM plataforma.tenant WHERE id = v_t.id;
  v_apagados := v_apagados || jsonb_build_array(jsonb_build_object('tabela', 'plataforma.tenant', 'quantidade', 1));

  -- 4. Auditoria sem PII gravada no tenant de referência.
  PERFORM plataforma.auditar_superadmin(
    plataforma.tenant_referencia(),
    v_sa,
    'plataforma.empresa.excluir',
    'empresa',
    v_t.id,
    jsonb_build_object('codigo', v_codigo),
    jsonb_build_object('apagados', v_apagados),
    p_request_id
  );

  RETURN jsonb_build_object(
    'empresa_id', v_t.id,
    'codigo', v_codigo,
    'excluida', true,
    'apagados', v_apagados
  );
END $$;

COMMENT ON FUNCTION plataforma.empresa_excluir(uuid, text, text) IS
  'Portal /config (0160): exclui permanentemente uma empresa de teste/homologação e todos os seus dados em ordem topológica filho -> pai. Trava fiscal rígida (Regra 7): recusa com 22023 HINT=EMPRESA_COM_PRODUCAO_FISCAL qualquer empresa com nota, série, inutilização, título ou ambiente fiscal em produção; recusa empresa do sistema (EMPRESA_SISTEMA) e código incorreto (CODIGO_CONFIRMACAO_INVALIDO). Audita sem PII no tenant de referência. Só macuxierp_config.';

-- ============================================================================================================
-- Privilégios exclusivos para macuxierp_config
-- ============================================================================================================
REVOKE ALL ON FUNCTION plataforma.empresa_excluir_previa(uuid),
  plataforma.empresa_excluir(uuid, text, text)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION plataforma.empresa_excluir_previa(uuid),
  plataforma.empresa_excluir(uuid, text, text)
  TO macuxierp_config;
