# ADR 0035 — Embutir `arvore_catalogo` em `produtos` e remover o recurso REST separado `catalogo`

- **Data:** 06/12/2026 (Manaus, UTC−4)
- **Status:** Aprovado — em implantação (estratégia Expand → Migrate → Contract)
- **Frente:** Simplificação de contratos da API REST v1 ("MENOS É MAIS")
- **Relacionadas:** ADR 0014 (`/v1/entrada`), ADR 0017 (catálogo de entidades v2), ADR 0027 (API REST Central `/v1/...`), `RN-CAD-18`, Regra 11 (`MENOS É MAIS`, `AGENTS.md`)

## Contexto

Na consolidação da API REST Central `/v1/...` (ADR 0027), o Macuxi ERP adotou o padrão **"MENOS É MAIS"** para reduzir a fricção de integração de ERPs terceiros: recursos estruturais fortemente acoplados a um cadastro principal passam a trafegar embutidos nele, eliminando dependências artificiais de ordenação entre cargas separadas. Esse padrão já é aplicado em:

- **Endereços embutidos em `clientes`** (sem recurso REST separado `/v1/enderecos`);
- **Caixa Master / embalagens (`unidades`) embutidas em `produtos`** (sem recurso REST separado `/v1/produto-unidades`).

Entretanto, a árvore de catálogo (`catalogo_no`) continuava exposta como um recurso REST separado (`/v1/catalogo`), obrigando o integrador a:

1. Gerenciar manualmente identificadores externos artificiais (`external_id`, `pai_external_id`) para cada pasta/categoria;
2. Respeitar ordenação topológica (`pais` antes de `filhos`) e depois sincronizar `produtos` referenciando `catalogo_no_external_id`;
3. Lidar com recusas de `RN-CAD-18` quando um produto era enviado sob um nó que, em outro momento do lote, ganhava subnós (árvore estritamente folha);
4. Configurar 4 escopos adicionais (`catalogo:ler`, `catalogo:escrever`, `catalogo:lote`, `catalogo:webhook`) e 1 evento de webhook extra (`cadastros.catalogo_no.alterado@v1`) apenas para manter pastas de produtos.

Esta ADR formaliza a substituição do recurso REST separado `catalogo` pelo campo embutido `arvore_catalogo` em `produtos`, preservando a performance interna de navegação no banco e a retrocompatibilidade com conectores legados da `/v1/entrada`.

## Decisão

### 1. Campo `arvore_catalogo` embutido em `produtos`

O payload canônico de produto (`ProdutoHub` em `packages/platform-sdk/src/hub-v1.ts`, herdado por `ProdutoEntrada` em `packages/platform-sdk/src/entrada.ts` e exposto no OpenAPI 3.1.0 de `/v1/produtos`) passa a incluir o campo opcional:

```ts
export const NIVEL_MAXIMO_ARVORE_CATALOGO = 8;

arvore_catalogo: z.array(z.string().trim().min(1).max(120)).max(NIVEL_MAXIMO_ARVORE_CATALOGO).nullish();
```

**Semântica de contrato (idempotente e aditiva):**

| Valor enviado em `arvore_catalogo` | Comportamento no ERP |
|---|---|
| `undefined` (campo ausente) | **Não altera** o vínculo atual do produto na árvore do catálogo. |
| `null` ou `[]` (array vazio) | **Desvincula** o produto da árvore (`catalogo_no_id = NULL`) e dispara limpeza de nós órfãos. |
| `["Nivel 1", ..., "Nivel N"]` (`1 <= N <= 8`) | Executa **upsert hierárquico determinístico** dos níveis `1..N` (cada segmento com `trim()`, `1..120` caracteres) e vincula o produto ao último segmento (`Nivel N`). |

Validações de borda no contrato Zod:
- Array com mais de `8` segmentos (`> NIVEL_MAXIMO_ARVORE_CATALOGO`): rejeitado (`400` / erro de validação de linha);
- Segmento vazio após `.trim()` ou com mais de `120` caracteres: rejeitado.

### 2. Tabela interna `cadastros.catalogo_no` preservada (`< 50 ms`)

A tabela relacional `cadastros.catalogo_no` (migrações `0096` e `0108`, com RLS habilitado e forçado por `tenant_id`, hierarquia `pai_id` e índice único por irmãos) **permanece intacta no PostgreSQL**:

