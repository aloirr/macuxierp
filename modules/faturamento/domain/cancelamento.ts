import type { StatusNota } from '../contracts';
import { violacao, type Violacao } from './violacao';

/**
 * Prazo padrão do cancelamento: 24 h da autorização (RN-FAT-02). Parametrizável (`prazoHoras`) porque a SEFAZ da UF
 * pode aceitar cancelamento extemporâneo (cStat 155, "homologado fora de prazo") até o limite que ela define, e o
 * estorno de nota fora do prazo depende de regra da UF e de aprovação do fiscal. O padrão é o conservador.
 */
export const PRAZO_CANCELAMENTO_HORAS = 24;

export const TAMANHO_JUSTIFICATIVA = { min: 15, max: 255 } as const;

/** Justificativa de evento (cancelamento e inutilização): 15 a 255 caracteres, sem espaços nas pontas. */
export function validarJustificativa(rn: string, texto: string): Violacao[] {
  const t = texto.trim();
  if (t.length < TAMANHO_JUSTIFICATIVA.min || t.length > TAMANHO_JUSTIFICATIVA.max)
    return [violacao(rn, 'justificativa', `A justificativa deve ter de ${TAMANHO_JUSTIFICATIVA.min} a ${TAMANHO_JUSTIFICATIVA.max} caracteres (sem espaços nas pontas).`)];
  return [];
}

export interface EntradaCancelamento {
  status: StatusNota;
  autorizadaEm: Date;
  agora: Date;
  justificativa: string;
  prazoHoras?: number;
}

export function validarCancelamento(e: EntradaCancelamento): Violacao[] {
  const v: Violacao[] = [];
  if (e.status === 'cancelada') v.push(violacao('RN-FAT-02', 'status', 'Nota já cancelada.'));
  else if (e.status !== 'autorizada') v.push(violacao('RN-FAT-02', 'status', `Só nota autorizada pode ser cancelada (status atual: ${e.status}).`));
  const horas = e.prazoHoras ?? PRAZO_CANCELAMENTO_HORAS;
  if (prazoDeCancelamentoEsgotado(e.autorizadaEm, e.agora, horas))
    v.push(violacao('RN-FAT-02', 'prazo', `Prazo de cancelamento de ${horas} h da autorização esgotado.`));
  v.push(...validarJustificativa('RN-FAT-02', e.justificativa));
  return v;
}

/** RN-FAT-02: o prazo de cancelamento (padrão 24 h da autorização, limite inclusive) esgotou? O worker confere de novo antes de transmitir. */
export const prazoDeCancelamentoEsgotado = (autorizadaEm: Date, agora: Date, prazoHoras: number = PRAZO_CANCELAMENTO_HORAS): boolean =>
  agora.getTime() - autorizadaEm.getTime() > prazoHoras * 3_600_000;

export interface ItemNotaParaEstorno {
  readonly sequencia: number;
  readonly produto_id?: string | null;
  /** Quantidade faturada em Qtd4 (escala 4, inteiro > 0). */
  readonly quantidade: number;
  /** Valor em centavos inteiros (>= 0). */
  readonly valor_centavos: number;
}

export interface EntradaEstornoReversivelNota {
  readonly nota_id: string;
  readonly nota_numero: number;
  readonly nota_serie: number;
  readonly nota_chave?: string | null;
  readonly pedido_id: string | null | undefined;
  readonly pedido_uuid?: string | null;
  readonly cancelada_em: string;
  readonly motivo_cancelamento: string;
  readonly itens: readonly ItemNotaParaEstorno[];
}

export interface EstornoReversivelGerado {
  readonly reversivel: true;
  readonly nota_id: string;
  readonly nota_numero: number;
  readonly nota_serie: number;
  readonly nota_chave: string | null;
  readonly pedido_id: string;
  readonly pedido_uuid: string | null;
  readonly cancelada_em: string;
  readonly motivo_cancelamento: string;
  readonly total_estornado_centavos: number;
  readonly itens_estornados: readonly {
    readonly sequencia: number;
    readonly produto_id?: string;
    readonly quantidade_escala4: number;
    readonly valor_centavos: number;
  }[];
}

/**
 * RN-FAT-10 (Benchmark Mercos): ao cancelar uma NF vinculada a pedido (`pedido_id` preenchido), gera o registro
 * estruturado de estorno reversível com as quantidades faturadas daquela nota para recálculo no pedido e envio na
 * fila de retorno ao FDV. Notas avulsas (`pedido_id == null`) ou sem itens válidos devolvem `null`.
 */
export function montarEstornoReversivelDaNotaCancelada(
  entrada: EntradaEstornoReversivelNota,
): EstornoReversivelGerado | null {
  if (!entrada.pedido_id) return null;
  const itensValidos = entrada.itens
    .filter((i) => Number.isSafeInteger(i.quantidade) && i.quantidade > 0 && Number.isSafeInteger(i.valor_centavos) && i.valor_centavos >= 0)
    .map((i) => ({
      sequencia: i.sequencia,
      ...(i.produto_id ? { produto_id: i.produto_id } : {}),
      quantidade_escala4: i.quantidade,
      valor_centavos: i.valor_centavos,
    }))
    .sort((a, b) => a.sequencia - b.sequencia);

  if (itensValidos.length === 0) return null;

  const totalEstornado = itensValidos.reduce((acc, i) => acc + i.valor_centavos, 0);
  const motivoLimpo = entrada.motivo_cancelamento.replace(/\s+/g, ' ').trim().slice(0, 500) || 'Cancelamento de NF-e';

  return {
    reversivel: true,
    nota_id: entrada.nota_id,
    nota_numero: entrada.nota_numero,
    nota_serie: entrada.nota_serie,
    nota_chave: entrada.nota_chave ?? null,
    pedido_id: entrada.pedido_id,
    pedido_uuid: entrada.pedido_uuid ?? null,
    cancelada_em: entrada.cancelada_em,
    motivo_cancelamento: motivoLimpo,
    total_estornado_centavos: totalEstornado,
    itens_estornados: itensValidos,
  };
}

