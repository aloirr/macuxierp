# 06 — Integração com o Macuxi FDV

> O ERP é a **fonte da verdade** dos cadastros e do faturamento. Ele faz o papel do **Conector** do FDV, mas como **conector nativo na nuvem**, sem Conector on-premise. Fala com o FDV **só pela API do Hub** (`/integracao/v1`), no **contrato canônico do doc 06 do FDV** (`aloirr/macuxifdv`, `docs/produto/06-integracao-erp.md` e `docs/modulos/integracao/hub-api.md`). Nunca lê tabela do FDV.
> Dono: modulo-integracao-fdv. Contrato do lado do FDV: modulo-integracao do FDV (mudança lá é pedido por recado do Alexandre ao time do FDV, nunca alteração deste time).

## Fluxos
```
ERP (eventos cadastros.*, faturamento.*) ─outbox─► worker ──POST /integracao/v1/lotes (Idempotency-Key)──► Hub do FDV ──► apps do FDV
ERP worker ──GET /integracao/v1/pedidos/pendentes──► Hub ◄── pedidos aprovados no FDV
ERP worker ──POST /integracao/v1/pedidos/{uuid}/retorno (nº ERP, status, nota)──► Hub
ERP worker ──POST /integracao/v1/sinal (1 min)──► Hub   (monitor do FDV: conector vivo)
```

## Credencial e cabeçalhos
- Um **conector** cadastrado no FDV por empresa (tenant do FDV), com `recebe_pedidos = true`. A chave é criada no BKO do FDV pelo admin da empresa e colada no BKO do ERP (tela Integração FDV), que a guarda **cifrada** por tenant.
- Toda chamada: `Authorization: Bearer <chave>`, `X-Macuxi-Conector-Id: <id>`, `X-Macuxi-Conector-Versao: <versão do ERP>`, `User-Agent: macuxierp/<versão>`.
- Respeita `Retry-After` (429/503) e a política de versão do Hub (426 pausa só a entidade).

## Entidades publicadas (ERP → FDV)
Ordem de dependência do Hub: **filial → vendedor → (forma e prazo de pagamento) → produto → produto_unidade → preço → estoque → cliente → cliente_endereco → título → nota**.

| Entidade do Hub | Origem no ERP | Gatilho | Observação |
|---|---|---|---|
| `filial` | `cadastros.filial` | `cadastros.filial.alterada@1` | vem antes de tudo |
| `vendedor` | `cadastros.vendedor` | `cadastros.vendedor.alterado@1` | vendedores do FDV cadastrados no ERP |
| `forma_pagamento`, `prazo_pagamento` | `cadastros.condicao_pagamento` | `cadastros.condicao_pagamento.alterada@1` | substituem "condição de pagamento" no FDV |
| `produto`, `produto_unidade` | `cadastros.produto` | `cadastros.produto.alterado@1` | custo nunca vai ao app do FDV (o Hub já filtra) |
| `preco` | `cadastros.tabela_preco_item` | `cadastros.preco.alterado@1` | com `filial_external_id` |
| `estoque` | `cadastros.estoque_saldo` | `cadastros.estoque.alterado@1` | só saldo |
| `cliente`, `cliente_endereco` | `cadastros.cliente` | `cadastros.cliente.alterado@1` | com `filial_external_id` e o vendedor da **carteira** |
| `titulo` | `faturamento.titulo` | `faturamento.titulo.gerado@1` | abertos + baixados recentes |
| `nota` | `faturamento.nota` | `faturamento.nota.autorizada@1` / `cancelada@1` | só notas de **produção** (RN-FAT-04) |

- **Carteira:** no contrato do FDV ela vai no cliente (vendedor responsável). Se o FDV exigir entidade própria, o pedido vai por recado do Alexandre ao time do FDV — o ERP não muda o contrato do Hub.
- Lotes de até 5.000 registros; carga inicial **completa** por entidade (cursor nulo no Hub) e depois **delta**.
- **Idempotência:** `external_id` = UUID do registro no ERP; `Idempotency-Key` = hash do conteúdo canônico do lote + geração. Reenvio com o mesmo conteúdo não muda nada no Hub (`Idempotent-Replay: true`).
- Resultado do lote (`GET /integracao/v1/lotes/{id}`) guardado em `integracao_fdv.lote_envio` e `lote_erro`, sem o valor do dado pessoal.

