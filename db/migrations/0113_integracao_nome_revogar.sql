-- 0113 — Nome editável das integrações e Revogar da integração com o Macuxi FDV (T-0166 fase 1; decisões do Alexandre
-- de 01/12/2026: "o nome da integração é editavel" e Revogar do FDV na fase 1). Aditiva e reexecutável: ADD COLUMN IF
-- NOT EXISTS (nulas, sem padrão), CHECK nomeada só quando falta, CREATE OR REPLACE nas funções, DROP TRIGGER IF EXISTS +
-- CREATE TRIGGER, COMMENT ON e REVOKE/GRANT. A API anterior roda sobre ela: não lê as colunas novas, as chaves novas dos
-- jsonb são descartadas pelo Zod e a revogada continua fora dos filtros de "ativa" de hoje (substituida_em preenchido).
-- O porquê, o rollback e os testes: docs/banco/README.md, seção "Nome e Revogar das integrações (0113)".
--
-- Contrato com a API:
--   integracao_fdv.credencial: + nome text NULL (1 a 80, sem espaço nas pontas nem caractere de controle),
--     + revogada_em timestamptz(3) NULL; CHECK credencial_revogada_fora (revogada => substituida_em e chave nula).
--   cadastros.entrada_credencial: + nome text NULL (mesma regra).
--   Nome nulo = a tela mostra o padrão. Na troca de chave o nome passa para a credencial nova (gatilhos *_herdar_nome);
--   depois de revogada, a próxima credencial nasce sem nome.
--   integracao_fdv.portal_credencial_renomear(p_tenant uuid, p_credencial_id uuid, p_nome text, p_request_id text)
--     RETURNS jsonb {id, nome}
--   integracao_fdv.portal_credencial_revogar(p_tenant uuid, p_credencial_id uuid, p_request_id text)
--     RETURNS jsonb {id, revogada_em}
--   cadastros.portal_entrada_credencial_renomear(p_tenant uuid, p_conector_id text, p_nome text, p_request_id text)
--     RETURNS jsonb {conector_id, nome}
--   portal_ler (portal_resumo): credencial ganha nome. portal_entrada_ler: cada credencial ganha nome.
--   Todas SECURITY DEFINER, search_path fixo, EXECUTE só do macuxierp_config; as escritas exigem o perfil de
--   escrita da plataforma (exigir_superadmin: MXS13 para o Analista/consulta_equipe).
--   Criar com nome: a API chama o definir e, na mesma transação, o renomear.
--
-- SQLSTATE (a API traduz):
--   MXS01 sem sessão; MXS13 perfil sem escrita                                                     → 401 / 403
--   P0002 empresa não encontrada; credencial ativa da /entrada não encontrada                     → 404
--   MXI01 sem credencial ativa do FDV (renomear e revogar)                                         → 409
--   MXI02 a credencial ativa do FDV não é a que a tela leu (p_credencial_id)                       → 409
--   23514 nome_invalido (nulo, vazio, acima de 80 ou com caractere de controle)                      → 400
--   MXI04 empresa_inativa | modulo_desligado no renomear do FDV (portal_empresa, 0039)             → 409 / 403
--   MXC04 empresa_inativa | modulo_desligado no renomear da /entrada (portal_empresa_licenciada)   → 409 / 403
--
-- O worker sem credencial ativa do FDV (depois de revogar): nada muda nele. O prepararCredencial
-- (modules/integracao-fdv/api/conector-comum.ts) não acha a ativa e cada tarefa adia em 1 hora (sinal, envio de lote,
-- agenda do Hub): sem envio, sem pausa, sem lote_erro e sem chamar o Hub. O lote em voo fica parado e segue com a mesma
-- chave de idempotência quando houver credencial nova.

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Colunas e CHECKs
-- ---------------------------------------------------------------------------------------------------------------
ALTER TABLE integracao_fdv.credencial
  ADD COLUMN IF NOT EXISTS nome text CONSTRAINT credencial_nome_check
    CHECK (nome = btrim(nome) AND length(nome) BETWEEN 1 AND 80 AND nome !~ '[[:cntrl:]]'),
  ADD COLUMN IF NOT EXISTS revogada_em timestamptz(3);
ALTER TABLE cadastros.entrada_credencial
  ADD COLUMN IF NOT EXISTS nome text CONSTRAINT entrada_credencial_nome_check
    CHECK (nome = btrim(nome) AND length(nome) BETWEEN 1 AND 80 AND nome !~ '[[:cntrl:]]');

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'integracao_fdv.credencial'::regclass
                 AND conname = 'credencial_revogada_fora') THEN
    ALTER TABLE integracao_fdv.credencial ADD CONSTRAINT credencial_revogada_fora
      CHECK (revogada_em IS NULL OR (substituida_em IS NOT NULL AND chave_cifrada IS NULL));
  END IF;
