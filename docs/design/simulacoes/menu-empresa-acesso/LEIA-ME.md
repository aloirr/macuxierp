# Simulação do menu Empresa e Acesso (ERP e FDV)

## Aprovado

**Aprovado pelo Alexandre em 30/11/2026, ~12h15 (Manaus).** Texto literal:

> "SIM-MENU aprovado / SIM-JANELA aprovado / N1 a / N2 sim / N3 sim / N4 sim / N5 a / N6 a / N7 a / N8 a — adorei. parabéns. Coloque como padrão de design do erp e já de o recado para o fdv fazer a mesma coisa."

| Letra | Significado |
|---|---|
| SIM-MENU | O menu Empresa · Parâmetros · Acesso (seções 1 a 14) |
| SIM-JANELA | Editar e + Novo abrem janela sobre a lista (seção 15) |
| N1 a | Abas **API** e **Conector** nos dois produtos |
| N2 sim | Perfis **Supervisor** e **Administrativo** (e **Promotor** no FDV) |
| N3 sim | Os vendedores de Equipe e carteira viram **usuários sem acesso**, com código e carteira |
| N4 sim | **Auditoria** em Acesso, só para o administrador |
| N5 a | **ERP v0.3.38** e **FDV v1.0.46**, depois do catálogo |
| N6 a | Coluna **"Enviar"** na aba Conector (liga/desliga dos cadastros enviados) |
| N7 a | **Carteira** em Parâmetros |
| N8 a | Os parâmetros **"a confirmar"** entram com valor padrão |

**Decisões pendentes anteriores resolvidas por esta aprovação** (seções 8, 9.6, 14 e 15.7):

| Decisão pendente | Resolvida por |
|---|---|
| Nomes API / Conector nos dois produtos (seção 8, item 1; premissa 5a) | N1 a |
| Perfis supervisor, administrativo e promotor (seção 9.6, item 4) | N2 |
| Migração dos vendedores existentes de Equipe e carteira (seção 9.6, item 5) | N3 |
| Auditoria: aba em Usuários ou fora (seção 8, item 2; premissa 5c) | N4 |
| Versões da entrega | N5 a |
| Onde fica o liga/desliga dos cadastros enviados (seção 14, item 6) | N6 a: coluna "Enviar" na aba Conector |
| Carteira em Parâmetros ou só em Usuários (seção 14, item 9) | N7 a: mantém em Parâmetros |
| Parâmetros "a confirmar" (seção 14, item 7) | N8 a: entram com valor padrão |
| Estender a regra da janela a todo o ERP e ao FDV; documentos fora; tamanhos; rota direta; "Fechar" × X (seção 15.7, itens 10 a 13) | SIM-JANELA |

**Atenção, N6:** o painel "Cadastros enviados" **sai de Parâmetros › Integração**; o liga/desliga passa à coluna "Enviar" da tabela da aba Conector. As telas **14** (Parâmetros › Integração, ERP e FDV) e a tabela da seção 11.3 ficam **desatualizadas nesse ponto**, e a tela 5 (Conector) não mostra a coluna "Enviar". **A implementação segue o N6; os PNG não foram regerados.**

Padrão resultante: `docs/design/padrao-cadastro.md` (regra da janela), `docs/design/padrao-navegacao.md` (menu padrão) e `RECADO-FDV.md` nesta pasta (resumo para o time do FDV).

---

Simulação estática (HTML + PNG), sem código de produção. Feita pelo `designer-ux` em 30/11/2026 (Manaus), com os pareceres do `corretor-redundancias` e do `design-de-marca` já acatados (ver seção 6). **Aprovada pelo Alexandre em 30/11/2026, ~12h15 (ver "Aprovado" acima).** Última rodada: seção 15 (Editar e + Novo abrem janela).

## 1. Pedido literal do Alexandre (30/11/2026, ~11h05, Manaus)

> "config do erp e do fdv deve ter os menus laterais com o menu 'Acesso' com o sub menu usuários embaixo, o menu Empresa com os submenus dados cadastrais, licenças e integração. na integração deve ser duas abas: 'API, Conector'. nelas terá um cabeçalho bem simples com os dados e a tabela embaixo com os status de cada endpoint… o config na verdade vai fazer parte do menu geral do erp e do fdv, quando o usuario logar, sem precisar ir até /config. os menus relacionados a empresa e integração que já existem… devem mesclar e fazer partes destes novos."

(Reticências do próprio pedido, como recebido pelo designer.)

## 2. Arquivos

Telas (sequência atual): 1 menu (com o mapa "Para onde foi cada item") · 2 Empresa › Dados cadastrais · 3 Empresa › Licenças · 4 Empresa › Integração › API · 5 Empresa › Integração › Conector · 6 Acesso › Usuários · 7 Plataforma (time Macuxi) · 8 Editar usuário › Dados cadastrais (janela sobre a lista, com a hierarquia embaixo) · 9 Editar usuário › Carteira (janela) · 10 Parâmetros › Carteira · 11 Parâmetros › Carteira › Transferir selecionados (janela) · 12, 13 e 14 seções de Parâmetros (ERP: Vendas e pedido, Faturamento e NF-e, Integração; FDV: Clientes, Pesquisa, Integração) · 15 Novo usuário (janela) · 16 Usuário salvo (lista com realce e aviso) · 17 Editar cliente (janela com abas) · 18 Nova condição de pagamento (janela média).

**Substituído por (seção 10, ajuste de 30/11 ~11h40):** as antigas telas `8-usuario-dados-acesso`, `9-usuario-hierarquia` e `10-usuario-carteira` (acréscimo da seção 9) deixaram de existir. A 8 virou `8-usuario-dados-cadastrais` (Dados e acesso + Hierarquia numa aba só), a 10 antiga virou `9-usuario-carteira`, e o número 10 passou a ser `10-parametros-carteira`. **Depois, no ajuste de 30/11 ~12h (seção 15), `8-usuario-dados-cadastrais` e `9-usuario-carteira` foram substituídos por `8-usuario-editar` / `9-usuario-editar-carteira` (a edição agora é uma janela sobre a lista).**