- A navegação hierárquica no BKO e a publicação de catálogo ao Macuxi FDV continuam lendo diretamente `cadastros.catalogo_no`, preservando o alvo de latência **`< 50 ms`**;
- `cadastros.produto.catalogo_no_id` continua sendo a chave estrangeira canônica do vínculo do produto com sua pasta;
- A projeção legada `categoria` (usada no Hub FDV) continua derivada do nome do nó raiz (nível `1`), sem duplicação de estado.

### 3. Upsert hierárquico determinístico (`1..N`) e limpeza automática de nós órfãos

Ao gravar um produto com `arvore_catalogo = [S_1, S_2, ..., S_N]`:

1. **Upsert por nível `1..N`:** para cada segmento `S_k` (já normalizado com `.trim()`), sob o `pai_id` obtido no nível `k - 1` (`NULL` para `k = 1`), o módulo `cadastros` deriva o código canônico determinístico do segmento e executa upsert idempotente em `cadastros.catalogo_no` (respeitando a unicidade de código entre irmãos do mesmo pai, `RN-CAD-18`). Se o nó já existir inativo, é reativado; se não existir, é criado com `nivel = k`.
2. **Vínculo ao último segmento:** ao concluir o nível `N`, o produto é vinculado ao `id` do nó correspondente a `S_N`.
3. **Limpeza automática de nós órfãos:** sempre que um produto muda de nó, é desvinculado (`null` / `[]`) ou tem seu vínculo removido, o serviço verifica o nó anterior e caminha recursivamente em direção aos ancestrais (de baixo para cima até a raiz): qualquer nó sem produtos vinculados e sem subnós filhos é removido/limpo automaticamente. Isso impede o acúmulo de categorias fantasma após recategorizações em massa.

### 4. Evolução explícita da `RN-CAD-18` (árvore heterogênea)

Na formulação anterior da `RN-CAD-18` (T-0146), exigia-se que produtos apontassem exclusivamente para nós folha (sem filhos), recusando a criação de subnós abaixo de um nó que já tivesse produtos vinculados. Em cargas em lote ou integrações de ERPs terceiros, essa restrição produz falhas sensíveis à ordem de envio (ex.: um produto classificado em `["Freios", "Pastilhas"]` bloqueia outro produto classificado em `["Freios", "Pastilhas", "Cerâmica"]`).

Fica definida a regra explícita de **árvore heterogênea** na `RN-CAD-18`:

- Quando `arvore_catalogo` é usado, o produto é sempre vinculado ao **último segmento** da lista informada (em qualquer profundidade `1..8`);
- Se outro produto posteriormente declarar um caminho mais profundo que passe pelo mesmo nó, o upsert hierárquico **permite convivência limpa**: cria os subnós abaixo daquele nó sem invalidar o vínculo do produto já associado ao nó intermediário e sem falhar cargas em lote;
- Permanecem intactas as demais invariantes da `RN-CAD-18`: máximo de 8 níveis (`NIVEL_MAXIMO_ARVORE_CATALOGO`), ausência de ciclos e código único entre irmãos (mesmo `pai_id`).

### 5. Remoção do recurso REST separado `catalogo` (Expand → Migrate → Contract)

Para não quebrar compilação, typecheck nem consumidores durante a transição entre donos de módulo, a mudança segue estritamente três etapas:

1. **Etapa Expand (PR 2A — `engenheiro-software`, 100% aditiva):**
   - Publica esta ADR 0035;
   - Exporta `NIVEL_MAXIMO_ARVORE_CATALOGO = 8` e adiciona `arvore_catalogo` em `ProdutoHub` (`packages/platform-sdk/src/hub-v1.ts`), herdado automaticamente por `ProdutoEntrada` (`packages/platform-sdk/src/entrada.ts`);
   - Regenera `packages/platform-sdk/openapi/v1.openapi.json`;
   - **Mantém** `'catalogo'` temporariamente em `RECURSOS_CADASTROS_REST` e `RECURSOS_API_REST` para preservar o typecheck verde de `modules/cadastros`, `modules/integracao-fdv` e `apps/web`.
