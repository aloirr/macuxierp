import { AJUSTE_PCT_BP_MAX, AJUSTE_PCT_BP_MIN, MAX_DIAS, MAX_PARCELAS, MAX_PARCELAS_CARTAO, classeForma, type ClasseForma } from '../contracts';
import { camposAlterados } from './carga/diferenca';
import { validarValorMinimoCondicao } from './mercos';
import { violacao, type Violacao } from './violacao';

/**
 * RN-CAD-09 (decisão de 22/11, emendada pela RN-CAD-15): a classe da forma sai do tPag (`classeForma`, contracts). Mensagens curtas e fixas:
 * nunca ecoam o valor digitado, por isso a API e a carga usam estas mesmas constantes.
 */
export const MOTIVO_FORMA_NAO_ACEITA = 'forma não aceita: use Dinheiro, PIX, Cartão ou Boleto';
export const MOTIVO_A_VISTA = 'à vista: uma única parcela com 0 dia';
export const MOTIVO_CARTAO_PRAZOS = `cartão: 1 a ${MAX_PARCELAS_CARTAO} parcelas de 0 a ${MAX_DIAS} dias`;
export const MOTIVO_PARCELAS_FORMA = 'cartão exige parcelas e as demais formas não as têm';
export const MOTIVO_BOLETO = `boleto: 1 a ${MAX_PARCELAS} parcelas de 0 a ${MAX_DIAS} dias`;
/** RN-CAD-15 */
export const MOTIVO_PRAZO_MEDIO = `Prazo médio: inteiro de 0 a ${MAX_DIAS} dias`;
/** RN-CAD-15: faixa das parcelas. */
export const MOTIVO_PRAZO_MEDIO_FAIXA = 'O prazo médio precisa ficar entre a menor e a maior parcela.';
/** RN-VEN-45 (T-0158) */
export const MOTIVO_AJUSTE_PCT = `Desc./Acrésc. (%): entre ${AJUSTE_PCT_BP_MIN / 100}% e ${AJUSTE_PCT_BP_MAX / 100}%`;
export const MOTIVO_DESCRICAO = 'descrição obrigatória';

/** RN-CAD-09: máximo de parcelas por classe da forma (à vista 1, cartão 12, boleto 24). */
export const MAX_PARCELAS_DA_CLASSE: Record<ClasseForma, number> = { a_vista: 1, cartao: MAX_PARCELAS_CARTAO, boleto: MAX_PARCELAS };

export interface EntradaCondicao {
  forma_tpag: string;
  prazos_dias?: readonly number[] | null;
  /** Legado: o domain deriva das parcelas do cartão (`derivarParcelasCartao`). */
  parcelas_cartao?: number | null;
  /** RN-CAD-15 (decisão 14 A): `completarPrazoMedio`; vazio é aceito, só o valor fora de 0..365 recusa. */
  prazo_medio_dias?: number | null;
  /** RN-CAD-15 (v0.3.18): a linha não altera parcelas nem prazo médio (muda só a forma, p.ex.): a faixa não é conferida. */
  semFaixa?: boolean;
  /** T-0158, RN-VEN-45: ajuste financeiro em pontos-base com sinal; vazio = 0. Inteiro entre -10000 e 10000. */
  ajuste_pct_bp?: number | null;
  /** RN-CAD-26 (Benchmark Mercos): valor mínimo base do pedido (sem ST/IPI) em centavos inteiros (>= 0). */
  valor_minimo_cents?: number | null;
  /** Só confere quando vem (o PATCH parcial pode não trazer). */
  descricao?: string | null;
  /** T-0112: a linha deixa a condição inativa (carga com `ativo = não`); a faixa do prazo médio não se aplica, as demais regras seguem. */
  inativa?: boolean;
}

/** `parcelas_cartao` gravado: o número de parcelas no cartão (tPag 03) e nulo nas demais formas (CHECK 0019 do banco). */
export const derivarParcelasCartao = (c: { forma_tpag: string; prazos_dias?: readonly number[] | null }): number | null => {
  const n = (c.prazos_dias ?? []).length;
  // fora de 1..12 fica nulo: quem recusa é `validarCondicaoPagamento`, no campo `prazos_dias`
  return classeForma(c.forma_tpag) === 'cartao' && n >= 1 && n <= MAX_PARCELAS_CARTAO ? n : null;
};

const diasValidos = (p: unknown): boolean => typeof p === 'number' && Number.isInteger(p) && p >= 0 && p <= MAX_DIAS;

/**
 * RN-CAD-15 e decisão 14 A (Alexandre, R-20261125-154127): prazo médio efetivo da condição. Número (inclusive 0) vale ele mesmo; vazio
 * (nulo ou ausente) vira a média simples das parcelas, arredondada meio para cima (`Math.floor(soma / n + 0.5)`); sem parcelas, `null`.
 * O resultado fica entre a menor e a maior parcela, como o Hub exige.
 */
