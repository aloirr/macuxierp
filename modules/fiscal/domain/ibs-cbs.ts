import type {
  GCredPres,
  GCredPresOper,
  GDif,
  GIbsCbsMono,
  IbsCbsGrupo,
  IsItem,
  ItemCalculo,
  RegraTributaria,
} from '../contracts';
import {
  aplicarPercentual,
  BASE_PERCENTUAL,
  divArredonda,
  numeradorPercentual,
  numeradorPorUnidade,
  valorOperacao,
  type ModoArredondamento,
} from './dinheiro';
import type { CodigoErroCalculo } from './erros';

/**
 * IBS, CBS e IS na NF-e (RF-FIS-03, RN-FIS-03, RN-FIS-08, ADR 0032). Fonte: NT 2025.002-RTC (PL_010g:
 * grupos IBSCBS/gIBSCBS, gDif, gIBSCBSMono, gCredPresOper [ZFM/ALC] e gIS), LC 214/2025 e Calculadora RTC da RFB.
 * A versão da NT vem da regra (`versao_nt_rtc`) e é devolvida no resultado; sem ela o cálculo é recusado.
 */

/** Modo do IBS/CBS/IS (decisão de 22/11/2026): meio-para-par, igual à Calculadora RTC. Os demais tributos seguem meio para cima (RN-CORE-03). */
export const MODO_RTC: ModoArredondamento = 'meio_para_par';

const BASE_BP = 10_000n;

/** CST de IBS/CBS (tabela oficial v1.60) com valor calculado: tributação integral/uniforme (000, 010) e com redução de alíquota (011, 200). */
const CST_SEM_REDUCAO = ['000', '010'];
const CST_COM_REDUCAO = ['011', '200'];
/** CST de diferimento (T-0228, ADR 0032): 510 (diferimento integral/parcial) e 515 (diferimento com redução de alíquota). */
const CST_DIFERIMENTO = ['510', '515'];
/** CST de tributação monofásica ad rem (T-0228, ADR 0032, LC 214/2025). */
const CST_MONOFASICA = ['620'];
/** Sem valor (grupo só com CST e cClassTrib, podendo levar gCredPresOper em ZFM/ALC): isenção (400), imunidade/não incidência (410) e suspensão (550). */
const CST_SEM_VALOR = ['400', '410', '550'];
/** Total (a regra de cada CST do IS): só o 000 tributa; 100..600 saem sem valor (500 = alíquota zero). */
const CST_IS_SEM_VALOR = ['100', '200', '300', '400', '500', '600'];

type Falha = { ok: false; codigo: CodigoErroCalculo; mensagem: string };
export type ResultadoIbsCbs =
  | {
      ok: true;
      ibs_cbs: IbsCbsGrupo;
      versao_nt_rtc: string;
      v_bc: number;
      v_ibs_uf: number;
      v_ibs_mun: number;
      v_ibs: number;
      v_cbs: number;
      v_dif_ibs_uf?: number;
      v_dif_ibs_mun?: number;
      v_dif_cbs?: number;
      v_cred_pres_ibs?: number;
      v_cred_pres_cbs?: number;
      v_ibs_mono?: number;
      v_cbs_mono?: number;
    }
  | Falha;
export type ResultadoIs = { ok: true; is: IsItem; versao_nt_rtc: string; v_is: number } | Falha;

/** pAliqEfet (4 casas) = alíquota × (100% − redução), no modo do IBS/CBS (meio-para-par, como a calculadora). */
export function aliquotaEfetiva(aliquota: number, reducao: number, modo: ModoArredondamento = MODO_RTC): number {
  return Number(divArredonda(BigInt(aliquota) * (BASE_PERCENTUAL - BigInt(reducao)), BASE_PERCENTUAL, modo));
}

/**
 * RN-FIS-08 / ADR 0032: diferimento puro de IBS ou CBS (`gDif`) em inteiros.
 * - `p_dif_bp`: percentual de diferimento em pontos-base (`0..10000`, 10000 = 100,00%);
 * - `v_dif_centavos = arredondar(valorBrutoCentavos × p_dif_bp ÷ 10000, modo)` (padrão meio-para-par);
 * - `v_dev_trib_centavos = valorBrutoCentavos − v_dif_centavos` (invariante exata: `v_dif + v_dev_trib === valorBruto`).
 */
