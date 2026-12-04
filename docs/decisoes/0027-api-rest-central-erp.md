# ADR 0027 — API REST Central do Macuxi ERP (`/v1/...`)

- **Status:** Aprovada em 04/12/2026 07h08 (Manaus) — `ERP-REST aprovado` pelo Alexandre.
- **Data:** 04/12/2026, Manaus (UTC−4)
- **Dono:** `engenheiro-software`
- **Origem:** Decisão arquitetural do Alexandre em 04/12/2026 05h57 (Manaus), aprovada integralmente em 04/12/2026 07h08 (Manaus) com a autorização `ERP-REST aprovado`, incluindo as quatro travas de design: prefixo explícito `ext:` para `external_id` (`RN-INF-24`), eventos *thin event* em webhooks com dados pessoais (`RN-INF-23`), `/v1/notas-fiscais` estritamente somente leitura e webhook (`RN-INF-19`) e implantação em 6 fases `expand → migrate → contract` (`RN-INF-25`).
- **Requisitos e regras vinculadas:** `RF-INF-06` a `RF-INF-11` (`docs/produto/02-modulos-e-requisitos.md`), `RN-INF-15` a `RN-INF-25` e emenda à `RN-CORE-42` (`docs/produto/03-regras-de-negocio.md`).
- **Altera / Evolui:** ADR 0013 (integração FDV no portal), ADR 0014 (`/v1/entrada` e conector), ADR 0024 (cópia de chave de integração).
- **Reaproveita:** ADR 0003 (túnel Cloudflare `/v1*` → `macuxierp-api`), ADR 0005 (cifra AES-256-GCM), ADR 0010 (`external_id`), ADR 0012 (lista fechada `SECURITY DEFINER` do portal), ADR 0017 (catálogo de entidades), ADR 0019 (limites do Hub: `EXTERNAL_ID_MAX = 200`, `LIMITE_CODIGO_FORMA_PAGAMENTO = 30`).
- **Referência cross-repo:** contrato oficial para **Macuxi ERP** (`aloirr/macuxierp`, servidor), **Macuxi FDV** (`aloirr/macuxifdv`, cliente REST + receptor de webhooks) e **Macuxi Simulador** (`aloirr/macuxifdv-simulador`, lotes e CRUD unitário).

---

## 1. Contexto e Decisão Arquitetural

O Macuxi ERP operava até então com dois canais de integração assimétricos:
1. **Entrada (`/v1/entrada`, ADR 0014):** recebe lotes de 11 entidades de cadastro de um sistema externo, com credencial em `cadastros.entrada_credencial`.
2. **Saída (`integracao_fdv`, ADR 0013):** um worker interno do ERP empurra cadastros, títulos e notas para o Hub `/integracao/v1` do Macuxi FDV e faz *polling* de pedidos/pré-cadastros pendentes no FDV, com credencial cifrada em `integracao_fdv.credencial`.

Esse desenho obrigava a tela `Plataforma › Integração` a expor um conceito artificial de **"Sentido" (`entrada | saida`)** e impedia que outros softwares (inclusive o próprio Macuxi FDV, um e-commerce, BI ou o Simulador) lessem, escrevessem ou assinassem eventos do ERP de forma padronizada.

**Decisão:** o Macuxi ERP consolida-se como **servidor REST central** e **fonte única da verdade** sob `https://erp.macuxifdv.com.br/v1/...`, sem colisão com as rotas internas de BKO (`/v1/cadastros/*`, `/v1/pedido/*`, `/v1/faturamento/*`, `/v1/fiscal/*`, `/v1/core/*`, `/v1/plataforma/*`, `/v1/integracao-fdv/*`) nem com o legado (`/v1/entrada/*`). Como o túnel da Cloudflare em produção já encaminha todo o prefixo `/v1*` para `macuxierp-api` (ADR 0003 e adendo de 27/11 da ADR 0014), nenhuma alteração de infraestrutura de rede é necessária.

```mermaid
flowchart LR
  subgraph Clientes["Softwares Integrados (Chave de API + Escopos)"]
    FDV["Macuxi FDV\n(REST delta + Webhooks + Pedidos)"]
    SIM["Macuxi Simulador /\nConector ERP Local\n(Lotes + CRUD unitário)"]
    BI["BI / E-commerce /\nParceiros\n(Leitura / Pedidos)"]
  end

  subgraph ERP["Macuxi ERP — Servidor REST Central (/v1/...)"]
    AUTH["Autenticação de Máquina\nBearer + X-Macuxi-Conector-Id\nEscopos × Licença × RLS"]
    API["API REST /v1/<recurso>\n14 Recursos · Cursor Delta · Lotes\nOpenAPI 3.1 (/v1/openapi.json)"]
    OUTBOX["PostgreSQL + RLS\nOutbox Transacional\n(plataforma.evento)"]
    WH["Worker de Webhooks\nHMAC-SHA256 · Backoff · DLQ"]
  end

  LEGADO["Conexão legada (Hub FDV)\nintegracao_fdv (push)\n[Transição → Desligamento]"]

  FDV <-->|"HTTPS /v1/..."| AUTH
  SIM <-->|"HTTPS /v1/..."| AUTH
  BI <-->|"HTTPS /v1/..."| AUTH
  AUTH --> API
  API <--> OUTBOX
  OUTBOX --> WH
  WH -->|"POST HTTPS + HMAC"| FDV
  WH -->|"POST HTTPS + HMAC"| BI
  OUTBOX -.->|"Somente empresas não migradas"| LEGADO
```

Princípios estruturantes da decisão:
- **Chave de API = identidade do software; Escopos = o que ele pode fazer:** cada integração cadastrada recebe uma Chave de API (`Authorization: Bearer <chave>` + `X-Macuxi-Conector-Id`) e uma matriz de escopos `<recurso>:<acao>` (`ler`, `escrever`, `lote`, `webhook`), sempre limitada aos módulos licenciados da empresa (`RN-INF-15`, `RN-INF-16`).
- **Fim do campo "Sentido" e da redundância de "Nome":** a tela `Plataforma › Integração` passa a trabalhar apenas com `conector_id`, `nome` único na empresa e a matriz de escopos com presets de seleção (`RF-INF-06`, `RF-INF-07`).
- **Convivência e desligamento seguro do legado (`RN-INF-25`):** o fluxo antigo de *push* ao Hub FDV fica isolado como **"Conexão legada (Hub FDV)"** até a virada individual das empresas, e `/v1/entrada/*` delega ao novo motor de lotes durante toda a transição.

