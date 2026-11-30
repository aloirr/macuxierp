# Diagnóstico: padrão comum entre o Macuxi FDV e o Macuxi ERP

Pedido do Alexandre em 30/11/2026: comparar estrutura, código e visual das duas frentes e dizer o que dá para reaproveitar. Data: 30/11/2026, 09h35 (Manaus). Autor: `designer-ux`, sessão de análise (somente leitura, sem alterar código).
FDV lido em `aloirr/macuxifdv`, commit `40f5752`, só consulta. ERP lido em `ef492ef` (v0.3.33). Caminhos sem prefixo são do ERP; `FDV:` marca os do FDV.

**Limites:** leitura por amostragem, com Graphify e grep. Não rodei as telas. As tarefas T-0141, T-0142, T-0143 (ERP) e T-0209, T-0211, T-0212 (FDV) **não estão no `main` do ERP** (o quadro marca T-0141 como "próxima livre"). Li o que o pedido diz delas, não o texto. O que não consegui confirmar está marcado "confirmar".

## 1. Resumo em cinco linhas

1. **A paleta já é a mesma**: os hex de `packages/ui/src/tokens.ts:8-52` batem com os de `FDV: apps/web/app/globals.css:10-45` (azul-noite `#1E3350`, pérola `#F8F6F1`, grafite `#16202A`, campo `#7A8593`, linha `#DFE2E6`, erro `#A8261B` etc.). A divergência é de **medida e densidade**, não de cor.
2. **A densidade diverge muito.** O ERP usa texto de 13 px, campo e botão de 34 px, canto de 6 px. O FDV usa 15 px, 38 e 42 px, canto de 10 e 12 px. A mesma marca parece "dois produtos".
3. **A fonte dos tokens é duplicada em tecnologias diferentes**: no FDV é Tailwind 4 (`@theme` no CSS); no ERP é TypeScript mais variáveis `--mx-*` e CSS puro. Hoje o acordo é manual.
4. **Menu e cabeçalho de página** seguem regras diferentes (FDV: `PageHeader` com ações no topo e menu de 606 linhas; ERP: botões no rodapé e menu de 58 linhas). A T-0142 aproxima o menu, mas sem o comportamento de painel e de altura do FDV.
5. **Vários desenhos pedidos para as duas frentes são o mesmo** (sessão ociosa de 1 h, "Copiar chave", login só por e-mail, textos de erro). Hoje cada lado desenha e escreve o seu.

## 2. Estrutura

| Item | FDV | ERP | Leitura |
|---|---|---|---|
| Monorepo | `apps/{api,web,mobile,conector,mock-api}`, `modules/{core,catalogo,vendedor,promotor,gestor,pesquisa,treinamento,integracao}`, `packages/{comum,config,platform-sdk,ui}` | `apps/{api,web,worker}`, `modules/{core,cadastros,pedido,faturamento,fiscal,integracao-fdv}`, `packages/{config,nfe-emissor,nfe-sefaz,platform-sdk,sefaz-simulador,ui}` | Mesmo molde. Diferenças justificadas: FDV tem mobile e conector; ERP tem pacotes fiscais. |
| `packages/ui` | `FDV: src/{web,mobile,comum}` (170 arquivos): `web/ui.tsx`, `icons.tsx` (257 linhas), `tabela-dados*`, `menu-acoes.tsx` (144 linhas), `campo-senha.tsx`, `abas.tsx`, `overlay.tsx`, `progresso.tsx`… | `src/` plano (cerca de 50 componentes e testes): `TabelaDensa`, `MenuAcoes` (352 linhas), `CampoSenha`, `Dialogo*`, `AlertaBloqueante`, `Chip`, `marca.tsx`, `estilos.ts` | Mesmos nomes de ideia, **código escrito de novo**. O ERP não tem kit de ícones, abas nem `PageHeader`. O FDV não tem `Dialogo`/`AlertaBloqueante`/`ResultadoAcao` (confirmar). |
| Estilo | Classes Tailwind (`FDV: ui.tsx:240-243,316-335`) | Objetos `CSSProperties` com `var(--mx-*)` (`estilos.ts`) e CSS puro (`apps/web/src/app/globals.css`) | Duas técnicas para a mesma aparência. Impede copiar componente "como está". |
| `packages/platform-sdk` | 66 arquivos; `web/api.ts`, `cookie-sessao.ts`; `senha` e `csv` em `packages/comum` e `ui/src/comum` | 43 arquivos | Só 6 nomes iguais (`acesso`, `arquivos`, `auditoria`, `eventos`, `index`, `permissoes`) com conteúdo próprio. Regras iguais em código separado: senha (`platform-sdk/src/senha.ts:1-8` diz "alinhada à RN-CORE-32 do FDV"), CNPJ/CPF (`FDV: comum/src/documento.ts:40,46` × `platform-sdk/src/documentos.ts`), cookie de sessão. |
| Descritor de tela | Páginas escritas à mão por módulo (`FDV: apps/web/app/(bko)/*`, `components/portal/*`) | Tela gerada de descritor: `apps/web/src/components/descritor/{lista,formulario,detalhe}-generico.tsx` | Diferença de arquitetura **a manter** (o ERP é por manifesto). O que se aproveita é o visual que o descritor produz. |
| Docs | `FDV: docs/marca/manual.md` (218 linhas), `docs/design/componentes.md` (526 linhas), `docs/design/telas/bko-revisao.md` | `docs/marca/README.md:3` aponta para o manual do FDV; `docs/design/{telas-horizontais,menu-acoes,portal-config,componentes-pedido}.md` | O ERP **não tem catálogo de componentes** equivalente ao `componentes.md` do FDV. |

