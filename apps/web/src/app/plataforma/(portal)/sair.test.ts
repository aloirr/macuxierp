import { beforeEach, describe, expect, it, vi } from 'vitest';

const estado = vi.hoisted(() => ({ cookie: 'tok' as string | undefined, apagados: [] as unknown[], chamadas: [] as string[] }));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (n: string) => (n === 'mx_config' && estado.cookie ? { value: estado.cookie } : undefined), delete: (x: unknown) => estado.apagados.push(x) }),
}));
vi.mock('next/navigation', () => ({
  redirect: (d: string) => {
    throw new Error(`REDIRECT ${d}`);
  },
}));
vi.mock('@/lib/config/api', () => ({
  sairPlataforma: async (t: string) => void estado.chamadas.push(`sair:${t}`),
  euPlataforma: async (t: string) => {
    estado.chamadas.push(`eu:${t}`);
    if (t === 'velho') throw new (await import('@/lib/config/erros')).ConfigNaoAutenticado();
    return {};
  },
}));

import { GET as encerrar } from '../sessao/encerrar/route';
import { ROTA_LOGIN } from '@/lib/rota-login';

beforeEach(() => Object.assign(estado, { cookie: 'tok', apagados: [], chamadas: [] }));

describe('GET /plataforma/sessao/encerrar não desloga sessão válida', () => {
  it('sessão válida: volta à raiz "/" e NÃO apaga o cookie', async () => {
    const r = await encerrar();
    expect(r.headers.get('location')).toBe('/');
    expect(r.headers.get('set-cookie')).toBeNull();
  });
  it('API confirma 401: apaga mx_config em "/" e legado "/plataforma" e vai ao login (Location relativo)', async () => {
    estado.cookie = 'velho';
    const r = await encerrar();
    expect(r.headers.get('location')).toBe(ROTA_LOGIN);
    const set = r.headers.getSetCookie().join(' ');
    expect(set).toContain('mx_config=;');
    expect(set).toContain('Path=/;');
    expect(set).toContain('Path=/plataforma');
  });
  it('sem cookie: só vai ao login, sem chamar a API', async () => {
    estado.cookie = undefined;
    const r = await encerrar();
    expect(r.headers.get('location')).toBe(ROTA_LOGIN);
    expect(estado.chamadas).toEqual([]);
  });
});