---

## 2. Catálogo Completo dos 14 Recursos (`/v1/<recurso>`)

### 2.1 Grupo A — Cadastros (10 recursos · módulo `cadastros`)

| # | Recurso REST (`/v1/...`) | Entidade legada (`hub-v1` / `/v1/entrada`) | Tabelas principais no ERP | Observações de contrato |
|---|---|---|---|---|
| 1 | `filiais` | `filial` | `cadastros.filial` | Aceita `crt` (`1\|2\|3\|4`) e `regime_pis_cofins` (`cumulativo\|nao_cumulativo`, `RN-FIS-02`). |
| 2 | `vendedores` | `vendedor` | `cadastros.vendedor` (+ `plataforma.usuario` sem acesso, `RN-CORE-46`) | Relaciona `filial_external_id` / `filial_id`. Vendedor criado via API nasce sem acesso ao BKO (`RN-CORE-46`). |
| 3 | `catalogo` | `catalogo_no` | `cadastros.catalogo_no` | Árvore hierárquica (até nível 8) com `pai_external_id`, `codigo`, `nome`, `nivel`, `ordem`. |
| 4 | `formas-pagamento` | `forma_pagamento` | `cadastros.condicao_pagamento` (projeção de forma) | Valida formas permitidas pela `RN-CAD-09` (`DINHEIRO`, `PIX`, `CARTAO_DEBITO`, `CARTAO_CREDITO`, `BOLETO`). `codigo` até 30 caracteres (ADR 0019). |
| 5 | `prazos-pagamento` | `prazo_pagamento` | `cadastros.condicao_pagamento` | `parcelas_dias` aceita array de inteiros `[28, 56]` ou texto `"28/56"`; `prazo_medio_dias` validado pela `RN-CAD-15`; `percentual_ajuste` pela `RN-CAD-23`. |
| 6 | `produtos` | `produto` + `produto_unidade` | `cadastros.produto`, `cadastros.produto_unidade`, `cadastros.produto_referencia`, `cadastros.produto_oferece_junto` | Aceita `ncm` (8 dígitos) e `cest` (7 dígitos) com ou sem máscara (`RN-CAD-04`). Inclui array `unidades[]` (embalagens/fatores) no payload unitário e sub-recurso opcional `/v1/produtos/:id/unidades`; nos lotes preserva compatibilidade com `produto_unidade`. Custo (`custo_cents`) só sai com permissão explícita e nunca é exposto ao FDV. |
| 7 | `precos` | `preco` | `cadastros.tabela_preco`, `cadastros.tabela_preco_item` | Preço em centavos (`preco_cents`), vigência (`vigencia_inicio`, `vigencia_fim`), `tabela_external_id`, `filial_external_id` (`RN-CAD-06`). |
| 8 | `estoque` | `estoque` | `cadastros.estoque_saldo`, `cadastros.estoque_movimento` | Saldo por `(filial, deposito, produto)`. Escrita via REST gera movimento rastreável (`RN-CAD-07`) e respeita unidade fracionária (`RN-CAD-17`). |
| 9 | `clientes` | `cliente` | `cadastros.cliente`, `cadastros.cliente_contato` | Valida CNPJ/CPF (inclusive alfanumérico 2026, `RN-CAD-01`), IE (`RN-CAD-02`), IBGE (`RN-CAD-03`), `limite_credito_cents`, `prazo_medio_max_dias` (`RN-CAD-16`), `vendedor_external_id` (carteira, `RN-CAD-21`) e `contatos[]` opcional. |
| 10 | `enderecos` | `cliente_endereco` | `cadastros.cliente_endereco` | Endereços vinculados a `cliente_id` / `cliente_external_id` (`principal`, `entrega`, `cobranca`), com código IBGE do município. Também acessível como filtro `GET /v1/enderecos?cliente_id=...`. |

### 2.2 Grupo B — Operacionais (4 recursos · módulos `pedido`, `cadastros`, `faturamento`)

| # | Recurso REST (`/v1/...`) | Módulo licenciado | Tabelas principais no ERP | Observações de contrato e restrições |
|---|---|---|---|---|
| 11 | `pedidos` | `pedido` | `pedido.pedido`, `pedido.pedido_item`, `pedido.pedido_evento` | Recebe pedidos externos (`POST /v1/pedidos`, idempotente por `external_id` e `Idempotency-Key`, `RN-PED-01`), lista/delta (`GET /v1/pedidos`), consulta detalhe e retorno de faturamento (`GET /v1/pedidos/:id`, `GET /v1/pedidos/:id/retorno`), cancela quando permitido (`PATCH`/`POST /v1/pedidos/:id/cancelar`, `RN-PED-02`). Recalcula total e valida preço mínimo/prazo/ajustes (`RN-PED-06/07/09/10/11`). |
| 12 | `pre-cadastros` | `cadastros` | `integracao_fdv.cliente_recebido` → evoluído para `cadastros.pre_cadastro_cliente` | Recebe pré-cadastros de clientes vindos do FDV ou parceiros (`POST /v1/pre-cadastros`, idempotente por `external_id`), consulta situação (`pendente`, `aprovado`, `recusado`, `vinculado`), aplica validação de vendedor (`RN-INF-09`), telefone como contato (`RN-INF-08`) e expurgo LGPD em 180 dias para recusados/sem decisão (`RN-INF-06`). |
| 13 | `titulos` | `faturamento` | `faturamento.titulo`, `faturamento.titulo_baixa` | Leitura e delta de títulos a receber (gerados apenas para Boleto, `RN-FAT-06`): abertos, vencidos e baixados. Escrita restrita a registro de baixa externa (`POST /v1/titulos/:id/baixas`) ou sincronização quando o faturamento estiver em modo ponte. |
| 14 | `notas-fiscais` | `faturamento` (+ `fiscal`) | `faturamento.nota`, `faturamento.nota_item`, `faturamento.nota_evento`, `faturamento.nota_xml` | **Restrição fiscal estrita (Regra 7 · `RN-INF-19` · `RN-FAT-02/03/04`):** **somente leitura e webhook** (`escrever: —`, `lote: —`) dos dados da nota, itens, histórico de eventos, XML autorizado (`GET /v1/notas-fiscais/:id/xml`, só após guarda definitiva confirmada) e DANFE PDF (`GET /v1/notas-fiscais/:id/danfe`). Nota autorizada é imutável: `POST`, `PUT`, `PATCH` e `DELETE` em `/v1/notas-fiscais/*` são **sempre proibidos**. Eventos fiscais oficiais da SEFAZ (cancelamento no prazo e carta de correção) permanecem no **fluxo fiscal dedicado do ERP**, nunca por escrita genérica em `/v1/notas-fiscais`. |

