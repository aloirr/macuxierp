# Padrão de navegação do ERP (menu único: Empresa, Parâmetros e Acesso)

> **Status: aprovado pelo Alexandre em 30/11/2026 ~12h15 (Manaus), SIM-MENU.** Texto literal: "SIM-MENU aprovado / SIM-JANELA aprovado / N1 a / N2 sim / N3 sim / N4 sim / N5 a / N6 a / N7 a / N8 a — adorei. parabéns. Coloque como padrão de design do erp e já de o recado para o fdv fazer a mesma coisa."
>
> Pedido de origem (30/11/2026, ~11h05): "config do erp e do fdv deve ter os menus laterais com o menu 'Acesso' com o sub menu usuários embaixo, o menu Empresa com os submenus dados cadastrais, licenças e integração. na integração deve ser duas abas: 'API, Conector'. nelas terá um cabeçalho bem simples com os dados e a tabela embaixo com os status de cada endpoint… o config na verdade vai fazer parte do menu geral do erp e do fdv, quando o usuario logar, sem precisar ir até /config." Ajustes das 11h25 (hierarquia de usuários) e 11h40 (Parâmetros e carteira): ver `docs/design/simulacoes/menu-empresa-acesso/LEIA-ME.md`, seções 9 a 14.
>
> **Vale para o ERP e para o FDV** (padrão comum). Referência visual: as 18 telas de `docs/design/simulacoes/menu-empresa-acesso/` (`erp-1366-*`, `erp-1920-*`, `fdv-1366-*`, `fdv-390-*`). A regra da janela de cadastro está em [padrao-cadastro.md](padrao-cadastro.md). Autor: designer-ux · 30/11/2026.

## Regra de ouro
**Não há `/config` separado para o cliente.** O config faz parte do menu geral: o usuário loga e vê Empresa, Parâmetros e Acesso no mesmo menu lateral. `/config` só existe para o **time Macuxi**, como a **Plataforma**. As rotas antigas `/config/*` redirecionam para as novas.

## Menu padrão do ERP
Ordem dos grupos, de cima para baixo:

1. **Início**
2. **Cadastros** (itens do módulo `cadastros`: clientes, produtos, tabelas de preço, filiais, condições de pagamento, estoque, tabelas oficiais)
3. **Vendas** (pedidos)
4. **Faturamento** (notas fiscais, rejeições, títulos a receber e demais itens do módulo; o que for fiscal segue o módulo `fiscal`)
5. **Empresa**
   - Dados cadastrais
   - Licenças
   - Integração, com as abas **API** e **Conector**
6. **Parâmetros**
   - Geral
   - Vendas e pedido
   - Faturamento e NF-e
   - Fiscal
   - Integração
   - Cadastros
   - Carteira
7. **Acesso**
   - Usuários
   - Auditoria (só para o administrador, N4)
8. **Plataforma** (só para o time Macuxi, no fim do menu)
   - Empresas
   - Diagnósticos
   - Frases da carga
   - Usuários (ver `menu-padrao.md`: Plataforma de um nível só)

Itens de negócio (Cadastros, Vendas, Faturamento) aparecem conforme a **licença do módulo** e a permissão do perfil; Empresa, Parâmetros e Acesso aparecem conforme a permissão (parâmetros e acesso, do administrador; cada seção de Parâmetros também depende da licença do módulo dono, e a seção sem licença fica bloqueada com a faixa "Módulo ... não licenciado · Fale com a Macuxi").

## Como o menu se comporta
- **Acordeão**: só o grupo da tela atual fica aberto; os demais fecham. Seta › no grupo fechado e ⌄ no aberto; o botão do cabeçalho ocupa a linha inteira (alvo de 44 px no celular).
- **Visual igual ao shell** (`apps/web/src/app/globals.css`): títulos de grupo em caixa-alta, `solClaro`, `--mx-tamanho-rotulo-menu` e `--mx-peso-rotulo-pequeno`; item ativo em pílula `grafite-menu` com barra laranja de 4 px à esquerda e `aria-current="page"`; hover em `grafite-menu`; divisória única entre seções. Nenhuma cor nova; só os tokens do `packages/ui`.
- **Topo**: o topo normal segue o do shell. Para o **time Macuxi**, o topo vira **grafite** com o selo **"Plataforma"** e o **seletor de empresa** (só o nome e ▾, com a busca "Buscar empresa…"). O cliente comum nunca vê o seletor nem o selo.
- **Plataforma** (grupo no fim do menu, só para o time): **Empresas** (a lista de clientes, com a coluna Slug), **Diagnósticos**, **Frases da carga** e **Usuários** (a equipe, que antes era o Acesso do `/config`; sem nível "Equipe Macuxi").
- **Com uma empresa escolhida, o time Macuxi vê só Empresa e Acesso**, sem dado de negócio (`portal-config.md`): Licenças editável só para a Plataforma (caixas de módulo e Salvar na barra do rodapé); Acesso mostra só o estado do 1º administrador e "Redefinir senha".
- **Menu no celular (390 px)**: o menu abre numa gaveta sob o topo de 52 px; itens de 44 px.
- Botões embaixo e juntos (regra 12 do CLAUDE.md): cada tela traz as ações na barra do rodapé; fora dela só a busca e os links de linha.

