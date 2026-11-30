/** Parâmetros do faturamento por seção (ADR 0026; T-0152): natureza da operação, CST do Simples no PIS/COFINS e a bandeira por filial. */
import { describe, expect, it } from 'vitest';
import { CST_PIS_COFINS_SIMPLES_PADRAO, NATUREZA_OPERACAO_PADRAO } from '../contracts';
import {
  CSTS_PIS_COFINS_SIMPLES, NATUREZA_MAX, cstPisCofinsSimplesDe, mudancasDaBandeira, naturezaOperacaoDe, validarParametrosFaturamento,
} from './parametros';

const F1 = '11111111-1111-4111-8111-111111111111';
const F2 = '22222222-2222-4222-8222-222222222222';

describe('padrões (N8 a: o comportamento de hoje)', () => {
  it('RF-FAT-01: sem valor gravado, a natureza é "VENDA DE MERCADORIA" e o CST do Simples é 99', () => {
    expect(NATUREZA_OPERACAO_PADRAO).toBe('VENDA DE MERCADORIA');
    expect(CST_PIS_COFINS_SIMPLES_PADRAO).toBe('99');
    expect(naturezaOperacaoDe(undefined)).toBe('VENDA DE MERCADORIA');
    expect(cstPisCofinsSimplesDe(undefined)).toBe('99');
  });

  it('RF-FAT-01: o valor gravado vale; valor gravado fora da regra cai no padrão (a emissão nunca é derrubada pelo parâmetro)', () => {
    expect(naturezaOperacaoDe('VENDA DE PRODUCAO DO ESTABELECIMENTO')).toBe('VENDA DE PRODUCAO DO ESTABELECIMENTO');
    expect(naturezaOperacaoDe('')).toBe('VENDA DE MERCADORIA');
    expect(naturezaOperacaoDe(42)).toBe('VENDA DE MERCADORIA');
    expect(cstPisCofinsSimplesDe('49')).toBe('49');
    expect(cstPisCofinsSimplesDe('01')).toBe('99');
    expect(cstPisCofinsSimplesDe(49)).toBe('99');
  });
});

describe('validarParametrosFaturamento', () => {
  it('RN-FIS-02: CST de saída sem tributação do PIS/COFINS passa (04 a 09, 49 e 99); o padrão está na lista', () => {
    expect([...CSTS_PIS_COFINS_SIMPLES]).toEqual(['04', '05', '06', '07', '08', '09', '49', '99']);
    for (const cst of CSTS_PIS_COFINS_SIMPLES) expect(validarParametrosFaturamento({ cst_pis_cofins_simples: cst })).toEqual([]);
  });

  it('RN-FIS-02: CST tributado (01, 02, 03), de entrada (50 a 98) ou inexistente é 422 com a RN e o campo', () => {
    for (const cst of ['01', '02', '03', '50', '70', '98', '00', '10', '9', '999', 'ab', '']) {
      expect(validarParametrosFaturamento({ cst_pis_cofins_simples: cst }), cst).toEqual([
        expect.objectContaining({ rn: 'RN-FIS-02', campo: 'cst_pis_cofins_simples' }),
      ]);
    }
  });

  it('RF-FAT-01: natureza da operação de 1 a 60 caracteres, sem espaço nas pontas nem repetido, sem caractere de controle', () => {
    expect(validarParametrosFaturamento({ natureza_operacao: 'VENDA' })).toEqual([]);
    expect(validarParametrosFaturamento({ natureza_operacao: 'A'.repeat(NATUREZA_MAX) })).toEqual([]);
    for (const nat of ['', '   ', 'A'.repeat(NATUREZA_MAX + 1), ' VENDA', 'VENDA ', 'VENDA  DE MERCADORIA', 'VENDA\tDE', 'VENDA\nDE']) {
      expect(validarParametrosFaturamento({ natureza_operacao: nat }), JSON.stringify(nat)).toEqual([
        expect.objectContaining({ rn: 'RF-FAT-01', campo: 'natureza_operacao' }),
      ]);
    }
  });

  it('só confere o que veio: campo ausente não gera violação', () => {
    expect(validarParametrosFaturamento({})).toEqual([]);
  });

  it('junta as violações dos dois campos', () => {
    expect(validarParametrosFaturamento({ natureza_operacao: '', cst_pis_cofins_simples: '01' }).map((v) => v.campo)).toEqual(['natureza_operacao', 'cst_pis_cofins_simples']);
  });
});

describe('mudancasDaBandeira (faturamento real com NF-e simulada, por filial; RN-FAT-04)', () => {
  it('só entra a filial cujo valor muda; filial sem linha vale desligada', () => {
    const atuais = [{ filial_id: F1, nfe_simulada: true }];
    expect(mudancasDaBandeira(atuais, [{ filial_id: F1, nfe_simulada: true }, { filial_id: F2, nfe_simulada: false }])).toEqual([]);
    expect(mudancasDaBandeira(atuais, [{ filial_id: F1, nfe_simulada: false }, { filial_id: F2, nfe_simulada: true }])).toEqual([
      { filial_id: F1, antes: true, depois: false },
      { filial_id: F2, antes: false, depois: true },
    ]);
  });

  it('filial repetida no pedido vale a última, uma só mudança', () => {
    expect(mudancasDaBandeira([], [{ filial_id: F1, nfe_simulada: true }, { filial_id: F1, nfe_simulada: false }, { filial_id: F2, nfe_simulada: true }])).toEqual([
      { filial_id: F2, antes: false, depois: true },
    ]);
  });
});
