/**
 * Novo pedido (T-0158, simulação aprovada): ajuste do cabeçalho com exclusão entre os quatro campos (RN-PED-09), frete,
 * entrada completa para a API e o Resumo sempre calculado (RN-PED-10). Funções puras; a API revalida tudo.
 */
import { formatarValorCentavos, interpretarCentavos } from '@macuxierp/platform-sdk/formatar';
import { dividirArredondando } from '@macuxierp/platform-sdk/dinheiro';
import { ModalidadeFrete, PedidoManualEntrada } from '../contracts';
import { totalDoFormulario, type LinhaItemFormulario } from './formulario';
import { VAZIO } from './numeros';

/** Texto digitado nos quatro campos: "5,00" (percentual) e "49,00" (reais). */
export interface AjusteTexto {
  desconto_pct: string;
  desconto_valor: string;
  acrescimo_pct: string;
  acrescimo_valor: string;
}
export type CampoAjuste = keyof AjusteTexto;

export const AJUSTE_VAZIO: AjusteTexto = { desconto_pct: '', desconto_valor: '', acrescimo_pct: '', acrescimo_valor: '' };
export const CAMPOS_AJUSTE: readonly CampoAjuste[] = ['desconto_pct', 'desconto_valor', 'acrescimo_pct', 'acrescimo_valor'];

/** Campo com valor maior que zero. Texto vazio, "0,00" ou ilegível não conta como preenchido. */
const preenchido = (t: string): boolean => (interpretarCentavos(t) ?? 0) > 0;

/**
 * RN-PED-09: ao preencher um dos quatro, os outros três ficam desabilitados; o preenchido continua editável (apagar libera
 * os demais). Sem dica escrita na tela.
 */
export function camposDesabilitados(a: AjusteTexto): Record<CampoAjuste, boolean> {
  const ativo = CAMPOS_AJUSTE.find((c) => preenchido(a[c]));
  return Object.fromEntries(CAMPOS_AJUSTE.map((c) => [c, ativo !== undefined && c !== ativo])) as Record<CampoAjuste, boolean>;
}

export interface AjusteEntrada {
  desconto_pct_bp: number;
  acrescimo_pct_bp: number;
  desconto_valor_centavos: number;
  acrescimo_valor_centavos: number;
  ajuste_em: 'pct' | 'valor' | null;
}

/** Do texto ao cabeçalho do contrato (percentual em pontos-base: "5,00" → 500). Texto ilegível é erro do campo. */
export function ajusteDoTexto(a: AjusteTexto): { ok: true; ajuste: AjusteEntrada } | { ok: false; erros: Partial<Record<CampoAjuste, string>> } {
  const erros: Partial<Record<CampoAjuste, string>> = {};
  const ler = (c: CampoAjuste, maximo?: number): number => {
    if (a[c].trim() === '') return 0;
    const v = interpretarCentavos(a[c]);
    if (v === null || (maximo !== undefined && v > maximo)) {
      erros[c] = maximo === undefined ? 'Valor inválido. Digite em reais, ex.: 49,00.' : 'Percentual inválido. Digite de 0 a 100, ex.: 5,00.';
      return 0;
    }
    return v;
  };
  const r = {
    desconto_pct_bp: ler('desconto_pct', 10_000),
    acrescimo_pct_bp: ler('acrescimo_pct', 10_000),
    desconto_valor_centavos: ler('desconto_valor'),
    acrescimo_valor_centavos: ler('acrescimo_valor'),
  };
  if (Object.keys(erros).length) return { ok: false, erros };
  const ajuste_em = r.desconto_pct_bp + r.acrescimo_pct_bp > 0 ? 'pct' : r.desconto_valor_centavos + r.acrescimo_valor_centavos > 0 ? 'valor' : null;
  return { ok: true, ajuste: { ...r, ajuste_em } };
}

export const ROTULO_FRETE: Readonly<Record<'CIF' | 'FOB', string>> = { CIF: 'CIF', FOB: 'FOB' };
export const OPCOES_FRETE = ModalidadeFrete.options.map((valor) => ({ valor, rotulo: ROTULO_FRETE[valor] }));