| Tela | ERP 1366 | ERP 1920 | FDV 1366 | FDV 390 | HTML (4 formatos) |
|---|---|---|---|---|---|
| 1 Menu | `erp-1366-1-menu.png` | `erp-1920-1-menu.png` | `fdv-1366-1-menu.png` | `fdv-390-1-menu.png` | `html/<formato>-1-menu.html` |
| 2 Dados cadastrais | `erp-1366-2-dados-cadastrais.png` | `erp-1920-2-…` | `fdv-1366-2-…` | `fdv-390-2-…` | `html/<formato>-2-dados-cadastrais.html` |
| 3 Licenças | `erp-1366-3-licencas.png` | `erp-1920-3-…` | `fdv-1366-3-…` | `fdv-390-3-…` | `html/<formato>-3-licencas.html` |
| 4 Integração › API | `erp-1366-4-integracao-api.png` | `erp-1920-4-…` | `fdv-1366-4-…` | `fdv-390-4-…` | `html/<formato>-4-integracao-api.html` |
| 5 Integração › Conector | `erp-1366-5-integracao-conector.png` | `erp-1920-5-…` | `fdv-1366-5-…` | `fdv-390-5-…` | `html/<formato>-5-integracao-conector.html` |
| 6 Acesso › Usuários | `erp-1366-6-acesso-usuarios.png` | `erp-1920-6-…` | `fdv-1366-6-…` | `fdv-390-6-…` | `html/<formato>-6-acesso-usuarios.html` |
| 7 Plataforma | `erp-1366-7-plataforma-time-macuxi.png` | `erp-1920-7-…` | `fdv-1366-7-…` | `fdv-390-7-…` | `html/<formato>-7-plataforma-time-macuxi.html` |
| 8 Editar usuário › Dados cadastrais (janela; hierarquia embaixo) | `erp-1366-8-usuario-editar.png` | `erp-1920-8-…` | `fdv-1366-8-…` | `fdv-390-8-…` | `html/<formato>-8-usuario-editar.html` |
| 9 Editar usuário › Carteira (janela) | `erp-1366-9-usuario-editar-carteira.png` | `erp-1920-9-…` | `fdv-1366-9-…` | `fdv-390-9-…` | `html/<formato>-9-usuario-editar-carteira.html` |
| 10 Parâmetros › Carteira | `erp-1366-10-parametros-carteira.png` | `erp-1920-10-…` | `fdv-1366-10-…` | `fdv-390-10-…` | `html/<formato>-10-parametros-carteira.html` |
| 11 Parâmetros › Carteira › Transferir | `erp-1366-11-parametros-carteira-transferir.png` | `erp-1920-11-…` | `fdv-1366-11-…` | `fdv-390-11-…` | `html/<formato>-11-parametros-carteira-transferir.html` |
| 12 ERP: Vendas e pedido · FDV: Clientes | `erp-1366-12-parametros-vendas-pedido.png` | `erp-1920-12-…` | `fdv-1366-12-parametros-clientes.png` | `fdv-390-12-…` | `html/<formato>-12-parametros-<seção>.html` |
| 13 ERP: Faturamento e NF-e · FDV: Pesquisa (bloqueada) | `erp-1366-13-parametros-faturamento-nfe.png` | `erp-1920-13-…` | `fdv-1366-13-parametros-pesquisa.png` | `fdv-390-13-…` | `html/<formato>-13-parametros-<seção>.html` |
| 14 Parâmetros › Integração | `erp-1366-14-parametros-integracao.png` | `erp-1920-14-…` | `fdv-1366-14-parametros-integracao.png` | `fdv-390-14-…` | `html/<formato>-14-parametros-integracao.html` |
| 15 Novo usuário (janela) | `erp-1366-15-usuario-novo.png` | `erp-1920-15-…` | `fdv-1366-15-…` | `fdv-390-15-…` | `html/<formato>-15-usuario-novo.html` |
| 16 Usuário salvo (lista com realce e aviso) | `erp-1366-16-usuario-salvo.png` | `erp-1920-16-…` | `fdv-1366-16-…` | `fdv-390-16-…` | `html/<formato>-16-usuario-salvo.html` |
| 17 Editar cliente (janela com abas) | `erp-1366-17-cliente-editar.png` | `erp-1920-17-…` | `fdv-1366-17-…` | `fdv-390-17-…` | `html/<formato>-17-cliente-editar.html` |
| 18 Nova condição de pagamento (janela média) | `erp-1366-18-condicao-nova.png` | `erp-1920-18-…` | `fdv-1366-18-…` | `fdv-390-18-…` | `html/<formato>-18-condicao-nova.html` |

72 PNGs (18 telas × 4 formatos) e 72 HTMLs. `gerar.mjs` gera tudo (`node gerar.mjs`, nesta pasta; usa o Playwright do repositório e os tokens de `packages/ui/src/tokens.css`). A conferência é em 1366 e 1920 px (computador) e em 390 px (celular, só o FDV).

## 3. Mapa antes → depois do menu

**ERP**

| Antes | Agora |
|---|---|
| Empresa › Empresa | Empresa › Dados cadastrais |
| (não existia) | Empresa › Licenças (novo) |
| Integrações › Macuxi FDV | Empresa › Integração › aba Conector |
| Sistema do cliente → ERP | Empresa › Integração › aba API |
| Usuários e perfis | Acesso › Usuários |
| Equipe e carteira | Acesso › Usuários (perfil, superior e aba Carteira) e Parâmetros › Carteira (qualquer vendedor) |
| grupo Integrações e portal `/config` | saem |
| Fuso, série/número da NF-e, ambiente fiscal, lote e cadastros enviados | Parâmetros (seção 11) |

**FDV**

| Antes | Agora |
|---|---|
| `/config` › aba Empresa | Empresa › Dados cadastrais |
| (não existia) | Empresa › Licenças (novo) |
| `/config` › Integração via Conector | Empresa › Integração › aba Conector |
| `/config` › Integração via API | Empresa › Integração › aba API |
| `/config` › Acesso | Acesso › Usuários |
| Equipe › Vendedores e Promotores | Acesso › Usuários (perfil, superior e aba Carteira) e Parâmetros › Carteira (qualquer vendedor) |

