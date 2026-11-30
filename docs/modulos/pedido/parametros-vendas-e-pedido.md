# Pedido — Parâmetros › Vendas e pedido (T-0152, v0.3.38)

Parte do pedido da seção "Vendas e pedido" ([ADR 0026](../../decisoes/0026-parametros-por-secao.md), desenho T-0152, tabela 3.2).

- **Rotas:** `GET` e `PUT /v1/pedido/parametros/vendas-e-pedido` (helper `definirParametros` do SDK), ação `pedido.parametro.gerir` (só administrador), licença do módulo `pedido` (sem ela, 403 `MODULO_INATIVO`).
- **Contrato** (`modules/pedido/contracts`, `ParametrosVendasEPedido`): `prefixo` (até 10 caracteres entre letras, dígitos e hífen; padrão `''`) e `numero_inicial` (inteiro de 1 a 999.999.999.999; padrão 1, que não reserva nada).
- **Armazenamento:** `pedido.parametro` (migração 0100), chaves `vendas-e-pedido.prefixo` e `vendas-e-pedido.numero_inicial`. Sem linha, vale o padrão = comportamento de hoje.
- **Consumidor:** `RepoPedidos.proximoNumero` (lançamento manual e recebimento do FDV) lê `numero_inicial` na hora do uso, na mesma transação, com a linha do contador travada (`FOR UPDATE`): o número é `max(contador, numero_inicial)` e o contador segue dali (função `proximaNumeracao`, `domain/numeracao.ts`). Sem cache.
- **RN-PED-08** (número reservado pelo gerente-projetos; texto no doc 03 é do PO):
  - número inicial abaixo do último usado (menor que o contador atual) = 422 `RN-PED-08`, sem gravar;
  - o contador nunca volta;
  - o prefixo só enfeita a exibição (lista, detalhe e CSV trazem `numero_exibicao`; a busca "PED-1002" acha o pedido 1002); o número gravado, os eventos e a API de integração seguem com o número puro;
  - o pedido recebido do FDV mantém a numeração do FDV (`external_id`/`pedido_uuid`); o parâmetro vale para o número do ERP.
- **GET:** o `numero_inicial` mostrado é o piso de hoje, o maior entre o gravado e o contador atual (é o "padrão: o contador atual"), por isso nunca aparece em `padroes`.
- **Auditoria:** `pedido.parametro.alterado`, entidade `parametro`, `antes`/`depois` só com o que mudou; PUT idêntico não grava nem audita.
- **Painel:** `modules/pedido/web/parametros.ts` (`PAINEIS_PARAMETROS_PEDIDO`, painel "Pedido" com selo "a confirmar"), validado por `validarDescritores`.
