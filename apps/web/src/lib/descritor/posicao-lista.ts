/**
 * Posição da lista de sugestões do seletor com busca (T-0150), em `position: fixed`: a lista nunca passa da janela (margem de 8 px de cada lado),
 * tem no mínimo 240 px de largura quando a janela comporta e abre para cima quando falta espaço embaixo do campo. Função pura, sem DOM.
 */

export const LISTA = { margem: 8, folga: 2, larguraMinima: 240, espacoMinimoEmbaixo: 160, alturaMaxima: 288 /* 18rem */ } as const;

export interface RetanguloDoCampo { top?: number; bottom: number; left: number; width: number }
export interface Janela { largura: number; altura: number }
/** Abre para baixo (`top`) ou para cima (`bottom`, distância até o rodapé da janela): sempre um dos dois. */
export interface PosicaoDaLista { top?: number; bottom?: number; left: number; width: number; maxHeight: number }

export function posicaoDaLista(campo: RetanguloDoCampo, janela: Janela): PosicaoDaLista {
  const { margem, folga } = LISTA;
  const larguraUtil = Math.max(janela.largura - 2 * margem, 0);
  const width = Math.min(Math.max(campo.width, LISTA.larguraMinima), larguraUtil);
  const left = Math.max(margem, Math.min(campo.left, janela.largura - margem - width));

  const embaixo = Math.max(janela.altura - campo.bottom - folga - margem, 0);
  const emCima = Math.max((campo.top ?? campo.bottom) - folga - margem, 0);
  if (embaixo < LISTA.espacoMinimoEmbaixo && emCima > embaixo) {
    return { bottom: janela.altura - (campo.top ?? campo.bottom) + folga, left, width, maxHeight: Math.min(LISTA.alturaMaxima, emCima) };
  }
  return { top: campo.bottom + folga, left, width, maxHeight: Math.min(LISTA.alturaMaxima, embaixo) };
}