export function calcularDiferimentoRtc(
  valorBrutoCentavos: number,
  pDifBp: number,
  modo: ModoArredondamento = MODO_RTC,
): GDif {
  if (!Number.isSafeInteger(valorBrutoCentavos) || valorBrutoCentavos < 0) {
    throw new RangeError('RN-FIS-08: valorBrutoCentavos do diferimento deve ser inteiro não negativo.');
  }
  if (!Number.isSafeInteger(pDifBp) || pDifBp < 0 || pDifBp > 10_000) {
    throw new RangeError('RN-FIS-08: pDifBp do diferimento deve estar entre 0 e 10000 pontos-base.');
  }
  const vDif = Number(divArredonda(BigInt(valorBrutoCentavos) * BigInt(pDifBp), BASE_BP, modo));
  const vDevTrib = valorBrutoCentavos - vDif;
  return {
    p_dif_bp: pDifBp,
    p_dif: pDifBp * 100,
    v_dif_centavos: vDif,
    v_dev_trib_centavos: vDevTrib,
  };
}

export interface EntradaCreditoPresumidoZfmRtc {
  readonly v_bc_centavos: number;
  readonly c_cred_pres: string;
  readonly p_cred_pres_ibs_bp?: number | null;
  readonly p_cred_pres_cbs_bp?: number | null;
  readonly condicao_suspensiva?: boolean;
  readonly modo?: ModoArredondamento;
}

export interface ResultadoCreditoPresumidoZfmRtc {
  readonly g_cred_pres_oper: GCredPresOper;
  readonly v_cred_pres_ibs: number;
  readonly v_cred_pres_cbs: number;
}

/**
 * RN-FIS-08 / ADR 0032: cálculo puro do crédito presumido ZFM/ALC (`gCredPresOper` → `gIBSCredPres` / `gCBSCredPres`)
 * em centavos inteiros e pontos-base (`0..10000`), sem float, com arredondamento meio-para-par (RN-FIS-03).
 */
export function calcularCreditoPresumidoZfmRtc(e: EntradaCreditoPresumidoZfmRtc): ResultadoCreditoPresumidoZfmRtc {
  if (!Number.isSafeInteger(e.v_bc_centavos) || e.v_bc_centavos < 0) {
    throw new RangeError('RN-FIS-08: v_bc_centavos do crédito presumido deve ser inteiro não negativo.');
  }
  if (!/^\d{2}$/.test(e.c_cred_pres)) {
    throw new RangeError('RN-FIS-08: c_cred_pres deve ter exatamente 2 dígitos numéricos (TcCredPres).');
  }
  const modo = e.modo ?? MODO_RTC;
  const condSus = e.condicao_suspensiva === true;
  const montar = (bp: number | null | undefined): { grupo?: GCredPres; valor: number } => {
    if (bp === null || bp === undefined) return { valor: 0 };
    if (!Number.isSafeInteger(bp) || bp < 0 || bp > 10_000) {
      throw new RangeError('RN-FIS-08: alíquota de crédito presumido deve estar entre 0 e 10000 pontos-base.');
    }
    const valor = Number(divArredonda(BigInt(e.v_bc_centavos) * BigInt(bp), BASE_BP, modo));
    return {
      valor,
      grupo: {
        p_cred_pres_bp: bp,
        p_cred_pres: bp * 100,
        ...(condSus ? { v_cred_pres_cond_sus: valor } : { v_cred_pres: valor }),
      },
    };
  };
  const ibs = montar(e.p_cred_pres_ibs_bp);
  const cbs = montar(e.p_cred_pres_cbs_bp);
  if (!ibs.grupo && !cbs.grupo) {
    throw new RangeError('RN-FIS-08: informe ao menos p_cred_pres_ibs_bp ou p_cred_pres_cbs_bp.');
  }
  return {
    v_cred_pres_ibs: ibs.valor,
    v_cred_pres_cbs: cbs.valor,
    g_cred_pres_oper: {
      v_bc_cred_pres: e.v_bc_centavos,
      c_cred_pres: e.c_cred_pres,
      ...(ibs.grupo ? { g_ibs_cred_pres: ibs.grupo } : {}),
      ...(cbs.grupo ? { g_cbs_cred_pres: cbs.grupo } : {}),
    },
  };
}

