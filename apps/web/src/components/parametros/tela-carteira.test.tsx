import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { ClienteDaCarteira, MovimentoCarteira } from '@macuxierp/cadastros/contracts';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('@/lib/acoes-cliente', () => ({
  lerVendedores: vi.fn(), lerClientesDaCarteira: vi.fn(), lerClientesParaAcrescentar: vi.fn(), lerResumoDaCarteira: vi.fn(), lerHistoricoDaCarteira: vi.fn(), mexerNaCarteira: vi.fn(), lerClienteParaEdicaoNaCarteira: vi.fn(), ler: vi.fn(), escrever: vi.fn(),
}));

import { JanelaAcrescentar } from './janelas-carteira';
import { SeletorVendedor, proximaOpcao } from './seletor-vendedor';
import { JanelaRetirar, TelaCarteira, type EstadoInicialCarteira } from './tela-carteira';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const fulano = { id: id(1), nome: 'Fulano de Tal', perfil: 'vendedor', acessa_sistema: true };
const cliente = (n: number, nome: string, extra: Partial<ClienteDaCarteira> = {}): ClienteDaCarteira => ({ id: id(100 + n), nome, codigo: `1${n}`, documento: null, cidade: 'Manaus', uf: 'AM', bloqueado: false, inativo: false, ...extra });
const clientes = [cliente(1, 'Mercadinho Boa Esperança'), cliente(2, 'Supermercado Rio Negro'), cliente(3, 'Mini Box Compensa', { bloqueado: true }), cliente(4, 'Bar do Zé', { cidade: 'Iranduba' })];
const movimento = (n: number, m: Partial<MovimentoCarteira>): MovimentoCarteira => ({ id: id(200 + n), lote_id: null, ocorrido_em: '2026-11-03T15:00:00.000Z', movimento: 'transferir', de: { id: id(9), nome: 'Rui Almeida', external_id: null }, para: { id: fulano.id, nome: fulano.nome, external_id: null }, quantidade: 12, autor_nome: null, origem: 'bko', ...m });
const inicial: EstadoInicialCarteira = { vendedor: fulano, clientes, resumo: { total: 14, encontrados: 4, bloqueados: 1 }, historico: [movimento(1, {}), movimento(2, { movimento: 'transferir', de: { id: fulano.id, nome: fulano.nome, external_id: null }, para: { id: id(8), nome: 'Paula Nogueira', external_id: null }, quantidade: 3, ocorrido_em: '2026-05-18T15:00:00.000Z' })] };
const html = (p: Partial<{ podeMexer: boolean; podeEditar: boolean; inicial: EstadoInicialCarteira }> = {}) =>
  renderToStaticMarkup(<TelaCarteira podeMexer={p.podeMexer ?? true} podeEditar={p.podeEditar ?? true} fuso="America/Manaus" inicial={p.inicial ?? inicial} />);
const botoes = (h: string) => [...h.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]);

