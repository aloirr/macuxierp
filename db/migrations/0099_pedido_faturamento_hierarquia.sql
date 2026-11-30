-- 0099 — Retrato da hierarquia no pedido e na nota (T-0151, v0.3.38; ADR 0025 §1.5; RN-CAD-22). Aditiva e
-- reexecutável: só colunas novas opcionais (ADD COLUMN IF NOT EXISTS) e GRANTs; a versão anterior da API roda sobre ela
-- (as colunas ficam nulas). Os ids são de plataforma.usuario, opacos, sem FK entre schemas.
-- O porquê e os testes: docs/banco/README.md, seção "Hierarquia de usuários (0097 a 0099)".

SET LOCAL lock_timeout = '5s';

-- Pedido: o vendedor_id que já existe é o vendedor do momento; supervisor, gerente e o instante do retrato entram aqui.
-- pedido.decisao.perfil (0012) não muda: só administrador e gerente aprovam (ADR 0025 §1.5).
ALTER TABLE pedido.pedido
  ADD COLUMN IF NOT EXISTS supervisor_id uuid,
  ADD COLUMN IF NOT EXISTS gerente_id uuid,
  ADD COLUMN IF NOT EXISTS hierarquia_em timestamptz;
COMMENT ON COLUMN pedido.pedido.supervisor_id IS
  'RN-CAD-22: supervisor (plataforma.usuario, opaco) do vendedor no momento em que o pedido entrou no ERP ou trocou de vendedor antes da aprovação. T-0151 (0099).';
COMMENT ON COLUMN pedido.pedido.gerente_id IS
  'RN-CAD-22: gerente (plataforma.usuario, opaco; RN-CORE-45) do vendedor no mesmo momento de supervisor_id. T-0151 (0099).';
COMMENT ON COLUMN pedido.pedido.hierarquia_em IS
  'RN-CAD-22: instante (UTC) do retrato de supervisor_id e gerente_id. T-0151 (0099).';
-- A mesma lista de UPDATE por coluna da 0012 (app e worker): o retrato muda junto com o vendedor_id.
GRANT UPDATE (supervisor_id, gerente_id, hierarquia_em) ON pedido.pedido TO macuxierp_app, macuxierp_worker;

-- Nota: o trio copiado do pedido na emissão. Depois do rascunho, o gatilho nota_antes_alterar (0013/0032) já recusa
-- mudar coluna fora das listas de retorno (regra 7): a nota autorizada nunca muda o trio.
ALTER TABLE faturamento.nota
  ADD COLUMN IF NOT EXISTS vendedor_id uuid,
  ADD COLUMN IF NOT EXISTS supervisor_id uuid,
  ADD COLUMN IF NOT EXISTS gerente_id uuid;
COMMENT ON COLUMN faturamento.nota.vendedor_id IS
  'RN-CAD-22: vendedor (cadastros.vendedor, opaco) copiado do pedido na emissão; não muda depois do rascunho. T-0151 (0099).';
COMMENT ON COLUMN faturamento.nota.supervisor_id IS
  'RN-CAD-22: supervisor (plataforma.usuario, opaco) copiado do pedido na emissão; não muda depois do rascunho. T-0151 (0099).';
COMMENT ON COLUMN faturamento.nota.gerente_id IS
  'RN-CAD-22: gerente (plataforma.usuario, opaco) copiado do pedido na emissão; não muda depois do rascunho. T-0151 (0099).';
-- App e worker gravam a nota por tabela (0013); a leitura lê por coluna.
GRANT SELECT (vendedor_id, supervisor_id, gerente_id) ON faturamento.nota TO macuxierp_leitura;

-- Rollback (só com a API anterior no ar): DROP COLUMN das seis colunas.
