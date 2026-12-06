/**
 * Testes dedicados de emissão de DIFAL (`<ICMSUFDest>` e totais em `<ICMSTot>`) no `@macuxierp/nfe-emissor`
 * (T-0128, RN-FIS-06; EC 87/2015, LC 190/2022, XSD PL_010g).
 */
import { validarXsd } from '@macuxierp/nfe-sefaz';
import { describe, expect, it } from 'vitest';
import { criarEmissorNFe } from './emissor';
import type { NotaParaEmissaoEntrada } from './entrada';
import { montarNFe } from './montar';
import { a1DeTesteAberto } from './testes/a1';
import { ICMS_UF_DEST_DE_TESTE, vendaInterestadualConsumidorFinal as notaBase } from './testes/notas';

const emissor = criarEmissorNFe();
const { a1 } = a1DeTesteAberto();

const bloco = (xml: string, tag: string) => new RegExp(`<${tag}>[\\s\\S]*?</${tag}>`).exec(xml)?.[0] ?? '';
const valorTag = (xml: string, tag: string) => new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(xml)?.[1];

describe('T-0128 (RN-FIS-06): emissão de <ICMSUFDest> e totais DIFAL no XML NF-e 4.00', () => {
  it('test_RN_FIS_06_emite_icms_uf_dest_aliquota_4_7_12_e_valida_xsd_pl010g', async () => {
    const casos = [
      { pICMSInter: '4', pICMSUFDest: '18', vBCUFDest: 9_990, vICMSUFDest: 1_399, vICMSUFRemet: 0 },
      { pICMSInter: '7', pICMSUFDest: '20', vBCUFDest: 9_990, vBCFCPUFDest: 9_990, pFCPUFDest: '2', vFCPUFDest: 200, vICMSUFDest: 1_299, vICMSUFRemet: 0 },
      { pICMSInter: '12', pICMSUFDest: '19', vBCUFDest: 9_990, vICMSUFDest: 699, vICMSUFRemet: 0 },
    ] as const;

    for (const c of casos) {
      const item = notaBase.itens[0]!;
      const entrada: NotaParaEmissaoEntrada = {
        ...notaBase,
        itens: [{ ...item, imposto: { ...item.imposto, ICMSUFDest: c } }],
      };
      const assinada = emissor.assinar(emissor.montar(entrada).xml, a1);
      expect((await validarXsd(assinada.xml, 'nfe')).erros, `pICMSInter=${c.pICMSInter}`).toEqual([]);
      expect(valorTag(bloco(assinada.xml, 'ICMSUFDest'), 'pICMSInterPart')).toBe('100.0000');
      expect(valorTag(bloco(assinada.xml, 'ICMSUFDest'), 'vICMSUFRemet')).toBe('0.00');
    }
  });

  it('test_RN_FIS_06_soma_totais_difal_em_icmstot_com_itens_mistos_na_ordem_xsd', async () => {
    const item = notaBase.itens[0]!;
    const { ICMSUFDest: _semDifal, ...impostoSemDifal } = item.imposto;
    const entrada: NotaParaEmissaoEntrada = {
      ...notaBase,
      itens: [
        { ...item, cProd: 'DIFAL-1', imposto: { ...item.imposto, ICMSUFDest: ICMS_UF_DEST_DE_TESTE } },
        { ...item, cProd: 'SEM-DIFAL', imposto: impostoSemDifal },
        {
          ...item,
          cProd: 'DIFAL-2',
          imposto: {
            ...item.imposto,
            ICMSUFDest: {
              vBCUFDest: 50_000,
              vBCFCPUFDest: 50_000,
              pFCPUFDest: '2',
              pICMSUFDest: '20',
              pICMSInter: '7',
              pICMSInterPart: '100',
              vFCPUFDest: 1_000,
              vICMSUFDest: 6_500,
              vICMSUFRemet: 0,
            },
          },
        },
      ],
      pag: { detPag: [{ indPag: 0, tPag: '01', vPag: 3 * item.vProd }] },
    };

    const xml = montarNFe(entrada).xml;
    const tot = bloco(xml, 'ICMSTot');
    // Item 1: FCP 200 + DIFAL 699; Item 2: sem DIFAL; Item 3: FCP 1000 + DIFAL 6500
    expect(valorTag(tot, 'vFCPUFDest')).toBe('12.00');
    expect(valorTag(tot, 'vICMSUFDest')).toBe('71.99');
    expect(valorTag(tot, 'vICMSUFRemet')).toBe('0.00');

    const assinada = emissor.assinar(xml, a1);
    expect((await validarXsd(assinada.xml, 'nfe')).erros).toEqual([]);
  });
});