## 3. Tabela de diferenças

Esforço: P = até meio dia, M = 1 a 3 dias, G = mais de 3 dias. Dono: agente do ERP; o que toca o FDV vai por pedido do Alexandre.

| # | Diferença | FDV | ERP | Impacto | Ação sugerida | Esforço | Dono sugerido |
|---|---|---|---|---|---|---|---|
| D1 | Fonte dos tokens | Tailwind `@theme` (`globals.css:10-55`) | `tokens.ts` + `tokens.css` + teste de paridade | Alto: cor igual só por disciplina; cor nova pode derivar | Criar teste de deriva no ERP que lê `globals.css` do FDV (público, só leitura) e falha se um hex mudar. Depois, tokens num JSON neutro (ver §7) | M (teste), G (JSON) | `designer-ux` + `engenheiro-software` |
| D2 | Escala de texto | base 15 px; `td` 15; `th` 12 px peso 600 (`ui.tsx:240-242`, `globals.css` escala 12/13/15/17/20/24) | `body` 15, mas "texto" de campo e célula em 13 px (`tokens.ts` `papeis.texto='pequeno'`); `th` 12 px, 700, caixa-alta, azul-noite | Alto: tabela do ERP parece menor e mais "técnica" | Decidir uma escala só para o BKO, com simulação em 1366 e 1920 px (a tela de 1366 px do ERP foi pensada em 13 px) | M | `design-de-marca` decide; `designer-ux` aplica |
| D3 | Altura de campo e botão | campo 38/42/44 px (`ui.tsx:67,138,141`); botão `sm` 38, `md` 42 (`ui.tsx:318`) | 34 px único (`tokens.ts` `medidas.alturaCampo`, `estilos.ts` `baseBotao`) | Alto: o FDV tem **três alturas de campo** na mesma tela | Levar o FDV a uma altura só e registrar no manual. O ERP já tem a regra "menos é mais" (CLAUDE.md, regra 11) | M | pedido ao FDV via Alexandre |
| D4 | Canto e sombra | botão `rounded-xl` 12 px / 10 px; cartão 14 px (`ui.tsx:318,396`); painel com sombra `0 6px 16px` (`app-shell.tsx:205`) | botão 6 px, cartão e diálogo 8 px (`estilos.ts` `canto`, `tokens.ts` `cantoCartao`) | Médio: é o que mais separa visualmente | Fixar tokens `raio` (botão, campo, cartão) e `sombra` (painel flutuante) na fonte comum | P | `designer-ux` |
| D5 | Variantes de botão | `primary`, `secondary`, `danger`, `link` (`ui.tsx:316-335`) | principal, secundário, destrutivo (`estilos.ts`); `mx-botao`/`mx-botao-secundario` em CSS | Médio: o ERP não tem a variante "link" no kit | Acrescentar `link` ao `packages/ui` do ERP com o mesmo comportamento (texto azul-noite, sublinhado no hover) | P | `designer-ux` |
| D6 | Desabilitado | Névoa + texto de apoio, sem transparência (`ui.tsx:307-312`, RD-2619) | opacidade 0,55 e `not-allowed` (`estilos.ts` `desabilitadoEstilo`, MC-0014) | Médio: dois padrões de contraste; o do ERP perde contraste | Adotar o do FDV (Névoa `#ECEEF1` + `#5B6673`, 5,03:1) nos dois | P | `designer-ux` + `design-de-marca` |
| D7 | Posição dos botões | `PageHeader` com `actions` no topo à direita (`ui.tsx:20-47`) | "Botões embaixo e juntos" (CLAUDE.md, regra 12): barra no rodapé do bloco e da página | **Alto**: é regra de produto diferente | Alexandre decide: levar a regra 12 ao FDV (G) ou manter a diferença por tipo de tela (ERP é formulário/fiscal). Ver §5 | G | Alexandre |
| D8 | Título de página | `h1` 24 px (`ui.tsx:36`) | `h1` 20 px (`papeis.h1='grande'`), azul-noite (`globals.css:58`, MC-0216) | Médio | Igualar tamanho e cor do `h1` | P | `design-de-marca` |
| D9 | Ícones | Kit com 24×24, traço 2 px (1,9 nos de módulo), tamanho padrão 16 (`FDV: icons.tsx:6,154`) | Sem kit; SVG solto em `AlertaBloqueante.tsx`, `CampoSenha.tsx`, `estilos.ts`; menu sem ícone | Médio: tamanhos e traços saem diferentes ao crescer | Copiar `icons.tsx` para o ERP com **só** os ícones usados (aviso, olho, cadeado, seta, relógio, check) e fixar 16 px (em linha) e 20 px (destaque) | M | `designer-ux` |
| D10 | Menu lateral | `MenuLateral` (`app-shell.tsx:227`, 606 linhas): grupos do SDK em ordem alfabética, tudo aberto quando cabe, senão sanfona e **painel ao lado** no hover; item de 32 px; todo grupo com seta, mesmo com 1 item (`app-shell.tsx:13`) | `nav-lateral.tsx` (58 linhas): acordeão de um grupo por vez; grupo com 1 item vira item solto (`nav-lateral.tsx:23`); item de 44 px (`globals.css:45,49`); nomes dos grupos em `NOMES_MODULOS` fixo | Alto: o menu é o que o usuário mais vê | A T-0142 já leva os grupos. Acrescentar: mesma regra "todo grupo com seta", item de 32 px no desktop (44 px só no celular), título do grupo em `solClaro` caixa-alta. **Não** copiar o painel flutuante agora (G) | M | `engenheiro-apps` |
| D11 | Perfil e cabeçalho | `components/menu-usuario.tsx` (443 linhas), faixa azul-noite com logo | `components/menu-usuario.tsx` (86 linhas), `casca.tsx:32` | Médio: mesmo nome, duas implementações | Alinhar entradas do menu do perfil (Meu perfil, Trocar senha, Sair) e o ícone/avatar; usar o mesmo texto | P | `engenheiro-apps` |
| D12 | Ações na linha | `menu-acoes.tsx` (144 linhas); coluna de 52 px (`tabela-dados.ts:22`) | `MenuAcoes.tsx` (352 linhas): teclado, alvo de 44 px no celular, `docs/design/menu-acoes.md` | Médio: o ERP está mais completo | **Inverter o fluxo**: o ERP é a referência; propor ao FDV trocar o dele pelo do ERP | M | `designer-ux` (proposta) |
| D13 | Tabela e lista | `TabelaDados` com prioridade de coluna 1/2/3 por largura (`tabela-dados.ts:12-15`) | `TabelaDensa` (tipos de coluna, ordem) e descritor com filtros na URL, paginação por cursor e CSV (`lista-generica.tsx:27`); zebra `#FBFAF8` | Médio: os dois têm uma ideia que falta ao outro | Levar "prioridade de coluna em tela estreita" ao `TabelaDensa`; levar zebra e `th` em caixa-alta ao FDV só se o D2 for aprovado | M | `designer-ux` |
| D14 | CSV | `FDV: comum/src/csv.ts:9-29`: BOM, `protegerFormula`, `celulaCsv` | exportar-csv repassa o CSV gerado pela API (`app/exportar-csv/route.ts`); **não achei** helper equivalente no BKO | Médio (segurança: planilha com fórmula) | Confirmar que o CSV da API do ERP protege `=`, `+`, `-`, `@` e põe BOM; se não, copiar o `csv.ts` | P | `engenheiro-software` |
| D15 | Mensagens de erro | `MENSAGEM_ERRO_PADRAO` com **dois textos no próprio FDV**: "Não foi possível carregar estes dados. Tente de novo; se continuar, avise o suporte." (`ui/src/web/erros.ts:8`) e "Algo deu errado. Tente de novo." (`platform-sdk/src/web/api.ts:250`) | `MENSAGEM_CREDENCIAIS` do portal: "E-mail ou senha incorretos. Confira e tente de novo." (`modules/core/api/super-admin.ts:31`) | Médio: tom e prefixo diferentes | Um catálogo de textos de erro (ver §7), no tom do ERP: curto, com a ação, sem "Algo deu errado" | M | `designer-ux` |
| D16 | Login | 3 campos: código da empresa, e-mail, senha (`FDV: login-screen.tsx:95,153`); mensagem "Código da empresa, e-mail ou senha incorretos" (`FDV: modules/core/contracts/auth.ts:136`) | **E-mail e senha** (`apps/web/src/app/login/formulario.tsx:14-15`) | Alto até a T-0209 sair | A T-0209 deve copiar o fluxo e os textos do ERP: tela única `login-unico` (`docs/design/login-unico/`), "E-mail ou senha incorretos…", e atualizar `MENSAGEM_SESSAO` ("Entre de novo com o código da empresa…", `FDV: auth.ts:134`) | M | FDV, com o desenho do `designer-ux` |
| D17 | Endereços | `fdv.macuxifdv.com.br` com `/bko` e `/config`; ainda aceita `bko.` e `config.` até o corte (`FDV: apps/web/lib/hosts-bko.test.ts:11`, ADR 0071); `api.` própria | `erp.macuxifdv.com.br`, login na raiz, `/config`; `ROTAS_ANTIGAS_DO_LOGIN = ['/login','/config/entrar']` (`next.config.ts:32`) | Baixo: já é parecido | Manter. Padronizar só o que é igual: `/config` (portal), `/sair`, `/senha`, `/perfil` com os mesmos rótulos | P | `engenheiro-apps` |
| D18 | Portal `/config` | `FDV: app/config/{empresas,diagnosticos,frases-carga,entrar,escolher-empresa}`; `components/portal/*` | `app/config/(portal)/{empresas,integracoes,acesso,perfil}`; menu lateral por perfil (T-0140) | Médio | Mesma ordem do menu do portal quando o item existe nos dois (Empresas, Integrações, Acesso, Perfil). Itens só do FDV (Diagnósticos, Frases de carga) ficam | P | `engenheiro-apps` |
| D19 | Sessão | acesso 15 min, refresh 30 dias (`FDV: modules/core/domain/auth.ts:14-15`) | acesso 15 min, refresh 30 dias (`apps/api/src/auth/servico.ts:57-58`); `/config` 8 h (`platform-sdk/src/portal-config.ts:300`) | Alto para T-0141 e T-0211: **o desenho é o mesmo** | Ver §4: uma constante, um hook e uma regra de API, escritos uma vez | M | `engenheiro-software` |
| D20 | "Copiar chave" | `FDV: components/portal/aba-integracao.tsx:15,148-169`: chave em claro uma vez, botão "Copiar" que vira "Copiada" | `components/descritor/painel-segredo.tsx:19,47`: botão "Copiar", aviso "Senha copiada." / "Não foi possível copiar. Selecione o texto e copie." | Médio: T-0143 e T-0212 vão escrever o mesmo botão duas vezes | Um componente `CampoSegredoCopiavel` (ver §4) com os textos "Copiar", "Copiada" e o aviso de falha | P | `designer-ux` |
| D21 | Cookie de sessão no SDK | `FDV: platform-sdk/src/cookie-sessao.ts:63-65` (`montarCookieSessao`, teto de validade) | `apps/api/src/auth/apoio-login.ts:110` (`opcoesCookieSessao`), cookie `macuxierp_refresh` | Baixo | Se o D19 for feito em uma fonte só, o cookie entra junto | P | `engenheiro-software` |
| D22 | Regras de senha e documento | `FDV: ui/src/comum/senha.ts`, `comum/src/documento.ts` | `platform-sdk/src/senha.ts`, `documentos.ts` | Médio: RN-CORE-32 em dois lugares | Cópia sincronizada com teste de igualdade das regras (lista "A senha precisa ter") | P | `engenheiro-software` |
| D23 | Docs de marca e de componentes | `manual.md` (fonte), `componentes.md`, decisões numeradas por MC | `docs/marca/README.md` aponta para o manual do FDV; decisões 40 a 54 só nas notas do ERP | Médio: decisões do ERP (zebra, `th` azul-noite, rótulo de dado) não voltam ao manual | Levar ao manual do FDV as decisões do ERP que valem para os dois (ver §5) | M | `design-de-marca` |

