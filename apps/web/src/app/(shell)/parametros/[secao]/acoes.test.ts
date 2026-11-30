import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DescritorParametros } from '@/lib/parametros-descritor';

const m = vi.hoisted(() => ({
  perfil: 'administrador' as string,
  modulos: [{ id: 'pedido' }] as { id: string }[],
  acesso: 'token' as string | undefined,
  escrever: vi.fn(),
  revalidar: vi.fn(),
  registro: [] as DescritorParametros[],
}));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => (m.acesso ? { value: m.acesso } : undefined) }) }));
vi.mock('next/cache', () => ({ revalidatePath: m.revalidar }));
vi.mock('next/navigation', () => ({ redirect: (p: string) => { throw new Error(`REDIRECT ${p}`); } }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<typeof import('@/lib/api')>()), escreverJson: (...a: unknown[]) => m.escrever(...a) }));
vi.mock('@/lib/sessao', async (orig) => ({
  ...(await orig<typeof import('@/lib/sessao')>()),
  contexto: async () => ({ eu: { usuario: { perfil: m.perfil }, modulos: m.modulos }, filial: null }),
}));
vi.mock('@/lib/parametros-descritor', async (orig) => ({ ...(await orig<typeof import('@/lib/parametros-descritor')>()), get DESCRITORES_PARAMETROS() { return m.registro; } }));

import { ApiIndisponivel } from '@/lib/api';
import { salvarParametros } from './acoes';

const descritor: DescritorParametros = { modulo: 'pedido', secao: 'vendas-e-pedido', paineis: [{ id: 'p', titulo: 'Pedido', campos: [{ chave: 'prefixo', rotulo: 'Prefixo', tipo: 'texto' }, { chave: 'numero_inicial', rotulo: 'Número', tipo: 'numero', min: 1 }] }] };
const pedido = (corpo: unknown = { numero_inicial: 20 }) => ({ secao: 'vendas-e-pedido', modulo: 'pedido', corpo, idempotencia: 'chave-de-teste-1' });

beforeEach(() => {
  m.perfil = 'administrador';
  m.modulos = [{ id: 'pedido' }];
  m.acesso = 'token';
  m.registro = [descritor];
  m.escrever.mockReset().mockResolvedValue({ ok: true, status: 200, corpo: {} });
  m.revalidar.mockReset();
});

describe('T-0152: salvar Parâmetros (PUT parcial pelo shell)', () => {
  it('grava só o corpo recebido em PUT /v1/<módulo>/parametros/<seção>, com a Idempotency-Key, e recarrega a página', async () => {
    const r = await salvarParametros(pedido());
    expect(r.ok).toBe(true);
    expect(m.escrever).toHaveBeenCalledWith('PUT', '/v1/pedido/parametros/vendas-e-pedido', { numero_inicial: 20 }, 'token', { idempotencia: 'chave-de-teste-1' });
    expect(m.revalidar).toHaveBeenCalledWith('/parametros/vendas-e-pedido');
  });

  it('o caminho sai do descritor, nunca do cliente: módulo ou seção sem descritor não chama a API', async () => {
    for (const p of [{ ...pedido(), modulo: 'fiscal' }, { ...pedido(), secao: 'geral' }, { ...pedido(), modulo: '../core', secao: 'x' }]) {
      expect((await salvarParametros(p)).ok).toBe(false);
    }
    m.registro = [];
    expect((await salvarParametros(pedido())).ok).toBe(false);
    expect(m.escrever).not.toHaveBeenCalled();
  });

  it('perfil que não administra a empresa e módulo sem licença são recusados antes da API (RN-CORE-02)', async () => {
    m.perfil = 'vendedor';
    expect((await salvarParametros(pedido())).ok).toBe(false);
    m.perfil = 'administrador';
    m.modulos = [{ id: 'core' }];
    expect((await salvarParametros(pedido())).mensagem).toMatch(/licença/);
    expect(m.escrever).not.toHaveBeenCalled();
  });

  it('corpo com campo fora do descritor, valor do tipo errado, vazio ou chave curta demais não chega à API', async () => {
    for (const corpo of [{ outro: 1 }, { numero_inicial: '20' }, { numero_inicial: 0 }, {}, null]) expect((await salvarParametros(pedido(corpo))).ok, JSON.stringify(corpo)).toBe(false);
    expect((await salvarParametros({ ...pedido(), idempotencia: 'curta' })).ok).toBe(false);
    expect(m.escrever).not.toHaveBeenCalled();
  });

  it('sem cookie de acesso: sessão expirada; erro 422 da API vira a mensagem e o campo do contrato', async () => {
    m.acesso = undefined;
    expect((await salvarParametros(pedido())).ok).toBe(false);
    m.acesso = 'token';
    m.escrever.mockResolvedValue({ ok: false, status: 422, corpo: { codigo: 'RN', mensagem: 'O número inicial é menor que o último usado.', campos: { numero_inicial: 'Menor que o último usado.' } } });
    const r = await salvarParametros(pedido());
    expect(r).toMatchObject({ ok: false, mensagem: 'O número inicial é menor que o último usado.', campos: { numero_inicial: 'Menor que o último usado.' }, definitivo: true });
    expect(m.revalidar).not.toHaveBeenCalled();
  });

  it('API fora do ar vira texto fixo', async () => {
    m.escrever.mockRejectedValue(new ApiIndisponivel('x'));
    expect(await salvarParametros(pedido())).toMatchObject({ ok: false, mensagem: 'Sem resposta do servidor. Tente de novo em instantes.' });
  });
});