O menu passa a ser **único** para a empresa: os grupos de negócio, depois **Empresa** (Dados cadastrais, Licenças, Integração) e **Acesso** (Usuários). O visual do menu é o do shell atual (`apps/web/src/app/globals.css`): títulos de grupo em caixa-alta `solClaro`, item ativo em pílula com barra laranja, divisória única entre seções, seta › / ⌄ no acordeão.

## 4. O que cada tela mostra

1. **Menu**: todos os grupos abertos (só nesta imagem) e o quadro "Para onde foi cada item". No 390 o menu abre numa gaveta sob o topo.
2. **Dados cadastrais**: dois cartões na grade de 12 colunas (Identificação, Endereço); sem o campo Fuso horário (vai para Parâmetros › Geral, nos dois produtos; E-mail 8 colunas e Telefone 4). Rodapé da página: texto "2 alterações não salvas" (só aparece com alteração; aqui, para ilustrar) e a barra **Trazer dados da Receita Federal · Descartar · Salvar**, tudo junto.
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
- **8 Dados e acesso** (hoje `8-usuario-dados-cadastrais`, substituído por `8-usuario-editar` / `9-usuario-editar-carteira`; aba Dados cadastrais): Nome e E-mail; Perfil, Telefone, Acessa o sistema (ajuda "Usa 1 licença.") e Situação, sem título de bloco (repetiria a aba). *Substituído por: a hierarquia entrou nesta mesma aba (seção 10).*
- **9 Hierarquia** (tela `9-usuario-hierarquia`, não existe mais como tela): Superior imediato (lista) e Gerente (texto, só leitura) lado a lado; histórico com "Superior (de → para)" e quem alterou. *Substituído por: o bloco Hierarquia e o Histórico embaixo da aba Dados cadastrais (tela 8).*
- **10 Carteira** (tela `10-usuario-carteira`, hoje `9-usuario-carteira`, substituído por `8-usuario-editar` / `9-usuario-editar-carteira`): bloco "Clientes" com busca, selo só na exceção ("Bloqueado", ao lado do nome), faixa "6 de 14" e a barra do bloco (Transferir selecionados · Acrescentar cliente · Retirar selecionados); histórico com a coluna Movimento ("Recebeu de…", "Passou para…") e a quantidade de clientes. *A "Transferir carteira" única foi substituída por Transferir selecionados, em lote (seção 10); a aba Carteira não tem rodapé de página.*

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

As decisões das seções 10 a 14 (ajuste de 30/11 ~11h40) somam-se a estas: ver a seção 14.

## 10. Ajuste de 30/11 ~11h40: usuário em duas abas e menu Parâmetros

### 10.1 Pedido literal do Alexandre (30/11/2026, ~11h40, Manaus)

> "Dados e acessos mude para Dados cadastrais. hierarquia vem ai pra dentro. Carteira voce pode manter, mas também deve ter um sub menu carteira dentro do menu parametros para poder editar a carteira do vendedor que eu quiser. aproveite e revise no ERP os campos editaveis que são parametros, assim como fizemos no fdv. simule e me mande aqui"

### 10.2 O que mudou

- **Usuário em duas abas: Dados cadastrais · Carteira** (telas 8 e 9). A aba "Dados e acesso" virou **Dados cadastrais** e a aba Hierarquia foi para dentro dela: o bloco Hierarquia (Superior imediato, Gerente em texto simples) e o Histórico ficam embaixo dos dados. A aba Dados cadastrais tem a barra Descartar · Salvar no rodapé da página; a aba Carteira **não tem** rodapé (a carteira grava pela própria ação: Transferir, Acrescentar ou Retirar).
- **Menu Parâmetros** (novo grupo, entre Empresa e Acesso): Geral · Vendas e pedido · Faturamento e NF-e · Fiscal · Integração · Cadastros · Carteira no ERP; Geral · Clientes · Metas e RV · Pesquisa · Alertas do gestor · Integração · Carteira no FDV (as do FDV são ilustrativas).
- **Parâmetros › Carteira** (telas 10 e 11): busca de **vendedor** no topo do bloco (qualquer vendedor, não só o aberto), tabela de clientes com **seleção** (caixa por linha e no cabeçalho, faixa "3 selecionados · 6 de 14"), selo "Bloqueado" ao lado do nome, Editar + Ações ▾ por linha, e a barra do bloco **Transferir selecionados** (abre a janela "Transferir 3 clientes de Fulano de Tal para", com a busca do vendedor de destino, Cancelar · Transferir) · **Acrescentar cliente** · **Retirar selecionados**, mais o **Histórico** (Quando, Movimento, Clientes). Os dois botões de seleção ficam em cinza (desabilitado, sem opacidade) enquanto nada estiver marcado.
- A tela de Parâmetros dos dois produtos segue o padrão: título da página, painéis lado a lado na grade de 12 colunas, **Descartar · Salvar** na barra do rodapé; um selo "a confirmar" por painel, no título, só onde o parâmetro ainda não existe.

## 11. Revisão dos PARÂMETROS do ERP (menu Parâmetros)

Pedido do Alexandre (30/11/2026, ~11h40 de Manaus): "aproveite e revise no ERP os campos editaveis que são parametros, assim como fizemos no fdv". O FDV tem o menu Parâmetros com seções por assunto e painéis ("Clientes" › Farol; "Metas e RV" › Plano de RV; "Pesquisa", bloqueada sem licença; desconto máximo padrão do produto no Core; alertas do Gestor), cada seção gravando só os parâmetros do próprio módulo (ADR 0059 §8, ADR 0060, `/parametros/<seção>`). O repositório do FDV não está acessível a esta sessão (HTTP 403): as seções do FDV desta simulação seguem só a descrição do Alexandre e são ilustrativas.

### 11.1 O que existe hoje (levantamento no código, repositório macuxierp, HEAD 5146cac3)
- **Não existe tela nem menu de Parâmetros.** O único mecanismo genérico é `core.parametro` (chave/valor jsonb, migração 0003), com `GET/PUT /v1/core/parametros` (ação `core.parametro.gerir`, só administrador). Nenhum código lê qualquer chave e não há tela.
- Quase tudo é constante no código ou está espalhado em cadastros e no portal /config. A RN-CAD-14 ("Parâmetros › Cadastros", obrigatoriedade de campos por cadastro) pede esta tela e não tem tela, tabela nem consumidor.
- O Graphify estava desatualizado (HEAD diferente do relatório); o levantamento usou busca e leitura de trechos nos contratos, domain, migrações, portal /config e shell.

