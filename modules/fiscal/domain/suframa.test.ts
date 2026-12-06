import { describe, expect, it } from 'vitest';
import { calcularDocumento } from './documento';
import { item, regra } from './fixtures';
import {
  aliquotaIcmsDesoneracaoSuframaBp,
  calcularDesoneracaoSuframa,
  calcularDvSuframa,
  CENQ_IPI_ALC,
  CENQ_IPI_AMAZONIA_OCIDENTAL,
  CENQ_IPI_ZFM,
  classificarAreaSuframa,
  MOT_DES_ICMS_SUFRAMA,
  MUNICIPIOS_ALC,
  MUNICIPIOS_ZFM,
  normalizarInscricaoSuframa,
  transicionarStatusSuframa,
  validarInscricaoSuframa,
  validarPinSuframa,
  verificarElegibilidadeSuframa,
} from './suframa';

describe('SUFRAMA — validação ISUF, elegibilidade ZFM/ALC/Amazônia Ocidental e desoneração (RN-FIS-07, ADR 0031)', () => {
  const ISUF_9_VALIDO = `20012345${calcularDvSuframa('20012345')}`;
  const ISUF_8_VALIDO = `2001234${calcularDvSuframa('2001234')}`;

  it('RN-FIS-07: normaliza e valida ISUF de 8 e 9 dígitos com dígito verificador módulo 11', () => {
    expect(normalizarInscricaoSuframa(`20.012.345-${ISUF_9_VALIDO.slice(-1)}`)).toBe(ISUF_9_VALIDO);
    expect(validarInscricaoSuframa(ISUF_9_VALIDO)).toEqual({
      valido: true,
      normalizado: ISUF_9_VALIDO,
      digito_esperado: ISUF_9_VALIDO.slice(-1),
    });
    expect(validarInscricaoSuframa(ISUF_8_VALIDO)).toEqual({
      valido: true,
      normalizado: ISUF_8_VALIDO,
      digito_esperado: ISUF_8_VALIDO.slice(-1),
    });
    // DV errado é recusado
    const dvErrado = String((Number(ISUF_9_VALIDO.slice(-1)) + 1) % 10);
    expect(validarInscricaoSuframa(`${ISUF_9_VALIDO.slice(0, -1)}${dvErrado}`)).toMatchObject({
      valido: false,
      digito_esperado: ISUF_9_VALIDO.slice(-1),
    });
    // Formato inválido ou dígitos repetidos são recusados
    expect(validarInscricaoSuframa('1234567').valido).toBe(false);
    expect(validarInscricaoSuframa('1234567890').valido).toBe(false);
    expect(validarInscricaoSuframa('000000000').valido).toBe(false);
    expect(validarInscricaoSuframa('11111111').valido).toBe(false);
  });

  it('RN-FIS-07: classifica todos os municípios IBGE oficiais de ZFM, ALC e Amazônia Ocidental', () => {
    for (const [ibge, info] of Object.entries(MUNICIPIOS_ZFM)) {
      expect(classificarAreaSuframa(info.uf, ibge)).toBe('ZFM');
    }
    for (const [ibge, info] of Object.entries(MUNICIPIOS_ALC)) {
      expect(classificarAreaSuframa(info.uf, ibge)).toBe('ALC');
    }
    // Manaus, Rio Preto da Eva, Presidente Figueiredo → ZFM
    expect(classificarAreaSuframa('AM', '1302603')).toBe('ZFM');
    expect(classificarAreaSuframa('AM', '1303569')).toBe('ZFM');
    expect(classificarAreaSuframa('AM', '1303536')).toBe('ZFM');
    // Tabatinga, Boa Vista, Bonfim, Macapá, Santana, Guajará-Mirim, Brasileia, Cruzeiro do Sul → ALC
    expect(classificarAreaSuframa('AM', '1304062')).toBe('ALC');
    expect(classificarAreaSuframa('RR', '1400100')).toBe('ALC');
    expect(classificarAreaSuframa('RR', '1400159')).toBe('ALC');
    expect(classificarAreaSuframa('AP', '1600303')).toBe('ALC');
    expect(classificarAreaSuframa('AP', '1600600')).toBe('ALC');
    expect(classificarAreaSuframa('RO', '1100106')).toBe('ALC');
    expect(classificarAreaSuframa('AC', '1200104')).toBe('ALC');
    expect(classificarAreaSuframa('AC', '1200203')).toBe('ALC');
    // Demais municípios de AM/AC/RO/RR → Amazônia Ocidental; SP → não elegível
    expect(classificarAreaSuframa('AM', '1302504')).toBe('AMAZONIA_OCIDENTAL');
    expect(classificarAreaSuframa('RO', '1100205')).toBe('AMAZONIA_OCIDENTAL');
    expect(classificarAreaSuframa('SP', '3550308')).toBe('NAO_ELEGIVEL');
    // UF inconsistente com IBGE → não elegível
    expect(classificarAreaSuframa('SP', '1302603')).toBe('NAO_ELEGIVEL');
  });

  it('RN-FIS-07: alíquota de desoneração ICMS SUFRAMA respeita origem geográfica e mercadoria importada (Res. SF 13/2012)', () => {
    expect(aliquotaIcmsDesoneracaoSuframaBp('SP', 'AM', '0')).toBe(700);
    expect(aliquotaIcmsDesoneracaoSuframaBp('BA', 'AM', '0')).toBe(1200);
    expect(aliquotaIcmsDesoneracaoSuframaBp('SP', 'AM', '1')).toBe(400);
    expect(aliquotaIcmsDesoneracaoSuframaBp('AM', 'AM', '0')).toBe(0);
  });

  it('RN-FIS-07: elegibilidade exige PJ, operação interestadual, área incentivada, ISUF válido e ativo', () => {
    const ok = verificarElegibilidadeSuframa({
      uf_origem: 'SP',
      uf_destino: 'AM',
      municipio_ibge_destino: '1302603',
      inscricao_suframa: ISUF_9_VALIDO,
      suframa_ativo: true,
      tipo_pessoa: 'PJ',
    });
    expect(ok).toEqual({
      elegivel: true,
      area: 'ZFM',
      isuf_normalizado: ISUF_9_VALIDO,
      aliquota_icms_desoneracao_bp: 700,
      c_enq_ipi: CENQ_IPI_ZFM,
    });

    // PF recusado
    expect(
      verificarElegibilidadeSuframa({
        uf_origem: 'SP',
        uf_destino: 'AM',
        municipio_ibge_destino: '1302603',
        inscricao_suframa: ISUF_9_VALIDO,
        tipo_pessoa: 'PF',
      }).elegivel,
    ).toBe(false);

    // Operação interna AM→AM recusada
    expect(
      verificarElegibilidadeSuframa({
        uf_origem: 'AM',
        uf_destino: 'AM',
        municipio_ibge_destino: '1302603',
        inscricao_suframa: ISUF_9_VALIDO,
        tipo_pessoa: 'PJ',
      }).elegivel,
    ).toBe(false);

    // SUFRAMA inativo recusado
    expect(
      verificarElegibilidadeSuframa({
        uf_origem: 'SP',
        uf_destino: 'AM',
        municipio_ibge_destino: '1302603',
        inscricao_suframa: ISUF_9_VALIDO,
        suframa_ativo: false,
        tipo_pessoa: 'PJ',
      }).elegivel,
    ).toBe(false);
  });

  it('RN-FIS-07: calcula desoneração SUFRAMA em centavos (half-up): ICMS 7%, PIS/COFINS CST 06, IPI Art. 81 RIPI e vNF líquido', () => {
    // R$ 1.000,00 (100000 centavos) de SP → Manaus (ZFM):
    // ICMS 7% = R$ 70,00 (7000); PIS 0,65% = R$ 6,50 (650); COFINS 3,00% = R$ 30,00 (3000); IPI 5% suspenso = R$ 50,00 (5000)
    const r = calcularDesoneracaoSuframa({
      valor_operacao_centavos: 100_000,
      uf_origem: 'SP',
      uf_destino: 'AM',
      municipio_ibge_destino: '1302603',
      inscricao_suframa: ISUF_9_VALIDO,
      suframa_ativo: true,
      tipo_pessoa: 'PJ',
      aliquota_pis_desconto_bp: 65,
      aliquota_cofins_desconto_bp: 300,
      aliquota_ipi_suspenso_bp: 500,
    });

    expect(r).toEqual({
      elegivel: true,
      area: 'ZFM',
      isuf_normalizado: ISUF_9_VALIDO,
      cst_icms: '40',
      v_icms_deson_centavos: 7_000,
      mot_des_icms: MOT_DES_ICMS_SUFRAMA,
      ind_deduz_deson: 1,
      cst_pis: '06',
      cst_cofins: '06',
      v_desconto_pis_centavos: 650,
      v_desconto_cofins_centavos: 3_000,
      cst_ipi: '55',
      c_enq_ipi: CENQ_IPI_ZFM,
      v_ipi_suspenso_centavos: 5_000,
      total_desoneracao_nfe_centavos: 10_650,
      valor_liquido_nfe_centavos: 89_350,
    });

    // ALC (Boa Vista/RR) com modalidade isenção IPI → CST 52 e cEnq 136
    const alc = calcularDesoneracaoSuframa({
      valor_operacao_centavos: 10_000,
      uf_origem: 'BA',
      uf_destino: 'RR',
      municipio_ibge_destino: '1400100',
      inscricao_suframa: ISUF_8_VALIDO,
      tipo_pessoa: 'PJ',
      modalidade_ipi: 'isencao',
    });
    expect(alc).toMatchObject({
      elegivel: true,
      area: 'ALC',
      v_icms_deson_centavos: 1_200,
      cst_ipi: '52',
      c_enq_ipi: CENQ_IPI_ALC,
      valor_liquido_nfe_centavos: 8_800,
    });

    // Amazônia Ocidental (fora de ZFM/ALC) → cEnq 135
    const amOc = calcularDesoneracaoSuframa({
      valor_operacao_centavos: 10_000,
      uf_origem: 'SP',
      uf_destino: 'RO',
      municipio_ibge_destino: '1100205',
      inscricao_suframa: ISUF_9_VALIDO,
      tipo_pessoa: 'PJ',
    });
    expect(amOc).toMatchObject({ elegivel: true, area: 'AMAZONIA_OCIDENTAL', c_enq_ipi: CENQ_IPI_AMAZONIA_OCIDENTAL });
  });

  it('RN-FIS-07: calcularDocumento integra desoneração SUFRAMA (CST 40, motDesICMS=7, indDeduzDeson=1) e deduz do v_nf', () => {
    const rIcmsSuframa = regra({
      uf_origem: 'SP',
      uf_destino: 'AM',
      codigo: '40',
      aliquota_icms: 70_000,
      suframa_desoneracao: true,
      mot_des_icms: '7',
      ind_deduz_deson: true,
      cst_pis: '06',
      aliquota_pis: null,
      cst_cofins: '06',
      aliquota_cofins: null,
    });
    const res = calcularDocumento({
      emitente: { uf: 'SP', crt: 3, regime_pis_cofins: 'nao_cumulativo', industrial_ipi: false },
      destinatario: {
        uf: 'AM',
        tipo_contribuinte: 'contribuinte',
        consumidor_final: false,
        tipo_pessoa: 'PJ',
        municipio_ibge: '1302603',
        inscricao_suframa: ISUF_9_VALIDO,
        suframa_ativo: true,
      },
      operacao: { finalidade: 'normal', data_emissao: '2026-12-06' },
      itens: [item({ cfop: '6109', valor_unitario_centavos: 100_000, valor_bruto_centavos: 100_000 })],
      regras: [rIcmsSuframa],
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.valor.itens[0]?.icms).toMatchObject({
      cst: '40',
      v_icms_deson: 7_000,
      mot_des_icms: '7',
      ind_deduz_deson: 1,
    });
    expect(res.valor.itens[0]?.pis).toEqual({ cst: '06' });
    expect(res.valor.itens[0]?.cofins).toEqual({ cst: '06' });
    expect(res.valor.totais.v_icms_deson).toBe(7_000);
    expect(res.valor.totais.v_nf).toBe(93_000);
  });

  it('RN-FIS-07: rastreamento PIN-e SUFRAMA valida 9 dígitos e máquina de estados determinística', () => {
    expect(validarPinSuframa('123456789')).toBe(true);
    expect(validarPinSuframa('12345678')).toBe(false);
    expect(validarPinSuframa('12345678a')).toBe(false);

    expect(transicionarStatusSuframa('pendente_pin', 'pin_gerado', '123456789')).toEqual({ ok: true, status: 'pin_gerado' });
    expect(transicionarStatusSuframa('pendente_pin', 'pin_gerado', '123')).toMatchObject({ ok: false });
    expect(transicionarStatusSuframa('pin_gerado', 'vistoriado', '123456789')).toEqual({ ok: true, status: 'vistoriado' });
    expect(transicionarStatusSuframa('vistoriado', 'internalizado', '123456789')).toEqual({ ok: true, status: 'internalizado' });
    expect(transicionarStatusSuframa('internalizado', 'rejeitado', '123456789')).toMatchObject({ ok: false });
    expect(transicionarStatusSuframa('rejeitado', 'pin_gerado', '987654321')).toEqual({ ok: true, status: 'pin_gerado' });
  });
});
