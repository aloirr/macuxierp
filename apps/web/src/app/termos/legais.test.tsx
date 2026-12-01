import { renderToStaticMarkup } from 'react-dom/server';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PaginaLegal } from '@/components/legal/pagina-legal';
import { analisarMarkdown, caminhoDosDocumentos, idDaSecao, lerDocumentoLegal } from '@/lib/legal-fonte';

describe('T-0154: páginas legais públicas', () => {
  for (const [qual, titulo] of [['termos', 'Termos de uso'], ['privacidade', 'Política de Privacidade']] as const) {
    it(`${qual}: título, todas as seções no índice (uma lista só, com âncoras), assinatura do topo e [PREENCHER] destacado`, () => {
      const doc = lerDocumentoLegal(qual);
      const h = renderToStaticMarkup(<PaginaLegal qual={qual} />);
      expect(h).toContain(`<h1>${titulo}</h1>`);
      expect(doc.secoes.length).toBeGreaterThan(10);
      for (const s of doc.secoes) {
        expect(h).toContain(`href="#${s.id}"`);
        expect(h).toContain(`id="${s.id}"`);
      }
      expect((h.match(/<summary>Nesta página<\/summary>/g) ?? []).length).toBe(1);
      expect((h.match(/<details/g) ?? []).length).toBe(1);
      expect(h).toContain('class="topo topo-bko mx-fundo-escuro"');
      expect(h).toMatch(/<svg|<img/);
      expect(h).toContain('class="legal-preencher">[PREENCHER');
      expect(h).not.toMatch(/(?<!class="legal-preencher">)\[PREENCHER[^<]*<\/(p|li|td)>/);
    });
  }

  it('a privacidade renderiza tabelas e lista aninhada; o texto vem do .md (nenhum parágrafo copiado)', () => {
    const h = renderToStaticMarkup(<PaginaLegal qual="privacidade" />);
    expect(h).toContain('<table>');
    expect(h).toContain('<ul><li>');
    expect(h).toContain('Magalu Cloud');
    const fonte = readFileSync(`${caminhoDosDocumentos()}/erp-politica-de-privacidade.md`, 'utf8');
    expect(fonte).toContain('Magalu Cloud');
  });

  it('rota pública: as páginas ficam fora do (shell) e não chamam API, sessão nem cookies', () => {
    const raiz = new URL('.', import.meta.url);
    for (const rota of ['termos', 'privacidade']) {
      const arq = new URL(`../${rota}/page.tsx`, raiz);
      expect(existsSync(arq)).toBe(true);
      expect(readFileSync(arq, 'utf8')).not.toMatch(/sessao|cookies|fetch|api/i);
    }
    const pasta = new URL('../', raiz);
    expect(readdirSync(pasta)).not.toContain('middleware.ts');
    expect(existsSync(new URL('../../middleware.ts', raiz))).toBe(false);
    expect(existsSync(new URL('../../proxy.ts', raiz))).toBe(false);
    const fonte = readFileSync(new URL('../../components/legal/pagina-legal.tsx', raiz), 'utf8');
    expect(fonte).not.toMatch(/@\/lib\/(api|sessao)|cookies\(/);
  });

  it('o analisador entende título, seção, aviso, lista aninhada e tabela; âncora sem acento', () => {
    const d = analisarMarkdown('# T — Macuxi ERP\n\n**Versão 1**\n\n## 2. Ação e uso\n\n> aviso\n\n- a\n  - b\n\n| X | Y |\n|---|---|\n| 1 | 2 |\n');
    expect(d.titulo).toBe('T — Macuxi ERP');
    expect(d.abertura).toEqual([{ tipo: 'p', texto: '**Versão 1**' }]);
    expect(d.secoes[0]!.id).toBe('2-acao-e-uso');
    expect(d.secoes[0]!.blocos.map((b) => b.tipo)).toEqual(['aviso', 'lista', 'tabela']);
    expect(idDaSecao('10. Suspensão e encerramento')).toBe('10-suspensao-e-encerramento');
  });
});
