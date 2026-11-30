# Padrão de tela de cadastro — REGRA

> **REGRA em vigor** desde 30/11/2026 (T-0147, v0.3.37). Vale em **todas as telas de cadastro do ERP (BKO e /config) e do Macuxi FDV**.
> Decisão do Alexandre, 30/11/2026, ~10h50 (Manaus), na aprovação da simulação da T-0146, texto literal: **"SIM-CAT aprovado A1 a A2 a A3 a"** e **"torne isso um padrão para erp e fdv. abra uma sessão em paralelo que ajuste as duas frentes. registre isso na marca também como padrão, caso seja lá que precise estar para deixar padrão"**. Pedido de origem, ~10h30: "toda tela de cadastro deve iniciar com a lista dos produtos, as ações no final (excluir, editar, duplicar) e um botão de +Novo, isso vale pra qualquer tela de cadastro do erp." Registro em [decisoes.md](decisoes.md).
> Detalhe de aplicação (UX, abas, inativar): `docs/design/padrao-cadastro.md` (designer-ux). Esta página guarda o que é **marca**: nomes, lugar, cor e peso. Complementa a regra do [botão Ações](botao-acoes.md), que continua valendo inteira. Autor: design-de-marca · 30/11/2026 (Manaus).

## 1. Por quê
O cliente cadastra no ERP e no FDV. Toda tela de cadastro tem que abrir do mesmo jeito, com os mesmos nomes e os botões no mesmo lugar: quem aprendeu uma tela já sabe usar todas. Lista primeiro mostra o que já existe e evita cadastro em dobro; o perigo fica escondido no menu e em vermelho; o "+ Novo" fica sempre no mesmo canto.

