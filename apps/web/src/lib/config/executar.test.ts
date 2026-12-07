import { beforeEach, describe, expect, it, vi } from 'vitest';

const estado = vi.hoisted(() => ({
  jar: {} as Record<string, string>,
  setMock: vi.fn(),
  lancarNoSet: false,
  emitirTokenEmpresaPlataforma: vi.fn(),
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (nome: string) => (estado.jar[nome] ? { value: estado.jar[nome] } : undefined),
    set: (...args: unknown[]) => {
      if (estado.lancarNoSet) throw new Error('Cookies can only be modified in a Server Action');
      estado.setMock(...args);
    },
    delete: vi.fn(),
  }),
}));

vi.mock('next/navigation', () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT ${url}`);
  }),
}));

vi.mock('./sessao', () => ({
  exigirTokenConfig: async () => 'tok-superadmin',
  encerrarEVoltar: vi.fn(),
  ROTA_SEGUNDO_FATOR: '/plataforma/segundo-fator',
  ROTA_SENHA: '/plataforma/senha',
}));

vi.mock('./api', () => ({
  emitirTokenEmpresaPlataforma: estado.emitirTokenEmpresaPlataforma,
}));

import { COOKIE_ACESSO, COOKIE_REFRESH } from '../sessao';
import { ErroPlataforma } from './erros';
import { executarConfig } from './executar';

describe('executarConfig — renovação silenciosa de mx_acesso efêmero para Superadmin após 15 min', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    estado.jar = {};
    estado.lancarNoSet = false;
    estado.emitirTokenEmpresaPlataforma.mockResolvedValue({
      token_acesso: 'jwt-efemero-renovado',
      expira_em_segundos: 900,
    });
  });

  it('renova mx_acesso silenciosamente quando Superadmin sem mx_refresh está com mx_acesso ausente', async () => {
    const r = await executarConfig('banco_dados', async () => ({ status: 'ok' }));
    expect(r).toEqual({ ok: true, valor: { status: 'ok' } });
    expect(estado.emitirTokenEmpresaPlataforma).toHaveBeenCalledWith('tok-superadmin');
    expect(estado.setMock).toHaveBeenCalledWith(
      COOKIE_ACESSO,
      'jwt-efemero-renovado',
      expect.objectContaining({ httpOnly: true, sameSite: 'lax', path: '/', maxAge: 900 }),
    );
  });

  it('não renova mx_acesso quando o cookie já está presente', async () => {
    estado.jar[COOKIE_ACESSO] = 'jwt-ainda-vivo';
    const r = await executarConfig('banco_dados', async () => ({ status: 'ok' }));
    expect(r).toEqual({ ok: true, valor: { status: 'ok' } });
    expect(estado.emitirTokenEmpresaPlataforma).not.toHaveBeenCalled();
    expect(estado.setMock).not.toHaveBeenCalled();
  });

  it('não renova mx_acesso efêmero quando há mx_refresh (sessão BKO própria)', async () => {
    estado.jar[COOKIE_REFRESH] = 'refresh-bko';
    const r = await executarConfig('banco_dados', async () => ({ status: 'ok' }));
    expect(r).toEqual({ ok: true, valor: { status: 'ok' } });
    expect(estado.emitirTokenEmpresaPlataforma).not.toHaveBeenCalled();
    expect(estado.setMock).not.toHaveBeenCalled();
  });

  it('não falha a ação principal se emitirTokenEmpresaPlataforma devolver 404/403 ou se cookies().set lançar erro', async () => {
    estado.emitirTokenEmpresaPlataforma.mockRejectedValueOnce(new ErroPlataforma(404, 'SEM_EMPRESA_ATIVA'));
    const r404 = await executarConfig('banco_dados', async () => ({ vivo: true }));
    expect(r404).toEqual({ ok: true, valor: { vivo: true } });

    estado.lancarNoSet = true;
    const rReadonly = await executarConfig('banco_dados', async () => ({ vivo: true }));
    expect(rReadonly).toEqual({ ok: true, valor: { vivo: true } });
  });
});
