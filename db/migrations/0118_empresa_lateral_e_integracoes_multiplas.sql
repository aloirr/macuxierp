-- 0118 — Caixinha de empresa do superadmin (ultima_empresa_id), backfill de ultimo_uso_em + leitura por conector na
-- /entrada e múltiplas saídas (I1) na integração FDV. Aditiva e reexecutável: ADD COLUMN IF NOT EXISTS,
-- DROP/CREATE INDEX IF NOT EXISTS, CREATE OR REPLACE FUNCTION, COMMENT ON e REVOKE/GRANT.
-- Motivo e rollback: docs/banco/README.md (seção 0118).

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Superadmin: ultima_empresa_id e contexto de empresas ordenado em pt-BR
-- ---------------------------------------------------------------------------------------------------------------
ALTER TABLE plataforma.superadmin
  ADD COLUMN IF NOT EXISTS ultima_empresa_id uuid REFERENCES plataforma.tenant (id);

COMMENT ON COLUMN plataforma.superadmin.ultima_empresa_id IS
  'Última empresa cliente selecionada pelo membro da plataforma na caixinha lateral (0118). Nula ou fora de empresa_visivel: abre na primeira empresa visível em ordem alfabética pt-BR.';

CREATE OR REPLACE FUNCTION plataforma.superadmin_contexto_empresas() RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  v_ultima uuid;
  v_empresas jsonb;
  v_ativa jsonb;
BEGIN
  SELECT s.ultima_empresa_id INTO v_ultima FROM plataforma.superadmin s WHERE s.id = v_sa;

  WITH visiveis AS (
    SELECT t.id,
           t.situacao,
           jsonb_build_object(
             'id', t.id,
             'slug', t.slug,
             'nome', t.nome,
             'codigo', CASE WHEN t.slug ~ '^[a-z]{2}[0-9]{4}$' THEN upper(t.slug) ELSE NULL END,
             'situacao', t.situacao
           ) AS item,
           row_number() OVER (ORDER BY t.nome COLLATE "pt-BR-x-icu", lower(t.nome), t.slug, t.id) AS ordem
      FROM plataforma.tenant t
     WHERE plataforma.empresa_visivel(t)
  )
  SELECT coalesce(jsonb_agg(v.item ORDER BY v.ordem), '[]'::jsonb),
         coalesce(
           (SELECT v.item FROM visiveis v WHERE v.id = v_ultima AND v.situacao <> 'encerrado' LIMIT 1),
           (SELECT v.item FROM visiveis v ORDER BY (v.situacao = 'ativo') DESC, v.ordem LIMIT 1)
         )
    INTO v_empresas, v_ativa
    FROM visiveis v;

  RETURN jsonb_build_object('empresa_ativa', v_ativa, 'empresas', v_empresas);
END $$;

COMMENT ON FUNCTION plataforma.superadmin_contexto_empresas() IS
  'Portal /config (0118): empresa_ativa (ultima_empresa_id quando visível; senão 1ª visível ativa em ordem alfabética pt-BR) e lista empresas visíveis ordenadas em pt-BR para a caixinha lateral do superadmin. Só macuxierp_config.';

CREATE OR REPLACE FUNCTION plataforma.superadmin_empresa_ativa_definir(p_empresa_id uuid) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
BEGIN
  IF p_empresa_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM plataforma.tenant t WHERE t.id = p_empresa_id AND plataforma.empresa_visivel(t)
  ) THEN
    RAISE EXCEPTION 'empresa não encontrada' USING ERRCODE = 'no_data_found';
  END IF;

  UPDATE plataforma.superadmin SET ultima_empresa_id = p_empresa_id WHERE id = v_sa;
  RETURN plataforma.superadmin_contexto_empresas();
END $$;

COMMENT ON FUNCTION plataforma.superadmin_empresa_ativa_definir(uuid) IS
  'Portal /config (0118): persiste ultima_empresa_id do ator (exige sessão ativa sem troca pendente e empresa visível, senão MXS01/P0002) e devolve plataforma.superadmin_contexto_empresas(). Só macuxierp_config.';

-- ---------------------------------------------------------------------------------------------------------------
-- 2. /entrada: backfill de ultimo_uso_em e portal_entrada_ler com sinal/lote por conector_id
-- ---------------------------------------------------------------------------------------------------------------
UPDATE cadastros.entrada_credencial c
   SET ultimo_uso_em = x.ultimo
  FROM (
    SELECT ec.id,
           greatest(
             (SELECT max(l.created_at)
                FROM cadastros.entrada_lote l
               WHERE l.tenant_id = ec.tenant_id AND l.credencial_id = ec.id AND l.deleted_at IS NULL),
             (SELECT max(s.ultimo_sinal_em)
                FROM cadastros.entrada_sinal s
               WHERE s.tenant_id = ec.tenant_id AND s.conector_id = ec.conector_id AND s.deleted_at IS NULL
                 AND s.ultimo_sinal_em >= ec.created_at)
           ) AS ultimo
      FROM cadastros.entrada_credencial ec
     WHERE ec.ultimo_uso_em IS NULL AND ec.deleted_at IS NULL
  ) x
 WHERE c.id = x.id AND x.ultimo IS NOT NULL;

