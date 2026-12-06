/**
 * Entrada tipada do emissor (`NotaParaEmissao`), em Zod.
 *
 * O faturamento monta esta entrada (mapeando a nota calculada) e chama a porta `EmissorNFe` (adendo da ADR 0002,
 * bullet "quem monta", decidido pelo gerente em 22/11/2026, 00h42 Manaus; desenho T-0018 §8). Convenções:
 * - dinheiro em CENTAVOS inteiros (`Centavos`); a conversão para "12.34" é só na serialização (decimal.ts);
 * - quantidade com até 4 casas e valor unitário com até 10, em texto decimal (sem float);
 * - alíquota em % com até 4 casas, em texto ("18", "0.9", "1.65");
 * - `dhEmi` em UTC (ISO com Z) e o fuso da filial em minutos (Manaus = -240): o XML sai com o deslocamento.
 * Os nomes dos campos seguem as tags do leiaute 4.00 (MOC), para o mapeamento ser direto.
 */
import { CUF, SVC_DA_UF, TP_EMIS_CONTINGENCIA, TpEmis, type Uf } from '@macuxierp/nfe-sefaz';
import { cnpjValido, ieComDvValido } from '@macuxierp/platform-sdk';
import { z } from 'zod';
import { textoValidoXml } from './xml';

const Centavos = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const Digitos = (n: number) => z.string().regex(new RegExp(`^\\d{${n}}$`), `${n} dígitos`);
/**
 * CNPJ como vai no XML (`TCnpj` do PL_010g: 12 posições [0-9A-Z] + 2 dígitos, sem máscara), numérico ou alfanumérico
 * (jul/2026), com o DV conferido pelo `cnpjValido` do platform-sdk (RN-CAD-01).
 */
export const CnpjXml = z.string().regex(/^[0-9A-Z]{12}\d{2}$/, '14 posições ([0-9A-Z]{12} + 2 dígitos)').refine(cnpjValido, 'RN-CAD-01: CNPJ com DV inválido');
export const Texto = (min: number, max: number) =>
  z
    .string()
    .min(min)
    .max(max)
    .refine((s) => textoValidoXml(s) && s.trim() === s && !/\s{2,}/.test(s), 'texto com espaço extra ou caractere de controle');
const Quantidade = z.string().regex(/^\d{1,11}(\.\d{1,4})?$/, 'quantidade com até 4 casas');
const ValorUnitario = z.string().regex(/^\d{1,11}(\.\d{1,10})?$/, 'valor unitário com até 10 casas');
const Aliquota = z.string().regex(/^\d{1,3}(\.\d{1,4})?$/, 'alíquota em % com até 4 casas');
const Cst = Digitos(3);
const CClassTrib = Digitos(6);

const Endereco = z.object({
  xLgr: Texto(2, 60),
  nro: Texto(1, 60),
  xCpl: Texto(1, 60).optional(),
  xBairro: Texto(2, 60),
  cMun: Digitos(7),
  xMun: Texto(2, 60),
  UF: z.string().regex(/^[A-Z]{2}$/),
  CEP: Digitos(8),
  cPais: z.literal('1058').default('1058'),
  xPais: z.literal('BRASIL').default('BRASIL'),
  fone: z.string().regex(/^\d{6,14}$/).optional(),
});

