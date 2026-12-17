import type { FichaAssinatura, LicencaModuloPlataforma, Plano } from '@macuxierp/platform-sdk';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { MANIFESTOS } from '@/lib/manifestos';
import {
  calcularSituacaoLicenca,
  contarUsuariosDoModulo,
  formatarReaisCentavos,
  montarAdicionaisDosSteppers,
  montarLinhasBko,
  montarModeloComercialLicencas,
  type UsuarioResumoLicenca,
} from './modelo-licencas';

const routerPushMock = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: routerPushMock, refresh: vi.fn() }) }));
vi.mock('@/lib/acoes-cliente', () => ({
  alterarModulosAcao: vi.fn(),
  trocarPlanoAcao: vi.fn(),
  alterarAssinaturaBkoAcao: vi.fn(),
}));

const acoesCapturadas = vi.hoisted(() => [] as { rotulo: string; aoAcionar: () => void }[]);
vi.mock('@macuxierp/ui', async (orig) => {
  const real = await orig<typeof import('@macuxierp/ui')>();
  return {
    ...real,
    MenuAcoes: (props: Parameters<typeof real.MenuAcoes>[0]) => {
      for (const a of props.acoes) acoesCapturadas.push({ rotulo: a.rotulo, aoAcionar: a.aoAcionar });
      return real.MenuAcoes(props);
    },
  };
});

import { TelaLicencas } from './tela-licencas';

const PLANO_ESSENCIAL_V2: Plano = {
  id: '00000000-0000-4000-8000-000000000101',
  codigo: 'essencial',
  versao: 2,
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
    { codigo: 'usuario_extra', preco_unitario_centavos: 6900, unit_plano_centavos: 6000, incluidos: 0 },
    { codigo: 'filial_extra', preco_unitario_centavos: 12650, unit_plano_centavos: 11000, incluidos: 0 },
    { codigo: 'integracao_fdv', preco_unitario_centavos: 14900, incluidos: 0 },
  ],
  meses_gratis_anual: 2,
  dias_teste: 14,
  cobranca: true,
};

const PLANO_PROFISSIONAL_V2: Plano = {
  id: '00000000-0000-4000-8000-000000000102',
  codigo: 'profissional',
  versao: 2,
  nome: 'Profissional',
  ordem: 2,
  ativo: true,
  modalidade: 'por_usuario',
  preco_mensal_centavos: 59000,
  preco_por_vendedor_centavos: 0,
  minimo_mensal_centavos: 0,
  limite_usuarios: 8,
  limite_filiais_emissoras: 2,
  modulos: ['core', 'cadastros', 'pedido', 'faturamento', 'fiscal', 'integracao-fdv'],
  adicionais: [
    { codigo: 'usuario_extra', preco_unitario_centavos: 5750, unit_plano_centavos: 5000, incluidos: 0 },
    { codigo: 'filial_extra', preco_unitario_centavos: 10925, unit_plano_centavos: 9500, incluidos: 0 },
  ],
  meses_gratis_anual: 2,
  dias_teste: 14,
  cobranca: true,
};

const ASSINATURA_ESSENCIAL: FichaAssinatura = {
  id: '00000000-0000-4000-8000-000000000201',
  tenant_id: '11111111-1111-4111-8111-111111111111',
  plano: PLANO_ESSENCIAL_V2,
  ciclo: 'mensal',
  adicionais: { usuario_extra: 3, filial_extra: 1, integracao_fdv: 1 },
  teste_ate: null,
  teste_vencido: false,
  paga: true,
  vendedores_fdv: null,
  vendedores_fdv_em: null,
  usuarios: { contratado: 6, em_uso: 5 },
  filiais_emissoras: { contratado: 2, em_uso: 1 },
  modulos_do_plano: ['core', 'cadastros', 'pedido', 'faturamento', 'fiscal', 'integracao-fdv'],
  valor_mensal_centavos: 77250,
  valor_anual_centavos: 772500,
};

const MODULOS_SALVOS: LicencaModuloPlataforma[] = [
  { modulo: 'core', ativo: true, valido_ate: null },
  { modulo: 'cadastros', ativo: true, valido_ate: null },
  { modulo: 'pedido', ativo: true, valido_ate: null },
  { modulo: 'faturamento', ativo: true, valido_ate: null },
  { modulo: 'fiscal', ativo: true, valido_ate: null },
  { modulo: 'integracao-fdv', ativo: true, valido_ate: null },
];

