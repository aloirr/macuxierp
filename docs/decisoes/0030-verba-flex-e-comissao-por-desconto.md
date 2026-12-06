# ADR 0030 — Verba Flex (conta-corrente comercial) e Comissão Escalonada por Faixa de Desconto

- **Data:** 05/12/2026 (Manaus, UTC−4)
- **Status:** Proposto para aprovação do Alexandre (Estudo Técnico / Fase 2 · `T-0226`)
- **Frente:** Fase 2 — Inteligência Comercial ERP ↔ FDV (`T-0226`)
- **Relacionadas:** ADR 0002 (arredondamento e centavos inteiros), ADR 0014 (contrato Hub v1), ADR 0025 (hierarquia de vendedores/supervisores/gerentes), ADR 0027 (API REST Central `/v1/...`)

## Contexto

Distribuidoras de autopeças e atacados B2B operam frequentemente com dois mecanismos comerciais complementares que governam a negociação de preços em campo e no backoffice:

1. **Verba Flex (conta-corrente comercial do vendedor):** quando o vendedor fecha um item acima do preço de tabela (acréscimo comercial), parte ou totalidade da diferença gera **crédito** em sua conta-corrente; quando concede desconto além da faixa padrão permitida pela tabela/produto, a diferença gera **débito** nessa mesma conta. Isso permite autonomia controlada sem exigir liberação manual de diretoria a cada pedido, desde que o saldo respeite o teto configurado.
2. **Comissão escalonada por faixa de desconto:** a alíquota de comissão do vendedor (e, opcionalmente, do supervisor/gerente na hierarquia da ADR 0025) diminui progressivamente à medida que o desconto efetivo aplicado no pedido ou item aumenta.

Hoje o Macuxi ERP já calcula e persiste o desconto efetivo em pontos-base (`desconto_efetivo_pct_bp`, `0..10000`) e todos os valores financeiros em centavos inteiros (`bigint`), mas ainda não possui o modelo de conta-corrente de verba flex nem a tabela de faixas de comissão por desconto. Esta ADR especifica o modelo de dados, as regras puras de cálculo, a trilha de auditoria e o contrato aditivo ERP ↔ FDV para implementação na fase seguinte, garantindo compatibilidade total com todas as invariantes do ERP (dinheiro 100% em centavos `bigint`, percentuais em pontos-base `integer`, zero `float`/`numeric`, RLS estrito por `tenant_id` e fonte da verdade única no ERP).

## Decisão

### 1. Modelo de dados — Conta-corrente de Verba Flex (100% em centavos `bigint`)

Toda movimentação financeira de verba flex segue o padrão contábil de **razão imutável** (somente inserção; correções apenas via lançamento compensatório de estorno) no schema `comercial` (ou `pedido`/`cadastros`, a consolidar na migração):

1. **`verba_flex_politica`** (parâmetros por tenant e, opcionalmente, por filial):
   - `id uuid`, `tenant_id uuid`, `filial_id uuid NULL` (nulo = padrão da empresa), `created_at`, `updated_at`, `deleted_at`, `external_id text <= 200`, RLS `ENABLE` + `FORCE`.
   - `ativo boolean NOT NULL DEFAULT false` (desligado por padrão para empresas que não usam verba flex).
   - `fator_credito_bp integer NOT NULL DEFAULT 10000 CHECK (fator_credito_bp BETWEEN 0 AND 10000)` — percentual do ganho acima da tabela convertido em crédito de verba (ex.: `10000` = 100%, `5000` = 50%).
   - `fator_debito_bp integer NOT NULL DEFAULT 10000 CHECK (fator_debito_bp BETWEEN 0 AND 20000)` — multiplicador do desconto concedido além da alçada padrão debitado da verba.
   - `desconto_isento_bp integer NOT NULL DEFAULT 0 CHECK (desconto_isento_bp BETWEEN 0 AND 10000)` — faixa de desconto que não consome verba flex (ex.: até 2,00% = `200` bps).
   - `limite_negativo_padrao_cents bigint NOT NULL DEFAULT 0 CHECK (limite_negativo_padrao_cents >= 0)` — teto padrão de saldo negativo tolerado (em centavos positivos; `0` = não permite saldo negativo).
   - `regra_virada_mes text NOT NULL CHECK (regra_virada_mes IN ('carregar', 'zerar', 'zerar_positivo_carregar_negativo'))`.
   - `momento_efetivacao text NOT NULL CHECK (momento_efetivacao IN ('aprovacao_pedido', 'faturamento_nfe'))` — define se a verba reserva na aprovação e consolida no faturamento.