describe('T-0152 PR 10b: Parâmetros › Carteira', () => {
  it('Clientes (8 de 12 colunas) e Histórico (4) lado a lado na mesma grade dos painéis de Parâmetros', () => {
    const h = html();
    expect(h).toContain('class="paineis-parametros paineis-carteira"');
    expect(h).toContain('painel-carteira-clientes');
    expect(h).toContain('painel-carteira-historico');
    expect(h.indexOf('painel-carteira-clientes')).toBeLessThan(h.indexOf('painel-carteira-historico'));
    expect(h).toMatch(/<h2[^>]*>Clientes<\/h2>/);
    expect(h).toMatch(/<h2[^>]*>Histórico<\/h2>/);
  });

  it('a busca de vendedor fica no topo do bloco e mostra o vendedor escolhido com o X para trocar', () => {
    const h = html();
    expect(h.indexOf('seletor-vendedor')).toBeGreaterThan(h.indexOf('id="carteira-clientes"'));
    expect(h.indexOf('seletor-vendedor')).toBeLessThan(h.indexOf('<table'));
    expect(h).toContain('Fulano de Tal · Vendedor');
    expect(h).toMatch(/aria-label="Trocar vendedor"/);
  });

  it('tabela com caixa por linha e no cabeçalho, faixa "N selecionados · 4 de 14" e selo Bloqueado ao lado do nome', () => {
    const h = html({ inicial: { ...inicial, selecionados: [clientes[0]!.id, clientes[2]!.id] } });
    expect(h.match(/type="checkbox"/g)).toHaveLength(5); // 4 linhas + cabeçalho
    expect(h).toContain('aria-label="Selecionar todos os clientes da lista"');
    expect(h).toContain('aria-label="Selecionar Mercadinho Boa Esperança"');
    expect(h.match(/checked=""/g)).toHaveLength(2);
    expect(h).toMatch(/<strong>2 selecionados<\/strong><span class="apoio"> · 4 de 14<\/span>/);
    expect(h).toMatch(/Mini Box Compensa <span class="selo [^"]*"[^>]*>Bloqueado<\/span>/);
    expect(h).toContain('Manaus/AM');
    expect(h).toContain('Iranduba/AM');
    expect(h).toMatch(/<th[^>]*>Código<\/th>/);
  });

  it('cada linha tem Ações ▾ com o nome da linha (T-0173: Editar dentro do menu, sem botão solto)', () => {
    const h = html();
    expect(h).not.toContain('class="mx-botao-secundario" href=');
    expect(h.match(/aria-haspopup="menu"/g)).toHaveLength(4);
    expect(h).toContain('aria-label="Ações de Mercadinho Boa Esperança"');
  });

  it('uma barra de botões só no rodapé do bloco: Transferir selecionados · Acrescentar cliente à esquerda e Retirar selecionados (destrutivo) à direita', () => {
    const h = html();
    expect(h.match(/barra-carteira/g)).toHaveLength(1);
    const barra = h.slice(h.indexOf('class="rodape-bloco'));
    expect(botoes(barra)).toEqual(['Transferir selecionados', 'Acrescentar cliente', 'Retirar selecionados']);
    expect(barra).toMatch(/class="mx-botao-destrutivo botao-direita"/);
    expect(h.indexOf('</table>')).toBeLessThan(h.indexOf('barra-carteira'));
    // fora da barra só os botões das linhas (Ações ▾) e o X do vendedor; nenhum botão solto no cabeçalho do bloco
    const antes = h.slice(0, h.indexOf('class="rodape-bloco'));
    expect(botoes(antes).filter((b) => b !== 'Ações' && b !== 'Editar' && b !== '×')).toEqual([]);
  });

  it('sem nada marcado, os botões de seleção ficam desabilitados e o Acrescentar continua ativo; com marca, ativos', () => {
    const sem = html();
    expect(sem).toMatch(/<button[^>]*disabled=""[^>]*>Transferir selecionados<\/button>/);
    expect(sem).toMatch(/<button[^>]*disabled=""[^>]*>Retirar selecionados<\/button>/);
    expect(sem).not.toMatch(/<button[^>]*disabled=""[^>]*>Acrescentar cliente<\/button>/);
    expect(sem).toContain('<strong>Nenhum selecionado</strong>');
    const com = html({ inicial: { ...inicial, selecionados: [clientes[1]!.id] } });
    expect(com).not.toMatch(/<button[^>]*disabled=""[^>]*>Transferir selecionados<\/button>/);
    expect(com).not.toMatch(/<button[^>]*disabled=""[^>]*>Retirar selecionados<\/button>/);
  });

  it('perfil sem cadastros.carteira.transferir só vê: sem caixa, sem barra e com Ações ▾ (Editar única ação no menu, T-0173)', () => {
    const h = html({ podeMexer: false });
    expect(h).not.toContain('type="checkbox"');
    expect(h).not.toContain('Transferir selecionados');
    expect(h).not.toContain('Acrescentar cliente');
    expect(h).not.toContain('Retirar');
    expect(h.match(/aria-haspopup="menu"/g)).toHaveLength(4);
    expect(h).not.toContain('barra-carteira');
    expect(h).toContain('Mercadinho Boa Esperança');
    expect(h).toContain('4 de 14');
  });

  it('sem permissão de editar cliente, a linha mantém Ações ▾ quando pode mexer e oculta quando não há nenhuma ação', () => {
    const h = html({ podeEditar: false });
    expect(h).not.toContain('>Editar<');
    expect(h).toContain('aria-haspopup="menu"');
    expect(html({ podeMexer: false, podeEditar: false })).not.toContain('Ações');
  });

  it('Histórico com Quando, Movimento e Clientes, do ponto de vista do vendedor aberto, no fuso da empresa', () => {
    const h = html();
    const hist = h.slice(h.indexOf('id="carteira-historico"'));
    expect(hist).toMatch(/<th[^>]*>Quando<\/th>/);
    expect(hist).toMatch(/<th[^>]*>Movimento<\/th>/);
    expect(hist).toMatch(/<th[^>]*class="col-numero">Clientes<\/th>/);
    expect(hist).toContain('03/11/2026');
    expect(hist).toContain('Recebeu de Rui Almeida');
    expect(hist).toContain('Passou para Paula Nogueira');
    expect(hist).toMatch(/class="col-numero num">12</);
  });

  it('sem vendedor escolhido: a busca e o convite, sem tabela, sem barra e sem chamar a API', () => {
    const h = html({ inicial: {} });
    expect(h).toContain('Escolha um vendedor para ver e mexer na carteira dele.');
    expect(h).toContain('role="combobox"');
    expect(h).not.toContain('<table');
    expect(h).not.toContain('barra-carteira');
  });

  it('o erro da API (403 fora da equipe) aparece como veio, em alerta, sem filtro no cliente', () => {
    const h = html({ inicial: { vendedor: fulano, clientes: [], erro: 'Este vendedor não é da sua equipe.' } });
    expect(h).toMatch(/<p class="erro carteira-erro" role="alert">Este vendedor não é da sua equipe\.<\/p>/);
    expect(h).toContain('Este vendedor não tem clientes na carteira.');
  });

  it('carteira vazia e sem histórico mostram o texto do estado vazio', () => {
    const h = html({ inicial: { vendedor: fulano, clientes: [], resumo: { total: 0, encontrados: 0, bloqueados: 0 }, historico: [] } });
    expect(h).toContain('Este vendedor não tem clientes na carteira.');
    expect(h).toContain('Nenhum movimento ainda.');
  });
});

