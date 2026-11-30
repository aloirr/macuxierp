/**
 * Lista com coluna de cadastro (T-0150): a célula mostra o nome do produto (consulta por id do que a lista de 200 não traz), "Produto removido" para o
 * que a API não devolve, e o filtro de produto vira busca com sugestões. O UUID nunca aparece.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LISTA_ESTOQUE } from '@/lib/telas/cadastros-outros/estoque';
import { ListaGenerica } from './lista-generica';

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const estado = vi.hoisted(() => ({ pedidos: [] as string[], produtos: [] as unknown[], falha: false }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }), redirect: () => { throw new Error('redirect'); } }));
vi.mock('@/lib/acoes-cliente', () => ({ buscarOpcoes: vi.fn(), escrever: vi.fn(), ler: vi.fn() }));
vi.mock('@/lib/listas', () => ({ buscarPagina: async () => ({ itens: [
  { id: uid(1), filial_id: '00000000-0000-4000-8000-000000000900', produto_id: '00000000-0000-4000-8000-000000000250', quantidade: 5 },
  { id: uid(2), filial_id: '00000000-0000-4000-8000-000000000900', produto_id: '00000000-0000-4000-8000-000000000008', quantidade: 2 },
], proximo_cursor: null }) }));
vi.mock('@/lib/api', async (original) => ({
  ...(await original<typeof import('@/lib/api')>()),
  getValidado: async (caminho: string) => {
    estado.pedidos.push(caminho);
    if (caminho.includes('/cadastros/produtos')) { if (estado.falha) throw new Error('x'); return { itens: estado.produtos }; }
    return { itens: [{ id: '00000000-0000-4000-8000-000000000900', nome: 'Matriz' }] };
  },
}));

const render = async (busca = '') => renderToStaticMarkup(await ListaGenerica({ tela: LISTA_ESTOQUE, rota: '/cadastros/estoque', rotaDaPagina: '/cadastros/estoque', busca: new URLSearchParams(busca), perfil: 'gerente', acesso: 't', fuso: 'America/Manaus' }));
beforeEach(() => { estado.pedidos.length = 0; estado.produtos = [{ id: uid(250), codigo: 'P250', descricao: 'Água 500 ml' }]; estado.falha = false; });

describe('lista de estoque: coluna Produto', () => {
  it('produto fora dos 200: a célula traz o nome por id; o que não existe mais vira "Produto removido"; nunca o UUID', async () => {
    const h = await render();
    expect(h).toContain('>P250<');
    expect(h).toContain('>Água 500 ml<');
    expect(h).not.toContain(' · ');
    expect(h).toContain('Produto removido');
    expect(h).not.toContain(uid(250));
    expect(h).not.toContain(uid(8));
    const porId = estado.pedidos.filter((p) => p.includes('/cadastros/produtos'));
    expect(porId).toHaveLength(1);
    expect(porId[0]).toContain('ids=');
    expect(porId[0]).not.toContain('limite=200'); // nunca a lista inteira de produtos
  });
  it('o filtro de produto é uma busca com sugestões (combobox + campo oculto), não um select de 200', async () => {
    const h = await render();
    expect(h).toContain('role="combobox"');
    expect(h).toContain('aria-label="Produto"');
    expect(h).toContain('<input type="hidden" name="produto_id" value=""/>');
    expect(h).not.toMatch(/<select name="produto_id"/);
    expect(h).toMatch(/<select name="filial_id"/); // filial é lista curta
  });
  it('filtro aplicado mostra o nome do produto escolhido no campo, não o UUID', async () => {
    const h = await render(`produto_id=${uid(250)}`);
    expect(h).toContain('value="P250 · Água 500 ml"');
    expect(h).toContain(`<input type="hidden" name="produto_id" value="${uid(250)}"/>`);
  });
  it('consulta por id que falhou: "Não foi possível carregar o nome" em vez de afirmar remoção', async () => {
    estado.falha = true;
    const h = await render();
    expect(h).toContain('Não foi possível carregar o nome');
    expect(h).not.toContain('Produto removido');
    expect(h).not.toContain(uid(250));
  });
  it('a filial segue com o nome', async () => {
    expect(await render()).toContain('Matriz');
  });
});
