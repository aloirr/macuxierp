# Padrão de tela de cadastro (REGRA, T-0147; janela aprovada em 30/11/2026)

> **Status: REGRA aprovada.** Aprovado pelo Alexandre em 30/11/2026 ~12h15 (Manaus), **SIM-JANELA**, com o texto literal "SIM-MENU aprovado / SIM-JANELA aprovado / N1 a / N2 sim / N3 sim / N4 sim / N5 a / N6 a / N7 a / N8 a — adorei. parabéns. Coloque como padrão de design do erp e já de o recado para o fdv fazer a mesma coisa."
>
> **Vale para o ERP e para o FDV** (padrão comum aos dois produtos). Nada de código copiado entre os dois: copia-se a regra. O resumo para o time do FDV está em `docs/design/simulacoes/menu-empresa-acesso/RECADO-FDV.md`.
>
> Origens:
> - **v1 (lista, ações no fim, + Novo)**: pedido do Alexandre em 30/11/2026, ~10h30: "toda tela de cadastro deve iniciar com a lista dos produtos, as ações no final (excluir, editar, duplicar) e um botão de +Novo, isso vale pra qualquer tela de cadastro do erp." Aprovação ~10h50, texto literal: **"SIM-CAT aprovado A1 a A2 a A3 a"** e **"torne isso um padrão para erp e fdv"** (A1 a: "Editar" à vista e "Ações ▾"; A2 a: "+ Novo" na barra fixa do rodapé; A3 a: formulário em abas, agrupando para não deixar aba quase vazia). Simulação: `docs/design/simulacoes/catalogo-produto/` (T-0146); antes e depois das listas: `docs/design/simulacoes/padrao-cadastro-erp/folha.html`.
> - **v2 (janela)**: pedido do Alexandre em 30/11/2026, ~12h, texto literal: "Pois é, mas como volta pra lista? não vi isso na tela do usuario. Editar o +Novo deve abrir um popup com os dados. acredito que fica mais clean e acessível. vamos tornar isso um padrão para todas as telas de cadastros que tem a lista. e acho que o padrão para todo o erp também. simule e me mande aqui". Simulação aprovada: `docs/design/simulacoes/menu-empresa-acesso/` (telas 8, 9, 11, 15, 16, 17 e 18); rascunho de origem: `padrao-cadastro-proposta.md` na mesma pasta.
>
> Registro de marca: `docs/marca/padrao-cadastro.md` (design-de-marca, em PR à parte). Botão "Ações": [docs/marca/botao-acoes.md](../marca/botao-acoes.md) e [menu-acoes.md](menu-acoes.md). Abas: [abas.md](abas.md). Autor: designer-ux · 30/11/2026.

