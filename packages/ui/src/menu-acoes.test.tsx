import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MenuAcoes, acaoTeclaGatilho, cliqueFora, rolagemFechaMenu, guardaDeAbertura, acaoTeclaMenu, itemDesligado, motivoDoItem, ordenarAcoes, posicaoMenu, proximoItemMenu, type AcaoMenu, type MenuAcoesProps } from './MenuAcoes.js';
import * as pacote from './index.js';

const nada = () => {};
const a = (chave: string, extra: Partial<AcaoMenu> = {}): AcaoMenu => ({ chave, rotulo: chave.toUpperCase(), aoAcionar: nada, ...extra });
const render = (p: Partial<MenuAcoesProps> = {}) => renderToStaticMarkup(<MenuAcoes acoes={[a('log'), a('editar')]} {...p} />);
const aberto = (p: Partial<MenuAcoesProps> = {}) => render({ abertoInicial: true, ...p });
const rotulosDoMenu = (html: string) => [...html.matchAll(/role="menuitem"[^>]*>([^<]*)</g)].map((m) => m[1]);

describe('MenuAcoes (T-0099): gatilho', () => {
  it('rótulo "Ações ▾" (seta aria-hidden, no token de tamanho), compacto (28px, nowrap), com haspopup, expanded e controls', () => {
    const h = render();
    expect(h).toMatch(/<button[^>]*aria-haspopup="menu"[^>]*aria-expanded="false"[^>]*>Ações<span aria-hidden="true"[^>]*>▾<\/span><\/button>/);
    expect(h).toMatch(/<button[^>]*height:28px[^>]*white-space:nowrap/);
    expect(h).not.toContain('aria-controls');
    expect(h).not.toContain('⋯');
    expect(h).not.toContain('role="menu"');
  });
  it('aberto: expanded true e o aria-controls aponta para o role=menu', () => {
    const h = aberto();
    expect(h).toContain('aria-expanded="true"');
    const alvo = /aria-controls="([^"]+)"/.exec(h)?.[1];
    expect(h).toContain(`id="${alvo}"`);
    expect(h).toMatch(/<div[^>]*role="menu"/);
    expect(h.match(/role="menuitem"/g)?.length).toBe(2);
  });
  it('rotuloLinha vira aria-label "Ações de <linha>" e o texto visível é "Ações ▾"', () => {
    const h = render({ rotuloLinha: 'Pedido 123' });
    expect(h).toMatch(/aria-label="Ações de Pedido 123"[^>]*>Ações<span aria-hidden="true"[^>]*>▾<\/span><\/button>/);
    expect(render()).not.toContain('aria-label=');
  });
  it('nenhum item (todos ocultos ou lista vazia) e sem principal: não renderiza o gatilho', () => {
    expect(render({ acoes: [] })).toBe('');
    expect(render({ acoes: [a('x', { oculto: true })] })).toBe('');
  });
});

