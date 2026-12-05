import { beforeEach, describe, expect, it, vi } from 'vitest';

const estado = vi.hoisted(() => ({ bko: false }));
vi.mock('next/navigation', () => ({
  redirect: (d: string) => {
    throw new Error(`REDIRECT ${d}`);
  },
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock('@/lib/config/sessao', () => ({ exigirTokenConfig: async () => 'tok' }));
vi.mock('@/lib/sessao', () => ({ temSessaoBko: async () => estado.bko }));
vi.mock('@/lib/config/api', () => ({ euPlataforma: async () => ({ superadmin: { nome: 'Operação', email: 'op@macuxi.com' } }) }));

import PerfilPlataforma from './page';

beforeEach(() => { estado.bko = false; });

describe('/plataforma/perfil', () => {
  it('com sessão do BKO redireciona ao perfil do BKO', async () => {
    estado.bko = true;
    await expect(PerfilPlataforma()).rejects.toThrow('REDIRECT /perfil');
  });
  it('sem sessão do BKO mostra os dados do perfil da plataforma', async () => {
    const { renderToStaticMarkup } = await import('react-dom/server');
    const h = renderToStaticMarkup((await PerfilPlataforma()) as never);
    expect(h).toContain('Meu perfil');
    expect(h).toContain('op@macuxi.com');
  });
});
