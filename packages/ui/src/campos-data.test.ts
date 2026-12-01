import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cssCamposData, gerarCssBotoes } from './estilos.js';

describe('campos de data na largura do celular (TST-0006, T-0155)', () => {
  const css = cssCamposData();
  it('input[type=date] cabe no container: 100%, máximo 100%, mínimo 0, border-box', () => {
    const regra = /input\[type="date"\] \{([^}]*)\}/.exec(css)![1]!;
    expect(regra).toContain('box-sizing: border-box');
    expect(regra).toContain('width: 100%');
    expect(regra).toContain('max-width: 100%');
    expect(regra).toContain('min-width: 0');
    expect(regra).toContain('-webkit-appearance: none');
  });
  it('o valor da data no WebKit alinha à esquerda', () => {
    expect(css).toMatch(/input\[type="date"\]::-webkit-date-and-time-value \{\s*text-align: left;/);
  });
  it('entra no botoes.css do shell', () => {
    expect(gerarCssBotoes()).toContain(css);
    expect(readFileSync(new URL('./botoes.css', import.meta.url), 'utf8')).toContain(css);
  });
});
