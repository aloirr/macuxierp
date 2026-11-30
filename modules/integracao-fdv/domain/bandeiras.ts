/**
 * Bandeiras da integração com o Hub do FDV, DESLIGADAS por padrão.
 *
 * T-0152 (ADR 0026): o "Enviar ST e IPI no retorno ao FDV" deixou de ser uma lista de tenants no código (`TENANTS_ENVIA_ST_IPI`) e passou a
 * ser o parâmetro `fiscal.envia_st_ipi` (`integracao_fdv.parametro`), editado em Parâmetros › Fiscal e lido na hora do retorno
 * (`api/parametros.ts`, regra em `parametros.ts`). A migração 0100 carrega os tenants da lista antiga.
 */

/**
 * @deprecated Só para o teste `tests/integracao/fiscal/st-ipi-63a.db.test.ts` (dono: testes), que ainda importa esta função: sem lista, nenhum
 * tenant envia. Sai quando ele passar a usar o parâmetro.
 */
export function enviaStIpi(tenantId: string, lista: readonly string[] = []): boolean {
  return lista.includes(tenantId);
}

/**
 * T-0151 (ADR 0025 §5.5, RN-CAD-21): o `VendedorHub` ganhou `supervisor` e `gerente` opcionais, mas o FDV ainda não confirmou que
 * o Hub aceita os campos (o contrato do v1 é validado lá e um validador estrito recusaria a linha inteira). Desligada, a linha
 * enviada é idêntica à de antes. Ligar é um PR, depois da confirmação do FDV.
 */
export const HUB_VENDEDOR_HIERARQUIA = false;
