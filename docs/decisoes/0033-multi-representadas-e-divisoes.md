# ADR 0033 — Multi-representadas e Divisões Comerciais no Macuxi ERP e Integração com o Macuxi FDV

- **Data:** 06/12/2026 (Manaus, UTC−4)
- **Status:** Proposto para aprovação do Alexandre (Estudo Técnico — Benchmark Mercos, Item 5)
- **Frente:** Benchmark Mercos — Multi-representadas e Divisões
- **Relacionadas:** ADR 0002 (centavos inteiros e arredondamento), ADR 0014 (contrato Hub v1), ADR 0025 (hierarquia de vendedores/supervisores/gerentes), ADR 0027 (API REST Central `/v1/...`), ADR 0030 (verba flex e comissão escalonada)

## Contexto

Escritórios de representação comercial, distribuidoras multimarca e indústrias com múltiplas unidades de negócio frequentemente operam com **multi-representadas** (uma mesma força de vendas comercializa o portfólio de várias indústrias/fornecedores dentro do mesmo tenant) ou **divisões comerciais** (ex.: Linha Leve, Linha Pesada, Motopeças, Lubrificantes), com exigências específicas:

1. **Isolamento comercial por representada/divisão dentro do mesmo tenant:**
   - Catálogo de produtos, tabelas de preço, condições/prazos de pagamento (inclusive `valor_minimo_cents`), políticas de desconto, comissões e metas pertencem a uma representada ou divisão.
   - Um mesmo cliente pode comprar de uma ou mais representadas, com **limites de crédito, tabelas de preço, condições de pagamento e categorias liberadas independentes por representada**.
2. **Separação obrigatória de pedido e faturamento:**
   - Em representação comercial, um pedido fechado em campo precisa pertencer a **uma única representada/divisão** (não se mistura itens de duas representadas no mesmo pedido nem na mesma NF-e, pois o CNPJ emissor, as condições comerciais, o frete CIF e o faturamento são distintos).
   - No modo **divisão interna** (mesma empresa/CNPJ emissor com linhas comerciais separadas), o tenant pode escolher entre **separar pedido por divisão** ou **permitir pedido único com rateio/etiqueta de divisão por item**.
3. **Integração ERP ↔ Macuxi FDV:**
   - O vendedor no Macuxi Campo seleciona a representada/divisão no início do pedido (ou filtra o catálogo por representada) e vê apenas clientes, produtos, tabelas de preço, prazos e políticas daquela representada, preservando funcionamento 100% offline-first.

Hoje o Macuxi ERP modela `cadastros.filial` (CNPJs/estabelecimentos do próprio tenant) e `cadastros.catalogo_no` (árvore de categorias), mas ainda não distingue **filial emissora própria** de **representada/divisão comercial**. Esta ADR define o modelo conceitual, a arquitetura de dados, as regras puras de negócio e o contrato aditivo com o FDV para implementação em fase dedicada sem quebrar tenants mono-empresa atuais.

## Decisão

### 1. Entidade de primeira classe: `cadastros.representada` (modo `representada` ou `divisao`)

Introduzir a entidade `cadastros.representada` (opcional/desligada por padrão para tenants mono-empresa; todo tenant nasce com 0 representadas configuradas ou com uma representada padrão implícita quando o recurso é ativado):

- **Colunas padrão obrigatórias (regra 5):** `id`, `tenant_id`, `created_at`, `updated_at`, `deleted_at`, `external_id` (até 200 chars), `ENABLE` + `FORCE ROW LEVEL SECURITY`.
- **Atributos de negócio:**
  - `codigo text NOT NULL` (único ativo por tenant, 1..30 chars);
  - `nome text NOT NULL` (2..120 chars);
  - `tipo text NOT NULL CHECK (tipo IN ('representada', 'divisao'))`;
  - `cnpj text NULL` (obrigatório quando `tipo = 'representada'` externa; opcional em `divisao` interna);
  - `filial_emissora_id uuid NULL` (FK composta para `cadastros.filial` quando o próprio tenant fatura a divisão);
  - `faturamento_proprio boolean NOT NULL DEFAULT true` (`false` quando a representada fatura fora do ERP e o ERP atua como gestão de pedidos/comissão);
  - `exigir_pedido_exclusivo boolean NOT NULL DEFAULT true` (`true` sempre que `tipo = 'representada'`; configurável para `divisao`);
  - `minimo_pedido_cents bigint NOT NULL DEFAULT 0 CHECK (minimo_pedido_cents >= 0)`;
  - `minimo_cif_cents bigint NOT NULL DEFAULT 0 CHECK (minimo_cif_cents >= 0)`;
  - `ativo boolean NOT NULL DEFAULT true`.

### 2. Vínculos aditivos nos cadastros e pedidos (100% retrocompatíveis)

Nenhuma tabela existente passa a exigir `representada_id NOT NULL` em tenants que não ativaram o módulo:

