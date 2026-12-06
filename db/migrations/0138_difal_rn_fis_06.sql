-- 0138 — DIFAL (T-0128, RN-FIS-06; EC 87/2015, LC 190/2022): alíquotas de UF destino e FCP destino na regra
-- tributária (paridade 100% entre fiscal.regra_tributaria e fiscal.regra_base, 0082), opção de base dupla (por dentro)
-- e persistência em centavos inteiros em faturamento.nota_item e faturamento.nota.
-- Aditiva, reexecutável e compatível com DBaaS sem superusuário. ZERO float/double precision/numeric.

SET LOCAL lock_timeout = '5s';

-- =====================================================================================================================
-- 1. fiscal.regra_tributaria e fiscal.regra_base — colunas aditivas de DIFAL (paridade 0082)
-- =====================================================================================================================

DO $$
DECLARE
  tbl text;
  prefixo text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['fiscal.regra_tributaria', 'fiscal.regra_base'] LOOP
    prefixo := replace(tbl, 'fiscal.', '');

    EXECUTE format('ALTER TABLE %s ADD COLUMN IF NOT EXISTS aliquota_uf_dest_bps integer', tbl);
    EXECUTE format('ALTER TABLE %s ADD COLUMN IF NOT EXISTS aliquota_fcp_dest_bps integer', tbl);
    EXECUTE format('ALTER TABLE %s ADD COLUMN IF NOT EXISTS difal_base_dupla boolean NOT NULL DEFAULT false', tbl);

    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
       WHERE conrelid = tbl::regclass AND conname = prefixo || '_aliquota_uf_dest_bps_0138_ck'
    ) THEN
      EXECUTE format(
        'ALTER TABLE %s ADD CONSTRAINT %I CHECK (aliquota_uf_dest_bps IS NULL OR aliquota_uf_dest_bps BETWEEN 0 AND 10000)',
        tbl, prefixo || '_aliquota_uf_dest_bps_0138_ck'
      );
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
       WHERE conrelid = tbl::regclass AND conname = prefixo || '_aliquota_fcp_dest_bps_0138_ck'
    ) THEN
      EXECUTE format(
        'ALTER TABLE %s ADD CONSTRAINT %I CHECK (aliquota_fcp_dest_bps IS NULL OR aliquota_fcp_dest_bps BETWEEN 0 AND 200)',
        tbl, prefixo || '_aliquota_fcp_dest_bps_0138_ck'
      );
    END IF;

    -- Isolamento por tributo: apenas linhas de tributo 'icms' aceitam parâmetros de DIFAL (preserva *_so_o_tributo intacto).
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
       WHERE conrelid = tbl::regclass AND conname = prefixo || '_difal_so_o_tributo_0138_ck'
    ) THEN
      EXECUTE format(
        'ALTER TABLE %s ADD CONSTRAINT %I CHECK (tributo = ''icms'' OR (num_nonnulls(aliquota_uf_dest_bps, aliquota_fcp_dest_bps) = 0 AND NOT difal_base_dupla))',
        tbl, prefixo || '_difal_so_o_tributo_0138_ck'
      );
    END IF;
  END LOOP;
END $$;

COMMENT ON COLUMN fiscal.regra_tributaria.aliquota_uf_dest_bps IS
  'Alíquota interna de ICMS da UF de destino para cálculo de DIFAL em pontos-base (0..10000; 1800 = 18,00%; 0138, T-0128, RN-FIS-06).';
COMMENT ON COLUMN fiscal.regra_tributaria.aliquota_fcp_dest_bps IS
  'Alíquota de Fundo de Combate à Pobreza (FCP) da UF de destino em pontos-base (0..200; até 2,00%; 0138, T-0128, RN-FIS-06).';
COMMENT ON COLUMN fiscal.regra_tributaria.difal_base_dupla IS
  'Indica se o DIFAL da regra usa cálculo por dentro (base dupla, true) ou base única/por fora padrão LC 190/2022 (false; 0138, T-0128, RN-FIS-06).';