describe('T-0152 PR 10b: janelas da carteira', () => {
  it('Transferir usa a janela da T-0151 (components/carteira): título com a origem, campo Para e, na barra da janela, Transferir à esquerda e Cancelar', () => {
    const h = renderToStaticMarkup(<TelaCarteira podeMexer podeEditar fuso="America/Manaus" inicial={{ ...inicial, alvo: { tipo: 'transferir', ids: [clientes[0]!.id, clientes[1]!.id, clientes[3]!.id] } }} />);
    const j = h.slice(h.indexOf('Transferir 3 clientes de Fulano de Tal para'));
    expect(j).toContain('Transferir 3 clientes de Fulano de Tal para');
    expect(j).toContain('>Cancelar</button>');
    expect(j).toContain('Buscar vendedor');
    expect(j).toContain('Para');
  });

  it('Acrescentar: busca do cliente, lista marcável com "de outro vendedor"/"sem vendedor" e Acrescentar · Cancelar no rodapé da janela', () => {
    const h = renderToStaticMarkup(
      <JanelaAcrescentar destino={fulano} buscar={async () => ({ ok: true, dados: [] })} aoConfirmar={async () => null} aoFechar={() => undefined}
        resultadosIniciais={[{ id: id(300), nome: 'Padaria Pão Dourado', documento: '12345678000190', comVendedor: true }, { id: id(301), nome: 'Bar do Zé', documento: null, comVendedor: false }]} />,
    );
    expect(h).toContain('Acrescentar cliente à carteira de Fulano de Tal');
    expect(h).toContain('Padaria Pão Dourado');
    expect(h).toContain('12.345.678/0001-90');
    expect(h).toContain('de outro vendedor');
    expect(h).toContain('sem vendedor');
    expect(h.indexOf('>Acrescentar</button>')).toBeLessThan(h.indexOf('>Cancelar</button>'));
  });

  it('Retirar pede confirmação: o cliente fica sem vendedor; Retirar em vermelho à esquerda e Cancelar', () => {
    const h = renderToStaticMarkup(<JanelaRetirar origem={fulano} quantidade={3} aoConfirmar={async () => null} aoFechar={() => undefined} />);
    expect(h).toContain('Retirar 3 clientes da carteira');
    expect(h).toContain('ficam sem vendedor');
    expect(h).toMatch(/class="mx-botao-destrutivo"[^>]*>Retirar da carteira</);
    expect(h.indexOf('Retirar da carteira</button>')).toBeLessThan(h.indexOf('>Cancelar</button>'));
  });
});