const USUARIOS: UsuarioResumoLicenca[] = [
  { perfil: 'administrador', situacao: 'ativo' },
  { perfil: 'vendedor', situacao: 'ativo' },
  { perfil: 'faturista', situacao: 'ativo' },
  { perfil: 'vendedor', situacao: 'inativo' },
];

const DEPS = MANIFESTOS.map((m) => ({ id: m.id, depende: m.depende }));

describe('modelo-licencas: regras puras, adicionais +15% e SYS-07', () => {
  it('calcula Regular, No limite, Excedida, Vencida e Inativa', () => {
    expect(calcularSituacaoLicenca({ ativo: true, vencida: false, testeVencido: false, usuariosEmUso: 3, contratadas: 5 })).toBe('regular');
    expect(calcularSituacaoLicenca({ ativo: true, vencida: false, testeVencido: false, usuariosEmUso: 5, contratadas: 5 })).toBe('no_limite');
    expect(calcularSituacaoLicenca({ ativo: true, vencida: false, testeVencido: false, usuariosEmUso: 6, contratadas: 5 })).toBe('excedida');
    expect(calcularSituacaoLicenca({ ativo: true, vencida: false, testeVencido: true, usuariosEmUso: 1, contratadas: 5 })).toBe('excedida');
    expect(calcularSituacaoLicenca({ ativo: true, vencida: true, testeVencido: false, usuariosEmUso: 1, contratadas: 5 })).toBe('vencida');
    expect(calcularSituacaoLicenca({ ativo: false, vencida: false, testeVencido: false, usuariosEmUso: 0, contratadas: 5 })).toBe('inativa');
    expect(calcularSituacaoLicenca({ ativo: true, vencida: false, testeVencido: false, usuariosEmUso: 10, contratadas: null })).toBe('regular');
  });

  it('conta apenas usuários ativos com perfil autorizado pelo manifesto do módulo', () => {
    expect(contarUsuariosDoModulo('cadastros', USUARIOS, MANIFESTOS)).toBe(3);
    expect(contarUsuariosDoModulo('cadastros', null, MANIFESTOS)).toBeNull();
  });

  it('RN-PLA-06: modelo comercial calcula adicionais +15% sem alterar plano e soma exata em centavos', () => {
    const modelo = montarModeloComercialLicencas({
      assinatura: ASSINATURA_ESSENCIAL,
      quantidades: { usuarios_bko: 6, filiais_emissoras: 2, integracao_fdv: 1 },
      modulosAtivos: ['core', 'cadastros', 'pedido', 'faturamento', 'fiscal', 'integracao-fdv'],
    });
    expect(modelo.linhas).toHaveLength(3);
    expect(modelo.linhas[0]).toMatchObject({
      id: 'usuarios_bko',
      subtitulo: 'No plano: 3 un · R$ 60,00/un',
      emUso: 5,
      contratadas: 6,
      qtdAdicionais: 3,
      unitAdicionalCentavos: 6900,
      subtotalCentavos: 20700,
      situacao: 'regular',
    });
    expect(modelo.linhas[1]).toMatchObject({
      id: 'filiais_emissoras',
      subtitulo: 'No plano: 1 un · R$ 110,00/un',
      emUso: 1,
      contratadas: 2,
      qtdAdicionais: 1,
      unitAdicionalCentavos: 12650,
      subtotalCentavos: 12650,
      situacao: 'regular',
    });
    expect(modelo.linhas[2]).toMatchObject({
      id: 'integracao_fdv',
      nome: 'Integração (API / Conector)',
      emUso: 1,
      contratadas: 1,
      unitAdicionalCentavos: 14900,
      subtotalCentavos: 14900,
      situacao: 'no_limite',
    });
    expect(modelo.resumo).toEqual({
      planoBaseCentavos: 29000,
      adicionaisPacoteCentavos: 33350,
      qtdAdicionaisPacote: 4,
      modulosAvulsosCentavos: 14900,
      qtdModulosAvulsos: 1,
      totalMensalCentavos: 77250,
      totalAnualCentavos: 772500,
    });
    expect(formatarReaisCentavos(77250)).toBe('R$ 772,50');
    expect(montarAdicionaisDosSteppers(ASSINATURA_ESSENCIAL, { usuarios_bko: 7, filiais_emissoras: 1, integracao_fdv: 0 })).toEqual({
      usuario_extra: 4,
    });
  });

  it('sinaliza LICENCA_EXCEDIDA quando stepper fica abaixo de emUso', () => {
    const modelo = montarModeloComercialLicencas({
      assinatura: ASSINATURA_ESSENCIAL,
      quantidades: { usuarios_bko: 4, filiais_emissoras: 1, integracao_fdv: 0 },
      modulosAtivos: ['core', 'cadastros', 'integracao-fdv'],
    });
    expect(modelo.excedidas.map((x) => x.id)).toEqual(['usuarios_bko', 'integracao_fdv']);
    expect(modelo.alteracoesPendentes).toBe(3);
  });
});

