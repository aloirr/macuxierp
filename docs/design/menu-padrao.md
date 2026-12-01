# Menu padrão ERP e FDV (T-0159, v0.3.40)

Pedido do dono do produto (30/11/2026): "Padronize os menus do FDV e ERP para aproveitar posicoes de menus e sub menus, layouts e nome dos menus [...] pode deixar tudo como: Plataforma"; e "quando eu entrar em algum sub menu nao pode sair os menus lateriais".
## Decisões do dono do produto (30/11/2026)
- **S4 aprovado**: logo e linha da empresa no topo do menu lateral; a barra azul do topo leva só o selo, a data e o usuário; o item da Plataforma é **"Integração"**.
- **"Clicar no icone macuxi sempre volta pra tela inicial"**: o logo é um link para o Início (`/`), com `aria-label="Ir para o Início"` e foco visível, em todas as telas.
- **"quando eu entrar em algum sub menu nao pode sair os menus lateriais"**: o menu lateral fica em toda rota (regra 7).

Simulação aprovada: `docs/design/simulacoes/T-0159-menu-unico/` (`lado-a-lado-1366.png`, `lado-a-lado-390.png`; gerador `gerar.mjs`).

## Regras comuns
1. **Início** fixo no topo; os grupos vêm em ordem alfabética pt-BR (`Intl.Collator('pt-BR')`), e dentro do grupo os itens também.
2. Grupos comuns, com o **mesmo nome** nos dois produtos: Acesso, Cadastros, Empresa, Parâmetros, Plataforma.
3. **Plataforma** é o único nome do grupo do superadmin (no FDV, "Sistema" vira Plataforma). Um nível só, sem nível intermediário: Auditoria, Empresas, Integração, Notificações e Usuários, em ordem alfabética pt-BR (ERP e FDV). Correção do Alexandre (01/12/2026 ~07h05 Manaus): "eu ja nao tinha dito que era pra tirar Equipe Macuxi e deixar apenas Usuarios? tanto no fdv quanto no erp".
4. Mesmo item no mesmo lugar: Auditoria em Acesso (do cliente) e em Plataforma (da equipe); a integração do cliente em Empresa > Integração; a integração vista pelo superadmin em Plataforma > Integração. Códigos fiscais em Parâmetros.
5. Mesmo layout: logo e, embaixo dele, a linha com o nome da empresa; mesma tipografia, mesma pílula de item ativo (barra laranja), mesma seta de grupo.6. Grupos próprios, em ordem alfabética: **ERP** Faturamento, Vendas; **FDV** Análise, Comunicação, Operação, Pesquisa, Produtos, Trade, Treinamento.
7. **Menu único para toda rota**: nenhum submenu, tela de Plataforma ou portal troca o menu lateral; entrar num item só marca o ativo e mantém o grupo aberto. Vale para o ERP e para o FDV.
8. Regra ENXUTO E CONFORTÁVEL (`docs/marca/README.md`, `.claude/agents/designer-ux.md`): sem item duplicado, sem nível a mais, alvo de 32 px no desktop e 44 px no celular. Hover (token `--mx-cor-menu-hover` / `menuLateral.hover`, mais `--mx-menu-hover-decoracao: underline`): fundo 45% de `grafite-menu` e sublinhado; o ativo mantém a pílula, sem sublinhado.

## Árvore do ERP (apps/web: `grupos-menu.ts`, `plataforma-menu.ts`, manifests)
- Início
- Acesso: Auditoria, Usuários
- Cadastros: Clientes, Condições de pagamento, Estoque, Filiais, Produtos, Tabelas de preço (Tabelas oficiais sai daqui: vai para Parâmetros > Códigos fiscais)
- Empresa: Dados cadastrais, Integração, Licenças
- Faturamento: Notas fiscais, Pedidos a faturar, Regras fiscais, Rejeições, Títulos a receber
- Parâmetros: Cadastros, Carteira, Códigos fiscais, Faturamento e NF-e, Fiscal, Geral, Integração, Vendas e pedido
- Plataforma (só equipe Macuxi): Auditoria; Empresas; Integração; Notificações; Usuários
- Vendas: Pedidos

## Árvore do FDV
- Início
- Acesso: Auditoria, Usuários
- Análise, Cadastros, Comunicação, Empresa (com Integração), Operação, Parâmetros, Pesquisa, Produtos, Trade, Treinamento: **itens a confirmar pela sessão de paridade do FDV** (esta sessão não tem acesso ao repositório do FDV).
- Plataforma: Auditoria; Empresas; Integração; Notificações; Usuários; e, se existirem no FDV, Log e Chave, na ordem alfabética (**a confirmar**).

## Premissas sobre o FDV
- A simulação usa a assinatura "Macuxi Força de Vendas" de `docs/marca/ativos/fdv-2026-11-12-v1/` na mesma composição do ERP.
- Os grupos próprios do FDV aparecem fechados, com os nomes do pedido; nenhum item foi inventado.

## Regras do celular e da trilha (Alexandre, 01/12/2026 ~05h35 Manaus: "BM1 só ☰")
9. **Botão do menu no celular (≤ 800 px)**: mostra só o ícone ☰, sem a palavra "Menu". Nome acessível por `aria-label`: "Abrir menu" com o menu fechado e "Fechar menu" com ele aberto; `aria-expanded` e `aria-controls="menu-principal"` continuam. Área de toque de 44 px (token de alvo do celular) e foco visível (anel padrão do `packages/ui`). Esc fecha e devolve o foco ao botão. Vale para o ERP e para o FDV.
10. **Trilha da Plataforma**: "Plataforma › Usuários" e "Plataforma › Auditoria", sem nível intermediário (a Plataforma tem um nível só, regra 3).
11. **Trilha clicável em todo o BKO e no FDV** (pedido de 01/12/2026 ~07h15 Manaus, texto literal: "Quando eu clico em editar aqui no erp vou para tela do usuario, mas nao tem botao de voltar. Lá em cima na linha historica, acho que deveria deixar selecionavel o nome "Usuarios" para eu clicar e poder voltar a tela de usuarios. faça esse mudança para o erp e fdv"):
    - todo nível anterior ao atual é link; só o último é texto simples, com `aria-current="page"`;
    - em página de edição ou detalhe a trilha termina na página atual, por exemplo "Plataforma › Usuários › Editar usuário": o nível da lista é link e volta à lista com os filtros que estavam (a query da lista é preservada no link, via URL);
    - o nível sem página própria (grupo do menu, como "Plataforma") continua texto;
    - a regra não substitui o SIM-JANELA (30/11): "Editar" e "+ Novo" de cadastros abrem janela sobre a lista, sem trocar de página; a trilha com link vale para as páginas de detalhe que continuam existindo (pedido, nota etc.);
    - o link usa o estilo de link do `packages/ui`, com foco visível e alvo de 44 px no celular; o separador "›" é decorativo (`aria-hidden`);
    - ajuste do código: `engenheiro-apps` (casca da trilha) e módulos (página de detalhe passa o link da lista com a query).

Conferência do código atual (`apps/web/src/app/(shell)/botao-menu.tsx`): hoje o botão mostra "☰ Menu" com o texto visível, `aria-label` fixo ausente e só `aria-expanded` alternando; o rótulo não alterna. Pedido de ajuste ao `engenheiro-apps` (ver recado desta tarefa): trocar o texto por `aria-label={aberto ? 'Fechar menu' : 'Abrir menu'}`, manter o ☰ com `aria-hidden`, alvo de 44 px e foco visível; o CSS do `.botao-menu` é da casca.
