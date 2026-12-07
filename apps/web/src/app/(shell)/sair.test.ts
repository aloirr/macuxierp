import { beforeEach, describe, expect, it, vi } from 'vitest';

const estado = vi.hoisted(() => ({ jar: {} as Record<string, string>, apagados: [] as unknown[], chamadas: [] as string[] }));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (n: string) => (estado.jar[n] ? { value: estado.jar[n] } : undefined), delete: (x: unknown) => estado.apagados.push(x) }),
}));
vi.mock('next/navigation', () => ({ redirect: (d: string) => { throw new Error(`REDIRECT ${d}`); } }));
vi.mock('@/lib/api', () => ({ sair: async () => void estado.chamadas.push('sair-bko') }));
vi.mock('@/lib/config/api', () => ({ sairPlataforma: async (t: string) => void estado.chamadas.push(`sair-portal:${t}`) }));

import { sairAction } from './sair';

beforeEach(() => Object.assign(estado, { jar: { mx_acesso: 'a', mx_refresh: 'r', mx_config: 'tok' }, apagados: [], chamadas: [] }));

describe('Sair unificado encerra BKO e plataforma (§2-A.1 do ADR 0012 + Fase ERP-1C)', () => {
  it('chama a saída do portal e apaga mx_config em "/" sem sobrescrita por "/plataforma", além dos cookies do BKO', async () => {
    await expect(sairAction()).rejects.toThrow('REDIRECT');
    expect(estado.chamadas).toEqual(['sair-bko', 'sair-portal:tok']);
    expect(estado.apagados).toContainEqual({ name: 'mx_config', path: '/' });
    expect(estado.apagados).not.toContainEqual({ name: 'mx_config', path: '/plataforma' });
    expect(estado.apagados).toEqual(expect.arrayContaining(['mx_acesso', 'mx_refresh', 'mx_filial']));
  });
  it('sem cookie do portal: não chama a saída do portal, mas ainda apaga mx_config em "/"', async () => {
    delete estado.jar.mx_config;
    await expect(sairAction()).rejects.toThrow('REDIRECT');
    expect(estado.chamadas).toEqual(['sair-bko']);
    expect(estado.apagados).toContainEqual({ name: 'mx_config', path: '/' });
    expect(estado.apagados).not.toContainEqual({ name: 'mx_config', path: '/plataforma' });
  });
});