export function prazoMedioEfetivo(prazos_dias: readonly number[] | null | undefined, prazo_medio_dias?: number | null): number | null {
  if (typeof prazo_medio_dias === 'number') return prazo_medio_dias;
  const p = prazos_dias ?? [];
  if (p.length === 0) return null;
  return Math.floor(p.reduce((a, b) => a + b, 0) / p.length + 0.5);
}

/**
 * RN-CAD-15, decisões 14 A e 17 B: preenche `prazo_medio_dias` e a marca `prazo_medio_calculado` antes de gravar.
 * - número no corpo (inclusive 0): vale o digitado e a marca é false;
 * - `null` explícito (o usuário apagou), ou criação sem o campo: o ERP calcula (`prazoMedioEfetivo`) e a marca é true;
 * - PATCH sem o campo e com parcelas no corpo: recalcula (marca true) quando a marca gravada é true ou o prazo gravado está vazio;
 *   com a marca false o digitado fica; sem parcelas no corpo o corpo volta como veio.
 * `antes` é o cadastro gravado, no PATCH.
 */
export function completarPrazoMedio<T extends { prazos_dias?: readonly number[] | null; prazo_medio_dias?: number | null }>(
  corpo: T, antes?: { prazos_dias: readonly number[]; prazo_medio_dias?: number | null; prazo_medio_calculado?: boolean | null },
): T & { prazo_medio_calculado?: boolean } {
  if (typeof corpo.prazo_medio_dias === 'number') return { ...corpo, prazo_medio_calculado: false };
  if (antes && corpo.prazo_medio_dias === undefined) {
    if (corpo.prazos_dias === undefined || corpo.prazos_dias === null) return corpo;
    const vazio = typeof antes.prazo_medio_dias !== 'number';
    if (!vazio && antes.prazo_medio_calculado !== true) return corpo; // digitado: fica
  }
  const efetivo = prazoMedioEfetivo(corpo.prazos_dias ?? antes?.prazos_dias, null);
  return efetivo === null ? corpo : { ...corpo, prazo_medio_dias: efetivo, prazo_medio_calculado: true };
}

/** RN-CAD-15 (completa a RN-CAD-09): código, descrição, parcelas uma a uma e prazo médio (decisão 14 A); à vista = parcelas [0] e prazo médio 0. */
export function validarCondicaoPagamento(c: EntradaCondicao): Violacao[] {
  const prazos = c.prazos_dias ?? [];
  const parcelas = c.parcelas_cartao ?? null;
  const classe = classeForma(c.forma_tpag);
  if (classe === null) return [violacao('RN-CAD-09', 'forma_tpag', MOTIVO_FORMA_NAO_ACEITA)];
  const erros: Violacao[] = [];
  if (c.descricao !== undefined && (c.descricao === null || c.descricao.trim() === '')) erros.push(violacao('RN-CAD-15', 'descricao', MOTIVO_DESCRICAO));
  const medio = c.prazo_medio_dias;
  if (medio !== undefined && medio !== null && !diasValidos(medio)) erros.push(violacao('RN-CAD-15', 'prazo_medio_dias', MOTIVO_PRAZO_MEDIO));
  const ajuste = c.ajuste_pct_bp;
  if (ajuste !== undefined && ajuste !== null && !(Number.isInteger(ajuste) && ajuste >= AJUSTE_PCT_BP_MIN && ajuste <= AJUSTE_PCT_BP_MAX)) erros.push(violacao('RN-VEN-45', 'ajuste_pct_bp', MOTIVO_AJUSTE_PCT));
  erros.push(...validarValorMinimoCondicao(c.valor_minimo_cents));
  switch (classe) {
    case 'a_vista':
      if (parcelas !== null || prazos.length !== 1 || prazos[0] !== 0) erros.push(violacao('RN-CAD-15', 'prazos_dias', MOTIVO_A_VISTA));
      break;
    case 'cartao':
      if (prazos.length < 1 || prazos.length > MAX_PARCELAS_DA_CLASSE.cartao || !prazos.every(diasValidos)) erros.push(violacao('RN-CAD-09', 'prazos_dias', MOTIVO_CARTAO_PRAZOS));
      else if (parcelas !== null && parcelas !== prazos.length) erros.push(violacao('RN-CAD-09', 'parcelas_cartao', MOTIVO_CARTAO_PRAZOS));
      break;
    case 'boleto':
      if (parcelas !== null) erros.push(violacao('RN-CAD-09', 'parcelas_cartao', MOTIVO_BOLETO));
      else if (prazos.length < 1 || prazos.length > MAX_PARCELAS_DA_CLASSE.boleto || !prazos.every(diasValidos)) erros.push(violacao('RN-CAD-09', 'prazos_dias', MOTIVO_BOLETO));
      break;
  }
  // RN-CAD-15: faixa das parcelas (só com parcelas válidas); quem inativa não é recusado por ela
  if (!c.inativa && !c.semFaixa && typeof medio === 'number' && diasValidos(medio) && !erros.some((e) => e.campo === 'prazos_dias' || e.campo === 'parcelas_cartao')
    && prazoMedioForaDaFaixa(prazos, medio)) erros.push(violacao('RN-CAD-15', 'prazo_medio_dias', MOTIVO_PRAZO_MEDIO_FAIXA));
  return erros;
}

