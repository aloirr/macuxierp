-- 0134 — Fase 3 (T-0227 e T-0228): SUFRAMA completo (ZFM/ALC, desoneração ICMS, PIN-e/Vistoria) e Reforma
-- Tributária IBS/CBS (crédito presumido ZFM gIBSCredPres/gCBSCredPres, tributação monofásica gIBSCBSMono e
-- diferimento gDif — NT 2025.002-RTC / LC 214/2025).
-- Aditiva, reexecutável e compatível com DBaaS sem superusuário. ZERO float/double precision/numeric.
--
-- T-0227 (ADR 0031, RN-FIS-07):
--   - cadastros.cliente: inscricao_suframa (8–9 dígitos), suframa_ativo (boolean), suframa_validado_em (timestamptz).
--   - faturamento.nota: v_icms_deson_centavos (bigint >= 0), mot_des_icms (text), pin_suframa (9 dígitos),
--     suframa_status (ciclo PIN-e/Vistoria), suframa_validado_em (timestamptz); atualização controlada pós-autorização
--     apenas dos campos de rastreamento SUFRAMA em faturamento.nota_antes_alterar().
--   - fiscal.regra_tributaria e fiscal.regra_base (paridade 0082): suframa_desoneracao, mot_des_icms, ind_deduz_deson.
--
-- T-0228 (ADR 0032, RN-FIS-08):
--   - fiscal.regra_tributaria e fiscal.regra_base (paridade 0082): c_cred_pres (2 dígitos), p_cred_pres_ibs_bp (0..10000),
--     p_cred_pres_cbs_bp (0..10000), cred_pres_cond_sus (boolean), p_dif_ibs_bp (0..10000), p_dif_cbs_bp (0..10000),
--     ad_rem_ibs_escala4 (bigint >= 0), ad_rem_cbs_escala4 (bigint >= 0).

SET LOCAL lock_timeout = '5s';

-- =====================================================================================================================
-- 1. cadastros.cliente — inscrição SUFRAMA (ISUF 8–9 dígitos) e status de regularidade (T-0227, ADR 0031)
-- =====================================================================================================================

ALTER TABLE cadastros.cliente ADD COLUMN IF NOT EXISTS inscricao_suframa text;
ALTER TABLE cadastros.cliente ADD COLUMN IF NOT EXISTS suframa_ativo boolean NOT NULL DEFAULT false;
ALTER TABLE cadastros.cliente ADD COLUMN IF NOT EXISTS suframa_validado_em timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'cadastros.cliente'::regclass AND conname = 'cliente_inscricao_suframa_0134_ck'
  ) THEN
    ALTER TABLE cadastros.cliente
      ADD CONSTRAINT cliente_inscricao_suframa_0134_ck
      CHECK (inscricao_suframa IS NULL OR inscricao_suframa ~ '^[0-9]{8,9}$');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'cadastros.cliente'::regclass AND conname = 'cliente_suframa_ativo_exige_isuf_0134_ck'
  ) THEN
    ALTER TABLE cadastros.cliente
      ADD CONSTRAINT cliente_suframa_ativo_exige_isuf_0134_ck
      CHECK (NOT suframa_ativo OR inscricao_suframa IS NOT NULL);
  END IF;
END $$;

COMMENT ON COLUMN cadastros.cliente.inscricao_suframa IS
  'Inscrição na SUFRAMA (ISUF, 8 ou 9 dígitos numéricos com dígito verificador; 0134, T-0227, ADR 0031).';
COMMENT ON COLUMN cadastros.cliente.suframa_ativo IS
  'Indica se o cliente possui situação cadastral regular/habilitada na SUFRAMA para fruição de incentivos ZFM/ALC (0134, T-0227).';
COMMENT ON COLUMN cadastros.cliente.suframa_validado_em IS
  'Data/hora UTC da última verificação de regularidade da inscrição SUFRAMA (0134, T-0227).';

