import { CriarEmpresaComPlanoEntrada, type Plano } from '@macuxierp/platform-sdk';
import { describe, expect, it } from 'vitest';
import {
  criarEstadoInicialNovaEmpresa,
  etapaDoCampoErro,
  montarCorpoCriarEmpresaComPlano,
  montarEmailCorporativo,
  planosCatalogoVisiveis,
  resumoFinanceiroPlano,
  rotulosModulosDoPlano,
  sugerirSubdominio,
  validarEtapa1NovaEmpresa,
  validarEtapa2NovaEmpresa,
  validarEtapa3NovaEmpresa,
} from './nova-empresa-helpers';

const PLANO_ESSENCIAL: Plano = {
  id: '11111111-1111-4111-8111-111111111111',
  codigo: 'essencial',
  versao: 1,
  nome: 'Essencial',
  ordem: 1,
  ativo: true,
  modalidade: 'por_usuario',
  preco_mensal_centavos: 29000,
  preco_por_vendedor_centavos: 0,
  minimo_mensal_centavos: 0,
  limite_usuarios: 3,
  limite_filiais_emissoras: 1,
  modulos: ['core', 'cadastros', 'pedido', 'faturamento', 'fiscal'],
  adicionais: [
    { codigo: 'usuario_extra', preco_unitario_centavos: 4900, incluidos: 0 },
    { codigo: 'filial_extra', preco_unitario_centavos: 9900, incluidos: 0 },
    { codigo: 'integracao_fdv', preco_unitario_centavos: 12000, incluidos: 0 },
  ],
  meses_gratis_anual: 2,
  dias_teste: 14,
  cobranca: true,
};

const PLANO_INATIVO: Plano = {
  ...PLANO_ESSENCIAL,
  id: '22222222-2222-4222-8222-222222222222',
  codigo: 'legado',
  nome: 'Legado',
  ordem: 2,
  ativo: false,
};

const PLANO_SEM_COBRANCA: Plano = {
  ...PLANO_ESSENCIAL,
  id: '33333333-3333-4333-8333-333333333333',
  codigo: 'piloto_interno',
  nome: 'Piloto Interno',
  ordem: 3,
  cobranca: false,
};

const PLANO_COMBO: Plano = {
  ...PLANO_ESSENCIAL,
  id: '44444444-4444-4444-8444-444444444444',
  codigo: 'combo_fdv',
  nome: 'Combo FDV',
  ordem: 4,
  modalidade: 'combo_fdv',
  preco_mensal_centavos: 0,
  preco_por_vendedor_centavos: 2500,
  minimo_mensal_centavos: 29000,
  limite_usuarios: 10,
  modulos: ['core', 'cadastros', 'pedido', 'faturamento', 'fiscal', 'integracao-fdv'],
  adicionais: [{ codigo: 'filial_extra', preco_unitario_centavos: 9900, incluidos: 0 }],
};

