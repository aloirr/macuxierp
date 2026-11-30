-- 0106 — Ajuste do cabeçalho do pedido, os mesmos campos do FDV (T-0158, v0.3.40; desenho docs/desenho/T-0158.md §4;
-- RN-PED-09 e RN-PED-10). Desconto e acréscimo do pedido em % (pontos-base, 10 000 = 100%) ou em R$ (centavos), o
-- percentual financeiro do prazo retratado (com sinal) e os valores calculados do cabeçalho; no item, o rateio gravado.
-- Aditiva e reexecutável: só ADD COLUMN IF NOT EXISTS com padrão neutro (0 ou NULL) e CHECKs com nome; sem backfill.
-- O pedido antigo fica igual (tudo 0) e a API anterior roda sobre o esquema novo (não lê nem grava as colunas novas).
-- Frete: só a modalidade (frete jsonb da 0012), nenhuma coluna de valor de frete. As tabelas já têm tenant_id e RLS
-- (0012); as políticas não mudam. O INSERT é por tabela (0012) e já cobre as colunas novas; o UPDATE é por coluna, e as
-- novas entram na mesma lista do app e do worker (edição do pedido manual e recebimento do FDV recalculam o ajuste).
-- O porquê, o rollback e os testes: docs/banco/README.md, seção "Ajuste do cabeçalho do pedido (0106 e 0107)".

-- motivo em docs/banco/README.md (T-0043)
SET LOCAL lock_timeout = '5s';

ALTER TABLE pedido.pedido
  ADD COLUMN IF NOT EXISTS desconto_pct_bp integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS acrescimo_pct_bp integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS desconto_valor_centavos bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS acrescimo_valor_centavos bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS ajuste_em text,
  ADD COLUMN IF NOT EXISTS financeiro_pct_bp integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS subtotal_itens_centavos bigint,
  ADD COLUMN IF NOT EXISTS desconto_cabecalho_centavos bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS acrescimo_cabecalho_centavos bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS financeiro_info_centavos bigint NOT NULL DEFAULT 0;

ALTER TABLE pedido.pedido_item
  ADD COLUMN IF NOT EXISTS desconto_rateado_centavos bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS acrescimo_rateado_centavos bigint NOT NULL DEFAULT 0;

DO $$
DECLARE
  ck record;
BEGIN
  FOR ck IN
    SELECT * FROM (VALUES
      ('pedido.pedido', 'pedido_desconto_pct_bp_ck', 'CHECK (desconto_pct_bp BETWEEN 0 AND 10000)'),
      ('pedido.pedido', 'pedido_acrescimo_pct_bp_ck', 'CHECK (acrescimo_pct_bp BETWEEN 0 AND 10000)'),
      ('pedido.pedido', 'pedido_desconto_valor_ck', 'CHECK (desconto_valor_centavos >= 0)'),
      ('pedido.pedido', 'pedido_acrescimo_valor_ck', 'CHECK (acrescimo_valor_centavos >= 0)'),
      ('pedido.pedido', 'pedido_ajuste_em_ck', 'CHECK (ajuste_em IN (''pct'', ''valor''))'),
      ('pedido.pedido', 'pedido_financeiro_pct_bp_ck', 'CHECK (financeiro_pct_bp BETWEEN -10000 AND 10000)'),
      ('pedido.pedido', 'pedido_subtotal_itens_ck', 'CHECK (subtotal_itens_centavos >= 0)'),
      ('pedido.pedido', 'pedido_desconto_cabecalho_ck', 'CHECK (desconto_cabecalho_centavos >= 0)'),
      ('pedido.pedido', 'pedido_acrescimo_cabecalho_ck', 'CHECK (acrescimo_cabecalho_centavos >= 0)'),
      -- RN-PED-09 no banco só nas exclusões dentro de cada par; a exclusão % × R$ fica no domain (a mensagem é da RN).
      ('pedido.pedido', 'pedido_ajuste_pct_exclusivo_ck', 'CHECK (desconto_pct_bp = 0 OR acrescimo_pct_bp = 0)'),
      ('pedido.pedido', 'pedido_ajuste_valor_exclusivo_ck',
        'CHECK (desconto_valor_centavos = 0 OR acrescimo_valor_centavos = 0)'),
      ('pedido.pedido_item', 'pedido_item_desconto_rateado_ck', 'CHECK (desconto_rateado_centavos >= 0)'),
      ('pedido.pedido_item', 'pedido_item_acrescimo_rateado_ck', 'CHECK (acrescimo_rateado_centavos >= 0)')
    ) AS v (tabela, nome, def)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = ck.tabela::regclass AND conname = ck.nome) THEN
      EXECUTE format('ALTER TABLE %s ADD CONSTRAINT %I %s', ck.tabela, ck.nome, ck.def);
    END IF;
  END LOOP;