const Ide = z.object({
  cUF: Digitos(2),
  natOp: Texto(1, 60),
  serie: z.number().int().min(0).max(889),
  nNF: z.number().int().min(1).max(999_999_999),
  /** Instante da emissão em UTC (ISO 8601 com Z). */
  dhEmi: z.string().datetime(),
  /** Deslocamento do fuso da filial em minutos (AM = -240). */
  fusoMinutos: z.number().int().min(-720).max(840),
  tpNF: z.union([z.literal(0), z.literal(1)]),
  idDest: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  cMunFG: Digitos(7),
  cMunFGIBS: Digitos(7).optional(),
  tpImp: z.union([z.literal(1), z.literal(2)]).default(1),
  /** 1 normal; contingência: 4 EPEC, 6 SVC-AN, 7 SVC-RS (ADR 0011). Vai no `ide` e na chave. */
  tpEmis: TpEmis.default(1),
  tpAmb: z.union([z.literal(1), z.literal(2)]),
  finNFe: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).default(1),
  indFinal: z.union([z.literal(0), z.literal(1)]),
  indPres: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5), z.literal(9)]),
  indIntermed: z.union([z.literal(0), z.literal(1)]).optional(),
  verProc: Texto(1, 20),
  /** cNF já sorteado (retomada com os mesmos bytes). Sem ele, o emissor sorteia. */
  cNF: Digitos(8).optional(),
  /**
   * Entrada em contingência (`dhCont`, B28), em UTC (ISO com Z, milissegundos aceitos e descartados no XML): o instante
   * em que o operador entrou (RN-FAT-05). Obrigatório com `tpEmis` ≠ 1 e proibido com 1; vai no XML com o deslocamento
   * da filial, depois do `verProc` (ADR 0011).
   */
  dhCont: z.string().datetime().optional(),
  /**
   * Justificativa da entrada em contingência (`xJust`, B29: 15 a 256 caracteres; ADR 0011). Mesma regra do
   * `dhCont`. Além do tamanho, o `Texto` recusa espaço nas pontas, espaço duplo e caractere de controle.
   */
  xJust: Texto(15, 256).optional(),
});

/** `cUF` → UF (para conferir a SVC da UF do emitente). */
const UF_DO_CUF: ReadonlyMap<string, Uf> = new Map(Object.entries(CUF).map(([uf, c]) => [String(c), uf as Uf]));

/**
 * Contingência no `ide` (ADR 0011): com `tpEmis` ≠ 1, `dhCont` e `xJust` obrigatórios; com 1, proibidos; `dhCont` não
 * pode ser depois da emissão; SVC só a da UF do emitente (`SVC_DA_UF`). O erro cita o campo e a regra.
 */
const IdeComContingencia = Ide.superRefine((ide, ctx) => {
  const contingencia = ide.tpEmis !== 1;
  for (const campo of ['dhCont', 'xJust'] as const) {
    if (contingencia && ide[campo] === undefined)
      ctx.addIssue({ code: 'custom', path: [campo], message: `RN-FAT-08: tpEmis ${ide.tpEmis} exige ${campo}` });
    if (!contingencia && ide[campo] !== undefined)
      ctx.addIssue({ code: 'custom', path: [campo], message: `${campo} só vai em nota de contingência (tpEmis ≠ 1)` });
  }
  if (ide.dhCont !== undefined && new Date(ide.dhCont).getTime() > new Date(ide.dhEmi).getTime())
    ctx.addIssue({ code: 'custom', path: ['dhCont'], message: 'entrada em contingência depois da emissão' });
  if (ide.tpEmis === TP_EMIS_CONTINGENCIA['svc-an'] || ide.tpEmis === TP_EMIS_CONTINGENCIA['svc-rs']) {
    const uf = UF_DO_CUF.get(ide.cUF);
    const svc = uf ? SVC_DA_UF[uf] : undefined;
    if (!svc || TP_EMIS_CONTINGENCIA[svc] !== ide.tpEmis)
      ctx.addIssue({ code: 'custom', path: ['tpEmis'], message: `tpEmis ${ide.tpEmis} não é a SVC da UF do emitente` });
  }
});

/** RN-CAD-02: DV da IE pela UF do endereço (`false` reprova; UF ainda sem regra no ERP, `null`, passa). */
const IE_COM_DV = { message: 'RN-CAD-02: IE com DV inválido para a UF', path: ['IE'] };

const Emitente = z
  .object({
    CNPJ: CnpjXml,
    xNome: Texto(2, 60),
    xFant: Texto(1, 60).optional(),
    enderEmit: Endereco,
    IE: z.string().regex(/^\d{2,14}$/),
    CRT: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  })
  .refine((e) => ieComDvValido(e.enderEmit.UF, e.IE) !== false, IE_COM_DV);

