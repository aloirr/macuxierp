# ADR 0024 — "Copiar chave" nas chaves de integração do /config

- **Status:** Proposta (30/11/2026). Decisões do Alexandre já tomadas; vira Aceita com a RN-CORE-42 no doc 03.
- **Data:** 30/11/2026, 15h40 (Manaus)
- **Dono:** engenheiro-software
- **Tarefa:** T-0143 (v0.3.39). Banco: migração 0095 (banco-dados). API: etapa 3 (`/entrada`) e etapa 4 (FDV).
- **Origem:** decisões do Alexandre (30/11/2026, literais): "K1 sim"; por volta de 09h57, "K2 a / V1 b". K2 a = cifrar com a `MACUXIERP_CHAVE_INTEGRACAO` que já existe, com subchave por finalidade, sem segredo novo e sem mexer no `.env`. V1 b = entrava na v0.3.36; por ordem de 30/11, por volta de 15h15, a T-0143 passou para a v0.3.39.
- **Altera:** a ADR 0014 §4 (a chave da `/entrada` deixa de ficar só como HMAC: ganha também o cifrado para a cópia) e a ADR 0013 §2 (a chave do FDV, já cifrada, passa a ser legível pelo portal, só pela função de copiar).
- **Relacionadas:** ADR 0005 (cifra de campo), ADR 0012 (portal /config, perfis da T-0140-B), ADR 0003 (uma API por VM).

## Contexto
O /config mostra cada chave de integração uma vez só, na criação. Quem perde a chave precisa trocá-la, e a troca derruba o conector do cliente até ele receber a chave nova. O pedido: o perfil Administração do /config pode copiar a chave ativa de novo, depois de confirmar a própria senha.
Há duas chaves:
- **Sistema do cliente → ERP** (`/entrada/v1`, `cadastros.entrada_credencial`, migração 0071): hoje o banco guarda só o HMAC-SHA256(pepper, chave) e o prefixo. Não dá para devolver a chave.
- **ERP → Macuxi FDV** (`integracao_fdv.credencial`, migração 0007): a chave já é guardada cifrada (AES-256-GCM, `MACUXIERP_CHAVE_INTEGRACAO` crua, versão 1, AAD = `tenant_id`), porque o worker precisa dela para falar com o Hub.

## Decisão

### 1. Quem copia e por onde
1. Só o perfil **Administração** do /config (`superadmin`). O perfil Consulta (`consulta_equipe`) recebe 403. O BKO não tem chave de integração e não copia nada.
2. Rotas (relativas a `/v1/plataforma`), só `POST`, com a senha no corpo; nada em GET, URL ou consulta; sem `Idempotency-Key`:
   - `POST /empresas/:id/entrada/credencial/copiar`, corpo `{ conector_id, senha }`, ação `plataforma.cadastros.entrada`;
   - `POST /empresas/:id/integracao-fdv/credencial/copiar`, corpo `{ senha }`, ação `plataforma.integracao_fdv.configurar`.
   Os caminhos ficam no SDK: `CAMINHOS_ENTRADA_PLATAFORMA.copiar` entrou com a rota (etapa 3). `CAMINHOS_INTEGRACAO_FDV_PLATAFORMA.copiar` (`/empresas/:id/integracao-fdv/credencial/copiar`) **não** entra antes da rota: com a chave no SDK e sem a rota, caem o `tests/integracao/plataforma/isolamento.db.test.ts` (chave do SDK sem método no mapa e sem rota no plugin) e o `tests/integracao/rotas/contrato-caminhos.db.test.ts` (caminho do SDK sem rota na API). Ordem: (a) a rota do FDV com o caminho literal e, no mesmo intervalo, `copiar: 'POST'` no `METODO` e no `PENDENTE_NO_SDK` do teste de isolamento (agente `testes`), como foi com `ligacoes`; (b) a chave no SDK, igual ao literal; (c) o módulo troca o literal pela chave do SDK e o teste tira o pendente. Andamento: (a) feito no #1229 (`bc9cfdc`); (b) feito na T-0143 (`engenheiro-software`, 30/11/2026); (c) pendente (`modulo-integracao-fdv` e `testes`).
3. Resposta `200 { chave }` (`ChaveIntegracaoCopiada` do SDK), com `cache-control: no-store`. A tela copia para a área de transferência e não guarda o valor.