END $$;

-- A mesma matriz de UPDATE por coluna da 0012 (app e worker): o ajuste muda junto com os itens e o total_centavos.
GRANT UPDATE (desconto_pct_bp, acrescimo_pct_bp, desconto_valor_centavos, acrescimo_valor_centavos, ajuste_em,
  financeiro_pct_bp, subtotal_itens_centavos, desconto_cabecalho_centavos, acrescimo_cabecalho_centavos,
  financeiro_info_centavos) ON pedido.pedido TO macuxierp_app, macuxierp_worker;
GRANT UPDATE (desconto_rateado_centavos, acrescimo_rateado_centavos) ON pedido.pedido_item
  TO macuxierp_app, macuxierp_worker;

COMMENT ON COLUMN pedido.pedido.desconto_pct_bp IS
  'Desconto do pedido em pontos-base (0 a 10000; 10000 = 100%) sobre o subtotal dos itens; exclui o acréscimo % e os valores em R$ (RN-PED-09); 0 = sem desconto (T-0158)';
COMMENT ON COLUMN pedido.pedido.acrescimo_pct_bp IS
  'Acréscimo do pedido em pontos-base (0 a 10000) sobre o subtotal dos itens; exclui o desconto % e os valores em R$ (RN-PED-09); 0 = sem acréscimo (T-0158)';
COMMENT ON COLUMN pedido.pedido.desconto_valor_centavos IS
  'Desconto do pedido em centavos; exclui o acréscimo R$ e os % (RN-PED-09); 0 = sem desconto (T-0158)';
COMMENT ON COLUMN pedido.pedido.acrescimo_valor_centavos IS
  'Acréscimo do pedido em centavos; exclui o desconto R$ e os % (RN-PED-09); 0 = sem acréscimo (T-0158)';
COMMENT ON COLUMN pedido.pedido.ajuste_em IS
  'Como o ajuste do cabeçalho foi informado: pct ou valor; NULL = não informado (derivado dos campos preenchidos) (RN-PED-09, T-0158)';
COMMENT ON COLUMN pedido.pedido.financeiro_pct_bp IS
  'Percentual financeiro do prazo retratado no pedido, em pontos-base com sinal (-10000 a 10000; positivo = acréscimo); já está no preço base dos itens e não soma no total (RN-PED-10, T-0158)';
COMMENT ON COLUMN pedido.pedido.subtotal_itens_centavos IS
  'Calculado: soma do valor líquido dos itens antes do ajuste do cabeçalho; NULL = pedido anterior à 0106 (RN-PED-10, T-0158)';
COMMENT ON COLUMN pedido.pedido.desconto_cabecalho_centavos IS
  'Calculado: desconto do cabeçalho em centavos (informado ou do %), rateado nos itens (RN-PED-10, T-0158)';
COMMENT ON COLUMN pedido.pedido.acrescimo_cabecalho_centavos IS
  'Calculado: acréscimo do cabeçalho em centavos (informado ou do %), rateado nos itens (RN-PED-10, T-0158)';
COMMENT ON COLUMN pedido.pedido.financeiro_info_centavos IS
  'Calculado, só informação: efeito do financeiro do prazo nos preços dos itens, com sinal; não entra no total (RN-PED-10, T-0158)';
COMMENT ON COLUMN pedido.pedido_item.desconto_rateado_centavos IS
  'Parte do desconto do cabeçalho rateada no item, em centavos (vai ao vDesc da NF-e); 0 = sem rateio (RN-PED-10, T-0158)';
COMMENT ON COLUMN pedido.pedido_item.acrescimo_rateado_centavos IS
  'Parte do acréscimo do cabeçalho rateada no item, em centavos (vai ao vOutro da NF-e); 0 = sem rateio (RN-PED-10, T-0158)';