const Destinatario = z
  .object({
    CNPJ: CnpjXml.optional(),
    CPF: Digitos(11).optional(),
    xNome: Texto(2, 60),
    enderDest: Endereco,
    indIEDest: z.union([z.literal(1), z.literal(2), z.literal(9)]),
    IE: z.string().regex(/^\d{2,14}$/).optional(),
    /** Inscrição na SUFRAMA (ISUF, 8 ou 9 dígitos; obrigatório em operações com incentivos ZFM/ALC, ADR 0031 / T-0227). */
    ISUF: z.string().regex(/^\d{8,9}$/).optional(),
    email: z.string().email().max(60).optional(),
  })
  .refine((d) => (d.CNPJ ? 1 : 0) + (d.CPF ? 1 : 0) === 1, 'informe CNPJ ou CPF do destinatário')
  .refine((d) => d.indIEDest !== 1 || d.IE !== undefined, 'contribuinte (indIEDest 1) exige IE')
  .refine((d) => d.IE === undefined || ieComDvValido(d.enderDest.UF, d.IE) !== false, IE_COM_DV);

const Orig = z.number().int().min(0).max(8);
const MotDesIcms = z.enum(['1', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '16', '90']);
const Icms00 = z.object({ CST: z.literal('00'), orig: Orig, modBC: z.number().int().min(0).max(3), vBC: Centavos, pICMS: Aliquota, vICMS: Centavos });
const IcmsIsento = z.object({
  CST: z.enum(['40', '41', '50']),
  orig: Orig,
  /** Desoneração condicional do ICMS (ex.: SUFRAMA motDesICMS = '7', ADR 0031 / T-0227). */
  vICMSDeson: Centavos.optional(),
  motDesICMS: MotDesIcms.optional(),
  /** 0 = não deduz do vItem/vNF; 1 = deduz do vItem/vNF (NT 2023.004 / Convênio ICMS 65/88). */
  indDeduzDeson: z.union([z.literal(0), z.literal(1)]).optional(),
});

/*
 * ICMS do Simples Nacional (CRT 1, 2 e 4): um grupo por CSOSN, como no XSD do PL_010g (leiauteNFe_v4.00.xsd, a partir
 * da linha 3911). Os sub-grupos opcionais do XSD (sequências `minOccurs="0"`) viram objetos opcionais: ou vêm
 * inteiros ou não vêm. O emissor só monta o que recebe: crédito do Simples (pCredSN), ST e a compatibilidade
 * CSOSN × CRT são calculados e barrados no modulo-fiscal (RN-FIS-02, T-0020); aqui não se repete a regra.
 */
