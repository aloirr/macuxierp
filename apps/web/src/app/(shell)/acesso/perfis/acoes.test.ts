import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MatrizPerfisAcesso } from '@macuxierp/core/contracts';

const mockContexto = vi.fn();
const mockCookies = vi.fn();
const mockEscreverJson = vi.fn();
const mockRevalidatePath = vi.fn();
const mockRedirect = vi.fn();

vi.mock('@/lib/sessao', () => ({ COOKIE_ACESSO: 'macuxierp_acesso', contexto: () => mockContexto() }));
vi.mock('next/headers', () => ({ cookies: () => mockCookies() }));
vi.mock('next/cache', () => ({ revalidatePath: (p: string) => mockRevalidatePath(p) }));
vi.mock('next/navigation', () => ({ redirect: (p: string) => mockRedirect(p) }));
vi.mock('@/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/api')>();
  return { ...real, escreverJson: (...args: unknown[]) => mockEscreverJson(...args) };
});

import { ApiIndisponivel, NaoAutenticado } from '@/lib/api';
import { ROTA_SENHA, TrocarSenhaPendente } from '@/lib/troca-pendente';
import {
  alterarSituacaoPerfilAcessoAcao,
  criarPerfilAcessoAcao,
  editarPerfilAcessoAcao,
  excluirPerfilAcessoAcao,
} from './acoes';

const MATRIZ: MatrizPerfisAcesso = {
  empresa: { ver: true, criar: false, editar: false, inativar: false },
  cadastros: { ver: true, criar: true, editar: true, inativar: false },
  precos_credito: { ver: true, criar: false, editar: false, inativar: false },
  pedidos: { ver: true, criar: true, editar: true, inativar: false },
  faturamento: { ver: true, criar: false, editar: false, inativar: false },
  fiscal: { ver: false, criar: false, editar: false, inativar: false },
  integracao_fdv: { ver: false, criar: false, editar: false, inativar: false },
};

const ID = '00000000-0000-4000-8000-000000000010';

