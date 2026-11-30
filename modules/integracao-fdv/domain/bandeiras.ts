/**
 * Bandeiras por tenant da integração com o Hub do FDV. Versionadas no código e DESLIGADAS por padrão: ligar um tenant é um PR
 * (revisado), nunca uma configuração solta.
 *
 * T-0132 (63 A): enquanto o Hub não confirmar que aceita `v_icms_st_cents` e `v_ipi_cents` no `RetornoErp`, o retorno sai sem
 * os dois campos, idêntico ao de antes. Lista de `tenant_id` (UUID) que enviam ST e IPI.
 */
export const TENANTS_ENVIA_ST_IPI: readonly string[] = [];

export function enviaStIpi(tenantId: string, lista: readonly string[] = TENANTS_ENVIA_ST_IPI): boolean {
  return lista.includes(tenantId);
}

/**
 * T-0151 (ADR 0025 §5.5, RN-CAD-21): o `VendedorHub` ganhou `supervisor` e `gerente` opcionais, mas o FDV ainda não confirmou que
 * o Hub aceita os campos (o contrato do v1 é validado lá e um validador estrito recusaria a linha inteira). Desligada, a linha
 * enviada é idêntica à de antes. Ligar é um PR, depois da confirmação do FDV.
 */
export const HUB_VENDEDOR_HIERARQUIA = false;