### 11.2 Seções propostas do menu Parâmetros (ERP)
Geral · Vendas e pedido · Faturamento e NF-e · Fiscal · Integração · Cadastros · Carteira. Cada seção é uma página com painéis (cartões lado a lado), grava só os parâmetros do módulo dono (módulo sem licença: seção bloqueada, como a Pesquisa do FDV, que mostra só o título e a faixa "Módulo Pesquisa não licenciado · Fale com a Macuxi") e tem Descartar · Salvar na barra do rodapé. Quem edita: administrador (produção fiscal continua só com "aprovo produção fiscal <empresa>" do Alexandre).

### 11.3 Tabela: de onde cada parâmetro sai e para onde vai
Legenda: **existe** = já há dado/regra hoje; **proposto** = não existe e precisa de decisão do PO (RN nova); ADM = administrador do tenant; SA = superadmin (portal /config).

| Seção | Parâmetro | Hoje (onde está / quem edita) | Vai para | O que sai de lá | Situação |
|---|---|---|---|---|---|
| Geral | Fuso do tenant | `core.empresa.fuso` (Dados cadastrais), `plataforma.tenant.fuso` (SA, só na criação) e constantes no pedido, no faturamento e no SDK; a API lê o `tenant.fuso`, não o da empresa | Parâmetros › Geral (um só campo, lido por todos) | sai de Empresa › Dados cadastrais (ERP e FDV, já feito nas telas 2); sobram as constantes a trocar pela leitura do parâmetro | existe, duplicado em 5 lugares |
| Geral | Alerta de vencimento do certificado A1 (30 dias) e horário | fixo no código (RF-CORE-04) | Parâmetros › Geral | — | proposto (hoje fixo; a confirmar) |
| Vendas e pedido | Tabela de preço padrão | flag `padrao` no cadastro da tabela de preço (1 por tenant) | Parâmetros › Vendas e pedido (escolhe a tabela) | sai do formulário da tabela de preço | existe |
| Vendas e pedido | Filial padrão | flag `padrao` no cadastro da filial | Parâmetros › Vendas e pedido | sai do formulário da filial | existe |
| Vendas e pedido | Condição de pagamento padrão do tenant (cliente novo) | só por cliente | Parâmetros › Vendas e pedido, painel "Cliente novo" | — (o cliente continua podendo ter a sua) | proposto (a confirmar) |
| Vendas e pedido | Numeração do pedido (prefixo e número inicial) | contador por tenant, sem prefixo nem número inicial | Parâmetros › Vendas e pedido, painel "Pedido" | — | proposto (a confirmar) |
| Vendas e pedido | Limite de crédito padrão do cliente novo | só por cliente; nenhuma RN pede padrão do tenant | Parâmetros › Vendas e pedido, painel "Cliente novo" | continua no cadastro do cliente | proposto (a confirmar; PO decide se é preciso) |
| Faturamento e NF-e | Ambiente fiscal por filial | `core.ambiente_fiscal`, tela Empresa › ambiente fiscal (ADM só volta para homologação; produção só com "aprovo produção fiscal") | Parâmetros › Faturamento e NF-e (tabela por filial; o ambiente é só o selo, e o Ações ▾ da linha de produção tem só "Voltar para homologação") | sai da tela de empresa | existe |
| Faturamento e NF-e | Filial emite NF-e · Série · Número inicial | cadastro da filial (`emissora`, `nfe_serie`, `nfe_numero_inicial`); o contador real fica em `faturamento.serie_numeracao` | Parâmetros › Faturamento e NF-e (tabela por filial emissora) | saem do formulário da filial | existe |
| Faturamento e NF-e | Regime PIS/COFINS (CRT 3) · Estabelecimento industrial (IPI) | cadastro da filial | colunas da **mesma tabela de filiais** de Faturamento e NF-e (uma só tabela, RD-2488); a tela simulada mostra só as colunas de faturamento, as fiscais entram na implementação | saem do formulário da filial; **CRT, CNPJ, IE e endereço ficam na filial** (cadastro legal) | existe |
| Faturamento e NF-e | Faturamento real com NF-e simulada (bandeira) | tela da bandeira do faturamento, por filial | Parâmetros › Faturamento e NF-e (coluna da tabela) | sai da tela própria | existe |
| Faturamento e NF-e | Natureza da operação padrão | fixo "VENDA DE MERCADORIA" | Parâmetros › Faturamento e NF-e, painel "Padrões" | — | proposto (a confirmar) |
| Fiscal | Enviar ST e IPI no retorno ao FDV | lista de tenants no código (`TENANTS_ENVIA_ST_IPI`), só por PR | Parâmetros › Fiscal | sai do código | existe (hoje no código) |
| Fiscal | CST padrão do Simples no PIS/COFINS | fixo '99' | Parâmetros › Fiscal | — | proposto (a confirmar) |
| Integração | Registros por lote | `credencial.limite_registros_lote` (1–5000; só SA no /config) | Parâmetros › Integração, painel "Envio ao FDV" (ADM, dentro do teto 5000) | sai de /config › empresa › Integrações › Macuxi FDV | existe |
| Integração | Cadastros enviados ao FDV (liga/desliga) | `credencial.entidades_habilitadas` (só SA) | Parâmetros › Integração, painel "Cadastros enviados" com **11 caixas**: Filiais, Clientes, Produtos, Preços, Estoque, Vendedores, Carteira, Títulos, Condições de pagamento, Status de pedido, Status de nota (sem "Pedidos": o pedido do FDV sempre chega ao ERP) | sai do mesmo bloco do /config | existe |
| Integração | Frequência de busca de pedidos do FDV (60 s) | fixa no código | Parâmetros › Integração, painel "Pedidos do FDV" (campo "Frequência de busca", em segundos) | — | proposto (a confirmar) |
| Cadastros | Obrigatoriedade de campos por cadastro | não existe (RN-CAD-14, T-0060) | Parâmetros › Cadastros | — | proposto (RN existe, sem tela) |
| Carteira | Editar a carteira de qualquer vendedor (transferir em lote, acrescentar, retirar, histórico) | tela "Equipe e carteira" (sai) | Parâmetros › Carteira (telas 10 e 11) | a tela Equipe e carteira deixa de existir | decisão do Alexandre |

