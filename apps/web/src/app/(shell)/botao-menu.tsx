'use client';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

/** Só no celular (CSS, ≤ 800 px): recolhe o menu lateral num botão só com o ícone ☰ (BM1, T-0159) (MC-0209). Abre e fecha o menu pelo atributo da casca; Esc fecha e devolve o foco ao botão. */
export function BotaoMenu() {
  const [aberto, setAberto] = useState(false);
  const botao = useRef<HTMLButtonElement>(null);
  const caminho = usePathname();
  useEffect(() => { setAberto(false); }, [caminho]); // navegar fecha o menu
  useEffect(() => {
    const casca = botao.current?.closest<HTMLElement>('.casca');
    if (!casca) return;
    if (aberto) casca.setAttribute('data-menu-aberto', ''); else casca.removeAttribute('data-menu-aberto');
    if (!aberto) return;
    const aoTeclar = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setAberto(false);
      botao.current?.focus();
    };
    // O véu da gaveta (390 px) é o `::after` da casca: o clique nele tem a própria casca como alvo.
    const aoClicarNoVeu = (e: MouseEvent) => { if (e.target === casca) setAberto(false); };
    const aoFecharExterno = () => setAberto(false);
    document.addEventListener('keydown', aoTeclar);
    casca.addEventListener('click', aoClicarNoVeu);
    window.addEventListener('macuxi:fechar-menu', aoFecharExterno);
    return () => {
      document.removeEventListener('keydown', aoTeclar);
      casca.removeEventListener('click', aoClicarNoVeu);
      window.removeEventListener('macuxi:fechar-menu', aoFecharExterno);
    };
  }, [aberto]);
  return (
    <button ref={botao} type="button" className="botao-menu" aria-expanded={aberto} aria-controls="menu-principal" aria-label={aberto ? 'Fechar menu' : 'Abrir menu'} onClick={() => setAberto((v) => !v)}>
      <span aria-hidden="true">☰</span>
    </button>
  );
}
