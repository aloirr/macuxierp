import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  redirect: vi.fn((destino: string) => {
    throw new Error(`NEXT_REDIRECT:${destino}`);
  }),
  exigirTokenConfig: vi.fn(),
  exigirPermissaoConfig: vi.fn(),
  definirEmpresaAtivaPlataforma: vi.fn(),
  lerEmpresa: vi.fn(),
  listarUsuarios: vi.fn(),
  lerAssinaturaPlataforma: vi.fn(),
  listarPlanosPlataforma: vi.fn(),
}));

vi.mock('next/navigation', () => ({ redirect: mocks.redirect, useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('@/lib/config/sessao', () => ({
  exigirTokenConfig: mocks.exigirTokenConfig,
  ROTA_ENCERRAR: '/plataforma/sessao',
}));
vi.mock('@/lib/config/permissao', () => ({ exigirPermissaoConfig: mocks.exigirPermissaoConfig }));
vi.mock('@/lib/config/api', () => ({
  definirEmpresaAtivaPlataforma: mocks.definirEmpresaAtivaPlataforma,
  lerEmpresa: mocks.lerEmpresa,
  listarUsuarios: mocks.listarUsuarios,
  lerAssinaturaPlataforma: mocks.lerAssinaturaPlataforma,
  listarPlanosPlataforma: mocks.listarPlanosPlataforma,
}));
vi.mock('@/lib/acoes-cliente', () => ({
  alterarModulosAcao: vi.fn(),
  trocarPlanoAcao: vi.fn(),
  alterarAssinaturaBkoAcao: vi.fn(),
}));

import LicencasPlataforma from './page';

const EMP_ID = '11111111-1111-4111-8111-111111111111';

describe('Empresa › Licenças no portal (/plataforma/licencas)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.exigirTokenConfig.mockResolvedValue('tok');
    mocks.exigirPermissaoConfig.mockResolvedValue({
      empresa_ativa: { id: EMP_ID, nome: 'Distribuidora Norte', slug: 'am0001', codigo: 'AM0001' },
      planos_ativos: false,
    });
    mocks.lerEmpresa.mockResolvedValue({
      id: EMP_ID,
      nome: 'Distribuidora Norte',
      slug: 'am0001',
      codigo: 'AM0001',
      situacao: 'ativo',
      fuso: 'America/Manaus',
      modulos: [
        { modulo: 'core', ativo: true, valido_ate: null },
        { modulo: 'cadastros', ativo: true, valido_ate: null },
      ],
    });
    mocks.listarUsuarios.mockResolvedValue({ itens: [{ perfil: 'administrador', situacao: 'ativo' }] });
  });

  it('renderiza a tela de Licenças para a empresa selecionada no seletor lateral', async () => {
    const el = await LicencasPlataforma({ searchParams: Promise.resolve({}) });
    const html = renderToStaticMarkup(el);
    expect(html).toContain('<h1>Licenças</h1>');
    expect(html).toContain('Distribuidora Norte');
    expect(html).toContain('AM0001');
    expect(html).toContain('Cadastros');
    expect(html).toContain('1 usuário');
    expect(html).toContain('Ilimitado');
    expect(html).toContain('<span class="situacao-ativa-texto">Regular</span>');
  });

  it('com ?empresa=<uuid>, persiste empresa ativa e redireciona para /plataforma/licencas', async () => {
    mocks.definirEmpresaAtivaPlataforma.mockResolvedValue({});
    await expect(
      LicencasPlataforma({ searchParams: Promise.resolve({ empresa: EMP_ID }) }),
    ).rejects.toThrow('NEXT_REDIRECT:/plataforma/licencas');
    expect(mocks.definirEmpresaAtivaPlataforma).toHaveBeenCalledWith('tok', EMP_ID);
  });

  it('sem empresa ativa selecionada, orienta ir para Empresas', async () => {
    mocks.exigirPermissaoConfig.mockResolvedValue({ empresa_ativa: null, planos_ativos: false });
    const el = await LicencasPlataforma({ searchParams: Promise.resolve({}) });
    const html = renderToStaticMarkup(el);
    expect(html).toContain('Selecione uma empresa em Empresas');
    expect(html).toContain('href="/plataforma"');
  });
});
