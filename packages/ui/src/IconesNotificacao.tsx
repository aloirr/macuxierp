import type { ReactNode } from 'react';

/** Ícones de linha (Tabler, MIT) do sino e do painel: sempre `aria-hidden`, nunca emoji. */
function Linha({ tamanho, children }: { tamanho: number; children: ReactNode }) {
  return (
    <svg aria-hidden="true" focusable="false" width={tamanho} height={tamanho} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      {children}
    </svg>
  );
}

/** `bell` de 22 px do sino (componentes.md §5.4). */
export function IconeSino({ tamanho = 22 }: { tamanho?: number }) {
  return (
    <Linha tamanho={tamanho}>
      <path d="M10 5a2 2 0 1 1 4 0a7 7 0 0 1 4 6v3a4 4 0 0 0 2 3h-16a4 4 0 0 0 2 -3v-3a7 7 0 0 1 4 -6" />
      <path d="M9 17v1a3 3 0 0 0 6 0v-1" />
    </Linha>
  );
}

export type TipoNotificacao = 'lancamento' | 'versao' | 'aviso';

/** Um ícone de linha por tipo: lançamento (pacote), versão (etiqueta), aviso (informação). */
export function IconeTipoNotificacao({ tipo, tamanho = 20 }: { tipo: TipoNotificacao; tamanho?: number }) {
  if (tipo === 'lancamento') {
    return (
      <Linha tamanho={tamanho}>
        <path d="M12 3l8 4.5v9l-8 4.5l-8 -4.5v-9l8 -4.5" />
        <path d="M12 12l8 -4.5" />
        <path d="M12 12v9" />
        <path d="M12 12l-8 -4.5" />
      </Linha>
    );
  }
  if (tipo === 'versao') {
    return (
      <Linha tamanho={tamanho}>
        <path d="M6.5 7.5a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" />
        <path d="M3 6v5.172a2 2 0 0 0 .586 1.414l7.71 7.71a2.41 2.41 0 0 0 3.408 0l5.592 -5.592a2.41 2.41 0 0 0 0 -3.408l-7.71 -7.71a2 2 0 0 0 -1.414 -.586h-5.172a3 3 0 0 0 -3 3z" />
      </Linha>
    );
  }
  return (
    <Linha tamanho={tamanho}>
      <path d="M3 12a9 9 0 1 0 18 0a9 9 0 0 0 -18 0" />
      <path d="M12 9h.01" />
      <path d="M11 12h1v4h1" />
    </Linha>
  );
}
