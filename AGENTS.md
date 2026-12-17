# Macuxi ERP — guia do repositório para o Claude Code

ERP **100% na nuvem**, multiempresa (SaaS), integrado direto ao **Macuxi FDV** (força de vendas). Roda em **https://erp.macuxifdv.com.br**, na mesma VM, no mesmo servidor PostgreSQL e com as mesmas conexões de produção do FDV, mas com **banco, papéis, serviço e prefixo de arquivos próprios**.
Tudo em **português do Brasil** (respostas, recados, commits, docs). Código segue o padrão já existente.

Mesmos moldes do `aloirr/macuxifdv` (recados, agentes, regras, guardião, CI, PR, deploy com aprovação, ADRs e quadro). **Copie a regra, não o conteúdo:** onde o FDV fala de vendedor, promotor ou app Android, o ERP fala de cadastro, pedido, faturamento e fiscal. O FDV é só consulta e cópia: nenhum agente altera o `aloirr/macuxifdv`.

## Documentos de referência
`docs/produto/` — 01 visão e escopo · 02 módulos e requisitos (RF) · 03 regras e permissões (RN) · 04 arquitetura e dados · 05 roadmap e previsão · 06 integração com o Macuxi FDV · 07 agentes e coordenação. Decisões: `docs/decisoes/` (ADR). Status: `docs/status/`.

## Estrutura
```
apps/web (BKO do ERP, Next.js) · apps/api (Fastify, monólito modular) · apps/worker (filas: SEFAZ, integração FDV)
modules/<core|cadastros|pedido|faturamento|fiscal|integracao-fdv>/{manifest.ts,domain,contracts,api,web,db}
packages/{platform-sdk,ui,config} · db/ (migrações, RLS, seeds, tabelas fiscais) · tests/ · .coord/ · .claude/
docs/produto/01..07 · docs/decisoes/ (ADR)
```

## Comandos
`pnpm install` · `pnpm dev` · `pnpm lint` · `pnpm typecheck` · `pnpm test` · `pnpm --filter <pacote> test`
Postgres local na sessão, sem Docker: `bash db/scripts/pg-local.sh`. Antes do push: `bash tests/scripts/rodar-antes-do-push.sh`.
Coordenação: `node scripts/coord.mjs` (caixa, enviar, pendencias, ler, fio, lido, dono, verificar).
**Graphify antes de ler código** (pedido do Alexandre, R-20261122-035710; vale para subagentes também): primeiro `graphify-out/GRAPH_REPORT.md`; depois `graphify explain "<símbolo>"`, `graphify path "A" "B"` e `graphify section "docs/x.md#Seção"` para achar o arquivo e o trecho; `Read` só do trecho necessário (offset/limit). Se o "Built from commit" do relatório não for o HEAD (por exemplo, depois de juntar o main), rode `graphify update .`, que não usa LLM nem tem custo.
Repositório: `aloirr/macuxierp`. Recados: `aloirr/macuxierp-recados`. **Time 100% na nuvem** (sessões do claude.ai/code, Linux, bash), com PR e CI no GitHub. **Sem Docker** nos agentes.
**Horário de Manaus** (UTC−4) em texto para pessoas (recados, docs, relatórios); banco e carimbos técnicos em UTC. Confira com `TZ=America/Manaus date` antes de escrever a hora; o relógio do container é UTC.

## Regras inegociáveis
1. **Fronteiras**: módulo importa só `packages/*` e `modules/*/contracts`; nunca lê tabela de outro schema. O ERP **nunca lê tabela do FDV**: fala com o FDV só pela API do Hub (`/integracao/v1`).
2. Regra de negócio no `domain` do módulo, função pura, teste antes, citando `RN-...`. A API sempre revalida.
3. Tipos só de `contracts` (Zod). Eventos `<modulo>.<entidade>.<fato>@vN`; mudança incompatível = nova versão + ADR.
4. Dinheiro em centavos, com o arredondamento do Manual da NF-e; datas UTC (exibição no fuso do tenant); UUID; escrita idempotente.
5. Toda tabela: `id`, `tenant_id`, `created_at`, `updated_at`, `deleted_at`, `external_id`; RLS ligado.
6. Toda rota checa perfil, tenant e **licença do módulo**.
7. **Fiscal:**
   - numeração da NF-e sequencial por série e filial, **sem buraco** (buraco só por inutilização);
   - nota autorizada **nunca é editada** (só evento);
   - homologação e produção **separadas por tenant e filial emissora**; a troca para produção só com "aprovo produção fiscal <empresa>" do Alexandre;
   - o XML autorizado é **guardado antes de qualquer outra coisa**, imutável, por no mínimo 5 anos.
