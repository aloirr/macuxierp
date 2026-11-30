import { describe, expect, it } from 'vitest';
import { EU_FALSO_TODOS } from './falso';
import { agruparMenu } from './grupos-menu';
import { MANIFESTOS } from './manifestos';
import { montarMenu } from './menu';
import { PAGINAS_REGISTRADAS, ROTAS_SEM_TELA, paginaVisivel } from './paginas';
import { montarTrilha, TELAS_AVULSAS, type GrupoTrilha, type TelaForaDoMenu } from './trilha';
import { telasForaDoMenu } from './trilha-dados';

// Menu pequeno e à mão, para os casos de borda.
const GRUPOS: GrupoTrilha[] = [
  { nome: 'Empresa', itens: [{ rotulo: 'Empresa', href: '/core/empresa' }, { rotulo: 'Usuários e perfis', href: '/core/usuarios' }] },
  { nome: 'Faturamento', itens: [{ rotulo: 'Notas fiscais', href: '/faturamento/notas' }] },
  { nome: 'Vendas', itens: [{ rotulo: 'Pedidos', href: '/pedido/pedidos' }] },
];
const FORA: TelaForaDoMenu[] = [
  { rota: '/faturamento/notas/:id', titulo: 'Nota fiscal', origem: '/faturamento/notas' },
  { rota: '/pedido/pedidos/novo', titulo: 'Novo pedido', origem: '/pedido/pedidos' },
  { rota: '/pedido/pedidos/:id', titulo: 'Pedido', origem: '/pedido/pedidos' },
  { rota: '/core/usuarios/novo', titulo: 'Novo usuário', origem: '/core/usuarios' },
];

describe('T-0149: trilha da tela atual', () => {
  it('grupo › item: o grupo é link para o 1º item e o último é a tela atual, sem link', () => {
    expect(montarTrilha('/core/usuarios', GRUPOS, FORA)).toEqual([{ rotulo: 'Empresa', href: '/core/empresa' }, { rotulo: 'Usuários e perfis' }]);
  });
  it('nível que levaria à própria tela fica sem link: o grupo no 1º item dele', () => {
    expect(montarTrilha('/faturamento/notas', GRUPOS, FORA)).toEqual([{ rotulo: 'Faturamento' }, { rotulo: 'Notas fiscais' }]);
    expect(montarTrilha('/pedido/pedidos', GRUPOS, FORA)).toEqual([{ rotulo: 'Vendas' }, { rotulo: 'Pedidos' }]);
  });
  it('grupo com o nome do item sai: /core/empresa não vira "Empresa › Empresa"', () => {
    expect(montarTrilha('/core/empresa', GRUPOS, FORA)).toEqual([{ rotulo: 'Empresa' }]);
  });
  it('só o último nível fica sem link, e nenhum nível leva à própria tela', () => {
    for (const caminho of ['/core/usuarios', '/faturamento/notas/abc', '/pedido/pedidos/novo', '/core/usuarios/novo']) {
      const t = montarTrilha(caminho, GRUPOS, FORA);
      expect(t.length).toBeGreaterThanOrEqual(2);
      expect(t.slice(0, -1).every((m) => m.href)).toBe(true);
      expect(t.at(-1)?.href).toBeUndefined();
      expect(t.some((m) => m.href === caminho)).toBe(false);
    }
  });
  it('detalhe: grupo › item da lista (link) › título da página (atual)', () => {
    expect(montarTrilha('/faturamento/notas/7f0e', GRUPOS, FORA)).toEqual([
      { rotulo: 'Faturamento', href: '/faturamento/notas' },
      { rotulo: 'Notas fiscais', href: '/faturamento/notas' },
      { rotulo: 'Nota fiscal' },
    ]);
    expect(montarTrilha('/core/usuarios/novo', GRUPOS, FORA)).toEqual([
      { rotulo: 'Empresa', href: '/core/empresa' },
      { rotulo: 'Usuários e perfis', href: '/core/usuarios' },
      { rotulo: 'Novo usuário' },
    ]);
  });
  it('novo × detalhe: a rota exata vence a com parâmetro', () => {
    expect(montarTrilha('/pedido/pedidos/novo', GRUPOS, FORA).at(-1)).toEqual({ rotulo: 'Novo pedido' });
    expect(montarTrilha('/pedido/pedidos/abc-123', GRUPOS, FORA).at(-1)).toEqual({ rotulo: 'Pedido' });
  });
  it('título igual ao rótulo do item não repete o nível', () => {
    const t = montarTrilha('/faturamento/notas/x', GRUPOS, [{ rota: '/faturamento/notas/:id', titulo: 'Notas fiscais', origem: '/faturamento/notas' }]);
    expect(t).toEqual([{ rotulo: 'Faturamento', href: '/faturamento/notas' }, { rotulo: 'Notas fiscais' }]);
  });
  it('detalhe sem o item no menu do perfil cai no que o prefixo acha; sem nada, trilha vazia', () => {
    const semFaturamento = GRUPOS.filter((g) => g.nome !== 'Faturamento');
    expect(montarTrilha('/faturamento/notas/7f0e', semFaturamento, FORA)).toEqual([]);
    expect(montarTrilha('/rota/que/nao/existe', GRUPOS, FORA)).toEqual([]);
    expect(montarTrilha('/pedido/pedidos/abc', semFaturamento, FORA).at(-1)).toEqual({ rotulo: 'Pedido' });
  });
  it('telas avulsas: só o nome da tela', () => {
    expect(montarTrilha('/perfil', GRUPOS, FORA)).toEqual([{ rotulo: 'Meu perfil' }]);
    expect(montarTrilha('/senha', GRUPOS, FORA)).toEqual([{ rotulo: 'Alterar senha' }]);
    expect(TELAS_AVULSAS.map((t) => t.rota)).toEqual(['/perfil', '/senha']);
  });
  it('início e Conta › Licenças', () => {
    expect(montarTrilha('/', GRUPOS, FORA)).toEqual([{ rotulo: 'Início' }]);
    expect(montarTrilha('/licencas', GRUPOS, FORA)).toEqual([{ rotulo: 'Conta' }, { rotulo: 'Licenças' }]);
  });
  it('ignora a query, o hash e a barra final', () => {
    expect(montarTrilha('/core/usuarios/?busca=ana#x', GRUPOS, FORA)).toEqual(montarTrilha('/core/usuarios', GRUPOS, FORA));
  });
  it('perfil que não vê o grupo não ganha trilha dele', () => {
    const soVendas = GRUPOS.filter((g) => g.nome === 'Vendas');
    expect(montarTrilha('/core/usuarios', soVendas, FORA)).toEqual([]);
    expect(montarTrilha('/pedido/pedidos', soVendas, FORA)).toEqual([{ rotulo: 'Vendas' }, { rotulo: 'Pedidos' }]);
  });
});

