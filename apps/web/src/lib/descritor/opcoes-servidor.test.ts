/** Leitura por id no servidor (T-0150): só pede o que a tela usa, em blocos, e distingue "removido" de "não carregou". */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TrocarSenhaPendente } from '@/lib/troca-pendente';
import { opcoesComUsados, rotulosPorIds } from './opcoes-servidor';

const api = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@/lib/api', async (original) => ({ ...(await original<typeof import('@/lib/api')>()), getValidado: api.get }));

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const P = '/v1/cadastros/produtos';
const resposta = (...ns: number[]) => ({ itens: ns.map((n) => ({ id: id(n), codigo: `P${n}`, descricao: `Produto ${n}` })), proximo_cursor: null });

beforeEach(() => { api.get.mockReset(); });

describe('rotulosPorIds', () => {
  it('pede só os ids das linhas, sem repetir, e devolve "código · descrição"', async () => {
    api.get.mockResolvedValue(resposta(1, 2));
    const r = await rotulosPorIds(P, [id(1), id(2), id(1)], 't', 'gerente');
    expect(api.get).toHaveBeenCalledTimes(1);
    expect(api.get.mock.calls[0]?.[0]).toBe(`${P}?ids=${encodeURIComponent(`${id(1)},${id(2)}`)}&limite=2`);
    expect(api.get.mock.calls[0]?.[0]).not.toContain('limite=200');
    expect(r.falhou).toBe(false);
    expect(r.rotulos.get(id(1))).toBe('P1 · Produto 1');
  });
  it('sem ids não consulta nada', async () => {
    expect((await rotulosPorIds(P, [], 't', 'gerente')).rotulos.size).toBe(0);
    expect(api.get).not.toHaveBeenCalled();
  });
  it('um bloco que falha marca `falhou` e os outros seguem', async () => {
    api.get.mockRejectedValueOnce(new Error('rede')).mockResolvedValueOnce(resposta(101));
    const r = await rotulosPorIds(P, Array.from({ length: 101 }, (_, i) => id(i + 1)), 't', 'gerente');
    expect(r.falhou).toBe(true);
    expect(r.rotulos.get(id(101))).toBe('P101 · Produto 101');
  });
  it('sessão vencida sobe (a tela redireciona), não vira rótulo', async () => {
    api.get.mockImplementation(() => { throw new TrocarSenhaPendente(); });
    let erro: unknown = null;
    try { await rotulosPorIds(P, [id(1)], 't', 'gerente'); } catch (e) { erro = e; }
    expect(erro instanceof TrocarSenhaPendente).toBe(true);
  });
});

describe('opcoesComUsados', () => {
  it('lista curta + só o valor usado que ela não traz', async () => {
    api.get.mockResolvedValueOnce(resposta(1)).mockResolvedValueOnce(resposta(2));
    const r = await opcoesComUsados(P, [id(1), id(2)], 't', 'gerente');
    expect(api.get.mock.calls[1]?.[0]).toContain(`ids=${id(2)}`);
    expect(r.opcoes.map((o) => o.valor)).toEqual([id(1), id(2)]);
  });
  it('tudo na lista curta: nenhuma consulta por id', async () => {
    api.get.mockResolvedValueOnce(resposta(1));
    await opcoesComUsados(P, [id(1)], 't', 'gerente');
    expect(api.get).toHaveBeenCalledTimes(1);
  });
});
