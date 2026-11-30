# Simulação do menu Empresa e Acesso (ERP e FDV)

Simulação estática (HTML + PNG), sem código de produção. Feita pelo `designer-ux` em 30/11/2026 (Manaus), com os pareceres do `corretor-redundancias` e do `design-de-marca` já acatados (ver seção 6). **Aguarda o "aprovo" do Alexandre.**

## 1. Pedido literal do Alexandre (30/11/2026, ~11h05, Manaus)

> "config do erp e do fdv deve ter os menus laterais com o menu 'Acesso' com o sub menu usuários embaixo, o menu Empresa com os submenus dados cadastrais, licenças e integração. na integração deve ser duas abas: 'API, Conector'. nelas terá um cabeçalho bem simples com os dados e a tabela embaixo com os status de cada endpoint… o config na verdade vai fazer parte do menu geral do erp e do fdv, quando o usuario logar, sem precisar ir até /config. os menus relacionados a empresa e integração que já existem… devem mesclar e fazer partes destes novos."

(Reticências do próprio pedido, como recebido pelo designer.)

## 2. Arquivos

Telas: 1 menu (com o mapa "Para onde foi cada item") · 2 Empresa › Dados cadastrais · 3 Empresa › Licenças · 4 Empresa › Integração › API · 5 Empresa › Integração › Conector · 6 Acesso › Usuários · 7 Plataforma (time Macuxi) · 8 Usuário › Dados e acesso · 9 Usuário › Hierarquia · 10 Usuário › Carteira (as telas 8 a 10 e a hierarquia na tela 6 vieram no acréscimo da seção 9).

| Tela | ERP 1366 | ERP 1920 | FDV 1366 | FDV 390 | HTML (4 formatos) |
|---|---|---|---|---|---|
| 1 Menu | `erp-1366-1-menu.png` | `erp-1920-1-menu.png` | `fdv-1366-1-menu.png` | `fdv-390-1-menu.png` | `html/<formato>-1-menu.html` |
| 2 Dados cadastrais | `erp-1366-2-dados-cadastrais.png` | `erp-1920-2-…` | `fdv-1366-2-…` | `fdv-390-2-…` | `html/<formato>-2-dados-cadastrais.html` |
| 3 Licenças | `erp-1366-3-licencas.png` | `erp-1920-3-…` | `fdv-1366-3-…` | `fdv-390-3-…` | `html/<formato>-3-licencas.html` |
| 4 Integração › API | `erp-1366-4-integracao-api.png` | `erp-1920-4-…` | `fdv-1366-4-…` | `fdv-390-4-…` | `html/<formato>-4-integracao-api.html` |
| 5 Integração › Conector | `erp-1366-5-integracao-conector.png` | `erp-1920-5-…` | `fdv-1366-5-…` | `fdv-390-5-…` | `html/<formato>-5-integracao-conector.html` |
| 6 Acesso › Usuários | `erp-1366-6-acesso-usuarios.png` | `erp-1920-6-…` | `fdv-1366-6-…` | `fdv-390-6-…` | `html/<formato>-6-acesso-usuarios.html` |
| 7 Plataforma | `erp-1366-7-plataforma-time-macuxi.png` | `erp-1920-7-…` | `fdv-1366-7-…` | `fdv-390-7-…` | `html/<formato>-7-plataforma-time-macuxi.html` |
| 8 Usuário › Dados e acesso | `erp-1366-8-usuario-dados-acesso.png` | `erp-1920-8-…` | `fdv-1366-8-…` | `fdv-390-8-…` | `html/<formato>-8-usuario-dados-acesso.html` |
| 9 Usuário › Hierarquia | `erp-1366-9-usuario-hierarquia.png` | `erp-1920-9-…` | `fdv-1366-9-…` | `fdv-390-9-…` | `html/<formato>-9-usuario-hierarquia.html` |
| 10 Usuário › Carteira | `erp-1366-10-usuario-carteira.png` | `erp-1920-10-…` | `fdv-1366-10-…` | `fdv-390-10-…` | `html/<formato>-10-usuario-carteira.html` |

