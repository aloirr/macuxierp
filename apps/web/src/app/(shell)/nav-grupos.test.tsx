import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { EuResposta } from '@macuxierp/platform-sdk';
import { agruparMenu } from '@/lib/grupos-menu';
import { MANIFESTOS } from '@/lib/manifestos';
import { montarMenu } from '@/lib/menu';

let rota = '/';
vi.mock('next/navigation', () => ({ usePathname: () => rota, redirect: vi.fn() }));
vi.mock('./entrar-config', () => ({ entrarConfigAction: vi.fn() }));

let NavLateral: typeof import('./nav-lateral').NavLateral;
beforeAll(async () => { NavLateral = (await import('./nav-lateral')).NavLateral; }, 30_000);

const TODOS: EuResposta['modulos'] = [
  { id: 'cadastros', menus: ['Clientes', 'Produtos'] },
  { id: 'pedido', menus: ['Pedidos'] },
  { id: 'faturamento', menus: ['Notas fiscais'] },
  { id: 'fiscal', menus: ['Regras fiscais'] },
  { id: 'integracao-fdv', menus: ['Integração FDV'] },
];
const menuDe = (m: EuResposta['modulos']) => montarMenu(m, MANIFESTOS, 'administrador');
const html = (m: EuResposta['modulos'], r: string) => { rota = r; return renderToStaticMarkup(<NavLateral menu={menuDe(m)} />); };
const abertos = (h: string) => [...h.matchAll(/aria-expanded="true"[^>]*><span>([^<]+)</g)].map((x) => x[1]);

describe('T-0142: menu lateral todo em grupos', () => {
  it('agrupa: Vendas, Faturamento (com o fiscal) e Integrações; nenhum item solto', () => {
    const g = agruparMenu(menuDe(TODOS));
    expect(g.map((x) => [x.nome, x.itens.map((i) => i.rotulo)])).toEqual([
      ['Cadastros', ['Clientes', 'Produtos']],
      ['Vendas', ['Pedidos']],
      ['Faturamento', ['Notas fiscais', 'Regras fiscais']],
      ['Integrações', [expect.any(String)]], // o rótulo vem do manifesto do módulo (M3); o teste não depende dele
    ]);
    const h = html(TODOS, '/');
    expect(h.match(/<section class="grupo-menu"/g)).toHaveLength(5); // 4 grupos + Conta
    expect(h.match(/<ul>/g)).toHaveLength(1); // só o "Início" fica fora de grupo
  });
  it('abre só o grupo da rota atual', () => {
    expect(abertos(html(TODOS, '/pedido/pedidos'))).toEqual(['Vendas']);
    expect(abertos(html(TODOS, '/fiscal/regras-fiscais'))).toEqual(['Faturamento']);
    expect(abertos(html(TODOS, '/'))).toEqual([]);
  });
  it('bloco Conta do celular: só "Trocar filial" (a empresa fica no menu do avatar) e só com mais de uma filial', () => {
    rota = '/';
    const com = renderToStaticMarkup(<NavLateral menu={menuDe(TODOS)} trocarFilial />);
    expect(com).toContain('<section class="conta-menu" aria-label="Sua conta"><ul><li><a href="/filial">Trocar filial</a></li></ul></section>');
    expect(com).not.toContain('<p>');
    expect(html(TODOS, '/')).not.toContain('conta-menu');
  });
  it('item sem licença some, e grupo sem item também', () => {
    const sem = TODOS.filter((m) => m.id !== 'fiscal' && m.id !== 'pedido');
    const h = html(sem, '/');
    expect(h).not.toContain('Regras fiscais');
    expect(h).not.toContain('>Vendas<');
    expect(h).toContain('Notas fiscais');
  });
});
