import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { CadastroDaLista, TelaLista } from '@/lib/descritor/tipos';
import { executorDaTela, escritaDeclarada } from '@/lib/telas';
import { LISTA_CLIENTES } from '@/lib/telas/cadastros';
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
const render = async (t: TelaLista, perfil: 'gerente' | 'leitura' = 'gerente', busca = '') => renderToStaticMarkup(await ListaGenerica({ tela: t, rota: '/cadastros/clientes', rotaDaPagina: '/cadastros/clientes', busca: new URLSearchParams(busca), perfil, acesso: 't', fuso: 'America/Manaus' }));

describe('lista no padrão de cadastro (T-0147 / T-0173)', () => {
  it('menu "Ações" (fechado) no fim da linha sem botão Editar solto fora do menu (T-0173)', async () => {
    const h = await render(tela());
    expect(h).not.toContain('>Editar</button>');
    expect(h).toContain('aria-haspopup="menu"');
    expect(h).toContain('aria-label="Ações de Bar do Zé Ltda"'); // o nome do registro, não o rótulo de abrir
    expect(h.indexOf('aria-haspopup="menu"')).toBeGreaterThan(h.indexOf('Bar do Zé Ltda'));
    expect(h).not.toContain('>Duplicar<'); // dentro do menu fechado
  });

  it('"+ Novo" é o primeiro botão da barra do rodapé da lista, sem nome acessível próprio (o nome visível é o acessível)', async () => {
    const h = await render(tela());
    expect(h).toMatch(/class="barra-acoes barra-rodape-lista">.*<a class="mx-botao" href="\/cadastros\/clientes\/novo">\+ Novo<\/a>/);
    expect(h).not.toContain('>Novo cliente<');
    expect(h.indexOf('+ Novo')).toBeGreaterThan(h.indexOf('</table>'));
  });

  it('sem `cadastro` (ex.: Produtos) a lista mantém o rótulo do módulo e não tem a coluna Ações', async () => {
    const h = await render({ ...LISTA_CLIENTES, cadastro: undefined });
    expect(h).toContain('>Novo cliente</a>');
    expect(h).not.toContain('>Editar</button>');
  });

  it('quem não pode criar não vê o "+ Novo" (a permissão de cada ação é testada em cadastro.test.ts)', async () => {
    expect(await render(tela(), 'leitura')).not.toContain('+ Novo');
  });

  it('com Editar como única ação (sem Duplicar nem Excluir), ainda exibe o menu Ações ▾ (T-0173)', async () => {
    const h = await render(tela({ editar: cadastro.editar, permissoes: cadastro.permissoes }));
    expect(h).not.toContain('>Editar</button>');
    expect(h).toContain('aria-haspopup="menu"');
    expect(h).toContain('aria-label="Ações de Bar do Zé Ltda"');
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

describe('lista com janela (T-0147): "+ Novo" abre a janela sobre a própria lista', () => {
  const comJanela = (): TelaLista => tela({ ...cadastro, janela: { nome: 'cliente', salvo: 'Cliente salvo.' } });

  it('o "+ Novo" vai a `?novo=1` na mesma lista; a rota antiga da página continua válida (só não é o caminho principal)', async () => {
    const h = await render(comJanela());
    expect(h).toMatch(/<a class="mx-botao" href="\/cadastros\/clientes\?novo=1">\+ Novo<\/a>/);
    expect(LISTA_CLIENTES.novo?.rota).toBe('/cadastros/clientes/novo'); // a página de novo segue declarada
  });

  it('os filtros da lista ficam no "+ Novo" (fechar volta a eles)', async () => {
    const h = await render(comJanela(), 'gerente', 'busca=bar&inativos=true');
    expect(h).toContain('href="/cadastros/clientes?busca=bar&amp;inativos=true&amp;novo=1"');
  });

  it('a lista leva a região do aviso "<Cadastro> salvo." antes da barra do rodapé', async () => {
    const h = await render(comJanela());
    const regioes = [...h.matchAll(/data-resultado-acao/g)].map((m) => m.index);
    expect(regioes).toHaveLength(2); // a da linha (Editar) e a do aviso da lista
    expect(regioes[1]).toBeGreaterThan(h.indexOf('</table>'));
    expect(regioes[1]).toBeLessThan(h.indexOf('barra-rodape-lista'));
  });

  it('sem `janela` no cadastro (documentos, config, Equipe): o "+ Novo" segue indo à página e não há região de aviso', async () => {
    const h = await render(tela());
    expect(h).toContain('href="/cadastros/clientes/novo"');
    expect(h.match(/data-resultado-acao/g)).toHaveLength(1); // só a da linha
    expect(h).not.toContain('novo=1');
  });
});