## ERP e FDV usam o mesmo padrão
O FDV adota o mesmo menu: os itens de **negócio** do FDV vêm primeiro (Início, Vendas, Cadastros, Relatórios…; **ilustrativos**, o time do FDV confirma os reais), depois **Empresa**, **Parâmetros** e **Acesso**, com os mesmos nomes, ordem, acordeão e tokens. O que muda de um produto para o outro é só o conteúdo dos itens (ver Integração e Parâmetros abaixo). Resumo para o time do FDV: `docs/design/simulacoes/menu-empresa-acesso/RECADO-FDV.md`.

## Mapa antes → depois (ERP)
| Antes | Agora |
|---|---|
| Empresa › Empresa | Empresa › Dados cadastrais |
| (não existia) | Empresa › Licenças (novo) |
| Integrações › Macuxi FDV | Empresa › Integração › aba **Conector** |
| Sistema do cliente → ERP | Empresa › Integração › aba **API** |
| Usuários e perfis | Acesso › Usuários (o perfil é campo do usuário) |
| Auditoria (em Usuários e perfis) | Acesso › Auditoria (só administrador) |
| Equipe e carteira | Acesso › Usuários (perfil, superior e aba Carteira) **+** Parâmetros › Carteira |
| Fuso, série e número da NF-e, ambiente fiscal, registros por lote e cadastros enviados | Parâmetros (seções abaixo; cadastros enviados: coluna "Enviar" do Conector) |
| grupo **Integrações** e portal `/config` | **saem** (o `/config` fica só para o time, como Plataforma) |
| `/config` › empresas, equipe, diagnósticos, frases da carga | Plataforma › Empresas, Usuários, Diagnósticos, Frases da carga |

## Empresa › Integração: abas API e Conector (N1 a)
Duas abas com a mesma estrutura, nos dois produtos: **ficha simples** em cima e **tabela por cadastro** embaixo. Telas 4 e 5 da simulação.

- **Sentido das abas.** No **ERP**: **API** = o sistema do cliente falando com o ERP (`/v1/entrada`); **Conector** = ERP → Macuxi FDV. No **FDV**: **Conector** = Conector on-premise (baixar, credencial, bases); **API** = o ERP falando direto com o Hub. O sentido fica no subtítulo curto do bloco.
- **Ficha "Chave e status"**: **Código** · **Situação** (selo **Ativa** / **Parada** / **Revogada**) · **Último contato** · **Chave começa com…**. Rótulos em `rotuloDestaque`, caixa-alta, peso 600.
- **Barra do bloco** (no rodapé do bloco, regra 12): **Trocar chave** · **Copiar chave** · **Revogar chave**. O "Copiar chave" usa o `CampoSegredoCopiavel` (a chave inteira só aparece uma vez, ao gerar).
- **Tabela "Cadastros"** (um status por endpoint): **Cadastro** · **Endpoint** · **Situação** · **Último envio** · **Com erro** · **Ações ▾**, com **"Visualizar log"** sempre o primeiro item do menu da linha (SIM-LOG).
- **Coluna "Enviar" na aba Conector (N6 a)**: caixa liga/desliga por cadastro enviado (Filiais, Clientes, Produtos, Preços, Estoque, Vendedores, Carteira, Títulos, Condições de pagamento, Status de pedido, Status de nota; sem "Pedidos", porque o pedido do FDV sempre chega ao ERP). Substitui o painel "Cadastros enviados" de Parâmetros › Integração. As telas 14 da simulação ficam desatualizadas nesse ponto; a implementação segue o N6.

## Acesso › Usuários: um cadastro só
- **Usuário único** com nome, e-mail, **perfil**, **superior imediato**, **gerente** (herdado do superior, só leitura) e **"Acessa o sistema"** (usa 1 licença; quem não acessa não precisa de e-mail nem de licença). Sem ciclo; o superior precisa ter o perfil certo.
- **Carteira por usuário**: o cliente é atrelado ao vendedor (campo "vendedor" no cliente); a aba **Carteira** do usuário lista os clientes e transfere, acrescenta ou retira em lote. Histórico de troca de superior e de carteira, com data.
- **Perfis novos (N2)**: **Supervisor** e **Administrativo** (e **Promotor** no FDV), além dos de hoje (administrador, gerente, faturista, fiscal, vendedor, leitura). Dependem de RN nova em `docs/produto/03` e de ADR.
- **Vendedores migrados (N3)**: os vendedores de "Equipe e carteira" viram **usuários sem acesso**, com código e carteira; pedido, nota e meta gravam vendedor, supervisor e gerente **do momento**. A tela "Equipe e carteira" deixa de existir.
- **Lista**: Nome · Perfil · Superior · Gerente · Acessa o sistema · Situação; Editar e Ações ▾ por linha; "+ Novo" no rodapé; Editar e + Novo abrem a janela grande (Dados cadastrais · Carteira), conforme [padrao-cadastro.md](padrao-cadastro.md).
- **Auditoria (N4)**: item **Acesso › Auditoria**, visível só para o administrador.

