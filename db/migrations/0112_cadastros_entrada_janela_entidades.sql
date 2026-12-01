-- 0112 — Janela Entidades da integração "Sistema do cliente → ERP" (/entrada/v1) e índices da releitura a cada 15 s
-- (T-0166 fase 1; simulação T66 aprovada). Aditiva e reexecutável: CREATE OR REPLACE, CREATE INDEX IF NOT EXISTS,
-- COMMENT ON e REVOKE/GRANT. Não muda linha, tabela, RLS nem grant de tabela. Motivo em docs/banco/README.md (0112).
--
-- Contrato com a API (no molde do portal_cadastros, portal_log e portal_lote_erros da 0103; SECURITY DEFINER,
-- search_path fixo, EXECUTE só do macuxierp_config; só leitura, sem trava nem auditoria):
--   cadastros.portal_entrada_entidades(p_tenant uuid, p_conector_id text) RETURNS jsonb
--     {lido_em, conector_id, credencial_ativa, entidades [por entidade da entrada, na ordem de carga: {entidade,
--      ultima_carga_em, lotes, registros, aceitos, com_erro, recebendo, ultimo_lote {id, estado, erro_codigo, em} | null}]}
--     Carga = lotes do conector e da entidade até 10 min (JANELA_CARGA_MINUTOS) antes do mais recente (created_at);
--     registros = soma de recebidos; com_erro = soma de com_erro; aceitos = soma de (recebidos - com_erro) só dos lotes
--     concluido e concluido_com_erros (o falhou não aceita nada; o recebido e o processando ainda não). recebendo = há
--     lote do conector e da entidade em recebido ou processando. A situação fica com quem chama (domain).
--   cadastros.portal_entrada_log(p_tenant uuid, p_conector_id text, p_entidade text) RETURNS jsonb
--     {envios [os 20 lotes mais novos: {id, em, estado, registros, aceitos (nulo fora dos concluídos), com_erro,
--      erro_codigo, concluido_em}]}
--   cadastros.portal_entrada_lote_erros(p_tenant uuid, p_lote uuid) RETURNS jsonb
--     {lote {id, entidade, em, estado, registros, com_erro, erro_codigo}, total_erros, erros [até 200, por indice:
--      {registro, codigo, campo}]}; registro = external_id mascarado como no portal_lote_erros da 0103 (RD-2800).
--   Conector sem credencial nenhuma na empresa (de outra empresa ou inexistente) = P0002 "credencial não encontrada";
--   lote de outra empresa, excluído ou inexistente = P0002 "lote não encontrado"; entidade fora da lista = 23514.
--   MXS01, MXS13 (exigir_superadmin), P0002 empresa (empresa_alvo_leitura).
-- Índices (releitura a cada 15 s enquanto houver "Enviando"): integracao_fdv.lote_envio (tenant_id, entidade,
-- created_at) e cadastros.entrada_lote (tenant_id, conector_id, entidade, created_at).

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Índices
-- ---------------------------------------------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS lote_envio_entidade_criado_idx ON integracao_fdv.lote_envio (tenant_id, entidade, created_at);
CREATE INDEX IF NOT EXISTS entrada_lote_entidade_criado_idx ON cadastros.entrada_lote
  (tenant_id, conector_id, entidade, created_at);

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Internas
-- ---------------------------------------------------------------------------------------------------------------
-- As entidades da entrada na ordem de carga (espelho do domínio cadastros.entrada_entidade e da lista oficial do FDV,
-- portal_entidades_f2 da 0110).
CREATE OR REPLACE FUNCTION cadastros.portal_entrada_entidades_lista() RETURNS text[]
  LANGUAGE sql IMMUTABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$ SELECT ARRAY['filial', 'vendedor', 'catalogo_no', 'forma_pagamento', 'prazo_pagamento', 'produto',
                     'produto_unidade', 'preco', 'estoque', 'cliente', 'cliente_endereco']::text[] $$;
COMMENT ON FUNCTION cadastros.portal_entrada_entidades_lista() IS
  'Interna (0112): as 11 entidades da entrada na ordem de carga (espelho do domínio cadastros.entrada_entidade; o teste da 0112 confere que são os mesmos valores). T-0166.';

-- O conector precisa ter credencial (ativa, trocada ou revogada) na empresa; senão P0002, sem dizer se existe em outra.
CREATE OR REPLACE FUNCTION cadastros.portal_entrada_conector(p_tenant uuid, p_conector_id text) RETURNS boolean
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM cadastros.entrada_credencial c
                  WHERE c.tenant_id = p_tenant AND c.conector_id = p_conector_id AND c.deleted_at IS NULL) THEN
    RAISE EXCEPTION 'credencial não encontrada' USING ERRCODE = 'no_data_found';
  END IF;
  RETURN EXISTS (SELECT 1 FROM cadastros.entrada_credencial c
                  WHERE c.tenant_id = p_tenant AND c.conector_id = p_conector_id AND c.substituida_em IS NULL
                    AND c.revogada_em IS NULL AND c.deleted_at IS NULL);