40 PNGs (10 telas × 4 formatos). `gerar.mjs` gera tudo (`node gerar.mjs`, nesta pasta; usa o Playwright do repositório e os tokens de `packages/ui/src/tokens.css`). A conferência é em 1366 e 1920 px (computador) e em 390 px (celular, só o FDV).

## 3. Mapa antes → depois do menu

**ERP**

| Antes | Agora |
|---|---|
| Empresa › Empresa | Empresa › Dados cadastrais |
| (não existia) | Empresa › Licenças (novo) |
| Integrações › Macuxi FDV | Empresa › Integração › aba Conector |
| Sistema do cliente → ERP | Empresa › Integração › aba API |
| Usuários e perfis | Acesso › Usuários |
| Equipe e carteira | Acesso › Usuários (perfil, superior e aba Carteira) |
| grupo Integrações e portal `/config` | saem |

**FDV**

| Antes | Agora |
|---|---|
| `/config` › aba Empresa | Empresa › Dados cadastrais |
| (não existia) | Empresa › Licenças (novo) |
| `/config` › Integração via Conector | Empresa › Integração › aba Conector |
| `/config` › Integração via API | Empresa › Integração › aba API |
| `/config` › Acesso | Acesso › Usuários |
| Equipe › Vendedores e Promotores | Acesso › Usuários (perfil, superior e aba Carteira) |

O menu passa a ser **único** para a empresa: os grupos de negócio, depois **Empresa** (Dados cadastrais, Licenças, Integração) e **Acesso** (Usuários). O visual do menu é o do shell atual (`apps/web/src/app/globals.css`): títulos de grupo em caixa-alta `solClaro`, item ativo em pílula com barra laranja, divisória única entre seções, seta › / ⌄ no acordeão.

## 4. O que cada tela mostra

1. **Menu**: todos os grupos abertos (só nesta imagem) e o quadro "Para onde foi cada item". No 390 o menu abre numa gaveta sob o topo.
2. **Dados cadastrais**: dois cartões lado a lado na grade de 12 colunas (Identificação, Endereço). Rodapé da página: texto "2 alterações não salvas" (só aparece com alteração; aqui, para ilustrar) e a barra **Trazer dados da Receita Federal · Descartar · Salvar**, tudo junto.
3. **Licenças**: tabela única (Módulo, Situação, Desde, Usuários), sem título de bloco, sem linha "Core", célula de limite vazia quando não há limite. Só leitura: sem barra de rodapé.
4. **Integração › API** e 5. **Integração › Conector**: duas abas; cabeçalho simples "Chave e status" (Código, Situação "Ativa", Último contato, Chave começa com; barra Trocar chave · Copiar chave · em breve · Revogar chave) e a tabela "Cadastros" com o status de cada endpoint (Cadastro, Endpoint, Situação, Último envio, Com erro, Ações); o menu "Ações ▾" abre com Visualizar log e as ações da linha. O sentido fica no subtítulo curto do bloco.
6. **Acesso › Usuários**: busca, tabela, Editar e Ações ▾ (Duplicar · Redefinir senha · traço · Bloquear · Excluir, os dois últimos em `erroTexto`); **+ Novo** na barra do rodapé.
7. **Plataforma (time Macuxi)**: topo grafite com o selo Plataforma, seletor de empresa (só o nome e ▾, busca "Buscar empresa…"), grupo Plataforma no fim do menu e a tabela de Empresas (com a coluna Slug).

## 5. PREMISSAS (a confirmar)

