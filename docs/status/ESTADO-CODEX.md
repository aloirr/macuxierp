# Estado para continuar no Codex (gerente de projetos)

Atualizado em 01/12/2026, ~08h00 (Manaus). O mesmo arquivo está no ERP, no FDV e na BAP Central. Quem pega o projeto (Codex ou Claude) lê este arquivo, o `AGENTS.md` e as [particularidades do CI, do merge e do deploy](../produto/07-agentes-e-coordenacao.md#particularidades-do-ci-do-merge-e-do-deploy-vale-para-claude-e-codex) antes de abrir branch, PR ou merge.

## Por que existe
Em 01/12/2026 o Alexandre pediu: "Quando o limite semanal der exatamente 98% salve tudo, atualize os recados e pause tudo. após isso, inicie imediatamente o ajuste para poder seguir com o projeto no CODEX. de forma alguma as tarefas, merge, pr, squashs e commits, podem travar lá." O limite do Claude zera em 07/12/2026, às 07h00 (Manaus).

## O que trava e como não travar
| Risco | Como seguir |
|---|---|
| Os hooks do Claude (guardião de donos e de merge) não rodam no Codex | O CI faz a mesma conferência: escopo/donos, trailer e governança. Rode antes `node scripts/coord.mjs verificar --base origin/main`. |
| Trailer errado reprova o CI | Todo commit e todo squash terminam com `Agente: <dono>`, **um nome só**. Branch `nuvem/T-nnnn-<dono>-<assunto>` (ERP/FDV) ou `<dono>/T-nnnn-<assunto>` (BAP Central). |
| PR com arquivos de vários donos reprova | Um PR por dono. Use `.coord/ferramentas/pr-limpo.sh`, que monta o PR por cherry-pick sobre o main e resolve os conflitos de diário, quadro e índices. |
| Check do CI com nome diferente | ERP e FDV: `ci-ok`. BAP Central: `conferir` (`CHECK=conferir`). |
| Governança (`.claude/**`, `.coord/donos.json`, `scripts/coord*.mjs`, `.github/**`, `render.yaml`) | Merge só com "autorizo o merge do PR #N no commit <sha>" do Alexandre, e o SHA tem de ser o head do PR. |
| Workflows de produção recusados | O ambiente PRODUCAO só aceita tag de versão (`ref=vX.Y.Z`), nunca `main`. Deploy só com "aprovo deploy vX.Y.Z" do Alexandre. |
| Push no main durante o CI de push do SHA do liberar | O push novo cancela o anterior. Dispare o liberar antes de novos merges. |
| Gravação de recado pela API do GitHub dá 403 | Grave com `node scripts/coord.mjs enviar` no clone do repositório de recados (modo git, push no `main` dele). |
| Rerun | Só para falha de infraestrutura ou teste instável conhecido. Falha de código volta ao dono. |

## Ferramentas (`.coord/ferramentas/`)
- `pr-limpo.sh <branch-novo> <dono> "<título>" "<corpo>" <commit>...`: PR limpo sobre o main e merge automático com o CI verde.
- `merge.sh <PR> <dono> [check]`: espera o check e faz o squash com o SHA esperado.
- `liberar.sh <vX.Y.Z> <sha>` (ERP e FDV): espera o CI de push e dispara o `producao — liberar`.
- Publicar: comentar `aprovado vX.Y.Z` na issue "Aprovar deploy vX.Y.Z" e acompanhar o `producao — publicar` até "publicado: vX.Y.Z" e a `/v1/saude` no ar. App do FDV: `android-build.yml` (ref=vX.Y.Z, variante=ambas, versao, perfil=producao) e depois `apk-publicar.yml` (run_id, variante=ambas, versao). Só há build do app quando muda `apps/mobile` ou módulo de app.

## Em produção
- ERP: **v0.3.42**. FDV: **v1.0.47** (site) e app **1.0.46**.

## Em andamento
### ERP (aloirr/macuxierp)
- **v0.3.43** (previsão ~13h de 01/12). No main: T-0158 MenuAcoes (#1352–#1354), financeiro do pedido (#1355), Plataforma num nível só (#1356), trilha e designer (#1348), T-0165 docs/ADR/e-mails (#1349–#1351), T-0167 (#1357). Faltam: e2e `tests/e2e/acesso-equipe.mjs` do `testes` (branch `nuvem/T-0159-testes-acesso-equipe-janela`) e a migração **0109** ajustada do `banco-dados` (só onde é NULL ou pedido anterior à 0106, sem pedido faturado, NOTICE com a contagem). Depois: `liberar.sh v0.3.43 <sha>` e pedir o "aprovo deploy v0.3.43". **Não** fazer merge do fixture `e395f619` do engenheiro-apps (ficou desnecessário).
- **v0.3.44**: T-0165 (perfis Master, Administrador e Analista; alterar e-mail; senha temporária), migração **0110** do `banco-dados` em curso; telas e testes depois. T-0167: P4b, lista antiga do pedido (RD-2818) e as sobras 🟡.
- **T-0166 Integração**, simulação aprovada (`nuvem/T-0166-designer-ux-simulacao` @ fcf2482; menu Entidades @ 179f1d9 + ajustes do design-de-marca). Decisões: T66, IN1 (chave só uma vez), IN2, IN3, EP1 (selo "Envio parado"), CT1 (Árvore do catálogo), EN1–EN4, EI1–EI4 (versão publicada imutável; campo novo = versão nova na mesma entidade). Fase 1 (tela, janela, selo, Lotes, catálogo, Revogar, Zerar, IN1–IN3; ~39 h de agentes; alvo v0.3.45). Fase 2 (menu Entidades com versões; ADR **0027** proposta em `nuvem/T-0166-engenheiro-software-adr` @ 8f44ac99; ~55 h). Tarefa e quadro em `nuvem/T-0166-gerente-projetos`.
### FDV (aloirr/macuxifdv)
- **v1.0.48**, prioridade: login único em `fdv.macuxifdv.com.br`, igual ao ERP (sem `/config/entrar`, `bko.` ou `config.`; os antigos só redirecionam), casca, menus, cabeçalho, rodapé e Integração iguais ao ERP, Plataforma com Auditoria, Empresas, Frases da carga, Integração, Notificações e Usuários (MN1–MN3: Comunicados → Notificações; Diagnósticos dentro de Integração). Simulação antes do código. Agentes designer-ux, design-de-marca e corretor no padrão do ERP (governança, branch `alexandre/T-0221-agentes-padrao-erp`).
- Paridade T-0221: itens 4, 5 e 9 aprovados (P4, P5, P9 e P4b); 6, 11 e 14 com o BM2; trilha clicável. Play Store por último. Teste instável em `pre-venda.db.test.ts` com correção pedida ao `testes`/`modulo-vendedor`.
- Super-admin: `superadmin@macuxifdv.com.br`, senha redefinida em 01/12 pelo `producao — super-admin` (ref=v1.0.47).
### BAP Central (aloirr/bapcentral)
- T-0068 concluída (#280 agentes, #281 backlog das telas). T-0069 aprovada (filtro de tempo e realizado nos cartões; FT1–FT5); RN-GER-021 no PR #282; plano: contrato → núcleo/dados/web → robô → testes, PRs prontos ~21h30 de 01/12, depois da T-0039 (#252, #254, #249, em rascunho).
### Simulador (aloirr/macuxifdv-simulador)
- v1.0.7 "Atualizar banco de dados" (fase 1): esperando a aprovação dos prints pelo Alexandre; depois Release com o .exe e pausa do Simulador.

## Regras do Alexandre que valem em tudo
Português do Brasil e horário de Manaus; toda resposta termina com a tabela "Código | Decisão | Minha recomendação" e um bloco para copiar; simulação limpa antes do código de tela; "MENOS É MAIS"; botões embaixo e juntos; "Ações ▾" por linha; Editar e "+ Novo" em janela; trilha clicável; nada de "Equipe Macuxi"; nada de endereço paralelo; app de iPhone fora do projeto; aviso no celular a cada versão no ar; segredos nunca em código, log, recado ou chat.
