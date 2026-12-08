# Janela de cadastro (REGRA, T-0147)

> **REGRA aprovada.** Alexandre, 30/11/2026: **"SIM-JANELA aprovado"**, para virar padrão de design do ERP. Origem: "Editar o +Novo deve abrir um popup com os dados. acredito que fica mais clean e acessível. vamos tornar isso um padrão para todas as telas de cadastros que tem a lista." Referência visual: telas 8, 9 e 15 a 18 da simulação `docs/design/simulacoes/menu-empresa-acesso/` (branch `nuvem/simulacao-menu-empresa-acesso`).
>
> **Atualização autorizada (07/12/2026, Manaus):** alinhamento do `Dialogo` (`@macuxierp/ui`) em **paridade 1:1 com `JanelaCadastro` do Macuxi FDV** (confirmação de descarte com `alterado`, `rodape` como função `{ pedirFechar }`, foco inicial inteligente na aba ativa e Regra F12), reforço da regra **Zero presets não autorizados** (`regras-de-tela.md` §3), e retirada de **Vendas → Pedidos (`ERP-UI-04`)** e **Parâmetros → Carteira → Editar cliente (`ERP-UI-07`)** das exceções de página, oficializando-os em popup sobre a consulta atual (junto da confirmação de **Plataforma → Empresas** e **Menu da conta → Alterar senha** voluntária em popup). Lista e ações da linha: [padrao-cadastro.md](padrao-cadastro.md). Autor: designer-ux.

## Uso
Em toda lista de cadastro e nas telas operacionalmente oficializadas em popup, **Editar** e **+ Novo** abrem uma janela sobre a consulta atual. A lista continua atrás, sob o véu.

```tsx
<Dialogo
  tamanho="grande"                      // 'media' (formulário curto) | 'grande' (com abas)
  titulo="Editar usuário · Fulano"      // ou "Novo usuário"
  aoFechar={fechar}                     // chamado direto sem alteração, ou após confirmar "Descartar"
  alterado={temAlteracaoNaoSalva}       // padrão false; quando true, abre "Descartar as alterações?"
  rodape={({ pedirFechar }) => (
    <>
      <button type="submit" className="mx-botao">Salvar</button>
      <button type="button" className="mx-botao-secundario" onClick={pedirFechar}>Cancelar</button>
    </>
  )}
>
  …campos…
</Dialogo>
```

- `rodape` aceita tanto **`ReactNode`** (100% retrocompatível) quanto **função `({ pedirFechar }) => ReactNode`**, para que o botão **Cancelar** do rodapé passe exatamente pela mesma guarda de `alterado` que **X**, **← Voltar** e **Esc**.
- Props opcionais de descarte: `alterado?: boolean` (padrão `false`), `rotuloDescartar?: string` (padrão `"Descartar"`) e `mensagemDescarte?: string` (padrão `"O que foi digitado e não salvo será perdido."`).
- Sem `tamanho`, o `Dialogo` continua o diálogo pequeno de sempre (480 px, para confirmação).

## Tamanhos (tokens do `packages/ui`)
| Tamanho | Largura | Token | Quando |
|---|---|---|---|
| média | 640 px | `--mx-janela-media` | formulário curto (até 1 grupo ou 6 campos), diálogo de ação com campo, Alterar senha |
| grande | 960 px | `--mx-janela-grande` | formulário com abas ou itens (ex.: clientes, produtos, pedidos) |

Altura máxima **88vh** (ou `88dvh` quando suportado); só o corpo rola. Em tela larga a janela mantém o tamanho, centralizada. Véu: `--mx-cor-veu`; sombras: `--mx-sombra-janela` e `--mx-sombra-rodape`; canto: `--mx-medida-canto-cartao`. O véu começa abaixo do topo do shell (48 px; 52 px no celular): o logo nunca escurece.

## Regras
1. **Rodapé sempre à vista (Regra 12 e Regra F12):** uma única barra embaixo com os botões juntos — **Salvar** (ação principal) à esquerda e **Cancelar** (secundário) ao lado. Aba que grava na própria ação troca o rodapé pelas ações da aba, numa barra só.
2. **Fechar e confirmação de descarte (paridade 1:1 com `JanelaCadastro` do FDV):**
   - **Sem alteração (`alterado` falso ou omitido):** **X** no canto, **Esc**, **← Voltar** (celular) e **Cancelar** (`pedirFechar`) fecham imediatamente (`aoFechar()`).
   - **Com alteração não salva (`alterado={true}`):** tentar fechar via **X**, **← Voltar**, **Esc** ou **Cancelar** (`pedirFechar`) **não** chama `aoFechar()` de imediato; exibe a confirmação interna **`"Descartar as alterações?"`** com a descrição objetiva **`"O que foi digitado e não salvo será perdido."`** (`role="alertdialog"`, `aria-modal="true"`).
   - **Ordem dos botões na confirmação (Regra F12):** ação destrutiva **`"Descartar"`** (`.mx-botao-destrutivo`, `data-destrutivo="true"`) à **esquerda** e ação secundária **`"Continuar editando"`** (`.mx-botao-secundario`) à **direita**, numa barra única (alvo de 44 px no celular).
   - **Pausa do `Esc` externo e devolução de foco:** enquanto a confirmação estiver aberta, o `Esc` da janela principal fica pausado; apertar **Esc** ou clicar em **`"Continuar editando"`** fecha apenas a confirmação e devolve o foco ao conteúdo da janela sem perder nenhum dado digitado. Clicar em **`"Descartar"`** fecha a confirmação e chama `aoFechar()`.
   - **Véu protegido:** clicar no véu da janela (`tamanho` definido) **não** fecha, garantindo proteção contra perda acidental de dados.
