2026-11-24 — T-0093 — Zerar pedidos não faturados (domain, contrato e plugin contra portas; falta função do banco)
2026-11-28 — T-0132 — pedido propaga regra_aplicada/calc_st/calc_ipi no faturado@1 (aditivo); sem migração
2026-11-28 — T-0126 — página editar, acoes.editar por status/perfil, falhaDaEdicao (412/409), edicaoDoPedido, reexport fiscal e teto do p_aliq; tela do shell pendente (engenheiro-apps)
2026-11-30 — T-0152 — parâmetros do pedido: GET|PUT /v1/pedido/parametros/vendas-e-pedido (prefixo e número inicial), consumidor em proximoNumero, RN-PED-08, descritor do painel; sem migração (usa a 0100)
2026-11-30 — T-0158 (etapa 3) — API do pedido com o ajuste do cabeçalho: manual (tabela, preço base, rateio, frete modalidade), recebedor FDV (divergência sem recusa), visão e lista com o resumo; db.test escritos
2026-11-30 — T-0158 — etapa 5: camada pura das telas do pedido (lista 18 colunas, novo pedido, detalhe) em modules/pedido/web, com testes e prints; renderização no shell pedida ao engenheiro-apps
2026-11-30 — T-0158 — lista do pedido devolve divergencia_total_centavos (RN-PED-11, só origem fdv) no SQL e na memória; db.test e unitário
2026-11-30 — T-0158 — ajuste_incoerente (RN-PED-09) unificado no enum CodigoRecusaRecebimento; recebedor e serviço recusam com o código novo
2026-12-01 — T-0158 — v0.3.43 itens 1, 2 e 4: financeiro_info_centavos gravado como fonte única (lista, detalhe, evento) e descontoLiquidoItem no domain/contrato; web só formata
