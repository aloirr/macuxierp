import { describe, expect, it } from 'vitest';
import {
  assinaturaPermiteIntegracaoFdv,
  calcularResumoFinanceiroLicencas,
  calcularUnitarioAdicionalCentavos,
  CODIGOS_ERRO_PLANOS,
  comporUnitariosNoPlano,
  conferirNovoUsuario,
  conferirTrocaDePlano,
  fimDoTeste,
  mensagemLicencasEsgotadas,
  modulosDaAssinatura,
  planosLigados,
  type Plano,
  valorAnual,
  valorMensal,
} from './planos';

// Planos fictícios de exemplo (RN-PLA-01: nenhum preço comercial hardcoded no SDK).
const PLANO_A: Plano = {
  id: '00000000-0000-4000-8000-000000000001',
  codigo: 'exemplo_a',
  versao: 1,
  nome: 'Exemplo A',
  ordem: 1,
  ativo: true,
  modalidade: 'por_usuario',
  preco_mensal_centavos: 10000,
  preco_por_vendedor_centavos: 0,
  minimo_mensal_centavos: 0,
  limite_usuarios: 3,
  limite_filiais_emissoras: 1,
  modulos: ['core', 'cadastros', 'pedido', 'faturamento', 'fiscal'],
  adicionais: [
    { codigo: 'usuario_extra', preco_unitario_centavos: 2000, incluidos: 0 },
    { codigo: 'filial_extra', preco_unitario_centavos: 5000, incluidos: 0 },
    { codigo: 'integracao_fdv', preco_unitario_centavos: 7000, incluidos: 0 },
  ],
  meses_gratis_anual: 2,
  dias_teste: 14,
  cobranca: true,
};

const PLANO_D: Plano = {
  ...PLANO_A,
  id: '00000000-0000-4000-8000-000000000002',
  codigo: 'exemplo_d',
  nome: 'Exemplo D',
  modalidade: 'combo_fdv',
  preco_mensal_centavos: 0,
  preco_por_vendedor_centavos: 1500,
  minimo_mensal_centavos: 10000,
  limite_usuarios: null,
  limite_filiais_emissoras: null,
  modulos: ['core', 'cadastros', 'pedido', 'faturamento', 'fiscal', 'integracao-fdv'],
  adicionais: [],
};

const PLANO_INTERNO: Plano = {
  ...PLANO_D,
  id: '00000000-0000-4000-8000-000000000003',
  codigo: 'exemplo_interno',
  nome: 'Exemplo Interno',
  modalidade: 'interno',
  preco_por_vendedor_centavos: 0,
  minimo_mensal_centavos: 0,
  meses_gratis_anual: 0,
  dias_teste: 0,
  cobranca: false,
};

