/** Estado e validação do formulário genérico (parte pura). A API sempre revalida (RN-CORE-02). */
import type { ErrosFormulario } from './tipos';

export function temErros(e: ErrosFormulario): boolean {
  return Object.keys(e).length > 0;
}

/** Mensagem do primeiro erro de um mapa campo -> texto (o diálogo mostra uma por vez). */
export function primeiroErro(e: ErrosFormulario): string {
  return Object.values(e)[0] ?? '';
}

/**
 * Erros de campo que a API devolve para um nome que NÃO está no formulário (ex.: `cliente_ids` na transferência de carteira).
 * Sem campo embaixo do qual aparecer, a mensagem sobe ao topo do formulário; `itens` e `itens.N.campo` ficam com a grade de itens.
 */
export function errosForaDoFormulario(erros: ErrosFormulario, nomesDosCampos: readonly string[], temItens: boolean): string[] {
  return Object.entries(erros)
    .filter(([k]) => !nomesDosCampos.includes(k) && !(temItens && (k === 'itens' || k.startsWith('itens.'))))
    .map(([, m]) => m)
    .filter((m, i, todas) => m !== '' && todas.indexOf(m) === i);
}