-- =====================================================================================================================
-- 2. faturamento.nota — desoneração ICMS (vICMSDeson, motDesICMS) e rastreamento PIN-e/Vistoria SUFRAMA (T-0227)
-- =====================================================================================================================

ALTER TABLE faturamento.nota ADD COLUMN IF NOT EXISTS v_icms_deson_centavos bigint NOT NULL DEFAULT 0;
ALTER TABLE faturamento.nota ADD COLUMN IF NOT EXISTS mot_des_icms text;
ALTER TABLE faturamento.nota ADD COLUMN IF NOT EXISTS pin_suframa text;
ALTER TABLE faturamento.nota ADD COLUMN IF NOT EXISTS suframa_status text;
ALTER TABLE faturamento.nota ADD COLUMN IF NOT EXISTS suframa_validado_em timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'faturamento.nota'::regclass AND conname = 'nota_v_icms_deson_0134_ck'
  ) THEN
    ALTER TABLE faturamento.nota
      ADD CONSTRAINT nota_v_icms_deson_0134_ck CHECK (v_icms_deson_centavos >= 0);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'faturamento.nota'::regclass AND conname = 'nota_mot_des_icms_0134_ck'
  ) THEN
    ALTER TABLE faturamento.nota
      ADD CONSTRAINT nota_mot_des_icms_0134_ck CHECK (
        mot_des_icms IS NULL
        OR mot_des_icms IN ('1', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '16', '90')
      );
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'faturamento.nota'::regclass AND conname = 'nota_deson_motivo_coerente_0134_ck'
  ) THEN
    ALTER TABLE faturamento.nota
      ADD CONSTRAINT nota_deson_motivo_coerente_0134_ck CHECK (
        v_icms_deson_centavos = 0 OR mot_des_icms IS NOT NULL
      );
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'faturamento.nota'::regclass AND conname = 'nota_pin_suframa_0134_ck'
  ) THEN
    ALTER TABLE faturamento.nota
      ADD CONSTRAINT nota_pin_suframa_0134_ck CHECK (pin_suframa IS NULL OR pin_suframa ~ '^[0-9]{9}$');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'faturamento.nota'::regclass AND conname = 'nota_suframa_status_0134_ck'
  ) THEN
    ALTER TABLE faturamento.nota
      ADD CONSTRAINT nota_suframa_status_0134_ck CHECK (
        suframa_status IS NULL
        OR suframa_status IN ('nao_aplicavel', 'pendente_pin', 'pin_gerado', 'vistoriado', 'internalizado', 'rejeitado')
      );
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS nota_suframa_status_idx
  ON faturamento.nota (tenant_id, suframa_status, emitida_em DESC)
  WHERE deleted_at IS NULL AND suframa_status IS NOT NULL;

COMMENT ON COLUMN faturamento.nota.v_icms_deson_centavos IS
  'Valor total do ICMS desonerado (ICMSTot.vICMSDeson) em centavos inteiros (0134, T-0227, ADR 0031).';
COMMENT ON COLUMN faturamento.nota.mot_des_icms IS
  'Motivo predominante da desoneração do ICMS na NF-e (7 = SUFRAMA; 0134, T-0227, ADR 0031).';
COMMENT ON COLUMN faturamento.nota.pin_suframa IS
  'Protocolo de Ingresso de Mercadoria Nacional (PIN-e SUFRAMA, 9 dígitos; 0134, T-0227, ADR 0031).';
COMMENT ON COLUMN faturamento.nota.suframa_status IS
  'Situação do rastreamento PIN-e/Vistoria SUFRAMA: nao_aplicavel, pendente_pin, pin_gerado, vistoriado, internalizado ou rejeitado (0134, T-0227).';
COMMENT ON COLUMN faturamento.nota.suframa_validado_em IS
  'Data/hora UTC da confirmação/vistoria ou validação do PIN-e SUFRAMA (0134, T-0227).';

