# ADR 0034 — MCP Server Macuxi (Model Context Protocol) sobre a API REST v1 Oficial do ERP

- **Data:** 06/12/2026 (Manaus, UTC−4)
- **Status:** Proposto para aprovação do Alexandre (Estudo Técnico — Benchmark Mercos, Item 6)
- **Frente:** Benchmark Mercos — MCP Server Macuxi (IA Corporativa Segura sobre o ERP)
- **Relacionadas:** ADR 0027 (API REST Central `/v1/...` e escopos granulares), ADR 0025 (hierarquia de usuários), ADR 0003 (deploy único na VM), Regras 5, 6, 7, 8 e 9 (`CLAUDE.md`)

## Contexto

Com a consolidação da API REST Central `/v1/...` do Macuxi ERP (ADR 0027, 13 recursos, 47 escopos granulares, OpenAPI 3.1.0 determinístico e autenticação HMAC/Bearer por credencial de tenant), clientes B2B, gestores comerciais e times de suporte passam a demandar integração segura com assistentes de IA compatíveis com o **Model Context Protocol (MCP)** (Claude Desktop, Claude Code, ChatGPT/Codex, agentes internos de atendimento e copilotos comerciais).

Entretanto, expor dados de um ERP multiempresa com obrigações fiscais (NF-e 55) e LGPD a agentes de IA traz riscos sérios se feito por acesso direto ao banco ou com credenciais amplas:

1. **Vazamento multi-tenant:** qualquer consulta direta fora do contexto `app.tenant_id` / RLS violaria a regra 5.
2. **Ações destrutivas ou fiscais indevidas:** um agente de IA nunca pode emitir NF-e em produção, cancelar nota fiscal, alterar certificado A1 ou excluir dados fiscais autonomamente.
3. **Exposição de dados pessoais (LGPD, regra 8):** prompts e logs de telemetria de modelos externos não podem receber CPF, telefone, e-mail pessoal ou segredos sem controle explícito de escopo e mascaramento.
4. **Licenciamento e governança:** o acesso precisa respeitar perfil do usuário/credencial, licença ativa de módulo (`core`, `cadastros`, `pedido`, `faturamento`, `fiscal`) e trilha completa em `core.auditoria`.

Esta ADR define a arquitetura oficial do **MCP Server Macuxi** construído exclusivamente sobre as rotas oficiais da API REST v1 (`/v1/...`), sem acesso direto ao PostgreSQL.

## Decisão

### 1. Princípio arquitetural inegociável: zero acesso direto ao banco

O **MCP Server Macuxi** (`apps/mcp` ou endpoint Streamable HTTP `/mcp/v1` atrás do mesmo gateway da API) **nunca abre conexão direta com o PostgreSQL** e **nunca importa `modules/*/db`**:

- Toda `tool` e todo `resource` MCP traduz a chamada estritamente para requisições autenticadas à **API REST Central `/v1/...`** (ADR 0027), repassando o token/credencial do chamador.
- Consequentemente, todas as garantias da plataforma são herdadas automaticamente sem duplicação de regra:
  - **RLS (`ENABLE` + `FORCE`)** por `tenant_id` na sessão PostgreSQL da API;
  - **Validação de perfil e escopos granulares** (`clientes:ler`, `produtos:ler`, `pedidos:ler`, `estoque:ler`, `notas-fiscais:ler`, etc.);
  - **Checagem de licença do módulo** em toda rota (regra 6);
  - **Rate limit e cotas por credencial/tenant**;
  - **Auditoria em `core.auditoria`** registrando `origem = 'mcp'`, `credencial_id`, `tool`, `recurso` e resultado (sem corpo com dado pessoal).

### 2. Perfil padrão: somente leitura (`read-only`) na v1 do MCP

Na v1 do MCP Server Macuxi, todas as tools expostas por padrão são **somente leitura e idempotentes**:

| Tool MCP | Rota oficial `/v1/...` | Escopo exigido | Módulo licenciado |
|---|---|---|---|
| `macuxi_consultar_clientes` | `GET /v1/clientes` | `clientes:ler` | `cadastros` |
| `macuxi_consultar_produtos` | `GET /v1/produtos` | `produtos:ler` | `cadastros` |
| `macuxi_consultar_precos` | `GET /v1/precos` | `precos:ler` | `cadastros` |
| `macuxi_consultar_estoque` | `GET /v1/estoque` | `estoque:ler` | `cadastros` |
| `macuxi_consultar_prazos` | `GET /v1/prazos-pagamento` | `prazos-pagamento:ler` | `cadastros` |
| `macuxi_consultar_pedidos` | `GET /v1/pedidos` | `pedidos:ler` | `pedido` |
| `macuxi_simular_impostos_pedido` | `POST /v1/pedidos/simular-impostos` | `pedidos:ler` | `pedido` + `fiscal` |
| `macuxi_consultar_notas_fiscais` | `GET /v1/notas-fiscais` | `notas-fiscais:ler` | `faturamento` |
| `macuxi_consultar_titulos` | `GET /v1/titulos` | `titulos:ler` | `faturamento` |

