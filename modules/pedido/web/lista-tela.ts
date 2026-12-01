/**
 * Lista de pedidos do BKO (T-0158, simulação aprovada): 18 colunas na ordem aprovada, filtros De/Até/Filial/Situação/Vendedor
 * e a linha formatada. Funções puras sobre `PedidoLista`; a tela só desenha. Invariante (RN-PED-10):
 * Vlr. tabela + Financ. R$ − Desc. R$ + Acrésc. R$ = Total.
 */
import { formatarDataHora, formatarValorCentavos } from '@macuxierp/platform-sdk/formatar';
import { StatusPedido, type PedidoLista } from '../contracts';
import { ROTULO_STATUS, TOM_STATUS, type SeloPedido } from './paginas';
import { VAZIO, ordenarPorRotulo, textoNumero } from './numeros';

export interface ColunaDaLista {
  id: string;
  titulo: string;
  /** 2ª linha do cabeçalho: a unidade da coluna, que não se repete nas células. */
  unidade?: '%' | 'R$';
  alinhar: 'esquerda' | 'direita';
  /** Fica à esquerda quando a tabela rola (Filial, Número e Cliente). */
  fixa: boolean;
}

const col = (id: string, titulo: string, extra: Partial<Omit<ColunaDaLista, 'id' | 'titulo'>> = {}): ColunaDaLista => ({ id, titulo, alinhar: 'esquerda', fixa: false, ...extra });
const num = (id: string, titulo: string, unidade: '%' | 'R$') => col(id, titulo, { unidade, alinhar: 'direita' });

/** As 18 colunas, na ordem aprovada. A última (Ações) é a do Editar e do menu Ações ▾. */
export const COLUNAS_LISTA: readonly ColunaDaLista[] = [
  col('filial', 'Filial', { fixa: true }),
  col('numero', 'Número', { fixa: true }),
  col('data', 'Data'),
  col('cod_cliente', 'Cód. cliente'),
  col('cliente', 'Cliente', { fixa: true }),
  col('cod_vendedor', 'Cód. vendedor'),
  col('vendedor', 'Vendedor'),
  num('valor_tabela', 'Vlr. tabela', 'R$'),
  num('financ_pct', 'Financ.', '%'),
  num('financ_valor', 'Financ.', 'R$'),
  num('desc_pct', 'Desc.', '%'),
  num('desc_valor', 'Desc.', 'R$'),
  num('acresc_pct', 'Acrésc.', '%'),
  num('acresc_valor', 'Acrésc.', 'R$'),
  num('total', 'Total', 'R$'),
  col('condicao', 'Condição'),
  col('situacao', 'Situação'),
  col('acoes', 'Ações', { alinhar: 'direita' }),
];

/** Nomes e códigos que a lista não traz: a tela os resolve pelo id nas listas do cadastros (uma consulta por tipo). */
export interface ReferenciasLista {
  filiais: Readonly<Record<string, string>>;
  vendedores: Readonly<Record<string, { codigo: string; nome: string }>>;
  clientes: Readonly<Record<string, { codigo: string }>>;
  condicoes: Readonly<Record<string, string>>;
}

export interface LinhaDaLista {
  id: string;
  /** Texto por coluna (`id` da coluna); "Ações" não tem texto. */
  celulas: Record<string, string>;
  /** Selos da Situação: o status e, se o total diverge do FDV (RN-PED-11), o "⚠ Total". */
  selos: SeloPedido[];
}

/** A conta da linha fecha ao centavo (RN-PED-10). Sem os valores da API (pedido antigo), não há o que conferir. */
export function totalConfere(p: PedidoLista): boolean {
  if (p.valor_tabela_centavos === undefined) return true;
  return p.valor_tabela_centavos + (p.financeiro_info_centavos ?? 0) - (p.desconto_centavos ?? 0) + (p.acrescimo_centavos ?? 0) === p.total_centavos;
}

export const TEXTO_SELO_DIVERGENCIA = '⚠ Total';

export function linhaDaLista(p: PedidoLista, ref: ReferenciasLista, fuso: string): LinhaDaLista {
  const vendedor = p.vendedor_id ? ref.vendedores[p.vendedor_id] : undefined;
  const selos: SeloPedido[] = [{ texto: ROTULO_STATUS[p.status], tom: TOM_STATUS[p.status] }];
  if (p.divergencia_total_centavos) selos.push({ texto: TEXTO_SELO_DIVERGENCIA, tom: 'aviso' });
  return {
    id: p.id,
    celulas: {
      filial: ref.filiais[p.filial_id] ?? VAZIO,
      numero: p.numero_exibicao ?? String(p.numero),
      data: formatarDataHora(p.emitido_em, fuso).slice(0, 10),
      cod_cliente: ref.clientes[p.cliente_id]?.codigo ?? VAZIO,
      cliente: p.cliente_razao_social,
      cod_vendedor: vendedor?.codigo ?? VAZIO,
      vendedor: vendedor?.nome ?? VAZIO,
      valor_tabela: p.valor_tabela_centavos === undefined ? VAZIO : formatarValorCentavos(p.valor_tabela_centavos),
      financ_pct: textoNumero(p.financeiro_pct_bp, true),
      financ_valor: textoNumero(p.financeiro_info_centavos, true),
      desc_pct: textoNumero(p.desconto_pct_bp),
      desc_valor: textoNumero(p.desconto_centavos),
      acresc_pct: textoNumero(p.acrescimo_pct_bp),
      acresc_valor: textoNumero(p.acrescimo_centavos),
      total: formatarValorCentavos(p.total_centavos),
      condicao: (p.condicao_pagamento_id && ref.condicoes[p.condicao_pagamento_id]) || VAZIO,
      situacao: ROTULO_STATUS[p.status],
    },
    selos,
  };
}

export interface FiltroDaLista {
  chave: 'de' | 'ate' | 'filial_id' | 'status' | 'vendedor_id';
  rotulo: string;
  tipo: 'data' | 'selecao' | 'cadastro';
  /** Colunas da grade de 12 (1366 e 1920). No 390: Filial e Situação lado a lado, os demais em pares, Vendedor na largura cheia. */
  colunas: number;
  opcoes?: readonly { valor: string; rotulo: string }[];
  fonte?: string;
}

/** Filtros da barra, na ordem da tela; as chaves são as da URL (descritor `paginaPedidos`). Somam 12 colunas. */
export const FILTROS_LISTA: readonly FiltroDaLista[] = [
  { chave: 'de', rotulo: 'De', tipo: 'data', colunas: 2 },
  { chave: 'ate', rotulo: 'Até', tipo: 'data', colunas: 2 },
  { chave: 'filial_id', rotulo: 'Filial', tipo: 'cadastro', colunas: 2, fonte: '/v1/cadastros/filiais' },
  { chave: 'status', rotulo: 'Situação', tipo: 'selecao', colunas: 3, opcoes: ordenarPorRotulo(StatusPedido.options.map((valor) => ({ valor, rotulo: ROTULO_STATUS[valor] }))) },
  { chave: 'vendedor_id', rotulo: 'Vendedor', tipo: 'cadastro', colunas: 3, fonte: '/v1/cadastros/vendedores' },
];
