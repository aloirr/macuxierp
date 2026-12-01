/** Server Action da busca (T-0150): só produto e cliente, só de 2 caracteres em diante, com licença do cadastros e o perfil do rótulo. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buscarOpcoes } from './acoes-busca';

const m = vi.hoisted(() => ({ get: vi.fn(), acesso: vi.fn(), cookie: 'tok' as string | undefined }));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => (m.cookie ? { value: m.cookie } : undefined) }) }));
vi.mock('next/navigation', () => ({ redirect: (d: string) => { throw new Error(`REDIRECT ${d}`); } }));
vi.mock('@/lib/acesso-modulo', () => ({ temAcessoAoModulo: m.acesso }));
vi.mock('@/lib/sessao', () => ({ COOKIE_ACESSO: 'acesso', contexto: async () => ({ eu: { usuario: { perfil: 'vendedor' } } }) }));
vi.mock('@/lib/api', async (original) => ({ ...(await original<typeof import('@/lib/api')>()), getValidado: m.get }));

const ID = '3f1d5a07-7b0e-4a52-9d3c-4a6b8e2f1c70';
beforeEach(() => { m.get.mockReset().mockResolvedValue({ itens: [{ id: ID, razao_social: 'Bar do Zé', documento: '11444777000161' }] }); m.acesso.mockReset().mockResolvedValue(true); m.cookie = 'tok'; });

describe('buscarOpcoes', () => {
  it('consulta com busca e limite 20 e devolve o rótulo no perfil de quem busca (vendedor não vê documento)', async () => {
    const r = await buscarOpcoes('/v1/cadastros/clientes', 'bar');
    expect(m.get.mock.calls[0]?.[0]).toBe('/v1/cadastros/clientes?busca=bar&limite=20');
    expect(r).toMatchObject({ ok: true, opcoes: [{ valor: ID, rotulo: 'Bar do Zé' }] });
  });
  it('menos de 2 caracteres, fonte fora de produto e cliente ou tipo errado: sem consulta', async () => {
    for (const [f, t] of [['/v1/cadastros/clientes', 'b'], ['/v1/cadastros/vendedores', 'ab'], ['/v1/pedido/pedidos', 'ab'], ['/v1/cadastros/produtos?x=1', 'ab']] as const) {
      expect(await buscarOpcoes(f, t)).toEqual({ ok: true, opcoes: [] });
    }
    expect(await buscarOpcoes('/v1/cadastros/produtos', 7 as unknown as string)).toEqual({ ok: true, opcoes: [] });
    expect(m.get).not.toHaveBeenCalled();
  });
  it('sem licença ou perfil: recusa sem consultar a API', async () => {
    m.acesso.mockResolvedValue(false);
    expect(await buscarOpcoes('/v1/cadastros/produtos', 'agua')).toEqual({ ok: false, mensagem: 'Seu perfil não pode ver estes dados.' });
    expect(m.get).not.toHaveBeenCalled();
  });
  it('sessão expirada e falha da API viram mensagem fixa, sem o texto digitado', async () => {
    m.cookie = undefined;
    expect(await buscarOpcoes('/v1/cadastros/produtos', 'agua')).toMatchObject({ ok: false });
    m.cookie = 'tok';
    m.get.mockRejectedValueOnce(new Error('agua'));
    const r = await buscarOpcoes('/v1/cadastros/produtos', 'agua');
    expect(r).toEqual({ ok: false, mensagem: 'Não foi possível buscar agora.' });
  });
});
