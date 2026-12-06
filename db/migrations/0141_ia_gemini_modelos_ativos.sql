-- 0141 — Atualiza modelos padrão ativos do provedor Google Gemini (2026) em `plataforma.ia_provedor`.
-- Idempotente: atualiza somente registros do Gemini ainda apontando para modelos aposentados/bloqueados
-- (`gemini-2.5-flash-lite`, `gemini-2.5-flash`, `gemini-3.1-pro`) que ainda não passaram em teste aprovado
-- (`ultimo_teste_ok IS DISTINCT FROM true`), preservando chaves legadas já validadas.

SET LOCAL lock_timeout = '5s';

UPDATE plataforma.ia_provedor
   SET modelo_padrao = 'gemini-3.5-flash-lite',
       updated_at = now()
 WHERE provedor = 'gemini'
   AND deleted_at IS NULL
   AND modelo_padrao IN ('gemini-2.5-flash-lite', 'gemini-2.5-flash', 'gemini-3.1-pro')
   AND ultimo_teste_ok IS DISTINCT FROM true;
