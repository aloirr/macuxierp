# ADR 0027 — Entidades da plataforma: lista global, versão publicada imutável e ligação com versão fixada

- **Status:** Proposta (01/12/2026). Só documento: nenhuma versão de hoje muda. Fecha com a validade do teste de conexão
  (seção 6, premissa de 24 h) confirmada pelo Alexandre.
- **Data:** 01/12/2026 (Manaus)
- **Dono:** engenheiro-software
- **Tarefa:** T-0166 (Plataforma › Integração). Simulação aprovada: branch `nuvem/T-0166-designer-ux-simulacao`
  (T66, fcf2482). Viabilidade e previsão: `.coord/tarefas/T-0166.md` (branch `nuvem/T-0166-gerente-projetos`).
- **Origem:** decisões do Alexandre em 01/12/2026, via gerente sênior:
  - pedido, literal: "o nome da integração é editavel. as entidades será uma lista de entidades pré criadas em um menu
    chamado "Entidades" dentro do menu plataforma. Essas entidades serão criadas dando nome e o modelo json dentro delas.
    Essas entidades so ligam as conexoes com os bancos. caso o administrador do banco nao tenha criado as tabelas e
    campos, ela nao vai funcionar.";
  - EN1 a EN4 aprovados; IN1 a IN3 aprovados;
  - princípio, literal: "uma entidade nunca pode ser trocada em produção";
  - caminho, literal: "EI1 sim / EI2 versão / EI3 sim / EI4 sim".
- **Usa:** ADR 0010 (`external_id`), ADR 0012 (portal /config), ADR 0013 (integração FDV no portal), ADR 0014 (cenário B,
  entrada de dados), ADR 0017 (catálogo de entidades v2), ADR 0024 (copiar chave).
- **Altera:** o array `integracao_fdv.credencial.entidades_habilitadas` (0015), que vira ligação por entidade e sai na
  versão seguinte; a chave por `conector_id` da `/entrada` (ganha Nome editável e entidades ligadas); a ADR 0024 na tela
  (IN1: a chave aparece só ao gerar ou trocar; saem o 👁 e o Copiar dos blocos da Integração).
- **Não altera:** o contrato do Hub `/integracao/v1`, os payloads da `/entrada` (`/v1/entrada` e o legado `/entrada/v1`)
  e a ordem de carga (RN-INF-02).

## Contexto
Hoje a lista de entidades está no código: o domínio `integracao_fdv.entidade_hub` (0007, 0096) com 13 valores, o array
`entidades_habilitadas` por credencial do FDV (0015) e as entidades da carga da `/entrada` (`modules/cadastros/api/carga-*`).
Não há lugar para o administrador ver, nomear ou criar uma entidade, nem para dizer quais entidades cada chave da
`/entrada` alimenta. O Alexandre pediu um menu **Plataforma › Entidades** com entidades pré-criadas (nome + modelo JSON)
que só ligam as conexões, e exigiu que uma entidade em uso nunca mude por baixo de uma integração em produção.

## Decisão

### 1. Entidade e versão (EN1, EN3, EI1, EI2)
1. Duas tabelas globais no schema `plataforma`:
   - `plataforma.entidade`: `nome` (único entre as não excluídas), `codigo` (estável, minúsculo; nas pré-criadas é o
     valor de `entidade_hub`), `protegida` (EN1), `origem` (`sistema` ou `usuario`), `depende_de` (opcional; a Árvore do
     catálogo depende de Produtos).
   - `plataforma.entidade_versao`: `entidade_id`, `numero` (1, 2, 3… por entidade), `estado` (`rascunho` ou `publicada`),
     `modelo` jsonb (o JSON modelo), `hash` (sha256 hex do `modelo` canônico), `publicada_em`, `publicada_por`,
     `desativada_em`.
2. **Versão publicada é imutável** (EI1): um trigger recusa UPDATE de `modelo`, `hash`, `numero` e `publicada_*` quando
   `estado = 'publicada'`, e recusa DELETE. O único UPDATE aceito numa publicada é `desativada_em` (item 5).
3. **Campo novo = versão nova na mesma entidade** (EI2): mesmo nome, mesmo histórico, mesmo log e mesmo cursor de carga;
   a integração em produção segue na versão dela até trocar (seção 3).
4. **Rascunho** (EI3): no máximo um por entidade (índice único parcial `WHERE estado = 'rascunho'`), editável enquanto
   nenhuma integração o usa, com bloqueio otimista (`updated_at` no corpo; 409 se mudou). Publicar calcula o `hash`,
   grava `publicada_em/por` e congela a versão. Ligação só aponta para versão publicada.
5. **Desativar versão** só quando nenhuma ligação (seção 2) a usa; com uso, 422 com a RN do item 7. A versão desativada
   não aparece para ligação nova e nunca é apagada (histórico).
