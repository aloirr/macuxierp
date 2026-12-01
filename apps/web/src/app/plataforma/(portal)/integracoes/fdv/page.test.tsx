import { describe, expect, it, vi } from 'vitest';

const redirect = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ redirect }));

import IntegracaoFdvAntiga from './page';

describe('T-0166: /plataforma/integracoes/fdv redireciona para a tela única', () => {
  const ID = '11111111-1111-4111-8111-111111111111';
  it('mantém a empresa escolhida', async () => {
    await IntegracaoFdvAntiga({ searchParams: Promise.resolve({ empresa: ID }) });
    expect(redirect).toHaveBeenLastCalledWith(`/plataforma/integracoes?empresa=${ID}`);
  });
  it('sem empresa, ou com valor que não é UUID, vai à tela limpa', async () => {
    await IntegracaoFdvAntiga({ searchParams: Promise.resolve({}) });
    expect(redirect).toHaveBeenLastCalledWith('/plataforma/integracoes');
    await IntegracaoFdvAntiga({ searchParams: Promise.resolve({ empresa: 'https://x.com' }) });
    expect(redirect).toHaveBeenLastCalledWith('/plataforma/integracoes');
  });
});
