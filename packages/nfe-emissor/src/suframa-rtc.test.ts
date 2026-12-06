/**
 * Testes XML (validação real contra o XSD PL_010g) para Fase 3:
 * - T-0227 (ADR 0031): SUFRAMA (<dest><ISUF>, <ICMS40><vICMSDeson><motDesICMS=7><indDeduzDeson=1>, PIS/COFINS CST 06, IPI cEnq 131);
 * - T-0228 (ADR 0032): Reforma Tributária IBS/CBS — ZFM Crédito Presumido (<gCredPresOper>/<gIBSCredPres>/<gCBSCredPres>),
 *   Tributação Monofásica ad rem (CST 620, <gIBSCBSMono> + <IBSCBSTot><gMono>) e Diferimento (CST 510/515, <gDif> + <gRed>).
 */
import { validarXsd } from '@macuxierp/nfe-sefaz';
import { describe, expect, it } from 'vitest';
import { criarEmissorNFe } from './emissor';
import type { NotaParaEmissaoEntrada } from './entrada';
import { montarNFe } from './montar';
import { a1DeTesteAberto } from './testes/a1';
import { vendaComIpi } from './testes/notas';

const emissor = criarEmissorNFe();
const { a1 } = a1DeTesteAberto();

const xsd = async (entrada: NotaParaEmissaoEntrada) =>
  (await validarXsd(emissor.assinar(emissor.montar(entrada).xml, a1).xml, 'nfe')).erros;

const grupoXml = (xml: string, nome: string) => new RegExp(`<${nome}>[\\s\\S]*?</${nome}>`).exec(xml)?.[0] ?? '';

