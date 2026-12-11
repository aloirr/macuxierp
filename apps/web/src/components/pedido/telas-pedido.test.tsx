import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Pedido } from '@macuxierp/pedido/contracts';
import { semEspacoDuro } from '@macuxierp/platform-sdk/testes';
import { itensParaEnvio, precoBase, precoDoItem } from '@macuxierp/pedido/web';

import { LISTA_PEDIDOS, acoesDoMenuDaLinha } from '@/lib/telas/pedido';
import { buscarPagina } from '@/lib/listas';
import { registrosPorIds } from '@/lib/pedido-refs';
import { ListaPedidos } from './lista-pedidos';
import { FormularioPedido } from './formulario-pedido';
import { DetalhePedido } from './detalhe-pedido';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), redirect: (d: string) => { throw new Error(`REDIRECT ${d}`); } }));
vi.mock('@/app/(shell)/[modulo]/[...pagina]/acoes', () => ({ escrever: vi.fn(), ler: vi.fn() }));
vi.mock('@/lib/listas', () => ({ buscarPagina: vi.fn() }));
vi.mock('@/lib/descritor/opcoes-servidor', () => ({ opcoesDaFonte: vi.fn(async (f: string) => (f.endsWith('vendedores') ? [{ valor: 'v2', rotulo: 'V-07 · Maria' }, { valor: 'v1', rotulo: 'V-03 · João' }] : [{ valor: 'f1', rotulo: 'Matriz' }])) }));
vi.mock('@/lib/pedido-refs', async (o) => ({ ...(await o<typeof import('@/lib/pedido-refs')>()), registrosPorIds: vi.fn() }));

vi.mock('@/lib/acesso-modulo', () => ({ temAcessoAoModulo: vi.fn(async () => true) }));
vi.mock('@/lib/api', async (o) => ({ ...(await o<typeof import('@/lib/api')>()), buscarRegistro: vi.fn(async () => null) }));

const ID = '3f1d5a07-7b0e-4a52-9d3c-4a6b8e2f1c70';
const F = '8a2b6c10-1d3e-4f5a-8b7c-9d0e1f2a3b4c';
const C = 'c4d5e6f7-0a1b-4c2d-9e3f-5a6b7c8d9e0f';
const V = '1b2c3d4e-5f60-4a71-8b92-a3b4c5d6e7f8';
const FUSO = 'America/Manaus';

const item = { id: ID, numero: 191, numero_exibicao: '000191', origem: 'bko', status: 'aprovado', filial_id: F, cliente_id: C, cliente_razao_social: 'Auto Peças Rio Negro Ltda', vendedor_id: V, emitido_em: '2026-11-30T14:00:00.000Z', total_centavos: 94962, pendencias: 0, valor_tabela_centavos: 98000, financeiro_info_centavos: 1960, financeiro_pct_bp: 200, desconto_centavos: 4998, desconto_pct_bp: 500 };

const renderLista = async (itens: unknown[], busca = '') => {
  vi.mocked(buscarPagina).mockResolvedValue({ itens, proximo_cursor: null } as never);
  vi.mocked(registrosPorIds).mockImplementation(async (fonte: string) => new Map<string, Record<string, unknown>>(
    fonte.endsWith('filiais') ? [[F, { nome: 'Matriz' }]] : fonte.endsWith('vendedores') ? [[V, { codigo: 'V-07', nome: 'Maria Souza' }]] : fonte.endsWith('clientes') ? [[C, { external_id: 'C-0412' }]] : [],
  ));
  return renderToStaticMarkup(await ListaPedidos({ tela: LISTA_PEDIDOS, rota: '/pedido/pedidos', rotaDaPagina: '/pedido/pedidos', busca: new URLSearchParams(busca), perfil: 'administrador', acesso: 'x', fuso: FUSO }));
};