describe('TelaLicencas: Nova Tela Comercial (Superadmin e BKO) + Retrocompatibilidade', () => {
  it('Superadmin com assinatura: exibe pílula do plano com preço, steppers −/+, adicionais +15%, 4 KPIs, Regular sem selo verde e barra única', () => {
    const html = renderToStaticMarkup(
      <TelaLicencas
        modo="plataforma"
        empresaId={ASSINATURA_ESSENCIAL.tenant_id}
        empresaNome="Distribuidora Amazônia"
        empresaCodigo="EX0104"
        fuso="America/Manaus"
        editavel
        modulosSalvos={MODULOS_SALVOS}
        usuarios={USUARIOS}
        deps={DEPS}
        planosAtivos
        assinatura={ASSINATURA_ESSENCIAL}
        planos={[PLANO_ESSENCIAL_V2, PLANO_PROFISSIONAL_V2]}
      />,
    );
    expect(html).toContain('<h1>Licenças</h1>');
    expect(html).toContain('Plano Essencial · R$ 290,00/mês');
    expect(html).toContain('Ciclo mensal · Anual com 2 meses grátis · NF-e ilimitada');
    expect(html).toContain('Distribuidora Amazônia');
    expect(html).toContain('EX0104');
    // Cabeçalhos das 8 colunas da Tabela Modelo 1
    expect(html).toContain('>Módulo / Licença<');
    expect(html).toContain('>Em uso<');
    expect(html).toContain('>Contratadas<');
    expect(html).toContain('>Adicionais<');
    expect(html).toContain('>Unit. adicional<');
    expect(html).toContain('>Subtotal<');
    expect(html).toContain('>Situação<');
    expect(html).toContain('>Ações<');
    // Steppers − / + presentes nas 3 linhas comerciais
    expect(html).toContain('Aumentar Usuários BKO');
    expect(html).toContain('Aumentar Filiais emissoras (NF-e)');
    expect(html).toContain('Aumentar Integração (API / Conector)');
    expect(html).toContain('No plano: 3 un · R$ 60,00/un');
    expect(html).toContain('No plano: 1 un · R$ 110,00/un');
    expect(html).toContain('R$ 69,00');
    expect(html).toContain('R$ 126,50');
    expect(html).toContain('R$ 149,00');
    // 4 KPIs
    expect(html).toContain('Plano atual');
    expect(html).toContain('Licenças adicionais (+15%)');
    expect(html).toContain('Módulos avulsos');
    expect(html).toContain('Total mensal');
    expect(html).toContain('R$ 772,50/mês');
    // Selo só na exceção (Regular em texto limpo, ZERO badge verde)
    expect(html).toContain('<span class="situacao-ativa-texto">Regular</span>');
    expect(html).toContain('<span class="selo selo-aviso">No limite</span>');
    expect(html).not.toContain('selo-ativo');
    // Barra única inferior
    expect(html).toContain('>Salvar alterações<');
    expect(html).toContain('>Trocar plano<');
    expect(html).toContain('Sem alterações pendentes');
    // Independência de marca ERP
    expect(html).not.toContain('Macuxi FDV');
    expect(html).not.toContain('Força de Vendas');
    expect(html).not.toContain('Baixar app');
  });

  it('BKO com assinatura: exibe os mesmos steppers −/+, adicionais +15%, 4 KPIs e barra única com Salvar alterações e Trocar plano', () => {
    const html = renderToStaticMarkup(
      <TelaLicencas
        modo="bko"
        fuso="America/Manaus"
        linhas={[]}
        assinatura={ASSINATURA_ESSENCIAL}
        planos={[PLANO_ESSENCIAL_V2, PLANO_PROFISSIONAL_V2]}
        modulosAtivos={['core', 'cadastros', 'pedido', 'faturamento', 'fiscal', 'integracao-fdv']}
        podeVerUsuarios
        editavel
      />,
    );
    expect(html).toContain('<h1>Licenças</h1>');
    expect(html).toContain('Plano Essencial · R$ 290,00/mês');
    expect(html).toContain('Aumentar Usuários BKO');
    expect(html).toContain('Aumentar Filiais emissoras (NF-e)');
    expect(html).toContain('Aumentar Integração (API / Conector)');
    expect(html).toContain('R$ 772,50/mês');
    expect(html).toContain('>Salvar alterações<');
    expect(html).toContain('>Trocar plano<');
    expect(html).not.toContain('Macuxi FDV');
    expect(html).not.toContain('Força de Vendas');
    expect(html).not.toContain('Baixar app');
  });

  it('Exibe bloco LICENCA_EXCEDIDA e selo Excedida quando emUso supera contratadas', () => {
    const excedida: FichaAssinatura = {
      ...ASSINATURA_ESSENCIAL,
      adicionais: {},
      usuarios: { contratado: 3, em_uso: 5 },
      filiais_emissoras: { contratado: 1, em_uso: 1 },
    };
    const html = renderToStaticMarkup(
      <TelaLicencas
        modo="bko"
        fuso="America/Manaus"
        linhas={[]}
        assinatura={excedida}
        planos={[PLANO_ESSENCIAL_V2]}
        podeVerUsuarios
        editavel
      />,
    );
    expect(html).toContain('LICENCA_EXCEDIDA');
    expect(html).toContain('Ajuste necessário antes de salvar');
    expect(html).toContain('<span class="selo selo-erro">Excedida</span>');
  });

  it('BKO sem assinatura (modo legado): mantém tabela limpa Modelo 1 sem botões de escrita', () => {
    const linhas = montarLinhasBko({
      licencas: [
        { modulo: 'cadastros', ativo: true, validoAte: null },
        { modulo: 'pedido', ativo: false, validoAte: null },
      ],
      assinatura: null,
    });
    const html = renderToStaticMarkup(
      <TelaLicencas
        modo="bko"
        fuso="America/Manaus"
        linhas={linhas}
        assinatura={null}
        podeVerUsuarios
      />,
    );
    expect(html).toContain('<h1>Licenças</h1>');
    expect(html).toContain('<span class="situacao-ativa-texto">Regular</span>');
    expect(html).toContain('<span class="selo selo-inativo">Inativa</span>');
    expect(html).toContain('Para alterar módulos ou trocar de plano, fale com a Macuxi.');
    expect(html).not.toContain('>Salvar alterações<');
  });

  it('Superadmin em Licenças: Gerenciar usuários navega para /acesso/usuarios da empresa ativa (e filiais/integração para suas rotas canônicas)', () => {
    acoesCapturadas.length = 0;
    routerPushMock.mockClear();
    renderToStaticMarkup(
      <TelaLicencas
        modo="plataforma"
        empresaId={ASSINATURA_ESSENCIAL.tenant_id}
        empresaNome="Distribuidora Amazônia"
        empresaCodigo="EX0104"
        fuso="America/Manaus"
        editavel
        modulosSalvos={MODULOS_SALVOS}
        usuarios={USUARIOS}
        deps={DEPS}
        planosAtivos
        assinatura={ASSINATURA_ESSENCIAL}
        planos={[PLANO_ESSENCIAL_V2]}
      />,
    );
    const emp = ASSINATURA_ESSENCIAL.tenant_id;
    acoesCapturadas.find((a) => a.rotulo === 'Gerenciar usuários')?.aoAcionar();
    expect(routerPushMock).toHaveBeenLastCalledWith(`/plataforma/sessao/empresa/${emp}?destino=%2Facesso%2Fusuarios`);
    acoesCapturadas.find((a) => a.rotulo === 'Gerenciar filiais')?.aoAcionar();
    expect(routerPushMock).toHaveBeenLastCalledWith(`/plataforma/sessao/empresa/${emp}?destino=%2Fcadastros%2Ffiliais`);
    acoesCapturadas.find((a) => a.rotulo === 'Gerenciar integrações')?.aoAcionar();
    expect(routerPushMock).toHaveBeenLastCalledWith(`/plataforma/sessao/empresa/${emp}?destino=%2Fempresa%2Fintegracao%3Faba%3Dapi`);
  });
});