describe('platform-sdk/planos (T-0054, ADR 0022)', () => {
  it('RN-PLA-01: modulosDaAssinatura sempre inclui core e acrescenta integracao-fdv quando adicional contratado', () => {
    expect(modulosDaAssinatura({ modulos: ['cadastros'] })).toEqual(['core', 'cadastros']);
    expect(assinaturaPermiteIntegracaoFdv(PLANO_A, {})).toBe(false);
    expect(assinaturaPermiteIntegracaoFdv(PLANO_A, { integracao_fdv: 1 })).toBe(true);
    expect(modulosDaAssinatura(PLANO_A, { integracao_fdv: 1 })).toContain('integracao-fdv');
  });

  it('RN-PLA-04: conferirNovoUsuario libera sem assinatura, recusa TESTE_VENCIDO e LICENCAS_ESGOTADAS (usuarios e filiais)', () => {
    expect(conferirNovoUsuario(null, { item: 'usuarios' })).toEqual({ ok: true });

    expect(
      conferirNovoUsuario(
        {
          teste_vencido: true,
          usuarios_contratados: 10,
          usuarios_em_uso: 1,
          filiais_emissoras_contratadas: 5,
          filiais_emissoras_em_uso: 0,
        },
        { item: 'usuarios' },
      ),
    ).toEqual({ ok: false, codigo: CODIGOS_ERRO_PLANOS.testeVencido });

    expect(
      conferirNovoUsuario(
        {
          teste_vencido: false,
          usuarios_contratados: 3,
          usuarios_em_uso: 3,
          filiais_emissoras_contratadas: 1,
          filiais_emissoras_em_uso: 0,
        },
        { item: 'usuarios' },
      ),
    ).toEqual({
      ok: false,
      codigo: CODIGOS_ERRO_PLANOS.licencasEsgotadas,
      detalhes: { item: 'usuarios', contratado: 3, em_uso: 3 },
    });

    expect(
      conferirNovoUsuario(
        {
          teste_vencido: false,
          usuarios_contratados: null,
          usuarios_em_uso: 50,
          filiais_emissoras_contratadas: 1,
          filiais_emissoras_em_uso: 1,
        },
        { item: 'filiais_emissoras' },
      ),
    ).toEqual({
      ok: false,
      codigo: CODIGOS_ERRO_PLANOS.licencasEsgotadas,
      detalhes: { item: 'filiais_emissoras', contratado: 1, em_uso: 1 },
    });

    expect(mensagemLicencasEsgotadas('usuarios')).toContain('usuário');
    expect(mensagemLicencasEsgotadas('filiais_emissoras')).toContain('filial emissora');
  });

  it('RN-PLA-05: conferirTrocaDePlano recusa abaixo do uso item a item e aceita quando adicionais cobrem o uso', () => {
    const r = conferirTrocaDePlano(PLANO_A, {}, { usuarios_em_uso: 5, filiais_emissoras_em_uso: 2 });
    expect(r).toEqual({
      ok: false,
      codigo: CODIGOS_ERRO_PLANOS.planoAbaixoDoUso,
      itens: [
        { item: 'usuarios', contratado: 3, em_uso: 5 },
        { item: 'filiais_emissoras', contratado: 1, em_uso: 2 },
      ],
    });
    expect(
      conferirTrocaDePlano(
        PLANO_A,
        { usuario_extra: 2, filial_extra: 1 },
        { usuarios_em_uso: 5, filiais_emissoras_em_uso: 2 },
      ),
    ).toEqual({ ok: true });
    expect(conferirTrocaDePlano(PLANO_D, {}, { usuarios_em_uso: 99, filiais_emissoras_em_uso: 20 })).toEqual({ ok: true });
  });

  it('RN-PLA-06: valorMensal, valorAnual e fimDoTeste em centavos inteiros e datas no fuso da empresa', () => {
    expect(valorMensal(PLANO_A, { usuario_extra: 2, integracao_fdv: 1 })).toBe(10000 + 4000 + 7000);
    expect(valorAnual(PLANO_A, { usuario_extra: 2, integracao_fdv: 1 })).toBe(10 * 21000);

    // Combo FDV: aplica mínimo quando vendedores * preço < mínimo
    expect(valorMensal(PLANO_D, {}, 4)).toBe(10000);
    expect(valorMensal(PLANO_D, {}, 10)).toBe(15000);
    expect(valorAnual(PLANO_D, {}, 10)).toBe(150000);

    // Interno / Piloto: sempre 0
    expect(valorMensal(PLANO_INTERNO, {}, 30)).toBe(0);
    expect(valorAnual(PLANO_INTERNO, {}, 30)).toBe(0);

    // Teste de 14 dias começando em 28/11/2026 termina em 11/12/2026 inclusive
    expect(fimDoTeste('2026-11-28', 14)).toBe('2026-12-11');
    expect(fimDoTeste('2026-11-28', 0)).toBeNull();
  });

  it('bandeira MACUXIERP_PLANOS é desligada por padrão e liga só com 1', () => {
    expect(planosLigados({})).toBe(false);
    expect(planosLigados({ MACUXIERP_PLANOS: '0' })).toBe(false);
    expect(planosLigados({ MACUXIERP_PLANOS: 'true' })).toBe(false);
    expect(planosLigados({ MACUXIERP_PLANOS: '1' })).toBe(true);
  });

  it('RN-PLA-06: calcularUnitarioAdicionalCentavos aplica +15% HALF_UP em centavos inteiros sem float', () => {
    // Essencial (6000 / 11000)
    expect(calcularUnitarioAdicionalCentavos(6000)).toBe(6900);
    expect(calcularUnitarioAdicionalCentavos(11000)).toBe(12650);
    // Profissional (5000 / 9500)
    expect(calcularUnitarioAdicionalCentavos(5000)).toBe(5750);
    expect(calcularUnitarioAdicionalCentavos(9500)).toBe(10925);
    // Empresarial (3400 / 6200)
    expect(calcularUnitarioAdicionalCentavos(3400)).toBe(3910);
    expect(calcularUnitarioAdicionalCentavos(6200)).toBe(7130);
    // Caso de arredondamento HALF_UP exato (.50 sobe para cima): 10 * 115 = 1150 -> 11.50 -> 12
    expect(calcularUnitarioAdicionalCentavos(10)).toBe(12);
    // 333 * 115 = 38295 -> 382.95 -> 383
    expect(calcularUnitarioAdicionalCentavos(333)).toBe(383);
    expect(calcularUnitarioAdicionalCentavos(0)).toBe(0);
    expect(calcularUnitarioAdicionalCentavos(-500)).toBe(0);
  });

  it('RN-PLA-01 / RN-PLA-06: comporUnitariosNoPlano usa unit_plano_centavos do catálogo e deriva soma exata no fallback', () => {
    const essencialV2: Plano = {
      ...PLANO_A,
      codigo: 'essencial',
      versao: 2,
      preco_mensal_centavos: 29000,
      limite_usuarios: 3,
      limite_filiais_emissoras: 1,
      adicionais: [
        { codigo: 'usuario_extra', preco_unitario_centavos: 6900, unit_plano_centavos: 6000, incluidos: 0 },
        { codigo: 'filial_extra', preco_unitario_centavos: 12650, unit_plano_centavos: 11000, incluidos: 0 },
        { codigo: 'integracao_fdv', preco_unitario_centavos: 14900, incluidos: 0 },
      ],
    };
    expect(comporUnitariosNoPlano(essencialV2)).toEqual({ usuarioCentavos: 6000, filialCentavos: 11000 });
    expect(3 * 6000 + 1 * 11000).toBe(29000);

    // Fallback sem unit_plano_centavos (ex.: assinatura v1)
    const essencialV1: Plano = {
      ...essencialV2,
      versao: 1,
      adicionais: [
        { codigo: 'usuario_extra', preco_unitario_centavos: 3900, incluidos: 0 },
        { codigo: 'filial_extra', preco_unitario_centavos: 9900, incluidos: 0 },
      ],
    };
    const compV1 = comporUnitariosNoPlano(essencialV1);
    expect(compV1).toEqual({ usuarioCentavos: 6000, filialCentavos: 11000 });
    expect(comporUnitariosNoPlano(PLANO_INTERNO)).toEqual({ usuarioCentavos: 0, filialCentavos: 0 });
  });

  it('RN-PLA-06: calcularResumoFinanceiroLicencas decompõe Plano + Adicionais (+15%) + Avulsos = Total (bate com valorMensal)', () => {
    const essencialV2: Plano = {
      ...PLANO_A,
      codigo: 'essencial',
      versao: 2,
      preco_mensal_centavos: 29000,
      limite_usuarios: 3,
      limite_filiais_emissoras: 1,
      adicionais: [
        { codigo: 'usuario_extra', preco_unitario_centavos: 6900, unit_plano_centavos: 6000, incluidos: 0 },
        { codigo: 'filial_extra', preco_unitario_centavos: 12650, unit_plano_centavos: 11000, incluidos: 0 },
        { codigo: 'integracao_fdv', preco_unitario_centavos: 14900, incluidos: 0 },
      ],
    };
    const adicionais = { usuario_extra: 3, filial_extra: 1, integracao_fdv: 1 };
    const resumo = calcularResumoFinanceiroLicencas(essencialV2, adicionais);
    expect(resumo).toEqual({
      planoBaseCentavos: 29000,
      adicionaisPacoteCentavos: 33350, // 3*6900 (20700) + 1*12650
      qtdAdicionaisPacote: 4,
      modulosAvulsosCentavos: 14900,
      qtdModulosAvulsos: 1,
      totalMensalCentavos: 77250,
      totalAnualCentavos: 772500,
    });
    expect(resumo.totalMensalCentavos).toBe(valorMensal(essencialV2, adicionais));
    expect(resumo.totalAnualCentavos).toBe(valorAnual(essencialV2, adicionais));

    expect(calcularResumoFinanceiroLicencas(PLANO_INTERNO, {})).toEqual({
      planoBaseCentavos: 0,
      adicionaisPacoteCentavos: 0,
      qtdAdicionaisPacote: 0,
      modulosAvulsosCentavos: 0,
      qtdModulosAvulsos: 0,
      totalMensalCentavos: 0,
      totalAnualCentavos: 0,
    });
  });
});