export interface EntradaMonofasiaIbsCbs {
  /** Quantidade tributável em inteiros de escala 4 (`10000 = 1,0000` unidade). */
  readonly quantidade_escala4: number;
  /** Alíquota ad rem do IBS em décimos de milésimo de real por unidade (`×10^4`, ex.: R$ 1,2500 = 12500). */
  readonly ad_rem_ibs_escala4?: number | null;
  /** Alíquota ad rem da CBS em décimos de milésimo de real por unidade (`×10^4`, ex.: R$ 0,7500 = 7500). */
  readonly ad_rem_cbs_escala4?: number | null;
  readonly modo?: ModoArredondamento;
}

export interface ResultadoMonofasiaIbsCbs {
  readonly g_ibs_cbs_mono: GIbsCbsMono;
  readonly v_ibs_mono: number;
  readonly v_cbs_mono: number;
}

/**
 * RN-FIS-08 / ADR 0032: tributação monofásica ad rem (`gIBSCBSMono`, CST `620`, LC 214/2025).
 * Aritmética 100% inteira sem float: `quantidade_escala4 × ad_rem_escala4 ÷ 1_000_000`, arredondamento meio-para-par.
 */
export function calcularMonofasiaIbsCbs(e: EntradaMonofasiaIbsCbs): ResultadoMonofasiaIbsCbs {
  if (!Number.isSafeInteger(e.quantidade_escala4) || e.quantidade_escala4 < 0) {
    throw new RangeError('RN-FIS-08: quantidade_escala4 da monofasia deve ser inteiro não negativo.');
  }
  const hasIbs = e.ad_rem_ibs_escala4 !== null && e.ad_rem_ibs_escala4 !== undefined;
  const hasCbs = e.ad_rem_cbs_escala4 !== null && e.ad_rem_cbs_escala4 !== undefined;
  if (!hasIbs && !hasCbs) {
    throw new RangeError('RN-FIS-08: monofasia exige ad_rem_ibs_escala4 e/ou ad_rem_cbs_escala4.');
  }
  const modo = e.modo ?? MODO_RTC;
  const calc = (adRem: number | null | undefined): number => {
    if (adRem === null || adRem === undefined) return 0;
    if (!Number.isSafeInteger(adRem) || adRem < 0) {
      throw new RangeError('RN-FIS-08: alíquota ad rem deve ser inteiro não negativo em escala 4.');
    }
    return Number(divArredonda(BigInt(e.quantidade_escala4) * BigInt(adRem), BASE_PERCENTUAL, modo));
  };
  const vIbsMono = calc(e.ad_rem_ibs_escala4);
  const vCbsMono = calc(e.ad_rem_cbs_escala4);
  return {
    v_ibs_mono: vIbsMono,
    v_cbs_mono: vCbsMono,
    g_ibs_cbs_mono: {
      q_bc_mono_escala4: e.quantidade_escala4,
      ...(hasIbs ? { ad_rem_ibs_escala4: e.ad_rem_ibs_escala4! } : {}),
      v_ibs_mono: vIbsMono,
      ...(hasCbs ? { ad_rem_cbs_escala4: e.ad_rem_cbs_escala4! } : {}),
      v_cbs_mono: vCbsMono,
    },
  };
}

/**
 * Cabeçalho comum das regras de IBS/CBS e de IS (RN-FIS-03): CST e cClassTrib preenchidos, versão da NT informada e cClassTrib que começa com o CST
 * (os 3 primeiros dígitos são o CST, como na tabela oficial). A existência do cClassTrib na tabela é conferida no cadastro da regra, não aqui.
 * Devolve a falha, ou null quando está tudo certo.
 */
