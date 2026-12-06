/**
 * SUFRAMA completo — ZFM, ALC e Amazônia Ocidental (T-0227, ADR 0031, RN-FIS-07).
 *
 * Funções 100% puras em centavos inteiros (`bigint`) e pontos-base (`0..10000`), com arredondamento
 * meio para cima (*half-up*, Manual da NF-e / RN-CORE-03). ZERO ponto flutuante.
 */
import { divArredonda } from './dinheiro';

const BASE_BP = 10_000n;

/**
 * Municípios da Zona Franca de Manaus (ZFM — Decreto-Lei 288/1967 e extensões, Convênio ICMS 65/88).
 */
export const MUNICIPIOS_ZFM: Readonly<Record<string, { nome: string; uf: 'AM' }>> = {
  '1302603': { nome: 'Manaus', uf: 'AM' },
  '1303569': { nome: 'Rio Preto da Eva', uf: 'AM' },
  '1303536': { nome: 'Presidente Figueiredo', uf: 'AM' },
};

/**
 * Municípios das Áreas de Livre Comércio (ALC — Leis 8.210/91, 8.256/91, 8.387/91, 8.857/94 e 11.898/2009).
 */
export const MUNICIPIOS_ALC: Readonly<Record<string, { nome: string; uf: string }>> = {
  '1304062': { nome: 'Tabatinga', uf: 'AM' },
  '1400100': { nome: 'Boa Vista', uf: 'RR' },
  '1400159': { nome: 'Bonfim', uf: 'RR' },
  '1600303': { nome: 'Macapá', uf: 'AP' },
  '1600600': { nome: 'Santana', uf: 'AP' },
  '1100106': { nome: 'Guajará-Mirim', uf: 'RO' },
  '1200104': { nome: 'Brasileia', uf: 'AC' },
  '1200252': { nome: 'Epitaciolândia', uf: 'AC' },
  '1200203': { nome: 'Cruzeiro do Sul', uf: 'AC' },
};

/** UFs integrantes da Amazônia Ocidental (DL 291/1967 art. 1º § 4º). */
export const UFS_AMAZONIA_OCIDENTAL: readonly string[] = ['AM', 'AC', 'RO', 'RR'];

/** UFs de origem com alíquota interestadual de 7% para N/NE/CO/ES (Res. SF 22/1989). */
const UFS_ORIGEM_7PCT = new Set(['SP', 'RJ', 'MG', 'PR', 'SC', 'RS']);

/** Origens de mercadoria importada sujeitas à alíquota interestadual de 4% (Res. SF 13/2012). */
const ORIGENS_IMPORTADAS_4PCT = new Set(['1', '2', '3', '8']);

/** Motivo de desoneração ICMS na NF-e para SUFRAMA (leiauteNFe_v4.00.xsd). */
export const MOT_DES_ICMS_SUFRAMA = '7' as const;

/** Códigos de enquadramento legal do IPI (Art. 81 RIPI, Decreto 7.212/2010). */
export const CENQ_IPI_ZFM = '131' as const;
export const CENQ_IPI_AMAZONIA_OCIDENTAL = '135' as const;
export const CENQ_IPI_ALC = '136' as const;

export type AreaSuframa = 'ZFM' | 'ALC' | 'AMAZONIA_OCIDENTAL' | 'NAO_ELEGIVEL';

export type StatusSuframaNota =
  | 'nao_aplicavel'
  | 'pendente_pin'
  | 'pin_gerado'
  | 'vistoriado'
  | 'internalizado'
  | 'rejeitado';

export interface ResultadoValidacaoIsuf {
  readonly valido: boolean;
  readonly normalizado: string;
  readonly digito_esperado: string | null;
  readonly motivo?: string;
}

/** Remove qualquer caractere não numérico da inscrição SUFRAMA. */
export function normalizarInscricaoSuframa(raw: string): string {
  return raw.replace(/\D/g, '');
}

/**
 * RN-FIS-07 / ADR 0031: calcula o dígito verificador módulo 11 da inscrição SUFRAMA (ISUF).
 * Recebe o corpo de 7 dígitos (para ISUF de 8 dígitos) ou 8 dígitos (para ISUF de 9 dígitos).
 * Pesos 2..9 da direita para a esquerda; resto < 2 → DV = '0', senão String(11 - resto).
 */