CREATE OR REPLACE FUNCTION cadastros.portal_entrada_ler(p_tenant uuid) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  v_t uuid := (plataforma.empresa_alvo_leitura(p_tenant)).id;
BEGIN
  RETURN jsonb_build_object(
    -- a linha mais nova de cada conector_id (a substituída some; a revogada aparece com revogada_em), até 20
    'credenciais', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
          'conector_id', c.conector_id,
          'prefixo', c.chave_prefixo,
          'nome', c.nome,
          'criada_em', plataforma.instante_iso(c.created_at),
          'revogada_em', plataforma.instante_iso(c.revogada_em),
          'ultimo_uso_em', plataforma.instante_iso(c.ultimo_uso_em),
          'ultimo_sinal_em', plataforma.instante_iso((
            SELECT s.ultimo_sinal_em FROM cadastros.entrada_sinal s
             WHERE s.tenant_id = v_t AND s.conector_id = c.conector_id AND s.deleted_at IS NULL
             LIMIT 1)),
          'ultimo_lote_em', plataforma.instante_iso((
            SELECT max(l.created_at) FROM cadastros.entrada_lote l
             WHERE l.tenant_id = v_t AND l.conector_id = c.conector_id AND l.deleted_at IS NULL)))
        ORDER BY (c.revogada_em IS NULL) DESC, c.created_at DESC, c.conector_id)
      FROM (SELECT x.* FROM (
              SELECT DISTINCT ON (y.conector_id) y.* FROM cadastros.entrada_credencial y
               WHERE y.tenant_id = v_t AND y.deleted_at IS NULL
               ORDER BY y.conector_id, y.created_at DESC, y.id DESC) x
            ORDER BY (x.revogada_em IS NULL) DESC, x.created_at DESC, x.conector_id LIMIT 20) c), '[]'::jsonb),
    'ultimo_sinal', (
      SELECT jsonb_build_object('conector_id', s.conector_id, 'em', plataforma.instante_iso(s.ultimo_sinal_em),
        'versao_conector', s.versao_conector)
      FROM cadastros.entrada_sinal s WHERE s.tenant_id = v_t AND s.deleted_at IS NULL
      ORDER BY s.ultimo_sinal_em DESC, s.conector_id LIMIT 1),
    -- LIMITE_LOTES_PORTAL_ENTRADA = 50, do mais novo para o mais antigo (com conector_id para isolamento por cartão)
    'lotes', coalesce((
      SELECT jsonb_agg(jsonb_build_object('lote_id', l.id, 'conector_id', l.conector_id, 'entidade', l.entidade,
          'modo', l.modo, 'status', l.estado, 'recebidos', l.recebidos, 'com_erro', l.com_erro,
          'recebido_em', plataforma.instante_iso(l.created_at), 'concluido_em', plataforma.instante_iso(l.concluido_em))
        ORDER BY l.created_at DESC, l.id DESC)
      FROM (SELECT * FROM cadastros.entrada_lote z WHERE z.tenant_id = v_t AND z.deleted_at IS NULL
             ORDER BY z.created_at DESC, z.id DESC LIMIT 50) l), '[]'::jsonb));
END $$;
COMMENT ON FUNCTION cadastros.portal_entrada_ler(uuid) IS
  'Portal /config (0071; nome na 0113; sinal/lote por conector na 0118): o PortalEntradaLeitura do SDK da empresa visível: credenciais (até 20, sem HMAC: conector_id, prefixo, nome, criada_em, revogada_em, ultimo_uso_em, ultimo_sinal_em, ultimo_lote_em), ultimo_sinal e os 50 lotes mais novos (com conector_id). Sem trava nem auditoria. MXS01, P0002. Só macuxierp_config. T-0057, T-0166.';

-- ---------------------------------------------------------------------------------------------------------------
-- 3. integracao_fdv: múltiplas saídas (I1) por tenant (única ativa por tenant_id + conector_id)
-- ---------------------------------------------------------------------------------------------------------------
DROP INDEX IF EXISTS integracao_fdv.credencial_uma_ativa_por_tenant;
CREATE UNIQUE INDEX IF NOT EXISTS credencial_uma_ativa_por_conector
  ON integracao_fdv.credencial (tenant_id, conector_id)
  WHERE substituida_em IS NULL AND deleted_at IS NULL;

-- Herdar nome apenas do mesmo conector_id na troca de chave (não herdar nome de outra saída do tenant).
CREATE OR REPLACE FUNCTION integracao_fdv.credencial_herdar_nome() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  IF NEW.nome IS NULL THEN
    SELECT CASE WHEN c.revogada_em IS NULL THEN c.nome END INTO NEW.nome
      FROM integracao_fdv.credencial c
     WHERE c.tenant_id = NEW.tenant_id AND c.conector_id = NEW.conector_id AND c.id <> NEW.id AND c.deleted_at IS NULL
     ORDER BY c.created_at DESC, c.id DESC LIMIT 1;
  END IF;
  RETURN NEW;