"Desconto máximo geral" (do tenant) **saiu** do que era proposto em Vendas e pedido (RD-2489): só volta com RN própria; hoje o desconto máximo continua por produto e tabela (RN-CAD-11) e por cliente.

### 11.4 O que FICA onde está
- **Cadastros** (não são parâmetros): cliente (limite de crédito, condição, tabela, prazo médio, filial, vendedor), produto (desconto máximo, produção própria, grupo de tributação), condições de pagamento, regras tributárias (Fiscal › Regras fiscais), tabelas oficiais, e na filial: CNPJ, IE, razão social, endereço e CRT.
- **Empresa › Integração › Conector/API**: código, chave, situação e ambiente do Hub; Trocar/Revogar chave; "Zerar pedidos…" (destrutivo) e a tabela de status. Não são parâmetros.
- **Empresa › Licenças e o ambiente de produção fiscal**: licenças só o SA altera; produção fiscal só com "aprovo produção fiscal <empresa>".
- **Fixo por norma ou por RN** (não vira parâmetro; fica no código): prazo de cancelamento 24 h, justificativas 15–255, carta de correção até 20, inutilização, janelas de contingência (limites da NT/SEFAZ e RN-FAT-02/05/09); regras de validação do pedido (RN-PED-03/04/07); limites da condição de pagamento (RN-CAD-09); quantidade fracionária (RN-CAD-17); senhas, sessão e tentativas (RN-CORE-10/13/15/41); retenção LGPD (180 d, 24 h, 7 d, 400 d); limites técnicos do conector (15 lotes/min, 120 chamadas/min, 4 MiB); horários das rotinas do worker e interruptores `MACUXIERP_*` (só o operador, globais).
- **Estoque negativo** continua por perfil (permissão `cadastros.estoque.negativo`), não por tenant.
- **SMTP e remetente** do e-mail transacional: só o operador, global (RF-FAT-03, e-mail da NF-e ao cliente, não tem envio nem parâmetro hoje: lacuna).

### 11.5 Duplicidades e lacunas que a revisão aponta
- **Fuso** em 5 lugares (tenant, empresa, parâmetro genérico, constantes): editar o fuso na empresa não muda o que a API usa. Um só parâmetro resolve (Parâmetros › Geral; sai de Dados cadastrais no ERP e no FDV).
- **"Ambiente"** com 3 sentidos (fiscal por filial, cópia em `serie_numeracao.ambiente`, ambiente do Hub): na tela, "Ambiente fiscal" e "Ambiente do Hub" ficam com nomes distintos.
- **Série e número inicial**: cadastro da filial (uma série só) × `faturamento.serie_numeracao` (várias): a tabela por filial passa a ser a única entrada.
- **Duas tabelas de filiais** (Faturamento e Fiscal) seriam redundantes: uma só tabela, em Faturamento e NF-e, com as colunas fiscais; Fiscal fica só com "Enviar ST e IPI no retorno ao FDV" e "CST padrão do Simples" (RD-2488; a tela de Fiscal não foi simulada).
- **Tabela e filial padrão**: as RN-CAD-06/11 falam em "padrão da filial", o banco tem uma por tenant. Decisão: por tenant (como está).
- **5000 registros por lote** repetido em 5 constantes além do parâmetro por tenant; **60 s** solto em 3 arquivos do conector; `MAXIMO_LINHAS_CSV` repetido em 6 rotas.
- **Lacunas**: RN-CAD-14 sem tela; limite de tentativas de contingência (RN-FAT-05) sem valor nem chamada; e-mail da NF-e (RF-FAT-03); logo do emitente no DANFE por tenant; planos e tetos (ADR 0022, migração 0083 inexistente); retenção e horário de carga por tenant.

### 11.6 Premissas e decisões pendentes
- A seção "Geral" recebe o fuso (sai de Dados cadastrais, nos dois produtos). "Carteira" fica em Parâmetros por pedido do Alexandre, embora seja ferramenta de edição de cadastro e não parâmetro.
- Parâmetros marcados "proposto" dependem do PO (RN nova); a simulação mostra um selo "a confirmar" por painel, no título, onde o painel tem parâmetro novo, para o Alexandre aprovar ou cortar.
- **Telas simuladas**: 3 do ERP (Vendas e pedido, Faturamento e NF-e, Integração) e 3 do FDV (Clientes › Farol, Pesquisa bloqueada, Integração); as demais seções (Geral, Fiscal, Cadastros; no FDV Metas e RV, Alertas do gestor) só aparecem no menu.
- **Integração, três painéis** (ERP): "Envio ao FDV" (Registros por lote, máx. 5.000), "Cadastros enviados" (11 caixas) e "Pedidos do FDV" (Frequência de busca, em segundos, a confirmar). No FDV, painéis equivalentes com as entidades do FDV, também sem "Pedidos" em "Cadastros enviados" ("Envio de cadastros", "Cadastros enviados", "Pedidos para o ERP"; nomes ilustrativos).
- As seções do FDV desta simulação e os valores são ilustrativos: o time do FDV confirma.
- Quem edita é o administrador; o SA continua com licenças, credencial e produção fiscal. Os testes de tenant, licença do módulo e permissão valem para cada seção (`/parametros/<seção>`, só os parâmetros do módulo dono).
- **Cores soltas (sombras e véu)**: o véu e as sombras da simulação usam `rgba` solto; na implementação a cor vem de token do `packages/ui` (pedido ao `designer-ux`, dono dos tokens; o `design-de-marca` valida a cor).

## 12. Pareceres desta rodada (ajuste de 30/11 ~11h40)

### 12.1 Marca (`design-de-marca`): liberado com ajustes (2 🔴, 2 🟡), todos aplicados

