import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Perfil } from '@macuxierp/platform-sdk';
import { ApiIndisponivel } from '@/lib/api';
import { TelaItensPreco } from './itens-preco';

const estado = vi.hoisted(() => ({ tabela: null as unknown, paginaFalha: null as unknown, paginaChamada: 0 }));
vi.mock('next/navigation', () => ({ redirect: (d: string) => { throw new Error(`REDIRECT ${d}`); }, notFound: () => { throw new Error('404'); } }));
vi.mock('@/lib/api', async (original) => ({
  ...(await original<typeof import('@/lib/api')>()),
  buscarRegistro: async () => estado.tabela,
  getValidado: async () => ({ itens: [] }),
}));
vi.mock('@/lib/listas', () => ({
  buscarPagina: async () => { estado.paginaChamada += 1; if (estado.paginaFalha) throw estado.paginaFalha; return { itens: [], proximo_cursor: null }; },
}));

const ID = '11111111-1111-4111-8111-111111111111';
const chamar = () => TelaItensPreco({ id: ID, rota: `/cadastros/tabelas-preco/${ID}/itens`, busca: new URLSearchParams(), perfil: 'administrador' as Perfil, acesso: 'a' });

describe('Itens da tabela de preço: tabela inexistente', () => {
  beforeEach(() => { estado.tabela = null; estado.paginaFalha = null; estado.paginaChamada = 0; });
  it('tabela que não existe vira página não encontrada, mesmo com 404 nos itens, sem buscar os itens', async () => {
    estado.paginaFalha = new ApiIndisponivel('itens: HTTP 404');
    await expect(chamar()).rejects.toThrow('404');
    expect(estado.paginaChamada).toBe(0);
  });
  it('erro de servidor nos itens continua mostrando o aviso de indisponível', async () => {
    estado.tabela = { nome: 'Varejo' };
    estado.paginaFalha = new ApiIndisponivel('itens: HTTP 503');
    const h = renderToStaticMarkup(await chamar());
    expect(h).toContain('Não foi possível carregar agora');
  });
});
