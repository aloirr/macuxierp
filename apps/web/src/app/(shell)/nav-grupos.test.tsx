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
  it('administrador com tudo licenciado: grupos em ordem alfabética (TST-0013); nenhum item solto', () => {
    const g = gruposDe(TODOS);
    expect(g.map((x) => x.nome)).toEqual(['Acesso', 'Cadastros', 'Empresa', 'Faturamento', 'Parâmetros', 'Vendas']);
    expect(g.find((x) => x.nome === 'Empresa')?.itens).toEqual([
      { rotulo: 'Dados cadastrais', href: '/empresa/dados-cadastrais' },
      { rotulo: 'Integração', href: '/empresa/integracao' },
      { rotulo: 'Licenças', href: '/empresa/licencas' },
    ]);
    expect(g.find((x) => x.nome === 'Parâmetros')?.itens.map((i) => i.rotulo)).toEqual(['Cadastros', 'Carteira', 'Códigos fiscais', 'Faturamento e NF-e', 'Fiscal', 'Geral', 'Integração', 'Vendas e pedido']);
    expect(g.find((x) => x.nome === 'Parâmetros')?.itens.find((i) => i.rotulo === 'Códigos fiscais')?.href).toBe('/parametros/codigos-fiscais');
    expect(g.find((x) => x.nome === 'Cadastros')?.itens.map((i) => i.rotulo)).not.toContain('Tabelas oficiais');
    expect(g.find((x) => x.nome === 'Acesso')?.itens).toEqual([
      { rotulo: 'Auditoria', href: '/acesso/auditoria' },
      { rotulo: 'Perfis de acesso', href: '/acesso/perfis' },
      { rotulo: 'Usuários', href: '/acesso/usuarios' },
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
    expect(abertos(html(TODOS, '/acesso/perfis'))).toEqual(['Acesso']);
    expect(abertos(html(TODOS, '/'))).toEqual([]);
    expect(html(TODOS, '/empresa/licencas')).toMatch(/<a aria-current="page" href="\/empresa\/licencas">Licenças<\/a>/);
  });
  it('bloco Conta do celular: só "Trocar filial" (a empresa fica no menu do avatar) e só com mais de uma filial', () => {
    rota = '/';
    const com = renderToStaticMarkup(<NavLateral grupos={gruposDe(TODOS)} trocarFilial />);
    expect(com).toContain('<section class="conta-menu" aria-label="Sua conta"><ul><li><a href="/filial">Trocar filial</a></li></ul></section>');
    expect(com).not.toContain('<p>');
    expect(com.indexOf('>Início<')).toBeLessThan(com.indexOf('Trocar filial')); // depois de Início (S4)
    expect(html(TODOS, '/')).not.toContain('conta-menu');
  });
  const comPlataforma = (filtro: Parameters<typeof agruparMenu>[3] = true) => agruparMenu(montarMenu(TODOS, MANIFESTOS, 'administrador'), 'administrador', undefined, filtro);
  it('Plataforma no BKO (acesso_config): uma vez só, em ordem alfabética entre Parâmetros e Vendas, só com botões POST (nenhum link /plataforma) e só a chave da lista fechada', () => {
    rota = '/';
    const grupos = comPlataforma();
    expect(grupos.map((g) => g.nome)).toEqual(['Acesso', 'Cadastros', 'Empresa', 'Faturamento', 'Parâmetros', 'Plataforma', 'Vendas']);
    const h = renderToStaticMarkup(<NavLateral grupos={grupos} modo="bko" />);
    expect(h.match(/<span>Plataforma<\/span>/g)).toHaveLength(1);
    expect(h).not.toContain('href="/plataforma');
    expect(h.match(/<button class="item-menu"/g)).toHaveLength(6);
    expect([...h.matchAll(/name="destino" value="([a-z]+)"/g)].map((x) => x[1])).toEqual(['auditoria', 'empresas', 'integracao', 'notificacoes', 'programas', 'usuarios']);
    expect(h).not.toContain('Equipe Macuxi');
    expect(h).not.toMatch(/Macuxi FDV|Macuxi ERP/);
  });
  it('sem acesso_config não há grupo Plataforma', () => {
    rota = '/';
    const h = renderToStaticMarkup(<NavLateral grupos={comPlataforma(false)} />);
    expect(h).not.toContain('Plataforma');
    expect(h).not.toContain('Equipe Macuxi');
  });
  it('Plataforma no portal: links na mesma casca (sem botão POST), Início leva a /plataforma/inicio com aria-current, e exatamente um aria-current por rota', () => {
    rota = '/plataforma/acesso/auditoria';
    const h = renderToStaticMarkup(<NavLateral grupos={comPlataforma()} modo="portal" />);
    expect(h).not.toContain('name="destino"');
    expect(h).toContain('<a href="/plataforma/inicio">Início</a>');
    expect(h).not.toContain('href="/"');
    expect(h).toMatch(/<a aria-current="page" href="\/plataforma\/acesso\/auditoria">Auditoria<\/a>/);
    expect(h.match(/aria-current="page"/g)).toHaveLength(1);
    expect(abertos(h)).toEqual(['Plataforma']);
    rota = '/plataforma/inicio';
    const hInicio = renderToStaticMarkup(<NavLateral grupos={comPlataforma()} modo="portal" />);
    expect(hInicio).toMatch(/<a aria-current="page" href="\/plataforma\/inicio">Início<\/a>/);
    expect(hInicio.match(/aria-current="page"/g)).toHaveLength(1);
    expect(abertos(hInicio)).toEqual([]);
    for (const href of ['/plataforma', '/plataforma/inicio', '/plataforma/empresas/abc', '/plataforma/acesso', '/plataforma/integracoes', '/plataforma/notificacoes']) {
      rota = href;
      expect(renderToStaticMarkup(<NavLateral grupos={comPlataforma()} modo="portal" />).match(/aria-current="page"/g), href).toHaveLength(1);
    }
    rota = '/plataforma/perfil'; // tela sem item: nenhum ativo
    expect(renderToStaticMarkup(<NavLateral grupos={comPlataforma()} modo="portal" />)).not.toContain('aria-current');
  });
  it('exatamente um aria-current por rota do menu do BKO (Início incluso)', () => {
    for (const r of ['/', '/cadastros/produtos', '/acesso/usuarios', '/acesso/usuarios/novo', '/empresa/licencas', '/parametros/geral']) {
      expect(html(TODOS, r).match(/aria-current="page"/g), r).toHaveLength(1);
    }
  });
  it('o logo do topo (Início) é link para "/" no BKO e aceita "/plataforma/inicio" no portal com aria-label', async () => {
    const { LogoInicio } = await import('./logo-inicio');
    const h = renderToStaticMarkup(<LogoInicio empresa="Distribuidora Exemplo Ltda" />);
    expect(h).toMatch(/<a [^>]*href="\/"/);
    expect(h).toContain('aria-label="Ir para o Início"');
    expect(h).toMatch(/<img[^>]*alt="Macuxi ERP"/);
    expect(h.indexOf('<img')).toBeLessThan(h.indexOf('Distribuidora Exemplo Ltda'));
    const hPortal = renderToStaticMarkup(<LogoInicio href="/plataforma/inicio" />);
    expect(hPortal).toMatch(/<a [^>]*href="\/plataforma\/inicio"/);
    const hPortalCompacto = renderToStaticMarkup(<LogoInicio compacto href="/plataforma/inicio" />);
    expect(hPortalCompacto).toMatch(/<a [^>]*href="\/plataforma\/inicio"/);
    rota = '/';
    const nav = renderToStaticMarkup(<NavLateral grupos={[]} topo={<LogoInicio empresa="Distribuidora Exemplo Ltda" />} />);
    expect(nav.indexOf('logo-inicio')).toBeLessThan(nav.indexOf('Início</a>'));
  });
  it('T-0159: logo compacto na barra do celular (só o símbolo, link "/", mesmo nome acessível), numa linha só e escondido com a gaveta aberta (CSS)', async () => {
    const { readFileSync } = await import('node:fs');
    const { LogoInicio } = await import('./logo-inicio');
    const h = renderToStaticMarkup(<LogoInicio compacto />);
    expect(h).toMatch(/<a [^>]*href="\/"/);
    expect(h).toContain('aria-label="Ir para o Início"');
    expect(h).toContain('logo-inicio-compacto');
    expect(h).toMatch(/<img[^>]*alt=""/); // o nome acessível é só o do link
    expect(h).not.toContain('logo-empresa');
    const casca = readFileSync(`${__dirname}/casca.tsx`, 'utf8');
    expect(casca.match(/<BotaoMenu \/>\s*<LogoInicio compacto href=/g)).toHaveLength(2); // ☰, logo, selo, sino, avatar
    const css = readFileSync(`${__dirname}/../globals.css`, 'utf8');
    expect(css).toMatch(/\.botao-menu, \.conta-menu, \.logo-inicio-compacto \{ display: none; \}/); // desktop sem mudança
    expect(css).toMatch(/max-width: 800px\) \{[^@]*\.casca > \.topo a\.logo-inicio-compacto \{ display: inline-flex;[^}]*flex: none;/);
    expect(css).toMatch(/\.casca\[data-menu-aberto\] > \.topo a\.logo-inicio-compacto \{ display: none; \}/); // não duplica o link com a gaveta aberta
    expect(css).toMatch(/max-width: 800px\) \{[^@]*\.casca > \.topo\.topo-bko \{ flex-wrap: nowrap/);
  });
  it('hover diferente da pílula do ativo e foco visível no logo (CSS)', async () => {
    const { readFileSync } = await import('node:fs');
    const css = readFileSync(`${__dirname}/../globals.css`, 'utf8');
    expect(css).toMatch(/\.lateral a:hover, \.lateral button\.item-menu:hover:not\(:disabled\), \.lateral \.grupo-menu > h2 > button:hover \{ background: var\(--mx-cor-menu-hover\); text-decoration: var\(--mx-menu-hover-decoracao\);/);
    expect(css).toMatch(/\.logo-inicio:focus-visible \{ outline:/);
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
  it('o perfil só vê o que pode: Parâmetros só do administrador (menos Códigos fiscais); Acesso e Empresa pelas permissões da página', () => {
    const faturista = gruposDe(TODOS, 'faturista');
    // TST-0014: Códigos fiscais é o único item de Parâmetros fora do administrador (quem vê o cadastros: `cadastros.ver`).
    expect(faturista.find((x) => x.nome === 'Parâmetros')?.itens.map((i) => i.rotulo)).toEqual(['Códigos fiscais']);
    expect(faturista.map((x) => x.nome)).not.toContain('Acesso');
    // Licenças vale para todo perfil.
    expect(faturista.find((x) => x.nome === 'Empresa')?.itens.map((i) => i.rotulo)).toContain('Licenças');
    expect(gruposDe(TODOS, 'vendedor').find((x) => x.nome === 'Parâmetros')?.itens.map((i) => i.rotulo)).toEqual(['Códigos fiscais']);
  });
});