---

## 3. Matriz de Endpoints, Regra de `:id`, Códigos HTTP e Envelope de Erro

### 3.1 Tabela de Endpoints REST por Recurso

| Recurso | `GET /v1/<r>` (lista/delta) | `GET /v1/<r>/:id` | `POST /v1/<r>` | `PUT /v1/<r>/:id` (upsert/subst.) | `PATCH /v1/<r>/:id` (parcial) | `DELETE /v1/<r>/:id` (lógico) | `POST /v1/<r>/lotes` |
|---|:---:|:---:|:---:|:---:|:---:|:---:|:---:|
| `filiais` | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ |
| `vendedores` | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ |
| `catalogo` | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ |
| `formas-pagamento` | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ |
| `prazos-pagamento` | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ |
| `produtos` | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ (+ `unidades`) |
| `precos` | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ |
| `estoque` | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ |
| `clientes` | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ |
| `enderecos` | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ |
| `pedidos` | ✔ | ✔ (+ `/retorno`) | ✔ | — (`405`) | ✔ (restrito) | — (`405`; usar `/cancelar`) | — (`405`) |
| `pre-cadastros` | ✔ | ✔ | ✔ | ✔ (`ext:` revisão) | ✔ (aprovar/recusar) | ✔ | — (`405`) |
| `titulos` | ✔ | ✔ | — (`405`) | — (`405`) | — (`405`; usar `/baixas`) | — (`405`) | — (`405`) |
| `notas-fiscais` | ✔ | ✔ (+ `/xml`, `/danfe`, `/eventos` leitura) | — (`405`) | — (`405`) | — (`405`) | — (`405`) | — (`405`) |

**Rotas transversais sob `/v1/`:**
- `GET /v1/lotes/:id?limite_erros=1000` — consulta resultado e erros por linha do lote (até 5.500 erros).
- `POST /v1/lotes/:id/confirmar-inativacao` — confirma inativação de carga completa acima da trava de 30% (`RN-INF-22`).
- `GET /v1/cursores/:entidade` — devolve o último cursor de entrada gravado para aquele conector e recurso.
- `POST /v1/sinal` — registra sinal de vida opcional de integradores/conectores (compatível com `CorpoSinal` / `RespostaSinal`).
- `GET /v1/openapi.json` — especificação OpenAPI 3.1 gerada deterministicamente a partir dos schemas Zod do SDK.

### 3.2 Regra Explícita de Desambiguação do `:id` (`RN-INF-24`)

Em todas as rotas com parâmetro `:id`:
1. **Sem prefixo** (ex.: `GET /v1/clientes/0193c9a4-7b2e-7000-8000-1a2b3c4d5e6f`): deve casar estritamente com `PADRAO_UUID`; pesquisa **apenas** na coluna `id`. Qualquer valor que não seja UUID nem comece com `ext:` retorna `400 VALIDACAO`.
2. **Com prefixo `ext:`** (ex.: `GET /v1/clientes/ext:CLI-00142` ou `PUT /v1/produtos/ext:SKU%2F1020`): o trecho após `ext:` é decodificado via URL (`1..200` caracteres, `ExternalId`) e pesquisado **apenas** no índice único `(tenant_id, external_id)`.
3. **Sem fallback silencioso:** um UUID passado sem `ext:` **nunca** faz busca secundária em `external_id`, eliminando ambiguidade para o Macuxi FDV (que usa UUIDs como `external_id` de pedidos e pré-cadastros).
4. **Upsert em `PUT /v1/<recurso>/ext:<external_id>`:** se não existir no tenant, cria (`201 Created`); se existir ativo, atualiza (`200 OK`); se existir com `deleted_at IS NOT NULL` e o corpo traz `ativo: true`, reativa (`200 OK`, `RN-CAD-08`).

### 3.3 Códigos HTTP Padronizados

| Código | Nome | Quando a API devolve |
|---|---|---|
| `200` | OK | Leitura (`GET`), atualização (`PUT` existente / `PATCH`), `DELETE` lógico (retornando `{ id, external_id, deleted_at }`) ou confirmação aceita. |
| `201` | Created | Criação de recurso (`POST` ou `PUT /ext:...` que criou novo registro). Inclui cabeçalho `Location: /v1/<recurso>/<id>`. |
| `202` | Accepted | Lote assíncrono enfileirado (`POST /v1/<recurso>/lotes`). |
| `204` | No Content | Aceito alternativamente em `DELETE` quando o cliente enviar `Prefer: return=minimal`. |
| `400` | Bad Request | JSON malformado, parâmetro `:id` fora do formato UUID/`ext:`, cabeçalho obrigatório ausente/inválido, erro de schema Zod (`codigo: "VALIDACAO"`). |
| `401` | Unauthorized | Chave ausente, inválida, revogada, expirada, `X-Macuxi-Conector-Id` inválido ou uso de JWT de sessão em rota de máquina (`codigo: "NAO_AUTENTICADO"`). |
| `403` | Forbidden | Ordem estrita da `RN-INF-16`: empresa suspensa/encerrada (`EMPRESA_INATIVA`), módulo não licenciado (`MODULO_INATIVO`) ou chave sem o escopo exigido (`ESCOPO_INSUFICIENTE`). |
| `404` | Not Found | Recurso inexistente ou pertencente a outro tenant (`NAO_ENCONTRADO`). |
| `405` | Method Not Allowed | Método não suportado no recurso (ex.: `POST`/`PUT`/`PATCH`/`DELETE` em `/v1/notas-fiscais/*`), com cabeçalho `Allow`. |
| `409` | Conflict | Conflito de `Idempotency-Key` (`idempotencia_outro_pedido`, `idempotencia_em_andamento`), duplicidade de chave natural (`CNPJ`/`SKU`/`external_id`), ou edição bloqueada por conflito de estado (`CONFLITO`). |
| `412` | Precondition Failed | Falha de pré-condição explícita (ex.: confirmação de carga completa com token inválido/expirado ou `If-Match` divergente — `PRECONDICAO_FALHOU`). |
| `413` | Payload Too Large | Corpo do lote acima do limite de bytes (`ARQUIVO_GRANDE` / `LOTE_MUITO_GRANDE`) ou acima de 5.000 registros. |
| `422` | Unprocessable Entity | Violação de regra de negócio (`codigo` = código oficial da RN, ex.: `RN-CAD-04`, `RN-PED-02`, `RN-FAT-02`, `RN-INF-22`). |
| `429` | Too Many Requests | Limite de taxa ou tentativas de autenticação excedido (`MUITAS_TENTATIVAS`), sempre com cabeçalho `Retry-After` e `detalhes.retry_after_s`. |
| `500` | Internal Server Error | Erro inesperado não tratado (`ERRO_INTERNO`), sem stack trace, sem SQL e sem dados pessoais. |
| `503` | Service Unavailable | Pepper/chave mestra ausente no ambiente, timeout de transação ou dependência externa (SEFAZ) indisponível (`INDISPONIVEL` / `TEMPO_ESGOTADO`). |

