import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Sem DOM no pacote: ref, id e efeitos são simulados para chamar o componente e acionar o que ele devolve.
const sim = vi.hoisted(() => ({ efeitos: [] as Array<() => void | (() => void)>, raiz: { current: null as unknown } }));
vi.mock('react', async (importar) => {
  const real = await importar<typeof import('react')>();
  return {
    ...real,
    useId: () => 'u1',
    useRef: () => sim.raiz,
    useState: (inicial: unknown) => [inicial, () => {}],
    useEffect: (f: () => void | (() => void)) => {
      sim.efeitos.push(f);
    },
  };
});

import { Dialogo, rotuloVoltar, type DialogoProps } from './Dialogo.js';
import { gerarCssBotoes } from './estilos.js';
import * as pacote from './index.js';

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

const props = (extra: Partial<DialogoProps> = {}): DialogoProps => ({ titulo: 'Editar usuário · Fulano', aoFechar: () => {}, children: <input name="nome" />, ...extra });
const html = (extra: Partial<DialogoProps> = {}) => renderToStaticMarkup(<Dialogo {...props(extra)} />);

beforeEach(() => {
  sim.efeitos = [];
  sim.raiz = { current: null };
});

describe('Dialogo sem tamanho (T-0147): o de sempre, intacto', () => {
  it('480 px, véu grafite clicável, rodapé à direita e nenhuma classe de janela', () => {
    const h = html({ rodape: <button type="button">Ok</button> });
    expect(h).toContain('width:min(480px, 92vw)');
    expect(h).toContain('background:var(--mx-cor-veu)');
    expect(h).not.toContain('opacity:0.55');
    expect(h).toContain('justify-content:flex-end');
    expect(h).not.toContain('mx-janela');
    expect(h).not.toContain('Voltar');
    expect(h).not.toContain('aria-label="Fechar"');
  });
});

describe('Dialogo com tamanho: janela de cadastro (T-0147, SIM-JANELA aprovado)', () => {
  it('média e grande trocam só a classe de largura; papel e aria seguem os do diálogo', () => {
    for (const t of ['media', 'grande'] as const) {
      const h = html({ tamanho: t });
      expect(h).toContain(`class="mx-janela mx-janela-${t}"`);
      expect(h).toContain('class="mx-janela-veu"');
      expect(h).toContain('role="dialog"');
      expect(h).toContain('aria-modal="true"');
      expect(h).toMatch(/aria-labelledby="u1-t"/);
      expect(h).toContain('<h2 id="u1-t" class="mx-janela-titulo">Editar usuário · Fulano</h2>');
    }
    expect(html({ tamanho: 'media' })).not.toContain('mx-janela-grande');
  });
  it('X com nome acessível "Fechar" e "← Voltar" (visível só no celular, pelo CSS), ambos antes do título', () => {
    const h = html({ tamanho: 'grande' });
    expect(h).toContain('class="mx-janela-x" aria-label="Fechar"');
    expect(rotuloVoltar).toBe('← Voltar');
    expect(h).toContain('class="mx-janela-voltar">← Voltar</button>');
    expect(h.indexOf('mx-janela-voltar')).toBeLessThan(h.indexOf('<h2'));
    expect(h.indexOf('<h2')).toBeLessThan(h.indexOf('mx-janela-x'));
  });
  it('corpo rola e o rodapé fica fora dele, depois dele, com Salvar à esquerda e Cancelar na ordem dada', () => {
    const h = html({ tamanho: 'media', rodape: <><button type="button">Salvar</button><button type="button">Cancelar</button></> });
    expect(h).toContain('<div data-corpo-dialogo="" class="mx-janela-corpo"><input name="nome"/></div>');
    expect(h).toContain('<div data-rodape-dialogo="" class="mx-janela-rodape"><button type="button">Salvar</button><button type="button">Cancelar</button></div>');
    expect(h.indexOf('mx-janela-rodape')).toBeGreaterThan(h.indexOf('mx-janela-corpo'));
    expect(h).not.toContain('flex-end');
  });
  it('sem rodapé não desenha a barra; aviso fixo fica entre o título e o corpo', () => {
    expect(html({ tamanho: 'media' })).not.toContain('mx-janela-rodape');
    const h = html({ tamanho: 'media', aviso: 'Sem volta', tomAviso: 'erro' });
    expect(h.indexOf('Sem volta')).toBeGreaterThan(h.indexOf('<h2'));
    expect(h.indexOf('Sem volta')).toBeLessThan(h.indexOf('data-corpo-dialogo'));
    expect(h).toContain('color:var(--mx-cor-erro-texto)');
    expect(h).toMatch(/aria-describedby="u1-aviso"/);
  });
  it('X, Voltar e Esc fecham; clicar no véu não fecha (não perde o que foi digitado)', () => {
    const aoFechar = vi.fn();
    const raiz = Dialogo(props({ tamanho: 'media', aoFechar })) as No;
    const clique = (classe: string) => achar(raiz, (p) => p.className === classe)[0]?.props.onClick as () => void;
    clique('mx-janela-x')();
    clique('mx-janela-voltar')();
    expect(aoFechar).toHaveBeenCalledTimes(2);
    expect(raiz.props.onClick).toBeUndefined();
    const painel = achar(raiz, (p) => p.role === 'dialog')[0]!;
    const parar = vi.fn();
    (painel.props.onKeyDown as (e: unknown) => void)({ key: 'Escape', stopPropagation: parar });
    expect(aoFechar).toHaveBeenCalledTimes(3);
    expect(parar).toHaveBeenCalled();
  });
});

