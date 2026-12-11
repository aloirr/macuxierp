# Padrão de tela de cadastro — REGRA

> **REGRA em vigor** desde 30/11/2026 (T-0147, v0.3.37). Vale em **todas as telas de cadastro do ERP (BKO e /config) e do Macuxi FDV** (marca única).
> **Janela de cadastro: em vigor desde 30/11/2026 (aprovado pelo Alexandre, SIM-JANELA).** Editar e "+ Novo" abrem uma janela sobre a lista (§3).
> Decisão do Alexandre, 30/11/2026, ~10h50 (Manaus), na aprovação da simulação da T-0146, texto literal: **"SIM-CAT aprovado A1 a A2 a A3 a"** e **"torne isso um padrão para erp e fdv. abra uma sessão em paralelo que ajuste as duas frentes. registre isso na marca também como padrão, caso seja lá que precise estar para deixar padrão"**. Pedido de origem, ~10h30: "toda tela de cadastro deve iniciar com a lista dos produtos, as ações no final (excluir, editar, duplicar) e um botão de +Novo, isso vale pra qualquer tela de cadastro do erp."
> Janela: pedido do Alexandre, 30/11/2026, ~12h (Manaus), texto literal: "Pois é, mas como volta pra lista? não vi isso na tela do usuario. Editar o +Novo deve abrir um popup com os dados. acredito que fica mais clean e acessível. vamos tornar isso um padrão para todas as telas de cadastros que tem a lista. e acho que o padrão para todo o erp também. simule e me mande aqui". Aprovação, ~12h15 (Manaus), texto literal: **"SIM-MENU aprovado / SIM-JANELA aprovado / N1 a / N2 sim / N3 sim / N4 sim / N5 a / N6 a / N7 a / N8 a — adorei. parabéns. Coloque como padrão de design do erp e já de o recado para o fdv fazer a mesma coisa."** Registro em [decisoes.md](decisoes.md).
> **Atualização (07/12/2026, Manaus — autorizada pelo Alexandre):** **Vendas → Pedidos (`ERP-UI-04`)** e **Parâmetros → Carteira → Editar cliente (`ERP-UI-07`)** saem das exceções de página e passam oficialmente ao padrão de popup/janela sobre a consulta atual (junto de **Plataforma → Empresas** e **Menu da conta → Alterar senha** voluntária; **Notas fiscais, Rejeições e Títulos a receber** seguem apenas como consulta/página). Alinhada também a confirmação de descarte (`alterado` / `"Descartar as alterações?"`) em paridade 1:1 entre `Dialogo` (`@macuxierp/ui`) e `JanelaCadastro` (`@macuxi/ui`), conforme §3 (itens 13 e 14) e [decisoes.md](decisoes.md).
> Detalhe de aplicação (UX, abas, inativar, e a mecânica da janela: foco preso, rota `?editar=<id>` e `?novo=1`, tamanhos 640/960 px, altura 88vh): `docs/design/padrao-cadastro.md` (designer-ux). Esta página guarda o que é **marca**: nomes, lugar, cor e peso. Complementa a regra do [botão Ações](botao-acoes.md), que continua valendo inteira. Autor: design-de-marca · 30/11/2026 (atualizado em 07/12/2026, Manaus).
> Simulação de referência: `docs/design/simulacoes/menu-empresa-acesso/` (telas 8, 9, 11, 15, 16, 17 e 18; `LEIA-ME.md` §15). Citada, não copiada.

## 1. Por quê
O cliente cadastra no ERP e no FDV. Toda tela de cadastro tem que abrir do mesmo jeito, com os mesmos nomes e os botões no mesmo lugar: quem aprendeu uma tela já sabe usar todas. Lista primeiro mostra o que já existe e evita cadastro em dobro; o perigo fica escondido no menu e em vermelho; o "+ Novo" fica sempre no mesmo canto. A janela sobre a lista responde ao "como volta pra lista?": a lista nunca some, e quem fecha a janela está de volta onde estava.

