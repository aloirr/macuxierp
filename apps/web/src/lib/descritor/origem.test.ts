/** Origem da cópia (`?de=<id>`, T-0147): só UUID inteiro; falha que não é de sessão devolve null (o formulário abre em branco). */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { NaoAutenticado } from '@/lib/api';
import { PAGINAS_REGISTRADAS } from '@/lib/paginas';
import { ROTA_TRANSFERIR_CARTEIRA } from '@/lib/telas/cadastros-outros';
import { idDaOrigem, lerOrigem } from './origem';

const api = vi.hoisted(() => ({ registro: vi.fn() }));
vi.mock('@/lib/api', async (original) => ({ ...(await original<typeof import('@/lib/api')>()), buscarRegistro: api.registro }));

const ID = '3f1d5a07-7b0e-4a52-9d3c-4a6b8e2f1c70';
const caminho = (id: string) => `/v1/x/${id}`;
beforeEach(() => api.registro.mockReset());

describe('lerOrigem', () => {
  it('só lê com UUID inteiro; texto, sobra ou vazio nunca chegam à API', async () => {
    for (const de of [undefined, null, '', 'x', `${ID}/..`, `../${ID}`]) expect(await lerOrigem(de, caminho, z.unknown(), 't')).toBeNull();
    expect(idDaOrigem(ID)).toBe(ID);
    expect(idDaOrigem(`${ID}x`)).toBeUndefined();
    expect(api.registro).not.toHaveBeenCalled();
  });

  it('devolve o registro; 404 e falha comum viram null; a falha de sessão sobe', async () => {
    api.registro.mockResolvedValueOnce({ a: 1 });
    expect(await lerOrigem(ID, caminho, z.unknown(), 't')).toEqual({ a: 1 });
    expect(api.registro.mock.calls[0]?.[0]).toBe(`/v1/x/${ID}`);
    api.registro.mockResolvedValueOnce(null);
    expect(await lerOrigem(ID, caminho, z.unknown(), 't')).toBeNull();
    api.registro.mockRejectedValueOnce(new Error('5xx'));
    expect(await lerOrigem(ID, caminho, z.unknown(), 't')).toBeNull();
    api.registro.mockRejectedValueOnce(new NaoAutenticado());
    await expect(lerOrigem(ID, caminho, z.unknown(), 't')).rejects.toBeInstanceOf(NaoAutenticado);
  });
});

describe('página fora do rodapé (RD-2467)', () => {
  it('a própria página declara que sai do rodapé; o shell não conhece a rota', () => {
    expect(PAGINAS_REGISTRADAS.find((p) => p.rota === ROTA_TRANSFERIR_CARTEIRA)?.foraDoRodape).toBe(true);
    expect(PAGINAS_REGISTRADAS.filter((p) => p.foraDoRodape)).toHaveLength(1);
  });
});