### 2. Armazenamento cifrado e subchave por finalidade
1. **Subchave** (`derivarSubchave` em `packages/platform-sdk/src/cifra.ts`): HKDF-SHA256 (RFC 5869), com a `MACUXIERP_CHAVE_INTEGRACAO` como IKM, o sal fixo `macuxierp/subchave` e a finalidade em utf8 como `info`, 32 bytes. Lista fechada `FINALIDADES_SUBCHAVE`; hoje só `entrada.credencial.copia@v1`. Finalidade nova = linha na lista + ADR. O texto da finalidade nunca muda depois de haver dado cifrado com ele: mudar exige `@v2` e recifrar. Um teste fixa o valor derivado de uma chave conhecida.
2. **Cifra:** `cifrarCampo` (ADR 0005): AES-256-GCM, nonce novo de 12 bytes, AAD = `tenant_id` da empresa alvo, formato `nonce(12) + cifrado + tag(16)`.
3. **`/entrada`:** coluna nova `chave_cifrada` em `cadastros.entrada_credencial`, cifrada com a subchave `entrada.credencial.copia@v1`. O HMAC continua sendo a única forma de autenticar; o cifrado serve só para a cópia.
4. **FDV:** reaproveita a `integracao_fdv.credencial.chave_cifrada` que já existe, **sem coluna nova e sem recifrar**. Ela segue com a chave mestra crua (versão 1), porque o worker a abre assim (`apps/worker/src/credencial.ts`). Mover o FDV para a subchave exigiria recifrar todas as credenciais e mudar o worker na mesma versão; fica fora desta ADR.
5. **Sem chave mestra no servidor** (`MACUXIERP_CHAVE_INTEGRACAO` ausente): copiar responde 503 `INDISPONIVEL`. Criar ou trocar a chave da `/entrada` continua funcionando (só com o pepper, como hoje), mas grava o cifrado nulo. Essa chave cai no 422 abaixo até a próxima troca com a chave mestra presente.
6. **Chave criada antes da regra** (cifrado nulo): 422 `RN-CORE-42` com "Troque uma vez para poder copiar depois." (`erroChaveSemCopia` do SDK). Só acontece na `/entrada`; a credencial ativa do FDV sempre tem o cifrado. O mesmo 422 vale, **nas duas rotas**, para o cifrado ilegível (não abre com a chave mestra atual, porque a do servidor mudou, ou foi adulterado) e para a versão de chave mestra desconhecida: só trocar resolve, e a transação desfaz a auditoria. As duas rotas usam a mesma função do SDK, `abrirChaveCopiada` (`copiar-chave.ts`), que recebe a finalidade por parâmetro (`FINALIDADE_COPIA_ENTRADA` na `/entrada`; `CHAVE_MESTRA_CRUA` no FDV). A decifra que falha emite um `warn` só com `tenant_id` e `request_id`, sem a chave, o cifrado nem a mensagem da cifra.
8. **AAD com o tenant em minúsculas** (`aadDoTenant` do SDK): o `:id` da rota pode chegar em maiúsculas (o UUID é aceito nos dois formatos). A `/entrada` cifra e o `abrirChaveCopiada` decifra com o tenant em minúsculas, para a cópia abrir qualquer que seja o formato da URL. O FDV herda pela mesma função ao abrir. Ao gravar, o `PUT /credencial` do FDV cifra hoje com o `:id` como veio; ele passa a usar `aadDoTenant` (pedido ao `modulo-integracao-fdv`), que é também o AAD com que o worker abre (o `tenant_id` lido do banco sai em minúsculas).
7. **Trocar e revogar anulam o cifrado na mesma transação.** Na `/entrada`, trocar, revogar ou excluir (`deleted_at`) anulam. No FDV, só trocar (`substituida_em`) anula: o `deleted_at` da credencial do FDV **não** anula o cifrado, porque a CHECK `credencial_chave_so_da_substituida` da 0007 só deixa o cifrado nulo com `substituida_em` preenchido. A credencial excluída também não é copiada: a função `..._copiar` lê só a ativa (`deleted_at IS NULL`). Antes, a substituída ficava com o cifrado; ninguém o lia (o worker só lê a ativa). A anulação é feita por gatilho na própria linha, para valer em todo caminho, inclusive no invólucro do rollback.

