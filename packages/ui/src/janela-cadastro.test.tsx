import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Sem DOM no pacote: refs, estados e efeitos são simulados por índice para testar ciclos reais de interação.
const sim = vi.hoisted(() => ({
  efeitos: [] as Array<() => void | (() => void)>,
  refs: [] as Array<{ current: unknown }>,
  refIdx: 0,
  estados: [] as unknown[],
  estadoIdx: 0,
  raiz: { current: null as unknown },
  raizDescarte: { current: null as unknown },
}));
vi.mock('react', async (importar) => {
  const real = await importar<typeof import('react')>();
  return {
    ...real,
    useId: () => 'u1',
    useRef: (inicial: unknown) => {
      const k = sim.refIdx++;
      if (k === 0) return sim.raiz;
      if (k === 1) return sim.raizDescarte;
      if (!(k in sim.refs)) sim.refs[k] = { current: inicial };
      return sim.refs[k]!;
    },
    useState: (inicial: unknown) => {
      const k = sim.estadoIdx++;
      if (!(k in sim.estados)) sim.estados[k] = inicial;
      return [
        sim.estados[k],
        (v: unknown) => {
          sim.estados[k] = typeof v === 'function' ? (v as (a: unknown) => unknown)(sim.estados[k]) : v;
        },
      ];
    },
    useEffect: (f: () => void | (() => void)) => {
      sim.efeitos.push(f);
    },
  };
});

import { Dialogo, TEXTOS_DESCARTE, acaoAoFechar, focoInicial, rotuloVoltar, type DialogoProps } from './Dialogo.js';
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

function resetarRender() {
  sim.efeitos = [];
  sim.refIdx = 0;
  sim.estadoIdx = 0;
}

function desenhar(p: DialogoProps): No {
  resetarRender();
  return Dialogo(p) as No;
}

const props = (extra: Partial<DialogoProps> = {}): DialogoProps => ({ titulo: 'Editar usuário · Fulano', aoFechar: () => {}, children: <input name="nome" />, ...extra });
const html = (extra: Partial<DialogoProps> = {}) => {
  sim.estados = [];
  sim.refs = [];
  resetarRender();
  return renderToStaticMarkup(<Dialogo {...props(extra)} />);
};

beforeEach(() => {
  sim.efeitos = [];
  sim.refs = [];
  sim.refIdx = 0;
  sim.estados = [];
  sim.estadoIdx = 0;
  sim.raiz = { current: null };
  sim.raizDescarte = { current: null };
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
  it('alterado=false/omitido: X, Voltar, Esc e pedirFechar fecham direto; clicar no véu não fecha', () => {
    const aoFechar = vi.fn();
    const raiz = desenhar(
      props({
        tamanho: 'media',
        aoFechar,
        rodape: ({ pedirFechar }) => (
          <>
            <button type="button" className="mx-botao">Salvar</button>
            <button type="button" className="mx-botao-secundario" data-cancelar="true" onClick={pedirFechar}>Cancelar</button>
          </>
        ),
      }),
    );
    const clique = (classe: string) => achar(raiz, (p) => p.className === classe)[0]?.props.onClick as () => void;
    clique('mx-janela-x')();
    clique('mx-janela-voltar')();
    (achar(raiz, (p) => p['data-cancelar'] === 'true')[0]?.props.onClick as () => void)();
    expect(aoFechar).toHaveBeenCalledTimes(3);
    expect(raiz.props.onClick).toBeUndefined();
    const painel = achar(raiz, (p) => p.role === 'dialog')[0]!;
    const parar = vi.fn();
    (painel.props.onKeyDown as (e: unknown) => void)({ key: 'Escape', stopPropagation: parar });
    expect(aoFechar).toHaveBeenCalledTimes(4);
    expect(parar).toHaveBeenCalled();
    expect(achar(raiz, (p) => p['data-dialogo-descarte'] === '')).toHaveLength(0);
  });
});

