# T-0158 — Simulação do pedido manual (lançamento e detalhe)

Só simulação (HTML + tokens do `packages/ui`); a tela não foi implementada. Imagens: `lancamento-1366.png`, `lancamento-390.png`, `detalhe-1366.png`, `detalhe-390.png` (2x). Fonte: `lancamento.html`, `detalhe.html`.

- **Grade de 12 colunas:** bloco "Pedido" em 8 colunas e "Resumo" em 4, lado a lado; "Itens" em largura cheia. Campos curtos (ajustes, frete) em 2 colunas.
- **Ajustes do cabeçalho:** Desconto %, Desconto R$, Acréscimo %, Acréscimo R$ lado a lado. Ao preencher um, os outros três ficam desligados (fundo névoa, borda tracejada) com a dica curta "Só um ajuste" (RN-PED-09).
- **Financeiro do prazo:** só leitura, como texto (não campo), com a dica "Vem da condição".
- **Resumo:** Itens, Desconto, Acréscimo, Financeiro, Frete e Total, sempre calculado. Exemplo: 980,00 − 49,00 + 0,00 + 18,62 (2% sobre 931,00) + 35,00 = 984,62.
- **Detalhe (S1):** Desconto, Acréscimo e Financeiro ficam só no Resumo; o bloco de dados tem 9 campos em 3 por linha.
- **Detalhe:** dados só de leitura viram texto; situação vira selo; "Total conferido" (selo) compara com o total do FDV (RN-PED-11).
- **Botões (regra 12):** "Adicionar item" no rodapé do bloco Itens; "Cancelar pedido" no rodapé do bloco; ações da página (Cancelar / Lançar pedido; Voltar à lista / Faturar) na barra do rodapé da página.
- **390 px:** uma coluna, campos curtos em pares, itens em lista, botões do rodapé em largura dividida.

## Lista de pedidos

Imagens `lista-1366.png` e `lista-390.png` (2x). Fonte: `lista.html`, `lista.css` (soma-se a `base.css` e `pedido.css`).

- **Colunas (1366, as 14 cabem, sem rolagem):** Filial, Número, Data, Cód. cliente, Cliente, Cód. vendedor, Vendedor, Vlr. tabela, Financ., Ajuste, Total, Condição, Situação e Ações (Editar e Ações ▾). Os quatro valores levam "R$" no cabeçalho e só o número na célula. Textos longos quebram em duas linhas em vez de cortar.
- **Vlr. tabela:** soma dos itens (quantidade × preço de tabela puro), sem financeiro, desconto ou acréscimo. O nome da tabela só aparece no detalhe.
- **Financ.:** efeito em R$ do % do prazo sobre os itens, Σ quantidade × (preço base − preço de tabela); sem financeiro, "—".
- **Total:** **Valor tabela + Financeiro + Ajuste = Total** em toda linha (RN-PED-10). Conferência: 000191 980,00 + 19,60 − 49,98 = 949,62; 000185 8.000,00 + 160,00 − 244,80 = 7.915,20; 000183 500,00 − 41,00 (desconto de item) = 459,00.
- **Filtros no topo (12 colunas):** De e Até em 2 colunas cada, Filial em 2, Situação e Vendedor em 3 (no 390 px: Filial e Situação lado a lado, Vendedor em largura cheia); seletores em ordem alfabética.
- **Linha:** Editar à vista e Ações ▾ no fim (Duplicar, Faturar, Cancelar pedido). Ordem por data, a mais nova primeiro.
- **Situação:** selo (Em análise, Aprovado, Aguardando faturamento, Faturado, Cancelado). Divergência de total do FDV (RN-PED-11): selo "⚠ Total" ao lado da situação.
- **Ajuste:** em R$, com sinal ("−49,98", "+20,00") ou "—"; soma o desconto dos itens com o desconto ou acréscimo do pedido. Sem %: a quebra fica no Resumo do pedido.
- **Rodapé da página:** só "+ Novo pedido" (regra 12).
- **390 px:** Filial e Número fixos à esquerda; as demais colunas rolam para o lado (a imagem mostra o começo da rolagem).
