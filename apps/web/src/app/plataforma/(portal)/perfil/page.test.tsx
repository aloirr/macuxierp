import { describe, expect, it, vi } from 'vitest';

const permanentRedirect = vi.hoisted(() =>
  vi.fn((d: string) => {
    throw new Error(`PERMANENT_REDIRECT ${d}`);
  }),
);
vi.mock('next/navigation', () => ({ permanentRedirect }));

import PerfilPlataforma from './page';

describe('/plataforma/perfil (Fase ERP-1D)', () => {
  it('redireciona permanentemente (308) para a tela canônica unificada /perfil', () => {
    expect(() => PerfilPlataforma()).toThrow('PERMANENT_REDIRECT /perfil');
    expect(permanentRedirect).toHaveBeenCalledWith('/perfil');
  });
});
