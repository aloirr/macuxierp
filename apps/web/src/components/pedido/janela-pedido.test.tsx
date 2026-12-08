/**
 * ERP-UI-04: Pedidos em popup (`Dialogo tamanho="grande"`) sobre a lista filtrada (`/pedido/pedidos`)
 * e sobre a tela de detalhe (`/pedido/pedidos/:id`), múltiplos itens, controle `If-Match`, guarda de descarte
 * preservando rascunho em memória e bloqueio de envio duplo.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pedido } from '@macuxierp/pedido/contracts';
import { AJUSTE_VAZIO } from '@macuxierp/pedido/web';
import { LISTA_PEDIDOS, vistaDoPedido } from '@/lib/telas/pedido';
import { ListaPedidos } from './lista-pedidos';
import { DetalhePedido } from './detalhe-pedido';
import { JanelaDoPedido, JanelaEditarPedidoDetalhe } from './janela-do-pedido';
import { FormularioPedido, pedidoAlterado, pedidoAtendeFiltrosLista } from './formulario-pedido';
import { inicialDoPedido } from './novo-pedido';
import { JanelaCadastro } from '@/components/descritor/janela-cadastro';

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  back: vi.fn(),
  refresh: vi.fn(),
  escrever: vi.fn(),
  ler: vi.fn(),
  buscarRegistro: vi.fn(),
  buscarPagina: vi.fn(),
  getValidado: vi.fn(),
  registrosPorIds: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: mocks.push,
    replace: mocks.replace,
    back: mocks.back,
    refresh: mocks.refresh,
  }),
  redirect: (d: string) => { throw new Error(`REDIRECT ${d}`); },
  notFound: () => { throw new Error('404'); },
}));

vi.mock('@/lib/acoes-cliente', () => ({
  escrever: mocks.escrever,
  ler: mocks.ler,
  buscarOpcoes: vi.fn(async () => ({ ok: true, itens: [] })),
}));
vi.mock('@/lib/listas', () => ({ buscarPagina: mocks.buscarPagina }));
vi.mock('@/lib/acesso-modulo', () => ({ temAcessoAoModulo: vi.fn(async () => true) }));
vi.mock('@/lib/descritor/opcoes-servidor', () => ({
  opcoesDaFonte: vi.fn(async (fonte: string) =>
    fonte.endsWith('vendedores')
      ? [{ valor: V, rotulo: 'V-07 · Maria' }]
      : fonte.endsWith('tabelas-preco')
        ? [{ valor: T, rotulo: 'Tabela Atacado' }]
        : [{ valor: F, rotulo: 'Filial 01 · Manaus' }],
  ),
}));
vi.mock('@/lib/pedido-refs', async (o) => ({
  ...(await o<typeof import('@/lib/pedido-refs')>()),
  registrosPorIds: mocks.registrosPorIds,
}));
vi.mock('@/lib/api', async (o) => ({
  ...(await o<typeof import('@/lib/api')>()),
  buscarRegistro: mocks.buscarRegistro,
  getValidado: mocks.getValidado,
}));

const ID = '3f1d5a07-7b0e-4a52-9d3c-4a6b8e2f1c70';
const F = '8a2b6c10-1d3e-4f5a-8b7c-9d0e1f2a3b4c';
const C = 'c4d5e6f7-0a1b-4c2d-9e3f-5a6b7c8d9e0f';
const V = '1b2c3d4e-5f60-4a71-8b92-a3b4c5d6e7f8';
const T = '2b2c3d4e-5f60-4a71-8b92-a3b4c5d6e7f8';
const COND = '3b2c3d4e-5f60-4a71-8b92-a3b4c5d6e7f8';
const P1 = '4b2c3d4e-5f60-4a71-8b92-a3b4c5d6e7f8';
const P2 = '5b2c3d4e-5f60-4a71-8b92-a3b4c5d6e7f8';
const END1 = '6b2c3d4e-5f60-4a71-8b92-a3b4c5d6e7f8';

const PEDIDO_EM_ANALISE: Pedido = {
  id: ID,
  numero: 215,
  numero_exibicao: '000215',
  origem: 'bko',
  pedido_uuid: null,
  external_id: null,
  status: 'em_analise',
  filial_id: F,
  cliente_id: C,
  vendedor_id: V,
  condicao_pagamento_id: COND,
  forma_tpag: null,
  forma_codigo: null,
  forma_nome: null,
  tabela_preco_id: T,
  emitido_em: '2026-12-01T14:00:00.000Z',
  observacao: 'Entregar antes das 17h',
  cliente_retrato: { razao_social: 'Auto Peças Rio Negro Ltda', documento: '11222333000181' },
  endereco_entrega: {
    endereco_id: END1,
    retrato: {
      logradouro: 'Av. Constantino Nery',
      numero: '1500',
      complemento: null,
      bairro: 'Chapada',
      municipio_ibge: '1302603',
      municipio_nome: 'Manaus',
      uf: 'AM',
      cep: '69050001',
    },
  },
  frete: { modalidade: 'CIF', valor_centavos: 0 },
  total_centavos: 158_000,
  desconto_pct_bp: 500,
  valor_faturado_centavos: 0,
  aprovado_origem_em: null,
  total_informado_centavos: null,
  pendencias: [],
  historico: [],
  decisao: null,
  updated_at: '2026-12-01T15:30:00.000Z',
  itens: [
    {
      sequencia: 1,
      produto_id: P1,
      produto_retrato: { codigo: 'FIL-001', descricao: 'Filtro de óleo 1.6', ncm: '84212300', unidade_comercial: 'UN' },
      unidade_venda: 'UN',
      quantidade: 20_000,
      preco_unitario_centavos: 4500,
      preco_tabela_centavos: 4500,
      desconto_centavos: 0,
      desconto_maximo_bp: 1000,
      total_centavos: 9000,
      total_informado_centavos: null,
      quantidade_faturada: 0,
      aplicacao: null,
      desconto_liquido_centavos: 0,
    },
    {
      sequencia: 2,
      produto_id: P2,
      produto_retrato: { codigo: 'PAS-002', descricao: 'Pastilha de freio cerâmica', ncm: '87083019', unidade_comercial: 'JG' },
      unidade_venda: 'JG',
      quantidade: 10_000,
      preco_unitario_centavos: 14_900,
      preco_tabela_centavos: 14_900,
      desconto_centavos: 0,
      desconto_maximo_bp: 1000,
      total_centavos: 14_900,
      total_informado_centavos: null,
      quantidade_faturada: 0,
      aplicacao: null,
      desconto_liquido_centavos: 0,
    },
  ],
} as unknown as Pedido;

beforeEach(() => {
  mocks.push.mockReset();
  mocks.replace.mockReset();
  mocks.back.mockReset();
  mocks.refresh.mockReset();
  mocks.escrever.mockReset();
  mocks.ler.mockReset();
  mocks.buscarRegistro.mockReset();
  mocks.buscarPagina.mockReset();
  mocks.getValidado.mockReset().mockImplementation(async (caminho: string) => {
    if (caminho.includes('/filiais')) {
      return { itens: [{ id: F, nome: 'Filial 01 · Manaus', minimo_cif_cents: 250_000, minimo_faturamento_cents: 50_000 }] };
    }
    if (caminho.includes('/condicoes-pagamento')) {
      return { itens: [{ id: COND, descricao: '30/60 dias', ajuste_pct_bp: 200 }] };
    }
    return { itens: [] };
  });
  mocks.registrosPorIds.mockReset().mockResolvedValue(new Map());
});

describe('ERP-UI-04: Pedidos em popup sobre a lista filtrada e sobre o detalhe', () => {
  it('ListaPedidos preserva filtros ativos no botão + Novo pedido e inclui AvisoCadastroSalvo', async () => {
    mocks.buscarPagina.mockResolvedValue({
      itens: [{
        id: ID,
        numero: 215,
        numero_exibicao: '000215',
        origem: 'bko',
        status: 'em_analise',
        filial_id: F,
        cliente_id: C,
        cliente_razao_social: 'Auto Peças Rio Negro Ltda',
        vendedor_id: V,
        emitido_em: '2026-12-01T14:00:00.000Z',
        total_centavos: 158_000,
        pendencias: 0,
      }],
      proximo_cursor: null,
    });
    const html = renderToStaticMarkup(
      await ListaPedidos({
        tela: LISTA_PEDIDOS,
        rota: '/pedido/pedidos',
        rotaDaPagina: '/pedido/pedidos',
        busca: new URLSearchParams(`filial_id=${F}&status=em_analise`),
        perfil: 'administrador',
        acesso: 'tok',
        fuso: 'America/Manaus',
      }),
    );
    expect(html).toContain(`href="/pedido/pedidos?filial_id=${F}&amp;novo=1&amp;status=em_analise"`);
    expect(html).toContain('+ Novo pedido');
    expect(html).toContain('data-resultado-acao');
  });

  it('JanelaDoPedido abre ?novo=1, ?novo=1&de=<id> e ?editar=<id> em Dialogo tamanho="grande" preservando múltiplos itens e filtros', async () => {
    // 1. Novo
    mocks.buscarRegistro.mockResolvedValue({ frete_modalidade_padrao: 'CIF' });
    const elNovo = await JanelaDoPedido({
      tela: LISTA_PEDIDOS,
      rota: '/pedido/pedidos',
      busca: new URLSearchParams(`filial_id=${F}&novo=1`),
      perfil: 'administrador',
      acesso: 'tok',
    });
    const htmlNovo = renderToStaticMarkup(elNovo as ReactElement);
    expect(htmlNovo).toContain('data-janela="grande"');
    expect(htmlNovo).toContain('>Novo pedido</h2>');
    expect(htmlNovo).toContain('Lançar pedido');
    expect(htmlNovo).toContain('Cancelar');

    // 2. Editar pedido BKO em análise com múltiplos itens
    mocks.buscarRegistro.mockImplementation(async (caminho: string) => {
      if (caminho.includes('/parametros/vendas-e-pedido')) return { frete_modalidade_padrao: 'CIF' };
      return PEDIDO_EM_ANALISE;
    });
    const elEditar = await JanelaDoPedido({
      tela: LISTA_PEDIDOS,
      rota: '/pedido/pedidos',
      busca: new URLSearchParams(`filial_id=${F}&status=em_analise&editar=${ID}`),
      perfil: 'administrador',
      acesso: 'tok',
    });
    const htmlEditar = renderToStaticMarkup(elEditar as ReactElement);
    expect(htmlEditar).toContain('data-janela="grande"');
    expect(htmlEditar).toContain('Editar pedido · 000215');
    expect(htmlEditar).toContain('Auto Peças Rio Negro Ltda');
    expect(htmlEditar).toContain('Filtro de óleo 1.6');
    expect(htmlEditar).toContain('Pastilha de freio cerâmica');
    expect(htmlEditar).toContain('Entregar antes das 17h');
    expect(htmlEditar).toContain('Salvar alterações');

    // 3. Pedido aprovado ou vindo do FDV não abre edição (RN-PED-02)
    mocks.buscarRegistro.mockImplementation(async (caminho: string) => {
      if (caminho.includes('/parametros/vendas-e-pedido')) return { frete_modalidade_padrao: 'CIF' };
      return { ...PEDIDO_EM_ANALISE, status: 'aprovado' };
    });
    const elBloqueado = await JanelaDoPedido({
      tela: LISTA_PEDIDOS,
      rota: '/pedido/pedidos',
      busca: new URLSearchParams(`editar=${ID}`),
      perfil: 'administrador',
      acesso: 'tok',
    });
    expect(elBloqueado).toBeNull();
  });

  it('DetalhePedido direciona Editar para ?editar=<id> e JanelaEditarPedidoDetalhe abre popup sobre o detalhe', async () => {
    const vista = vistaDoPedido(PEDIDO_EM_ANALISE, 'administrador', 'America/Manaus', { motivos: [] });
    const htmlDetalhe = renderToStaticMarkup(
      <DetalhePedido
        pedido={PEDIDO_EM_ANALISE}
        vista={vista}
        referencias={{ filiais: { [F]: 'Filial 01' }, vendedores: { [V]: 'V-07 · Maria' }, condicoes: { [COND]: '30/60' }, tabelas: { [T]: 'Tabela Atacado' } }}
        fuso="America/Manaus"
        rota={`/pedido/pedidos/${ID}`}
        rotaDaPagina="/pedido/pedidos/:id"
        faturar={null}
      />,
    );
    expect(htmlDetalhe).toContain('data-acao="editar"');
    expect(htmlDetalhe).toContain('data-resultado-acao');

    mocks.buscarRegistro.mockImplementation(async (caminho: string) => {
      if (caminho.includes('/parametros/vendas-e-pedido')) return { frete_modalidade_padrao: 'CIF' };
      return PEDIDO_EM_ANALISE;
    });
    const elDetalheJanela = await JanelaEditarPedidoDetalhe({
      id: ID,
      rota: `/pedido/pedidos/${ID}`,
      busca: new URLSearchParams(`editar=${ID}`),
      perfil: 'administrador',
      acesso: 'tok',
    });
    const htmlJanela = renderToStaticMarkup(elDetalheJanela as ReactElement);
    expect(htmlJanela).toContain('data-janela="grande"');
    expect(htmlJanela).toContain('Editar pedido · 000215');
    expect(htmlJanela).toContain('Filtro de óleo 1.6');
    expect(htmlJanela).toContain('Pastilha de freio cerâmica');
  });

  it('inicialDoPedido preserva múltiplos itens, ajuste de desconto, entrega e frete para edição/duplicação', () => {
    const ini = inicialDoPedido(PEDIDO_EM_ANALISE);
    expect(ini.cliente).toEqual({ id: C, rotulo: 'Auto Peças Rio Negro Ltda' });
    expect(ini.filial).toBe(F);
    expect(ini.vendedor).toBe(V);
    expect(ini.condicao).toBe(COND);
    expect(ini.tabela).toBe(T);
    expect(ini.entrega).toBe(END1);
    expect(ini.frete).toBe('CIF');
    expect(ini.ajuste?.desconto_pct).toBe('5');
    expect(ini.itens).toHaveLength(2);
    expect(ini.itens[0]?.codigo).toBe('FIL-001');
    expect(ini.itens[1]?.codigo).toBe('PAS-002');
  });

  it('pedidoAlterado detecta alterações em cabeçalho ou múltiplos itens e pedidoAtendeFiltrosLista detecta saída de filtro', () => {
    const base = {
      clienteId: C,
      filial: F,
      vendedor: V,
      condicao: COND,
      tabela: T,
      ajuste: AJUSTE_VAZIO,
      entrega: END1,
      frete: 'CIF' as const,
      observacao: 'Obs 1',
      itens: [
        { produto_id: P1, quantidade: '2', preco: '45,00', desconto: '' },
        { produto_id: P2, quantidade: '1', preco: '149,00', desconto: '' },
      ],
    };
    expect(pedidoAlterado(base, { ...base, itens: base.itens.map((x) => ({ ...x })) })).toBe(false);
    expect(pedidoAlterado(base, { ...base, observacao: 'Obs 2' })).toBe(true);
    expect(
      pedidoAlterado(base, {
        ...base,
        itens: [base.itens[0]!, { ...base.itens[1]!, quantidade: '3' }],
      }),
    ).toBe(true);

    expect(pedidoAtendeFiltrosLista({ filial_id: F, vendedor_id: V, status: 'em_analise' }, { filial_id: F, status: 'em_analise' })).toBe(true);
    expect(pedidoAtendeFiltrosLista({ filial_id: 'outra', vendedor_id: V, status: 'em_analise' }, { filial_id: F })).toBe(false);
  });

  it('dentro de JanelaCadastro com alterado=true preserva rascunho de múltiplos itens e renderiza diálogo de edição com Salvar alterações e Cancelar', () => {
    const ini = inicialDoPedido(PEDIDO_EM_ANALISE);
    const html = renderToStaticMarkup(
      <JanelaCadastro titulo="Editar pedido · 000215" tamanho="grande" urlDaLista={`/pedido/pedidos?filial_id=${F}`} salvo="Pedido salvo." alterado>
        <FormularioPedido
          rota="/pedido/pedidos/:id/editar"
          inicial={ini}
          edicao={{ id: ID, versao: PEDIDO_EM_ANALISE.updated_at }}
          filiais={[{ valor: F, rotulo: 'Filial 01 · Manaus', minimoCifCents: 250_000, minimoFaturamentoCents: 50_000 }]}
          vendedores={[{ valor: V, rotulo: 'V-07 · Maria' }]}
          condicoes={[{ valor: COND, rotulo: '30/60', financeiroBp: 200 }]}
          tabelas={[{ valor: T, rotulo: 'Tabela Atacado' }]}
          fretePadrao="CIF"
          filtrosAtivos={{ filial_id: F }}
        />
      </JanelaCadastro>,
    );
    expect(html).toContain('data-janela="grande"');
    expect(html).toContain('Salvar alterações');
    expect(html).toContain('Cancelar');
    expect(html).toContain('Filtro de óleo 1.6');
    expect(html).toContain('Pastilha de freio cerâmica');
  });
});
