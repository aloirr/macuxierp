/** Catálogo dos textos de cópia para a área de transferência (T-0143): um lugar só, para senha, chave e o que vier. */

/** O que está sendo copiado; define o aviso de sucesso. */
export type ObjetoCopia = 'senha' | 'chave';

const AVISOS_COPIADO: Readonly<Record<ObjetoCopia, string>> = Object.freeze({
  senha: 'Senha copiada.',
  chave: 'Chave copiada.',
});

export const TEXTOS_COPIA = Object.freeze({
  /** Botão em repouso. */
  copiar: 'Copiar',
  /** Botão por 2 s depois da cópia. */
  copiada: 'Copiada',
  /** Aviso de falha; vale para qualquer objeto. */
  falha: 'Não foi possível copiar. Selecione o texto e copie.',
  /** Chave criada antes de existir cópia: o valor não pode ser lido. */
  naoRecuperavel: 'Troque uma vez para poder copiar depois.',
  /** Tempo em que o botão fica em "Copiada". */
  duracaoCopiadaMs: 2000,
});

/** Aviso de sucesso: "Senha copiada." (padrão do diálogo de senha) ou "Chave copiada.". */
export const avisoCopiado = (objeto: ObjetoCopia = 'senha'): string => AVISOS_COPIADO[objeto];