END $$;

COMMENT ON COLUMN integracao_fdv.credencial.nome IS
  'Nome da integração na tela (0113, T-0166): 1 a 80, sem espaço nas pontas nem caractere de controle; nulo = padrão da tela. Passa para a credencial nova na troca (credencial_herdar_nome); muda só pelo portal_credencial_renomear.';
COMMENT ON COLUMN integracao_fdv.credencial.revogada_em IS
  'Instante da revogação pelo portal_credencial_revogar (0113, T-0166). A revogada tem substituida_em = revogada_em e a chave anulada (CHECK credencial_revogada_fora), então sai de todo filtro de credencial ativa (substituida_em IS NULL) sem mudar o código de hoje.';
COMMENT ON COLUMN cadastros.entrada_credencial.nome IS
  'Nome da integração na tela (0113, T-0166): 1 a 80, sem espaço nas pontas nem caractere de controle; nulo = padrão da tela. Passa para a credencial nova do mesmo conector_id (entrada_credencial_herdar_nome); muda só pelo portal_entrada_credencial_renomear.';

-- Leitura do nome e da revogação pelos papéis que já leem o resumo (nunca a chave).
GRANT SELECT (nome, revogada_em) ON integracao_fdv.credencial TO macuxierp_app;
GRANT SELECT (nome) ON cadastros.entrada_credencial TO macuxierp_app;

-- ---------------------------------------------------------------------------------------------------------------
-- 2. O nome passa para a credencial nova na troca de chave
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION integracao_fdv.credencial_herdar_nome() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  IF NEW.nome IS NULL THEN
    -- a credencial mais nova da empresa (a que está sendo trocada); revogada = integração encerrada, sem herança
    SELECT CASE WHEN c.revogada_em IS NULL THEN c.nome END INTO NEW.nome
      FROM integracao_fdv.credencial c
     WHERE c.tenant_id = NEW.tenant_id AND c.id <> NEW.id AND c.deleted_at IS NULL
     ORDER BY c.created_at DESC, c.id DESC LIMIT 1;
  END IF;
  RETURN NEW;
END $$;
COMMENT ON FUNCTION integracao_fdv.credencial_herdar_nome() IS
  'Gatilho (0113): credencial nova sem nome herda o da credencial mais nova da empresa, salvo se esta foi revogada. T-0166.';
DROP TRIGGER IF EXISTS credencial_herdar_nome ON integracao_fdv.credencial;
CREATE TRIGGER credencial_herdar_nome BEFORE INSERT ON integracao_fdv.credencial
  FOR EACH ROW EXECUTE FUNCTION integracao_fdv.credencial_herdar_nome();

CREATE OR REPLACE FUNCTION cadastros.entrada_credencial_herdar_nome() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  IF NEW.nome IS NULL THEN
    -- a linha mais nova do mesmo conector_id na empresa (a trocada ou a revogada: o identificador é o mesmo)
    SELECT c.nome INTO NEW.nome
      FROM cadastros.entrada_credencial c
     WHERE c.tenant_id = NEW.tenant_id AND c.conector_id = NEW.conector_id AND c.id <> NEW.id AND c.deleted_at IS NULL
     ORDER BY c.created_at DESC, c.id DESC LIMIT 1;
  END IF;
  RETURN NEW;
END $$;
COMMENT ON FUNCTION cadastros.entrada_credencial_herdar_nome() IS
  'Gatilho (0113): credencial nova da /entrada sem nome herda o da linha mais nova do mesmo conector_id na empresa. T-0166.';
DROP TRIGGER IF EXISTS entrada_credencial_herdar_nome ON cadastros.entrada_credencial;
CREATE TRIGGER entrada_credencial_herdar_nome BEFORE INSERT ON cadastros.entrada_credencial
  FOR EACH ROW EXECUTE FUNCTION cadastros.entrada_credencial_herdar_nome();

-- Conferência única do nome (as duas funções de renomear): devolve o nome sem espaço nas pontas ou 23514 nome_invalido.
CREATE OR REPLACE FUNCTION plataforma.portal_nome_integracao(p_nome text) RETURNS text
  LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v text := btrim(p_nome);
BEGIN
  IF v IS NULL OR length(v) NOT BETWEEN 1 AND 80 OR v ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'nome da integração fora de 1 a 80 caracteres' USING ERRCODE = 'check_violation',
      DETAIL = 'nome_invalido';
  END IF;
  RETURN v;
END $$;
COMMENT ON FUNCTION plataforma.portal_nome_integracao(text) IS
  'Interna (0113): o nome da integração sem espaço nas pontas, com 1 a 80 caracteres e sem caractere de controle; senão 23514 nome_invalido. T-0166.';