export function calcularDvSuframa(corpo: string): string {
  if (!/^\d{7,8}$/.test(corpo)) {
    throw new RangeError('RN-FIS-07: corpo da inscrição SUFRAMA deve ter 7 ou 8 dígitos numéricos.');
  }
  let soma = 0;
  let peso = 2;
  for (let i = corpo.length - 1; i >= 0; i -= 1) {
    soma += Number(corpo[i]) * peso;
    peso += 1;
  }
  const resto = soma % 11;
  const dv = resto < 2 ? 0 : 11 - resto;
  return String(dv);
}

/**
 * RN-FIS-07 / ADR 0031: valida inscrição SUFRAMA (ISUF) de 8 ou 9 dígitos com dígito verificador módulo 11.
 */
export function validarInscricaoSuframa(raw: string): ResultadoValidacaoIsuf {
  const normalizado = normalizarInscricaoSuframa(raw);
  if (!/^\d{8,9}$/.test(normalizado)) {
    return {
      valido: false,
      normalizado,
      digito_esperado: null,
      motivo: 'Inscrição SUFRAMA (ISUF) deve conter 8 ou 9 dígitos numéricos.',
    };
  }
  if (/^(\d)\1+$/.test(normalizado)) {
    return {
      valido: false,
      normalizado,
      digito_esperado: null,
      motivo: 'Inscrição SUFRAMA (ISUF) não pode ser sequência de dígitos repetidos.',
    };
  }
  const corpo = normalizado.slice(0, -1);
  const dvInformado = normalizado.slice(-1);
  const dvEsperado = calcularDvSuframa(corpo);
  if (dvInformado !== dvEsperado) {
    return {
      valido: false,
      normalizado,
      digito_esperado: dvEsperado,
      motivo: `Dígito verificador da inscrição SUFRAMA inválido (esperado ${dvEsperado}).`,
    };
  }
  return { valido: true, normalizado, digito_esperado: dvEsperado };
}

/** Classifica a área incentivada SUFRAMA a partir do município IBGE (7 dígitos) e UF de destino. */
export function classificarAreaSuframa(ufDestino: string, municipioIbge?: string | null): AreaSuframa {
  const uf = ufDestino.trim().toUpperCase();
  const ibge = municipioIbge?.trim() ?? '';
  if (ibge && Object.prototype.hasOwnProperty.call(MUNICIPIOS_ZFM, ibge)) {
    return MUNICIPIOS_ZFM[ibge]!.uf === uf ? 'ZFM' : 'NAO_ELEGIVEL';
  }
  if (ibge && Object.prototype.hasOwnProperty.call(MUNICIPIOS_ALC, ibge)) {
    return MUNICIPIOS_ALC[ibge]!.uf === uf ? 'ALC' : 'NAO_ELEGIVEL';
  }
  if (UFS_AMAZONIA_OCIDENTAL.includes(uf)) return 'AMAZONIA_OCIDENTAL';
  return 'NAO_ELEGIVEL';
}

/**
 * Alíquota interestadual de referência para desoneração ICMS SUFRAMA em pontos-base (`0..10000`):
 * - Operação interna (`ufOrigem === ufDestino`): 0 (sem desoneração interestadual Convênio 65/88);
 * - Mercadoria importada (origens 1, 2, 3, 8 — Res. SF 13/2012): 400 bps (4,00%);
 * - Origem Sul/Sudeste exceto ES (`SP, RJ, MG, PR, SC, RS`): 700 bps (7,00%);
 * - Demais UFs de origem (N, NE, CO e ES): 1200 bps (12,00%).
 */
export function aliquotaIcmsDesoneracaoSuframaBp(ufOrigem: string, ufDestino: string, origemMercadoria = '0'): number {
  const ori = ufOrigem.trim().toUpperCase();
  const dst = ufDestino.trim().toUpperCase();
  if (ori === dst) return 0;
  if (ORIGENS_IMPORTADAS_4PCT.has(origemMercadoria)) return 400;
  return UFS_ORIGEM_7PCT.has(ori) ? 700 : 1200;
}

