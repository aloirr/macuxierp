import { dividirArredondando } from '@macuxierp/platform-sdk/dinheiro';

/**
 * RN-PED-10 (1): preço base = arred(preço da tabela × (10 000 + bp) / 10 000), meio para cima, bp com sinal. É a mesma conta de `precoBase`
 * do domain do pedido (que o `web` do módulo ainda não exporta; recado ao modulo-pedido): trocar por ela quando exportar.
 */
export const precoBaseDaTabela = (precoTabelaCentavos: number, financeiroPctBp: number): number =>
  Number(dividirArredondando(BigInt(precoTabelaCentavos) * BigInt(10_000 + financeiroPctBp), 10_000n));

export interface ItemDoPreco { produto_id: string; preco: string; editado: boolean }

/**
 * Preço que a tela mostra e o que vai à API. Sem edição e com o preço da tabela lido, o campo mostra o preço base (`doBase`) e o envio leva
 * `null` (a API calcula o mesmo preço base, RN-PED-10); com edição, ou sem tabela, vale o texto digitado.
 */
export function precoDoItem<T extends ItemDoPreco>(item: T, precoTabelaCentavos: number | undefined, tabelaEscolhida: boolean, financeiroBp: number, formatar: (c: number) => string): T & { doBase: boolean } {
  const doBase = !item.editado && tabelaEscolhida && item.produto_id !== '' && precoTabelaCentavos !== undefined;
  return { ...item, preco: doBase ? formatar(precoBaseDaTabela(precoTabelaCentavos, financeiroBp)) : item.preco, doBase };
}

/** Itens da entrada validada: o preço dos itens `doBase` vai nulo. */
export const itensParaEnvio = <E extends { preco_unitario_centavos: number | null }>(entrada: readonly E[], linhas: readonly { doBase: boolean }[]): E[] =>
  entrada.map((it, n) => (linhas[n]?.doBase ? { ...it, preco_unitario_centavos: null } : it));
