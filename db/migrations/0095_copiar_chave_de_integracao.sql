-- 0095 — "Copiar chave" nas chaves de integração do /config (T-0143, RN-CORE-42, ADR 0024 §5; decisões do Alexandre de
-- 30/11/2026: "K1 sim", "K2 a / V1 b"). Aditiva e reexecutável: ADD COLUMN IF NOT EXISTS, CHECK nomeada só quando
-- falta, CREATE OR REPLACE nas funções (a assinatura antiga do definir vira invólucro), DROP TRIGGER IF EXISTS +
-- CREATE TRIGGER, COMMENT ON e REVOKE/GRANT. A API anterior roda sobre ela: chama o definir de 5 argumentos, que grava
-- o cifrado nulo (a chave fica sem cópia, como hoje), e não conhece as funções de copiar.
-- O porquê, o rollback e os testes: docs/banco/README.md, seção "Copiar chave de integração (0095)".
--
-- Contrato com a API (nomes e assinaturas fixos da ADR 0024 §5):
--   cadastros.entrada_credencial: + chave_cifrada bytea NULL (> 28 bytes; nonce 12 + cifrado + tag 16, AES-256-GCM com a
--     subchave entrada.credencial.copia@v1 e AAD = tenant_id), + chave_mestra_versao integer NOT NULL DEFAULT 1;
--     CHECK entrada_credencial_cifrada_so_da_ativa (o cifrado só existe na credencial ativa).
--   cadastros.portal_entrada_credencial_definir(p_tenant uuid, p_conector_id text, p_chave_hmac bytea,
--     p_chave_prefixo text, p_chave_cifrada bytea, p_chave_mestra_versao integer, p_request_id text) RETURNS jsonb
--   cadastros.portal_entrada_credencial_definir(uuid, text, bytea, text, text): invólucro (cifrado nulo, versão 1)
--   cadastros.portal_entrada_credencial_copiar(p_tenant uuid, p_conector_id text, p_request_id text)
--     RETURNS TABLE (conector_id text, chave_cifrada bytea, chave_mestra_versao integer)
--   integracao_fdv.portal_credencial_copiar(p_tenant uuid, p_request_id text)
--     RETURNS TABLE (credencial_id uuid, chave_cifrada bytea, chave_mestra_versao integer)
--   Todas SECURITY DEFINER, EXECUTE só do macuxierp_config. Nenhum papel ganha SELECT no cifrado.
--
-- SQLSTATE (a API traduz):
--   MXS01 sem sessão do /config; MXS13 perfil Consulta (consulta_equipe)                         → 401 / 403
--   MXC04 empresa fora de ativo ou sem a licença do cadastros (definir e copiar da /entrada)         → 409 / 403
--   P0002 empresa ou credencial ativa não encontrada (copiar da /entrada)                            → 404
--   MXI01 sem credencial ativa do FDV (copiar do FDV)                                                → 409
--   23514 cifrado_invalido (definir: cifrado com 28 bytes ou menos), mais os da 0071                → 400
--   42501 gravar cifrado novo por UPDATE (gatilho; erro de programação)                              → 500
--   Copiar da /entrada com o cifrado nulo devolve a linha com chave_cifrada NULL e não audita (a API responde 422
--   RN-CORE-42 "Troque uma vez para poder copiar depois.").

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------
-- /entrada: colunas e CHECKs. As linhas que já existem ficam com o cifrado nulo (cópia = 422 até a próxima troca).
-- ---------------------------------------------------------------------------------------------------------------
ALTER TABLE cadastros.entrada_credencial
  ADD COLUMN IF NOT EXISTS chave_cifrada bytea
    CONSTRAINT entrada_credencial_chave_cifrada_check CHECK (chave_cifrada IS NULL OR length(chave_cifrada) > 28),
  ADD COLUMN IF NOT EXISTS chave_mestra_versao integer NOT NULL DEFAULT 1
    CONSTRAINT entrada_credencial_chave_mestra_versao_check CHECK (chave_mestra_versao >= 1);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'cadastros.entrada_credencial'::regclass
                 AND conname = 'entrada_credencial_cifrada_so_da_ativa') THEN
    ALTER TABLE cadastros.entrada_credencial ADD CONSTRAINT entrada_credencial_cifrada_so_da_ativa
      CHECK (chave_cifrada IS NULL OR (substituida_em IS NULL AND revogada_em IS NULL AND deleted_at IS NULL));
  END IF;