a. **ERP**: API = o sistema do cliente falando com o ERP (`/v1/entrada`); Conector = ERP → Macuxi FDV. **FDV**: Conector = Conector on-premise (baixar, credencial, bases); API = o ERP falando direto com o Hub. O mesmo nome tem sentido diferente entre os produtos: **a decidir pelo Alexandre** (alternativa: terceira aba "Macuxi FDV" no ERP e "Macuxi ERP" no FDV).
b. **Time Macuxi**: seletor de empresa no topo (só para o time), topo grafite com o selo Plataforma e grupo "Plataforma" no fim do menu (Empresas, Diagnósticos, Frases da carga, Equipe Macuxi; a "Equipe Macuxi" é o antigo Acesso do `/config`). Com uma empresa selecionada, o time vê só Empresa e Acesso (sem dado de negócio, `portal-config.md`): Licenças editável só para a Plataforma (caixas de módulo + Salvar na barra do rodapé); Acesso mostra só o estado do 1º administrador e Redefinir senha.
c. **Perfis e Auditoria** (hoje em "Usuários e perfis") não têm item no pedido: o perfil é campo do usuário (6 perfis fixos da v1) e a Auditoria fica a decidir (aba em Usuários ou fora desta entrega).
d. O menu de negócio do FDV e os nomes dos módulos de licença do FDV são **ilustrativos**: não houve acesso ao repositório `aloirr/macuxifdv` nesta sessão (HTTP 403); desenhado pela descrição e pelos prints do Alexandre.
e. Os caminhos dos endpoints são ilustrativos.
f. A marca do ERP (`packages/ui/src/tokens.css`: texto 13 px, campo 34 px, canto 8 px) vale para os dois produtos. A 390 px o texto sobe para o tamanho-base 15 px e os alvos de toque ficam em 44 px.
g. Acordeão: só o grupo da tela atual abre (o PNG 1-menu abre todos para mostrar o menu completo).
h. Dados cadastrais: o código IBGE vem do CEP e não aparece aqui; "Trazer dados da Receita Federal" preenche pelo CNPJ.
i. O limite de usuários por módulo é ilustrativo ("se houver").
j. A tela Início com o mapa "Para onde foi cada item" é só da simulação; não vai para o produto.
k. As rotas antigas `/config/*` passam a redirecionar para as novas.
l. A caixa de recados (`aloirr/macuxierp-recados`) estava inacessível na sessão (HTTP 403): os recados abertos do `designer-ux` não foram lidos.

## 6. Pareceres

### Acatados (aplicados nesta versão)

| Tema | O que foi feito |
|---|---|
| Licenças | Sem linha "Core", sem título de bloco, coluna "Usuários", célula vazia sem limite (no 390 não aparece "Usuários: —"), sem texto e sem barra de rodapé (só leitura) |
| Dados cadastrais | Sem selo "Ativa" ao lado do título (só "Suspensa", quando for o caso); sem "Nenhuma alteração pendente" (o texto de estado só existe com alteração); barra do rodapé Trazer dados da Receita Federal · Descartar · Salvar, junta |
| Plataforma | Sem selo "só Macuxi" no grupo nem subtítulo; seletor do topo sem o rótulo "Empresa"; busca "Buscar empresa…"; lista sem slug e sem "Ver todas as empresas" (a lista é Plataforma › Empresas); a tabela mantém a coluna Slug |
| Vocabulário da chave | Situação "Ativa" (selo verde) nos 4 blocos "Chave e status"; previstos também "Parada" e "Revogada"; bloco da tabela chamado "Cadastros" nos dois produtos e abas, com o sentido no subtítulo curto |
| Marca | "Copiar chave · em breve" tracejado com fundo listrado em `névoa`, `aria-disabled="true"`; tokens no lugar de hex e tamanhos soltos; rótulos da ficha em `rotuloDestaque`, caixa-alta, peso 600; menu "Ações ▾" com borda `bordaTabela` e item em foco grafite sobre névoa (`docs/marca/botao-acoes.md` §3); véu do 390 começando abaixo do topo (e abaixo da faixa da empresa na tela 7); menu de Usuários com Bloquear e Excluir em `erroTexto` depois do traço |
| Menu lateral | Item ativo e títulos de grupo iguais ao shell atual, mantendo o acordeão |

Veredito do `design-de-marca`: **liberado com ajustes, 0 🔴** (itens 1 a 9; os acatados estão acima).

### Não acatados (registrados, com o motivo)

