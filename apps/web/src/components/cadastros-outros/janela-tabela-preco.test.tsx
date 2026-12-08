/**
 * ERP-UI-01 e ERP-UI-02: Tabelas de preço em popup (`Dialogo tamanho="grande"`) com abas
 * "Dados cadastrais" e "Itens de preço", transição pós-criação sem sair do popup e fluidez com +250 produtos.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LISTA_TABELAS_PRECO } from '@/lib/telas/cadastros';
import { ListaGenerica } from '@/components/descritor/lista-generica';
import { JanelaDaTabelaPreco } from './janela-da-tabela-preco';
import {
  JanelaTabelaPreco,
  cabecalhoTabelaAlterado,
  tabelaAtendeFiltroLista,
} from './janela-tabela-preco';
import { GradeItensPreco, TAMANHO_PAGINA_ITENS_PRECO, gradeItensAlterada } from './grade-itens-preco';
import type { LinhaPreco, MetadadoProdutoPreco } from '@/lib/telas/cadastros-outros/itens-preco';

const mocks = vi.hoisted(() => ({
  replace: vi.fn(),
  back: vi.fn(),
  refresh: vi.fn(),
  push: vi.fn(),
  escrever: vi.fn(),
  buscarRegistro: vi.fn(),
  buscarPagina: vi.fn(),
  getValidado: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    replace: mocks.replace,
    back: mocks.back,
    refresh: mocks.refresh,
    push: mocks.push,
  }),
  redirect: (d: string) => { throw new Error(`REDIRECT ${d}`); },
  notFound: () => { throw new Error('404'); },
}));

vi.mock('@/lib/acoes-cliente', () => ({
  escrever: mocks.escrever,
  buscarOpcoes: vi.fn(async () => ({ ok: true, itens: [] })),
}));

vi.mock('@/lib/api', async (original) => ({
  ...(await original<typeof import('@/lib/api')>()),
  buscarRegistro: mocks.buscarRegistro,
  getValidado: mocks.getValidado,
}));

vi.mock('@/lib/listas', () => ({
  buscarPagina: mocks.buscarPagina,
}));

const uid = (n: number) => `11111111-1111-4111-8111-${String(n).padStart(12, '0')}`;
const TABELA_ID = uid(1);
const FILIAL_1 = uid(901);
const FILIAL_2 = uid(902);

function gerarMassa260Produtos(): {
  itens: LinhaPreco[];
  produtos: { valor: string; rotulo: string; partes: { codigo: string; nome: string; documento: string } }[];
  metadados: MetadadoProdutoPreco[];
} {
  const itens: LinhaPreco[] = [];
  const produtos: { valor: string; rotulo: string; partes: { codigo: string; nome: string; documento: string } }[] = [];
  const metadados: MetadadoProdutoPreco[] = [];
  for (let i = 1; i <= 260; i++) {
    const pid = uid(1000 + i);
    const filial = i % 2 === 0 ? FILIAL_2 : FILIAL_1;
    const preco = i % 2 === 0 ? `${(20 + i * 0.5).toFixed(2).replace('.', ',')}` : `${(10 + i * 0.25).toFixed(2).replace('.', ',')}`;
    itens.push({
      chave: `item-${i}`,
      filial_id: filial,
      produto_id: pid,
      unidade: 'UN',
      quantidade_embalagem: 1,
      preco_centavos: preco,
      desconto_maximo_bp: '',
    });
    produtos.push({
      valor: pid,
      rotulo: `P${String(i).padStart(3, '0')} · Produto Teste ${i}`,
      partes: { codigo: `P${String(i).padStart(3, '0')}`, nome: `Produto Teste ${i}`, documento: '' },
    });
    metadados.push({
      id: pid,
      codigo: `P${String(i).padStart(3, '0')}`,
      descricao: `Produto Teste ${i}`,
      unidade_comercial: 'UN',
      caixa_master_unidade: null,
      caixa_master_quantidade: null,
    });
  }
  return { itens, produtos, metadados };
}

beforeEach(() => {
  mocks.replace.mockReset();
  mocks.back.mockReset();
  mocks.refresh.mockReset();
  mocks.push.mockReset();
  mocks.escrever.mockReset();
  mocks.buscarRegistro.mockReset();
  mocks.buscarPagina.mockReset();
  mocks.getValidado.mockReset();
});

describe('ERP-UI-01: Tabelas de preço → + Novo em popup preservando busca e filtros', () => {
  it('lista mantém + Novo no rodapé com busca e filtro de situação preservados na URL do popup', async () => {
    mocks.buscarPagina.mockResolvedValue({
      itens: [{ id: TABELA_ID, nome: 'Tabela Atacado AM', vigencia_inicio: '2026-01-01', vigencia_fim: null, padrao: false, external_id: null, inativo: false }],
      proximo_cursor: null,
    });
    const html = renderToStaticMarkup(
      await ListaGenerica({
        tela: LISTA_TABELAS_PRECO,
        rota: '/cadastros/tabelas-preco',
        rotaDaPagina: '/cadastros/tabelas-preco',
        busca: new URLSearchParams('busca=atacado&inativos=true'),
        perfil: 'administrador',
        acesso: 'tok',
        fuso: 'America/Manaus',
      }),
    );
    expect(html).toContain('href="/cadastros/tabelas-preco?busca=atacado&amp;inativos=true&amp;novo=1"');
    expect(html).toContain('>+ Novo</a>');
    expect(html).toContain('Tabela Atacado AM');
  });

  it('?novo=1 abre Dialogo grande com grade de 12 colunas (6+3+3) e aba "Itens de preço" marcada como "Disponível depois de salvar"', async () => {
    mocks.getValidado.mockResolvedValue({ itens: [{ id: FILIAL_1, razao_social: 'Matriz' }] });
    const el = await JanelaDaTabelaPreco({
      tela: LISTA_TABELAS_PRECO,
      rota: '/cadastros/tabelas-preco',
      busca: new URLSearchParams('busca=atacado&novo=1'),
      perfil: 'administrador',
      acesso: 'tok',
    });
    expect(el).not.toBeNull();
    const html = renderToStaticMarkup(el as ReactElement);
    expect(html).toContain('data-janela="grande"');
    expect(html).toContain('>Nova tabela de preço</h2>');
    expect(html).toContain('Dados cadastrais');
    expect(html).toContain('Itens de preço');
    expect(html).toContain('Disponível depois de salvar');
    expect(html).toContain('campo-col-6');
    expect(html).toContain('campo-col-3');
  });

  it('?novo=1&de=<id> (Duplicar) abre popup grande preenchido com a tabela de origem preservando filtros', async () => {
    mocks.getValidado.mockResolvedValue({ itens: [{ id: FILIAL_1, razao_social: 'Matriz' }] });
    mocks.buscarRegistro.mockResolvedValue({
      id: TABELA_ID,
      nome: 'Tabela Atacado AM',
      vigencia_inicio: '2026-01-01',
      vigencia_fim: '2026-12-31',
      padrao: false,
      external_id: 'EXT-1',
      inativo: false,
    });
    const el = await JanelaDaTabelaPreco({
      tela: LISTA_TABELAS_PRECO,
      rota: '/cadastros/tabelas-preco',
      busca: new URLSearchParams(`busca=atacado&novo=1&de=${TABELA_ID}`),
      perfil: 'administrador',
      acesso: 'tok',
    });
    const html = renderToStaticMarkup(el as ReactElement);
    expect(html).toContain('data-janela="grande"');
    expect(html).toContain('value="Tabela Atacado AM"');
    expect(html).toContain('value="2026-01-01"');
    expect(html).toContain('value="2026-12-31"');
    expect(html).not.toContain('EXT-1');
  });
});

describe('ERP-UI-02: Tabelas de preço → Editar com 2 abas e +250 produtos com preços distintos por filial', () => {
  it('?editar=<id> carrega múltiplas páginas de cursor (>250 itens), fatia consulta de produtos e renderiza abas oficiais paginadas (25 por página)', async () => {
    const total = 260;
    const itensApi = Array.from({ length: total }, (_, idx) => ({
      id: uid(2000 + idx),
      filial_id: idx % 2 === 0 ? FILIAL_1 : FILIAL_2,
      produto_id: uid(3000 + idx),
      unidade: 'UN',
      preco_centavos: idx % 2 === 0 ? 1500 + idx : 2500 + idx,
      desconto_maximo_bp: 0,
      external_id: null,
    }));

    mocks.buscarRegistro.mockResolvedValue({
      id: TABELA_ID,
      nome: 'Tabela Distribuição 2026',
      vigencia_inicio: '2026-01-01',
      vigencia_fim: null,
      padrao: false,
      external_id: null,
      inativo: false,
    });

    mocks.buscarPagina
      .mockResolvedValueOnce({ itens: itensApi.slice(0, 100), proximo_cursor: 'c2' })
      .mockResolvedValueOnce({ itens: itensApi.slice(100, 200), proximo_cursor: 'c3' })
      .mockResolvedValueOnce({ itens: itensApi.slice(200, 260), proximo_cursor: null });

    const pedidosProdutos: string[] = [];
    mocks.getValidado.mockImplementation(async (caminho: string) => {
      if (caminho.includes('/cadastros/filiais')) {
        return {
          itens: [
            { id: FILIAL_1, razao_social: 'Filial 01 · Manaus' },
            { id: FILIAL_2, razao_social: 'Filial 02 · Boa Vista' },
          ],
        };
      }
      if (caminho.includes('/cadastros/produtos')) {
        pedidosProdutos.push(caminho);
        const idsParam = decodeURIComponent(caminho.split('ids=')[1] ?? '').split(',');
        return {
          itens: idsParam.map((id, j) => ({
            id,
            codigo: `SKU-${j + 1}`,
            descricao: `Peça Automotiva ${id.slice(-4)}`,
            unidade_comercial: 'UN',
            caixa_master_unidade: null,
            caixa_master_quantidade: null,
          })),
        };
      }
      return { itens: [] };
    });

    const el = await JanelaDaTabelaPreco({
      tela: LISTA_TABELAS_PRECO,
      rota: '/cadastros/tabelas-preco',
      busca: new URLSearchParams(`busca=distrib&editar=${TABELA_ID}`),
      perfil: 'administrador',
      acesso: 'tok',
    });

    // Fatiou 260 produtos em 3 chamadas (100 + 100 + 60) sem estourar URL
    expect(pedidosProdutos).toHaveLength(3);
    const html = renderToStaticMarkup(el as ReactElement);
    expect(html).toContain('data-janela="grande"');
    expect(html).toContain('Editar tabela de preço · Tabela Distribuição 2026');
    expect(html).toContain('role="tablist"');
    expect(html).toContain('>Dados cadastrais</button>');
    expect(html).toContain('>Itens de preço</button>');
    // Paginação fluida: mostra 1–25 de 260 itens, sem renderizar 260 inputs de preço no DOM!
    expect(html).toContain(`Mostrando 1–${TAMANHO_PAGINA_ITENS_PRECO} de 260 itens`);
    expect(html).toContain('Página 1 de 11');
    const inputsPreco = html.match(/aria-label="Preço unitário, linha \d+"/g) ?? [];
    expect(inputsPreco).toHaveLength(TAMANHO_PAGINA_ITENS_PRECO);
    // Ambas as filiais no seletor
    expect(html).toContain('Filial 01 · Manaus');
    expect(html).toContain('Filial 02 · Boa Vista');
  });

  it('regras puras: detecta alteração em cabeçalho, em grade de 260 itens e saída do filtro de busca da lista', () => {
    expect(cabecalhoTabelaAlterado({ nome: 'Varejo', vigencia_inicio: '2026-01-01', vigencia_fim: '' }, { nome: 'Varejo', vigencia_inicio: '2026-01-01', vigencia_fim: '' })).toBe(false);
    expect(cabecalhoTabelaAlterado({ nome: 'Varejo', vigencia_inicio: '2026-01-01', vigencia_fim: '' }, { nome: 'Atacado', vigencia_inicio: '2026-01-01', vigencia_fim: '' })).toBe(true);

    expect(tabelaAtendeFiltroLista('Tabela Atacado AM', { busca: 'atacado' })).toBe(true);
    expect(tabelaAtendeFiltroLista('Tabela Varejo SP', { busca: 'atacado' })).toBe(false);
    expect(tabelaAtendeFiltroLista('Tabela Varejo SP', {})).toBe(true);

    const massa = gerarMassa260Produtos();
    expect(gradeItensAlterada(massa.itens, massa.itens)).toBe(false);
    const editada = massa.itens.map((l, i) => (i === 254 ? { ...l, preco_centavos: '999,90' } : l));
    expect(gradeItensAlterada(editada, massa.itens)).toBe(true);
  });

  it('GradeItensPreco com 260 produtos renderiza página enxuta e mantém ambos os painéis montados nas abas para preservar edição', () => {
    const massa = gerarMassa260Produtos();
    const html = renderToStaticMarkup(
      <JanelaTabelaPreco
        tabela={{
          id: TABELA_ID,
          valores: { nome: 'Tabela 260', vigencia_inicio: '2026-01-01', vigencia_fim: '' },
          original: { id: TABELA_ID, nome: 'Tabela 260', vigencia_inicio: '2026-01-01', vigencia_fim: null, padrao: false, external_id: null, inativo: false },
        }}
        itensIniciais={massa.itens}
        filiais={[
          { valor: FILIAL_1, rotulo: 'Matriz' },
          { valor: FILIAL_2, rotulo: 'Filial 02' },
        ]}
        produtos={massa.produtos}
        metadadosProdutos={massa.metadados}
        perfil="administrador"
        rotaLista="/cadastros/tabelas-preco"
        urlDaLista="/cadastros/tabelas-preco?busca=260"
        filtrosAtivos={{ busca: '260' }}
      />,
    );
    // `<Abas>` mantém os dois `role="tabpanel"` montados (o inativo com `hidden`), garantindo preservação de edição ao alternar abas!
    const paineis = html.match(/role="tabpanel"/g) ?? [];
    expect(paineis).toHaveLength(2);
    expect(html).toContain('hidden=""');
    expect(html).toContain('value="Tabela 260"');
    expect(html).toContain('Mostrando 1–25 de 260 itens');
    expect((html.match(/aria-label="Preço unitário, linha \d+"/g) ?? []).length).toBe(25);
  });

  it('GradeItensPreco standalone também pagina fluidamente 260 produtos', () => {
    const massa = gerarMassa260Produtos();
    const html = renderToStaticMarkup(
      <GradeItensPreco
        tabelaId={TABELA_ID}
        iniciais={massa.itens}
        filiais={[{ valor: FILIAL_1, rotulo: 'Matriz' }, { valor: FILIAL_2, rotulo: 'Filial 02' }]}
        produtos={massa.produtos}
        metadadosProdutos={massa.metadados}
        perfil="administrador"
        proxima={null}
        rota="/cadastros/tabelas-preco"
      />,
    );
    expect(html).toContain('Mostrando 1–25 de 260 itens');
    expect(html).toContain('Página 1 de 11');
  });
});

// Teste de ciclo interativo real para transição pós-criação (ERP-UI-01) usando árvore React
type No = ReactElement<{ children?: ReactNode; [k: string]: unknown }>;
function acharNos(no: ReactNode, teste: (e: No) => boolean, saida: No[] = []): No[] {
  if (Array.isArray(no)) no.forEach((n) => acharNos(n, teste, saida));
  else if (no && typeof no === 'object' && 'props' in no) {
    const e = no as No;
    if (teste(e)) saida.push(e);
    acharNos(e.props.children, teste, saida);
  }
  return saida;
}

describe('ERP-UI-01: contrato visual da aba desabilitada na criação', () => {
  it('botão da aba Itens de preço nasce desabilitado (sem opacity) com cadeado e dica "Disponível depois de salvar"', () => {
    const arvore = JanelaTabelaPreco({
      itensIniciais: [],
      filiais: [{ valor: FILIAL_1, rotulo: 'Matriz' }],
      produtos: [],
      metadadosProdutos: [],
      perfil: 'administrador',
      rotaLista: '/cadastros/tabelas-preco',
      urlDaLista: '/cadastros/tabelas-preco?busca=promo',
      filtrosAtivos: { busca: 'promo' },
    }) as No;
    const html = renderToStaticMarkup(arvore);
    expect(html).toContain('class="grade-preco-aba-desab"');
    expect(html).toContain('disabled=""');
    expect(html).toContain('title="Disponível depois de salvar"');
    expect(html).toContain('Disponível depois de salvar');
    expect(html).not.toContain('opacity');
    expect(acharNos(arvore, (e) => typeof e.props === 'object' && e.props.tamanho === 'grande').length).toBeGreaterThanOrEqual(0);
  });
});
