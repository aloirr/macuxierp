import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  redirect: vi.fn((destino: string) => {
    throw new Error(`NEXT_REDIRECT:${destino}`);
  }),
  exigirTokenConfig: vi.fn(),
  exigirPermissaoConfig: vi.fn(),
  lerEmpresa: vi.fn(),
  lerSituacaoCnpj: vi.fn(),
  listarUsuarios: vi.fn(),
  listarFiliais: vi.fn(),
  euPlataforma: vi.fn(),
  lerAssinaturaPlataforma: vi.fn(),
  listarPlanosPlataforma: vi.fn(),
}));

vi.mock('next/navigation', () => ({ redirect: mocks.redirect }));
vi.mock('@/lib/config/sessao', () => ({
  exigirTokenConfig: mocks.exigirTokenConfig,
  ROTA_ENCERRAR: '/plataforma/sessao',
  ROTA_SENHA: '/plataforma/senha',
}));
vi.mock('@/lib/config/permissao', () => ({ exigirPermissaoConfig: mocks.exigirPermissaoConfig }));
vi.mock('@/lib/config/api', () => ({
  lerEmpresa: mocks.lerEmpresa,
  lerSituacaoCnpj: mocks.lerSituacaoCnpj,
  listarUsuarios: mocks.listarUsuarios,
  listarFiliais: mocks.listarFiliais,
  euPlataforma: mocks.euPlataforma,
  lerAssinaturaPlataforma: mocks.lerAssinaturaPlataforma,
  listarPlanosPlataforma: mocks.listarPlanosPlataforma,
}));
vi.mock('./painel', () => ({
  PainelEmpresa: ({ empresa }: { empresa: { nome: string } }) => <div data-testid="painel-empresa">{empresa.nome}</div>,
}));

import Empresa from './page';

const EMP_ID = '11111111-1111-4111-8111-111111111111';

describe('T-0175: Plataforma › Empresas › [id] sem aba redundante Integrações', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.exigirTokenConfig.mockResolvedValue('tok');
    mocks.exigirPermissaoConfig.mockResolvedValue({});
    mocks.lerEmpresa.mockResolvedValue({
      id: EMP_ID,
      nome: 'Distribuidora Norte',
      slug: 'am0001',
      cnpj: null,
      situacao: 'ativo',
      fuso: 'America/Manaus',
      criada_em: '2026-11-01T12:00:00.000Z',
      modulos: [],
      ficha: null,
    });
    mocks.listarUsuarios.mockResolvedValue({ itens: [] });
    mocks.listarFiliais.mockResolvedValue({ itens: [] });
    mocks.euPlataforma.mockResolvedValue({ planos_ativos: false });
  });

  it('exibe direto o painel da empresa sem barra de abas nem aba Integrações', async () => {
    const el = await Empresa({ params: Promise.resolve({ id: EMP_ID }), searchParams: Promise.resolve({}) });
    const html = renderToStaticMarkup(el);
    expect(html).toContain('Distribuidora Norte');
    expect(html).toContain('data-testid="painel-empresa"');
    expect(html).not.toContain('Abas da empresa');
    expect(html).not.toContain('?aba=integracao');
    expect(html).not.toContain('>Integrações<');
    expect(html).not.toContain('trilha-portal');
  });

  it.each(['integracao', 'dados', 'cargas'])('redireciona link antigo ?aba=%s para /plataforma/integracoes?empresa=<id>', async (aba) => {
    await expect(
      Empresa({ params: Promise.resolve({ id: EMP_ID }), searchParams: Promise.resolve({ aba }) }),
    ).rejects.toThrow(`NEXT_REDIRECT:/plataforma/integracoes?empresa=${EMP_ID}`);
    expect(mocks.lerEmpresa).not.toHaveBeenCalled();
  });
});
