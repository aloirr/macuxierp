import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  renovarComMotivo: vi.fn(),
  buscarEu: vi.fn(),
  emitirTokenEmpresaPlataforma: vi.fn(),
  consultarSessao: vi.fn(),
}));

vi.mock('@/lib/api', () => ({
  renovarComMotivo: mocks.renovarComMotivo,
  buscarEu: mocks.buscarEu,
  ApiIndisponivel: class extends Error {},
}));
vi.mock('@/lib/config/api', () => ({
  emitirTokenEmpresaPlataforma: mocks.emitirTokenEmpresaPlataforma,
}));
vi.mock('@/lib/sessao-situacao', () => ({
  consultarSessao: mocks.consultarSessao,
}));

import { ErroPlataforma } from '@/lib/config/erros';
import { GET } from './route';

function criarReq(
  caminho: string,
  opcoes: { cookie?: string; referer?: string; host?: string; forwardedHost?: string } = {},
) {
  const headers: Record<string, string> = {
    host: opcoes.host ?? '0.0.0.0:3000',
    'x-forwarded-host': opcoes.forwardedHost ?? 'erp.macuxifdv.com.br',
    'x-forwarded-proto': 'https',
  };
  if (opcoes.cookie) headers.cookie = opcoes.cookie;
  if (opcoes.referer) headers.referer = opcoes.referer;
  return new NextRequest(`http://0.0.0.0:3000${caminho}`, { headers });
}

describe('GET /sessao/renovar — preservação da rota atual via ?destino e Referer seguro', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.renovarComMotivo.mockResolvedValue({ acesso: 'acesso-novo', refresh: 'refresh-novo' });
    mocks.emitirTokenEmpresaPlataforma.mockResolvedValue({
      token_acesso: 'efemero-novo',
      expira_em_segundos: 900,
    });
    mocks.buscarEu.mockResolvedValue({ empresa: { id: 'emp-1' }, filiais: [] });
    mocks.consultarSessao.mockResolvedValue({ tipo: 'sem-sessao' });
  });

  it.each([
    ['https://erp.macuxifdv.com.br/plataforma/banco-dados', '/plataforma/banco-dados'],
    ['https://erp.macuxifdv.com.br/plataforma/banco-dados?aba=trocar', '/plataforma/banco-dados?aba=trocar'],
    ['https://erp.macuxifdv.com.br/cadastros/clientes?pagina=2', '/cadastros/clientes?pagina=2'],
    ['https://erp.macuxifdv.com.br/pedido/pedidos', '/pedido/pedidos'],
  ])('sem ?destino, com Referer do mesmo host (%s), renova mx_config e volta para %s (nunca "/")', async (referer, esperado) => {
    const r = await GET(criarReq('/sessao/renovar', { cookie: 'mx_config=tok-sa', referer }));
    expect(r.status).toBe(307);
    expect(r.headers.get('location')).toBe(esperado);
    expect(r.cookies.get('mx_acesso')?.value).toBe('efemero-novo');
  });

  it.each([
    ['https://erp.macuxifdv.com.br/cadastros/clientes?pagina=2', '/cadastros/clientes?pagina=2'],
    ['https://erp.macuxifdv.com.br/pedido/pedidos', '/pedido/pedidos'],
  ])('sem ?destino, com Referer do mesmo host (%s), renova mx_refresh e volta para %s', async (referer, esperado) => {
    const r = await GET(criarReq('/sessao/renovar', { cookie: 'mx_refresh=ref-1', referer }));
    expect(r.status).toBe(307);
    expect(r.headers.get('location')).toBe(esperado);
    expect(r.cookies.get('mx_acesso')?.value).toBe('acesso-novo');
    expect(r.cookies.get('mx_refresh')?.value).toBe('refresh-novo');
  });

  it.each([
    'https://evil.example/plataforma/banco-dados',
    'https://erp.macuxifdv.com.br.evil.example/plataforma/banco-dados',
    'http://evil.example/pedido/pedidos',
    'javascript:alert(1)',
    '//evil.example/plataforma/banco-dados',
  ])('ignora Referer de host externo ou esquema inválido (%s) e cai seguro em "/" (anti-open-redirect)', async (referer) => {
    const r = await GET(criarReq('/sessao/renovar', { cookie: 'mx_config=tok-sa', referer }));
    expect(r.status).toBe(307);
    expect(r.headers.get('location')).toBe('/');
  });

  it.each([
    'https://erp.macuxifdv.com.br/login',
    'https://erp.macuxifdv.com.br/sessao',
    'https://erp.macuxifdv.com.br/sessao/renovar',
    'https://erp.macuxifdv.com.br/sessao/renovar?destino=%2F',
    'https://erp.macuxifdv.com.br/plataforma/sessao/encerrar',
    'https://erp.macuxifdv.com.br/plataforma/segundo-fator',
    'https://erp.macuxifdv.com.br/senha',
    'https://erp.macuxifdv.com.br/plataforma/senha',
  ])('ignora Referer de rota interna de autenticação/sessão (%s) para evitar loops', async (referer) => {
    const r = await GET(criarReq('/sessao/renovar', { cookie: 'mx_config=tok-sa', referer }));
    expect(r.status).toBe(307);
    expect(r.headers.get('location')).toBe('/');
  });

  it('prioriza ?destino explícito sobre o cabeçalho Referer', async () => {
    const r = await GET(
      criarReq('/sessao/renovar?destino=%2Fpedido%2Fpedidos', {
        cookie: 'mx_config=tok-sa',
        referer: 'https://erp.macuxifdv.com.br/plataforma/banco-dados',
      }),
    );
    expect(r.status).toBe(307);
    expect(r.headers.get('location')).toBe('/pedido/pedidos');
  });

  it('quando Superadmin não tem empresa ativa (404), preserva rota /plataforma/* vinda do Referer', async () => {
    mocks.emitirTokenEmpresaPlataforma.mockRejectedValueOnce(new ErroPlataforma(404, 'SEM_EMPRESA_ATIVA'));
    const r = await GET(
      criarReq('/sessao/renovar', {
        cookie: 'mx_config=tok-sa',
        referer: 'https://erp.macuxifdv.com.br/plataforma/banco-dados',
      }),
    );
    expect(r.status).toBe(307);
    expect(r.headers.get('location')).toBe('/plataforma/banco-dados');
    expect(r.cookies.get('mx_acesso')?.value).toBe('');
  });
});