/** Crédito do Simples (art. 23 da LC 123/2006): pCredSN e vCredICMSSN. */
const CreditoSn = { pCredSN: Aliquota, vCredICMSSN: Centavos };
/** FCP retido por ST (NT 2016.002): vBCFCPST, pFCPST e vFCPST. */
const FcpSt = z.object({ vBCFCPST: Centavos, pFCPST: Aliquota, vFCPST: Centavos });
/** ICMS-ST (modBCST … vICMSST e o FCP-ST opcional), igual no 201, 202/203 e 900. */
const IcmsSt = {
  modBCST: z.number().int().min(0).max(6),
  pMVAST: Aliquota.optional(),
  pRedBCST: Aliquota.optional(),
  vBCST: Centavos,
  pICMSST: Aliquota,
  vICMSST: Centavos,
  FCPST: FcpSt.optional(),
};
const IcmsSn101 = z.object({ CSOSN: z.literal('101'), orig: Orig, ...CreditoSn });
const IcmsSn102 = z.object({ CSOSN: z.enum(['102', '103', '300', '400']), orig: Orig });
const IcmsSn201 = z.object({ CSOSN: z.literal('201'), orig: Orig, ...IcmsSt, ...CreditoSn });
const IcmsSn202 = z.object({ CSOSN: z.enum(['202', '203']), orig: Orig, ...IcmsSt });
const IcmsSn500 = z.object({
  CSOSN: z.literal('500'),
  orig: Orig,
  /** ICMS-ST retido anteriormente (vBCSTRet, pST, vICMSSubstituto opcional, vICMSSTRet). */
  STRet: z.object({ vBCSTRet: Centavos, pST: Aliquota, vICMSSubstituto: Centavos.optional(), vICMSSTRet: Centavos }).optional(),
  /** FCP retido anteriormente por ST. */
  FCPSTRet: z.object({ vBCFCPSTRet: Centavos, pFCPSTRet: Aliquota, vFCPSTRet: Centavos }).optional(),
});
const IcmsSn900 = z.object({
  CSOSN: z.literal('900'),
  orig: Orig,
  /** ICMS próprio (opcional no 900): vai ao vBC e ao vICMS do total. */
  proprio: z.object({ modBC: z.number().int().min(0).max(3), vBC: Centavos, pRedBC: Aliquota.optional(), pICMS: Aliquota, vICMS: Centavos }).optional(),
  ST: z.object(IcmsSt).optional(),
  credito: z.object(CreditoSn).optional(),
});
const IcmsSn = z.discriminatedUnion('CSOSN', [IcmsSn101, IcmsSn102, IcmsSn201, IcmsSn202, IcmsSn500, IcmsSn900]);
/** Regime normal (CST) ou Simples (CSOSN): cada lado discriminado pelo próprio código, para o erro citar o campo. */
const Icms = z
  .union([z.discriminatedUnion('CST', [Icms00, IcmsIsento]), IcmsSn])
  .superRefine((g, ctx) => {
    if ('CST' in g && g.CST !== '00') {
      if ((g.vICMSDeson === undefined) !== (g.motDesICMS === undefined)) {
        ctx.addIssue({ code: 'custom', path: ['motDesICMS'], message: 'vICMSDeson e motDesICMS vão juntos' });
      }
      if (g.indDeduzDeson !== undefined && g.vICMSDeson === undefined) {
        ctx.addIssue({ code: 'custom', path: ['indDeduzDeson'], message: 'indDeduzDeson exige vICMSDeson e motDesICMS' });
      }
    }
  });

/*
 * PIS e COFINS: os grupos `<T>Aliq` (CST 01/02), `<T>NT` (04 a 09) e `<T>Outr` (49 a 99, XSD a partir da linha 4718).
 * O `<T>Outr` exige a base no XSD (vBC + alíquota, ou qBCProd + vAliqProd) e aceita zero: é o caso do MEI e do
 * Simples (CST 49 ou 99 com valores zerados). Qual CST cabe em cada regime é do modulo-fiscal (T-0020).
 */
const CST_PIS_COFINS_OUTR = ['49', '50', '51', '52', '53', '54', '55', '56', '60', '61', '62', '63', '64', '65', '66', '67', '70', '71', '72', '73', '74', '75', '98', '99'] as const;
/** Valor por unidade (vAliqProd, TDec_1104v): reais com até 4 casas. */
const ValorPorUnidade = z.string().regex(/^\d{1,11}(\.\d{1,4})?$/, 'valor por unidade com até 4 casas');
const PisCofinsAliq = z.object({ CST: z.enum(['01', '02']), vBC: Centavos, aliquota: Aliquota, valor: Centavos });
const PisCofinsNT = z.object({ CST: z.enum(['04', '05', '06', '07', '08', '09']) });
const PisCofinsOutrPercentual = z.object({ CST: z.enum(CST_PIS_COFINS_OUTR), vBC: Centavos, aliquota: Aliquota, valor: Centavos });
const PisCofinsOutrQuantidade = z.object({ CST: z.enum(CST_PIS_COFINS_OUTR), qBCProd: Quantidade, vAliqProd: ValorPorUnidade, valor: Centavos });
const PisCofins = z.union([PisCofinsAliq, PisCofinsNT, PisCofinsOutrPercentual, PisCofinsOutrQuantidade]);

/*
 * IPI do item (grupo O01 `IPI`, tipo `TIpi` do PL_010g, leiauteNFe_v4.00.xsd:7625): cEnq e um dos dois grupos, `IPITrib`
 * (CST 00, 49, 50 e 99; base em % com vBC e pIPI, ou por unidade com qUnid e vUnid) ou `IPINT` (CST 01 a 05 e 51 a 55).
 * Os valores vêm prontos do modulo-fiscal (calc_ipi); o emissor confere a forma e o vIPI (meio para cima, adendo da
 * ADR 0002) e monta. Nomes iguais às tags do XSD. Qual CST cabe na entrada ou na saída é do modulo-fiscal.
 */
