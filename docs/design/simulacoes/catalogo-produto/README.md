# Simulação T-0146, v3: lista, produto em abas e árvore do catálogo

Só simulação (HTML + PNG em 1366 e 1920 px, escala 2). Nenhum código de produto. Tokens de `packages/ui/src/tokens.css`; grade de 12 colunas; botões só no rodapé da página (regra 12). Reprovada a v2 ("muito poluído"); v3 aplica o pedido do Alexandre de 30/11/2026: lista primeiro, ações no fim da linha, "+ Novo", abas, 3 referências e 3 cross-sell fixos, sem bloco "Catálogo". Padrão proposto: `docs/design/padrao-cadastro.md`.

| Arquivo | Mostra |
|---|---|
| `lista-*.png` | Entrada do cadastro: busca, tabela (código, descrição, marca, NCM, situação, posição na árvore) e, no fim da linha, Editar · Duplicar · Excluir. "+ Novo" na barra do rodapé |
| `produto-identificacao-*.png` | Código, unidade, descrição, EAN, marca, código da marca (até 30), categoria (até 80), posição na árvore (só nó folha, com o caminho), situação |
| `produto-fiscal-custo-*.png` | NCM, CEST, origem, grupo de tributação; custo (selo "só ERP"), desconto máximo, fabricado pela empresa |
| `produto-aplicacao-venda-*.png` | Aplicação (até 2.000, com contador); 3 linhas fixas de referência (marca + código até 30); 3 campos fixos "Oferece junto" (código ou nome; não aceita o próprio nem repetido) |
| `arvore-*.png` | Árvore em lista (nome, ordem, situação, produtos); ações no fim: Incluir filho · Editar · Mover · Inativar (ou Reativar, ou Excluir se vazio); "+ Novo" (nó raiz) no rodapé |

Fontes: `lista.html`, `produto-*.html`, `arvore.html`, `base.css`, `lista.css`.

## Abas escolhidas
Pedi 6 e ficaram **3: Identificação · Fiscal e custo · Aplicação e venda**. Com 6 abas, Fiscal (4 campos), Preço e custo (3), Referências (3 linhas) e Cross-sell (3 campos) ficavam quase vazias e o usuário clicava 5 vezes para ver pouco. Fiscal e custo são dados de cadastro interno, que o time fiscal confere juntos (7 campos na grade de 12). Aplicação, referências e cross-sell têm a mesma finalidade (ajudar a achar e vender a peça) e cabem lado a lado em 4+4+4 colunas. A regra do padrão (mais de 2 grupos, abas; aba pequena junta-se à vizinha) vem daí. A aba "Preço e custo" não tem preço de venda: o M8 vale (custo e preço de venda não vão ao FDV); o preço sai pelas tabelas de preço.

## Como a tela trata o "Excluir" com movimento
Produto com pedido ou nota não é apagado. O clique em Excluir abre a confirmação: "Este produto tem pedidos ou notas e não pode ser excluído. Ele será inativado: sai das buscas novas e o histórico continua." Botão único "Inativar" (e "Cancelar"). Sem movimento, a confirmação é "Excluir este produto? Não dá para desfazer." com o botão "Excluir". Nenhum botão extra na linha. Na árvore, vale igual: nó com produtos ou filhos só inativa; nó vazio exclui.

## Pontos a confirmar com o Alexandre
- **Posição do "+ Novo"**: está no rodapé fixo da página, à direita (regra 12). Confirmar se é ali mesmo ou se prefere à esquerda do rodapé.
- Rótulo "+ Novo" sem o nome do cadastro (o título da página já diz).
- 3 abas no lugar das 6 propostas.

## Premissas
- Tetos do contrato do Hub do FDV: categoria até 80, código da marca até 30; referência: código até 30.
- Seletor de posição: só nó folha ativo, mostra o caminho (até 8 níveis).
- Referências e cross-sell sem botão de adicionar e sem "x": para limpar, apaga-se o texto do campo.
- Fotos, argumentos de venda, compatibilidade por veículo e atributos (T-0055) ficam fora.
- Nomes dos níveis da árvore (CATEGORIA, SISTEMA, FAMILIA, LINHA) são exemplo de autopeças; dados fictícios.
- Medidas pequenas (recuo de 24 px por nível da árvore, largura de 360 px da busca, altura do textarea de 150 px) são da simulação e viram token se aprovadas.
- Observação visual: em 1366 px algumas linhas da lista quebram a descrição ou a posição em duas linhas; em produção a coluna de posição trunca com dica. Em 1920 px tudo cabe em uma linha.

## Pareceres
**designer-ux (T-0146 v3), preenchido**
- Largura: as três abas e as duas listas preenchem a grade de 12 colunas em 1366 e 1920 px; campos curtos em 2 colunas, descrição e posição em larguras longas. Sobra vertical nas abas Identificação e Fiscal e custo é natural (poucos campos); sem preencher com texto de apoio.
- Botões: só "+ Novo" ou Cancelar/Salvar no rodapé; na linha, só links de ação, destrutivo por último e vermelho com rótulo (não só cor). Nenhum botão no meio do bloco.
- Redundância: sem bloco "Catálogo", sem selo "vai ao FDV", sem "adicionar", sem "x". O único selo de campo é "só ERP" no custo, pedido pelo Alexandre. A coluna "Situação" é selo e o campo Situação do formulário é select, sem repetição.
- 🟡 O cabeçalho "Marca / Código (até 30)" das referências repete o rótulo do bloco; avaliar placeholders "Marca" e "Código" no lugar do cabeçalho.
- 🟡 A busca e o contador "1–10 de 214" estão na mesma linha; a paginação real precisa de lugar definido (rodapé da lista, sem botões soltos).
- 🟡 O componente de abas não existe no `packages/ui`; criar antes de os módulos usarem.

**corretor-redundancias:** pendente.

**design-de-marca:** pendente.