## 4. Um desenho só para as tarefas que andam em paralelo

**Sessão de 1 h sem uso (T-0141 no ERP, T-0211 no FDV).** Dá para usar o mesmo desenho. Os dois têm acesso de 15 min e refresh de 30 dias (D19), então a regra cabe em três peças:

1. Constante `SESSAO_OCIOSA_MAX_MS = 60 * 60 * 1000` no `platform-sdk`, exportada para web e API, com o texto "Sua sessão terminou por falta de uso. Entre de novo." (um texto só).
2. Hook de cliente `useSessaoOciosa` (atividade = tecla, clique, rolagem, foco; aviso 2 min antes; ao vencer, chama `/sair`).
3. API: o refresh recusa se o último uso foi há mais de 1 h (o ERP guarda a família do refresh em `apps/api/src/auth/repositorio-pg.ts:11`; confirmar se o FDV guarda "último uso").

Cada frente copia o mesmo trio. Não vale reescrever o hook em cada uma.

**Copiar chave (T-0143 e T-0212).** Um componente `CampoSegredoCopiavel` no `packages/ui`: valor mascarado ou em claro, botão secundário "Copiar" que muda para "Copiada" por 2 s, aviso de falha "Não foi possível copiar. Selecione o texto e copie.", `aria-live` polido. Hoje as duas telas já têm o botão (D20); falta tirar a diferença de texto ("Senha copiada." serve à senha, não à chave).