END $$;
COMMENT ON FUNCTION cadastros.portal_entrada_conector(uuid, text) IS
  'Interna (0112): o conector_id tem credencial não excluída na empresa (senão P0002 "credencial não encontrada"); devolve se há uma ativa. T-0166.';

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Portal
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION cadastros.portal_entrada_entidades(p_tenant uuid, p_conector_id text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  v_t uuid := (plataforma.empresa_alvo_leitura(p_tenant)).id;
  v_ativa boolean := cadastros.portal_entrada_conector(v_t, p_conector_id);
  -- JANELA_CARGA_MINUTOS (SDK, RN-INF-14): a carga = lotes até 10 min antes do lote mais recente da entidade.
  v_janela interval := interval '10 minutes';
BEGIN
  RETURN jsonb_build_object(
    'lido_em', plataforma.instante_iso(now()),
    'conector_id', p_conector_id,
    'credencial_ativa', v_ativa,
    'entidades', (
      SELECT jsonb_agg(jsonb_build_object(
          'entidade', f.e,
          'ultima_carga_em', plataforma.instante_iso(c.ultimo),
          'lotes', coalesce(c.lotes, 0),
          'registros', coalesce(c.registros, 0),
          'aceitos', coalesce(c.aceitos, 0),
          'com_erro', coalesce(c.com_erro, 0),
          'recebendo', EXISTS (
            SELECT 1 FROM cadastros.entrada_lote r
             WHERE r.tenant_id = v_t AND r.conector_id = p_conector_id AND r.entidade::text = f.e
               AND r.estado IN ('recebido', 'processando') AND r.deleted_at IS NULL),
          'ultimo_lote', CASE WHEN u.id IS NOT NULL THEN jsonb_build_object('id', u.id, 'estado', u.estado,
            'erro_codigo', u.erro_codigo, 'em', plataforma.instante_iso(coalesce(u.concluido_em, u.created_at))) END)
        ORDER BY f.o)
      FROM unnest(cadastros.portal_entrada_entidades_lista()) WITH ORDINALITY AS f(e, o)
      LEFT JOIN LATERAL (
        SELECT max(x.ultimo) AS ultimo, count(*)::integer AS lotes, sum(x.recebidos)::integer AS registros,
               sum(x.com_erro)::integer AS com_erro,
               sum(CASE WHEN x.estado IN ('concluido', 'concluido_com_erros') THEN x.recebidos - x.com_erro ELSE 0 END)
                 ::integer AS aceitos
          FROM (SELECT max(l.created_at) OVER () AS ultimo, l.created_at, l.recebidos, l.com_erro, l.estado
                  FROM cadastros.entrada_lote l
                 WHERE l.tenant_id = v_t AND l.conector_id = p_conector_id AND l.entidade::text = f.e
                   AND l.deleted_at IS NULL) x
         WHERE x.created_at >= x.ultimo - v_janela
        HAVING count(*) > 0) c ON true
      LEFT JOIN LATERAL (
        SELECT l.id, l.estado, l.erro_codigo, l.concluido_em, l.created_at FROM cadastros.entrada_lote l
         WHERE l.tenant_id = v_t AND l.conector_id = p_conector_id AND l.entidade::text = f.e AND l.deleted_at IS NULL
         ORDER BY l.created_at DESC, l.id DESC LIMIT 1) u ON true));
END $$;
COMMENT ON FUNCTION cadastros.portal_entrada_entidades(uuid, text) IS
  'Portal /config (0112): a janela Entidades da integração da /entrada (um conector_id) da empresa visível: {lido_em, conector_id, credencial_ativa, entidades [as 11 da entrada na ordem de carga: {entidade, ultima_carga_em (ISO UTC ou nulo), lotes, registros, aceitos, com_erro, recebendo, ultimo_lote {id, estado, erro_codigo, em} | null}]}. Carga = lotes do conector e da entidade até 10 min (JANELA_CARGA_MINUTOS) antes do mais recente; registros = soma de recebidos; com_erro = soma de com_erro; aceitos = soma de recebidos - com_erro só dos concluídos. recebendo = lote em recebido ou processando. A situação fica com quem chama. Conector sem credencial na empresa = P0002. Nunca o corpo, external_id nem dado pessoal; sem trava nem auditoria. MXS01, MXS13, P0002. Só macuxierp_config. T-0166.';

CREATE OR REPLACE FUNCTION cadastros.portal_entrada_log(p_tenant uuid, p_conector_id text, p_entidade text)
  RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  v_t uuid := (plataforma.empresa_alvo_leitura(p_tenant)).id;
BEGIN
  IF p_entidade IS NULL OR NOT (p_entidade = ANY (cadastros.portal_entrada_entidades_lista())) THEN
    RAISE EXCEPTION 'entidade fora da entrada' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM cadastros.portal_entrada_conector(v_t, p_conector_id);
  RETURN jsonb_build_object(
    'envios', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'em', plataforma.instante_iso(x.created_at),
               'estado', x.estado, 'registros', x.recebidos,
               'aceitos', CASE WHEN x.estado IN ('concluido', 'concluido_com_erros') THEN x.recebidos - x.com_erro END,
               'com_erro', x.com_erro, 'erro_codigo', x.erro_codigo,
               'concluido_em', plataforma.instante_iso(x.concluido_em))
               ORDER BY x.created_at DESC, x.id DESC), '[]'::jsonb)
        FROM (SELECT l.id, l.created_at, l.estado, l.recebidos, l.com_erro, l.erro_codigo, l.concluido_em
                FROM cadastros.entrada_lote l
               WHERE l.tenant_id = v_t AND l.conector_id = p_conector_id AND l.entidade::text = p_entidade
                 AND l.deleted_at IS NULL
               ORDER BY l.created_at DESC, l.id DESC LIMIT 20) x));
