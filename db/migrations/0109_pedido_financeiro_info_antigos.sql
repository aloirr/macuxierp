-- 0109 — Recarga do financeiro gravado dos pedidos antigos (T-0158, v0.3.43; desenho docs/desenho/T-0158.md, "Desenho
-- v0.3.43", D-6; RN-PED-10 (1)). Desde a v0.3.43 lista, detalhe e evento leem a coluna pedido.pedido.financeiro_info_centavos
-- (fonte única); o pedido gravado antes da 0106 ficou com ela em 0 (padrão da 0106). Preenche, uma vez, com a mesma conta
-- do domain (totalizarAjuste em modules/pedido/domain/ajuste.ts): Σ, só dos itens não excluídos com preço de tabela, de
-- valorItem(qtd, preço unitário) − valorItem(qtd, preço de tabela), com valorItem = arred(qtd4 × preço / 10 000) meio
-- para cima (Manual da NF-e, platform-sdk dividirArredondando). Quantidade e preços são >= 0 (CHECKs da 0012), então o
-- round() do numeric (meio para longe do zero) é igual ao meio para cima; o resultado é inteiro e pode ser negativo.
-- Alvo (regras da gerência, T-0158): só onde não há valor gravado, isto é, o pedido anterior à 0106
-- (subtotal_itens_centavos NULL, que a 0106 não preencheu e o domain sempre grava) com a coluna em 0 (NOT NULL DEFAULT 0
-- desde a 0106). Pedido posterior à 0106 não é tocado, mesmo com 0 gravado. Pedido com nota autorizada fica fora pelo
-- status do próprio pedido ('faturado' e 'faturado_parcial', domínio pedido.status da 0012), sem ler outro schema.
-- Idempotente: o filtro "<> s.fin" não toca o que já bate, então a segunda execução não muda linha nem updated_at.
-- Não reemite evento (o evento antigo é histórico). O NOTICE traz só a contagem (sem dado pessoal).
-- Sem DDL, sem GRANT e sem mudança de RLS; a junção do item usa o mesmo tenant_id do pedido.
-- O porquê, o rollback e os testes: docs/banco/README.md, seção "Financeiro gravado dos pedidos antigos (0109)".

-- motivo em docs/banco/README.md (T-0043)
SET LOCAL lock_timeout = '5s';

DO $$
DECLARE
  n bigint;
BEGIN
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
    AND p.subtotal_itens_centavos IS NULL
    AND p.financeiro_info_centavos = 0
    AND p.status NOT IN ('faturado', 'faturado_parcial')
    AND p.financeiro_info_centavos <> s.fin;
  GET DIAGNOSTICS n = ROW_COUNT;
  RAISE NOTICE '0109: % pedido(s) preenchido(s)', n;
END $$;
