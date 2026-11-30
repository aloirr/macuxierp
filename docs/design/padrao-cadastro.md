# Padrão de tela de cadastro (REGRA, T-0147)

> **REGRA aprovada.** Pedido do Alexandre em 30/11/2026, ~10h30 (Manaus): "toda tela de cadastro deve iniciar com a lista dos produtos, as ações no final (excluir, editar, duplicar) e um botão de +Novo, isso vale pra qualquer tela de cadastro do erp."
> Aprovação em 30/11/2026, ~10h50 (Manaus), texto literal: **"SIM-CAT aprovado A1 a A2 a A3 a"** e **"torne isso um padrão para erp e fdv"**.
> - **A1 a**: no fim da linha, "Editar" à vista e o menu "Ações ▾" (Duplicar, Excluir).
> - **A2 a**: "+ Novo" na barra fixa do rodapé.
> - **A3 a**: formulário em abas, agrupando para não deixar aba quase vazia.
>
> Simulação aprovada: `docs/design/simulacoes/catalogo-produto/` (T-0146). Antes e depois das listas atingidas: `docs/design/simulacoes/padrao-cadastro-erp/folha.html` (+ `folha-1366.png`, `folha-1920.png`). Registro de marca: `docs/marca/padrao-cadastro.md` (design-de-marca). Botão "Ações": [docs/marca/botao-acoes.md](../marca/botao-acoes.md) e [menu-acoes.md](menu-acoes.md). Autor: designer-ux · 30/11/2026.

## Regra
1. **Toda tela de cadastro abre na lista.** Nunca no formulário vazio. Tabela com as colunas que identificam o registro; busca (filtros na URL) acima da tabela.
2. **No fim da linha**, uma coluna só de ações (cabeçalho visualmente vazio, "Ações" só para leitor de tela): **"Editar"** à vista (a principal do `MenuAcoes`) e **"Ações ▾"** com **Duplicar** e **Excluir**. Excluir por último, depois do traço, em `erroTexto` (o rótulo diz "Excluir": não depende só da cor). Nada de segundo botão solto na linha. Cadastro com ações próprias (a árvore: `Incluir filho · Editar · Mover · Inativar/Excluir`) mantém o destrutivo por último e em `erroTexto`. O nome do registro deixa de ser link sublinhado; o clique na linha segue como atalho do Editar (já existe no `TabelaDensa`).
3. **"+ Novo"** na barra do rodapé da página (fixa; regra 12 do CLAUDE.md), com **esse texto** em todas as telas (some "Novo cliente", "Nova filial", "Criar empresa"). A tela diz o que é pelo título. Fora do rodapé só ficam a busca e os links de linha. "+ Novo" não troca de página: abre a janela (regra 9).
4. **Excluir de registro com movimento vira inativar** (RN-CAD-08). O diálogo explica ("tem pedidos ou notas; será inativado, não apagado"), o botão confirma "Inativar" e o registro sai das buscas novas. Sem movimento, apaga com `deleted_at`, respeitando o prazo fiscal de guarda. Item que não pode (ex.: tabela de preço padrão) vem desligado, com o motivo escrito (`desabilitado: 'texto'` do `MenuAcoes`).
5. **Duplicar só onde faz sentido.** Abre o formulário de novo, pré-preenchido, sem escrita nova na API. Campo único (código, CNPJ, e-mail) e campo fiscal de numeração ou ambiente nascem em branco. Onde não faz sentido, o item não aparece no menu e o motivo fica na tabela abaixo.
6. **Formulário em abas** quando houver mais de 2 grupos de campos; até 2 grupos, sem abas, na grade de 12 colunas (dentro da janela da regra 9). Cada aba preenche a largura; aba com menos de 6 campos junta-se à vizinha. Aba ativa com sublinhado `solLaranja` de 3 px e `pesoAbaAtiva` 600 (não depende só da cor). Salvar e Cancelar no rodapé da janela, iguais em todas as abas.
7. Tamanhos, grade e redundância: regra 11 do CLAUDE.md (MENOS É MAIS); tokens do `packages/ui`.
8. **Vale para o ERP e para o FDV.** Nada de código copiado entre os dois: copia-se a regra.
9. **Editar e + Novo abrem uma janela (modal) sobre a lista, não outra página** ("SIM-JANELA aprovado", Alexandre, 30/11/2026). Tamanhos, foco, rodapé, celular e endereço direto (`?editar=<id>`, `?novo=1`): [janela-cadastro.md](janela-cadastro.md). Documentos (Pedidos, Notas) e telas de configuração ficam fora.

