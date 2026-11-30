# Simulação T-0146: bloco "Catálogo" no produto e árvore do catálogo

Só simulação (HTML + PNG em 1366 e 1920 px, escala 2). Nenhum código de produto. Tokens de `packages/ui/src/tokens.css`; grade de 12 colunas; botões só no rodapé do bloco e da página.

| Arquivo | Mostra |
|---|---|
| `produto-1366.png`, `produto-1920.png` | Edição do produto: três cartões lado a lado (Identificação, Fiscal, Preço e custo) e o bloco **Catálogo** na largura cheia: posição na árvore (8 col.), categoria e código da marca (2 col. cada), aplicação com contador, referências cruzadas (3 linhas), "oferece junto" (busca + até 5). Barra do bloco: Adicionar referência / Adicionar produto. Rodapé da página: Cancelar / Salvar produto. |
| `arvore-1366.png`, `arvore-1920.png` | Manutenção da árvore: lista em árvore (nome, ordem, situação, produtos) em 8 col. e cartão "Nó selecionado" em 4 col., com a barra Incluir filho / Renomear / Mover / Inativar. |

Fontes: `produto.html`, `arvore.html`, `base.css`.

## Premissas
- Preço de venda e desconto máximo entram no cartão "Preço e custo"; o custo continua onde está, com selo "só ERP" (nunca vai ao FDV).
- Seletor de posição: só nó folha ativo; mostra o caminho com até 8 níveis. A busca do "oferece junto" recusa o próprio produto e repetidos.
- Fotos, argumentos de venda, compatibilidade por veículo e atributos (T-0055) ficam fora.
- Na árvore, as ações ficam só no cartão do nó selecionado (sem links repetidos em cada linha); a tela não tem rodapé de página porque as ações valem na hora.
- Nome dos níveis (CATEGORIA, SISTEMA, FAMILIA, LINHA) é exemplo de autopeças; os dados são fictícios.
- Medidas pequenas (altura da chip de 30 px, recuos da árvore) são da simulação e viram token se forem aprovadas.