2. **`verba_flex_conta`** (saldo materializado por vendedor e filial):
   - `vendedor_id uuid NOT NULL`, `filial_id uuid NULL`, `saldo_disponivel_cents bigint NOT NULL DEFAULT 0` (pode ser negativo até `-limite_negativo_cents`), `saldo_reservado_cents bigint NOT NULL DEFAULT 0`, `limite_negativo_cents bigint NOT NULL DEFAULT 0 CHECK (limite_negativo_cents >= 0)`.
   - Unicidade ativa `(tenant_id, vendedor_id, COALESCE(filial_id, '00000000-0000-0000-0000-000000000000'::uuid)) WHERE deleted_at IS NULL`.
   - O saldo materializado é atualizado exclusivamente dentro da mesma transação PostgreSQL que grava o lançamento no razão, sob `SELECT ... FOR UPDATE` na conta do vendedor.

3. **`verba_flex_movimento`** (razão imutável, somente inserção — mesma trava de `core.auditoria`):
   - `conta_id uuid NOT NULL`, `vendedor_id uuid NOT NULL`, `pedido_id uuid NULL`, `nota_id uuid NULL`, `sequencia_item integer NULL`.
   - `tipo text NOT NULL CHECK (tipo IN ('credito_venda', 'debito_desconto', 'reserva_pedido', 'liberacao_reserva', 'ajuste_manual_credito', 'ajuste_manual_debito', 'estorno', 'fechamento_mensal'))`.
   - `valor_cents bigint NOT NULL CHECK (valor_cents <> 0)` (positivo = crédito; negativo = débito).
   - `saldo_apos_cents bigint NOT NULL`.
   - `motivo text NOT NULL CHECK (length(motivo) BETWEEN 3 AND 300)`.
   - `referencia_movimento_id uuid NULL` (obrigatório quando `tipo = 'estorno'`).
   - `idempotency_key text NOT NULL` com índice único `(tenant_id, idempotency_key)` para garantir que reprocessamentos de pedido/NF-e nunca dupliquem débito ou crédito.

### 2. Regras puras de débito e crédito de Verba Flex

Para cada item do pedido (calculado em função pura no `domain`, 100% em centavos inteiros com arredondamento *half-up* do Manual da NF-e):

- Seja `valor_tabela_cents` o valor de tabela do item (`quantidade_escala4 × preco_tabela_cents ÷ 10000`, arredondado) e `valor_liquido_cents` o valor efetivamente negociado (antes de impostos por fora — ICMS-ST e IPI **nunca** geram nem consomem verba flex).
- **Caso A — Venda acima da tabela (`valor_liquido_cents > valor_tabela_cents`):**
  - `ganho_cents = valor_liquido_cents - valor_tabela_cents`
  - `credito_verba_cents = arredondarHalfUp(ganho_cents × fator_credito_bp ÷ 10000)`
- **Caso B — Venda abaixo da tabela (`valor_liquido_cents < valor_tabela_cents`):**
  - `desconto_total_cents = valor_tabela_cents - valor_liquido_cents`
  - `desconto_isento_cents = arredondarHalfUp(valor_tabela_cents × desconto_isento_bp ÷ 10000)`
  - `excesso_cents = max(0, desconto_total_cents - desconto_isento_cents)`
  - `debito_verba_cents = arredondarHalfUp(excesso_cents × fator_debito_bp ÷ 10000)`
- **Validação de teto no pedido:**
  - `saldo_projetado_cents = saldo_disponivel_cents - saldo_reservado_cents + total_credito_verba_cents - total_debito_verba_cents`
  - Se `saldo_projetado_cents < -limite_negativo_cents`, o pedido **não é descartado**: entra em `posicao_operacional = 'bloqueado_comercial'` com crítica estruturada `codigo = 'VERBA_FLEX_INSUFICIENTE'` (`T-0220`), informando em centavos o déficit para aprovação gerencial.
- **Cancelamento ou corte parcial (`T-0220`):**
  - Cancelamento gera lançamento `estorno` do valor exato reservado/debitado; corte parcial recalcula a diferença proporcional sobre a `quantidade_atendida` e lança estorno parcial automático.

### 3. Modelo de Comissão Escalonada por Faixa de Desconto (`bps`, `0..10000`)

1. **`comissao_tabela`** e **`comissao_faixa`** (com `id`, `tenant_id`, `created_at`, `updated_at`, `deleted_at`, `external_id <= 200`, RLS ativa e forçada):
   - Escopo configurável por: empresa (padrão), filial, vendedor ou categoria/linha de produto (precedência determinística: vendedor + categoria → vendedor → filial → empresa).
   - Cada faixa define um intervalo fechado-aberto em pontos-base sem sobreposição nem lacuna:
     - `desconto_min_bp integer NOT NULL CHECK (desconto_min_bp BETWEEN 0 AND 10000)`
     - `desconto_max_bp integer NOT NULL CHECK (desconto_max_bp BETWEEN 0 AND 10000 AND desconto_max_bp >= desconto_min_bp)`
     - `comissao_vendedor_bp integer NOT NULL CHECK (comissao_vendedor_bp BETWEEN 0 AND 10000)`
     - `comissao_supervisor_bp integer NOT NULL DEFAULT 0 CHECK (comissao_supervisor_bp BETWEEN 0 AND 10000)`
     - `comissao_gerente_bp integer NOT NULL DEFAULT 0 CHECK (comissao_gerente_bp BETWEEN 0 AND 10000)`
   - Exemplo operacional (autopeças):
     | Faixa de desconto (`bps`) | Desconto exibido | Comissão vendedor (`bps`) | Comissão exibida |
     |---|---:|---:|---:|
     | `0 .. 0` | 0,00% (tabela cheia ou acréscimo) | `500` | 5,00% |
     | `1 .. 500` | 0,01% a 5,00% | `400` | 4,00% |
     | `501 .. 1000` | 5,01% a 10,00% | `300` | 3,00% |
     | `1001 .. 1500` | 10,01% a 15,00% | `150` | 1,50% |
     | `1501 .. 10000` | Acima de 15,00% | `50` | 0,50% |