**Recursos (`resources`) MCP somente leitura:**
- `macuxi://openapi/v1` — documento OpenAPI 3.1.0 determinístico (`GET /v1/openapi.json`).
- `macuxi://catalogo/escopos` — matriz de escopos efetivamente habilitados na credencial autenticada.

### 3. Operações explicitamente proibidas via MCP (barreira fiscal e de segurança)

Mesmo em versões futuras (v2 com escrita controlada em rascunho de pedido), as seguintes operações ficam **permanentemente proibidas** no MCP Server:

1. **Emissão, cancelamento, carta de correção ou inutilização de NF-e 55** (regra 7 — exige ação humana autenticada no BKO ou workflow autorizado).
2. **Troca de ambiente fiscal (`homologacao` → `producao`)** (regra 7 / RN-CORE-08 — exige aprovação explícita do Alexandre).
3. **Upload, leitura ou download de Certificado Digital A1 e senhas** (regra 9).
4. **Exportação completa de dados pessoais (LGPD) ou exclusão de tenant/usuários/perfis**.
5. **Escrita direta em estoque ou faturamento** sem aprovação humana prévia.

Quando a v2 adicionar criação de **rascunho/orçamento de pedido** (`macuxi_criar_rascunho_pedido`), toda escrita exigirá:
- Escopo explícito `pedidos:escrever` habilitado na credencial;
- Cabeçalho `Idempotency-Key` obrigatório;
- Pedido criado exclusivamente em estado inicial `em_analise` (nunca auto-aprovado quando originado via MCP), exigindo aprovação humana no BKO.

### 4. Proteção LGPD e minimização de dados para LLMs

Como o Macuxi ERP é **operador de dados** (regra 8), o MCP Server aplica **minimização por padrão** nas respostas devolvidas ao modelo:

- **Campos sensíveis mascarados por padrão:** em clientes PF, `documento` sai mascarado (`***.123.456-**`), e `telefone`/`email` pessoais ficam omitidos salvo flag explícita na credencial (`mcp_permitir_pii = true`, desabilitada por padrão, com termo de ciência registrado em auditoria).
- **Custo de produto protegido:** `custo_centavos` nunca é exposto via MCP (mesma trava do Hub FDV).
- **Zero segredo em resposta ou erro:** chaves de API, segredos de webhook, hashes de senha e tokens nunca entram no contexto MCP.
- **Paginação limitada:** teto rígido de `limite <= 50` registros por chamada MCP para evitar exfiltração em massa de carteira via prompt injection.

### 5. Transporte, autenticação e deploy

- **Transporte oficial:** MCP Streamable HTTP (especificação MCP 2025-03+) em `https://erp.macuxifdv.com.br/mcp/v1` com autenticação `Authorization: Bearer <chave_api_v1>` + `X-Macuxi-Conector-Id`.
- **Modo local opcional (CLI stdio):** pacote leve `@macuxierp/mcp-cli` que lê `MACUXI_API_URL`, `MACUXI_API_KEY` e `MACUXI_CONECTOR_ID` de variáveis de ambiente (nunca de arquivo versionado) e faz proxy autenticado para `/v1/...`.
- **Geração orientada ao OpenAPI:** os schemas de entrada das tools MCP derivam diretamente dos contratos Zod canônicos de `@macuxierp/platform-sdk/api-v1` (fonte única de verdade, zero divergência de contrato).

## Consequências

- **Positivas:**
  - Posiciona o Macuxi ERP à frente do mercado B2B/distribuição com suporte nativo e seguro a copilotos de IA via MCP.
  - Zero superfície nova de acesso ao banco: RLS, perfis, escopos, licenças e auditoria da API REST v1 já protegem todas as chamadas.
  - Baixíssimo custo de manutenção porque os schemas derivam diretamente de `@macuxierp/platform-sdk`.
- **Riscos e mitigações:**
  - *Prompt injection indireto* (ex.: texto malicioso na `observacao` de um pedido ou cliente): mitigado porque a v1 é 100% read-only e toda resposta MCP encapsula textos livres com demarcação estruturada JSON + teto de 50 registros por chamada.
  - *Consumo excessivo por loops de agente:* mitigado pelo rate limit dedicado por credencial na API REST v1 e header `Retry-After`.

## Fases sugeridas de implementação (após aprovação)

1. **Fase A (v1 Read-Only):** endpoint `/mcp/v1` (Streamable HTTP) com as 9 tools de consulta/simulação derivadas de `api-v1.ts`, mascaramento LGPD padrão e auditoria `origem = 'mcp'`.
2. **Fase B (Portal + Governança):** toggle explícito na tela de Credenciais de API do BKO ("Permitir uso via MCP", escopos read-only, visualização de chamadas na auditoria).
3. **Fase C (v2 Escrita assistida):** `macuxi_criar_rascunho_pedido` sempre entrando em `em_analise` com `Idempotency-Key` e aprovação humana obrigatória.
