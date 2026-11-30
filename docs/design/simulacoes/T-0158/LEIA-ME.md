# T-0158 — Simulação do pedido manual (lançamento e detalhe)

Só simulação (HTML + tokens do `packages/ui`); a tela não foi implementada. Imagens: `lancamento-1366.png`, `lancamento-390.png`, `detalhe-1366.png`, `detalhe-390.png` (2x). Fonte: `lancamento.html`, `detalhe.html`.

- **Grade de 12 colunas:** bloco "Pedido" em 8 colunas e "Resumo" em 4, lado a lado; "Itens" em largura cheia. Campos curtos (ajustes, frete) em 2 colunas.
- **Ajustes do cabeçalho:** Desconto %, Desconto R$, Acréscimo %, Acréscimo R$ lado a lado. Ao preencher um, os outros três ficam desligados (fundo névoa, borda tracejada) com a dica curta "Só um ajuste" (RN-PED-09).
- **Financeiro do prazo:** só leitura, como texto (não campo), com a dica "Vem da condição".
- **Resumo:** Itens, Desconto, Acréscimo, Financeiro, Frete e Total, sempre calculado. Exemplo: 980,00 − 49,00 + 0,00 + 18,62 (2% sobre 931,00) + 35,00 = 984,62.
- **Detalhe:** dados só de leitura viram texto; situação vira selo; "Total conferido" (selo) compara com o total do FDV (RN-PED-11).
- **Botões (regra 12):** "Adicionar item" no rodapé do bloco Itens; "Cancelar pedido" no rodapé do bloco; ações da página (Cancelar / Lançar pedido; Voltar à lista / Faturar) na barra do rodapé da página.
- **390 px:** uma coluna, campos curtos em pares, itens em lista, botões do rodapé em largura dividida.