| Achado | Decisão | O que foi feito |
|---|---|---|
| 🔴 Véu da janela (tela 11) escurecendo o topo | Acatado | O véu começa abaixo do topo (48 px; 52 px no 390): o topo nunca escurece |
| 🔴 Desabilitado com opacidade | Acatado | Botão desabilitado em `névoa`, borda `bordaCinza`, texto `textoApoio`; campo desabilitado com fundo `névoa`, valor `textoApoio` e rótulo `rotuloDestaque`; sem opacidade |
| 🟡 Selo "a confirmar" fora da linha do rótulo | Acatado | Vira um selo por painel, no título (ver RD-2490) |
| 🟡 Sombras e véu com `rgba` solto | Registrado | Só na simulação; na implementação a cor vem de token do `packages/ui` (seção 11.6) |

### 12.2 Corretor (`corretor-redundancias`): RD-2480 a RD-2494

| Achado | Decisão | Motivo / o que foi feito |
|---|---|---|
| RD-2480 (item "Alterar para produção…" no Ações ▾ da filial) | Acatado | Tirado: o ambiente é só o selo; o menu da linha de produção tem só "Voltar para homologação" |
| RD-2481 (FDV Pesquisa bloqueada) | Acatado | Sem cartão nem campos; só o título e a faixa "Módulo Pesquisa não licenciado · Fale com a Macuxi", sem rodapé |
| RD-2482 (tirar Ações ▾ da linha da carteira) | **Não acatado** | O Alexandre pediu "Ações no padrão (barra no rodapé, Editar + Ações ▾ na linha)" |
| RD-2483 (carteira: título e faixa) | Acatado | Título "CLIENTES"; faixa "3 selecionados · 6 de 14" (o 14 só uma vez) |
| RD-2484 (aba Carteira do usuário) | Acatado | Sem Descartar · Salvar e sem barra de rodapé (a carteira não grava pelo Salvar da página) |
| RD-2485 (tirar a coluna "Emite NF-e") | **Não acatado** | É o próprio parâmetro (liga a emissão da filial) |
| RD-2486 (edição direta no lugar de Editar) | **Não acatado** | Fica "Editar" no padrão; o Salvar do rodapé grava a seção. Decisão aberta: Editar abre janela ou edita na tabela (seção 14) |
| RD-2487 (liga/desliga dos cadastros enviados na tabela do Conector) | **Não acatado** | O painel fica em Parâmetros; a tabela do Conector tem as colunas aprovadas na SIM-LOG. Decisão do Alexandre: prefere a coluna "Enviar" no Conector? (seção 14) |
| RD-2488 (uma só tabela de filiais; Fiscal fica com ST/IPI e CST) | Acatado (no texto) | Uma tabela em Faturamento e NF-e; a tela de Fiscal não foi simulada (seção 11.3 e 11.5) |
| RD-2489 ("Desconto máximo geral") | Acatado | Tirado de Vendas e pedido; fica "Limite de crédito padrão do cliente novo", a confirmar |
| RD-2490 (selo "a confirmar" por campo) | Acatado | Um selo por painel, no título |
| RD-2491 (Limite de crédito ocupando o cartão inteiro) | Acatado | Painel "Cliente novo": Condição de pagamento (7 colunas) e Limite de crédito (5 colunas) lado a lado |
| RD-2492 (coluna Situação da carteira) | Acatado | Coluna tirada; selo "Bloqueado" ao lado do nome do cliente nos 4 formatos |
| RD-2493 ("Herdado do supervisor.") | Acatado | Tirado; Gerente em texto simples |
| RD-2494 (cartão "O que muda") | **Não acatado** | Anotação só da simulação; não vai ao produto |

Consistência desta rodada: o campo "Fuso horário" saiu também da tela 2 (Dados cadastrais) do FDV, como no ERP; E-mail 8 colunas e Telefone 4. Decisão do `designer-ux` para o rótulo e o sentido (aviso do corretor ao `testes`): na seção Integração, três painéis ("Envio ao FDV", "Cadastros enviados" com 11 caixas e "Pedidos do FDV") em vez de um painel misturando lote, frequência e a caixa "Pedidos".

## 13. Estimativa desta rodada (separada das anteriores; tempo do dono + 15%)

**ERP**

| Dono | Escopo | Dono → com 15% (min) |
|---|---|---|
| engenheiro-software | ADR de parâmetros `/parametros/<seção>` nos moldes dos ADR 0059/0060 do FDV, leitura única do fuso, contratos, revisão final | 150 → 173 |
| banco-dados | Tabelas de parâmetros por módulo, migração dos campos que saem da Filial, da tabela de preço e do /config, histórico de carteira em lote | 120 → 138 |
| modulo-core | Parâmetros › Geral, fuso único, tirar o fuso da empresa, usuário em duas abas | 90 → 104 |
| modulo-cadastros | Parâmetros › Carteira com transferência em lote, Vendas e pedido, Cadastros (RN-CAD-14), tirar flags e série da Filial e da tabela de preço | 300 → 345 |
| modulo-faturamento | Parâmetros › Faturamento e NF-e | 180 → 207 |
| modulo-fiscal | Parâmetros › Fiscal | 60 → 69 |
| modulo-pedido | Ler os padrões do pedido (numeração, tabela, filial, condição) | 60 → 69 |
| modulo-integracao-fdv | Integração editável pelo administrador; sai do /config | 120 → 138 |
| engenheiro-apps | Menu Parâmetros, páginas de seção, painel, carteira | 240 → 276 |
| designer-ux | Painéis, tabela de filiais, carteira, janela, revisão | 90 → 104 |
| testes | Tenant, licença do módulo, permissão por seção, carteira em lote | 180 → 207 |
| corretor-redundancias | Revisão | 25 → 29 |
| design-de-marca | Validação | 20 → 23 |
| **Total ERP** | | **1.635 → 1.882 min (≈ 31h22)** |

**FDV** (só por pedido do dono do produto)

| Escopo | Dono → com 15% (min) |
|---|---|
| Integração web: menu Parâmetros, seções, carteira | 360 → 414 |
| Integração Hub: parâmetros e carteira por API | 150 → 173 |
| Padronização | 60 → 69 |
| Testes | 120 → 138 |
| **Total FDV** | **690 → 794 min (≈ 13h14)** |

