/** Regras da credencial do conector (RF-INF-05). Funções puras. */

/** Máximo de caracteres da chave exibidos no BKO. */
export const PREFIXO_MAXIMO = 8;

/**
 * Prefixo exibido da chave: no máximo 8 caracteres e no máximo 1/4 da chave (arredondado para baixo), para nunca
 * revelar parte relevante de uma chave curta. Chave vazia ou muito curta devolve `''`.
 */
export function prefixoExibido(chave: string): string {
  const n = Math.min(PREFIXO_MAXIMO, Math.floor(chave.length / 4));
  return chave.slice(0, Math.max(0, n));
}

export const NOME_INTEGRACAO_MAXIMO = 80;
export const MENSAGEM_NOME_INTEGRACAO = `O nome deve ter de 1 a ${NOME_INTEGRACAO_MAXIMO} caracteres, sem quebra de linha.`;

/**
 * Nome editável da integração (T-0166): sem espaço nas pontas, de 1 a 80 caracteres e sem caractere de controle. Mesma regra da
 * `plataforma.portal_nome_integracao` (0111); a API revalida antes do banco.
 */
export function validarNomeIntegracao(nome: string): { ok: true; nome: string } | { ok: false; mensagem: string } {
  const v = nome.replace(/^ +| +$/g, ''); // como o btrim do banco: só o espaço comum
  // eslint-disable-next-line no-control-regex
  if (v.length < 1 || v.length > NOME_INTEGRACAO_MAXIMO || /[\u0000-\u001f\u007f-\u009f]/.test(v)) return { ok: false, mensagem: MENSAGEM_NOME_INTEGRACAO };
  return { ok: true, nome: v };
}