-- UPDATE da nota: preserva 100% da 0032 (EPEC/contingência e imutabilidade fiscal RN-FAT-02), liberando em
-- 'autorizada' apenas os 3 campos operacionais de rastreamento PIN-e/Vistoria SUFRAMA (que ocorrem após autorização
-- da NF-e na SEFAZ). v_icms_deson_centavos e mot_des_icms permanecem estritamente imutáveis após autorização.
CREATE OR REPLACE FUNCTION faturamento.nota_antes_alterar() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  velho jsonb := to_jsonb(OLD);
  novo jsonb := to_jsonb(NEW);
  fixos text[] := ARRAY['id', 'tenant_id', 'filial_id', 'ambiente', 'modelo', 'serie', 'idempotencia_chave',
    'pedido_id', 'created_at'];
  retorno text[] := ARRAY['status', 'updated_at', 'c_stat', 'x_motivo', 'recibo', 'protocolo', 'autorizada_em'];
  contingencia text[] := ARRAY['tipo_emissao', 'chave_acesso', 'c_nf', 'contingencia_em', 'contingencia_justificativa',
    'emitida_em'];
  epec text[] := ARRAY['epec_protocolo', 'epec_autorizada_em'];
  autorizada text[] := ARRAY['status', 'updated_at', 'cancelada_em', 'pin_suframa', 'suframa_status', 'suframa_validado_em'];
  -- EPEC entra só com a nota indo a (ou já em) emitida_contingencia; "uma vez" fica com a trava logo abaixo.
  epec_aqui text[] := CASE WHEN NEW.status = 'emitida_contingencia' THEN epec ELSE '{}'::text[] END;
  k text;
