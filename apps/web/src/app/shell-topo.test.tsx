import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { EU_FALSO, EU_FALSO_MEI, RAZAO_MEI_FALSA } from '@/lib/falso';
import { nomeDoTopo } from '@/lib/nome-topo';

const ctx = vi.hoisted(() => ({ valor: null as unknown }));
vi.mock('@/lib/sessao', () => ({ contexto: async () => ctx.valor, temRefreshBko: async () => true }));
vi.mock('@/lib/config/sessao', () => ({ tokenConfig: async () => null, ROTA_ENCERRAR: '/plataforma/sessao/encerrar', ROTA_SEGUNDO_FATOR: '/plataforma/segundo-fator', ROTA_SENHA: '/plataforma/senha' }));
vi.mock('next/navigation', () => ({ redirect: vi.fn(), usePathname: () => '/', useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('./(shell)/nav-lateral', () => ({ NavLateral: () => null }));
vi.mock('./(shell)/botao-menu', () => ({ BotaoMenu: () => null }));
vi.mock('./(shell)/botao-sair', () => ({ BotaoSair: () => null }));
vi.mock('./(shell)/aviso-senha-trocada', () => ({ AvisoSenhaTrocada: () => null }));

// O layout é importado uma única vez (o mock de sessão lê ctx.valor a cada chamada), sem vi.resetModules.
let Casca: (p: { children: null }) => Promise<React.ReactElement>;
beforeAll(async () => {
  Casca = (await import('./(shell)/casca')).Casca as typeof Casca;
}, 30_000);

async function paginaTopo(eu: typeof EU_FALSO, filial: (typeof EU_FALSO)['filiais'][number]): Promise<string> {
  ctx.valor = { eu, filial };
  return renderToStaticMarkup(await Casca({ children: null }));
}
/** A caixa da empresa vive no topo do menu/gaveta abaixo do logo Macuxi (v0.3.46 / T-0159, S4); o avatar do cabeçalho não a repete. */
async function empresaDoLogo(eu: typeof EU_FALSO, filial: (typeof EU_FALSO)['filiais'][number]): Promise<string> {
  ctx.valor = { eu, filial };
  const raiz = (await Casca({ children: null })) as unknown as { props: { children: unknown[] } };
  const filhos = raiz.props.children.filter(Boolean) as { type: { name?: string }; props: { seletorEmpresa?: React.ReactElement } }[];
  const nav = filhos.find((f) => typeof f.type === 'function' && f.type.name === 'NavLateral');
  return /<span class="seletor-empresa-nome"[^>]*>.*?<\/span>/.exec(renderToStaticMarkup(nav!.props.seletorEmpresa!))?.[0] ?? '';
}

// 30/11/2026 14:47 em Manaus (UTC-4) = 18:47 UTC; só o Date é falso, para o await da Casca seguir normal.
beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-11-30T18:47:10Z')); });
afterAll(() => { vi.useRealTimers(); });

describe('topo do BKO (A0, T-0149): a empresa mora só na linha do logo', () => {
  it('empresa = filial mostra um nome só', async () => {
    const f = { ...EU_FALSO.filiais[0]!, nome: EU_FALSO.empresa.razao_social };
    const h = await empresaDoLogo(EU_FALSO, f);
    expect(h).toContain('>Empresa de Demonstração Ltda</span>');
    expect(h).not.toContain('·');
  });
  it('nomes diferentes mostram os dois', async () => {
    const h = await empresaDoLogo(EU_FALSO, EU_FALSO.filiais[0]!);
    expect(h).toContain('>Empresa de Demonstração Ltda · Matriz Manaus</span>');
  });
  it('MEI longo (> 60 caracteres, com acento): um nome, title completo e reticências no CSS', async () => {
    expect(RAZAO_MEI_FALSA.length).toBeGreaterThan(60);
    const h = await empresaDoLogo(EU_FALSO_MEI, EU_FALSO_MEI.filiais[0]!);
    expect(h).toBe(`<span class="seletor-empresa-nome" title="${RAZAO_MEI_FALSA}">${RAZAO_MEI_FALSA}</span>`);
    const { readFileSync } = await import('node:fs');
    const css = readFileSync(`${__dirname}/globals.css`, 'utf8');
    expect(css).toMatch(/\.seletor-empresa-nome \{[^}]*text-overflow: ellipsis/);
    expect(css).toMatch(/max-width: 800px\) \{ \.casca \{ grid-template-columns: minmax\(0, 1fr\)/);
  });
  it('o meio do topo não repete o nome da empresa: traz só a data e a hora; a trilha desceu para o conteúdo (T-0159, S4)', async () => {
    const h = await paginaTopo(EU_FALSO, EU_FALSO.filiais[0]!);
    expect(h).not.toContain('nome-topo');
    const meio = /<div class="topo-contexto">.*?<\/div>/.exec(h)?.[0] ?? '';
    expect(meio).not.toContain('Empresa de Demonstração');
    expect(meio).toContain('Segunda, 30 de novembro de 2026 - 14:47');
    expect(meio).toContain('Seg., 30 nov. 2026 - 14:47');
    expect(meio).not.toContain('trilha-tela');
    expect(/<main id="conteudo"[^>]*>(?:<nav class="trilha-tela" aria-label="Você está em">)/.test(h)).toBe(true);
    expect(h).toContain('<span aria-current="page">Início</span>');
  });
  it('o selo "Plataforma" só aparece nas telas do portal, na mesma casca e sem trocar a cor do cabeçalho (T-0159)', async () => {
    ctx.valor = { eu: EU_FALSO, filial: EU_FALSO.filiais[0]! };
    const bko = renderToStaticMarkup(await Casca({ children: null }));
    expect(bko).not.toContain('>Plataforma<');
    const portal = renderToStaticMarkup(await (Casca as unknown as (p: { children: null; plataforma: { filtro: object } }) => Promise<React.ReactElement>)({ children: null, plataforma: { filtro: {} } }));
    expect(portal).toContain('>Plataforma<');
    expect(portal).toContain('class="topo topo-bko mx-fundo-escuro"'); // a mesma barra do BKO
    expect(portal).toContain('casca-plataforma');
    expect(portal).toContain('Usuária de demonstração'); // o avatar é o do BKO (ADR 0012 §2-B)
    expect(portal.match(/<header.*?<\/header>/)?.[0]).not.toContain('logo-empresa'); // a barra leva só o símbolo compacto (T-0159); o logo com a empresa mora no topo do menu/gaveta
  });
  it('o perfil leva nome e função, sem empresa (ela está sob o logo) e sem e-mail', async () => {
    const h = await paginaTopo(EU_FALSO, EU_FALSO.filiais[0]!);
    expect(h).toMatch(/<span class="nome">Usuária de demonstração<\/span><span class="detalhe">Administrador<\/span>/);
    expect(h).not.toContain('class="empresa"');
    expect(h).not.toContain('@');
  });
  it('a hora segue o fuso do tenant', async () => {
    const h = await paginaTopo({ ...EU_FALSO, empresa: { ...EU_FALSO.empresa, fuso: 'Asia/Tokyo' } }, EU_FALSO.filiais[0]!);
    expect(h).toContain('Terça, 1 de dezembro de 2026 - 03:47');
  });
  it('comparação: aparada, espaços colapsados e sem caixa; acento diferente conta como outro nome', () => {
    expect(nomeDoTopo('  Açaí   Ltda ', 'açaí ltda')).toBe('Açaí Ltda');
    expect(nomeDoTopo('Acai Ltda', 'Açaí Ltda')).toBe('Acai Ltda · Açaí Ltda');
  });
});

describe('celular 390 (S4): logo com a empresa no topo da gaveta; na barra só o símbolo compacto', () => {
  it('o NavLateral recebe o logo e a caixa da empresa; a barra tem Menu, símbolo, selo e avatar', async () => {
    ctx.valor = { eu: EU_FALSO, filial: EU_FALSO.filiais[0]! };
    const raiz = (await Casca({ children: null })) as unknown as { props: { children: unknown[] } };
    const filhos = raiz.props.children.filter(Boolean) as { type: { name?: string }; props: { topo?: React.ReactElement; seletorEmpresa?: React.ReactElement } }[];
    const nav = filhos.find((f) => typeof f.type === 'function' && f.type.name === 'NavLateral');
    expect(nav!.props.topo).toBeUndefined();
    const gaveta = renderToStaticMarkup(nav!.props.seletorEmpresa!);
    expect(gaveta).toContain('class="seletor-empresa-lateral"');
    expect(gaveta).toContain('Empresa de Demonstração Ltda');
    expect(gaveta).not.toContain('seletor-empresa-seta');
    const { SeletorEmpresaLateral } = await import('./(shell)/seletor-empresa-lateral');
    const multi = renderToStaticMarkup(
      createElement(SeletorEmpresaLateral, {
        atual: { id: '1', nome: 'Águia Autopeças Ltda', codigo: 'AM1181' },
        empresas: [
          { id: '1', slug: 'am1181', nome: 'Águia Autopeças Ltda', codigo: 'AM1181', situacao: 'ativo' },
          { id: '2', slug: 'am1182', nome: 'Beta Distribuidora Ltda', codigo: 'AM1182', situacao: 'ativo' },
        ],
      }),
    );
    expect(multi).toContain('seletor-empresa-clicavel');
    expect(multi).toContain('seletor-empresa-seta');
    expect(multi).toContain('AM1181');
    const barra = /<header.*?<\/header>/.exec(renderToStaticMarkup(await Casca({ children: null })))?.[0] ?? '';
    expect(barra).toContain('logo-inicio-topo');
    expect(barra).toContain('logo-inicio-compacto');
    expect(barra).toContain('aria-label="Ir para o Início"');
    expect(barra).not.toContain('logo-empresa');
    expect(barra).not.toContain('logo-celular');
  });
  it('o CSS do celular não esconde o logo da gaveta nem mantém o logo da barra', async () => {
    const { readFileSync } = await import('node:fs');
    const css = readFileSync(`${__dirname}/globals.css`, 'utf8');
    expect(css).not.toContain('logo-celular');
    expect(css).not.toMatch(/\.lateral a\.logo-inicio \{ display: none/);
  });
});

describe('menu recolhido no celular (MC-0209) e "Sair" em link (MC-0210)', () => {
  it('o botão Menu nasce fechado, ligado ao menu principal', async () => {
    const { BotaoMenu } = await vi.importActual<typeof import('./(shell)/botao-menu')>('./(shell)/botao-menu');
    const h = renderToStaticMarkup(createElement(BotaoMenu));
    expect(h).toContain('aria-expanded="false"');
    expect(h).toContain('aria-controls="menu-principal"');
  });
  it('T-0159 BM1: só o ícone ☰ (sem a palavra "Menu" visível), aria-label "Abrir menu" e alvo de 44 px com foco visível no CSS', async () => {
    const { BotaoMenu } = await vi.importActual<typeof import('./(shell)/botao-menu')>('./(shell)/botao-menu');
    const h = renderToStaticMarkup(createElement(BotaoMenu));
    expect(h).toContain('aria-label="Abrir menu"');
    expect(h.replace(/<[^>]+>/g, '')).toBe('☰');
    const { readFileSync } = await import('node:fs');
    const css = readFileSync(`${__dirname}/globals.css`, 'utf8');
    expect(css).toMatch(/\.botao-menu \{[^}]*min-width: 44px; min-height: 44px/);
    expect(css).toMatch(/\.botao-menu:focus-visible \{ outline:/);
  });
  it('o CSS recolhe o menu em 800 px e só abre com data-menu-aberto; Sair usa bordaCinza', async () => {
    const { readFileSync } = await import('node:fs');
    const css = readFileSync(`${__dirname}/globals.css`, 'utf8');
    expect(css).toMatch(/\.casca > \.lateral \{ display: none; \}/);
    expect(css).toMatch(/\.casca\[data-menu-aberto\] > \.lateral \{ display: block; \}/);
    expect(css).toMatch(/\.topo button\.link \{ color: var\(--mx-cor-borda-cinza\); \}/);
  });
});