## Parâmetros (N7 a, N8 a)
Seções do ERP: **Geral** · **Vendas e pedido** · **Faturamento e NF-e** · **Fiscal** · **Integração** · **Cadastros** · **Carteira**. Cada seção é uma página (não é janela) com painéis lado a lado na grade de 12 colunas, grava só os parâmetros do módulo dono e traz **Descartar · Salvar** na barra do rodapé. Edita o administrador; a produção fiscal continua só com "aprovo produção fiscal <empresa>" do Alexandre.
- **Geral** recebe o **fuso**, que sai de Empresa › Dados cadastrais (nos dois produtos) e passa a ser um só.
- **Integração**: painéis "Envio ao FDV" (Registros por lote, máx. 5.000) e "Pedidos do FDV" (Frequência de busca); o painel "Cadastros enviados" sai (N6: coluna "Enviar" do Conector).
- **Carteira (N7 a)** fica em Parâmetros, embora seja ferramenta de edição de cadastro: busca de vendedor, tabela de clientes com seleção, Transferir selecionados (janela média) · Acrescentar cliente · Retirar selecionados e Histórico.
- **Parâmetros "a confirmar" (N8 a)** entram **com valor padrão**: condição de pagamento padrão do cliente novo, numeração do pedido (prefixo e número inicial), limite de crédito padrão do cliente novo, natureza da operação padrão, CST padrão do Simples, frequência de busca de pedidos (60 s), alerta de vencimento do A1 (30 dias) e obrigatoriedade de campos (RN-CAD-14). O valor padrão é o comportamento de hoje (o que está fixo no código), então ligar o parâmetro não muda nada até o administrador editar. O selo "a confirmar" das telas é só da simulação e não vai ao produto.
- Levantamento completo (de onde cada parâmetro sai e para onde vai, o que fica e as duplicidades): `LEIA-ME.md`, seção 11.
- No **FDV**: Geral · Clientes (Farol) · Metas e RV · Pesquisa (bloqueada sem licença) · Alertas do gestor · Integração · Carteira (ilustrativos; o time do FDV confirma).

## Quem implementa (donos e impacto)
| Dono | O que muda |
|---|---|
| **engenheiro-apps** | Menu único e acordeão, topo da Plataforma e seletor de empresa, fim do `/config` (redirecionamentos), abas, rodapé fixo, rotas `?editar`/`?novo`, lista genérica na janela |
| **designer-ux** | Componente de janela, abas, ficha de chave e tokens da regra 8 do `padrao-cadastro.md` no `packages/ui`; revisão no print de 1366 e 1920 px |
| **modulo-core** | Dados cadastrais, Licenças, Acesso › Usuários (perfil, superior, "Acessa o sistema"), Auditoria, Parâmetros › Geral, perfis novos |
| **modulo-integracao-fdv** | Aba Conector (tabela por cadastro, coluna "Enviar", Visualizar log), registros por lote e frequência editáveis pelo administrador |
| **modulo-cadastros** | Aba API e status por cadastro; Carteira (`cliente.vendedor`, Transferir, histórico), Parâmetros › Vendas e pedido, Cadastros e Carteira; saída de Equipe e carteira |
| **modulo-faturamento, modulo-fiscal, modulo-pedido** | Parâmetros › Faturamento e NF-e, Fiscal e a leitura dos padrões do pedido; snapshot de vendedor, supervisor e gerente |
| **engenheiro-software** | ADR do menu único e das rotas `/config` → menu, ADR de parâmetros `/parametros/<seção>` e da hierarquia, permissões plataforma × empresa, revisão final |
| **banco-dados** | `superior_id` e histórico, `vendedor_id` no cliente, histórico de carteira, tabelas de parâmetros, migração dos vendedores existentes |
| **testes, corretor-redundancias, design-de-marca** | e2e (permissões, tenant, licença, menu, foco/Esc/390), revisão e validação da marca |

O shell (menu) é só do `engenheiro-apps`; os módulos cuidam dos seus itens e telas. Este documento define o padrão; ninguém aqui altera regra nem tela de módulo.

## Versões (N5 a)
**ERP v0.3.38** e **FDV v1.0.46**, **depois do catálogo** (T-0146/T-0147). Estimativas por dono (tempo do dono + 15%): `LEIA-ME.md`, seções 7, 9.5, 13 e 15.6; a soma do FDV está em `RECADO-FDV.md`.
