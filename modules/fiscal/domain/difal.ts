/**
 * DIFAL — Diferencial de Alíquotas do ICMS para consumidor final não contribuinte em operação interestadual
 * (RN-FIS-06, T-0128; EC 87/2015, LC 190/2022, ADI 5464 do STF).
 *
 * Regras puras, 100% em inteiros (centavos e pontos-base `0..10000`, sem float), com arredondamento meio-para-cima
 * do Manual da NF-e (`dinheiro.ts`, RN-CORE-03).
 *
 * Aplicabilidade:
 *  - Exclusivamente em operação interestadual (`ufOrigem !== ufDestino`);
 *  - Destinatário consumidor final não contribuinte do ICMS (`consumidorFinal === true` e `indIEDest === 9`);
 *  - Emitente no Regime Normal (`crt === 2` ou `crt === 3`); Simples Nacional (`crt === 1` ou `crt === 4`) tem
 *    cobrança suspensa pela ADI 5464 do STF e retorna `aplicavel: false` com motivo explícito.
 *  - Partilha desde 2019 (art. 99 ADCT / EC 87/2015): 100% UF de destino (`pICMSInterPart = 100%`), 0% UF de origem.
 */
import type { Crt } from '../contracts';
import { aplicarPercentual, divArredonda } from './dinheiro';

/** UFs das regiões Sul e Sudeste, exceto Espírito Santo (Resolução Senado 22/1989). */
const UFS_SUL_SUDESTE_EXCETO_ES = new Set(['SP', 'RJ', 'MG', 'PR', 'SC', 'RS']);
/** Origens de mercadoria importada sujeitas à alíquota interestadual de 4% (Resolução Senado 13/2012). */
const ORIGENS_IMPORTADAS = new Set(['1', '2', '3', '8']);

/** Percentual de partilha para a UF de destino desde 2019: 100,00% (10.000 bps / 1.000.000 escala 4). */
export const PARTILHA_DESTINO_BPS = 10_000;
export const PARTILHA_DESTINO_ESCALA4 = 1_000_000;

export type MotivoNaoAplicavelDifal =
  | 'operacao_interna'
  | 'destinatario_nao_elegivel'
  | 'simples_nacional_adi_5464';

export interface EntradaDifal {
  ufOrigem: string;
  ufDestino: string;
  /** Indicador da IE do destinatário (1 = contribuinte, 2 = isento, 9 = não contribuinte). */
  indIEDest: 1 | 2 | 9 | '1' | '2' | '9';
  consumidorFinal: boolean;
  /** CRT da filial emissora: 1/4 Simples Nacional/MEI (ADI 5464); 2/3 Regime Normal. */
  crt: Crt;
  /** Base de cálculo da operação em centavos (vProd + frete + seguro + outras − desconto + IPI). */
  baseCalculoCents: number;
  /** Origem da mercadoria ('0'..'8'); origens 1, 2, 3 e 8 aplicam pICMSInter = 4%. Padrão: '0'. */
  origemMercadoria?: string;
  /** Alíquota interestadual em bps (400 = 4%, 700 = 7%, 1200 = 12%). Se omitida, derivada pelas UFs e origem. */
  pICMSInterBps?: number;
  /** Alíquota interna da UF de destino em bps (0..10000; ex.: 1800 = 18%, 2000 = 20%). */
  pICMSUFDestBps: number;
  /** Alíquota do FCP da UF de destino em bps (0..200; 0% a 2%). Padrão: 0. */
  pFCPUFDestBps?: number;
  /** Modo de cálculo: `false` (padrão LC 190/2022) = base única por fora; `true` = base dupla por dentro. */
  baseDupla?: boolean;
}

export interface ResultadoDifal {
  readonly aplicavel: boolean;
  readonly motivo?: MotivoNaoAplicavelDifal;
  readonly baseDupla: boolean;
  readonly vBCUFDest: number;
  readonly vBCFCPUFDest: number;
  readonly pFCPUFDestBps: number;
  readonly pICMSUFDestBps: number;
  readonly pICMSInterBps: number;
  readonly pICMSInterPartBps: number;
  readonly vFCPUFDest: number;
  readonly vICMSUFDest: number;
  readonly vICMSUFRemet: number;
}

/**
 * RN-FIS-06: determina `pICMSInter` em pontos-base (400 = 4%, 700 = 7%, 1200 = 12%):
 *  - 4% para mercadoria importada (origens 1, 2, 3 e 8 — Resolução Senado 13/2012);
 *  - 7% de Sul/Sudeste (exceto ES) para Norte, Nordeste, Centro-Oeste e ES (Resolução Senado 22/1989);
 *  - 12% nas demais operações interestaduais.
 */
export function aliquotaInterestadualDifalBps(
  ufOrigem: string,
  ufDestino: string,
  origemMercadoria = '0',
): 400 | 700 | 1200 {
  if (ORIGENS_IMPORTADAS.has(origemMercadoria)) return 400;
  const orig = ufOrigem.toUpperCase();
  const dest = ufDestino.toUpperCase();
  if (UFS_SUL_SUDESTE_EXCETO_ES.has(orig) && !UFS_SUL_SUDESTE_EXCETO_ES.has(dest)) return 700;
  return 1200;
}

