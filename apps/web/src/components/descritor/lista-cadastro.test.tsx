import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { CadastroDaLista, TelaLista } from '@/lib/descritor/tipos';
import { executorDaTela, escritaDeclarada } from '@/lib/telas';
import { LISTA_CLIENTES } from '@/lib/telas/cadastros';
import { LISTA_PEDIDOS } from '@/lib/telas/pedido';
import { ListaGenerica } from './lista-generica';

const ID = '3f1d5a07-7b0e-4a52-9d3c-4a6b8e2f1c70';
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), redirect: () => { throw new Error('redirect'); } }));
vi.mock('@/app/(shell)/[modulo]/[...pagina]/acoes', () => ({ escrever: vi.fn(), ler: vi.fn() }));
vi.mock('@/lib/listas', () => ({ buscarPagina: async () => ({ itens: [{ id: '3f1d5a07-7b0e-4a52-9d3c-4a6b8e2f1c70', razao_social: 'Bar do Zé Ltda', documento: '11222333000181', tipo_pessoa: 'PJ', ind_ie_dest: '9', limite_credito_centavos: 1, prazo_medio_dias: 30, inativo: false }], proximo_cursor: null }) }));

const cadastro: CadastroDaLista = {
  editar: (l) => `/cadastros/clientes/${String(l.id)}`,
  duplicar: (l) => `/cadastros/clientes/novo?copiar=${String(l.id)}`,
  excluir: { caminho: '/v1/cadastros/clientes/:id' },
  permissoes: { editar: 'cadastros.cliente.editar', duplicar: 'cadastros.cliente.editar', excluir: 'cadastros.cliente.editar' },
};
const tela = (c: CadastroDaLista = cadastro): TelaLista => ({ ...LISTA_CLIENTES, cadastro: c });
const render = async (t: TelaLista, perfil: 'gerente' | 'leitura' = 'gerente') => renderToStaticMarkup(await ListaGenerica({ tela: t, rota: '/cadastros/clientes', rotaDaPagina: '/cadastros/clientes', busca: new URLSearchParams(), perfil, acesso: 't', fuso: 'America/Manaus' }));

describe('lista no padrão de cadastro (T-0147)', () => {
  it('Editar à vista no fim da linha e o menu "Ações" (fechado) na mesma célula', async () => {
    const h = await render(tela());
    expect(h).toContain('>Editar</button>');
    expect(h).toContain('aria-haspopup="menu"');
    expect(h).toContain('aria-label="Ações de Abrir cliente Bar do Zé Ltda"');
    expect(h.indexOf('>Editar</button>')).toBeLessThan(h.indexOf('aria-haspopup="menu"'));
    expect(h.indexOf('>Editar</button>')).toBeGreaterThan(h.indexOf('Bar do Zé Ltda'));
    expect(h).not.toContain('>Duplicar<'); // dentro do menu fechado
  });

  it('"+ Novo" é o primeiro botão da barra do rodapé da lista; o nome longo fica no nome acessível', async () => {
    const h = await render(tela());
    expect(h).toMatch(/class="barra-acoes barra-rodape-lista">.*<a class="mx-botao" aria-label="Novo cliente" title="Novo cliente" href="\/cadastros\/clientes\/novo">\+ Novo<\/a>/);
    expect(h).not.toContain('>Novo cliente<');
    expect(h.indexOf('+ Novo')).toBeGreaterThan(h.indexOf('</table>'));
  });

  it('o rótulo "+ Novo" vale para as listas do cadastros mesmo sem declarar `cadastro`; as de outros módulos mantêm o nome', async () => {
    const h = await render({ ...LISTA_CLIENTES, cadastro: undefined });
    expect(h).toContain('>+ Novo</a>');
    expect(h).not.toContain('>Editar</button>'); // sem `cadastro` não há coluna Ações
    expect(LISTA_PEDIDOS.novo?.rotulo).toBe('Novo pedido');
  });

  it('sem permissão nenhuma ação (e sem "+ Novo" para quem não cria), a coluna Ações não existe', async () => {
    const h = await render(tela(), 'leitura');
    expect(h).not.toMatch(/>Editar<|aria-haspopup|>Ações</);
    expect(h).not.toContain('+ Novo');
  });

  it('com Editar e sem Duplicar nem Excluir, só o botão Editar (sem menu)', async () => {
    const h = await render(tela({ editar: cadastro.editar, permissoes: cadastro.permissoes }));
    expect(h).toContain('>Editar</button>');
    expect(h).not.toContain('aria-haspopup');
  });

  it('só Excluir declarado: sem principal, o menu leva a ação (perigo)', async () => {
    const h = await render(tela({ editar: cadastro.editar, excluir: cadastro.excluir, permissoes: { editar: 'core.usuario.gerir', excluir: 'cadastros.cliente.editar' } }));
    expect(h).not.toContain('>Editar<');
    expect(h).toContain('aria-haspopup="menu"');
  });

  it('a escrita DELETE da exclusão fica declarada e o executor da linha existe', () => {
    const t = tela();
    expect(escritaDeclarada('DELETE', `/v1/cadastros/clientes/${ID}`, [t])).toBe(true);
    expect(escritaDeclarada('PUT', `/v1/cadastros/clientes/${ID}`, [t])).toBe(false);
    expect(executorDaTela(t, 'linha')?.escritas).toEqual([{ metodo: 'DELETE', caminho: '/v1/cadastros/clientes/:id' }]);
    expect(executorDaTela({ ...LISTA_CLIENTES, cadastro: undefined }, 'linha')).toBeUndefined();
  });
});