describe('SUFRAMA e Reforma Tributária IBS/CBS no nfe-emissor (ADRs 0031 e 0032)', () => {
  it('T-0227: NF-e ZFM com ISUF, ICMS40 desonerado (motDesICMS=7, indDeduzDeson=1), PIS/COFINS CST 06 e IPI cEnq 131 passa no XSD PL_010g', async () => {
    const baseItem = vendaComIpi.itens[0]!;
    const notaSuframa: NotaParaEmissaoEntrada = {
      ...vendaComIpi,
      dest: {
        ...vendaComIpi.dest!,
        ISUF: '200123456',
      },
      itens: [
        {
          ...baseItem,
          qCom: '10',
          vUnCom: '10.00',
          vProd: 10_000,
          imposto: {
            ICMS: { CST: '40', orig: 0, vICMSDeson: 700, motDesICMS: '7', indDeduzDeson: 1 },
            IPI: { cEnq: '131', IPINT: { CST: '52' } },
            PIS: { CST: '06' },
            COFINS: { CST: '06' },
          },
        },
      ],
      pag: { detPag: [{ tPag: '15', vPag: 9_300 }] },
    };

    const { xml } = montarNFe(notaSuframa);
    expect(xml).toContain('<ISUF>200123456</ISUF>');
    expect(grupoXml(xml, 'ICMS40')).toBe(
      '<ICMS40><orig>0</orig><CST>40</CST><vICMSDeson>7.00</vICMSDeson><motDesICMS>7</motDesICMS><indDeduzDeson>1</indDeduzDeson></ICMS40>',
    );
    expect(grupoXml(xml, 'ICMSTot')).toContain('<vICMSDeson>7.00</vICMSDeson>');
    expect(grupoXml(xml, 'ICMSTot')).toContain('<vNF>93.00</vNF>');
    expect(xml).toContain('<vItem>93.00</vItem>');
    expect(await xsd(notaSuframa)).toEqual([]);
  });

  it('T-0228: IBS/CBS com Crédito Presumido ZFM (gCredPresOper: gIBSCredPres e gCBSCredPres) passa no XSD PL_010g', async () => {
    const baseItem = vendaComIpi.itens[0]!;
    const notaZfmRtc: NotaParaEmissaoEntrada = {
      ...vendaComIpi,
      itens: [
        {
          ...baseItem,
          qCom: '10',
          vUnCom: '100.00',
          vProd: 100_000,
          imposto: {
            ICMS: { CST: '40', orig: 0, vICMSDeson: 7_000, motDesICMS: '7', indDeduzDeson: 1 },
            PIS: { CST: '06' },
            COFINS: { CST: '06' },
            IBSCBS: {
              CST: '410',
              cClassTrib: '410001',
              gCredPresOper: {
                vBCCredPres: 100_000,
                cCredPres: '01',
                gIBSCredPres: { pCredPres: '7.5000', vCredPres: 7_500 },
                gCBSCredPres: { pCredPres: '10.0000', vCredPresCondSus: 10_000 },
              },
            },
          },
        },
      ],
      pag: { detPag: [{ tPag: '15', vPag: 93_000 }] },
    };

    const { xml } = montarNFe(notaZfmRtc);
    expect(grupoXml(xml, 'gCredPresOper')).toBe(
      '<gCredPresOper><vBCCredPres>1000.00</vBCCredPres><cCredPres>01</cCredPres>' +
        '<gIBSCredPres><pCredPres>7.5000</pCredPres><vCredPres>75.00</vCredPres></gIBSCredPres>' +
        '<gCBSCredPres><pCredPres>10.0000</pCredPres><vCredPresCondSus>100.00</vCredPresCondSus></gCBSCredPres></gCredPresOper>',
    );
    const tot = grupoXml(xml, 'IBSCBSTot');
    expect(tot).toContain('<vCredPres>75.00</vCredPres><vCredPresCondSus>0.00</vCredPresCondSus></gIBS>');
    expect(tot).toContain('<vCredPres>0.00</vCredPres><vCredPresCondSus>100.00</vCredPresCondSus></gCBS>');
    expect(await xsd(notaZfmRtc)).toEqual([]);
  });

  it('T-0228: IBS/CBS Monofásica ad rem (CST 620, gIBSCBSMono + IBSCBSTot.gMono) passa no XSD PL_010g', async () => {
    const baseItem = vendaComIpi.itens[0]!;
    const notaMono: NotaParaEmissaoEntrada = {
      ...vendaComIpi,
      itens: [
        {
          ...baseItem,
          qCom: '10',
          vUnCom: '50.00',
          vProd: 50_000,
          imposto: {
            ICMS: { CST: '40', orig: 0 },
            PIS: { CST: '04' },
            COFINS: { CST: '04' },
            IBSCBS: {
              CST: '620',
              cClassTrib: '620001',
              gIBSCBSMono: {
                gIBSMonoAdRem: { qBCMono: '10.0000', adRemIBS: '1.2500', vIBSMono: 1_250 },
                gCBSMonoAdRem: { qBCMono: '10.0000', adRemCBS: '0.7500', vCBSMono: 750 },
              },
            },
          },
        },
      ],
      pag: { detPag: [{ tPag: '15', vPag: 50_000 }] },
    };

    const { xml } = montarNFe(notaMono);
    expect(grupoXml(xml, 'gIBSCBSMono')).toBe(
      '<gIBSCBSMono><gIBSMonoAdRem><gMonoPadrao><qBCMono>10.0000</qBCMono><adRemIBS>1.2500</adRemIBS><vIBSMono>12.50</vIBSMono></gMonoPadrao></gIBSMonoAdRem>' +
        '<gCBSMonoAdRem><gMonoPadrao><qBCMono>10.0000</qBCMono><adRemCBS>0.7500</adRemCBS><vCBSMono>7.50</vCBSMono></gMonoPadrao></gCBSMonoAdRem>' +
        '<vTotIBSMonoItem>12.50</vTotIBSMonoItem><vTotCBSMonoItem>7.50</vTotCBSMonoItem></gIBSCBSMono>',
    );
    expect(grupoXml(xml, 'gMono')).toBe(
      '<gMono><vIBSMono>12.50</vIBSMono><vCBSMono>7.50</vCBSMono><vIBSMonoReten>0.00</vIBSMonoReten><vCBSMonoReten>0.00</vCBSMonoReten><vIBSMonoRet>0.00</vIBSMonoRet><vCBSMonoRet>0.00</vCBSMonoRet></gMono>',
    );
    expect(await xsd(notaMono)).toEqual([]);
  });

  it('T-0228: IBS/CBS Diferimento (CST 510 com gDif e CST 515 com gDif + gRed) passa no XSD PL_010g', async () => {
    const baseItem = vendaComIpi.itens[0]!;
    // Base R$ 1000,00 (100000 centavos):
    // IBS UF 9% com redução 60% → pAliqEfet 3,6% → bruto 3600; diferimento 50% → vDif 1800, vIBSUF 1800
    // IBS Mun 6% com redução 60% → pAliqEfet 2,4% → bruto 2400; diferimento 50% → vDif 1200, vIBSMun 1200
    // CBS 8,8% com redução 60% → pAliqEfet 3,52% → bruto 3520; diferimento 25% → vDif 880, vCBS 2640
    const notaDif: NotaParaEmissaoEntrada = {
      ...vendaComIpi,
      itens: [
        {
          ...baseItem,
          qCom: '10',
          vUnCom: '100.00',
          vProd: 100_000,
          imposto: {
            ICMS: { CST: '00', orig: 0, modBC: 3, vBC: 100_000, pICMS: '18', vICMS: 18_000 },
            PIS: { CST: '01', vBC: 100_000, aliquota: '0.65', valor: 650 },
            COFINS: { CST: '01', vBC: 100_000, aliquota: '3.00', valor: 3_000 },
            IBSCBS: {
              CST: '515',
              cClassTrib: '515001',
              gIBSCBS: {
                vBC: 100_000,
                pIBSUF: '9.0000',
                gDifUF: { pDif: '50.0000', vDif: 1_800 },
                gRedUF: { pRedAliq: '60.0000', pAliqEfet: '3.6000' },
                vIBSUF: 1_800,
                pIBSMun: '6.0000',
                gDifMun: { pDif: '50.0000', vDif: 1_200 },
                gRedMun: { pRedAliq: '60.0000', pAliqEfet: '2.4000' },
                vIBSMun: 1_200,
                pCBS: '8.8000',
                gDifCBS: { pDif: '25.0000', vDif: 880 },
                gRedCBS: { pRedAliq: '60.0000', pAliqEfet: '3.5200' },
                vCBS: 2_640,
              },
            },
          },
        },
      ],
      pag: { detPag: [{ tPag: '15', vPag: 100_000 }] },
    };

    const { xml } = montarNFe(notaDif);
    expect(grupoXml(xml, 'gIBSCBS')).toContain(
      '<gIBSUF><pIBSUF>9.0000</pIBSUF><gDif><pDif>50.0000</pDif><vDif>18.00</vDif></gDif><gRed><pRedAliq>60.0000</pRedAliq><pAliqEfet>3.6000</pAliqEfet></gRed><vIBSUF>18.00</vIBSUF></gIBSUF>',
    );
    expect(grupoXml(xml, 'IBSCBSTot')).toContain(
      '<gIBSUF><vDif>18.00</vDif><vDevTrib>0.00</vDevTrib><vIBSUF>18.00</vIBSUF></gIBSUF><gIBSMun><vDif>12.00</vDif><vDevTrib>0.00</vDevTrib><vIBSMun>12.00</vIBSMun></gIBSMun><vIBS>30.00</vIBS>',
    );
    expect(grupoXml(xml, 'IBSCBSTot')).toContain('<gCBS><vDif>8.80</vDif><vDevTrib>0.00</vDevTrib><vCBS>26.40</vCBS>');
    expect(await xsd(notaDif)).toEqual([]);
  });
});