export interface EntradaElegibilidadeSuframa {
  readonly uf_origem: string;
  readonly uf_destino: string;
  readonly municipio_ibge_destino?: string | null;
  readonly inscricao_suframa?: string | null;
  readonly suframa_ativo?: boolean;
  readonly tipo_pessoa: 'PF' | 'PJ';
  readonly origem_mercadoria?: string;
}

export interface ResultadoElegibilidadeSuframa {
  readonly elegivel: boolean;
  readonly area: AreaSuframa;
  readonly isuf_normalizado: string | null;
  readonly aliquota_icms_desoneracao_bp: number;
  readonly c_enq_ipi: '131' | '135' | '136' | '999';
  readonly motivo?: string;
}

/**
 * RN-FIS-07 / ADR 0031: verifica elegibilidade fiscal completa para benefícios SUFRAMA (ZFM/ALC/Amazônia Ocidental).
 */
export function verificarElegibilidadeSuframa(e: EntradaElegibilidadeSuframa): ResultadoElegibilidadeSuframa {
  const area = classificarAreaSuframa(e.uf_destino, e.municipio_ibge_destino);
  const cEnq: ResultadoElegibilidadeSuframa['c_enq_ipi'] =
    area === 'ZFM' ? CENQ_IPI_ZFM : area === 'ALC' ? CENQ_IPI_ALC : area === 'AMAZONIA_OCIDENTAL' ? CENQ_IPI_AMAZONIA_OCIDENTAL : '999';

  if (area === 'NAO_ELEGIVEL') {
    return { elegivel: false, area, isuf_normalizado: null, aliquota_icms_desoneracao_bp: 0, c_enq_ipi: '999', motivo: 'Município/UF de destino fora da abrangência ZFM, ALC e Amazônia Ocidental.' };
  }
  if (e.tipo_pessoa !== 'PJ') {
    return { elegivel: false, area, isuf_normalizado: null, aliquota_icms_desoneracao_bp: 0, c_enq_ipi: '999', motivo: 'Benefícios fiscais SUFRAMA exigem destinatário Pessoa Jurídica (PJ).' };
  }
  if (e.uf_origem.trim().toUpperCase() === e.uf_destino.trim().toUpperCase()) {
    return { elegivel: false, area, isuf_normalizado: null, aliquota_icms_desoneracao_bp: 0, c_enq_ipi: cEnq, motivo: 'Desoneração de ICMS SUFRAMA (Convênio 65/88) aplica-se apenas a operações interestaduais.' };
  }
  if (!e.inscricao_suframa) {
    return { elegivel: false, area, isuf_normalizado: null, aliquota_icms_desoneracao_bp: 0, c_enq_ipi: '999', motivo: 'Destinatário sem inscrição SUFRAMA (ISUF) informada.' };
  }
  const valIsuf = validarInscricaoSuframa(e.inscricao_suframa);
  if (!valIsuf.valido) {
    return { elegivel: false, area, isuf_normalizado: null, aliquota_icms_desoneracao_bp: 0, c_enq_ipi: '999', motivo: valIsuf.motivo };
  }
  if (e.suframa_ativo === false) {
    return { elegivel: false, area, isuf_normalizado: valIsuf.normalizado, aliquota_icms_desoneracao_bp: 0, c_enq_ipi: '999', motivo: 'Inscrição SUFRAMA do destinatário não está ativa/regular.' };
  }
  const aliqBp = aliquotaIcmsDesoneracaoSuframaBp(e.uf_origem, e.uf_destino, e.origem_mercadoria ?? '0');
  return {
    elegivel: true,
    area,
    isuf_normalizado: valIsuf.normalizado,
    aliquota_icms_desoneracao_bp: aliqBp,
    c_enq_ipi: cEnq,
  };
}