END $$;

COMMENT ON COLUMN cadastros.entrada_credencial.chave_cifrada IS
  'Cópia cifrada da chave (0095, ADR 0024 §2): AES-256-GCM com a subchave entrada.credencial.copia@v1 da MACUXIERP_CHAVE_INTEGRACAO (secret do servidor, nunca no banco), AAD = tenant_id, formato nonce(12) + cifrado + tag(16). Nasce no INSERT e só pode ser anulada; trocar, revogar ou excluir anula na mesma transação. Nula = criada antes da regra ou sem chave mestra (cópia = 422 RN-CORE-42). Nenhum papel lê a coluna: só a portal_entrada_credencial_copiar. A autenticação continua só pelo chave_hmac. T-0143.';
COMMENT ON COLUMN cadastros.entrada_credencial.chave_mestra_versao IS
  'Versão da chave mestra usada no chave_cifrada (0095, ADR 0024 §2); 1 hoje. T-0143.';

-- ---------------------------------------------------------------------------------------------------------------
-- /entrada: gatilhos. O cifrado nasce no INSERT e só pode ser anulado; sair (trocar, revogar, excluir) anula.
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION cadastros.entrada_cifrada_so_anula() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  IF NEW.chave_cifrada IS NOT NULL AND NEW.chave_cifrada IS DISTINCT FROM OLD.chave_cifrada THEN
    RAISE EXCEPTION 'cadastros.entrada_credencial: o cifrado só pode ser anulado (troca = credencial nova)'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
COMMENT ON FUNCTION cadastros.entrada_cifrada_so_anula() IS
  'Gatilho (0095): recusa (42501) gravar valor novo não nulo em cadastros.entrada_credencial.chave_cifrada por UPDATE; o cifrado nasce no INSERT e só pode ser anulado. ADR 0024 §5. T-0143.';
DROP TRIGGER IF EXISTS entrada_cifrada_so_anula ON cadastros.entrada_credencial;
CREATE TRIGGER entrada_cifrada_so_anula BEFORE UPDATE OF chave_cifrada ON cadastros.entrada_credencial
  FOR EACH ROW EXECUTE FUNCTION cadastros.entrada_cifrada_so_anula();

CREATE OR REPLACE FUNCTION cadastros.entrada_cifrada_anula_ao_sair() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  IF NEW.substituida_em IS NOT NULL OR NEW.revogada_em IS NOT NULL OR NEW.deleted_at IS NOT NULL THEN
    NEW.chave_cifrada := NULL;
  END IF;
  RETURN NEW;
END $$;
COMMENT ON FUNCTION cadastros.entrada_cifrada_anula_ao_sair() IS
  'Gatilho (0095): com substituida_em, revogada_em ou deleted_at não nulo, anula o chave_cifrada da mesma linha, na mesma transação (vale em todo caminho: definir, invólucro de 5 argumentos, revogar, exclusão). ADR 0024 §2.7. T-0143.';
DROP TRIGGER IF EXISTS entrada_cifrada_anula_ao_sair ON cadastros.entrada_credencial;
CREATE TRIGGER entrada_cifrada_anula_ao_sair
  BEFORE UPDATE OF substituida_em, revogada_em, deleted_at ON cadastros.entrada_credencial
  FOR EACH ROW EXECUTE FUNCTION cadastros.entrada_cifrada_anula_ao_sair();

-- ---------------------------------------------------------------------------------------------------------------
-- /entrada: definir com o cifrado (7 argumentos) e o invólucro de 5 (rollback da API).
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION cadastros.portal_entrada_credencial_definir(p_tenant uuid, p_conector_id text,
  p_chave_hmac bytea, p_chave_prefixo text, p_chave_cifrada bytea, p_chave_mestra_versao integer, p_request_id text)
  RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  v_t uuid := plataforma.portal_empresa_licenciada(p_tenant, 'cadastros');
  v_ant cadastros.entrada_credencial;
  v_nova cadastros.entrada_credencial;