describe('lista de pedidos (T-0158)', () => {
  it('18 colunas na ordem aprovada, filtros De, Até, Filial, Situação e Vendedor em 12 colunas e o "+ Novo pedido" só no rodapé', async () => {
    const h = semEspacoDuro(await renderLista([item]));
    const ths = [...h.matchAll(/<th [^>]*>(?:<span[^>]*>([^<]*)<\/span>)(?:<span[^>]*>([^<]*)<\/span>)<\/th>/g)].map((m) => `${m[1]}${m[2] ? ` ${m[2]}` : ''}`);
    expect(ths).toEqual(['Filial', 'Número', 'Data', 'Cód. cliente', 'Cliente', 'Cód. vendedor', 'Vendedor', 'Vlr. tabela R$', 'Financ. %', 'Financ. R$', 'Desc. %', 'Desc. R$', 'Acrésc. %', 'Acrésc. R$', 'Total R$', 'Condição', 'Situação', 'Ações']);
    expect([...h.matchAll(/<label class="campo filtro-col-(\d+)[^"]*"><span>([^<]+)<\/span>/g)].map((m) => `${m[2]}:${m[1]}`)).toEqual(['De:4', 'Até:4', 'Filial:4', 'Situação:6', 'Vendedor:6']);
    expect(h.match(/\+ Novo pedido/g)).toHaveLength(1);
    expect(h.indexOf('+ Novo pedido')).toBeGreaterThan(h.indexOf('class="cartao-tabela"'));
    expect(h).toMatch(/barra-rodape-lista[^]*botao-novo-pedido[^]*\+ Novo pedido/);
    expect(h).not.toContain('Exportar CSV');
  });
  it('seletores em ordem alfabética; célula com nome, código e a conta fechando (999,60... = tabela + financeiro − desconto)', async () => {
    const h = semEspacoDuro(await renderLista([item]));
    expect(h.indexOf('V-03 · João')).toBeLessThan(h.indexOf('V-07 · Maria'));
    for (const t of ['Matriz', '000191', 'C-0412', 'V-07', 'Maria Souza', '980,00', '+2,00', '+19,60', '5,00', '49,98', '949,62', 'Aprovado']) expect(h, t).toContain(t);
    expect(h).not.toContain('⚠ Total');
    expect(98000 + 1960 - 4998).toBe(94962);
  });
  it('selo "⚠ Total" só com divergência; linha sem divergencia_total_centavos não tem selo; menu Ações ▾ obrigatório (T-0173)', async () => {
    const h = await renderLista([{ ...item, divergencia_total_centavos: 150 }, { ...item, id: V, numero: 190, numero_exibicao: '000190', status: 'em_analise' }]);
    expect(h.match(/⚠ Total/g)).toHaveLength(1);
    expect(h).toContain('Ações de Abrir pedido 000191');
    expect(h).toContain('Ações de Abrir pedido 000190');
    expect(h).not.toContain('>Editar</button>');
  });
  it('menu Ações da linha (S2): pedido aprovado com permissão traz Duplicar, Faturar e Cancelar pedido por último (em perigo); sem "Abrir pedido"', () => {
    const catalogo = { motivos: [] };
    const acoes = acoesDoMenuDaLinha({ id: ID, status: 'aprovado', origem: 'bko' }, 'administrador', { duplicar: true, faturar: true, catalogo });
    expect(acoes.map((a) => a.rotulo)).toEqual(['Duplicar', 'Faturar', 'Cancelar pedido']);
    expect(acoes.at(-1)).toMatchObject({ id: 'cancelar', destrutivo: true, caminho: `/v1/pedido/pedidos/${ID}/cancelar` });
    expect(acoes[0]?.rota).toBe(`/pedido/pedidos/novo?de=${ID}`);
    expect(acoes[1]?.rota).toBe(`/faturamento/pedidos-a-faturar?pedido_id=${ID}`);
    expect(acoes.map((a) => a.rotulo)).not.toContain('Abrir pedido');
  });
  it('menu Ações: sem permissão de faturamento não há Faturar; fora de aprovado ou faturado parcial também não; sem permissão de criar não há Duplicar', () => {
    const base = { id: ID, origem: 'bko' as const };
    expect(acoesDoMenuDaLinha({ ...base, status: 'aprovado' }, 'administrador', { duplicar: true, faturar: false, catalogo: null }).map((a) => a.id)).toEqual(['duplicar', 'cancelar']);
    expect(acoesDoMenuDaLinha({ ...base, status: 'faturado' }, 'administrador', { duplicar: true, faturar: true, catalogo: null }).map((a) => a.id)).not.toContain('faturar');
    expect(acoesDoMenuDaLinha({ ...base, status: 'faturado_parcial' }, 'administrador', { duplicar: false, faturar: true, catalogo: null }).map((a) => a.id)).toContain('faturar');
    expect(acoesDoMenuDaLinha({ ...base, status: 'cancelado' }, 'administrador', { duplicar: true, faturar: true, catalogo: null }).map((a) => a.id)).toEqual(['duplicar']);
  });
  it('a linha da lista leva o botão "Ações de ..." e já não tem "Abrir pedido" entre as ações', async () => {
    const h = await renderLista([item]);
    expect(h).toContain('Ações de Abrir pedido 000191');
    expect(h).not.toContain('>Abrir pedido<');
  });
  it('Duplicar: o Novo pedido abre preenchido com cliente, observação e itens do pedido de origem (sem gravar nada)', () => {
    const inicial = { cliente: { id: C, rotulo: 'Auto Peças Rio Negro Ltda' }, filial: 'f1', vendedor: '', condicao: '', tabela: '', observacao: 'Entregar pela manhã', itens: [{ produto_id: V, codigo: 'P-1', descricao: 'Filtro de óleo', quantidade: '10', preco: '48,96', desconto: '' }] };
    const h = semEspacoDuro(renderToStaticMarkup(<FormularioPedido rota="/pedido/pedidos/novo" filiais={[{ valor: 'f1', rotulo: 'Matriz' }]} vendedores={[]} condicoes={[]} tabelas={[]} fretePadrao="CIF" inicial={inicial} />));
    for (const t of ['Auto Peças Rio Negro Ltda', 'Entregar pela manhã', 'Filtro de óleo', '48,96']) expect(h, t).toContain(t);
  });
  it('sem pedidos: mensagem de vazio dentro do cartão, sem meia linha', async () => {
    const h = await renderLista([], 'status=aprovado');
    expect(h).toContain('Nenhum registro com estes filtros');
    expect(h).toContain('Limpar filtros');
  });
});

describe('novo pedido (T-0158)', () => {
  const render = () => renderToStaticMarkup(<FormularioPedido rota="/pedido/pedidos/novo" filiais={[{ valor: 'f1', rotulo: 'Matriz' }]} vendedores={[]} condicoes={[{ valor: 'c1', rotulo: '30/60', financeiroBp: 200 }]} tabelas={[]} fretePadrao="FOB" />);
  it('Pedido em 8 colunas e Resumo em 4, Itens em largura cheia; Cancelar e Lançar pedido só na barra do rodapé; Adicionar item no rodapé do bloco', () => {
    const h = render();
    expect(h).toMatch(/bloco-pedido bloco-8[^]*Pedido<\/h2>/);
    expect(h).toMatch(/bloco-pedido bloco-4[^]*Resumo<\/h2>/);
    expect(h).toMatch(/bloco-pedido bloco-12[^]*Itens<\/h2>/);
    expect(h.match(/Lançar pedido/g)).toHaveLength(1);
    expect(h.match(/>Cancelar</g)).toHaveLength(1);
    expect(h.indexOf('+ Adicionar item')).toBeLessThan(h.indexOf('Lançar pedido'));
    expect(h.indexOf('+ Adicionar item')).toBeGreaterThan(h.indexOf('item-pedido'));
    expect(h.lastIndexOf('barra-acoes')).toBeGreaterThan(h.indexOf('+ Adicionar item'));
  });
  it('campos na ordem aprovada, frete com o padrão do tenant, sem Financeiro no bloco (só no Resumo) e Resumo sempre calculado', () => {
    const h = semEspacoDuro(render());
    const rotulos = [...h.matchAll(/<label for="pedido-[a-z_]+"><span>(.*?)<\/span><\/label>/g)].map((m) =>
      m[1]!.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim().replace(/\*$/, ''),
    );
    expect(rotulos).toEqual(['Cliente', 'Filial', 'Vendedor', 'Condição', 'Tabela de preço', 'Desconto %', 'Desconto R$', 'Acréscimo %', 'Acréscimo R$', 'Entrega', 'Frete', 'Observação']);
    expect(h).toContain('mx-obrigatorio-ast');
    expect(h).toMatch(/<option value="FOB" selected="">FOB<\/option>/);
    expect(h).not.toContain('Financeiro</span>');
    expect(h).toContain('<dt>Financeiro</dt>');
    expect(h).toMatch(/c-8"><label for="pedido-entrega"/);
    expect(h).toMatch(/c-4"><label for="pedido-frete"/);
    expect(h).toContain('R$ 0,00');
    expect(h).toContain('Código</span>');
    expect(h).toContain('Descrição</span>');
    expect(h).not.toMatch(/Só um ajuste|Vem da condição/);
  });
});

describe('preço base do item (RN-PED-10, T-0158)', () => {
  it('preço da tabela × (1 + financeiro), meio para cima: 48,00 e 125,00 com +2% viram 48,96 e 127,50', () => {
    expect(precoBase(4800, 200)).toBe(4896);
    expect(precoBase(12500, 200)).toBe(12750);
    expect(precoBase(4800, 0)).toBe(4800);
    expect(precoBase(4800, -200)).toBe(4704);
    expect(precoBase(333, 150)).toBe(338); // 337,995 arredonda para cima
  });
  it('itens 10 × 48,96 + 4 × 127,50 = 999,60; desconto de 5% = 49,98; total 949,62', async () => {
    const { linhasDoResumo, AJUSTE_VAZIO } = await import('@macuxierp/pedido/web');
    const itens = [{ produto_id: 'a', quantidade: '10', preco: '48,96', desconto: '' }, { produto_id: 'b', quantidade: '4', preco: '127,50', desconto: '' }];
    const r = semEspacoDuro(JSON.stringify(linhasDoResumo(itens, { ...AJUSTE_VAZIO, desconto_pct: '5' }, 200).linhas));
    expect(r).toContain('R$ 999,60');
    expect(r).toContain('R$ 949,62');
    expect(r).toContain('+2,00%');
  });
  it('com preços vigentes (48,00 e 125,00) e +2%, o Resumo mostra "+2,00% · +R$ 19,60" e o total 949,62', async () => {
    const { linhasDoResumo, AJUSTE_VAZIO } = await import('@macuxierp/pedido/web');
    const itens = [{ produto_id: 'a', quantidade: '10', preco: '48,96', desconto: '' }, { produto_id: 'b', quantidade: '4', preco: '127,50', desconto: '' }];
    const r = semEspacoDuro(JSON.stringify(linhasDoResumo(itens, { ...AJUSTE_VAZIO, desconto_pct: '5' }, 200, { a: 4800, b: 12500 }).linhas));
    expect(r).toContain('+2,00% · +R$ 19,60');
    expect(r).toContain('R$ 949,62');
  });
  it('preço digitado à mão diferente do vigente: Financeiro = qtd × (digitado − vigente)', async () => {
    const { linhasDoResumo, AJUSTE_VAZIO } = await import('@macuxierp/pedido/web');
    const itens = [{ produto_id: 'a', quantidade: '10', preco: '50,00', desconto: '' }];
    const r = semEspacoDuro(JSON.stringify(linhasDoResumo(itens, AJUSTE_VAZIO, 200, { a: 4800 }).linhas));
    expect(r).toContain('+R$ 20,00'); // 10 × (50,00 − 48,00)
  });
});

describe('preço do item e envio (T-0158)', () => {
  const fmt = (c: number) => (c / 100).toFixed(2).replace('.', ',');
  const base = { produto_id: 'p', preco: '', editado: false };
  it('sem edição e com a tabela lida: mostra o preço base (+2%) e envia nulo', () => {
    const l = precoDoItem(base, 4800, true, 200, fmt);
    expect(l).toMatchObject({ preco: '48,96', doBase: true });
    expect(itensParaEnvio([{ preco_unitario_centavos: 4896 }], [l])).toEqual([{ preco_unitario_centavos: null }]);
  });
  it('com edição, sem tabela ou sem preço lido: vale o digitado e envia o valor', () => {
    for (const l of [precoDoItem({ ...base, preco: '50,00', editado: true }, 4800, true, 200, fmt), precoDoItem({ ...base, preco: '50,00' }, 4800, false, 200, fmt), precoDoItem({ ...base, preco: '50,00' }, undefined, true, 200, fmt)]) {
      expect(l).toMatchObject({ preco: '50,00', doBase: false });
      expect(itensParaEnvio([{ preco_unitario_centavos: 5000 }], [l])).toEqual([{ preco_unitario_centavos: 5000 }]);
    }
  });
  it('troca de condição recalcula o base: 125,00 com +2% = 127,50', () => {
    expect(precoDoItem(base, 12500, true, 200, fmt).preco).toBe('127,50');
    expect(precoDoItem(base, 12500, true, 0, fmt).preco).toBe('125,00');
  });
});

const pedido = (extra: Partial<Pedido> = {}): Pedido => ({
  id: ID, numero: 184, numero_exibicao: '000184', origem: 'bko', status: 'aprovado', emitido_em: '2026-11-26T14:00:00.000Z', observacao: null, total_centavos: 94962, valor_faturado_centavos: 0,
  filial_id: F, cliente_id: C, vendedor_id: V, condicao_pagamento_id: null, tabela_preco_id: null, endereco_entrega: null, frete: { modalidade: 'CIF' },
  cliente_retrato: { razao_social: 'Auto Peças Rio Negro Ltda', documento: null }, desconto_centavos: 4998, desconto_efetivo_pct_bp: 500, acrescimo_centavos: 0, financeiro_pct_bp: 200,
  total_informado_centavos: null, pendencias: [], itens: [], historico: [], decisao: null, ...extra,
}) as unknown as Pedido;

describe('detalhe do pedido (T-0158)', () => {
  const vista = { titulo: 'Pedido 000184', selo: { texto: 'Aprovado', tom: 'ok' as const }, cabecalho: [], tabelas: [], pendencias: [], acoes: [{ id: 'cancelar', rotulo: 'Cancelar pedido', metodo: 'POST' as const, caminho: '/x', entrada: 'nenhum' as const }] };
  const render = (p: Pedido, faturar = true) => semEspacoDuro(renderToStaticMarkup(
    <DetalhePedido pedido={p} vista={vista} referencias={{ filiais: { [F]: 'Matriz' }, vendedores: { [V]: 'V-07 · Maria Souza' }, condicoes: {}, tabelas: {} }} fuso={FUSO} voltar="/pedido/pedidos" rota="/pedido/pedidos/x" rotaDaPagina="/pedido/pedidos/:id"
      faturar={faturar ? { id: 'faturar', rotulo: 'Faturar', metodo: 'POST', caminho: '/x', entrada: 'nenhum', principal: true, rota: '/faturamento/pedidos-a-faturar' } : null} />,
  ));
  it('nove dados em 3×3, Resumo com Itens, Desconto (x%), Acréscimo, Financeiro e TOTAL', () => {
    const h = render(pedido());
    expect([...h.matchAll(/<dt>([^<]+)<\/dt><dd>/g)].map((m) => m[1]).slice(0, 9)).toEqual(['Cliente', 'Filial', 'Vendedor', 'Condição', 'Tabela', 'Entrega', 'Frete', 'Lançado em', 'Origem']);
    expect(h).toContain('Desconto (5,00%)');
    expect(h).toContain('R$ 999,60');
    expect(h).toContain('+2,00%');
    expect(h).toContain('R$ 949,62');
    expect(h).toContain('Maria Souza');
  });
  it('Faturar à esquerda e Cancelar pedido à direita só na barra do rodapé (sem Voltar à lista); sem faturamento, sem Faturar', () => {
    const h = render(pedido());
    const rodape = h.slice(h.indexOf('pedido-rodape'));
    expect(rodape).not.toContain('Voltar à lista');
    expect(rodape.indexOf('Faturar')).toBeGreaterThan(-1);
    expect(rodape.indexOf('Faturar')).toBeLessThan(rodape.indexOf('Cancelar pedido'));
    expect(h.slice(0, h.indexOf('pedido-rodape'))).not.toMatch(/Voltar à lista|Cancelar pedido|Faturar/);
    expect(render(pedido(), false)).not.toContain('Faturar');
  });
  it('pedido do FDV: selo "Total conferido" ou "⚠ Total" no título', () => {
    expect(render(pedido({ origem: 'fdv', total_informado_centavos: 94962 }))).toContain('Total conferido');
    expect(render(pedido({ origem: 'fdv', total_informado_centavos: 95000, divergencia_total_centavos: 38 } as never))).toContain('⚠ Total');
    expect(render(pedido())).not.toMatch(/Total conferido|⚠ Total/);
  });
});

describe('CSS do pedido: caixa alta só no rótulo (T-0161)', () => {
  it('a regra de caixa alta não pega o seletor de busca nem a mensagem de erro', () => {
    const css = readFileSync(join(__dirname, 'pedido.css'), 'utf8');
    const regra = css.split('\n').find((l) => l.includes('text-transform: uppercase') && l.includes('.grade-12'));
    expect(regra).toBeDefined();
    expect(regra).toContain('.grade-12 > .campo > span:not(.seletor-busca):not(.erro-campo)');
    expect(regra).not.toMatch(/\.grade-12 > \.campo > span\s*[,{]/);
  });
});

describe('T-0220 e Fase 2: retorno operacional, cortes, críticas, similares, previsão, CIF e impostos', () => {
  const vista = {
    titulo: 'Pedido 000184',
    selo: { texto: 'Aprovado', tom: 'ok' as const },
    cabecalho: [],
    tabelas: [],
    pendencias: [],
    acoes: [{ id: 'cancelar', rotulo: 'Cancelar pedido', metodo: 'POST' as const, caminho: '/x', entrada: 'nenhum' as const }],
  };

  it('T-0220/T-0224/T-0225: DetalhePedido mostra stepper, críticas (só quando houver), tabela de cortes, Frete CIF sem badge verde e Resumo fiscal', () => {
    const pComCortes = pedido({
      total_centavos: 387_200,
      posicao_operacional: 'em_separacao',
      criticas: [
        { codigo: 'LIMITE_CREDITO', severidade: 'erro', mensagem: 'Limite excedido em R$ 420,00', registrado_em: '2026-12-05T14:22:00.000Z' },
        { codigo: 'ESTOQUE_INSUFICIENTE', severidade: 'aviso', mensagem: 'Item FIL-0192 com corte de 4 UN', registrado_em: '2026-12-05T14:23:00.000Z' },
      ],
      itens_cortados: [
        { sequencia: 2, produto_external_id: 'FIL-0192', quantidade_pedida: 12, quantidade_atendida: 8, quantidade_cortada: 4, motivo: 'Saldo insuficiente' },
      ],
      itens: [
        {
          id: '11111111-1111-4111-8111-111111111111',
          sequencia: 1,
          produto_id: '22222222-2222-4222-8222-222222222222',
          produto_retrato: { codigo: 'PAST-4410', descricao: 'Pastilha Freio Diant. Cerâmica', unidade_comercial: 'JG' },
          unidade_venda: 'JG',
          quantidade: 100_000,
          preco_unitario_centavos: 11_850,
          desconto_centavos: 0,
          total_centavos: 118_500,
        },
        {
          id: '33333333-3333-4333-8333-333333333333',
          sequencia: 2,
          produto_id: '44444444-4444-4444-8444-444444444444',
          produto_retrato: { codigo: 'FIL-0192', descricao: 'Filtro Óleo Blindado 1.0/1.6', unidade_comercial: 'UN' },
          unidade_venda: 'UN',
          quantidade: 120_000,
          preco_unitario_centavos: 2_400,
          desconto_centavos: 0,
          total_centavos: 19_200,
        },
      ] as never,
    });

    const h = semEspacoDuro(
      renderToStaticMarkup(
        <DetalhePedido
          pedido={pComCortes}
          vista={vista}
          referencias={{ filiais: { [F]: '01 · Manaus-AM' }, vendedores: { [V]: 'V-07 · Maria' }, condicoes: {}, tabelas: {} }}
          fuso={FUSO}
          rota="/pedido/pedidos/x"
          rotaDaPagina="/pedido/pedidos/:id"
          faturar={null}
          regraFilial={{ minimo_cif_cents: 250_000, minimo_faturamento_cents: 50_000, modalidade_frete_padrao: 'cif' }}
        />,
      ),
    );

    // Stepper operacional + selo de exceção Corte parcial
    for (const etapa of ['Recebido', 'Liberado', 'Separação', 'Faturado', 'Corte parcial']) expect(h, etapa).toContain(etapa);
    // Críticas estruturadas
    expect(h).toContain('Críticas do pedido (2)');
    expect(h).toContain('LIMITE_CREDITO');
    expect(h).toContain('ESTOQUE_INSUFICIENTE');
    // Tabela Modelo 1 de cortes
    for (const col of ['Qtd pedida', 'Qtd atendida', 'Corte', 'FIL-0192', '4 · Corte parcial', 'linha-excecao']) expect(h, col).toContain(col);
    // Frete CIF grátis atingido (texto limpo, sem selo verde) + Resumo fiscal por fora
    expect(h).toContain('Frete CIF grátis atingido');
    expect(h).toContain('class="cif-destaque-ok"');
    expect(h).toContain('Resumo fiscal (impostos por fora)');
    expect(h).toContain('ICMS-ST');
    expect(h).toContain('Desconto SUFRAMA (ZFM)');
    expect(h).toContain('Total com impostos');
    // Independência de marca ERP
    expect(h).not.toContain('Macuxi FDV');
    expect(h).not.toContain('Baixar app oficial');

    // Sem críticas: bloco de críticas não é renderizado; com valor abaixo do mínimo CIF: mostra quanto falta
    const hSemCritica = semEspacoDuro(
      renderToStaticMarkup(
        <DetalhePedido
          pedido={pedido({ total_centavos: 100_000 })}
          vista={vista}
          referencias={{ filiais: { [F]: '01 · Manaus-AM' }, vendedores: {}, condicoes: {}, tabelas: {} }}
          fuso={FUSO}
          rota="/pedido/pedidos/x"
          rotaDaPagina="/pedido/pedidos/:id"
          faturar={null}
          regraFilial={{ minimo_cif_cents: 250_000 }}
        />,
      ),
    );
    expect(hSemCritica).not.toContain('Críticas do pedido');
    expect(hSemCritica).toContain('Faltam R$ 1.500,00 para Frete CIF grátis');
  });

  it('T-0223/T-0224/T-0225: FormularioPedido exibe produto sem estoque, previsão de chegada, similares com Trocar por similar, gatilho CIF e simulação fiscal', () => {
    const inicial = {
      cliente: { id: C, rotulo: 'Auto Peças Rio Negro Ltda' },
      filial: 'f1',
      vendedor: '',
      condicao: '',
      tabela: '',
      observacao: '',
      itens: [{ produto_id: 'p-zero', codigo: 'FIL-0192', descricao: 'Filtro Óleo Blindado 1.0/1.6', quantidade: '10', preco: '232,00', desconto: '' }],
    };
    const h = semEspacoDuro(
      renderToStaticMarkup(
        <FormularioPedido
          rota="/pedido/pedidos/novo"
          filiais={[{ valor: 'f1', rotulo: 'Filial 01 · Manaus-AM', minimoCifCents: 250_000, minimoFaturamentoCents: 50_000 }]}
          vendedores={[]}
          condicoes={[]}
          tabelas={[]}
          fretePadrao="CIF"
          inicial={inicial}
          consultasIniciais={{
            'f1|p-zero': {
              produto_id: 'p-zero',
              filial_id: 'f1',
              saldo_escala4: 0,
              previsao_chegada_em: '2026-12-12',
              oc_numero: 'OC-918',
              oc_quantidade_escala4: 4_000_000,
              similares: [
                { produto_id: 'p-sim-1', codigo: 'FIL-0195', descricao: 'Filtro Óleo Blindado Mann', marca: 'Mann-Filter', unidade_comercial: 'UN', saldo_escala4: 1_480_000, preco_centavos: 2_540 },
                { produto_id: 'p-sim-2', codigo: 'FIL-0201', descricao: 'Filtro Óleo Blindado Mahle', marca: 'Mahle', unidade_comercial: 'UN', saldo_escala4: 960_000, preco_centavos: 2_490 },
              ],
            },
          }}
        />,
      ),
    );

    for (const texto of [
      'Sem estoque',
      'Previsto: 12/12/2026',
      'OC OC-918 · 400 UN',
      'Produtos similares em estoque (2)',
      'FIL-0195',
      'Mann-Filter',
      'Ações de FIL-0195',
      'Ações de FIL-0201',
      'Regra da filial e Frete CIF grátis',
      'Faltam R$ 180,00 para Frete CIF grátis',
      'Simulação fiscal (ST / IPI / SUFRAMA)',
      'Total estimado com impostos',
    ]) {
      expect(h, texto).toContain(texto);
    }
    expect(h).not.toContain('Macuxi FDV');
    expect(h).not.toContain('Baixar app oficial');
  });
});