## 2. Regras
1. **Abre na lista**: comportamento da tela em [design, Regra 1](../design/padrao-cadastro.md#regra). A marca guarda só o lugar: lista primeiro, busca acima da tabela.
2. **Fim da linha (A1 a):** a última coluna tem o botão **"Editar"** à vista e o menu **"Ações ▾"** com **Duplicar** e **Excluir**. Rótulos inteiros, com acento, sem ícone sozinho. "Editar" é a única ação à vista (regra 2 do [botao-acoes.md](botao-acoes.md)); nenhuma linha tem dois botões soltos.
3. **Perigo por último:** o item do menu é sempre **"Excluir"**, no fim do menu, depois do traço separador, em `erroTexto` #A8261B. O destaque não depende só da cor: o rótulo diz "Excluir". Como a linha ainda não traz se o registro tem movimento, o botão do diálogo de confirmação diz **"Excluir ou inativar"**, com o aviso "Tem pedidos ou notas: será inativado, não apagado." ([design, Regra 4](../design/padrao-cadastro.md#regra)). "Inativar" volta a valer só quando a API trouxer o dado de movimento.
4. **"Duplicar" só onde faz sentido.** Onde não faz (por exemplo, Usuários), o item sai do menu; não aparece desabilitado.
5. **"+ Novo" no rodapé fixo da página (A2 a):** rótulo exatamente **"+ Novo"** (nada de "Novo cliente", "Nova filial"), no botão principal, na barra do rodapé da página, junto das outras ações da página (regra 12 do CLAUDE.md, botões embaixo e juntos). É o único botão principal da tela de lista.
6. **Formulário em abas (A3 a)**: quando usar aba e como agrupar estão em [design, Regra 6](../design/padrao-cadastro.md#regra). A marca guarda os nomes e o lugar: "Cancelar" e "Salvar" no rodapé, iguais em todas as abas, com "Salvar" como botão principal.
7. **Aba ativa** com o texto em `azulNoite` #1E3350 e **peso 600**, e o **sublinhado em `solLaranja` #C2540A** (3 px). Aba inativa em `textoSecundario` #4A5562, peso 400, sem sublinhado. A diferença não depende só da cor: peso e sublinhado mudam juntos.
8. **Mesmo padrão no ERP e no FDV:** mesmos nomes, mesmos lugares e mesmos tokens. Copia-se a regra, não o código; no FDV quem aplica é o time de lá, a partir desta regra.
9. **Janela sobre a lista:** "Editar" e "+ Novo" abrem uma janela (modal) sobre a lista, não outra página ("SIM-JANELA aprovado", Alexandre, 30/11/2026). Comportamento, tamanhos e celular: [design, janela-cadastro.md](../design/janela-cadastro.md). A marca guarda: título da janela em `azulNoite` #1E3350 (peso de título); rodapé da janela sempre à vista, numa barra só, com **"Salvar"** (botão principal, azul-noite) **à esquerda** e **"Cancelar"** (secundário) ao lado; X no canto (no celular, "← Voltar"); véu e sombras só do `grafite` #16202A com transparência (`--mx-cor-veu`, `--mx-sombra-*`), sem cor nova; o logo do topo nunca fica sob o véu. Pedidos, Notas e telas de configuração ficam fora.

## 3. Cores e tipografia (tokens existentes, nada novo)
| Parte | Token | Contraste |
|---|---|---|
| "Editar" e "Ações ▾" | botão secundário (`botaoSecundario()`, `.mx-botao-secundario`), como no [botao-acoes.md](botao-acoes.md) §3 | texto `grafite` #16202A sobre `branco` 16,48:1; borda `bordaCampo` #7A8593 3,75:1 |
| Item de perigo do menu | `erroTexto` #A8261B; hover em `erroFundo` #FDE8E6 | 7,10:1 no branco; 6,04:1 no `erroFundo` |
| "+ Novo" e "Salvar" | botão principal (`botaoPrincipal()`, `.mx-botao`): fundo `azulNoite` #1E3350, texto `branco`, peso 600 | 12,77:1 |
| Aba ativa, texto | `azulNoite` #1E3350, peso 600 | 12,77:1 no branco |
| Aba ativa, sublinhado | `solLaranja` #C2540A | 4,60:1 no branco; 4,26:1 na `perola` (componente pede 3:1) |
| Aba inativa | `textoSecundario` #4A5562, peso 400 | acima de 4,5:1 no branco |
| Janela: X e "← Voltar" | `grafite` #16202A sobre `branco`; hover em `nevoa` #ECEEF1; foco 2 px `azulNoite` | 16,48:1; 14,18:1 na `nevoa`; foco 12,77:1 |
| Janela: véu e sombras | `--mx-cor-veu` (grafite a 45%), `--mx-sombra-janela`, `--mx-sombra-flutuante`, `--mx-sombra-rodape` (grafite a 35%, 18% e 6%) | derivados do `grafite`, sem cor nova |
| Linha sob as abas | `bordaTabela` #DFE2E6 | divisória, sem exigência de contraste |
| Fonte | `fontes.texto`, na escala única do BKO (texto 13, rótulo 12, título 20, campo 34; decisão 51) | — |

Sobre o laranja: o `solLaranja` continua **não sendo cor de botão** nem de rótulo, e não vira texto. O sublinhado da aba ativa é o único uso novo, aprovado pelo Alexandre na A3 a. Nada de laranja "quase igual" nem de `solClaro` #F59A52 no fundo claro. O comentário do token em `packages/ui/src/tokens.ts` (azul-noite como "aba ativa") continua certo para o texto; o designer-ux acrescenta "sublinhado da aba ativa" ao comentário do `solLaranja` quando aplicar.

## 4. Como a marca confere
No print do navegador, em 1366 e 1920 px, em cada tela de cadastro:
- abre na lista; "Editar" + "Ações ▾" no fim da linha, rótulos inteiros; "Excluir" por último no menu, depois do traço, em `erroTexto` ("Excluir ou inativar" no botão do diálogo, até a API trazer o dado de movimento);
- "+ Novo" escrito assim, no rodapé fixo, como botão principal, e nenhum outro botão principal na tela;
- abas: ativa com texto azul-noite 600 e sublinhado laranja; nenhuma aba quase vazia;
- só os tokens da §3, sem hex solto e sem cor nova.
- janela: Editar e + Novo abrem sobre a lista; Salvar (principal) à esquerda e Cancelar ao lado, no rodapé da janela; no celular, tela cheia com "← Voltar" e alvos de 44 px.

Fora do padrão é achado `MC-nnnn`, por recado ao dono da tela, com cópia ao `gerente-projetos`.

## 5. Ordem e donos
T-0147 (ERP). Componentes: designer-ux (`packages/ui`, abas e menu). Lista genérica e "+ Novo": engenheiro-apps. Descritores de cada lista: modulo-cadastros, modulo-core e modulo-fiscal. FDV: a sessão paralela pedida pelo Alexandre leva esta regra ao `aloirr/macuxifdv`.
