'use client';

import { useId, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent as TecladoReact, ReactNode } from 'react';
import { cor, espaco } from './estilos.js';

/** Uma aba do formulário: `id` estável, rótulo inteiro (sem sigla, sem ícone sozinho) e o conteúdo do painel. */
export interface AbaItem {
  id: string;
  rotulo: string;
  conteudo: ReactNode;
}

export interface AbasProps {
  /** Nome do conjunto (ex.: "Produto"): vira o aria-label da lista de abas. */
  rotulo: string;
  abas: AbaItem[];
  /** Id da aba ativa. Com ele o componente é controlado; sem ele, guarda a escolha sozinho (padrão: a primeira aba). */
  ativa?: string;
  /** Chamado a cada troca (clique ou teclado), controlado ou não. */
  aoMudar?: (id: string) => void;
}

export type TeclaAba = 'ArrowLeft' | 'ArrowRight' | 'Home' | 'End';

/** Aba que a tecla escolhe (WAI-ARIA tabs): ←/→ andam e dão a volta; Home e End vão às pontas; outra tecla, `null`. */
export function abaAlvoDaTecla(tecla: string, ids: string[], atual: string): string | null {
  if (ids.length === 0) return null;
  const i = Math.max(0, ids.indexOf(atual));
  if (tecla === 'ArrowRight') return ids[(i + 1) % ids.length]!;
  if (tecla === 'ArrowLeft') return ids[(i - 1 + ids.length) % ids.length]!;
  if (tecla === 'Home') return ids[0]!;
  if (tecla === 'End') return ids[ids.length - 1]!;
  return null;
}

/** Id pedido se existir; senão a primeira aba (`undefined` sem abas). */
export function abaAtivaValida(abas: AbaItem[], id?: string): string | undefined {
  return abas.find((a) => a.id === id)?.id ?? abas[0]?.id;
}

const lista: CSSProperties = {
  display: 'flex',
  borderBottom: `1px solid ${cor('bordaTabela')}`,
  overflowX: 'auto',
};

/** Aba ativa: azul-noite, peso 600 e sublinhado azul-noite de 3 px (a diferença nunca é só cor). Inativa: textoSecundario, peso 400. */
const aba = (ativa: boolean): CSSProperties => ({
  fontFamily: 'var(--mx-fonte-texto)',
  fontWeight: `var(--mx-peso-${ativa ? 'aba-ativa' : 'normal'})`,
  color: cor(ativa ? 'azulNoite' : 'textoSecundario'),
  background: 'transparent',
  border: 0,
  borderBottom: `3px solid ${ativa ? cor('azulNoite') : 'transparent'}`,
  borderRadius: 0,
  minHeight: 'var(--mx-medida-altura-campo)',
  marginBottom: -1,
  whiteSpace: 'nowrap',
  cursor: 'pointer',
  boxSizing: 'border-box',
});

/**
 * Formulário em abas (T-0147, A3 a). Todos os painéis ficam montados; o inativo só ganha `hidden`,
 * então o que foi digitado não se perde e o submit leva os campos de todas as abas.
 * Os botões são `type="button"`. Importe `@macuxierp/ui/botoes.css` (foco visível e alvo de 44 px no celular).
 */
export function Abas({ rotulo, abas, ativa, aoMudar }: AbasProps) {
  const base = useId();
  const [interna, setInterna] = useState<string | undefined>(undefined);
  const botoes = useRef<Record<string, HTMLButtonElement | null>>({});
  const atual = abaAtivaValida(abas, ativa ?? interna);
  if (atual === undefined) return null;

  const escolher = (id: string) => {
    if (ativa === undefined) setInterna(id);
    aoMudar?.(id);
  };
  const aoTeclar = (e: TecladoReact<HTMLButtonElement>) => {
    const alvo = abaAlvoDaTecla(e.key, abas.map((a) => a.id), atual);
    if (alvo === null) return;
    e.preventDefault();
    escolher(alvo);
    botoes.current[alvo]?.focus();
  };

  return (
    <div>
      <div role="tablist" aria-label={rotulo} aria-orientation="horizontal" className="mx-abas" style={lista}>
        {abas.map((a) => {
          const ligada = a.id === atual;
          return (
            <button
              key={a.id}
              ref={(el) => {
                botoes.current[a.id] = el;
              }}
              type="button"
              role="tab"
              id={`${base}-aba-${a.id}`}
              aria-selected={ligada}
              aria-controls={`${base}-painel-${a.id}`}
              tabIndex={ligada ? 0 : -1}
              className="mx-aba"
              style={aba(ligada)}
              onClick={() => escolher(a.id)}
              onKeyDown={aoTeclar}
            >
              {a.rotulo}
            </button>
          );
        })}
      </div>
      {abas.map((a) => (
        <div key={a.id} role="tabpanel" id={`${base}-painel-${a.id}`} aria-labelledby={`${base}-aba-${a.id}`} hidden={a.id !== atual} style={{ paddingTop: espaco.lg }}>
          {a.conteudo}
        </div>
      ))}
    </div>
  );
}
