# ADR 0026 — Parâmetros por seção, gravados pelo módulo dono

- **Status:** Aceita (30/11/2026).
- **Data:** 30/11/2026, 15h45 (Manaus)
- **Dono:** engenheiro-software
- **Tarefa:** T-0152 (v0.3.38). Desenho: [`docs/desenho/T-0152.md`](../desenho/T-0152.md), seção 3.
- **Origem:** decisão do Alexandre (30/11/2026, ~12h15, literal): "SIM-MENU aprovado / SIM-JANELA aprovado / N1 a / N2 sim /
  N3 sim / N4 sim / N5 a / N6 a / N7 a / N8 a — adorei. parabéns. Coloque como padrão de design do erp". N8 a: o parâmetro
  "a confirmar" entra com valor padrão.
- **Altera:** a rota genérica `GET /v1/core/parametros` e `PUT /v1/core/parametros/:chave` (T-0006), que sai.

## Contexto
O menu Parâmetros (LEIA-ME da simulação, 11.2 e 11.3) agrupa por assunto valores que pertencem a módulos diferentes: a
seção "Faturamento e NF-e" junta colunas da filial (cadastros), o ambiente fiscal (core) e a bandeira da NF-e simulada
(faturamento). O único mecanismo genérico, `core.parametro` (chave/valor jsonb, migração 0003), não tem leitor e só
serve ao core: outro módulo não pode ler tabela do schema `core` (regra 1). O fuso existe em cinco lugares, e a API já
lê só um (`plataforma.tenant.fuso`, em `c.fuso`).

## Decisão
1. **A seção é da tela; o dado é do módulo.** Cada módulo responde pela sua parte de cada seção em
   `GET/PUT /v1/<módulo>/parametros/<seção>`. A página `/parametros/<seção>` chama os módulos licenciados e monta um
   painel por dono.
2. **Contrato** em `modules/<módulo>/contracts`: um objeto Zod por seção, com `.default()` em todo campo, igual ao
   comportamento atual. O GET devolve `{ valores, padroes }`; o PUT aceita só os campos alterados (`partial().strict()`).
3. **Armazenamento:** quem já existe fica na coluna do domínio do dono (flag `padrao`, colunas da filial,
   `credencial`, `core.ambiente_fiscal`, bandeira). Quem é novo vai para `<schema>.parametro` do dono (mesmo molde do
   `core.parametro`: colunas padrão, RLS, `UNIQUE (tenant_id, chave)`), chave `<seção>.<campo>`.
4. **Fuso:** um só valor, `plataforma.tenant.fuso`. O core grava pela função `plataforma.gravar_fuso` (só no tenant
   atual); a API lê em `c.fuso`, o worker pelo `LicencasPg.lerComFuso` do SDK. As constantes de fuso nos módulos saem.
5. **Permissão e licença:** uma ação `<módulo>.parametro.gerir` (administrador) por módulo nas duas rotas; a licença do
   módulo é conferida como em toda rota (RN-CORE-02).
6. **Auditoria sim, evento não:** `<módulo>.parametro.alterado` com antes/depois só do que mudou; o consumidor lê o
   valor na hora do uso, sem cache entre pedidos.
7. **SDK:** `definirParametros({ secao, esquema, acao, ler, gravar })` monta as duas rotas, o 400, a auditoria e o
   preenchimento do padrão; o módulo escreve só `ler` e `gravar`.
8. **Sem botão morto:** o parâmetro só aparece na tela quando o consumidor já o lê.

## Alternativas descartadas
- **Tudo no `core.parametro` com leitura por porta do core:** centraliza dado de outros domínios no core, obriga
  porta nova para cada leitura no worker e deixa a validação longe do dono.
- **Uma rota por seção no core que grava nos outros schemas:** fura a fronteira de módulos.
- **Mover as colunas que já existem para a tabela chave/valor:** migração grande, sem ganho, e perde as restrições do
  banco (CHECK, UNIQUE) que hoje protegem série, número e ambiente.

## Consequências
- Migração única do banco-dados (`0098`, reservada à T-0152) com `cadastros.parametro`, `pedido.parametro`, `faturamento.parametro`,
  `integracao_fdv.parametro` e a `plataforma.gravar_fuso`.
- A lista `TENANTS_ENVIA_ST_IPI` sai do código: a migração grava o valor dos tenants dela e o padrão passa a `false`.
- Cada seção testa multi-tenant, permissão e licença no módulo dono.
