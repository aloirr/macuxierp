import { MENSAGEM_EMPRESA_SUSPENSA, MENSAGEM_LOGIN_INVALIDO } from '@macuxierp/platform-sdk';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const set = vi.hoisted(() => vi.fn());
const del = vi.hoisted(() => vi.fn());
const loginUnico = vi.hoisted(() => vi.fn());
vi.mock('next/headers', () => ({ cookies: async () => ({ set, delete: del }) }));
const buscarEu = vi.hoisted(() => vi.fn());
const euPlataforma = vi.hoisted(() => vi.fn());
const emitirTokenEmpresaPlataforma = vi.hoisted(() => vi.fn());
vi.mock('@/lib/login-unico', () => ({ loginUnico }));
vi.mock('@/lib/api', () => ({ buscarEu }));
vi.mock('@/lib/config/api', () => ({ euPlataforma, emitirTokenEmpresaPlataforma }));

import { entrarAction } from './entrar';

const form = (v: Record<string, string>) => { const f = new FormData(); for (const [k, x] of Object.entries(v)) f.set(k, x); return f; };
const ok = { email: 'A@B.co', senha: 'Segredo#1' };
const bko = { destino: 'bko' as const, acesso: 'a', refresh: 'macuxierp_refresh=r' };
const config = { destino: 'config' as const, token: 'tok', expira_em: '2026-11-23T20:00:00.000Z' };
const EMP_ID = '11111111-1111-4111-8111-111111111111';

