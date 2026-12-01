import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(__dirname, 'globals.css'), 'utf8');

describe('T-0160: celular (globals.css, regra única)', () => {
  it('filtros em largura cheia no celular (24 colunas: 1 / -1, nunca span 12)', () => {
    expect(css).toMatch(/@media \(max-width: 640px\) \{ \.filtros \.campo, \.filtros \.campo\[class\*='filtro-col-'\], \.filtros-limpar \{ grid-column: 1 \/ -1; \} \}/);
  });
  it('1ª coluna fixa à esquerda e, onde houver, a coluna Código fixa logo depois dela', () => {
    expect(css).toMatch(/\.cartao-tabela > \.tabela-rolavel th:first-child, \.cartao-tabela > \.tabela-rolavel td:first-child \{ position: sticky; left: 0;/);
    expect(css).toMatch(/\[data-codigo-col="2"\] td:nth-child\(2\)/);
    expect(css).toMatch(/\[data-codigo-col="5"\] td:nth-child\(5\)/);
    expect(css).toMatch(/position: sticky; left: var\(--mx-largura-coluna-fixa\)/);
  });
  it('1ª coluna fixa pelo conteúdo: à esquerda, rótulo inteiro com quebra de linha (sem reticências) e no máximo a largura reservada', () => {
    expect(css).toMatch(/td:first-child \{ position: sticky; left: 0;[^}]*text-align: left !important; white-space: normal; overflow-wrap: anywhere; \}/);
    expect(css).not.toMatch(/td:first-child \{[^}]*text-overflow: ellipsis/);
    expect(css).toMatch(/scroll-snap-type: x proximity; scroll-padding-left: var\(--mx-largura-coluna-fixa\)/);
  });
  it('a tabela da Integração (BKO) não esconde mais a coluna Falha nem sobe o motivo para sob o nome', () => {
    expect(css).not.toContain('.tabela-fdv-bko .falha-sob-nome');
    expect(css).not.toMatch(/\.tabela-fdv-bko th:nth-child\(4\)/);
  });
});
