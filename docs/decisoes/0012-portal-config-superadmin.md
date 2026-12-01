# ADR 0012 — Portal de configuração (`/config`) e superadmin de plataforma

- **Status:** proposta
- **Data:** 23/11/2026 (Manaus)
- **Dono:** engenheiro-software
- **Tarefa:** T-0050, etapa E1 da v0.3.0 (caminho crítico): libera o banco-dados (E2, migração 0033) e o modulo-core (E3)
- **Base:** decisões do PO e do Alexandre de 22 e 23/11/2026 retransmitidas pelo gerente-projetos (portal em `/config` no mesmo domínio, com login, sessão e cookie próprios; superadmin como identidade de plataforma, fora dos tenants, sem impersonação; MFA/TOTP na versão seguinte; 1º superadmin pelo `operador.sh`); `CLAUDE.md` (regras 1, 3, 5, 6, 8 e 9); RN-CORE-01, RN-CORE-02 e RN-CORE-09 (`docs/produto/03`); RF-CAD-11 (`docs/produto/02`); desenho T-0002 (D1, D2, D12); `db/migrations/0002_plataforma.sql` (`plataforma.tenant`, `tenant_modulo`, `usuario`, `sessao`, `auditoria`, `tenant_por_slug`); `scripts/deploy/producao/operador.sh` e `empresa.mjs` (`criar-empresa`, T-0024); `scripts/plataforma/licenca.mjs` (D12).
- **Emendada em:** 26/11 (§6), 27/11 (§1-A), 28/11 (§7-A: TOTP obrigatório e papel `macuxierp_config` com login próprio, T-0090), 30/11 (§1-B: perfis e gestão da equipe pelo Acesso, T-0140-B), 01/12 (§2-A: menu único, o portal dentro da casca do BKO, T-0159), 01/12 (§2-B: avatar e perfil do BKO, T-0159), 01/12 (§2-C: portal sem sessão do BKO, T-0159, regressão v0.3.40) e 01/12 (§1-C, proposta: perfis Master, Administrador e Analista, e-mail editável e senha temporária por e-mail, T-0165).
- **Muda:** o D12 da T-0002 (licença só pelo script do operador) ganha um segundo caminho, o portal, com a mesma auditoria. O script continua valendo.

## Contexto
Hoje a Macuxi cria empresa, liga módulo e gera o 1º administrador só pelo terminal da VM (`operador.sh criar-empresa`, `licenca.mjs`). Na v0.3.0 o Alexandre quer isso numa tela, no mesmo domínio do ERP, sem dar a ninguém acesso de empresa para fazê-lo. O ERP não tem hoje identidade fora de tenant: todo usuário mora em `plataforma.usuario` com `tenant_id` e perfil, e toda rota passa por perfil → tenant → licença (RN-CORE-02) dentro de `comTenant` (RLS).

Junto, entra o perfil "analista de implantação" (RN-CORE-09), que muda a lista de perfis da RN-CORE-01.

## Opções
- (a) **Superadmin como perfil de tenant** (ex.: usuário `superadmin` no tenant de referência, com `BYPASSRLS` ou política global). Mistura identidade de plataforma com a de empresa, abre caminho para impersonação e para ler dado de negócio de todos os tenants. Descartada.
- (b) **Superadmin como identidade de plataforma**, tabelas próprias, cookie próprio, rotas `/v1/plataforma/*` fora do `/v1/<modulo>`, e acesso entre tenants só por funções SECURITY DEFINER de lista fechada. Escolhida.
- (c) Portal em outro domínio/serviço. Mais isolamento, mas outro deploy, outro certificado e outra publicação na VM (ADR 0003). Fica como evolução, se o risco pedir.

## Decisão
**Opção (b).**

### 1. Identidade e sessão de plataforma (desenho para o banco-dados, migração 0033)
As duas tabelas seguem a regra 5. Como não pertencem a tenant, o `tenant_id` é sempre o **tenant de referência** (`plataforma.tenant_referencia()`, D9), com `CHECK (tenant_id = plataforma.tenant_referencia())`. RLS ligado, **sem GRANT para `macuxierp_app`, `macuxierp_worker`, `macuxierp_leitura` ou `macuxierp_config`**: só as funções da seção 4 (donas das tabelas) leem e escrevem. A 0033 deixou a RLS sem FORCE e com a política `isolamento_tenant` da regra 5 (o FORCE cegaria as funções donas no DBaaS sem superusuário); a proteção é a falta de privilégio.

`plataforma.superadmin`

| Coluna | Tipo | Regra |
|---|---|---|
| `id` | uuid PK | `gen_random_uuid()` |
| `tenant_id` | uuid NOT NULL | = tenant de referência (CHECK) |
| `email` | text NOT NULL | normalizado como `plataforma.usuario.email` (CHECK igual); único entre os não excluídos |
| `nome` | text NOT NULL | 2 a 80 |
| `senha_hash` | text NOT NULL | `LIKE '$argon2id$%'` (mesmos parâmetros da API, `ARGON2_PADRAO`) |
| `deve_trocar_senha` | boolean NOT NULL DEFAULT true | a senha do `operador.sh` é provisória |
| `ativo` | boolean NOT NULL DEFAULT true | |
| `falhas_login` | integer NOT NULL DEFAULT 0 | `>= 0` |
| `bloqueado_ate` | timestamptz | trava da seção 6 |
| `ultimo_acesso_em` | timestamptz | |
| `senha_trocada_em` | timestamptz | revoga as sessões abertas antes |
| `created_at`, `updated_at`, `deleted_at` | timestamptz | regra 5 |
| `external_id` | text ≤ 64 | regra 5 (sem uso hoje) |

`plataforma.sessao_superadmin`

| Coluna | Tipo | Regra |
|---|---|---|
| `id` | uuid PK | é o `sessao_id` da `SessaoPlataforma` |
| `tenant_id` | uuid NOT NULL | = tenant de referência (CHECK) |
| `superadmin_id` | uuid NOT NULL | FK `plataforma.superadmin(id)` |
| `token_hash` | `plataforma.sha256_hex` NOT NULL UNIQUE | só o SHA-256 do token opaco; o token em claro só existe no cookie |
| `expira_em` | timestamptz NOT NULL | absoluta: 8 h depois do login |
| `ultimo_uso_em` | timestamptz NOT NULL | ociosidade: vence 30 min sem uso |
| `revogada_em` | timestamptz | sair, troca de senha, desativação |
| `created_at`, `updated_at`, `deleted_at` | timestamptz | regra 5 |
| `external_id` | text ≤ 64 | regra 5 |

A sessão vencida ou revogada é apagada pela rotina de limpeza depois de 30 dias (só ids e datas; sem IP nem agente do navegador, que seriam dado pessoal).

**Auditoria:** `plataforma.auditoria` ganha a coluna `superadmin_id uuid` (FK para `plataforma.superadmin`), com `CHECK (usuario_id IS NULL OR superadmin_id IS NULL)`. A linha do portal grava `tenant_id` = empresa **alvo**, `usuario_id` nulo e `superadmin_id` do autor. Login, falha, troca de senha e saída do superadmin vão com o tenant de referência. Nunca entram nome da empresa, e-mail, nome de pessoa, senha nem hash: o `depois` leva slug, módulos, situação, motivo e ids (o `semSegredos` do SDK continua valendo).

**Perfil `analista_implantacao` (RN-CORE-01 e RN-CORE-09):** o CHECK de `plataforma.usuario.perfil` (0002) **só passa a aceitar o valor na 0033**. Por isso o perfil **não entra no PR da E1**: ele entra em `PERFIS`, `ROTULOS_PERFIL` e na matriz `PERMISSOES` (só `cadastros.ver` e `cadastros.carga.executar`) num **PR casado** com a migração 0033 (banco-dados) e com os ajustes dos testes que percorrem `PERFIS` ou fixam a lista de perfis: `modules/core/api/rotas.test.ts:116` e `modules/core/web/web.test.ts:34` (modulo-core), `tests/integracao/rn/rn-core.test.ts:14` e `tests/integracao/rotas/autorizacao-rotas.test.ts:206` (testes). Até esse PR, o SDK tem só os 6 perfis atuais e nenhum módulo oferece o perfil na tela. Os contratos e portas do portal (`portal-config.ts`, `plataforma-rotas.ts`) não dependem do perfil novo.

### 2. Portal `/config`, cookie e rotas
- **Web:** `/config` na apps/web, no mesmo domínio (`erp.macuxifdv.com.br`), com shell próprio, sem o menu do BKO e sem o `EuResposta` do tenant. Login em `/config/entrar` (e-mail e senha; sem slug de empresa).
- **Cookie:** `macuxierp_config` (`COOKIE_CONFIG` do SDK), token opaco de 32 bytes aleatórios (base64url), `HttpOnly`, `Secure`, `SameSite=Strict`. Na API, `Path=/v1/plataforma`. Na apps/web (BFF), o cookie guardado pelo shell tem `Path=/config` e nome próprio, distinto do cookie do BKO. Nunca é aceito em `/v1/<modulo>` nem em `/v1/auth/*`; o JWT do tenant nunca é aceito em `/v1/plataforma/*`. Sem refresh: venceu (8 h ou 30 min ocioso), entra de novo.
- **CSRF:** além do `SameSite=Strict`, toda escrita em `/v1/plataforma/*` exige o cabeçalho `x-macuxierp-config: 1` (o navegador não manda em formulário de outro site).
- **Rotas da apps/api (engenheiro-software):** `POST /v1/plataforma/auth/entrar` (`EntrarPlataformaEntrada` → `SessaoPlataformaResposta` + cookie), `POST /auth/sair` (204, revoga), `GET /auth/eu` (`EuPlataforma`), `POST /auth/senha` (`TrocarSenhaPlataformaEntrada`, 204, revoga as outras sessões). Enquanto `deve_trocar_senha`, só `eu`, `senha` e `sair` respondem; o resto é 403 `TROCAR_SENHA`.
- **Rotas de empresa (plugin de plataforma do modulo-core, `definirPluginPlataforma`):**

| Método e caminho (`/v1/plataforma`) | Ação | Entrada → saída |
|---|---|---|
| `GET /empresas` | `plataforma.empresa.ver` | `ConsultaLista` → `paginaDe(EmpresaPlataforma)` (busca por slug) |
| `GET /empresas/:id` | `plataforma.empresa.ver` | → `EmpresaPlataforma` |
| `POST /empresas` (Idempotency-Key obrigatória) | `plataforma.empresa.criar` | `CriarEmpresaEntrada` → 201 `EmpresaPlataforma` (só o core ligado) |
| `PUT /empresas/:id/modulos` | `plataforma.modulos.alterar` | `AlterarModulosEntrada` → `EmpresaPlataforma`; 422 `RN-CORE-02` pelo `conferirModulosPlataforma` |
| `POST /empresas/:id/primeiro-admin` (Idempotency-Key obrigatória) | `plataforma.admin.criar` | `PrimeiroAdminEntrada` → 201 `PrimeiroAdminResposta` + `CABECALHOS_SENHA_PROVISORIA`; 409 se a empresa já tem administrador |
| `POST /empresas/:id/primeiro-admin/senha` | `plataforma.admin.redefinir_senha` | → `PrimeiroAdminResposta` + `CABECALHOS_SENHA_PROVISORIA`; zera falhas e trava e revoga as sessões desse administrador |
| `PUT /empresas/:id/situacao` | `plataforma.empresa.situacao` | `SituacaoEmpresaEntrada` → `EmpresaPlataforma` |

  A senha provisória (16 caracteres, `gerarSenhaProvisoria` do domain do core) aparece só na resposta, uma vez; a idempotência **não guarda** o corpo dessas respostas (o reenvio da mesma chave devolve 409, nunca a senha de novo). O "1º admin" é o administrador mais antigo e ativo da empresa (o `primeiro_admin` do `EmpresaPlataforma`, só id, ativo e bloqueado).
- **Ordem de checagem (`executarPlataforma` do SDK):** sessão de superadmin válida (401) → transação de plataforma (`BancoPlataforma.comPlataforma`) → função SECURITY DEFINER que revalida a sessão. **Sem perfil e sem licença de tenant**: o superadmin não tem perfil de empresa. O `ContextoRota` dos módulos não muda.
- **Suspender:** `situacao = 'suspenso'` bloqueia o login (o `tenant_por_slug` já filtra `ativo`), revoga as sessões de refresh do tenant na mesma transação e para as agendas (`tenants_ativos`). Trabalhos fiscais já na fila (retorno de lote, evento) terminam: nota em voo nunca fica sem retorno. Reativar devolve o login, sem recriar sessão.

### 3. Por que os contratos ficam no SDK, e não em `modules/core/contracts`
A identidade e as rotas de plataforma não são de módulo: ficam fora do `/v1/<modulo>`, sem licença e sem tenant, e são consumidas pela apps/api (login e montagem), pelo modulo-core (executar das rotas de empresa) e pela apps/web (portal). É o mesmo caso do `EuResposta` (decisão de 21/11): uma fonte só no SDK, sem Node. Ficam em `packages/platform-sdk/src/portal-config.ts` (Zod e a função pura `conferirModulosPlataforma`) e `plataforma-rotas.ts` (portas e tipos). `modules/core/contracts` (do modulo-core) não muda.

