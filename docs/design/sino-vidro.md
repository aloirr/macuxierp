# Sino em vidro fosco (T-0163)

**Status: aprovado ("S5 aprovado", dono do produto, 30/11/2026 21h46) e implementado em `packages/ui`** (tokens `vidro` em `tokens.ts`/`tokens.css`; estilos em `cssSinoERodape` de `estilos.ts`; `botoes.css` regenerado; ícone do item com 16 px em `Sino.tsx`). O shell só precisa de `@macuxierp/ui/tokens.css` e `botoes.css`, que já importa; sem prop nova.

Pedido do dono do produto (30/11/2026): "Coloque um popup de notificacao mais clean e meio transparente." Vale para o ERP (v0.3.40) e o FDV (v1.0.46): mesmo componente e tokens. Simulação: `docs/design/simulacoes/T-0163-sino-vidro/` (`gerar.mjs`, `proposta.css`, PNG em 1366 e 390).

## Tokens novos
| Token | Valor | Uso |
|---|---|---|
| `--mx-vidro-fundo` | `rgba(255,255,255,0.84)` | fundo do balão com `backdrop-filter` |
| `--mx-vidro-fundo-opaco` | `#FFFFFF` | fallback (`@supports not`) |
| `--mx-vidro-blur` | `14px` | desfoque (com `-webkit-`) |
| `--mx-vidro-borda` | `rgba(255,255,255,0.6)` | borda fina e suave |
| `--mx-vidro-linha` | `rgba(22,32,42,0.08)` | divisórias leves e anel externo |
| `--mx-vidro-sombra` | `0 8px 24px rgba(22,32,42,0.14)` | sombra leve |
| `--mx-vidro-hover` | `rgba(30,51,80,0.06)` | item sob o ponteiro |

Cantos, fontes e espaços continuam nos tokens atuais. Cor nova: só rgba de cores da marca (validação do `design-de-marca`).

## Mudanças no componente (CSS, sem mudar a estrutura)
- Sem a linha azul grossa sob o título (divisória leve); sem sublinhado nos itens; ícone de 16 px em azul-noite; ponto de não lida de 6 px; hora em `texto-secundario`.
- Rodapé: "Ver todas" e "Marcar todas como lidas" como links discretos, juntos na mesma barra; 44 px de alvo até 640 px.
- Celular: balão fixo abaixo do sino, 92vw e 70dvh (T-0156).

## Contraste (vidro a 84% sobre o pior caso, sem contar o desfoque)
| Texto | Sobre azul-noite (vidro 219,222,227) | Sobre grafite (218,219,221) | Sobre linha de tabela |
|---|---|---|---|
| Título (grafite) | 12,22:1 | 11,90:1 | 16,34:1 |
| Texto e hora (#4A5562) | 5,63:1 | 5,48:1 | 7,53:1 |
| Links e ícone (azul-noite) | 9,47:1 | 9,22:1 | 12,66:1 |

Todos acima de 4,5:1 (AA). Sem suporte a `backdrop-filter`, o fundo fica branco opaco (contraste maior).
