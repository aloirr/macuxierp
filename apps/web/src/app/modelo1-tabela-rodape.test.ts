import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const globals = readFileSync(join(__dirname, 'globals.css'), 'utf8');
const integracoes = readFileSync(join(__dirname, 'plataforma/(portal)/integracoes/integracoes-rest.css'), 'utf8');

describe('T-0174: Tabela Padrão Modelo 1 e rodapé fixo no apps/web', () => {
  it('globals.css aplica Modelo 1 em todas as tabelas (Azul Noite sólido branco, 9px 14px, zebra, hover + filete Sol)', () => {
    expect(globals).toContain('th, td { text-align: left; padding: 9px 14px; border-bottom: 1px solid var(--mx-cor-linha-suave); }');
    expect(globals).toContain('thead th { font-weight: var(--mx-peso-cabecalho-tabela); font-size: var(--mx-tamanho-micro); color: var(--mx-cor-branco); text-transform: uppercase; letter-spacing: .05em; background: var(--mx-cor-azul-noite); border-bottom: 0; }');
    expect(globals).toContain('thead th button, thead th a { color: var(--mx-cor-branco); }');
    expect(globals).toContain('tbody tr:nth-child(even) { background: var(--mx-cor-linha-alternada); }');
    expect(globals).toContain('tbody tr:hover { background: var(--mx-cor-linha-hover); }');
    expect(globals).toContain('tbody tr:hover > td:first-child, tbody tr:hover > th:first-child { box-shadow: inset 3px 0 0 var(--mx-cor-sol-laranja); }');
    expect(globals).toContain('.tabela-rolavel.com-acoes th:last-child { background: var(--mx-cor-azul-noite); color: var(--mx-cor-branco); border-left-color: var(--mx-rodape-borda); }');
    expect(globals).toContain('.matriz-plataforma thead th { height: var(--mx-medida-altura-campo); background: var(--mx-cor-azul-noite); color: var(--mx-cor-branco); font-size: var(--mx-tamanho-micro); font-weight: var(--mx-peso-cabecalho-tabela); text-transform: uppercase; letter-spacing: .05em; border-bottom: 0; }');
    expect(globals).toContain('.legal-tabela th { background: var(--mx-cor-azul-noite); color: var(--mx-cor-branco);');
    expect(globals).toContain('.tabela-dados thead th:first-child { background: var(--mx-cor-azul-noite); color: var(--mx-cor-branco); }');
  });

  it('pílula .selo tem ponto indicador via currentColor e .tabela-fdv não força 260px na coluna de ações', () => {
    expect(globals).toContain(".selo::before { content: ''; display: inline-block; flex: none; width: 6px; height: 6px; border-radius: 50%; background: currentColor; }");
    expect(globals).not.toContain('min-width: 260px');
    expect(globals).toContain('.tabela-fdv th:nth-child(5), .tabela-fdv td:nth-child(5) { width: 1%; white-space: nowrap; }');
  });

  it('.rodape-pagina fica posicionado acima do rodapé legal fixo (.mx-rodape) sem sobreposição e diálogos ficam acima de ambos', () => {
    expect(globals).toContain('.rodape-pagina { position: sticky; bottom: var(--mx-altura-rodape-legal, 44px); z-index: 25;');
    expect(globals).toContain('box-shadow: var(--mx-sombra-rodape);');
    expect(globals).toContain('.dialogo-fundo { position: fixed; inset: 0; display: grid; place-items: center; z-index: 60; }');
    expect(globals).toContain('[data-fundo-dialogo] { z-index: 60; }');
  });

  it('globals.css e integracoes-rest.css mantêm zero cor literal fora de tokens (exceto data URI SVG)', () => {
    const limpar = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/url\("data:image\/svg\+xml,[^"]+"\)/g, '');
    expect(limpar(globals)).not.toMatch(/#[0-9A-Fa-f]{3,8}\b|\b(?:rgba?|hsla?)\(/);
    expect(limpar(integracoes)).not.toMatch(/#[0-9A-Fa-f]{3,8}\b|\b(?:rgba?|hsla?)\(/);
  });

  it('integracoes-rest.css aplica Modelo 1 nas tabelas .tabela-permissoes e .tabela-dlq', () => {
    expect(integracoes).toMatch(/\.tabela-permissoes thead th \{[^}]*background: var\(--mx-cor-azul-noite\);[^}]*color: var\(--mx-cor-branco\);/s);
    expect(integracoes).toMatch(/\.tabela-dlq th \{[^}]*background: var\(--mx-cor-azul-noite\);[^}]*color: var\(--mx-cor-branco\);/s);
    expect(integracoes).toContain('box-shadow: inset 3px 0 0 var(--mx-cor-sol-laranja);');
  });

  it('paridade 1:1 FDV — faixa superior do modal Endpoints, Base REST em 1 linha e .tabela-permissoes fixed sem cortar WEBHOOK', () => {
    expect(integracoes).toMatch(/\.faixa-resumo-modal-rest \{[^}]*grid-template-columns: minmax\(90px, max-content\) minmax\(140px, max-content\) minmax\(0, 1fr\);[^}]*gap: 8px 18px;/s);
    expect(integracoes).toMatch(/\.faixa-resumo-modal-rest--com-nome \{[^}]*grid-template-columns: minmax\(0, 1fr\);/s);
    expect(integracoes).toMatch(/\.faixa-resumo-modal-rest-meta \{[^}]*grid-template-columns: minmax\(90px, max-content\) minmax\(140px, max-content\) minmax\(0, 1fr\);[^}]*gap: 8px 18px;/s);
    expect(integracoes).toMatch(/\.link-atalho \{[^}]*white-space: nowrap;[^}]*flex: none;/s);
    expect(integracoes).toMatch(/@media \(max-width: 760px\) \{[^}]*\.faixa-resumo-modal-rest-meta \{[^}]*grid-template-columns: minmax\(0, 1fr\);/s);
    expect(integracoes).toMatch(/\.base-rest-linha \{[^}]*flex-wrap: nowrap;[^}]*min-width: 0;/s);
    expect(integracoes).toMatch(/\.base-rest-linha code\.mono-rest \{[^}]*white-space: nowrap;[^}]*overflow-wrap: normal;[^}]*word-break: normal;/s);
    expect(integracoes).toMatch(/table\.tabela-permissoes \{[^}]*width: 100%;[^}]*table-layout: fixed;/s);
    expect(integracoes).toMatch(/\.tabela-permissoes thead th \{[^}]*padding: 0 4px;[^}]*letter-spacing: 0\.02em;/s);
    expect(integracoes).toMatch(/\.tabela-permissoes thead th:nth-child\(2\) \{[^}]*width: 44px;/s);
    expect(integracoes).toMatch(/\.tabela-permissoes thead th:nth-child\(3\) \{[^}]*width: 78px;/s);
    expect(integracoes).toMatch(/\.tabela-permissoes thead th:nth-child\(4\) \{[^}]*width: 46px;/s);
    expect(integracoes).toMatch(/\.tabela-permissoes thead th:nth-child\(5\) \{[^}]*width: 78px;/s);
    expect(integracoes).toMatch(/\.tabela-permissoes tbody tr\.linha-recurso td:first-child \{[^}]*overflow-wrap: anywhere;/s);
  });

  it('paridade 1:1 FDV — menu lateral com itens inativos em peso normal e item ativo em negrito', () => {
    expect(globals).toMatch(/\.lateral a, \.lateral button\.item-menu \{[^}]*font-weight: var\(--mx-peso-normal\);/);
    expect(globals).toMatch(/\.lateral button\.item-menu \{[^}]*font-weight: var\(--mx-peso-normal\);/);
    expect(globals).toMatch(/\.lateral a\[aria-current='page'\], \.lateral a\[aria-current='page'\]:hover \{[^}]*font-weight: var\(--mx-peso-titulo\);/);
  });
});