6. **Pré-criadas protegidas** (EN1): os 11 cadastros de hoje, semeados como `origem = 'sistema'`, `protegida = true`,
   versão 1 publicada com o modelo gerado do Zod do contrato atual. Não se apagam nem se renomeiam; versão nova delas só
   acompanha versão nova do contrato do módulo dono (o modelo vem do Zod, não é editado à mão).
7. **Quem cria e edita** (EN2): só Master e Administrador da plataforma. A API confere o perfil e a escrita passa por
   funções `SECURITY DEFINER` com `EXECUTE` só do `macuxierp_config`, que reconferem o perfil e gravam auditoria
   (`plataforma.entidade.publicada`, `plataforma.entidade.versao_desativada`).

### 2. Ligação da integração com a entidade, com a versão fixada (EN3)
1. **Entrada (Sistema do cliente → ERP):** `cadastros.entrada_ligacao` (`tenant_id`, `credencial_id`, `entidade_id`,
   `entidade_versao_id`, `ligada`), única por credencial e entidade. A credencial da `/entrada` ganha `nome` editável
   (pedido do Alexandre) e `tipo`.
2. **Saída (ERP → Macuxi FDV):** `integracao_fdv.ligacao_entidade` (`tenant_id`, `credencial_id`, `entidade_id`,
   `entidade_versao_id`, `ligada`), que substitui o array `entidades_habilitadas`.
3. **Convivência de uma versão** (regra aditiva do banco): o array fica, mantido por trigger a partir da ligação; o
   worker lê a ligação; o array sai na versão seguinte, com migração própria. A credencial gravada antes vira ligações na
   v1 de cada entidade que estava no array.
4. As duas tabelas seguem a regra 5 inteira (colunas padrão, `tenant_id`, RLS por tenant). O módulo lê a entidade e a
   versão só pela porta do core (`modules/core/contracts`), nunca pela tabela (regra 1).

### 3. Testar conexão e troca de versão (EN4, EI4)
1. `teste_conexao` por ligação (no schema do dono da ligação): `ligacao_id`, `entidade_versao_id`, `hash`, `resultado`
   (`ok` ou `falhou`), `motivo`, `testado_em`.
2. **Entrada:** o Testar conexão compara o JSON modelo da versão com o esquema que o conector reportou (seção 4) e diz
   quais tabelas e campos faltam; mostra também o `ultimo_uso_em` da chave (IN2).
3. **Saída:** segue o teste assíncrono de hoje (202 + `ultimo_sinal`), gravando o resultado por versão.
4. **Troca de versão** só com teste `ok` da **mesma versão e do mesmo hash**, dentro da validade (premissa: 24 h). Sem
   isso, 422 com a RN da seção 7. Voltar para versão anterior também exige teste. A troca grava auditoria e não reinicia
   cursor nem histórico.

### 4. Conferência de tabelas e campos: o conector reporta o esquema
1. Rota nova `POST /v1/entrada/esquema` (e `/entrada/v1/esquema` no legado), autenticada pela chave da `/entrada`: o
   conector manda tabelas e campos que enxerga (só nomes e tipos, nunca dado). Fica em `cadastros.entrada_esquema` (por
   credencial, último envio, com `recebido_em`).
2. **O ERP nunca conecta no banco do cliente.** Sem esquema reportado, o teste falha com "O conector ainda não enviou o
   esquema." Conector antigo segue enviando lotes como hoje; só não passa no Testar conexão de versão nova.

### 5. Entidade criada pelo usuário
1. O registro cai num **depósito jsonb por tenant** (schema `cadastros`, tabela com a regra 5 inteira, `entidade_id`,
   `entidade_versao_id`, `external_id`, `dados` jsonb validado contra o modelo da versão; índice único parcial
   `(tenant_id, entidade_id, external_id) WHERE deleted_at IS NULL`; limite por registro, proposta 64 KiB).
2. **Só entrada.** Sem efeito em pedido, faturamento ou fiscal e sem ir ao FDV na v1 (o Hub só aceita as entidades do
   contrato dele). O domínio dos módulos segue tipado pelo Zod dos `contracts`.
3. **LGPD:** o depósito entra na exportação dos dados do cliente e na exclusão, com o prazo de guarda (regra 8). Nada do
   `dados` vai a log.

### 6. Premissa em aberto
- **Validade do teste de conexão: 24 h** (proposta do engenheiro, pendente do Alexandre). Vira constante única no SDK;
  mudar o valor não muda o desenho.

### 7. Regras de negócio propostas (numeração a definir: RN-PLT-xx)
- **RN-PLT-01** Entidade pré-criada (`protegida`) não se apaga nem se renomeia.
- **RN-PLT-02** Só Master e Administrador criam entidade, editam rascunho, publicam e desativam versão.
- **RN-PLT-03** Versão publicada é imutável; mudança no modelo é versão nova da mesma entidade.
- **RN-PLT-04** No máximo um rascunho por entidade; rascunho não se liga a integração.
- **RN-PLT-05** A integração troca de versão só com Testar conexão `ok` na mesma versão e hash, dentro da validade.
- **RN-PLT-06** Versão só é desativada quando nenhuma integração a usa.
- **RN-PLT-07** Registro de entidade criada pelo usuário fica no depósito, sem efeito em pedido, faturamento, fiscal ou FDV.

