import type { ReactNode } from 'react';

const PEDACOS = /(\*\*[^*]+\*\*|\*[^*]+\*|\[PREENCHER[^\]]*\])/g;

/** **negrito**, *itálico* e [PREENCHER...] (dado que ainda falta: marca visual com os tokens de aviso). */
export function TextoInline({ texto }: { texto: string }): ReactNode {
  return texto.split(PEDACOS).map((p, i) => {
    if (!p) return null;
    if (p.startsWith('**')) return <strong key={i}><TextoInline texto={p.slice(2, -2)} /></strong>;
    if (p.startsWith('*')) return <em key={i}>{p.slice(1, -1)}</em>;
    if (p.startsWith('[PREENCHER')) return <mark key={i} className="legal-preencher">{p}</mark>;
    return p;
  });
}
