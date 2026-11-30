# Simulação T-0146, v4: lista, produto em abas e árvore do catálogo

Só simulação (HTML + PNG em 1366 e 1920 px, escala 2). Nenhum código de produto. Regras: `padrao-cadastro.md`, regras 1 a 5; `CLAUDE.md`, regras 11 e 12. A v4 aplica a revisão do corretor e da marca à v3.

| Arquivo | Mostra |
|---|---|
| `lista-*.png` | Variante A: "Editar" à vista + "Ações ▾" no fim da linha; menu aberto numa linha (Duplicar, traço, Excluir em erroTexto). "+ Novo" no rodapé |
| `lista-links-*.png` | Variante B: links "Editar · Duplicar · Excluir" no fim da linha |
| `produto-identificacao-*.png` | Código, unidade, descrição, EAN, marca, código da marca, situação, posição na árvore |
| `produto-fiscal-custo-*.png` | Origem, grupo de tributação, NCM, CEST, custo, desconto máximo, fabricado pela empresa |
| `produto-aplicacao-venda-*.png` | Aplicação (96/2.000), 3 referências (marca e código), 3 campos "Oferece junto" |
| `arvore-*.png` | Árvore: nome, situação, produtos; "Editar" + "Ações ▾" (Incluir filho, Mover, traço, Inativar); "+ Novo" no rodapé |

Fontes: `lista.html`, `lista-links.html`, `produto-*.html`, `arvore.html`, `base.css`, `lista.css`. Dados fictícios (Marca A, Veículo X 1.0).

## Premissas
- A categoria enviada ao Hub do FDV é derivada do nó de nível 1 da posição na árvore; o formulário e a lista não têm campo Categoria.
- Tetos do contrato do Hub: código da marca e código de referência até 30 (travados, sem mostrar o limite); aplicação até 2.000 (único contador).
- Referências e "Oferece junto" têm tamanho fixo (3): para limpar, apaga-se o texto.
- Fora da simulação: fotos, argumentos de venda, compatibilidade por veículo e atributos (T-0055).
- Excluir com movimento vira inativar, com confirmação (`padrao-cadastro.md`, regra 4).
- Medidas (M8): o `packages/ui` só tem os tokens `--mx-medida-altura-campo`, `--mx-medida-altura-linha-tabela` e `--mx-medida-canto-cartao`. Raio (antes 4 e 10 px) e paddings (7, 9, 14 px) usam `--mx-medida-canto-cartao` (8 px) ou o dobro dele (16 px); o chip usa a altura do campo. Faltam tokens de espaçamento (8, 12, 16 px) e de raio pequeno: ainda vão soltos (gaps e paddings de 8/12/16 px, recuo de 24 px por nível da árvore, busca de 360 px, textarea de 150 px); viram token se aprovados.
- Em 1366 px a descrição e a posição quebram em 2 linhas em algumas linhas; em produção a posição trunca com dica.
- A aba Fiscal e custo tem 7 campos: a 1ª linha fecha as 12 colunas (Origem 2, Grupo 4, NCM 2, CEST 2, Custo 2) e a 2ª fica com 6 colunas; não há campo para fechar a linha sem inventar dado.

## Pareceres
**corretor-redundancias, aprovado com ajustes:** A1 a A11 aplicados (navegação só "Cadastros › Árvore do catálogo"; "Posição na árvore"; placeholders "Marca" e "Código"; só o contador 96/2.000; sem Categoria; sem coluna Ordem; sem navegação nas páginas de 1º nível; "Salvar"; sem selo "só ERP"; README enxuto; regra 6 do padrão vira citação da regra 11 do CLAUDE.md).

**design-de-marca, aprovado com ajustes:** M2 a M8 aplicados (link em Azul noite sublinhado, inclusive "Escolher ▾"; rótulo 13/600 caixa-alta com .04em; Cancelar no token secundário; só marcas e veículos fictícios; Fiscal e custo com Origem 2 e Grupo 4 na 1ª linha; sem destaque de linha selecionada; medidas por token, com a anotação acima). M1 é decisão do Alexandre, com as duas variantes simuladas.

**designer-ux:**
- Largura: lista, árvore e 3 abas preenchem as 12 colunas em 1366 e 1920 px; campos curtos em 2 a 3 colunas. Sobra vertical nas abas é natural (poucos campos).
- Botões: só "+ Novo" ou Cancelar/Salvar no rodapé. Na linha, a variante A cumpre a regra do botão Ações (`docs/marca/botao-acoes.md`) e a B cumpre o pedido literal do Alexandre; a B é mais leve (3 ações sem clique extra), a A esconde o perigo atrás de um clique e ocupa mais largura.
- A coluna Ações tem largura fixa e alinhada à direita nas duas variantes.
- 🟡 A paginação ("1–10 de 214") precisa de lugar definido no componente real (rodapé da lista, sem botão solto).
- 🟡 O componente de abas não existe no `packages/ui`; criar antes de os módulos usarem.
- 🟡 Faltam tokens de espaçamento e de raio pequeno (M8).

## Pontos a confirmar com o Alexandre
- **M1, decisão do Alexandre: A (mantém a regra do botão Ações) ou B (troca a regra).** Ver `lista-*.png` (A) e `lista-links-*.png` (B).
- Posição do "+ Novo" no rodapé (à direita, como as ações da página, ou à esquerda).
- As 3 abas (Identificação · Fiscal e custo · Aplicação e venda) no lugar das 6 propostas.
