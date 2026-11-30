# Simulação aprovada — sino, rodapé legal, página Apps e cabeçalho do FDV (30/11/2026)

Aprovações do Alexandre (30/11/2026, literal):
- ~15h55: "CAB-F1 sim / SIM-SINO aprovado / SIM-RODAPE aprovado / SIM-DOWNLOAD aprovado"
- "ABRE AS SESSOES EM PARALELO E COMECE AGORA"

Revisada por corretor-redundancias, designer-ux e design-de-marca (aprovados com ajustes, já aplicados nesta versão).

Arquivos: `sim.html` (abra com `?v=fdv-sino`, `erp-sino`, `fdv-sino-cel`, `download`, `fdv-cab`) e os PNGs em 1366 e 390 px.

Decisões dos pareceres que valem na implementação:
- Sino igual ao do app (componentes.md §5.4): 48×48, raio 12, ícone `bell` 22, ponto de 12 px Sol claro com aro, sem número; `aria-label` "Notificações, N não lidas"; painel `role="dialog"`, foco entra e volta ao sino, Esc e clique fora fecham; no celular, folha de baixo para cima (máx. 80 vh).
- O sino mostra só: lançamentos de apps, versões novas (ERP e FDV) e avisos do sistema. Pendência operacional (integração) fica em "Precisa de você".
- Painel sem abas; rodapé do painel com "Ver todas" e "Marcar todas como lidas" juntos. Não lida = ponto + título em negrito.
- Ícones de linha do kit (`packages/ui`), nunca emoji. Cores só da paleta (tokens).
- Rodapé legal: "Termos de uso · Política de privacidade · © <ano> Macuxi · Macuxi <ERP|FDV> v<versão>"; no celular em 2 linhas, links com alvo de 44 px.
- Página "Apps Macuxi" (FDV, autenticada): destaque sólido Azul noite (selo Sol claro com texto grafite), título + 1 frase; ícones oficiais `docs/marca/ativos/2026-11-12-v1/icone-campo-1024.png` e `icone-gestao-1024.png`; um botão "Gerar link de download" por app (abre janela com link e QR; RN-CORE-67: link temporário de 15 min, só quem administra, módulo licenciado; sem licença, botão desativado com o motivo; quem não administra vê "Peça o link a quem administra a empresa"); "O que mudou na <versão>" e "Versões anteriores" (cada linha abre o que mudou daquela versão). Substitui o "Gerar link do app" atual.
- Atalho na tela inicial do FDV: uma linha depois de "Precisa de você", com os dois ícones, "Apps Macuxi · versão X disponível" e o botão "Ver e baixar".
- Cabeçalho do FDV = o do ERP (T-0149): faixa Azul noite, logo na borda, data por extenso + hora 24 h (fuso do tenant), trilha clicável do menu, sino, perfil com nome, empresa e função (sem e-mail); celular: data curta e só o avatar. O logo e o nome da empresa saem do menu lateral.