### 3.4 Envelope de Erro Padrão

Compatível com `ErroApi` (`packages/platform-sdk/src/erros.ts`) e alinhado à clareza da RFC 9457 (*Problem Details*):

```json
{
  "codigo": "RN-CAD-04",
  "mensagem": "CEST é obrigatório para o NCM informado.",
  "campos": {
    "cest": "Informe um CEST vigente compatível com o NCM."
  },
  "detalhes": {
    "regra": "RN-CAD-04"
  },
  "request_id": "req_0193c9a47b2e70008000"
}
```

- `codigo`: `UPPER_SNAKE` para erros técnicos (`VALIDACAO`, `NAO_AUTENTICADO`, `ESCOPO_INSUFICIENTE`, `MODULO_INATIVO`, `EMPRESA_INATIVA`, `METODO_NAO_PERMITIDO`, `PRECONDICAO_FALHOU`, `CONFLITO`, `MUITAS_TENTATIVAS`, etc.) ou código oficial de RN (`RN-CAD-04`, `RN-FAT-02`, `RN-INF-22`).
- `mensagem`: texto curto em português do Brasil, **nunca** contendo valor digitado, segredo, chave ou dado pessoal (`RN-CORE-07`, `RN-INF-21`).
- `campos` (opcional): mapa `campo → motivo` para erros de validação.
- `detalhes` (opcional): metadados estruturados seguros (apenas códigos, contagens e IDs — nunca PII).
- `request_id` (opcional): correlacionador presente também no cabeçalho HTTP `X-Request-Id`.
- Nos erros **por linha dentro de `erros[]` de lotes**, mantém-se `lower_snake` (`CODIGOS_ERRO_LINHA_HUB`) para compatibilidade 1:1 com o Conector e o Simulador.

---

## 4. Paginação por Cursor Opaco e Sincronização Delta

Toda rota `GET /v1/<recurso>` utiliza **paginação determinística por cursor opaco** (nunca `OFFSET`, que degrada e perde/duplica linhas sob escrita concorrente).

### Parâmetros de Consulta (`Query`)

| Parâmetro | Tipo | Padrão | Limite | Descrição |
|---|---|---|---|---|
| `cursor` | `string` (base64url opaco) | ausente | — | Posição devolvida em `proximo_cursor` da página anterior. Codifica `{ "u": "<updated_at_iso_ms>", "i": "<uuid>" }`. |
| `alterado_desde` | `string` (ISO-8601 UTC com `Z`) | ausente | — | Retorna registros com `updated_at >= alterado_desde` (quando combinado com `cursor`, o `cursor` prevalece na chave composta `(updated_at, id) > (u, i)`). |
| `incluir_inativos` | `boolean` (`true\|false`) | `false` | — | Quando `true`, inclui registros inativados (`deleted_at IS NOT NULL`) com `ativo: false` e `deleted_at` preenchido. **Obrigatório `true` em sincronização delta** para propagação de exclusões lógicas (`RN-INF-18`). |
| `limite` | `integer` | `100` | `1` a `500` | Quantidade máxima de itens por página. Valores fora da faixa retornam `400 VALIDACAO`. |

- **Ordenação garantida:** `ORDER BY updated_at ASC, id ASC` (com índice dedicado `(tenant_id, updated_at, id)` em cada tabela dos 14 recursos).
- **Filtros adicionais por recurso:** ex.: `filial_id` (em `precos`, `estoque`, `pedidos`, `notas-fiscais`), `cliente_id` (em `enderecos`, `pedidos`, `titulos`), `status` (em `pedidos`, `pre-cadastros`, `titulos`, `notas-fiscais`), `ambiente` (em `notas-fiscais`: padrão `producao_e_simuladas_reais`, aceitando `homologacao` explicitamente).

### Formato de Resposta Paginada

```json
{
  "itens": [
    {
      "id": "0193c9a4-7b2e-7000-8000-1a2b3c4d5e6f",
      "external_id": "CLI-00142",
      "ativo": true,
      "razao_social": "AUTOPEÇAS NORTE LTDA",
      "updated_at": "2026-12-04T09:55:12.340Z",
      "deleted_at": null
    }
  ],
  "proximo_cursor": "eyJ1IjoiMjAyNi0xMi0wNFQwOTo1NToxMi4zNDBaIiwiaSI6IjAxOTNjOWE0LTdiMmUtNzAwMC04MDAwLTFhMmIzYzRkNWU2ZiJ9",
  "tem_mais": true,
  "servidor_em": "2026-12-04T09:57:05.412Z"
}
```

- **Protocolo de watermark no consumidor:** ao iniciar um ciclo delta sem cursor, o consumidor guarda `servidor_em` da primeira página; percorre `proximo_cursor` até `tem_mais === false`; no ciclo seguinte, usa `alterado_desde` igual ao `servidor_em` guardado (ou o último `updated_at` aplicado com sobreposição de segurança de 2 segundos, deduplicando por `id`/`updated_at`).

---

## 5. Operações em Lote (Batch REST) e Compatibilidade 1:1 com `/v1/entrada`

### 5.1 Endpoints de Lote (`RN-INF-22`)

