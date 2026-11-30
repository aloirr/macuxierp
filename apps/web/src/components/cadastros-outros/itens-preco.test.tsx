import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Perfil } from '@macuxierp/platform-sdk';
import { ApiIndisponivel } from '@/lib/api';
import { TelaItensPreco } from './itens-preco';

const estado = vi.hoisted(() => ({ tabela: null as unknown, paginaFalha: null as unknown, paginaChamada: 0, itens: [] as unknown[], get: null as null | ((caminho: string) => Promise<unknown>) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), redirect: (d: string) => { throw new Error(`REDIRECT ${d}`); }, notFound: () => { throw new Error('404'); } }));
vi.mock('@/lib/api', async (original) => ({
  ...(await original<typeof import('@/lib/api')>()),
  buscarRegistro: async () => estado.tabela,
  getValidado: async (caminho: string) => (estado.get ? estado.get(caminho) : { itens: [] }),
}));
vi.mock('@/lib/acoes-cliente', () => ({ buscarOpcoes: vi.fn(), escrever: vi.fn() }));
vi.mock('@/lib/listas', () => ({
  buscarPagina: async () => { estado.paginaChamada += 1; if (estado.paginaFalha) throw estado.paginaFalha; return { itens: estado.itens, proximo_cursor: null }; },
}));

const ID = '11111111-1111-4111-8111-111111111111';
const chamar = () => TelaItensPreco({ id: ID, rota: `/cadastros/tabelas-preco/${ID}/itens`, busca: new URLSearchParams(), perfil: 'administrador' as Perfil, acesso: 'a' });

describe('Itens da tabela de preço: tabela inexistente', () => {
  beforeEach(() => { estado.tabela = null; estado.paginaFalha = null; estado.paginaChamada = 0; estado.itens = []; estado.get = null; });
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

/** T-0150: a coluna Produto mostra "código · descrição" de cada linha, mesmo com mais de 200 produtos na base, e nunca o UUID. */
describe('Itens da tabela de preço: rótulo do produto de cada linha (T-0150)', () => {
  const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const FILIAL = uid(900);
  const item = (n: number, prod: number) => ({ id: uid(n), filial_id: FILIAL, produto_id: uid(prod), preco_centavos: 1250, desconto_maximo_bp: 0, external_id: `E${n}` });
  const prod = (n: number) => ({ id: uid(n), codigo: `P${n}`, descricao: `Produto ${n}` });
  const base = { pedidos: [] as string[] };
  beforeEach(() => { estado.tabela = { nome: 'PA1' }; estado.paginaFalha = null; estado.itens = []; estado.get = null; base.pedidos.length = 0; });

  async function tela(itens: unknown[], produtos: unknown[], falhaProdutos = false) {
    estado.itens = itens;
    estado.get = async (caminho: string) => {
      base.pedidos.push(caminho);
      if (caminho.includes('/cadastros/produtos')) { if (falhaProdutos) throw new ApiIndisponivel('x'); return { itens: produtos }; }
      return { itens: [{ id: FILIAL, nome: 'Matriz' }] };
    };
    return renderToStaticMarkup(await chamar());
  }

  it('produto fora dos 200 primeiros: pede só os produtos da página, por id, e mostra o nome', async () => {
    const h = await tela([item(1, 250), item(2, 251), item(3, 250)], [prod(250), prod(251)]);
    const produtosPedidos = base.pedidos.filter((p) => p.includes('/cadastros/produtos'));
    expect(produtosPedidos).toHaveLength(1);
    expect(produtosPedidos[0]).toContain('ids=');
    expect(decodeURIComponent(produtosPedidos[0]!)).toContain(`${uid(250)},${uid(251)}`); // sem repetir
    expect(produtosPedidos[0]).not.toContain('limite=200');
    expect(h).toContain('value="P250 · Produto 250"');
    expect(h).toContain('value="P251 · Produto 251"');
    expect(h).not.toContain(uid(250));
    expect(h).not.toContain(uid(251));
  });
  it('produto removido: "Produto removido" no lugar do UUID', async () => {
    const h = await tela([item(1, 7), item(2, 8)], [prod(7)]);
    expect(h).toContain('value="P7 · Produto 7"');
    expect(h).toContain('value="Produto removido"');
    expect(h).not.toContain(uid(8));
  });
  it('consulta por id que falhou: diz que não carregou, sem afirmar que foi removido e sem UUID', async () => {
    const h = await tela([item(1, 7)], [], true);
    expect(h).toContain('value="Não foi possível carregar o nome"');
    expect(h).not.toContain('Produto removido');
    expect(h).not.toContain(uid(7));
  });
  it('a coluna Produto é uma busca (combobox), não um select; a filial segue select com o nome', async () => {
    const h = await tela([item(1, 7)], [prod(7)]);
    expect(h).toMatch(/role="combobox"[^>]*/);
    expect(h).toContain('aria-label="Produto, linha 1"');
    expect(h).not.toMatch(/<select[^>]*aria-label="Produto/);
    expect(h).toMatch(/<select[^>]*aria-label="Filial, linha 1"/);
    expect(h).toContain('>Matriz</option>');
  });
  it('sem itens, nenhuma consulta de produto', async () => {
    await tela([], []);
    expect(base.pedidos.filter((p) => p.includes('/cadastros/produtos'))).toHaveLength(0);
  });
});
