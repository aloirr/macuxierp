# T-0153 — Revisão final do engenheiro-software (sino de notificações e rodapé legal)

- **Dono:** engenheiro-software · **Data:** 30/11/2026, 16h49 (Manaus) · **Versão:** v0.3.38 · **Rodada única**
  (Alexandre, 30/11: só 🔴 segura; 🟡 e 🟢 vão ao lote do fim do dia).
- **Base conferida:** `origin/main` 9b6b92ce (com #1159, #1164, #1166, #1169, #1173 e #1187); shell
  `origin/nuvem/T-0153-engenheiro-apps-sino-rodape` 42b0ba29; testes `origin/nuvem/T-0153-testes-fumaca` 011e6a51.
- **Critérios:** `.coord/tarefas/T-0153.md` (RN-CORE-48 a 51, contrato `core.notificacao@v1`, rotas e aceite 1 a 6).

## Veredito
**Sem 🔴. Aprovado para seguir** (o shell pode ir a merge depois do CI verde). 🟡 7 · 🟢 4.

Pontos conferidos sem achado: RLS ligado nas duas tabelas novas (colunas da regra 5 completas; app, worker e leitura só
com SELECT em `core.notificacao`; o app só com SELECT e INSERT na leitura); FKs compostas pelo `tenant_id` na leitura
(notificação e usuário de outra empresa = 23503); `usuario_id` e `tenant_id` da leitura sempre da sessão
(`c.sessao.usuario_id`, `plataforma.tenant_atual()`); publicado imutável por gatilho (só a retirada); funções da plataforma
com `exigir_superadmin()`, `search_path` fixo, `REVOKE ... FROM PUBLIC`, EXECUTE só do `macuxierp_config`, trava por
`publicacao_id` e auditoria sem título nem texto; publicação com `Idempotency-Key` = `publicacao_id`; domain puro com
RN-CORE-48 a 50 e a API revalidando (`avaliarPublicacao`); erro de negócio 422 com o código RN; `P0002` → 404 e `23514`
→ 422 pelo `erroDaPlataforma`; nenhuma rota nem ação loga título, texto ou link; cursor `<micros>.<id>` montado e
comparado no SQL (sem `Date` do JS), validado por regex antes do banco (18 dígitos ficam dentro do intervalo do
`timestamptz`); fronteiras respeitadas (o shell importa só `@macuxierp/core/contracts` e `@macuxierp/core/web`);
server actions com o token no cookie httpOnly, sem segredo no cliente; polling de no máximo 5 min com foco limitado pelo
mesmo intervalo; `MACUXI_VERSAO` é build-arg público (não é segredo), a chave das actions continua secret do BuildKit.

## Exceção à ADR 0012 §4 (pergunta do gerente): aceita como 🟡
As três funções `plataforma.notificacao_*` leem e gravam `core.notificacao` (schema de módulo). É a segunda exceção depois
da `empresa_json`/ficha. Aceito como 🟡, não 🔴, porque: (a) o dado é do próprio time Macuxi (comunicado), não dado de
negócio nem pessoal do cliente; o superadmin continua sem ver pedido, nota, cliente ou título; (b) a escrita entre
empresas é inerente à RN-CORE-49 ("todas as empresas") e só existe no papel da plataforma, com sessão e perfil
revalidados no banco; (c) está registrada em `docs/banco/README.md` ("Sino de notificações (0101)"). Falta o registro
formal: a ADR 0012 diz que a lista fechada só muda por emenda (`docs/decisoes/0012-portal-config-superadmin.md:147`). Item Y1.

## 🟡 Ao lote do fim do dia
| # | Arquivo:linha | Achado | Dono |
|---|---|---|---|
| Y1 | `docs/decisoes/0012-portal-config-superadmin.md:147` | Emenda da §4 com as funções `notificacao_publicar`, `notificacao_retirar` e `notificacoes_listar` (leem e gravam só `core.notificacao`, sem dado de negócio) na lista fechada. | engenheiro-software |
| Y2 | `modules/core/api/notificacoes-plataforma.ts:46` | Contrato divergente entre banco e API: a 0101 (`db/migrations/0101_core_notificacao.sql:128-131`) devolve na repetição o **total de linhas já gravadas** (> 0), mas a rota trata `empresas === 0` como `repetida`. Efeito: a repetição com outra `Idempotency-Key` sai 201 `repetida: false` (sem duplicar, só o sinal errado), e "todas" sem nenhuma empresa ativa sai 200 `repetida: true`. O dublê do teste (`notificacoes-plataforma.test.ts:19`) devolve 0 e esconde a diferença. Corrigir: o banco devolver também se gravou (ou a API comparar antes), e o dublê seguir o banco. | modulo-core (com banco-dados, se a função mudar) |
| Y3 | `modules/core/api/notificacoes.ts:16`, `modules/core/api/notificacoes-plataforma.ts:17-18` | O SDK com as ações já está no `main` (#1173): tirar os `as unknown as Acao/AcaoPlataforma`, que deixam um erro de digitação da ação passar no typecheck (a rota cairia em 403 em produção). | modulo-core |
| Y4 | `apps/web/src/components/rodape-pagina.tsx:12` (shell) | RN-CORE-51 pede o ano no fuso do tenant dentro da sessão; o rodapé do layout raiz chama `dadosDoRodape(process.env, new Date())` sem fuso, então é sempre Manaus. Só difere na virada do ano, mas a regra fica descumprida. | engenheiro-apps |
| Y5 | `apps/web/src/components/rodape-pagina.tsx:16` (shell) | Marcação do rodapé duplicada no shell quando não há versão; o `RodapeLegal` deve aceitar versão vazia e o ramo do shell sair. Pendência já anotada no código. | designer-ux, depois engenheiro-apps |
| Y6 | `docs/produto/03-regras-de-negocio.md` | RN-CORE-48 a 51 citadas em código, testes e docs de banco, mas ausentes do doc 03 (ele já traz a RN-CORE-52). | gerente-projetos |
| Y7 | `modules/core/api/notificacoes-plataforma.test.ts:50-58` | Critério 2 pede teste de rota "403 de não superadmin na publicação": hoje há só o teste de que o plugin é o de plataforma e o de banco (MXS13/MXS01 em `db/testes/notificacoes-0101.db.test.ts`). Falta um teste na `apps/api` com sessão do BKO batendo em `POST /v1/plataforma/notificacoes` = 401/403. | testes |

## 🟢 Sugestões
| # | Arquivo:linha | Achado | Dono |
|---|---|---|---|
| G1 | `modules/core/contracts/notificacoes.ts:18` | `LINK_NOTIFICACAO` aceita `/\exemplo.com`, que o navegador trata como `//exemplo.com` (externo na mesma aba). Só o superadmin publica, então não há escalada; recusar `\` no padrão (e no CHECK do banco, se mudar). | modulo-core |
| G2 | `packages/ui/src/Sino.tsx:124` | O `href` do item vai cru; com G1 resolvido no contrato basta, mas o `linkExterno` poderia acompanhar o mesmo padrão. `rel="noopener noreferrer"` no externo. | designer-ux |
| G3 | `apps/web/src/lib/acoes-cliente.ts:39,43` (shell) | `=comVersao` sem espaço (formatação). | engenheiro-apps |
| G4 | `modules/core/api/notificacoes-plataforma.ts:51-58` | Retirar de novo dá 404 (o banco devolve 0); DELETE idempotente costuma responder 200/204. Comportamento coberto por teste; só registrar no contrato. | modulo-core |

## Premissas
- Revisão por leitura de diff e código; não rodei a suíte (os donos registram lint, typecheck, banco e `tests/` nos PRs).
- O `producao-publicar` (#1166) só acrescenta o build-arg `MACUXI_VERSAO` a partir de `needs.conferir.outputs.versao`,
  saída que já existe (linha 63); o `next.config.ts` tira o "v" e o rodapé não vira "vv".
