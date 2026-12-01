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
import { sairConfigAcao } from './sair';
import { ROTA_LOGIN } from '@/lib/rota-login';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

beforeEach(() => Object.assign(estado, { cookie: 'tok', apagados: [], chamadas: [] }));

describe('Sair é POST (server action), nunca GET', () => {
  it('revoga na API, apaga só o cookie do /config e volta ao login', async () => {
    await expect(sairConfigAcao()).rejects.toThrow('REDIRECT /');
    expect(estado.chamadas).toEqual(['sair:tok']);
    expect(estado.apagados).toEqual([{ name: 'mx_config', path: '/plataforma' }]);
  });
  it('o topo liga o Sair do botão do usuário à ação de servidor (sem link)', () => {
    // T-0159: o cabeçalho é o da casca única; no portal o "Sair" do usuário é a ação de servidor do portal.
    const casca = readFileSync(join(__dirname, '../../(shell)/casca.tsx'), 'utf8');
    expect(casca).toContain('sair={sairConfigAcao}');
    expect(casca).not.toContain('sessao/encerrar');
  });
});

describe('GET /plataforma/sessao/encerrar não desloga sessão válida', () => {
  it('sessão válida: volta ao portal e NÃO apaga o cookie', async () => {
    const r = await encerrar();
    expect(r.headers.get('location')).toBe('/plataforma');
    expect(r.headers.get('set-cookie')).toBeNull();
  });
  it('API confirma 401: apaga o cookie do /config e vai ao login (Location relativo)', async () => {
    estado.cookie = 'velho';
    const r = await encerrar();
    expect(r.headers.get('location')).toBe(ROTA_LOGIN);
    const set = r.headers.get('set-cookie') ?? '';
    expect(set).toContain('mx_config=;');
    expect(set).toContain('Path=/plataforma');
  });
  it('sem cookie: só vai ao login, sem chamar a API', async () => {
    estado.cookie = undefined;
    const r = await encerrar();
    expect(r.headers.get('location')).toBe(ROTA_LOGIN);
    expect(estado.chamadas).toEqual([]);
  });
});