## Pedidos (FDV → ERP) e retorno (ERP → FDV)
1. A cada 1–2 min o worker chama `GET /integracao/v1/pedidos/pendentes?limite=50`.
2. Cada pedido vira `pedido.pedido` com `external_id` = `pedido_uuid` do FDV (RN-PED-01: idempotente; o Hub reenvia o pedido `enviado` há ≥ 10 min sem retorno).
3. O ERP devolve `POST /integracao/v1/pedidos/{uuid}/retorno` com `status` (`integrado`, `rejeitado_erp`, `faturado_parcial`, `faturado_total`, `cancelado`), `numero_erp`, `motivo`, `nota` (número, série, chave) e `itens_faturados` quando faturar.

| Status no ERP | Retorno ao Hub |
|---|---|
| recebido / em_analise / aprovado | `integrado` (com `numero_erp`; enviado no recebimento) |
| recusado (depois do recebimento) | `cancelado` (com `numero_erp` e `motivo`) |
| recebimento recusado, sem pedido criado | `rejeitado_erp` (com `motivo`) |
| faturado_parcial | `faturado_parcial` (nota + itens) |
| faturado | `faturado_total` (nota + itens) |
| cancelado | `cancelado` |

## Resiliência e monitor
- Fila no worker (outbox) com retentativa e backoff (5 s, 10 s, 20 s… até 15 min), como no FDV (ADR 0007 do FDV).
- Sinal de vida a cada 1 min (`POST /integracao/v1/sinal`), sem dado pessoal.
- Reconciliação diária por contagem (`POST /integracao/v1/reconciliacoes`) por entidade.
- Monitor no BKO do ERP: último envio por entidade, erros por linha, fila, último sinal aceito.

## Ambiente de teste (F2/F3)
Um **tenant de teste no FDV** com conector próprio; o ERP aponta para ele na homologação. Pronto da F2: o tenant recebe tudo sem erro e o reenvio não duplica nada.

---

## Evolução aprovada — API REST Central do Macuxi ERP (`/v1/...`, ADR 0027 · T-0168)

> **Decisão aprovada (Alexandre, 04/12/2026 05h57 e 07h08 Manaus; `R-20261204-095823-gerente-projetos` e `R-20261204-110927-gerente-projetos`, `"ERP-REST aprovado"`):** o Macuxi ERP consolida-se como **servidor REST central** (`https://erp.macuxifdv.com.br/v1/...`) e fonte única da verdade. Em vez de manter conectores de empurre (*push*) sob medida para cada parceiro ao lado de `/v1/entrada`, **todo software integrado** (Macuxi FDV, Simulador, ERP legado/Conector, BI, e-commerce) consome a mesma API REST oficial autenticada por **Chave de API + matriz de escopos granulares**. Contrato completo: **ADR 0027** (`docs/decisoes/0027-api-rest-central-erp.md`); requisitos `RF-INF-06` a `RF-INF-11` (doc 02); regras `RN-INF-15` a `RN-INF-25` e emenda `RN-CORE-42` (doc 03).

### Modelo de integração e fim do campo "Sentido"
- **Autenticação de máquina única:** `Authorization: Bearer <chave>` (43 caracteres base64url) + `X-Macuxi-Conector-Id`, validados por `HMAC-SHA256` em tempo constante, com autorização estrita nesta ordem: empresa ativa → licença do módulo → escopo `<recurso>:<acao>` → RLS por `app.tenant_id` (`RN-INF-15`, `RN-INF-16`).
- **Remoção de "Sentido" e redundância de "Nome":** em `Plataforma › Integração`, desaparecem o campo artificial `Sentido` (`entrada | saida`) e a repetição do nome. Cada integração tem `conector_id`, `nome` único na empresa (ex.: `Macuxi FDV`, `WinThor`, `Simulador`, `BI Comercial`), Chave de API gerada pelo ERP e **matriz de escopos** (`ler`, `escrever`, `lote`, `webhook`). Atalhos (*presets*) na criação preenchem a matriz apenas na UI, sem gravar sentido rígido (`RF-INF-06`, `RF-INF-07`).
- **Identificação determinística (`RN-INF-24`):** `:id` sem prefixo busca exclusivamente o UUID interno `id` do ERP; para operar pelo código externo, usa-se o prefixo explícito `ext:<external_id>` (sem fallback implícito).
- **Documentação viva:** especificação **OpenAPI 3.1** gerada deterministicamente dos schemas Zod do `@macuxierp/platform-sdk`, servida em `GET /v1/openapi.json` e travada contra *drift* no CI (`RF-INF-10`).