## 2. Regras
1. **Abre na lista**: comportamento da tela em [design, Regra 1](../design/padrao-cadastro.md#regra). A marca guarda só o lugar: lista primeiro, busca acima da tabela.
2. **Fim da linha (A1 a):** a última coluna tem o botão **"Editar"** à vista e o menu **"Ações ▾"** com **Duplicar** e **Excluir**. Rótulos inteiros, com acento, sem ícone sozinho. "Editar" é a única ação à vista (regra 2 do [botao-acoes.md](botao-acoes.md)); nenhuma linha tem dois botões soltos.
3. **Perigo por último:** o item do menu é sempre **"Excluir"**, no fim do menu, depois do traço separador, em `erroTexto` #A8261B. O destaque não depende só da cor: o rótulo diz "Excluir". Como a linha ainda não traz se o registro tem movimento, o botão do diálogo de confirmação diz **"Excluir ou inativar"**, com o aviso "Tem pedidos ou notas: será inativado, não apagado." ([design, Regra 4](../design/padrao-cadastro.md#regra)). "Inativar" volta a valer só quando a API trouxer o dado de movimento.
4. **"Duplicar" só onde faz sentido.** Onde não faz (por exemplo, Usuários), o item sai do menu; não aparece desabilitado.
5. **"+ Novo" no rodapé fixo da página (A2 a):** rótulo exatamente **"+ Novo"** (nada de "Novo cliente", "Nova filial"), no botão principal, na barra do rodapé da página, junto das outras ações da página (regra 12 do CLAUDE.md, botões embaixo e juntos). É o único botão principal da tela de lista. Não troca de página: abre a janela (§3).
6. **Formulário em abas (A3 a)**: quando usar aba e como agrupar estão em [design, Regra 6](../design/padrao-cadastro.md#regra). Com a janela, as abas ficam **dentro da janela**, logo abaixo do título, e a primeira se chama **"Dados cadastrais"** em todos os cadastros.
7. **Aba ativa** com o texto em `azulNoite` #1E3350 e **peso 600**, e o **sublinhado em `solLaranja` #C2540A** (3 px). Aba inativa em `textoSecundario` #4A5562, peso 400, sem sublinhado. A diferença não depende só da cor: peso e sublinhado mudam juntos.
8. **Mesmo padrão no ERP e no FDV:** mesmos nomes, mesmos lugares e mesmos tokens. Copia-se a regra, não o código; no FDV quem aplica é o time de lá, a partir desta regra.

## 3. Janela de cadastro (SIM-JANELA)
Editar e "+ Novo" abrem o formulário numa janela sobre a lista. A marca guarda o que segue; a mecânica fica em `docs/design/padrao-cadastro.md`.

1. **Véu que começa abaixo do topo.** A lista fica visível atrás, escurecida pelo véu `--mx-cor-veu` (grafite #16202A a 45%). O véu cobre a lista e o rodapé da página (sem "+ Novo" à vista), mas **a assinatura Macuxi e o topo nunca são escurecidos**. No celular (390 px), a janela em tela cheia também começa abaixo do topo de 52 px: o logo fica sempre à vista.
2. **Forma.** Janela branca com o canto de 8 px (`--mx-medida-canto-cartao`) e a sombra `--mx-sombra-janela`. Controles dentro dela com o canto de 6 px (`--mx-medida-canto-controle`). A janela já é o cartão: nada de cartão com moldura dentro dela.
3. **Título** em `azulNoite` #1E3350, **peso 700**: "Editar <registro> · <nome>" (por exemplo, "Editar usuário · Fulano de Tal") ou "Novo <registro>".
4. **Abas** como na regra 7 (§2): sublinhado Sol laranja, peso 600, texto azul-noite. **Aba desabilitada** (por exemplo, "Carteira" de um usuário novo): texto em `textoApoio` #5B6673 **puro, sem opacidade**, com um cadeado pequeno e a dica **"Disponível depois de salvar"**. Ela não some: mostra o que vem depois.
5. **Botões (Regra F12 — botões sempre embaixo e juntos).** No rodapé da janela, uma barra só: **ação principal à esquerda** (por exemplo, **"Salvar"**, botão principal, azul-noite), **"Cancelar"** (secundário) ao lado e **ação destrutiva à direita** quando existir (em `erroTexto` #A8261B, nunca misturada à esquerda). **X** no canto do título. A 390 px, **"← Voltar"** no lugar do X. Alvos de toque de **44 px**, também no "Salvar" e no "Cancelar" do rodapé da janela no celular (MC-0217, designer-ux). Aba que grava na própria ação troca o rodapé pelas ações da aba, numa barra só (por exemplo, Carteira: Transferir selecionados · Acrescentar cliente · Retirar selecionados), sem "Fechar". Respeita sempre **MENOS É MAIS** e **Zero presets não autorizados** (sem botões de atalho, variantes ou presets fora dos tokens e regras aprovados).
6. **Anel de foco** em `azulNoite` #1E3350 (2 px, com afastamento), com contraste de 3:1 ou mais com o fundo onde aparece (tabela da §5).
7. **Linha salva.** Ao salvar, a janela fecha e a linha atualizada ganha realce em `nevoa` #ECEEF1 **com filete lateral de 3 px em `azulMedio`**: o realce nunca depende só da cor.
8. **Aviso "<Registro> salvo."** (por exemplo, "Usuário salvo."): texto `verdeSucesso` #1D6B4F sobre `ativoFundo` #E2F1EA, borda `verdeSucesso`, com **✓ e o texto** (nunca só o ícone ou só a cor), `role="status"`, ancorado na área do conteúdo, acima do rodapé da página, com a sombra `--mx-sombra-flutuante`.
9. **"Ações ▾"** no padrão do [botao-acoes.md](botao-acoes.md): Editar à vista; o perigo por último, em `erroTexto` #A8261B, depois do traço. Dentro da janela não abre outra janela: a lista interna (por exemplo, os clientes da aba Carteira) tem só a caixa de seleção e o nome.
10. **Seleção em linha.** Caixa de marcar com borda `bordaCampo` #7A8593; a linha marcada em `nevoa` #ECEEF1, com a caixa marcada (não só a cor de fundo).
11. **Desabilitado sem opacidade.** Campo ou botão desabilitado: fundo `nevoa` #ECEEF1, borda `bordaCinza` #C9CED5 e texto `textoApoio` #5B6673. Nada de `opacity` sobre a marca ou sobre o texto.
12. **Tokens novos** (aprovados com a SIM-JANELA; valores em [decisoes.md](decisoes.md), aplicação do designer-ux no `packages/ui`): `--mx-cor-veu`, `--mx-sombra-janela`, `--mx-sombra-flutuante`, `--mx-sombra-rodape`, `--mx-janela-media`, `--mx-janela-grande` e `--mx-medida-canto-controle`. Nenhuma cor nova de marca: o véu e as sombras são o grafite da paleta com transparência.
13. **Confirmação de descarte — paridade 1:1 (`Dialogo` × `JanelaCadastro`, 07/12/2026).** Vale de forma idêntica (paridade 1:1) entre `Dialogo` (`@macuxierp/ui`) no ERP e `JanelaCadastro` (`@macuxi/ui`) no Macuxi FDV:
    - quando houver alterações não salvas (`alterado`), tentar fechar a janela por **X**, **Cancelar**, **Esc** ou **← Voltar** solicita confirmação de descarte com o texto **"Descartar as alterações?"**;
    - **clique no véu (`--mx-cor-veu`) não fecha** janela de cadastro ou edição com digitação, evitando perda acidental de dados;
    - a confirmação segue **MENOS É MAIS** (enxuta, sem texto supérfluo), **Botões sempre embaixo e juntos (Regra F12: ação principal à esquerda, Cancelar ao lado, destrutivo à direita)** com os tokens existentes da §4–§5 (destrutivo em `erroTexto` #A8261B, 7,10:1), e **Zero presets não autorizados** (sem variantes, cores ou atalhos fora das regras aprovadas).
14. **Alcance do popup/janela e exceções de página (atualizado em 07/12/2026).** Vale para todas as telas de cadastro com lista e para os fluxos abaixo, sempre como **popup/janela sobre a consulta ou tela atual** (sem perder o contexto de origem):
    - **Oficializados no padrão de popup/janela (retirados das exceções de página):**
      - **Vendas → Pedidos (`ERP-UI-04`)** — inclusão e edição abrem em janela sobre a consulta atual de pedidos;
      - **Parâmetros → Carteira → Editar cliente (`ERP-UI-07`)** — edição do cliente a partir da carteira abre em janela sobre a consulta atual da carteira;
      - **Plataforma → Empresas** — cadastro e edição em janela sobre a lista atual;
      - **Menu da conta → Alterar senha (voluntária)** — alteração voluntária de senha em janela sobre a tela atual.
    - **Mantidos apenas como consulta/página (fora do popup de cadastro):** **Notas fiscais**, **Rejeições** e **Títulos a receber** (além das telas estáticas de configuração que não editam itens de lista em janela).

## 4. Cores e tipografia (tokens existentes)
| Parte | Token | Contraste |
|---|---|---|
| "Editar" e "Ações ▾" | botão secundário (`botaoSecundario()`, `.mx-botao-secundario`), como no [botao-acoes.md](botao-acoes.md) §3 | texto `grafite` #16202A sobre `branco` 16,48:1; borda `bordaCampo` #7A8593 3,75:1 |
| Item de perigo do menu | `erroTexto` #A8261B; hover em `erroFundo` #FDE8E6 | 7,10:1 no branco; 6,04:1 no `erroFundo` |
| "+ Novo" e "Salvar" | botão principal (`botaoPrincipal()`, `.mx-botao`): fundo `azulNoite` #1E3350, texto `branco`, peso 600 | 12,77:1 |
| Aba ativa, texto | `azulNoite` #1E3350, peso 600 | 12,77:1 no branco |
| Aba ativa, sublinhado | `solLaranja` #C2540A | 4,60:1 no branco; 4,26:1 na `perola` (componente pede 3:1) |
| Aba inativa | `textoSecundario` #4A5562, peso 400 | 7,59:1 no branco |
| Linha sob as abas | `bordaTabela` #DFE2E6 | divisória, sem exigência de contraste |
| Fonte | `fontes.texto`, na escala única do BKO (texto 13, rótulo 12, título 20, campo 34; decisão 51) | — |

Sobre o laranja: o `solLaranja` continua **não sendo cor de botão** nem de rótulo, e não vira texto. O sublinhado da aba ativa é o único uso novo, aprovado pelo Alexandre na A3 a. Nada de laranja "quase igual" nem de `solClaro` #F59A52 no fundo claro. O comentário do token em `packages/ui/src/tokens.ts` (azul-noite como "aba ativa") continua certo para o texto; o designer-ux acrescenta "sublinhado da aba ativa" ao comentário do `solLaranja` quando aplicar.

## 5. Contraste da janela (combinações usadas)
Calculado pela fórmula WCAG com os valores de `packages/ui/src/tokens.css` e da paleta em `ativos/fdv-2026-11-12-v1/contraste.json` (30/11/2026). Mínimo: 4,5:1 em texto; 3:1 em componente, ícone e anel de foco.

| Parte | Frente | Fundo | Razão | Mínimo | Passa |
|---|---|---|---|---|---|
| Título da janela (700) | `azulNoite` #1E3350 | `branco` #FFFFFF | 12,77:1 | 4,5 | sim |
| Texto do campo e "Cancelar" | `grafite` #16202A | `branco` | 16,48:1 | 4,5 | sim |
| "Salvar" | `branco` | `azulNoite` | 12,77:1 | 4,5 | sim |
| Sublinhado da aba ativa | `solLaranja` #C2540A | `branco` | 4,60:1 | 3 | sim |
| Aba desabilitada (texto e cadeado) | `textoApoio` #5B6673 | `branco` | 5,84:1 | 4,5 | sim |
| Anel de foco | `azulNoite` #1E3350 | `branco` | 12,77:1 | 3 | sim |
| Anel de foco na linha realçada | `azulNoite` | `nevoa` #ECEEF1 | 10,99:1 | 3 | sim |
| Anel de foco no "Salvar" | `azulNoite` | `branco` (afastamento de 2 px fora do botão) | 12,77:1 | 3 | sim (o anel fica fora do botão, separado dele pelo branco) |
| Filete da linha salva | `azulMedio` | `nevoa` | 3,59:1 | 3 | sim |
| Texto da linha salva ou marcada | `grafite` | `nevoa` | 14,18:1 | 4,5 | sim |
| Aviso "<Registro> salvo." | `verdeSucesso` #1D6B4F | `ativoFundo` #E2F1EA | 5,51:1 | 4,5 | sim |
| Caixa de marcar, borda | `bordaCampo` #7A8593 | `branco` / `nevoa` | 3,75:1 / 3,22:1 | 3 | sim |
| Perigo no "Ações ▾" | `erroTexto` #A8261B | `branco` | 7,10:1 | 4,5 | sim |
| Desabilitado, texto | `textoApoio` | `nevoa` | 5,03:1 | 4,5 | sim |
| Desabilitado, borda | `bordaCinza` #C9CED5 | `nevoa` | 1,36:1 | isento | controle desabilitado é isento (WCAG 1.4.11); o texto e o fundo `nevoa` dizem que está desabilitado |
| X e "← Voltar" (hover e foco) | `grafite`; anel `azulNoite` 2 px | `branco` / `nevoa` | 16,48:1 / 14,18:1; anel 12,77:1 | 4,5 / 3 | sim |
| Campo obrigatório (texto e fundo, T-0242) | `grafite` #16202A | `campoObrigatorioFundo` #FFF8EB | 15,60:1 | 4,5 | sim |
| Campo obrigatório (borda, T-0242) | `campoObrigatorioBorda` #A47838 | `branco` / `perola` #F8F6F1 | 3,79:1 / 3,52:1 | 3 | sim |
| Asterisco obrigatório `*` ao lado do rótulo (T-0242) | `erroTexto` #A8261B | `branco` / `perola` | 7,10:1 / 6,59:1 | 4,5 | sim |
| Véu sobre a lista | `--mx-cor-veu` (grafite 45%) sobre `branco` | resulta em #969B9F | — | — | só escurece; ninguém lê a lista atrás com a janela aberta |

## 6. Como a marca confere
No print do navegador, em 1366 e 1920 px (e em 390 px para a janela), em cada tela de cadastro e nos fluxos oficializados no padrão de popup/janela (§3, item 14):
- abre na lista; "Editar" + "Ações ▾" no fim da linha, rótulos inteiros; "Excluir" por último no menu, depois do traço, em `erroTexto` ("Excluir ou inativar" no botão do diálogo, até a API trazer o dado de movimento);
- "+ Novo" escrito assim, no rodapé fixo, como botão principal, e nenhum outro botão principal na tela;
- abas: ativa com texto azul-noite 600 e sublinhado laranja; desabilitada em `textoApoio` sem opacidade, com cadeado e dica; nenhuma aba quase vazia;
- janela: topo e assinatura fora do véu (também no 390); título azul-noite 700; **Regra F12** — barra única de botões no rodapé da janela, com **ação principal ("Salvar") à esquerda**, **"Cancelar" ao lado** e **destrutivo à direita** quando existir; X no canto ou "← Voltar" no 390; sem cartão dentro da janela; **MENOS É MAIS** e **zero presets não autorizados**;
- campos obrigatórios (11/12/2026, `T-0242`): em todo cadastro do ERP e do FDV, cada campo obrigatório exibe fundo `campoObrigatorioFundo` (`#FFF8EB`), borda `campoObrigatorioBorda` (`#A47838`) e asterisco `*` em `erroTexto` (`#A8261B`) ao lado do nome do campo; campos opcionais ficam em fundo branco `#FFFFFF` e sem `*`;
- alcance (07/12/2026): **Vendas → Pedidos (`ERP-UI-04`)**, **Parâmetros → Carteira → Editar cliente (`ERP-UI-07`)**, **Plataforma → Empresas** e **Menu da conta → Alterar senha (voluntária)** abrem em popup/janela sobre a consulta ou tela atual; **Notas fiscais, Rejeições e Títulos a receber** permanecem apenas como consulta/página;
- confirmação de descarte e paridade 1:1 (`Dialogo` `@macuxierp/ui` × `JanelaCadastro` `@macuxi/ui`): com alterações não salvas (`alterado`), fechar por `X`, `Cancelar`, `Esc` ou `← Voltar` pede confirmação **"Descartar as alterações?"**; clique no véu não fecha cadastro com digitação;
- depois de salvar: linha com `nevoa` e filete `azulMedio`; aviso verde com ✓ e texto;
- só os tokens das §3 a §5, sem hex solto, sem `opacity` em texto e sem cor nova.

Fora do padrão é achado `MC-nnnn`, por recado ao dono da tela, com cópia ao `gerente-projetos`.

## 7. Ordem e donos
T-0147 (ERP), a janela (SIM-JANELA) e a atualização de 07/12/2026 (`ERP-UI-04`, `ERP-UI-07` e paridade 1:1 `Dialogo` × `JanelaCadastro`). Componentes e tokens: designer-ux (`packages/ui`: abas, menu, `Dialogo` com confirmação de descarte e os 7 tokens; paridade com `JanelaCadastro` em `@macuxi/ui` no FDV). Lista genérica, "+ Novo", rota `?editar`/`?novo`, devolução do foco e popup de Alterar senha/Empresas: engenheiro-apps. Descritores e formulários de cada lista/fluxo: modulo-cadastros, modulo-core, modulo-pedido, modulo-fiscal e modulo-faturamento. FDV: o recado pedido pelo Alexandre leva esta regra ao `aloirr/macuxifdv`.