export interface EntradaDesoneracaoSuframa {
  /** Valor da operação (vProd + frete + seguro + outras − desconto comercial), em centavos inteiros. */
  readonly valor_operacao_centavos: number;
  readonly uf_origem: string;
  readonly uf_destino: string;
  readonly municipio_ibge_destino?: string | null;
  readonly inscricao_suframa?: string | null;
  readonly suframa_ativo?: boolean;
  readonly tipo_pessoa: 'PF' | 'PJ';
  readonly origem_mercadoria?: string;
  /** Sobrescreve a alíquota padrão de desoneração ICMS em bps (`0..10000`), se informado pela regra. */
  readonly aliquota_icms_desoneracao_bp?: number;
  /** Deduz `vICMSDeson` do valor líquido da NF-e (`indDeduzDeson = 1`; padrão true conforme Convênio 65/88). */
  readonly ind_deduz_deson?: boolean;
  /** Repasse comercial de PIS (bps `0..10000`, ex.: 65 cumulativo / 165 não cumulativo; padrão 0). */
  readonly aliquota_pis_desconto_bp?: number;
  /** Repasse comercial de COFINS (bps `0..10000`, ex.: 300 cumulativo / 760 não cumulativo; padrão 0). */
  readonly aliquota_cofins_desconto_bp?: number;
  /** Alíquota informativa de IPI suspenso/isento (bps `0..10000`, para memória de cálculo; não entra no vNF). */
  readonly aliquota_ipi_suspenso_bp?: number;
  /** 'isencao' → CST 52; 'suspensao' → CST 55 (Art. 81 RIPI). Padrão 'suspensao'. */
  readonly modalidade_ipi?: 'isencao' | 'suspensao';
}

export interface ResultadoDesoneracaoSuframa {
  readonly elegivel: boolean;
  readonly area: AreaSuframa;
  readonly isuf_normalizado: string | null;
  readonly motivo_inelegibilidade?: string;
  readonly cst_icms: '40' | null;
  readonly v_icms_deson_centavos: number;
  readonly mot_des_icms: '7' | null;
  readonly ind_deduz_deson: 0 | 1;
  readonly cst_pis: '06' | null;
  readonly cst_cofins: '06' | null;
  readonly v_desconto_pis_centavos: number;
  readonly v_desconto_cofins_centavos: number;
  readonly cst_ipi: '52' | '55' | null;
  readonly c_enq_ipi: '131' | '135' | '136' | '999';
  readonly v_ipi_suspenso_centavos: number;
  /** Soma das deduções efetivas no valor da NF-e (vICMSDeson se ind_deduz_deson=1 + descontos PIS/COFINS). */
  readonly total_desoneracao_nfe_centavos: number;
  /** Valor líquido resultante para o item/NF-e após deduções SUFRAMA (nunca negativo). */
  readonly valor_liquido_nfe_centavos: number;
}

function pctBpHalfUp(baseCentavos: number, bp: number): number {
  if (baseCentavos <= 0 || bp <= 0) return 0;
  return Number(divArredonda(BigInt(baseCentavos) * BigInt(bp), BASE_BP, 'meio_para_cima'));
}

/**
 * RN-FIS-07 / ADR 0031: cálculo puro de desoneração SUFRAMA (ICMS `vICMSDeson` + `motDesICMS = 7`,
 * PIS/COFINS alíquota zero CST `06`, IPI suspensão/isenção Art. 81 RIPI `cEnq` e valor líquido NF-e).
 */