1. **`POST /v1/<recurso>/lotes`** (escopo `<recurso>:lote`, `Idempotency-Key` obrigatória; disponível apenas para os 10 recursos de cadastros):
   - Corpo baseado em `CorpoLote` (`packages/platform-sdk/src/hub-v1.ts`), com `entidade` inferida pela URL `/v1/<recurso>/lotes` (aceita opcionalmente no corpo se coerente):
     ```json
     {
       "versao_contrato": "v1",
       "modo": "delta",
       "enviado_em": "2026-12-04T09:57:00.000Z",
       "cursor": { "alterado_em": "2026-12-04T09:56:59.000Z", "external_id": "PROD-999" },
       "registros": [],
       "linhas_invalidas": [],
       "linhas_invalidas_omitidas": 0
     }
     ```
   - Limite: **até 5.000 registros** (`LIMITE_REGISTROS_LOTE = 5000`) e teto de payload `LIMITE_BYTES_LOTE_ENTRADA`.
   - Resposta `202 Accepted`: `{ lote_id, status: "recebido", recurso, modo, recebidos, repetido?, consulta: "/v1/lotes/<lote_id>" }`.
   - Processamento assíncrono no `apps/worker`: **um lote por `(tenant_id, conector_id, recurso)` por vez**, na ordem FIFO, reutilizando integralmente `gravarLinhas` do `modulo-cadastros`.
2. **`GET /v1/lotes/:id?limite_erros=1000`** (máx. `5500`):
   - Devolve `RespostaLoteRest` com `status` (`recebido | processando | concluido | concluido_com_erros | falhou | aguardando_confirmacao`), `contagens`, `erros[]` (sem valores/PII), `avisos[]`, `cursor`, `inativacao` e `inativadas`.
   - Lote de outro conector ou outro tenant retorna `404 NAO_ENCONTRADO`.
3. **`GET /v1/cursores/:entidade`:**
   - Devolve `CursorEntidade` (`{ entidade, cursor, atualizado_em }`) para o conector autenticado.
4. **Trava de Carga Completa (30% — `RN-INF-22`):**
   - No `modo: "completo"`, o corpo exige `"sessao": { "id": "<uuid>", "parte": 1, "ultimo": false }`.
   - Ao processar a parte com `ultimo: true`, o worker calcula `candidatos` (registros ativos do tenant não vistos na sessão e não chegados inválidos).
   - Se `candidatos / total_ativos > limite_inativacao_pct` (padrão `0.30`):
     - O lote fecha em `status: "aguardando_confirmacao"` com `inativacao: { situacao: "aguardando_confirmacao", motivo: "acima_do_limite_30pct", candidatos, percentual, expira_em, confirmacao_requerida: true }`.
     - O sistema emite token de confirmação de uso único (guardado apenas como SHA-256 no banco, válido por 7 dias) e exibe pendência no `/config`.
     - Confirmação aceita pelo portal `/config` (permissão `integracao:editar`, com auditoria) ou via `POST /v1/lotes/:id/confirmar-inativacao` com `X-Macuxi-Confirmar-Inativacao: <token>` (e escopo `<recurso>:lote`).
     - Token expirado, já usado ou lote fora de `aguardando_confirmacao` retorna `412 PRECONDICAO_FALHOU`.

### 5.2 Mapa de Compatibilidade 1:1 com `/v1/entrada` (`RN-INF-25`)

| Rota legada (`/v1/entrada`) | Rota canônica (`/v1/...`) | Comportamento durante `expand` e `migrate` |
|---|---|---|
| `POST /v1/entrada/lotes` (com `entidade` no corpo) | `POST /v1/<recurso>/lotes` | Delega ao mesmo serviço de lotes; mapeia `entidade` (`filial` → `filiais`, `catalogo_no` → `catalogo`, `forma_pagamento` → `formas-pagamento`, `prazo_pagamento` → `prazos-pagamento`, `produto_unidade` → `produtos`, `cliente_endereco` → `enderecos`) e exige escopo `<recurso>:lote`. |
| `GET /v1/entrada/lotes/:id` | `GET /v1/lotes/:id` | Mesmo serviço e mesmo `LoteResultado`. |
| `GET /v1/entrada/cursores/:entidade` | `GET /v1/cursores/:entidade` | Aceita tanto o nome legado (`cliente_endereco`) quanto o nome REST (`enderecos`). |
| `POST /v1/entrada/sinal` | `POST /v1/sinal` | Mesmo registro de sinal com IP truncado. |

---

## 6. Escopos Granulares por Chave e Presets de UI

### 6.1 Formato Canônico

`<recurso>:<acao>`, onde:
- `<recurso>` ∈ `{ filiais, vendedores, catalogo, formas-pagamento, prazos-pagamento, produtos, precos, estoque, clientes, enderecos, pedidos, pre-cadastros, titulos, notas-fiscais }`
- `<acao>` ∈ `{ ler, escrever, lote, webhook }`

### 6.2 Tabela de Escopos Válidos × Módulo Licenciado (`RN-INF-16`, `RN-INF-19`)

| Recurso | Módulo licenciado obrigatório | `ler` | `escrever` | `lote` | `webhook` | Observação |
|---|---|:---:|:---:|:---:|:---:|---|
| `filiais` | `cadastros` | ✔ | ✔ | ✔ | ✔ | — |
| `vendedores` | `cadastros` | ✔ | ✔ | ✔ | ✔ | — |
| `catalogo` | `cadastros` | ✔ | ✔ | ✔ | ✔ | — |
| `formas-pagamento` | `cadastros` | ✔ | ✔ | ✔ | ✔ | — |
| `prazos-pagamento` | `cadastros` | ✔ | ✔ | ✔ | ✔ | — |
| `produtos` | `cadastros` | ✔ | ✔ | ✔ | ✔ | Cobre também sub-recurso `unidades` |
| `precos` | `cadastros` | ✔ | ✔ | ✔ | ✔ | — |
| `estoque` | `cadastros` | ✔ | ✔ | ✔ | ✔ | — |
| `clientes` | `cadastros` | ✔ | ✔ | ✔ | ✔ | Cobre também `contatos` |
| `enderecos` | `cadastros` | ✔ | ✔ | ✔ | ✔ | — |
| `pedidos` | `pedido` | ✔ | ✔ | — | ✔ | Escrita = criar pedido externo e cancelar permitido |
| `pre-cadastros` | `cadastros` | ✔ | ✔ | — | ✔ | Escrita = enviar/revisar/decidir pré-cadastro |
| `titulos` | `faturamento` | ✔ | ✔ (baixas) | — | ✔ | Escrita restrita a baixas/modo ponte |
| `notas-fiscais` | `faturamento` | ✔ | — | — | ✔ | Imutável (Regra 7 · `RN-INF-19`): somente leitura e webhook; eventos fiscais (cancelamento/CC-e) ficam no fluxo fiscal dedicado do ERP |

### 6.3 Presets de UI em `Plataforma › Integração` (Atalhos — Sem "Sentido")