2. **Regra pura de cálculo (`calcularComissaoItem`):**
   - Base de cálculo: `base_comissao_cents = valor_liquido_mercadorias_cents` (exclui `icms_st_cents`, `ipi_cents` e `frete_cents`; desconta `desconto_suframa_cents` quando configurado).
   - Se o item foi vendido com acréscimo (`desconto_efetivo_pct_bp <= 0`), enquadra-se na faixa `0`.
   - `comissao_cents = arredondarHalfUp(base_comissao_cents × comissao_vendedor_bp ÷ 10000)`.
   - Em faturamento parcial ou devolução (NF-e de entrada/devolução vinculada), a comissão é apurada sobre a parcela faturada líquida de devoluções, alinhada às regras comerciais do grupo.

### 4. Auditoria e Governança

- Toda alteração em `verba_flex_politica`, `comissao_tabela`, `comissao_faixa` e todo `ajuste_manual_credito` / `ajuste_manual_debito` grava registro obrigatório em `core.auditoria` com `ator_id`, `antes`, `depois` e `motivo`, nunca expondo dados pessoais em logs técnicos (Regra 8).
- A permissão de ajuste manual de saldo de verba flex é restrita aos perfis `admin` e `gestor_comercial` (vendedor tem apenas leitura do próprio extrato, filtrado por carteira/hierarquia).
- Fechamento mensal executa job idempotente no `apps/worker` por `competencia` (`AAAA-MM`) no fuso da empresa (`America/Manaus`), gerando snapshot auditável.

### 5. Impactos no Contrato ERP ↔ FDV (100% aditivo v1)

Para manter a arquitetura **ERP como fonte única da verdade** (ADR 0027) e compatibilidade total com clientes/apps FDV antigos:

1. **ERP → FDV (somente leitura para o app Campo / Gestão):**
   - Em `VendedorHub` / `GET /v1/vendedores` (campos opcionais aditivos):
     - `verba_flex_saldo_cents?: number` (inteiro com sinal)
     - `verba_flex_limite_negativo_cents?: number` (inteiro `>= 0`)
     - `verba_flex_ativo?: boolean`
   - Novo recurso/subrecurso REST somente leitura (fase futura): `GET /v1/vendedores/:id/verba-flex` (saldo + últimos movimentos) e `GET /v1/comissoes/faixas` (tabela vigente para simulação offline no app Macuxi Campo).
2. **FDV → ERP (envio de pedido em `POST /v1/pedidos`):**
   - O app FDV pode exibir ao vendedor a **estimativa** de consumo de verba flex e de comissão por faixa durante a montagem do pedido, mesmo offline.
   - O ERP **sempre recalcula autoritativamente** no recebimento do pedido (Regra 2 — API sempre revalida). Divergência de saldo por corrida offline nunca descarta o pedido: registra crítica `VERBA_FLEX_INSUFICIENTE` e encaminha para `bloqueado_comercial`.
3. **Retorno operacional (`POST /v1/pedidos/:id/retorno` e `GET /v1/pedidos/:id`):**
   - Campos opcionais futuros em `resumo`: `verba_flex_impacto_cents`, `comissao_estimada_cents`, `faixa_comissao_bp`.

## Consequências

- **Positivas:**
  - Elimina divergências de centavos entre app offline e ERP graças à aritmética 100% inteira (`bigint` em centavos + `integer` em pontos-base `bps`).
  - Razão imutável + `idempotency_key` garante rastreabilidade contábil completa em cancelamentos, cortes parciais e devoluções.
  - Integra-se nativamente ao mecanismo de críticas estruturadas (`T-0220`, `bloqueado_comercial`), sem criar novos estados incompatíveis no fluxo de pedido.
  - Zero quebra de contrato para tenants que não utilizam verba flex (`ativo = false` por padrão).
- **Trade-offs e próximos passos (Fase 3):**
  - Exige migração dedicada (`verba_flex_*` e `comissao_*` com RLS), módulo/serviço de apuração no `pedido`/`faturamento`, telas de gestão no BKO e sincronização somente leitura no FDV.
  - A ativação em produção dependerá de aprovação do Alexandre sobre a regra de virada mensal padrão (`carregar` vs `zerar`) e sobre a inclusão ou não de devoluções no estorno automático de comissão.