END $$;
COMMENT ON FUNCTION integracao_fdv.credencial_herdar_nome() IS
  'Gatilho (0113; por conector na 0118): credencial nova sem nome herda o da linha mais nova do mesmo conector_id na empresa, salvo se esta foi revogada. T-0166.';

CREATE OR REPLACE FUNCTION integracao_fdv.portal_credencial_ativa(p_tenant uuid, p_travar boolean, p_exigir boolean)
  RETURNS integracao_fdv.credencial
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  c integracao_fdv.credencial;
BEGIN
  IF p_travar THEN
    SELECT * INTO c FROM integracao_fdv.credencial x
     WHERE x.tenant_id = p_tenant AND x.substituida_em IS NULL AND x.deleted_at IS NULL
     ORDER BY x.created_at DESC, x.id DESC
     LIMIT 1
     FOR UPDATE;
  ELSE
    SELECT * INTO c FROM integracao_fdv.credencial x
     WHERE x.tenant_id = p_tenant AND x.substituida_em IS NULL AND x.deleted_at IS NULL
     ORDER BY x.created_at DESC, x.id DESC
     LIMIT 1;
  END IF;
  IF c.id IS NULL AND p_exigir THEN
    RAISE EXCEPTION 'cadastre a credencial do FDV antes' USING ERRCODE = 'MXI01';
  END IF;
  RETURN c;
END $$;
COMMENT ON FUNCTION integracao_fdv.portal_credencial_ativa(uuid, boolean, boolean) IS
  'Interna (0038; determinística para múltiplas saídas na 0118): a credencial ativa principal/mais recente do tenant, com FOR UPDATE quando p_travar; sem nenhuma e p_exigir = MXI01.';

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
    'credenciais', coalesce((
      SELECT jsonb_agg(
               jsonb_build_object(
                 'id', c.id,
                 'conector_id', c.conector_id,
                 'ambiente', c.ambiente,
                 'chave_prefixo', c.chave_prefixo,
                 'nome', c.nome,
                 'criada_em', plataforma.instante_iso(c.created_at),
                 'ultimo_uso_em', plataforma.instante_iso(c.ultimo_uso_em),
                 'entidades_habilitadas', coalesce(to_jsonb(c.entidades_habilitadas::text[]), '[]'::jsonb),
                 'limite_registros_lote', c.limite_registros_lote
               )
               ORDER BY c.created_at ASC, c.id ASC
             )
        FROM integracao_fdv.credencial c
       WHERE c.tenant_id = p_tenant AND c.substituida_em IS NULL AND c.deleted_at IS NULL), '[]'::jsonb),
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
          -- 0111 (EP1): o motivo do selo "Envio parado": a pausa; senão o último lote recusado ou falhou; senão nulo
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
COMMENT ON FUNCTION integracao_fdv.portal_estado(uuid) IS
  'Interna (0038, 0073, 0111 da T-0166; múltiplas saídas credenciais[] na 0118): o jsonb do portal.';

CREATE OR REPLACE FUNCTION integracao_fdv.portal_credencial_definir(p_tenant uuid, p_anterior_id uuid, p_conector_id text,
  p_ambiente text, p_chave_cifrada bytea, p_chave_prefixo text, p_chave_mestra_versao integer, p_zerar_espelho boolean,
  p_evento_carga_inicial jsonb, p_request_id text,
  p_entidades text[] DEFAULT '{}'::text[],
  p_limite integer DEFAULT 5000)
  RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  v_t uuid := integracao_fdv.portal_empresa(p_tenant, true);
  v_ant integracao_fdv.credencial;
  v_nova uuid;
  v_zerados text[] := '{}';
  v_liberadas text[] := '{}';
