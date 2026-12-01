# T-0165 — Plataforma › Usuários (simulação, etapa 1)

Só HTML estático e PNG; nada de produção. Tokens de `packages/ui`. Dados fictícios. Vale para ERP e FDV (o FDV copia o desenho).

Arquivos (cada tela em `-1366` e `-390`, com `.html` e `.png`):
- `1-lista-administrador` — lista (visão Administrador), um Master só leitura, "Ações ▾" aberto numa linha.
- `2-editar-email-alterado` — janela Editar, e-mail trocado, "Sua senha" pedida; rodapé Salvar, Cancelar, Enviar senha temporária.
- `3-novo-perfil-aberto` — janela "+ Novo", seletor Perfil só com Administrador e Analista.
- `4a-confirmar-envio` — confirmação do envio da senha temporária (e-mail mascarado).
- `4b-senha-enviada` — lista com o aviso "Senha temporária enviada".
- `5-lista-analista` — visão do Analista: sem "+ Novo" e sem coluna Ações.
- `gerar.mjs` — gera tudo (`node gerar.mjs` nesta pasta).
