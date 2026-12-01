# Marca — Macuxi ERP

O Macuxi ERP usa **a mesma marca Macuxi do FDV**. A fonte única é o manual da marca do FDV (`aloirr/macuxifdv`, `docs/marca/manual.md`, aprovado pelo Alexandre em 12/11/2026). Os tokens de cor do BKO estão em `packages/ui/src/tokens.ts`. Decisões do Alexandre: [decisoes.md](decisoes.md).

- **REGRA (22/11/2026):** assinatura "Macuxi ERP" em todo o ERP, em [assinatura-erp.md](assinatura-erp.md); arquivos em [ativos/](ativos/LEIA-ME.md). Dono: design-de-marca.
- **REGRA (22/11/2026):** DANFE e PDFs fiscais (logo do emitente, preto, Helvetica, rodapé e marca d'água de homologação), em [danfe-e-pdfs-fiscais.md](danfe-e-pdfs-fiscais.md). Dono da aplicação: modulo-faturamento.
- **REGRA (22/11/2026, opção B):** confirmar ação destrutiva usa o vermelho `erroTexto` #A8261B com texto branco (7,10:1); nenhum vermelho mais escuro sem o Alexandre; o aviso fixo do `Dialogo` usa o tom de erro quando a ação é destrutiva. Registro em [decisoes.md](decisoes.md). Dono da aplicação: designer-ux.
- **REGRA (24/11/2026):** botão Ações nas linhas, em [botao-acoes.md](botao-acoes.md). T-0099, R-20261124-224843. Dono da aplicação: designer-ux.
- **REGRA derivada (25/11/2026):** frase de confirmação digitada, em [frase-confirmacao.md](frase-confirmacao.md). T-0101. Dono da aplicação: engenheiro-apps.
- **REGRA (27/11/2026):** telas horizontais e destaque nos cabeçalhos, na seção abaixo. Pedido do Alexandre, R-20261127-110345. T-0101, v0.3.24. Registro em [decisoes.md](decisoes.md). Detalhe de aplicação em [docs/design/telas-horizontais.md](../design/telas-horizontais.md). Dono da aplicação: designer-ux (tokens e regra de UX) e engenheiro-apps (shell).
- **REGRA (30/11/2026):** padrão de tela de cadastro no ERP e no FDV (lista primeiro, "Editar" + "Ações ▾", "+ Novo" no rodapé, abas), em [padrao-cadastro.md](padrao-cadastro.md). T-0147, aprovação "SIM-CAT aprovado A1 a A2 a A3 a". Dono da aplicação: designer-ux, engenheiro-apps e módulos.
- **REGRA (30/11/2026, SIM-JANELA):** Editar e "+ Novo" abrem janela sobre a lista (véu abaixo do topo, "Salvar" e "Cancelar" no rodapé da janela, linha salva com realce e filete) e 7 tokens de janela, véu e sombra, no ERP e no FDV, em [padrao-cadastro.md](padrao-cadastro.md) §3 e §5. Junto, a SIM-MENU (Empresa, Parâmetros, Acesso e Plataforma nos dois produtos). Registro em [decisoes.md](decisoes.md). Dono da aplicação: designer-ux, engenheiro-apps e módulos.
- **REGRA (30/11/2026):** ENXUTO E CONFORTÁVEL, complemento do MENOS É MAIS (regra 11 do CLAUDE.md), na seção abaixo. T-0155. Registro em [decisoes.md](decisoes.md). Detalhe de componentes em docs/design (designer-ux). Dono da aplicação: designer-ux, engenheiro-apps e módulos.
- **REGRA (30/11/2026):** botão "Ações ▾" em toda tabela com ação, no ERP e no FDV, na seção abaixo. T-0155. Complementa [botao-acoes.md](botao-acoes.md). Registro em [decisoes.md](decisoes.md). Detalhe de componente em docs/design (designer-ux). Dono da aplicação: designer-ux, engenheiro-apps e módulos.

## Telas horizontais e destaque nos cabeçalhos (REGRA, 27/11/2026)

1. **Largura toda.**
   - No computador, o conteúdo usa a largura toda da janela, com blocos lado a lado: de 2 a 4 colunas, cartão de no mínimo 280 px.
   - Um bloco embaixo do outro só abaixo de 768 px (celular).
   - Não se usa coluna estreita centralizada nem pilha vertical de cartões que caberiam lado a lado.
   - Exceções: o cartão de login, os diálogos e o parágrafo corrido (até 75ch).
2. **Destaque nos cabeçalhos.**
   - Título de bloco, rótulo e cabeçalho de tabela usam a cor de destaque `rotuloDestaque`, alias do Azul noite #1E3350 (sem cor nova). Contraste: 12,77:1 no branco, 11,82:1 na pérola e 10,99:1 na névoa, fundo do cabeçalho de tabela.
   - O valor fica em grafite 15/400. O rótulo de dado é 13/600, em caixa-alta.
   - O destaque nunca depende só da cor: o rótulo mantém tamanho, peso e caixa-alta diferentes do valor (entre azul-noite e grafite o contraste é de só 1,29:1).
   - O rótulo nunca é sublinhado. O link continua sublinhado, para o rótulo azul-noite não parecer clicável.
   - O laranja do sol não é cor de rótulo.
3. **Só tokens do `packages/ui`** (`--mx-*`), sem hex solto. Conferência: designer-ux, design-de-marca e corretor-redundancias.

Observação para a auditoria da versão (não é ajuste agora): a caixa-alta usa hoje três espaçamentos de letra — menu lateral `.06em` (`apps/web/src/app/globals.css:34`), faixa de homologação `.03em` (`globals.css:125`) e rótulo de dado `.04em` (`docs/design/telas-horizontais.md:58`).

## ENXUTO E CONFORTÁVEL (REGRA, 30/11/2026)

Complemento do MENOS É MAIS (regra 11 do CLAUDE.md) e das telas horizontais acima. A tela não precisa ocupar a tela grande toda: valoriza o espaço, o mais enxuta possível, mas confortável e sem poluir.

1. **Altura do conteúdo.** O bloco ocupa só a altura que o conteúdo precisa, sem altura fixa ou mínima que deixe vazio embaixo.
2. **Campos curtos numa linha só.** Campos curtos ficam lado a lado, numa linha; dado só de leitura em até 6 colunas.
3. **Campo do tamanho do conteúdo.** Sem caixa de 2/3 da tela para um valor curto (código, UF, data, CEP, quantidade).
4. **Sem faixa meio vazia.** Nada de faixa com um ou dois dados e o resto vazio: junte ao bloco vizinho ou complete a linha.
5. **Uma barra de botões por bloco**, no rodapé (regra 12 do CLAUDE.md).
6. **Espaços só pelos tokens do `packages/ui`**, iguais em todas as páginas.
7. **Sem poluir.** Sem rótulo redundante (o título do bloco não se repete no campo), sem borda dentro de borda e sem cartão dentro de cartão.

**Critério de revisão:** o design-de-marca e o designer-ux reprovam a tela com faixa meio vazia ou bloco mais alto que o conteúdo. Conferência no print em 1366 e 1920 px. Detalhe de componentes em docs/design (designer-ux).

## Botão Ações em toda tabela com ação (REGRA, 30/11/2026)

Vale para o ERP e o FDV. Complementa [botao-acoes.md](botao-acoes.md) (menu, perigo por último, teclado e toque).

1. **Toda tabela com ação mostra o botão "Ações ▾"**, com texto, sempre visível, na última coluna, de cabeçalho "Ações".
2. **Nada de "⋯", "⋮" ou ícone sozinho** no lugar do botão.
3. **Nada de ação só no clique da linha**: a ação sempre está também no botão "Ações ▾".

**Critério de revisão:** o design-de-marca e o designer-ux reprovam a tabela com ação sem o botão "Ações ▾". Detalhe de componente em docs/design (designer-ux).

- **AUDITORIA (27/11/2026, simulação para aprovação):** marca no padrão do FDV em todas as telas, em [auditorias/2026-11-27-padrao-fdv/](auditorias/2026-11-27-padrao-fdv/README.md). MC-0201 a MC-0213. Nada aplicado até o "aprovado" do Alexandre.