function resultadoNaoAplicavel(motivo: MotivoNaoAplicavelDifal, baseDupla: boolean): ResultadoDifal {
  return {
    aplicavel: false,
    motivo,
    baseDupla,
    vBCUFDest: 0,
    vBCFCPUFDest: 0,
    pFCPUFDestBps: 0,
    pICMSUFDestBps: 0,
    pICMSInterBps: 0,
    pICMSInterPartBps: PARTILHA_DESTINO_BPS,
    vFCPUFDest: 0,
    vICMSUFDest: 0,
    vICMSUFRemet: 0,
  };
}

/**
 * RN-FIS-06 (EC 87/2015, LC 190/2022, ADI 5464): calcula o DIFAL e o FCP da UF de destino em centavos inteiros.
 */
export function calcularDifal(e: EntradaDifal): ResultadoDifal {
  const baseDupla = e.baseDupla ?? false;
  const orig = e.ufOrigem.toUpperCase();
  const dest = e.ufDestino.toUpperCase();

  if (orig === dest) return resultadoNaoAplicavel('operacao_interna', baseDupla);
  if (!e.consumidorFinal || Number(e.indIEDest) !== 9) return resultadoNaoAplicavel('destinatario_nao_elegivel', baseDupla);
  if (e.crt === 1 || e.crt === 4) return resultadoNaoAplicavel('simples_nacional_adi_5464', baseDupla);

  const base = Math.max(0, Math.trunc(e.baseCalculoCents));
  const pICMSInterBps = e.pICMSInterBps ?? aliquotaInterestadualDifalBps(orig, dest, e.origemMercadoria ?? '0');
  const pICMSUFDestBps = Math.max(0, Math.min(10_000, Math.trunc(e.pICMSUFDestBps)));
  const pFCPUFDestBps = Math.max(0, Math.min(200, Math.trunc(e.pFCPUFDestBps ?? 0)));

  if (!baseDupla) {
    // Base única (por fora — padrão LC 190/2022):
    // vBCUFDest = base da operação; vFCPUFDest = vBCUFDest × pFCPUFDest;
    // vICMSUFDest = vBCUFDest × max(0, pICMSUFDest − pICMSInter) × 100%.
    const vBCUFDest = base;
    const vBCFCPUFDest = pFCPUFDestBps > 0 ? vBCUFDest : 0;
    const vFCPUFDest = pFCPUFDestBps > 0 ? aplicarPercentual(vBCFCPUFDest, pFCPUFDestBps * 100) : 0;
    const difBps = pICMSUFDestBps > pICMSInterBps ? pICMSUFDestBps - pICMSInterBps : 0;
    const vICMSUFDest = difBps > 0 ? aplicarPercentual(vBCUFDest, difBps * 100) : 0;
    return {
      aplicavel: true,
      baseDupla: false,
      vBCUFDest,
      vBCFCPUFDest,
      pFCPUFDestBps,
      pICMSUFDestBps,
      pICMSInterBps,
      pICMSInterPartBps: PARTILHA_DESTINO_BPS,
      vFCPUFDest,
      vICMSUFDest,
      vICMSUFRemet: 0,
    };
  }

  // Base dupla (por dentro — LC 190/2022 art. 13 §1º-A / Convênio ICMS 153/2015):
  // 1) Retira o ICMS interestadual da operação: baseLiquida = base − (base × pICMSInter)
  // 2) Incorpora a alíquota interna do destino (ICMS + FCP): vBCUFDest = baseLiquida / (1 − pICMSUFDest − pFCPUFDest)
  // 3) vICMSUFDest = max(0, vBCUFDest × pICMSUFDest − vICMSOrigem); vFCPUFDest = vBCUFDest × pFCPUFDest.
  const vICMSOrigem = aplicarPercentual(base, pICMSInterBps * 100);
  const baseLiquida = Math.max(0, base - vICMSOrigem);
  const aliqTotalDestBps = pICMSUFDestBps + pFCPUFDestBps;
  const vBCUFDest =
    aliqTotalDestBps < 10_000
      ? Number(divArredonda(BigInt(baseLiquida) * 10_000n, BigInt(10_000 - aliqTotalDestBps)))
      : base;
  const vBCFCPUFDest = pFCPUFDestBps > 0 ? vBCUFDest : 0;
  const vFCPUFDest = pFCPUFDestBps > 0 ? aplicarPercentual(vBCFCPUFDest, pFCPUFDestBps * 100) : 0;
  const vICMSUFDest =
    pICMSUFDestBps <= pICMSInterBps
      ? 0
      : Math.max(0, aplicarPercentual(vBCUFDest, pICMSUFDestBps * 100) - vICMSOrigem);

  return {
    aplicavel: true,
    baseDupla: true,
    vBCUFDest,
    vBCFCPUFDest,
    pFCPUFDestBps,
    pICMSUFDestBps,
    pICMSInterBps,
    pICMSInterPartBps: PARTILHA_DESTINO_BPS,
    vFCPUFDest,
    vICMSUFDest,
    vICMSUFRemet: 0,
  };
}