| Achado | Decisão | Motivo |
|---|---|---|
| RD-2445 (nomes API/Conector diferentes entre ERP e FDV; propor 3ª aba) | Não acatado | O Alexandre pediu literalmente duas abas "API, Conector". Fica como premissa a decidir (5a); alternativa: 3ª aba "Macuxi FDV" no ERP / "Macuxi ERP" no FDV |
| RD-2446 (tirar a coluna Endpoint) e RD-2447 (tirar o subtítulo de sentido) | Não acatados | O pedido é a "tabela com o status de cada endpoint"; o sentido é a premissa a aprovar |
| RD-2448 (tirar Copiar chave) | Não acatado | O espaço do Copiar chave foi pedido (v0.3.36) |
| RD-2449 e RD-2450 (tirar Com erro e Último envio) | Não acatados | Colunas aprovadas na SIM-LOG (Situação, Último envio, Com erro, Ações) |
| RD-2451 (título "Chave e status") e RD-2452 | Não acatados | Nome aprovado na SIM-LOG; ações por cadastro ficam no menu da linha |
| RD-2460 (Acesso com um item só) | Não acatado | Pedido literal do Alexandre (grupo Acesso com Usuários embaixo) |
| RD-2461 (Editar + Ações) | Não acatado | Padrão de cadastro proposto (`docs/design/padrao-cadastro.md`) |
| RD-2465 (tela Início explicativa) | Não acatado | É só da simulação; não vai para o produto |
| Marca, item 9 (renomear "Chave e status", "Endpoint", "+ Novo", "Core") | Não acatado | Mantidos os nomes do Alexandre e da SIM-LOG; "+ Novo" é o padrão de cadastro (o "Core" saiu por outro motivo: A1) |

Os achados RD-2445 a RD-2465 do `corretor-redundancias` ainda não foram lançados no catálogo.

**A marca reconfere os prints depois do "aprovo" do Alexandre.**

## 7. Estimativa por dono (tempo do dono + 15%)

**ERP**

| Dono | Escopo | Dono → com 15% (min) |
|---|---|---|
| engenheiro-software | ADR das rotas `/config` → menu, redirecionamentos, permissões plataforma × empresa; revisão final | 60 → 69 |
| modulo-core | Dados cadastrais, Licenças, Acesso › Usuários no padrão de cadastro | 180 → 207 |
| modulo-integracao-fdv | Aba Conector, tabela por cadastro, Visualizar log | 150 → 173 |
| modulo-cadastros | Aba API e status por cadastro (reaproveita a SIM-LOG) | 60 → 69 |
| engenheiro-apps | Shell: menu único Empresa/Acesso/Plataforma, seletor de empresa do time, fim do `/config`, abas, rodapé fixo | 300 → 345 |
| designer-ux | Abas, rodapé de página, ficha de chave, revisão | 90 → 104 |
| banco-dados | Limite de usuários por módulo, se faltar coluna | 40 → 46 |
| testes | e2e de permissões, tenant, licença e menu | 120 → 138 |
| corretor-redundancias | Revisão | 25 → 29 |
| design-de-marca | Validação | 20 → 23 |
| **Total ERP** | | **1.045 → 1.203 min (≈ 20h03)** |

**FDV** (`aloirr/macuxifdv`: só por pedido do dono do produto)

| Escopo | Dono → com 15% (min) |
|---|---|
| Integração web: shell com menu Empresa/Acesso, gaveta → páginas, abas API/Conector, tabelas por endpoint | 360 → 414 |
| Integração Hub: APIs de status por endpoint, dados cadastrais e licenças | 120 → 138 |
| Padronização de tokens e marca do FDV | 90 → 104 |
| Testes | 90 → 104 |
| **Total FDV** | **660 → 760 min (≈ 12h40)** |

Somas conferidas: ERP 60+180+150+60+300+90+40+120+25+20 = 1.045 e 69+207+173+69+345+104+46+138+29+23 = 1.203; FDV 360+120+90+90 = 660 e 414+138+104+104 = 760. (Os valores com 15% são arredondados para o minuto inteiro.)

## 8. Decisões pendentes para o Alexandre

1. Nomes **API / Conector** nos dois produtos, ou uma terceira aba ("Macuxi FDV" no ERP, "Macuxi ERP" no FDV).
2. **Auditoria** (hoje em "Usuários e perfis"): aba em Usuários ou fora desta entrega.
3. O time Macuxi, com uma empresa selecionada, vê **Acesso só com o estado do 1º administrador** e Redefinir senha?
4. e 5. Ver a seção 9.6 (perfis novos; migração dos vendedores existentes).