### Os 14 recursos oficiais da API REST (`/v1/<recurso>`)
| Grupo | Recursos (`/v1/...`) | Operações suportadas |
|---|---|---|
| **Cadastros (10 · módulo `cadastros`)** | `filiais`, `vendedores`, `catalogo`, `formas-pagamento`, `prazos-pagamento`, `produtos` (+ `unidades`), `precos`, `estoque`, `clientes` (+ `contatos`), `enderecos` | CRUD unitário síncrono (`GET`, `POST`, `PUT`, `PATCH`, `DELETE` lógico via `deleted_at`), sincronização incremental delta por cursor opaco (`alterado_desde`, `incluir_inativos=true`, `cursor`, `limite`), lotes assíncronos (`POST /v1/<recurso>/lotes`, até 5.000 registros + trava de 30% em carga completa, `RN-INF-22`) e webhooks (`RN-INF-23`). |
| **Operacionais (4 · módulos `pedido`, `cadastros`, `faturamento`/`fiscal`)** | `pedidos`, `pre-cadastros`, `titulos`, `notas-fiscais` | • `pedidos`: receber pedido idempotente (`POST`), listar/delta, `/retorno`, `PATCH` restrito e `/cancelar`.<br>• `pre-cadastros`: criar/revisar/aprovar/recusar, listar/delta e expurgo LGPD 180 d (`RN-INF-06`).<br>• `titulos`: leitura/delta e baixas (`/baixas`).<br>• `notas-fiscais`: **somente leitura (`GET`, `/xml`, `/danfe`, `/eventos`) e webhook** (`escrever: —`, `lote: —`); imutabilidade fiscal estrita (`RN-INF-19`, Regra 7) — eventos SEFAZ permanecem no fluxo fiscal dedicado do ERP. |

- **Rotas transversais:** `GET /v1/lotes/:id`, `POST /v1/lotes/:id/confirmar-inativacao`, `GET /v1/cursores/:entidade`, `POST /v1/sinal` e `GET /v1/openapi.json`.
- **Webhooks de saída (`RF-INF-09`, `RN-INF-23`):** outbox transacional (`plataforma.evento`) → `apps/worker`, assinatura `HMAC-SHA256` com janela dupla de 24 h na rotação, anti-replay ±5 min, proteção anti-SSRF (somente `https://` em produção, bloqueio de faixas privadas, sem redirecionamento), backoff exponencial com jitter (10 tentativas em ~24 h), DLQ com reprocessamento manual, teste síncrono de conexão e padrão *thin event* para entidades com dados pessoais (LGPD).

### Transição segura (`expand → migrate → contract`) sem parada em produção
As seções anteriores deste documento permanecem válidas durante toda a transição:
1. **`/v1/entrada/*` (e alias `/entrada/v1/*`) preservados (`RN-INF-25`):** continuam respondendo integralmente no contrato da ADR 0014 durante as Fases 1 a 5, delegando internamente ao mesmo motor de lotes da API REST, sem quebrar o Simulador nem conectores existentes.
2. **"Conexão legada (Hub FDV)" isolada (`RF-INF-11`):** o fluxo antigo de *push* do ERP ao Hub `/integracao/v1` do FDV (`integracao_fdv`) permanece operacional para empresas ainda não migradas, isolado em bloco secundário próprio na tela `Plataforma › Integração` (sem campo "Sentido").
3. **Virada empresa a empresa (Fase 5):** o Macuxi FDV passa a operar como cliente ativo da API REST do ERP (delta por cursor + `POST /v1/pedidos` + `POST /v1/pre-cadastros`) e receptor de Webhooks. A "Conexão legada (Hub FDV)" de uma empresa só é revogada após validação de `testar-webhook`, 3 ciclos delta consecutivos com 100% de paridade nas contagens de ativos e 1 ciclo completo de pedido/faturamento/webhook sem duplicação.
4. **Remoção definitiva (`contract`, Fase 6):** executada somente após 30 dias corridos com zero empresas ativas na "Conexão legada (Hub FDV)", zero requisições autenticadas em `/v1/entrada/*` e `/entrada/v1/*`, Simulador estável publicado sobre `/v1/<recurso>/lotes` e autorização escrita explícita do Alexandre.

---

## Padrão Oficial de `external_id` — Chaves Naturais Limpas (`T-0243` · ADR 0019)

> **Decisão aprovada pelo Alexandre (`11/12/2026`, Manaus — `R-20261211-160000-gerente-projetos`):** todos os `external_id` de registros vindos de ERP externo, Simulador ou importador adotam exclusivamente a **chave natural limpa do ERP de origem** (até **200 caracteres** em 100% das tabelas do Macuxi ERP, migração `0151`), sem prefixo de empresa (`THA-`/`BAP-`) e sem prefixo de tabela/entidade (`FIL-`/`CLI-`/`PRO-`/`VEN-`/`FOR-`/`PRZ-`/`TAB-`/`PRE-`/`EST-`/`PED-`/`NF-`/`TIT-`).

