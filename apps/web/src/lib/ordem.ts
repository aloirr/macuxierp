/**
 * Ordem alfabética do BKO (TST-0013, "Coloque em ordem alfabetica sempre"): um collator só para o menu, os seletores e as tabelas.
 * pt-BR, sem diferença de acento ou de caixa (`sensitivity: 'base'`).
 */
const COLLATOR = new Intl.Collator('pt-BR', { sensitivity: 'base' });

/** Compara dois textos em ordem alfabética pt-BR (acento e caixa não pesam). */
export const compararTexto = (a: string, b: string): number => COLLATOR.compare(a, b);

/** Cópia ordenada por rótulo (o sort do JS é estável: rótulos iguais mantêm a ordem de entrada). */
export function ordenarPorRotulo<T extends { rotulo: string }>(itens: readonly T[]): T[] {
  return [...itens].sort((a, b) => compararTexto(a.rotulo, b.rotulo));
}

/** Colunas que dão o nome da linha, na ordem em que valem: a primeira que a tabela tem ordena as linhas. */
const COLUNAS_DE_NOME = ['nome', 'descricao', 'razao_social', 'titulo'] as const;
/** Listas que abrem por data, a mais nova primeiro, e o campo ISO que vale em cada uma. */
const LISTAS_POR_DATA: Readonly<Record<string, string>> = { pedidos: 'emitido_em', notas: 'emitida_em', 'pedidos-a-faturar': 'recebido_em' };

/**
 * Ordem de abertura das tabelas: pedidos e notas por data (mais nova primeiro); as demais por Nome ou Descrição, quando a tabela tem a coluna.
 * Vale para a página carregada: a paginação por cursor é da API. Sem coluna de nome, mantém a ordem recebida.
 */
export function ordenarLinhas<T>(listaId: string, itens: readonly T[], colunas: readonly string[], texto: (item: T, coluna: string) => string, bruto: (item: T) => Readonly<Record<string, unknown>>): T[] {
  const campoData = LISTAS_POR_DATA[listaId];
  if (campoData) {
    const iso = (i: T) => { const v = bruto(i)[campoData]; return typeof v === 'string' ? v : ''; };
    return [...itens].sort((a, b) => (iso(a) < iso(b) ? 1 : iso(a) > iso(b) ? -1 : 0));
  }
  const nome = COLUNAS_DE_NOME.find((c) => colunas.includes(c));
  return nome ? [...itens].sort((a, b) => compararTexto(texto(a, nome), texto(b, nome))) : [...itens];
}