### 8. Permissões nas telas (IN1 a IN3)
- **IN1:** a chave aparece só ao gerar ou trocar; depois, nunca inteira.
- **IN3:** Analista vê Entidades, Visualizar log, Baixar documentação, Atualizar e Testar conexão; Administrador e Master,
  tudo. Toda rota confere perfil, tenant e licença do módulo (regra 6).

## Exceção à regra 5 (tabela global)
`plataforma.entidade` e `plataforma.entidade_versao` são a lista única da plataforma, iguais para todos os tenants, e
**não têm `tenant_id`**. Mantêm `id`, `created_at`, `updated_at`, `deleted_at` e `external_id`; a RLS fica **ligada**
com política só de `SELECT USING (true)`; nenhum papel do app tem INSERT, UPDATE ou DELETE: a escrita é só pelas funções
`SECURITY DEFINER` do `macuxierp_config` (seção 1, item 7). A exceção é só essa; dado de tenant nunca entra nelas.

## Mapeamento dos 13 valores de `entidade_hub`
| `entidade_hub` | Entidade pré-criada | Observação |
|---|---|---|
| `filial` | Filiais | |
| `vendedor` | Vendedores | projeção do usuário (ADR 0025) |
| `catalogo_no` | Árvore do catálogo | depende de Produtos; contração da T-0146 no código da T-0166 (CT1) |
| `forma_pagamento` | Formas de pagamento | |
| `prazo_pagamento` | Prazos de pagamento | |
| `produto` | Produtos | |
| `produto_unidade` | Unidades do produto | |
| `preco` | Preços | |
| `estoque` | Estoque | |
| `cliente` | Clientes | |
| `cliente_endereco` | Endereços do cliente | |
| `titulo` | — (proposta) | fora das 11: é dado do financeiro, só saída, F4 (T-0016); sem contrato hoje |
| `nota` | — (proposta) | fora das 11: nasce do faturamento/fiscal, só saída, F4; sem contrato hoje |

Proposta para `titulo` e `nota`: **não entram como entidade agora**. Seguem aceitos no domínio e no array enquanto ele
existir (credencial antiga), mas sem ligação nem envio, como hoje. Quando a F4 tiver o contrato, entram como entidades
pré-criadas protegidas com origem no módulo dono e **sem entrada pela `/entrada`** (não é cadastro do cliente).

## Compatibilidade
- **`/entrada`:** payloads, rotas e chaves de hoje seguem. Credencial gravada antes vira ligações na v1 das entidades que
  a carga dela aceita. Rota nova só `/esquema` (aditiva).
- **Envio ao Hub:** o worker passa a ler a ligação, com o mesmo conjunto de entidades e a mesma ordem (RN-INF-02); o
  contrato do Hub não muda. O array convive uma versão (seção 2, item 3).
- **Conectores:** precisam de versão nova só para reportar o esquema; sem ela, os lotes seguem e só a troca de versão
  fica bloqueada.

## Alternativas descartadas
- **Entidade nova a cada mudança (caminho A):** cada campo novo criaria "Produtos 2, 3…" global para todos os tenants,
  exigiria reapontar integração por integração e partiria histórico, log, cursor e depósito. Rejeitada pelo Alexandre
  ("EI2 versão").
- **Editar o modelo da entidade em uso:** fere "uma entidade nunca pode ser trocada em produção".
- **Conexão direta do ERP no banco do cliente para conferir tabelas:** segredo do banco do cliente no ERP, abertura de
  rede, risco de LGPD e contrário à ADR 0014 (o cliente envia, o ERP não busca).
- **Entidade por tenant:** a lista é da plataforma (pedido do Alexandre: "pré criadas em um menu ... dentro do menu
  plataforma"); por tenant duplicaria as 11 em cada empresa.
- **Entidade do usuário mexendo no domínio (colunas dinâmicas):** quebra a tipagem por Zod e a regra 2; fica no depósito.

## Consequências
- Banco-dados (próxima livre: 0109): entidade e versão com trigger e semente, ligações, `teste_conexao`, funções
  `portal_*` (inclui `portal_estado` e 0088), `entrada_esquema`, depósito e `*.db.test` (previsão do dono, +15%: 590 min).
- Engenheiro-software: contratos no core e no SDK (modelo do Zod, hash, validade), rotas da Plataforma › Entidades,
  `/esquema`, troca de versão com 422 e worker lendo a ligação (485 min, +15%).
- Módulos `cadastros` e `integracao-fdv`: carga e envio pela ligação; engenheiro-apps: menu Entidades e seletor de versão.
- Risco: a migração do array para a ligação mexe na saída ao FDV em produção; por isso a convivência de uma versão e o
  teste de não regressão do envio antes de tirar o array.