BEGIN
  IF p_conector_id IS NULL OR p_conector_id !~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$' THEN
    RAISE EXCEPTION 'conector_id fora do formato' USING ERRCODE = 'check_violation', DETAIL = 'conector_id_invalido';
  END IF;
  IF p_chave_hmac IS NULL OR length(p_chave_hmac) <> 32 THEN
    RAISE EXCEPTION 'HMAC da chave fora do formato (32 bytes)' USING ERRCODE = 'check_violation',
      DETAIL = 'hmac_invalido';
  END IF;
  IF p_chave_prefixo IS NULL OR p_chave_prefixo !~ '^[A-Za-z0-9_-]{8}$' THEN
    RAISE EXCEPTION 'prefixo da chave fora do formato' USING ERRCODE = 'check_violation', DETAIL = 'prefixo_invalido';
  END IF;
  -- nulo = servidor sem chave mestra (a credencial nasce sem cópia)
  IF p_chave_cifrada IS NOT NULL AND length(p_chave_cifrada) <= 28 THEN
    RAISE EXCEPTION 'cifrado da chave fora do formato (mais de 28 bytes)' USING ERRCODE = 'check_violation',
      DETAIL = 'cifrado_invalido';
  END IF;

  -- serializa o uso do conector_id na plataforma (criar ou trocar ao mesmo tempo, na mesma ou em outra empresa)
  PERFORM pg_advisory_xact_lock(hashtextextended('cadastros.entrada_credencial/' || p_conector_id, 0));

  -- o conector_id fica preso à empresa que o usou primeiro (inclusive em credencial substituída ou revogada)
  IF EXISTS (SELECT 1 FROM cadastros.entrada_credencial x
              WHERE x.conector_id = p_conector_id AND x.tenant_id <> v_t) THEN
    RAISE EXCEPTION 'conector_id já usado em outra empresa' USING ERRCODE = 'check_violation',
      DETAIL = 'conector_em_uso';
  END IF;

  SELECT * INTO v_ant FROM cadastros.entrada_credencial x
   WHERE x.tenant_id = v_t AND x.conector_id = p_conector_id AND x.substituida_em IS NULL AND x.revogada_em IS NULL
     AND x.deleted_at IS NULL
   FOR UPDATE;
  -- a anterior sai antes da nova entrar (uma ativa por conector_id); o gatilho anula o cifrado dela
  IF v_ant.id IS NOT NULL THEN
    UPDATE cadastros.entrada_credencial SET substituida_em = now() WHERE tenant_id = v_t AND id = v_ant.id;
  END IF;
  INSERT INTO cadastros.entrada_credencial (tenant_id, conector_id, chave_hmac, chave_prefixo, chave_cifrada,
    chave_mestra_versao)
  VALUES (v_t, p_conector_id, p_chave_hmac, p_chave_prefixo, p_chave_cifrada, coalesce(p_chave_mestra_versao, 1))
  RETURNING * INTO v_nova;

  PERFORM plataforma.auditar_superadmin(v_t, v_sa,
    CASE WHEN v_ant.id IS NULL THEN 'cadastros.entrada.credencial.criar' ELSE 'cadastros.entrada.credencial.trocar' END,
    'entrada_credencial', v_nova.id,
    CASE WHEN v_ant.id IS NULL THEN NULL ELSE jsonb_build_object('conector_id', v_ant.conector_id) END,
    jsonb_build_object('conector_id', p_conector_id),
    p_request_id);

  RETURN jsonb_build_object('conector_id', v_nova.conector_id, 'prefixo', v_nova.chave_prefixo,
    'criada_em', plataforma.instante_iso(v_nova.created_at));
END $$;
COMMENT ON FUNCTION cadastros.portal_entrada_credencial_definir(uuid, text, bytea, text, bytea, integer, text) IS
  'Portal /config (0095, ADR 0024 §5; base 0071): cria ou troca a credencial do conector_id com o HMAC-SHA256(pepper, chave) (32 bytes), o prefixo (8 base64url) e o cifrado da chave para a cópia (AES-256-GCM, subchave entrada.credencial.copia@v1; NULL = servidor sem chave mestra; não nulo com 28 bytes ou menos = 23514 cifrado_invalido); p_chave_mestra_versao NULL = 1. Na troca, a ativa sai na hora (substituida_em) e o gatilho anula o cifrado dela. Retorno, erros e auditoria iguais aos da 0071 (a auditoria nunca leva o HMAC, o cifrado nem o prefixo). MXS01, MXS13, P0002, MXC04, 23514. Só macuxierp_config. T-0143.';

