import type { ItemPedido, ProdutoParaPedido } from '../contracts';

export interface NotaFiscalParaRetorno {
  id: string;
  numero: number;
  serie: number;
  chave_acesso: string;
  emitida_em: string;
  ocorrido_em: string;
  cancelada_em: string | null;
  total_centavos: number;
  itens: { sequencia: number; produto_id: string; quantidade: number; valor_centavos: number }[];
}

export interface MovimentoFiscalDoPedido {
  nota: NotaFiscalParaRetorno;
  tipo: 'autorizacao' | 'estorno';
  ocorrido_em: string;
}

function serializarNota(nota: NotaFiscalParaRetorno) {
  return {
    numero: String(nota.numero),
    serie: String(nota.serie),
    chave_acesso: nota.chave_acesso,
    emitida_em: nota.emitida_em,
    total_cents: nota.total_centavos,
  };
}

interface ItemRetornoFiscal {
  sequencia: number;
  produto_external_id: string;
  quantidade: number;
  valor_cents: number;
}

interface BaseRetornoFiscal {
  numero_erp: string;
  ocorrido_em: string;
  nota: ReturnType<typeof serializarNota>;
}

export type RetornoFiscalPedido = BaseRetornoFiscal & (
  | { status: 'faturado_parcial' | 'faturado_total'; itens_faturados: ItemRetornoFiscal[] }
  | { status: 'faturamento_estornado'; estorno_nota: { numero_nf: string; serie_nf: string; cancelada_em: string; itens: ItemRetornoFiscal[] } }
);

/** Um retorno por movimento fiscal, na ordem de aplicação no pedido. Só os fatos elegíveis entram no acumulado. */
export function montarRetornosFiscais(
  numero_erp: string,
  itensDoPedido: readonly Pick<ItemPedido, 'sequencia' | 'quantidade' | 'produto_id' | 'produto_retrato'>[],
  movimentos: readonly MovimentoFiscalDoPedido[],
  produtos: readonly ProdutoParaPedido[],
): RetornoFiscalPedido[] {
  const chavesAtuais = new Map(produtos.map((produto) => [produto.id, produto.external_id ?? produto.id]));
  const itensPorSequencia = new Map(itensDoPedido.map((i) => [i.sequencia, i]));
  const acumulado = new Map<number, number>();
  return movimentos.map(({ nota, tipo, ocorrido_em }) => {
    const estorno = tipo === 'estorno';
    const itens = nota.itens.map((i) => {
      acumulado.set(i.sequencia, (acumulado.get(i.sequencia) ?? 0) + (estorno ? -i.quantidade : i.quantidade));
      const doPedido = itensPorSequencia.get(i.sequencia);
      const chaveNoEnvio = doPedido?.produto_id === i.produto_id ? doPedido.produto_retrato.external_id : undefined;
      return {
        sequencia: i.sequencia,
        produto_external_id: chaveNoEnvio === undefined ? (chavesAtuais.get(i.produto_id) ?? i.produto_id) : (chaveNoEnvio ?? i.produto_id),
        quantidade: i.quantidade / 10_000,
        valor_cents: i.valor_centavos,
      };
    });
    const comum = { numero_erp, ocorrido_em, nota: serializarNota(nota) };
    if (estorno) return {
      ...comum, status: 'faturamento_estornado',
      estorno_nota: { numero_nf: comum.nota.numero, serie_nf: comum.nota.serie, cancelada_em: ocorrido_em, itens },
    };
    const total = itensDoPedido.every((i) => acumulado.get(i.sequencia) === i.quantidade);
    return { ...comum, status: total ? 'faturado_total' : 'faturado_parcial', itens_faturados: itens };
  });
}
