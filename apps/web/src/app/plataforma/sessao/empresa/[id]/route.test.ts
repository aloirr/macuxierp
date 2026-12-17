import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  tokenConfig: vi.fn(),
  temRefreshBko: vi.fn(),
  definirEmpresaAtivaPlataforma: vi.fn(),
  emitirTokenEmpresaPlataforma: vi.fn(),
}));

vi.mock('@/lib/config/sessao', () => ({
  tokenConfig: mocks.tokenConfig,
  ROTA_ENCERRAR: '/plataforma/sessao/encerrar',
  ROTA_SEGUNDO_FATOR: '/plataforma/segundo-fator',
  ROTA_SENHA: '/plataforma/senha',
}));
vi.mock('@/lib/sessao', async (orig) => ({
  ...(await orig<typeof import('@/lib/sessao')>()),
  temRefreshBko: mocks.temRefreshBko,
}));
vi.mock('@/lib/config/api', () => ({
  definirEmpresaAtivaPlataforma: mocks.definirEmpresaAtivaPlataforma,
  emitirTokenEmpresaPlataforma: mocks.emitirTokenEmpresaPlataforma,
}));

import { GET, destinoEmpresaSeguro } from './route';

const EMP_ID = '11111111-1111-4111-8111-111111111111';
const req = (caminho: string) => new NextRequest(`http://0.0.0.0:3000${caminho}`);

describe('Fase ERP-1D: Route Handler /plataforma/sessao/empresa/[id]', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.tokenConfig.mockResolvedValue('tok-sa');
    mocks.temRefreshBko.mockResolvedValue(false);
    mocks.definirEmpresaAtivaPlataforma.mockResolvedValue({});
    mocks.emitirTokenEmpresaPlataforma.mockResolvedValue({
      token_acesso: 'jwt-emp',
      expira_em_segundos: 900,
    });
  });

  it('ativa empresa, emite mx_acesso efêmero, limpa mx_filial e redireciona para o destino canônico', async () => {
    const r = await GET(
      req(`/plataforma/sessao/empresa/${EMP_ID}?destino=%2Fempresa%2Fdados-cadastrais%3Fcriada%3D1`),
      { params: Promise.resolve({ id: EMP_ID }) },
    );
    expect(r.status).toBe(307);
    expect(r.headers.get('location')).toBe('/empresa/dados-cadastrais?criada=1');
    expect(mocks.definirEmpresaAtivaPlataforma).toHaveBeenCalledWith('tok-sa', EMP_ID);
    expect(mocks.emitirTokenEmpresaPlataforma).toHaveBeenCalledWith('tok-sa', EMP_ID);
    expect(r.cookies.get('mx_acesso')?.value).toBe('jwt-emp');
    expect(r.cookies.get('mx_filial')?.value).toBe('');
  });

  it('sem mx_config redireciona ao login "/" sem chamar API', async () => {
    mocks.tokenConfig.mockResolvedValue(null);
    const r = await GET(req(`/plataforma/sessao/empresa/${EMP_ID}`), { params: Promise.resolve({ id: EMP_ID }) });
    expect(r.status).toBe(307);
    expect(r.headers.get('location')).toBe('/');
    expect(mocks.definirEmpresaAtivaPlataforma).not.toHaveBeenCalled();
  });

  it('com id inválido volta para /plataforma sem chamar API', async () => {
    const r = await GET(req('/plataforma/sessao/empresa/nao-uuid'), { params: Promise.resolve({ id: 'nao-uuid' }) });
    expect(r.status).toBe(307);
    expect(r.headers.get('location')).toBe('/plataforma');
    expect(mocks.definirEmpresaAtivaPlataforma).not.toHaveBeenCalled();
  });

  it('destinoEmpresaSeguro aceita apenas rotas canônicas da empresa no BKO e recusa redirect aberto', () => {
    expect(destinoEmpresaSeguro('/empresa/dados-cadastrais?criada=1')).toBe('/empresa/dados-cadastrais?criada=1');
    expect(destinoEmpresaSeguro('/empresa/integracao?aba=api')).toBe('/empresa/integracao?aba=api');
    expect(destinoEmpresaSeguro('/empresa/licencas')).toBe('/empresa/licencas');
    expect(destinoEmpresaSeguro('/acesso/usuarios')).toBe('/acesso/usuarios');
    expect(destinoEmpresaSeguro('/cadastros/filiais')).toBe('/cadastros/filiais');
    expect(destinoEmpresaSeguro('https://evil.com')).toBe('/empresa/dados-cadastrais');
    expect(destinoEmpresaSeguro('//evil.com')).toBe('/empresa/dados-cadastrais');
    expect(destinoEmpresaSeguro('/outro/caminho')).toBe('/empresa/dados-cadastrais');
  });
});
