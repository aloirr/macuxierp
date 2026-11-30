/**
 * T-0149: a assinatura do topo do BKO, num lugar só para o design-de-marca trocar com uma linha.
 * Desktop e celular usam a variante A (negativa, azul-noite) a 28 px, como manda o manual (docs/marca/assinatura-erp.md §4 e §5: A de 20 a 32 px,
 * área de proteção de 62% da altura da A = 17,4 px); a folga esquerda de 18 px mora no CSS (`.topo.topo-bko`). O CSS alterna as duas
 * (`.marca-desktop` e `.marca-celular`) só para o celular poder mudar sem mexer no desktop.
 * Alternativa que foge do manual e só o dono do produto pode aprovar: variante C a 64 px, cobrindo a faixa (`desktop: { variante: 'C', altura: ALTURA_TOPO }`).
 */
export const ALTURA_TOPO = 64;
export const MARCA_TOPO = {
  desktop: { variante: 'A', altura: 28 },
  celular: { variante: 'A', altura: 28 },
} as const;
