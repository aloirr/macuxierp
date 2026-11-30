-- 0097 — Tela da integração com o Macuxi FDV por cadastro no /config (T-0145a, RN-INF-13 e RN-INF-14).
-- Aditiva e reexecutável: só CREATE OR REPLACE, REVOKE, GRANT e COMMENT. Não muda linha, tabela, política de RLS nem
-- grant de tabela. Motivo em docs/banco/README.md (0097).
--
-- O que entra (schema integracao_fdv, SECURITY DEFINER, search_path fixo, EXECUTE só do macuxierp_config, no molde das
-- portal_* da 0055 e da 0088; ADR 0012 e ADR 0013 com a emenda da T-0145a):
-- - portal_cadastros(uuid): uma linha por cadastro da F2 (portal_entidades_f2(), na mesma ordem) com a ÚLTIMA CARGA = os
--   lotes do cadastro com em (coalesce(enviado_em, created_at)) até 10 minutos antes do lote mais recente (a constante
--   JANELA_CARGA_MINUTOS do SDK, espelhada aqui em v_janela). Só os lotes nos estados mandados ao Hub (enviando, aceito,
--   concluido, concluido_com_erros), sem o repetido e sem o excluído, como a 0088: registros = soma de max(0, registros);
--   aceitos = min(max(0, soma de max(0, hub.recebidas - hub.com_erro)), registros) (RN-INF-13); com_erro = soma de
--   max(0, hub.com_erro). Só número jsonb entra na soma. enviando = há lote do cadastro no estado enviando (não excluído).
--   Cadastro sem carga: ultima_carga_em nulo e zeros. A situação (Em dia, Com falha, Enviando…, Desligado) fica com quem
--   chama (situacaoDoCadastro do domain), porque depende da ligação e da pausa. Só leitura, sem trava nem auditoria;
-- - portal_log(uuid, text): igual à 0055, e cada envio ganha id (do lote) e aceitos (nulo sem hub.recebidas numérico,
--   senão max(0, recebidas - com_erro), a regra da 0088). Continua sem registro_external_id;
-- - portal_lote_erros(uuid, uuid): o detalhe de UM lote da empresa ("Ver erros" do Visualizar log): {lote {id, entidade,
--   em, registros, com_erro} (registros e com_erro como no portal_log), total_erros, erros [até 200, por indice e origem:
--   {registro, codigo, campo}]}, só lote_erro não excluído (resolvido ou não). Lote de outra empresa, excluído ou
--   inexistente = P0002 (não diz se existe). O registro é o registro_external_id MASCARADO aqui mesmo: conta-se os dígitos
--   do valor inteiro (fora . - / espaço e qualquer prefixo ou sufixo); com 9 ou mais dígitos (CPF, CNPJ, mesmo sem o
--   zero à esquerda, ou com "CPF " na frente) vira '***' || os 4 últimos dígitos, nunca o texto original; com até 8
--   dígitos (código interno curto, ex.: P-0001) sai como está (RD-2800). Emenda à ADR 0013 (T-0145a): o código do
--   registro só neste detalhe; nunca nome, valor de campo, payload nem fonte_refs. Só leitura, sem trava nem auditoria.
-- Barreiras da 0055: sem sessão de superadmin MXS01 (exigir_superadmin); empresa inexistente P0002 (portal_empresa, que
-- vale para qualquer empresa visível na leitura).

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
          'com_erro', coalesce(c.com_erro, 0),
          'enviando', EXISTS (
            SELECT 1 FROM integracao_fdv.lote_envio v
             WHERE v.tenant_id = v_t AND v.entidade::text = f.e AND v.estado = 'enviando' AND v.deleted_at IS NULL))
        ORDER BY f.o), '[]'::jsonb)
      FROM unnest(integracao_fdv.portal_entidades_f2()) WITH ORDINALITY AS f(e, o)
      LEFT JOIN LATERAL (
        SELECT max(x.ultimo) AS ultimo, count(*)::integer AS lotes,
               sum(greatest(0, x.registros)) AS registros, sum(x.aceitos) AS aceitos, sum(greatest(0, x.com_erro)) AS com_erro
          FROM (
            SELECT max(coalesce(l.enviado_em, l.created_at)) OVER () AS ultimo,
                   coalesce(l.enviado_em, l.created_at) AS em,
                   CASE WHEN jsonb_typeof(l.contagens -> 'registros') = 'number'
                        THEN (l.contagens ->> 'registros')::numeric ELSE 0 END AS registros,
                   CASE WHEN jsonb_typeof(l.contagens -> 'hub' -> 'recebidas') = 'number'
                        THEN greatest(0, (l.contagens -> 'hub' ->> 'recebidas')::numeric
                          - CASE WHEN jsonb_typeof(l.contagens -> 'hub' -> 'com_erro') = 'number'
                              THEN (l.contagens -> 'hub' ->> 'com_erro')::numeric ELSE 0 END)
                        ELSE 0 END AS aceitos,
                   CASE WHEN jsonb_typeof(l.contagens -> 'hub' -> 'com_erro') = 'number'
                        THEN (l.contagens -> 'hub' ->> 'com_erro')::numeric ELSE 0 END AS com_erro
              FROM integracao_fdv.lote_envio l
             WHERE l.tenant_id = v_t AND l.entidade::text = f.e AND l.deleted_at IS NULL AND NOT l.repetido
               AND l.estado = ANY (v_estados)) x
         WHERE x.em >= x.ultimo - v_janela
        HAVING count(*) > 0) c ON true));
