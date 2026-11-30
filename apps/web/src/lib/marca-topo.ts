/**
 * T-0149: a assinatura do topo do BKO, num lugar só para o design-de-marca trocar com uma linha.
 * Desktop: variante C (empilhada, azul-noite) na altura da faixa, encostada à esquerda (pedido do Alexandre, 30/11/2026: "cobrindo a área
 * azul, com o mínimo de espaço"). Celular (≤ 800 px): variante A. O CSS alterna as duas (`.marca-desktop` e `.marca-celular`).
 * Atenção ao manual (docs/marca/assinatura-erp.md §4 e §5): A de 20 a 32 px e área de proteção de 62% da altura da A; a C a 64 px faz o
 * "ERP" virar pontos. Validação pendente do design-de-marca; para voltar à A: `desktop: { variante: 'A', altura: 32 }`.
 */
export const ALTURA_TOPO = 64;
export const MARCA_TOPO = {
  desktop: { variante: 'C', altura: ALTURA_TOPO },
  celular: { variante: 'A', altura: 28 },
} as const;
