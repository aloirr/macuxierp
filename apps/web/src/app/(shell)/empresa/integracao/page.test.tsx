import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EU_FALSO_TODOS } from '@/lib/falso';

const mocks = vi.hoisted(() => ({
  notFound: vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND');
  }),
  redirect: vi.fn((d: string) => {
    throw new Error(`NEXT_REDIRECT:${d}`);
  }),
  contexto: vi.fn(),
  plat: null as { token: string; eu: Record<string, unknown> } | null,
  lerEmpresa: vi.fn(),
  listarCredenciaisApiRest: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  notFound: mocks.notFound,
  redirect: mocks.redirect,
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => ({ value: 'tok-bko' }) }) }));
vi.mock('@/lib/sessao', async (orig) => ({
  ...(await orig<typeof import('@/lib/sessao')>()),
  contexto: mocks.contexto,
}));
vi.mock('@/lib/config/sessao-opcional', () => ({ lerSessaoPlataformaOpcional: async () => mocks.plat }));
vi.mock('@/lib/config/api', () => ({ lerEmpresa: mocks.lerEmpresa }));
vi.mock('@/lib/config/api-rest-api', () => ({ listarCredenciaisApiRest: mocks.listarCredenciaisApiRest }));
vi.mock('../../[modulo]/[...pagina]/tela-integracao-fdv', () => ({
  TelaIntegracaoFdv: () => <div data-testid="conector-fdv">Status Conector</div>,
}));
vi.mock('@/lib/acoes-cliente', () => ({
  copiarChaveApiRestAcao: vi.fn(),
  lerCredenciaisApiRestAcao: vi.fn(),
  revogarCredencialApiRestAcao: vi.fn(),
  rotacionarCredencialApiRestAcao: vi.fn(),
}));

import Integracao from './page';

const EMP_ID = '11111111-1111-4111-8111-111111111111';

describe('Fase ERP-1D: tela canônica unificada /empresa/integracao', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.plat = null;
    mocks.contexto.mockResolvedValue({ eu: EU_FALSO_TODOS, filial: EU_FALSO_TODOS.filiais[0] });
  });

  it('usuário comum do BKO com integracao-fdv licenciado: abre aba Conector e mantém orientação limpa na aba API', async () => {
    const html = renderToStaticMarkup(await Integracao({ searchParams: Promise.resolve({}) }));
    expect(html.match(/<h1>/g)).toHaveLength(1);
    expect(html).toContain('<h1>Integração</h1>');
    expect(html).toContain('Status Conector');
    expect(html).not.toContain('+ Nova integração');

    const htmlApi = renderToStaticMarkup(await Integracao({ searchParams: Promise.resolve({ aba: 'api' }) }));
    expect(htmlApi).toContain('API da empresa');
    expect(htmlApi).not.toContain('+ Nova integração');
  });

  it('Superadmin com plataforma.integracoes: renderiza PainelIntegracoesRest na aba API sem duplicar h1, mesmo sem integracao-fdv licenciado', async () => {
    const semFdv = { ...EU_FALSO_TODOS, modulos: EU_FALSO_TODOS.modulos.filter((m) => m.id !== 'integracao-fdv') };
    mocks.contexto.mockResolvedValue({ eu: semFdv, filial: semFdv.filiais[0] });
    mocks.plat = {
      token: 'tok-sa',
      eu: {
        superadmin: { perfil: 'superadmin' },
        permissoes: ['plataforma.integracoes'],
        empresa_ativa: { id: EMP_ID, nome: 'Distribuidora Norte', codigo: 'AM0001' },
      },
    };
    mocks.lerEmpresa.mockResolvedValue({
      id: EMP_ID,
      nome: 'Distribuidora Norte',
      codigo: 'AM0001',
      fuso: 'America/Manaus',
    });
    mocks.listarCredenciaisApiRest.mockResolvedValue({ itens: [] });

    const html = renderToStaticMarkup(await Integracao({ searchParams: Promise.resolve({ aba: 'api' }) }));
    expect(html.match(/<h1>/g)).toHaveLength(1);
    expect(html).toContain('<h1>Integração</h1>');
    expect(html).toContain('+ Nova integração');
    expect(html).toContain('Nenhuma integração REST configurada ainda.');
  });

  it('usuário BKO sem integracao-fdv licenciado e sem permissão de plataforma: 404', async () => {
    const semFdv = { ...EU_FALSO_TODOS, modulos: EU_FALSO_TODOS.modulos.filter((m) => m.id !== 'integracao-fdv') };
    mocks.contexto.mockResolvedValue({ eu: semFdv, filial: semFdv.filiais[0] });
    await expect(Integracao({ searchParams: Promise.resolve({}) })).rejects.toThrow('NEXT_NOT_FOUND');
  });
});