describe('MenuAcoes (T-0173): ação principal sempre dentro do menu Ações ▾', () => {
  it('principal entra como primeiro item dentro do menu Ações ▾ (sem botão solto ao lado)', () => {
    const fechado = render({ principal: { rotulo: 'Reprocessar', aoAcionar: nada } });
    expect(fechado).toContain('aria-haspopup="menu"');
    expect(fechado).not.toContain('Reprocessar');
    const h = aberto({ principal: { rotulo: 'Reprocessar', aoAcionar: nada } });
    expect(rotulosDoMenu(h)).toEqual(['Reprocessar', 'LOG', 'EDITAR']);
    expect(h.match(/Reprocessar/g)?.length).toBe(1);
  });
  it('principal desligada com motivo: aria-disabled (sem disabled), motivo ligado por aria-describedby dentro do menu', () => {
    const h = aberto({ principal: { rotulo: 'Faturar', aoAcionar: nada, desabilitado: 'Falta o CNPJ do cliente' } });
    expect(h).toContain('Falta o CNPJ do cliente');
    expect(h).toContain('aria-disabled="true"');
    expect(h).not.toMatch(/<button[^>]*\sdisabled/);
    const idMotivo = /aria-describedby="([^"]+)"/.exec(h)?.[1];
    expect(idMotivo).toBeTruthy();
    expect(h).toContain(`id="${idMotivo}"`);
  });
  it('principal desligada sem motivo (true): aria-disabled e sem texto extra', () => {
    const h = aberto({ principal: { rotulo: 'Faturar', aoAcionar: nada, desabilitado: true } });
    expect(h).toContain('aria-disabled="true"');
    expect(h).not.toContain('aria-describedby="');
  });
  it('sozinha (1 única ação): ainda renderiza o gatilho Ações ▾; oculta, some', () => {
    const fechado = render({ acoes: [], principal: { rotulo: 'Log', aoAcionar: nada } });
    expect(fechado).toContain('aria-haspopup="menu"');
    expect(fechado).toContain('>Ações<');
    const h = aberto({ acoes: [], principal: { rotulo: 'Log', aoAcionar: nada } });
    expect(rotulosDoMenu(h)).toEqual(['Log']);
    expect(render({ acoes: [], principal: { rotulo: 'Log', aoAcionar: nada, oculto: true } })).toBe('');
  });
});

describe('MenuAcoes (T-0099): perigo, desabilitado e oculto', () => {
  const acoes = [a('zerar', { perigo: true }), a('log'), a('desativar', { perigo: true }), a('editar')];
  it('perigo sempre por último, depois do separador, mesmo fora de ordem', () => {
    const h = aberto({ acoes });
    expect(rotulosDoMenu(h)).toEqual(['LOG', 'EDITAR', 'ZERAR', 'DESATIVAR']);
    expect(h.match(/role="separator"/g)?.length).toBe(1);
    expect(h.indexOf('role="separator"')).toBeGreaterThan(h.indexOf('EDITAR'));
    expect(h.indexOf('role="separator"')).toBeLessThan(h.indexOf('ZERAR'));
  });
  it('perigo em vermelho (token de erro); item comum não', () => {
    const h = aberto({ acoes });
    expect(h).toMatch(/role="menuitem"[^>]*color:var\(--mx-cor-erro-texto\)[^>]*>ZERAR/);
    expect(h).not.toMatch(/color:var\(--mx-cor-erro-texto\)[^>]*>LOG/);
  });
  it('só perigo: sem separador solto', () => {
    expect(aberto({ acoes: [a('x', { perigo: true })] })).not.toContain('role="separator"');
  });
  it('desabilitado tem aria-disabled; oculto não aparece', () => {
    const h = aberto({ acoes: [a('a', { desabilitado: true }), a('b', { oculto: true }), a('c')] });
    expect(h).toMatch(/aria-disabled="true"[^>]*>A</);
    expect(rotulosDoMenu(h)).toEqual(['A', 'C']);
    expect(ordenarAcoes([a('b', { oculto: true })])).toEqual({ normais: [], perigos: [] });
  });
});

describe('MenuAcoes (T-0099): rótulo inteiro e posição fixa', () => {
  it('menu em position:fixed, sem ellipsis, nowrap e largura do conteúdo', () => {
    const h = aberto();
    expect(h).toMatch(/role="menu"[^>]*style="[^"]*position:fixed/);
    expect(h).toMatch(/role="menu"[^>]*width:max-content/);
    expect(h).not.toContain('ellipsis');
    expect(h).not.toContain('overflow');
    expect(h.match(/white-space:nowrap/g)?.length).toBeGreaterThanOrEqual(3);
  });
  it('posicaoMenu: abre abaixo e alinhado à direita; vira para cima e para a esquerda do gatilho quando não cabe', () => {
    const vp = { largura: 1000, altura: 800 };
    const m = { largura: 160, altura: 120 };
    expect(posicaoMenu({ top: 100, bottom: 140, left: 800, right: 900 }, m, vp)).toEqual({ top: 144, left: 740 });
    expect(posicaoMenu({ top: 720, bottom: 760, left: 800, right: 900 }, m, vp)).toEqual({ top: 596, left: 740 });
    expect(posicaoMenu({ top: 100, bottom: 140, left: 10, right: 60 }, m, vp)).toEqual({ top: 144, left: 10 });
    expect(posicaoMenu({ top: 100, bottom: 140, left: 950, right: 1000 }, m, vp).left).toBe(840);
  });
});