-- ---------------------------------------------------------------------------------------------------------------
-- 3. FDV: o resumo da credencial ganha o nome (portal_ler e escritas que devolvem o estado)
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION integracao_fdv.portal_resumo(c integracao_fdv.credencial) RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT CASE WHEN c.id IS NULL THEN NULL ELSE jsonb_build_object('id', c.id, 'conector_id', c.conector_id,
    'ambiente', c.ambiente, 'chave_prefixo', c.chave_prefixo, 'nome', c.nome,
    'criada_em', plataforma.instante_iso(c.created_at), 'ultimo_uso_em', plataforma.instante_iso(c.ultimo_uso_em))
  END
$$;
COMMENT ON FUNCTION integracao_fdv.portal_resumo(integracao_fdv.credencial) IS
  'Interna (0038; nome na 0113): o resumo da credencial sem a chave, o cifrado nem a versão da chave mestra (id, conector_id, ambiente, chave_prefixo, nome, criada_em, ultimo_uso_em; ADR 0013 §3); NULL se não houver credencial. T-0056, T-0166.';

-- ---------------------------------------------------------------------------------------------------------------
-- 4. FDV: renomear e revogar
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION integracao_fdv.portal_credencial_renomear(p_tenant uuid, p_credencial_id uuid, p_nome text,
  p_request_id text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  v_t uuid := integracao_fdv.portal_empresa(p_tenant, true);
  v_nome text := plataforma.portal_nome_integracao(p_nome);
  v_c integracao_fdv.credencial := integracao_fdv.portal_credencial_ativa(v_t, true, true);
BEGIN
  IF v_c.id IS DISTINCT FROM p_credencial_id THEN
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
  'Portal /config (0113): renomeia a credencial ativa do FDV da empresa (nome de 1 a 80, sem espaço nas pontas; 23514 nome_invalido). p_credencial_id é a que a tela leu (outra = MXI02); sem ativa = MXI01; empresa fora de ativo ou sem o módulo = MXI04 empresa_inativa | modulo_desligado (portal_empresa). Mesmo nome = nada muda e não audita; senão audita integracao-fdv.credencial.renomear com o nome antes e depois. Devolve {id, nome}. MXS01, MXS13, P0002. Só macuxierp_config. T-0166.';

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
  -- a mesma ordem de travas do portal_credencial_definir (sinal, depois a credencial): sem deadlock com a troca
  PERFORM 1 FROM integracao_fdv.sinal s WHERE s.tenant_id = v_t FOR UPDATE;
  v_c := integracao_fdv.portal_credencial_ativa(v_t, true, true);
  IF v_c.id IS DISTINCT FROM p_credencial_id THEN
    RAISE EXCEPTION 'a credencial mudou; recarregue' USING ERRCODE = 'MXI02';
  END IF;
  -- sai de toda leitura de "ativa" (substituida_em) e a chave é anulada na hora (a revogada nunca mais chama o Hub)
  UPDATE integracao_fdv.credencial SET revogada_em = v_em, substituida_em = v_em, chave_cifrada = NULL
   WHERE tenant_id = v_t AND id = v_c.id;
  PERFORM plataforma.auditar_superadmin(v_t, v_sa, 'integracao-fdv.credencial.revogar', 'credencial', v_c.id,
    jsonb_build_object('conector_id', v_c.conector_id, 'ambiente', v_c.ambiente),
    jsonb_build_object('conector_id', v_c.conector_id, 'ambiente', v_c.ambiente, 'revogada', true),
    p_request_id);
  RETURN jsonb_build_object('id', v_c.id, 'revogada_em', plataforma.instante_iso(v_em));
END $$;
COMMENT ON FUNCTION integracao_fdv.portal_credencial_revogar(uuid, uuid, text) IS
  'Portal /config (0113): revoga na hora a credencial ativa do FDV da empresa: revogada_em = substituida_em = agora e a chave cifrada anulada (sai de toda leitura de ativa; a próxima credencial nasce pelo portal_credencial_definir como a primeira, sem nome e com a configuração vazia). Vale para qualquer empresa visível, mesmo suspensa ou sem licença (medida de segurança). p_credencial_id é a que a tela leu (outra = MXI02); sem ativa = MXI01. Trava o sinal e depois a credencial (a ordem do definir). Sem efeito no espelho, nos cursores e nos lotes: o worker sem credencial ativa adia em 1 hora, sem envio e sem erro. Audita integracao-fdv.credencial.revogar só com conector_id e ambiente. Devolve {id, revogada_em}. MXS01, MXS13, P0002. Só macuxierp_config. T-0166.';

-- ---------------------------------------------------------------------------------------------------------------
-- 5. /entrada: renomear e o nome no portal_entrada_ler
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION cadastros.portal_entrada_credencial_renomear(p_tenant uuid, p_conector_id text, p_nome text,
  p_request_id text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  v_t uuid := plataforma.portal_empresa_licenciada(p_tenant, 'cadastros');
  v_nome text := plataforma.portal_nome_integracao(p_nome);
  v_c cadastros.entrada_credencial;
BEGIN
  SELECT * INTO v_c FROM cadastros.entrada_credencial x
   WHERE x.tenant_id = v_t AND x.conector_id = p_conector_id AND x.substituida_em IS NULL AND x.revogada_em IS NULL
     AND x.deleted_at IS NULL
   FOR UPDATE;
  IF v_c.id IS NULL THEN
    RAISE EXCEPTION 'credencial não encontrada' USING ERRCODE = 'no_data_found';
  END IF;
  IF v_c.nome IS DISTINCT FROM v_nome THEN
    UPDATE cadastros.entrada_credencial SET nome = v_nome WHERE tenant_id = v_t AND id = v_c.id;
    PERFORM plataforma.auditar_superadmin(v_t, v_sa, 'cadastros.entrada.credencial.renomear', 'entrada_credencial',
      v_c.id, jsonb_build_object('conector_id', v_c.conector_id, 'nome', v_c.nome),
      jsonb_build_object('conector_id', v_c.conector_id, 'nome', v_nome), p_request_id);
  END IF;
  RETURN jsonb_build_object('conector_id', v_c.conector_id, 'nome', v_nome);
END $$;
COMMENT ON FUNCTION cadastros.portal_entrada_credencial_renomear(uuid, text, text, text) IS
  'Portal /config (0113): renomeia a credencial ativa do conector_id na empresa (nome de 1 a 80, sem espaço nas pontas; 23514 nome_invalido); sem a ativa na empresa = P0002 "credencial não encontrada" (não diz se o conector existe em outra). Mesmo nome = nada muda e não audita; senão audita cadastros.entrada.credencial.renomear com conector_id e o nome antes e depois. Devolve {conector_id, nome}. MXS01, MXS13, P0002, MXC04 (empresa_inativa | modulo_desligado). Só macuxierp_config. T-0166.';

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
      SELECT jsonb_agg(jsonb_build_object('conector_id', c.conector_id, 'prefixo', c.chave_prefixo, 'nome', c.nome,
          'criada_em', plataforma.instante_iso(c.created_at), 'revogada_em', plataforma.instante_iso(c.revogada_em),
          'ultimo_uso_em', plataforma.instante_iso(c.ultimo_uso_em))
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
    -- LIMITE_LOTES_PORTAL_ENTRADA = 50, do mais novo para o mais antigo
    'lotes', coalesce((
      SELECT jsonb_agg(jsonb_build_object('lote_id', l.id, 'entidade', l.entidade, 'modo', l.modo, 'status', l.estado,
          'recebidos', l.recebidos, 'com_erro', l.com_erro, 'recebido_em', plataforma.instante_iso(l.created_at),
          'concluido_em', plataforma.instante_iso(l.concluido_em))
        ORDER BY l.created_at DESC, l.id DESC)
      FROM (SELECT * FROM cadastros.entrada_lote z WHERE z.tenant_id = v_t AND z.deleted_at IS NULL
             ORDER BY z.created_at DESC, z.id DESC LIMIT 50) l), '[]'::jsonb));
END $$;
COMMENT ON FUNCTION cadastros.portal_entrada_ler(uuid) IS
  'Portal /config (0071; nome na 0113): o PortalEntradaLeitura do SDK da empresa visível: credenciais (a linha mais nova de cada conector_id, até 20, sem HMAC: conector_id, prefixo, nome, criada_em, revogada_em, ultimo_uso_em), ultimo_sinal ({conector_id, em, versao_conector} | null) e os 50 lotes mais novos (lote_id, entidade, modo, status, recebidos, com_erro, recebido_em, concluido_em). Sem trava nem auditoria. MXS01, P0002. Só macuxierp_config. T-0057, T-0166.';

-- ---------------------------------------------------------------------------------------------------------------
-- 6. Privilégios: nada para PUBLIC; as funções do portal só para o macuxierp_config; as internas para ninguém.
-- ---------------------------------------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION integracao_fdv.credencial_herdar_nome(), cadastros.entrada_credencial_herdar_nome(),
  plataforma.portal_nome_integracao(text),
  integracao_fdv.portal_credencial_renomear(uuid, uuid, text, text),
  integracao_fdv.portal_credencial_revogar(uuid, uuid, text),
  cadastros.portal_entrada_credencial_renomear(uuid, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION integracao_fdv.portal_credencial_renomear(uuid, uuid, text, text),
  integracao_fdv.portal_credencial_revogar(uuid, uuid, text),
  cadastros.portal_entrada_credencial_renomear(uuid, text, text, text) TO macuxierp_config;
