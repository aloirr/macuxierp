/**
 * Catálogo único dos motivos de pausa (RD-2321): BKO e /config leem daqui. Texto em pt-BR, sem jargão,
 * conforme a linha "Motivos de pausa" de docs/design/resultado-acao/nomes-integracao.md.
 */

/** Texto de "sem licença" do ERP (módulo desligado na empresa); a API usa o mesmo. */
export const MSG_SEM_LICENCA = 'Integração FDV sem licença nesta empresa. Ligue o módulo na aba Empresa.';

/** Recusa do lado do FDV (403 modulo_inativo, pausa `licenca_fdv`): ligar o módulo no ERP não resolve (#777). */
export const MSG_SEM_LICENCA_FDV = 'A licença do FDV não permite o envio.';

/** Texto para código ou motivo que o catálogo não conhece; nunca ecoa texto do Hub. */
export const MENSAGEM_ERRO_DESCONHECIDO = 'Erro desconhecido. Fale com a Macuxi.';

export const MENSAGENS_PAUSA: Readonly<Record<string, string>> = {
  credencial: 'O FDV recusou a chave do conector. Use "Trocar chave".',
  licenca_fdv: MSG_SEM_LICENCA_FDV,
  licenca_erp: MSG_SEM_LICENCA,
  versao: 'O FDV não aceita mais esta versão do conector. Fale com a Macuxi.',
  envelope: 'O FDV recusou o formato do envio. Fale com a Macuxi.',
  idempotencia: 'O FDV recusou um envio repetido. Fale com a Macuxi.',
  topologia: 'Outro conector já envia este cadastro ao FDV. Fale com a Macuxi.',
};

export function mensagemDaPausa(motivo: string | null | undefined): string {
  if (!motivo) return '';
  return MENSAGENS_PAUSA[motivo] ?? MENSAGEM_ERRO_DESCONHECIDO;
}

/**
 * `envio_parado_motivo` do `portal_ler` (0109, EP1, RN-INF-14): a pausa do cadastro ou o último lote recusado/falhou. Nunca erro por
 * linha (esse é o "Com erro"). Fonte única do selo "Envio parado" no domain e na API.
 */
export const MOTIVOS_ENVIO_PARADO = Object.freeze([
  'credencial', 'licenca_fdv', 'licenca_erp', 'versao', 'envelope', 'idempotencia', 'topologia', 'lote_recusado', 'lote_falhou',
] as const);
export type MotivoEnvioParado = (typeof MOTIVOS_ENVIO_PARADO)[number];