const CST_IPI_TRIB = ['00', '49', '50', '99'] as const;
const CST_IPI_NT = ['01', '02', '03', '04', '05', '51', '52', '53', '54', '55'] as const;
const IpiTrib = z
  .object({
    CST: z.enum(CST_IPI_TRIB),
    /** O07 e O13: base em centavos e alíquota em % (vão juntos). */
    vBC: Centavos.optional(),
    pIPI: Aliquota.optional(),
    /** O11 e O12: quantidade (TDec_1204v) e valor por unidade (TDec_1104), vão juntos. */
    qUnid: Quantidade.optional(),
    vUnid: ValorPorUnidade.optional(),
    vIPI: Centavos,
  })
  .superRefine((g, ctx) => {
    const porPercentual = g.vBC !== undefined || g.pIPI !== undefined;
    const porUnidade = g.qUnid !== undefined || g.vUnid !== undefined;
    const falta = (campo: string, message: string) => ctx.addIssue({ code: 'custom', path: [campo], message });
    if (porPercentual && porUnidade) falta('qUnid', 'IPITrib leva vBC e pIPI ou qUnid e vUnid, não os dois');
    else if (!porPercentual && !porUnidade) falta('vBC', 'IPITrib exige vBC e pIPI ou qUnid e vUnid');
    else if (porPercentual && (g.vBC === undefined || g.pIPI === undefined)) falta(g.vBC === undefined ? 'vBC' : 'pIPI', 'vBC e pIPI vão juntos');
    else if (porUnidade && (g.qUnid === undefined || g.vUnid === undefined)) falta(g.qUnid === undefined ? 'qUnid' : 'vUnid', 'qUnid e vUnid vão juntos');
  });
const IpiNT = z.object({ CST: z.enum(CST_IPI_NT) });
const Ipi = z
  .object({
    /** O06: código de enquadramento legal do IPI (3 dígitos; "999" quando não há enquadramento específico). */
    cEnq: Digitos(3),
    IPITrib: IpiTrib.optional(),
    IPINT: IpiNT.optional(),
  })
  .refine((g) => (g.IPITrib ? 1 : 0) + (g.IPINT ? 1 : 0) === 1, { message: 'IPI leva IPITrib ou IPINT (um só)', path: ['IPITrib'] });

/** Imposto Seletivo (grupo UB01, NT 2025.002-RTC). */
const ImpostoSeletivo = z.object({
  CSTIS: Cst,
  cClassTribIS: CClassTrib,
  vBCIS: Centavos,
  pIS: Aliquota,
  vIS: Centavos,
});

/** gRed (TRed): redução de alíquota (pRedAliq) e alíquota efetiva (pAliqEfet). */
const IbsCbsRed = z.object({ pRedAliq: Aliquota, pAliqEfet: Aliquota });
/** gDif (TDif): percentual e valor do diferimento (ADR 0032 / T-0228). */
const IbsCbsDif = z.object({ pDif: Aliquota, vDif: Centavos });
/** gIBSCredPres / gCBSCredPres (TCredPres): percentual e valor do crédito presumido ou condição suspensiva. */
const IbsCbsCredPres = z
  .object({
    pCredPres: Aliquota,
    vCredPres: Centavos.optional(),
    vCredPresCondSus: Centavos.optional(),
  })
  .refine((g) => (g.vCredPres !== undefined ? 1 : 0) + (g.vCredPresCondSus !== undefined ? 1 : 0) === 1, {
    message: 'informe vCredPres ou vCredPresCondSus (um só)',
    path: ['vCredPres'],
  });
/** gIBSCBSMono (TMonofasia, CST 620): tributação monofásica ad rem padrão (ADR 0032 / T-0228). */
const IbsCbsMono = z
  .object({
    gIBSMonoAdRem: z
      .object({
        qBCMono: Quantidade,
        adRemIBS: Aliquota,
        vIBSMono: Centavos,
      })
      .optional(),
    gCBSMonoAdRem: z
      .object({
        qBCMono: Quantidade,
        adRemCBS: Aliquota,
        vCBSMono: Centavos,
      })
      .optional(),
  })
  .refine((g) => g.gIBSMonoAdRem !== undefined || g.gCBSMonoAdRem !== undefined, {
    message: 'gIBSCBSMono exige gIBSMonoAdRem e/ou gCBSMonoAdRem',
    path: ['gIBSMonoAdRem'],
  });
