-- 0128 — tipo de empresa (porte) no cadastro de clientes PJ (MEI, ME, EPP, DEMAIS).
-- Aditiva e reexecutável; sem NOT NULL, sem backfill e sem comando que exija superusuário (compatível com DBaaS).
-- Documentação e rollback: docs/banco/README.md (0128).

SET LOCAL lock_timeout = '5s';

ALTER TABLE cadastros.cliente ADD COLUMN IF NOT EXISTS porte text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conrelid = 'cadastros.cliente'::regclass
       AND conname = 'cliente_porte_ck'
  ) THEN
    ALTER TABLE cadastros.cliente
      ADD CONSTRAINT cliente_porte_ck CHECK (porte IN ('MEI', 'ME', 'EPP', 'DEMAIS'));
  END IF;
END $$;

COMMENT ON COLUMN cadastros.cliente.porte IS
  'Tipo de empresa (porte) do cliente PJ: MEI, ME, EPP ou DEMAIS; NULL quando não informado ou pessoa física (0128).';
