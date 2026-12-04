import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MatrizPerfisAcesso } from '@macuxierp/core/contracts';

const mockContexto = vi.fn();
const mockCookies = vi.fn();
const mockEscreverJson = vi.fn();
const mockRevalidatePath = vi.fn();

vi.mock('@/lib/sessao', () => ({ COOKIE_ACESSO: 'macuxierp_acesso', contexto: () => mockContexto() }));
vi.mock('next/headers', () => ({ cookies: () => mockCookies() }));
vi.mock('next/cache', () => ({ revalidatePath: (p: string) => mockRevalidatePath(p) }));
vi.mock('next/navigation', () => ({ redirect: vi.fn() }));
vi.mock('@/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/api')>();
  return { ...real, escreverJson: (...args: unknown[]) => mockEscreverJson(...args) };
});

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

  it('valida nome mínimo antes de chamar a API', async () => {
    const r = await criarPerfilAcessoAcao({ nome: 'A', base_perfil: 'leitura', escopo: '', permissoes: MATRIZ }, 'k1');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.campos?.nome).toBeTruthy();
    expect(mockEscreverJson).not.toHaveBeenCalled();
  });

  it('recusa UUID inválido em editar, situação e excluir', async () => {
    expect((await editarPerfilAcessoAcao('nao-uuid', { nome: 'Teste', base_perfil: 'leitura', permissoes: MATRIZ }, 'k2')).ok).toBe(false);
    expect((await alterarSituacaoPerfilAcessoAcao('nao-uuid', false, 'k3')).ok).toBe(false);
    expect((await excluirPerfilAcessoAcao('nao-uuid')).ok).toBe(false);
    expect(mockEscreverJson).not.toHaveBeenCalled();
  });

  it('bloqueia perfil sem permissão core.usuario.gerir', async () => {
    mockContexto.mockResolvedValue({
      eu: { usuario: { perfil: 'vendedor' }, modulos: [{ id: 'core' }] },
    });
    const r = await criarPerfilAcessoAcao({ nome: 'Auxiliar', base_perfil: 'leitura', permissoes: MATRIZ }, 'k4');
    expect(r.ok).toBe(false);
    expect(mockEscreverJson).not.toHaveBeenCalled();
  });

  it('cria perfil com Idempotency-Key e revalida /acesso/perfis', async () => {
    mockEscreverJson.mockResolvedValue({ ok: true, status: 201, corpo: { id: ID } });
    const r = await criarPerfilAcessoAcao({ nome: 'Faturista Regional', base_perfil: 'faturista', escopo: 'NF-e regional', permissoes: MATRIZ }, 'k-criar');
    expect(r).toEqual({ ok: true });
    expect(mockEscreverJson).toHaveBeenCalledWith('POST', '/v1/core/perfis-acesso', expect.objectContaining({ nome: 'Faturista Regional' }), 'tok-teste', { idempotencia: 'k-criar' });
    expect(mockRevalidatePath).toHaveBeenCalledWith('/acesso/perfis');
  });

  it('propaga mensagem 409/422 da API ao editar, inativar ou excluir', async () => {
    mockEscreverJson.mockResolvedValue({
      ok: false,
      status: 409,
      corpo: { mensagem: 'Este perfil possui usuários vinculados. Transfira-os antes de excluir.' },
    });
    const r = await excluirPerfilAcessoAcao(ID);
    expect(r).toEqual({ ok: false, erro: 'Este perfil possui usuários vinculados. Transfira-os antes de excluir.' });
    expect(mockRevalidatePath).not.toHaveBeenCalled();
  });
});