describe('Dialogo com tamanho: foco e rolagem da página', () => {
  const botaoOrigem = { focus: vi.fn() };
  const el = (nome: string, extra: Record<string, unknown> = {}) => ({
    nome,
    focus: vi.fn(),
    hasAttribute: (a: string) => a === 'disabled' && extra.desabilitado === true,
    getClientRects: () => (extra.oculto ? [] : [{}]),
    closest: (s: string) => (extra.noCorpo && s === '[data-corpo-dialogo]' ? {} : null),
  });
  const estilo = { overflow: '' };

  beforeEach(() => {
    botaoOrigem.focus.mockClear();
    estilo.overflow = 'auto';
    vi.stubGlobal('document', { activeElement: botaoOrigem, body: { style: estilo } });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('foco inicial no 1º campo do corpo (não no X); devolve o foco ao botão que abriu e solta a rolagem da página', () => {
    const x = el('x');
    const campo = el('campo', { noCorpo: true });
    const salvar = el('salvar');
    sim.raiz.current = { querySelectorAll: () => [x, campo, salvar], focus: vi.fn() };
    Dialogo(props({ tamanho: 'grande' }));
    const [, foco, rolagem] = sim.efeitos;
    const limpar = foco!();
    expect(campo.focus).toHaveBeenCalled();
    expect(x.focus).not.toHaveBeenCalled();
    const soltar = rolagem!();
    expect(estilo.overflow).toBe('hidden');
    (soltar as () => void)();
    expect(estilo.overflow).toBe('auto');
    (limpar as () => void)();
    expect(botaoOrigem.focus).toHaveBeenCalled();
  });
  it('sem campo no corpo cai no 1º item que o teclado alcança; ignora disabled e o que está escondido (X no celular)', () => {
    const oculto = el('x', { oculto: true });
    const desligado = el('d', { desabilitado: true });
    const voltar = el('voltar');
    sim.raiz.current = { querySelectorAll: () => [oculto, desligado, voltar], focus: vi.fn() };
    Dialogo(props({ tamanho: 'media' }));
    sim.efeitos[1]!();
    expect(voltar.focus).toHaveBeenCalled();
    expect(oculto.focus).not.toHaveBeenCalled();
    expect(desligado.focus).not.toHaveBeenCalled();
  });
  it('Tab no último item volta ao primeiro (foco preso), pulando o escondido', () => {
    const primeiro = el('a');
    const escondido = el('x', { oculto: true });
    const ultimo = el('z');
    sim.raiz.current = { querySelectorAll: () => [primeiro, escondido, ultimo], focus: vi.fn() };
    vi.stubGlobal('document', { activeElement: ultimo, body: { style: estilo } });
    const raiz = Dialogo(props({ tamanho: 'media' })) as No;
    const painel = achar(raiz, (p) => p.role === 'dialog')[0]!;
    const prevenir = vi.fn();
    (painel.props.onKeyDown as (e: unknown) => void)({ key: 'Tab', shiftKey: false, preventDefault: prevenir });
    expect(prevenir).toHaveBeenCalled();
    expect(primeiro.focus).toHaveBeenCalled();
    expect(escondido.focus).not.toHaveBeenCalled();
  });
  it('o diálogo sem tamanho não trava a rolagem da página', () => {
    sim.raiz.current = { querySelectorAll: () => [], focus: vi.fn() };
    Dialogo(props());
    sim.efeitos.slice(2).forEach((f) => f());
    expect(estilo.overflow).toBe('auto');
  });
});

describe('janela no CSS do pacote (botoes.css)', () => {
  const css = gerarCssBotoes();
  it('é o mesmo arquivo do shell, sem cor literal', () => {
    expect(readFileSync(new URL('./botoes.css', import.meta.url), 'utf8')).toBe(css);
    const parte = css.slice(css.indexOf('.mx-janela-veu'));
    expect(parte).not.toMatch(/#[0-9A-Fa-f]{3,8}\b|rgba?\(/);
  });
  it('tamanhos pelos tokens, 88vh (88dvh quando existe) e rolagem só no corpo', () => {
    expect(css).toContain('.mx-janela-media {\n  width: var(--mx-janela-media);');
    expect(css).toContain('.mx-janela-grande {\n  width: var(--mx-janela-grande);');
    expect(css).toMatch(/\.mx-janela \{[^}]*max-height: 88vh;/);
    expect(css).toMatch(/@supports \(height: 100dvh\) \{\n {2}\.mx-janela \{\n {4}max-height: 88dvh;/);
    expect(css).toMatch(/\.mx-janela-corpo \{[^}]*min-height: 0;[^}]*overflow-y: auto;/);
    expect(css).toMatch(/\.mx-janela-rodape \{[^}]*flex: none;[^}]*box-shadow: var\(--mx-sombra-rodape\);/);
    expect(css).toMatch(/\.mx-janela-veu \{[^}]*background: var\(--mx-cor-veu\);/);
    expect(css).toMatch(/\.mx-janela \{[^}]*box-shadow: var\(--mx-sombra-janela\);/);
  });
  it('até 640 px vira tela cheia abaixo do topo, sem X e com "← Voltar" de 44 px', () => {
    const celular = css.slice(css.indexOf('@media (max-width: 640px) {\n  .mx-janela-veu'));
    expect(celular).toMatch(/\.mx-janela-veu \{\n {4}top: 52px;/);
    expect(celular).toMatch(/\.mx-janela, \.mx-janela-media, \.mx-janela-grande \{\n {4}width: 100%;\n {4}height: 100%;\n {4}max-height: none;\n {4}border-radius: 0;/);
    expect(celular).toMatch(/\.mx-janela-x \{\n {4}display: none;/);
    expect(celular).toMatch(/\.mx-janela-voltar \{\n {4}display: inline-flex;\n {4}min-height: 44px;/);
    // no computador o "← Voltar" fica escondido
    expect(css).toMatch(/\.mx-janela-voltar \{[^}]*display: none;/);
  });
  it('MC-0217: no celular Salvar, Cancelar e o destrutivo do rodapé também têm 44 px', () => {
    const celular = css.slice(css.indexOf('@media (max-width: 640px) {\n  .mx-janela-veu'));
    expect(celular).toMatch(/\.mx-janela-rodape \.mx-botao, \.mx-janela-rodape \.mx-botao-secundario, \.mx-janela-rodape \.mx-botao-destrutivo \{\n {4}min-height: 44px;/);
    expect(css.slice(0, css.indexOf('@media (max-width: 640px) {\n  .mx-janela-veu'))).not.toContain('.mx-janela-rodape .mx-botao');
  });
  it('foco visível no X e no Voltar', () => {
    expect(css).toMatch(/\.mx-janela-x:focus-visible, \.mx-janela-voltar:focus-visible \{\n {2}outline: 2px solid var\(--mx-cor-azul-noite\);/);
  });
  it('Dialogo e os tamanhos saem do index', () => {
    expect(pacote.Dialogo).toBe(Dialogo);
    expect(pacote.janela).toEqual({ media: 640, grande: 960 });
    expect(pacote.camadas.veu).toBe('rgba(22,32,42,0.45)');
  });
});