export function validarCabecalhoRtc(r: RegraTributaria, rotulo: 'IBS/CBS' | 'IS', cst: string | null, classe: string | null): Falha | null {
  const nomes = rotulo === 'IS' ? 'cst_is e c_class_trib_is' : 'cst_ibs_cbs e c_class_trib';
  if (cst === null || classe === null) return { ok: false, codigo: 'REGRA_INCOMPLETA', mensagem: `A regra ${r.id} (${rotulo}) exige ${nomes}.` };
  if (r.versao_nt_rtc === null) return { ok: false, codigo: 'REGRA_INCOMPLETA', mensagem: `A regra ${r.id} (${rotulo}) não informa a versão da NT 2025.002-RTC (RN-FIS-03).` };
  if (classe.slice(0, 3) !== cst) return { ok: false, codigo: 'REGRA_INCOMPLETA', mensagem: `O cClassTrib ${classe} (${rotulo}) da regra ${r.id} não pertence ao CST ${cst} (os 3 primeiros dígitos são o CST).` };
  return null;
}

export interface ContextoIbsCbs {
  item: ItemCalculo;
  regra: RegraTributaria;
  /** Data de emissão AAAA-MM-DD: decide quais componentes entram na vBC (ICMS e afins só de 2026 a 2032; IS só a partir de 2027). */
  data_emissao: string;
  v_icms: number;
  v_fcp: number;
  v_pis: number;
  v_cofins: number;
  /** vIS do item (integra a BC só a partir de 2027). */
  v_is: number;
  modo?: ModoArredondamento;
}

/**
 * vBC do IBS/CBS (fórmula e fonte no cabeçalho de contracts/index.ts). Tudo em centavos inteiros: a soma é exata e há um único arredondamento (o
 * dos próprios componentes, já em centavos). O vIPI não entra.
 */
export function baseIbsCbs(item: ItemCalculo, v: Pick<ContextoIbsCbs, 'v_icms' | 'v_fcp' | 'v_pis' | 'v_cofins' | 'v_is' | 'data_emissao'>): number {
  const ano = Number(v.data_emissao.slice(0, 4));
  const transicaoIcms = ano >= 2026 && ano <= 2032;
  const icms = transicaoIcms ? v.v_icms + item.v_icms_uf_dest + v.v_fcp + item.v_fcp_uf_dest + item.v_icms_mono : 0;
  const is = ano >= 2027 ? v.v_is : 0;
  return valorOperacao(item) + item.v_ii + is - v.v_pis - v.v_cofins - icms - item.v_issqn;
}

/** Resolve crédito presumido ZFM/ALC opcional da regra (`gCredPresOper`). */
function resolverCreditoPresumido(
  r: RegraTributaria,
  baseCentavos: number,
  modo: ModoArredondamento,
): { ok: true; resultado?: ResultadoCreditoPresumidoZfmRtc } | Falha {
  const temAlgum = r.c_cred_pres !== null || r.p_cred_pres_ibs_bp !== null || r.p_cred_pres_cbs_bp !== null;
  if (!temAlgum) return { ok: true };
  if (r.c_cred_pres === null || (r.p_cred_pres_ibs_bp === null && r.p_cred_pres_cbs_bp === null)) {
    return {
      ok: false,
      codigo: 'REGRA_INCOMPLETA',
      mensagem: `A regra ${r.id} (crédito presumido ZFM/ALC) exige c_cred_pres e ao menos p_cred_pres_ibs_bp ou p_cred_pres_cbs_bp.`,
    };
  }
  return {
    ok: true,
    resultado: calcularCreditoPresumidoZfmRtc({
      v_bc_centavos: baseCentavos,
      c_cred_pres: r.c_cred_pres,
      p_cred_pres_ibs_bp: r.p_cred_pres_ibs_bp,
      p_cred_pres_cbs_bp: r.p_cred_pres_cbs_bp,
      condicao_suspensiva: r.cred_pres_cond_sus,
      modo,
    }),
  };
}