Somas conferidas: ERP 150+120+90+300+180+60+60+120+240+90+180+25+20 = 1.635 e 173+138+104+345+207+69+69+138+276+104+207+29+23 = 1.882 (31h22); FDV 360+150+60+120 = 690 e 414+173+69+138 = 794 (13h14). Os valores com 15% são arredondados para o minuto inteiro (172,5 → 173; 103,5 → 104; 28,75 → 29). As somas estavam certas; nada foi corrigido.

## 14. Decisões pendentes para o Alexandre (somam-se às das seções 8 e 9.6)

6. **Onde fica o liga/desliga dos cadastros enviados**: painel em Parâmetros › Integração (como está) ou coluna "Enviar" na tabela do Conector (RD-2487, não acatado).
7. **Parâmetros "a confirmar"** (cortar ou aprovar): condição de pagamento padrão, numeração do pedido (prefixo e número inicial), limite de crédito padrão do cliente novo, natureza da operação padrão, CST padrão do Simples, frequência de busca de pedidos, alerta do vencimento do A1 e obrigatoriedade de campos (RN-CAD-14).
8. **Editar** na tabela de filiais abre uma janela ou edita direto na linha (RD-2486)? Hoje fica "Editar" no padrão e o Salvar do rodapé grava a seção.
9. **Carteira em Parâmetros**, embora seja ferramenta de edição de cadastro e não parâmetro: mantém (como pedido) ou o atalho fica só em Acesso › Usuários › aba Carteira?

## 15. Ajuste de 30/11 ~12h: Editar e + Novo abrem janela (padrão de cadastro)

### 15.1 Pedido literal do Alexandre (30/11/2026, ~12h, Manaus)

> "Pois é, mas como volta pra lista? não vi isso na tela do usuario. Editar o +Novo deve abrir um popup com os dados. acredito que fica mais clean e acessível. vamos tornar isso um padrão para todas as telas de cadastros que tem a lista. e acho que o padrão para todo o erp também. simule e me mande aqui"

### 15.2 O que mudou nas telas

- **8 Editar usuário › Dados cadastrais** e **9 Editar usuário › Carteira**: não são mais páginas; abrem numa **janela grande (960 px) sobre a lista de Usuários**, com véu. Título "Editar usuário · Fulano de Tal", abas Dados cadastrais · Carteira dentro da janela, X no canto e rodapé próprio. Na aba Dados cadastrais: campos direto no corpo (sem cartão com moldura), Hierarquia e Histórico lado a lado só com o título. Na aba Carteira: o rodapé da janela traz as ações da aba (Transferir selecionados · Acrescentar cliente · Retirar selecionados), uma barra só, sem "Fechar" (X, Esc e ← Voltar fecham); a linha da lista tem só a caixa de seleção e o nome, para não abrir janela sobre janela; o bloco de clientes não tem título e o "Histórico" fica.
- **11 Transferir selecionados**: janela média (640 px) com um campo "Para".
- **15 Novo usuário**: o "+ Novo" abre a mesma janela com os campos vazios; a aba Carteira fica desabilitada (cadeado, `aria-disabled="true"`, dica "Disponível depois de salvar"); o Gerente só aparece depois de escolher o superior.
- **16 Usuário salvo**: a janela fechou; a lista mostra a linha atualizada (realce `nevoa` com filete lateral), o foco volta ao botão Editar da linha e o aviso "Usuário salvo." fica ancorado na área do conteúdo, acima do rodapé da página.
- **17 Editar cliente**: janela grande com abas Dados cadastrais · Endereço · Comercial (a primeira aba tem o mesmo nome do usuário).
- **18 Nova condição de pagamento**: janela média, campos Descrição, Tipo, Parcelas, Prazo (dias) e Situação (mesmos rótulos da coluna da lista).
- As páginas `8-usuario-dados-cadastrais` e `9-usuario-carteira` foram substituídas por `8-usuario-editar` / `9-usuario-editar-carteira`.
- Em 390 px a janela vira tela cheia, abaixo do topo de 52 px (o logo fica à vista), com "← Voltar" no lugar do X.
- Com a janela aberta, o véu cobre também o rodapé da página: a barra aparece escurecida, sem o "+ Novo" à vista.

### 15.3 A regra (rascunho `padrao-cadastro-proposta.md`; `docs/design/padrao-cadastro.md` não foi alterado)

- **Janela sobre a lista, com véu**; título "Editar <registro> · <nome>" ou "Novo <registro>"; abas dentro, só com mais de 2 grupos de campos; **X** no canto; **rodapé com Salvar à esquerda e Cancelar** (aba que grava na própria ação troca o rodapé pelas ações da aba).
- **Foco** preso na janela e devolvido ao botão de origem (foco inicial no 1º campo); **Esc** fecha.
- **Ao salvar**, a janela fecha, a lista mostra a linha atualizada e o aviso "<Registro> salvo.".
- **Tamanhos**: média 640 px e grande 960 px; altura máxima 88vh; rolagem só no corpo, com o rodapé sempre à vista. No **390 px**, tela cheia abaixo do topo, com "← Voltar".
- **Endereço direto**: `?editar=<id>` e `?novo=1` abrem a janela por cima da lista; Voltar do navegador fecha a janela.
- Corpo sem moldura dupla; dentro da janela não abre outra janela.

### 15.4 Premissas (a confirmar)

a. O Alexandre disse "**acho** que o padrão para todo o erp também": a extensão a toda tela do ERP e ao FDV é **premissa** (mesmo padrão comum, decisão anterior).
b. **Lista de documentos** (Pedidos, Notas fiscais) e telas que **não são cadastro** (Dados cadastrais da empresa, Parâmetros) ficam **fora**; Parâmetros › Carteira só reaproveita a janela (Transferir).
c. **Tokens propostos** para o `packages/ui` (só declarados na simulação; a publicação é pedido do `designer-ux`, depois do "aprovo"): `--mx-cor-veu` (grafite a 45%), `--mx-sombra-janela`, `--mx-sombra-flutuante`, `--mx-sombra-rodape`, `--mx-janela-media` (640px), `--mx-janela-grande` (960px) e `--mx-medida-canto-controle` (6px).
d. A **tela 18 no FDV** usa um item de menu (Condições de pagamento) que o FDV não tem: é ilustrativa.
e. O registro da regra em `docs/marca/padrao-cadastro.md` é da marca, num PR à parte, **só depois do "aprovo"** do Alexandre; `docs/design/padrao-cadastro.md` só muda depois do aprovado (rascunho: `padrao-cadastro-proposta.md`).
f. O **comportamento** (foco, Esc, rota direta, devolução do foco) está só **descrito**, pois as telas são HTML estático.
g. Na aba Carteira da janela, a linha mostra só a caixa e o nome (Código e Cidade/UF ficam só em Parâmetros › Carteira), conforme o parecer RD-2496.

