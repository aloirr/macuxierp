/**
 * T-0161 (ADR 0013, barreira RD-2800): o "Ver erros" de um lote da entrada. O registro sai só como código mascarado: valor com
 * 9 ou mais dígitos (em qualquer posição) vira `***` + 4 últimos; nunca nome nem valor de campo (LGPD, RN-INT-01).
 */
const DIGITOS_PARA_MASCARAR = 9;

/** RN-INT-01: código do registro mascarado para a tela; sem código = null. */
export function mascararRegistroEntrada(externalId: string | null | undefined): string | null {
  if (externalId === null || externalId === undefined || externalId === '') return null;
  const digitos = externalId.match(/\d/g) ?? [];
  if (digitos.length >= DIGITOS_PARA_MASCARAR) return `***${digitos.slice(-4).join('')}`;
  return externalId.length > 120 ? externalId.slice(0, 120) : externalId;
}