CREATE OR REPLACE FUNCTION cadastros.portal_entrada_credencial_definir(p_tenant uuid, p_conector_id text,
  p_chave_hmac bytea, p_chave_prefixo text, p_request_id text) RETURNS jsonb
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  SELECT cadastros.portal_entrada_credencial_definir(p_tenant, p_conector_id, p_chave_hmac, p_chave_prefixo,
    NULL::bytea, 1, p_request_id)
$$;
COMMENT ON FUNCTION cadastros.portal_entrada_credencial_definir(uuid, text, bytea, text, text) IS
  'Portal /config (0071; invólucro desde a 0095, ADR 0024 §5.4): a assinatura da API anterior à T-0143, para o rollback da API sem desfazer a migração. Chama a de 7 argumentos com o cifrado nulo e a versão 1: a credencial nasce sem cópia (copiar = 422 RN-CORE-42 até a próxima troca pela API nova). Mesmo retorno, erros e auditoria. Só macuxierp_config. T-0057, T-0143.';

-- ---------------------------------------------------------------------------------------------------------------
-- /entrada: copiar (o único jeito de ler o cifrado).
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION cadastros.portal_entrada_credencial_copiar(p_tenant uuid, p_conector_id text,
  p_request_id text)
  RETURNS TABLE (conector_id text, chave_cifrada bytea, chave_mestra_versao integer)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_sa uuid := plataforma.exigir_superadmin();
  v_t uuid := plataforma.portal_empresa_licenciada(p_tenant, 'cadastros');
  v_c cadastros.entrada_credencial;
BEGIN
  SELECT * INTO v_c FROM cadastros.entrada_credencial x
   WHERE x.tenant_id = v_t AND x.conector_id = p_conector_id AND x.substituida_em IS NULL AND x.revogada_em IS NULL
     AND x.deleted_at IS NULL
   FOR SHARE;
  IF v_c.id IS NULL THEN
    RAISE EXCEPTION 'credencial não encontrada' USING ERRCODE = 'no_data_found';
  END IF;
  -- cifrado nulo (criada antes da regra ou sem chave mestra): devolve a linha sem auditar; a API responde 422
  IF v_c.chave_cifrada IS NOT NULL THEN
    PERFORM plataforma.auditar_superadmin(v_t, v_sa, 'cadastros.entrada.credencial.copiar', 'entrada_credencial',
      v_c.id, NULL, jsonb_build_object('conector_id', v_c.conector_id), p_request_id);
  END IF;
  conector_id := v_c.conector_id;
  chave_cifrada := v_c.chave_cifrada;
  chave_mestra_versao := v_c.chave_mestra_versao;
  RETURN NEXT;
END $$;
COMMENT ON FUNCTION cadastros.portal_entrada_credencial_copiar(uuid, text, text) IS
  'Portal /config (0095, ADR 0024 §5.6): o único caminho de leitura do cadastros.entrada_credencial.chave_cifrada. Lê a credencial ativa do conector_id na empresa licenciada com FOR SHARE (sem ela, P0002 "credencial não encontrada") e devolve uma linha {conector_id, chave_cifrada, chave_mestra_versao}. Com o cifrado, audita cadastros.entrada.credencial.copiar (entidade entrada_credencial, antes NULL, depois {conector_id}, sem o valor, o cifrado nem o prefixo); com o cifrado nulo, devolve a linha sem auditar (a API responde 422 RN-CORE-42). A API decifra e responde com cache-control: no-store. MXS01, MXS13, P0002, MXC04. Só macuxierp_config. T-0143.';

-- ---------------------------------------------------------------------------------------------------------------
-- FDV: a substituída perde o cifrado na hora (antes o worker o anulava depois de 7 dias) e o portal copia a ativa.
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION integracao_fdv.credencial_anula_ao_sair() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  IF NEW.substituida_em IS NOT NULL THEN
    NEW.chave_cifrada := NULL;
  END IF;
  RETURN NEW;
