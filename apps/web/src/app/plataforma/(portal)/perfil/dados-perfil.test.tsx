import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock('@/lib/acoes-cliente', () => ({ salvarFotoPerfilBkoAcao: vi.fn(), salvarFotoPerfilPlataformaAcao: vi.fn() }));

import { DadosPerfil } from './dados-perfil';

describe('Meu perfil da Plataforma (T-0171)', () => {
  it('mostra o e-mail no cabeçalho sem duplicação, foto editável e barra de ações embaixo', () => {
    const h = renderToStaticMarkup(<DadosPerfil nome="Ana Souza" email="ana@exemplo.test" />);
    expect(h).toContain('Ana Souza');
    expect(h).toContain('<p class="perfil-subtitulo">ana@exemplo.test</p>');
    expect(h).not.toContain('E-mail de acesso');
    expect(h).toContain('perfil-grade-dados');
    expect(h).toContain('Alterar foto');
    expect(h).toContain('Alterar senha');
    expect(h).not.toContain('Conta ativa');
  });
  it('sem o campo e-mail omite o subtítulo e mantém o nome no cabeçalho do perfil', () => {
    const h = renderToStaticMarkup(<DadosPerfil nome="Ana Souza" />);
    expect(h).not.toContain('perfil-subtitulo');
    expect(h).toContain('Ana Souza');
  });
});
