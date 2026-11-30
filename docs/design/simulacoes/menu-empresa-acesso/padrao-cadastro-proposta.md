# Padrão de tela de cadastro (proposta v2: Editar e + Novo em janela)

> **Rascunho.** Este arquivo é a proposta de reescrita de `docs/design/padrao-cadastro.md` (que não foi alterado). Fica ao lado da simulação `docs/design/simulacoes/menu-empresa-acesso/` (telas 8, 9, 11, 15, 16, 17 e 18, geradas por `gerar.mjs`). Status: **aprovado pelo Alexandre em 30/11/2026, ~12h15 (SIM-JANELA); o texto final está em `docs/design/padrao-cadastro.md`, que prevalece sobre este rascunho.**

Origem (v1): pedido do Alexandre de 30/11/2026, ~10h30 de Manaus: "toda tela de cadastro deve iniciar com a lista dos produtos, as ações no final (excluir, editar, duplicar) e um botão de +Novo, isso vale pra qualquer tela de cadastro do erp." Simulação: `docs/design/simulacoes/catalogo-produto/`.

Origem (v2, regras 3, 5 e 7): pedido do Alexandre de 30/11/2026, ~12h de Manaus, texto literal: "Pois é, mas como volta pra lista? não vi isso na tela do usuario. Editar o +Novo deve abrir um popup com os dados. acredito que fica mais clean e acessível. vamos tornar isso um padrão para todas as telas de cadastros que tem a lista. e acho que o padrão para todo o erp também. simule e me mande aqui". Pelo "acho que o padrão para todo o erp também", a proposta vale para todo o ERP e para o FDV (mesmo padrão nos dois produtos); documentos (Pedidos, Notas fiscais) e telas que não são cadastro ficam de fora.

## Regra
1. **Toda tela de cadastro abre na lista.** Nunca no formulário vazio. Tabela com as colunas que identificam o registro, mais a busca (filtros na URL) acima da tabela.
2. **Ações no fim da linha**, na última coluna: **Editar** à vista e **Ações ▾** (Duplicar; traço; Excluir ou Inativar em `erroTexto` `#A8261B`, por último). O destrutivo é sempre o último e em vermelho, e o rótulo diz "Excluir" ou "Inativar" (nunca só a cor). Cadastros com ações próprias (por exemplo, árvore: Incluir filho, Mover) as põem no Ações ▾ e mantêm o destrutivo por último.
3. **"+ Novo" na barra do rodapé da página** (fixa, regra 12 do CLAUDE.md), com o rótulo exato "+ Novo". Ele **não troca de página**: abre a janela do formulário vazio sobre a lista (regra 7). Fora do rodapé só ficam a busca e os links de linha.
4. **Excluir de registro com movimento vira inativar.** O diálogo explica o motivo ("tem pedidos ou notas; será inativado, não apagado"), o botão confirma "Inativar" e o registro sai das buscas novas. Sem movimento, "Excluir" apaga de verdade, respeitando o prazo fiscal de guarda e o `deleted_at`. Os dois ficam no **Ações ▾** da linha e confirmam num diálogo próprio, pequeno (520 px).
5. **Abas dentro da janela, quando houver mais de 2 grupos de campos.** Até 2 grupos, a janela não tem abas. As abas ficam logo abaixo do título da janela. Cada aba preenche a largura da janela (grade de 12 colunas); aba com menos de 6 campos junta-se à vizinha. A primeira aba se chama **"Dados cadastrais"** em todos os cadastros. Aba ativa com sublinhado Sol laranja e peso 600 (não depende só da cor). Aba que ainda não pode ser usada (por exemplo, Carteira de um usuário novo) fica desabilitada: texto em `textoApoio` (sem opacidade), cadeado pequeno e `aria-hidden`, `aria-disabled="true"` e a dica "Disponível depois de salvar". Aba que grava na própria ação (por exemplo, Carteira) troca o rodapé pelas ações da aba (regra 7).
6. Tamanhos, grade e redundância: `CLAUDE.md`, regra 11 (MENOS É MAIS).
7. **Editar e + Novo abrem janela sobre a lista.**
   - **Lista ao fundo, com véu.** A lista continua visível atrás, escurecida por um véu que começa abaixo do topo (o logo e o topo nunca são escurecidos) e cobre também o rodapé da página, sem botão à vista. A página atrás não rola.
   - **Título.** "Editar <registro> · <nome>" (por exemplo, "Editar usuário · Fulano de Tal") ou "Novo <registro>". A janela tem `role="dialog"`, `aria-modal="true"` e `aria-labelledby` apontando para o título.
   - **Corpo sem moldura.** A janela já é o cartão: grupo único, campos direto no corpo; mais de um grupo, seções lado a lado só com o título (caixa-alta, `rotuloDestaque`), sem cartão dentro de cartão.
   - **Rodapé próprio e fixo, sempre à vista**, com **Salvar** (principal) à esquerda e **Cancelar** ao lado. Aba que grava na própria ação troca o rodapé pelas ações da aba, numa barra só (Carteira: Transferir selecionados · Acrescentar cliente · Retirar selecionados). **X**, **Esc** e **← Voltar** (celular) fecham sem gravar.
   - **Foco** preso na janela e devolvido ao botão de origem; foco inicial no 1º campo, com o anel visível em `azul-medio`.
   - **Dentro da janela não abre outra janela.** A linha da lista interna (por exemplo, os clientes da aba Carteira) tem só a caixa de seleção e o nome, sem Editar e sem Ações ▾; as ações da aba atuam sobre os marcados.
   - **Ao salvar**, a janela fecha e a lista volta com a linha atualizada, com realce leve e temporário em `nevoa` (e um filete lateral, para o realce não depender só da cor), e o aviso curto "<Registro> salvo." (por exemplo, "Usuário salvo.") ancorado na área do conteúdo, acima do rodapé da página, com `role="status"`. O aviso serve também ao leitor de tela. Se a gravação falhar, a janela continua aberta e mostra o erro no campo ou no topo do corpo.
   - **Tamanhos** (centralizada; altura máxima 88vh; rolagem só no corpo, com o rodapé sempre à vista; sem rolagem horizontal):
     - **média, 640 px**: formulário curto, até 1 grupo ou 6 campos; também serve a diálogos de ação com campo (por exemplo, "Transferir");
     - **grande, 960 px**: formulário com abas.
     - Em tela larga (1920 px) a janela mantém o mesmo tamanho, centralizada, com a lista visível ao redor.
   - **No celular (390 px)** a janela vira **tela cheia abaixo do topo de 52 px** (o logo fica sempre à vista): "← Voltar" no lugar do X, o título, as abas (rolam na horizontal se não couberem) e os botões no rodapé, Salvar à esquerda e Cancelar. Alvos de toque de 44 px.
   - **Endereço direto.** `?editar=<id>` e `?novo=1` abrem a janela por cima da lista, de modo que o link e o botão Voltar do navegador funcionam: abrir a janela acrescenta uma entrada ao histórico, e Voltar fecha a janela e devolve o foco ao botão de origem.
   - **Alcance.** Toda tela de cadastro com lista (Clientes, Produtos, Tabelas de preço, Filiais, Condições de pagamento, Usuários, Regras fiscais e as demais da tabela abaixo); extensão ao resto do ERP e ao FDV é proposta.

