-- 0121 — Conformidade Regra 5 em plataforma.programa_repositorio (0119, REP):
-- adiciona tenant_id (padrão plataforma.tenant_referencia(), mesmo molde da 0110 para tabelas globais da plataforma),
-- external_id, RLS + trigger updated_at + índice (tenant_id, external_id) via controle.preparar_tabela.
-- Aditiva e reexecutável; a 0119 já aplicada permanece intacta e todas as funções plataforma.programa* continuam
-- operando normalmente sobre o tenant de referência.

SET LOCAL lock_timeout = '5s';

ALTER TABLE plataforma.programa_repositorio
  ADD COLUMN IF NOT EXISTS tenant_id uuid NOT NULL DEFAULT plataforma.tenant_referencia() REFERENCES plataforma.tenant (id),
  ADD COLUMN IF NOT EXISTS external_id text CHECK (length(external_id) <= 64);

DO $ck$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'plataforma.programa_repositorio'::regclass
       AND conname = 'programa_repositorio_tenant_referencia'
  ) THEN
    ALTER TABLE plataforma.programa_repositorio
      ADD CONSTRAINT programa_repositorio_tenant_referencia
      CHECK (tenant_id = plataforma.tenant_referencia());
  END IF;
END $ck$;

SELECT controle.preparar_tabela('plataforma.programa_repositorio');