8. **LGPD** (a Macuxi ERP é operadora dos dados do cliente): sem dado pessoal em log; o cliente exporta os próprios dados a qualquer hora; a exclusão segue o prazo fiscal de guarda.
9. **Segredos**: nada em código, recado ou log. O certificado A1 e a senha dele ficam criptografados no banco, com a chave no secret do servidor. Secret do GitHub e `.env` de produção só o Alexandre cria. O A1 nunca é colado em chat ou recado.
10. Commit, push e PR só pelo fluxo de PR: um PR por dono e por lote.
11. **MENOS É MAIS ("Enxuto e confortável")** (Alexandre, 27/11/2026, R-20261127-174851):
   - toda página preenche 100% da largura horizontal na grade de 12 colunas antes de descer, com campos curtos em poucas colunas (1 a 2 colunas), cartões lado a lado e a última linha de cartões esticando sem sobra lateral;
   - os tamanhos e tokens padrão vêm do `packages/ui` e são iguais em todas as páginas; vale para quem **monta** (`engenheiro-apps` e módulos) e para quem revisa;
   - toda simulação passa antes pelos 3 revisores (`corretor-redundancias` zero achado, `designer-ux`, `design-de-marca`) antes de exibir (`1366`, `1920` BKO/ERP e `390 px`); **Paridade 1:1** ERP ↔ FDV nas superfícies equivalentes; logos só em SVG/ativo oficial com área de proteção (proibido logo em texto e proibido marcas comerciais de terceiros nas telas).
12. **Botões sempre embaixo e juntos** (Alexandre, 27/11/2026 17h58, regra de marca e design): barra única de botões no rodapé de cada bloco e barra fixa no rodapé da página (ação principal à esquerda, secundários/destrutivos à direita); fora dela, apenas busca, filtros e links/`Ações ▾` de linha.
13. **Inclusão e edição em Popup sobre a origem** (07–08/12/2026): `+ Novo`, `Incluir`, `Editar` e `Alterar` abrem modal sobre a consulta preservando busca, filtros, empresa ativa, seleção, página, rolagem e foco (`<= 640 px`: folha tela cheia abaixo do topo, cabeçalho Azul noite, `← Voltar` `44 px`).
14. **Regra global única de senha** (08/12/2026): mínimo de **8 caracteres**, com **letras** e **caractere especial**, para todas as senhas e perfis (inclusive Superadmin).