### 4. Acesso entre tenants: só funções SECURITY DEFINER de lista fechada (banco-dados, 0033)
- Papel novo `macuxierp_config` (NOLOGIN, **sem BYPASSRLS**). A apps/api entra nele só dentro de `comPlataforma` (`SET LOCAL ROLE macuxierp_config`; membership e risco em "Risco aberto (decisão do PO, 23/11)") e põe `set_config('macuxierp.sessao_superadmin', <sessao_id>, true)`. Só esse papel tem EXECUTE nas funções abaixo; `macuxierp_app` não.
- Toda função começa por `plataforma.exigir_superadmin()`: lê o `sessao_id` da configuração local, confere a sessão (não revogada, não vencida, ociosidade, superadmin ativo, `deve_trocar_senha` falso), atualiza `ultimo_uso_em` e devolve o `superadmin_id`, que a função usa na auditoria. Sessão inválida = exceção com SQLSTATE próprio, que a API traduz em 401.
- Lista fechada, como a 0033 criou (todas no schema `plataforma`, `SET search_path = pg_catalog, pg_temp`, `REVOKE ALL ... FROM PUBLIC`, EXECUTE só do `macuxierp_config`; as auxiliares internas, como `exigir_superadmin` e `auditar_superadmin`, sem EXECUTE de papel nenhum). Na coluna "Sessão", "não" é executável antes do login, como a `tenant_por_slug`; "troca" aceita a troca de senha pendente; "sim" exige a sessão completa. Cada função que muda estado grava a própria auditoria na mesma transação.

| Função | Sessão | O que faz |
|---|---|---|
| `superadmin_para_login(email)` | não | o superadmin não excluído do e-mail normalizado (hash, trava, troca pendente), para a API conferir o argon2 |
| `superadmin_registrar_falha(id, falhas, trava)` | não | soma a falha e só estende a trava (§6) |
| `superadmin_abrir_sessao(id, token_hash, expira_em)` | não | depois do argon2 certo: zera falhas e trava, grava `ultimo_acesso_em`, abre a sessão (até 8 h) e limpa sessões antigas; superadmin inativo ou travado = `MXS01` |
| `superadmin_sessao_por_token(token_hash)` | troca | a sessão válida do hash, renovando `ultimo_uso_em`; vazio se inválida |
| `superadmin_sair(sessao_id)` | troca | revoga só a sessão corrente |
| `superadmin_senha_atual()` | troca | o hash da senha do superadmin da sessão corrente, e só dele (a sessão não leva o e-mail) |
| `superadmin_trocar_senha(hash_atual, hash_nova)` | troca | trava otimista: troca só se o hash ainda é o conferido; tira a troca pendente, zera a trava e revoga as outras sessões. Recebe só hashes, nunca a senha em claro |
| `empresas_listar(busca, cursor uuid, limite)` | sim | sem a empresa de referência e sem as excluídas |
| `empresa_ler(id)` | sim | sem a empresa de referência e sem as excluídas; da 0035, o detalhe ampliado: `razao_social`, `cnpj`, `cidade`, `uf` e `primeiro_admin.email_mascarado` (emenda abaixo) |
| `empresa_criar(slug, nome, fuso, request_id)` | sim | ativa, só com o core |
| `empresa_situacao(id, situacao, motivo, request_id)` | sim | §2, "Suspender" |
| `empresa_modulos(id, jsonb, request_id)` | sim | `[{modulo, ativo, valido_ate}]`; o core nunca desliga |
| `empresa_primeiro_admin_criar(id, email, nome, senha_hash, request_id)` | sim | só se a empresa não tem administrador ativo |
| `empresa_primeiro_admin_senha(id, senha_hash, request_id)` | sim | zera falhas e trava e revoga as sessões do administrador |
| `empresa_primeiro_admin_email(id, request_id)` (0035) | sim | devolve o e-mail completo do 1º admin e audita `plataforma.admin.revelar_email` só com o id do administrador e o `request_id` |
| `empresa_gravar_receita(id, ficha jsonb, request_id)` (T-0101) | sim | grava a ficha da Receita em `core.empresa` e audita `plataforma.empresa.atualizar_receita` com os nomes dos campos que mudaram (emenda da ficha) |
| `empresa_contato_revelar(id, campo, request_id)` (T-0101) | sim | devolve o e-mail ou o telefone completo da ficha e audita `plataforma.empresa.revelar_contato` só com o campo e o `request_id` |
| `cnae_descricoes(codigos text[])`, `municipio_nomes(codigos text[])` (0066, T-0106) | sim | só leitura de tabela oficial (`cadastros.cnae`, `cadastros.municipio`, tenant de referência): `[{codigo, descricao}]` e `[{codigo, nome, uf}]` na ordem pedida, sem repetidos; desconhecido sai; mais de 1000 códigos = 22023. Sem auditoria (não lê dado de tenant) |
| `idem_plataforma_reservar(chave, rota, hash_corpo)`, `idem_plataforma_concluir(chave, rota, status, resposta)` | sim | Idempotency-Key de `/v1/plataforma/*` no tenant de referência (24 h); nas rotas de senha a resposta fica nula (§2) |

- **Erros:** a API traduz o SQLSTATE: `MXS01` → 401; `P0002` (empresa ou administrador inexistente) → 404; `23505` (empresa que já tem administrador) → 409; `23514` (slug reservado, fuso desconhecido, situação, motivo, módulos inválidos, core desligado, senha que mudou durante a troca) → 422.
- **Autor único:** o CHECK `auditoria_um_autor` (`usuario_id IS NULL OR superadmin_id IS NULL`) e o `INSERT` por coluna do app e do worker, sem `superadmin_id`, garantem que só as funções acima gravam o autor de plataforma.
- **Ações de auditoria** (nomes canônicos: o mesmo fato tem o mesmo nome, venha do portal ou do operador; RD-0899). As linhas antigas com `plataforma.usuario.criar` e `plataforma.licenca.alterar` ficam como estão, porque auditoria não se edita.

| Ação | Quem grava |
|---|---|
| `plataforma.superadmin.entrar`, `.falha`, `.sair`, `.senha` | funções de login e sessão |
| `plataforma.empresa.criar` | `empresa_criar`; `scripts/deploy/producao/empresa.mjs` |
| `plataforma.empresa.situacao` | `empresa_situacao` |
| `plataforma.modulos.alterar` | `empresa_modulos` (entidade `tenant`, uma linha por chamada); `empresa.mjs` e `scripts/plataforma/licenca.mjs` (entidade `tenant_modulo`, uma linha por módulo, com o módulo no `depois`) |
| `plataforma.admin.criar` | `empresa_primeiro_admin_criar`; `empresa.mjs` |
| `plataforma.admin.redefinir_senha` | `empresa_primeiro_admin_senha` |
| `plataforma.admin.revelar_email` | `empresa_primeiro_admin_email` (0035) |
| `plataforma.empresa.atualizar_receita` | `empresa_gravar_receita` (T-0101) |
| `plataforma.empresa.revelar_contato` | `empresa_contato_revelar` (T-0101) |
| `plataforma.superadmin.criar`, `.desativar`, `.reativar`, `.destravar` | operador (`scripts/deploy/producao/superadmin.mjs`); detalhes no §5 |
| `plataforma.superadmin.listar` | operador (`superadmin.mjs --acao listar`, T-0103): só o operador, a contagem e o `request_id`, sem e-mail |

- **Emenda do detalhe da empresa (decisão do Alexandre e do PO, 23/11, 0035):** o detalhe (`GET /empresas/:id`) mostra `razao_social`, `cnpj` (formato do domínio, sem máscara), `cidade` (nome do município pela tabela oficial) e `uf` da filial padrão, e o `primeiro_admin.email_mascarado` no padrão do PO "do****@gmail.com": as 2 primeiras letras do local + `****` + `@` + o domínio inteiro (local com 1 ou 2 letras vira `*` + `****`), gerado pela 0035. O e-mail completo só sai por `POST /v1/plataforma/empresas/:id/primeiro-admin/email` → `{ email }`, com o cabeçalho anti-CSRF (§2), `Cache-Control: no-store` e sem idempotência, pela função `plataforma.empresa_primeiro_admin_email(p_id, p_request_id)`, auditada como `plataforma.admin.revelar_email` (só o id do administrador e o `request_id`, **nunca o e-mail**). LGPD: o e-mail e a razão social e o CNPJ de MEI podem ser dado pessoal, então nunca entram em log, auditoria, lista ou busca; a busca segue só por slug e nome. O `nome` do `EmpresaPlataforma` (de `plataforma.tenant`, título no portal) e a `razao_social` (de `core.empresa`, cadastro fiscal) são campos **distintos**: um não substitui nem preenche o outro.

- **Emenda da ficha da empresa pela Receita (T-0101; decisão do Alexandre, R-20261124-225456, itens 1 e 2; v0.3.13).** A lista fechada do `empresa_ler` é desta ADR, e não da 0013 (a 0013 trata só da Integração FDV). Por isso esta é a ADR emendada.
  - **Pré-requisito:** a linha em `core.empresa`, criada pela T-0100 (`docs/desenho/T-0100.md`). Sem a linha, a ficha mostra "—" e o "Atualizar pela Receita" responde 409 `CONFLITO` com "Cadastre a filial padrão antes".
  - **Campos (`core.empresa`, migração nova do banco-dados):** `nome_fantasia` e `ie` (já existem), endereço completo (logradouro, número, complemento, bairro, CEP, `municipio_ibge`, UF), `email`, `telefone`, CNAE principal (código), `cnae_secundarios` (lista de códigos), `data_abertura`, `natureza_juridica`, `porte`, regime pela Receita (`mei`, `simples` ou `normal`, só informativo), situação cadastral com a data dela, `receita_fonte` (`FonteConsulta` dos cadastros) e `receita_consultada_em`. O CRT da NF-e continua da filial (RF-CAD-08): a ficha não grava CRT. A IE não vem da Receita (vem da SEFAZ, RF-CAD-03) e continua como está.
  - **Fonte:** a mesma consulta do RF-CAD-02 (`SugestaoCnpj` e `ResultadoConsulta` de `modules/cadastros/contracts`). O modulo-cadastros amplia a `SugestaoCnpj` com `email`, `telefone`, `opcao_simples`, `opcao_mei`, `data_situacao_cadastral`, `data_abertura`, `natureza_juridica`, `porte` e `cnae_secundarios`, todos opcionais e de leitura tolerante. A API não importa `modules/cadastros/api`: quem liga a consulta dos cadastros ao plugin do portal é a composição em `apps/api`, por uma porta tipada no contrato.
  - **"Atualizar pela Receita":** `POST /v1/plataforma/empresas/:id/receita`, com o cabeçalho anti-CSRF (§2) e `Idempotency-Key`. A consulta usa sempre o CNPJ que já está em `core.empresa`; o CNPJ nunca muda por aqui. A função nova da lista fechada, `plataforma.empresa_gravar_receita(p_id, p_ficha jsonb, p_request_id)`, grava só os campos acima, mais a `razao_social` da Receita, e a data e a fonte. Audita `plataforma.empresa.atualizar_receita` só com os **nomes** dos campos que mudaram, a fonte e o `request_id`, **nunca os valores**. A consulta é guardada (data e fonte) mesmo quando nada muda.
  - **Leitura e máscara:** o `empresa_ler` passa a devolver a ficha com `email_mascarado` (o mesmo padrão "do****@gmail.com" do 1º admin) e `telefone_mascarado` (DDD + `****` + os 4 últimos dígitos, ex.: "(92) ****-1234"), nunca o valor completo. O endereço, os CNAE, a abertura, a natureza jurídica, o porte, o regime, a situação e a data e a fonte da consulta saem sem máscara.
  - **Revelar:** `POST /v1/plataforma/empresas/:id/contato/{email|telefone}` → `{ valor }`, nas mesmas condições do e-mail do 1º admin (emenda acima). A função nova `plataforma.empresa_contato_revelar(p_id, p_campo, p_request_id)` audita `plataforma.empresa.revelar_contato` só com o campo (`email` ou `telefone`) e o `request_id`.
  - **Exceção de escrita, estreita:** `empresa_gravar_receita` é a **única** função da lista que escreve em schema de módulo, e só nas colunas da ficha em `core.empresa`. Nenhuma outra coluna e nenhuma outra tabela do core. Outra escrita do portal em módulo pede ADR nova, como diz a 0013.
  - **LGPD:** e-mail, telefone, razão social e endereço de MEI podem ser dado pessoal. Seguem a regra da emenda acima: nada em log, auditoria, lista ou busca. A exportação LGPD do cliente (regra 8) passa a levar a ficha.