/** Modalidade que a tela mostra: a escolhida ou, sem escolha, o padrão do tenant (`frete_modalidade_padrao`). */
export const freteDaTela = (escolhida: 'CIF' | 'FOB' | null, padraoDoTenant: 'CIF' | 'FOB'): 'CIF' | 'FOB' => escolhida ?? padraoDoTenant;

export interface ComplementoDoLancamento {
  vendedor_id: string;
  tabela_preco_id: string;
  /** Nulo = padrão do tenant (a API resolve). */
  frete_modalidade: 'CIF' | 'FOB' | null;
  ajuste: AjusteEntrada;
}

/** Soma à entrada já validada (`validarFormulario`) o vendedor, a tabela, o frete e o ajuste, e revalida pelo contrato. */
export function entradaCompleta(base: PedidoManualEntrada, c: ComplementoDoLancamento): PedidoManualEntrada {
  return PedidoManualEntrada.parse({ ...base, vendedor_id: c.vendedor_id || null, tabela_preco_id: c.tabela_preco_id || null, frete_modalidade: c.frete_modalidade, ...c.ajuste });
}

export interface LinhaDoResumo {
  rotulo: string;
  valor: string;
  /** Informativo (não entra na conta) ou o TOTAL em destaque. */
  tipo: 'normal' | 'informativo' | 'total';
}

const reais = (c: number): string => `R$\u00a0${formatarValorCentavos(c)}`;
/** Pontos-base com sinal e o "%": 200 → "+2,00%". */
export const textoFinanceiro = (bp: number): string => (bp === 0 ? VAZIO : `${bp > 0 ? '+' : ''}${formatarValorCentavos(bp)}%`);

/** valor × bp ÷ divisor (10 000 por padrão), meio para cima, como o domain (Manual da NF-e). */
const sobre = (valor: number, bp: number, divisor = 10_000): number => Number(dividirArredondando(BigInt(valor) * BigInt(bp), BigInt(divisor)));

/** Rótulo com o percentual efetivo: "Desconto (5,00%)"; sem valor, só "Desconto". */
function comPercentual(rotulo: string, valor: number, base: number): string {
  if (valor <= 0 || base <= 0) return rotulo;
  return `${rotulo} (${formatarValorCentavos(sobre(valor, 10_000, base))}%)`;
}

/** Linhas do Resumo, sempre calculadas: Itens − Desconto + Acréscimo = TOTAL; o financeiro é só informativo. */
export function linhasDoResumo(itens: readonly LinhaItemFormulario[], ajuste: AjusteTexto, financeiroBp: number): { linhas: LinhaDoResumo[]; totalCentavos: number; erro: string | null } {
  const subtotal = totalDoFormulario(itens).centavos;
  const lido = ajusteDoTexto(ajuste);
  const a = lido.ok ? lido.ajuste : { desconto_pct_bp: 0, acrescimo_pct_bp: 0, desconto_valor_centavos: 0, acrescimo_valor_centavos: 0, ajuste_em: null };
  const desconto = a.desconto_valor_centavos > 0 ? a.desconto_valor_centavos : sobre(subtotal, a.desconto_pct_bp);
  const acrescimo = a.acrescimo_valor_centavos > 0 ? a.acrescimo_valor_centavos : sobre(subtotal, a.acrescimo_pct_bp);
  const erro = !lido.ok ? 'Confira o desconto e o acréscimo.' : desconto > subtotal ? 'O desconto não pode passar do valor dos itens.' : null;
  const total = erro ? subtotal : subtotal - desconto + acrescimo;
  return {
    erro,
    totalCentavos: total,
    linhas: [
      { rotulo: 'Itens', valor: reais(subtotal), tipo: 'normal' },
      { rotulo: comPercentual('Desconto', erro ? 0 : desconto, subtotal), valor: desconto > 0 && !erro ? `−\u00a0${reais(desconto)}` : reais(0), tipo: 'normal' },
      { rotulo: comPercentual('Acréscimo', erro ? 0 : acrescimo, subtotal), valor: reais(erro ? 0 : acrescimo), tipo: 'normal' },
      { rotulo: 'Financeiro', valor: textoFinanceiro(financeiroBp), tipo: 'informativo' },
      { rotulo: 'Total', valor: reais(total), tipo: 'total' },
    ],
  };
}
