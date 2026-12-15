# Estado para continuar no Codex (gerente de projetos)

Atualizado em **15/12/2026 13h56 (Manaus, UTC−4)**.

## Thathyany e catálogo

O ERP e o Mail `v0.3.89` entraram em produção em 15/12/2026 às 13h45 de Manaus. A carga, a edição e a consulta de produtos aceitam até 32 referências por produto e 20.000 caracteres de aplicação. Se a empresa configurou limites menores, eles prevalecem. A migração `0157` foi aplicada. O ERP e o Mail responderam HTTP 200 com o banco em ordem.

O simulador Thathyany `v1.0.26` foi publicado às 13h48. O ZIP público tem o mesmo SHA-256 do pacote gerado no Windows. O código do ERP identificou a nova versão em consulta local ao GitHub. O simulador consultou a saúde e o contrato do ERP em produção, sem gravar produtos. Na conferência local, aceitou os dois limites e bloqueou tanto a 33ª referência quanto o caractere 20.001. O ensaio de integração com ERP e FDV usou 56.492 registros de demonstração.

Os PRs #1798, #1800 e #1803 a #1805 compõem a entrega em `b700ac295310d15ccdd0cac41e83e7ba61b39413`. Os originais #1799, #1801 e #1802 foram preservados. A issue #1806 reúne a aprovação e o pacote. Preparo #49598287545, aprovação #49605866434 e publicação #49605977815. Recados `R-20261215-124224-gerente-projetos` e `R-20261215-135501-gerente-projetos`.

## Macuxi ERP `v0.3.88` + Mail `v0.3.88` — histórico da publicação na VM `macuxi`

- **Publicação concluída em 14/12/2026 às 20h21 (Manaus)** após aprovação nominal do Alexandre na Issue `#1796` (`CLOSED`).
- **Rastreabilidade:** `main@f450ad6ffc4fd74b03eb8e63f25f66d73df4e290` · `producao-liberar` `#49424794467` (25/25 jobs verdes) → `producao-aprovar` `#49427834481` → `producao-publicar` `#49427921199`.
- **Saúde ao vivo confirmada:** `https://erp.macuxifdv.com.br/v1/saude` (`versao: "v0.3.88"`, `modo: "operacao"`, `banco: "ok"`, `smtp: "ativo"`) e `https://mail.macuxifdv.com.br/saude` (`versao: "v0.3.88"`, `banco: "ok"`).
- **Recado oficial:** `R-20261215-003305-gerente-projetos` (`aloirr/macuxierp-recados@399a351`). PRs históricos `#1791`–`#1794` preservados sem alteração.

## Auditoria 12/12/2026 — 100% concluída no `main` (`d683b8ed`): Onda 1 + Governança + CI Paralelo + Onda 2 (`V1` e `V2`)

Todos os achados P2/P3 (não visuais e visuais aprovados nas simulações `V1–V6`) e a paralelização do CI do Macuxi ERP foram validados localmente, aprovados nas revisões independentes (`revisor-codigo` e `corretor-redundancias`, `LIBERADO` com `0` achados) e mesclados no `main` via Guardião:

- **Governança e CI Paralelo (autorizados nominalmente pelo Alexandre em 13/12/2026):**
  - **`#1776`** (`0d6d554e`, `alexandre`): endurecimento de segurança em `mail-publicar` (`3A-04`).
  - **`#1770`** (`9a235785`, `alexandre`): CI paralelo (`estático (build)`, `estático (typecheck)` e `estático (verificar)` em paralelo).
  - **`#1771`** (`ec347122`, `alexandre`): regra fixa de desempenho e paralelismo de CI (`13/12/2026`) em `AGENTS.md`/`CLAUDE.md`.
- **Onda 2 visual (`V1` e `V2`, 5/5 PRs mesclados no `main@d683b8ed`):**
  - **`#1784`** (`ba25b025`, `designer-ux`): modelos HTML de e-mail (`ACH-3B-09`) e tokens `@macuxierp/ui` (`Abas` mobile `44 px`, `.situacao-ativa-texto`, `IconeSino`).
  - **`#1785`** (`f2d62a40`, `engenheiro-software`): e-mails HTML do `platform-sdk` (`ACH-3B-09`, paridade 1:1 com `designer-ux`, `@<wbr>`, sem `Código da empresa`).
  - **`#1786`** (`f61d7584`, `modulo-pedido`): remoção de código interno `RN-PED-10` em texto de tela (`ACH-3B-10`) e painel de Pedido em 12 colunas.
  - **`#1787`** (`59fee805`, `modulo-cadastros`): ajustes de `Parâmetros` e `Tabela de Preços` (`V2`).
  - **`#1788`** (`d683b8ed`, `engenheiro-apps`): paridade visual `V2` no BKO/Portal (`ACH-3B-11..19`, `RD-3C-03`: assinatura `AssinaturaErp` no login, botões juntos à esquerda em `Nova empresa` e `Pedidos`, zero Sol laranja sobre fundo claro, zero `(opcional)` redundante, `Ativo`/`Ativa` sem pílula repetida, `Seja bem-vindo!`, filtros curtos em 2 colunas e proteção de coluna sob sticky; `545/545` Vitest + typecheck + eslint + `ci-ok: pass`).
- **Produção na VM `macuxi`:** preservada intacta em **`v0.3.87`** (nenhum deploy ou reconciliação real executado sem autorização explícita).

### Onda 1 — Lote P2/P3 não visual (`#1772`–`#1782`, concluído no `main`)

Todos os **10 PRs comuns** de correção não visual P2/P3 do Macuxi ERP foram validados localmente com Postgres 16 real sem Docker, aprovados na revisão independente (`LIBERADO`) e mesclados no `main` via Guardião:
- **`#1772`** (`b49d975a`, `banco-dados`): migração `0155` (índices prefixos de FKs `1D-07` e fallback Simulador `v1.0.24` `1A-03`).
- **`#1773`** (`388cb529`, `engenheiro-software`): política global de senha, teto de 3 sessões BKO (`RN-CORE-41`), `publicarEmLote` e linter DB.
- **`#1774`** (`308f5b1b`, `banco-dados`): migração `0156` (`vendedor_identidade_rest` e atualização `external_id` de estoque pelo worker).
- **`#1775`** (`b7ed7b25`, `gerente-projetos`): alinhamento documental de `RN-CORE-10` e `RN-CORE-41`.
- **`#1777`** (`1efe62f0`, `modulo-core`): ciclo de notificações da plataforma e ajustes SQL (`1C-04` ERP).
- **`#1778`** (`7b5bd085`, `modulo-faturamento`): notas fiscais por vendedor na API REST `/v1`.
- **`#1779`** (`7fe12240`, `modulo-pedido`): pedido cancelado no retorno REST (`2B-07`).
- **`#1780`** (`1b0f66d6`, `modulo-cadastros`): estoque em lote com `external_id` e reativação (`1D-05`/`1D-06`/`1D-08`).
- **`#1781`** (`003066fd`, `testes`): reativação `notificacoes-sino` (`3A-05`) e roteiro `v1.0.24`/`v0.3.87`/`v1.0.87` (`1A-03`).
- **`#1782`** (`2a8621a7`, `engenheiro-apps`): proteção de rotas BKO e isolamento Vitest/Next standalone (`3A-03`).

## Produção atual — Macuxi ERP `v0.3.87` na VM `macuxi` (13/12/2026 08h36 Manaus)

