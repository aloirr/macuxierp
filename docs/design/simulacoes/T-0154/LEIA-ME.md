# T-0154 — prints finais de /termos e /privacidade

Origem: `origin/main` (2e075ea) + commit d918ff4 do engenheiro-apps (cherry-pick sem commit), `next build` + `next start`, sem o ícone do modo dev. Playwright, página inteira, escala 1.

| Arquivo | Mostra |
|---|---|
| `termos-1366.png` / `privacidade-1366.png` | computador: cabeçalho com marca, índice "Nesta página" à esquerda, texto à direita |
| `termos-390.png` / `privacidade-390.png` | celular: índice recolhido no topo, texto em coluna única, tabelas da política com quebra de linha |

## Conferência com a simulação T1 (`erp-termos-1366.png` e `-390.png`)

- 🟢 Marca Macuxi ERP (assinatura A positiva), Azul noite nos títulos, texto e destaque dos campos [PREENCHER] iguais à T1.
- 🟢 Índice à esquerda e texto à direita no computador; no celular, índice recolhível e coluna única.
- 🟢 Links do topo e do rodapé presentes nas duas páginas; versão (v0.3.38) no rodapé.
- 🟡 O índice não destaca a seção ativa (na T1 a primeira aparece com barra laranja). Pedir ao engenheiro-apps.
- 🟡 O 2º link do topo diz "Política de privacidade"; na T1 é "Privacidade". Texto mais longo, sem quebra em 1366; alinhar com a T1 ou aprovar o nome completo.
- 🟡 O rodapé fica colado na borda esquerda da janela, fora da largura do conteúdo (na T1 não aparece no recorte). Alinhar à grade do cabeçalho.
- 🟡 O índice em 1366 não acompanha a rolagem na página inteira (print estático); conferir que fica fixo ao rolar.
- 🟡 Campos [PREENCHER] continuam no texto: o jurídico/Alexandre precisa preencher antes de publicar.
- 🔴 Nenhum.