/** gCredPresOper (TCredPresOper): crédito presumido da operação (ZFM/ALC, ADR 0032 / T-0228). */
const IbsCbsCredPresOper = z
  .object({
    vBCCredPres: Centavos,
    cCredPres: Digitos(2),
    gIBSCredPres: IbsCbsCredPres.optional(),
    gCBSCredPres: IbsCbsCredPres.optional(),
  })
  .refine((g) => g.gIBSCredPres !== undefined || g.gCBSCredPres !== undefined, {
    message: 'gCredPresOper exige gIBSCredPres e/ou gCBSCredPres',
    path: ['gIBSCredPres'],
  });

/** IBS e CBS do item (grupo UB12 `IBSCBS`, tipo TTribNFe do XSD PL_010g: gIBSCBS, gIBSCBSMono e gCredPresOper). */
const IbsCbs = z
  .object({
    CST: Cst,
    cClassTrib: CClassTrib,
    gIBSCBS: z
      .object({
        vBC: Centavos,
        pIBSUF: Aliquota,
        gDifUF: IbsCbsDif.optional(),
        gRedUF: IbsCbsRed.optional(),
        vIBSUF: Centavos,
        pIBSMun: Aliquota,
        gDifMun: IbsCbsDif.optional(),
        gRedMun: IbsCbsRed.optional(),
        vIBSMun: Centavos,
        pCBS: Aliquota,
        gDifCBS: IbsCbsDif.optional(),
        gRedCBS: IbsCbsRed.optional(),
        vCBS: Centavos,
      })
      .optional(),
    gIBSCBSMono: IbsCbsMono.optional(),
    gCredPresOper: IbsCbsCredPresOper.optional(),
  })
  .refine((g) => !(g.gIBSCBS !== undefined && g.gIBSCBSMono !== undefined), {
    message: 'IBSCBS leva gIBSCBS ou gIBSCBSMono, nunca os dois (XSD TTribNFe)',
    path: ['gIBSCBSMono'],
  });

/**
 * ICMS de partilha para a UF de destino (grupo NA01 `ICMSUFDest`, EC 87/2015 e LC 190/2022; XSD do PL_010g,
 * leiauteNFe_v4.00.xsd:5145): só na venda interestadual (idDest 2) a consumidor final (indFinal 1), conferido no
 * `NotaParaEmissao`. Os valores vêm prontos do modulo-fiscal (RN-FIS-06, T-0128): base, alíquota interna e FCP são do
 * motor; o emissor confere só a forma e monta. Nomes iguais às tags do XSD.
 */
const PICMS_INTER: readonly string[] = ['4', '7', '12'];
const IcmsUfDest = z
  .object({
    vBCUFDest: Centavos,
    /** NA04, opcional no XSD; exige o FCP (pFCPUFDest e vFCPUFDest). */
    vBCFCPUFDest: Centavos.optional(),
    /** NA05 e NA13, opcionais no XSD: vão juntos. */
    pFCPUFDest: Aliquota.optional(),
    pICMSUFDest: Aliquota,
    /** NA09: o XSD só aceita 4, 7 ou 12; sai com 2 casas ("12.00"). */
    pICMSInter: Aliquota.refine((a) => PICMS_INTER.includes(String(Number(a))), 'pICMSInter só 4, 7 ou 12 (XSD)'),
    /** NA11, obrigatório no XSD: 100 desde 2019 (art. 99 do ADCT, EC 87/2015). */
    pICMSInterPart: Aliquota.default('100'),
    vFCPUFDest: Centavos.optional(),
    vICMSUFDest: Centavos,
    /** NA17: 0 desde 2019, mas obrigatório no XSD. */
    vICMSUFRemet: Centavos,
  })
  .refine((g) => (g.pFCPUFDest === undefined) === (g.vFCPUFDest === undefined), { message: 'pFCPUFDest e vFCPUFDest vão juntos', path: ['vFCPUFDest'] })
  .refine((g) => g.vBCFCPUFDest === undefined || g.pFCPUFDest !== undefined, { message: 'vBCFCPUFDest exige pFCPUFDest e vFCPUFDest', path: ['vBCFCPUFDest'] });