/**
 * RF-FIS-03 / RN-FIS-03 / RN-FIS-08 (ADR 0032): IBS UF, IBS Mun e CBS do item, no leiaute da NT 2025.002-RTC.
 * - CST 000/010: tributação integral (sem redução);
 * - CST 011/200: tributação com redução de alíquota (`gRed`);
 * - CST 400/410/550: sem valor destacado (com suporte a `gCredPresOper` ZFM/ALC);
 * - CST 510/515: diferimento (`gDif`, sendo 515 com `gRed` + `gDif`);
 * - CST 620: tributação monofásica ad rem (`gIBSCBSMono`);
 * - Demais CSTs (220, 221, 222, 8xx): recusados (`CODIGO_NAO_SUPORTADO`).
 */
export function calcularIbsCbsItem(c: ContextoIbsCbs): ResultadoIbsCbs {
  const r = c.regra;
  const modo = c.modo ?? MODO_RTC;
  const falha = (codigo: CodigoErroCalculo, mensagem: string): Falha => ({ ok: false, codigo, mensagem });
  const { cst_ibs_cbs: cst, c_class_trib: classe } = r;
  const cab = validarCabecalhoRtc(r, 'IBS/CBS', cst, classe);
  if (cab) return cab;
  if (cst === null || classe === null || r.versao_nt_rtc === null) return falha('REGRA_INCOMPLETA', `A regra ${r.id} (IBS/CBS) está incompleta.`);
  const versao_nt_rtc = r.versao_nt_rtc;

  // CST sem valor (400, 410, 550) — pode carregar crédito presumido ZFM/ALC (gCredPresOper)
  if (CST_SEM_VALOR.includes(cst)) {
    const baseOp = valorOperacao(c.item);
    if (baseOp < 0 && (r.c_cred_pres !== null || r.p_cred_pres_ibs_bp !== null || r.p_cred_pres_cbs_bp !== null)) {
      return falha('BASE_NEGATIVA', 'A base de crédito presumido IBS/CBS ficou negativa.');
    }
    const cp = resolverCreditoPresumido(r, Math.max(0, baseOp), modo);
    if (!cp.ok) return cp;
    return {
      ok: true,
      ibs_cbs: {
        cst,
        c_class_trib: classe,
        ...(cp.resultado ? { g_cred_pres_oper: cp.resultado.g_cred_pres_oper } : {}),
      },
      versao_nt_rtc,
      v_bc: 0,
      v_ibs_uf: 0,
      v_ibs_mun: 0,
      v_ibs: 0,
      v_cbs: 0,
      ...(cp.resultado ? { v_cred_pres_ibs: cp.resultado.v_cred_pres_ibs, v_cred_pres_cbs: cp.resultado.v_cred_pres_cbs } : {}),
    };
  }

  // CST 620: Tributação Monofásica ad rem (gIBSCBSMono, T-0228 / ADR 0032)
  if (CST_MONOFASICA.includes(cst)) {
    if (r.ad_rem_ibs_escala4 === null && r.ad_rem_cbs_escala4 === null) {
      return falha('REGRA_INCOMPLETA', `A regra ${r.id} (CST 620 monofásica) exige ad_rem_ibs_escala4 e/ou ad_rem_cbs_escala4.`);
    }
    const qEscala4 = Math.round(c.item.quantidade * 10_000);
    const mono = calcularMonofasiaIbsCbs({
      quantidade_escala4: qEscala4,
      ad_rem_ibs_escala4: r.ad_rem_ibs_escala4,
      ad_rem_cbs_escala4: r.ad_rem_cbs_escala4,
      modo,
    });
    return {
      ok: true,
      ibs_cbs: {
        cst,
        c_class_trib: classe,
        g_ibs_cbs_mono: mono.g_ibs_cbs_mono,
      },
      versao_nt_rtc,
      v_bc: 0,
      v_ibs_uf: 0,
      v_ibs_mun: 0,
      v_ibs: 0,
      v_cbs: 0,
      v_ibs_mono: mono.v_ibs_mono,
      v_cbs_mono: mono.v_cbs_mono,
    };
  }

  const difere = CST_DIFERIMENTO.includes(cst);
  const reduz = CST_COM_REDUCAO.includes(cst) || cst === '515';
  const integral = CST_SEM_REDUCAO.includes(cst);
  if (!integral && !reduz && !difere) {
    return falha('CODIGO_NAO_SUPORTADO', `O CST ${cst} de IBS/CBS ainda não é calculado pelo motor (suportados: 000, 010, 011, 200, 400, 410, 510, 515, 550 e 620).`);
  }
  if (r.p_ibs_uf === null || r.p_ibs_mun === null || r.p_cbs === null) {
    return falha('REGRA_INCOMPLETA', `A regra ${r.id} (CST ${cst}) exige p_ibs_uf, p_ibs_mun e p_cbs.`);
  }
  if (reduz && (r.p_red_ibs === null || r.p_red_cbs === null)) {
    return falha('REGRA_INCOMPLETA', `A regra ${r.id} (CST ${cst}) exige p_red_ibs e p_red_cbs.`);
  }
  if (!reduz && ((r.p_red_ibs ?? 0) > 0 || (r.p_red_cbs ?? 0) > 0)) {
    return falha('REGRA_INCOMPLETA', `O CST ${cst} é sem redução de alíquota, mas a regra ${r.id} traz p_red_ibs/p_red_cbs.`);
  }
  if (difere && (r.p_dif_ibs_bp === null || r.p_dif_cbs_bp === null)) {
    return falha('REGRA_INCOMPLETA', `A regra ${r.id} (CST ${cst} diferimento) exige p_dif_ibs_bp e p_dif_cbs_bp.`);
  }
  if (!difere && ((r.p_dif_ibs_bp ?? 0) > 0 || (r.p_dif_cbs_bp ?? 0) > 0)) {
    return falha('REGRA_INCOMPLETA', `O CST ${cst} não é de diferimento, mas a regra ${r.id} traz p_dif_ibs_bp/p_dif_cbs_bp.`);
  }

  const bc = baseIbsCbs(c.item, c);
  if (bc < 0) return falha('BASE_NEGATIVA', 'A base de IBS/CBS ficou negativa (desconto ou tributos excluídos maiores que o valor da operação).');

  const cp = resolverCreditoPresumido(r, bc, modo);
  if (!cp.ok) return cp;

  const redIbs = r.p_red_ibs ?? 0;
  const redCbs = r.p_red_cbs ?? 0;
  const efUf = aliquotaEfetiva(r.p_ibs_uf, redIbs, modo);
  const efMun = aliquotaEfetiva(r.p_ibs_mun, redIbs, modo);
  const efCbs = aliquotaEfetiva(r.p_cbs, redCbs, modo);
  const brutoUf = aplicarPercentual(bc, efUf, modo);
  const brutoMun = aplicarPercentual(bc, efMun, modo);
  const brutoCbs = aplicarPercentual(bc, efCbs, modo);

  const gDifUf = difere ? calcularDiferimentoRtc(brutoUf, r.p_dif_ibs_bp as number, modo) : undefined;
  const gDifMun = difere ? calcularDiferimentoRtc(brutoMun, r.p_dif_ibs_bp as number, modo) : undefined;
  const gDifCbs = difere ? calcularDiferimentoRtc(brutoCbs, r.p_dif_cbs_bp as number, modo) : undefined;

  const v_ibs_uf = gDifUf ? gDifUf.v_dev_trib_centavos : brutoUf;
  const v_ibs_mun = gDifMun ? gDifMun.v_dev_trib_centavos : brutoMun;
  const v_cbs = gDifCbs ? gDifCbs.v_dev_trib_centavos : brutoCbs;
  const v_ibs = v_ibs_uf + v_ibs_mun;

  const gRed = (p_red_aliq: number, p_aliq_efet: number) => (reduz ? { g_red: { p_red_aliq, p_aliq_efet } } : {});
  return {
    ok: true,
    ibs_cbs: {
      cst,
      c_class_trib: classe,
      v_bc: bc,
      g_ibs_uf: { p_ibs_uf: r.p_ibs_uf, ...(gDifUf ? { g_dif: gDifUf } : {}), ...gRed(redIbs, efUf), v_ibs_uf },
      g_ibs_mun: { p_ibs_mun: r.p_ibs_mun, ...(gDifMun ? { g_dif: gDifMun } : {}), ...gRed(redIbs, efMun), v_ibs_mun },
      v_ibs,
      g_cbs: { p_cbs: r.p_cbs, ...(gDifCbs ? { g_dif: gDifCbs } : {}), ...gRed(redCbs, efCbs), v_cbs },
      ...(cp.resultado ? { g_cred_pres_oper: cp.resultado.g_cred_pres_oper } : {}),
    },
    versao_nt_rtc,
    v_bc: bc,
    v_ibs_uf,
    v_ibs_mun,
    v_ibs,
    v_cbs,
    ...(gDifUf && gDifMun && gDifCbs
      ? { v_dif_ibs_uf: gDifUf.v_dif_centavos, v_dif_ibs_mun: gDifMun.v_dif_centavos, v_dif_cbs: gDifCbs.v_dif_centavos }
      : {}),
    ...(cp.resultado ? { v_cred_pres_ibs: cp.resultado.v_cred_pres_ibs, v_cred_pres_cbs: cp.resultado.v_cred_pres_cbs } : {}),
  };
}