- **Registros nativos:** cadastros nascidos nativamente no Macuxi ERP (e pré-cadastros no Macuxi FDV) mantêm `external_id = NULL` (`RD-0317` / ADR 0010 / `RN-CORE-59`). Pedidos offline do App FDV continuam usando `pedido_uuid` (UUID v4).
- **Chaves compostas:** separadas por hífen `-` (amigável a URLs REST `ext:<external_id>` sem *percent-encoding*):
  - **Filial:** `<codigo>` (ex.: `0101001`)
  - **Vendedor:** `<codigo_6d>` (ex.: `000001`)
  - **Forma de pagamento:** `<codigo_forma>` (ex.: `BOLETO`, `PIX`, `DINHEIRO`, `CARTAO_CREDITO`, `CARTAO_DEBITO`)
  - **Prazo / Condição de pagamento:** `<codigo_condicao>` (ex.: `001`, `016`, `028`)
  - **Produto (e referências `oferece_junto` / `similares`):** `<sku>` puro (ex.: `CXD13062`)
  - **Tabela de preço (`tabela_external_id`):** `<codigo_tabela>` puro (ex.: `AM1`, `PA1`)
  - **Preço (item de tabela):** `<filial>-<tabela>-<sku>-<unidade>` por filial ou `<tabela>-<sku>-<unidade>` geral (ex.: `0101001-AM1-CXD13062-UN`)
  - **Depósito e Estoque:** depósito `<filial>-<deposito>` (`0101001-01`) e saldo `<filial>-<deposito>-<sku>` (`0101001-01-CXD13062`)
  - **Cliente:** `<codigo>-<loja>` (ex.: `000001-01`)
  - **Pedido histórico:** `<filial>-<numero_pedido>` (ex.: `0101002-123456`)
  - **Nota fiscal histórica:** `<filial>-<serie>-<numero_nf>` (ex.: `0101002-1-45890`)
  - **Título / Parcela histórica:** `<filial>-<serie>-<numero_nf>-<parcela>` (ex.: `0101002-1-45890-1`)
  - **Usuário da hierarquia comercial (`plataforma.usuario`):** `<codigo_6d>` quando houver código numérico, ou `GER-<slug>` / `SUP-<slug>` quando não houver.

---

## Procedimento Operacional — Reimportação/Reenvio Idempotente de Clientes Antigos (`cliente → tabela de preços`)

Aplicável sempre que uma empresa possuir clientes já cadastrados anteriormente sem `tabela_preco_external_id` preenchido (ou quando a tabela de preços for associada depois da carga inicial):

1. **Garantir tabelas de preço ativas antes ou durante a carga:** certifique-se de que as tabelas de preços (ex.: `AM1`) estejam cadastradas e ativas em `/v1/tabelas-preco` (ou na carga do Simulador/Conector). Caso algum cliente chegue antes da sua tabela, o ERP registra `fonte_refs.tabela_preco_id` e recompõe o vínculo automaticamente assim que a tabela for recebida (`RN-INF-03`).
2. **Reimportar clientes no ERP preservando o mesmo `external_id`:** envie os clientes antigos pelo mesmo identificador externo original (`PUT /v1/clientes/ext:<external_id>`, `POST /v1/clientes/lotes` com `modo: "delta"` ou `/v1/entrada` do Simulador) informando `tabela_preco_external_id`. A escrita é **100% idempotente por `(tenant_id, external_id)`** — atualiza o registro existente sem criar duplicatas e preserva `id` UUID, pedidos e histórico.
3. **Propagação ao Macuxi FDV (REST ou Hub):**
   - No modo **Consumidor REST (`consumidor_erp_rest`)**, a atualização de `updated_at` faz o próximo ciclo delta (`GET /v1/clientes?alterado_desde=...`) ou webhook sincronizar apenas os clientes alterados com `tabela_preco_external_id` preenchido.
   - Na **Conexão legada (Hub FDV)**, o evento `cadastros.cliente.atualizado@1` enfileira automaticamente o lote delta apenas dos clientes cujo hash de payload mudou; para reenvio manual isolado, acione `Reenviar` na entidade `clientes` em `Plataforma › Integração` — clientes já idênticos são ignorados sem duplicação.
4. **Conferência pós-execução (aceite operacional):**
   - Conferir que a contagem de clientes ativos permanece idêntica à anterior (**0 duplicatas** por `external_id`);
   - Conferir o preenchimento do vínculo `tabela_preco_id` no ERP e `tabela_preco_external_id` no FDV (validado na base piloto com **4.466** clientes atualizados sem duplicação e no ciclo `000001-01` → `AM1` com `AUDSUP1` R$ 102,49 e `AUDSUP2` R$ 386,12).


