import { describe, expect, it } from 'vitest';
import { itemParaEmissao } from './itens-emissao';
import { calc, itemPedido } from './fixtures';
import { montarNota } from './nota';
import { IpiItem, type ItemResultado } from '@macuxierp/fiscal/contracts';

function item(extra: Partial<ItemResultado>, cfop = '5102') {
  const pedido = { sequencia: 1, quantidade: 20_000, quantidade_faturada: 0 };
  const r = montarNota({
    pedido: { ...pedidoBase(), },
    situacao: { status: 'aprovado', itens: [pedido] },
    ambiente: 'homologacao',
    calculo: [calc(1, extra, cfop)],
  });
  if (!r.ok) throw new Error('nota');
  return itemParaEmissao(r.nota.itens[0]!);
}
import { pedidoAprovado } from './fixtures';
const pedidoBase = () => pedidoAprovado([itemPedido(1, 20_000, 1000)]);
const campos = (r: ReturnType<typeof item>) => (r.ok ? [] : r.violacoes.map((v) => v.campo));

const ipiRegra = { regra_aplicada: { st: false, ipi: true }, calc_ipi: { v_bc: 1000, p_aliq: 50_000, v_valor: 50 } } as const;
describe('IPI do item (calc_ipi do fiscal → imposto.IPI do emissor)', () => {
  it('RN-FIS-05: calc_ipi vira IPITrib (v_bc → vBC, p_aliq → pIPI em %, v_valor → vIPI) com a CST e o cEnq do grupo ipi', () => {
    const r = item({ ...ipiRegra, ipi: { cst: '50', c_enq: '301' } });
    expect(r.ok && r.item.imposto.IPI).toEqual({ cEnq: '301', IPITrib: { CST: '50', vBC: 1000, pIPI: '5.0000', vIPI: 50 } });
  });
  it('RN-FIS-05: sem cEnq no cálculo, o enquadramento é "999"', () => {
    const r = item({ ...ipiRegra, ipi: { cst: '99' } });
    expect(r.ok && r.item.imposto.IPI?.cEnq).toBe('999');
  });
  it('RN-FIS-05: IPI por unidade (CST 50) monta IPITrib com qUnid e vUnid em 4 casas e vIPI, sem vBC nem pIPI', () => {
    const r = item({ ...ipiRegra, calc_ipi: { v_bc: 0, p_aliq: 0, v_valor: 707 }, ipi: IpiItem.parse({ cst: '50', c_enq: '301', q_unid: 2.1235, v_unid: 33_300, v_ipi: 707 }) });
    const ipi = r.ok ? r.item.imposto.IPI : undefined;
    expect(ipi).toEqual({ cEnq: '301', IPITrib: { CST: '50', qUnid: '2.1235', vUnid: '3.3300', vIPI: 707 } });
    expect(ipi?.IPITrib).not.toHaveProperty('vBC');
    expect(ipi?.IPITrib).not.toHaveProperty('pIPI');
  });
  it('RN-FIS-05: CST não tributada (IPINT) sem valor passa; com valor é violação', () => {
    const nt = item({ regra_aplicada: { st: false, ipi: true }, calc_ipi: { v_bc: 0, p_aliq: 0, v_valor: 0 }, ipi: { cst: '53' } });
    expect(nt.ok && nt.item.imposto.IPI).toEqual({ cEnq: '999', IPINT: { CST: '53' } });
    expect(campos(item({ ...ipiRegra, ipi: { cst: '53' } }))).toEqual(['itens.1.ipi']);
  });
  it('RF-FAT-01: regra de IPI sem CST, ou IPI com valor sem regra aplicada, é violação antes da reserva do número', () => {
    expect(campos(item(ipiRegra))).toEqual(['itens.1.ipi']);
    expect(campos(item({ ipi: { cst: '50', c_enq: '999', v_bc: 1000, p_ipi: 50_000, v_ipi: 50 } }))).toEqual(['itens.1.ipi']);
  });
  it('RN-FIS-05: sem regra e sem valor não há grupo IPI', () => {
    const r = item({});
    expect(r.ok && r.item.imposto).not.toHaveProperty('IPI');
  });
  it('RN-CORE-03: o vIPI do calc_ipi entra no vNF e o total é a soma dos itens', () => {
    const pedido = pedidoAprovado([itemPedido(1, 20_000, 1000), itemPedido(2, 10_000, 2500)]);
    const sit = { status: 'aprovado' as const, itens: [1, 2].map((s) => ({ sequencia: s, quantidade: s === 1 ? 20_000 : 10_000, quantidade_faturada: 0 })) };
    const a = montarNota({ pedido, situacao: sit, ambiente: 'homologacao', calculo: [calc(1), calc(2)] });
    const b = montarNota({ pedido, situacao: sit, ambiente: 'homologacao', calculo: [calc(1, { ...ipiRegra, ipi: { cst: '50' } }), calc(2, { ...ipiRegra, ipi: { cst: '50' } })] });
    if (!a.ok || !b.ok) throw new Error('nota');
    expect(b.nota.totais.vIPI).toBe(100);
    expect(b.nota.totais.vNF - a.nota.totais.vNF).toBe(100);
    expect(b.nota.itens.reduce((t, i) => t + (itemParaEmissao(i).ok ? 50 : 0), 0)).toBe(b.nota.totais.vIPI);
  });
});