## 9. Acréscimo: hierarquia de usuários (H1 a / H2 sim)

### 9.1 Pedido literal do Alexandre (30/11/2026, ~11h25, Manaus)

> "Vendedor, é um usuario do erp. cada cliente é atrelado ao vendedor, que é um usuario do sistema. então nao posso ter uma tabela equipe e carteira. tenho que ter o usuario "FULANO DE TAL", perfil "vendedor" com o supervisor xxx. esse supervisor é um usuario do erp, perfil supervisor, com o gerente xxxx. o vnededor fulano de tal atrelado ao supervisor xxx, tem automaticamente o gerente xxxx atrelado a ele. isso é hieraquia."

Decisão: **H1 a / H2 sim**. Modelo aprovado (H1 a):
- cadastro único em **Acesso › Usuários**, com nome, e-mail, perfil, superior imediato e "Acessa o sistema";
- quem não acessa o sistema não precisa de e-mail nem conta licença;
- o gerente é herdado do superior e só de leitura;
- sem ciclo, e o superior precisa ter o perfil certo;
- carteira = campo "vendedor" no cliente; a aba Carteira lista os clientes e **Transferir carteira** fica no Ações ▾;
- o histórico guarda a data na troca de superior e na troca de carteira;
- pedido, nota e meta gravam vendedor, supervisor e gerente **do momento**;
- a tela "Equipe e carteira" deixa de existir.

### 9.2 O que mostram as telas

- **6 Usuários**: lista com Nome · Perfil · Superior · Gerente · Acessa o sistema · Situação; Transferir carteira no menu Ações ▾. O vendedor vindo da integração aparece como "Não" em Acessa o sistema.
- **8 Dados e acesso**: Nome e E-mail; Perfil, Telefone, Acessa o sistema (ajuda "Usa 1 licença.") e Situação, sem título de bloco (repetiria a aba).
- **9 Hierarquia**: Superior imediato (lista) e Gerente (texto, só leitura) lado a lado; histórico com "Superior (de → para)" e quem alterou.
- **10 Carteira**: bloco "Clientes (14)" com busca, selo só na exceção ("Bloqueado"), rodapé "6 de 14" e **Transferir carteira**; histórico com a coluna Movimento ("Recebeu de…", "Passou para…") e a quantidade de clientes.

### 9.3 Premissas

a. Hoje `PERFIS_V1` (`packages/platform-sdk/src/modulo.ts`) tem administrador, gerente, faturista, fiscal, vendedor e leitura: **"supervisor" e "administrativo" não existem** e dependem de decisão e de RN nova em `docs/produto/03` (permissões) e de ADR.
b. "Promotor" do FDV vira perfil do usuário no FDV. Os nomes e a hierarquia do FDV são ilustrativos: o repositório `aloirr/macuxifdv` deu 403 nesta sessão; o time do FDV confirma o modelo atual de vendedor e supervisor.
c. Vendedor vindo da integração entra como usuário sem acesso (sem e-mail, sem licença).
d. O superior é validado na API (perfil certo, sem ciclo).
e. "Transferir carteira" aparece no Ações ▾ da lista e na barra do bloco Clientes da aba Carteira (decisão do Alexandre).
f. Os números e nomes são fictícios.

### 9.4 Pareceres do acréscimo

Marca (`design-de-marca`): **liberado, 0 🔴, 2 🟡**. Corretor (`corretor-redundancias`): RD-2466 a RD-2479.

