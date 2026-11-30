/** Janela do cadastro (T-0147): fechar (X, Esc e Cancelar passam pelo mesmo `fechar`) e salvar (fecha, atualiza e avisa). */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { EVENTO_CADASTRO_SALVO } from '@/lib/descritor/janela';
import { JanelaCadastro, acoesDaJanela } from './janela-cadastro';

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }) }));

const montar = () => {
  const navegador = { replace: vi.fn(), refresh: vi.fn() };
  const emitir = vi.fn();
  return { navegador, emitir, ...acoesDaJanela({ urlDaLista: '/cadastros/clientes?busca=bar', aviso: 'Cliente salvo.', navegador, emitir }) };
};

describe('acoesDaJanela', () => {
  it('fechar troca a URL pela da lista (replace, sem rolar), sem atualizar nem avisar', () => {
    const a = montar();
    a.fechar();
    expect(a.navegador.replace).toHaveBeenCalledWith('/cadastros/clientes?busca=bar', { scroll: false });
    expect(a.navegador.refresh).not.toHaveBeenCalled();
    expect(a.emitir).not.toHaveBeenCalled();
  });

  it('salvar fecha, atualiza a lista e emite o aviso "<Cadastro> salvo."', () => {
    const a = montar();
    a.salvou();
    expect(a.navegador.replace).toHaveBeenCalledWith('/cadastros/clientes?busca=bar', { scroll: false });
    expect(a.navegador.refresh).toHaveBeenCalledTimes(1);
    expect(a.emitir).toHaveBeenCalledWith('Cliente salvo.');
  });

  it('o evento do aviso tem nome próprio, escutado pela lista', () => {
    expect(EVENTO_CADASTRO_SALVO).toBe('macuxi:cadastro-salvo');
  });
});

describe('JanelaCadastro', () => {
  it('o tamanho grande vai ao Dialogo do packages/ui (960 px)', () => {
    const h = renderToStaticMarkup(<JanelaCadastro titulo="Editar cliente" tamanho="grande" urlDaLista="/c" salvo="x"><p>corpo</p></JanelaCadastro>);
    expect(h).toContain('data-janela="grande"');
  });

  it('é um diálogo modal com o título, o conteúdo e o rodapé onde o formulário põe os botões', () => {
    const h = renderToStaticMarkup(<JanelaCadastro titulo="Editar cliente" tamanho="media" urlDaLista="/cadastros/clientes" salvo="Cliente salvo."><p>corpo</p></JanelaCadastro>);
    expect(h).toContain('role="dialog"');
    expect(h).toContain('aria-modal="true"');
    expect(h).toContain('>Editar cliente</h2>');
    expect(h).toContain('<p>corpo</p>');
    expect(h).toContain('data-janela="media"');
    expect(h).toContain('aria-label="Fechar"'); // o X
    expect(h).toContain('data-rodape-dialogo');
    expect(h).toContain('display:contents'); // os botões do formulário viram filhos diretos do rodapé da janela
  });
});