**Login só por e-mail (T-0209).** O ERP já é assim (D16). O FDV deve reaproveitar a tela e os textos do `docs/design/login-unico/` e os de erro de `modules/core/api/super-admin.ts:31`. O texto de erro do login do tenant no ERP não foi localizado por grep; confirmar que é o mesmo do portal.

## 5. O que NÃO vale igualar

- **Fiscal e NF-e:** telas de emissão, inutilização e carta de correção só existem no ERP. O alerta bloqueante e a frase de confirmação (`AlertaBloqueante`, `docs/marca/frase-confirmacao.md`) são do ERP; o FDV só os usa se quiser.
- **Mobile, offline e campo:** `FDV: packages/ui/src/mobile`, sino, sincronização, check-in e mapa são do FDV. Nada disso entra no ERP.
- **Descritor por manifesto:** o ERP monta lista e formulário a partir do descritor; o FDV escreve página. Não vale unificar a arquitetura, só o resultado visual.
- **Menu com painel flutuante e medição de altura (`MenuLateral` do FDV):** é solução para muitos módulos licenciados e perfis. O ERP tem poucos grupos. Vale o visual, não a mecânica, até haver mais de 8 grupos.
- **Conector, DANFE e e-mails fiscais:** cada um mantém o seu (`docs/marca/danfe-e-pdfs-fiscais.md`).
- **Domínio e hosts:** `erp.` e `fdv.` ficam separados (mesma VM, bancos e serviços próprios, ADR 0003 do ERP).
- **Regra 12 ("botões embaixo e juntos")** vale para o ERP até o Alexandre decidir o contrário para o FDV. As telas do FDV com muito filtro e lista continuam melhores com ações no topo.