BEGIN
  IF p_chave_cifrada IS NULL THEN
    RAISE EXCEPTION 'chave cifrada ausente' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM integracao_fdv.portal_conferir_evento(p_evento_carga_inicial);

  -- (a) a linha única de sinal do tenant (serializa as trocas simultâneas), com o sinal antecipado
  INSERT INTO integracao_fdv.sinal (tenant_id, proximo_sinal_em, proxima_reconciliacao_em, proxima_busca_pedidos_em)
  VALUES (v_t, now(), (date_trunc('day', now() AT TIME ZONE 'UTC') + interval '1 day 6 hours') AT TIME ZONE 'UTC', now())
  ON CONFLICT (tenant_id) DO UPDATE SET
    proximo_sinal_em = least(integracao_fdv.sinal.proximo_sinal_em, EXCLUDED.proximo_sinal_em),
    proxima_reconciliacao_em = least(integracao_fdv.sinal.proxima_reconciliacao_em, EXCLUDED.proxima_reconciliacao_em),
    proxima_busca_pedidos_em = coalesce(integracao_fdv.sinal.proxima_busca_pedidos_em, EXCLUDED.proxima_busca_pedidos_em);

  -- (b) múltipla saída (0118):
  --     p_anterior_id NULL  -> cria uma NOVA saída; se o mesmo conector_id já tiver uma ativa, MXI02.
  --     p_anterior_id UUID  -> troca exatamente essa credencial ativa; ausente/substituída = MXI02.
  IF p_anterior_id IS NULL THEN
    IF EXISTS (SELECT 1 FROM integracao_fdv.credencial x
                WHERE x.tenant_id = v_t AND x.conector_id = p_conector_id AND x.substituida_em IS NULL AND x.deleted_at IS NULL) THEN
      RAISE EXCEPTION 'a credencial mudou; recarregue' USING ERRCODE = 'MXI02';
    END IF;
    PERFORM integracao_fdv.portal_conferir_config(coalesce(p_entidades, '{}'::text[]), p_limite);
  ELSE
    SELECT * INTO v_ant FROM integracao_fdv.credencial x
     WHERE x.tenant_id = v_t AND x.id = p_anterior_id AND x.substituida_em IS NULL AND x.deleted_at IS NULL
     FOR UPDATE;
    IF v_ant.id IS NULL THEN
      RAISE EXCEPTION 'a credencial mudou; recarregue' USING ERRCODE = 'MXI02';
    END IF;
    IF p_conector_id <> v_ant.conector_id AND EXISTS (
      SELECT 1 FROM integracao_fdv.credencial x
       WHERE x.tenant_id = v_t AND x.conector_id = p_conector_id AND x.id <> v_ant.id
         AND x.substituida_em IS NULL AND x.deleted_at IS NULL
    ) THEN
      RAISE EXCEPTION 'a credencial mudou; recarregue' USING ERRCODE = 'MXI02';
    END IF;
  END IF;

  -- (c) a anterior sai antes da nova entrar (mantém eventuais outros conector_id ativos intactos)
  IF v_ant.id IS NOT NULL THEN
    UPDATE integracao_fdv.credencial SET substituida_em = now() WHERE tenant_id = v_t AND id = v_ant.id;
  END IF;

  -- (d) a nova, com a configuração da anterior (ou p_entidades/p_limite na nova saída)
  INSERT INTO integracao_fdv.credencial (tenant_id, conector_id, ambiente, chave_cifrada, chave_prefixo,
    chave_mestra_versao, criada_por, entidades_habilitadas, limite_registros_lote)
  VALUES (v_t, p_conector_id, p_ambiente, p_chave_cifrada, p_chave_prefixo, coalesce(p_chave_mestra_versao, 1), NULL,
    CASE WHEN v_ant.id IS NULL THEN coalesce(p_entidades, '{}'::text[])::integracao_fdv.entidade_hub[]
         ELSE v_ant.entidades_habilitadas END,
    CASE WHEN v_ant.id IS NULL THEN p_limite ELSE v_ant.limite_registros_lote END)
  RETURNING id INTO v_nova;

  -- (e) outro conector ou ambiente: cursores e confirmações do Hub deixam de valer (nada é apagado)
  IF coalesce(p_zerar_espelho, false) THEN
    WITH z AS (
      UPDATE integracao_fdv.cursor_entidade SET cursor_alterado_em = NULL, cursor_external_id = NULL, sessao_aberta_id = NULL
       WHERE tenant_id = v_t AND deleted_at IS NULL
      RETURNING entidade::text AS entidade)
    SELECT coalesce(array_agg(z.entidade ORDER BY z.entidade), '{}') INTO v_zerados FROM z;
    PERFORM integracao_fdv.portal_antecipar(v_t, v_zerados);
    UPDATE integracao_fdv.registro_publicado SET hash_confirmado = NULL, confirmado_em = NULL
     WHERE tenant_id = v_t AND payload IS NOT NULL AND (hash_confirmado IS NOT NULL OR confirmado_em IS NOT NULL);
  END IF;

  -- (f) chave nova: a pausa por credencial recusada sai e as entidades voltam a ser avaliadas já
  WITH l AS (
    UPDATE integracao_fdv.cursor_entidade SET pausada_motivo = NULL, pausada_em = NULL
     WHERE tenant_id = v_t AND pausada_motivo = 'credencial' AND deleted_at IS NULL
    RETURNING entidade::text AS entidade)
  SELECT coalesce(array_agg(l.entidade ORDER BY l.entidade), '{}') INTO v_liberadas FROM l;
  PERFORM integracao_fdv.portal_antecipar(v_t, v_liberadas);

  -- (g) carga inicial pela outbox: só este evento, nome fixo
  IF p_evento_carga_inicial IS NOT NULL THEN
    INSERT INTO plataforma.evento (tenant_id, nome, agregado_id, versao, ocorrido_em, proximo_em, payload)
    VALUES (v_t, 'integracao-fdv.carga_inicial.solicitada@1', v_nova, 1, now(), now(),
      jsonb_build_object('ator', 'sistema', 'request_id', p_request_id, 'payload', p_evento_carga_inicial));
  END IF;

  -- (h) auditoria sem chave, prefixo nem cifrado
  PERFORM plataforma.auditar_superadmin(v_t, v_sa,
    CASE WHEN v_ant.id IS NULL THEN 'integracao-fdv.credencial.criar' ELSE 'integracao-fdv.credencial.trocar' END,
    'credencial', v_nova,
    CASE WHEN v_ant.id IS NULL THEN NULL
         ELSE jsonb_build_object('conector_id', v_ant.conector_id, 'ambiente', v_ant.ambiente) END,
    jsonb_build_object('conector_id', p_conector_id, 'ambiente', p_ambiente,
      'zerou_espelho', coalesce(p_zerar_espelho, false)),
    p_request_id);
  IF cardinality(v_liberadas) > 0 THEN
    PERFORM plataforma.auditar_superadmin(v_t, v_sa, 'integracao-fdv.credencial.liberar_pausa', 'credencial', v_nova,
      jsonb_build_object('pausada_motivo', 'credencial', 'entidades', to_jsonb(v_liberadas)),
      jsonb_build_object('pausada_motivo', NULL), p_request_id);
  END IF;

  RETURN integracao_fdv.portal_estado(v_t);
