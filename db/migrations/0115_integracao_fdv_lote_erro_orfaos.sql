-- 0115 — Saneamento único dos erros por linha órfãos da integração com o Macuxi FDV (T-0166 fase 1, TST-0017;
-- RN-INF-14). Até aqui o lote_erro só fechava quando o próprio registro era aceito num lote seguinte; o erro de registro
-- que saiu do espelho ou que já foi aceito sem fechar o erro ficava aberto para sempre e mantinha o "Com erro".
-- Daqui em diante o modulo-integracao-fdv fecha os erros reavaliados no fim de cada carga (código dele); esta migração
-- só fecha os que já estão órfãos. Só dados: não muda tabela, função, RLS nem grant. Idempotente: rodar de novo não
-- acha mais nada. Vale para todos os tenants porque a migração roda como dona (a tabela não tem FORCE RLS).
-- Motivo, critério e rollback em docs/banco/README.md (0115).

SET LOCAL lock_timeout = '5s';

-- Fecha (resolvido_em = agora, resolvido_no_lote_envio_id nulo = saneamento) o erro aberto, não excluído e de um
-- registro (o erro do lote inteiro, sem registro, fica) quando:
-- (1) o registro já não está ativo no espelho: não há linha ativa e não excluída do mesmo (empresa, entidade, registro);
-- (2) ou o registro ativo foi aceito depois do lote do erro: confirmado_em (só gravado no aceite) posterior à conclusão
--     do lote do erro (sem conclusão, à criação). O aceite no próprio lote do erro não conta.
-- O erro de registro ativo e ainda não aceito de novo fica aberto (recusa firme, sem mudança de hash): é do módulo.
UPDATE integracao_fdv.lote_erro e
   SET resolvido_em = now()
  FROM integracao_fdv.lote_envio l
 WHERE l.tenant_id = e.tenant_id
   AND l.id = e.lote_envio_id
   AND e.resolvido_em IS NULL
   AND e.deleted_at IS NULL
   AND e.registro_external_id IS NOT NULL
   AND NOT EXISTS (
         SELECT 1
           FROM integracao_fdv.registro_publicado r
          WHERE r.tenant_id = e.tenant_id
            AND r.entidade = e.entidade
            AND r.registro_external_id = e.registro_external_id
            AND r.ativo
            AND r.deleted_at IS NULL
            AND (r.confirmado_em IS NULL OR r.confirmado_em <= coalesce(l.concluido_em, l.created_at)));