describe('T-0152 PR 10b: seletor de vendedor', () => {
  it('T-0159: no celular a linha vira cartão (nome inteiro, código e cidade/UF abaixo, ações no fim); a tabela de 1366 segue com as mesmas colunas', () => {
    const h = html();
    expect(h).toContain('<td class="col-cliente">Mercadinho Boa Esperança');
    expect(h).toContain('class="num col-codigo"');
    expect(h).toContain('<td class="col-cidade">Manaus/AM</td>');
    expect(h).toContain('class="col-acoes"');
    expect(h.indexOf('col-codigo')).toBeLessThan(h.indexOf('col-cliente'));
    expect(h.indexOf('col-cliente')).toBeLessThan(h.indexOf('col-cidade'));
    expect(h.indexOf('col-cidade')).toBeLessThan(h.indexOf('<td class="col-acoes"'));
    expect([...h.matchAll(/<th scope="col"[^>]*>([^<]+)<\/th>/g)].map((m) => m[1]).slice(0, 4)).toEqual(['Código', 'Cliente', 'Cidade/UF', 'Ações']);
  });

  it('combobox acessível: rótulo ligado ao campo, lista com role=listbox e opções com o perfil', () => {
    const h = renderToStaticMarkup(
      <SeletorVendedor rotulo="Buscar vendedor" valor={null} aoEscolher={() => undefined} buscar={async () => ({ ok: true, dados: [] })} abertoInicial
        opcoesIniciais={[fulano, { id: id(2), nome: 'Rui Almeida', perfil: 'vendedor', acessa_sistema: false }]} />,
    );
    expect(h).toMatch(/<label[^>]*for="[^"]+-busca"[^>]*>Buscar vendedor<\/label>/);
    expect(h).toContain('role="combobox"');
    expect(h).toContain('aria-expanded="true"');
    expect(h).toContain('role="listbox"');
    expect(h.match(/role="option"/g)).toHaveLength(2);
    expect(h).toContain('Rui Almeida · Vendedor · Sem acesso ao sistema');
  });

  it('as setas percorrem as opções em círculo', () => {
    expect(proximaOpcao(-1, 3, 'ArrowDown')).toBe(0);
    expect(proximaOpcao(2, 3, 'ArrowDown')).toBe(0);
    expect(proximaOpcao(0, 3, 'ArrowUp')).toBe(2);
    expect(proximaOpcao(-1, 3, 'ArrowUp')).toBe(2);
    expect(proximaOpcao(0, 0, 'ArrowDown')).toBe(-1);
  });
});