export interface ContextoIs {
  item: ItemCalculo;
  regra: RegraTributaria;
  modo?: ModoArredondamento;
}

/**
 * RF-FIS-03 / RN-FIS-03: Imposto Seletivo (gIS, NT 2025.002-RTC; LC 214 arts. 413 a 422). BC (vBCIS) = valorOperacao do item (o IS não integra a
 * própria base). CST 000: ad valorem (p_is × BC), específica (valor_unidade_is × qTrib) ou combinada ("ad valorem e ad rem" da tabela oficial): na
 * combinada as duas partes são somadas na escala exata e o vIS é arredondado uma só vez. 100..600 saem só com CST e cClassTrib. O grupo só existe
 * quando há regra de IS para o NCM/cClassTrib.
 */
export function calcularIsItem(c: ContextoIs): ResultadoIs {
  const r = c.regra;
  const modo = c.modo ?? MODO_RTC;
  const { cst_is: cst, c_class_trib_is: classe } = r;
  const cab = validarCabecalhoRtc(r, 'IS', cst, classe);
  if (cab) return cab;
  if (cst === null || classe === null || r.versao_nt_rtc === null) return { ok: false, codigo: 'REGRA_INCOMPLETA', mensagem: `A regra ${r.id} (IS) está incompleta.` };
  const versao_nt_rtc = r.versao_nt_rtc;
  if (CST_IS_SEM_VALOR.includes(cst)) return { ok: true, is: { cst_is: cst, c_class_trib_is: classe }, versao_nt_rtc, v_is: 0 };
  if (cst !== '000') return { ok: false, codigo: 'CODIGO_NAO_SUPORTADO', mensagem: `O CST ${cst} de IS é inválido (000 ou 100..600).` };
  if (r.p_is === null && r.valor_unidade_is === null) return { ok: false, codigo: 'REGRA_INCOMPLETA', mensagem: `A regra ${r.id} (IS CST 000) exige p_is ou valor_unidade_is.` };
  const bc = valorOperacao(c.item);
  if (bc < 0) return { ok: false, codigo: 'BASE_NEGATIVA', mensagem: 'O desconto é maior que o valor do item: base de IS negativa.' };
  const advalorem = r.p_is === null ? 0n : numeradorPercentual(bc, r.p_is);
  const adrem = r.valor_unidade_is === null ? 0n : numeradorPorUnidade(c.item.quantidade, r.valor_unidade_is);
  const v_is = Number(divArredonda(advalorem + adrem, BASE_PERCENTUAL, modo));
  return {
    ok: true,
    v_is,
    versao_nt_rtc,
    is: {
      cst_is: cst,
      c_class_trib_is: classe,
      v_bc_is: bc,
      ...(r.p_is !== null ? { p_is: r.p_is } : {}),
      ...(r.valor_unidade_is !== null ? { p_is_espec: r.valor_unidade_is, q_trib: c.item.quantidade, ...(c.item.u_trib ? { u_trib: c.item.u_trib } : {}) } : {}),
      v_is,
    },
  };
}