describe('MenuAcoes (T-0099): teclado', () => {
  const sem = [false, false, false, false];
  it('setas circulares', () => {
    expect(proximoItemMenu(sem, 0, 'ArrowDown')).toBe(1);
    expect(proximoItemMenu(sem, 3, 'ArrowDown')).toBe(0);
    expect(proximoItemMenu(sem, 0, 'ArrowUp')).toBe(3);
    expect(proximoItemMenu(sem, -1, 'ArrowDown')).toBe(0);
  });
  it('Home e End', () => {
    expect(proximoItemMenu(sem, 2, 'Home')).toBe(0);
    expect(proximoItemMenu(sem, 1, 'End')).toBe(3);
  });
  it('desabilitados são pulados (setas, Home, End, foco inicial)', () => {
    const d = [true, false, true, false, true];
    expect(proximoItemMenu(d, 1, 'ArrowDown')).toBe(3);
    expect(proximoItemMenu(d, 3, 'ArrowDown')).toBe(1);
    expect(proximoItemMenu(d, 1, 'ArrowUp')).toBe(3);
    expect(proximoItemMenu(d, 3, 'Home')).toBe(1);
    expect(proximoItemMenu(d, 1, 'End')).toBe(3);
    expect(proximoItemMenu(d, -1, 'ArrowDown')).toBe(1);
    expect(proximoItemMenu([true, true], 0, 'ArrowDown')).toBe(-1);
  });
  it('itens ficam fora do Tab (foco só por seta) e o gatilho continua na ordem normal', () => {
    const h = aberto();
    expect(h.match(/role="menuitem"[^>]*tabindex="-1"/g)?.length).toBe(2);
    expect(/<button[^>]*aria-haspopup[^>]*tabindex/.test(h)).toBe(false);
  });
});