END $$;
COMMENT ON FUNCTION cadastros.portal_entrada_log(uuid, text, text) IS
  'Portal /config (0112): o Visualizar log de uma entidade da integração da /entrada (um conector_id) da empresa visível: {envios [os 20 lotes mais novos: {id, em (recebido, ISO UTC), estado, registros (recebidos), aceitos (recebidos - com_erro nos concluídos; senão nulo), com_erro, erro_codigo, concluido_em}]}. O detalhe de um lote é o portal_entrada_lote_erros. Entidade fora da entrada = 23514; conector sem credencial na empresa = P0002. Nunca o corpo, external_id nem dado pessoal; sem trava nem auditoria. MXS01, MXS13, P0002. Só macuxierp_config. T-0166.';

CREATE OR REPLACE FUNCTION cadastros.portal_entrada_lote_erros(p_tenant uuid, p_lote uuid) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  v_t uuid := (plataforma.empresa_alvo_leitura(p_tenant)).id;
  v_l cadastros.entrada_lote;
  v_limite integer := 200; -- LIMITE_ERROS_LOG_FDV do SDK (o mesmo teto do "Ver erros" do FDV)
BEGIN
  SELECT * INTO v_l FROM cadastros.entrada_lote l WHERE l.id = p_lote AND l.tenant_id = v_t AND l.deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'lote não encontrado' USING ERRCODE = 'no_data_found';
  END IF;
  RETURN jsonb_build_object(
    'lote', jsonb_build_object('id', v_l.id, 'entidade', v_l.entidade::text,
      'em', plataforma.instante_iso(v_l.created_at), 'estado', v_l.estado, 'registros', v_l.recebidos,
      'com_erro', v_l.com_erro, 'erro_codigo', v_l.erro_codigo),
    'total_erros', jsonb_array_length(v_l.erros),
    'erros', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('registro', x.registro, 'codigo', x.codigo, 'campo', x.campo)
               ORDER BY x.indice, x.o), '[]'::jsonb)
        FROM (SELECT CASE WHEN jsonb_typeof(e.v -> 'indice') = 'number' THEN (e.v ->> 'indice')::numeric END AS indice,
                     e.o, e.v ->> 'codigo' AS codigo, e.v ->> 'campo' AS campo,
                     -- a regra de máscara do portal_lote_erros da 0103 (RD-2800): 9 ou mais dígitos = *** + 4 últimos
                     CASE WHEN length(regexp_replace(e.v ->> 'external_id', '[^0-9]', '', 'g')) >= 9
                          THEN '***' || right(regexp_replace(e.v ->> 'external_id', '[^0-9]', '', 'g'), 4)
                          ELSE e.v ->> 'external_id' END AS registro
                FROM jsonb_array_elements(v_l.erros) WITH ORDINALITY AS e(v, o)
               ORDER BY 1 NULLS LAST, e.o
               LIMIT v_limite) x));
END $$;
COMMENT ON FUNCTION cadastros.portal_entrada_lote_erros(uuid, uuid) IS
  'Portal /config (0112): o "Ver erros" de um lote da /entrada da empresa visível (de outra empresa, excluído ou inexistente = P0002, sem dizer se existe): {lote {id, entidade, em ISO UTC, estado, registros (recebidos), com_erro, erro_codigo}, total_erros, erros [até 200 por indice: {registro, codigo, campo}]}, do jsonb entrada_lote.erros (que nunca guarda o dado). O registro é o external_id mascarado na função pela regra do portal_lote_erros da 0103 (9 ou mais dígitos no total = *** + 4 últimos; até 8 sai como está); nunca nome, valor de campo nem o corpo. Sem trava nem auditoria. MXS01, MXS13, P0002. Só macuxierp_config. T-0166.';

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Privilégios: nada para PUBLIC; o portal só para o macuxierp_config; as internas para ninguém.
-- ---------------------------------------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION cadastros.portal_entrada_entidades_lista(), cadastros.portal_entrada_conector(uuid, text),
  cadastros.portal_entrada_entidades(uuid, text), cadastros.portal_entrada_log(uuid, text, text),
  cadastros.portal_entrada_lote_erros(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cadastros.portal_entrada_entidades(uuid, text), cadastros.portal_entrada_log(uuid, text, text),
  cadastros.portal_entrada_lote_erros(uuid, uuid) TO macuxierp_config;