describe('P2-3: server actions de perfis de acesso (/acesso/perfis)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockContexto.mockResolvedValue({
      eu: { usuario: { perfil: 'administrador' }, modulos: [{ id: 'core' }] },
    });
    mockCookies.mockResolvedValue({ get: () => ({ value: 'tok-teste' }) });
  });

  it('valida nome mínimo antes de chamar a API e sinaliza chaveNova', async () => {
    const r = await criarPerfilAcessoAcao({ nome: 'A', base_perfil: 'leitura', escopo: '', permissoes: MATRIZ }, 'k1');
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.campos?.nome).toBeTruthy();
      expect(r.chaveNova).toBe(true);
    }
    expect(mockEscreverJson).not.toHaveBeenCalled();
  });

  it('recusa UUID inválido em editar, situação e excluir', async () => {
    expect((await editarPerfilAcessoAcao('nao-uuid', { nome: 'Teste', base_perfil: 'leitura', permissoes: MATRIZ }, 'k2')).ok).toBe(false);
    expect((await alterarSituacaoPerfilAcessoAcao('nao-uuid', false, 'k3')).ok).toBe(false);
    expect((await excluirPerfilAcessoAcao('nao-uuid')).ok).toBe(false);
    expect(mockEscreverJson).not.toHaveBeenCalled();
  });

  it('bloqueia perfil sem permissão core.usuario.gerir ou empresa sem licença core', async () => {
    mockContexto.mockResolvedValueOnce({ eu: { usuario: { perfil: 'vendedor' }, modulos: [{ id: 'core' }] } });
    expect((await criarPerfilAcessoAcao({ nome: 'Auxiliar', base_perfil: 'leitura', permissoes: MATRIZ }, 'k4')).ok).toBe(false);

    mockContexto.mockResolvedValueOnce({ eu: { usuario: { perfil: 'administrador' }, modulos: [{ id: 'pedido' }] } });
    expect((await criarPerfilAcessoAcao({ nome: 'Auxiliar', base_perfil: 'leitura', permissoes: MATRIZ }, 'k5')).ok).toBe(false);
    expect(mockEscreverJson).not.toHaveBeenCalled();
  });

  it('cria, edita, altera situação e exclui com Idempotency-Key e revalidatePath', async () => {
    mockEscreverJson.mockResolvedValue({ ok: true, status: 200, corpo: { id: ID } });

    expect(await criarPerfilAcessoAcao({ nome: 'Faturista Regional', base_perfil: 'faturista', escopo: 'NF-e', permissoes: MATRIZ }, 'k-criar')).toEqual({ ok: true });
    expect(mockEscreverJson).toHaveBeenCalledWith('POST', '/v1/core/perfis-acesso', expect.objectContaining({ nome: 'Faturista Regional' }), 'tok-teste', { idempotencia: 'k-criar' });

    expect(await editarPerfilAcessoAcao(ID, { nome: 'Faturista Pleno', base_perfil: 'faturista', escopo: 'NF-e', permissoes: MATRIZ }, 'k-editar')).toEqual({ ok: true });
    expect(mockEscreverJson).toHaveBeenCalledWith('PUT', `/v1/core/perfis-acesso/${ID}`, expect.objectContaining({ nome: 'Faturista Pleno' }), 'tok-teste', { idempotencia: 'k-editar' });

    expect(await alterarSituacaoPerfilAcessoAcao(ID, false, 'k-sit')).toEqual({ ok: true });
    expect(mockEscreverJson).toHaveBeenCalledWith('PATCH', `/v1/core/perfis-acesso/${ID}/situacao`, { ativo: false }, 'tok-teste', { idempotencia: 'k-sit' });

    expect(await excluirPerfilAcessoAcao(ID)).toEqual({ ok: true });
    expect(mockEscreverJson).toHaveBeenCalledWith('DELETE', `/v1/core/perfis-acesso/${ID}`, undefined, 'tok-teste', {});
    expect(mockRevalidatePath).toHaveBeenCalledTimes(4);
    expect(mockRevalidatePath).toHaveBeenCalledWith('/acesso/perfis');
  });

  it('devolve chaveNova em erros definitivos 4xx (403/404/409/422) e preserva a chave em 5xx/ApiIndisponivel', async () => {
    for (const [status, mensagem] of [
      [403, 'Sem permissão.'],
      [404, 'Não encontrado.'],
      [409, 'Este perfil possui usuários vinculados. Transfira-os antes de excluir.'],
      [422, 'O perfil Administrador não pode ser inativado.'],
    ] as const) {
      mockEscreverJson.mockResolvedValueOnce({ ok: false, status, corpo: { mensagem } });
      const r = await alterarSituacaoPerfilAcessoAcao(ID, false, `k-${status}`);
      expect(r).toEqual({ ok: false, erro: mensagem, chaveNova: true });
    }

    mockEscreverJson.mockResolvedValueOnce({ ok: false, status: 503, corpo: null });
    const r503 = await criarPerfilAcessoAcao({ nome: 'Teste 503', base_perfil: 'leitura', permissoes: MATRIZ }, 'k-503');
    expect(r503.ok).toBe(false);
    if (!r503.ok) expect(r503.chaveNova).toBeUndefined();

    mockEscreverJson.mockRejectedValueOnce(new ApiIndisponivel('rede'));
    const rRede = await criarPerfilAcessoAcao({ nome: 'Teste Rede', base_perfil: 'leitura', permissoes: MATRIZ }, 'k-rede');
    expect(rRede.ok).toBe(false);
    if (!rRede.ok) expect(rRede.chaveNova).toBeUndefined();
  });

  it('trata NaoAutenticado, TrocarSenhaPendente e ApiIndisponivel vindos de contexto() ou escreverJson()', async () => {
    mockEscreverJson.mockRejectedValueOnce(new NaoAutenticado());
    const r401 = await excluirPerfilAcessoAcao(ID);
    expect(r401.ok).toBe(false);
    if (!r401.ok) expect(r401.chaveNova).toBe(true);

    mockContexto.mockRejectedValueOnce(new ApiIndisponivel('contexto fora'));
    const rCtx = await excluirPerfilAcessoAcao(ID);
    expect(rCtx.ok).toBe(false);

    mockRedirect.mockImplementationOnce(() => { throw new Error('NEXT_REDIRECT'); });
    mockContexto.mockRejectedValueOnce(new TrocarSenhaPendente());
    await expect(excluirPerfilAcessoAcao(ID)).rejects.toThrow('NEXT_REDIRECT');
    expect(mockRedirect).toHaveBeenCalledWith(ROTA_SENHA);
  });
});
