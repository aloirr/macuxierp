/**
 * Regras comerciais de filial e cálculo do gatilho de Frete CIF grátis (T-0225, RN-CAD-25).
 * Função 100% pura, aritmética exclusivamente inteira em centavos e pontos-base (0..10000).
 */
import type { GatilhoFreteCif } from '@macuxierp/platform-sdk';
import { violacao, type Violacao } from './violacao';

export const MODALIDADES_FRETE_VALIDAS = ['cif', 'fob', 'retira', 'terceiros'] as const;
export type ModalidadeFreteFilial = (typeof MODALIDADES_FRETE_VALIDAS)[number];

/**
 * RN-CAD-25: calcula o progresso do pedido frente ao valor mínimo de Frete CIF grátis da filial.
 * - `minimo_cif_cents === 0` indica que a filial não possui gatilho automático de CIF grátis
 *   (`atingido = false`, `faltam_cents = 0`, `percentual_bps = 0`).
 * - Quando `minimo_cif_cents > 0`:
 *   - `atingido = valor_pedido_cents >= minimo_cif_cents`
 *   - `faltam_cents = max(0, minimo_cif_cents - valor_pedido_cents)`
 *   - `percentual_bps = min(10000, round(valor_pedido_cents * 10000 / minimo_cif_cents))`
 */
export function calcularGatilhoFreteCif(entrada: {
  readonly minimo_cif_cents: number;
  readonly valor_pedido_cents: number;
}): GatilhoFreteCif {
  const minimo = entrada.minimo_cif_cents;
  const valor = entrada.valor_pedido_cents;
  if (!Number.isSafeInteger(minimo) || minimo < 0) {
    throw new RangeError('RN-CAD-25: minimo_cif_cents deve ser inteiro não negativo.');
  }
  if (!Number.isSafeInteger(valor) || valor < 0) {
    throw new RangeError('RN-CAD-25: valor_pedido_cents deve ser inteiro não negativo.');
  }
  if (minimo === 0) {
    return {
      minimo_cif_cents: 0,
      valor_pedido_cents: valor,
      atingido: false,
      faltam_cents: 0,
      percentual_bps: 0,
    };
  }
  const atingido = valor >= minimo;
  const faltam_cents = atingido ? 0 : minimo - valor;
  const percentual_bps = atingido
    ? 10_000
    : Math.min(10_000, Math.round((valor * 10_000) / minimo));
  return {
    minimo_cif_cents: minimo,
    valor_pedido_cents: valor,
    atingido,
    faltam_cents,
    percentual_bps,
  };
}

/** RN-CAD-25: valida regras comerciais opcionais da filial (mínimos em centavos inteiros e modalidade). */
export function validarRegrasComerciaisFilial(entrada: {
  readonly minimo_cif_cents?: number | null;
  readonly minimo_faturamento_cents?: number | null;
  readonly modalidade_frete_padrao?: string | null;
}): Violacao[] {
  const v: Violacao[] = [];
  if (entrada.minimo_cif_cents !== undefined && entrada.minimo_cif_cents !== null) {
    if (!Number.isSafeInteger(entrada.minimo_cif_cents) || entrada.minimo_cif_cents < 0) {
      v.push(violacao('RN-CAD-25', 'minimo_cif_cents', 'O mínimo para Frete CIF grátis deve ser inteiro não negativo em centavos.'));
    }
  }
  if (entrada.minimo_faturamento_cents !== undefined && entrada.minimo_faturamento_cents !== null) {
    if (!Number.isSafeInteger(entrada.minimo_faturamento_cents) || entrada.minimo_faturamento_cents < 0) {
      v.push(violacao('RN-CAD-25', 'minimo_faturamento_cents', 'O mínimo de faturamento deve ser inteiro não negativo em centavos.'));
    }
  }
  if (entrada.modalidade_frete_padrao !== undefined && entrada.modalidade_frete_padrao !== null) {
    if (!(MODALIDADES_FRETE_VALIDAS as readonly string[]).includes(entrada.modalidade_frete_padrao)) {
      v.push(violacao('RN-CAD-25', 'modalidade_frete_padrao', 'Modalidade de frete inválida (aceito: cif, fob, retira, terceiros).'));
    }
  }
  return v;
}