1. **`cadastros.produto`:** coluna opcional `representada_id uuid NULL` (FK composta `(tenant_id, representada_id)`).
2. **`cadastros.tabela_preco` e `cadastros.condicao_pagamento`:** coluna opcional `representada_id uuid NULL` (`NULL` = compartilhada entre divisões; preenchida = exclusiva da representada).
3. **`cadastros.cliente_representada` (tabela de vínculo N:N):**
   - `cliente_id`, `representada_id`, `tabela_preco_id`, `condicao_pagamento_id`, `vendedor_id`, `limite_credito_cents bigint NOT NULL DEFAULT 0`, `restringir_categorias boolean NOT NULL DEFAULT false`, `ativo boolean NOT NULL DEFAULT true`.
   - Permite que o mesmo CNPJ cliente tenha carteira, tabela, prazo, limite e categorias distintos em cada representada.
4. **`cadastros.vendedor_representada` (tabela de vínculo N:N):**
   - Define quais representadas/divisões cada vendedor (e sua cadeia supervisor/gerente da ADR 0025) pode acessar e qual a política de comissão base.
5. **`pedido.pedido`:**
   - Coluna opcional `representada_id uuid NULL` (opaca, sem FK entre schemas — regra 1 de fronteiras) + `representada_retrato jsonb NULL`.
   - **Regra pura `RN-PED-REP-01`:** quando `exigir_pedido_exclusivo = true`, todos os itens do pedido devem pertencer à mesma `representada_id` do cabeçalho; a mistura de itens de representadas diferentes é recusada com HTTP 422 (`REPRESENTADA_DIVERGENTE`).
   - **Regra pura `RN-PED-REP-02`:** quando o pedido nasce vinculado a uma representada com `faturamento_proprio = false`, o módulo `faturamento` bloqueia emissão de NF-e 55 interna para aquele pedido, permitindo apenas registro de faturamento externo (NF da indústria) e cálculo de comissão.

### 3. Contrato aditivo ERP ↔ Macuxi FDV (`/integracao/v1` e `/v1`)

1. Nova entidade opcional no catálogo de sincronização: `representada` (`external_id`, `codigo`, `nome`, `tipo`, `ativo`, `exigir_pedido_exclusivo`, `minimo_pedido_cents`, `minimo_cif_cents`).
2. Campos aditivos opcionais nos payloads já existentes (sem quebrar versão `v1`):
   - `ProdutoHub.representada_external_id?: string | null`
   - `PrecoHub.representada_external_id?: string | null`
   - `PrazoPagamentoHub.representada_external_id?: string | null`
   - `ClienteHub.representadas?: Array<{ representada_external_id, tabela_preco_external_id?, vendedor_external_id?, limite_credito_cents?, ativo }>`
   - `PedidoFdv.representada_external_id?: string | null`
3. **Offline-first no Macuxi Campo:** o SQLite local armazena `representada_id` nos produtos, clientes e pedidos; se o tenant não possui representadas cadastradas, a tela pula o seletor automaticamente (zero atrito para distribuidoras mono-empresa, seguindo **MENOS É MAIS**).

### 4. Licença, segurança e LGPD

- Controlado por flag de módulo/recurso na licença do tenant (`multi_representadas`), mantendo a tabela de planos clara e sem custo de complexidade para quem usa empresa única.
- RLS estrito por `tenant_id` em todas as tabelas novas (`ENABLE` + `FORCE ROW LEVEL SECURITY`).
- Escopo de vendedor continua valendo em intersecção: o vendedor só enxerga clientes e pedidos das **suas** carteiras dentro das **suas** representadas autorizadas.

## Consequências

- **Positivas:**
  - Atende escritórios de representação comercial e distribuidoras com múltiplas linhas/divisões no padrão Mercos/B2B sem criar múltiplos tenants artificiais.
  - 100% aditivo e retrocompatível: tenants atuais sem representadas não sofrem impacto em tela, banco, API ou app.
  - Preserva fronteiras de módulo (`pedido` guarda `representada_id` opaco; `faturamento` respeita `faturamento_proprio`).
- **Riscos e cuidados:**
  - Relatórios gerenciais, metas e RV precisam sempre distinguir total consolidado do tenant × recorte por representada para evitar soma indevida de faturamento próprio com faturamento de representada externa.
  - O split automático de carrinho no FDV (quando o usuário seleciona itens de duas representadas) deve ficar explícito na UX com confirmação antes do envio, gerando um `pedido_uuid` distinto por representada.

## Fases sugeridas de implementação (após aprovação)

1. **Fase A (Banco + SDK):** migração `cadastros.representada`, `cliente_representada`, `vendedor_representada`, `pedido.pedido.representada_id` + contratos Zod aditivos.
2. **Fase B (Domínio + API ERP):** CRUD de representadas/divisões, validação `RN-PED-REP-01/02` e filtros na API REST v1.
3. **Fase C (Integração FDV + Campo/BKO):** publicação no Hub v1, seletor condicional no app Campo e telas no BKO.