## Regra
1. **Toda tela de cadastro abre na lista.** Nunca no formulário vazio. Tabela com as colunas que identificam o registro, mais a busca (filtros na URL) acima da tabela.
2. **Ações no fim da linha**, numa coluna só de ações (cabeçalho visualmente vazio, "Ações" só para leitor de tela): **Editar** à vista (a principal do `MenuAcoes`) e **Ações ▾** (Duplicar, onde fizer sentido; traço; **Excluir** ou **Inativar** em `erroTexto` `#A8261B`, por último). O destrutivo é sempre o último e em vermelho, e o rótulo diz "Excluir" ou "Inativar" (nunca só a cor). Nada de segundo botão solto na linha. Cadastros com ações próprias (por exemplo, a árvore: Incluir filho, Mover) as põem no Ações ▾ e mantêm o destrutivo por último. O nome do registro deixa de ser link sublinhado; o clique na linha segue como atalho do Editar (já existe no `TabelaDensa`).
3. **"+ Novo"** na barra do rodapé da página (fixa; regra 12 do CLAUDE.md), com **esse texto exato** em todas as telas (some "Novo cliente", "Nova filial", "Criar empresa"; a tela diz o que é pelo título). Ele **não troca de página**: abre a janela do formulário vazio sobre a lista (regra 7). Fora do rodapé só ficam a busca e os links de linha.
4. **Excluir de registro com movimento vira inativar** (RN-CAD-08). A linha da lista não traz se o registro tem movimento; por isso, **hoje** o diálogo do Excluir tem o botão **"Excluir ou inativar"** e o aviso **"Tem pedidos ou notas: será inativado, não apagado."**. A API decide: sem movimento, apaga com `deleted_at`, respeitando o prazo fiscal de guarda; com movimento, inativa, e o registro sai das buscas novas. **"Inativar" e "Excluir" separados, por movimento, só valem quando a API trouxer o dado** (campo de movimento na linha); até lá, vale o texto acima. Os dois ficam no **Ações ▾** da linha e confirmam num diálogo próprio, pequeno (520 px). Item que não pode (por exemplo, a tabela de preço padrão) vem desligado, com o motivo escrito (`desabilitado: 'texto'` do `MenuAcoes`).
5. **Duplicar só onde faz sentido.** Abre a janela de novo, pré-preenchida, sem escrita nova na API. Campo único (código, CNPJ, e-mail) e campo fiscal de numeração ou ambiente nascem em branco. Onde não faz sentido, o item não aparece no menu e o motivo fica na tabela abaixo.
6. **Abas dentro da janela, quando houver mais de 2 grupos de campos.** Até 2 grupos, a janela não tem abas. As abas ficam logo abaixo do título da janela. Cada aba preenche a largura da janela (grade de 12 colunas); aba com menos de 6 campos junta-se à vizinha. A primeira aba se chama **"Dados cadastrais"** em todos os cadastros. Aba ativa com sublinhado `solLaranja` de 3 px e `pesoAbaAtiva` 600 (não depende só da cor). Aba que ainda não pode ser usada (por exemplo, Carteira de um usuário novo) fica desabilitada: texto em `textoApoio` (sem opacidade), cadeado pequeno com `aria-hidden`, `aria-disabled="true"` e a dica "Disponível depois de salvar". Aba que grava na própria ação (por exemplo, Carteira) troca o rodapé pelas ações da aba (regra 7).
7. **Editar e + Novo abrem janela sobre a lista** (uso do componente e medidas: [janela-cadastro.md](janela-cadastro.md)).
   - **Lista ao fundo, com véu.** A lista continua visível atrás, escurecida por um véu que começa abaixo do topo (o logo e o topo nunca são escurecidos) e cobre também o rodapé da página, sem botão à vista. A página atrás não rola.
   - **Título.** "Editar <registro> · <nome>" (por exemplo, "Editar usuário · Fulano de Tal") ou "Novo <registro>". A janela tem `role="dialog"`, `aria-modal="true"` e `aria-labelledby` apontando para o título.
   - **Corpo sem moldura.** A janela já é o cartão: grupo único, campos direto no corpo; mais de um grupo, seções lado a lado só com o título (caixa-alta, `rotuloDestaque`), sem cartão dentro de cartão.
   - **Rodapé próprio e fixo, sempre à vista**, com **Salvar** (principal) à esquerda e **Cancelar** ao lado. Aba que grava na própria ação troca o rodapé pelas ações da aba, numa barra só (Carteira: Transferir selecionados · Acrescentar cliente · Retirar selecionados). **X**, **Esc** e **← Voltar** (celular) fecham sem gravar.
   - **Foco** preso na janela e devolvido ao botão de origem; foco inicial no 1º campo, com o anel visível em `azul-medio`.
   - **Dentro da janela não abre outra janela.** A linha da lista interna (por exemplo, os clientes da aba Carteira) tem só a caixa de seleção e o nome, sem Editar e sem Ações ▾; as ações da aba atuam sobre os marcados.
   - **Ao salvar**, a janela fecha e a lista volta com a linha atualizada, com realce leve e temporário em `nevoa` (e um filete lateral, para o realce não depender só da cor), e o aviso curto "<Registro> salvo." (por exemplo, "Usuário salvo.") ancorado na área do conteúdo, acima do rodapé da página, com `role="status"`. O aviso serve também ao leitor de tela. Se a gravação falhar, a janela continua aberta e mostra o erro no campo ou no topo do corpo.
   - **Tamanhos** (centralizada; altura máxima 88vh; rolagem só no corpo, com o rodapé sempre à vista; sem rolagem horizontal):
     - **média, 640 px** (`--mx-janela-media`): formulário curto, até 1 grupo ou 6 campos; também serve a diálogos de ação com campo (por exemplo, "Transferir");
     - **grande, 960 px** (`--mx-janela-grande`): formulário com abas.
     - Em tela larga (1920 px) a janela mantém o mesmo tamanho, centralizada, com a lista visível ao redor.
   - **No celular (390 px)** a janela vira **tela cheia abaixo do topo de 52 px** (o logo fica sempre à vista): "← Voltar" no lugar do X, o título, as abas (rolam na horizontal se não couberem) e os botões no rodapé, Salvar à esquerda e Cancelar. Alvos de toque de 44 px.
   - **Endereço direto.** `?editar=<id>` e `?novo=1` abrem a janela por cima da lista, de modo que o link e o botão Voltar do navegador funcionam: abrir a janela acrescenta uma entrada ao histórico, e Voltar fecha a janela e devolve o foco ao botão de origem.
   - **Alcance e exceções.** Vale para toda tela de cadastro com lista, no ERP e no FDV. Ficam **como página** (sem janela): as **listas de documentos** (Pedidos, Notas fiscais, Rejeições, Títulos a receber) e as **telas de configuração** (Dados cadastrais da empresa, Licenças, Integração, Parâmetros e as páginas de seção). **Parâmetros › Carteira** reaproveita a janela só no "Transferir".
