/**
 * Helpers puros de apresentação para a UI do Retorno Operacional (T-0220), Impostos por Fora (T-0224)
 * e Gatilho de Frete CIF grátis (T-0225) consumidos por `apps/web`.
 */
import type { CriticaPedido, ItemCortadoPedido, PosicaoOperacionalPedido } from '@macuxierp/platform-sdk';
import type { Pedido } from '../contracts';
import { derivarPosicaoOperacional } from '../domain/rest';
import { calcularGatilhoFreteCifPedido, simularImpostosPedido } from '../domain/simulacao-impostos';

export type EstadoPassoStepper = 'concluido' | 'atual' | 'pendente';

export interface PassoStepperOperacional {
  readonly numero: 1 | 2 | 3 | 4;
  readonly id: 'recebido' | 'liberado' | 'separacao' | 'faturado';
  readonly titulo: string;
  readonly estado: EstadoPassoStepper;
  readonly seloExcecao?: { readonly texto: string; readonly tom: 'aviso' | 'erro' };
  readonly apoio: string;
}

/**
 * Monta os 4 passos horizontais do estágio operacional do pedido (`Recebido → Liberado → Separação → Faturado`),
 * fiel à simulação aprovada `01_pedido_retorno_cortes.html` (selo apenas para exceção: Corte parcial / Bloqueado / Cancelado; zero selo verde).
 */
export function passosStepperOperacional(pedido: Pedido): PassoStepperOperacional[] {
  const posicao: PosicaoOperacionalPedido = derivarPosicaoOperacional(pedido.status, pedido.posicao_operacional ?? null);
  const temCortes = (pedido.itens_cortados?.length ?? 0) > 0;

  let indiceAtual = 1;
  let excecaoNoPasso: { readonly passo: number; readonly texto: string; readonly tom: 'aviso' | 'erro' } | null = null;

  switch (posicao) {
    case 'pendente':
      indiceAtual = 1;
      break;
    case 'bloqueado_credito':
      indiceAtual = 1;
      excecaoNoPasso = { passo: 1, texto: 'Bloqueado crédito', tom: 'erro' };
      break;
    case 'bloqueado_comercial':
      indiceAtual = 1;
      excecaoNoPasso = { passo: 1, texto: 'Bloqueado comercial', tom: 'aviso' };
      break;
    case 'liberado':
      indiceAtual = 2;
      if (temCortes) excecaoNoPasso = { passo: 2, texto: 'Corte parcial', tom: 'aviso' };
      break;
    case 'em_separacao':
      indiceAtual = 3;
      if (temCortes) excecaoNoPasso = { passo: 3, texto: 'Corte parcial', tom: 'aviso' };
      break;
    case 'faturado_parcial':
      indiceAtual = 4;
      excecaoNoPasso = { passo: 4, texto: 'Faturado parcial', tom: 'aviso' };
      break;
    case 'faturado':
      indiceAtual = 4;
      if (temCortes) excecaoNoPasso = { passo: 4, texto: 'Corte parcial', tom: 'aviso' };
      break;
    case 'cancelado':
      indiceAtual = 1;
      excecaoNoPasso = { passo: 1, texto: 'Cancelado', tom: 'erro' };
      break;
  }

  const base: ReadonlyArray<{ numero: 1 | 2 | 3 | 4; id: PassoStepperOperacional['id']; titulo: string; apoioPendente: string }> = [
    { numero: 1, id: 'recebido', titulo: 'Recebido', apoioPendente: 'Aguardando recebimento' },
    { numero: 2, id: 'liberado', titulo: 'Liberado', apoioPendente: 'Aguardando liberação' },
    { numero: 3, id: 'separacao', titulo: 'Separação', apoioPendente: 'Aguardando separação' },
    { numero: 4, id: 'faturado', titulo: 'Faturado', apoioPendente: 'Aguardando faturamento' },
  ];

  return base.map((b) => {
    const estado: EstadoPassoStepper =
      b.numero < indiceAtual ? 'concluido' : b.numero === indiceAtual ? 'atual' : 'pendente';
    const apoio =
      estado === 'concluido'
        ? 'Concluído'
        : estado === 'atual'
          ? excecaoNoPasso?.passo === b.numero
            ? excecaoNoPasso.texto
            : 'Etapa atual'
          : b.apoioPendente;
    return {
      numero: b.numero,
      id: b.id,
      titulo: b.titulo,
      estado,
      ...(excecaoNoPasso?.passo === b.numero ? { seloExcecao: { texto: excecaoNoPasso.texto, tom: excecaoNoPasso.tom } } : {}),
      apoio,
    };
  });
}

export interface LinhaItemComCorte {
  readonly sequencia: number;
  readonly codigo: string;
  readonly descricao: string;
  readonly unidade: string;
  readonly quantidade_pedida: number;
  readonly quantidade_atendida: number;
  readonly quantidade_cortada: number;
  readonly motivo_corte: string | null;
  readonly preco_unitario_centavos: number;
  readonly subtotal_centavos: number;
  readonly tem_corte: boolean;
}

/**
 * Cruza os itens do pedido com `pedido.itens_cortados` por `sequencia` para a Tabela Modelo 1 de cortes (T-0220).
 * Quantidades nos itens do pedido ficam em escala 4 (`10000 = 1`); em `itens_cortados` podem vir decimais (ex.: `12`, `8`, `4`).
 */
export function itensComCortesDoDetalhe(pedido: Pedido): LinhaItemComCorte[] {
  const cortesPorSeq = new Map<number, ItemCortadoPedido>();
  for (const c of pedido.itens_cortados ?? []) {
    cortesPorSeq.set(c.sequencia, c);
  }
  return pedido.itens.map((item) => {
    const corte = cortesPorSeq.get(item.sequencia);
    const pedida = corte ? corte.quantidade_pedida : item.quantidade / 10_000;
    const cortada = corte ? corte.quantidade_cortada : 0;
    const atendida = corte ? corte.quantidade_atendida : Math.max(0, pedida - cortada);
    return {
      sequencia: item.sequencia,
      codigo: item.produto_retrato.codigo,
      descricao: item.produto_retrato.descricao,
      unidade: item.unidade_venda ?? item.produto_retrato.unidade_comercial,
      quantidade_pedida: pedida,
      quantidade_atendida: atendida,
      quantidade_cortada: cortada,
      motivo_corte: corte?.motivo ?? null,
      preco_unitario_centavos: item.preco_unitario_centavos,
      subtotal_centavos: item.total_centavos,
      tem_corte: cortada > 0,
    };
  });
}

export function criticasDoDetalhe(pedido: Pedido): readonly CriticaPedido[] {
  return pedido.criticas ?? [];
}

export { calcularGatilhoFreteCifPedido, simularImpostosPedido };