Os presets servem apenas como atalhos de marcação inicial de checkboxes na matriz; o banco persiste somente a lista explícita `escopos text[]`:
1. **Macuxi FDV:** `ler` + `webhook` nos 10 cadastros + `titulos:ler,webhook` + `notas-fiscais:ler,webhook` + `pedidos:ler,escrever,webhook` + `pre-cadastros:ler,escrever,webhook`.
2. **ERP legado / Simulador:** `ler,escrever,lote` nos 10 cadastros + `pedidos:ler,escrever,webhook` + `pre-cadastros:ler,escrever` + `notas-fiscais:ler,webhook` + `titulos:ler`.
3. **BI somente leitura:** `ler` em todos os recursos cujos módulos estejam licenciados para a empresa.
4. **Personalizado:** matriz limpa para seleção manual.

---

## 7. Webhooks, Outbox Transacional e Segurança (`RN-INF-23`)

### 7.1 Catálogo de Eventos Canônicos de Webhook

> **Normalização `@1` → `@v1`:** internamente, `PADRAO_EVENTO` (`packages/platform-sdk/src/modulo.ts`) usa `@<N>` (ex.: `cadastros.cliente.alterado@1`). No contrato externo de Webhooks (Regra 3), o despachante normaliza deterministicamente `@<N>` para `@v<N>` (`cadastros.cliente.alterado@v1`), sem alterar os manifestos internos.

| Evento Público do Webhook | Evento Interno (`plataforma.evento`) | Escopo exigido | Payload resumido (sem PII no log) |
|---|---|---|---|
| `cadastros.filial.alterada@v1` | `cadastros.filial.alterada@1` | `filiais:webhook` | `{ id, external_id, ativo, updated_at }` |
| `cadastros.vendedor.alterado@v1` | `cadastros.vendedor.alterado@1` | `vendedores:webhook` | `{ id, external_id, ativo, updated_at }` |
| `cadastros.catalogo_no.alterado@v1` | `cadastros.catalogo_no.alterado@1` | `catalogo:webhook` | `{ id, external_id, ativo, updated_at }` |
| `cadastros.condicao_pagamento.alterada@v1` | `cadastros.condicao_pagamento.alterada@1` | `formas-pagamento:webhook` ou `prazos-pagamento:webhook` | `{ id, external_id, tipo, ativo, updated_at }` |
| `cadastros.produto.alterado@v1` | `cadastros.produto.alterado@1` | `produtos:webhook` | `{ id, external_id, sku, ativo, updated_at }` |
| `cadastros.preco.alterado@v1` | `cadastros.preco.alterado@1` | `precos:webhook` | `{ id, external_id, produto_id, tabela_id, filial_id, updated_at }` |
| `cadastros.estoque.alterado@v1` | `cadastros.estoque.alterado@1` | `estoque:webhook` | `{ id, external_id, produto_id, filial_id, saldo, updated_at }` |
| `cadastros.cliente.alterado@v1` | `cadastros.cliente.alterado@1` | `clientes:webhook` | `{ id, external_id, ativo, updated_at }` (*thin event*) |
| `cadastros.cliente_endereco.alterado@v1` | `cadastros.cliente_endereco.alterado@1` | `enderecos:webhook` | `{ id, external_id, cliente_id, ativo, updated_at }` (*thin event*) |
| `cadastros.pre_cadastro.decidido@v1` | `cadastros.pre_cadastro.decidido@1` | `pre-cadastros:webhook` | `{ id, external_id, status, cliente_id?, motivo_codigo? }` (*thin event*) |
| `pedido.pedido.recebido@v1` | `pedido.pedido.recebido@1` | `pedidos:webhook` | `{ id, external_id, numero_erp, status, updated_at }` |
| `pedido.pedido.aprovado@v1` | `pedido.pedido.aprovado@1` | `pedidos:webhook` | `{ id, external_id, numero_erp, status, updated_at }` |
| `pedido.pedido.recusado@v1` | `pedido.pedido.recusado@1` | `pedidos:webhook` | `{ id, external_id, numero_erp, status, motivo_codigo, updated_at }` |
| `pedido.pedido.cancelado@v1` | `pedido.pedido.cancelado@1` | `pedidos:webhook` | `{ id, external_id, numero_erp, status, updated_at }` |
| `pedido.pedido.faturado@v1` | `pedido.pedido.faturado@1` | `pedidos:webhook` | `{ id, external_id, numero_erp, status, nota_id, nota_chave?, updated_at }` |
| `faturamento.titulo.gerado@v1` | `faturamento.titulo.gerado@1` | `titulos:webhook` | `{ id, external_id, cliente_id, valor_cents, vencimento, status }` |
| `faturamento.titulo.baixado@v1` | `faturamento.titulo.baixado@1` | `titulos:webhook` | `{ id, external_id, status, saldo_cents, updated_at }` |
| `faturamento.nota.autorizada@v1` | `faturamento.nota.autorizada@1` | `notas-fiscais:webhook` | `{ id, pedido_id, numero, serie, chave, ambiente, conta_como_real, emitida_em }` |
| `faturamento.nota.cancelada@v1` | `faturamento.nota.cancelada@1` | `notas-fiscais:webhook` | `{ id, pedido_id, numero, serie, chave, cancelada_em }` |
| `plataforma.webhook.teste@v1` | *(sintético, síncrono)* | *(qualquer assinatura)* | `{ teste: true, conector_id, enviado_em }` |

**Design *thin event* (LGPD):** eventos de entidades com dados pessoais (`cliente`, `cliente_endereco`, `pre_cadastro`) carregam apenas identificadores e metadados mínimos (`id`, `external_id`, `status`, `updated_at`), nunca CPF/CNPJ, endereço ou telefone no payload do webhook. O consumidor usa o evento como gatilho para consultar `GET /v1/<recurso>/:id` ou executar delta autenticado.

### 7.2 Formato HTTP, Assinatura HMAC-SHA256 e Janela Dupla de Rotação

Cabeçalhos enviados em todo `POST <url_assinatura>`:

```http
POST /webhooks/macuxierp HTTP/1.1
Content-Type: application/json; charset=utf-8
User-Agent: macuxierp-webhook/1.0
X-Macuxi-Webhook-Id: 0193c9a4-9000-7000-8000-abcdef123456
X-Macuxi-Webhook-Event: pedido.pedido.faturado@v1
X-Macuxi-Webhook-Timestamp: 1796378225
X-Macuxi-Webhook-Signature: t=1796378225,v1=8c4f1d2e...64hex
```