3. **Foco inicial inteligente e preso:** ao abrir (e ao voltar de `"Continuar editando"`), o foco vai para o **1º campo habilitado da aba ativa** (`[data-corpo-dialogo] [role="tabpanel"]:not([hidden])`) quando houver abas, caindo para o **1º campo habilitado** (ou focável) de `[data-corpo-dialogo]` e, sem campo, para o 1º controle alcançável da janela. Tab circular fica preso na janela (e na confirmação de descarte quando aberta), ignorando controles escondidos ou desabilitados; ao fechar, o foco **volta ao botão que abriu**. A página atrás não rola.
4. **Ao salvar:** a janela fecha, a linha da lista atualiza (realce leve em `nevoa` com filete lateral) e aparece o aviso `"<Cadastro> salvo."` (`role="status"`). Se a gravação falha, a janela fica aberta com o erro no campo ou no topo do corpo.
5. **Celular (até 640 px):** tela cheia abaixo do topo, `"← Voltar"` no lugar do X, alvos de 44 px (inclusive nos botões do rodapé e da confirmação de descarte).
6. **Endereço direto:** `?editar=<id>` e `?novo=1` abrem a janela por cima da lista; o Voltar do navegador fecha a janela. Isso é do shell (`engenheiro-apps`), não do componente.
7. **Corpo sem moldura dupla:** campos direto no corpo; mais de um grupo, seções lado a lado só com o título. **Dentro da janela não abre outra janela** (exceto a confirmação interna de descarte/exclusão pequena).
8. **Abas** (componente `Abas`) só com mais de 2 grupos de campos; a primeira se chama `"Dados cadastrais"`.
9. **Zero presets não autorizados (`regras-de-tela.md` §3):** nenhuma janela ou lista inclui botões, chips ou atalhos de sugestão/preenchimento rápido de filtros, permissões ou escolhas sem autorização expressa do Alexandre.

## O que entra e o que fica fora (atualizado em 07/12/2026)
- **No padrão de popup sobre a consulta atual:**
  - Todas as telas de cadastro com lista (Clientes, Produtos, Árvore do catálogo, Tabelas de preço, Filiais, Condições de pagamento, Usuários, Regras fiscais, Plataforma › Usuários).
  - **Vendas → Pedidos (`ERP-UI-04`)** — retirado das exceções de página; abre em popup sobre a consulta de pedidos.
  - **Parâmetros → Carteira → Editar cliente (`ERP-UI-07`)** — retirado das exceções de página; abre em popup sobre a consulta da carteira (junto de "Transferir").
  - **Plataforma → Empresas** — confirmado em popup sobre a lista de empresas.
  - **Menu da conta → Alterar senha** (troca voluntária) — confirmado em popup sobre a tela atual.
- **O que fica fora (permanece como página / consulta):**
  - **Documentos somente consulta / página:** **Notas fiscais**, **Rejeições** e **Títulos a receber**.
  - **Telas de configuração:** Dados cadastrais da empresa, Parâmetros (página principal), Licenças, Integração.
  - Diálogos de confirmação (Excluir, Inativar, motivo): seguem o `Dialogo`/`DialogoMotivo` pequeno, sem `tamanho`.

## Véu e sombras: onde cada token vale (T-0152)
Toda cor de camada é o grafite (`#16202A`) a uma opacidade, gerada de `cores.grafite` em `tokens.ts`. Nenhum componente do `packages/ui` nem tela usa `rgba`, `rgb()`, `color-mix` ou preto solto.

| Token | Valor | Onde |
|---|---|---|
| `--mx-cor-veu` | grafite a 45% | atrás de **todo** `Dialogo`: a janela de cadastro (`tamanho`; começa abaixo do topo), o diálogo simples de 480 px e a confirmação interna de descarte (cobrem a tela toda). Um véu só: o antigo grafite a 55% do diálogo simples saiu |
| `--mx-sombra-janela` | `0 12px 40px`, grafite a 35% | a janela e a confirmação interna de descarte |
| `--mx-sombra-flutuante` | `0 6px 16px`, grafite a 18% | menu de ações, menu do usuário, seletor e aviso que flutuam |
| `--mx-sombra-rodape` | `0 -4px 12px`, grafite a 6% | rodapé fixo da página e da janela |
| `--mx-cor-sinal-rolagem` | grafite a 22% | sombra lateral que mostra que a tabela rola |

