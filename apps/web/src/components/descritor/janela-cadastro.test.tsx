/** Janela do cadastro (T-0147): fechar (X, Esc e Cancelar passam pelo mesmo `fechar`), salvar (fecha, atualiza e avisa), registro inexistente e foco. */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { JanelaCadastro, TEXTO_NAO_ENCONTRADO, abridorDe, acoesDaJanela, avisoSalvoComFiltro } from './janela-cadastro';
import { formularioAlterado } from './formulario-generico';

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), back: vi.fn(), refresh: vi.fn() }) }));

const montar = (veioDaLista: boolean) => {
  const navegador = { replace: vi.fn(), back: vi.fn(), refresh: vi.fn() };
  const emitir = vi.fn();
  return { navegador, emitir, ...acoesDaJanela({ urlDaLista: '/cadastros/clientes?busca=bar', veioDaLista, aviso: 'Cliente salvo.', navegador, emitir }) };
};

describe('acoesDaJanela', () => {
  it('aberta pela lista, fechar volta uma entrada do histórico (sem entrada repetida); não atualiza nem avisa', () => {
    const a = montar(true);
    a.fechar();
    expect(a.navegador.back).toHaveBeenCalledTimes(1);
    expect(a.navegador.replace).not.toHaveBeenCalled();
    expect(a.navegador.refresh).not.toHaveBeenCalled();
    expect(a.emitir).not.toHaveBeenCalled();
  });

  it('aberta por URL direta (não há lista antes no histórico), fechar troca a URL pela da lista, sem rolar', () => {
    const a = montar(false);
    a.fechar();
    expect(a.navegador.replace).toHaveBeenCalledWith('/cadastros/clientes?busca=bar', { scroll: false });
    expect(a.navegador.back).not.toHaveBeenCalled();
  });

  it('salvar fecha pela URL, atualiza a lista e emite o aviso de sucesso "<Cadastro> salvo."', () => {
    const a = montar(true);
    a.salvou();
    expect(a.navegador.replace).toHaveBeenCalledWith('/cadastros/clientes?busca=bar', { scroll: false });
    expect(a.navegador.refresh).toHaveBeenCalledTimes(1);
    expect(a.emitir).toHaveBeenCalledWith({ tom: 'sucesso', texto: 'Cliente salvo.' });
  });

  it('salvar com aviso próprio (ex.: "Senha temporária enviada.") emite esse texto no lugar do salvo', () => {
    const a = montar(true);
    a.salvou('Senha temporária enviada.');
    expect(a.emitir).toHaveBeenCalledWith({ tom: 'sucesso', texto: 'Senha temporária enviada.' });
  });

  it('registro que não existe: fecha pela URL e avisa "Registro não encontrado." (aviso, não erro de página)', () => {
    const a = montar(true);
    a.naoEncontrado();
    expect(a.navegador.replace).toHaveBeenCalledWith('/cadastros/clientes?busca=bar', { scroll: false });
    expect(a.emitir).toHaveBeenCalledWith({ tom: 'aviso', texto: TEXTO_NAO_ENCONTRADO });
    expect(TEXTO_NAO_ENCONTRADO).toBe('Registro não encontrado.');
  });

  it('avisoSalvoComFiltro mantém o filtro e informa quando o registro salvo saiu do filtro ativo', () => {
    expect(avisoSalvoComFiltro('Cliente salvo.', true)).toBe('Cliente salvo.');
    expect(avisoSalvoComFiltro('Cliente salvo.', false)).toBe('Cliente salvo. O registro não atende mais ao filtro atual.');
  });
});

describe('abridorDe (foco devolvido a quem abriu)', () => {
  const el = (dentro: string | null, botao: unknown = 'BOTAO') => ({ closest: (s: string) => (s.includes('role="menu"') ? dentro : s.includes('button') ? botao : null) }) as unknown as Element;

  it('o botão ou link clicado é o abridor; o item do menu "Ações ▾" (Duplicar) e o que está dentro de uma janela não são', () => {
    expect(abridorDe(el(null))).toBe('BOTAO');
    expect(abridorDe(el('MENU'))).toBeNull(); // Duplicar: vale o gatilho "Ações ▾", que já tinha o foco
    expect(abridorDe(el(null, null))).toBeNull();
    expect(abridorDe(null)).toBeNull();
  });
});

describe('JanelaCadastro e guarda de descarte (alterado)', () => {
  it('é um diálogo modal com título, conteúdo, X e o rodapé onde o formulário põe os botões; o tamanho vai ao Dialogo', () => {
    const h = renderToStaticMarkup(<JanelaCadastro titulo="Editar cliente" tamanho="media" urlDaLista="/cadastros/clientes" salvo="Cliente salvo."><p>corpo</p></JanelaCadastro>);
    expect(h).toContain('role="dialog"');
    expect(h).toContain('aria-modal="true"');
    expect(h).toContain('>Editar cliente</h2>');
    expect(h).toContain('<p>corpo</p>');
    expect(h).toContain('data-janela="media"');
    expect(h).toContain('aria-label="Fechar"');
    expect(h).toContain('data-rodape-dialogo');
    expect(h).toContain('display:contents'); // os botões do formulário viram filhos diretos do rodapé da janela
    expect(renderToStaticMarkup(<JanelaCadastro titulo="x" tamanho="grande" urlDaLista="/c" salvo="x"><p /></JanelaCadastro>)).toContain('data-janela="grande"');
  });

  it('formularioAlterado detecta alterações em campos ou itens para alimentar alterado do Dialogo', () => {
    expect(formularioAlterado({ nome: 'A' }, { nome: 'A' })).toBe(false);
    expect(formularioAlterado({ nome: 'A' }, { nome: 'B' })).toBe(true);
    const item = { chave: '1', produtoId: 'p1', quantidade: 2, precoUnitarioCentavos: 1000, descontoCentavos: 0 };
    expect(formularioAlterado({}, {}, [item], [{ ...item }])).toBe(false);
    expect(formularioAlterado({}, {}, [item], [{ ...item, quantidade: 3 }])).toBe(true);
  });
});
