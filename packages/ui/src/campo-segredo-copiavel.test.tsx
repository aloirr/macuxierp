import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ROTULOS_OLHO_SENHA } from '@macuxierp/platform-sdk';
import { CampoSegredoCopiavel, executarCopia, MASCARA_SEGREDO, rotuloAcessivelCopiar, rotulosOlho } from './CampoSegredoCopiavel.js';
import { avisoCopiado, TEXTOS_COPIA } from './textosCopia.js';

type Props = Parameters<typeof CampoSegredoCopiavel>[0];
const campo = (extra: Partial<Props> = {}) =>
  renderToStaticMarkup(<CampoSegredoCopiavel id="chave" rotulo="Chave de integração" visivel={false} obterValor={async () => 'valor-ficticio'} {...extra} />);

describe('CampoSegredoCopiavel (T-0143)', () => {
  it('mascarado: mostra a máscara, não o valor, mesmo com valor na tela', () => {
    const h = campo({ valor: 'valor-ficticio' });
    expect(h).toContain(MASCARA_SEGREDO);
    expect(h).not.toContain('valor-ficticio');
  });

  it('em claro: mostra o valor só com visivel e valor; sem valor segue a máscara', () => {
    expect(campo({ visivel: true, valor: 'valor-ficticio' })).toContain('valor-ficticio');
    expect(campo({ visivel: true })).toContain(MASCARA_SEGREDO);
  });

  it('botão secundário "Copiar" com a classe do design system; olho só com aoAlternar', () => {
    const h = campo();
    expect(h).toMatch(/<button[^>]*class="mx-botao-secundario"[^>]*>Copiar<\/button>/);
    expect(h).not.toContain('aria-label="Mostrar chave"');
    expect(campo({ aoAlternar: () => {} })).toContain('aria-label="Mostrar chave"');
    expect(campo({ aoAlternar: () => {}, visivel: true })).toContain('aria-label="Ocultar chave"');
  });

  it('nome acessível derivado de objeto: chave (padrão) e senha; texto visível segue "Copiar"', () => {
    expect(campo()).toMatch(/aria-label="Copiar chave"[^>]*>Copiar<\/button>/);
    const s = campo({ objeto: 'senha', aoAlternar: () => {} });
    expect(s).toMatch(/aria-label="Copiar senha"[^>]*>Copiar<\/button>/);
    expect(s).toContain('aria-label="Mostrar senha"');
    expect(campo({ objeto: 'senha', aoAlternar: () => {}, visivel: true })).toContain('aria-label="Ocultar senha"');
    expect(rotuloAcessivelCopiar('chave')).toBe('Copiar chave');
    expect(rotulosOlho('senha', false)).toBe(ROTULOS_OLHO_SENHA.mostrar);
  });

  it('rótulo no estilo dos outros campos: rotuloDestaque em caixa-alta, sem negrito de valor', () => {
    const h = campo();
    expect(h).toMatch(/id="chave-rotulo"[^>]*text-transform:uppercase/);
    expect(h).toMatch(/id="chave-rotulo"[^>]*letter-spacing:var\(--mx-letras-caixa-alta\)/);
    expect(h).toMatch(/id="chave-rotulo"[^>]*color:/);
  });

  it('aviso em região viva polida, sempre montada e vazia em repouso', () => {
    expect(campo()).toMatch(/<p[^>]*id="chave-aviso"[^>]*role="status"[^>]*aria-live="polite"[^>]*><\/p>/);
  });

  it('usa os tokens de medida e de fonte', () => {
    const h = campo();
    expect(h).toContain('height:var(--mx-medida-altura-campo)');
    expect(h).toContain('font-size:var(--mx-tamanho-texto)');
  });

  it('chave antiga: sem botões, com o texto "Troque uma vez para poder copiar depois." e sem região viva', () => {
    const h = campo({ recuperavel: false, aoAlternar: () => {} });
    expect(h).not.toContain('<button');
    expect(h).toContain('Troque uma vez para poder copiar depois.');
    expect(h).toContain(MASCARA_SEGREDO);
    expect(h).not.toContain('aria-live');
  });

  it('cópia com sucesso: escreve o valor da tela e devolve "copiada"', async () => {
    const escritos: string[] = [];
    const r = await executarCopia(async () => 'valor-ficticio', async (v) => { escritos.push(v); });
    expect(r).toBe('copiada');
    expect(escritos).toEqual(['valor-ficticio']);
  });

  it('falha ao escrever ou ao obter: "falhou"', async () => {
    expect(await executarCopia(async () => 'x', async () => { throw new Error('negado'); })).toBe('falhou');
    expect(await executarCopia(async () => { throw new Error('rede'); }, async () => {})).toBe('falhou');
  });

  it('senha não confirmada (null): "cancelada", sem escrever nem avisar', async () => {
    let escreveu = false;
    expect(await executarCopia(async () => null, async () => { escreveu = true; })).toBe('cancelada');
    expect(escreveu).toBe(false);
  });
});

describe('catálogo de textos de cópia (T-0143)', () => {
  it('textos únicos e o aviso parametrizável: senha (padrão, sem quebrar o diálogo atual) e chave', () => {
    expect(TEXTOS_COPIA.copiar).toBe('Copiar');
    expect(TEXTOS_COPIA.copiada).toBe('Copiada');
    expect(TEXTOS_COPIA.falha).toBe('Não foi possível copiar. Selecione o texto e copie.');
    expect(TEXTOS_COPIA.naoRecuperavel).toBe('Troque uma vez para poder copiar depois.');
    expect(TEXTOS_COPIA.duracaoCopiadaMs).toBe(2000);
    expect(avisoCopiado()).toBe('Senha copiada.');
    expect(avisoCopiado('senha')).toBe('Senha copiada.');
    expect(avisoCopiado('chave')).toBe('Chave copiada.');
    expect(Object.isFrozen(TEXTOS_COPIA)).toBe(true);
  });
});