const Item = z.object({
  cProd: Texto(1, 60),
  cEAN: z.union([z.literal('SEM GTIN'), z.string().regex(/^(\d{8}|\d{12,14})$/)]).default('SEM GTIN'),
  xProd: Texto(1, 120),
  NCM: Digitos(8),
  CEST: Digitos(7).optional(),
  CFOP: Digitos(4),
  uCom: Texto(1, 6),
  qCom: Quantidade,
  vUnCom: ValorUnitario,
  vProd: Centavos,
  vFrete: Centavos.optional(),
  vSeg: Centavos.optional(),
  vDesc: Centavos.optional(),
  vOutro: Centavos.optional(),
  indTot: z.union([z.literal(0), z.literal(1)]).default(1),
  infAdProd: Texto(1, 500).optional(),
  imposto: z.object({
    vTotTrib: Centavos.optional(),
    ICMS: Icms,
    /** IPI (O01): vai depois do ICMS; o vIPI soma no ICMSTot, no vNF e no vItem. */
    IPI: Ipi.optional(),
    PIS: PisCofins,
    COFINS: PisCofins,
    /** DIFAL (NA01): só com idDest 2 e indFinal 1 (conferido no `NotaParaEmissao`). */
    ICMSUFDest: IcmsUfDest.optional(),
    IS: ImpostoSeletivo.optional(),
    IBSCBS: IbsCbs.optional(),
  }),
});

const Pagamento = z.object({
  detPag: z
    .array(
      z.object({
        indPag: z.union([z.literal(0), z.literal(1)]).optional(),
        tPag: z.string().regex(/^\d{2}$/),
        /** Descrição do meio de pagamento; obrigatória com tPag 99 (outros), senão a SEFAZ rejeita. */
        xPag: Texto(2, 60).optional(),
        vPag: Centavos,
      })
      .refine((d) => d.tPag !== '99' || d.xPag !== undefined, { message: 'tPag 99 exige xPag', path: ['xPag'] }),
    )
    .min(1)
    .max(100),
  vTroco: Centavos.optional(),
});

export const NotaParaEmissao = z
  .object({
    ide: IdeComContingencia,
    emit: Emitente,
    dest: Destinatario.optional(),
    itens: z.array(Item).min(1).max(990),
    transp: z.object({ modFrete: z.number().int().min(0).max(9) }),
    pag: Pagamento,
    infAdic: z.object({ infCpl: Texto(1, 5000) }).optional(),
    infRespTec: z
      .object({ CNPJ: CnpjXml, xContato: Texto(2, 60), email: z.string().email().max(60), fone: z.string().regex(/^\d{6,14}$/) })
      .optional(),
  })
  .superRefine((nota, ctx) => {
    if (nota.ide.idDest === 2 && nota.ide.indFinal === 1) return;
    nota.itens.forEach((it, i) => {
      if (it.imposto.ICMSUFDest !== undefined)
        ctx.addIssue({ code: 'custom', path: ['itens', i, 'imposto', 'ICMSUFDest'], message: 'RN-FIS-06: ICMSUFDest só com idDest 2 e indFinal 1' });
    });
  });

/** Entrada já validada (com os padrões aplicados). */
export type NotaParaEmissao = z.output<typeof NotaParaEmissao>;
/** Entrada como o chamador escreve (campos com padrão são opcionais). */
export type NotaParaEmissaoEntrada = z.input<typeof NotaParaEmissao>;
export type ItemNota = z.output<typeof Item>;
export type IcmsSimples = z.output<typeof IcmsSn>;
export type IcmsStSimples = z.output<z.ZodObject<typeof IcmsSt>>;
export type IcmsUfDest = z.output<typeof IcmsUfDest>;
export type Ipi = z.output<typeof Ipi>;
