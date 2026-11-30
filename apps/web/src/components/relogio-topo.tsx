'use client';
import { useEffect, useState } from 'react';
import { agendarVirada, dataCurta, dataLonga, fusoValido, horaDoTopo } from '../lib/data-topo';

/**
 * T-0149: data e hora do topo do BKO ("Segunda, 30 de novembro de 2026 - 14:47"), no fuso do tenant.
 * O 1º render usa `inicio` (o instante do servidor), igual no servidor e na hidratação; depois da hidratação passa ao relógio do navegador
 * e vira no minuto cheio. O CSS alterna a data longa e a curta em 600 px.
 */
export function RelogioTopo({ inicio, fuso }: { inicio: string; fuso: string }) {
  const zona = fusoValido(fuso);
  const [agora, setAgora] = useState(() => new Date(inicio));
  useEffect(() => {
    setAgora(new Date());
    return agendarVirada(setAgora);
  }, []);
  const hora = horaDoTopo(agora, zona);
  return (
    // O ICU do navegador pode abreviar diferente do Node (ex.: "set." × "set"): o aviso de hidratação não se aplica ao texto da data.
    <time className="relogio-topo" dateTime={agora.toISOString()} suppressHydrationWarning>
      <span className="data-longa" suppressHydrationWarning>{`${dataLonga(agora, zona)} - ${hora}`}</span>
      <span className="data-curta" suppressHydrationWarning>{`${dataCurta(agora, zona)} - ${hora}`}</span>
    </time>
  );
}
