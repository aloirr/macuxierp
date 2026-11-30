# Janela de cadastro (REGRA, T-0147)

> **REGRA aprovada.** Alexandre, 30/11/2026: **"SIM-JANELA aprovado"**, para virar padrão de design do ERP. Origem: "Editar o +Novo deve abrir um popup com os dados. acredito que fica mais clean e acessível. vamos tornar isso um padrão para todas as telas de cadastros que tem a lista." Referência visual: telas 8, 9 e 15 a 18 da simulação `docs/design/simulacoes/menu-empresa-acesso/` (branch `nuvem/simulacao-menu-empresa-acesso`). Lista e ações da linha: [padrao-cadastro.md](padrao-cadastro.md). Autor: designer-ux.

## Uso
Em toda lista de cadastro, **Editar** e **+ Novo** abrem uma janela sobre a lista. A lista continua atrás, sob o véu.

```tsx
<Dialogo
  tamanho="grande"                      // 'media' (formulário curto) | 'grande' (com abas)
  titulo="Editar usuário · Fulano"      // ou "Novo usuário"
  aoFechar={fechar}                     // X, Esc e ← Voltar chamam isto
  rodape={<><button className="mx-botao">Salvar</button><button className="mx-botao-secundario">Cancelar</button></>}
>
  …campos…
</Dialogo>
```

Sem `tamanho`, o `Dialogo` continua o diálogo pequeno de sempre (480 px, para confirmação).

## Tamanhos (tokens do `packages/ui`)
| Tamanho | Largura | Token | Quando |
|---|---|---|---|
| média | 640 px | `--mx-janela-media` | formulário curto (até 1 grupo ou 6 campos), diálogo de ação com campo |
| grande | 960 px | `--mx-janela-grande` | formulário com abas |

Altura máxima **88vh**; só o corpo rola. Em tela larga a janela mantém o tamanho, centralizada. Véu: `--mx-cor-veu`; sombras: `--mx-sombra-janela` e `--mx-sombra-rodape`; canto: `--mx-medida-canto-cartao`. O véu começa abaixo do topo do shell (48 px; 52 px no celular): o logo nunca escurece.

## Regras
1. **Rodapé sempre à vista**, com **Salvar** à esquerda e **Cancelar** ao lado. Aba que grava na própria ação troca o rodapé pelas ações da aba, numa barra só.
2. **X** no canto, **Esc** e, no celular, **← Voltar** fecham sem gravar. Clicar no véu **não** fecha (não perde o que foi digitado).
3. **Foco preso** na janela (Tab circular, ignorando o que está escondido ou desabilitado); foco inicial no **1º campo**; ao fechar, o foco **volta ao botão que abriu**. A página atrás não rola.
4. **Ao salvar**: a janela fecha, a linha da lista atualiza (realce leve em `nevoa` com filete lateral) e aparece o aviso "<Cadastro> salvo." (`role="status"`). Se a gravação falha, a janela fica aberta com o erro no campo ou no topo do corpo.
5. **Celular (até 640 px)**: tela cheia abaixo do topo, "← Voltar" no lugar do X, alvos de 44 px.
6. **Endereço direto**: `?editar=<id>` e `?novo=1` abrem a janela por cima da lista; o Voltar do navegador fecha a janela. Isso é do shell (`engenheiro-apps`), não do componente.
7. **Corpo sem moldura dupla**: campos direto no corpo; mais de um grupo, seções lado a lado só com o título. **Dentro da janela não abre outra janela.**
8. **Abas** (componente `Abas`) só com mais de 2 grupos de campos; a primeira se chama "Dados cadastrais".

## O que fica fora
- **Documentos**: Pedidos e Notas fiscais.
- **Telas de configuração**: Dados cadastrais da empresa, Parâmetros, Licenças, Integração.
- Diálogos de confirmação (Excluir, Inativar, motivo): seguem o `Dialogo`/`DialogoMotivo` pequeno, sem `tamanho`.

## Véu e sombras: onde cada token vale (T-0152)
Toda cor de camada é o grafite (`#16202A`) a uma opacidade, gerada de `cores.grafite` em `tokens.ts`. Nenhum componente do `packages/ui` nem tela usa `rgba`, `rgb()`, `color-mix` ou preto solto.

| Token | Valor | Onde |
|---|---|---|
| `--mx-cor-veu` | grafite a 45% | atrás de **todo** `Dialogo`: a janela de cadastro (`tamanho`; começa abaixo do topo) e o diálogo simples de 480 px (cobre a tela toda). Um véu só: o antigo grafite a 55% do diálogo simples saiu |
| `--mx-sombra-janela` | `0 12px 40px`, grafite a 35% | a janela |
| `--mx-sombra-flutuante` | `0 6px 16px`, grafite a 18% | menu de ações, menu do usuário, seletor e aviso que flutuam |
| `--mx-sombra-rodape` | `0 -4px 12px`, grafite a 6% | rodapé fixo da página e da janela |
| `--mx-cor-sinal-rolagem` | grafite a 22% | sombra lateral que mostra que a tabela rola |

