import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement, ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

// Sem DOM no pacote: o estado é simulado para chamar o componente e acionar os handlers do elemento retornado.
const estado = vi.hoisted(() => ({ valores: [] as unknown[], i: 0 }));
vi.mock('react', async (importar) => {
  const real = await importar<typeof import('react')>();
  return {
    ...real,
    useId: () => 'u1',
    useRef: (inicial: unknown) => ({ current: inicial }),
    useState:(inicial: unknown) => {
      const k = estado.i++;
      if (!(k in estado.valores)) estado.valores[k] = inicial;
      return [estado.valores[k], (v: unknown) => { estado.valores[k] = v; }];
    },
  };
});

import { Abas, abaAlvoDaTecla, abaAtivaValida, type AbasProps } from './Abas.js';
import { gerarCssBotoes } from './estilos.js';
import * as pacote from './index.js';

const abas = [
  { id: 'geral', rotulo: 'Geral', conteudo: <input name="nome" /> },
  { id: 'fiscal', rotulo: 'Fiscal', conteudo: <input name="ncm" /> },
  { id: 'precos', rotulo: 'Preços', conteudo: <input name="preco" /> },
];
const html = (p: Partial<AbasProps> = {}) => renderToStaticMarkup(<Abas rotulo="Produto" abas={abas} {...p} />);

type No = ReactElement<{ children?: ReactNode; [k: string]: unknown }>;
function achar(no: ReactNode, teste: (p: No['props']) => boolean, saida: No[] = []): No[] {
  if (Array.isArray(no)) no.forEach((n) => achar(n, teste, saida));
  else if (no && typeof no === 'object' && 'props' in no) {
    const e = no as No;
    if (teste(e.props)) saida.push(e);
    achar(e.props.children, teste, saida);
  }
  return saida;
}
function montar(p: Partial<AbasProps> = {}) {
  estado.valores = [];
  const desenhar = () => {
    estado.i = 0;
    return Abas({ rotulo: 'Produto', abas, ...p }) as ReactElement<{ children?: ReactNode }>;
  };
  let arvore = desenhar();
  const tabs = () => achar(arvore, (x) => x.role === 'tab');
  return {
    clicar: (n: number) => {
      (tabs()[n]!.props.onClick as () => void)();
      arvore = desenhar();
    },
    tecla: (n: number, key: string) => {
      const evento = { key, preventDefault: vi.fn() };
      (tabs()[n]!.props.onKeyDown as (e: unknown) => void)(evento);
      arvore = desenhar();
      return evento;
    },
    selecionadas: () => tabs().map((t) => t.props['aria-selected']),
    ocultos: () => achar(arvore, (x) => x.role === 'tabpanel').map((t) => t.props.hidden),
  };
}

describe('Abas: marcação e ARIA', () => {
  it('tablist com o rótulo, uma tab por aba e o primeiro painel visível por padrão', () => {
    const h = html();
    expect(h).toMatch(/<div[^>]*role="tablist"[^>]*aria-label="Produto"|<div[^>]*aria-label="Produto"[^>]*role="tablist"/);
    expect(h.match(/role="tab"/g)?.length).toBe(3);
    expect(h.match(/role="tabpanel"/g)?.length).toBe(3);
    expect(h).toMatch(/aria-selected="true"[^>]*>Geral</);
    expect(h).toMatch(/aria-selected="false"[^>]*>Fiscal</);
  });
  it('botões são type=button (não enviam o formulário) e só a tab ativa entra na ordem do Tab', () => {
    const h = html();
    const botoes = h.match(/<button[^>]*>/g)!;
    expect(botoes).toHaveLength(3);
    expect(botoes.every((b) => b.includes('type="button"'))).toBe(true);
    expect(h.match(/<button[^>]*tabindex="0"/g)?.length).toBe(1);
    expect(h.match(/<button[^>]*tabindex="-1"/g)?.length).toBe(2);
  });
  it('aria-controls da tab aponta para o painel, e o painel é rotulado pela tab', () => {
    const h = html();
    for (const a of abas) {
      const botao = new RegExp(`<button[^>]*>${a.rotulo}</button>`).exec(h)![0];
      const idTab = /\bid="([^"]+)"/.exec(botao)![1]!;
      const idPainel = /aria-controls="([^"]+)"/.exec(botao)![1]!;
      const painel = new RegExp(`<div[^>]*\\bid="${idPainel}"[^>]*>`).exec(h);
      expect(painel, a.id).not.toBeNull();
      expect(painel![0]).toContain(`aria-labelledby="${idTab}"`);
      expect(painel![0]).toContain('role="tabpanel"');
    }
  });
  it('painel inativo fica montado e hidden: os campos continuam no HTML (o submit leva tudo)', () => {
    const h = html();
    for (const n of ['nome', 'ncm', 'preco']) expect(h).toContain(`name="${n}"`);
    const paineis = h.match(/<div[^>]*role="tabpanel"[^>]*>/g)!;
    expect(paineis.filter((p) => /\bhidden=""/.test(p))).toHaveLength(2);
    expect(paineis[0]).not.toMatch(/\bhidden/);
  });
  it('ativa controlada escolhe a aba; id inválido cai na primeira', () => {
    expect(html({ ativa: 'fiscal' })).toMatch(/aria-selected="true"[^>]*>Fiscal</);
    expect(html({ ativa: 'nao-existe' })).toMatch(/aria-selected="true"[^>]*>Geral</);
    expect(abaAtivaValida(abas, 'precos')).toBe('precos');
    expect(abaAtivaValida(abas, 'x')).toBe('geral');
    expect(abaAtivaValida([], 'x')).toBeUndefined();
  });
  it('sem abas, não renderiza nada', () => {
    expect(html({ abas: [] })).toBe('');
  });
  it('marca: ativa em azulNoite peso 600 com sublinhado azulNoite de 3 px; inativa em textoSecundario peso 400, sublinhado transparente', () => {
    const h = html();
    const ativa = /<button[^>]*aria-selected="true"[^>]*style="([^"]*)"/.exec(h)![1]!;
    const inativa = /<button[^>]*aria-selected="false"[^>]*style="([^"]*)"/.exec(h)![1]!;
    expect(ativa).toContain('color:var(--mx-cor-azul-noite)');
    expect(ativa).toContain('font-weight:var(--mx-peso-aba-ativa)');
    expect(ativa).toContain('border-bottom:3px solid var(--mx-cor-azul-noite)');
    expect(inativa).toContain('color:var(--mx-cor-texto-secundario)');
    expect(inativa).toContain('font-weight:var(--mx-peso-normal)');
    expect(inativa).toContain('border-bottom:3px solid transparent');
    expect(h).not.toMatch(/#[0-9A-Fa-f]{6}/);
  });
});