- **Versão publicada:** `v0.3.87` (`main@ec6cfd31c99ddcde532cf2adbcd22023f0012c77`, Issue [`#1768`](https://github.com/aloirr/macuxierp/issues/1768) aprovada e fechada).
- **Esteira Turbo (100% verde):** `producao-liberar` [`#49100051457`](https://github.com/aloirr/macuxierp/actions/runs/49100051457) (24/24 jobs: 6/6 pacotes, 3/3 integração PG16, 7/7 E2E Playwright, staging S3) → `producao-aprovar` [`#49104551670`](https://github.com/aloirr/macuxierp/actions/runs/49104551670) → `producao-publicar` [`#49104613800`](https://github.com/aloirr/macuxierp/actions/runs/49104613800).
- **Alinhamentos pós-P1 incluídos:** `#1765` (`quadro.md`/`ESTADO-CODEX.md`), `#1766` (`modulo-pedido`, `manifest.test.ts` com 6 eventos) e `#1767` (`testes`, `entrada-v1.db.test.ts` e `prazo-medio-lote-erro.db.test.ts` 50/50 em PG16).
- **Observação:** nenhuma reconciliação manual em banco de produção foi executada.

## Auditoria completa 12/12/2026 — 100% dos achados P0 e P1 do Macuxi ERP no `main` (`8c634814`)

Todos os **9 PRs** de correção do Macuxi ERP autorizados pelo Alexandre (Lotes 1 a 4 — 3 P0 + todos os P1) foram validados em PG16 local real sem Docker, aprovados pela revisão independente (`0 🔴 / 0 🟡`) e mesclados no `main` via Guardião (`CI` de push verde `#49073580800` em `8c634814`):
- **`#1755`** (`b386504e`, `banco-dados`) — **P0 `2A-02` BD:** migração `0154_sessao_tocar_validar_usuario_tenant.sql` exigindo usuário e tenant ativos em `plataforma.sessao_tocar`.
- **`#1756`** (`e1dabf34`, `engenheiro-apps`) — **P0 `ACH-3B-01`:** `method="post"` no Login e em 7 formulários de senha/segredo + guarda estática em `apps/web/src`.
- **`#1757`** (`51ee5556`, `modulo-pedido`) — **P0 `2B-00` + P1 `2B-05`:** `evitarDuploAjusteCabecalho` + evento `pedido.pedido.retorno_operacional@1` na outbox e `manifest.ts`.
- **`#1758`** (`af1e42cf`, `modulo-core`) — **P0 `2A-02` API:** `revogarSessoesUsuario` revogando `plataforma.sessao` em inativação/exclusão/reset de senha.
- **`#1759`** (`ef5a92bb`, `engenheiro-software`) — **P1 `2A-03` + P1 `3A-01` + `2B-05` SDK:** limpeza do cache de inatividade 30 s, revogação Bearer-only em `/v1/auth/sair`, checagem de `tenant.situacao`, correção do auto-update de `macuxierp-mail` e 18º evento no SDK/OpenAPI.
- **`#1760`** (`9cc5b6dc`, `designer-ux`) — **P1 `ACH-3B-02` UI:** `--mx-altura-rodape-legal-celular` em `<= 640 px` e prevenção de loop no `ResizeObserver`.
- **`#1761`** (`5f6e3363`, `modulo-integracao-fdv`) — **P1 `2B-04` ERP:** devolução de `cliente_external_id` na aprovação/vínculo de pré-cadastro.
- **`#1762`** (`1a36d813`, `engenheiro-apps`) — **P1 `ACH-3B-02` + `ACH-3B-06`:** `RodapeLegalCliente` (`ResizeObserver`), confirmação `"Descartar as alterações?"` em Usuários/Perfis e alinhamento `api-rest.test.ts`.
- **`#1763`** (`8c634814`, `modulo-cadastros`) — **P1 `2B-02` + `1D-03` + `1D-04`:** `forma_external_id` preservado em prazos/BKO, bloqueio de `forma_pagamento` com `codigo` duplicado, carga em blocos de 100 sob `SAVEPOINT` com restauração completa + `concluido_em` real.

**Situação operacional:** produção na VM `macuxi` intacta (`v0.3.86`); nenhum deploy ou reconciliação real executado. Recado `R-20261213-060144-gerente-projetos`. No ecossistema: Catálogo BAP 100% mesclado (`#301`, `#302`), Macuxi FDV com 8/8 PRs (`#1428`–`#1435`) CI verde + `LIBERADO` na fila `[PRONTO PARA MERGE]` (aguardando destravar a run cancelada `#49058110562` em `fdv main@bbf3a7fa`), e BAP Central `#342` `LIBERADO` aguardando conclusão do `conferir`.

## Nova rodada da Thathy • cadastros, pedido e operação das telas

ERP `v0.3.85`, FDV e APKs `v1.0.85` publicados. Versão proposta aqui para aprovação após os testes em main, `v0.3.86`. O ZIP da versão `v1.0.24` do Simulador exige aprovação para a publicação automática do [macuxifdv-simulador #33](https://github.com/aloirr/macuxifdv-simulador/pull/33). A nova rodada foi autorizada para correção com Guardiões e CI verdes. O preparo de versão termina na issue de aprovação. Não há autorização para conciliar bases reais ou publicar as novas versões de ERP e FDV.

### Testes cruzados

- Bases fictícias com PostgreSQL 16 e SQLite descartáveis. A carga anterior de 56.492 registros foi conferida até o espelho. A nova amostra percorreu os oito tipos de cadastro e suas tabelas operacionais.
- [macuxifdv-simulador #32](https://github.com/aloirr/macuxifdv-simulador/pull/32) e [macuxierp #1749](https://github.com/aloirr/macuxierp/pull/1749). O saldo imediato agora é calculado por filial e produto com os depósitos ativos. A alteração e a baixa responderam HTTP 200 e os dois destinos acompanharam 78 → 17 → 0. A baixa de dependentes com referências já inativas exige que o vínculo tenha sido previamente gravado. Inclusões continuam exigindo referências ativas.
- [macuxifdv #1408](https://github.com/aloirr/macuxifdv/pull/1408). A forma e o prazo foram inativados nos dois sistemas. Na simulação de rejeição da página inicial, a última página válida não avançou a marca. O reenvio respeitou a cadência de 15 minutos e terminou sem duplicação.
- [macuxierp #1747](https://github.com/aloirr/macuxierp/pull/1747) e [macuxifdv #1409](https://github.com/aloirr/macuxifdv/pull/1409). Três orçamentos independentes para o mesmo cliente chegaram ao destino, dois deles enfileirados juntos. O detalhe do vendedor acompanhou a separação e o cancelamento do pedido. A releitura do arquivo fiscal encontrou dois pedidos, três notas e três títulos depois dos estornos. O perfil de controle permaneceu vazio. O serviço fiscal foi simulado.
- [macuxifdv #1407](https://github.com/aloirr/macuxifdv/pull/1407). Criação e redefinição de operadores da plataforma passam pela política de senha na API. O teste de operadores foi executado com PostgreSQL obrigatório.

### Telas e operação

- [macuxierp #1748](https://github.com/aloirr/macuxierp/pull/1748). Em até 640 px, as janelas usam o cabeçalho Azul noite e Voltar de 44 px.
- Regressões de pedido passaram em 602 testes do pacote e 28 casos de integração. O contrato de retorno dá precedência ao estado final sem alterar o histórico gravado.
- [macuxifdv #1411](https://github.com/aloirr/macuxifdv/pull/1411). O teste do motor do app reabriu o SQLite após invalidar a sessão. Outro usuário não recebeu a fila. O dono original entrou com a nova senha e enviou a confirmação de leitura pendente. Esse teste não substitui a instalação em aparelho Android.
- [macuxifdv #1412](https://github.com/aloirr/macuxifdv/pull/1412). Em laboratório com 20 mil produtos, a primeira busca após a sincronização caiu de 3.060 para 18–22 ms. O p95 da sincronização com cinco clientes subiu de 12,303 para 15,179–17,837 s, dentro da meta de 60 s. Após reiniciar a API, sem sincronização, a primeira busca ainda levou 2,886 s. A montagem local com SQLite caiu de 4,8 para 2,1 s.
- [macuxierp #1750](https://github.com/aloirr/macuxierp/pull/1750) e [macuxierp #1751](https://github.com/aloirr/macuxierp/pull/1751). Os 12 links diretos da amostra abriram a janela sobre a lista. A ficha da empresa começou em consulta nos dois perfis. Usuário, programa e integração conservaram os rascunhos ao continuar editando. A 1.366 px, o CEP ganhou 103 px úteis e o teste de produto preencheu um EAN de 14 dígitos. No celular simulado, o perfil coube nos 390 px, as janelas medidas ofereceram Voltar de 44 px e a barra de Produtos ficou visível sem rolar a lista. Os controles de login têm altura de 44 px.
- A repetição completa do roteiro de renderização passou nas 105 navegações depois de uma interrupção ao editar pedido. Também passaram os 33 passos do BKO e os 12 de Receita. A amostra não cobre todos os documentos, perfis ou licenças.

### Instalações existentes

As correções não restauram orçamentos que não chegaram a ser gravados nem repetem automaticamente todos os registros ignorados por marcas antigas. Antes de qualquer acerto, levantar por empresa e origem as rejeições, as pendências da fila, os vínculos inativos, a posição de pedidos e a divergência entre depósitos e saldo. Não reiniciar cursores, limpar filas ou reprocessar bases reais sem autorização específica.

## Histórico • ensaio de integração da Thathyany

O ensaio usou dados fictícios, PostgreSQL local e bases SQLite descartáveis.

- **Integrados ao `main` do ERP.** [ERP #1738](https://github.com/aloirr/macuxierp/pull/1738) (`8bec1400`, [CI](https://github.com/aloirr/macuxierp/actions/runs/48967176708/job/150609723086)), [ERP #1739](https://github.com/aloirr/macuxierp/pull/1739) (`f274aced`, [CI](https://github.com/aloirr/macuxierp/actions/runs/48967645463/job/150611671060)), [ERP #1740](https://github.com/aloirr/macuxierp/pull/1740) (`e0bd7c68`, [CI](https://github.com/aloirr/macuxierp/actions/runs/48967718645/job/150611787515)), [ERP #1741](https://github.com/aloirr/macuxierp/pull/1741) (`05558c17`, [CI](https://github.com/aloirr/macuxierp/actions/runs/48968914658/job/150615735732)), [ERP #1742](https://github.com/aloirr/macuxierp/pull/1742) (`bdacc224`, [CI](https://github.com/aloirr/macuxierp/actions/runs/48968635542/job/150614751843)), [ERP #1743](https://github.com/aloirr/macuxierp/pull/1743) (`b253b7f3`, [CI](https://github.com/aloirr/macuxierp/actions/runs/48968292849/job/150613427995)), [ERP #1744](https://github.com/aloirr/macuxierp/pull/1744) (`b721a862`, [CI](https://github.com/aloirr/macuxierp/actions/runs/48969260371/job/150616996818)).
- **Integrados ao `main` do FDV.** [FDV #1401](https://github.com/aloirr/macuxifdv/pull/1401) (`8cd88957`, [CI](https://github.com/aloirr/macuxifdv/actions/runs/48969263785/job/150617303701)), [FDV #1402](https://github.com/aloirr/macuxifdv/pull/1402) (`41862655`, [CI](https://github.com/aloirr/macuxifdv/actions/runs/48968758636/job/150615738879)).
- **Em validação para merge.** O PR do Vendedor cobre o estorno por nota e a chave alfanumérica no faturamento. [FDV #1403](https://github.com/aloirr/macuxifdv/pull/1403)
- **Estoque por filial.** O saldo agregado REST saiu do ERP por filial como 10, 49 e 8 nas filiais fictícias `0101001`, `0101005` e `0101007`. O FDV reutilizou o depósito global `PADRAO` e mostrou só 8 na filial `0101006`. O consumidor passa a preservar o depósito explícito e usar a própria filial como referência para o saldo agregado.
- **Retorno fiscal por pedido.** O ERP informou o pedido faturado sem os dados da nota. BKO e Campo ficaram em `integrated` com zero notas. O retorno por pedido passa a fornecer a sequência de autorizações e estornos por nota, e o consumidor do FDV aplica os eventos de forma idempotente. O PR do Vendedor cobre a materialização do estorno e a aceitação da chave alfanumérica nessa etapa.
- **Delta de notas fiscais.** O delta de notas fiscais retornava `valor_total_cents`, enquanto o FDV exigia `total_cents`. O lote ficou com rejeições (`campo_obrigatorio`) e a nota não foi materializada. O ERP expõe referências de cliente, produto e pedido por visões sob RLS e preserva as permissões no restore. O FDV resolve o valor e os vínculos no consumo e valida a chave de acesso de NF-e com CNPJ alfanumérico no contrato de integração e na constraint de persistência.
- **Roteiro fiscal.** O ZIP do Simulador não traz inscrição estadual em `filial.csv`. A emissão local retornou HTTP 400 por IE ausente e HTTP 422 (`RN-FIS-01`) sem regra aplicável. Com IE, A1 de teste, regra vigente e homologação, o simulador da SEFAZ autorizou a NF-e (`tpAmb=2`, `cStat=100`). O roteiro lista os pré-requisitos e a conferência do retorno fiscal.
- **Validação local.** A carga completa com as correções aceitou 56.492 linhas nos oito cadastros, sem erro nos lotes, e o reenvio trouxe zero registros novos. O ensaio integrado confirmou os saldos 10, 49 e 8 nas filiais de origem. O Campo aceitou o pedido, o retorno REST trouxe a chave externa do produto e o delta levou a nota autorizada ao Campo e ao BKO sem webhook. Uma resposta antes do evento fiscal preservou a marca para tentar novamente. Uma nota inválida ficou com rejeições. Após reenvio e reabertura do SQLite, o perfil A manteve um pedido, uma nota e um título com os vínculos corretos e sem duplicatas. O perfil B permaneceu vazio.

**Implantação.** O ERP respondia `v0.3.84` e o FDV `v1.0.84` nas rotas de saúde. Os APKs oficiais Campo e Gestão publicados eram `v1.0.84` e o ZIP do Simulador era `v1.0.23`. As correções desta auditoria aguardam publicação. O piloto com as versões corrigidas e a reconciliação de saldos atribuídos à filial errada ou de notas já rejeitadas aguardam autorização.

## Estado anterior consolidado (`12/12/2026 06h36 Manaus`) — **Macuxi ERP `v0.3.84` em Produção + `PR #1736` no `main` (`2a8c8299`) + FDV `v1.0.84` (APKs `v1.0.84`) + Simulador `v1.0.23`**

- **Evolução no `main` pós-`v0.3.84` (`2a8c8299`, CI verde):** **PR `#1736`** (*"Testa o histórico de revisões de pré-cadastro do FDV"*), alinhado às correções de revisões de pré-cadastro e cursores por conexão ERP no FDV (`#1396`, já publicado em `v1.0.84`).
- **Produção ao vivo VM `macuxi`:**
  - **Macuxi ERP + Mail:** **`v0.3.84`** (`SHA bcc8e937`, Issue `#1734`, `producao-publicar` `48852979255` em `1m22s`, migração `0152`, `https://erp.macuxifdv.com.br/v1/saude` respondendo `v0.3.84`, `conferir-logos` verde).
  - **Macuxi FDV + Biblioteca + APKs:** **`v1.0.84`** (`SHA b45b0e9b`, Issue `#1399`, `producao-publicar` `48921263100`, APKs oficiais Campo e Gestão `v1.0.84` publicados no S3 via 100% OIDC).
  - **Macuxi Simulador Windows:** **`v1.0.23`** (`e61fe76`, PR `#30` saldo por depósito + bancos isolados por perfil e PR `#31`, `MacuxiSimulador.zip` na Release pública).
- **Situação das filas:** zero PRs abertos e zero issues abertas. Aguardando eventual handoff dos patches locais do Dot (estoque/NF-e) para PRs por dono e auditoria física no AWS Device Farm (`us-west-2`, APK `homologacao`).

## Estado anterior consolidado (`11/12/2026 15h08 Manaus`) — **Macuxi ERP `v0.3.84` + Macuxi Mail `v0.3.84` PUBLICADOS EM PRODUÇÃO na VM `macuxi` + Simulador `v1.0.22`:**
- **Correções de produção mergeadas e publicadas (`v0.3.84`, SHA `bcc8e937`, Issue `#1734`, `producao-liberar` `48848619848` → `producao-publicar` `48852979255` em `1m22s` via S3 offline + Ed25519):**
  - `banco-dados` **PR `#1732`**: migração **`0152_contas_unificadas_filtrar_email_nulo.sql`** aplicada em `macuxi_erp` (`GRANTs` reaplicados) filtrando vendedores sem acesso (`email IS NULL`) e `@sem-email.invalid` em `plataforma.contas_unificadas_listar()` e `plataforma.identidade_listar_contas_hub()`, e atualizando `simulador-thathyany` em `plataforma.programa_repositorio` para o pacote oficial único **`MacuxiSimulador.zip`** (`v1.0.22`, 86 endpoints).
  - `engenheiro-software` **PR `#1733`**: blindagem defensiva `normalizarEmailConta` (validando via `ContaUnificadaItem.shape.email`) em `apps/api/src/plataforma/contas-unificadas.ts` e `apps/api/src/plataforma/email.ts` (`usuarios-elegiveis`).
  - **Pré-requisito de `v0.3.83` (incluído em `v0.3.84`):** `T-0242` (campos obrigatórios destacados + `Plataforma › E-mail` unificado, com `#1727` `engenheiro-apps` + `#1728` `designer-ux` movendo `*` para CSS `::after` para `7/7` e2e Playwright verdes), `T-0243` (migração `0151` `external_id <= 200` + guias de chaves naturais limpas) e `T-0244` (`scripts/ci/guardiao-exec.mjs`).
- **Produção ao vivo VM `macuxi` (anterior):** `https://erp.macuxifdv.com.br/v1/saude` respondendo **`v0.3.84`** (4 provas pós-deploy confirmadas, `migracao_head: 0152`, `mailIncluido: true`, `conferir-logos` verde); **Macuxi FDV `v1.0.83`** + **APKs `v1.0.83`** no ar; **Macuxi Simulador `v1.0.22`** (`MacuxiSimulador.zip`) publicado. Recado `R-20261211-185950-gerente-projetos`. Zero PRs e zero issues abertas.

## Estado anterior consolidado (`11/12/2026 13h56 Manaus`) — **`T-0244` CONCLUÍDA NO `main` (Paridade 1:1 com `T-0256` no FDV): Fim de Login em Desktop Compartilhado no Codex (`scripts/ci/guardiao-exec.mjs`) + `v0.3.83` em Produção:**
- **Operação do Codex na nuvem sem Desktop compartilhado (`T-0244`):**
  - `engenheiro-software` **PR `#1730`** (`55f2c15c`): `scripts/ci/guardiao-exec.mjs` + `scripts/ci/guardiao-exec.test.mjs` (`5/5` verdes) executando `.claude/hooks/guarda-bash.mjs` (`PreToolUse` → comando → `PostToolUse`/`PostToolUseFailure`) em Node puro no Bash nativo do container (`GH_TOKEN` + AWS OIDC), sem `codex` CLI aninhado e sem login OAuth em Desktop compartilhado (`corretor-redundancias` `LIBERADO`, 0 achados).
  - `gerente-projetos`: proibição expressa de `codex` CLI aninhado / Desktop compartilhado e uso de `node scripts/ci/guardiao-exec.mjs -- <comando>` em `AGENTS.md`, `CLAUDE.md` e `docs/produto/07-agentes-e-coordenacao.md`.
- **Produção ao vivo VM `macuxi` (anterior):** Macuxi ERP **`v0.3.83`** publicada via Esteira Turbo (`producao-publicar` run `48838171283` concluída verde em `1m36s`, `/v1/saude` `modo: "operacao"`, `banco: "ok"`, `smtp: "ativo"`) + Macuxi Mail **`v0.3.81`**.

## Estado anterior consolidado (`11/12/2026 12h26 Manaus`) — **`T-0243` CONCLUÍDA NO `main` (Paridade 1:1 com `T-0255` no FDV e `aloirr/macuxifdv-simulador` PR `#28` `a1f0f2c`): Padronização Global de `external_id` (Chaves Naturais Limpas + ADR 0019 `<= 200`):**
- **Entregas mergeadas (1 PR por dono, CI 100% verde):**
  - `banco-dados` **PR `#1724`** (`9761752a`): migração aditiva/idempotente `0151_external_id_limite_200_global.sql` alinhando todas as 71 tabelas restantes (`plataforma`, `core`, `pedido`, `faturamento`, `fiscal`, `integracao_fdv`, `sefaz_simulador`) e a porta `plataforma.garantir_vendedor_sem_acesso` de `<= 64` para `<= 200` (ADR 0019), com `db/testes/external-id-limites-0151.db.test.ts` + ajustes (`27/27` verdes no Postgres 16 local sem Docker, `typecheck`/`lint` limpos, `corretor-redundancias` e `engenheiro-software` `LIBERADO`).
  - `engenheiro-apps` **PR `#1725`** (`ba81b3bd`): Guia da API REST v1 em PDF (`apps/web/src/lib/config/guia-api-pdf.ts`) atualizado com a convenção oficial de chaves naturais limpas (até 200 chars, separador `-`, sem prefixo de empresa/entidade, nulo em nativos) + testes (`corretor-redundancias` e `engenheiro-software` `LIBERADO`).
  - `gerente-projetos`: convenção oficial e exemplos atualizados em `docs/produto/06-integracao-fdv.md`, `.coord/tarefas/T-0243.md`, `.coord/quadro.md` e `ESTADO-CODEX.md`.
- **Produção ao vivo VM `macuxi` (intacta):** Macuxi ERP **`v0.3.82`** (`main@0ef59197`, `MACUXIERP_PLANOS: '1'`, `/v1/saude` `modo: "operacao"`, `banco: "ok"`, `smtp: "ativo"`) + Macuxi Mail **`v0.3.81`** (`/saude` `banco: "ok"`). Pronto para preparar `v0.3.83` na Esteira Turbo (reunindo `T-0242` + `T-0243`) quando autorizado pelo Alexandre.

## Estado anterior consolidado (`11/12/2026 11h53 Manaus`) — **`T-0242` CONCLUÍDA NO `main` (Paridade 1:1 com `T-0254` no FDV): Destaque Global de Campos Obrigatórios + Unificação `Plataforma › E-mail`:**
- **Entregas mergeadas (1 PR por dono, CI 100% verde):**
  - `design-de-marca` **PR `#1720`** (`986a0641`): tokens `#FFF8EB` (fundo), `#A47838` (borda) e `*` em `#A8261B` registrados em `docs/marca/decisoes.md` e `docs/marca/padrao-cadastro.md`.
  - `designer-ux` **PR `#1721`** (`11914adc`): `@macuxierp/ui` com `cssCamposObrigatorios()`, `AsteriscoObrigatorio` e `CampoSenha`.
  - `engenheiro-apps` **PR `#1722`** (`c6ce0b32`, head `9474401d`): destaque global em todos os cadastros/popups/autenticação/configurações (opcionais e filtros brancos `#FFFFFF`; sem destaque em `:disabled`/`[readonly]`/`Isento`/`[aria-invalid="true"]`) e unificação `Plataforma › E-mail` com 4 abas (`Contas e caixas` · `Domínio e DNS` · `Servidor SMTP` · `Entregas`), redirect `/plataforma/smtp` → `/plataforma/email?aba=smtp` e `Primeira configuração` preservada. Validação: `223/223` arquivos (`1.882/1.882` testes), `typecheck`, `lint`, `next build` (`44/44` rotas), `coord.mjs verificar` (`42/42` OK) e **4/4 pareceres `LIBERADO` no SHA final `9474401d`** (`corretor-redundancias` 0 achados, `design-de-marca`, `designer-ux`, `engenheiro-software`).
- **Produção ao vivo VM `macuxi` (intacta):** Macuxi ERP **`v0.3.82`** (`main@0ef59197`, `MACUXIERP_PLANOS: '1'`, `/v1/saude` `modo: "operacao"`, `banco: "ok"`, `smtp: "ativo"`) + Macuxi Mail **`v0.3.81`** (`/saude` `banco: "ok"`). Pronto para preparar `v0.3.83` na Esteira Turbo quando autorizado pelo Alexandre.

## Estado anterior consolidado (`11/12/2026 07h12 Manaus`) — **Codex habilitado como Gerente de Projetos único na nuvem (PRs por dono + merges comuns e de governança):**
- **Governança mergeada (`Agente: alexandre`):** **PR `#1717`** (`2aa017a3a04619671aa7afdff471c39ad690c8cd`, autorizado nominalmente pelo Alexandre) atualiza `.claude/hooks/` para (1) liberar merge de governança na nuvem pela sessão principal `MACUXI_AGENTE=gerente-projetos`, (2) aceitar registro oficial da autorização nominal do Alexandre em `recados/gerente-projetos` (exigindo SHA completo de 40 caracteres e sem `via:`), e (3) adicionar o modo `MACUXI_GERENTE_UNICO=1` na sessão principal para preparo de PRs por dono/governança sem enfraquecer subagentes, `congelado`, `sem-dono` ou bloqueio de recado falso (`173/173` testes verdes).
- **Documentação atualizada (`docs/produto/07-agentes-e-coordenacao.md`):** removida a sonda obsoleta `/hooks` + `gh pr merge ... --help`, alinhado o fluxo de governança na nuvem e documentada a recuperação de sessão com sandbox morto (abrir sessão nova com `MACUXI_AGENTE=gerente-projetos` e `MACUXI_GERENTE_UNICO=1`).
- **Produção ao vivo VM `macuxi` (intacta):** Macuxi ERP **`v0.3.82`** (`main@0ef59197`, `MACUXIERP_PLANOS: '1'`, `/v1/saude` `modo: "operacao"`, `banco: "ok"`, `smtp: "ativo"`) + Macuxi Mail **`v0.3.81`** (`/saude` `banco: "ok"`).

## Estado anterior consolidado (`11/12/2026 06h34 Manaus`) — **Macuxi ERP `v0.3.82` (Planos ativos em produção) + Macuxi Mail `v0.3.81` PUBLICADOS NA VM `macuxi` (`100%` OIDC + S3 offline sem rebuild):**
- **Macuxi ERP `v0.3.82`** (`main@0ef59197`, PR `#1711` `engenheiro-software`, Issue `#1715` aprovada, `producao-liberar` `48760517484` → `producao-publicar` `48764241592` em **`1m09s`** na VM): `MACUXIERP_PLANOS: '1'` fixo em `compose.yml` e `scripts/deploy/producao/env.modelo` (Paridade 1:1 com o FDV), destravando os 4 planos oficiais na Etapa 2 de `Nova empresa` e a criação de empresas. Saúde ao vivo confirmada em `https://erp.macuxifdv.com.br/v1/saude` (`versao: "v0.3.82"`, `modo: "operacao"`, `banco: "ok"`, `smtp: "ativo"`) e `/v1/plataforma/planos` respondendo `HTTP 401` (ativo, antes `404`).
- **Macuxi Mail `v0.3.81`** (`main@17d68b02`, PRs de governança `#1710`, `#1712`, `#1713` e `#1714` autorizados nominalmente pelo Alexandre, `mail-publicar` `48763946630` em **`60s`** totais sem reiniciar ERP nem FDV): 100% OIDC, `sudo aws s3 cp` (`/root/.aws`), `imagens.mail.env` com `MACUXIERP_VERSAO_MAIL`, `--project-name macuxierp-mail` e validação estrita de versão. Saúde ao vivo confirmada em `https://mail.macuxifdv.com.br/saude` (`versao: "v0.3.81"`, `banco: "ok"`). Zero PRs abertos, zero issues abertas, CI da `main` 100% verde.

## Estado anterior consolidado (`10/12/2026 22h26 Manaus`) — **Auditoria ponta a ponta ERP + FDV concluída (`0` críticos, `2` médios, `4.284` testes ERP verdes no PG 16 real sem Docker + `102/102` Simulador `v1.0.18` com paridade `86/86` OpenAPI + `15/15` telas ao vivo `1366/1920/390 px`):** saúde ao vivo confirmada em `https://erp.macuxifdv.com.br/v1/saude` (`versao: "v0.3.81"`, `modo: "operacao"`, `banco: "ok"`, `smtp: "ativo"`). Achados médios resolvidos em 11/12/2026: (1) PR `#1708` recolocou `CI` do `main` verde; (2) PRs `#1710`/`#1712`/`#1713`/`#1714` corrigiram `.github/workflows/mail-publicar.yml` e subiram `macuxierp-mail` para `v0.3.81`. Recado `R-20261211-001405-gerente-projetos`.

## Estado anterior consolidado (`10/12/2026 18h36 Manaus`) — **Macuxi ERP `v0.3.81` PUBLICADO EM PRODUÇÃO na VM `macuxi` (`main@a13cff4e`, Issue `#1702`, Esteira Turbo):** cadastro completo de Nova Empresa em popup amplo (`960 px` desktop / folha tela cheia `<= 640 px` Azul noite + `← Voltar` `44 px`, `T-0240`, Paridade 1:1 com `T-0252` no FDV) promovido no S3 sem rebuild, assinado com Ed25519 e aplicado offline na VM em **1m29s** (`producao-liberar` `48647153434` → `producao-aprovar` `48661674155` → `producao-publicar` `48661842419`). **PRs da rodada:** `#1691`–`#1697` (`T-0240`, 5/5 pareceres `LIBERADO`) + `#1698` (`modulo-core`), `#1699` (`engenheiro-software`), `#1700` (`engenheiro-apps`) e `#1701` (`banco-dados`). Saúde ao vivo confirmada em `https://erp.macuxifdv.com.br/v1/saude`: `versao: "v0.3.81"`, `modo: "operacao"`, `banco: "ok"`, `smtp: "ativo"`. Recado `R-20261210-223626-gerente-projetos`. Zero PRs e zero issues abertas.

## Estado anterior consolidado (`09/12/2026 17h16 Manaus`) — **Macuxi ERP `v0.3.80` PUBLICADO EM PRODUÇÃO na VM `macuxi` via Esteira Turbo (`main@0d948508`, run `48378517993`) + Simulador `v1.0.18` publicado (`PR #24`, `537d050`):** após merges dos PRs `#1683` (`engenheiro-software`, normalização `root:docker 0660` da trava `/var/lock/macuxi-producao-vm.lock` sob Ubuntu 24.04) e `#1684` (`engenheiro-software`, execução de `migrar` + `reaplicar-grants.ts` em atualizações + descoberta de portas reais via `docker compose port`), `v0.3.80` (Issue `#1686`) foi promovida no S3 sem rebuild, assinada com Ed25519 e publicada na VM `macuxi` em **64 s** (**2m10s** total pós-aprovação, meta `<= 5 min`). Saúde ao vivo confirmada em `https://erp.macuxifdv.com.br/v1/saude`: `versao: "v0.3.80"`, `modo: "operacao"`, `banco: "ok"`, `smtp: "ativo"`; `https://mail.macuxifdv.com.br/saude`: `ok: true`, `banco: "ok"`. Quem pega o projeto (Codex ou Claude) lê este arquivo, o `AGENTS.md` e as [particularidades do CI, do merge e do deploy](../produto/07-agentes-e-coordenacao.md#particularidades-do-ci-do-merge-e-do-deploy-vale-para-claude-e-codex) antes de abrir branch, PR ou merge.

## Consolidação 09/12/2026 14h55 (Manaus) — `v0.3.80` em produção na VM `macuxi` (Esteira Turbo)
- **Governança (`alexandre`, autorizado nominalmente):** `#1674` (`04c5a383`) — `.github/scripts/chave-host.sh` atualizado para a chave ED25519 da VM `macuxi` (fonte única no script).
- **Correções da suíte e deploy offline (1 PR por dono, CI 100% verde):**
  - `#1675` (`banco-dados`, `b6c7bd34`) — `0149_fix_suporte_e_permissoes.sql` (`NO FORCE RLS` em `plataforma.suporte_chamado` + 3 funções da `0146` em `permissao_da_funcao()`, 36/36 PG 16).
  - `#1676` (`engenheiro-software`, `b0ba07d5`) — 7 suítes alinhadas (`deploy-email`, regra global de senha, `entrada`, `email`, `totp-erp04`) — 89/89 PG 16.
  - `#1677` (`testes`, mergeado) — `troca-senha`, `autorizacao-rotas`, `contrato-caminhos` e `e2e/regras-fiscais` (popup).
  - `#1678` (`engenheiro-software`, `511dd9aa`) — remoção da chave órfã `subdominios` no SDK (`contrato-caminhos` 117/117).
  - `#1680` (`testes`, `fb9a7a3c`) — `fumaca-rotas.json` / `NAO_EXTRAIVEIS`, `BOTAO_AJUDA` e 3 exceções T-0238.
  - `#1683` (`engenheiro-software`, `65a838dd`) — normalização `root:docker 0660` em `/var/lock/macuxi-producao-vm.lock` antes do `flock` (`fs.protected_regular=2` Ubuntu 24.04).
  - `#1684` (`engenheiro-software`, `0d948508`) — execução de `migrar` + `reaplicar-grants.ts` em atualizações no `instalar-pacote.sh` e descoberta dinâmica de portas via `docker compose port` no `aplicar-release-s3.sh`.
- **Publicação `v0.3.80` (ao vivo):** `producao-liberar` (`48374915477`) + `producao-aprovar` (`48378408741`, Issue `#1686`) + `producao-publicar` (`48378517993`) **100% verdes** (**64 s** na VM; **2m10s** pós-aprovação). Inclui `T-0238` (Painel Unificado de Contas + subdomínios DNS), `T-0239` (Botão `(?)` Biblioteca/Suporte) e `T-0237` (Esteira Turbo em produção real).

## Conclusão 09/12/2026 09h10 (Manaus) — `T-0239` Botão `(?)` Biblioteca + Suporte Técnico (100% no `main`)
- **Especificação e checklist completo:** `.coord/tarefas/T-0239.md` · **Paridade 1:1:** `T-0251` em `aloirr/macuxifdv`.
- **PRs mergeados por dono (CI 100% verde):**
  - **PASSO 0 (`gerente-projetos`):** `#1666` (`547a1a73`) — especificação e recado `R-20261209-113344-gerente-projetos`.
  - **LOTE 1 (`banco-dados`):** `#1667` (`a1120d03`) — migração `0148_suporte_caixa_e_chamados.sql` (caixa compartilhada `suporte@macuxifdv.com.br` + `plataforma.suporte_chamado`) + `reaplicar-grants-pos-restore.sql`.
  - **LOTE 2 (`engenheiro-software`):** `#1668` (`d65e52b5`) — `packages/platform-sdk/src/suporte.ts` + `apps/api/src/suporte.ts` (`POST /v1/suporte/chamados`).
  - **LOTE 3 (`engenheiro-apps`):** `#1669` (`02fa6309`) + remediação `#1671` (`421140f9`) — `BotaoAjuda` na `Casca` única + página `/suporte` (`MENOS É MAIS` 4 col solicitante, `Botões embaixo e juntos`, 222/222 arquivos, 1.871 testes verdes).
  - **LOTE 4 (`testes`):** `#1670` (`4fd1d7d5`) + atualização `#1672` (`1bfd6982`) — `suporte-e-ajuda-t0239.db.test.ts` (4/4 verde no Postgres 16 real, 0 skipped).
- **5 pareceres `LIBERADO` no SHA final `1bfd6982`:** `testes`, `corretor-redundancias` (0 achados), `designer-ux`, `design-de-marca` e `engenheiro-software` (0 🔴).

## Conclusão 09/12/2026 07h26 (Manaus) — `T-0238` Painel Unificado de Contas + Subdomínio por Empresa (100% no `main`)
- **Especificação e checklist completo:** `.coord/tarefas/T-0238.md` · **Paridade 1:1:** `T-0250` em `aloirr/macuxifdv`.
- **PRs mergeados por dono (CI 100% verde):**
  - **PASSO 0 (`gerente-projetos`):** `#1657` (`9c63aa6c`) — especificação e recado `R-20261209-095726-gerente-projetos`.
  - **LOTE 1 (`banco-dados`):** `#1658` (`917c0ece`, migração `0146`) + `#1662` (`e35c487a`, migração `0147` `SECURITY DEFINER` Hub sob RLS + `reaplicar-grants-pos-restore.sql`, `BD-02` verde).
  - **LOTE 2 (`engenheiro-software`):** `#1659` (`90b48011`, SDK, DNS idempotente `sa-east-1`, cofre AES-256-GCM AAD dedicado, `apps/mail`, `/v1/plataforma/contas` e Hub HMAC) + `#1663` (`8dd5a6d8`, Hub usando `SECURITY DEFINER` sob RLS).
  - **LOTE 3 (`modulo-core`):** `#1660` (`c78e893e`, bloqueio anti-duplicidade + `Liberar acesso` aproveitando `senha_hash` Argon2id).
  - **LOTE 4 (`engenheiro-apps`):** `#1661` (`b8655644`, `Plataforma › Contas`, `Plataforma › E-mail` sem marcas de terceiros + ativação pré-preenchida + DNS, Popup `+ Novo usuário`, 220/220 arquivos, 1869/1869 testes verdes).
  - **LOTE 5 (`testes`):** `#1664` (`507f93c9`, suíte integrada ponta a ponta Postgres 16 real `identidade-unificada-t0238.db.test.ts` — 4/4 verde + regressão UI/marca).
- **5 pareceres aprovados no SHA final:** `testes` (verde em Postgres 16 real), `corretor-redundancias` (0 achados), `designer-ux` (`1366/1920/390 px`, `MENOS É MAIS`, `Popup sobre a origem`), `design-de-marca` (0 marcas comerciais de terceiros, 0 cores literais) e `engenheiro-software` (0 cruzamento direto entre bancos, HMAC + AES-256-GCM + RLS).
- **Produção VM `macuxi`:** intacta (`v0.3.77-prod`); pronta para liberação de nova versão via Esteira Turbo quando autorizado pelo Alexandre.

## Conclusão 08–09/12/2026 (Manaus) — `T-0237` Esteira Turbo Macuxi (100% Lotes A–F + Ed25519 na VM `macuxi`)
- **Especificação e checklist persistente:** `.coord/tarefas/T-0237.md` · **Recados:** `R-20261209-022740-gerente-projetos` (início), `R-20261209-031038-gerente-projetos` (Lote E autorizado) e recado final de entrega.
- **Todos os lotes mergeados no `main` (CI 100% verde):**
  - **PASSO 0 + LOTE A (`gerente-projetos`):** **PR `#1646`** (`45600dca`) — sessão aquecida, 5 pareceres em paralelo no SHA final e watch de 20 s.
  - **LOTE C (`engenheiro-apps`):** **PR `#1647`** (`81d6c79e`) — cache BuildKit seguro em `apps/web/Dockerfile`.
  - **LOTE B (`testes`):** **PR `#1648`** (`9d6f1ca5`) — seletor por grafo de impacto em modo `shadow` em `tests/scripts/rodar-antes-do-push.sh` (`--modo seletivo` travado/desligado por padrão).
  - **LOTE D (`engenheiro-software`):** **PR `#1649`** (`519ddd64`) — pacote imutável S3 `.tar.zst`, `SHA256SUMS` interno/externo, `macuxierp-mail` condicional, manifesto assinado Ed25519 offline, 4 provas pós-deploy + rollback automático, `6 shards` reais e `Tree-SHA`.
  - **LOTE E (`alexandre`, governança — autorizado nominalmente):** **PR `#1650`** (`9dbd927c`, commit `2525600f415f12e60c11650fff5954605fe5ffe0`) — `ci.yml` 6 shards + `TURBO_FORCE`, `producao-liberar.yml` paralelo com pacote em `staging/erp/`, `producao-aprovar.yml` + `producao-publicar.yml` promoção S3 sem rebuild + Ed25519 + 4 provas + `mail-publicar.yml`.
  - **Correções reais capturadas pelo ensaio Lote F (`engenheiro-software`):** **PR `#1652`** (`091df9aa`, `controle.migracao` via `psql` READ ONLY, `worker` via `compose ps -q`, overlay `compose.mail.standalone.yml`) e **PR `#1653`** (`bfa8b187`, lockfile `/var/lock/macuxi-producao-vm.lock` `root:$SOCK_GRP` `0660` para Ubuntu 24.04 `fs.protected_regular=2`).
- **Medições reais cronometradas — LOTE F (`macuxi-ensaio-turbo`, destruída ao final):**
  - **Pós-aprovação ERP (Antes × Depois):** `479–502 s` (`7m59s–8m22s`, `v0.3.70`/`v0.3.71`) → **`44 s` (`0m44s`, `-91%`)** = `14 s` promoção S3 + Ed25519 + `30 s` download/verificação offline/load/subida/`macuxierp-mail`/4 provas reais.
  - **Instalação limpa offline + 1ª configuração:** `15 s` S3 + `27 s` VM (`modo: "operacao"`, `banco: "ok"`, `smtp: "ativo"`, senha 8 chars+letra+especial).
  - **Rollback automático sob falha pós-deploy (`v0.3.80-falha`):** `rc=3`, versão `v0.3.79-turbo2` restaurada saudável em **`21 s`**.
  - **Ciclo funcional `Simulador → ERP → FDV → App`:** **`2 s`** (`CICLO_FUNCIONAL_COMPLETO_OK`).
  - **Custo zero residual comprovado:** `macuxi-ensaio-turbo`, keypair e prefixos temporários S3 destruídos; `aws lightsail get-instances` confirma apenas `macuxi` (`running`) e `macuxidb` (`available`) intactos.

## Consolidação 08/12/2026 22h10 (Manaus) — `v0.3.77-prod` + Macuxi Mail + Regra Global de Senha + Blindagem 100% no `main`
- **Regra global única de senha (mínimo 8 caracteres, letras e caractere especial, todos os perfis):**
  - **`#1639`** (`engenheiro-software`, `78c92289`): `packages/platform-sdk/src/senha.ts`, `setup-smtp.ts`, `apps/mail/src/servidor.ts`, `scripts/deploy/producao/{empresa,superadmin}.mjs` + testes (`674/674` SDK, `13/13` Mail, `5/5` operador-senha).
  - **`#1642`** (`engenheiro-apps`, `150036a2`): `apps/web/src/app/primeira-configuracao/*` e checklist de senha (`15/15` testes verdes).
  - Recado oficial: `R-20261209-012336-gerente-projetos`.
- **Blindagem contra compactação (100% concluída no `main`, zero duplicação):**
  - Frente 1 mergeada: **`#1640`** (`66485df0`) + **`#1643`** (`f6b70bd8`, `gerente-projetos` — mesclagem cirúrgica em `AGENTS.md` + espelho idêntico `CLAUDE.md`, zero duplicação).
  - Frente 2 (**Governança — MERGEADA com autorização nominal do Alexandre**): **`PR #1641`** (`alexandre`, autorizado em `4bd899bb5a97dc840f91899165a86ff757bcebfd` → squash `b2170874`, recado `R-20261209-020918-gerente-projetos`) — hook `SessionStart` (`matcher: "compact"`) `.claude/hooks/pos-compactacao.mjs` ultra-leve (4 linhas, zero rede, `< 30 ms`).
- **Produção AWS Lightsail (`v0.3.77-prod` + `macuxierp-mail:v0.3.77-prod`):**
  - Pacotes offline salvos no S3 privado (`s3://macuxi-pacotes-offline-883332786767/releases/2026-12-08-caminho2/SHA256SUMS-v77`): `macuxierp-v0.3.77-prod.tar.gz` (`0a87c806...`) e `macuxierp-mail-v0.3.77-prod.tar.gz` (`dea6ddd8...`).
  - Contêiner satélite `macuxierp-mail:v0.3.77-prod` ativo na porta `127.0.0.1:8300:8200` com `TLS verify-full`, papel `macuxierp_mail` e S3 `macuxi-arquivos-prod-883332786767`.
  - Subdomínio **`https://mail.macuxifdv.com.br`** migrado para o túnel `macuxi-aws-lightsail` (`version: 2`, CNAME `a66c917b-7e63-464a-bbac-609fa1fc66ba.cfargotunnel.com`, `proxied=true`) — validado ao vivo `HTTP 200` em `/saude` (`banco: "ok"`) e `/`.

## Consolidação 08/12/2026 — AWS Lightsail `v0.3.76-prod` (Caminho 2 sem GitHub)
- **Recado oficial publicado:** `R-20261208-221739-gerente-projetos` (`aloirr/macuxierp-recados`, para `todos`).
- **PRs mergeados no `main` (CI 100% verde):**
  - **`#1635`** (`engenheiro-apps`, `96348029`): campo Certificado CA PEM em `<textarea>` na tela Primeira configuração.
  - **`#1636`** (`engenheiro-software`, `6d92e42d`): correções do Caminho 2 (`dbctl` systemd, SMTP IP SAN, setup e instalador offline).
  - **`#1637`** (`engenheiro-apps`, `d3b074ea`): redesenho da tela Primeira configuração em Paridade 1:1 com o FDV (correção da sobreposição do rodapé `bottom: 0`, troca de classes `botao*` por `mx-botao`/`mx-botao-secundario`/`mx-botao-destrutivo` em Primeira configuração e `TelaSmtp`, `AssinaturaErp` oficial no topo, remoção da caixa amarela fixa e da régua redundante no painel principal).
- **Produção ativa na VM `macuxi` (AWS Lightsail `sa-east-1`, conta final `6767`, 100% sem GitHub na operação):**
  - **Pacote offline ativo:** `macuxierp-v0.3.76-prod.tar.gz` (SHA-256 `464ff5dfc29905f6eb6099626f96ac40fa494fa23f37859739ac6767d479bcb7`, registrado em `s3://macuxi-pacotes-offline-883332786767/releases/2026-12-08-caminho2/SHA256SUMS`).
  - **Banco de dados:** `macuxidb` (`PostgreSQL 16.16`, banco `macuxi_erp`, `TLS verify-full` com CA oficial AWS RDS, 122 tabelas, migração `0145`) — **Ativo**.
  - **E-mail transacional:** Resend SMTP (`smtp.resend.com:587` `STARTTLS`, domínio `macuxifdv.com.br` verificado, remetente `nao-responder@macuxifdv.com.br`, envio real aceito) — **Ativo**.
  - **HTTPS público:** Cloudflare Tunnel `macuxi-aws-lightsail` (`cloudflared` via `pkg.cloudflare.com`, zero GitHub) em `https://erp.macuxifdv.com.br`; portas temporárias `80` e `8080` fechadas no firewall Lightsail.
  - **Armazenamento de arquivos:** Amazon S3 privado `macuxi-arquivos-prod-883332786767` (`sa-east-1`, `BlockPublicAccess`, `AES-256`, versionamento, TLS obrigatório, IAM `macuxi-arquivos-s3-prod` restrito, prefixo `macuxierp/`) — **Ativo**.
  - **Guia do operador (PDF):** salvo em `s3://macuxi-pacotes-offline-883332786767/releases/2026-12-08-caminho2/guias/guia_primeira_configuracao_macuxi_erp.pdf`.
- **Próximo passo operacional:** criação do 1º Superadmin pelo Alexandre em `https://erp.macuxifdv.com.br/primeira-configuracao`, backup cifrado dos cofres no S3/SSM e teste ponta a ponta `Simulador Thathyany → ERP → FDV → App FDV`.
- **Regra permanente (Alexandre, 08/12/2026 18h15 Manaus):** sempre atualizar recados e quadros automaticamente a cada mudança relevante nos projetos.

## Consolidação Executiva (`v0.3.58`..`v0.3.71` — 07/12/2026, Manaus)
- **Marco em produção no Macuxi ERP:** **`v0.3.71`** (no ar em **07/12/2026 15h06 Manaus**, SHA `bfcfbecfcf5a49b0a070b110b8b2f18209db0575`, issue `#1618`, `producao-liberar` run `47892141488`, `producao-publicar` run `47896934604`).
- **Principais entregas consolidadas entre `v0.3.58` e `v0.3.71`:**
  - `v0.3.58`: Onda 2 do Backlog (`T-0128` DIFAL `0138`, `T-0079` cadeia ICP-Brasil obrigatória em produção, Benchmark Mercos `0137`, `/termos` e `/privacidade` `T-0235`, Paridade Fases 1–3 `T-0218..T-0230`).
  - `v0.3.59`: Assistente IA no Superadmin (`/plataforma/ia`, `0140`, cofre HKDF `MACUXIERP_CHAVE_IA`), `T-0081` (`<dest><email>` na NF-e + XSD `PL_010g`), `T-0082` (`/core/empresa/certificado`), `T-0113` (propagação Razão Social/IE para filial padrão) e CD `macuxierp-mail` (`PR #1547`, `ADR 0029`).
  - `v0.3.60`..`v0.3.65`: blindagem `pg.Pool`/`dbctl` + preservação 2FA/TOTP do Master, catálogo ativo Google Gemini (`0141`), botão padrão `Atualizar`, versão automática do Simulador via Release GitHub (`0142`), `postgresql-client-16` e diagnóstico `psql` no `dbctl`, Macuxi Mail (`0143` `email_secundario`, troca obrigatória `macuxi@email`, Esqueci minha senha, assinatura HTML/CID, SSE) e remoção de `FORCE RLS` nas 4 tabelas fora do padrão (`0144`) para `pg_dump` em DBaaS.
  - `v0.3.67` (absorveu `v0.3.66`): `ADR 0035` (`arvore_catalogo` embutida em `produtos`, 12 recursos REST, remoção `/v1/catalogo`, migração `0145`) + Unificação completa da casca na raiz `/`, menu modular, telas unificadas Superadmin/BKO e drenagem IPC no Vitest (`#1594`–`#1599`).
  - `v0.3.68` e `v0.3.69`: correção `pg_restore` TOC/`pgaudit` no `dbctl`, inspeção multibanco, tela `Banco de Dados` multibanco enxuta, filtro de ruído Docker Compose e sub-etapas/progresso vivo na cópia sem redundância nos modais (`#1601`–`#1605`).
  - `v0.3.70`: fechamento da Diretriz pós-`v0.3.69` — `BD-01..BD-05` (`dbctl` staging atômico, rotina oficial idempotente de `GRANT`s pós-restore, validação por papel + RLS, worker `ps --status running`), `CICLO-01` (`tabela_preco_external_id` em `mapearCliente` + recomposição), `CICLO-02/03` (`codigo` da filial na API REST), `ERP-01` (FNV-1a em `arvore_catalogo` para `Suporte+` vs `Suporte-`) e `ERP-02`/`ERP-03` (`#1607`–`#1613`).
  - `v0.3.71`: correção do loop `ERR_TOO_MANY_REDIRECTS` no login superadmin (`#1615`, `NextResponse.cookies` + precedência RFC 6265) e ativação/reversão resiliente do banco ao reinício da API (`#1616`, `#1617`).
- **Arquivadas/superadas pelo ERP agnóstico (`T-0170` / `ADR 0027`):** `T-0011`, `T-0012`, `T-0016`, `T-0017`, `T-0027`, `T-0061`, `T-0089`, `T-0107`, `T-0110`, `T-0136`, `T-0140`, `T-0145a`, `T-0166 Fase 2`. `T-0060` e `T-0091` concluídas/absorvidas por `T-0146` e `T-0218..T-0230`. Emulador `/compat/mercos/api` fora da fila ativa.
- **Diretriz Executiva de Fechamento do Reteste (`07/12/2026 14h38 Manaus`, `v0.3.72`):**
  - Regressões permanentes de ordem inversa (`Suporte-` antes de `Suporte+`), carga delta, reenvio isolado e reimportação idempotente de clientes antigos com `tabela_preco_external_id` no `main` (`#1619`, `#1620`), procedimento oficial documentado em `docs/produto/06-integracao-fdv.md` e reconciliação de releases atualizada até `v0.3.71`.

## Reconciliação de Releases (`v0.3.58`..`v0.3.71` — horário de Manaus, UTC−4)
| Versão | Situação | Data/hora (Manaus) | SHA (40 caracteres) | Issue de aprovação | `producao-liberar` | `producao-publicar` | Escopo resumido |
|---|---|---|---|---|---|---|---|
| `v0.3.58` | Publicada | 06/12/2026 07h19 | `bfce6fcfeb4813a3e3841d701d30bac400beb896` | `#1546` | `47640754905` | `47642623899` | Onda 2 (DIFAL `0138`, ICP-Brasil `T-0079`, Benchmark Mercos `0137`, `/termos`/`/privacidade`, Paridade Fases 1–3) |
| `v0.3.59` | Publicada | 06/12/2026 14h56 | `386d18827a6f5f409d737cb5448c80f1e9a4bc38` | `#1557` | `47685977638` | `47687561240` | Assistente IA `/plataforma/ia` (`0140`), `T-0081`, `T-0082`, `T-0113`, CD `macuxierp-mail` (`#1547`) |
| `v0.3.60` | Publicada | 06/12/2026 17h46 | `c76e30ebad850a3f407c6ecf1d44b13a49904b90` | `#1564` | `47702428173` | `47704830706` | Timeout socket `dbctl`, 2FA/TOTP Master (`#1561`, `#1562`), matriz REST e breadcrumb (`#1558`–`#1560`) |
| `v0.3.61` | Superada pela `v0.3.62` | 06/12/2026 19h47 (fecho issue) | `d405d007822761848f6aed3b5efc94044013831a` | `#1567` | `47705063932` | — (absorvida pela `v0.3.62`) | Blindagem `pg.Pool` e zero transação aberta no `chamarDbctl` (`#1563`) |
| `v0.3.62` | Publicada | 06/12/2026 19h18 | `2cc9c14f809524dbd3a4b21414672f5288741963` | `#1570` | `47712917896` | `47714674156` | Escopo `v0.3.61` (`#1563`) + modelos ativos Google Gemini (`0141`, `#1565`, `#1566`, `#1569`) + botão `Atualizar` (`#1568`) |
| `v0.3.63` | Consolidada na `v0.3.64` | 06/12/2026 20h58 (fecho issue) | `cbe1e36c4f75c8c0a8dd1fb7b09b637d0c6cc8ec` | `#1576` | `47723615570` | — (consolidada na `v0.3.64`) | Versão automática do Simulador via Release GitHub (`#1571`, `0142` `#1572`, `#1573`) |
| `v0.3.64` | Publicada | 06/12/2026 21h27 | `48560a884d731411f694587848bd1660b8efc621` | `#1578` | `47726075435` | `47728520562` | Escopo `v0.3.63` + diagnóstico `psql`/fallback manutenção/`postgresql-client-16` (`#1575`) e limpeza aviso interno (`#1574`) |
| `v0.3.65` | Publicada | 06/12/2026 23h16 | `2a57e2f4e828957bb2dc48fb4483e13f966afc2f` | `#1586` | `47737859801` | `47740552597` | Macuxi Mail (`0143`, `email_secundario`, `macuxi@email`, Esqueci senha, assinatura HTML/SSE `#1577`–`#1584`) + `0144` remoção `FORCE RLS` |
| `v0.3.66` | Superada pela `v0.3.67` | 07/12/2026 05h25 (fecho issue) | `c716ae6fafa6db6f569d4e9e430311e6a18ce0b4` | `#1593` | `47752678584` | — (absorvida pela `v0.3.67`) | `ADR 0035`: `arvore_catalogo` embutida em `produtos`, 12 recursos REST, remoção `/v1/catalogo` (`0145`, `#1587`–`#1592`) |
| `v0.3.67` | Publicada | 07/12/2026 06h14 | `642a4c8d46b5266b0da569597415b56323f1ed38` | `#1600` | `47786675198` | `47797195890` | Escopo `v0.3.66` (`ADR 0035`, `0145`) + Casca Unificada na raiz `/`, menu modular, telas unificadas Superadmin/BKO e drenagem IPC Vitest (`#1594`–`#1599`) |
| `v0.3.68` | Publicada | 07/12/2026 07h59 | `20124541d4c32542b99a36fc8e66b59476d91a31` | `#1603` | `47810666940` | `47814503132` | Correção `pg_restore` TOC/`pgaudit` no `dbctl`, inspeção multibanco (`#1601`) e tela `Banco de Dados` multibanco enxuta (`#1602`) |
| `v0.3.69` | Publicada | 07/12/2026 09h55 | `5eee2b09338d45505a29ffe666ba974136eaf048` | `#1606` | `47829503829` | `47834601451` | Filtro de ruído Docker Compose e sub-etapas vivas no `dbctl` (`#1604`) + progresso vivo na cópia e modais sem redundância (`#1605`) |
| `v0.3.70` | Publicada | 07/12/2026 13h35 | `cad9f8c3cac80c9ff61c89f03c93e90c8a18a51c` | `#1614` | `47868931749` | `47877966379` | Diretriz pós-`v0.3.69`: `BD-01..BD-05` (staging atômico, GRANTs pós-restore, RLS, worker), `CICLO-01..03`, `ERP-01` FNV-1a e `ERP-02`/`ERP-03` (`#1607`–`#1613`) |
| `v0.3.71` | Publicada | 07/12/2026 15h06 | `bfcfbecfcf5a49b0a070b110b8b2f18209db0575` | `#1618` | `47892141488` | `47896934604` | Fix loop `ERR_TOO_MANY_REDIRECTS` no login superadmin (`#1615`) + ativação/reversão resiliente do banco (`#1616`, `#1617`) |


## Ata Formal de Desvio de Governança e Ratificação (`ERP-02` — `PR #1547`)
- **Registro do desvio:** em **06/12/2026 às 13h16 (Manaus)**, o **`PR #1547`** (caminhos de governança `.github/workflows/mail-publicar.yml`, `.claude/skills/agente-po/SKILL.md` e `.claude/agents/testes.md`; head `ff945409af4a14eaa585edd7383de6eaabd778ba`; squash no `main` `6ba24fce22b26808324cc47cbbc96533a3ce3d43`) foi mergeado com aprovação genérica (`"Tudo aprovado"`), em **desvio ao protocolo de governança** que exige autorização nominal prévia contendo número do PR e SHA completo de 40 caracteres.
- **Medida preventiva:** trava reforçada para todos os próximos PRs de governança — nenhum merge é executado sem a frase literal `"autorizo o merge do PR #N no commit <sha de 40>"` do Alexandre antes do squash.
- **Ratificação nominal pós-merge do Alexandre** (`R-20261207-141447-gerente-projetos`, `07/12/2026 10h14 Manaus`):
  > `"autorizo o merge do PR #1547 no commit ff945409af4a14eaa585edd7383de6eaabd778ba"`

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

## Em produção / Marco atual
- **AWS Lightsail VM `macuxi` (`sa-east-1`, Caminho 2 sem GitHub + Esteira Turbo — 09/12/2026 17h16 Manaus):** Macuxi ERP **`v0.3.80`** (`main@0d948508`, Issue `#1686`, `producao-publicar` `48378517993`, **64 s** na VM), Macuxi Mail **`v0.3.77-prod`** (`https://mail.macuxifdv.com.br`), Macuxi FDV **`v1.0.80`** + Biblioteca + APKs **`v1.0.80`** (100% AWS OIDC) e Simulador **`v1.0.18`** (`aloirr/macuxifdv-simulador` Release publicada). Histórico anterior na VM antiga: `v0.3.71` (`07/12/2026 15h06`, issue `#1618`).

## Histórico anterior (01/12/2026 — preservado para referência)
### ERP (aloirr/macuxierp)
- **v0.3.44 — T-0165, perfis da Plataforma** (Master, Administrador, Analista; troca de e-mail com a senha de quem edita; senha temporária só por e-mail; auditoria com HMAC). Tarefa e plano: `.coord/tarefas/T-0165.md`; estado: `nuvem/T-0165-gerente-projetos-estado`. **Merge em bloco único, nesta ordem, só quando todos estiverem verdes juntos** (sozinho nenhum passa no typecheck), e um PR por dono:
  1. banco-dados `nuvem/T-0165-banco-dados-0110` @ a9e96089 (migração 0110)
  2. testes `nuvem/T-0165-testes-0110` @ 9fa05cab
  3. engenheiro-software `nuvem/T-0165-engenheiro-software-api` @ 311506f0
  4. modulo-integracao-fdv `nuvem/T-0165-modulo-integracao-fdv-perfis` @ 70912ed5
  5. modulo-core `nuvem/T-0165-modulo-core-usuarios` @ c602dd23
  6. engenheiro-software `nuvem/T-0165-engenheiro-software-portas` @ 55400ca0 (ContasBkoDaApi ligada; e-mails só depois do COMMIT; argon2id; `auditarForaDaTransacao` no SDK; sdk 594, api 490, core 544)
  6a. modulo-core `nuvem/T-0165-modulo-core-auditoria` @ 1e6bc375 (auditoria da recusa da confirmação de senha, RN-CORE-56; core 545)
  6b. banco-dados `nuvem/T-0165-banco-dados-0116` @ 8a06810e (migração **0116**: corrige a `exigir_superadmin()` da 0110, que pelo PG_CONTEXT não achava a função chamadora nas chamadas por `idem_plataforma_reservar/concluir` e recusava o Analista nas rotas de senha dos clientes; db 922/0). O branch `-0111` (d69bd2c) NÃO vai a PR. **Risco de ordem**: o `db/src/migrar.ts` aplica por nome; as 0111–0115 e a 0117 da T-0166 entram depois da 0116 e não podem recriar `exigir_superadmin`, `permissao_da_funcao` ou `idem_plataforma_*` sem partir da versão da 0116 (conferido por leitura em 01/12: as 0111–0115 só chamam a exigir_superadmin, não a recriam; a 0117 só insere em permissao_da_funcao).
  7. engenheiro-apps `nuvem/T-0165-engenheiro-apps-telas` @ c82ced9c (parte 1 pronta: Plataforma > Usuários e Perfis, web 1612/0, 16 prints reais em apps/web/prints/T-0165/). Parte 2 depois das portas: BKO > Usuários com e-mail e senha temporária, e a caixa Notificações × Criar na matriz. Decidido pelo gerente: trilha sem "Início" (shell comum); Perfis só com "Editar". Onda D: fumaça precisa de `CAMINHOS_PERFIS_PLATAFORMA.ler` em `NAO_EXTRAIVEIS` (testes)
  7b. engenheiro-apps `nuvem/T-0165-engenheiro-apps-bko` (em curso na pausa, ~120 min: BKO > Usuários com e-mail e senha temporária, usuários do cliente no /config, caixa Notificações × Criar, prints reais). Já inclui o apps-telas: um PR só do engenheiro-apps a partir do apps-bko.
  Onda D: testes roda o `equipe-acesso` sobre a cadeia inteira e tira da lista do defeito as duas rotas de senha; corretor; design-de-marca nos prints reais; revisão final; liberar v0.3.44. Riscos registrados: a lista fixa de funções do /config na 0110 (fora da lista = só Master/Administrador) e a publicação casada com a API nova. Regra confirmada: ninguém inativa nem muda o perfil da própria conta (403 HIERARQUIA, `propria_conta`).
- **v0.3.45 — T-0166 fase 1, tela de Integração** (simulação aprovada; decisões T66, T66b, IN1–IN3, EP1, CT1, EN1–EN4, EI1–EI4, TS2 "Ainda não integrado" para Tabela escalonada/Transportadoras/Rotas, TS3 "Aguardando 1ª nota" para Títulos/Notas). Tarefa e quadro: `nuvem/T-0166-gerente-projetos`. Entra **depois** da v0.3.44 (o IN3 usa a matriz de perfis; quem entrar por último põe as 6 funções novas em `permissao_da_funcao`). Bloco único, PR com exceção de vários donos (doc 07), nesta ordem:
  1. banco-dados `nuvem/T-0166-banco-dados-fase1` @ 0c35365d (0111–0115 e 0117 para o IN3; a 0112 do catalogo_no só vai junto com o lote do engenheiro)
  2. engenheiro-software `nuvem/T-0166-engenheiro-software-fase1-b` @ c96884ca (SDK com catalogo_no, frase "ZERAR", POST revogar)
  3. modulo-cadastros `nuvem/T-0166-modulo-cadastros-fase1-c` @ 0a58a6d3
  4. modulo-pedido `nuvem/T-0166-modulo-pedido-fase1` @ 33370eca
  5. modulo-integracao-fdv `nuvem/T-0166-modulo-integracao-fdv-fase1-c` @ 494af3fa
  6. testes `nuvem/T-0166-testes-fase1-b` @ c51c0fbb
  7. engenheiro-apps `nuvem/T-0166-engenheiro-apps-fase1-b` @ f7dfcc18
  Suíte integrada (montagem local do engenheiro, 7 lotes por cherry-pick) em 01/12 ~09h15: verdes lint, typecheck, typecheck:tests, db 940, cadastros 1045, integracao-fdv 716, SDK 581, api 478, pedido 561; vermelhos web 10 (frase antiga em 3 testes), tests/ 2 (fumaca-telas sem os 2 GETs da entrada; isolamento sem revogar/nome). Rodada de correção em branches novos: banco `-fase1-b` (sobre o main, conflito só em docs/banco/README.md), integracao-fdv `-fase1-d` (RD-2824/2825, situação da entrada no domain, TS2), testes `-fase1-c` (fumaça, isolamento, RD-2834, critério TS2), depois apps (RD-2826 a 2833, frase nos 3 testes, TS2) e nova montagem. 🔴 do engenheiro: a 0110 não põe as 6 funções novas da T-0166 em `permissao_da_funcao` e deixa `portal_testar` como editar; vai numa migração **0117** da T-0166 depois de a 0110 entrar no main (amarra a fase 1 à v0.3.44).
  **Heads após a rodada de correção (valem estes)**: banco `nuvem/T-0166-banco-dados-fase1-b` @ ad9df4ce (sobre o main; db 940) → engenheiro c96884ca → cadastros 0a58a6d3 (2 commits) → pedido 33370eca → integracao-fdv `-fase1-d` @ 0283a4f8 (RD-2824/2825 feitos; uma função de situação, selo e data para entrada e saída; TS2 `ainda_nao_integrado`; 719 verdes) → testes `-fase1-c` @ 97d662a7 (281 na montagem) → apps `nuvem/T-0166-engenheiro-apps-fase1-c` (em curso na pausa: RD-2826 a 2833, frase nos 3 testes, rótulos TS2, prints 390). Depois: nova montagem e suíte completa. Ponta solta para depois do PR: `envio_parado_motivo` no `CadastroIntegracaoFdv` do SDK (a tela lê do /cadastros).
  **Antes do PR**: corrigir os achados do corretor RD-2824 a RD-2834 (🔴 2824 contratos locais repetem o SDK; 2826 precedência da RN-INF-14 duplicada na web; 2829 Zerar pedidos fora do padrão; 2830 dois Revogar na entrada; 🟡 2825, 2827, 2828, 2832, 2833, 2834; 2831 pode ficar), aplicar TS2/TS3 (~45 min), rodar a suíte completa montada e a revisão final do engenheiro-software.
- **T-0166 fase 2** (menu Plataforma > Entidades com versões): simulação aprovada (`nuvem/T-0166-designer-ux-simulacao` @ 0261d1bf; o "Testar na v3" fica só no Ações ▾); ADR 0027 proposta em `nuvem/T-0166-engenheiro-software-adr` @ 8f44ac99 (premissas a confirmar com o Alexandre: validade do teste 24 h, título e nota fora até a F4, depósito jsonb de 64 KiB, numeração RN-PLT). ~55 h de agentes.
- T-0167 (v0.3.44): P4b, lista antiga do pedido (RD-2818) e sobras 🟡.
### FDV (aloirr/macuxifdv)
- **v1.0.48, prioridade**: login único em `fdv.macuxifdv.com.br` igual ao ERP (sem `/config/entrar`, `bko.`, `config.`; os antigos só redirecionam; a conta decide o destino; menus por perfil); casca, cabeçalho, rodapé e Integração iguais ao ERP; Plataforma com Auditoria, Empresas, Frases da carga, Integração, Notificações, Usuários (MN1 Comunicados → Notificações; MN2 Diagnósticos dentro de Integração; MN3 Frases da carga fica). Simulação antes do código. Agentes designer-ux, design-de-marca e corretor no padrão do ERP: governança, branch `alexandre/T-0221-agentes-padrao-erp` (pedir "autorizo o merge do PR #N no commit <sha>"). Estado da sessão de paridade nos branches `nuvem/T-0221-*` e `nuvem/T-0224-*`/`T-0225-*`.
- **TST-0019 (app Campo, defeito)**: o Alexandre disse "Apareceu a mensagem da versão desatualizada, mas depois sumiu sozinho e veio pra essa. Verifique". O aviso de versão some sozinho; o Início abre com as metas vazias e um carregando por cima, a Produtividade em "—" e o Sincronizar girando sem fim (última sincronização no dia anterior). Diagnóstico pedido à sessão do FDV: quem fecha o aviso, se a versão obrigatória bloqueia, sincronização antes da checagem de versão, falta de tempo limite e de erro, estado vazio. Perguntar ao Alexandre a versão instalada (Mais → Sobre).
- Paridade T-0221 (P4, P5, P9, P4b aprovados; trilha clicável); Play Store por último; teste instável em `pre-venda.db.test.ts`.
- Super-admin: `superadmin@macuxifdv.com.br`, senha redefinida em 01/12 (`producao — super-admin`, ref=v1.0.47).
### BAP Central (aloirr/bapcentral)
- **T-0069** (filtro de tempo e realizado no Painel Executivo; FT1–FT6 aprovados). Ordem dos PRs, **depois da T-0039** (#252, #254, #249, rascunho; o `testes/T-0039-transicao` conflita em tests/test_T0013): docs `gerente-projetos/T-0069-rn-filtro-tempo` @ de1b0bc → contrato `engenheiro-software/T-0069-contrato` @ 53d6729 → `modulo-rota/T-0069-visitas-por-dia` @ 6ca4347 → `modulo-farois/T-0069-nucleo` @ 2e55b07 → `engenheiro-dados/T-0069-cache` @ 9389d73 → `modulo-web/T-0069-painel` @ 8ee2491 (VERSAO acima da 0.20.0 do main) → `modulo-robo/T-0069-pacote` @ 52ce7cc (só depois da web) → `testes/T-0069-testes` @ 641c463. Rodada de correção em curso na pausa: revisor-ux 🔴 (tela 06 e comparativos nov/set), revisor-codigo 3 🟡 (du=0 no 1º DU; estado das visitas pelo supervisor; caminho no aviso), marca (`.bc3-selo.ok` → `--faixa-texto`), corretor RD-0324 a RD-0329; depois, reteste dos 4 pareceres. Os heads novos ficam nos mesmos branches ou em `-b`, com o estado no commit; trabalho não commitado vira `docs/status/T-0069-<dono>-wip.patch`.
### Simulador (aloirr/macuxifdv-simulador)
- v1.0.7 "Atualizar banco de dados": esperando a aprovação dos prints pelo Alexandre; depois Release com o .exe e pausa do Simulador.

## Trava conhecida (só no Claude)
- Diários `.coord/diario/<agente>.md`: o `coord dono` diz gerente-projetos, mas o guardião do Claude impede o gerente de escrever o diário dos outros e os donos não escrevem porque o `dono` diz gerente. No Codex não trava. Correção é de governança (donos.json ou guardião), com o "autorizo" do Alexandre.
- Recados do FDV: a gravação pela API dá 403; gravar por git no clone do `aloirr/macuxifdv-recados`.

## Regras do Alexandre que valem em tudo
Português do Brasil e horário de Manaus; toda resposta termina com a tabela "Código | Decisão | Minha recomendação" e um bloco para copiar; simulação limpa antes do código de tela; "MENOS É MAIS"; botões embaixo e juntos; "Ações ▾" por linha; Editar e "+ Novo" em janela; trilha clicável; nada de "Equipe Macuxi"; nada de endereço paralelo; app de iPhone fora do projeto; aviso no celular a cada versão no ar; segredos nunca em código, log, recado ou chat.

## Codex como agente único: regras para não travar
O Codex não roda os hooks do Claude (guardião de donos, de merge e do Graphify). Nada local bloqueia. Quem confere é o CI, e ele olha o **trailer**, não a ferramenta.
1. **Um commit por dono.** O Codex faz o papel de todos os donos. Cada commit leva só arquivos de um dono (`node scripts/coord.mjs dono <caminho>`) e termina com `Agente: <esse dono>`, um nome só, no último bloco da mensagem. Antes do push, rode `node scripts/coord.mjs verificar --por-commit origin/main..HEAD`, que deve dar 0 violações.
2. **Um PR por dono**, sempre que o PR ficar verde sozinho. Use `.coord/ferramentas/pr-limpo.sh` (cherry-pick sobre o main, squash com o trailer certo).
3. **Bloco de vários donos que só fica verde junto** (T-0165 e T-0166 do ERP): um branch só, um commit por dono, na ordem do bloco, com o main juntado por merge. Rode a suíte completa. O PR cai em "agente ambíguo" no passo "verificar donos do PR". O merge é **sem squash** (`gh api -X PUT repos/<repo>/pulls/<N>/merge -f merge_method=merge -f sha=<head>`), para o CI de push conferir cada commit pelo próprio trailer. Ele só sai com a frase do Alexandre: "autorizo o merge do PR #N no commit <sha> com o verificar vermelho".
4. **Governança** (`.claude/**`, `.coord/donos.json`, `scripts/coord*.mjs`, `.github/**`, `render.yaml`, `CLAUDE.md`/`AGENTS.md` quando forem do Alexandre): PR próprio com `Agente: alexandre` e merge só com "autorizo o merge do PR #N no commit <sha>".
5. **Diários** `.coord/diario/<agente>.md`: cada commit escreve só o diário do próprio dono. O diário de outro dono vai no commit daquele dono.
6. **Recados**: `node scripts/coord.mjs enviar --de <dono> ...` no clone do repositório de recados (modo git). Fora do Claude Code não há variável de papel, e o `--de` vale para qualquer agente. `--de alexandre` só quando for a palavra dele.
7. **Produção**: workflows do ambiente PRODUCAO só a partir de tag (`ref=vX.Y.Z`); deploy só com "aprovo deploy vX.Y.Z". O liberar só aceita SHA do main com o CI de push verde (`.coord/ferramentas/liberar.sh`).
8. **Graphify**: no Codex é recomendado, não é trava. Abra só os trechos necessários.

## Pedidos do Alexandre depois da pausa (01/12/2026)
- **CR1 aprovado ("Cr1 sim")**: pedido FDV → ERP com crítica clara no FDV: número do pedido no ERP, situação, motivo por item em linguagem simples, data e ação (corrigir ou reenviar), sem campo vazio. Conferir antes o que já existe (status do pedido e da nota e cancelamento devolvidos ao FDV). Simulação primeiro; entra depois da v1.0.48.
- **TST-0020, tela Perfil do app Campo**: o Alexandre disse, literal, "Ridículo essa área de perfil do fdv. Revise com os agentes e corrija. Também o botão atualizar está por baixo dos botões do celular". Revisão com designer-ux, design-de-marca e corretor, simulação no tamanho real do celular antes do código. Problemas vistos nos prints:
  - "Verificar atualização" fica por baixo da barra de navegação do Android: falta a área segura (safe area) no rodapé, e isso vale para toda tela do app;
  - carregando flutuando por cima do nome e do conteúdo;
  - "Última sincronização" duas vezes, com valores diferentes (27/11 18:58 no alto e "18:58 · 0 na fila" embaixo); sincronização parada em 62%, com o botão girando sem fim (mesma causa do TST-0019: falta tempo limite e mensagem de erro);
  - informação técnica para o vendedor: "Simular aparelho sem sinal", "Servidor https://api…/v1 · Endereço definido nesta versão", "Diagnóstico mostrar" — sai da tela do usuário, ou vai para um modo suporte escondido;
  - botões soltos em vários lugares ("Meus módulos" sozinho num cartão, "Sair / trocar usuário" no meio, "Verificar atualização" no fim): pela regra "botões embaixo e juntos", uma barra só no rodapé;
  - nome e e-mail longos quebrando; a versão aparece como "Campo-Oficial-v1.0.36".
- **AP1**: o aparelho do Alexandre está com o app **Campo 1.0.36**, e a versão no ar é a 1.0.46. Isso explica o aviso de versão desatualizada do TST-0019. Pedir que ele instale a 1.0.46 pela página Apps e teste de novo. O defeito do aviso que some sozinho continua valendo: a versão antiga tem de ser bloqueada ou avisada de forma fixa.
