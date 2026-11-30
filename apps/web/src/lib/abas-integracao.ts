/** Abas de Empresa > Integração (T-0152): API (o sistema do cliente falando com o ERP) e Conector (ERP para o Macuxi FDV). */
export const ABAS_INTEGRACAO = [
  { id: 'api', rotulo: 'API' },
  { id: 'conector', rotulo: 'Conector' },
] as const;
export type AbaIntegracao = (typeof ABAS_INTEGRACAO)[number]['id'];

/** Aba aberta quando a URL não diz (ou diz algo inválido): o Conector, onde mora hoje o monitor do FDV, até a T-0145a trazer a aba API. */
export const ABA_PADRAO_INTEGRACAO: AbaIntegracao = 'conector';

/** `?aba=` -> id válido; qualquer outro valor cai na aba padrão. */
export function abaDaUrl(valor: string | null | undefined): AbaIntegracao {
  return ABAS_INTEGRACAO.find((a) => a.id === valor)?.id ?? ABA_PADRAO_INTEGRACAO;
}

export const urlDaAba = (rota: string, id: string): string => `${rota}?aba=${id}`;