- Fonte dos nomes gravados pelo portal: `ACOES_PLATAFORMA` do SDK; `superadmin.*` são só de auditoria, sem rota; `empresa.ver` é permissão de rota, sem auditoria.
- As funções só tocam `plataforma.tenant`, `plataforma.tenant_modulo`, `plataforma.usuario` (só a linha do administrador), `plataforma.sessao` (revogação) e `plataforma.auditoria`. **Nenhuma lê schema de módulo** (cadastros, pedido, fiscal, faturamento, integração), com uma exceção só de leitura, da emenda acima: `empresa_ler` e `empresa_primeiro_admin_email` leem `core.empresa` (razão social e CNPJ) e a filial padrão em `cadastros.filial`, com o nome do município na tabela oficial. Da emenda da ficha (T-0101): `empresa_contato_revelar` lê `core.empresa`; a escrita é a exceção da emenda da ficha. Da T-0106 (0066): `cnae_descricoes` e `municipio_nomes` leem só tabela oficial do `cadastros` (tenant de referência), nenhum dado de tenant. **Lista fechada das funções que leem `cadastros.filial`** (v0.3.33; qualquer outra pede emenda desta ADR): `empresa_ler` e `empresa_primeiro_admin_email` (a filial padrão, acima); `plataforma.empresa_filiais_listar(p_id)` (0086, T-0130), que exige a sessão de superadmin e devolve só `id`, `nome` e `padrao` das filiais não excluídas da empresa (nunca CNPJ, IE, endereço nem a configuração da NF-e); e `plataforma.filiais_do_tenant(p_ids)` (0090, v0.3.32, RN-CORE-40), que é do papel `macuxierp_app` (BKO, não do portal), toma o tenant só da sessão (`plataforma.tenant_atual()`, nunca de parâmetro) e devolve só os ids pedidos que são filiais vivas desse tenant. As duas são só leitura. Nenhuma lê dado de negócio (pedido, nota, cliente, título): o superadmin não vê dado de negócio. O tenant de referência nunca aparece nem muda.
- A dependência entre módulos é conferida na API (`conferirModulosPlataforma` com os `depende` dos manifestos) e a função grava; o `licenca.mjs` do operador passa a chamar a mesma regra na versão seguinte (hoje ele não confere).

### 5. Quem pode ser superadmin e `operador.sh criar-superadmin` (depois da 0033)
- O 1º superadmin (e os seguintes) é criado **só pelo operador**, no molde do `criar-empresa`: `bash ~/macuxierp-deploy/operador.sh criar-superadmin --email "<e-mail>" [--nome "<nome>"] --operador <seu nome> [--confirmar]`. Sem `--confirmar`, transação READ ONLY e plano; com `--confirmar`, transação única, idempotente (repetir não duplica nem troca senha) e auditada com o tenant de referência. A senha provisória é gerada no host a partir do `/dev/urandom`, entra no contêiner só pelo ambiente, aparece uma vez no terminal e cria o superadmin com `deve_trocar_senha = true`. E-mail e nome só pelo ambiente, nunca no argv, na saída nem na auditoria.
- Desativar, reativar e zerar a trava: `bash ~/macuxierp-deploy/operador.sh superadmin --email "<e-mail>" --desativar|--reativar|--destravar --operador <seu nome> [--confirmar]` (mesmo molde, uma ação por vez, nunca gera senha). `--desativar` põe `ativo = false` e revoga as sessões abertas do portal; `--destravar` zera `falhas_login` e `bloqueado_ate`. Não há tela para criar superadmin.
- Senha perdida (T-0077): `bash ~/macuxierp-deploy/operador.sh superadmin --email "<e-mail>" --redefinir-senha --operador <seu nome> [--confirmar]`. Sem `--confirmar`, só o plano (READ ONLY), sem gerar senha. Com `--confirmar`, a senha provisória é gerada no host como no `criar-superadmin` (só pelo ambiente, uma vez no terminal; em falha, descartada) e, numa transação só, grava o `senha_hash` (argon2id) com `deve_trocar_senha = true`, zera `falhas_login` e `bloqueado_ate` e revoga as sessões abertas do portal. Superadmin inexistente ou desativado é recusado sem gravar (o desativado pede o `--reativar` antes). É a única ação do operador que troca senha e não é idempotente por desenho: cada execução confirmada é uma senha nova, auditada de novo (`plataforma.superadmin.redefinir_senha`, com `antes` = `deve_trocar_senha`, `falhas`, `travado` e `depois` = esses três mais `sessoes_revogadas`, `operador` e `motivo`).
- Repetir o que já está no estado pedido também não audita. `usuario_id` e `superadmin_id` ficam nulos (o autor é o operador, no `depois.operador`) e o superadmin é a entidade; o `depois` leva `ativo`, `deve_trocar_senha`, `sessoes_revogadas`, `falhas` e `travado`. Implementação (T-0050): o `operador.sh` manda o `scripts/deploy/producao/superadmin.mjs` ao contêiner `psql`, que grava direto em `plataforma.superadmin` como o admin do DBaaS (dono das tabelas, RLS sem FORCE; as funções da §4 exigem sessão de superadmin e não servem ao operador), numa transação única, no tenant de referência. Ações: `plataforma.superadmin.criar`, `.desativar`, `.reativar`, `.destravar` e `.redefinir_senha` (T-0077); ficam fora do `ACOES_PLATAFORMA` do SDK, que lista só as ações do portal (autor `superadmin_id`). Testes: `packages/config/deploy-operador.test.ts` (docker falso) e `apps/api/src/operador-superadmin.db.test.ts` (PG real; a senha confere com o `conferirSenha` da API sobre o hash da `superadmin_para_login`).

### 6. Limites de tentativa e bloqueio
- Por superadmin: 5 falhas seguidas travam por 15 min (o mesmo do login do tenant, `CONFIG_AUTH_PADRAO`); a trava zera no login certo.
- Por origem: no máximo 10 tentativas de `POST /v1/plataforma/auth/entrar` a cada 15 min por IP, em memória na API (429 `MUITAS_TENTATIVAS`). O IP não vai para log nem para banco.
- Mensagem única: "E-mail ou senha inválidos", sem dizer qual errou nem se o e-mail existe; o tempo de resposta é o mesmo (hash de referência quando o e-mail não existe).
- Log pino com `request_id` e `superadmin_id` (depois do login), nunca e-mail, senha, cookie ou token (a redação de `cookie` e `set-cookie` já existe na apps/api).

### 7. TOTP (versão seguinte, só o encaixe)
> Substituída pela "Emenda §7-A" (28/11/2026, T-0090), no fim desta ADR. O texto abaixo fica como histórico.

Nada disso entra na 0033 nem no código da v0.3.0:
- **Colunas** (migração da versão seguinte) em `plataforma.superadmin`: `totp_segredo_cifrado bytea` (AES-256-GCM pelo `cifra.ts` do SDK, com chave própria `MACUXIERP_CHAVE_TOTP` no secret do servidor, nunca a do A1), `totp_ativado_em timestamptz`, `totp_ultimo_passo bigint` (anti-reuso do mesmo código) e `recuperacao_hashes text[]` (10 códigos de uso único, argon2id). Em `plataforma.sessao_superadmin`: `segundo_fator_em timestamptz`.
- **Login em dois passos:** `entrar` com senha certa e TOTP ativo abre a sessão com `segundo_fator_em` nulo; só `POST /v1/plataforma/auth/segundo-fator` (código de 6 dígitos ou de recuperação) e `sair` respondem até ele ser preenchido. O `exigir_superadmin()` passa a exigir `segundo_fator_em` quando `totp_ativado_em` não é nulo. As falhas do segundo fator contam na mesma trava da seção 6.
- **Recuperação:** código de recuperação (uso único) ou `operador.sh superadmin --zerar-totp` (auditado). O segredo nunca volta para a tela depois do cadastro e nunca vai para recado ou log.
- A versão seguinte pode tornar o TOTP obrigatório para entrar no portal. Prazo e escopo dessa versão: "Risco aberto (decisão do PO, 23/11)".

### 8. Quem faz o quê
| Etapa | Dono | Entrega |
|---|---|---|
| E1 | engenheiro-software | esta ADR; contratos e portas no SDK (`portal-config.ts`, `plataforma-rotas.ts`); `ROTULOS_PERFIL` com os 6 perfis atuais |
| E2 (PR casado) | engenheiro-software, banco-dados, modulo-core e testes | perfil `analista_implantacao` no SDK, na 0033 e nos 4 testes listados no §1 |
| E2 (0033) | banco-dados | migração 0033: seção 1 (tabelas, coluna `superadmin_id` na auditoria, CHECK do perfil com `analista_implantacao`), seção 4 (papel `macuxierp_config`, `exigir_superadmin` e a lista fechada), testes `*.db.test.ts` de RLS (o app não lê as tabelas novas; o papel não tem BYPASSRLS; função sem sessão falha) |
| E3 | modulo-core | plugin de plataforma (`definirPluginPlataforma`) com as rotas de empresa da seção 2 e o repositório que chama só as funções da 0033; testes citando RN-CORE-02 (dependências) e a senha provisória uma vez |
| E3 | engenheiro-software | apps/api: `/v1/plataforma/auth/*`, cookie, limite por IP, adaptador `BancoPlataforma`, montagem do plugin; `operador.sh criar-superadmin` e `superadmin` (seção 5) |
| E3 | modulo-cadastros | RN-CORE-09 na carga: o analista grava todas as entidades do RF-CAD-11, inclusive preço, sem a edição de cada uma; linha com filial ou limite de crédito recusada com "Só o administrador carrega filial e limite de crédito."; `analista_implantacao` no `perfis` do manifesto |
| E4 | engenheiro-apps | `/config` na apps/web (shell, entrar, trocar senha, lista e detalhe da empresa, módulos, 1º admin com a senha mostrada uma vez, suspender/reativar) |
| E5 | designer-ux | telas do portal em `packages/ui` e `docs/design/` (validação do `design-de-marca`) |
| E6 | testes | `tests/`: isolamento (cookie do portal recusado em `/v1/<modulo>`, JWT recusado em `/v1/plataforma`), sem impersonação, sem leitura de schema de módulo, trava e limite, senha provisória fora de cache e de log |

## Fora desta decisão
- MFA/TOTP (só o encaixe, seção 7), impersonação (nunca), leitura de dado de negócio dos tenants (nunca).
- Encerrar e excluir empresa (com a guarda fiscal da regra 8), trocar slug, editar fuso pelo portal, troca do ambiente fiscal para produção (continua pelo `operador.sh` com o "aprovo produção fiscal", ADR 0006).
- Tela de gestão de superadmins e perfis dentro da plataforma (todos têm o mesmo poder).
- Domínio ou serviço separado para o portal (opção c).

## Consequências
- A Macuxi cria e configura empresa sem terminal e sem acesso de empresa. O BKO dos tenants não muda.
- A RN-CORE-02 do doc 03 diz que as licenças "mudam pelo script do operador": o PO acrescenta "ou pelo portal `/config`, com a mesma auditoria" (recado ao agente PO).
- O `main` nunca fica com o `analista_implantacao` no SDK sem o CHECK da 0033 (§1).
- Risco: as funções SECURITY DEFINER são a fronteira; toda função nova entra na lista fechada só por ADR e com teste de banco.
- Risco da membership do `macuxierp_app` no `macuxierp_config`: ver "Risco aberto (decisão do PO, 23/11)".

## Risco aberto (decisão do PO, 23/11)
- **Risco:** a credencial do `macuxierp_app` consegue `SET ROLE macuxierp_config`. É assim que a API entra no papel: a 0033 faz `GRANT macuxierp_config TO macuxierp_app WITH INHERIT FALSE, SET TRUE`, e o teste (a) de `db/testes/superadmin-0033.db.test.ts` fixa essa membership. Quem tiver a credencial (vazamento ou SQL injetado) chama as funções de sessão "não" do §4, inclusive `superadmin_abrir_sessao`, que não confere a senha (o argon2 é conferido na API), e abre uma sessão de superadmin sem a senha.
- **Mitigações atuais:**
  - a credencial do `macuxierp_app` fica só no secret do servidor;
  - o SQL da API é só parametrizado;
  - o `SET LOCAL ROLE macuxierp_config` existe só dentro de `comPlataforma`;
  - nenhuma função da lista fechada lê dado de negócio (schema de módulo), então o papel não dá ao invasor dado de negócio que a credencial do app, que já escolhe o `app.tenant_id` da transação, não desse;
  - toda sessão aberta deixa `plataforma.superadmin.entrar` na auditoria.
- **Correção (obrigatória antes da 2ª empresa cliente no ERP):** separar a credencial e o papel do portal (login próprio, sem membership do `macuxierp_app`), junto com o TOTP (§7).
- **Até lá:** o portal não cria uma 2ª empresa em produção sem o ok do PO (regra de operação, decisão do PO de 23/11 ~08h30; sem trava em código).

Ampliada pela ADR 0013 (Integração FDV no portal, T-0056).

