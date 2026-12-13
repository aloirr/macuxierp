import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { gerarCssBotoes } from './estilos.js';
import * as pacote from './index.js';
import { PainelNotificacoes, Sino, direitaPainelCelular, estadoPainel, ligarFechamento, moverFoco, rotuloSino, type ItemNotificacao } from './Sino.js';
import { RodapeLegal } from './RodapeLegal.js';
import { linkExterno } from './linkExterno.js';
import { aliasCores, cores } from './tokens.js';

const luz = (hex: string): number => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
};
const contraste = (a: string, b: string): number => {
  const [x, y] = [luz(a), luz(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
const misturar = (fg: string, bg: string, alfa: number): string => {
  const hex = [1, 3, 5].map((i) => {
    const f = parseInt(fg.slice(i, i + 2), 16);
    const b = parseInt(bg.slice(i, i + 2), 16);
    return Math.round(f * alfa + b * (1 - alfa)).toString(16).padStart(2, '0');
  });
  return `#${hex.join('')}`;
};

const item = (id: string, extra: Partial<ItemNotificacao> = {}): ItemNotificacao => ({ id, tipo: 'aviso', titulo: `Título ${id}`, texto: `Texto ${id}`, link: null, publicado_em: '2026-11-30T12:00:00Z', lida: false, quando: 'há 2 h', ...extra });
const nada = () => {};
const sino = (p: Partial<Parameters<typeof Sino>[0]> = {}) => renderToStaticMarkup(<Sino naoLidas={3} aberto={false} aoAbrir={nada} aoFechar={nada} itens={[item('a')]} hrefVerTodas="/notificacoes" {...p} />);

describe('Sino (T-0153): rótulo e ponto', () => {
  it('aria-label com singular, plural e zero', () => {
    expect(rotuloSino(3)).toBe('Notificações, 3 não lidas');
    expect(rotuloSino(1)).toBe('Notificações, 1 não lida');
    expect(rotuloSino(0)).toBe('Notificações, nenhuma não lida');
    expect(rotuloSino(-2)).toBe('Notificações, nenhuma não lida');
    expect(sino({ naoLidas: 1 })).toContain('aria-label="Notificações, 1 não lida"');
  });
  it('ponto só com não lidas, sem número visível', () => {
    const h = sino();
    expect(h).toContain('mx-sino-ponto');
    expect(h).not.toMatch(/>\s*3\s*</);
    expect(sino({ naoLidas: 0 })).not.toContain('mx-sino-ponto');
  });
  it('fechado: sem painel, aria-expanded false e haspopup dialog', () => {
    const h = sino();
    expect(h).toContain('aria-expanded="false"');
    expect(h).toContain('aria-haspopup="dialog"');
    expect(h).not.toContain('role="dialog"');
  });
  it('aberto: painel role=dialog com aria-labelledby apontando para o título, sem abas', () => {
    const h = sino({ aberto: true });
    const alvo = /aria-labelledby="([^"]+)"/.exec(h)?.[1];
    expect(h).toContain('role="dialog"');
    expect(h).toContain(`id="${alvo}"`);
    expect(h).not.toContain('role="tab"');
    expect(h).toContain('aria-expanded="true"');
  });
});

describe('Painel: itens, estados e rodapé', () => {
  const painel = (p: Partial<Parameters<typeof PainelNotificacoes>[0]> = {}) => renderToStaticMarkup(<PainelNotificacoes itens={[]} hrefVerTodas="/notificacoes" {...p} />);
  it('não lida: ponto e título em negrito (data-lida="nao"); lida: sem ponto', () => {
    const h = painel({ itens: [item('a'), item('b', { lida: true })] });
    expect(h.match(/mx-notif-ponto/g)?.length).toBe(1);
    expect(h).toContain('data-lida="nao"');
    expect(h).toContain('data-lida="sim"');
    expect(h).toContain('(não lida)');
    expect(gerarCssBotoes()).toMatch(/\.mx-notif-titulo\[data-lida="nao"\] \{\n {2}font-weight: var\(--mx-peso-titulo\);/);
  });
  it('mostra título, texto e data pronta; ícone de linha por tipo (svg), sem emoji', () => {
    const h = painel({ itens: (['lancamento', 'versao', 'aviso'] as const).map((t, i) => item(String(i), { tipo: t })) });
    expect(h).toContain('Título 0');
    expect(h).toContain('Texto 1');
    expect(h).toContain('há 2 h');
    expect(h.match(/<svg/g)?.length).toBe(3);
    expect(h).not.toMatch(/\p{Extended_Pictographic}/u);
  });
  it('item com link vira <a>; https abre em nova aba com rel=noopener; interno não', () => {
    const h = painel({ itens: [item('a', { link: '/apps' }), item('b', { link: 'https://x.com/v' }), item('c')] });
    expect(h).toMatch(/<a class="mx-notif-item" href="\/apps">/);
    expect(h).toMatch(/href="https:\/\/x\.com\/v" target="_blank" rel="noopener"/);
    expect(h.match(/<button type="button" class="mx-notif-item"/g)?.length).toBe(1);
    expect(linkExterno('https://a.b')).toBe(true);
    expect(linkExterno('/a')).toBe(false);
    expect(linkExterno(null)).toBe(false);
  });
  it('estados: vazio, carregando e lista', () => {
    expect(painel()).toContain('Nenhuma notificação');
    expect(painel({ carregando: true, itens: [item('a')] })).toContain('Carregando…');
    expect(estadoPainel(true, 0)).toBe('carregando');
    expect(estadoPainel(false, 0)).toBe('vazio');
    expect(estadoPainel(undefined, 2)).toBe('lista');
  });
  it('rodapé do painel: "Ver todas" e "Marcar todas como lidas" juntos, na mesma barra', () => {
    const h = painel({ itens: [item('a')], aoMarcarTodas: nada });
    const barra = /<div class="mx-notif-rodape">([\s\S]*)<\/div>$/.exec(h)?.[1] ?? '';
    expect(barra).toContain('href="/notificacoes"');
    expect(barra).toContain('Ver todas');
    expect(barra).toContain('Marcar todas como lidas');
    expect(barra).not.toContain('disabled');
  });
  it('"Marcar todas" desligado sem não lidas ou sem callback', () => {
    expect(painel({ itens: [item('a', { lida: true })], aoMarcarTodas: nada })).toContain('disabled');
    expect(painel({ itens: [item('a')] })).toContain('disabled');
  });
});

describe('Foco, Esc e clique fora', () => {
  const alvoFalso = () => {
    const ouvintes = new Map<string, (e: { key?: string; target?: unknown }) => void>();
    return {
      addEventListener: vi.fn((t: string, f: (e: { key?: string; target?: unknown }) => void) => void ouvintes.set(t, f)),
      removeEventListener: vi.fn((t: string) => void ouvintes.delete(t)),
      dispara: (t: string, e: { key?: string; target?: unknown }) => ouvintes.get(t)?.(e),
      ouvintes,
    };
  };
  it('foco entra no painel ao abrir e volta ao sino ao fechar; na carga fechada não toma o foco', () => {
    const painel = { focus: vi.fn() };
    const botao = { focus: vi.fn() };
    expect(moverFoco(false, false, painel, botao)).toBe(false);
    expect(botao.focus).not.toHaveBeenCalled();
    expect(moverFoco(true, false, painel, botao)).toBe(true);
    expect(painel.focus).toHaveBeenCalledTimes(1);
    expect(moverFoco(false, true, painel, botao)).toBe(false);
    expect(botao.focus).toHaveBeenCalledTimes(1);
  });
  it('Esc fecha; outra tecla não', () => {
    const doc = alvoFalso();
    const fechar = vi.fn();
    ligarFechamento(doc, { contains: () => true }, fechar);
    doc.dispara('keydown', { key: 'Tab' });
    expect(fechar).not.toHaveBeenCalled();
    doc.dispara('keydown', { key: 'Escape' });
    expect(fechar).toHaveBeenCalledTimes(1);
  });
  it('clique fora fecha; clique dentro (sino ou painel) não; desligar remove os ouvintes', () => {
    const doc = alvoFalso();
    const fechar = vi.fn();
    const dentro = { x: 1 };
    const desligar = ligarFechamento(doc, { contains: (n) => n === dentro }, fechar);
    doc.dispara('mousedown', { target: dentro });
    expect(fechar).not.toHaveBeenCalled();
    doc.dispara('mousedown', { target: { x: 2 } });
    expect(fechar).toHaveBeenCalledTimes(1);
    desligar();
    expect(doc.ouvintes.size).toBe(0);
  });
});

describe('RodapeLegal (T-0153, RODAPE aprovado)', () => {
  const rodape = (p: Partial<Parameters<typeof RodapeLegal>[0]> = {}) => renderToStaticMarkup(<RodapeLegal urlTermos="https://macuxi.com.br/termos" urlPrivacidade="/privacidade" ano={2026} produto="Macuxi ERP" versao="0.3.46" {...p} />);
  it('landmark único e os 4 itens na ordem, sem repetir "Macuxi" quando o produto já traz o nome', () => {
    const h = rodape();
    expect(h).toMatch(/^<footer role="contentinfo"/);
    const texto = h.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
    expect(texto).toBe('Termos de uso · Política de privacidade · © 2026 · Macuxi ERP v0.3.46');
  });
  it('mantém "© <ano> Macuxi" quando o produto não contém "Macuxi"', () => {
    const h = rodape({ produto: 'Portal Parceiro', versao: '1.0.0' });
    const texto = h.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
    expect(texto).toBe('Termos de uso · Política de privacidade · © 2026 Macuxi · Portal Parceiro v1.0.0');
  });
  it('links corretos; externo em nova aba com rel=noopener, interno não', () => {
    const h = rodape();
    expect(h).toMatch(/href="https:\/\/macuxi\.com\.br\/termos" target="_blank" rel="noopener"/);
    expect(h).toMatch(/<a class="mx-rodape-link" href="\/privacidade">/);
  });
  it('sem versão mostra só o produto, nunca "v" solto (Y5); com "v" na entrada não duplica', () => {
    for (const versao of [undefined, '', '   ']) {
      const texto = rodape({ versao }).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
      expect(texto).toBe('Termos de uso · Política de privacidade · © 2026 · Macuxi ERP');
    }
    const comV = rodape({ versao: 'v0.3.46' }).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
    expect(comV).toBe('Termos de uso · Política de privacidade · © 2026 · Macuxi ERP v0.3.46');
  });
  it('renderiza no servidor: não importa arquivo "use client" (500 com URLs legais)', () => {
    for (const arq of ['RodapeLegal.tsx', 'linkExterno.ts']) {
      const fonte = readFileSync(new URL(`./${arq}`, import.meta.url), 'utf8');
      expect(fonte).not.toMatch(/^['"]use client['"]/m);
      for (const [, de] of fonte.matchAll(/from\s+'(\.[^']+)'/g)) {
        const alvo = (de ?? '').replace(/\.js$/, '');
        const ts = ['.tsx', '.ts'].map((e) => new URL(`${alvo}${e}`, new URL('./' + arq, import.meta.url))).find((u) => { try { readFileSync(u); return true; } catch { return false; } });
        if (ts) expect(readFileSync(ts, 'utf8')).not.toMatch(/^['"]use client['"]/m);
      }
    }
    expect(readFileSync(new URL('./RodapeLegal.tsx', import.meta.url), 'utf8')).not.toMatch(/from '\.\/Sino/);
  });
  it('só termos: sem separador interno nem link de privacidade', () => {
    const h = rodape({ urlPrivacidade: undefined });
    const texto = h.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
    expect(texto).toBe('Termos de uso · © 2026 · Macuxi ERP v0.3.46');
    expect(h).not.toMatch(/mx-rodape-sep-link/);
    expect(h).not.toMatch(/rivacidade/);
  });
  it('só privacidade (termos vazio conta como ausente)', () => {
    const h = rodape({ urlTermos: '' });
    const texto = h.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
    expect(texto).toBe('Política de privacidade · © 2026 · Macuxi ERP v0.3.46');
    expect(h).not.toMatch(/mx-rodape-sep-link/);
    expect(h).not.toMatch(/Termos/);
  });
  it('nenhum: só © e produto, sem link nem separador sobrando', () => {
    const h = rodape({ urlTermos: undefined, urlPrivacidade: '' });
    const texto = h.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
    expect(texto).toBe('© 2026 · Macuxi ERP v0.3.46');
    expect(h).not.toMatch(/<a /);
    expect(h).not.toMatch(/mx-rodape-links|mx-rodape-sep-grupo|mx-rodape-sep-link/);
    expect(h.match(/ · /g)?.length).toBe(1);
  });
  it('separadores aria-hidden', () => {
    const h = rodape();
    expect(h.match(/mx-rodape-sep[^>]*aria-hidden="true"/g)?.length).toBe(3);
  });
});

describe('direitaPainelCelular (T-0154)', () => {
  it('margem de 4vw à direita', () => {
    expect(direitaPainelCelular(310, 390)).toBe(-64);
    expect(direitaPainelCelular(390, 390)).toBe(16);
    expect(direitaPainelCelular(1366, 1366)).toBe(55);
  });
});

describe('CSS e pacote', () => {
  const css = gerarCssBotoes();
  it('botoes.css igual ao gerado, com sino 48×48 raio 12, ponto de 12 px, balão de 92vw e 70 vh e rodapé em 2 linhas no celular', () => {
    expect(readFileSync(new URL('./botoes.css', import.meta.url), 'utf8')).toBe(css);
    expect(css).toMatch(/\.mx-sino \{[^}]*width: 48px;\s*height: 48px;[^}]*border-radius: 12px;/);
    expect(css).toMatch(/\.mx-sino-ponto \{[^}]*width: 12px;\s*height: 12px;[^}]*var\(--mx-cor-sol-claro\)/);
    const cel = css.slice(css.indexOf('@media (max-width: 640px)', css.indexOf('.mx-rodape-link:focus-visible')));
    const regra = cel.match(/\.mx-notif-painel \{[^}]*\}/)![0];
    expect(regra).toMatch(/right: var\(--mx-notif-direita, 0px\);/);
    expect(regra).toMatch(/width: 92vw;/);
    expect(regra).not.toMatch(/position: fixed|bottom: 0/);
    expect(css).toMatch(/@supports \(height: 100dvh\)[\s\S]*max-height: 70dvh;/);
    expect(css).not.toMatch(/80vh|80dvh/);
    expect(css.match(/\.mx-notif-painel \{[^}]*\}/)![0]).toMatch(/position: absolute;[^}]*right: 0;/);
    expect(css).toMatch(/\.mx-rodape-link \{\n\s+display: inline-flex;[^}]*min-height: 44px;/);
  });
  it('vidro fosco (T-0163): backdrop-filter com prefixo, @supports com fallback opaco, sem linha grossa azul no título', () => {
    const base = css.match(/\.mx-notif-painel \{[^}]*\}/)![0];
    expect(base).toMatch(/background: var\(--mx-vidro-fundo-opaco\);/);
    expect(base).not.toMatch(/backdrop-filter/);
    const sup = css.match(/@supports \(backdrop-filter: blur\(1px\)\) or \(-webkit-backdrop-filter: blur\(1px\)\) \{[\s\S]*?\n\}\n/)![0];
    expect(sup).toMatch(/background: var\(--mx-vidro-fundo\);/);
    expect(sup).toMatch(/-webkit-backdrop-filter: blur\(var\(--mx-vidro-blur\)\)/);
    expect(sup).toMatch(/\n\s+backdrop-filter: blur\(var\(--mx-vidro-blur\)\)/);
    const cab = css.match(/\.mx-notif-cab \{[^}]*\}/)![0];
    expect(cab).not.toMatch(/border-bottom: 2px/);
    expect(cab).toMatch(/border-bottom: 1px solid var\(--mx-vidro-linha\);/);
    expect(css.match(/\.mx-notif-item \{[^}]*\}/)![0]).toMatch(/text-decoration: none;/);
    expect(css).toMatch(/\.mx-notif-icone svg \{\n\s+width: 16px;\n\s+height: 16px;/);
    expect(css).toMatch(/\.mx-notif-ponto \{[^}]*width: 6px;\s*height: 6px;/);
    expect(css.match(/\.mx-notif-quando \{[^}]*\}/)![0]).toMatch(/color: var\(--mx-cor-texto-secundario\);/);
  });
  it('rodapé do painel lado a lado como links discretos, com 44 px no celular', () => {
    const r = css.match(/\.mx-notif-rodape \{[^}]*\}/)![0];
    expect(r).toMatch(/display: flex;/);
    expect(r).not.toMatch(/flex-direction: column/);
    const l = css.match(/\.mx-notif-rodape \.mx-botao-secundario \{[^}]*\}/)![0];
    expect(l).toMatch(/border: 0;/);
    expect(l).toMatch(/background: transparent;/);
    expect(css).toMatch(/\.mx-notif-item, \.mx-notif-rodape \.mx-botao-secundario \{\n\s+min-height: 44px;/);
  });
  it('ícone do item com 16 px', () => {
    expect(renderToStaticMarkup(<PainelNotificacoes itens={[item('a')]} hrefVerTodas="/n" />)).toMatch(/<svg[^>]*width="16" height="16"/);
  });
  it('rodapé em Azul noite (#1E3350), claroNaFaixa (#C9CED5), links brancos, foco escuro e contraste WCAG >= 4,5:1', () => {
    const rod = css.match(/\.mx-rodape \{[^}]*\}/)![0];
    expect(rod).toMatch(/position: sticky;/);
    expect(rod).toMatch(/bottom: 0;/);
    expect(rod).toMatch(/z-index: 35;/);
    expect(rod).toMatch(/width: 100%;/);
    // ACH-3B-02: min-height usa o piso base (44 px) e não var(--mx-altura-rodape-legal), permitindo ResizeObserver encolher/crescer sem loop.
    expect(rod).toMatch(/min-height: 44px;/);
    expect(rod).not.toMatch(/min-height: var\(--mx-altura-rodape-legal\)/);
    expect(rod).toMatch(/box-sizing: border-box;/);
    expect(rod).toMatch(/background: var\(--mx-cor-azul-noite\);/);
    expect(rod).toMatch(/color: var\(--mx-cor-claro-na-faixa\);/);
    expect(rod).toMatch(/border-top: 1px solid var\(--mx-rodape-borda\);/);
    expect(rod).toMatch(/box-shadow: var\(--mx-sombra-rodape-legal\);/);
    expect(rod).toMatch(/padding-bottom: max\(12px, env\(safe-area-inset-bottom\)\);/);
    const link = css.match(/\.mx-rodape-link \{[^}]*\}/)![0];
    expect(link).toMatch(/color: var\(--mx-cor-branco\);/);
    expect(link).toMatch(/text-decoration: underline;/);
    const hover = css.match(/\.mx-rodape-link:hover \{[^}]*\}/)![0];
    expect(hover).toMatch(/color: var\(--mx-cor-branco\);/);
    expect(hover).toMatch(/opacity: 0\.9;/);
    const foco = css.match(/\.mx-rodape-link:focus-visible \{[^}]*\}/)![0];
    expect(foco).toMatch(/outline: 2px solid var\(--mx-cor-branco\);/);
    expect(foco).toMatch(/outline-offset: 2px;/);
    const claroHex = cores[aliasCores.claroNaFaixa];
    expect(claroHex).toBe('#C9CED5');
    expect(contraste(claroHex, cores.azulNoite)).toBeGreaterThanOrEqual(8);
    expect(contraste(cores.branco, cores.azulNoite)).toBeGreaterThanOrEqual(12.7);
    expect(contraste(misturar(cores.branco, cores.azulNoite, 0.9), cores.azulNoite)).toBeGreaterThanOrEqual(4.5);
  });
  it('Tabela Padrão Modelo 1 no botoes.css (T-0174): cabeçalho Azul Noite branco, zebra e hover com filete Sol', () => {
    const th = css.match(/\.mx-tabela thead th \{[^}]*\}/)![0];
    expect(th).toMatch(/background: var\(--mx-cor-azul-noite\);/);
    expect(th).toMatch(/color: var\(--mx-cor-branco\);/);
    expect(th).toMatch(/font-size: var\(--mx-tamanho-micro\);/);
    expect(th).toMatch(/letter-spacing: \.05em;/);
    expect(th).toMatch(/border-bottom: 0;/);
    expect(css).toContain('.mx-tabela thead th button, .mx-tabela thead th a {\n  color: var(--mx-cor-branco);\n}');
    expect(css).toContain('.mx-tabela tbody tr:hover {\n  background: var(--mx-cor-linha-hover);\n}');
    expect(css).toContain('.mx-tabela tbody tr:hover td:first-child {\n  box-shadow: inset 3px 0 0 var(--mx-cor-sol-laranja);\n}');
  });
  it('sem cor literal nas regras novas', () => {
    expect(css.slice(css.indexOf('.mx-sino-caixa'))).not.toMatch(/#[0-9A-Fa-f]{3,8}\b/);
  });
  it('V2: IconeSino usa SVG oficial sem emoji', () => {
    const h = renderToStaticMarkup(<Sino naoLidas={0} aberto={false} itens={[]} hrefVerTodas="/notificacoes" aoAbrir={() => {}} aoFechar={() => {}} />);
    expect(h).toContain('<svg');
    expect(h).not.toContain('🔔');
  });
  it('exportado pelo index', () => {
    expect(pacote.Sino).toBe(Sino);
    expect(pacote.PainelNotificacoes).toBe(PainelNotificacoes);
    expect(pacote.RodapeLegal).toBe(RodapeLegal);
  });
});