describe('Abas: clique e teclado', () => {
  it('não controlado: clique troca a aba e o painel visível; aoMudar recebe o id', () => {
    const aoMudar = vi.fn();
    const m = montar({ aoMudar });
    expect(m.selecionadas()).toEqual([true, false, false]);
    expect(m.ocultos()).toEqual([false, true, true]);
    m.clicar(2);
    expect(aoMudar).toHaveBeenCalledWith('precos');
    expect(m.selecionadas()).toEqual([false, false, true]);
    expect(m.ocultos()).toEqual([true, true, false]);
  });
  it('controlado: clique só avisa; quem manda é `ativa`', () => {
    const aoMudar = vi.fn();
    const m = montar({ ativa: 'geral', aoMudar });
    m.clicar(1);
    expect(aoMudar).toHaveBeenCalledWith('fiscal');
    expect(m.selecionadas()).toEqual([true, false, false]);
  });
  it('setas, Home e End movem a seleção, dão a volta e cancelam o comportamento padrão', () => {
    const aoMudar = vi.fn();
    const m = montar({ aoMudar });
    const e1 = m.tecla(0, 'ArrowRight');
    expect(m.selecionadas()).toEqual([false, true, false]);
    expect(e1.preventDefault).toHaveBeenCalled();
    m.tecla(1, 'ArrowRight');
    m.tecla(2, 'ArrowRight');
    expect(m.selecionadas()).toEqual([true, false, false]);
    m.tecla(0, 'ArrowLeft');
    expect(m.selecionadas()).toEqual([false, false, true]);
    m.tecla(2, 'Home');
    expect(m.selecionadas()).toEqual([true, false, false]);
    m.tecla(0, 'End');
    expect(m.selecionadas()).toEqual([false, false, true]);
    expect(aoMudar).toHaveBeenLastCalledWith('precos');
  });
  it('outras teclas (Tab, letras) não mexem em nada e seguem o padrão do navegador', () => {
    const m = montar();
    const e = m.tecla(0, 'Tab');
    expect(e.preventDefault).not.toHaveBeenCalled();
    expect(m.selecionadas()).toEqual([true, false, false]);
  });
  it('abaAlvoDaTecla: puro, com volta nas pontas', () => {
    const ids = ['a', 'b', 'c'];
    expect(abaAlvoDaTecla('ArrowRight', ids, 'c')).toBe('a');
    expect(abaAlvoDaTecla('ArrowLeft', ids, 'a')).toBe('c');
    expect(abaAlvoDaTecla('Home', ids, 'b')).toBe('a');
    expect(abaAlvoDaTecla('End', ids, 'b')).toBe('c');
    expect(abaAlvoDaTecla('ArrowDown', ids, 'b')).toBeNull();
    expect(abaAlvoDaTecla('ArrowRight', [], 'a')).toBeNull();
  });
});

describe('Abas: pacote e CSS', () => {
  it('exportado pelo index', () => {
    expect(pacote.Abas).toBe(Abas);
  });
  it('botoes.css (o mesmo arquivo do shell) traz foco visível, abas compactas no celular (min-height 44 px) e .situacao-ativa-texto, igual ao gerado', () => {
    const css = gerarCssBotoes();
    expect(css).toMatch(/\.mx-aba:focus-visible \{\n {2}outline: 2px solid var\(--mx-cor-azul-noite\);/);
    expect(css).toMatch(/@media \(max-width: 640px\) \{[\s\S]*?\.mx-aba \{\n\s+min-height: 44px;/);
    expect(css).toContain('.mx-abas {\n  display: flex;\n  flex-wrap: nowrap;');
    expect(css).toMatch(/@media \(max-width: 640px\) \{[\s\S]*?\.mx-abas \{\n\s+gap: 8px;/);
    expect(css).toContain('.situacao-ativa-texto {\n  color: var(--mx-cor-grafite);');
    expect(readFileSync(new URL('./botoes.css', import.meta.url), 'utf8')).toBe(css);
  });
});