Corpo JSON:

```json
{
  "id": "0193c9a4-9000-7000-8000-abcdef123456",
  "evento": "pedido.pedido.faturado@v1",
  "tenant_codigo": "NORTE-AP",
  "ocorrido_em": "2026-12-04T09:57:05.120Z",
  "dados": {
    "id": "0193c9a4-7b2e-7000-8000-1a2b3c4d5e6f",
    "external_id": "550e8400-e29b-41d4-a716-446655440000",
    "numero_erp": "PED-00412",
    "status": "faturado"
  }
}
```

- **Cálculo da assinatura:** `v1 = HMAC_SHA256(segredo_utf8, "${timestamp}.${raw_body_utf8}").hex()`.
- **Rotação sem parada (janela dupla de 24 h):** ao rotacionar o segredo, o banco mantém `segredo_cifrado` (novo) e `segredo_anterior_cifrado` (antigo) até `rotacao_ate = now() + 24h`. Durante a janela, o cabeçalho sai como `t=<ts>,v1=<hmac_novo>,v1=<hmac_anterior>`. O receptor valida se pelo menos uma assinatura `v1` confere via `timingSafeEqual` e se `|agora_s - ts| <= 300` (anti-replay de ±5 minutos).
- **Armazenamento do segredo:** `cifrarCampo` (AES-256-GCM, AAD = `aadDoTenant`) com a finalidade fechada `FINALIDADE_SEGREDO_WEBHOOK = 'webhook.segredo@v1'` derivada por HKDF-SHA256 de `MACUXIERP_CHAVE_INTEGRACAO` (sem novo secret no `.env`).

### 7.3 Resiliência, Backoff, Proteção Anti-SSRF, Teste e DLQ

- **Outbox transacional:** o módulo dono grava em `plataforma.evento` na mesma transação da escrita; o worker `plataforma.webhook-despachante` enfileira em `plataforma.api_webhook_entrega` para cada assinatura ativa cujo array `eventos` inclua o evento e cuja credencial ativa tenha `<recurso>:webhook`.
- **Backoff exponencial + jitter (±20%):** 10 tentativas em ~24 h (`10s → 30s → 2m → 5m → 15m → 30m → 1h → 2h → 6h → 12h`), respeitando `Retry-After` (limitado a 1 h) em `429`/`503`.
- **Proteção anti-SSRF:** em produção exige `https://`, resolve DNS antes da conexão e bloqueia IPs privados/loopback/link-local/multicast (`10/8`, `127/8`, `169.254/16`, `172.16/12`, `192.168/16`, `::1`, `fc00::/7`, `fe80::/10`), desabilita redirecionamentos (`redirect: 'manual'`), com timeouts rígidos (conexão 5 s, resposta 10 s).
- **DLQ e circuit breaker:** após 10 falhas (ou `4xx` permanente diferente de `408`/`429`), a entrega vai para `estado = 'dlq'`. Acumulando 50 entregas consecutivas em DLQ, a assinatura pausa (`pausado_em = now()`) com alerta em `Plataforma › Integração` e reprocessamento manual via `reprocessar-dlq`.
- **Teste de conexão:** `POST /v1/plataforma/empresas/:id/integracoes/:conector_id/webhooks/:webhook_id/testar` envia `plataforma.webhook.teste@v1` de forma síncrona (timeout 5 s), registra auditoria e devolve `{ ok, status_http, latencia_ms, erro_codigo }` (sem ecoar corpo de resposta externa).

---

## 8. Documentação Viva OpenAPI 3.1

- **Fonte única da verdade:** contratos Zod puros em `@macuxierp/platform-sdk` (`packages/platform-sdk/src/api-v1.ts` e extensões por recurso).
- **Gerador determinístico (OpenAPI 3.1.0):** script `scripts/gerar-openapi.mjs` com ordenação estável de chaves, paths e componentes, compatível com `zod@^3.25.76` (adaptável a `z.toJSONSchema()` na futura migração para Zod v4 sem alterar o artefato).
- **Artefato versionado e servido:** `packages/platform-sdk/openapi/v1.openapi.json`, servido em `GET /v1/openapi.json` direto da memória no boot da `apps/api` (`Cache-Control: public, max-age=300`, `ETag` por SHA-256, contendo apenas especificação e exemplos fictícios).
- **Trava no CI:** `pnpm openapi:verificar` regenera a spec em memória e falha o PR em caso de divergência (*drift*).

---

## 9. Impacto no Banco de Dados (Fase `expand`, Regra 5 + RLS)

Todas as tabelas novas seguem a Regra 5 (`id`, `tenant_id`, `created_at`, `updated_at`, `deleted_at`, `external_id`) e chamam `SELECT controle.preparar_tabela(...)` (RLS obrigatório por `app.tenant_id`). As migrações partem de `0122+` (dono: `banco-dados`).

### 9.1 Tabelas Novas no Schema `plataforma` (Regra 1 — Fronteiras)

Guardar credenciais e webhooks em `plataforma.*` evita que `pedido` ou `faturamento` dependam do schema `cadastros`:
1. **`plataforma.api_credencial`:** `conector_id`, `nome` (`1..80`), `chave_hmac bytea` (32 bytes, imutável), `chave_prefixo`, `chave_cifrada bytea NULL` (zerada por gatilho ao substituir/revogar/inativar), `chave_mestra_versao`, `escopos text[]`, `substituida_em`, `revogada_em`, `ultimo_uso_em` + Regra 5. Inclui backfill idempotente a partir de `cadastros.entrada_credencial` com os escopos equivalentes à entrada F2 (`ler`, `escrever`, `lote` nos 10 cadastros).
2. **`plataforma.api_webhook`:** `credencial_id`, `url`, `eventos text[]`, `segredo_cifrado bytea`, `segredo_anterior_cifrado bytea NULL`, `rotacao_ate`, `chave_mestra_versao`, `ativo`, `falhas_consecutivas`, `pausado_em` + Regra 5.
3. **`plataforma.api_webhook_entrega`:** `webhook_id`, `evento_id`, `evento_nome`, `payload jsonb NULL` (zerado após entrega concluída ou 7 dias — LGPD), `estado IN ('pendente','entregando','entregue','dlq')`, `tentativas`, `proxima_tentativa_em`, `ultimo_http`, `ultimo_erro_codigo`, `entregue_em` + Regra 5. Índice de fila `(estado, proxima_tentativa_em, id) WHERE estado = 'pendente'` e deduplicação `UNIQUE (tenant_id, webhook_id, evento_id)`.
4. **Evolução aditiva de lotes (`cadastros.entrada_lote`):** colunas opcionais `sessao_id`, `sessao_parte`, `sessao_ultimo`, `confirmacao_token_hash`, `confirmacao_expira_em`, `inativacao_resumo`, ampliando `modo` para `('delta', 'completo')` e `estado` para incluir `'aguardando_confirmacao'`.
5. **Índices delta obrigatórios:** `CREATE INDEX CONCURRENTLY IF NOT EXISTS <tabela>_delta_idx ON <schema>.<tabela> (tenant_id, updated_at, id)` em todas as tabelas dos 14 recursos.

