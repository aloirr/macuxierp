import { describe, expect, it, vi } from 'vitest';

const redirect = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ redirect }));

import IntegracaoFdvAntiga from './page';

describe('T-0166 + Fase ERP-1D: /plataforma/integracoes/fdv redireciona para a tela canônica /empresa/integracao?aba=api', () => {
  const ID = '11111111-1111-4111-8111-111111111111';
  it('mantém a empresa escolhida via Route Handler de ativação', async () => {
    await IntegracaoFdvAntiga({ searchParams: Promise.resolve({ empresa: ID }) });
    expect(redirect).toHaveBeenLastCalledWith(`/plataforma/sessao/empresa/${ID}?destino=%2Fempresa%2Fintegracao%3Faba%3Dapi`);
  });
  it('sem empresa, ou com valor que não é UUID, vai à tela limpa /empresa/integracao?aba=api', async () => {
    await IntegracaoFdvAntiga({ searchParams: Promise.resolve({}) });
    expect(redirect).toHaveBeenLastCalledWith('/empresa/integracao?aba=api');
    await IntegracaoFdvAntiga({ searchParams: Promise.resolve({ empresa: 'https://x.com' }) });
    expect(redirect).toHaveBeenLastCalledWith('/empresa/integracao?aba=api');
  });
});