END $$;
COMMENT ON FUNCTION integracao_fdv.portal_credencial_definir(uuid, uuid, text, text, bytea, text, integer, boolean, jsonb,
  text, text[], integer) IS
  'Portal /config (0038, 0042; múltiplas saídas na 0118): cria nova saída (p_anterior_id NULL com conector_id livre; mesmo conector_id = MXI02) ou troca a saída p_anterior_id.';

CREATE OR REPLACE FUNCTION integracao_fdv.portal_credencial_renomear(p_tenant uuid, p_credencial_id uuid, p_nome text,
  p_request_id text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  v_t uuid := integracao_fdv.portal_empresa(p_tenant, true);
  v_nome text := plataforma.portal_nome_integracao(p_nome);
  v_c integracao_fdv.credencial;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM integracao_fdv.credencial x
                  WHERE x.tenant_id = v_t AND x.substituida_em IS NULL AND x.deleted_at IS NULL) THEN
    RAISE EXCEPTION 'cadastre a credencial do FDV antes' USING ERRCODE = 'MXI01';
  END IF;
  SELECT * INTO v_c FROM integracao_fdv.credencial x
   WHERE x.tenant_id = v_t AND x.id = p_credencial_id AND x.substituida_em IS NULL AND x.deleted_at IS NULL
   FOR UPDATE;
  IF v_c.id IS NULL THEN
    RAISE EXCEPTION 'a credencial mudou; recarregue' USING ERRCODE = 'MXI02';
  END IF;
  IF v_c.nome IS DISTINCT FROM v_nome THEN
    UPDATE integracao_fdv.credencial SET nome = v_nome WHERE tenant_id = v_t AND id = v_c.id;
    PERFORM plataforma.auditar_superadmin(v_t, v_sa, 'integracao-fdv.credencial.renomear', 'credencial', v_c.id,
      jsonb_build_object('nome', v_c.nome), jsonb_build_object('nome', v_nome), p_request_id);
  END IF;
  RETURN jsonb_build_object('id', v_c.id, 'nome', v_nome);
END $$;
COMMENT ON FUNCTION integracao_fdv.portal_credencial_renomear(uuid, uuid, text, text) IS
  'Portal /config (0113; múltiplas saídas na 0118): renomeia a saída ativa p_credencial_id; sem nenhuma ativa = MXI01; p_credencial_id não ativa = MXI02. T-0166.';

