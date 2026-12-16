import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { ProgramaRepositorio } from '@macuxierp/platform-sdk';
import { ListaProgramas } from './lista-programas';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));

vi.mock('./acoes', () => ({
  criarProgramaAcao: vi.fn(),
  editarProgramaAcao: vi.fn(),
  excluirProgramaAcao: vi.fn(),
}));

const SIMULADOR: ProgramaRepositorio = {
  id: '11111111-1111-4111-8111-111111111119',
  slug: 'simulador-thathyany',
  nome: 'Simulador Macuxi (Thathyany)',
  descricao: 'Simulador do banco do cliente em Python (sem .exe).',
  plataforma: 'Windows',
  versao: 'v1.0.7',
  url_download: 'https://github.com/aloirr/macuxifdv-simulador/releases/latest/download/MacuxiSimulador-python.zip',
  ordem: 10,
  created_at: '2026-12-04T00:00:00.000Z',
  updated_at: '2026-12-04T00:00:00.000Z',
};

describe('ListaProgramas (REP aprovado / T-0173)', () => {
  it('renderiza a lista com menu Ações ▾ e + Novo junto com Atualizar na barra fixa do rodapé para quem pode gerir', () => {
    const html = renderToStaticMarkup(<ListaProgramas programas={[SIMULADOR]} podeGerir />);
    expect(html).toContain('Repositórios de programas');
    expect(html).toContain('Simulador Macuxi (Thathyany)');
    expect(html).toContain('v1.0.7');
    expect(html).not.toContain('>Baixar</button>');
    expect(html).toContain('aria-haspopup="menu"');
    expect(html).toContain('mx-acoes-alvo');
    expect(html).toContain('barra-acoes barra-rodape-lista');
    expect(html).toContain('+ Novo');
    expect(html).toContain('data-botao-atualizar=""');
    expect(html).toContain('>Atualizar</button>');
    expect(html).toContain('Ações');
    expect(html.indexOf('+ Novo')).toBeLessThan(html.indexOf('>Atualizar</button>'));
  });

  it.each([true, false])('mantém a tabela logo após a busca e o retorno das ações no rodapé (gestão %s)', (podeGerir) => {
    const html = renderToStaticMarkup(<ListaProgramas programas={[SIMULADOR]} podeGerir={podeGerir} />);
    expect(html).toMatch(/aria-label="Buscar programa"[^>]*><\/div><\/div><div class="cartao-tabela">/);
    expect(html).toMatch(/data-botao-atualizar[^>]*>Atualizar<\/button><div[^>]*data-resultado-acao/);
  });

  it('para membro somente leitura (podeGerir=false), exibe menu Ações ▾ e Atualizar no rodapé, ocultando + Novo e ações de escrita', () => {
    const html = renderToStaticMarkup(<ListaProgramas programas={[SIMULADOR]} podeGerir={false} />);
    expect(html).toContain('aria-haspopup="menu"');
    expect(html).toContain('barra-acoes barra-rodape-lista');
    expect(html).toContain('data-botao-atualizar=""');
    expect(html).toContain('>Atualizar</button>');
    expect(html).not.toContain('+ Novo');
    expect(html).not.toContain('Editar');
    expect(html).not.toContain('Excluir');
  });

  it('recusa renderizar ação de download para URLs inseguras ou locais', () => {
    const inseguros: ProgramaRepositorio[] = [
      { ...SIMULADOR, id: '22222222-2222-4222-8222-222222222221', slug: 'js', nome: 'Malicioso JS', url_download: 'javascript:alert(1)' },
      { ...SIMULADOR, id: '22222222-2222-4222-8222-222222222222', slug: 'http', nome: 'Sem HTTPS', url_download: 'http://github.com/aloirr/app.zip' },
      { ...SIMULADOR, id: '22222222-2222-4222-8222-222222222223', slug: 'local', nome: 'Host Local', url_download: 'https://localhost/app.zip' },
    ];
    const html = renderToStaticMarkup(<ListaProgramas programas={inseguros} podeGerir={false} />);
    expect(html).toContain('Malicioso JS');
    expect(html).not.toContain('aria-haspopup="menu"');
    expect(html).not.toContain('javascript:');
  });
});
