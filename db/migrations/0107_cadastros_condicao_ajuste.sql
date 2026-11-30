-- 0107 — Percentual de desconto ou acréscimo da condição de pagamento, o "Desc./Acrésc. (%)" do prazo do FDV (T-0158,
-- v0.3.40; desenho docs/desenho/T-0158.md §1.2 e §4; RN-PED-10). Em pontos-base com sinal: positivo = acréscimo,
-- negativo = desconto. Aditiva e reexecutável: ADD COLUMN IF NOT EXISTS com padrão 0 (a condição antiga fica igual) e
-- CHECK com nome; sem backfill. A tabela já tem tenant_id e RLS (0004); políticas e privilégios não mudam.
-- O porquê, o rollback e os testes: docs/banco/README.md, seção "Ajuste do cabeçalho do pedido (0106 e 0107)".

-- motivo em docs/banco/README.md (T-0043)
SET LOCAL lock_timeout = '5s';

ALTER TABLE cadastros.condicao_pagamento ADD COLUMN IF NOT EXISTS ajuste_pct_bp integer NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conrelid = 'cadastros.condicao_pagamento'::regclass AND conname = 'condicao_ajuste_pct_bp_ck') THEN
    ALTER TABLE cadastros.condicao_pagamento
      ADD CONSTRAINT condicao_ajuste_pct_bp_ck CHECK (ajuste_pct_bp BETWEEN -10000 AND 10000);
  END IF;
END $$;

COMMENT ON COLUMN cadastros.condicao_pagamento.ajuste_pct_bp IS
  'Desconto ou acréscimo financeiro do prazo em pontos-base com sinal (-10000 a 10000; positivo = acréscimo, negativo = desconto); ajusta o preço base do item no pedido; 0 = sem ajuste (RN-PED-10, T-0158)';