BEGIN
  FOREACH k IN ARRAY fixos LOOP
    IF velho -> k IS DISTINCT FROM novo -> k THEN
      RAISE EXCEPTION 'RN-FAT-01/04: % da nota não muda', k USING ERRCODE = 'insufficient_privilege';
    END IF;
  END LOOP;
  -- RN-FAT-08 e regra 7: o EPEC gravado não muda nem volta a nulo, em nenhum status.
  IF OLD.epec_protocolo IS NOT NULL THEN
    k := CASE WHEN NEW.epec_protocolo IS DISTINCT FROM OLD.epec_protocolo THEN 'epec_protocolo'
              WHEN NEW.epec_autorizada_em IS DISTINCT FROM OLD.epec_autorizada_em THEN 'epec_autorizada_em' END;
    IF k IS NOT NULL THEN
      RAISE EXCEPTION 'RN-FAT-08: o EPEC autorizado não muda (% recusado)', k USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  IF OLD.numero IS NOT NULL AND NEW.numero IS DISTINCT FROM OLD.numero THEN
    RAISE EXCEPTION 'RN-FAT-01/07: numero da nota não muda' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.numero IS NULL AND NEW.numero IS NOT NULL THEN
    PERFORM faturamento.conferir_reservado(NEW);
  END IF;
  IF NEW.deleted_at IS DISTINCT FROM OLD.deleted_at
     AND (OLD.status <> 'rascunho' OR NEW.numero IS NOT NULL OR OLD.deleted_at IS NOT NULL) THEN
    RAISE EXCEPTION 'RN-FAT-01: só o rascunho sem número é excluído' USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF OLD.status = 'em_autorizacao' THEN
    k := faturamento.coluna_alterada(velho, novo,
      retorno || epec_aqui || CASE WHEN NEW.status = 'emitida_contingencia' THEN contingencia ELSE '{}'::text[] END);
    IF k IS NOT NULL THEN
      RAISE EXCEPTION 'RN-FAT-02: nota em autorização só recebe o retorno da SEFAZ (% recusado)', k
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSIF OLD.status = 'emitida_contingencia' THEN
    k := faturamento.coluna_alterada(velho, novo, retorno || epec_aqui);
    IF k IS NOT NULL THEN
      RAISE EXCEPTION 'RN-FAT-05: nota emitida em contingência só recebe o retorno da SEFAZ (% recusado)', k
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSIF OLD.status IN ('autorizada_guarda_pendente', 'autorizada') THEN
    k := faturamento.coluna_alterada(velho, novo, autorizada);
    IF k IS NOT NULL THEN
      RAISE EXCEPTION 'RN-FAT-02: nota % nunca é editada, só evento (% recusado)', OLD.status, k
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSIF OLD.status IN ('cancelada', 'denegada', 'inutilizada') THEN
    k := faturamento.coluna_alterada(velho, novo, ARRAY['updated_at']);
    IF k IS NOT NULL THEN
      RAISE EXCEPTION 'RN-FAT-02: nota % nunca é editada (% recusado)', OLD.status, k
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  -- RN-FAT-08: o EPEC entra só com a nota indo a (ou já em) emitida_contingencia, nunca no rascunho ou na rejeitada
  -- (senão a exceção da volta da EPEC na RN-FAT-05, abaixo, viraria atalho).
  IF OLD.epec_protocolo IS NULL AND NEW.epec_protocolo IS NOT NULL AND NEW.status <> 'emitida_contingencia' THEN
    RAISE EXCEPTION 'RN-FAT-08: o EPEC entra só com a nota em emitida_contingencia (% recusado)', NEW.status
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT ((OLD.status = 'rascunho' AND NEW.status IN ('em_autorizacao', 'emitida_contingencia'))
         OR (OLD.status = 'em_autorizacao' AND NEW.status IN ('autorizada_guarda_pendente', 'rejeitada', 'denegada',
              'emitida_contingencia'))
         OR (OLD.status = 'rejeitada' AND NEW.status IN ('em_autorizacao', 'emitida_contingencia', 'inutilizada'))
         OR (OLD.status = 'rascunho' AND NEW.status = 'inutilizada' AND NEW.numero IS NOT NULL)
         OR (OLD.status = 'emitida_contingencia' AND NEW.status = 'em_autorizacao')
         OR (OLD.status = 'autorizada_guarda_pendente' AND NEW.status = 'autorizada')
         OR (OLD.status = 'autorizada' AND NEW.status = 'cancelada')) THEN
      RAISE EXCEPTION 'RN-FAT-02: transição de % para % recusada', OLD.status, NEW.status
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status = 'autorizada' AND NOT EXISTS (SELECT 1 FROM faturamento.nota_xml x
        WHERE x.tenant_id = NEW.tenant_id AND x.nota_id = NEW.id AND x.tipo = 'nfe_autorizada') THEN
      RAISE EXCEPTION 'RN-FAT-03: a nota só fica autorizada com o XML guardado (guarda pendente)'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status = 'cancelada' AND NOT EXISTS (SELECT 1 FROM faturamento.nota_evento e
        WHERE e.tenant_id = NEW.tenant_id AND e.nota_id = NEW.id AND e.tipo = 'cancelamento'
          AND e.status = 'registrado') THEN
      RAISE EXCEPTION 'RN-FAT-02: cancelamento só pelo evento registrado' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status = 'inutilizada' AND NOT faturamento.numero_inutilizado(NEW.tenant_id, NEW.filial_id, NEW.ambiente,
        NEW.modelo, NEW.serie, NEW.numero, true) THEN
      RAISE EXCEPTION 'RN-FAT-01: inutilizada só com a inutilização registrada da faixa'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status IN ('em_autorizacao', 'emitida_contingencia') AND OLD.status IN ('rascunho', 'rejeitada') THEN
      IF faturamento.numero_inutilizado(NEW.tenant_id, NEW.filial_id, NEW.ambiente, NEW.modelo, NEW.serie,
          NEW.numero) THEN
        RAISE EXCEPTION 'RN-FAT-07: o número % está em inutilização; a nota não volta a ser enviada', NEW.numero
          USING ERRCODE = 'check_violation';
      END IF;
      IF NEW.ambiente <> faturamento.ambiente_da_filial(NEW.tenant_id, NEW.filial_id) THEN
        RAISE EXCEPTION 'RN-FAT-04: a nota é de % e a filial agora emite em %; crie outra nota', NEW.ambiente,
          faturamento.ambiente_da_filial(NEW.tenant_id, NEW.filial_id) USING ERRCODE = 'insufficient_privilege';
      END IF;
    END IF;
    IF NEW.tipo_emissao <> 1
       AND NOT (NEW.tipo_emissao = 4 AND OLD.epec_protocolo IS NOT NULL)
       AND (NEW.status = 'emitida_contingencia'
            OR (OLD.status IN ('rascunho', 'rejeitada') AND NEW.status = 'em_autorizacao'))
       AND NOT EXISTS (SELECT 1 FROM faturamento.contingencia c
         WHERE c.tenant_id = NEW.tenant_id AND c.filial_id = NEW.filial_id AND c.ambiente = NEW.ambiente
           AND c.fim_em IS NULL AND c.deleted_at IS NULL
           AND c.modalidade = CASE NEW.tipo_emissao WHEN 4 THEN 'epec' WHEN 6 THEN 'svc_an' WHEN 7 THEN 'svc_rs' END) THEN
      RAISE EXCEPTION 'RN-FAT-05: tpEmis % só com a contingência aberta da modalidade % na filial e no ambiente',
        NEW.tipo_emissao, CASE NEW.tipo_emissao WHEN 4 THEN 'epec' WHEN 6 THEN 'svc_an' WHEN 7 THEN 'svc_rs' END
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD.status = 'emitida_contingencia' AND NEW.status = 'em_autorizacao' AND NEW.tipo_emissao = 4
       AND NEW.epec_protocolo IS NULL THEN
      RAISE EXCEPTION 'RN-FAT-09: a nota EPEC volta a em_autorizacao só com o evento EPEC autorizado (epec_protocolo)'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- Leitura por coluna em faturamento.nota (sem PII, padrão 0013/0032):
