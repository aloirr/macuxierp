'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { AvaliacaoSessao, MarcosSessao, MotivoExpiracaoSessao } from '@macuxierp/platform-sdk';
import { criarControleSessao, EVENTOS_ATIVIDADE, type ControleSessao, type ResultadoConferencia } from './controle';

export interface OpcoesSessaoOciosa {
  /** Marcos na hora do navegador; `null` enquanto a situação não chegou (sem aviso, sem temporizador). */
  marcos: MarcosSessao | null;
  maximoMs: number;
  /** O fim chegou: sair da sessão. */
  aoExpirar: (motivo: MotivoExpiracaoSessao) => void;
  /** Atividade local, no máximo a cada `TOQUE_ATIVIDADE_MS`: o POST de "Continuar" que mantém o servidor junto. */
  aoTocar?: () => void;
  /** Consulta a situação no servidor antes de avisar e de expirar; só ele diz que acabou. */
  conferir?: () => Promise<ResultadoConferencia>;
}

/**
 * Hook único da sessão ociosa (T-0141; o FDV usa o mesmo contrato na T-0211). Atividade é tecla, clique, rolagem ou foco;
 * o aviso sai 2 min antes do fim; ao vencer, `aoExpirar`. Devolve o aviso (ou `null`) e `renovar` para o "Continuar".
 */
export function useSessaoOciosa({ marcos, maximoMs, aoExpirar, aoTocar, conferir }: OpcoesSessaoOciosa) {
  const [aviso, setAviso] = useState<AvaliacaoSessao | null>(null);
  const controle = useRef<ControleSessao | null>(null);
  const sair = useRef(aoExpirar);
  sair.current = aoExpirar;
  const tocar = useRef(aoTocar);
  tocar.current = aoTocar;
  const conf = useRef(conferir);
  conf.current = conferir;

  useEffect(() => {
    if (!marcos) return undefined;
    const c = criarControleSessao({
      marcos,
      maximoMs,
      aoAvisar: setAviso,
      aoFecharAviso: () => setAviso(null),
      aoTocar: () => tocar.current?.(),
      conferir: () => conf.current?.() ?? Promise.resolve({ tipo: 'falha' as const }),
      aoExpirar: (m) => { setAviso(null); sair.current(m); },
    });
    controle.current = c;
    const atividade = () => c.atividade();
    for (const e of EVENTOS_ATIVIDADE) window.addEventListener(e, atividade, { capture: true, passive: true });
    document.addEventListener('visibilitychange', atividade);
    return () => {
      for (const e of EVENTOS_ATIVIDADE) window.removeEventListener(e, atividade, { capture: true });
      document.removeEventListener('visibilitychange', atividade);
      c.parar();
      controle.current = null;
    };
  }, [marcos, maximoMs]);

  const renovar = useCallback((novos: MarcosSessao) => {
    setAviso(null);
    controle.current?.renovar(novos);
  }, []);

  return { aviso, renovar };
}