### 15.5 Pareceres desta rodada

**Marca (`design-de-marca`): liberado com ajustes, todos aplicados**

| Achado | Decisão | O que foi feito |
|---|---|---|
| 🔴 Regra 2 do rascunho (ações da linha) | Acatado | "Editar à vista + Ações ▾ (Duplicar; traço; Excluir/Inativar em `erroTexto` `#A8261B` por último)" |
| 🟡 Aba desabilitada (tela 15, "Carteira") | Acatado | Sem opacidade, com `textoApoio` puro e um cadeado pequeno `aria-hidden`; mantidos o `title` "Disponível depois de salvar" e `aria-disabled` |
| 🟡 Topo no 390 | Acatado | A tela cheia da janela começa abaixo do topo de 52 px (logo sempre visível) |
| 🟡 Aviso "Usuário salvo." | Acatado | Ancorado na área do conteúdo (main), não em posição fixa à esquerda |
| 🟡 Tokens | Acatado (só declarados) | Os sete tokens da premissa (c); as cores soltas e os 6 px da simulação passam a usá-los |

**Corretor (`corretor-redundancias`): RD-2495 a RD-2507**

| Achado | Decisão | Motivo / o que foi feito |
|---|---|---|
| RD-2495 (tela 9: "Fechar" e barra dupla) | Acatado | Sem "Fechar"; as ações da aba ficam numa barra só, no rodapé da janela; regras 5 e 7 do rascunho: "troca o rodapé pelas ações da aba" |
| RD-2496 (linha da aba Carteira na janela) | Acatado | Só a caixa e o nome; em Parâmetros › Carteira (tela 10) a linha continua com Editar + Ações ▾ |
| RD-2497 (véu e rodapé da página) | Acatado | O véu cobre o rodapé; sem "+ Novo" à vista |
| RD-2498 (cartão com moldura no corpo da janela) | Acatado | Campos direto no corpo; Hierarquia e Histórico lado a lado só com título |
| RD-2499 (título "CLIENTES" na tela 9) | Acatado | Tirado; o "Histórico" fica |
| RD-2500 (rótulo da tela 11) | Acatado | "Para" |
| RD-2501 (Gerente na tela 15) | Acatado | Só aparece depois de escolher o superior |
| RD-2502 (rótulos iguais) | Acatado | "Situação" (não "Ativa Sim/Não") e "Prazo (dias)" na tela 18; primeira aba "Dados cadastrais" também no cliente (decisão do Alexandre para o usuário) |
| RD-2503 | Sem registro | O número não veio no parecer recebido nesta rodada; conferir no catálogo |
| RD-2504 (tirar o aviso "Usuário salvo.", mantendo só o realce) | **Não acatado** | Manter aviso e realce: o aviso serve ao leitor de tela |
| RD-2505 (regra 2 do rascunho) | Acatado | Ver o parecer da marca (🔴) |
| RD-2506 (regra 7 repete a 5; frase do PR; "Alcance") | Acatado | A regra 7 não repete a 5 (abas: ver regra 5; rodapé só na 7); a frase do PR à parte da marca só uma vez, no fim; um só "Alcance" |
| RD-2507 (foco) | Acatado | "Preso na janela e devolvido ao botão de origem; foco inicial no 1º campo", sem explicar WCAG e sem a nota de Graphify |

### 15.6 Estimativa desta rodada (separada das anteriores; tempo do dono + 15%)

**ERP**

| Dono | Escopo | Dono → com 15% (min) |
|---|---|---|
| designer-ux | Componente Janela de cadastro em `packages/ui` (tamanhos, foco preso, abas, 390, tokens) e parecer | 120 → 138 |
| engenheiro-apps | Lista genérica: Editar e + Novo abrem a janela, rotas `?editar`/`?novo`, aviso, devolução do foco | 240 → 276 |
| modulo-cadastros | Formulários de clientes, produtos, tabelas, filiais e condições para a janela e para as abas | 180 → 207 |
| modulo-core | Usuários e perfis | 60 → 69 |
| modulo-fiscal | Regras fiscais | 40 → 46 |
| modulo-faturamento | Cadastros do módulo, se houver | 40 → 46 |
| testes | Foco, Esc, 390, rota direta e e2e | 150 → 173 |
| corretor-redundancias | Revisão | 20 → 23 |
| design-de-marca | Registro em `docs/marca/padrao-cadastro.md` e parecer | 20 → 23 |
| engenheiro-software | Contrato do descritor e revisão | 40 → 46 |
| **Total ERP** | | **910 → 1.047 min (≈ 17h27)** |

**FDV** (só por pedido do dono do produto)

| Escopo | Dono → com 15% (min) |
|---|---|
| Integração web | 240 → 276 |
| Testes | 80 → 92 |
| Padronização | 60 → 69 |
| **Total FDV** | **380 → 437 min (≈ 7h17)** |

Somas conferidas: ERP 120+240+180+60+40+40+150+20+20+40 = 910 e 138+276+207+69+46+46+173+23+23+46 = 1.047 (17h27); FDV 240+80+60 = 380 e 276+92+69 = 437 (7h17). Valores com 15% arredondados para o minuto inteiro (172,5 → 173).

### 15.7 Decisões pendentes para o Alexandre (somam-se às das seções 8, 9.6 e 14)

10. **Estender a regra a todo o ERP e ao FDV** (premissa a) e se os **documentos** (Pedidos, Notas fiscais) ficam fora.
11. **Tamanhos** das janelas: média 640 px e grande 960 px.
12. **Rota direta** `?editar=<id>` e `?novo=1` (link e Voltar do navegador).
13. **"Fechar" × X** na aba Carteira: hoje o X, o Esc e o "← Voltar" fecham e o rodapé traz só as ações da aba (RD-2495); o "Fechar" voltaria se o Alexandre preferir.
