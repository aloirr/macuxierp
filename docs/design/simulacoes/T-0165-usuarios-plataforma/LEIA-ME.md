# T-0165 — Plataforma › Usuários (simulação, etapa 1)

Só HTML estático e PNG; nada de produção. Tokens de `packages/ui`. Dados fictícios. Vale para ERP e FDV (o FDV copia o desenho).

Arquivos (cada tela em `-1366` e `-390`, com `.html` e `.png`):
- `1-lista-administrador` — lista (visão Master, com Perfis no menu Plataforma), um Master só leitura, "Ações ▾" aberto numa linha.
- `2-editar-email-alterado` — janela Editar, e-mail trocado, "Sua senha" pedida; rodapé Salvar, Cancelar, Enviar senha temporária.
- `3-novo-perfil-aberto` — janela "+ Novo", seletor Perfil só com Administrador e Analista.
- `4a-confirmar-envio` — confirmação do envio da senha temporária (e-mail mascarado).
- `4b-senha-enviada` — lista com o aviso "Senha temporária enviada".
- `5-lista-analista` — visão do Analista: sem "+ Novo" e sem coluna Ações.
- `6-perfis-lista-master` — Plataforma › Perfis (só Master): Nome, descrição, nº de usuários, "Editar"; Master "Somente leitura"; sem "+ Novo".
- `7-perfis-editar-analista` — janela "Editar perfil" sobre a lista, matriz por assunto (Ver, Criar, Editar, Inativar; "—" onde não se aplica; Perfis travado "Só o Master"); rodapé Salvar e Cancelar. No 390 a janela ocupa a tela.
- `gerar.mjs` — gera tudo (`node gerar.mjs` nesta pasta).

Decisão de 01/12/2026 (PF1: o Master edita as permissões dos perfis). Menu Plataforma em ordem alfabética: Auditoria, Empresas, Integração, Notificações, Perfis (só Master), Usuários. Telas 2 a 4b ficam na visão do Administrador (sem Perfis); a 5, na do Analista.
Padrão da matriz — Administrador: tudo, menos Perfis. Analista: Ver em tudo; Criar, Editar e Inativar só em Usuários dos clientes; sem Perfis.

Menu (EQ1 macuxifdv, v0.3.40; ADR 0012 §2-B): a equipe Macuxi vê só "Início" e "Plataforma" no menu lateral. Sem textos explicativos nas telas 2, 3 e 7; "Sua senha" só aparece quando o e-mail muda.