8. **Tokens da janela: publicados no `packages/ui`** (`tokens.ts` e `tokens.css`; #1118): `--mx-cor-veu` (grafite a 45%), `--mx-sombra-janela`, `--mx-sombra-flutuante`, `--mx-sombra-rodape`, `--mx-janela-media` (640px), `--mx-janela-grande` (960px) e `--mx-medida-canto-controle` (6px). O componente é o `Dialogo` com `tamanho`; uso e medidas: [janela-cadastro.md](janela-cadastro.md). Nenhuma tela de produção usa cor, sombra ou medida solta no lugar deles.
9. Tamanhos, grade e redundância: regra 11 do CLAUDE.md (MENOS É MAIS); tokens do `packages/ui`.
10. **Vale para o ERP e para o FDV.** O padrão é comum; o FDV aplica no BKO dele e a decisão de cada tela do FDV é do dono do produto.

## Telas do ERP
Formato: **janela** = Editar e + Novo abrem a janela (regra 7); **página** = fica como página.

| Tela | Rota | Formato | Duplicar | Observação |
|---|---|---|---|---|
| Clientes | `/cadastros/clientes` | janela grande, abas Dados cadastrais · Endereço · Comercial | **sim** | Excluir com pedido é inativado (diálogo "Excluir ou inativar", regra 4) |
| Produtos, Árvore do catálogo | `/cadastros/produtos` e a criar | janela grande com abas (3 grupos ou mais) | sim | nascem no padrão (simulação do catálogo, T-0146) |
| Tabelas de preço | `/cadastros/tabelas-preco` | janela média ou grande, conforme os grupos | **sim** | copia os itens; a tabela padrão não se exclui (item desligado com o motivo) |
| Filiais | `/cadastros/filiais` | janela grande com abas (mais de 2 grupos) | **sim, campos limpos** | CNPJ, IE, série NF-e e ambiente fiscal em branco (numeração sem buraco; homologação e produção por filial); com nota, é inativada (diálogo "Excluir ou inativar", regra 4) |
| Condições de pagamento | `/cadastros/condicoes-pagamento` | janela média | **sim** | código nasce vazio (único); sem "+ Novo" nem ações de linha no descritor hoje |
| Usuários (BKO) | `/core/usuarios` (Acesso › Usuários) | janela grande, abas Dados cadastrais · Carteira | **sim** (como na tela 6 da simulação aprovada; a regra de 30/11 ~10h50 dizia "não", a confirmar com o modulo-core) | pessoa: e-mail único e perfil próprios; Duplicar nasce sem e-mail e sem senha; menu: Redefinir senha, Bloquear, Excluir (RN-CORE-17); inclui os vendedores (usuários sem acesso, N3) |
| Regras fiscais | `/fiscal/regras-fiscais` | janela, conforme os grupos | **sim (proposta ao modulo-fiscal)** | tributo muda por vigência: copiar e ajustar vigência, alíquota e fonte é o uso real; a cópia pede fonte e vigência (RN-FIS-04). Excluir de regra já aplicada em nota vira "Encerrar vigência"; nota autorizada nunca muda (regra 7 do CLAUDE.md) |
| Empresas (Plataforma) | Plataforma › Empresas | janela | **não** | é o cliente (tenant): CNPJ, licença e dados próprios; copiar misturaria dados entre clientes (LGPD). Também **sem Excluir**: empresa nunca se apaga (guarda fiscal de 5 anos); o destrutivo é Suspender. Menu: Suspender/Reativar, Redefinir senha do administrador |
| Equipe Macuxi (Plataforma) | Plataforma › Equipe Macuxi | janela | **não** | equipe da Macuxi é pessoa. Menu: Inativar/Reativar; Excluir só sem acesso registrado, senão Inativar (a confirmar com o modulo-core). Consulta de equipe não vê coluna nem botão |
| **Equipe e carteira** | `/cadastros/equipe` | **deixa de existir** | n/a | o vendedor é usuário (Acesso › Usuários, N3); a carteira edita-se na aba Carteira do usuário e em Parâmetros › Carteira (N7); em Parâmetros › Carteira o "Transferir" reaproveita a janela média |
| Pedidos, Notas fiscais, Rejeições, Títulos a receber | `/pedido/pedidos`, `/faturamento/...`, `/fiscal/...` | **página** (documentos) | n/a | não são cadastro; seguem as regras 1 a 3 na lista |
| Dados cadastrais da empresa, Licenças, Integração, Parâmetros e páginas de seção | Empresa › ..., Parâmetros › ... | **página** (configuração) | n/a | não são lista de cadastro; botões embaixo e juntos (regra 12 do CLAUDE.md) |
| Estoque, Tabelas oficiais | `/cadastros/estoque`, `/cadastros/oficiais` | **fora** | n/a | só consulta; não são cadastro editável |

Permissão e licença do módulo valem em cada item (a ação some sem a permissão; a API revalida, regra 6).

Notas anteriores fechadas (30/11/2026): "Equipe e carteira" deixa de existir (vira Acesso › Usuários, aba Carteira) e as telas do `/config` passam à Plataforma; as linhas da tabela acima já refletem isso.

## Telas atuais que ainda não seguem o padrão
Levantamento pelos descritores (`modules/*/web/paginas.ts`, `apps/web/src/lib/telas/*.ts`) e pelos componentes `apps/web/src/components/descritor/*`; conferir no navegador antes de abrir as tarefas. Toda tela de cadastro com lista ganha também o "formulário em janela".

| Tela | O que falta |
|---|---|
| Clientes, Produtos, Tabelas de preço, Filiais | Coluna de ações (Editar e Ações ▾); rótulo "Novo cliente", "Nova filial" etc. em vez de "+ Novo"; formulário de página vira janela (grande com abas quando houver mais de 2 grupos) |
| Condições de pagamento | Lista sem "+ Novo" e sem ações de linha; vira janela média |
| Usuários (core) | Tem "Novo usuário" e Inativar/Excluir na linha, mas sem Editar e Duplicar; rótulo difere de "+ Novo"; vira janela grande com abas Dados cadastrais · Carteira |
| Regras fiscais | "Nova regra" em rota própria; sem ações de linha no padrão |
| Empresas e equipe do `/config` | "Nova empresa" e "Novo usuário" no rodapé, mas a linha abre pelo nome, sem coluna de ações; passam a Plataforma (ver `padrao-navegacao.md`) |
| Equipe e carteira | Sai: a tela é substituída por Acesso › Usuários e Parâmetros › Carteira |
| Estoque, Tabelas oficiais | Só consulta; ficam fora do padrão |

## Como o shell resolve (avaliação)
`lista-generica.tsx` + `TabelaVista` já cobrem a lista. O `TabelaVista` monta a coluna de ações pelo `AcoesDetalhe` (`menu`, `comPrincipal`) sobre o `MenuAcoes`, que já tem `principal`, perigo depois do traço e item desligado com motivo; `AcaoVista.rota` abre uma rota. O "+ Novo" sai de `tela.novo` na barra do rodapé.
- **Descritor**: o `listaDe` dos cadastros passa a declarar `acaoDaLinha` (Editar abre a janela por `?editar=:id`; Duplicar = `maisAcoes` com `?novo=1&de=:id`; Excluir = `destrutivo`, `DELETE` com diálogo que explica inativar). Hoje só o core usa `acaoDaLinha`.
- **Formulário**: o `formulario-generico` renderiza dentro da janela e lê `?de=:id` para pré-preencher, limpando os campos únicos.
- **Janela e abas**: componente de janela (modal com foco preso, Esc, rodapé fixo, tela cheia no celular) e as abas (`abas.md`) ficam no `packages/ui` (designer-ux), com os tokens da regra 8.
- **Roteamento**: `?editar=<id>`, `?novo=1`, entrada no histórico e devolução do foco ficam no shell (engenheiro-apps).
- **Plataforma**: as listas de Empresas e de Equipe Macuxi (antes `lista-empresas.tsx` e `lista-equipe.tsx`, `TabelaDensa` + `MenuAcoes` direto) ganham o `principal: Editar` e "+ Novo".
- **Texto**: `novo.rotulo` passa a "+ Novo" em todos os descritores.

## Para virar tarefa
- **engenheiro-apps**: lista genérica (coluna de ações, "+ Novo", janela, rotas, aviso, foco) e shell.
- **designer-ux**: componente de janela e tokens da regra 8: **feito** no `packages/ui` (#1118).
- **modulo-cadastros, modulo-core, modulo-fiscal, modulo-faturamento**: descritores e formulários dos seus cadastros para a janela e as abas.
- **testes** (foco, Esc, 390, rota direta, e2e), **corretor-redundancias** e **engenheiro-software** (contrato do descritor e revisão final).
- **design-de-marca**: valida o sublinhado laranja da aba ativa, o véu e o realce da linha salva, e registra a regra em `docs/marca/padrao-cadastro.md` num PR à parte.
- Versões: ver `padrao-navegacao.md` (ERP v0.3.38, depois do catálogo).
