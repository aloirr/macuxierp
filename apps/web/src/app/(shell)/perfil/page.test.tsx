import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  temRefreshBko: vi.fn(),
  contexto: vi.fn(),
  lerSessaoPlataformaOpcional: vi.fn(),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock('@/lib/acoes-cliente', () => ({
  salvarFotoPerfilBkoAcao: vi.fn(),
  salvarFotoPerfilPlataformaAcao: vi.fn(),
}));
vi.mock('@/lib/sessao', () => ({
  temRefreshBko: mocks.temRefreshBko,
  contexto: mocks.contexto,
}));
vi.mock('@/lib/config/sessao-opcional', () => ({
  lerSessaoPlataformaOpcional: mocks.lerSessaoPlataformaOpcional,
}));

import Perfil from './page';

describe('Fase ERP-1D: tela canônica unificada /perfil (BKO e Superadmin puro)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.temRefreshBko.mockResolvedValue(true);
    mocks.lerSessaoPlataformaOpcional.mockResolvedValue(null);
    mocks.contexto.mockResolvedValue({
      eu: {
        usuario: { nome: 'Maria Silva', email: 'maria@cliente.test', perfil: 'administrador', ultimo_acesso_em: null, foto_data_url: null },
        empresa: { razao_social: 'Cliente Exemplo Ltda', fuso: 'America/Manaus' },
        filiais: [{ id: 'f1', codigo: '01', nome: 'Matriz', cnpj: '11222333000181', cidade: 'Manaus', uf: 'AM', matriz: true }],
      },
      filial: null,
    });
  });

  it('usuário BKO (com mx_refresh): mostra dados do BKO, filiais vinculadas e link /senha', async () => {
    const html = renderToStaticMarkup(await Perfil());
    expect(html).toContain('<h1>Meu perfil</h1>');
    expect(html).toContain('Maria Silva');
    expect(html).toContain('maria@cliente.test');
    expect(html).toContain('Cliente Exemplo Ltda');
    expect(html).toContain('Filiais vinculadas');
    expect(html).toContain('href="/senha"');
    expect(mocks.lerSessaoPlataformaOpcional).not.toHaveBeenCalled();
  });

  it('Superadmin puro (sem mx_refresh, com mx_config): lê euPlataforma e liga /plataforma/senha sem exigir contexto BKO', async () => {
    mocks.temRefreshBko.mockResolvedValue(false);
    mocks.lerSessaoPlataformaOpcional.mockResolvedValue({
      token: 'tok-sa',
      eu: {
        superadmin: { id: 'sa1', nome: 'Operação Macuxi', email: 'op@macuxi.test', foto_data_url: null },
        empresa_ativa: { id: 'e1', nome: 'Acme Ltda', slug: 'acme', codigo: 'AM0001', situacao: 'ativo' },
      },
    });
    const html = renderToStaticMarkup(await Perfil());
    expect(html).toContain('<h1>Meu perfil</h1>');
    expect(html).toContain('Operação Macuxi');
    expect(html).toContain('op@macuxi.test');
    expect(html).toContain('Plataforma');
    expect(html).toContain('Acme Ltda');
    expect(html).toContain('href="/plataforma/senha"');
    expect(html).not.toContain('Filiais vinculadas');
    expect(mocks.contexto).not.toHaveBeenCalled();
  });
});
