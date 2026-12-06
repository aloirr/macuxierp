'use client';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

export interface PropsBotaoAtualizar {
  /** Ação customizada de atualização (ex.: server action que recarrega estado local sem perder filtros ou aba). Se omitida, usa `router.refresh()`. */
  aoAtualizar?: () => Promise<void> | void;
  /** Permite desabilitar o botão enquanto outra ação da tela está em andamento. */
  desabilitado?: boolean;
  /** Classe CSS do botão. Padrão: `mx-botao-secundario`. */
  className?: string;
  /** Rótulo em repouso. Padrão: `Atualizar`. */
  rotulo?: string;
  /** Rótulo enquanto atualiza. Padrão: `Atualizando…`. */
  rotuloAtualizando?: string;
}

/**
 * Botão padrão `Atualizar` para barras únicas fixas no rodapé (MENOS É MAIS + Botões sempre embaixo e juntos):
 * - Dispara releitura real na API (callback assíncrono ou `router.refresh()` sem cache no servidor), preservando filtros e aba ativa;
 * - Enquanto busca, fica `disabled` com rótulo `Atualizando…` e `aria-busy="true"`, evitando cliques duplos.
 */
export function BotaoAtualizar({
  aoAtualizar,
  desabilitado = false,
  className = 'mx-botao-secundario',
  rotulo = 'Atualizar',
  rotuloAtualizando = 'Atualizando…',
}: PropsBotaoAtualizar) {
  const router = useRouter();
  const [pendenteTransicao, iniciarTransicao] = useTransition();
  const [executando, setExecutando] = useState(false);

  const atualizando = pendenteTransicao || executando;
  const bloqueado = desabilitado || atualizando;

  const clicar = async () => {
    if (bloqueado) return;
    if (aoAtualizar) {
      setExecutando(true);
      try {
        await aoAtualizar();
      } finally {
        setExecutando(false);
      }
      return;
    }
    iniciarTransicao(() => {
      router.refresh();
    });
  };

  return (
    <button
      type="button"
      className={className}
      disabled={bloqueado}
      aria-busy={atualizando || undefined}
      data-botao-atualizar=""
      onClick={() => void clicar()}
    >
      {atualizando ? rotuloAtualizando : rotulo}
    </button>
  );
}

export interface PropsBarraRodapeAtualizar extends Omit<PropsBotaoAtualizar, 'className'> {
  /** Classe da barra fixa no rodapé. Padrão: `rodape-pagina`. */
  classeBarra?: string;
  /** Classe do botão Atualizar. Padrão: `mx-botao-secundario`. */
  classeBotao?: string;
  /** Nome acessível da região do rodapé. Padrão: `Ações da página`. */
  ariaLabel?: string;
}

/** Barra única fixa no rodapé para telas somente leitura / monitoramento que exibem apenas o botão padrão `Atualizar`. */
export function BarraRodapeAtualizar({
  classeBarra = 'rodape-pagina',
  classeBotao = 'mx-botao-secundario',
  ariaLabel = 'Ações da página',
  ...props
}: PropsBarraRodapeAtualizar) {
  return (
    <div className={classeBarra} role="region" aria-label={ariaLabel}>
      <BotaoAtualizar className={classeBotao} {...props} />
    </div>
  );
}
