import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  redirect: vi.fn((destino: string) => {
    throw new Error(`NEXT_REDIRECT:${destino}`);
  }),
  exigirTokenConfig: vi.fn(),
  exigirPermissaoConfig: vi.fn(),
}));

vi.mock('next/navigation', () => ({ redirect: mocks.redirect }));
vi.mock('@/lib/config/sessao', () => ({ exigirTokenConfig: mocks.exigirTokenConfig }));
vi.mock('@/lib/config/permissao', () => ({ exigirPermissaoConfig: mocks.exigirPermissaoConfig }));

import LicencasPlataforma from './page';

const EMP_ID = '11111111-1111-4111-8111-111111111111';

describe('Fase ERP-1D: /plataforma/licencas redireciona para a tela canônica /empresa/licencas', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.exigirTokenConfig.mockResolvedValue('tok');
    mocks.exigirPermissaoConfig.mockResolvedValue({});
  });

  it('sem ?empresa=, redireciona direto para /empresa/licencas', async () => {
    await expect(LicencasPlataforma({ searchParams: Promise.resolve({}) })).rejects.toThrow('NEXT_REDIRECT:/empresa/licencas');
  });

  it('com ?empresa=<uuid>, passa pelo Route Handler de sessão de empresa e vai para /empresa/licencas', async () => {
    await expect(
      LicencasPlataforma({ searchParams: Promise.resolve({ empresa: EMP_ID }) }),
    ).rejects.toThrow(`NEXT_REDIRECT:/plataforma/sessao/empresa/${EMP_ID}?destino=%2Fempresa%2Flicencas`);
  });

  it('com ?empresa inválido (não UUID), exibe mensagem de erro sem redirecionar', async () => {
    const el = await LicencasPlataforma({ searchParams: Promise.resolve({ empresa: 'invalido' }) });
    const html = renderToStaticMarkup(el);
    expect(html).toContain('Não foi possível abrir a empresa escolhida.');
  });
});
