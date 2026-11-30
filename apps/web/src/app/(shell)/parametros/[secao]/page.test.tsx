import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DescritorParametros } from '@/lib/parametros-descritor';

const m = vi.hoisted(() => ({
  perfil: 'administrador' as string,
  modulos: [{ id: 'core' }, { id: 'pedido' }] as { id: string }[],
  registro: [] as DescritorParametros[],
  buscar: vi.fn(),
}));
class NaoEncontrado extends Error {}
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => ({ value: 'token' }) }) }));
vi.mock('next/navigation', () => ({ notFound: () => { throw new NaoEncontrado('404'); }, redirect: (p: string) => { throw new Error(`REDIRECT ${p}`); } }));
vi.mock('@/lib/acoes-cliente', () => ({ salvarParametros: vi.fn() }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<typeof import('@/lib/api')>()), buscarRegistro: (...a: unknown[]) => m.buscar(...a) }));
vi.mock('@/lib/sessao', async (orig) => ({
  ...(await orig<typeof import('@/lib/sessao')>()),
  contexto: async () => ({ eu: { empresa: { fuso: 'America/Manaus' }, usuario: { perfil: m.perfil }, modulos: m.modulos }, filial: null }),
}));
vi.mock('@/lib/parametros-descritor', async (orig) => ({ ...(await orig<typeof import('@/lib/parametros-descritor')>()), get DESCRITORES_PARAMETROS() { return m.registro; } }));

import { ApiIndisponivel, SemPermissao } from '@/lib/api';
import Parametros from './page';

const falso = (modulo: DescritorParametros['modulo'], secao: string): DescritorParametros => ({
  modulo,
  secao,
  paineis: [{ id: 'p1', titulo: 'Painel falso', aConfirmar: true, campos: [{ chave: 'prefixo', rotulo: 'Prefixo', tipo: 'texto', colunas: 2 }] }],
});
const abrir = async (secao: string) => renderToStaticMarkup(await Parametros({ params: Promise.resolve({ secao }) }));

beforeEach(() => {
  m.perfil = 'administrador';
  m.modulos = [{ id: 'core' }, { id: 'pedido' }];
  m.registro = [];
  m.buscar.mockReset();
});

describe('T-0152: /parametros/[secao]', () => {
  it('seção sem descritor continua com a faixa "em montagem", sem botão e sem chamar a API', async () => {
    const h = await abrir('vendas-e-pedido');
    expect(h).toContain('Em montagem');
    expect(h).not.toContain('<button');
    expect(m.buscar).not.toHaveBeenCalled();
  });

  it('seção sem descritor e sem licença: a faixa de bloqueio, com o nome do módulo', async () => {
    m.modulos = [{ id: 'core' }];
    expect(await abrir('vendas-e-pedido')).toContain('Módulo Pedidos não licenciado · Fale com a Macuxi');
  });

  it('seção desconhecida e perfil que não administra a empresa: 404', async () => {
    await expect(abrir('inexistente')).rejects.toThrow('404');
    m.perfil = 'faturista';
    await expect(abrir('geral')).rejects.toThrow('404');
  });

  it('com descritor registrado, lê GET /v1/<módulo>/parametros/<seção> e monta o painel com o selo e Descartar · Salvar', async () => {
    m.registro = [falso('pedido', 'vendas-e-pedido')];
    m.buscar.mockResolvedValue({ valores: { prefixo: 'PV-' }, padroes: [] });
    const h = await abrir('vendas-e-pedido');
    expect(m.buscar.mock.calls[0]?.[0]).toBe('/v1/pedido/parametros/vendas-e-pedido');
    expect(h).toMatch(/<h1>Vendas e pedido<\/h1>/);
    expect(h).toMatch(/<h2[^>]*>Painel falso<\/h2>/);
    expect(h).toContain('a confirmar');
    expect(h).toContain('value="PV-"');
    expect([...h.slice(h.indexOf('rodape-pagina')).matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((x) => x[1])).toEqual(['Descartar', 'Salvar']);
  });

  it('o painel só aparece se a seção tem descritor registrado para o módulo: descritor de outra seção não vaza', async () => {
    m.registro = [falso('pedido', 'fiscal')];
    expect(await abrir('vendas-e-pedido')).toContain('Em montagem');
    expect(m.buscar).not.toHaveBeenCalled();
  });

  it('módulo do descritor sem licença: faixa de bloqueio, sem leitura na API e sem botão', async () => {
    m.registro = [falso('pedido', 'vendas-e-pedido')];
    m.modulos = [{ id: 'core' }];
    const h = await abrir('vendas-e-pedido');
    expect(h).toContain('Módulo Pedidos não licenciado · Fale com a Macuxi');
    expect(m.buscar).not.toHaveBeenCalled();
    expect(h).not.toContain('<button');
  });

  it('rota inexistente na API (404): só o título; 403 e API fora do ar viram texto fixo, sem painel', async () => {
    m.registro = [falso('pedido', 'vendas-e-pedido')];
    m.buscar.mockResolvedValue(null);
    let h = await abrir('vendas-e-pedido');
    expect(h).toMatch(/<h2[^>]*>Painel falso<\/h2>/);
    expect(h).not.toContain('<input');
    m.buscar.mockRejectedValue(new SemPermissao());
    h = await abrir('vendas-e-pedido');
    expect(h).toContain('Seu perfil não pode ver estes parâmetros.');
    m.buscar.mockRejectedValue(new ApiIndisponivel('x'));
    h = await abrir('vendas-e-pedido');
    expect(h).toContain('Não foi possível carregar estes parâmetros agora.');
    expect(h).not.toContain('painel-parametros');
  });
});
