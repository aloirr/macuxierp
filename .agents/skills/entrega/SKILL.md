---
name: entrega
description: Fecha a sprint do Macuxi ERP — qualidade, revisão, recados pendentes, quadro, status e roteiro de demonstração.
disable-model-invocation: true
---

1. Rode `pnpm lint`, `pnpm typecheck`, `pnpm test`. Falhou → pare e mostre o erro e o agente dono.
2. `node scripts/coord.mjs pendencias`: nenhuma pendência aberta de tarefas da sprint (ou justificativa).
3. Donos: em branch de agente (`agente/T-nnnn-<agente>`) ou com trailer `Agente:`, rode `node scripts/coord.mjs verificar <agente> --base origin/main` (sem o agente, ele é inferido do branch/trailer) — saída 0 = OK, 1 = violação, 2 = erro de uso. Sem agente definido (sprint inteira na árvore compartilhada), rode `node scripts/coord.mjs verificar --por-dono`: alterações agrupadas por dono, sem caminhos `sem-dono` ou `congelado`. Violação → pare e mostre o arquivo e o dono.
4. Reúna os pareceres de Engenharia, Testes, Corretor de Redundância, UX e Marca para a revisão em entrega. UX e Marca registram a triagem quando o escopo não altera superfície visual.
5. Confira os critérios de pronto da sprint em `docs/produto/05-roadmap.md`.
6. Atualize `.coord/quadro.md`, `docs/backlog.md` e `docs/status/AAAA-MM-DD.md` (o que entrou, testes por pacote, pendências, riscos, próximo passo).
7. Envie recado `entrega` para `alexandre` com um roteiro de demonstração de 5 a 8 passos.

**1 push por PR** e testes de banco na sessão antes do push: doc 07, seção 3, e `CLAUDE.md`.

**Antes do push** (regra herdada do FDV: um PR quebrou dependentes que não rodaram): `bash tests/scripts/rodar-antes-do-push.sh` (afetados e dependentes, banco e `tests/`; cole o bloco no PR). Uso: `docs/testes/antes-do-push.md`.

## PR e merge comuns

A autonomia de Alexandre está em R-20261128-210103-gerente-projetos. O gerente abre o PR comum depois dos gates da sessão e faz squash merge automaticamente com CI verde no PR, na base e no `main`, pareceres da revisão e SHA do head conferidos. Siga a regra de um dono por branch e o guardião do projeto.

PR de governança segue o caminho do `AGENTS.md`. Para fazer merge de governança, o guardião exige recado de Alexandre com a autorização literal `autorizo o merge do PR #N no commit <sha>`, com o número do PR e o SHA completo. Deploy, habilitação de produção e ativação fiscal seguem seus respectivos procedimentos e autorizações.

Use `status` para resumir versões, próxima previsão e decisões.
