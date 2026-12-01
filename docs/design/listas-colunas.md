# Listas: uma coluna por campo (TST-0007, T-0157)

Pedido do Alexandre (30/11): "Tudo que é campo tem que ter uma coluna separada. Ajuste e ja veja se outras tabelas estao assim e corrija."

## Regra
- Nas LISTAS (tabela densa), toda coluna de cadastro (produto, vendedor, cliente, condição, filial) vira colunas separadas: **Código | Descrição** (ou **Código | Nome**). Nunca " · " nem dois dados dentro da mesma célula.
- Seletores e filtros mantêm o rótulo único (ex.: "Produto" no filtro); a separação vale só para a tabela.
- CNPJ/CPF do cliente: só para quem já pode ver o dado, mascarado e em coluna própria.
- Celular: a tabela rola na horizontal, com Código e a 1ª coluna fixas.
- Cabeçalho em `rotuloDestaque` (Azul noite), caixa-alta; valor em texto normal. Tamanhos só dos tokens do `packages/ui`.

## Conferência
Ao revisar uma lista, procure " · " e concatenações em células; cada uma vira coluna. Achado em tela de módulo vai por recado ao dono.

## Campos de data (TST-0006, T-0155)
`input[type=date]` usa `width: 100%`, `max-width: 100%`, `min-width: 0` e `box-sizing: border-box` (regra `cssCamposData` em `packages/ui/src/estilos.ts`, gerada em `botoes.css`). Nada passa da borda direita a 390 px.