### 3. Confirmação da senha: a bandeira `confirmarSenha`
A rota de plataforma declara `confirmarSenha: true` (`RotaPlataformaUnica` do SDK). O `definirPluginPlataforma` aceita a bandeira só em POST de transação única, sem `Idempotency-Key` e sem multipart. A apps/api (`apps/api/src/plataforma/confirmar-senha.ts` e `rotas.ts`) aplica esta ordem:
1. anti-CSRF (403 `ORIGEM_RECUSADA`);
2. sessão do /config (401 `NAO_AUTENTICADO`);
3. troca de senha pendente (403 `TROCAR_SENHA`);
4. perfil: Consulta → 403 `PERFIL_SEM_PERMISSAO`. A Consulta não gasta o limite nem chega ao argon2;
5. senha ausente, vazia ou longa demais → 400 `VALIDACAO` em `campos.senha` ("Senha incorreta."). Não conta no limite;
6. **limite**: 5 tentativas (certas ou erradas) por `superadmin_id` a cada 15 min (`LIMITE_CONFIRMAR_SENHA`). A 6ª responde 429 `MUITAS_TENTATIVAS` com `Retry-After`, sem conferir a senha. Assim, quem tem uma sessão roubada não testa senhas à vontade. O contador fica em memória, por processo (ADR 0003), e reiniciar a API zera a janela;
7. transação de plataforma: a senha é conferida com argon2 contra a `plataforma.superadmin_senha_atual()`. Se errada, 400 `VALIDACAO` com o mesmo texto, e a transação é desfeita. **Não conta como falha de login:** não chama `superadmin_registrar_falha`, não trava a conta e não entra no limite por IP do login;
8. corpo da rota (Zod, **sem a senha**: `separarSenhaDoCorpo`) → `executar` → função `..._copiar` do banco;
9. no `executar`: 503 sem chave mestra; 422 `RN-CORE-42` sem cifrado, com cifrado ilegível ou de versão desconhecida (§2.6); sem credencial ativa, 404 na `/entrada` (P0002) e **409 no FDV** (`MXI01`, `MENSAGEM_SEM_CREDENCIAL_FDV`), o mesmo código das outras rotas do FDV que exigem a credencial (testar, carga, retomar);
10. resposta com `cache-control: no-store` (`CABECALHOS_CONFIRMAR_SENHA`).

Na prática, a ordem pedida (401 → 403 → 400 → 429) vale assim: dentro da janela, a senha errada é 400; esgotadas as 5 tentativas, até a certa recebe 429.
A senha nunca vai a log, erro, auditoria, `Idempotency-Key` ou resposta, e não chega ao `executar`. A chave copiada nunca vai a log, URL nem resposta guardada.

**Adendo (30/11/2026, T-0143, migração 0105): confirmação recusada auditada.** A senha errada (passo 7) e o limite esgotado (passo 6) gravam `plataforma.superadmin.confirmar_senha_recusada` no tenant de referência pela `plataforma.superadmin_confirmar_senha_recusada(p_motivo, p_acao, p_request_id)`, com `motivo` `senha` ou `limite` e `acao` = a ação da rota que pediu a confirmação (`RotaPlataforma.acao`, por exemplo `plataforma.cadastros.entrada`). A gravação usa uma transação de plataforma **própria e curta** (`executarPlataforma`, a mesma sessão; `auditarRecusa` em `apps/api/src/plataforma/confirmar-senha.ts`): no 400, aberta **depois do rollback** da transação da rota, que o 400 desfaz; no 429, já no `preparar`. Se a gravação falhar, a API registra um `warn` com o motivo, a ação e o SQLSTATE, sem dado pessoal, e a resposta 400 ou 429 sai igual. Senha ausente ou malformada (passo 5) não é tentativa e não é auditada. Os parâmetros são só esses três (`parametrosSenhaRecusada` do SDK): nunca a senha, o hash, o IP ou o e-mail.

### 4. Auditoria
Cada cópia bem-sucedida é auditada pela função `..._copiar`, na mesma transação, com `plataforma.auditar_superadmin`: autor (`superadmin_id`), empresa alvo, instante, `request_id` e o identificador da credencial. **Nunca o valor da chave**, nem o cifrado, nem o prefixo. Ações novas de auditoria: `cadastros.entrada.credencial.copiar` e `integracao-fdv.credencial.copiar` (com hífen, como o id do módulo; decisão R-20261130-160550). O rótulo delas na lista de auditoria do /config (`modules/core/web/listas.ts`) é pedido ao `modulo-core`. A cópia recusada (422, 503) não é auditada: a função não devolve o cifrado e a transação é desfeita. A senha errada e o limite esgotado são auditados à parte (adendo do §3, 0105).

### 5. Contrato do banco (migração 0095, banco-dados)
Tudo reexecutável, no padrão da 0071. Nomes e assinaturas fixos; o corpo é do banco-dados.