GRANT SELECT (v_icms_deson_centavos, mot_des_icms, pin_suframa, suframa_status, suframa_validado_em)
  ON faturamento.nota TO macuxierp_leitura;

-- =====================================================================================================================
-- 3. fiscal.regra_tributaria e fiscal.regra_base — SUFRAMA (T-0227) e IBS/CBS ZFM/Monofásica/Diferimento (T-0228)
-- Paridade 100% obrigatória entre regra_tributaria e regra_base (mesmo nome, tipo, nulidade e padrão; 0082).
-- =====================================================================================================================

DO $$
DECLARE
  tbl text;
  prefixo text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['fiscal.regra_tributaria', 'fiscal.regra_base'] LOOP
    prefixo := replace(tbl, 'fiscal.', '');

    -- T-0227: desoneração ICMS SUFRAMA
    EXECUTE format('ALTER TABLE %s ADD COLUMN IF NOT EXISTS suframa_desoneracao boolean NOT NULL DEFAULT false', tbl);
    EXECUTE format('ALTER TABLE %s ADD COLUMN IF NOT EXISTS mot_des_icms text', tbl);
    EXECUTE format('ALTER TABLE %s ADD COLUMN IF NOT EXISTS ind_deduz_deson boolean NOT NULL DEFAULT true', tbl);

    -- T-0228: Reforma Tributária IBS/CBS — crédito presumido ZFM, diferimento (bps 0..10000) e monofásica (ad rem escala 4)
    EXECUTE format('ALTER TABLE %s ADD COLUMN IF NOT EXISTS c_cred_pres text', tbl);
    EXECUTE format('ALTER TABLE %s ADD COLUMN IF NOT EXISTS p_cred_pres_ibs_bp integer', tbl);
    EXECUTE format('ALTER TABLE %s ADD COLUMN IF NOT EXISTS p_cred_pres_cbs_bp integer', tbl);
    EXECUTE format('ALTER TABLE %s ADD COLUMN IF NOT EXISTS cred_pres_cond_sus boolean NOT NULL DEFAULT false', tbl);
    EXECUTE format('ALTER TABLE %s ADD COLUMN IF NOT EXISTS p_dif_ibs_bp integer', tbl);
    EXECUTE format('ALTER TABLE %s ADD COLUMN IF NOT EXISTS p_dif_cbs_bp integer', tbl);
    EXECUTE format('ALTER TABLE %s ADD COLUMN IF NOT EXISTS ad_rem_ibs_escala4 bigint', tbl);
    EXECUTE format('ALTER TABLE %s ADD COLUMN IF NOT EXISTS ad_rem_cbs_escala4 bigint', tbl);

    -- CHECKs nomeados e idempotentes
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = tbl::regclass AND conname = prefixo || '_mot_des_icms_0134_ck') THEN
      EXECUTE format(
        'ALTER TABLE %s ADD CONSTRAINT %I CHECK (mot_des_icms IS NULL OR mot_des_icms IN (''1'',''3'',''4'',''5'',''6'',''7'',''8'',''9'',''10'',''11'',''12'',''16'',''90''))',
        tbl, prefixo || '_mot_des_icms_0134_ck'
      );
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = tbl::regclass AND conname = prefixo || '_c_cred_pres_0134_ck') THEN
      EXECUTE format(
        'ALTER TABLE %s ADD CONSTRAINT %I CHECK (c_cred_pres IS NULL OR c_cred_pres ~ ''^[0-9]{2}$'')',
        tbl, prefixo || '_c_cred_pres_0134_ck'
      );
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = tbl::regclass AND conname = prefixo || '_p_cred_pres_ibs_0134_ck') THEN
      EXECUTE format(
        'ALTER TABLE %s ADD CONSTRAINT %I CHECK (p_cred_pres_ibs_bp IS NULL OR p_cred_pres_ibs_bp BETWEEN 0 AND 10000)',
        tbl, prefixo || '_p_cred_pres_ibs_0134_ck'
      );
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = tbl::regclass AND conname = prefixo || '_p_cred_pres_cbs_0134_ck') THEN
      EXECUTE format(
        'ALTER TABLE %s ADD CONSTRAINT %I CHECK (p_cred_pres_cbs_bp IS NULL OR p_cred_pres_cbs_bp BETWEEN 0 AND 10000)',
        tbl, prefixo || '_p_cred_pres_cbs_0134_ck'
      );
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = tbl::regclass AND conname = prefixo || '_p_dif_ibs_0134_ck') THEN
      EXECUTE format(
        'ALTER TABLE %s ADD CONSTRAINT %I CHECK (p_dif_ibs_bp IS NULL OR p_dif_ibs_bp BETWEEN 0 AND 10000)',
        tbl, prefixo || '_p_dif_ibs_0134_ck'
      );
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = tbl::regclass AND conname = prefixo || '_p_dif_cbs_0134_ck') THEN
      EXECUTE format(
        'ALTER TABLE %s ADD CONSTRAINT %I CHECK (p_dif_cbs_bp IS NULL OR p_dif_cbs_bp BETWEEN 0 AND 10000)',
        tbl, prefixo || '_p_dif_cbs_0134_ck'
      );
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = tbl::regclass AND conname = prefixo || '_ad_rem_ibs_0134_ck') THEN
      EXECUTE format(
        'ALTER TABLE %s ADD CONSTRAINT %I CHECK (ad_rem_ibs_escala4 IS NULL OR ad_rem_ibs_escala4 >= 0)',
        tbl, prefixo || '_ad_rem_ibs_0134_ck'
      );
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = tbl::regclass AND conname = prefixo || '_ad_rem_cbs_0134_ck') THEN
      EXECUTE format(
        'ALTER TABLE %s ADD CONSTRAINT %I CHECK (ad_rem_cbs_escala4 IS NULL OR ad_rem_cbs_escala4 >= 0)',
        tbl, prefixo || '_ad_rem_cbs_0134_ck'
      );
    END IF;
    -- Isolamento por tributo das colunas novas da Fase 3 (preserva *_so_o_tributo da 0013/0021/0082 intacto):
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = tbl::regclass AND conname = prefixo || '_fase3_so_o_tributo_0134_ck') THEN
      EXECUTE format(
        'ALTER TABLE %s ADD CONSTRAINT %I CHECK (tributo = ''icms'' OR (mot_des_icms IS NULL AND (tributo = ''ibs_cbs'' OR num_nonnulls(c_cred_pres, p_cred_pres_ibs_bp, p_cred_pres_cbs_bp, p_dif_ibs_bp, p_dif_cbs_bp, ad_rem_ibs_escala4, ad_rem_cbs_escala4) = 0)))',
        tbl, prefixo || '_fase3_so_o_tributo_0134_ck'
      );
    END IF;
  END LOOP;
