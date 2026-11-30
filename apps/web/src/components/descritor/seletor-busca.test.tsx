/** Seletor com busca (T-0150): o campo mostra o rótulo (nunca o UUID) e declara o padrão ARIA de combobox; a interação está no e2e `bko-cadastro`. */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { SeletorBusca } from './seletor-busca';

vi.mock('@/lib/acoes-cliente', () => ({ buscarOpcoes: vi.fn() }));

const ID = '3f1d5a07-7b0e-4a52-9d3c-4a6b8e2f1c70';
const html = (extra: Partial<Parameters<typeof SeletorBusca>[0]> = {}) => renderToStaticMarkup(
  <SeletorBusca fonte="/v1/cadastros/produtos" rotulo="Produto, linha 1" valor={ID} rotuloDoValor="P1 · Água 500 ml" aoEscolher={() => undefined} {...extra} />,
);

describe('SeletorBusca', () => {
  it('mostra "código · descrição" no campo e nunca o UUID', () => {
    const h = html();
    expect(h).toContain('value="P1 · Água 500 ml"');
    expect(h).not.toContain(ID);
  });
  it('é um combobox com lista, nome acessível e limite de 80 caracteres', () => {
    const h = html();
    expect(h).toMatch(/role="combobox"/);
    expect(h).toContain('aria-label="Produto, linha 1"');
    expect(h).toContain('aria-autocomplete="list"');
    expect(h).toContain('aria-expanded="false"');
    expect(h).toContain('aria-haspopup="listbox"');
    expect(h).toContain('maxLength="80"');
    expect(h).toContain('role="status"'); // contagem de sugestões para o leitor de tela
    expect(h).not.toContain('role="listbox"'); // fechado: sem lista
  });
  it('em filtro GET leva o valor num campo oculto com o nome do filtro (o UUID só aí, nunca visível)', () => {
    const h = html({ nome: 'produto_id' });
    expect(h).toContain(`<input type="hidden" name="produto_id" value="${ID}"/>`);
  });
  it('sem valor, campo vazio com a dica; com erro, marca inválido', () => {
    const h = html({ valor: '', rotuloDoValor: '', invalido: true });
    expect(h).toContain('placeholder="Buscar por código ou descrição"');
    expect(h).toContain('aria-invalid="true"');
  });
  it('removido: mostra o texto de "removido", não o UUID', () => {
    const h = html({ rotuloDoValor: 'Produto removido' });
    expect(h).toContain('value="Produto removido"');
    expect(h).not.toContain(ID);
  });
});