describe('T-0149: trilha com o descritor real (sem lista por tela)', () => {
  const menu = montarMenu(EU_FALSO_TODOS.modulos, MANIFESTOS, 'administrador');
  const grupos = agruparMenu(menu);
  const fora = telasForaDoMenu(menu, 'administrador');

  it('Usuários e perfis fica em Empresa e Clientes em Cadastros', () => {
    const usuarios = montarTrilha('/core/usuarios', grupos, fora);
    expect(usuarios.map((m) => m.rotulo)).toEqual(['Empresa', 'Usuários e perfis']);
    expect(usuarios[0]?.href).toBe(grupos.find((g) => g.nome === 'Empresa')?.itens[0]?.href);
    const clientes = montarTrilha('/cadastros/clientes', grupos, fora);
    expect(clientes.map((m) => m.rotulo)).toEqual(['Cadastros', 'Clientes']);
  });
  it('Novo usuário e o detalhe da nota saem de ocultaNoMenu', () => {
    expect(montarTrilha('/core/usuarios/novo', grupos, fora).map((m) => m.rotulo)).toEqual(['Empresa', 'Usuários e perfis', 'Novo usuário']);
    expect(montarTrilha('/faturamento/notas/00000000-0000-4000-8000-000000000001', grupos, fora).map((m) => m.rotulo)).toEqual(['Faturamento', 'Notas fiscais', 'Nota fiscal']);
  });
  it('toda tela que o administrador abre tem trilha, sem nível repetido nem link para a própria tela, e o último nível é o título da página ou o rótulo do item', () => {
    const itens = new Set(grupos.flatMap((g) => g.itens.map((i) => i.rotulo)));
    for (const p of PAGINAS_REGISTRADAS) {
      if (ROTAS_SEM_TELA.has(p.rota) || !paginaVisivel(p, 'administrador')) continue;
      const caminho = p.rota.replace(/:[a-z_]+/g, 'abc-123');
      const t = montarTrilha(caminho, grupos, fora);
      expect(t.length, `${p.rota} sem trilha`).toBeGreaterThanOrEqual(1);
      const ultimo = t.at(-1)!;
      expect(ultimo.href, p.rota).toBeUndefined();
      expect(t.some((m) => m.href === caminho), p.rota).toBe(false);
      expect(new Set(t.map((m) => m.rotulo)).size, p.rota).toBe(t.length);
      expect(t.some((m) => itens.has(m.rotulo)), p.rota).toBe(true);
      expect([p.titulo, p.menu], p.rota).toContain(ultimo.rotulo);
    }
  });
  it('o servidor não manda para o cliente tela que o perfil não vê nem rota sem tela', () => {
    const leitura = telasForaDoMenu(montarMenu(EU_FALSO_TODOS.modulos, MANIFESTOS, 'leitura'), 'leitura');
    const rotasAdmin = new Set(fora.map((t) => t.rota));
    expect(leitura.every((t) => rotasAdmin.has(t.rota))).toBe(true);
    expect(leitura.length).toBeLessThan(fora.length);
    for (const rota of ROTAS_SEM_TELA) expect(rotasAdmin.has(rota)).toBe(false);
  });
});
