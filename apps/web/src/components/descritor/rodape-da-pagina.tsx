'use client';
/**
 * Barra de botões única da página (regra 12 do CLAUDE.md, T-0155): quando a página junta mais de um bloco com botões (a tabela de preço traz o
 * cabeçalho e a grade de itens), cada bloco entrega os botões dele ao mesmo rodapé, que fica no fim da página. Fora de um `RodapeUnico`, o bloco
 * desenha a própria barra, como sempre. Até a barra montar (e sem JS), os botões ficam no lugar do bloco.
 */
import { createContext, useContext, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

const Rodape = createContext<HTMLElement | null>(null);

export function RodapeUnico({ children }: { children: ReactNode }) {
  const [alvo, setAlvo] = useState<HTMLElement | null>(null);
  return (
    <Rodape.Provider value={alvo}>
      {children}
      <div ref={setAlvo} className="barra-acoes barra-rodape-lista" />
    </Rodape.Provider>
  );
}

/** Os botões do bloco: no rodapé único da página, quando há um; senão, numa barra própria. */
export function BotoesDoBloco({ children, classe = 'barra-acoes' }: { children: ReactNode; classe?: string }) {
  const alvo = useContext(Rodape);
  return alvo ? createPortal(children, alvo) : <div className={classe}>{children}</div>;
}
