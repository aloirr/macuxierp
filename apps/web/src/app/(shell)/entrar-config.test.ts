import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MENSAGEM_SEM_ACESSO_CONFIG } from '@macuxierp/platform-sdk';
import type { ResultadoEntrarConfig } from '@/lib/entrar-config';
import { FALHA } from '@/lib/textos';

const m = vi.hoisted(() => ({
  r: { tipo: 'indisponivel' } as ResultadoEntrarConfig,
  refresh: undefined as string | undefined,
  set: vi.fn(),
  redirect: vi.fn((para: string) => { throw new Error(`redirect:${para}`); }),
  chamada: vi.fn(),
}));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => (m.refresh ? { value: m.refresh } : undefined), set: m.set }) }));
vi.mock('next/navigation', () => ({ redirect: m.redirect }));
vi.mock('@/lib/entrar-config', () => ({ entrarConfigPeloBko: async (refresh: string) => { m.chamada(refresh); return m.r; } }));

let acao: typeof import('./entrar-config').entrarConfigAction;
beforeAll(async () => { acao = (await import('./entrar-config')).entrarConfigAction; }, 30_000);
beforeEach(() => { m.set.mockClear(); m.redirect.mockClear(); m.chamada.mockClear(); m.refresh = 'macuxierp_refresh=r1'; });

describe('C1 (45 A): ação "Configuração" do menu', () => {
  it('ok: grava o mx_config (Path=/plataforma, prazo da API) e vai ao /plataforma', async () => {
    m.r = { tipo: 'ok', token: 'tk1', expira_em: new Date(Date.now() + 3_600_000).toISOString() };
    await expect(acao({})).rejects.toThrow(/^redirect:\/plataforma$/);
    expect(m.chamada).toHaveBeenCalledWith('macuxierp_refresh=r1');
    expect(m.set).toHaveBeenCalledWith('mx_config', 'tk1', expect.objectContaining({ path: '/plataforma', httpOnly: true, sameSite: 'strict' }));
    expect(m.set.mock.calls[0]![2].maxAge).toBeLessThanOrEqual(3600);
  });
  it.each([
    ['empresas', '/plataforma'],
    ['integracao', '/plataforma/integracoes/fdv'],
    ['notificacoes', '/plataforma/notificacoes'],
    ['usuarios', '/plataforma/acesso'],
    ['auditoria', '/plataforma/acesso/auditoria'],
  ])('destino "%s" (lista fechada) vai a %s', async (chave, rota) => {
    m.r = { tipo: 'ok', token: 'tk1', expira_em: new Date(Date.now() + 3_600_000).toISOString() };
    const f = new FormData();
    f.set('destino', chave);
    await expect(acao({}, f)).rejects.toThrow(`redirect:${rota}`);
  });
  it.each(['https://evil.com/x', '//evil.com', '/config', '/plataforma/empresas/1', '../x', 'constructor', ''])('destino fora da lista (%j) cai em Empresas, nunca na URL recebida', async (valor) => {
    m.r = { tipo: 'ok', token: 'tk1', expira_em: new Date(Date.now() + 3_600_000).toISOString() };
    const f = new FormData();
    f.set('destino', valor);
    await expect(acao({}, f)).rejects.toThrow(/^redirect:\/plataforma$/);
  });
  it('401 volta ao login; troca pendente vai à troca de senha', async () => {
    m.r = { tipo: 'sessao' };
    await expect(acao({})).rejects.toThrow(/^redirect:\/$/);
    m.r = { tipo: 'trocar_senha' };
    await expect(acao({})).rejects.toThrow(/redirect:\/senha/);
    expect(m.set).not.toHaveBeenCalled();
  });
  it('sem acesso (403 SEM_ACESSO_CONFIG) leva à página "Acesso indisponível"; indisponível, a FALHA', async () => {
    m.r = { tipo: 'sem_acesso', texto: MENSAGEM_SEM_ACESSO_CONFIG };
    await expect(acao({})).rejects.toThrow('redirect:/plataforma/acesso-indisponivel');
    m.r = { tipo: 'indisponivel' };
    expect((await acao({})).erro).toBe(FALHA);
    expect(m.set).not.toHaveBeenCalled();
  });
});
