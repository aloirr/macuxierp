/**
 * Numeração do pedido do ERP (RN-PED-08; T-0152, ADR 0026). Funções puras.
 *
 * O número é gravado inteiro (`pedido.pedido.numero`, único por tenant) e nunca volta. Dois parâmetros, ambos em
 * `pedido.parametro` (seção Vendas e pedido): o `numero_inicial` é o piso do próximo número (o contador salta até ele e
 * segue dali); o `prefixo` só enfeita a exibição, não entra no número gravado, nos eventos nem na busca do FDV. O pedido
 * recebido do FDV mantém a numeração do FDV no `external_id`; o parâmetro vale para o número do ERP.
 */
import { violacao, type Violacao } from './violacao';

/** O número que o próximo pedido recebe e o contador depois dele. O contador nunca recua (RN-PED-08). */
export function proximaNumeracao(a: { proximo: number; numero_inicial: number }): { numero: number; proximo_depois: number } {
  const numero = Math.max(a.proximo, a.numero_inicial);
  return { numero, proximo_depois: numero + 1 };
}

/**
 * RN-PED-08: o número inicial novo não pode ficar abaixo do último usado (nem igual a ele: o número é único). `proximo` é o
 * contador atual (último usado + 1); número inicial menor que ele é 422, sem gravar.
 */
export function validarNumeroInicial(a: { numero_inicial: number; proximo: number }): Violacao[] {
  if (a.numero_inicial >= a.proximo) return [];
  return [violacao('RN-PED-08', 'numero_inicial', `O número inicial não pode ficar abaixo do último usado: o próximo livre é ${a.proximo}`)];
}

/** Número como as pessoas veem (lista, detalhe e CSV): prefixo + número. Sem prefixo, o número de sempre. */
export function numeroParaExibicao(numero: number, prefixo: string | undefined): string {
  return `${prefixo ?? ''}${numero}`;
}

/** A busca "PED-1002" vira "1002" (a busca por número é sobre o gravado); texto que não é prefixo mais dígitos fica como veio. */
export function buscaSemPrefixo(busca: string, prefixo: string | undefined): string {
  if (!prefixo) return busca;
  const b = busca.trim();
  if (b.length <= prefixo.length || b.slice(0, prefixo.length).toLowerCase() !== prefixo.toLowerCase()) return busca;
  const resto = b.slice(prefixo.length);
  return /^\d+$/.test(resto) ? resto : busca;
}
