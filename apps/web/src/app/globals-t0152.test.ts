import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('./globals.css', import.meta.url), 'utf8');
const regra = (seletor: string): string => css.split('\n').find((l) => l.startsWith(`${seletor} {`)) ?? '';

describe('T-0152: globals.css (pedido do designer-ux e menu em gaveta)', () => {
  it('sombra do menu do usuário e sinal de rolagem da tabela vêm de token do packages/ui', () => {
    expect(regra('.menu-usuario-lista')).toContain('box-shadow: var(--mx-sombra-flutuante)');
    expect(regra('.tabela-rolavel.com-sinal-rolagem')).toContain('var(--mx-cor-sinal-rolagem)');
    expect(regra('.tabela-rolavel.com-sinal-rolagem')).not.toMatch(/rgb\(/);
  });

  it('o véu do diálogo simples (.dialogo-cortina) é o token --mx-cor-veu, sem opacity solta (um véu só)', () => {
    expect(regra('.dialogo-cortina')).toBe('.dialogo-cortina { position: absolute; inset: 0; background: var(--mx-cor-veu); }');
  });

  it('390 px: o menu abre numa gaveta fixa sob o topo, com o véu do token, e os itens têm 44 px', () => {
    expect(css).toMatch(/\.casca\[data-menu-aberto\] > \.lateral \{ position: fixed; top: var\(--altura-topo, 52px\);/);
    expect(css).toMatch(/\.casca\[data-menu-aberto\]::after \{[^}]*background: var\(--mx-cor-veu\)/);
    expect(css).toMatch(/\.casca > \.topo \{ height: 52px; padding-block: 4px; box-sizing: border-box; \}/);
    expect(css).toContain('.lateral { --menu-item-altura: 44px; }');
  });

  it('Parâmetros: painéis na grade de 12 colunas (4 por painel em tela larga), até 800 px um por linha; rodapé com os botões à direita', () => {
    expect(regra('.paineis-parametros')).toContain('grid-template-columns: repeat(12, minmax(0, 1fr))');
    expect(regra('.painel-parametros')).toContain('grid-column: span 4');
    expect(css).toMatch(/@media \(max-width: 800px\) \{ \.painel-parametros[^}]*grid-column: 1 \/ -1/);
    expect(regra('.rodape-pagina.rodape-acoes-fim')).toContain('justify-content: flex-end');
  });
});