describe('T-0240: regras puras do assistente Nova empresa (ERP)', () => {
  it('sugere subdomínio limpo e rejeita reservados', () => {
    expect(sugerirSubdominio('Distribuidora Amazônia Peças')).toBe('distribuidora-amazonia-pecas');
    expect(sugerirSubdominio('erp')).toBe('');
    expect(sugerirSubdominio('mail')).toBe('');
    expect(sugerirSubdominio('bko')).toBe('');
  });

  it('filtra apenas planos ativos e comerciais em planosCatalogoVisiveis', () => {
    const visiveis = planosCatalogoVisiveis([PLANO_COMBO, PLANO_INATIVO, PLANO_SEM_COBRANCA, PLANO_ESSENCIAL]);
    expect(visiveis.map((p) => p.codigo)).toEqual(['essencial', 'combo_fdv']);
  });

  it('valida Etapa 1 incluindo CNPJ DV, subdomínio reservado/inválido, Número obrigatório, IE, CNAE, CEP, IBGE, e-mail e telefone', () => {
    const s = criarEstadoInicialNovaEmpresa([PLANO_ESSENCIAL, PLANO_COMBO]);
    expect(Object.keys(validarEtapa1NovaEmpresa(s))).toEqual(
      expect.arrayContaining(['cnpj', 'razao_social', 'slug_subdominio', 'numero']),
    );

    const invalidos = validarEtapa1NovaEmpresa({
      ...s,
      cnpj: '11.222.333/0001-99',
      razao_social: 'A',
      slug_subdominio: 'mail',
      numero: '   ',
      ie: '1',
      cnae_principal: '1234',
      cep: '69050',
      municipio_ibge: '13026',
      email_fiscal: 'nao-eh-email',
      telefone: '9299',
      uf: 'XX',
    });
    expect(invalidos.cnpj).toBeTruthy();
    expect(invalidos.razao_social).toBeTruthy();
    expect(invalidos.slug_subdominio).toContain('reservado');
    expect(invalidos.numero).toContain('número do endereço');
    expect(invalidos.ie).toBeTruthy();
    expect(invalidos.cnae_principal).toBeTruthy();
    expect(invalidos.cep).toBeTruthy();
    expect(invalidos.municipio_ibge).toBeTruthy();
    expect(invalidos.email_fiscal).toBeTruthy();
    expect(invalidos.telefone).toBeTruthy();
    expect(invalidos.uf).toBeTruthy();

    const subFormatoInvalido = validarEtapa1NovaEmpresa({
      ...s,
      cnpj: '11.222.333/0001-81',
      razao_social: 'DISTRIBUIDORA NORTE LTDA',
      slug_subdominio: 'a',
      numero: '100',
    });
    expect(subFormatoInvalido.slug_subdominio).toContain('2 a 32');

    const valido = validarEtapa1NovaEmpresa({
      ...s,
      cnpj: '11.222.333/0001-81',
      razao_social: 'DISTRIBUIDORA NORTE LTDA',
      slug_subdominio: 'norte-pecas',
      numero: '100',
      ie: '041234567',
      cnae_principal: '4530701',
      cep: '69050-001',
      municipio_ibge: '1302603',
      email_fiscal: 'fiscal@norte.example',
      telefone: '(92) 99999-0000',
      uf: 'AM',
    });
    expect(valido).toEqual({});

    const ieIsentoValido = validarEtapa1NovaEmpresa({
      ...s,
      cnpj: '11.222.333/0001-81',
      razao_social: 'DISTRIBUIDORA NORTE LTDA',
      slug_subdominio: 'norte-pecas',
      numero: 'S/N',
      ie_isento: true,
      ie: 'ISENTO',
    });
    expect(ieIsentoValido).toEqual({});
  });

  it('valida Etapa 2 (plano ausente/inativo e vendedores_fdv no Combo FDV)', () => {
    const base = criarEstadoInicialNovaEmpresa([PLANO_ESSENCIAL, PLANO_COMBO]);
    expect(validarEtapa2NovaEmpresa({ ...base, plano_id: '' }, [PLANO_ESSENCIAL])).toHaveProperty('plano_id');
    expect(validarEtapa2NovaEmpresa({ ...base, plano_id: PLANO_INATIVO.id }, [PLANO_INATIVO])).toHaveProperty('plano_id');
    expect(
      validarEtapa2NovaEmpresa({ ...base, plano_id: PLANO_COMBO.id, vendedores_fdv: 0 }, [PLANO_COMBO]),
    ).toHaveProperty('vendedores_fdv');
    expect(
      validarEtapa2NovaEmpresa({ ...base, plano_id: PLANO_COMBO.id, vendedores_fdv: 5 }, [PLANO_COMBO]),
    ).toEqual({});
  });

  it('valida Etapa 3 com falhas isoladas de senha (8+, letras, especial) e admin opcional', () => {
    const base = {
      ...criarEstadoInicialNovaEmpresa([PLANO_ESSENCIAL, PLANO_COMBO]),
      slug_subdominio: 'norte-pecas',
      admin_nome: 'Gestor Norte',
      admin_usuario: 'gestor.norte',
    };

    // Curta (< 8)
    expect(validarEtapa3NovaEmpresa({ ...base, admin_senha: 'Ab#1' }).admin_senha).toBeTruthy();
    // Sem letra
    expect(validarEtapa3NovaEmpresa({ ...base, admin_senha: '1234567#' }).admin_senha).toBeTruthy();
    // Sem caractere especial
    expect(validarEtapa3NovaEmpresa({ ...base, admin_senha: 'Senha2026' }).admin_senha).toBeTruthy();
    // Válida
    expect(validarEtapa3NovaEmpresa({ ...base, admin_senha: 'Senha#2026' })).toEqual({});
    expect(montarEmailCorporativo('gestor.norte', 'norte-pecas')).toBe('gestor.norte@norte-pecas.macuxifdv.com.br');

    // Opcional desmarcado
    expect(validarEtapa3NovaEmpresa({ ...base, criar_admin: false, admin_nome: '', admin_usuario: '', admin_senha: '' })).toEqual({});
  });

  it('calcula resumo financeiro para mensal, anual, teste 14 dias, piso Combo FDV, adicionais e piloto sem jargão BKO', () => {
    const base = criarEstadoInicialNovaEmpresa([PLANO_ESSENCIAL, PLANO_COMBO]);
    expect(rotulosModulosDoPlano(PLANO_ESSENCIAL)).not.toContain('BKO');

    const mensalExtras = resumoFinanceiroPlano(PLANO_ESSENCIAL, {
      ...base,
      plano_id: PLANO_ESSENCIAL.id,
      ciclo: 'mensal',
      modo_inicio: 'ativa',
      usuarios_extras: 2,
      filiais_extras: 1,
      integracao_fdv_avulsa: true,
    });
    // 29000 + 2*4900 + 9900 + 12000 = 60700
    expect(mensalExtras.mensalCentavos).toBe(60700);
    expect(mensalExtras.textoPrincipal).toContain('607,00/mês');
    expect(mensalExtras.detalhe).toBe('');

    const teste14 = resumoFinanceiroPlano(PLANO_ESSENCIAL, {
      ...base,
      plano_id: PLANO_ESSENCIAL.id,
      ciclo: 'mensal',
      modo_inicio: 'teste_14_dias',
    });
    expect(teste14.textoPrincipal).toContain('após 14 dias grátis');

    const pisoCombo = resumoFinanceiroPlano(PLANO_COMBO, {
      ...base,
      plano_id: PLANO_COMBO.id,
      ciclo: 'mensal',
      vendedores_fdv: 4, // 4 * 2500 = 10000 < piso 29000
      modo_inicio: 'ativa',
    });
    expect(pisoCombo.mensalCentavos).toBe(29000);

    const anualCombo = resumoFinanceiroPlano(PLANO_COMBO, {
      ...base,
      plano_id: PLANO_COMBO.id,
      ciclo: 'anual',
      vendedores_fdv: 20,
      modo_inicio: 'ativa',
    });
    expect(anualCombo.mensalCentavos).toBe(50000);
    expect(anualCombo.anualCentavos).toBe(500000);
    expect(anualCombo.detalhe).toContain('Equivalente a');

    const piloto = resumoFinanceiroPlano(PLANO_ESSENCIAL, {
      ...base,
      plano_id: PLANO_ESSENCIAL.id,
      modo_inicio: 'piloto',
    });
    expect(piloto.mensalCentavos).toBe(0);
    expect(piloto.textoPrincipal).toBe('Sem cobrança');
    expect(piloto.detalhe).toBe('');
  });

  it('mapeia etapaDoCampoErro corretamente para etapas 1, 2 e 3', () => {
    expect(etapaDoCampoErro({ slug_subdominio: 'Já em uso' })).toBe(1);
    expect(etapaDoCampoErro({ cnae_principal: 'Inválido' })).toBe(1);
    expect(etapaDoCampoErro({ plano_id: 'Obrigatório' })).toBe(2);
    expect(etapaDoCampoErro({ admin_email: 'Já em uso' })).toBe(3);
    expect(etapaDoCampoErro({})).toBeNull();
  });

  it('monta payload validado por CriarEmpresaComPlanoEntrada sem código manual, respeitando podeUsarPiloto e criar_admin', () => {
    const s = {
      ...criarEstadoInicialNovaEmpresa([PLANO_ESSENCIAL, PLANO_COMBO]),
      cnpj: '11.222.333/0001-81',
      razao_social: 'DISTRIBUIDORA NORTE LTDA',
      nome_fantasia: 'Distribuidora Norte',
      ie_isento: true,
      inscricao_municipal: '778899',
      cep: '69050-001',
      logradouro: 'AV CONSTANTINO NERY',
      numero: '1500',
      bairro: 'CHAPADA',
      municipio_ibge: '1302603',
      uf: 'AM',
      slug_subdominio: 'norte-pecas',
      plano_id: PLANO_ESSENCIAL.id,
      ciclo: 'anual' as const,
      modo_inicio: 'teste_14_dias' as const,
      integracao_fdv_avulsa: true,
      admin_nome: 'Gestor Norte',
      admin_usuario: 'gestor',
      admin_senha: 'Senha#2026',
      admin_deve_trocar_senha: true,
      admin_ativar_email: true,
    };
    const corpo = montarCorpoCriarEmpresaComPlano(
      s,
      [PLANO_ESSENCIAL, PLANO_COMBO],
      '99999999-9999-4999-8999-999999999999',
    );
    const parsed = CriarEmpresaComPlanoEntrada.parse(corpo);
    expect(parsed.empresa.slug).toBeNull();
    expect(parsed.empresa.uf).toBe('AM');
    expect(parsed.cadastro?.ie).toBe('ISENTO');
    expect(parsed.cadastro?.slug_subdominio).toBe('norte-pecas');
    expect(parsed.assinatura.adicionais).toEqual({ integracao_fdv: 1 });
    expect(parsed.admin?.email).toBe('gestor@norte-pecas.macuxifdv.com.br');
    expect(parsed.admin?.ativar_email_corporativo).toBe(true);

    // Operador sem permissão de piloto cai para 'ativa' e criar_admin: false omite admin
    const semPilotoSemAdmin = montarCorpoCriarEmpresaComPlano(
      { ...s, modo_inicio: 'piloto', criar_admin: false },
      [PLANO_ESSENCIAL, PLANO_COMBO],
      '88888888-8888-4888-8888-888888888888',
      { podeUsarPiloto: false },
    );
    const parsed2 = CriarEmpresaComPlanoEntrada.parse(semPilotoSemAdmin);
    expect(parsed2.assinatura.modo_inicio).toBe('ativa');
    expect(parsed2.admin).toBeUndefined();
  });
});