CREATE OR REPLACE FUNCTION integracao_fdv.portal_credencial_revogar(p_tenant uuid, p_credencial_id uuid,
  p_request_id text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  v_t uuid := integracao_fdv.portal_empresa(p_tenant, false);
  v_c integracao_fdv.credencial;
  v_em timestamptz(3) := now();
BEGIN
  PERFORM 1 FROM integracao_fdv.sinal s WHERE s.tenant_id = v_t FOR UPDATE;
  IF NOT EXISTS (SELECT 1 FROM integracao_fdv.credencial x
                  WHERE x.tenant_id = v_t AND x.substituida_em IS NULL AND x.deleted_at IS NULL) THEN
    RAISE EXCEPTION 'cadastre a credencial do FDV antes' USING ERRCODE = 'MXI01';
  END IF;
  SELECT * INTO v_c FROM integracao_fdv.credencial x
   WHERE x.tenant_id = v_t AND x.id = p_credencial_id AND x.substituida_em IS NULL AND x.deleted_at IS NULL
   FOR UPDATE;
  IF v_c.id IS NULL THEN
    RAISE EXCEPTION 'a credencial mudou; recarregue' USING ERRCODE = 'MXI02';
  END IF;
  UPDATE integracao_fdv.credencial SET revogada_em = v_em, substituida_em = v_em, chave_cifrada = NULL
   WHERE tenant_id = v_t AND id = v_c.id;
  PERFORM plataforma.auditar_superadmin(v_t, v_sa, 'integracao-fdv.credencial.revogar', 'credencial', v_c.id,
    jsonb_build_object('conector_id', v_c.conector_id, 'ambiente', v_c.ambiente),
    jsonb_build_object('conector_id', v_c.conector_id, 'ambiente', v_c.ambiente, 'revogada', true),
    p_request_id);
  RETURN jsonb_build_object('id', v_c.id, 'revogada_em', plataforma.instante_iso(v_em));
END $$;
COMMENT ON FUNCTION integracao_fdv.portal_credencial_revogar(uuid, uuid, text) IS
  'Portal /config (0113; múltiplas saídas na 0118): revoga na hora a saída ativa p_credencial_id; sem nenhuma ativa = MXI01; outra = MXI02. T-0166.';

CREATE OR REPLACE FUNCTION integracao_fdv.portal_configurar_credencial(p_tenant uuid, p_credencial_id uuid,
  p_entidades text[], p_limite integer, p_request_id text, p_evento_carga_inicial jsonb DEFAULT NULL,
  p_antes text[] DEFAULT NULL) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  v_t uuid := integracao_fdv.portal_empresa(p_tenant, true);
  v_c integracao_fdv.credencial;
  v_antes text[];
  v_novas text[];
BEGIN
  PERFORM integracao_fdv.portal_conferir_config(p_entidades, p_limite);
  PERFORM integracao_fdv.portal_conferir_evento(p_evento_carga_inicial);
  IF NOT EXISTS (SELECT 1 FROM integracao_fdv.credencial x
                  WHERE x.tenant_id = v_t AND x.substituida_em IS NULL AND x.deleted_at IS NULL) THEN
    RAISE EXCEPTION 'cadastre a credencial do FDV antes' USING ERRCODE = 'MXI01';
  END IF;
  SELECT * INTO v_c FROM integracao_fdv.credencial x
   WHERE x.tenant_id = v_t AND x.id = p_credencial_id AND x.substituida_em IS NULL AND x.deleted_at IS NULL
   FOR UPDATE;
  IF v_c.id IS NULL THEN
    RAISE EXCEPTION 'a credencial mudou; recarregue' USING ERRCODE = 'MXI02';
  END IF;
  v_antes := v_c.entidades_habilitadas::text[];
  IF p_antes IS NOT NULL AND NOT (p_antes <@ v_antes AND v_antes <@ p_antes) THEN
    RAISE EXCEPTION 'a configuração mudou; recarregue' USING ERRCODE = 'MXI02';
  END IF;
  UPDATE integracao_fdv.credencial
     SET entidades_habilitadas = p_entidades::integracao_fdv.entidade_hub[], limite_registros_lote = p_limite
   WHERE tenant_id = v_t AND id = v_c.id;
  SELECT coalesce(array_agg(e ORDER BY o), '{}') INTO v_novas
    FROM unnest(p_entidades) WITH ORDINALITY AS x(e, o) WHERE NOT (e = ANY (v_antes));
  PERFORM integracao_fdv.portal_antecipar(v_t, v_novas);
  IF p_evento_carga_inicial IS NOT NULL THEN
    INSERT INTO plataforma.evento (tenant_id, nome, agregado_id, versao, ocorrido_em, proximo_em, payload)
    SELECT v_t, 'integracao-fdv.carga_inicial.solicitada@1', v_c.id, coalesce(max(e.versao), 0) + 1, now(), now(),
      jsonb_build_object('ator', 'sistema', 'request_id', p_request_id, 'payload', p_evento_carga_inicial)
      FROM plataforma.evento e
     WHERE e.tenant_id = v_t AND e.nome = 'integracao-fdv.carga_inicial.solicitada@1' AND e.agregado_id = v_c.id;
  END IF;
  PERFORM plataforma.auditar_superadmin(v_t, v_sa, 'integracao-fdv.configuracao.alterar', 'credencial', v_c.id,
    jsonb_build_object('entidades_habilitadas', to_jsonb(v_antes), 'limite_registros_lote', v_c.limite_registros_lote),
    jsonb_build_object('entidades_habilitadas', to_jsonb(p_entidades), 'limite_registros_lote', p_limite),
    p_request_id);
  RETURN integracao_fdv.portal_estado(v_t);
END $$;
COMMENT ON FUNCTION integracao_fdv.portal_configurar_credencial(uuid, uuid, text[], integer, text, jsonb, text[]) IS
  'Portal /config (0118): configura entidades e limite por lote na saída ativa específica p_credencial_id (MXI01 sem nenhuma ativa; MXI02 se mudou). Só macuxierp_config.';

CREATE OR REPLACE FUNCTION integracao_fdv.portal_credencial_copiar_id(p_tenant uuid, p_credencial_id uuid,
  p_request_id text)
  RETURNS TABLE (credencial_id uuid, chave_cifrada bytea, chave_mestra_versao integer)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  v_t uuid := integracao_fdv.portal_empresa(p_tenant, false);
  v_c integracao_fdv.credencial;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM integracao_fdv.credencial x
                  WHERE x.tenant_id = v_t AND x.substituida_em IS NULL AND x.deleted_at IS NULL) THEN
    RAISE EXCEPTION 'cadastre a credencial do FDV antes' USING ERRCODE = 'MXI01';
  END IF;
  SELECT * INTO v_c FROM integracao_fdv.credencial x
   WHERE x.tenant_id = v_t AND x.id = p_credencial_id AND x.substituida_em IS NULL AND x.deleted_at IS NULL
   FOR SHARE;
  IF v_c.id IS NULL THEN
    RAISE EXCEPTION 'a credencial mudou; recarregue' USING ERRCODE = 'MXI02';
  END IF;
  PERFORM plataforma.auditar_superadmin(v_t, v_sa, 'integracao-fdv.credencial.copiar', 'credencial', v_c.id, NULL,
    jsonb_build_object('conector_id', v_c.conector_id, 'ambiente', v_c.ambiente), p_request_id);
  credencial_id := v_c.id;
  chave_cifrada := v_c.chave_cifrada;
  chave_mestra_versao := v_c.chave_mestra_versao;
  RETURN NEXT;