COMMENT ON COLUMN fiscal.regra_base.aliquota_uf_dest_bps IS
  'Espelho da regra_tributaria: alíquota interna da UF de destino para DIFAL em pontos-base (0..10000; 0138, T-0128).';
COMMENT ON COLUMN fiscal.regra_base.aliquota_fcp_dest_bps IS
  'Espelho da regra_tributaria: alíquota de FCP da UF de destino em pontos-base (0..200; 0138, T-0128).';
COMMENT ON COLUMN fiscal.regra_base.difal_base_dupla IS
  'Espelho da regra_tributaria: modo de cálculo base dupla (por dentro) do DIFAL (0138, T-0128).';

-- =====================================================================================================================
-- 2. faturamento.nota_item — persistência do DIFAL e FCP da UF destino por item (centavos inteiros)
-- =====================================================================================================================

ALTER TABLE faturamento.nota_item ADD COLUMN IF NOT EXISTS valor_difal_dest_cents bigint NOT NULL DEFAULT 0;
ALTER TABLE faturamento.nota_item ADD COLUMN IF NOT EXISTS valor_fcp_dest_cents bigint NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'faturamento.nota_item'::regclass AND conname = 'nota_item_valor_difal_dest_0138_ck'
  ) THEN
    ALTER TABLE faturamento.nota_item
      ADD CONSTRAINT nota_item_valor_difal_dest_0138_ck CHECK (valor_difal_dest_cents >= 0);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'faturamento.nota_item'::regclass AND conname = 'nota_item_valor_fcp_dest_0138_ck'
  ) THEN
    ALTER TABLE faturamento.nota_item
      ADD CONSTRAINT nota_item_valor_fcp_dest_0138_ck CHECK (valor_fcp_dest_cents >= 0);
  END IF;
END $$;

COMMENT ON COLUMN faturamento.nota_item.valor_difal_dest_cents IS
  'Valor do ICMS DIFAL destinado à UF de destino (vICMSUFDest) no item, em centavos inteiros (0138, T-0128, RN-FIS-06).';
COMMENT ON COLUMN faturamento.nota_item.valor_fcp_dest_cents IS
  'Valor do FCP destinado à UF de destino (vFCPUFDest) no item, em centavos inteiros (0138, T-0128, RN-FIS-06).';

-- =====================================================================================================================
-- 3. faturamento.nota — totais de DIFAL e FCP da UF destino na NF-e (centavos inteiros; imutáveis após autorização)
-- =====================================================================================================================

ALTER TABLE faturamento.nota ADD COLUMN IF NOT EXISTS total_difal_dest_cents bigint NOT NULL DEFAULT 0;
ALTER TABLE faturamento.nota ADD COLUMN IF NOT EXISTS total_fcp_dest_cents bigint NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'faturamento.nota'::regclass AND conname = 'nota_total_difal_dest_0138_ck'
  ) THEN
    ALTER TABLE faturamento.nota
      ADD CONSTRAINT nota_total_difal_dest_0138_ck CHECK (total_difal_dest_cents >= 0);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'faturamento.nota'::regclass AND conname = 'nota_total_fcp_dest_0138_ck'
  ) THEN
    ALTER TABLE faturamento.nota
      ADD CONSTRAINT nota_total_fcp_dest_0138_ck CHECK (total_fcp_dest_cents >= 0);
  END IF;
END $$;

COMMENT ON COLUMN faturamento.nota.total_difal_dest_cents IS
  'Total de ICMS DIFAL destinado à UF de destino (ICMSTot.vICMSUFDest) na NF-e, em centavos inteiros (0138, T-0128, RN-FIS-06).';
COMMENT ON COLUMN faturamento.nota.total_fcp_dest_cents IS
  'Total de FCP destinado à UF de destino (ICMSTot.vFCPUFDest) na NF-e, em centavos inteiros (0138, T-0128, RN-FIS-06).';

-- Leitura por coluna em faturamento.nota para macuxierp_leitura (sem PII, padrão 0013/0134):
GRANT SELECT (total_difal_dest_cents, total_fcp_dest_cents) ON faturamento.nota TO macuxierp_leitura;