## Telas de cadastro atuais que NÃO seguem o padrão
Levantamento pelos descritores de página (`modules/*/web/paginas.ts`, `apps/web/src/lib/telas/*.ts`) e pelos componentes `apps/web/src/components/descritor/*`. Nada foi alterado. Conferir no navegador antes de abrir as tarefas. Com a regra 7, toda linha da tabela ganha também "formulário em janela" no que falta.

| Tela | Rota | O que falta |
|---|---|---|
| Clientes | `/cadastros/clientes` | Lista e "Novo cliente" no rodapé já existem; sem coluna de ações (Editar e Ações ▾); rótulo "Novo cliente" em vez de "+ Novo". Formulário de uma página só: passa a janela grande com abas Dados cadastrais · Endereço · Comercial |
| Produtos | `/cadastros/produtos` | Idem; o formulário passa a janela grande com abas (3 grupos ou mais) |
| Tabelas de preço | `/cadastros/tabelas-preco` | Idem ("Nova tabela de preço") |
| Filiais | `/cadastros/filiais` | Idem ("Nova filial"); formulário com mais de 2 grupos, sem abas |
| Condições de pagamento, Equipe e carteira | `/cadastros/condicoes-pagamento`, `/cadastros/equipe` | Lista sem "+ Novo" e sem ações de linha no descritor; condição de pagamento vira janela média |
| Estoque, Tabelas oficiais | `/cadastros/estoque`, `/cadastros/oficiais` | Só consulta; confirmar se ficam fora do padrão (não são cadastro editável) |
| Usuários (core) | `/core/usuarios` | Tem "Novo usuário" e Inativar/Excluir na linha, mas sem Editar e Duplicar; rótulo difere de "+ Novo"; passa a janela grande com abas Dados cadastrais · Carteira |
| Regras fiscais | `/fiscal/regras-fiscais` | "Nova regra" em rota própria; sem ações de linha no padrão |
| Empresas e equipe do /config | `/config/empresas`, `/config/acesso` | "Nova empresa" e "Novo usuário" no rodapé, mas a linha abre pelo nome, sem coluna de ações |
| Árvore do catálogo | a criar | Nasce no padrão (simulação v3) |

Pedidos (`/pedido/pedidos`) é documento, não cadastro: fica fora, mas a lista segue as mesmas regras 1 a 3.

## Para virar regra
Se aprovado: a lista genérica (`lista-generica.tsx`) ganha a coluna de ações e o "+ Novo" padronizado (engenheiro-apps); o `packages/ui` ganha o componente de abas, o componente de janela (modal com foco preso, Esc, rodapé fixo e tela cheia no celular) e os tokens propostos (`--mx-janela-media` 640px, `--mx-janela-grande` 960px, `--mx-cor-veu`, `--mx-sombra-janela`, `--mx-sombra-flutuante`, `--mx-sombra-rodape`, `--mx-medida-canto-controle` 6px) (designer-ux); o roteamento `?editar=<id>` / `?novo=1` e a devolução do foco ficam no shell (engenheiro-apps); cada módulo ajusta o descritor da sua lista. O `design-de-marca` valida o sublinhado laranja da aba ativa, o véu e o realce da linha salva, e registra a regra em `docs/marca/padrao-cadastro.md` num PR à parte, só depois do "aprovo" do Alexandre.