## 6. As 10 ações de maior retorno, em ordem

1. **Teste de deriva da paleta** (D1): o ERP lê `globals.css` do FDV (público) e compara os hex e a escala com `tokens.ts`. Barato e evita divergência futura. M, `designer-ux`.
2. **Decidir a escala e as alturas do BKO** (D2, D3, D4) numa decisão do Alexandre ("texto 13 ou 15; campo 34, 36 ou 42; canto 6 ou 12"), com simulação em 1366 e 1920 px. Sem isso, todo o resto fica dos dois lados. M, `design-de-marca`.
3. **Desenho único da sessão ociosa** (D19, §4) antes de T-0141 e T-0211 fecharem. M, `engenheiro-software`.
4. **`CampoSegredoCopiavel` e catálogo curto de textos** (D20, D15), antes de T-0143 e T-0212. P a M, `designer-ux`.
5. **Login do FDV copiando o do ERP** (D16), com o aviso de sessão expirada igual. M, FDV, com o desenho do `designer-ux`.
6. **Menu da T-0142 no padrão do FDV**: todo grupo com seta, item de 32 px, título do grupo em Sol claro (D10). M, `engenheiro-apps`.
7. **Kit mínimo de ícones** no `packages/ui` do ERP (D9). M, `designer-ux`.
8. **Botão "link" e desabilitado único** (D5, D6) nos dois lados. P, `designer-ux`.
9. **CSV protegido e igual** (D14) e **regras de senha/documento sincronizadas por teste** (D22). P, `engenheiro-software`.
10. **Catálogo de componentes do ERP** (`docs/design/componentes.md`, no molde do FDV) e levar ao manual da marca as decisões do ERP que valem para os dois (D23). M, `design-de-marca` e `designer-ux`.