END $$;

COMMENT ON FUNCTION integracao_fdv.portal_cadastros(uuid) IS
  'Portal /config (0097): a tabela por cadastro da integração com o Macuxi FDV da empresa visível (RN-INF-14): {lido_em, cadastros [por cadastro da F2: {entidade, ultima_carga_em (ISO UTC ou nulo), lotes, registros, aceitos, com_erro, enviando}]}. Carga = lotes do cadastro até 10 min (JANELA_CARGA_MINUTOS) antes do mais recente, só nos estados mandados ao Hub e sem o repetido; aceitos pela regra da 0088 (RN-INF-13), nunca acima dos registros. A situação fica com quem chama. Sem a chave, external_id nem dado pessoal; sem trava nem auditoria. Só macuxierp_config. ADR 0013. T-0145a.';

CREATE OR REPLACE FUNCTION integracao_fdv.portal_log(p_tenant uuid, p_entidade text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  v_t uuid := integracao_fdv.portal_empresa(p_tenant, false);
  v_e integracao_fdv.entidade_hub;
BEGIN
  IF p_entidade IS NULL OR NOT (p_entidade = ANY (integracao_fdv.portal_entidades_f2())) THEN
    RAISE EXCEPTION 'cadastro fora da F2' USING ERRCODE = 'check_violation';
  END IF;
  v_e := p_entidade::integracao_fdv.entidade_hub;
  RETURN jsonb_build_object(
    'envios', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'em', plataforma.instante_iso(x.em), 'estado', x.estado,
               'registros', x.registros, 'aceitos', x.aceitos, 'com_erro', x.com_erro, 'origem', x.origem)
               ORDER BY x.created_at DESC, x.id DESC),
             '[]'::jsonb)
        FROM (SELECT l.id, l.created_at, coalesce(l.enviado_em, l.created_at) AS em, l.estado,
                     greatest(coalesce((l.contagens ->> 'registros')::integer, 0)
                              + coalesce((l.contagens ->> 'invalidas')::integer, 0), 0) AS registros,
                     CASE WHEN jsonb_typeof(l.contagens -> 'hub' -> 'recebidas') = 'number'
                          THEN greatest(0, (l.contagens -> 'hub' ->> 'recebidas')::numeric
                            - CASE WHEN jsonb_typeof(l.contagens -> 'hub' -> 'com_erro') = 'number'
                                THEN (l.contagens -> 'hub' ->> 'com_erro')::numeric ELSE 0 END) END AS aceitos,
                     (SELECT count(*)::integer FROM integracao_fdv.lote_erro e
                       WHERE e.tenant_id = l.tenant_id AND e.lote_envio_id = l.id AND e.deleted_at IS NULL) AS com_erro,
                     CASE WHEN l.contagens ->> 'origem' IN ('ciclo', 'reprocessar', 'zerar') THEN l.contagens ->> 'origem'
                          ELSE 'ciclo' END AS origem
                FROM integracao_fdv.lote_envio l
               WHERE l.tenant_id = v_t AND l.entidade = v_e AND l.deleted_at IS NULL
               ORDER BY l.created_at DESC, l.id DESC LIMIT 20) x),
    'erros', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('codigo', g.codigo, 'campo', g.campo, 'quantidade', g.quantidade)
               ORDER BY g.quantidade DESC, g.codigo, g.campo NULLS FIRST), '[]'::jsonb)
        FROM (SELECT a.codigo, a.campo, count(*)::integer AS quantidade
                FROM (SELECT DISTINCT e.registro_external_id, e.codigo::text AS codigo, e.campo
                        FROM integracao_fdv.lote_erro e
                       WHERE e.tenant_id = v_t AND e.entidade = v_e AND e.resolvido_em IS NULL AND e.deleted_at IS NULL
                         AND e.registro_external_id IS NOT NULL) a
               GROUP BY a.codigo, a.campo
               ORDER BY count(*) DESC, a.codigo, a.campo NULLS FIRST LIMIT 200) g),
    'total_erros', (
      SELECT count(*)::integer FROM (SELECT DISTINCT e.registro_external_id, e.codigo, e.campo
                                        FROM integracao_fdv.lote_erro e
                                       WHERE e.tenant_id = v_t AND e.entidade = v_e AND e.resolvido_em IS NULL
                                         AND e.deleted_at IS NULL AND e.registro_external_id IS NOT NULL) y),
    'pausada_motivo', (
      SELECT k.pausada_motivo FROM integracao_fdv.cursor_entidade k
       WHERE k.tenant_id = v_t AND k.entidade = v_e AND k.deleted_at IS NULL));