2. **Etapa Migrate (`modulo-cadastros`, `modulo-integracao-fdv` e `engenheiro-apps`):**
   - `modules/cadastros`: implementa o upsert hierárquico de `arvore_catalogo`, a limpeza automática de nós órfãos, a regra de árvore heterogênea (`RN-CAD-18`), o retorno de `arvore_catalogo` nas leituras de `/v1/produtos` e remove as rotas REST `/v1/catalogo*`;
   - `modules/integracao-fdv`: mantém a publicação da árvore ao Hub FDV a partir de `cadastros.catalogo_no` (transparente ao app Campo/Gestão) e remove dependências do recurso REST `catalogo`;
   - `apps/web`: atualiza telas de credenciais da API REST, webhooks, documentação e cadastro de produtos para operar sem o recurso REST separado `catalogo`.
3. **Etapa Contract (PR 2B — `engenheiro-software`):**
   - Remove `'catalogo'` de `RECURSOS_CADASTROS_REST`, `RECURSOS_API_REST`, `METADADOS_RECURSOS_REST`, `ESCOPOS_API_REST_VALIDOS`, `EVENTOS_WEBHOOK_ASSINAVEIS` e `openapi-v1.ts`, regenerando `v1.openapi.json`.

**Impacto consolidado na superfície da API REST v1 após a Etapa Contract:**

| Dimensão da API REST v1 | Antes (ADR 0027) | Depois (ADR 0035 — Contract) | Delta |
|---|---:|---:|---|
| Recursos REST (`/v1/...`) | **13** (9 cadastros + 4 operacionais) | **12** (8 cadastros + 4 operacionais) | −1 (`catalogo`) |
| Escopos granulares (`<recurso>:<acao>`) | **47** | **43** | −4 (`catalogo:ler`, `catalogo:escrever`, `catalogo:lote`, `catalogo:webhook`) |
| Eventos assináveis de webhook | **18** | **17** | −1 (`cadastros.catalogo_no.alterado@v1`) |

### 6. Compatibilidade silenciosa na `/v1/entrada` legada

Enquanto simuladores e conectores antigos que ainda operam sobre `POST /v1/entrada/lotes` (ADR 0014) estiverem em uso:

- A rota legada `/v1/entrada` **mantém compatibilidade silenciosa** para lotes de `entidade: 'catalogo_no'` e para o campo `catalogo_no_external_id` em `produto`;
- A API REST canônica `/v1/...` (OpenAPI 3.1.0, escopos e webhooks) deixa de expor `/v1/catalogo` após a Etapa Contract, orientando todos os integradores novos a enviarem `arvore_catalogo` diretamente em `/v1/produtos`.

## Consequências

### Positivas
- **Menor superfície e menos complexidade ("MENOS É MAIS"):** integradores passam a classificar produtos em uma única chamada (`POST/PUT /v1/produtos` ou `/v1/produtos/lotes`), sem sincronismo prévio de árvore nem controle de `pai_external_id`;
- **Cargas em lote resilientes à ordem:** a árvore heterogênea (`RN-CAD-18`) e o upsert determinístico eliminam erros de dependência entre pastas e produtos;
- **Zero regressão de performance:** `cadastros.catalogo_no` continua normalizada e indexada no PostgreSQL (`< 50 ms`);
- **Sem quebra de clientes legados:** a `/v1/entrada` continua aceitando `catalogo_no` silenciosamente durante a transição.

### Riscos e mitigações
- **Concorrência na criação do mesmo nó em lotes paralelos:** mitigada usando upsert idempotente (`ON CONFLICT`) sobre a chave única de irmãos em `cadastros.catalogo_no` dentro da transação de carga;
- **Acúmulo de nós vazios após recategorização:** mitigado pela rotina automática de limpeza de nós órfãos de baixo para cima;
- **Diferenças de caixa/espaço em nomes de segmentos vindos do ERP do cliente:** mitigadas pelo `.trim()` no contrato Zod e normalização determinística do código do nó na camada de domínio de `cadastros`;
- **Drift de OpenAPI ou quebra de build entre módulos:** mitigado pela divisão estrita em PR 2A (Expand, 100% aditivo) → migração dos donos → PR 2B (Contract) e pela trava anti-drift `pnpm openapi:verificar`.
