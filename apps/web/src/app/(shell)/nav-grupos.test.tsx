import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { EuResposta, Perfil } from '@macuxierp/platform-sdk';
import { agruparMenu } from '@/lib/grupos-menu';
import { MANIFESTOS } from '@/lib/manifestos';
import { montarMenu } from '@/lib/menu';

let rota = '/';
vi.mock('next/navigation', () => ({ usePathname: () => rota, redirect: vi.fn() }));
vi.mock('./entrar-config', () => ({ entrarConfigAction: vi.fn() }));

let NavLateral: typeof import('./nav-lateral').NavLateral;
beforeAll(async () => { NavLateral = (await import('./nav-lateral')).NavLateral; }, 30_000);

const TODOS: EuResposta['modulos'] = MANIFESTOS.map((m) => ({ id: m.id, menus: [...(m.web?.menus ?? [])] }));
const gruposDe = (m: EuResposta['modulos'], perfil: Perfil = 'administrador') => agruparMenu(montarMenu(m, MANIFESTOS, perfil), perfil);
const html = (m: EuResposta['modulos'], r: string, perfil: Perfil = 'administrador') => { rota = r; return renderToStaticMarkup(<NavLateral grupos={gruposDe(m, perfil)} />); };
const abertos = (h: string) => [...h.matchAll(/aria-expanded="true"[^>]*><span>([^<]+)</g)].map((x) => x[1]);

describe('T-0152: menu lateral único (SIM-MENU)', () => {
  it('administrador com tudo licenciado: negócio, Empresa, Parâmetros e Acesso, nessa ordem; nenhum item solto', () => {
    const g = gruposDe(TODOS);
    expect(g.map((x) => x.nome)).toEqual(['Cadastros', 'Vendas', 'Faturamento', 'Empresa', 'Parâmetros', 'Acesso']);
    expect(g.find((x) => x.nome === 'Empresa')?.itens).toEqual([
      { rotulo: 'Dados cadastrais', href: '/empresa/dados-cadastrais' },
      { rotulo: 'Licenças', href: '/empresa/licencas' },
      { rotulo: 'Integração', href: '/empresa/integracao' },
    ]);
    expect(g.find((x) => x.nome === 'Parâmetros')?.itens.map((i) => i.rotulo)).toEqual(['Geral', 'Vendas e pedido', 'Faturamento e NF-e', 'Fiscal', 'Integração', 'Cadastros', 'Carteira']);
    expect(g.find((x) => x.nome === 'Acesso')?.itens).toEqual([
      { rotulo: 'Usuários', href: '/acesso/usuarios' },
      { rotulo: 'Auditoria', href: '/acesso/auditoria' },
    ]);
    expect(g.find((x) => x.nome === 'Faturamento')?.itens.map((i) => i.rotulo)).toContain('Regras fiscais');
    const h = html(TODOS, '/');
    expect(h.match(/<section class="grupo-menu"/g)).toHaveLength(6); // sem Conta e sem Plataforma
    expect(h.match(/<ul>/g)).toHaveLength(1); // só o "Início" fica fora de grupo
    expect(h).not.toContain('Configuração');
    expect(h).not.toContain('>Integrações<');
    expect(h).not.toContain('Equipe Macuxi');
  });
  it('abre só o grupo da rota atual, inclusive nas telas novas', () => {
    expect(abertos(html(TODOS, '/pedido/pedidos'))).toEqual(['Vendas']);
    expect(abertos(html(TODOS, '/fiscal/regras-fiscais'))).toEqual(['Faturamento']);
    expect(abertos(html(TODOS, '/empresa/licencas'))).toEqual(['Empresa']);
    expect(abertos(html(TODOS, '/empresa/integracao'))).toEqual(['Empresa']);
    expect(abertos(html(TODOS, '/parametros/carteira'))).toEqual(['Parâmetros']);
    expect(abertos(html(TODOS, '/acesso/usuarios/novo'))).toEqual(['Acesso']);
    expect(abertos(html(TODOS, '/acesso/usuarios/perfis'))).toEqual(['Acesso']);
    expect(abertos(html(TODOS, '/'))).toEqual([]);
    expect(html(TODOS, '/empresa/licencas')).toMatch(/<a aria-current="page" href="\/empresa\/licencas">Licenças<\/a>/);
  });
  it('bloco Conta do celular: só "Trocar filial" (a empresa fica no menu do avatar) e só com mais de uma filial', () => {
    rota = '/';
    const com = renderToStaticMarkup(<NavLateral grupos={gruposDe(TODOS)} trocarFilial />);
    expect(com).toContain('<section class="conta-menu" aria-label="Sua conta"><ul><li><a href="/filial">Trocar filial</a></li></ul></section>');
    expect(com).not.toContain('<p>');
    expect(html(TODOS, '/')).not.toContain('conta-menu');
  });
  it('Plataforma (acesso_config): o grupo sai do agruparMenu, mas o NavLateral o desenha uma vez só, com botões (POST) em vez de links', () => {
    rota = '/';
    const grupos = agruparMenu(montarMenu(TODOS, MANIFESTOS, 'administrador'), 'administrador', undefined, true);
    expect(grupos.at(-1)?.nome).toBe('Plataforma');
    const h = renderToStaticMarkup(<NavLateral grupos={grupos} acessoConfig />);
    expect(h.match(/<span>Plataforma<\/span>/g)).toHaveLength(1);
    expect(h).not.toContain('href="/plataforma');
    expect(h.match(/<button class="item-menu"/g)).toHaveLength(4);
  });
  it('item sem licença some, e grupo sem item também (RN-CORE-02)', () => {
    const sem = TODOS.filter((m) => m.id !== 'fiscal' && m.id !== 'pedido' && m.id !== 'integracao-fdv');
    const h = html(sem, '/');
    expect(h).not.toContain('Regras fiscais');
    expect(h).not.toContain('>Vendas<');
    expect(h).not.toContain('Vendas e pedido');
    expect(h).not.toContain('>Integração<');
    expect(h).toContain('Notas fiscais');
    expect(h).toContain('Faturamento e NF-e');
  });
  it('o perfil só vê o que pode: Parâmetros só do administrador; Acesso e Empresa pelas permissões da página', () => {
    const faturista = gruposDe(TODOS, 'faturista');
    expect(faturista.map((x) => x.nome)).not.toContain('Parâmetros');
    expect(faturista.map((x) => x.nome)).not.toContain('Acesso');
    // Licenças vale para todo perfil.
    expect(faturista.find((x) => x.nome === 'Empresa')?.itens.map((i) => i.rotulo)).toContain('Licenças');
    expect(gruposDe(TODOS, 'vendedor').map((x) => x.nome)).not.toContain('Parâmetros');
  });
});