END $$;
COMMENT ON FUNCTION integracao_fdv.credencial_anula_ao_sair() IS
  'Gatilho (0095): com substituida_em não nulo, anula o chave_cifrada da mesma linha de integracao_fdv.credencial, na mesma transação (a CHECK credencial_chave_so_da_substituida da 0007 permite). O worker só lê a ativa. ADR 0024 §2.7. T-0143.';
DROP TRIGGER IF EXISTS credencial_anula_ao_sair ON integracao_fdv.credencial;
CREATE TRIGGER credencial_anula_ao_sair BEFORE UPDATE OF substituida_em ON integracao_fdv.credencial
  FOR EACH ROW EXECUTE FUNCTION integracao_fdv.credencial_anula_ao_sair();

-- Ajuste único (reexecutável: não acha nada na segunda vez): as substituídas que ainda guardam o cifrado.
UPDATE integracao_fdv.credencial SET chave_cifrada = NULL
 WHERE chave_cifrada IS NOT NULL AND substituida_em IS NOT NULL;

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
COMMENT ON FUNCTION integracao_fdv.portal_credencial_copiar(uuid, text) IS
  'Portal /config (0095, ADR 0024 §5.8): o único caminho do portal até o integracao_fdv.credencial.chave_cifrada (cifrado com a MACUXIERP_CHAVE_INTEGRACAO crua, AAD = tenant_id, como o worker abre). Empresa visível (portal_empresa sem escrita, a mesma visibilidade do portal_ler; senão P0002); lê a credencial ativa com FOR SHARE (sem ela, MXI01), audita integracao-fdv.credencial.copiar (entidade credencial, antes NULL, depois {conector_id, ambiente}, sem o valor, o cifrado nem o prefixo) e devolve {credencial_id, chave_cifrada, chave_mestra_versao}. MXS01, MXS13, P0002, MXI01. Só macuxierp_config. T-0143.';

-- ---------------------------------------------------------------------------------------------------------------
-- Privilégios. Nada para PUBLIC; EXECUTE só do macuxierp_config nas do portal. O invólucro de 5 argumentos mantém o
-- GRANT da 0071 (CREATE OR REPLACE não muda a ACL). Nenhum GRANT de tabela muda: o SELECT de coluna do macuxierp_app
-- na entrada_credencial (0071) não inclui chave_cifrada nem chave_mestra_versao; o macuxierp_config segue sem
-- privilégio nas duas tabelas; o worker segue sem a entrada_credencial e com o que já tinha na integracao_fdv.credencial.
-- ---------------------------------------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION cadastros.entrada_cifrada_so_anula(), cadastros.entrada_cifrada_anula_ao_sair(),
  integracao_fdv.credencial_anula_ao_sair(),
  cadastros.portal_entrada_credencial_definir(uuid, text, bytea, text, bytea, integer, text),
  cadastros.portal_entrada_credencial_copiar(uuid, text, text),
  integracao_fdv.portal_credencial_copiar(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cadastros.portal_entrada_credencial_definir(uuid, text, bytea, text, bytea, integer, text),
  cadastros.portal_entrada_credencial_copiar(uuid, text, text),
  integracao_fdv.portal_credencial_copiar(uuid, text) TO macuxierp_config;

-- ---------------------------------------------------------------------------------------------------------------
-- Rollback (numa transação, depois de tirar a API da T-0143; a API anterior já roda sobre a 0095 sem ele):
--   DROP FUNCTION IF EXISTS cadastros.portal_entrada_credencial_copiar(uuid, text, text),
--     integracao_fdv.portal_credencial_copiar(uuid, text);
--   reaplicar a cadastros.portal_entrada_credencial_definir(uuid, text, bytea, text, text) da 0071, com o COMMENT;
--   DROP FUNCTION IF EXISTS cadastros.portal_entrada_credencial_definir(uuid, text, bytea, text, bytea, integer, text);
--   Os gatilhos, as colunas e a CHECK podem ficar (a API anterior não os lê; anular o cifrado na saída só reduz o que
--   fica guardado). O cifrado anulado das substituídas do FDV não volta (ninguém o lia).
-- ---------------------------------------------------------------------------------------------------------------