export function calcularDesoneracaoSuframa(e: EntradaDesoneracaoSuframa): ResultadoDesoneracaoSuframa {
  if (!Number.isSafeInteger(e.valor_operacao_centavos) || e.valor_operacao_centavos < 0) {
    throw new RangeError('RN-FIS-07: valor_operacao_centavos deve ser inteiro não negativo.');
  }
  const eleg = verificarElegibilidadeSuframa({
    uf_origem: e.uf_origem,
    uf_destino: e.uf_destino,
    municipio_ibge_destino: e.municipio_ibge_destino,
    inscricao_suframa: e.inscricao_suframa,
    suframa_ativo: e.suframa_ativo,
    tipo_pessoa: e.tipo_pessoa,
    origem_mercadoria: e.origem_mercadoria,
  });

  if (!eleg.elegivel) {
    return {
      elegivel: false,
      area: eleg.area,
      isuf_normalizado: eleg.isuf_normalizado,
      motivo_inelegibilidade: eleg.motivo,
      cst_icms: null,
      v_icms_deson_centavos: 0,
      mot_des_icms: null,
      ind_deduz_deson: 0,
      cst_pis: null,
      cst_cofins: null,
      v_desconto_pis_centavos: 0,
      v_desconto_cofins_centavos: 0,
      cst_ipi: null,
      c_enq_ipi: eleg.c_enq_ipi,
      v_ipi_suspenso_centavos: 0,
      total_desoneracao_nfe_centavos: 0,
      valor_liquido_nfe_centavos: e.valor_operacao_centavos,
    };
  }

  const aliqIcmsBp = e.aliquota_icms_desoneracao_bp ?? eleg.aliquota_icms_desoneracao_bp;
  const deduz = e.ind_deduz_deson ?? true;
  const vIcmsDeson = pctBpHalfUp(e.valor_operacao_centavos, aliqIcmsBp);
  const vDescPis = pctBpHalfUp(e.valor_operacao_centavos, e.aliquota_pis_desconto_bp ?? 0);
  const vDescCofins = pctBpHalfUp(e.valor_operacao_centavos, e.aliquota_cofins_desconto_bp ?? 0);
  const vIpiSuspenso = pctBpHalfUp(e.valor_operacao_centavos, e.aliquota_ipi_suspenso_bp ?? 0);
  const totalDesonNfe = (deduz ? vIcmsDeson : 0) + vDescPis + vDescCofins;
  const valorLiquido = Math.max(0, e.valor_operacao_centavos - totalDesonNfe);

  return {
    elegivel: true,
    area: eleg.area,
    isuf_normalizado: eleg.isuf_normalizado,
    cst_icms: '40',
    v_icms_deson_centavos: vIcmsDeson,
    mot_des_icms: MOT_DES_ICMS_SUFRAMA,
    ind_deduz_deson: deduz ? 1 : 0,
    cst_pis: '06',
    cst_cofins: '06',
    v_desconto_pis_centavos: vDescPis,
    v_desconto_cofins_centavos: vDescCofins,
    cst_ipi: e.modalidade_ipi === 'isencao' ? '52' : '55',
    c_enq_ipi: eleg.c_enq_ipi,
    v_ipi_suspenso_centavos: vIpiSuspenso,
    total_desoneracao_nfe_centavos: totalDesonNfe,
    valor_liquido_nfe_centavos: valorLiquido,
  };
}

/** Valida formato do PIN-e SUFRAMA (9 dígitos numéricos). */
export function validarPinSuframa(pin: string): boolean {
  return /^\d{9}$/.test(pin.trim());
}

const TRANSICOES_SUFRAMA: Readonly<Record<StatusSuframaNota, readonly StatusSuframaNota[]>> = {
  nao_aplicavel: [],
  pendente_pin: ['pin_gerado', 'rejeitado'],
  pin_gerado: ['vistoriado', 'internalizado', 'rejeitado'],
  vistoriado: ['internalizado', 'rejeitado'],
  internalizado: [],
  rejeitado: ['pendente_pin', 'pin_gerado'],
};

/**
 * RN-FIS-07 / ADR 0031: valida transição do ciclo de vida de rastreamento PIN-e / Vistoria SUFRAMA na NF-e.
 */
export function transicionarStatusSuframa(
  atual: StatusSuframaNota,
  proximo: StatusSuframaNota,
  pin?: string | null,
): { ok: true; status: StatusSuframaNota } | { ok: false; motivo: string } {
  if (!TRANSICOES_SUFRAMA[atual].includes(proximo)) {
    return { ok: false, motivo: `Transição de status SUFRAMA inválida: ${atual} → ${proximo}.` };
  }
  if ((proximo === 'pin_gerado' || proximo === 'vistoriado' || proximo === 'internalizado') && (!pin || !validarPinSuframa(pin))) {
    return { ok: false, motivo: `Status SUFRAMA '${proximo}' exige PIN-e válido de 9 dígitos.` };
  }
  return { ok: true, status: proximo };
}
