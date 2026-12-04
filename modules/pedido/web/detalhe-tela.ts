/**
 * Detalhe do pedido (T-0158, simulação aprovada): nove dados numa grade de 3×3 e o Resumo com Itens, Desconto, Acréscimo,
 * Financeiro e Total. Desconto, Acréscimo e Financeiro aparecem só no Resumo. Funções puras sobre o contrato `Pedido`.
 */
import { formatarDataHora, formatarValorCentavos } from '@macuxierp/platform-sdk/formatar';
import type { Pedido } from '../contracts';
import { textoFinanceiro, type LinhaDoResumo } from './lancamento';
import { VAZIO, reais } from './numeros';
import { TEXTO_SELO_DIVERGENCIA } from './lista-tela';
import { ROTULO_ORIGEM } from './paginas';

/** Nomes que o contrato do pedido não traz (só ids): a tela os resolve nas listas do cadastros. */
export interface ReferenciasDetalhe {
  filiais: Readonly<Record<string, string>>;
  vendedores: Readonly<Record<string, string>>;
  condicoes: Readonly<Record<string, string>>;
  tabelas: Readonly<Record<string, string>>;
}

export interface DadoDoDetalhe {
  rotulo: string;
  valor: string;
}

const texto = (v: unknown): string => (typeof v === 'string' && v.trim() ? v.trim() : '');

/** Entrega: "logradouro, número" do retrato do endereço; sem retrato, "—". */
function textoEntrega(e: Pedido['endereco_entrega']): string {
  const r = e?.retrato;
  if (!r) return VAZIO;
  const partes = [texto(r.logradouro), texto(r.numero)].filter(Boolean);
  return partes.length ? partes.join(', ') : VAZIO;
}

/** Os nove dados, em 3 linhas de 3 colunas (a ordem é a da leitura, da esquerda para a direita). */
export function dadosDoDetalhe(p: Pedido, ref: ReferenciasDetalhe, fuso: string): DadoDoDetalhe[] {
  return [
    { rotulo: 'Cliente', valor: p.cliente_retrato.razao_social },
    { rotulo: 'Filial', valor: ref.filiais[p.filial_id] ?? VAZIO },
    { rotulo: 'Vendedor', valor: (p.vendedor_id && ref.vendedores[p.vendedor_id]) || VAZIO },
    { rotulo: 'Condição', valor: (p.condicao_pagamento_id && ref.condicoes[p.condicao_pagamento_id]) || VAZIO },
    { rotulo: 'Tabela', valor: (p.tabela_preco_id && ref.tabelas[p.tabela_preco_id]) || VAZIO },
    { rotulo: 'Entrega', valor: textoEntrega(p.endereco_entrega) },
    { rotulo: 'Frete', valor: p.frete?.modalidade ?? VAZIO },
    { rotulo: 'Lançado em', valor: formatarDataHora(p.emitido_em, fuso).slice(0, 10) },
    { rotulo: 'Origem', valor: ROTULO_ORIGEM[p.origem] },
  ];
}

const comPct = (rotulo: string, bp: number | undefined): string => (bp ? `${rotulo} (${formatarValorCentavos(bp)}%)` : rotulo);

export interface ResumoDoDetalhe {
  linhas: LinhaDoResumo[];
  /** Selo do pedido do FDV: total conferido ou diferente do informado (RN-PED-11). Nulo no pedido manual. */
  selo: { texto: string; tom: 'ok' | 'aviso' } | null;
}

/** Itens = Total + Desconto − Acréscimo (a conta de RN-PED-10 ao contrário); o Financeiro é informativo, com sinal. */
export function resumoDoDetalhe(p: Pedido): ResumoDoDetalhe {
  const desconto = p.desconto_centavos ?? p.desconto_cabecalho_centavos ?? 0;
  const acrescimo = p.acrescimo_centavos ?? p.acrescimo_cabecalho_centavos ?? 0;
  const itens = p.total_centavos + desconto - acrescimo;
  const divergente = Boolean(p.divergencia_total_centavos);
  return {
    linhas: [
      { rotulo: 'Itens', valor: reais(itens), tipo: 'normal' },
      { rotulo: comPct('Desconto', p.desconto_efetivo_pct_bp), valor: desconto > 0 ? `−\u00a0${reais(desconto)}` : reais(0), tipo: 'normal' },
      { rotulo: comPct('Acréscimo', p.acrescimo_efetivo_pct_bp), valor: reais(acrescimo), tipo: 'normal' },
      { rotulo: 'Financeiro', valor: textoFinanceiro(p.financeiro_pct_bp ?? 0, p.financeiro_info_centavos), tipo: 'informativo' },
      { rotulo: 'Total', valor: reais(p.total_centavos), tipo: 'total' },
    ],
    selo: p.origem !== 'fdv' || p.total_informado_centavos === null ? null : divergente ? { texto: TEXTO_SELO_DIVERGENCIA, tom: 'aviso' } : { texto: 'Total conferido', tom: 'ok' },
  };
}