END $$;

COMMENT ON COLUMN fiscal.regra_tributaria.suframa_desoneracao IS
  'Indica se a regra aplica desoneração de ICMS para ZFM/ALC sob controle da SUFRAMA (0134, T-0227, ADR 0031).';
COMMENT ON COLUMN fiscal.regra_tributaria.mot_des_icms IS
  'Motivo da desoneração do ICMS na NF-e (ex.: 7 = SUFRAMA; 0134, T-0227, ADR 0031).';
COMMENT ON COLUMN fiscal.regra_tributaria.ind_deduz_deson IS
  'Indica se vICMSDeson deduz do valor do item e total da NF-e (indDeduzDeson = 1; 0134, T-0227).';
COMMENT ON COLUMN fiscal.regra_tributaria.c_cred_pres IS
  'Código de classificação do crédito presumido IBS/CBS (TcCredPres, 2 dígitos; 0134, T-0228, ADR 0032).';
COMMENT ON COLUMN fiscal.regra_tributaria.p_cred_pres_ibs_bp IS
  'Alíquota de crédito presumido de IBS (ZFM/ALC) em pontos-base (0..10000; 10000 = 100,00%; 0134, T-0228).';
COMMENT ON COLUMN fiscal.regra_tributaria.p_cred_pres_cbs_bp IS
  'Alíquota de crédito presumido de CBS (ZFM/ALC) em pontos-base (0..10000; 10000 = 100,00%; 0134, T-0228).';
COMMENT ON COLUMN fiscal.regra_tributaria.cred_pres_cond_sus IS
  'Indica condição suspensiva no crédito presumido (emite vCredPresCondSus em vez de vCredPres; 0134, T-0228).';
COMMENT ON COLUMN fiscal.regra_tributaria.p_dif_ibs_bp IS
  'Percentual de diferimento de IBS (gDif) em pontos-base (0..10000; 0134, T-0228, ADR 0032).';
COMMENT ON COLUMN fiscal.regra_tributaria.p_dif_cbs_bp IS
  'Percentual de diferimento de CBS (gDif) em pontos-base (0..10000; 0134, T-0228, ADR 0032).';
COMMENT ON COLUMN fiscal.regra_tributaria.ad_rem_ibs_escala4 IS
  'Alíquota ad rem monofásica do IBS (CST 620, gIBSCBSMono) em décimos de milésimo de real por unidade (×10^4; 0134, T-0228).';
COMMENT ON COLUMN fiscal.regra_tributaria.ad_rem_cbs_escala4 IS
  'Alíquota ad rem monofásica da CBS (CST 620, gIBSCBSMono) em décimos de milésimo de real por unidade (×10^4; 0134, T-0228).';
