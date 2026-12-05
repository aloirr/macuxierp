import type { FichaAssinatura, LicencaModuloPlataforma, Plano } from '@macuxierp/platform-sdk';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { MANIFESTOS } from '@/lib/manifestos';
import {
  calcularSituacaoLicenca,
  contarUsuariosDoModulo,
  montarLinhasBko,
  type UsuarioResumoLicenca,
} from './modelo-licencas';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('@/lib/acoes-cliente', () => ({
  alterarModulosAcao: vi.fn(),
  trocarPlanoAcao: vi.fn(),
}));

import { TelaLicencas } from './tela-licencas';

const PLANO_PROFISSIONAL: Plano = {
  id: '00000000-0000-4000-8000-000000000102',
  codigo: 'profissional',
  versao: 1,
  nome: 'Profissional',
  ordem: 2,
  ativo: true,
  modalidade: 'por_usuario',
  preco_mensal_centavos: 39900,
  preco_por_vendedor_centavos: 0,
  minimo_mensal_centavos: 0,
  limite_usuarios: 5,
  limite_filiais_emissoras: 2,
  modulos: ['core', 'cadastros', 'pedido', 'faturamento', 'fiscal'],
  adicionais: [{ codigo: 'usuario_extra', preco_unitario_centavos: 4900, incluidos: 0 }],
  meses_gratis_anual: 2,
  dias_teste: 14,
  cobranca: true,
};

const ASSINATURA: FichaAssinatura = {
  id: '00000000-0000-4000-8000-000000000202',
  tenant_id: '11111111-1111-4111-8111-111111111111',
  plano: PLANO_PROFISSIONAL,
  ciclo: 'mensal',
  adicionais: {},
  teste_ate: null,
  teste_vencido: false,
  paga: true,
  vendedores_fdv: null,
  vendedores_fdv_em: null,
  usuarios: { contratado: 5, em_uso: 3 },
  filiais_emissoras: { contratado: 2, em_uso: 1 },
  modulos_do_plano: PLANO_PROFISSIONAL.modulos,
  valor_mensal_centavos: 39900,
  valor_anual_centavos: 399000,
};

const MODULOS_SALVOS: LicencaModuloPlataforma[] = [
  { modulo: 'core', ativo: true, valido_ate: null },
  { modulo: 'cadastros', ativo: true, valido_ate: null },
  { modulo: 'pedido', ativo: true, valido_ate: null },
  { modulo: 'faturamento', ativo: true, valido_ate: null },
  { modulo: 'fiscal', ativo: true, valido_ate: null },
];

const USUARIOS: UsuarioResumoLicenca[] = [
  { perfil: 'administrador', situacao: 'ativo' },
  { perfil: 'vendedor', situacao: 'ativo' },
  { perfil: 'faturista', situacao: 'ativo' },
  { perfil: 'vendedor', situacao: 'inativo' },
];

const DEPS = MANIFESTOS.map((m) => ({ id: m.id, depende: m.depende }));

describe('modelo-licencas: regras puras e SYS-07 (selo só na exceção)', () => {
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
});

describe('TelaLicencas: Modelo 1 (Superadmin e BKO)', () => {
  it('Superadmin: exibe título, selo do plano, tabela Modelo 1 com Regular sem selo, MenuAcoes e barra única no rodapé', () => {
    const html = renderToStaticMarkup(
      <TelaLicencas
        modo="plataforma"
        empresaId={ASSINATURA.tenant_id}
        empresaNome="Distribuidora Amazônia"
        empresaCodigo="EX0104"
        fuso="America/Manaus"
        editavel
        modulosSalvos={MODULOS_SALVOS}
        usuarios={USUARIOS}
        deps={DEPS}
        planosAtivos
        assinatura={ASSINATURA}
        planos={[PLANO_PROFISSIONAL]}
      />,
    );
    expect(html).toContain('<h1>Licenças</h1>');
    expect(html).toContain('Plano Profissional');
    expect(html).toContain('Distribuidora Amazônia');
    expect(html).toContain('EX0104');
    expect(html).toContain('>Módulo<');
    expect(html).toContain('>Usuários<');
    expect(html).toContain('>Contratadas<');
    expect(html).toContain('>Situação<');
    expect(html).toContain('<span class="situacao-ativa-texto">Regular</span>');
    expect(html).not.toContain('selo-ativo');
    expect(html).toContain('Ações de Cadastros');
    expect(html).toContain('class="rodape-pagina"');
    expect(html).toContain('>Salvar<');
    expect(html).toContain('+ Adicionar módulo');
    expect(html).toContain('Trocar plano');
  });

  it('Superadmin no limite e excedido: exibe selo apenas na exceção (SYS-07)', () => {
    const noLimite: FichaAssinatura = { ...ASSINATURA, usuarios: { contratado: 3, em_uso: 3 } };
    const htmlLimite = renderToStaticMarkup(
      <TelaLicencas
        modo="plataforma"
        empresaId={ASSINATURA.tenant_id}
        empresaNome="Distribuidora Amazônia"
        fuso="America/Manaus"
        editavel
        modulosSalvos={MODULOS_SALVOS}
        usuarios={USUARIOS}
        deps={DEPS}
        planosAtivos
        assinatura={noLimite}
        planos={[PLANO_PROFISSIONAL]}
      />,
    );
    expect(htmlLimite).toContain('<span class="selo selo-aviso">No limite</span>');

    const excedida: FichaAssinatura = { ...ASSINATURA, usuarios: { contratado: 2, em_uso: 3 } };
    const htmlExcedida = renderToStaticMarkup(
      <TelaLicencas
        modo="plataforma"
        empresaId={ASSINATURA.tenant_id}
        empresaNome="Distribuidora Amazônia"
        fuso="America/Manaus"
        editavel
        modulosSalvos={MODULOS_SALVOS}
        usuarios={USUARIOS}
        deps={DEPS}
        planosAtivos
        assinatura={excedida}
        planos={[PLANO_PROFISSIONAL]}
      />,
    );
    expect(htmlExcedida).toContain('<span class="selo selo-erro">Excedida</span>');
  });

  it('BKO: mesma tabela limpa Modelo 1 sem botões de escrita e com texto de apoio', () => {
    const linhas = montarLinhasBko({
      licencas: [
        { modulo: 'cadastros', ativo: true, validoAte: null },
        { modulo: 'pedido', ativo: false, validoAte: null },
      ],
      assinatura: ASSINATURA,
    });
    const html = renderToStaticMarkup(
      <TelaLicencas
        modo="bko"
        fuso="America/Manaus"
        linhas={linhas}
        assinatura={ASSINATURA}
        podeVerUsuarios
      />,
    );
    expect(html).toContain('<h1>Licenças</h1>');
    expect(html).toContain('Plano Profissional');
    expect(html).toContain('<span class="situacao-ativa-texto">Regular</span>');
    expect(html).toContain('<span class="selo selo-inativo">Inativa</span>');
    expect(html).toContain('Ações de Cadastros');
    expect(html).toContain('Para alterar módulos ou trocar de plano, fale com a Macuxi.');
    expect(html).not.toContain('+ Adicionar módulo');
    expect(html).not.toContain('>Salvar<');
  });
});