| Achado | Decisão | Motivo / o que foi feito |
|---|---|---|
| RD-2466 (ajuda de "Acessa o sistema") | Acatado | Só "Usa 1 licença." |
| RD-2467 (ajuda do Superior; rótulo do Gerente) | Acatado | Ajuda retirada; rótulo "Gerente", valor em texto, só leitura |
| RD-2468 (texto "vindo da integração, sem e-mail") | Acatado | Retirado da linha do Rui Almeida |
| RD-2471 (título do bloco que repete a aba) | Acatado | Telas 8 e 9 sem título; "Histórico" fica |
| RD-2472 (título e rodapé da tela 10) | Acatado | "CLIENTES (14)" e rodapé "6 de 14" |
| RD-2473 (selo de situação) | Acatado | Selo só na exceção ("Bloqueado"); "Ativo" em branco |
| RD-2474 (histórico da carteira) | Acatado | Coluna "Movimento" no lugar de repetir "Fulano de Tal"; coluna Clientes continua |
| RD-2475 (histórico da hierarquia) | Acatado | Coluna "Superior (de → para)"; criação vira "Criado (Vendedor)" |
| RD-2476 (linha 2 da tela 8 com área vazia) | Acatado | Acessa o sistema 2 colunas, Situação 2, Telefone 3, Perfil 5; Nome e E-mail 6 cada: as duas linhas fecham as 12 colunas |
| RD-2477 (Superior e Gerente) | Acatado | Superior imediato e Gerente lado a lado na mesma linha |
| Marca: filete do cartão "O que muda" (tela 1) | Acatado | Em `rotuloDestaque`, não em Sol laranja |
| RD-2469 (fundir Acessa o sistema com Situação) | Não acatado | As colunas Nome · Perfil · Superior · Gerente · Acessa o sistema · Situação foram decididas pelo Alexandre |
| RD-2470 (tirar a coluna Gerente da lista) | Não acatado | Idem |
| RD-2478 (tirar "Editar" por linha) | Não acatado | Padrão de cadastro (`docs/design/padrao-cadastro.md`) |
| RD-2479 (bloco "O que muda") | Não acatado | É anotação da simulação; não vai ao produto |
| Menu do FDV com "Relatórios" | Não acatado | Ilustrativo (premissa 5d) |
| Marca 🟡: menu Ações cobrindo a Situação | Sem mudança | Comportamento correto (menu por cima); a marca confere no componente real |

### 9.5 Estimativa do acréscimo (separada da seção 7; tempo do dono + 15%)

**ERP**

| Dono | Escopo | Dono → com 15% (min) |
|---|---|---|
| engenheiro-software | Contratos, ADR da hierarquia, snapshot em pedido/nota/meta, revisão final | 60 → 69 |
| banco-dados | `superior_id` e histórico, `vendedor_id` no cliente, histórico de carteira, snapshots, migração da tabela Equipe e carteira | 90 → 104 |
| modulo-core | Usuário com perfil, superior e "acessa o sistema"; regras de ciclo e perfil; histórico | 240 → 276 |
| modulo-cadastros | `cliente.vendedor`, carteira, Transferir carteira, retirar Equipe e carteira | 150 → 173 |
| modulo-pedido | Gravar vendedor, supervisor e gerente do momento | 45 → 52 |
| modulo-faturamento | Idem na nota | 45 → 52 |
| modulo-integracao-fdv | Vendedor do Hub vira usuário sem acesso | 60 → 69 |
| engenheiro-apps | Lista, abas, Transferir carteira | 150 → 173 |
| designer-ux | Telas 6, 8, 9 e 10 e revisão | 60 → 69 |
| testes | Ciclo, perfil, snapshot, tenant, licença | 120 → 138 |
| corretor-redundancias | Revisão | 20 → 23 |
| **Total ERP** | | **1.040 → 1.198 min (≈ 19h58)** |

**FDV** (só por pedido do dono do produto)

| Escopo | Dono → com 15% (min) |
|---|---|
| Integração web: usuários, hierarquia e carteira no BKO do FDV | 240 → 276 |
| Integração Hub: hierarquia e vendedor/cliente | 90 → 104 |
| Testes | 90 → 104 |
| **Total FDV** | **420 → 484 min (≈ 8h04)** |

Somas conferidas: ERP 60+90+240+150+45+45+60+150+60+120+20 = 1.040 e 69+104+276+173+52+52+69+173+69+138+23 = 1.198; FDV 240+90+90 = 420 e 276+104+104 = 484.

### 9.6 Decisões pendentes para o Alexandre (somam-se às da seção 8)

4. Os perfis **"supervisor" e "administrativo"** (e **"promotor"** no FDV) entram como perfis novos?
5. O que fazer com os **vendedores já existentes** na tabela Equipe e carteira (migração)?