describe('item da nota no formato da NotaParaEmissao', () => {
  it('RF-FAT-01: ICMS 00, PIS e COFINS viram o grupo do emissor, em centavos e com a alíquota em % de 4 casas', () => {
    const r = item({});
    expect(r.ok && r.item).toMatchObject({ qCom: '2.0000', vUnCom: '10.00', vProd: 2000, imposto: { ICMS: { CST: '00', pICMS: '20.0000' }, COFINS: { CST: '01', aliquota: '7.6000', valor: 46 } } });
  });
  it('RF-FAT-01: CFOP ausente é violação do item', () => {
    expect(campos(item({}, ''))).toEqual(['itens.1.cfop']);
  });
  it('RF-FAT-01: CST de ICMS que o emissor não monta (10, 20) e CSOSN 500/900 são violação antes da reserva do número', () => {
    expect(campos(item({ icms: { orig: '0', cst: '10', v_bc: 1, p_icms: 1, v_icms: 1 } }))).toEqual(['itens.1.icms']);
    expect(campos(item({ icms: { orig: '0', csosn: '500' } }))).toEqual(['itens.1.icms']);
  });
  it('RF-FAT-01: CSOSN 102 sem PIS/COFINS no cálculo (MEI) vira PIS/COFINS 99 zerado', () => {
    const r = item({ icms: { orig: '0', csosn: '102' }, pis: undefined, cofins: undefined });
    expect(r.ok && r.item.imposto).toMatchObject({ ICMS: { CSOSN: '102' }, PIS: { CST: '99', vBC: 0, valor: 0 }, COFINS: { CST: '99' } });
  });
  it('RN-FIS-02: o CST do PIS/COFINS sem grupo no cálculo vem do parâmetro (T-0152): 49 sai Outr zerado, 07 sai NT; sem parâmetro continua 99', () => {
    const r = montarNota({ pedido: pedidoBase(), situacao: { status: 'aprovado', itens: [{ sequencia: 1, quantidade: 20_000, quantidade_faturada: 0 }] }, ambiente: 'homologacao', calculo: [calc(1, { icms: { orig: '0', csosn: '102' }, pis: undefined, cofins: undefined })] });
    if (!r.ok) throw new Error('nota');
    const it1 = r.nota.itens[0]!;
    const sem = itemParaEmissao(it1);
    expect(sem).toEqual(itemParaEmissao(it1, {}));
    expect(sem.ok && [sem.item.imposto.PIS, sem.item.imposto.COFINS]).toEqual([{ CST: '99', vBC: 0, aliquota: '0', valor: 0 }, { CST: '99', vBC: 0, aliquota: '0', valor: 0 }]);
    const outr = itemParaEmissao(it1, { cstPisCofinsSimples: '49' });
    expect(outr.ok && [outr.item.imposto.PIS, outr.item.imposto.COFINS]).toEqual([{ CST: '49', vBC: 0, aliquota: '0', valor: 0 }, { CST: '49', vBC: 0, aliquota: '0', valor: 0 }]);
    const nt = itemParaEmissao(it1, { cstPisCofinsSimples: '07' });
    expect(nt.ok && [nt.item.imposto.PIS, nt.item.imposto.COFINS]).toEqual([{ CST: '07' }, { CST: '07' }]);
  });
  it('RN-FIS-02: o parâmetro vale só para item sem grupo PIS/COFINS: o grupo do cálculo (CST 04) não é trocado', () => {
    const r = montarNota({ pedido: pedidoBase(), situacao: { status: 'aprovado', itens: [{ sequencia: 1, quantidade: 20_000, quantidade_faturada: 0 }] }, ambiente: 'homologacao', calculo: [calc(1, { pis: { cst: '04' }, cofins: { cst: '04' } })] });
    if (!r.ok) throw new Error('nota');
    const x = itemParaEmissao(r.nota.itens[0]!, { cstPisCofinsSimples: '49' });
    expect(x.ok && [x.item.imposto.PIS, x.item.imposto.COFINS]).toEqual([{ CST: '04' }, { CST: '04' }]);
  });
  it('RF-FAT-01: PIS CST 03 (por quantidade) é violação; PIS CST 04 passa sem valor', () => {
    expect(campos(item({ pis: { cst: '03' } }))).toEqual(['itens.1.pis']);
    expect(item({ pis: { cst: '04' } }).ok).toBe(true);
  });
  it('RN-FIS-03: o grupo ibs_cbs do cálculo (NT 2025.002-RTC) vai ao emissor, sem trava no faturamento', () => {
    const r = item({
      ibs_cbs: { cst: '000', c_class_trib: '000001', v_bc: 1000, g_ibs_uf: { p_ibs_uf: 1000, v_ibs_uf: 1 }, g_ibs_mun: { p_ibs_mun: 0, v_ibs_mun: 0 }, g_cbs: { p_cbs: 9000, v_cbs: 9 }, v_ibs: 1 },
    });
    expect(r.ok && r.item.imposto.IBSCBS).toEqual({ CST: '000', cClassTrib: '000001', gIBSCBS: { vBC: 1000, pIBSUF: '0.1000', vIBSUF: 1, pIBSMun: '0.0000', vIBSMun: 0, pCBS: '0.9000', vCBS: 9 } });
  });
  it('T-0227 / RN-FIS-07: ICMS40 com desoneração SUFRAMA leva vICMSDeson, motDesICMS=7 e indDeduzDeson=1 ao emissor', () => {
    const r = item({
      icms: { orig: '0', cst: '40', v_icms_deson: 700, mot_des_icms: '7', ind_deduz_deson: 1 },
      pis: { cst: '06' },
      cofins: { cst: '06' },
    });
    expect(r.ok && r.item.imposto.ICMS).toEqual({ CST: '40', orig: 0, vICMSDeson: 700, motDesICMS: '7', indDeduzDeson: 1 });
    expect(r.ok && r.item.imposto.PIS).toEqual({ CST: '06' });
    expect(r.ok && r.item.imposto.COFINS).toEqual({ CST: '06' });
  });
  it('T-0228 / RN-FIS-08: mapeia diferimento (gDif + gRed), crédito presumido ZFM (gCredPresOper) e monofásica (gIBSCBSMono) para o nfe-emissor', () => {
    const rDif = item({
      ibs_cbs: {
        cst: '515',
        c_class_trib: '515001',
        v_bc: 100_000,
        g_ibs_uf: { p_ibs_uf: 90_000, g_dif: { p_dif_bp: 5000, p_dif: 500_000, v_dif_centavos: 1_800, v_dev_trib_centavos: 1_800 }, g_red: { p_red_aliq: 600_000, p_aliq_efet: 36_000 }, v_ibs_uf: 1_800 },
        g_ibs_mun: { p_ibs_mun: 60_000, g_dif: { p_dif_bp: 5000, p_dif: 500_000, v_dif_centavos: 1_200, v_dev_trib_centavos: 1_200 }, g_red: { p_red_aliq: 600_000, p_aliq_efet: 24_000 }, v_ibs_mun: 1_200 },
        v_ibs: 3_000,
        g_cbs: { p_cbs: 88_000, g_dif: { p_dif_bp: 2500, p_dif: 250_000, v_dif_centavos: 880, v_dev_trib_centavos: 2_640 }, g_red: { p_red_aliq: 600_000, p_aliq_efet: 35_200 }, v_cbs: 2_640 },
      },
    });
    expect(rDif.ok && rDif.item.imposto.IBSCBS).toMatchObject({
      CST: '515',
      cClassTrib: '515001',
      gIBSCBS: {
        vBC: 100_000,
        gDifUF: { pDif: '50.0000', vDif: 1_800 },
        gRedUF: { pRedAliq: '60.0000', pAliqEfet: '3.6000' },
        vIBSUF: 1_800,
        gDifCBS: { pDif: '25.0000', vDif: 880 },
        vCBS: 2_640,
      },
    });

    const rZfm = item({
      ibs_cbs: {
        cst: '410',
        c_class_trib: '410001',
        g_cred_pres_oper: {
          v_bc_cred_pres: 100_000,
          c_cred_pres: '01',
          g_ibs_cred_pres: { p_cred_pres_bp: 750, p_cred_pres: 75_000, v_cred_pres: 7_500 },
          g_cbs_cred_pres: { p_cred_pres_bp: 1000, p_cred_pres: 100_000, v_cred_pres_cond_sus: 10_000 },
        },
      },
    });
    expect(rZfm.ok && rZfm.item.imposto.IBSCBS).toEqual({
      CST: '410',
      cClassTrib: '410001',
      gCredPresOper: {
        vBCCredPres: 100_000,
        cCredPres: '01',
        gIBSCredPres: { pCredPres: '7.5000', vCredPres: 7_500 },
        gCBSCredPres: { pCredPres: '10.0000', vCredPresCondSus: 10_000 },
      },
    });

    const rMono = item({
      ibs_cbs: {
        cst: '620',
        c_class_trib: '620001',
        g_ibs_cbs_mono: {
          q_bc_mono_escala4: 100_000,
          ad_rem_ibs_escala4: 12_500,
          v_ibs_mono: 1_250,
          ad_rem_cbs_escala4: 7_500,
          v_cbs_mono: 750,
        },
      },
    });
    expect(rMono.ok && rMono.item.imposto.IBSCBS).toEqual({
      CST: '620',
      cClassTrib: '620001',
      gIBSCBSMono: {
        gIBSMonoAdRem: { qBCMono: '10.0000', adRemIBS: '1.2500', vIBSMono: 1_250 },
        gCBSMonoAdRem: { qBCMono: '10.0000', adRemCBS: '0.7500', vCBSMono: 750 },
      },
    });
  });
});
