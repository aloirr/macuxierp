-- 0109 — "Com erro" e "Envio parado" da integração com o Macuxi FDV (T-0166 fase 1, decisão EP1 do Alexandre;
-- RN-INF-14, RN-INF-13). Aditiva e reexecutável: só CREATE OR REPLACE, REVOKE e COMMENT. Não muda linha, tabela,
-- política de RLS nem grant de tabela; as chaves dos jsonb só crescem. Motivo em docs/banco/README.md (0109).
--
-- O defeito (engenheiro-software, 01/12/2026): o selo "Com erro" saía de uma conta (pausa, último lote recusado/falhou e
-- erros abertos de qualquer lote, no portal_estado da 0073) e a coluna Com erro de outra (hub.com_erro da última carga,
-- no portal_cadastros da 0103). Selo "Com erro" com a coluna 0.
--
-- O que muda:
-- - portal_cadastros(uuid): com_erro passa a ser o número de erros por linha ABERTOS do cadastro = o total_erros do
--   portal_log (o que o "Visualizar log" e o "Ver erros" mostram): lote_erro não excluído, resolvido_em nulo, com
--   registro_external_id, contado por (registro, codigo, campo) distintos, de qualquer lote. As outras chaves (lotes,
--   registros, aceitos da última carga, enviando, ultima_carga_em) não mudam. "Com erro" se e só se com_erro > 0.
-- - portal_estado(uuid) (o jsonb do portal_ler e das escritas): cada cadastro ganha envio_parado_motivo, o campo próprio
--   do selo "Envio parado": o pausada_motivo do cursor quando há pausa; senão 'lote_recusado' ou 'lote_falhou' quando o
--   lote mais recente do cadastro terminou assim; senão nulo. Os valores são os do MotivoFalhaEnvioFdv do SDK (sem
--   'erros_por_linha', que agora é só a coluna). As chaves antigas (pausada_motivo, ultimo_lote, erros_abertos...) ficam.
-- A precedência (Desligado > Com erro > Envio parado > Enviando… > Em dia) fica no domain (situacaoDoCadastro).

SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION integracao_fdv.portal_cadastros(p_tenant uuid) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  v_t uuid := integracao_fdv.portal_empresa(p_tenant, false);
  v_estados text[] := ARRAY['enviando', 'aceito', 'concluido', 'concluido_com_erros'];
  -- JANELA_CARGA_MINUTOS (SDK, RN-INF-14): a carga = lotes até 10 min antes do lote mais recente do cadastro.
  v_janela interval := interval '10 minutes';
BEGIN
  RETURN jsonb_build_object(
    'lido_em', plataforma.instante_iso(now()),
    'cadastros', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
          'entidade', f.e,
          'ultima_carga_em', plataforma.instante_iso(c.ultimo),
          'lotes', coalesce(c.lotes, 0),
          'registros', coalesce(c.registros, 0),
          'aceitos', coalesce(least(greatest(0, c.aceitos), c.registros), 0),
          -- 0109: os erros por linha abertos (= total_erros do portal_log), de qualquer lote
          'com_erro', (
            SELECT count(*)::integer FROM (SELECT DISTINCT e.registro_external_id, e.codigo, e.campo
                                              FROM integracao_fdv.lote_erro e
                                             WHERE e.tenant_id = v_t AND e.entidade::text = f.e AND e.resolvido_em IS NULL
                                               AND e.deleted_at IS NULL AND e.registro_external_id IS NOT NULL) y),
          'enviando', EXISTS (
            SELECT 1 FROM integracao_fdv.lote_envio v
             WHERE v.tenant_id = v_t AND v.entidade::text = f.e AND v.estado = 'enviando' AND v.deleted_at IS NULL))
        ORDER BY f.o), '[]'::jsonb)
      FROM unnest(integracao_fdv.portal_entidades_f2()) WITH ORDINALITY AS f(e, o)
      LEFT JOIN LATERAL (
        SELECT max(x.ultimo) AS ultimo, count(*)::integer AS lotes,
               sum(greatest(0, x.registros)) AS registros, sum(x.aceitos) AS aceitos
          FROM (
            SELECT max(coalesce(l.enviado_em, l.created_at)) OVER () AS ultimo,
                   coalesce(l.enviado_em, l.created_at) AS em,
                   CASE WHEN jsonb_typeof(l.contagens -> 'registros') = 'number'
                        THEN (l.contagens ->> 'registros')::numeric ELSE 0 END AS registros,
                   CASE WHEN jsonb_typeof(l.contagens -> 'hub' -> 'recebidas') = 'number'
                        THEN greatest(0, (l.contagens -> 'hub' ->> 'recebidas')::numeric
                          - CASE WHEN jsonb_typeof(l.contagens -> 'hub' -> 'com_erro') = 'number'
                              THEN (l.contagens -> 'hub' ->> 'com_erro')::numeric ELSE 0 END)
                        ELSE 0 END AS aceitos
              FROM integracao_fdv.lote_envio l
             WHERE l.tenant_id = v_t AND l.entidade::text = f.e AND l.deleted_at IS NULL AND NOT l.repetido
               AND l.estado = ANY (v_estados)) x
         WHERE x.em >= x.ultimo - v_janela
        HAVING count(*) > 0) c ON true));
END $$;

