-- 0142 — Atualiza o registro padrão do Simulador Macuxi (`simulador-thathyany`) em `plataforma.programa_repositorio`
-- para a versão fallback `v1.0.13` e descrição alinhada à API REST v1 (93 endpoints).
-- Idempotente: atualiza apenas registros ativos com versão anterior (`v1.0.0` a `v1.0.12`), preservando
-- versões mais novas ou customizadas manualmente.

SET LOCAL lock_timeout = '5s';

UPDATE plataforma.programa_repositorio
   SET versao = 'v1.0.13',
       descricao = 'Simulador do banco do cliente em Python (sem .exe) para testes e demonstrações da API REST v1 (93 endpoints).',
       updated_at = now()
 WHERE slug = 'simulador-thathyany'
   AND deleted_at IS NULL
   AND versao ~ '^v1\.0\.([0-9]|1[0-2])$';