### 9.2 Funções `SECURITY DEFINER` e Privilégios (ADR 0012)

- `plataforma.api_autenticar(p_conector_id text)` (`GRANT EXECUTE` exclusivo a `macuxierp_app`): devolve apenas `(tenant_id, credencial_id, chave_hmac, escopos)` da credencial ativa (nunca `chave_cifrada`).
- Funções do portal `/config` (`GRANT EXECUTE` exclusivo a `macuxierp_config`, registradas em `plataforma.permissao_da_funcao()` sob `integracao`): listagem, criação, atualização de escopos, renomeação, cópia auditada, gestão/rotação/reprocessamento de webhooks e confirmação de inativação.
- `plataforma.worker_webhook_segredos` (`GRANT EXECUTE` exclusivo a `macuxierp_worker`): acesso restrito aos segredos cifrados de webhook para assinatura no worker. Nenhum papel de aplicação tem `SELECT` direto sobre `chave_cifrada` nem `segredo_cifrado`.

---

## 10. Guia de Migração para Consumidores e Rollout em 6 Fases

### 10.1 Macuxi FDV (`aloirr/macuxifdv`)
- Passa de receptor passivo de *push* para **cliente ativo da API REST** + **receptor de Webhooks**.
- Consome os cadastros na ordem `filiais → vendedores → catalogo → formas-pagamento → prazos-pagamento → produtos → precos → estoque → clientes → enderecos → titulos → notas-fiscais` com `alterado_desde`, `incluir_inativos=true`, `limite=500` e `proximo_cursor`.
- Recebe webhooks em endpoint HTTPS único validando `X-Macuxi-Webhook-Signature` (suportando múltiplos `v1=`), anti-replay ±5 min e deduplicação por `X-Macuxi-Webhook-Id`.
- Envia pedidos (`POST /v1/pedidos`) e pré-cadastros (`POST /v1/pre-cadastros`) imediatamente com `Idempotency-Key` e `external_id` iguais ao UUID do FDV, consultando retorno em `GET /v1/pedidos/ext:<uuid>/retorno` como fallback aos webhooks.

### 10.2 Macuxi Simulador (`aloirr/macuxifdv-simulador`)
- **Zero quebra imediata:** `/v1/entrada/*` permanece operacional nas Fases 1 a 5.
- **Migração recomendada (Fase 4/5):** trocar prefixo `/v1/entrada` para `/v1`, mapear as 11 entidades para os 10 recursos REST de cadastros (`POST /v1/{recurso}/lotes`) mantendo os mesmos cabeçalhos, e opcionalmente adotar CRUD unitário (`PUT`/`DELETE /v1/{recurso}/ext:{external_id}`) e consulta de pedidos/notas.

### 10.3 Fases de Entrega (`expand → migrate → contract`)

1. **Fase 1 (`expand`):** documentação oficial (docs 02/03 e ADR 0027), contratos/utilitários `api-v1` no `@macuxierp/platform-sdk`, migrações `0122+`, middleware de autenticação/escopos/licença/RLS na `apps/api` e OpenAPI 3.1 (`/v1/openapi.json` + trava CI).
2. **Fase 2 (`expand`):** endpoints REST dos 10 recursos de Cadastros + lotes unificados + carga completa com trava de 30% (`RN-INF-22`) + delegação transparente de `/v1/entrada/*`.
3. **Fase 3 (`expand`):** endpoints REST dos 4 recursos Operacionais (`pedidos`, `pre-cadastros`, `titulos`, `notas-fiscais` somente leitura/webhook).
4. **Fase 4 (`expand`):** despachante de webhooks no `apps/worker` (HMAC-SHA256, janela dupla 24 h, anti-SSRF, backoff, DLQ, teste de conexão) + nova tela `Plataforma › Integração` (após simulação em 1366 e 1920 px aprovada pelo Alexandre).
5. **Fase 5 (`migrate`):** atualização do Simulador e do Macuxi FDV e virada controlada empresa a empresa (após paridade 100% em 3 ciclos delta + ciclo completo de pedido/faturamento/webhook validado).
6. **Fase 6 (`contract`):** remoção definitiva de `/v1/entrada`, `/entrada/v1` e da "Conexão legada (Hub FDV)" somente após **30 dias corridos com zero empresas legadas ativas e zero chamadas em `/v1/entrada*`**, mediante autorização escrita explícita do Alexandre.

---

## 11. Alternativas Descartadas e Consequências

### Alternativas descartadas
- **Manter conectores de *push* dedicados por parceiro:** multiplica manutenção, credenciais assimétricas e impede a adoção do ERP por múltiplos consumidores (FDV, e-commerce, BI, conectores locais).
- **Fallback silencioso de UUID para `external_id` em `:id`:** causa colisão quando clientes como o Macuxi FDV utilizam UUIDs como `external_id`; o prefixo explícito `ext:` elimina toda ambiguidade (`RN-INF-24`).
- **Paginação por `OFFSET`/`LIMIT`:** degrada em tabelas grandes e perde ou duplica registros sob escrita concorrente durante sincronizações delta.
- **Permitir escrita/cancelamento genérico em `/v1/notas-fiscais`:** violaria a imutabilidade fiscal (Regra 7 / `RN-FAT-02`), a guarda obrigatória de XML por 5 anos (`RN-FAT-03`) e a numeração sequencial sem buraco.

### Consequências
- **Positivas:** contrato único, tipado em Zod e publicado em OpenAPI 3.1; fim do campo artificial "Sentido" na UI; webhooks seguros com proteção anti-replay e rotação sem parada; convivência sem parada em produção até a conclusão da migração.
- **Cuidados operacionais:** exigir índices `(tenant_id, updated_at, id)` em todas as 14 tabelas antes da abertura do delta em produção e monitorar DLQ/circuit breaker no worker de webhooks.