## Telas do ERP
| Tela | Rota | Atingida | Duplicar | Observação |
|---|---|---|---|---|
| Clientes | `/cadastros/clientes` | sim | **sim** | Excluir com pedido vira Inativar |
| Tabelas de preço | `/cadastros/tabelas-preco` | sim | **sim** | copia os itens; a tabela padrão não se exclui (item desligado com o motivo) |
| Filiais | `/cadastros/filiais` | sim | **sim, campos limpos** | CNPJ, IE, série NF-e e ambiente fiscal em branco (numeração sem buraco; homologação e produção por filial); com nota, Inativar |
| Condições de pagamento | `/cadastros/condicoes-pagamento` | sim | **sim** | código nasce vazio (único) |
| Equipe e carteira | `/cadastros/equipe` | sim | **não** | vendedor é pessoa, com código e carteira; no menu entra "Transferir carteira" (origem já escolhida) em vez de Duplicar, e sai do rodapé (**proposta ao modulo-cadastros**, a confirmar) |
| Usuários (BKO) | `/core/usuarios` | sim | **não** | pessoa: e-mail único, senha provisória e perfil próprios; Editar passa de dentro do menu para à vista; menu: Redefinir senha, Inativar/Reativar, Excluir (RN-CORE-17) |
| Regras fiscais | `/fiscal/regras-fiscais` | sim | **sim (proposta ao modulo-fiscal)** | tributo muda por vigência: copiar e ajustar vigência, alíquota e fonte é o uso real; a cópia pede fonte e vigência (RN-FIS-04). Excluir de regra já aplicada em nota vira "Encerrar vigência"; nota autorizada nunca muda (regra 7 do CLAUDE.md) |
| Empresas (/config) | `/config` | sim | **não** | é o cliente (tenant): CNPJ, licença e dados próprios; copiar misturaria dados entre clientes (LGPD). Também **sem Excluir**: empresa nunca se apaga (guarda fiscal de 5 anos); o destrutivo é Suspender. Menu: Suspender/Reativar, Redefinir senha do administrador |
| Usuários (/config) | `/config/acesso` | sim | **não** | equipe da Macuxi é pessoa. Menu: Inativar/Reativar; Excluir só sem acesso registrado, senão Inativar (a confirmar com o modulo-core). Consulta de equipe não vê coluna nem botão |
| Produtos, Árvore do catálogo | `/cadastros/produtos` e a criar | **T-0146** | sim | nascem no padrão (simulação do catálogo); o formulário do produto tem 3 grupos ou mais, logo vai em abas |
| Estoque, Tabelas oficiais | `/cadastros/estoque`, `/cadastros/oficiais` | **fora** | n/a | só consulta; não são cadastro editável |
| Pedidos | `/pedido/pedidos` | **fora** | n/a | é documento, não cadastro; segue as regras 1 a 3 na lista |

Permissão e licença do módulo valem em cada item (a ação some sem a permissão; a API revalida, regra 6).

## Como o shell resolve (avaliação, sem componente novo no `packages/ui`)
`lista-generica.tsx` + `TabelaVista` já cobrem a lista. O `TabelaVista` monta a coluna de ações pelo `AcoesDetalhe` (`menu`, `comPrincipal`) sobre o `MenuAcoes`, que já tem `principal`, perigo depois do traço e item desligado com motivo; `AcaoVista.rota` abre uma rota. O "+ Novo" sai de `tela.novo` na barra do rodapé. Falta só descritor e shell, nada de `packages/ui`:
- **Descritor**: o `listaDe` dos cadastros passa a declarar `acaoDaLinha` (Editar = `acao` com `rota`; Duplicar = `maisAcoes` com rota `.../novo?de=:id`; Excluir = `destrutivo`, `DELETE` com diálogo que explica inativar). Hoje só o core usa `acaoDaLinha`.
- **Formulário**: o `formulario-generico` lê `?de=:id` e pré-preenche, limpando os campos únicos.
- **/config**: `lista-empresas.tsx` e `lista-equipe.tsx` usam `TabelaDensa` + `MenuAcoes` direto; ganham o `principal: Editar` e "+ Novo".
- **Texto**: `novo.rotulo` passa a "+ Novo" em todos os descritores.
- **Abas** (regra 6): não há componente de abas no `packages/ui` nem no `formulario-generico` hoje. É o único item novo do `packages/ui` (designer-ux publica, sob a marca do `design-de-marca`), em tarefa à parte; fora desta folha de listas.

## Para virar tarefa
Ordem da T-0147: engenheiro-apps (lista genérica e `/config`), modulo-cadastros, modulo-core, modulo-fiscal (descritores e testes), testes, corretor-redundancias, engenheiro-software. A marca (`design-de-marca`) valida o sublinhado laranja da aba ativa.