/**
 * Grava `parcelas_cartao` derivada dos prazos na criação e no PATCH que muda a forma ou os prazos (o legado `parcelas_cartao` do corpo é
 * ignorado). `antes` é o cadastro gravado, no PATCH; sem mudança de forma nem de prazos o corpo volta como veio.
 */
export function completarParcelasCartao<T extends { forma_tpag?: string; prazos_dias?: readonly number[] | null }>(
  corpo: T, antes?: { forma_tpag: string; prazos_dias: readonly number[] },
): T & { parcelas_cartao?: number | null } {
  if (antes && corpo.forma_tpag === undefined && corpo.prazos_dias === undefined) return corpo;
  const mesclado = { forma_tpag: corpo.forma_tpag ?? antes?.forma_tpag ?? '', prazos_dias: corpo.prazos_dias ?? antes?.prazos_dias ?? [] };
  return { ...corpo, parcelas_cartao: derivarParcelasCartao(mesclado) };
}

/** RN-CAD-15: o prazo médio está fora da faixa [menor parcela, maior parcela]? Sem parcelas ou sem prazo médio, não. */
export function prazoMedioForaDaFaixa(prazos_dias: readonly number[] | null | undefined, prazo_medio_dias: number | null | undefined): boolean {
  const p = prazos_dias ?? [];
  return typeof prazo_medio_dias === 'number' && p.length > 0 && (prazo_medio_dias < Math.min(...p) || prazo_medio_dias > Math.max(...p));
}

export type DecisaoPrazoMedio = { acao: 'nenhuma' } | { acao: 'completar' | 'corrigir'; antes: number | null; depois: number };

/**
 * RN-CAD-15 (v0.3.18, D1 A): decide a rotina `completarPrazosMedios`. Prazo médio nulo = completar; fora da faixa das parcelas = corrigir;
 * nos dois casos o valor novo é a média das parcelas (`prazoMedioEfetivo`, sempre dentro da faixa) e a marca fica `prazo_medio_calculado = true`.
 * Dentro da faixa, ou sem parcelas, nada muda (idempotente).
 */
export function decidirPrazoMedioGravado(c: { prazos_dias?: readonly number[] | null; prazo_medio_dias?: number | null }): DecisaoPrazoMedio {
  const efetivo = prazoMedioEfetivo(c.prazos_dias, null);
  if (efetivo === null) return { acao: 'nenhuma' };
  const atual = typeof c.prazo_medio_dias === 'number' ? c.prazo_medio_dias : null;
  if (atual === null) return { acao: 'completar', antes: null, depois: efetivo };
  return prazoMedioForaDaFaixa(c.prazos_dias, atual) ? { acao: 'corrigir', antes: atual, depois: efetivo } : { acao: 'nenhuma' };
}

/**
 * RN-CAD-16: o cliente com prazo médio `m` usa a condição (fora cartão, tPag 03) se `prazo da condição <= m`. Ao mudar a condição de
 * `antes` (nulo = incompleta, ninguém a usava) para `depois`, são afetados os clientes com `de <= m < ate` (`ate` nulo = sem teto).
 * Devolve `null` para o cartão, que não depende do prazo médio do cliente.
 */
export function faixaClientesAfetados(forma_tpag: string, antes: number | null, depois: number): { de: number; ate: number | null } | null {
  if (classeForma(forma_tpag) === 'cartao') return null;
  if (antes === null) return { de: depois, ate: null };
  return { de: Math.min(antes, depois), ate: Math.max(antes, depois) };
}

/**
 * RN-CAD-15 (v0.3.18): a faixa do prazo médio só se confere quando a condição continua ativa e muda parcelas ou prazo médio, ou quando é
 * reativada (a gravada inativa que volta). Mudar só a forma, ou inativar, nunca é recusado pela faixa. Única para a carga e para o PATCH.
 */
export function faixaSeAplica(p: { gravada: Readonly<Record<string, unknown>>; nova: Readonly<Record<string, unknown>> }): boolean {
  if (p.nova.inativo === true) return false;
  if (p.gravada.inativo === true) return true;
  return camposAlterados(p.nova, p.gravada).some((k) => k === 'prazos_dias' || k === 'prazo_medio_dias');
}