**`/entrada` (`cadastros`):**
1. Colunas em `cadastros.entrada_credencial`:
   - `chave_cifrada bytea NULL`, `CONSTRAINT entrada_credencial_chave_cifrada_check CHECK (chave_cifrada IS NULL OR length(chave_cifrada) > 28)`;
   - `chave_mestra_versao integer NOT NULL DEFAULT 1`, `CHECK (chave_mestra_versao >= 1)`;
   - `CONSTRAINT entrada_credencial_cifrada_so_da_ativa CHECK (chave_cifrada IS NULL OR (substituida_em IS NULL AND revogada_em IS NULL AND deleted_at IS NULL))`.
   As linhas que já existem ficam com `chave_cifrada` nula (cópia = 422 até a próxima troca).
2. Gatilhos em `cadastros.entrada_credencial`:
   - `cadastros.entrada_cifrada_so_anula()`, `BEFORE UPDATE OF chave_cifrada`: recusa (42501) qualquer valor novo não nulo. O cifrado nasce no INSERT e só pode ser anulado;
   - `cadastros.entrada_cifrada_anula_ao_sair()`, `BEFORE UPDATE OF substituida_em, revogada_em, deleted_at`: com qualquer um deles não nulo, `NEW.chave_cifrada := NULL`.
3. `cadastros.portal_entrada_credencial_definir(p_tenant uuid, p_conector_id text, p_chave_hmac bytea, p_chave_prefixo text, p_chave_cifrada bytea, p_chave_mestra_versao integer, p_request_id text) RETURNS jsonb`: a de hoje, mais o cifrado. `p_chave_cifrada` pode ser NULL (servidor sem chave mestra); se não nulo, precisa ter mais de 28 bytes (23514 `cifrado_invalido`). `p_chave_mestra_versao` NULL vira 1. A anterior é anulada pelo gatilho ao ganhar `substituida_em`. Retorno, erros e auditoria iguais aos da 0071.
4. **Invólucro do rollback:** a assinatura antiga `cadastros.portal_entrada_credencial_definir(uuid, text, bytea, text, text)` continua existindo e chama a nova com `p_chave_cifrada = NULL` e `p_chave_mestra_versao = 1`. A API anterior segue funcionando depois da 0095 (só sem cópia).
5. `cadastros.portal_entrada_credencial_revogar(uuid, text, text)`: sem mudança de assinatura; o gatilho anula o cifrado.
6. `cadastros.portal_entrada_credencial_copiar(p_tenant uuid, p_conector_id text, p_request_id text) RETURNS TABLE (conector_id text, chave_cifrada bytea, chave_mestra_versao integer)`, `SECURITY DEFINER`, `SET search_path = pg_catalog, pg_temp`:
   - confere `plataforma.exigir_superadmin()` (MXS01; MXS13 para Consulta) e `plataforma.portal_empresa_licenciada(p_tenant, 'cadastros')` (MXC04);
   - lê a credencial ativa do `p_conector_id` na empresa com `FOR SHARE`. Sem ela, P0002;
   - com o cifrado não nulo, audita `cadastros.entrada.credencial.copiar` (entidade `entrada_credencial`, id da credencial, antes NULL, depois `{conector_id}`, `p_request_id`) e devolve a linha;
   - com o cifrado nulo, devolve a linha com `chave_cifrada` NULL **sem auditar** (a API responde 422 `RN-CORE-42`).

**FDV (`integracao_fdv`):**
7. Gatilho `integracao_fdv.credencial_anula_ao_sair()`, `BEFORE UPDATE OF substituida_em` em `integracao_fdv.credencial`: com `substituida_em` não nulo, `NEW.chave_cifrada := NULL`. A CHECK `credencial_chave_so_da_substituida` da 0007 já permite isso. Ajuste único: `UPDATE integracao_fdv.credencial SET chave_cifrada = NULL WHERE chave_cifrada IS NOT NULL AND substituida_em IS NOT NULL` (o gatilho `credencial_chave_so_anula` deixa).
8. `integracao_fdv.portal_credencial_copiar(p_tenant uuid, p_request_id text) RETURNS TABLE (credencial_id uuid, chave_cifrada bytea, chave_mestra_versao integer)`, `SECURITY DEFINER`, `SET search_path = pg_catalog, pg_temp`:
   - confere `plataforma.exigir_superadmin()` e `integracao_fdv.portal_empresa(p_tenant, false)`, a mesma visibilidade da leitura do portal;
   - lê a credencial ativa (`substituida_em IS NULL AND deleted_at IS NULL`) com `FOR SHARE`. Sem ela, `MXI01` (409 `MENSAGEM_SEM_CREDENCIAL_FDV`, como as outras ações que exigem a credencial);
   - audita `integracao-fdv.credencial.copiar` (com hífen, decisão R-20261130-160550; entidade `credencial`, id, depois `{conector_id, ambiente}`, `p_request_id`) e devolve a linha.
   `integracao_fdv.portal_credencial_definir` não muda.

