/**
 * Parâmetros do faturamento por seção (ADR 0026; desenho T-0152, seções 3.1 e 3.2). Funções puras: a API (`api/parametros.ts`) lê e grava em
 * `faturamento.parametro`, e a emissão lê o valor na hora do uso. Sem valor gravado vale o padrão de hoje (N8 a):
 * - `faturamento-e-nfe.natureza_operacao`: texto do `ide/natOp` (padrão "VENDA DE MERCADORIA"). Proposto, "a confirmar".
 * - `fiscal.cst_pis_cofins_simples`: CST do PIS/COFINS do item sem grupo no cálculo (MEI e Simples; padrão 99). Proposto, "a confirmar".
 * - `faturamento-e-nfe.filiais`: a bandeira "faturamento real com NF-e simulada" por filial (T-0088, RN-FAT-04), que já existia.
 */
import { CST_PIS_COFINS_SIMPLES_PADRAO, NATUREZA_OPERACAO_PADRAO } from '../contracts';
import { violacao, type Violacao } from './violacao';

/** `ide/natOp` da NF-e: 1 a 60 caracteres (XSD, TString). */
export const NATUREZA_MAX = 60;

/**
 * CST do PIS/COFINS aceitos para o item SEM grupo no cálculo (valor zero): os de saída sem tributação, NT (04 a 09, grupo `<T>NT`) e Outr (49 e 99, grupo `<T>Outr`
 * zerado). 01 a 03 são tributados (precisam de base e alíquota, que o cálculo traz) e 50 a 98 são de entrada. O ICMS do Simples segue o CSOSN (RN-FIS-02): este
 * parâmetro não toca no ICMS.
 */
export const CSTS_PIS_COFINS_SIMPLES: readonly string[] = ['04', '05', '06', '07', '08', '09', '49', '99'];

/** 1 a 60 caracteres, sem espaço nas pontas nem repetido (o emissor recusa) e sem caractere de controle (tab, quebra de linha). */
const naturezaValida = (s: string): boolean => s.length >= 1 && s.length <= NATUREZA_MAX && s === s.trim() && !/\s{2,}/.test(s) && !/\p{Cc}/u.test(s);

/** Violações (RN do parâmetro) dos campos que vieram no PUT; vazio = pode gravar. Campo ausente não é conferido. */
export function validarParametrosFaturamento(m: { natureza_operacao?: string; cst_pis_cofins_simples?: string }): Violacao[] {
  const v: Violacao[] = [];
  if (m.natureza_operacao !== undefined && !naturezaValida(m.natureza_operacao)) {
    v.push(violacao('RF-FAT-01', 'natureza_operacao', `A natureza da operação tem de ter de 1 a ${NATUREZA_MAX} caracteres, sem espaço nas pontas nem repetido.`));
  }
  if (m.cst_pis_cofins_simples !== undefined && !CSTS_PIS_COFINS_SIMPLES.includes(m.cst_pis_cofins_simples)) {
    v.push(violacao('RN-FIS-02', 'cst_pis_cofins_simples', `CST de PIS/COFINS sem tributação inválido para o Simples: use ${CSTS_PIS_COFINS_SIMPLES.join(', ')}.`));
  }
  return v;
}

/** Natureza da operação a usar na nota: a gravada, ou "VENDA DE MERCADORIA". Valor gravado fora da regra cai no padrão: o parâmetro nunca derruba a emissão. */
export function naturezaOperacaoDe(gravado: unknown): string {
  return typeof gravado === 'string' && naturezaValida(gravado) ? gravado : NATUREZA_OPERACAO_PADRAO;
}

/** CST do PIS/COFINS do item sem grupo: o gravado, ou 99. */
export function cstPisCofinsSimplesDe(gravado: unknown): string {
  return typeof gravado === 'string' && CSTS_PIS_COFINS_SIMPLES.includes(gravado) ? gravado : CST_PIS_COFINS_SIMPLES_PADRAO;
}

export interface BandeiraDaFilial {
  filial_id: string;
  nfe_simulada: boolean;
}
export interface MudancaDaBandeira {
  filial_id: string;
  antes: boolean;
  depois: boolean;
}

/**
 * O que o PUT da bandeira muda de fato: filial sem linha vale desligada (RN-FAT-04: desligada por padrão); filial repetida no pedido vale a última;
 * quem já está no valor pedido não entra (não grava nem audita). Ordem do pedido.
 */
export function mudancasDaBandeira(atuais: readonly BandeiraDaFilial[], pedido: readonly BandeiraDaFilial[]): MudancaDaBandeira[] {
  const hoje = new Map(atuais.map((b) => [b.filial_id, b.nfe_simulada]));
  const pedido_por_filial = new Map(pedido.map((b) => [b.filial_id, b.nfe_simulada]));
  const mudancas: MudancaDaBandeira[] = [];
  for (const [filial_id, depois] of pedido_por_filial) {
    const antes = hoje.get(filial_id) ?? false;
    if (antes !== depois) mudancas.push({ filial_id, antes, depois });
  }
  return mudancas;
}