## 7. Proposta de "padrão comum"

**Onde mora a fonte única.** Três camadas, sem o ERP escrever no FDV:

| Camada | Fonte | Quem altera | Como a outra frente recebe |
|---|---|---|---|
| Marca (logo, paleta, tipografia, tom) | `FDV: docs/marca/manual.md`, como já diz `docs/marca/README.md:3` | `design-de-marca` + Alexandre, via PR no FDV | O ERP lê; um teste de deriva (ação 1) acusa diferença |
| Tokens (cor, escala, altura, raio, sombra, espaço) | Um `tokens.json` neutro. Enquanto o FDV não o tiver, vale `globals.css` do FDV (cor) e `tokens.ts` do ERP (medida), com o teste de deriva | Ver nota abaixo | O FDV gera o `@theme` do JSON; o ERP gera `tokens.ts` e `tokens.css` |
| Guia de interface (componentes, textos, menu, tabela, ícones) | Um `docs/design/componentes.md` espelhado: o do FDV (526 linhas) é a base; o do ERP o estende com o que é só dele (fiscal, descritor) | `designer-ux` de cada lado | Atualização por recado + revisão do `design-de-marca`; ao fim de cada versão, uma checagem de divergência |

**Cópia sincronizada, sem tocar no FDV.** O repositório do FDV é público e só para leitura. O ERP pode ter `scripts/sincronizar-fdv.mjs` (leitura, sem escrita no FDV) que compara arquivos escolhidos e imprime a diferença; o resultado é um relatório, não uma edição. Código compartilhado de verdade (senha, CNPJ/CPF, CSV, hook de sessão) tem dois caminhos: (a) **cópia com teste de igualdade** (menor risco, vale já); (b) **pacote npm privado** `@macuxi/comum`, que exige um repositório novo e uma decisão do Alexandre (G). Recomendo (a) agora e (b) só se o número de arquivos copiados passar de cerca de 10.

**Nota sobre quem altera o FDV.** Pela regra do CLAUDE.md, nenhum agente do ERP edita o `aloirr/macuxifdv`. As ações marcadas "FDV" (D3, D7, D15, D16) viram **pedido ao Alexandre**, que decide se abre tarefa na frente do FDV. O que este relatório pede do ERP não depende disso. `scripts/sincronizar-fdv.mjs` toca `scripts/`, caminho do `engenheiro-software`.

**Regras para a próxima tela, nos dois lados.**
1. Cor, tamanho, altura, raio e sombra só do token. Nunca valor solto.
2. Ícone só do kit (16 px em linha, 20 px em destaque, traço 2 px).
3. Botão: um principal por tela, secundário em contorno, destrutivo em vermelho; "link" só em texto.
4. Texto: curto, em português, sem "Algo deu errado"; erro diz o que fazer.
5. Endereço: `/config`, `/perfil`, `/senha` e `/sair` com os mesmos nomes.

## 8. Premissas e dúvidas para o Alexandre

- **Premissa:** a tela de 1366 px é a de referência do ERP (CLAUDE.md, regra 11). Se o FDV usa 15 px por ser mais usado em telas maiores, a igualdade de escala (D2) precisa de simulação nos dois lados.
- **Dúvida 1:** vale uma decisão única sobre escala e altura (ação 2), mesmo que isso mude telas do FDV?
- **Dúvida 2:** a regra 12 ("botões embaixo e juntos") deve ir ao FDV ou fica só no ERP?
- **Dúvida 3:** aprova um `@macuxi/comum` privado no futuro, ou fica só com cópia sincronizada e teste?