END $$;

COMMENT ON FUNCTION integracao_fdv.portal_log(uuid, text) IS
  'Portal /config (0055; id e aceitos na 0097): o Log de um cadastro da F2 (fora = check_violation) da empresa visível, como o lerInsumosLog de modules/integracao-fdv/api/operacao.ts mas só com códigos, campos e contagens: {envios (20 mais recentes: id do lote, em ISO UTC, estado, registros, aceitos (nulo sem hub.recebidas; senão max(0, recebidas - com_erro), RN-INF-13), com_erro, origem ciclo|reprocessar|zerar), erros [{codigo, campo, quantidade de registros}] agrupados (até 200), total_erros, pausada_motivo}. Nunca registro_external_id, nome, documento, payload nem fonte_refs (o código do registro só no portal_lote_erros, mascarado); sem trava nem auditoria. Só macuxierp_config. ADR 0013. T-0086, T-0145a.';

CREATE OR REPLACE FUNCTION integracao_fdv.portal_lote_erros(p_tenant uuid, p_lote uuid) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  v_t uuid := integracao_fdv.portal_empresa(p_tenant, false);
  v_l integracao_fdv.lote_envio;
  v_limite integer := 200; -- LIMITE_ERROS_LOG_FDV do SDK
BEGIN
  SELECT * INTO v_l FROM integracao_fdv.lote_envio l
   WHERE l.id = p_lote AND l.tenant_id = v_t AND l.deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'lote não encontrado' USING ERRCODE = 'no_data_found';
  END IF;
  RETURN jsonb_build_object(
    'lote', jsonb_build_object(
      'id', v_l.id,
      'entidade', v_l.entidade::text,
      'em', plataforma.instante_iso(coalesce(v_l.enviado_em, v_l.created_at)),
      'registros', greatest(CASE WHEN jsonb_typeof(v_l.contagens -> 'registros') = 'number'
                                 THEN (v_l.contagens ->> 'registros')::numeric ELSE 0 END
                            + CASE WHEN jsonb_typeof(v_l.contagens -> 'invalidas') = 'number'
                                 THEN (v_l.contagens ->> 'invalidas')::numeric ELSE 0 END, 0),
      'com_erro', (SELECT count(*)::integer FROM integracao_fdv.lote_erro e
                    WHERE e.tenant_id = v_t AND e.lote_envio_id = v_l.id AND e.deleted_at IS NULL)),
    'total_erros', (SELECT count(*)::integer FROM integracao_fdv.lote_erro e
                     WHERE e.tenant_id = v_t AND e.lote_envio_id = v_l.id AND e.deleted_at IS NULL),
    'erros', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('registro', x.registro, 'codigo', x.codigo, 'campo', x.campo)
               ORDER BY x.indice, x.origem), '[]'::jsonb)
        FROM (SELECT e.indice, e.origem, e.codigo::text AS codigo, e.campo,
                     CASE WHEN length(regexp_replace(e.registro_external_id, '[^0-9]', '', 'g')) >= 9
                          THEN '***' || right(regexp_replace(e.registro_external_id, '[^0-9]', '', 'g'), 4)
                          ELSE e.registro_external_id END AS registro
                FROM integracao_fdv.lote_erro e
               WHERE e.tenant_id = v_t AND e.lote_envio_id = v_l.id AND e.deleted_at IS NULL
               ORDER BY e.indice, e.origem
               LIMIT v_limite) x));
END $$;

COMMENT ON FUNCTION integracao_fdv.portal_lote_erros(uuid, uuid) IS
  'Portal /config (0097): o "Ver erros" de um lote da empresa visível (lote de outra empresa, excluído ou inexistente = P0002, sem dizer se existe): {lote {id, entidade, em ISO UTC, registros, com_erro}, total_erros, erros [até 200 por indice: {registro, codigo, campo}]}, só lote_erro não excluído. O registro é o registro_external_id mascarado na função: valor com 9 ou mais dígitos no total (fora . - / espaço, prefixo e sufixo) = *** + 4 últimos dígitos, nunca o texto original; até 8 dígitos (código curto) sai como está; nunca nome, valor de campo, payload nem fonte_refs (emenda à ADR 0013, T-0145a). O motivo em português sai do catálogo (código e campo) na tela. Sem trava nem auditoria. Só macuxierp_config. T-0145a.';

-- ---------------------------------------------------------------------------------------------------------------
-- Privilégios: nada para PUBLIC; só macuxierp_config (o GRANT USAGE no schema é da 0038).
-- ---------------------------------------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION integracao_fdv.portal_cadastros(uuid), integracao_fdv.portal_log(uuid, text),
  integracao_fdv.portal_lote_erros(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION integracao_fdv.portal_cadastros(uuid), integracao_fdv.portal_log(uuid, text),
  integracao_fdv.portal_lote_erros(uuid, uuid) TO macuxierp_config;
