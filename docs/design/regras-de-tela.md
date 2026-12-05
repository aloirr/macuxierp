# Regras de tela: enxuto e confortável, botão Ações e zero sugestões não autorizadas

> Complementa [telas-horizontais.md](telas-horizontais.md) (grade de 12 colunas, MENOS É MAIS, regra 12 dos botões). Manual da marca: `docs/marca/` (não duplicado aqui). Autor: designer-ux · 30/11/2026 (Manaus), v0.3.39; atualizado em 05/12/2026 (Manaus).

## 1. ENXUTO E CONFORTÁVEL
Pedido do dono do produto, 30/11/2026, ~19h55, texto literal: **"Nao tem necessidade tela tela grande toda. adicione ao agente de marca e ux design para valorizar o espaço deixando o mais enxuto possivel, mas confortável e sem poluir"**.

Quem monta e quem revisa a tela aplica:
1. **Bloco com a altura do conteúdo.** Nada de cartão esticado para encher a janela nem de vão vazio embaixo do último campo.
2. **Campos curtos lado a lado, numa linha.** Em leitura, até 6 colunas por linha da grade de 12.
3. **Campo do tamanho do conteúdo.** Valor curto (código, sigla, data, quantidade) não ganha caixa de 2/3 da tela. Só texto longo (nome, descrição, endereço) usa 6 colunas ou mais.
4. **Sem faixa com um ou dois dados e o resto vazio.** Junte com o vizinho ou vire selo/texto no cabeçalho do bloco.
5. **Uma barra de botões por bloco**, no rodapé do bloco (regra 12).
6. **Espaços só pelos tokens** do `packages/ui` (altura de campo, fonte, espaçamento, cartão).
7. **Sem rótulo redundante** (título do bloco igual ao da página, "Situação" ao lado de selo de situação) e **sem borda nem cartão dentro de cartão**.

**Critério de reprovação:** o `designer-ux` e o `design-de-marca` reprovam faixa meio vazia ou bloco mais alto que o conteúdo, no print de 1366 e 1920 px. "Confortável" continua valendo: o alvo de toque de 44 px no celular e o respiro entre linhas não se espremem para ganhar espaço.

## 2. Botão "Ações" em toda tabela com ação
Pedido do dono do produto, 30/11/2026, ~20h10, texto literal: **"Todas as tabelas que tem ações a serem feitas precisam ter o botão ações. isso vale para erp e fdv. coloque como regra para o design de marca e ux design."**

1. Toda tabela ou lista com alguma ação por linha mostra o botão **"Ações ▾", com texto, sempre visível**, na **última coluna, chamada "Ações"**.
2. Proibido: "⋯", "⋮", ícone sozinho, e ação que só aparece no clique da linha.
3. **Editar** pode ficar à vista ao lado do "Ações" (padrão T-0147). Uma única ação à vista, além do "Ações".
4. Vale para o ERP e para o FDV. O componente é o `MenuAcoes` do `packages/ui`; a regra de marca completa está em [docs/marca/botao-acoes.md](../marca/botao-acoes.md).
5. Critério: tabela com ação e sem "Ações ▾" é achado 🔴.
6. **Exceção única**: o link do próprio registro na 1ª coluna (navegação, não ação). Detalhe de uso em [menu-acoes.md](menu-acoes.md). Vale também com ENXUTO E CONFORTÁVEL (coluna do tamanho do botão) e com "Botões embaixo e juntos" (ações da tabela no rodapé da página).

## 3. Proibido criar sugestão de filtro ou escolha sem autorização
Pedido do dono do produto, 05/12/2026 (Manaus), texto literal: **"Porcaria desnecessaria. Adicione nas regras do design para nao criar nenhuma sugestao de filtro ou escolha sem minna autorizacao. Ja audite tudo e retire. Erp e fdv"**.

1. **Zero presets ou atalhos prontos sem pedido expresso do Alexandre:** é proibido adicionar botões, links, chips ou barras de sugestão/preenchimento rápido de permissões, escopos, papéis, eventos ou filtros — por exemplo: *"Conector / ERP local"*, *"ERP Nuvem (REST)"*, *"BI somente leitura"*, *"Força de vendas / App externo"*, *"Banco do cliente / Simulador"*, *"Principais (6)"*, *"Últimos 7 dias"*, *"Hoje"*, *"Este mês"*, *"Sugestões"* ou combinações prontas de marcação.
2. **Apenas os controles reais:** a tela exibe somente os controles reais que o usuário precisa para filtrar ou escolher (campo de busca, `<select>` de situação/campo, inputs de data de/até e os checkboxes reais da matriz de recursos/permissões ou eventos), sem pré-selecionar combinações sugeridas por conta própria.
3. **Vale para ERP e FDV:** aplica-se a todas as telas, modais, listas e formulários do BKO e do portal da plataforma.
4. **Critério de reprovação:** o `designer-ux` e o `corretor-redundancias` reprovam (achado 🔴) qualquer tela, modal ou lista que traga preset, atalho pronto ou sugestão de filtro ou escolha não autorizada expressamente pelo Alexandre.

