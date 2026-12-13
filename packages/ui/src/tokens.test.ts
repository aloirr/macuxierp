import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { aliasCores, camadas, cores, escala, fontes, gerarCss, grade, janela, letras, medidas, menuLateral, papeis, pesos, rodapeLegal, variaveisCss, vidro } from './tokens.js';

const css = readFileSync(new URL('./tokens.css', import.meta.url), 'utf8');

describe('tokens da marca', () => {
  it('toda cor é hex de 6 dígitos', () => {
    for (const v of Object.values(cores)) expect(v).toMatch(/^#[0-9A-F]{6}$/);
  });
  it('valores do manual', () => {
    expect(cores).toMatchObject({
      nevoa: '#ECEEF1',
      bordaTabela: '#DFE2E6',
      bordaCinza: '#C9CED5',
      bordaCampo: '#7A8593',
      azulClaro: '#9AA3B0',
      azulNoite: '#1E3350',
      solLaranja: '#C2540A',
      grafite: '#16202A',
      grafiteMenu: '#2B3743',
      verdeSucesso: '#1D6B4F',
      azulMedio: '#5B7FA6',
      graficoOutros: '#8B96A3',
      ativoFundo: '#E2F1EA',
      erroTexto: '#A8261B',
      erroFundo: '#FDE8E6',
      avisoTexto: '#7A4F00',
      avisoFundo: '#FFF1D6',
    });
  });
  it('sem cor duplicada: valor repetido só por alias', () => {
    const valores = Object.values(cores);
    expect(new Set(valores).size).toBe(valores.length);
    expect(aliasCores).toEqual({
      ativoTexto: 'verdeSucesso',
      inativoFundo: 'nevoa',
      linhaSuave: 'nevoa',
      graficoSerieCinza: 'textoSecundario',
      rotuloDestaque: 'azulNoite',
      claroNaFaixa: 'bordaCinza',
    });
  });
  it('bordaCampo (#232): borda de componente com token próprio; bordaCinza não muda', () => {
    expect(cores.bordaCampo).toBe('#7A8593');
    expect(cores.bordaCinza).toBe('#C9CED5');
    expect(css).toContain('--mx-cor-borda-campo: #7A8593;');
  });
  it('campo obrigatório (T-0242): fundo #FFF8EB e borda #A47838 com tokens próprios no CSS', () => {
    expect(cores.campoObrigatorioFundo).toBe('#FFF8EB');
    expect(cores.campoObrigatorioBorda).toBe('#A47838');
    expect(css).toContain('--mx-cor-campo-obrigatorio-fundo: #FFF8EB;');
    expect(css).toContain('--mx-cor-campo-obrigatorio-borda: #A47838;');
  });
  it('fontes sem @font-face e números tabulares', () => {
    expect(fontes.texto).toBe('system-ui, "Segoe UI", Roboto, -apple-system, sans-serif');
    expect(fontes.codigo).toBe('ui-monospace, "Cascadia Mono", "Roboto Mono", monospace');
    expect(fontes.numeros).toBe('tabular-nums');
    expect(css).not.toContain('@font-face');
  });
  it('escala 12, 13, 15, 17, 20, 24 e pesos 400, 500, 600, 700', () => {
    expect(Object.values(escala)).toEqual([12, 13, 15, 17, 20, 24]);
    expect(Object.values(pesos)).toEqual([400, 500, 700, 600, 600, 600, 600, 600, 600, 700]);
    const v = variaveisCss();
    expect(v['--mx-tamanho-titulo-cartao']).toBe('var(--mx-tamanho-pequeno)');
    expect(v['--mx-tamanho-titulo-dialogo']).toBe('var(--mx-tamanho-grande)');
    expect(v['--mx-tamanho-h1']).toBe('var(--mx-tamanho-grande)');
    expect(v['--mx-tamanho-rotulo-menu']).toBe('var(--mx-tamanho-micro)');
    expect(v['--mx-tamanho-titulo-grupo']).toBe(v['--mx-tamanho-rotulo-menu']);
    expect(v['--mx-tamanho-selo']).toBe('var(--mx-tamanho-micro)');
  });
  it('telas horizontais (R-20261127-110345): grade', () => {
    expect(grade).toEqual({ cartaoMinimo: 280 });
    const v = variaveisCss();
    expect(v['--mx-grade-cartao-minimo']).toBe('280px');
  });
  it('hierarquia (R-20261127-110345): rótulo em destaque e diferente do valor', () => {
    const v = variaveisCss();
    expect(v['--mx-cor-rotulo-destaque']).toBe('var(--mx-cor-azul-noite)');
    expect(v['--mx-tamanho-rotulo-dado']).toBe('var(--mx-tamanho-micro)');
    expect(pesos.rotuloDado).toBeGreaterThan(pesos.normal);
  });
  it('menos é mais (decisões 40, 44 A e 45): medidas únicas, zebra e papéis', () => {
    expect(medidas).toEqual({ alturaCampo: 34, alturaLinhaTabela: 36, cantoCartao: 8, cantoControle: 6 });
    expect(cores.linhaAlternada).toBe('#FBFAF8');
    expect(papeis).toMatchObject({ h1: 'grande', tituloCartao: 'pequeno', texto: 'pequeno', rotuloDado: 'micro', tituloDialogo: 'grande' });
    expect(pesos.cabecalhoTabela).toBe(700);
    const v = variaveisCss();
    expect(v['--mx-medida-altura-campo']).toBe('34px');
    expect(v['--mx-cor-linha-alternada']).toBe('#FBFAF8');
    expect(letras.caixaAlta).toBe('.04em');
    expect(v['--mx-letras-caixa-alta']).toBe('.04em');
  });
  it('janela de cadastro (T-0147): tamanhos, véu e sombras, com os nomes da simulação', () => {
    expect(janela).toEqual({ media: 640, grande: 960 });
    const v = variaveisCss();
    expect(v['--mx-janela-media']).toBe('640px');
    expect(v['--mx-janela-grande']).toBe('960px');
    expect(v['--mx-medida-canto-controle']).toBe('6px');
    // grafite #16202A = rgb(22,32,42): o véu e as sombras saem da mesma cor
    expect(v['--mx-cor-veu']).toBe('rgba(22,32,42,0.45)');
    expect(v['--mx-sombra-janela']).toBe('0 12px 40px rgba(22,32,42,0.35)');
    expect(v['--mx-sombra-flutuante']).toBe('0 6px 16px rgba(22,32,42,0.18)');
    expect(v['--mx-sombra-rodape']).toBe('0 -4px 12px rgba(22,32,42,0.06)');
    expect(camadas.veu).toBe(v['--mx-cor-veu']);
    // hover do menu lateral (T-0159): grafite-menu #2B3743 = rgb(43,55,67) a 45% + sublinhado
    expect(v['--mx-cor-menu-hover']).toBe('rgba(43,55,67,0.45)');
    expect(menuLateral.hover).toBe(v['--mx-cor-menu-hover']);
    expect(v['--mx-menu-hover-decoracao']).toBe('underline');
    expect(css).toContain('--mx-cor-menu-hover: rgba(43,55,67,0.45);');
    expect(css).toContain('--mx-menu-hover-decoracao: underline;');
    for (const nome of ['--mx-cor-veu', '--mx-sombra-janela', '--mx-sombra-flutuante', '--mx-sombra-rodape', '--mx-janela-media', '--mx-janela-grande', '--mx-medida-canto-controle']) {
      expect(css).toContain(`${nome}: ${v[nome]};`);
    }
  });
  it('sinal de rolagem (T-0152): grafite a 22%, no lugar do preto solto da sombra lateral da tabela', () => {
    const v = variaveisCss();
    expect(v['--mx-cor-sinal-rolagem']).toBe('rgba(22,32,42,0.22)');
    expect(camadas.sinalRolagem).toBe(v['--mx-cor-sinal-rolagem']);
    expect(css).toContain(`--mx-cor-sinal-rolagem: ${v['--mx-cor-sinal-rolagem']};`);
  });
  it('véu e sombras: um literal por cor (a do grafite) e nenhum fora de tokens.ts/tokens.css', () => {
    const v = variaveisCss();
    const camada = ['--mx-cor-veu', '--mx-cor-sinal-rolagem', '--mx-sombra-janela', '--mx-sombra-flutuante', '--mx-sombra-rodape'];
    for (const nome of camada) expect(v[nome], nome).toContain('rgba(22,32,42,');
    expect(camada.length).toBe(Object.keys(camadas).length);
  });
  it('vidro (T-0163): 7 tokens, só rgba de cores da marca, no CSS', () => {
    const v = variaveisCss();
    expect(v['--mx-vidro-fundo']).toBe('rgba(255,255,255,0.84)');
    expect(v['--mx-vidro-fundo-opaco']).toBe(cores.branco);
    expect(v['--mx-vidro-blur']).toBe('14px');
    expect(v['--mx-vidro-linha']).toBe('rgba(22,32,42,0.08)');
    expect(v['--mx-vidro-hover']).toBe('rgba(30,51,80,0.06)');
    expect(Object.keys(vidro).length).toBe(7);
    for (const k of Object.keys(vidro)) expect(css).toContain(`--mx-vidro-${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}:`);
  });
  it('rodapé legal fixo e hover de tabela Modelo 1 (T-0174): tokens derivados da marca, no CSS', () => {
    const v = variaveisCss();
    expect(v['--mx-altura-rodape-legal']).toBe('44px');
    expect(v['--mx-altura-rodape-legal-celular']).toBe('88px');
    expect(v['--mx-rodape-borda']).toBe('rgba(255,255,255,0.1)');
    expect(v['--mx-sombra-rodape-legal']).toBe('0 -4px 14px rgba(22,32,42,0.14)');
    expect(v['--mx-cor-linha-hover']).toBe('rgba(30,51,80,0.05)');
    for (const nome of ['--mx-altura-rodape-legal', '--mx-altura-rodape-legal-celular', '--mx-rodape-borda', '--mx-sombra-rodape-legal', '--mx-cor-linha-hover']) {
      expect(css).toContain(`${nome}: ${v[nome]};`);
    }
  });
  it('ACH-3B-02: em <= 640 px, --mx-altura-rodape-legal sobe para 2 linhas (>= 84 px) sem !important para preservar ResizeObserver no :root', () => {
    const alturaDesktop = parseInt(rodapeLegal.altura, 10);
    const alturaCelular = parseInt(rodapeLegal.alturaCelular, 10);
    expect(alturaDesktop).toBe(44);
    expect(alturaCelular).toBeGreaterThanOrEqual(84);
    expect(alturaCelular).toBeGreaterThan(alturaDesktop);

    const media = css.match(/@media \(max-width: 640px\) \{[\s\S]*?\n\}/)?.[0];
    expect(media).toBeDefined();
    expect(media).toMatch(/:root \{\s*--mx-altura-rodape-legal: var\(--mx-altura-rodape-legal-celular\);\s*\}/);
    expect(media).not.toContain('44px');
    expect(media).not.toContain('!important');
  });
  it('tokens.css é exatamente o gerado do TS', () => {
    expect(css).toBe(gerarCss());
  });
});