describe('Dialogo com alterado=true: confirmação de descarte (paridade 1:1 com JanelaCadastro, Regra F12)', () => {
  const criarEl = (nome: string, extra: Record<string, unknown> = {}) => ({
    nome,
    tagName: (extra.tagName as string | undefined) ?? 'BUTTON',
    type: extra.type as string | undefined,
    focus: vi.fn(),
    hasAttribute: (a: string) => a === 'disabled' && extra.desabilitado === true,
    getAttribute: (a: string) => (extra.attrs as Record<string, string> | undefined)?.[a] ?? null,
    getClientRects: () => (extra.oculto ? [] : [{}]),
    closest: (s: string) => {
      if (extra.naAbaAtiva && s === '[data-corpo-dialogo] [role="tabpanel"]:not([hidden])') return {};
      if ((extra.noCorpo || extra.naAbaAtiva) && s === '[data-corpo-dialogo]') return {};
      return null;
    },
  });

  beforeEach(() => {
    vi.stubGlobal('document', { activeElement: null, body: { style: { overflow: '' } } });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('regra pura acaoAoFechar e constantes TEXTOS_DESCARTE', () => {
    expect(acaoAoFechar(false)).toBe('fechar');
    expect(acaoAoFechar(true)).toBe('confirmar');
    expect(TEXTOS_DESCARTE.titulo).toBe('Descartar as alterações?');
    expect(TEXTOS_DESCARTE.mensagem).toBe('O que foi digitado e não salvo será perdido.');
    expect(TEXTOS_DESCARTE.descartar).toBe('Descartar');
    expect(TEXTOS_DESCARTE.continuar).toBe('Continuar editando');
  });

  it.each([
    ['X', (r: No) => (achar(r, (p) => p.className === 'mx-janela-x')[0]!.props.onClick as () => void)()],
    ['← Voltar', (r: No) => (achar(r, (p) => p.className === 'mx-janela-voltar')[0]!.props.onClick as () => void)()],
    ['Escape', (r: No) => (achar(r, (p) => p.role === 'dialog')[0]!.props.onKeyDown as (e: unknown) => void)({ key: 'Escape', stopPropagation: vi.fn() })],
    ['pedirFechar no rodapé (Cancelar)', (r: No) => (achar(r, (p) => p['data-cancelar'] === 'true')[0]!.props.onClick as () => void)()],
  ])('com alterado=true, fechar via %s abre "Descartar as alterações?" sem chamar aoFechar()', (_origem, acionar) => {
    const aoFechar = vi.fn();
    const p = props({
      tamanho: 'grande',
      alterado: true,
      aoFechar,
      rodape: ({ pedirFechar }) => (
        <>
          <button type="button" className="mx-botao">Salvar</button>
          <button type="button" className="mx-botao-secundario" data-cancelar="true" onClick={pedirFechar}>Cancelar</button>
        </>
      ),
    });
    const inicial = desenhar(p);
    expect(achar(inicial, (x) => x['data-dialogo-descarte'] === '')).toHaveLength(0);
    // Clique no véu continua não fechando
    expect(inicial.props.onClick).toBeUndefined();

    acionar(inicial);
    expect(aoFechar).not.toHaveBeenCalled();

    const comDescarte = desenhar(p);
    const modalDescarte = achar(comDescarte, (x) => x['data-dialogo-descarte'] === '')[0];
    expect(modalDescarte).toBeDefined();
    expect(modalDescarte?.props.role).toBe('alertdialog');
    expect(modalDescarte?.props['aria-modal']).toBe('true');

    const titulo = achar(modalDescarte, (x) => x.className === 'mx-descarte-titulo')[0];
    const texto = achar(modalDescarte, (x) => x.className === 'mx-descarte-texto')[0];
    expect(titulo?.props.children).toBe('Descartar as alterações?');
    expect(texto?.props.children).toBe('O que foi digitado e não salvo será perdido.');

    // Regra F12: ação destrutiva "Descartar" à esquerda, secundário "Continuar editando" à direita.
    const rodapeDescarte = achar(modalDescarte, (x) => x['data-rodape-descarte'] === '')[0]!;
    const botoes = achar(rodapeDescarte, (x) => typeof x.onClick === 'function');
    expect(botoes).toHaveLength(2);
    expect(botoes[0]?.props.className).toBe('mx-botao-destrutivo');
    expect(botoes[0]?.props['data-destrutivo']).toBe('true');
    expect(botoes[0]?.props.children).toBe('Descartar');
    expect(botoes[1]?.props.className).toBe('mx-botao-secundario');
    expect(botoes[1]?.props.children).toBe('Continuar editando');
  });

  it('suporta rotuloDescartar e mensagemDescarte personalizados', () => {
    const p = props({ tamanho: 'media', alterado: true, rotuloDescartar: 'Sair sem salvar', mensagemDescarte: 'O rascunho será descartado.' });
    const r0 = desenhar(p);
    (achar(r0, (x) => x.className === 'mx-janela-x')[0]!.props.onClick as () => void)();
    const r1 = desenhar(p);
    const modal = achar(r1, (x) => x['data-dialogo-descarte'] === '')[0]!;
    expect(achar(modal, (x) => x.className === 'mx-descarte-texto')[0]?.props.children).toBe('O rascunho será descartado.');
    expect(achar(modal, (x) => x['data-acao-descarte'] === 'descartar')[0]?.props.children).toBe('Sair sem salvar');
  });

  it('"Continuar editando" mantém a janela aberta, não chama aoFechar() e devolve foco ao campo da janela', () => {
    const aoFechar = vi.fn();
    const campo = criarEl('nome', { tagName: 'INPUT', naAbaAtiva: true });
    const btnDescartar = criarEl('descartar', { attrs: { 'data-acao-descarte': 'descartar' } });
    const btnContinuar = criarEl('continuar', { attrs: { 'data-acao-descarte': 'continuar' } });
    sim.raiz.current = { querySelectorAll: () => [campo], focus: vi.fn() };
    sim.raizDescarte.current = { querySelectorAll: () => [btnDescartar, btnContinuar], focus: vi.fn() };

    const p = props({ tamanho: 'grande', alterado: true, aoFechar });
    const r0 = desenhar(p);
    (achar(r0, (x) => x.className === 'mx-janela-x')[0]!.props.onClick as () => void)();

    // Confirmação aberta: efeito 4 foca "Continuar editando"
    const r1 = desenhar(p);
    sim.efeitos[4]!();
    expect(btnContinuar.focus).toHaveBeenCalledTimes(1);

    // Clicar em "Continuar editando"
    (achar(r1, (x) => x['data-acao-descarte'] === 'continuar')[0]!.props.onClick as () => void)();
    expect(aoFechar).not.toHaveBeenCalled();

    // Re-render: confirmação fechou e efeito 4 devolve foco ao campo da janela
    const r2 = desenhar(p);
    expect(achar(r2, (x) => x['data-dialogo-descarte'] === '')).toHaveLength(0);
    sim.efeitos[4]!();
    expect(campo.focus).toHaveBeenCalledTimes(1);
  });

  it('"Descartar" fecha a confirmação e chama aoFechar()', () => {
    const aoFechar = vi.fn();
    const p = props({ tamanho: 'media', alterado: true, aoFechar });
    const r0 = desenhar(p);
    (achar(r0, (x) => x.className === 'mx-janela-x')[0]!.props.onClick as () => void)();

    const r1 = desenhar(p);
    (achar(r1, (x) => x['data-acao-descarte'] === 'descartar')[0]!.props.onClick as () => void)();
    expect(aoFechar).toHaveBeenCalledTimes(1);

    const r2 = desenhar(p);
    expect(achar(r2, (x) => x['data-dialogo-descarte'] === '')).toHaveLength(0);
  });

  it('Escape na confirmação fecha só a confirmação (devolvendo foco); Escape externo fica pausado enquanto confirmação está aberta', () => {
    const aoFechar = vi.fn();
    const campo = criarEl('nome', { tagName: 'INPUT', noCorpo: true });
    const btnDescartar = criarEl('descartar', { attrs: { 'data-acao-descarte': 'descartar' } });
    const btnContinuar = criarEl('continuar', { attrs: { 'data-acao-descarte': 'continuar' } });
    sim.raiz.current = { querySelectorAll: () => [campo], focus: vi.fn() };
    sim.raizDescarte.current = { querySelectorAll: () => [btnDescartar, btnContinuar], focus: vi.fn() };

    const p = props({ tamanho: 'media', alterado: true, aoFechar });
    const r0 = desenhar(p);
    (achar(r0, (x) => x.role === 'dialog')[0]!.props.onKeyDown as (e: unknown) => void)({ key: 'Escape', stopPropagation: vi.fn() });

    const r1 = desenhar(p);
    sim.efeitos[4]!(); // registra que estava confirmando

    // Escape no painel externo está pausado
    const pararExterno = vi.fn();
    (achar(r1, (x) => x.role === 'dialog')[0]!.props.onKeyDown as (e: unknown) => void)({ key: 'Escape', stopPropagation: pararExterno });
    expect(pararExterno).not.toHaveBeenCalled();
    expect(aoFechar).not.toHaveBeenCalled();

    // Tab circular preso dentro da confirmação de descarte
    vi.stubGlobal('document', { activeElement: btnContinuar, body: { style: { overflow: '' } } });
    const prevenir = vi.fn();
    const modal = achar(r1, (x) => x['data-dialogo-descarte'] === '')[0]!;
    (modal.props.onKeyDown as (e: unknown) => void)({ key: 'Tab', shiftKey: false, preventDefault: prevenir });
    expect(prevenir).toHaveBeenCalled();
    expect(btnDescartar.focus).toHaveBeenCalledTimes(1);

    // Escape na confirmação fecha só a confirmação e devolve o foco ao campo
    const pararDescarte = vi.fn();
    (modal.props.onKeyDown as (e: unknown) => void)({ key: 'Escape', stopPropagation: pararDescarte });
    expect(pararDescarte).toHaveBeenCalled();
    expect(aoFechar).not.toHaveBeenCalled();

    const r2 = desenhar(p);
    expect(achar(r2, (x) => x['data-dialogo-descarte'] === '')).toHaveLength(0);
    sim.efeitos[4]!();
    expect(campo.focus).toHaveBeenCalledTimes(1);
  });
});

describe('Dialogo com tamanho: foco inteligente, Tab circular e rolagem da página', () => {
  const botaoOrigem = { focus: vi.fn() };
  const el = (nome: string, extra: Record<string, unknown> = {}) => ({
    nome,
    tagName: extra.tagName as string | undefined,
    type: extra.type as string | undefined,
    focus: vi.fn(),
    hasAttribute: (a: string) => a === 'disabled' && extra.desabilitado === true,
    getClientRects: () => (extra.oculto ? [] : [{}]),
    closest: (s: string) => {
      if (extra.naAbaAtiva && s === '[data-corpo-dialogo] [role="tabpanel"]:not([hidden])') return {};
      if ((extra.noCorpo || extra.naAbaAtiva) && s === '[data-corpo-dialogo]') return {};
      return null;
    },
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
    desenhar(props({ tamanho: 'grande' }));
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
  it('com abas, prefere o 1º campo habilitado em [data-corpo-dialogo] [role="tabpanel"]:not([hidden]) sobre botões de aba e campos fora', () => {
    const x = el('x', { tagName: 'BUTTON' });
    const aba1 = el('aba1', { tagName: 'BUTTON', noCorpo: true });
    const aba2 = el('aba2', { tagName: 'BUTTON', noCorpo: true });
    const ocultoAbaInativa = el('ncm', { tagName: 'INPUT', noCorpo: true, oculto: true });
    const btnNaAba = el('ajuda', { tagName: 'BUTTON', naAbaAtiva: true });
    const campoHidden = el('id', { tagName: 'INPUT', type: 'hidden', naAbaAtiva: true });
    const campoDesabilitado = el('codigo', { tagName: 'INPUT', naAbaAtiva: true, desabilitado: true });
    const primeiroCampoAba = el('razao', { tagName: 'INPUT', naAbaAtiva: true });
    const raizFalsa = { querySelectorAll: () => [x, aba1, aba2, ocultoAbaInativa, btnNaAba, campoHidden, campoDesabilitado, primeiroCampoAba], focus: vi.fn() } as unknown as HTMLElement;
    expect(focoInicial(raizFalsa, true)).toBe(primeiroCampoAba);
  });
  it('sem abas, prefere o 1º campo habilitado em [data-corpo-dialogo] sobre botão auxiliar do corpo', () => {
    const btnCorpo = el('copiar', { tagName: 'BUTTON', noCorpo: true });
    const selectCorpo = el('perfil', { tagName: 'SELECT', noCorpo: true });
    const raizFalsa = { querySelectorAll: () => [btnCorpo, selectCorpo], focus: vi.fn() } as unknown as HTMLElement;
    expect(focoInicial(raizFalsa, true)).toBe(selectCorpo);
  });
  it('sem campo no corpo cai no 1º item que o teclado alcança; ignora disabled e o que está escondido (X no celular)', () => {
    const oculto = el('x', { oculto: true });
    const desligado = el('d', { desabilitado: true });
    const voltar = el('voltar');
    sim.raiz.current = { querySelectorAll: () => [oculto, desligado, voltar], focus: vi.fn() };
    desenhar(props({ tamanho: 'media' }));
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
    const raiz = desenhar(props({ tamanho: 'media' }));
    const painel = achar(raiz, (p) => p.role === 'dialog')[0]!;
    const prevenir = vi.fn();
    (painel.props.onKeyDown as (e: unknown) => void)({ key: 'Tab', shiftKey: false, preventDefault: prevenir });
    expect(prevenir).toHaveBeenCalled();
    expect(primeiro.focus).toHaveBeenCalled();
    expect(escondido.focus).not.toHaveBeenCalled();
  });
  it('o diálogo sem tamanho não trava a rolagem da página', () => {
    sim.raiz.current = { querySelectorAll: () => [], focus: vi.fn() };
    desenhar(props());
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
  it('confirmação de descarte usa apenas tokens da marca e 44 px no celular', () => {
    expect(css).toMatch(/\.mx-descarte-veu \{[^}]*background: var\(--mx-cor-veu\);/);
    expect(css).toMatch(/\.mx-descarte \{[^}]*box-shadow: var\(--mx-sombra-janela\);/);
    expect(css).toMatch(/\.mx-descarte-rodape \{[^}]*justify-content: flex-start;/);
    const celular = css.slice(css.indexOf('@media (max-width: 640px) {\n  .mx-janela-veu'));
    expect(celular).toMatch(/\.mx-descarte-rodape \.mx-botao-destrutivo, \.mx-descarte-rodape \.mx-botao-secundario \{\n {4}min-height: 44px;/);
  });
  it('até 640 px vira tela cheia abaixo do topo, sem X e com "← Voltar" de 44 px', () => {
    const celular = css.slice(css.indexOf('@media (max-width: 640px) {\n  .mx-janela-veu'));
    expect(celular).toMatch(/\.mx-janela-veu \{\n {4}top: 52px;/);
    expect(celular).toMatch(/\.mx-janela, \.mx-janela-media, \.mx-janela-grande \{\n {4}width: 100%;\n {4}height: 100%;\n {4}max-height: none;\n {4}border-radius: 0;/);
    expect(celular).toMatch(/\.mx-janela-x \{\n {4}display: none;/);
    expect(celular).toMatch(/\.mx-janela-voltar \{\n {4}display: inline-flex;\n {4}min-height: 44px;/);
    expect(celular).toMatch(/\.mx-janela-cab \{[^}]*background: var\(--mx-cor-azul-noite\);/);
    expect(celular).toMatch(/\.mx-janela-titulo, \.mx-janela-voltar \{[^}]*color: var\(--mx-cor-branco\);/);
    expect(celular).toMatch(/\.mx-janela-voltar:focus-visible \{[^}]*outline-color: var\(--mx-cor-branco\);/);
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
  it('Dialogo, TEXTOS_DESCARTE e os tamanhos saem do index', () => {
    expect(pacote.Dialogo).toBe(Dialogo);
    expect(pacote.TEXTOS_DESCARTE).toBe(TEXTOS_DESCARTE);
    expect(pacote.janela).toEqual({ media: 640, grande: 960 });
    expect(pacote.camadas.veu).toBe('rgba(22,32,42,0.45)');
  });
});
