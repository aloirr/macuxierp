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

import Empresa from './page';

const EMP_ID = '11111111-1111-4111-8111-111111111111';

describe('Fase ERP-1D: /plataforma/empresas/[id] ativa empresa via Route Handler e vai para a tela canônica do BKO', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.exigirTokenConfig.mockResolvedValue('tok');
    mocks.exigirPermissaoConfig.mockResolvedValue({});
  });

  it('redireciona para o Route Handler de sessão de empresa com destino /empresa/dados-cadastrais', async () => {
    await expect(
      Empresa({ params: Promise.resolve({ id: EMP_ID }), searchParams: Promise.resolve({}) }),
    ).rejects.toThrow(`NEXT_REDIRECT:/plataforma/sessao/empresa/${EMP_ID}?destino=%2Fempresa%2Fdados-cadastrais`);
  });

  it('preserva ?criada=1 no destino canônico /empresa/dados-cadastrais?criada=1', async () => {
    await expect(
      Empresa({ params: Promise.resolve({ id: EMP_ID }), searchParams: Promise.resolve({ criada: '1' }) }),
    ).rejects.toThrow(`NEXT_REDIRECT:/plataforma/sessao/empresa/${EMP_ID}?destino=%2Fempresa%2Fdados-cadastrais%3Fcriada%3D1`);
  });

  it.each(['integracao', 'dados', 'cargas'])('redireciona link antigo ?aba=%s para ativar empresa e abrir /empresa/integracao?aba=api', async (aba) => {
    await expect(
      Empresa({ params: Promise.resolve({ id: EMP_ID }), searchParams: Promise.resolve({ aba }) }),
    ).rejects.toThrow(`NEXT_REDIRECT:/plataforma/sessao/empresa/${EMP_ID}?destino=%2Fempresa%2Fintegracao%3Faba%3Dapi`);
  });

  it('redireciona ?aba=usuarios para ativar empresa e abrir /acesso/usuarios e ?aba=filiais para /cadastros/filiais', async () => {
    await expect(
      Empresa({ params: Promise.resolve({ id: EMP_ID }), searchParams: Promise.resolve({ aba: 'usuarios' }) }),
    ).rejects.toThrow(`NEXT_REDIRECT:/plataforma/sessao/empresa/${EMP_ID}?destino=%2Facesso%2Fusuarios`);
    await expect(
      Empresa({ params: Promise.resolve({ id: EMP_ID }), searchParams: Promise.resolve({ aba: 'filiais' }) }),
    ).rejects.toThrow(`NEXT_REDIRECT:/plataforma/sessao/empresa/${EMP_ID}?destino=%2Fcadastros%2Ffiliais`);
  });

  it('com id inválido (não UUID), volta para /plataforma', async () => {
    await expect(
      Empresa({ params: Promise.resolve({ id: 'invalido' }), searchParams: Promise.resolve({}) }),
    ).rejects.toThrow('NEXT_REDIRECT:/plataforma');
  });
});
