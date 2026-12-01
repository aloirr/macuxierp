-- 0109 — Recarga do financeiro gravado dos pedidos antigos (T-0158, v0.3.43; desenho docs/desenho/T-0158.md, "Desenho
-- v0.3.43", D-6; RN-PED-10 (1)). Desde a v0.3.43 lista, detalhe e evento leem a coluna pedido.pedido.financeiro_info_centavos
-- (fonte única); o pedido gravado antes da 0106 ficou com ela em 0 (padrão da 0106). Recalcula, uma vez, com a mesma conta
-- do domain (totalizarAjuste em modules/pedido/domain/ajuste.ts): Σ, só dos itens não excluídos com preço de tabela, de
-- valorItem(qtd, preço unitário) − valorItem(qtd, preço de tabela), com valorItem = arred(qtd4 × preço / 10 000) meio
-- para cima (Manual da NF-e, platform-sdk dividirArredondando). Quantidade e preços são >= 0 (CHECKs da 0012), então o
-- round() do numeric (meio para longe do zero) é igual ao meio para cima; o resultado é inteiro e pode ser negativo.
-- Alvo: coluna em 0 e (pedido anterior à 0106, subtotal_itens_centavos NULL, ou financeiro_pct_bp <> 0). O pedido gravado
-- depois da 0106 com % zero ou com a coluna já preenchida não é tocado. Idempotente: o filtro "<> s.fin" não toca o que já
-- bate, então a segunda execução não muda linha nem updated_at. Vale para todos os status: a coluna é só informação, não
-- entra no total, e a nota autorizada fica no schema fiscal (não muda). Não reemite evento (o evento antigo é histórico).
-- Sem DDL, sem GRANT e sem mudança de RLS; a junção do item usa o mesmo tenant_id do pedido.
-- O porquê, o rollback e os testes: docs/banco/README.md, seção "Financeiro gravado dos pedidos antigos (0109)".

-- motivo em docs/banco/README.md (T-0043)
SET LOCAL lock_timeout = '5s';

UPDATE pedido.pedido p
SET financeiro_info_centavos = s.fin, updated_at = now()
FROM (
  SELECT i.tenant_id, i.pedido_id,
         sum(round(i.quantidade::numeric * i.preco_unitario_centavos / 10000)
             - round(i.quantidade::numeric * i.preco_tabela_centavos / 10000))::bigint AS fin
  FROM pedido.pedido_item i
  WHERE i.deleted_at IS NULL AND i.preco_tabela_centavos IS NOT NULL
  GROUP BY i.tenant_id, i.pedido_id
) s
WHERE s.tenant_id = p.tenant_id AND s.pedido_id = p.id
  AND p.financeiro_info_centavos = 0
  AND (p.subtotal_itens_centavos IS NULL OR p.financeiro_pct_bp <> 0)
  AND p.financeiro_info_centavos <> s.fin;
