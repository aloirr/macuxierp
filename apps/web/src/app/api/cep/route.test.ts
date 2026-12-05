import { afterEach, describe, expect, it, vi } from 'vitest';

const estado = vi.hoisted(() => ({ bko: false, config: null as string | null }));

vi.mock('@/lib/sessao', () => ({ temSessaoBko: async () => estado.bko }));
vi.mock('@/lib/config/sessao', () => ({ tokenConfig: async () => estado.config }));

import { GET } from './route';
import { GET as GET_PLATAFORMA } from '../../plataforma/api/cep/route';

const req = (query: string) => new Request(`http://localhost:3000/api/cep${query}`);

afterEach(() => {
  estado.bko = false;
  estado.config = null;
  vi.unstubAllGlobals();
});

describe('Route Handler GET /api/cep', () => {
  it('retorna 401 sem sessão BKO e sem sessão /plataforma', async () => {
    const resp = await GET(req('?cep=69005010'));
    expect(resp.status).toBe(401);
    expect(resp.headers.get('cache-control')).toBe('no-store');
  });

  it('retorna 400 quando CEP é inválido com sessão BKO', async () => {
    estado.bko = true;
    const resp = await GET(req('?cep=123'));
    expect(resp.status).toBe(400);
    const corpo = (await resp.json()) as { erro: string };
    expect(corpo.erro).toContain('8 dígitos');
  });

  it('retorna 200 com endereço do ViaCEP quando autenticado no BKO', async () => {
    estado.bko = true;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            logradouro: 'Avenida Eduardo Ribeiro',
            bairro: 'Centro',
            localidade: 'Manaus',
            uf: 'AM',
            ibge: '1302603',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      ),
    );
    const resp = await GET(req('?cep=69005-010'));
    expect(resp.status).toBe(200);
    expect(await resp.json()).toEqual({
      cep: '69005010',
      logradouro: 'Avenida Eduardo Ribeiro',
      bairro: 'Centro',
      municipio: 'Manaus',
      municipio_ibge: '1302603',
      uf: 'AM',
      fonte: 'viacep',
    });
  });

  it('aceita sessão do superadmin (/plataforma) inclusive via /plataforma/api/cep', async () => {
    estado.config = 'tok-superadmin';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL | Request) => {
        if (String(url).includes('viacep.com.br')) return new Response('', { status: 500 });
        return new Response(
          JSON.stringify({
            street: 'Avenida Djalma Batista',
            neighborhood: 'Chapada',
            city: 'Manaus',
            state: 'AM',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }),
    );
    const resp = await GET_PLATAFORMA(req('?cep=69050010'));
    expect(resp.status).toBe(200);
    expect(await resp.json()).toEqual({
      cep: '69050010',
      logradouro: 'Avenida Djalma Batista',
      bairro: 'Chapada',
      municipio: 'Manaus',
      municipio_ibge: null,
      uf: 'AM',
      fonte: 'brasilapi',
    });
  });

  it('retorna 404 quando CEP não existe em nenhuma fonte e 503 quando serviço indisponível', async () => {
    estado.bko = true;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL | Request) => {
        if (String(url).includes('viacep.com.br')) {
          return new Response(JSON.stringify({ erro: true }), { status: 200 });
        }
        return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });
      }),
    );
    expect((await GET(req('?cep=99999999'))).status).toBe(404);

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 503 })),
    );
    expect((await GET(req('?cep=69005010'))).status).toBe(503);
  });
});
