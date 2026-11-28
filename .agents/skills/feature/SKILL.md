---
name: feature
description: Gerente de projetos conduz uma funcionalidade de ponta a ponta com o time (tarefa, desenho, banco, módulos, testes, revisão, fechamento).
argument-hint: <RF-... ou descrição da funcionalidade>
disable-model-invocation: true
---

Conduza a funcionalidade: **$ARGUMENTS**

O orquestrador encaminha a demanda ao gerente do ERP. O gerente abre e coordena os subagentes, define um dono por frente e registra dependências, evidências e a próxima previsão em horário de Manaus. Abra em paralelo as frentes independentes até o limite de três por tarefa e ajuste a fila às vagas da sessão. Diretriz registrada em R-20261128-210424-gerente-projetos.

Antes de explorar código, todo agente e subagente consulta `graphify-out/GRAPH_REPORT.md` e faz uma consulta direcionada no Graphify. Atualize o grafo se a revisão do relatório divergir do HEAD. Abra apenas os trechos indicados, conforme o `AGENTS.md`.

1. Crie a tarefa `.coord/tarefas/T-nnnn.md` (modelo em `.coord/modelos/tarefa.md`) com critérios de aceite verificáveis e atualize `.coord/quadro.md`. Mostre a Alexandre o resumo (objetivo, critérios, módulos e agentes) e aguarde a decisão quando o escopo ainda não tiver autorização. Reaproveite aprovações registradas para o mesmo escopo.
2. `engenheiro-software`: desenho técnico e contratos (`docs/desenho/T-nnnn.md`, `.coord/contratos/`).
3. `banco-dados`: schema e migração dos módulos afetados.
4. Mobilize os agentes dos módulos afetados.
5. `testes`: matriz de cenários e relatório critério → teste → resultado.
6. Registre os cinco pareceres na revisão pertinente: Engenharia, Testes, Corretor de Redundância, UX e Marca. Na etapa sem superfície visual, UX e Marca registram a triagem de escopo. Havendo bloqueio, devolva ao dono e revalide a correção sobre a nova revisão.
7. `node scripts/coord.mjs pendencias` e `node scripts/coord.mjs verificar` sem pendências/violações.
8. Siga `entrega` para abrir PRs comuns e fazer squash merge depois das verificações, pela autonomia registrada em R-20261128-210103-gerente-projetos. Atualize o quadro com o que foi feito, como testar, os PRs e SHAs, as pendências e o próximo marco.
