/**
 * Mapeamento aditivo do retorno de estorno reversível de NF cancelada (Benchmark Mercos — RN-INF-26)
 * do ERP (`faturamento.nota.cancelada@1` + estado recalculado do pedido) para o contrato canônico `EstornoFaturamentoNotaHub`.
 */
import { EstornoFaturamentoNotaHub } from '@macuxierp/platform-sdk/hub-v1';

export interface ItemEstornoEntradaFdv {
  readonly sequencia: number;
  readonly produto_id?: string | null;
  readonly produto_external_id?: string | null;
  readonly quantidade_estornada_escala4: number;
  readonly quantidade_faturada_restante_escala4: number;
  readonly valor_estornado_cents: number;
}

export interface EntradaRetornoEstornoFdv {
  /** `pedido_uuid` do FDV (quando ausente, o pedido não é do FDV e o retorno é ignorado). */
  readonly pedido_uuid?: string | null;
  readonly nota_id: string;
  readonly nota_numero?: number | null;
  readonly nota_serie?: number | null;
  readonly nota_chave?: string | null;
  readonly cancelada_em: string;
  readonly motivo_cancelamento?: string | null;
  readonly status_pedido_resultante: 'aprovado' | 'faturado_parcial' | 'faturado';
  readonly valor_faturado_restante_cents: number;
  readonly itens_estornados: readonly ItemEstornoEntradaFdv[];
  /** Mapa opcional `produto_id` (UUID ERP) → `external_id` do Hub (nunca vaza UUID sem chave se já houver external_id). */
  readonly chavesProdutosHub?: ReadonlyMap<string, string>;
}

/**
 * RN-INF-26: traduz o estorno reversível de uma NF cancelada vinculada a pedido do FDV para o payload
 * canônico `EstornoFaturamentoNotaHub`. Devolve `null` quando o pedido não é originado do FDV (`!pedido_uuid`)
 * ou não possui itens estornados.
 */
export function mapearEstornoReversivelParaHub(entrada: EntradaRetornoEstornoFdv): EstornoFaturamentoNotaHub | null {
  if (!entrada.pedido_uuid || entrada.itens_estornados.length === 0) return null;

  const itens = entrada.itens_estornados
    .map((item) => {
      const produtoExt =
        item.produto_external_id?.trim() ||
        (item.produto_id ? entrada.chavesProdutosHub?.get(item.produto_id) : undefined) ||
        undefined;
      return {
        sequencia: item.sequencia,
        ...(produtoExt ? { produto_external_id: produtoExt } : {}),
        quantidade_estornada_escala4: item.quantidade_estornada_escala4,
        quantidade_faturada_restante_escala4: item.quantidade_faturada_restante_escala4,
        valor_estornado_cents: item.valor_estornado_cents,
      };
    })
    .sort((a, b) => a.sequencia - b.sequencia);

  const motivo = entrada.motivo_cancelamento?.trim();

  return EstornoFaturamentoNotaHub.parse({
    pedido_external_id: entrada.pedido_uuid,
    nota_id: entrada.nota_id,
    ...(typeof entrada.nota_numero === 'number' ? { nota_numero: entrada.nota_numero } : {}),
    ...(typeof entrada.nota_serie === 'number' ? { nota_serie: entrada.nota_serie } : {}),
    ...(entrada.nota_chave ? { nota_chave: entrada.nota_chave } : {}),
    cancelada_em: entrada.cancelada_em,
    ...(motivo ? { motivo_cancelamento: motivo.slice(0, 500) } : {}),
    status_pedido_resultante: entrada.status_pedido_resultante,
    valor_faturado_restante_cents: entrada.valor_faturado_restante_cents,
    itens_estornados: itens,
  });
}