## Emenda (26/11/2026, 22h51): sem trava por tempo no login e no Esqueci (substitui partes da §6)
Pedido do Alexandre, pelo PO, em 26/11 às 21h21: "quando eu clicar em esquecer a senha, gerar a senha e colocar a senha temporária para ele desbloquear automaticamente". Decisão 38 A: entra na v0.3.17 (PR #750). Vale para o tenant e para o superadmin, pela tela única e pelo `/config/entrar`, e muda a RN-CORE-15 e a RN-CORE-13.
- **Bloqueio da conta sem prazo:** na 5ª falha seguida (`maxFalhas`), a conta bloqueia sem prazo (`BLOQUEIO_SEM_PRAZO`, apps/api/src/auth/apoio-login.ts) e responde o 423 `CONTA_BLOQUEADA` com "Recuperar a senha". Ela não solta com o tempo. Saem dele só a senha temporária válida, que desbloqueia na hora (`desbloqueou: true`), e o `operador.sh superadmin --destravar` (ou o administrador, no tenant). Sai o `travaMinutos` do `ConfigAuth`. Um bloqueio antigo, com prazo e já vencido, recomeça a contagem.
- **Limite por IP (10 em 15 min, contra força bruta):** conta só as falhas (401 e 423), na tela única e no `/config/entrar`, que deixa de contar o login certo. Com o IP no limite, **só a temporária válida entra**: a senha comum, certa ou errada, recebe o 429 `MuitasTentativasResposta`, sem somar falha na conta e com o mesmo custo de argon2 da recusa.
- **Esqueci:** sai o limite por conta. Fica só o anti-spam por IP, 20 pedidos a cada 15 min (`LIMITES_ESQUECI_SENHA` do SDK), sempre com o 202 neutro.
- **Trava em memória da conta que não existe (T-0111):** também sem prazo, para o 423 continuar igual ao da conta que existe. Ela tem um teto de 100 mil chaves e zera quando o processo reinicia.

## Emenda §1-A (27/11/2026, Manaus): entrar no `/config` pela sessão do BKO, sem novo login (45 A, v0.3.21)

- **Base:** decisão do PO (45 A) e do Alexandre ("46) A", retransmitida pelo gerente-projetos às 06h43 de 27/11); desenho do banco-dados (0076). Muda a §1 só neste ponto: o superadmin continua identidade de plataforma, fora dos tenants e sem impersonação. O que sai é o segundo login.
- **Quem tem acesso (`acesso_config` no `EuResposta`):** o usuário do BKO que tem um superadmin com o mesmo e-mail normalizado (`lower(btrim)`), e esse superadmin precisa estar ativo, não excluído, não travado (`bloqueado_ate` no passado ou nulo) e sem `deve_trocar_senha`. O usuário e o tenant de origem também precisam estar ativos, e o usuário sem troca de senha pendente. O item "Configuração" do menu do BKO só aparece com `acesso_config = true`, que vem da função de leitura `plataforma.superadmin_acesso_pelo_bko`.
- **Rota `POST /v1/auth/config` (`CAMINHO_ENTRAR_PELO_BKO`, no SDK):** fica no `/v1/auth` do tenant e não no `/v1/plataforma`, onde o JWT do tenant nunca vale (§2). A prova é o refresh da sessão do BKO, o cookie do `/v1/auth`, que o BFF repassa como no `/v1/auth/sair`, mais o `CABECALHO_CSRF_CONFIG`. A função `plataforma.superadmin_abrir_sessao_pelo_bko` (SECURITY DEFINER, EXECUTE só do `macuxierp_config`) só lê a `plataforma.sessao`: não gira o refresh nem mexe na família. Ela abre a `sessao_superadmin` com `expira_em = least(fim da sessão do BKO, agora + 8 h)` (a regra fica só no banco; a API manda as 8 h, `VALIDADE_SESSAO_CONFIG_MS`); a ociosidade de 30 min vale igual.
- **Uma por sessão do BKO:** abrir de novo pela mesma sessão do BKO revoga a sessão do `/config` aberta antes por ela. A sessão do BKO conta pela família do refresh, porque o refresh gira a cada uso. A leitura da sessão do BKO é `FOR NO KEY UPDATE`, para serializar duas aberturas ao mesmo tempo, e não altera a linha.
- **Sem argon2, sem efeito no login:** o caminho não zera `falhas_login` nem a trava e não grava `ultimo_acesso_em` do superadmin.
- **Respostas:** 200 `SessaoPlataformaResposta` com o cookie `COOKIE_CONFIG` (Path=/v1/plataforma); 401 para refresh inválido, vencido ou revogado, ou tenant ou usuário inativo; 403 `CODIGO_TROCAR_SENHA` para usuário com troca pendente; 403 `CODIGO_SEM_ACESSO_CONFIG` sem superadmin válido. A mensagem não diz por quê, para não revelar se o e-mail é de um superadmin.
- **Auditoria:** `plataforma.superadmin.entrar_pelo_bko` no tenant de referência, como o `entrar`, com `superadmin_id` como autor e `depois = {tenant_origem, usuario_id, sessao_bko_id}`. Sem e-mail, hash ou token (regra 8).
- **Risco aceito pelo Alexandre ("46) A"):** quem roubar a sessão do BKO desse usuário (o refresh de 30 dias) entra no `/config` como superadmin, sem a senha do superadmin. Mitigações:
  - o teto da sessão do BKO e das 8 h;
  - CSRF;
  - o cookie `HttpOnly`, `Secure` e `SameSite` dos dois lados;
  - uma sessão do `/config` por sessão do BKO;
  - a auditoria de cada entrada;
  - desativar o superadmin ou revogar a sessão do BKO corta o caminho na hora.
  Sair do BKO **não** derruba a sessão do `/config` já aberta (ela vence pelo próprio teto ou pelo "Sair" do portal).
- **Versão seguinte:** com o TOTP (§7), este caminho passa a pedir o segundo fator. Exigir uma sessão do BKO recente (login há menos de N minutos) fica junto com o TOTP.

## Emenda §7-A (28/11/2026, 07h20, Manaus): TOTP obrigatório e papel `macuxierp_config` com login próprio (decisão 130 A, T-0090, v0.3.32)

- **Base:** decisão 130 do Alexandre (28/11, ~05h50, R-20261128-054925-gerente-projetos): "130 · Macuxi ERP, MFA do superadmin (T-0090): A (vai para a v0.3.32 e entra assim que a senha do papel macuxierp_config existir)". Também a T-0090 (critérios 1 a 4) e a "Correção" do "Risco aberto (decisão do PO, 23/11)", obrigatória antes da 2ª empresa.
- **Substitui:** a §7 ("só o encaixe"). Muda também a §4, para o papel com login próprio, e a §1-A, que passa a pedir o segundo fator. A "sessão do BKO recente" da §1-A continua fora: o segundo fator já cobre o roubo da sessão do BKO.
- **Banco:** migração **0084** (banco-dados), reservada pelo gerente. Ela depende só da 0033 e da 0076 e é independente da 0083 (planos, ADR 0022).

### 1. Um interruptor só: a senha do papel
- O que liga tudo é a **`MACUXIERP_SENHA_CONFIG`** (64 hex), no `/opt/macuxierp/.env` da VM. **Só o Alexandre a cria**, à mão na VM (regra 9). O `preparar-vm.sh` nunca a gera nem a regrava, e ela nunca vai para o git, recado, chat ou log. O `env.modelo` lista só o nome.
- **Sem a variável**, que é o padrão e o estado de hoje:
  - a API segue como hoje: `SET LOCAL ROLE macuxierp_config` a partir do pool do `macuxierp_app`, dentro de `comPlataforma`;
  - o TOTP fica desligado;
  - as colunas da 0084 existem, mas ninguém as exige.
- **Com a variável:**
  - o `banco.sh` aplica a senha ao papel, como faz com os outros (verificador SCRAM), e confere o login;
  - o compose entrega a senha só à api;
  - a API abre um **segundo pool**, `criarPool('macuxierp-api-config')`, com `PGUSER=macuxierp_config`, e confere na partida (`conferirPapel('macuxierp_config')`, sem superusuário e sem BYPASSRLS);
  - o `BancoPlataformaPg` passa a usar esse pool **sem `SET ROLE`**;
  - o TOTP passa a ser obrigatório no `/config` (regra pela decisão 130 A do Alexandre; regra d da ADR 0022).
- **Falha cedo:** com a `MACUXIERP_SENHA_CONFIG` e sem a `MACUXIERP_CHAVE_TOTP`, a API não sobe. O aviso cita só o nome da variável (T-0076).
- **Chave do segredo TOTP:** é a `MACUXIERP_CHAVE_TOTP` (32 bytes, hex ou base64), gerada na VM pelo `preparar-vm.sh` se faltar e nunca trocada, como a `MACUXIERP_CHAVE_INTEGRACAO`. É separada da chave do A1 e da chave da integração: nunca reaproveitar.
- **A membership sai depois:** o `GRANT macuxierp_config TO macuxierp_app` da 0033 só pode ser revogado depois de a produção rodar com o pool próprio. Revogar antes quebraria o `/config` enquanto a senha não existe. A revogação é a migração **0087** (banco-dados, reservada pelo gerente). Ela entra só depois disso, e é ela que fecha o "Risco aberto". Até ela entrar, vale a regra de operação de não criar a 2ª empresa (Risco aberto).

### 2. Colunas e funções (0084)
**Papel:** `ALTER ROLE macuxierp_config LOGIN`, sem senha na migração.
- Sem senha, nenhum login por senha passa (pg_hba do DBaaS com SCRAM).
- O papel continua sem BYPASSRLS, sem CREATEROLE e sem nenhum GRANT em tabela.
- O papel ganha `CONNECT` no banco do ERP e `USAGE` no schema `plataforma`, e nada além disso.
- Os EXECUTE são só os da lista fechada.

**Em `plataforma.superadmin`** (sem GRANT de papel nenhum, como na 0033):

| Coluna | O que guarda |
|---|---|
| `totp_segredo_cifrado bytea` | o segredo de 20 bytes, AES-256-GCM pelo `cifra.ts` do SDK com a `MACUXIERP_CHAVE_TOTP`. **Nunca em claro** no banco, no log ou na tela depois do cadastro |
| `totp_ativado_em timestamptz` | quando o cadastro foi confirmado com um código certo; nulo = sem TOTP |
| `totp_ultimo_passo bigint` | o último passo de 30 s aceito, para o mesmo código não valer duas vezes |
| `totp_falhas integer NOT NULL DEFAULT 0 CHECK (>= 0)` | as falhas seguidas do segundo fator (§4) |
| `recuperacao_hashes text[]` | 10 códigos de recuperação, **só o hash argon2id** de cada um; o código usado sai do array |

**Em `plataforma.sessao_superadmin`:** `segundo_fator_em timestamptz`.

**`exigir_superadmin()`**, com a sessão "sim", passa a recusar com `MXS01`:
- a sessão com `segundo_fator_em` nulo de superadmin que tem TOTP ativo;
- a sessão de superadmin sem TOTP ativo quando o TOTP é obrigatório.

O "obrigatório" chega ao banco pela configuração local `macuxierp.totp_obrigatorio = 'on'`, que a API põe em `comPlataforma` e `antesDaSessao` só quando o pool próprio está ligado. Assim o banco não lê variável de ambiente, e a 0084 aplicada sem a senha não muda nada.

**Funções novas da lista fechada** (§4; `SECURITY DEFINER`, `SET search_path = pg_catalog, pg_temp`, `REVOKE ALL ... FROM PUBLIC`, EXECUTE só do `macuxierp_config`). Elas criam uma classe nova de sessão, **"fator"**: sessão válida, com a senha conferida e o segundo fator pendente.

| Função | Sessão | O que faz |
|---|---|---|
| `superadmin_totp_para_conferir()` | fator | o `totp_segredo_cifrado`, o `totp_ultimo_passo` e os `recuperacao_hashes` do superadmin da sessão corrente, e só dele |
| `superadmin_totp_confirmar(passo)` | fator | o código certo: grava `segundo_fator_em`, zera `totp_falhas` e avança `totp_ultimo_passo`. Um passo igual ou anterior ao último é recusado com 22023 `CODIGO_REUSADO` |
| `superadmin_totp_registrar_falha()` | fator | soma 1 em `totp_falhas`; na 5ª falha seguida, bloqueia a conta e revoga a sessão (§4) |
| `superadmin_recuperacao_usar(indice)` | fator | tira do array o hash que a API conferiu, grava `segundo_fator_em` e zera `totp_falhas` |
| `superadmin_totp_cadastrar(segredo_cifrado)` | fator | só sem TOTP ativo: grava o segredo pendente, que substitui um pendente anterior |
| `superadmin_totp_ativar(passo, recuperacao_hashes)` | fator | confere que há segredo pendente, grava `totp_ativado_em`, o passo, os 10 hashes e `segundo_fator_em` |

Mais duas mudanças:
- `superadmin_abrir_sessao` e `superadmin_abrir_sessao_pelo_bko` abrem a sessão com `segundo_fator_em` nulo;
- `superadmin_sessao_por_token` devolve também `segundo_fator_pendente` e `totp_ativo`, para a API escolher a tela.

Cada função que muda estado grava a auditoria na mesma transação:
- `plataforma.superadmin.totp_ativar`;
- `.segundo_fator`, com `depois = {meio: 'totp' | 'recuperacao', recuperacao_restantes}`;
- `.segundo_fator_falha`;
- `.totp_zerar`.

A auditoria nunca leva o código, o segredo ou o hash (regra 8).

### 3. Fluxo e rotas (`/v1/plataforma/auth/*`)
- **Entrar** (senha, pela tela única, ou pelo BKO, §1-A): a sessão abre com o segundo fator pendente. A resposta traz `proximo_passo`:
  - `segundo_fator` quando há TOTP;
  - `cadastrar_totp` quando não há TOTP e ele é obrigatório;
  - `trocar_senha`, que vem antes dos dois.
  Com a sessão "fator", só `sair` e as rotas abaixo respondem; o resto dá 401.
- **`POST /segundo-fator`** `{ codigo }`:
  - 6 dígitos: TOTP do RFC 6238 (HMAC-SHA1, passo de 30 s, janela de ±1 passo);
  - 18 caracteres: código de recuperação (alfabeto do `senha-temporaria.ts`, RN-CORE-10).
  O código errado dá 401 com a mensagem única "Código inválido.", conta a falha (§4) e soma no limite por IP (emenda de 26/11).
- **`POST /totp/cadastro`:** gera o segredo com `crypto.randomBytes(20)`, cifra, grava pela `superadmin_totp_cadastrar` e devolve **uma vez só** a chave em base32 e a URI `otpauth://totp/Macuxi%20ERP?secret=…&issuer=Macuxi%20ERP`. A URI não leva o e-mail (LGPD).
- **`POST /totp/ativar`** `{ codigo }`:
  - confere o código contra o segredo pendente;
  - gera os 10 códigos de recuperação, grava só os hashes argon2id e devolve os códigos **uma vez só**;
  - a resposta vai com `Cache-Control: no-store`, como a senha provisória.
- **TOTP no SDK:** a conta do RFC 6238 vira uma função pura no SDK (`totp.ts`, com o HMAC injetado), com os vetores de teste do apêndice B do RFC. O HMAC vem do `node:crypto` na API. **Nenhuma dependência nova no SDK nem na API.**
- **QR code:** a apps/web desenha o QR a partir da URI. Se precisar de biblioteca, o pedido vem ao engenheiro-software antes, com o nome, o tamanho e a licença. Sem ela, a tela mostra só a chave para digitar no app.
- **Log:** nunca o código, o segredo, a URI, a chave base32 ou os códigos de recuperação. A redação do pino ganha `codigo`, `segredo`, `otpauth` e `recuperacao`.

### 4. Contagem de falhas
- **Por conta:** `totp_falhas` conta só as falhas do segundo fator. São 5 seguidas, o mesmo `maxFalhas` do login.
  - Na 5ª, a função bloqueia a conta sem prazo (`bloqueado_ate` = `BLOQUEIO_SEM_PRAZO`, emenda de 26/11) e revoga a sessão "fator". A resposta é 423 `CONTA_BLOQUEADA`, com o aviso da RN-CORE-15.
  - O acerto zera `totp_falhas`.
  - A falha de senha continua em `falhas_login`, como hoje. Os dois contadores não se somam, para que um erro de digitação do código não roube a conta de quem errou a senha uma vez.
- **Saída do bloqueio:**
  - a senha temporária (RN-CORE-13) desbloqueia a **senha**: zera `falhas_login`, `totp_falhas` e a trava, mas a sessão que ela abre continua pedindo o segundo fator. **A temporária nunca dispensa o TOTP**;
  - o `operador.sh superadmin --destravar` também zera os dois contadores.
- **Por IP:** a falha do segundo fator conta no limite por IP de 10 em 15 min (429 `MUITAS_TENTATIVAS`).
- **Recuperação perdida:** `operador.sh superadmin --email … --zerar-totp --operador … [--confirmar]`, no molde do `--destravar`. Ele zera o segredo, `totp_ativado_em`, os hashes e `totp_falhas` e revoga as sessões; no próximo login, o superadmin cadastra de novo. É auditado (`plataforma.superadmin.totp_zerar`) e fica fora do `ACOES_PLATAFORMA`.

### 5. Quem faz o quê (para o gerente disparar)
Ordem: E1 → E2 (banco) → E3 (API, core e operador) → E4 (telas) → E5 (testes, corretor e revisão).

| Etapa | Dono | Entrega | Pronto quando |
|---|---|---|---|
| E1 | engenheiro-software | esta emenda | merge no `main` |
| E2 | banco-dados | migração **0084**: o `LOGIN` do papel (sem senha), `CONNECT` e `USAGE`; as colunas do §2; `exigir_superadmin()` com o segundo fator e o `macuxierp.totp_obrigatorio`; as seis funções novas e as três alteradas; a auditoria. `db/testes/superadmin-totp-0084.db.test.ts` prova: o papel tem LOGIN, não tem BYPASSRLS nem GRANT em tabela; o EXECUTE das funções novas é só do `macuxierp_config`; a sessão "fator" não passa no `exigir_superadmin()`; o passo repetido é recusado; a 5ª falha bloqueia e revoga; o código de recuperação vale uma vez; e, sem `totp_obrigatorio`, nada muda para o superadmin sem TOTP | testes de banco verdes com `MACUXI_PG_EXIGIR=1` |
| E3 | engenheiro-software | SDK: `totp.ts` (função pura, vetores do RFC) e os contratos das rotas do §3 em `plataforma-rotas.ts`, depois do PR do SDK em andamento (T-0129). apps/api: o segundo pool atrás da `MACUXIERP_SENHA_CONFIG`, a falha cedo sem a `MACUXIERP_CHAVE_TOTP`, as rotas do §3, a redação do pino e o `erros.ts`. Deploy: `env.modelo`, `banco.sh` (aplicar e conferir a senha só se ela existir), `compose.yml` (só a api) e `preparar-vm.sh` (a chave TOTP). `operador.sh superadmin --zerar-totp`. Revisão final | unitários e de banco da API verdes; `deploy-operador.test.ts` verde |
| E3 | modulo-core | o plugin de plataforma: nenhuma rota de empresa responde com a sessão "fator" (teste citando RN-CORE-12); o `entrar_pelo_bko` devolve o `proximo_passo` | testes do core verdes |
| E4 | engenheiro-apps | `/config`: as telas "Código de verificação" (6 dígitos, com o link "Usar um código de recuperação"), "Cadastrar o autenticador" (QR ou chave, e o código para confirmar) e "Códigos de recuperação" (mostrados uma vez, com "Copiar" e "Já guardei"), seguindo o `proximo_passo` também na entrada pelo BKO. Os textos vêm do designer-ux. Grade de 12 colunas, tokens do `packages/ui`, botões no rodapé (regras 11 e 12); prints em 1366 e 1920 px | prints validados pelo `design-de-marca` |
| E5 | testes, corretor-redundancias e engenheiro-software | `tests/`: sem TOTP não entra (critério 1); a recuperação vale uma vez (critério 2); o papel só alcança as funções do portal (critério 3); a temporária não dispensa o TOTP; nada de código ou segredo em log | suíte verde; revisão sem 🔴 |
| E6 (depois da produção com o pool próprio) | banco-dados | migração **0087**: `REVOKE macuxierp_config FROM macuxierp_app`; o teste (a) de `db/testes/superadmin-0033.db.test.ts` passa a provar que o `macuxierp_app` **não** consegue `SET ROLE macuxierp_config`. A API sem `MACUXIERP_SENHA_CONFIG` deixa de abrir o `/config`, e isso fica escrito na nota da versão | testes de banco verdes; a produção já rodando com o pool próprio |

**Do Alexandre, depois do deploy da v0.3.32:**
1. Criar a `MACUXIERP_SENHA_CONFIG` na VM (64 hex, `openssl rand -hex 32`) e reiniciar a api.
2. Cadastrar o autenticador no primeiro login do `/config`.

Até a variável existir, o `/config` funciona como hoje (decisão 130 A). O critério 4 da T-0090 ("pronto antes da 2ª empresa") só fecha com a variável criada e com a 0087, que revoga a membership.

## Emenda §1-B (30/11/2026, 08h24, Manaus): perfis de plataforma e gestão da equipe pelo Acesso (T-0140-B, v0.3.35)

**Base:** decisão do Alexandre (R-20261128-205823): "Aprovo a matriz e a simulação com dois perfis predefinidos. Mantenham o e-mail fixo na edição. Exibam a senha provisória uma vez ao administrador e entreguem-na ao titular por canal protegido. Exijam nova autenticação ao conceder Administração. Prossigam com a emenda e a implementação. O primeiro administrador e a recuperação continuam pelo operador." Matriz e cenários: `docs/desenho/T-0140-B-acesso-superadmin.md`.

- **Perfis (§1):** a identidade de plataforma ganha `perfil` (`PerfilPlataforma` do SDK): `superadmin` ("Administrador da plataforma"; todas as contas existentes migram para ele) e `consulta_equipe` (só `plataforma.equipe.ver`, permissão de navegação `plataforma.acesso`). A Consulta não acessa Empresas, Integrações nem a auditoria. Perfil personalizado, edição de e-mail e mais acesso para a Consulta só com decisão nova.
- **Autorização (§2):** toda rota de `/v1/plataforma/*` aplica `permiteAcaoPlataforma(perfil, acao)` com o perfil **vigente**, lido do banco junto com a sessão a cada pedido (`superadmin_sessao_por_token`, 0093), depois da troca de senha pendente e antes do arquivo, do corpo e da Idempotency-Key (403 `PERFIL_SEM_PERMISSAO`). A função SQL revalida: `exigir_superadmin()` passa a exigir o perfil `superadmin` (SQLSTATE `MXS13` → 403), e só a lista e as funções da própria conta aceitam os dois perfis. O `/auth/eu` devolve `superadmin.perfil` e as `permissoes` do perfil.
- **Rotas novas (§2; `CAMINHOS_EQUIPE_PLATAFORMA`):** `POST /equipe` (Idempotency-Key obrigatória; 201 com a senha provisória uma vez, `no-store`; o reenvio é 409 e não reexibe a senha), `PATCH /equipe/:id` (nome e perfil; e-mail fixo), `POST /equipe/:id/situacao` e `GET /equipe/auditoria` (até 100 eventos). O `GET /equipe` mostra o e-mail aos dois perfis e o perfil dos membros só ao Administrador.
- **Funções da lista fechada (§4, 0093):** `equipe_criar`, `equipe_editar`, `equipe_situacao`, `equipe_auditoria` e a `equipe_listar` com o perfil. Todas tomam a trava da equipe, revalidam a sessão e o perfil e gravam a auditoria na mesma transação (`plataforma.equipe.criar|editar|situacao`, no tenant de referência, só com ator, alvo, `request_id` e `{perfil, ativo}`; nunca nome, e-mail, senha ou hash). Erros: `MXS14` (tirar o último administrador ativo) → 409 `ULTIMO_ADMIN_EQUIPE`; `MXS15` (e-mail normalizado de outra conta de plataforma) → 409 `CONFLITO` com `detalhes.codigo` `email_em_uso`.
- **Vigência:** inativar revoga as sessões do alvo; conceder `superadmin` a uma Consulta revoga as sessões dela (nova autenticação, inclusive na entrada pelo BKO); reduzir o perfil vale na próxima chamada.
- **§5 e "Fora desta decisão":** o primeiro administrador e a recuperação de emergência (destravar, zerar TOTP, redefinir senha de outra conta) continuam só pelo `operador.sh`. A rotina da equipe (criar, editar nome e perfil, inativar e reativar, consultar a auditoria) passa ao menu Acesso.

## Emenda §2-A (01/12/2026, 02h20, Manaus): menu único, o portal abre dentro da casca do BKO (T-0159, v0.3.40)

**Base:** pedidos e decisões literais do Alexandre de 30/11/2026 (Manaus), em `.coord/tarefas/T-0159.md`: "Erro ao clicar em equipe macuxi. Nao deveria mudar o menu lateral" (TST-0012); "M1 v0.3.40"; "S3 aprovado / L1 sim"; "Tire o sub menu macuxi fdv/erp e deixe os sub menu deles atrelado direto ao menu plataforma"; "quando eu entrar em algum sub menu nao pode sair os menus lateriais"; "S4 aprovado" (logo e linha da empresa no topo do menu lateral; barra azul só com o selo, a data e o usuário; item "Integração"); "Clicar no icone macuxi sempre volta pra tela inicial". Padrão comum ERP e FDV: `docs/design/menu-padrao.md`.

**Muda:** na §2, sai "com shell próprio, sem o menu do BKO". O resto da §2 e as §1-A, §1-B e §7-A seguem valendo: identidade de plataforma fora dos tenants, sem impersonação, cookie e prefixo da API próprios, CSRF e autorização pelo perfil vigente.

### 1. Composição (layout de `/plataforma/(portal)`)
- O layout (`apps/web/src/app/plataforma/(portal)/layout.tsx`) faz a guarda do portal **antes** de compor a casca, nesta ordem, com os mesmos redirects de hoje:
  1. `exigirTokenConfig()`: sem `mx_config`, vai a `ROTA_LOGIN`;
  2. `euPlataforma(token)`: 401 vai a `ROTA_ENCERRAR`; 403 `TROCAR_SENHA` ou `deve_trocar_senha` vai a `ROTA_SENHA`; `ConfigSemPermissao` mostra o `AcessoIndisponivel`;
  3. só então a casca do BKO (`apps/web/src/app/(shell)/casca.tsx`), que faz a própria guarda pelo `contexto()` (sem sessão do BKO, login; troca de senha do BKO, `/senha`; sem filial, `/filial`).
- **Uma casca só.** A `Casca` ganha uma entrada opcional de modo portal (por exemplo, `plataforma={ eu: EuPlataforma }`), sem segunda cópia de topo, nav ou aviso. Saem `(portal)/nav-config.tsx` e `(portal)/topo-plataforma.tsx`, com os testes deles. A troca vai num PR só; nenhuma rota fica sem guarda no meio.
- **Fora da casca:** `/plataforma/sessao/*` (encerrar, expirou, situação), `/plataforma/senha` e `/plataforma/acesso-indisponivel`, além do `AcessoIndisponivel` do passo 2. Essas telas não dependem de sessão válida do portal e não montam o menu.
- **As duas sessões ficam separadas.** A casca usa só a sessão do BKO (`mx_acesso` e `mx_refresh`, path `/`) para o `EuResposta`. As páginas e ações do portal usam só o `mx_config` (path `/plataforma`) contra `/v1/plataforma/*`. Nenhum token atravessa para o outro prefixo da API (§2).
- **Mesma pessoa nas duas sessões.** No portal, o layout confere que o e-mail normalizado do `EuPlataforma.superadmin` e o do `EuResposta.usuario` são iguais, quando os dois vêm. Se forem diferentes, a sessão do portal é encerrada pelo `ROTA_ENCERRAR`. O "Sair" do BKO também revoga a sessão do portal, pelo `POST /v1/plataforma/auth/sair`, sem esperar a resposta, e apaga o `mx_config`. Isso fecha, na apps/web, a ressalva da §1-A ("sair do BKO não derruba o `/config`"). A API não muda.
- O `acesso_config` do BKO continua decidindo se o grupo Plataforma aparece. No portal, os itens seguem o `EuPlataforma` (`permissoes` e `perfil` vigentes, §1-B). Se as duas fontes divergirem, vale a mais restrita.

### 2. Sessão do portal: nada afrouxa
- Ficam iguais o cookie (`mx_config`, `HttpOnly`, `Secure`, `SameSite=Strict`, path `/plataforma`), o teto de 8 h (ou o fim da sessão do BKO, §1-A), a ociosidade de 30 min, a sessão sem refresh e a checagem em toda página (layout e página) e em toda ação (`exigirTokenConfig` e a API, que sempre revalida).
- **Sessão vencida:** o 401 de página continua indo ao `ROTA_ENCERRAR` (que nunca desloga por GET). O 401 de ação continua no `encerrarEVoltar`. Com a sessão do BKO válida, o destino mostra um aviso na casca ("A sessão da Plataforma terminou"), com o botão "Entrar de novo". O botão é um POST (server action) que reabre a sessão pelo `POST /v1/auth/config` (§1-A, com `CABECALHO_CSRF_CONFIG`) e volta à tela de antes. Nenhum GET abre sessão. O mesmo vale para o vencimento visto pelo `AvisoSessao app="config"` durante o uso.

### 3. Fonte única do grupo Plataforma (`apps/web/src/lib/config/menu-config.ts`)
- **Uma lista só.** Ela alimenta o menu lateral, a trilha e o cálculo do item ativo, no portal e nas telas do BKO:
  - Empresas (`/plataforma`, inclui `/plataforma/empresas/*`);
  - Equipe Macuxi, com Auditoria (`/plataforma/acesso/auditoria`) e Usuários (`/plataforma/acesso`);
  - Integração (`/plataforma/integracoes/fdv`);
  - Notificações (`/plataforma/notificacoes`).
- **Ordem alfabética pt-BR** (`localeCompare('pt-BR')`), garantida por teste, nos itens e dentro de Equipe Macuxi. Os subitens de Equipe Macuxi têm o mesmo tamanho dos outros itens.
- **Sem nível intermediário "Macuxi ERP" ou "Macuxi FDV"** e sem "Integrações > Macuxi FDV". Saem o `GRUPOS_CONFIG` de hoje e o subgrupo `fdv`. Item novo do FDV (Log, Chave e outros) entra direto em Plataforma, na ordem alfabética.
- **Visibilidade** pelos predicados de hoje (`mostraEmpresas`, `mostraIntegracoes`, `mostraAcesso`, `mostraAuditoria`, `mostraNotificacoes`). A API revalida tudo (§1-B).
- **Dois jeitos de abrir o mesmo item:**
  - **no portal** (sessão `mx_config` válida), o item é um link (`<a href>`);
  - **nas telas do BKO**, o item é um botão POST (server action) que entra pelo BKO (`POST /v1/auth/config`, com CSRF) e redireciona ao `href` do item. O destino só pode ser um `href` dessa lista, para não abrir redirect para fora. 403 `SEM_ACESSO_CONFIG` vai a `ROTA_ACESSO_INDISPONIVEL`. Um GET nunca abre sessão do portal.
- **Item ativo:** um cálculo só (o `ativoConfig` junta com o `hrefAtivo` do BKO) e exatamente um `aria-current="page"` por rota. No portal, o grupo Plataforma fica aberto e marcado. O hover é diferente da pílula do item ativo, pelo token do designer-ux.

### 4. Menu lateral e topo (S4)
- **Nenhum submenu troca o menu lateral.** Toda tela de `/plataforma/(portal)` mostra o mesmo menu lateral do BKO, com os módulos do tenant e o grupo Plataforma. O acordeão abre e fecha grupos, mas nunca troca a lista.
- **Logo Macuxi no topo do menu lateral,** com a linha da empresa logo abaixo. É um link para Início (`/`) em qualquer tela (BKO e portal), com `aria-label="Ir para o Início"` e foco visível. Voltar ao Início não encerra a sessão do portal.
- **Barra azul do topo** só com o selo, a data e o usuário. No portal, o selo é "Plataforma", sem trocar a cor do cabeçalho. O menu do usuário mostra o usuário do BKO e, no portal, também "Meu perfil" da plataforma (`/plataforma/perfil`) e "Sair da Plataforma" (POST, `(portal)/sair.ts`), que encerra só a sessão do portal e volta ao Início.

### 5. Testes (critério de pronto)
- Layout sem `mx_config` redireciona a `ROTA_LOGIN`.
- 401 vai a `ROTA_ENCERRAR`; `TROCAR_SENHA` vai a `ROTA_SENHA`; sem vínculo mostra o `AcessoIndisponivel`, sem menu.
- E-mails diferentes nas duas sessões encerram o portal.
- Sem `acesso_config` não há grupo Plataforma.
- Nas telas do BKO, os itens da Plataforma são só formulários POST, sem `<a>`. O destino fora da lista é recusado.
- Ordem alfabética e nenhum rótulo "Macuxi FDV" ou "Macuxi ERP" no grupo.
- Exatamente um `aria-current` por rota.
- O logo tem `href="/"` e `aria-label="Ir para o Início"` nas duas cascas.
- Os testes do ADR 0012 em `tests/` continuam verdes.
- Fumaça em 1366 e 1920 px.
- **Quem faz:** engenheiro-apps (apps/web), designer-ux (token de hover), design-de-marca (layout), testes (fumaça) e engenheiro-software (revisão final).

## Emenda §2-B (01/12/2026, 03h00, Manaus): avatar e perfil sempre do BKO; menu por perfil × empresa numa função só (T-0159, v0.3.41, TST-0016)

**Base:** pedido literal do Alexandre (01/12/2026, ~03h25, Manaus, TST-0016), em `.coord/tarefas/T-0159.md`: "Ao clicar em macuxi equipe vai para outra tela e o menu muda. [...] até mesmo o perfil no canto mudou. Da pra ver que e uma pagina nova, desnecessaria. Caso essa pagina seja do administrador da empresa macuxifdv, deve abrir a mesma pagina do cliente, so que com os menus ocultos [...] A definicao dos menus se dara conforme perfil e empresa, mas sempre usando a mesma pagina de referencia". Critérios 8 a 10 da T-0159.

**Substitui** na §2-A.4 a frase "no portal, também 'Meu perfil' da plataforma (`/plataforma/perfil`) e 'Sair da Plataforma'". O resto da §2-A segue valendo, inclusive a §2-A.2 (sessão do portal: cookie, 8 h, ociosidade de 30 min, checagem em toda página e ação, "Entrar de novo" por POST).

### 1. Avatar e perfil: sempre do BKO
- A `Casca` (`apps/web/src/app/(shell)/casca.tsx`) monta **um** `MenuUsuario`, igual nas duas áreas: `nome={eu.usuario.nome}`, `detalhe={ROTULOS_PERFIL[eu.usuario.perfil]}`, `hrefPerfil="/perfil"`, `hrefSenha="/senha"`, `comDestino`, `sair={sairAction}`. Nada do `EuPlataforma` chega ao cabeçalho.
- A prop `portal` da `Casca` perde o `nome`: passa a ser `plataforma?: { filtro: FiltroPlataforma }` (só o filtro do grupo Plataforma). `DadosPortal.nome` sai. A única diferença visível entre as áreas continua sendo o selo "Plataforma" (§2-A.4) e os itens do grupo Plataforma como link (§2-A.3).
- **Sai "Sair da Plataforma" do avatar.** O "Sair" do BKO já encerra as duas sessões (§2-A.1). A `sairConfigAcao` (`(portal)/sair.ts`) deixa de ser importada pela casca; se não sobrar outro uso, sai com o teste dela.
- **`/plataforma/perfil` deixa de ser página.** Saem `(portal)/perfil/dados-perfil.tsx` e o teste dele; `(portal)/perfil/page.tsx` vira só `redirect('/perfil')` (o perfil do BKO, na mesma casca). Link antigo ou favorito cai no perfil do BKO, sem 404.
- **Senha:** "Alterar senha" do avatar é sempre a do BKO (`/senha`). A `/plataforma/senha` fica só para a troca **obrigatória** da credencial de plataforma (403 `TROCAR_SENHA` do portal, §2-A.1 passo 2), fora da casca, como hoje.

### 2. Função única do menu: `montarMenuCasca` (`apps/web/src/lib/menu-casca.ts`)
- Assinatura (pura, sem I/O; o nome evita colidir com o `montarMenu` de `lib/menu.ts`, que vira detalhe interno dela):
  `montarMenuCasca({ perfil, empresa, modulos, acessoConfig, filtroPlataforma, manifestos = MANIFESTOS, paginas = PAGINAS_REGISTRADAS }): { grupos: GrupoVisual[]; fora: TelaForaDoMenu[] }`
  - `perfil` = `eu.usuario.perfil`; `empresa` = `eu.empresa` (usa só o `slug`); `modulos` = `eu.modulos`; `acessoConfig` = `eu.acesso_config === true`; `filtroPlataforma` = o filtro do `EuPlataforma` no portal, `undefined` no BKO.
- Ela chama `montarMenu`, `agruparMenu` e `telasForaDoMenu` e aplica a regra abaixo. **A `Casca` é a única chamadora** e não chama mais `agruparMenu` nem `telasForaDoMenu` direto. A trilha e o item ativo usam o `grupos` que ela devolve.
- **Regra perfil × empresa (a mesma página de referência, só muda o que aparece):**
  1. `ehEmpresaEquipe` = `empresa.slug` normalizado (`trim().toLowerCase()`) igual a `SLUG_EMPRESA_EQUIPE` (`'macuxifdv'`, constante exportada do mesmo arquivo).
  2. **Equipe com perfil de plataforma** (`ehEmpresaEquipe && acessoConfig`): os grupos devolvidos são **só** o grupo Plataforma (filtrado por `filtroPlataforma` no portal; no BKO, os itens POST da §2-A.3). Os demais grupos ficam ocultos. "Início" continua pelo logo (§2-A.4).
  3. **Equipe sem perfil de plataforma** (`ehEmpresaEquipe && !acessoConfig`): menu normal do perfil do BKO, sem Plataforma.
  4. **Cliente** (`!ehEmpresaEquipe`): menu normal do perfil do BKO e **nunca** o grupo Plataforma, mesmo com `acesso_config`.
  - Ocultar é só menu: a API continua revalidando perfil, tenant e licença do módulo em toda rota (regra 6), e o portal continua exigindo o `mx_config` (§2-A.1).
- **Guarda do portal coerente com o menu:** o layout de `/plataforma/(portal)` passa a exigir também `ehEmpresaEquipe` (além de `acesso_config` e do mesmo e-mail). Cliente com `mx_config` vai a `ROTA_ENCERRAR`. O POST de entrada pela casca do BKO só existe quando o grupo aparece.

### 3. Como se identifica a "empresa macuxifdv" (premissa)
- Não há marca explícita no banco: o slug `macuxi` é reservado ao login do superadmin e nunca vira empresa (0049, `SLUGS_RESERVADOS`), e nenhum seed cria a empresa da equipe. A 0049 registra que `macuxifdv` continua livre.
- **Premissa:** a equipe Macuxi usa no BKO uma empresa com o código (slug) `macuxifdv`. A comparação é pelo `EuResposta.empresa.slug` (único e normalizado no banco), sem ler tabela nem mudar contrato. **Antes do deploy da v0.3.41, o Alexandre confirma o código da empresa da equipe em produção**; se for outro, muda só a constante `SLUG_EMPRESA_EQUIPE`.
- Evolução fora desta emenda: uma marca no tenant (`plataforma.tenant.equipe_macuxi`) exposta como `EuResposta.empresa.equipe` (opcional, expand), só com pedido novo ao banco-dados e emenda desta ADR.

### 4. Testes (critério de pronto)
- `lib/menu-casca.test.ts` (tabela perfil × empresa):
  - empresa `macuxifdv` + `acesso_config`: só o grupo `plataforma`, no BKO e no portal (com o filtro do `EuPlataforma`: `consulta_equipe` vê só Equipe Macuxi > Usuários);
  - empresa `macuxifdv` sem `acesso_config`: grupos do perfil, sem `plataforma`;
  - cliente com e sem `acesso_config`: nunca o grupo `plataforma`;
  - slug com espaços e maiúsculas (`' MacuxiFDV '`) conta como equipe.
- `(shell)/casca-unica.test.tsx` (falha se a Plataforma divergir do BKO): renderiza a `Casca` com o mesmo `EuResposta` nos dois modos e confere que o `MenuUsuario` recebe as **mesmas** props (nome e perfil do BKO, `/perfil`, `/senha`, `sairAction`), que o cabeçalho só difere pelo selo "Plataforma" e que a prop `plataforma` não tem `nome`.
- Guarda estática no mesmo teste: em `apps/web/src/app/**`, `MenuUsuario` aparece só na `casca.tsx`, e `agruparMenu`/`telasForaDoMenu` só dentro de `montarMenuCasca`; não existe `(portal)/perfil/dados-perfil.tsx`; `(portal)/perfil/page.tsx` só redireciona para `/perfil`.
- Layout do portal: cliente (slug diferente) com `mx_config` vai a `ROTA_ENCERRAR`; os testes da §2-A.5 continuam verdes (sem `mx_config`, 401, `TROCAR_SENHA`, e-mails diferentes, um `aria-current` por rota).
- Sessão do portal inalterada: `lib/config/sessao.test.ts` e os testes de `tests/` do ADR 0012 (8 h, ociosidade de 30 min) seguem verdes sem mudança.
- Fumaça em 1366 e 1920 px: o avatar mostra o mesmo nome no Início e em `/plataforma/acesso`.
- **Quem faz:** engenheiro-apps (apps/web, ~60 min), testes (fumaça), engenheiro-software (revisão final).

## Emenda §2-C (01/12/2026, 04h06, Manaus): portal sem sessão do BKO (T-0159, regressão v0.3.40)

O login único com destino `config` grava só o cookie do portal (`mx_config`, path `/plataforma`). Sem cookie do BKO (`mx_acesso`/`mx_refresh`), o layout de `/plataforma/(portal)` não chama `contexto()`: a mesma Casca abre só com o grupo Plataforma e com o MenuUsuario do superadmin do portal ('Ver perfil' → `/plataforma/perfil`, 'Alterar senha' → `/plataforma/senha`, 'Sair' revoga na API e apaga `mx_config`). Com qualquer cookie do BKO presente, a §2-A.1 continua valendo sem mudança, e `/plataforma/perfil` → `/perfil`.

A autorização do portal é sempre o token do portal (8 h de teto, 30 min de inatividade), conferido em toda página, ação e rota, e revalidado pela API. A conferência §2-A.1 serve só para impedir que duas pessoas misturem sessões no mesmo navegador. Não é um segundo fator, e a ausência do BKO não amplia permissão.

Corrige a premissa da T-0159 'entrada no portal só pela sessão do BKO'. Ressalva conhecida: com cookie do BKO vencido, `contexto()` manda ao login do BKO até a pessoa entrar ou sair do BKO.

## Emenda §1-C (01/12/2026, 07h02, Manaus): perfis Master, Administrador e Analista; e-mail editável; senha temporária por e-mail (T-0165, etapa 1)

- **Status:** **Proposta, aguarda o aprovado do Alexandre.** Nada de código de produção até o "aprovado" (etapa 2).
- **Base:** pedido do Alexandre (01/12/2026, ~07h20, Manaus, literal): "Cade a opção de alterar a senha do usuario? preciso que o sistema de a opção de alterar o etá abaixo mail do usuario, e enviar uma senha temporaria para ele. isso vale para o ERP e FDV. nao vi a opção de criar e editar perfil de usuario. preciso ter os perfis Master (o que tem acesso a tudo, é o superadmin e o acesso a ele só pode ser criado via banco), Administrador (que faz tudo, mas está abaixo do master), Analista (faz consultas, entra nas empresas, pode criar e deletar usuarios dos clientes, está abaixo do Master e do Administrador, e nao pode editar nem criar usuarios na plataforma, exceto se for nas contas dos clientes." Decisões de 01/12/2026, ~07h30 (literal, via gerente): "PF1 não. o master pode editar as permissoes dos perfis. / PF2 sim / PF3 sim" (`.coord/tarefas/T-0165.md`). Simulação das telas: designer-ux, `nuvem/T-0165-designer-ux-simulacao`.
- **Muda:** a §1-B em três pontos: (1) os perfis passam de dois para três, com o Master; (2) "Mantenham o e-mail fixo na edição" (R-20261128-205823) sai: o e-mail passa a ser editável, com nova autenticação; (3) "Exibam a senha provisória uma vez ao administrador" sai: ninguém vê nem digita a senha de outra pessoa, e a senha temporária vai só por e-mail ao titular. Vale para a equipe da plataforma e para os usuários dos clientes (/config e BKO). A §5 continua: o Master nasce e se recupera só pelo `operador.sh`. Sem impersonação (a §1 continua).
- **RN reservadas** (o maior número no `docs/produto/03-regras-de-negocio.md` do `origin/main` em a80b7ec é a RN-CORE-52): **RN-CORE-53 a RN-CORE-59**. O texto do §7 é a proposta; o doc 03 é do gerente-projetos e recebe as RN depois do "aprovado".

### 1. Perfis e mapeamento (sem perfil novo pela tela)

| Perfil (rótulo) | Código no banco e no SDK | Nível | De onde vem |
|---|---|---|---|
| **Master** | `superadmin` (mantido) | 3 | só pelo `operador.sh criar-superadmin` (§5). Nunca aparece em "+ Novo" nem no seletor de perfil |
| **Administrador** | `administrador` (novo) | 2 | criado pela tela por Master ou Administrador |
| **Analista** | `consulta_equipe` (mantido, escopo ampliado) | 1 | criado pela tela por Master ou Administrador |

- Os códigos `superadmin` e `consulta_equipe` ficam como estão para a migração ser **aditiva** (a API anterior roda sobre ela durante a publicação, como na 0093). Mudam só os rótulos (`ROTULO_PERFIL_PLATAFORMA`). `PerfilPlataforma` ganha o valor `administrador` (enum maior; a apps/web é o único consumidor e sai junto).
- **Contas que já existem** com `superadmin`: decisão **D1** (§9). Recomendação: a conta criada pelo operador (auditoria `plataforma.superadmin.criar`) fica Master; a criada ou promovida pela tela (`plataforma.equipe.criar` ou `.editar` com perfil `superadmin`) vira Administrador, porque o Master "só pode ser criado via banco".
- O MXS14 (último administrador ativo, 0093) passa a proteger o Master no `operador.sh superadmin --desativar` (a plataforma nunca fica sem Master ativo). Pela tela ninguém inativa o Master; para o Administrador não há mínimo (o Master cobre a plataforma).

### 2. Matriz padrão e o que o Master edita (PF1)
O Master tem sempre tudo e não é editável. As permissões de Administrador e Analista são uma **matriz por assunto × verbo**, com o padrão abaixo, que o Master muda na tela Plataforma › Perfis (só para ele; sem "+ Novo" em Perfis). Toda mudança grava auditoria. As **travas fixas** (§3) valem acima da matriz: nem o Master as desliga.

| Ação | Master | Administrador | Analista |
|---|---|---|---|
| Ver a lista de usuários da plataforma | ✔ | ✔ | ✔ (sem o perfil dos outros, como hoje) |
| Criar, editar, inativar Master | só `operador.sh` | ✖ (trava) | ✖ (trava) |
| Criar, editar, inativar Administrador | ✔ | ✔ (não o próprio perfil nem a própria situação) | ✖ (trava) |
| Criar, editar, inativar Analista | ✔ | ✔ | ✖ (trava; não muda o próprio perfil) |
| Usuários dos clientes: ver, criar, editar, inativar, reativar, excluir | ✔ | ✔ | ✔ |
| Trocar e-mail (com a senha de quem edita) | ✔ (Administrador, Analista e clientes) | ✔ (Administrador, Analista e clientes) | ✔ (só clientes) |
| Enviar senha temporária | ✔ (Administrador, Analista e clientes) | ✔ (Administrador, Analista e clientes) | ✔ (só clientes) |
| Entrar na empresa (abrir a empresa no /config: dados, módulos, usuários, integração) | ✔ | ✔ | ✔ (consulta) |
| Empresas: criar, situação, módulos, Ficha da Receita, trocar CNPJ, cargas e zerar | ✔ | ✔ | ✖ (padrão) |
| Integração FDV e entrada: ver | ✔ | ✔ | ✔ |
| Integração: configurar, operar, copiar chave (RN-CORE-42) | ✔ | ✔ | ✖ (padrão) |
| Notificações: ver | ✔ | ✔ | ✔ |
| Notificações: publicar e retirar (RN-CORE-49) | ✔ | ✔ | ✖ (padrão) |
| Auditoria: ver | ✔ | ✔ | ✔ |
| Perfis: ver e editar a matriz | ✔ | ✖ (trava) | ✖ (trava) |

"✖ (trava)" não muda pela matriz; "✖ (padrão)" o Master pode ligar. "Entrar na empresa" é abrir a empresa no /config, nunca usar o BKO como usuário do cliente: a impersonação continua fora (§1; mudar isso pede ADR nova, decisão **D6**).

**Assuntos e verbos da tela Perfis** (lista fechada do SDK, `MATRIZ_PADRAO_PLATAFORMA`): Empresas, Usuários da plataforma, Usuários dos clientes, Integração, Auditoria, Notificações × ver, criar, editar, inativar. Cada `AcaoPlataforma` do SDK tem exatamente um par (assunto, verbo) em `ASSUNTO_DA_ACAO_PLATAFORMA` (ex.: `plataforma.empresa.trocar_cnpj` → Empresas/editar; `plataforma.cadastros.zerar` → Empresas/inativar; `plataforma.integracao_fdv.operar` → Integração/editar; trocar e-mail e enviar senha temporária → editar, no assunto do alvo). Ação nova sem par não compila (teste do SDK).

### 3. Travas fixas (fora da matriz)
1. **Master:** tudo, sempre. Nasce, troca a senha, troca o e-mail e é inativado só pelo `operador.sh` (§5). Pela tela ninguém o edita, inativa, troca a senha ou o e-mail, nem envia senha temporária a ele; ele não aparece no seletor de perfil.
2. **Hierarquia:** ninguém age sobre conta de nível acima do seu (Master 3 > Administrador 2 > Analista 1) nem concede perfil acima do seu. O Administrador age sobre Administrador (mesmo nível), menos sobre si mesmo.
3. **Usuários da plataforma** (criar, editar, inativar, trocar e-mail e enviar senha temporária a conta da plataforma) nunca para o Analista, mesmo que o Master ligue (decisão **D3**; a recomendação é a trava, pelo literal "nao pode editar nem criar usuarios na plataforma").
4. Ninguém muda o próprio perfil nem a própria situação; a própria senha, só pela troca com a senha atual (RN-CORE-10); o próprio e-mail fica fora desta versão (decisão **D7**).
5. Perfis: só o Master vê e edita.

### 4. E-mail editável (PF2)
- Quem pode: §2 e §3. Na equipe, `PATCH /equipe/:id` aceita `email`; nos clientes, o editar do usuário no /config (`plataforma.usuario.editar`) e no BKO (`core.usuario.gerir`) aceita `email`.
- **Nova autenticação:** trocar o e-mail exige a senha de quem edita no mesmo pedido (`senha_confirmacao`), no molde da RN-CORE-42 (ADR 0024 §5): a senha errada não conta como falha de login; no máximo 5 tentativas por pessoa a cada 15 min, certas ou erradas (429 com o tempo de espera); a recusa vai à auditoria (`superadmin_confirmar_senha_recusada`, 0105, com o `p_acao` da troca; no BKO, o equivalente do core).
- Unicidade: RN-CORE-18 nos clientes (409 `email_em_uso`); MXS15 na equipe. Normalizado em minúsculas e sem espaços.
- **Aviso ao e-mail antigo** (depois da resposta, `agendarEnvioEmail`): "O e-mail de acesso da sua conta Macuxi ERP foi alterado em DD/MM/AAAA às HHhMM (Manaus). Se você não reconhece a mudança, fale com o administrador." Sem o e-mail novo e sem nome. O e-mail novo só recebe mensagem quando houver senha temporária.
- Não revoga as sessões do alvo (a sessão é do id, não do e-mail). Quem suspeita de invasão usa Inativar, que revoga.
- **Auditoria sem e-mail em claro (LGPD):** a ação grava `depois = { de_hmac, para_hmac }`, cada um o HMAC-SHA256 do e-mail normalizado com a subchave da finalidade `auditoria-email` (HKDF do `cifra.ts`, chave do servidor, ADR 0024 §2), em hex truncado a 32. O hash puro (SHA-256 sem chave) fica recusado: e-mail se adivinha por dicionário. Com a chave, a Macuxi responde "esta troca foi de/para o e-mail X?" sem guardar o e-mail; sem a chave, o registro não revela nada. A tela da auditoria mostra "E-mail alterado", com quem e quando. A máscara (`a•••@dominio`) é a opção B da decisão **D4**.

### 5. Senha temporária por e-mail (PF3)
- Botão "Enviar senha temporária" (no "Ações ▾" da linha e no rodapé da janela Editar). Não pede a senha de quem envia: não revela nada e vai ao titular.
- Gerada pela fonte única `senha-temporaria.ts` (RN-CORE-10, 18 caracteres); grava só o hash argon2id nas colunas da 0048 (`senha_temporaria_hash`, `senha_temporaria_expira_em`), com **24 h** e uso único; um envio novo substitui o anterior (o mesmo campo do Esqueci). Entrar com ela leva à troca obrigatória (RN-CORE-10, `motivo_troca` = temporária) e zera a trava (RN-CORE-15). O "Esqueci a senha" segue com 72 h (decisão **D5**).
- **Não revoga as sessões nem a senha atual no envio** (decidido aqui): o envio não prova invasão; revogar daria a quem envia (inclusive ao Analista) um jeito de derrubar a sessão de qualquer usuário do cliente e deixaria o titular sem acesso até ler o e-mail. A troca da senha feita com a temporária encerra as outras sessões (RN-CORE-10). Para cortar o acesso, Inativar.
- **Criar usuário** (equipe e clientes) deixa de devolver a senha provisória: a conta nasce com `deve_trocar_senha`, e o e-mail de boas-vindas leva a temporária de 24 h. As rotas que devolvem senha (`POST /equipe` 201 com a senha, `plataforma.admin.redefinir_senha`, `plataforma.usuario.redefinir_senha` e o redefinir do BKO) mudam de contrato para `{ email_enviado: true }`, sem a senha; o `Cache-Control: no-store` continua. Consumidor único: a apps/web, no mesmo lote da etapa 2 (aviso a todos no recado da etapa 2).
- **Envio:** pela porta de e-mail da API (`apps/api/src/email/porta.ts`, `agendarEnvioEmail`, 2 tentativas), como o Esqueci; sem fila nova no worker nesta versão. Sem SMTP: decisão **D2**. O log leva só o `envio_id`, nunca o destinatário, a senha ou o texto.
- **Modelos** (designer-ux, `docs/design/emails/`): "Sua senha temporária" (enviada pela equipe), "Boas-vindas ao Macuxi ERP" e "Seu e-mail de acesso foi alterado". Funções puras no SDK, como a `emailSenhaTemporaria`.
- **Limites:** por quem envia, 20 envios por hora (429 com o tempo de espera); por alvo, 1 a cada 60 s (evita o duplo clique e a caixa cheia). Nenhum limite trava o Esqueci do titular (pedido de 26/11, 21h21).
- Auditoria: `.enviar_senha_temporaria` com `{ validade_horas: 24 }`; nunca a senha, o hash ou o e-mail.

### 6. Clientes: ordem dos perfis (RN-CORE-01)
Ordem do cliente: **administrador (4) > gerente (3) > supervisor (2) > faturista, fiscal, vendedor, administrativo, leitura e analista de implantação (1)** (os níveis 1 a 3 são os da RN-CORE-43). Hoje só o administrador tem `core.usuario.gerir`; a regra "ninguém age sobre quem está acima nem concede perfil acima do seu" fica escrita para o caso de a permissão um dia ir a outro perfil. O administrador age sobre administrador, menos sobre o último ativo (RN-CORE-01). A equipe da plataforma (Master, Administrador, Analista) está acima de todo perfil do cliente, e o cliente nunca vê nem mexe em conta da plataforma (identidades separadas, §1).

### 7. RN propostas (reservadas; texto para o doc 03 depois do "aprovado")
- **RN-CORE-53** Perfis da plataforma: Master, Administrador e Analista, fixos, sem perfil novo pela tela. O Master nasce só pelo `operador.sh`; ninguém o edita, inativa, troca a senha ou o e-mail pela tela.
- **RN-CORE-54** Hierarquia: ninguém age sobre conta de nível acima do seu nem concede perfil acima do seu, na plataforma (Master > Administrador > Analista) e no cliente (§6). Ninguém muda o próprio perfil nem a própria situação. O Analista nunca cria, edita, inativa ou envia senha a conta da plataforma.
- **RN-CORE-55** Matriz editável: o Master edita as permissões de Administrador e Analista na tela Perfis (assunto × verbo, §2), com auditoria (`plataforma.perfil.editar`, `antes` e `depois` só com os pares mudados). As travas da RN-CORE-53 e da RN-CORE-54 ficam fora da matriz. A permissão vigente é lida do banco a cada pedido.
- **RN-CORE-56** Trocar e-mail: exige a senha de quem edita (5 tentativas a cada 15 min, sem contar como falha de login), respeita a RN-CORE-18, avisa o e-mail antigo sem citar o novo e audita só o HMAC de/para.
- **RN-CORE-57** Senha temporária enviada pela equipe ou pelo administrador do cliente: só por e-mail ao titular, 24 h, uso único, substitui a anterior, em paralelo à senha atual, sem revogar sessões; leva à troca obrigatória. Limites: 20 por hora por quem envia; 1 a cada 60 s por alvo.
- **RN-CORE-58** Ninguém vê nem digita a senha de outra pessoa: criar usuário e redefinir passam a enviar a temporária por e-mail; nenhuma resposta da API devolve senha de terceiro. Ficam fora o `operador.sh` (terminal do operador) e os códigos de recuperação do próprio TOTP.
- **RN-CORE-59** Entrar na empresa: abre a empresa no /config com as permissões do perfil; nunca o BKO como usuário do cliente (sem impersonação).

### 8. O que muda, por camada (etapa 2)
- **SDK (`packages/platform-sdk`):** `PerfilPlataforma` com `administrador`; rótulos Master, Administrador e Analista; `NIVEL_PERFIL_PLATAFORMA`; `MATRIZ_PADRAO_PLATAFORMA`, `ASSUNTO_DA_ACAO_PLATAFORMA` e o contrato `MatrizPermissoesPlataforma` (Zod); `permiteAcaoPlataforma(perfil, acao, matriz)` passa a receber a matriz vigente (o Master ignora a matriz; as travas da §3 vêm antes dela); `podeAgirSobrePlataforma(ator, alvo, acao)` (função pura, testes citando RN-CORE-53 e 54); `permissoesDoPerfilPlataforma` ganha `plataforma.auditoria`, `plataforma.notificacoes` e `plataforma.perfis` para o menu; ações novas `plataforma.equipe.trocar_email`, `plataforma.equipe.enviar_senha_temporaria`, `plataforma.usuario.trocar_email`, `plataforma.usuario.enviar_senha_temporaria`, `plataforma.perfil.ver` e `plataforma.perfil.editar`; contratos do editar com `email` e `senha_confirmacao`; `CAMINHOS_PERFIS_PLATAFORMA`; os três modelos de e-mail; `hmacEmailAuditoria` (subchave `auditoria-email`).
- **Banco (migração nova, número a reservar pelo gerente; a maior hoje é a 0108):** CHECK de `perfil` com `administrador`; tabela `plataforma.perfil_permissao` (regra 5, tenant de referência, sem GRANT; `perfil`, `assunto`, `verbo`, `permitido`), semeada com o padrão; a `exigir_superadmin()` (0093) dá lugar a `exigir_permissao_plataforma(assunto, verbo)`, que lê a matriz, e a `exigir_pode_agir(alvo_perfil)`, com a hierarquia (SQLSTATE novo `MXS16` → 403 `HIERARQUIA`); `equipe_criar` sem `p_senha_hash` de senha exibida (grava a temporária) e com a trava do perfil; `equipe_editar` com `p_email` e os HMAC de/para; novas `equipe_enviar_senha_temporaria`, `usuario_enviar_senha_temporaria`, `perfis_ler` e `perfis_editar`; `empresa_usuario_editar` (0078) com o e-mail; `superadmin_sessao_por_token` devolve a matriz vigente (coluna no fim). Todas SECURITY DEFINER, `search_path` fixo, EXECUTE só do `macuxierp_config`, auditoria na mesma transação, nunca e-mail, senha ou hash na auditoria. No `superadmin.mjs` do operador, o `--desativar` recusa o último Master ativo.
- **API (`apps/api`):** `/v1/plataforma/equipe/*` (editar com e-mail; `POST /equipe/:id/senha-temporaria`), `/v1/plataforma/perfis` (`GET`; `PUT` com Idempotency-Key), a confirmação de senha reaproveitando o limite da RN-CORE-42, o envio pela porta de e-mail, os limites da §5 em memória (como o do IP) e a redação do pino com `senha_confirmacao`.
- **Core (`modules/core`):** domain `podeAgirSobreUsuarioCliente` (ordem da §6, testes citando RN-CORE-54); BKO e plugin do /config com `email` no editar e `POST .../usuarios/:id/senha-temporaria`; criar e redefinir sem devolver senha; auditoria `core.usuario.email_alterado` (HMAC) e `core.usuario.senha_temporaria_enviada`. O `core.usuario.alterado@1` não muda (o evento não leva e-mail).
- **Web (`apps/web`):** Usuários (lista e janelas Editar e "+ Novo", sem Master no seletor; "Enviar senha temporária"; confirmação de senha ao trocar o e-mail), Perfis (só o Master: lista e janela da matriz) e Usuários do BKO com e-mail e senha temporária; regras 11 e 12; prints em 1366 e 1920 px.

### 9. Decisões do Alexandre (opções curtas; recomendação em negrito)
- **D1 — contas `superadmin` de hoje:** **A) as criadas pelo operador ficam Master; as da tela viram Administrador** · B) todas ficam Master.
- **D2 — sem SMTP (homologação, ou produção sem os PROD_SMTP_*):** **A) criar segue e a conta fica "Aguardando e-mail" até o envio; "Enviar senha temporária" fica desabilitado, com aviso** · B) volta a exibir a senha uma vez (quebra "ninguém vê a senha do outro").
- **D3 — Analista e usuários da plataforma:** **A) trava fixa, nem o Master liga** · B) o Master pode ligar pela matriz (só sobre Analistas).
- **D4 — "de/para" do e-mail na auditoria:** **A) só HMAC (nada legível)** · B) HMAC e a máscara `a•••@dominio`.
- **D5 — validade da temporária:** **A) 24 h no envio pela equipe e 72 h no Esqueci (como hoje)** · B) 24 h nos dois.
- **D6 — "entra nas empresas":** **A) abrir a empresa no /config (sem impersonação)** · B) entrar no BKO do cliente (ADR nova, auditoria por ação, fora desta versão).
- **D7 — o próprio e-mail:** **A) só outra pessoa com permissão troca (fora do "Meu perfil" nesta versão)** · B) o "Meu perfil" troca o próprio, com a senha e a confirmação no e-mail novo.

