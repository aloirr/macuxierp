/**
 * Situação de um cadastro na tela da integração com o Macuxi FDV no /config (T-0145a; RN-INF-14, RN-INF-13): Em dia, Com
 * falha, Enviando… ou Desligado. Pura: a pausa/erro do cadastro vêm do `portal_ler` (falha do SDK) e os números da carga de
 * `portal_cadastros`; a função só decide a precedência.
 */

export const SITUACOES_CADASTRO = Object.freeze(['em_dia', 'com_falha', 'enviando', 'desligado'] as const);
export type SituacaoCadastro = (typeof SITUACOES_CADASTRO)[number];

export interface EntradaSituacaoCadastro {
  /** O cadastro está ligado na credencial ativa (`entidades_habilitadas`). */
  ligada: boolean;
  /** Há falha atual do cadastro: pausa ou erro (`falhaEnvioFdv` do SDK, `portal_ler`). */
  falhaAtual: boolean;
  /** Linhas com erro na última carga (`ResumoCadastroFdv.com_erro`); 0 sem carga. */
  comErro: number;
  /** Há lote do cadastro em voo (estado `enviando`). */
  enviando: boolean;
}

/** Desligado > Com falha (falha atual ou erro na última carga) > Enviando… > Em dia. */
export function situacaoDoCadastro(e: EntradaSituacaoCadastro): SituacaoCadastro {
  if (!e.ligada) return 'desligado';
  if (e.falhaAtual || e.comErro > 0) return 'com_falha';
  if (e.enviando) return 'enviando';
  return 'em_dia';
}