## Time de agentes
A sessão principal roda como **`gerente-projetos`** (`.claude/settings.json`), que comanda: `engenheiro-software` (plataforma, API, worker, SDK, contratos, CI, ADRs, revisão final), `engenheiro-apps` (só o shell web do BKO, sem mobile), `designer-ux` (`packages/ui`, `docs/design/`), `design-de-marca` (a mesma marca Macuxi do FDV; o manual da marca do FDV é a fonte), `banco-dados`, `testes`, `corretor-redundancias` e os agentes `modulo-core`, `modulo-cadastros`, `modulo-pedido`, `modulo-faturamento`, `modulo-fiscal`, `modulo-integracao-fdv`.
**Cada agente altera só os próprios caminhos (`.coord/donos.json`) e fala com os outros por recados** (skill `protocolo-recados`). O guardião (`.claude/hooks/`) bloqueia o resto. **Nunca use `MACUXI_GUARDA=off`.**
Sessão fixa: **"MacuxiERP - Gerente Projeto"** (rondas a cada 15–20 min; comando único para ERP e FDV; o Agente PO separado foi descontinuado em 06/12/2026).
**Sessões de agente** (Alexandre, R-20261124-173112): toda sessão nova que o gerente abre usa **Opus 5.5 com esforço médio** (`model: claude-opus-5-5`, `effort: medium`). A sessão trabalha como o dono da tarefa: não abre outras sessões e não faz merge (merge comum é do gerente).
Skills: `/status`, `/feature <RF ou descrição>`, `/entrega`, `/design-de-marca`.
**Chat com o Alexandre:** blocos curtos sem tabelas largas; decisões pendentes num único bloco final com (a) contexto em 1–2 linhas, (b) recomendação clara e (c) bloco ```` ```txt ```` pronto para Copiar. Toda decisão do chat vira recado `aviso` para `todos` (texto literal, data e hora de Manaus); toda mudança relevante atualiza imediatamente `*-recados`, `.coord/quadro.md` e `docs/status/ESTADO-CODEX.md`.
**Backlog só com a palavra "backlog"** escrita pelo Alexandre. Fora da v1: compras, contas a pagar completo, contabilidade, SPED, NFC-e, NFS-e, produção e app mobile.

## Nuvem, PR e git
Toda tarefa roda numa sessão da nuvem, num branch `nuvem/*`, `alexandre/*` ou `agente/*`, com o trailer `Agente: <dono>` no último bloco de todo commit.
- **Só por PR**. Título `[PRONTO PARA MERGE] ...` quando estiver pronto. Merge (squash) depois do CI do PR verde, com o `main` verde. A gerência segue o [roteiro de squash de PR comum](docs/produto/07-agentes-e-coordenacao.md#squash-de-pr-comum-e-operação-do-codex-na-nuvem) para validar a sessão, conferir a revisão e registrar o resultado.
- **Codex na nuvem (zero login em Desktop compartilhado)**: use `MACUXI_AGENTE=gerente-projetos` e `MACUXI_GERENTE_UNICO=1` direto no Bash nativo do container (já autenticado em `gh`/`GH_TOKEN` e AWS via OIDC). **Proibido** abrir `codex` CLI aninhado (`codex login`, Device Auth, `hooks/list` ou Desktop compartilhado `"Assumir controle"`) ou sondar `gh pr merge ... --help`; em hosts que não disparam `.claude/settings.json` sozinhos, execute merges e comandos protegidos via `node scripts/ci/guardiao-exec.mjs -- <comando>`.
- **Antes de branch, PR, merge ou liberar**, leia as [particularidades do CI, do merge e do deploy](docs/produto/07-agentes-e-coordenacao.md#particularidades-do-ci-do-merge-e-do-deploy-vale-para-claude-e-codex): trailer com um nome só, "agente ambíguo", exceção de vários donos, `typecheck:tests`, fumaça das telas e liberar só em SHA com CI de push verde.
- **Governança** (`.claude/**`, `.coord/donos.json`, `scripts/coord*.mjs`, `.github/**`): PR próprio com `Agente: alexandre`; o merge só sai com `"autorizo o merge do PR #N no commit <sha de 40>"` do Alexandre.
- **CI**: o do PR roda escopo, governança, lint, fronteiras, typecheck (`--concurrency=2`) e build; a suíte completa roda uma vez por versão, no `producao-liberar`, no SHA da versão.
- **Preparo de versão do ERP.** O workflow `producao-liberar` (`producao — liberar versão`) pode ser executado diretamente pela conta GitHub que já tem permissão para o workflow, inclusive `aloirr` quando habilitada. O preparo roda a suíte no SHA da versão, prepara a imagem e abre a issue de aprovação com as permissões vigentes, o Guardião e os checks do SHA. O deploy depende da aprovação explícita posterior na issue.
- **Produção e Deploy**: AWS Lightsail Caminho 2 (08/12/2026) — VM `macuxi` 100% por pacotes `.tar.gz` offline no S3 privado + túnel `macuxi-aws-lightsail` + cofres `0600`, zero GitHub em execução; publicação por workflow (`producao-liberar` → issue → `"aprovado vX.Y.Z"` → `producao-aprovar` → `producao-publicar`) só com `"aprovo deploy vX.Y.Z"` do Alexandre. Uma publicação por vez na VM (ADR 0003).
- **Proibido**: force push, rebase do `main`, push direto ao `main`, merge com CI vermelho, apagar histórico.

## Definição de pronto
1. Nenhum PR sem testes verdes na sessão: unitários, banco e `tests/`, mais lint e typecheck, com o resumo no corpo do PR.
2. A suíte completa roda na sessão, no SHA final, antes do liberar.
3. O corretor revisa numa rodada só, antes do push. Um commit e um push por PR.
4. Job acima de 2× o tempo normal é cancelado e usa o rerun único, só para falha de infraestrutura.
5. A previsão é montada etapa por etapa, com o tempo do **dono** mais 15%, e muda só por motivo novo, escrito.
6. Decisão nova com a versão em fechamento vai ao Alexandre, com o impacto em minutos e as opções "entra nesta" ou "vai para a seguinte".
7. Revisão do engenheiro sem 🔴; validação do `design-de-marca` em mudança de cor ou layout; `node scripts/coord.mjs verificar` sem violações; quadro e docs atualizados.

## Tudo Local Antes do GitHub · 13/12/2026

Regra fixa do Alexandre para todos os agentes, inclusive Claude, Codex e Google. As revisões cabem a agentes distintos do autor, mesmo quando o projeto não tiver um perfil com o nome da função.

> Tudo Local Antes do GitHub: desenvolver, rodar banco local (Postgres sem Docker), testes, lint, typecheck, build, coord.mjs verificar, revisões independentes (revisor-codigo, corretor-redundancias e, quando houver tela/PDF/e-mail, designer-ux e design-de-marca) e todas as correções 100% localmente antes de abrir PR. Consolidar tudo do mesmo dono na rodada em 1 único PR limpo e subir ao GitHub somente no final (1 commit/push final por PR já revisado e verde localmente), exclusivamente para o CI final obrigatório (ci-ok/conferir), Guardiões, merge e deploy sob as autorizações vigentes. Não usar o GitHub Actions como ambiente de tentativa e erro.

## Regra fixa de execução e retomada · 16/12/2026

Vale para todos os agentes e tarefas abertas, inclusive após compactação ou troca de sessão.

- Antes de começar ou retomar, leia o último registro da tarefa e confira as mudanças desde então. Compare o código, os PRs, as execuções em curso e a versão publicada. Uma tarefa aberta pode aguardar apenas validação. Separe implementação, revisão, publicação e comprovação em uso.
- Mantenha um único registro no quadro, na tarefa ou no PR existente. Ao avançar, parar ou transferir, atualize responsável, revisão, evidências e IDs, bloqueio e próxima ação. Omita segredos e dados pessoais. Retome a execução existente pelo ID. Se houver dúvida sobre um disparo, confira o histórico antes de agir.
- Confira espaço, dependências, acessos e verificações acionadas pelos arquivos antes de trabalhar. Divida o trabalho sem sobrepor responsáveis. Execute em paralelo as etapas independentes e reúna as revisões aplicáveis sobre a mesma revisão final.
- Faça uma vez cada verificação local exigida para a revisão. Antes de repetir, registre o motivo e o alcance da repetição. Mudança relevante, evidência inválida, falha comprovada ou controle obrigatório justificam nova execução. Repita só o necessário e preserve o histórico. Em falha externa, confirme a recuperação antes da nova tentativa permitida.
- Respeite a regra Tudo Local Antes do GitHub, o CI final obrigatório, os Guardiões e as autorizações. Informe tempo medido, espera externa e economia estimada separadamente. Não prometa prazo de serviço indisponível.

## Regra fixa de integração contínua · 13/12/2026

Alexandre definiu este padrão para os projetos atuais e novos do ecossistema Macuxi e BAP.

- Medir o tempo total, a fila e as etapas mais lentas antes e depois da mudança. Comparar execuções verdes de escopo equivalente. Registrar os tempos reais e distinguir estimativas.
- Executar etapas independentes em paralelo quando houver ganho. Dividir suítes longas por duração, mantendo testes que compartilham estado no mesmo grupo. Isolar bancos, diretórios e artefatos. Respeitar a memória, a capacidade dos executores e o orçamento.
- Preservar escopo, testes, Guardiões, revisões e aprovações. Comprovar que a divisão cobre cada caso uma única vez, inclusive testes novos. Manter a verificação final obrigatória e bloquear falha, cancelamento ou ausência de qualquer etapa exigida para o escopo.
- Cancelar somente execuções superadas do mesmo PR. Separar chaves de cache por ferramenta e grupo. Não reutilizar credenciais, dados de clientes ou resultados de outra revisão como evidência.
- Manter publicação, migrações e deploy sob as autorizações próprias. Ao iniciar um projeto, incluir estas regras nas instruções do repositório e validar o CI no primeiro PR.

## Regra fixa de definição de entrega em produção · 16/12/2026

Regra fixa do Alexandre para todos os agentes e sessões, inclusive após compactação ou troca de sessão.

- Uma correção ou melhoria somente é considerada entregue quando estiver publicada em produção, disponível para uso e com funcionamento verificado após a publicação. Integrar o código ao `main` não encerra a tarefa.
- Cumprir o ciclo completo autorizado dos sistemas alterados: implementação, testes locais completos, revisões independentes obrigatórias, abertura de PR, CI e Guardiões verdes, merge, preparação da versão, publicação/deploy, conferência da versão publicada e comprovação do funcionamento em produção.
- Não solicitar novamente autorizações já concedidas pelo Alexandre. Quando um controle exigir aprovação específica (governança ou deploy nominal), apresentar imediatamente a solicitação consolidada e prosseguir com as demais etapas liberadas.
- Executar testes físicos em aparelho apenas por solicitação expressa do Alexandre e preservar dados, credenciais, histórico e integrações existentes.