END $$;
COMMENT ON FUNCTION integracao_fdv.portal_credencial_copiar_id(uuid, uuid, text) IS
  'Portal /config (0118): cópia da chave da saída ativa específica p_credencial_id (MXI01 sem nenhuma; MXI02 se mudou). Só macuxierp_config.';

-- Manter portal_credencial_copiar(uuid, text) determinística se houver múltiplas saídas
CREATE OR REPLACE FUNCTION integracao_fdv.portal_credencial_copiar(p_tenant uuid, p_request_id text)
  RETURNS TABLE (credencial_id uuid, chave_cifrada bytea, chave_mestra_versao integer)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  v_t uuid := integracao_fdv.portal_empresa(p_tenant, false);
  v_c integracao_fdv.credencial;
BEGIN
  SELECT * INTO v_c FROM integracao_fdv.credencial x
   WHERE x.tenant_id = v_t AND x.substituida_em IS NULL AND x.deleted_at IS NULL
   ORDER BY x.created_at DESC, x.id DESC
   LIMIT 1
   FOR SHARE;
  IF v_c.id IS NULL THEN
    RAISE EXCEPTION 'cadastre a credencial do FDV antes' USING ERRCODE = 'MXI01';
  END IF;
  PERFORM plataforma.auditar_superadmin(v_t, v_sa, 'integracao-fdv.credencial.copiar', 'credencial', v_c.id, NULL,
    jsonb_build_object('conector_id', v_c.conector_id, 'ambiente', v_c.ambiente), p_request_id);
  credencial_id := v_c.id;
  chave_cifrada := v_c.chave_cifrada;
  chave_mestra_versao := v_c.chave_mestra_versao;
  RETURN NEXT;
