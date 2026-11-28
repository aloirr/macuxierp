---
name: status
description: Mostra o status do projeto Macuxi ERP — quadro da sprint, pendências e bloqueios entre agentes e recados para o Alexandre.
disable-model-invocation: true
---

Consulte `node scripts/coord.mjs pendencias`, `node scripts/coord.mjs caixa alexandre`, o quadro e a última confirmação de produção. Responda em até 12 linhas sempre que couber.

- Informe versão em produção, versão em trabalho e próxima versão planejada. Indique quando a próxima ainda não foi definida.
- Para o projeto e cada tarefa ativa, indique o próximo marco e a previsão em horário de Manaus. Indique o responsável e o andamento das tarefas. Use o tempo do dono mais 15% e registre a dependência quando a estimativa estiver indefinida.
- Publique nos recados o escopo, estado, evidência e próximo marco de cada atividade de subagente. Identifique dono, ID, `Início`, `Previsão` e `Conclusão` também para as reservas do Dot. Registre a hora de Manaus quando confirmada. Atualize nos marcos e registre a última observação ao encerrar.
- Identifique bloqueios com a evidência disponível e explique o que pode andar em paralelo.
- Mantenha uma frente local com subagentes e acompanhe em paralelo as tarefas independentes reservadas na `FILA DOT`. Use `protocolo-recados` para publicar e acompanhar as reservas, inclusive quando houver capacidade no Codex.
- Registre `CAPACIDADE CODEX: 7/7 agentes no total (1 orquestrador + 6 subagentes)` quando o orquestrador confirmar a saturação. Inclua a hora de Manaus e validade de 30 minutos. Sem confirmação atual, indique `CAPACIDADE CODEX: desconhecida`.
- Reúna as decisões que dependem de Alexandre em um bloco curto, com recomendação pronta para copiar e colar. Registre a decisão literal em recado e atualize o quadro para a próxima conta ou sessão.
