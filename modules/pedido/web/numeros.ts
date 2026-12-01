/**
 * Texto dos números da tela do pedido (T-0158): "%" e "R$" ficam no cabeçalho da coluna, então a célula leva só o número.
 * Vazio ou zero = "—". Financeiro leva sinal; Desconto e Acréscimo não. Dinheiro em centavos, percentual em pontos-base.
 */
import { formatarValorCentavos } from '@macuxierp/platform-sdk/formatar';

export const VAZIO = '—';

/** Dinheiro com símbolo e espaço sem quebra: "R$ 12,50". */
export const reais = (c: number): string => `R$\u00a0${formatarValorCentavos(c)}`;

/** Número com 2 casas (centavos ou pontos-base); zero ou ausente vira "—". `sinal` põe "+" nos positivos. */
export function textoNumero(v: number | null | undefined, sinal = false): string {
  if (v === null || v === undefined || v === 0) return VAZIO;
  return `${sinal && v > 0 ? '+' : ''}${formatarValorCentavos(v)}`;
}

/** Ordem alfabética (pt-BR, sem distinguir acento nem caixa) para os seletores da tela. */
export function ordenarPorRotulo<T extends { rotulo: string }>(opcoes: readonly T[]): T[] {
  return [...opcoes].sort((a, b) => a.rotulo.localeCompare(b.rotulo, 'pt-BR', { sensitivity: 'base' }));
}