COMMENT ON FUNCTION integracao_fdv.portal_cadastros(uuid) IS
  'Portal /config (0103; com_erro na 0109): a tabela por cadastro da integração com o Macuxi FDV da empresa visível (RN-INF-14): {lido_em, cadastros [por cadastro da F2: {entidade, ultima_carga_em (ISO UTC ou nulo), lotes, registros, aceitos, com_erro, enviando}]}. Carga = lotes do cadastro até 10 min (JANELA_CARGA_MINUTOS) antes do mais recente, só nos estados mandados ao Hub e sem o repetido; aceitos pela regra da 0088 (RN-INF-13), nunca acima dos registros. com_erro = erros por linha abertos do cadastro, de qualquer lote, por (registro, codigo, campo) distintos: o mesmo total_erros do portal_log ("Com erro" se e só se > 0, EP1). A situação fica com quem chama. Sem a chave, external_id nem dado pessoal; sem trava nem auditoria. Só macuxierp_config. ADR 0013. T-0145a, T-0166.';

CREATE OR REPLACE FUNCTION integracao_fdv.portal_estado(p_tenant uuid) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_c integracao_fdv.credencial := integracao_fdv.portal_credencial_ativa(p_tenant, false, false);
BEGIN
  RETURN jsonb_build_object(
    'empresa_id', p_tenant,
    'modulo_licenciado', integracao_fdv.portal_modulo_licenciado(p_tenant),
    'credencial', integracao_fdv.portal_resumo(v_c),
    'entidades_habilitadas', coalesce(to_jsonb(v_c.entidades_habilitadas::text[]), '[]'::jsonb),
    'limite_registros_lote', v_c.limite_registros_lote,
    -- nunca politica_versao (ADR 0013)
    'sinal', (
      SELECT jsonb_build_object('ultimo_envio_em', plataforma.instante_iso(s.ultimo_envio_em),
        'ultimo_aceito_em', plataforma.instante_iso(s.ultimo_aceito_em), 'ultimo_http', s.ultimo_http,
        'parado_por_versao', s.parado_por_versao)
      FROM integracao_fdv.sinal s WHERE s.tenant_id = p_tenant AND s.deleted_at IS NULL),
    -- os cadastros da F2 na ordem de carga; só o estado (nunca o lote, a linha nem o external_id)
    'cadastros', (
      SELECT jsonb_agg(jsonb_build_object(
          'entidade', f.e,
          'habilitada', coalesce(f.e::integracao_fdv.entidade_hub = ANY (v_c.entidades_habilitadas), false),
          'ligada', v_c.id IS NOT NULL AND coalesce(f.e::integracao_fdv.entidade_hub = ANY (v_c.entidades_habilitadas), false),
          'pausada_motivo', k.pausada_motivo,
          'pausada_em', plataforma.instante_iso(k.pausada_em),
          'lote_em_voo', integracao_fdv.portal_lote_em_voo(p_tenant, f.e::integracao_fdv.entidade_hub),
          'ultimo_envio_em', (
            SELECT plataforma.instante_iso(max(l.enviado_em)) FROM integracao_fdv.lote_envio l
             WHERE l.tenant_id = p_tenant AND l.entidade = f.e::integracao_fdv.entidade_hub AND l.deleted_at IS NULL),
          'ultimo_lote', CASE WHEN u.estado IS NOT NULL THEN
            jsonb_build_object('estado', u.estado, 'erro_codigo', u.ultimo_erro_codigo, 'em', plataforma.instante_iso(u.em))
          END,
          -- 0109 (EP1): o motivo do selo "Envio parado": a pausa; senão o último lote recusado ou falhou; senão nulo
          'envio_parado_motivo', coalesce(k.pausada_motivo,
            CASE u.estado WHEN 'recusado' THEN 'lote_recusado' WHEN 'falhou' THEN 'lote_falhou' END),
          'erros_abertos', (
            SELECT count(*)::integer FROM integracao_fdv.lote_erro x
             WHERE x.tenant_id = p_tenant AND x.entidade = f.e::integracao_fdv.entidade_hub
               AND x.resolvido_em IS NULL AND x.deleted_at IS NULL))
        ORDER BY f.o)
      FROM unnest(integracao_fdv.portal_entidades_f2()) WITH ORDINALITY AS f(e, o)
      LEFT JOIN integracao_fdv.cursor_entidade k
        ON k.tenant_id = p_tenant AND k.entidade = f.e::integracao_fdv.entidade_hub AND k.deleted_at IS NULL
      LEFT JOIN LATERAL (
        SELECT l.estado, l.ultimo_erro_codigo, coalesce(l.concluido_em, l.enviado_em, l.created_at) AS em
          FROM integracao_fdv.lote_envio l
         WHERE l.tenant_id = p_tenant AND l.entidade = f.e::integracao_fdv.entidade_hub AND l.deleted_at IS NULL
         ORDER BY l.created_at DESC, l.id DESC LIMIT 1) u ON true));
END $$;
REVOKE ALL ON FUNCTION integracao_fdv.portal_estado(uuid) FROM PUBLIC;
COMMENT ON FUNCTION integracao_fdv.portal_estado(uuid) IS
  'Interna (0038, 0073; envio_parado_motivo na 0109): o jsonb do portal (empresa_id, modulo_licenciado, credencial sem a chave, entidades_habilitadas, limite_registros_lote, sinal sem politica_versao e os cadastros da F2 com habilitada, ligada, pausada_motivo, pausada_em, lote_em_voo, ultimo_envio_em, ultimo_lote {estado, erro_codigo, em}, envio_parado_motivo (pausada_motivo; senão lote_recusado | lote_falhou pelo último lote; senão nulo: o selo "Envio parado", EP1, RN-INF-14) e erros_abertos). T-0056, T-0166.';