END $$;

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Matriz de permissões da guarda (0116/0117) e privilégios
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION plataforma.permissao_da_funcao() RETURNS TABLE (funcao text, assunto text, verbo text)
  LANGUAGE sql IMMUTABLE
  SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT * FROM (VALUES
    -- Idempotency-Key e contexto de empresas do portal: qualquer membro da equipe
    ('plataforma.idem_plataforma_reservar', NULL::text, NULL::text),
    ('plataforma.idem_plataforma_concluir', NULL, NULL),
    ('plataforma.superadmin_contexto_empresas', NULL, NULL),
    ('plataforma.superadmin_empresa_ativa_definir', NULL, NULL),
    -- Empresas
    ('plataforma.empresas_listar', 'empresas', 'ver'),
    ('plataforma.empresa_ler', 'empresas', 'ver'),
    ('plataforma.empresa_filiais_listar', 'empresas', 'ver'),
    ('plataforma.empresa_contato_revelar', 'empresas', 'ver'),
    ('cadastros.portal_carga_situacao', 'empresas', 'ver'),
    ('cadastros.portal_zeragem_fatos', 'empresas', 'ver'),
    ('pedido.portal_zeragem_fatos', 'empresas', 'ver'),
    ('pedido.portal_usos_cadastros', 'empresas', 'ver'),
    ('faturamento.portal_usos_cadastros', 'empresas', 'ver'),
    ('faturamento.portal_pedidos_com_uso', 'empresas', 'ver'),
    ('core.portal_usos_filiais', 'empresas', 'ver'),
    ('plataforma.empresa_criar', 'empresas', 'criar'),
    ('plataforma.empresa_modulos', 'empresas', 'editar'),
    ('plataforma.empresa_gravar_receita', 'empresas', 'editar'),
    ('plataforma.empresa_salvar_ficha', 'empresas', 'editar'),
    ('plataforma.empresa_trocar_cnpj', 'empresas', 'editar'),
    ('cadastros.portal_carga_iniciar', 'empresas', 'editar'),
    ('cadastros.portal_carga_concluir', 'empresas', 'editar'),
    ('plataforma.empresa_situacao', 'empresas', 'inativar'),
    ('cadastros.portal_zerar', 'empresas', 'inativar'),
    ('pedido.portal_zerar', 'empresas', 'inativar'),
    ('faturamento.portal_descartar_a_faturar', 'empresas', 'inativar'),
    ('integracao_fdv.portal_zerar_espelho', 'empresas', 'inativar'),
    ('integracao_fdv.portal_liberar_reenvio_pedidos', 'empresas', 'inativar'),
    ('plataforma.portal_tirar_filiais_dos_usuarios', 'empresas', 'inativar'),
    -- Usuários dos clientes
    ('plataforma.empresa_usuarios_listar', 'usuarios_clientes', 'ver'),
    ('plataforma.empresa_primeiro_admin_email', 'usuarios_clientes', 'ver'),
    ('plataforma.empresa_usuario_criar', 'usuarios_clientes', 'criar'),
    ('plataforma.empresa_primeiro_admin_criar', 'usuarios_clientes', 'criar'),
    ('plataforma.empresa_usuario_redefinir_senha', 'usuarios_clientes', 'editar'),
    ('plataforma.empresa_primeiro_admin_senha', 'usuarios_clientes', 'editar'),
    ('plataforma.usuario_mudar_situacao', 'usuarios_clientes', 'inativar'),
    -- Integração FDV e entrada
    ('integracao_fdv.portal_ler', 'integracao', 'ver'),
    ('integracao_fdv.portal_monitor', 'integracao', 'ver'),
    ('integracao_fdv.portal_log', 'integracao', 'ver'),
    ('integracao_fdv.portal_estado_entidades', 'integracao', 'ver'),
    ('integracao_fdv.portal_ligacoes', 'integracao', 'ver'),
    ('integracao_fdv.portal_cadastros', 'integracao', 'ver'),
    ('integracao_fdv.portal_lote_erros', 'integracao', 'ver'),
    ('cadastros.portal_entrada_ler', 'integracao', 'ver'),
    ('integracao_fdv.portal_credencial_definir', 'integracao', 'editar'),
    ('integracao_fdv.portal_testar', 'integracao', 'ver'),
    ('integracao_fdv.portal_carga_completa', 'integracao', 'editar'),
    ('integracao_fdv.portal_retomar', 'integracao', 'editar'),
    ('integracao_fdv.portal_configurar', 'integracao', 'editar'),
    ('integracao_fdv.portal_configurar_credencial', 'integracao', 'editar'),
    ('integracao_fdv.portal_reprocessar', 'integracao', 'editar'),
    ('integracao_fdv.portal_credencial_copiar', 'integracao', 'editar'),
    ('integracao_fdv.portal_credencial_copiar_id', 'integracao', 'editar'),
    ('cadastros.portal_entrada_credencial_definir', 'integracao', 'editar'),
    ('cadastros.portal_entrada_credencial_copiar', 'integracao', 'editar'),
    ('cadastros.portal_entrada_credencial_revogar', 'integracao', 'inativar'),
    ('cadastros.portal_entrada_entidades', 'integracao', 'ver'),
    ('cadastros.portal_entrada_log', 'integracao', 'ver'),
    ('cadastros.portal_entrada_lote_erros', 'integracao', 'ver'),
    ('cadastros.portal_entrada_credencial_renomear', 'integracao', 'editar'),
    ('integracao_fdv.portal_credencial_renomear', 'integracao', 'editar'),
    ('integracao_fdv.portal_credencial_revogar', 'integracao', 'editar'),
    -- Notificações
    ('plataforma.notificacoes_listar', 'notificacoes', 'ver'),
    ('plataforma.notificacao_publicar', 'notificacoes', 'criar'),
    ('plataforma.notificacao_retirar', 'notificacoes', 'inativar')
  ) m (funcao, assunto, verbo)
$$;

REVOKE ALL ON FUNCTION
  plataforma.superadmin_contexto_empresas(),
  plataforma.superadmin_empresa_ativa_definir(uuid),
  cadastros.portal_entrada_ler(uuid),
  integracao_fdv.credencial_herdar_nome(),
  integracao_fdv.portal_credencial_ativa(uuid, boolean, boolean),
  integracao_fdv.portal_estado(uuid),
  integracao_fdv.portal_credencial_definir(uuid, uuid, text, text, bytea, text, integer, boolean, jsonb, text, text[], integer),
  integracao_fdv.portal_credencial_renomear(uuid, uuid, text, text),
  integracao_fdv.portal_credencial_revogar(uuid, uuid, text),
  integracao_fdv.portal_configurar_credencial(uuid, uuid, text[], integer, text, jsonb, text[]),
  integracao_fdv.portal_credencial_copiar_id(uuid, uuid, text),
  integracao_fdv.portal_credencial_copiar(uuid, text)
  FROM PUBLIC;

GRANT EXECUTE ON FUNCTION
  plataforma.superadmin_contexto_empresas(),
  plataforma.superadmin_empresa_ativa_definir(uuid),
  cadastros.portal_entrada_ler(uuid),
  integracao_fdv.portal_credencial_definir(uuid, uuid, text, text, bytea, text, integer, boolean, jsonb, text, text[], integer),
  integracao_fdv.portal_credencial_renomear(uuid, uuid, text, text),
  integracao_fdv.portal_credencial_revogar(uuid, uuid, text),
  integracao_fdv.portal_configurar_credencial(uuid, uuid, text[], integer, text, jsonb, text[]),
  integracao_fdv.portal_credencial_copiar_id(uuid, uuid, text),
  integracao_fdv.portal_credencial_copiar(uuid, text)
  TO macuxierp_config;
