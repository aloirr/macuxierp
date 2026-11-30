# Padrão de tela de cadastro (proposta, T-0146)

Origem: pedido do Alexandre de 30/11/2026, ~10h30 de Manaus: "toda tela de cadastro deve iniciar com a lista dos produtos, as ações no final (excluir, editar, duplicar) e um botão de +Novo, isso vale pra qualquer tela de cadastro do erp." Status: **proposta, aguardando o aceite do Alexandre**. Simulação: `docs/design/simulacoes/catalogo-produto/`.

## Regra
1. **Toda tela de cadastro abre na lista.** Nunca no formulário vazio. Tabela com as colunas que identificam o registro, mais a busca (filtros na URL) acima da tabela.
2. **Ações no fim da linha**, na última coluna, em texto: `Editar · Duplicar · Excluir`. O destrutivo é sempre o último e em vermelho (`erro-texto`, nunca só a cor: o rótulo diz "Excluir"). Cadastros com ações próprias (por exemplo, árvore: `Incluir filho · Editar · Mover · Inativar/Excluir`) mantêm o destrutivo por último.
3. **"+ Novo" na barra do rodapé da página** (fixa, regra 12 do CLAUDE.md). Fora do rodapé só ficam a busca e os links de linha. Posição a confirmar com o Alexandre (rodapé à direita, como as ações da página).
4. **Excluir de registro com movimento vira inativar.** O diálogo explica o motivo ("tem pedidos ou notas; será inativado, não apagado"), o botão confirma "Inativar" e o registro sai das buscas novas. Sem botão extra na linha. Sem movimento, "Excluir" apaga de verdade, respeitando o prazo fiscal de guarda e o `deleted_at`.
5. **Formulário em abas quando houver mais de 2 grupos de campos.** Até 2 grupos, uma página só, na grade de 12 colunas. Cada aba preenche a largura; aba com menos de 6 campos junta-se à vizinha. Aba ativa com sublinhado Sol laranja e peso 600 (não depende só da cor). Ações da página (Cancelar, Salvar) no rodapé, iguais em todas as abas.
6. Sem título de bloco repetido da aba, sem selo que repete a aba, sem botão "adicionar" em lista de tamanho fixo (os campos já vêm no limite). Tamanhos só dos tokens do `packages/ui`.

## Telas de cadastro atuais que NÃO seguem o padrão
Levantamento pelos descritores de página (`modules/*/web/paginas.ts`, `apps/web/src/lib/telas/*.ts`) e pelos componentes `apps/web/src/components/descritor/*`; o Graphify não estava disponível na sessão (sem `graphify-out/GRAPH_REPORT.md`). Nada foi alterado. Conferir no navegador antes de abrir as tarefas.

| Tela | Rota | O que falta |
|---|---|---|
| Clientes | `/cadastros/clientes` | Lista e "Novo cliente" no rodapé já existem; sem coluna de ações Editar · Duplicar · Excluir; rótulo "Novo cliente" em vez de "+ Novo". Formulário de uma página só |
| Produtos | `/cadastros/produtos` | Idem; o formulário precisa passar a abas (3 grupos ou mais) |
| Tabelas de preço | `/cadastros/tabelas-preco` | Idem ("Nova tabela de preço") |
| Filiais | `/cadastros/filiais` | Idem ("Nova filial"); formulário com mais de 2 grupos, sem abas |
| Condições de pagamento, Equipe e carteira | `/cadastros/condicoes-pagamento`, `/cadastros/equipe` | Lista sem "+ Novo" e sem ações de linha no descritor |
| Estoque, Tabelas oficiais | `/cadastros/estoque`, `/cadastros/oficiais` | Só consulta; confirmar se ficam fora do padrão (não são cadastro editável) |
| Usuários (core) | `/core/usuarios` | Tem "Novo usuário" e Inativar/Excluir na linha, mas sem Editar e Duplicar; rótulo difere de "+ Novo" |
| Regras fiscais | `/fiscal/regras-fiscais` | "Nova regra" em rota própria; sem ações de linha no padrão |
| Empresas e equipe do /config | `/config/empresas`, `/config/acesso` | "Nova empresa" e "Novo usuário" no rodapé, mas a linha abre pelo nome, sem coluna de ações |
| Árvore do catálogo | a criar | Nasce no padrão (simulação v3) |

Pedidos (`/pedido/pedidos`) é documento, não cadastro: fica fora, mas a lista segue as mesmas regras 1 a 3.

## Para virar regra
Se aprovado: a lista genérica (`lista-generica.tsx`) ganha a coluna de ações e o "+ Novo" padronizado (engenheiro-apps), o `packages/ui` ganha o componente de abas (designer-ux) e cada módulo ajusta o descritor da sua lista. O `design-de-marca` valida o sublinhado laranja da aba ativa.
