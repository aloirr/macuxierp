import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SemPermissao } from '@/lib/api';

const mocks = vi.hoisted(() => ({
  resposta: (() => ({ itens: [] })) as () => unknown,
  plat: null as { token: string; eu: Record<string, unknown> } | null,
  lerEmpresa: vi.fn(),
  listarUsuarios: vi.fn(),
  lerAssinaturaPlataforma: vi.fn(),
  listarPlanosPlataforma: vi.fn(),
}));

vi.mock('next/navigation', () => ({ redirect: vi.fn(), useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: (n: string) => (n === 'mx_acesso' ? { value: 'token' } : undefined) }) }));
vi.mock('@/lib/acoes-cliente', () => ({
  alterarModulosAcao: vi.fn(),
  trocarPlanoAcao: vi.fn(),
  alterarAssinaturaBkoAcao: vi.fn(),
}));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<typeof import('@/lib/api')>()), getValidado: async () => mocks.resposta() }));
vi.mock('@/lib/config/sessao-opcional', () => ({ lerSessaoPlataformaOpcional: async () => mocks.plat }));
vi.mock('@/lib/config/api', () => ({
  lerEmpresa: mocks.lerEmpresa,
  listarUsuarios: mocks.listarUsuarios,
  lerAssinaturaPlataforma: mocks.lerAssinaturaPlataforma,
  listarPlanosPlataforma: mocks.listarPlanosPlataforma,
}));
// A Fiscal venceu: `eu.modulos` traz só as vigentes, então ela não está na lista.
vi.mock('@/lib/sessao', async (orig) => ({
  ...(await orig<typeof import('@/lib/sessao')>()),
  temRefreshBko: async () => false,
  contexto: async () => ({
    eu: {
      empresa: { id: 'emp-bko', fuso: 'America/Manaus' },
      usuario: { perfil: 'administrador' },
      modulos: [{ id: 'core' }, { id: 'cadastros' }, { id: 'pedido' }],
    },
    filial: null,
  }),
}));

import Licencas from './page';

const linhas = (h: string) => [...h.matchAll(/<tr[^>]*>(?:(?!<\/tr>).)*<\/tr>/g)].map((m) => m[0]);
const linhaFiscal = (h: string) => h.match(/<tr[^>]*>(?:(?!<\/tr>).)*Fiscal(?:(?!<\/tr>).)*<\/tr>/)?.[0] ?? '';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.resposta = () => ({ itens: [] });
  mocks.plat = null;
});

describe('/empresa/licencas: situação da licença no BKO (RN-CORE-02, Modelo 1, SYS-07)', () => {
  it('com core.licenca.ver, a licença vencida aparece como Vencida com selo-aviso', async () => {
    mocks.resposta = () => ({ itens: [{ modulo: 'fiscal', ativo: true, valido_ate: '2020-01-01T00:00:00.000Z' }] });
    const h = linhaFiscal(renderToStaticMarkup(await Licencas()));
    expect(h).toContain('>Vencida<');
    expect(h).not.toContain('>Inativa<');
    expect(h).toContain('selo-aviso'); // âmbar, igual ao core
    expect(h).not.toContain('Plataforma:'); // sem coluna de descrição técnica
  });
  it('sem core.licenca.ver (403), cai no eu.modulos: só as vigentes, como Regular (texto limpo), sem Core e sem linha de módulo sem licença', async () => {
    mocks.resposta = () => { throw new SemPermissao(); };
    const h = renderToStaticMarkup(await Licencas());
    expect(linhas(h)).toHaveLength(3); // cabeçalho + Cadastros + Pedidos
    expect(h).toContain('Cadastros');
    expect(h).toContain('Pedidos');
    expect(linhaFiscal(h)).toBe('');
    expect(h).not.toContain('>Inativa<');
    expect(h).not.toContain('>Empresa<'); // o core não é módulo licenciável
  });
  it('com a resposta da API, lista só os módulos com registro de licença, sem a linha do core, sem Inativa para quem não tem licença', async () => {
    mocks.resposta = () => ({ itens: [
      { modulo: 'core', ativo: true, valido_ate: null },
      { modulo: 'cadastros', ativo: true, valido_ate: null },
      { modulo: 'pedido', ativo: true, valido_ate: null },
      { modulo: 'faturamento', ativo: true, valido_ate: null },
    ] });
    const h = renderToStaticMarkup(await Licencas());
    expect(linhas(h)).toHaveLength(4); // cabeçalho + 3 módulos
    for (const n of ['Cadastros', 'Pedidos', 'Faturamento']) expect(h).toContain(n);
    expect(h).not.toContain('Fiscal');
    expect(h).not.toContain('Integração');
    expect(h).not.toContain('>Inativa<');
    expect(h.match(/<span class="situacao-ativa-texto">Regular<\/span>/g)).toHaveLength(3);
  });
});

describe('Fase ERP-1D: /empresa/licencas unificada com modo="plataforma" para Superadmin', () => {
  const EMP_ID = '11111111-1111-4111-8111-111111111111';

  it('com sessão de plataforma e permissão plataforma.empresas, renderiza TelaLicencas em modo="plataforma"', async () => {
    mocks.plat = {
      token: 'tok-sa',
      eu: {
        permissoes: ['plataforma.empresas'],
        empresa_ativa: { id: EMP_ID, nome: 'Distribuidora Norte', slug: 'am0001', codigo: 'AM0001' },
        planos_ativos: false,
      },
    };
    mocks.lerEmpresa.mockResolvedValue({
      id: EMP_ID,
      nome: 'Distribuidora Norte',
      slug: 'am0001',
      codigo: 'AM0001',
      situacao: 'ativo',
      fuso: 'America/Manaus',
      modulos: [
        { modulo: 'core', ativo: true, valido_ate: null },
        { modulo: 'cadastros', ativo: true, valido_ate: null },
      ],
    });
    mocks.listarUsuarios.mockResolvedValue({ itens: [{ perfil: 'administrador', situacao: 'ativo' }] });

    const html = renderToStaticMarkup(await Licencas());
    expect(html).toContain('<h1>Licenças</h1>');
    expect(html).toContain('Distribuidora Norte');
    expect(html).toContain('AM0001');
    expect(html).toContain('Cadastros');
    expect(html).toContain('1 usuário');
    expect(html).toContain('Ilimitado');
  });

  it('Superadmin sem empresa ativa selecionada orienta ir para Empresas', async () => {
    mocks.plat = {
      token: 'tok-sa',
      eu: { permissoes: ['plataforma.empresas'], empresa_ativa: null, planos_ativos: false },
    };
    const html = renderToStaticMarkup(await Licencas());
    expect(html).toContain('Selecione uma empresa em Empresas');
    expect(html).toContain('href="/plataforma"');
  });
});