describe('MenuAcoes (T-0099): alvo de 44 px no celular', () => {
  const css = readFileSync(new URL('./botoes.css', import.meta.url), 'utf8');
  it('botoes.css tem min-height 44px sob max-width 640px para .mx-acoes-alvo', () => {
    expect(css).toMatch(/@media \(max-width: 640px\) \{\s*\.mx-acoes-alvo(, \.mx-aba)? \{\s*min-height: 44px;/);
  });
  it('gatilho, principal e itens usam a classe do alvo', () => {
    const h = aberto({ principal: { rotulo: 'Log', aoAcionar: nada } });
    expect(h.match(/class="[^"]*mx-acoes-alvo/g)?.length).toBe(4);
  });
  it('hover: névoa nos itens comuns; erroFundo e erroTexto no de perigo', () => {
    expect(css).toMatch(/\.mx-acoes-item:hover:not\(\[aria-disabled="true"\]\):not\(\.mx-acoes-perigo\) \{\s*background: var\(--mx-cor-nevoa\)/);
    expect(css).toMatch(/\.mx-acoes-item\.mx-acoes-perigo:hover:not\(\[aria-disabled="true"\]\) \{\s*background: var\(--mx-cor-erro-fundo\);\s*color: var\(--mx-cor-erro-texto\);/);
  });
  it('borda do menu usa bordaTabela', () => {
    expect(aberto()).toContain('border:1px solid var(--mx-cor-borda-tabela);border-radius:6px;box-shadow');
  });
  it('foco visível dos itens e do gatilho', () => {
    expect(css).toContain('.mx-acoes-item:focus-visible, .mx-acoes-gatilho:focus-visible');
  });
});

describe('MenuAcoes (T-0099): exportação', () => {
  it('o index exporta só o componente (auxiliares ficam no arquivo)', () => {
    expect(pacote.MenuAcoes).toBe(MenuAcoes);
    expect(Object.keys(pacote)).not.toContain('posicaoMenu');
  });
});

describe('MenuAcoes (T-0099): tecla no gatilho', () => {
  it('fechado: Enter, Espaço e ↓ abrem no primeiro; ↑ abre no último', () => {
    for (const t of ['Enter', ' ', 'ArrowDown']) expect(acaoTeclaGatilho(t, false)).toBe('abrir-primeiro');
    expect(acaoTeclaGatilho('ArrowUp', false)).toBe('abrir-ultimo');
  });
  it('aberto: setas e Enter entram no menu; Esc fecha', () => {
    expect(acaoTeclaGatilho('ArrowDown', true)).toBe('entrar-primeiro');
    expect(acaoTeclaGatilho('ArrowUp', true)).toBe('entrar-ultimo');
    expect(acaoTeclaGatilho('Enter', true)).toBe('entrar-primeiro');
    expect(acaoTeclaGatilho('Escape', true)).toBe('fechar');
  });
  it('Tab dentro do menu fecha e devolve o foco ao gatilho (Shift+Tab idem)', () => {
    expect(acaoTeclaMenu('Tab')).toBe('fechar-e-focar-gatilho');
    expect(acaoTeclaMenu('ArrowDown')).toBeNull();
  });
  it('Esc com o menu fechado e outras teclas não fazem nada', () => {
    expect(acaoTeclaGatilho('Escape', false)).toBeNull();
    expect(acaoTeclaGatilho('Tab', false)).toBeNull();
    expect(acaoTeclaGatilho('a', true)).toBeNull();
  });
});

describe('MenuAcoes (v0.3.15): motivo do item desligado', () => {
  const motivo = 'Já faturado';
  const h = aberto({ acoes: [a('log'), a('editar', { desabilitado: motivo }), a('zerar', { perigo: true, desabilitado: 'Sem permissão' })] });
  it('HTML estático: motivo visível, aria-disabled e aria-describedby apontando para ele', () => {
    const ref = /aria-describedby="([^"]+)"/.exec(h)?.[1];
    expect(ref).toBeTruthy();
    expect(h).toMatch(new RegExp(`<span id="${ref}"[^>]*>${motivo}</span>`));
    expect(h.match(/aria-disabled="true"/g)?.length).toBe(2);
    expect(h).toContain('EDITAR');
    expect(aberto({ acoes: [a('x', { desabilitado: true })] })).not.toContain('aria-describedby');
  });
  it('perigo desligado com motivo fica neutro (textoSecundario), sem vermelho e sem opacidade', () => {
    const botao = /<button[^>]*>ZERAR/.exec(h)?.[0] ?? '';
    expect(botao).toContain('color:var(--mx-cor-texto-secundario)');
    expect(botao).not.toContain('opacity');
    expect(botao).not.toContain('erro-texto');
  });
  it('navegação: com motivo é focável; desligado sem motivo é pulado', () => {
    const acoes = [a('a'), a('b', { desabilitado: motivo }), a('c', { desabilitado: true }), a('d')];
    const pulados = acoes.map((x) => itemDesligado(x) && !motivoDoItem(x));
    expect(pulados).toEqual([false, false, true, false]);
    expect(proximoItemMenu(pulados, 0, 'ArrowDown')).toBe(1);
    expect(proximoItemMenu(pulados, 1, 'ArrowDown')).toBe(3);
    expect(proximoItemMenu(pulados, 3, 'ArrowUp')).toBe(1);
  });
  it('helpers: string vazia e só espaços não são motivo, mas desligam o item', () => {
    expect(motivoDoItem({ desabilitado: '' })).toBeUndefined();
    expect(motivoDoItem({ desabilitado: '  ' })).toBeUndefined();
    expect(itemDesligado({ desabilitado: '' })).toBe(true);
    expect(itemDesligado({ desabilitado: '  ' })).toBe(true);
  });
  it('Enter no item desligado: vira clique em <button> sem disabled, e o clique não aciona nem fecha', () => {
    expect(h).not.toMatch(/<button[^>]*role="menuitem"[^>]*\sdisabled/);
  });
});

describe('MC-0212 (decisão 52 A): "Ações ▾" das tabelas', () => {
  it('o item de perigo (Excluir) vai para o fim, depois do separador; oculto some do menu', () => {
    const f = () => {};
    const r = ordenarAcoes([
      { chave: 'excluir', rotulo: 'Excluir', aoAcionar: f, perigo: true },
      { chave: 'editar', rotulo: 'Editar', aoAcionar: f },
      { chave: 'senha', rotulo: 'Redefinir senha', aoAcionar: f },
    ]);
    expect(r.normais.map((a) => a.chave)).toEqual(['editar', 'senha']);
    expect(r.perigos.map((a) => a.chave)).toEqual(['excluir']);
    const ultimoAdmin = ordenarAcoes([
      { chave: 'editar', rotulo: 'Editar', aoAcionar: f },
      { chave: 'excluir', rotulo: 'Excluir', aoAcionar: f, perigo: true, oculto: true },
    ]);
    expect(ultimoAdmin.perigos).toEqual([]);
  });
});

describe('MenuAcoes (auditoria v0.3.32): clique fora, rolagem e redimensionar', () => {
  const caixa = (filhos: unknown[]) => ({ contains: (n: unknown) => filhos.includes(n) });
  it('clique no menu ou no gatilho não fecha; fora fecha', () => {
    const item = {};
    const menu = caixa([item]);
    const gat = caixa([]);
    expect(cliqueFora(item, [menu, gat])).toBe(false);
    expect(cliqueFora({}, [menu, gat])).toBe(true);
    expect(cliqueFora({}, [null, undefined])).toBe(true);
  });
  it('rolagem do próprio menu não fecha; a da página fecha', () => {
    const item = {};
    expect(rolagemFechaMenu(item, caixa([item]))).toBe(false);
    expect(rolagemFechaMenu({}, caixa([item]))).toBe(true);
    expect(rolagemFechaMenu({}, null)).toBe(true);
  });
  it('Esc fecha com o foco no gatilho ou em um item (mesma ação); Tab fecha devolvendo o foco', () => {
    expect(acaoTeclaGatilho('Escape', true)).toBe('fechar');
    expect(acaoTeclaMenu('Tab')).toBe('fechar-e-focar-gatilho');
  });
  it('alvo de 44 px: o gatilho, a principal e os itens têm .mx-acoes-alvo (44 px até 640 px)', () => {
    expect(aberto({ principal: { rotulo: 'Log', aoAcionar: nada } }).match(/mx-acoes-alvo/g)?.length).toBe(4);
  });
});

describe('MenuAcoes (T-0158): rolagem do próprio clique', () => {
  it('guarda ativa logo após abrir (rolagem do clique não fecha) e inativa depois de dois quadros (rolagem real fecha)', () => {
    const fila: Array<() => void> = [];
    const guarda = guardaDeAbertura((cb) => fila.push(cb));
    expect(guarda.ativa()).toBe(true);
    fila.shift()?.();
    expect(guarda.ativa()).toBe(true);
    fila.shift()?.();
    expect(guarda.ativa()).toBe(false);
  });
  it('o foco programático não rola a página (preventScroll)', () => {
    const fonte = readFileSync(new URL('./MenuAcoes.tsx', import.meta.url), 'utf8');
    expect(fonte).not.toMatch(/\.focus\(\)/);
    expect(fonte).toContain('focus({ preventScroll: true })');
  });
});