describe('login único: navegação pelo destino que a API devolve', () => {
  beforeEach(() => {
    set.mockClear();
    del.mockClear();
    loginUnico.mockReset();
    buscarEu.mockReset();
    euPlataforma.mockReset();
    emitirTokenEmpresaPlataforma.mockReset();
    buscarEu.mockResolvedValue({ usuario: {} });
    euPlataforma.mockResolvedValue({ deve_trocar_senha: false, empresa_ativa: null });
  });

  it('manda só e-mail em minúsculas e senha (sem empresa); destino bko vai à raiz e grava os cookies do BKO', async () => {
    loginUnico.mockResolvedValue({ tipo: 'ok', sessao: bko });
    await expect(entrarAction(form(ok))).resolves.toEqual({ entrou: { destino: 'bko', para: '/' } });
    expect(loginUnico).toHaveBeenCalledWith({ email: 'a@b.co', senha: 'Segredo#1' });
    expect(set.mock.calls.map((c) => c[0])).toEqual(['mx_acesso', 'mx_refresh']);
  });
  it('destino config sem empresa ativa vai à raiz "/" e grava mx_config (path "/") sem mx_refresh', async () => {
    loginUnico.mockResolvedValue({ tipo: 'ok', sessao: config });
    await expect(entrarAction(form({ ...ok, destino: '/pedido' }))).resolves.toEqual({ entrou: { destino: 'config', para: '/' } });
    expect(set.mock.calls.map((c) => c[0])).toEqual(['mx_config']);
    expect(set.mock.calls[0]?.[2]).toMatchObject({ path: '/', httpOnly: true, sameSite: 'strict' });
  });
  it('destino config com empresa ativa já emite e grava mx_acesso efêmero (sem mx_refresh) e navega para "/"', async () => {
    loginUnico.mockResolvedValue({ tipo: 'ok', sessao: config });
    euPlataforma.mockResolvedValue({
      deve_trocar_senha: false,
      empresa_ativa: { id: EMP_ID, slug: 'acme', nome: 'Acme', situacao: 'ativo' },
    });
    emitirTokenEmpresaPlataforma.mockResolvedValue({
      token_acesso: 'jwt-efemero',
      expira_em_segundos: 900,
      empresa_id: EMP_ID,
      perfil: 'administrador',
    });
    await expect(entrarAction(form(ok))).resolves.toEqual({ entrou: { destino: 'config', para: '/' } });
    expect(emitirTokenEmpresaPlataforma).toHaveBeenCalledWith('tok', EMP_ID);
    expect(set.mock.calls.map((c) => c[0])).toEqual(['mx_config', 'mx_acesso']);
    expect(set.mock.calls[1]).toEqual(['mx_acesso', 'jwt-efemero', expect.objectContaining({ path: '/', maxAge: 900 })]);
    expect(del).toHaveBeenCalledWith('mx_filial');
  });
  it('troca pendente no eu do BKO (provisória ou temporária): vai a /senha, sem ?motivo na URL', async () => {
    loginUnico.mockResolvedValue({ tipo: 'ok', sessao: bko });
    buscarEu.mockResolvedValue({ usuario: { deve_trocar_senha: true, motivo_troca: 'provisoria' } });
    await expect(entrarAction(form(ok))).resolves.toEqual({ entrou: { destino: 'bko', para: '/senha' } });
    buscarEu.mockResolvedValue({ usuario: { deve_trocar_senha: true, motivo_troca: 'temporaria' } });
    await expect(entrarAction(form(ok))).resolves.toEqual({ entrou: { destino: 'bko', para: '/senha' } });
    expect(buscarEu).toHaveBeenCalledWith('a');
    expect(set.mock.calls.map((c) => c[0])).toContain('mx_refresh');
  });
  it('troca pendente no eu da plataforma: vai a /plataforma/senha, sem ?motivo na URL', async () => {
    loginUnico.mockResolvedValue({ tipo: 'ok', sessao: config });
    euPlataforma.mockResolvedValue({ deve_trocar_senha: true, motivo_troca: 'temporaria' });
    await expect(entrarAction(form(ok))).resolves.toEqual({ entrou: { destino: 'config', para: '/plataforma/senha' } });
    expect(euPlataforma).toHaveBeenCalledWith('tok');
    expect(buscarEu).not.toHaveBeenCalled();
  });
  it('eu sem troca pendente ou fora do ar: segue à raiz "/" nos dois destinos', async () => {
    loginUnico.mockResolvedValue({ tipo: 'ok', sessao: bko });
    buscarEu.mockRejectedValue(new Error('fora'));
    await expect(entrarAction(form(ok))).resolves.toEqual({ entrou: { destino: 'bko', para: '/' } });
    loginUnico.mockResolvedValue({ tipo: 'ok', sessao: config });
    euPlataforma.mockRejectedValue(new Error('fora'));
    await expect(entrarAction(form(ok))).resolves.toEqual({ entrou: { destino: 'config', para: '/' } });
  });
  it('401 neutro, sem dizer qual campo', async () => {
    loginUnico.mockResolvedValue({ tipo: 'credencial' });
    expect(await entrarAction(form(ok))).toEqual({ erro: MENSAGEM_LOGIN_INVALIDO });
    expect(set).not.toHaveBeenCalled();
  });
  it('403 EMPRESA_SUSPENSA (ADR 0021): o texto do SDK, sem sessão e sem cookie', async () => {
    loginUnico.mockResolvedValue({ tipo: 'suspensa' });
    expect(await entrarAction(form(ok))).toEqual({ erro: MENSAGEM_EMPRESA_SUSPENSA });
    expect(MENSAGEM_EMPRESA_SUSPENSA).toBe('Sua empresa está suspensa. Fale com o administrador da Macuxi.');
    expect(set).not.toHaveBeenCalled();
  });
  it('423 (CONTA_BLOQUEADA): conta bloqueada, sem texto de erro (T-0111), também para o superadmin', async () => {
    loginUnico.mockResolvedValue({ tipo: 'bloqueada' });
    expect(await entrarAction(form(ok))).toEqual({ bloqueada: true });
    const sa = form({ ...ok, email: 'root@macuxi.com.br' });
    expect(await entrarAction(sa)).toEqual({ bloqueada: true });
    expect(set).not.toHaveBeenCalled();
  });
  it('429 do IP: Muitas tentativas com o prazo, sem o cartão de conta bloqueada', async () => {
    loginUnico.mockResolvedValue({ tipo: 'limite', retry_after_s: 420 });
    const r = await entrarAction(form(ok));
    expect(r.bloqueada).toBeUndefined();
    expect(r.erro).toContain('Muitas tentativas');
    expect(set).not.toHaveBeenCalled();
  });
  it('4xx recusado pela API: a mensagem da API aparece na tela', async () => {
    loginUnico.mockResolvedValue({ tipo: 'recusado', mensagem: 'Pedido recusado pelas regras da plataforma' });
    expect(await entrarAction(form(ok))).toEqual({ erro: 'Pedido recusado pelas regras da plataforma' });
    expect(set).not.toHaveBeenCalled();
  });
  it('serviço indisponível; 400 da API vira erro de campo', async () => {
    loginUnico.mockResolvedValue({ tipo: 'indisponivel' });
    expect(await entrarAction(form(ok))).toEqual({ erro: 'Serviço indisponível no momento. Tente de novo em instantes.' });
    loginUnico.mockResolvedValue({ tipo: 'campos', erros: { email: 'E-mail inválido' } });
    expect(await entrarAction(form(ok))).toEqual({ campos: { email: 'E-mail inválido' } });
  });
  it('campos vazios ou inválidos voltam por campo, sem chamar a API', async () => {
    expect(await entrarAction(form({ email: '', senha: '' }))).toEqual({
      campos: { email: 'Informe o e-mail.', senha: 'Informe a senha.' },
    });
    const r = await entrarAction(form({ email: 'x', senha: 'y' }));
    expect(r.campos?.email).toBe('E-mail inválido. Confira o endereço.');
    expect(loginUnico).not.toHaveBeenCalled();
  });
});