**Privilégios:**
9. `REVOKE ALL ... FROM PUBLIC` nas funções e gatilhos novos e na nova `..._definir`. `GRANT EXECUTE` só a `macuxierp_config` em `cadastros.portal_entrada_credencial_definir(uuid, text, bytea, text, bytea, integer, text)`, `cadastros.portal_entrada_credencial_copiar(uuid, text, text)` e `integracao_fdv.portal_credencial_copiar(uuid, text)`. O invólucro de 5 argumentos mantém o GRANT da 0071.
10. **Nenhum papel lê o cifrado direto da tabela.** `macuxierp_config` não tem privilégio de tabela em `cadastros.entrada_credencial` nem em `integracao_fdv.credencial`: lê o cifrado só pelas funções `..._copiar`. O `GRANT SELECT (...)` de coluna do `macuxierp_app` na `entrada_credencial` (0071) **não** ganha `chave_cifrada` nem `chave_mestra_versao`. O worker segue sem acesso à `entrada_credencial` e com o acesso que já tem à `integracao_fdv.credencial`.
11. Teste `db/testes/entrada-copiar-0095.db.test.ts`, com `has_column_privilege` e `has_function_privilege`:
    - `macuxierp_app`, `macuxierp_config` e `macuxierp_worker` sem SELECT em `cadastros.entrada_credencial.chave_cifrada`;
    - `macuxierp_app` e `macuxierp_config` sem SELECT em `integracao_fdv.credencial.chave_cifrada`;
    - as funções `..._copiar` executáveis só por `macuxierp_config`; a Consulta recebe MXS13;
    - trocar e revogar anulam o cifrado na mesma transação;
    - a auditoria da cópia sai sem o valor (nem cifrado, nem prefixo);
    - cifrado nulo = linha devolvida e nenhuma auditoria;
    - o invólucro de 5 argumentos grava com o cifrado nulo.

### 6. RN-CORE-42 (texto proposto para o doc 03, o gerente-projetos registra)
> **RN-CORE-42** Copiar chave de integração (v0.3.39, T-0143, ADR 0024; Alexandre, 30/11/2026, literal: "K1 sim" e "K2 a / V1 b"). No /config, toda chave de integração (Sistema do cliente → ERP e ERP → Macuxi FDV) tem o botão "Copiar chave". Só o perfil Administração copia, e só depois de confirmar a própria senha. A senha errada não conta como falha de login. São no máximo 5 tentativas por pessoa a cada 15 min; passou disso, "Muitas tentativas" com o tempo de espera. A chave fica guardada cifrada com a chave do servidor, nunca aparece em log, endereço ou resposta guardada, e cada cópia fica na auditoria com quem e quando, sem o valor. Trocar ou revogar a chave apaga a cópia guardada da anterior na hora. Chave criada antes desta regra não tem cópia: "Troque uma vez para poder copiar depois.".

## Consequências
- A chave da `/entrada` passa a existir em forma recuperável no banco, cifrada. Quem vazar o banco sem o secret do servidor não abre nada. Quem tiver os dois abre (o FDV já era assim desde a 0007). A subchave por finalidade impede que um cifrado da `/entrada` abra como credencial do FDV, e o contrário.
- Mudança aditiva no contrato HTTP: rotas novas, nenhuma muda. Sem evento de domínio.
- A 0095 e a API saem na mesma versão. O invólucro de 5 argumentos garante o rollback da API sem desfazer a migração.
- O argon2 da confirmação roda dentro da transação curta da rota, como na troca de senha do /config: uma conexão a mais por alguns milissegundos, no máximo 5 vezes por pessoa a cada 15 min.
- O limite em memória vale por processo. Com mais de uma API (fora da ADR 0003), o limite passa a ser por processo e precisará ir ao banco.

## Referências
ADR 0003 · ADR 0005 · ADR 0012 · ADR 0013 §2 · ADR 0014 §4 · RN-CORE-42 · `packages/platform-sdk/src/{cifra,confirmar-senha,copiar-chave,plataforma-rotas}.ts` · `apps/api/src/plataforma/{confirmar-senha,rotas}.ts` · `apps/api/src/entrada/portal.ts` · `modules/integracao-fdv/api/plataforma.ts` · `apps/worker/src/credencial.ts` · migrações 0007, 0071, 0095 e 0105.