### 10. FDV (o que copiar; nenhum agente do ERP altera o `aloirr/macuxifdv`)
O FDV copia a regra, não o código: os três perfis da plataforma, com as travas da §3 e a matriz editável só pelo Master; e-mail editável com nova autenticação, aviso ao e-mail antigo e auditoria por HMAC; senha temporária por e-mail (24 h, uso único, sem revogar no envio); nenhuma resposta devolve senha de terceiro; a ordem dos perfis do cliente do FDV no lugar da §6; e as mesmas decisões D1 a D7. O gerente leva ao Alexandre como tarefa do FDV, com as RN equivalentes numeradas lá.

### 11. Quem faz o quê (etapa 2, depois do "aprovado"; previsão = tempo do dono + 15%)
Ordem: E2 → E3 (API e core em paralelo) → E4 (telas; começa com os contratos do E3) → E5.

| Etapa | Dono | Entrega | Pronto quando | Previsão |
|---|---|---|---|---|
| E1 | engenheiro-software | esta emenda | "aprovado" e merge | feita |
| E1b | designer-ux | textos dos três e-mails e das janelas | modelos em `docs/design/emails/` | 30 min + 15% = 35 min |
| E2 | banco-dados | a migração da §8 (perfil, `perfil_permissao`, funções novas e alteradas, MXS16, operador) e `db/testes/*.db.test.ts`: Master intocável pela tela, hierarquia, trava do Analista, matriz lida a cada chamada, auditoria sem e-mail | testes de banco verdes com `MACUXI_PG_EXIGIR=1` | 150 min + 15% = 173 min |
| E3 | engenheiro-software | SDK e API da §8, modelos de e-mail no SDK, `superadmin.mjs` | unitários e de banco da API verdes | 180 min + 15% = 207 min |
| E3 | modulo-core | domain da §6 (RN-CORE-54), usuários dos clientes no BKO e no /config com e-mail e temporária, criar e redefinir sem senha | testes do core verdes | 150 min + 15% = 173 min |
| E4 | engenheiro-apps | telas da §8 (Usuários, Perfis, BKO) | prints em 1366 e 1920 px validados pelo `design-de-marca` | 180 min + 15% = 207 min |
| E5 | testes, corretor-redundancias e engenheiro-software | `tests/`: matriz × perfil, Master fora da tela, senha nunca em resposta ou log, limites, aviso ao e-mail antigo; corretor; revisão | suíte verde; revisão sem 🔴 | (90 + 30 + 30) min + 15% = 173 min |

Caminho crítico: E2 173 + E3 207 + E4 207 (sobrepõe uns 60 min ao E3) + E5 173 ≈ 700 min (cerca de 11h40).
