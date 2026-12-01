import type { ReactNode } from 'react';

const PEDACOS = /(\*\*[^*]+\*\*|\*[^*]+\*|\[PREENCHER[^\]]*\]|\[[^\]]+\]\([^)\s]*\))/g;
const LINK = /^\[([^\]]+)\]\(([^)\s]*)\)$/;

/** Só caminho interno: começa com `/`, nunca `//` nem `/\` (o navegador trataria como outro site). */
export const ehLinkInterno = (destino: string): boolean => /^\/(?![/\\])/.test(destino);

/** **negrito**, *itálico*, [PREENCHER...] (dado que ainda falta) e [texto](/caminho) interno; qualquer outro link sai como texto. */
export function TextoInline({ texto }: { texto: string }): ReactNode {
  return texto.split(PEDACOS).map((p, i) => {
    if (!p) return null;
    if (p.startsWith('**')) return <strong key={i}><TextoInline texto={p.slice(2, -2)} /></strong>;
    if (p.startsWith('*')) return <em key={i}>{p.slice(1, -1)}</em>;
    if (p.startsWith('[PREENCHER')) return <mark key={i} className="legal-preencher">{p}</mark>;
    const l = LINK.exec(p);
    if (l) return ehLinkInterno(l[2]!) ? <a key={i} href={l[2]}>{l[1]}</a> : l[1];
    return p;
  });
}
