/**
 * T-0165: a porta das contas do BKO (`ContasBkoDaApi`) e a auditoria fora da transação da rota (`auditarForaDaTransacao`)
 * montadas no `executarRota` da apps/api, com uma rota de teste no lugar do core (RN-CORE-56 a RN-CORE-58, RN-CORE-13).
 */
import { definirPlugin, definirRota, erros } from '@macuxierp/platform-sdk';
import { AuditoriaMemoria, BancoMemoria, FilaDeTrabalhosMemoria, IdempotenciaMemoria, OutboxMemoria, RelogioFixo } from '@macuxierp/platform-sdk/testes';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { criarApp } from './app';
import { ARGON2_RAPIDO, EnvioEmailMemoria, JWT_SEGREDO_DE_TESTE, modulosDeTeste, SENHA_DE_TESTE } from './apoio-teste';
import { RepositorioAuthMemoria } from './auth/repositorio-memoria';
import { CONFIG_AUTH_PADRAO } from './auth/servico';
import { conferirSenha, gerarHashSenha } from './auth/senha';
import { ContasBkoDaApi } from './contas-bko';

const TENANT = '0d6b6a4e-3c1f-4b8e-9d2a-5f7e8c9a1b2c';
const ADM = '1f2e3d4c-5b6a-4789-8a9b-0c1d2e3f4a5b';
const MATRIZ = '3b4c5d6e-7f8a-4b9c-8d0e-2f3a4b5c6d7e';
const INICIO = new Date('2026-12-01T13:00:00Z');
const CHAVE = Buffer.alloc(32, 7);

const apps: { close(): Promise<unknown> }[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((a) => a.close()));
});

/** O que a rota de teste viu da porta (só hashes e HMAC; a senha em claro nunca sai da porta). */
interface Visto {
  hashes: string[];
  hmacs: string[];
}

async function montar(o: { envio?: EnvioEmailMemoria | null; chave?: Buffer | null } = {}) {
  const hash = await gerarHashSenha(SENHA_DE_TESTE, ARGON2_RAPIDO);
  const repo = new RepositorioAuthMemoria();
  repo.tenants.push({ id: TENANT, slug: 'am2808', razao_social: 'Empresa Fictícia Ltda', fuso: 'America/Manaus', situacao: 'ativo' });
  repo.filiais.push({ id: MATRIZ, tenant_id: TENANT, nome: 'Matriz', cnpj: '11222333000181' });
  repo.usuarios.push({ id: ADM, tenant_id: TENANT, email: 'adm@exemplo.com', nome: 'Pessoa', senha_hash: hash, ativo: true, falhas_login: 0, bloqueado_ate: null, deve_trocar_senha: false, perfil: 'administrador', filial_ids: [MATRIZ] });
  const contas = new ContasBkoDaApi(o.chave === undefined ? CHAVE : o.chave);
  const visto: Visto = { hashes: [], hmacs: [] };
  const modulos = modulosDeTeste();
  const manifesto = modulos.find((m) => m.manifesto.id === 'cadastros')!.manifesto;
  // No lugar das rotas do core: pede a temporária, o aviso e o HMAC pela porta e, conforme o corpo, falha depois de agendar.
  const plugin = definirPlugin(manifesto, [
    definirRota({
      metodo: 'POST',
      caminho: '/precos',
      acao: 'cadastros.preco.editar',
      corpo: z.object({ caso: z.enum(['ok', 'falha', 'recusa']), para: z.string() }),
      executar: async (c, e) => {
        const porta = contas.porPedido({ sessao: c.sessao, request_id: c.request_id });
        expect(contas.porPedido({ sessao: c.sessao, request_id: c.request_id })).toBe(porta);
        if (e.corpo.caso === 'recusa') {
          await c.auditar({ acao: 'teste.na_transacao', entidade: 'usuario', entidade_id: c.sessao.usuario_id });
          c.auditarForaDaTransacao?.({ acao: 'core.usuario.confirmar_senha_recusada', entidade: 'usuario', entidade_id: c.sessao.usuario_id, depois: { motivo: 'senha' } });
          throw erros.validacao({ senha_confirmacao: 'A senha não confere' });
        }
        visto.hashes.push((await porta.senhaTemporaria({ para: e.corpo.para, modelo: 'senha_temporaria_equipe' })).hash);
        visto.hmacs.push(porta.hmacEmail(e.corpo.para));
        porta.avisarEmailAlterado('antigo@exemplo.com');
        if (e.corpo.caso === 'falha') throw erros.regra('RN-CORE-56', 'falhou depois de agendar');
        return { status: 201, corpo: { ok: true } };
      },
    }),
  ]);
  const auditoria = new AuditoriaMemoria();
  const banco = new BancoMemoria();
  const envio = o.envio === undefined ? new EnvioEmailMemoria() : o.envio;
  const logs: string[] = [];
  const app = await criarApp({
    versao: '0.1.0',
    auth: { ...CONFIG_AUTH_PADRAO, jwtSegredo: JWT_SEGREDO_DE_TESTE, argon2: ARGON2_RAPIDO },
    cookieSeguro: true,
    banco,
    repoAuth: repo,
    licencas: { ler: async () => [{ modulo: 'cadastros', ativo: true, valido_ate: null }] },
    outbox: new OutboxMemoria(),
    auditoria,
    trabalhos: new FilaDeTrabalhosMemoria(),
    relogio: new RelogioFixo(INICIO),
    idempotencia: new IdempotenciaMemoria(),
    avisosA1: async () => [],
    modulos: [...modulos.filter((m) => m.manifesto.id !== 'cadastros'), plugin],
    contasBko: contas,
    ...(envio ? { esqueci: { envio, repoCore: { emitirSenhaTemporaria: async () => undefined } as never } } : {}),
    logger: { level: 'info', stream: { write: (l: string) => void logs.push(l) } },
  });
  apps.push(app);
  const login = await app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email: 'adm@exemplo.com', senha: SENHA_DE_TESTE } });
  expect(login.statusCode, login.body).toBe(200);
  const token = login.json<{ token_acesso: string }>().token_acesso;
  const pedir = (caso: 'ok' | 'falha' | 'recusa', para = 'alvo@exemplo.com') =>
    app.inject({ method: 'POST', url: '/v1/cadastros/precos', headers: { authorization: `Bearer ${token}` }, payload: { caso, para } });
  return { app, contas, visto, envio, auditoria, logs, pedir };
}

describe('ContasBkoDaApi no executarRota (T-0165; RN-CORE-56 a 58)', () => {
  it('2xx: a temporária e o aviso ao e-mail antigo saem só depois do COMMIT, pela porta de e-mail; a rota recebe só o hash argon2id', async () => {
    const m = await montar();
    const r = await m.pedir('ok');
    expect(r.statusCode, r.body).toBe(201);
    await m.envio!.esperar();
    expect(m.envio!.enviados.map((e) => e.para).sort()).toEqual(['alvo@exemplo.com', 'antigo@exemplo.com']);
    expect(m.envio!.enviados.every((e) => e.depoisDaResposta)).toBe(true);
    // a senha em claro está só no e-mail (RN-CORE-58): a resposta é a da rota, e a rota recebeu só o hash argon2id
    expect(r.json()).toEqual({ ok: true });
    expect(m.visto.hashes[0]).toMatch(/^\$argon2id\$/);
    expect(m.visto.hmacs[0]).toMatch(/^[0-9a-f]{16,}$/);
    expect(m.visto.hmacs[0]).not.toContain('alvo');
    expect(m.contas.emAndamento).toBe(0);
    for (const l of m.logs) expect(l).not.toContain('@exemplo.com');
  });

  it('rota que falha depois de agendar (ROLLBACK): nenhum e-mail sai e o pedido é esquecido', async () => {
    const m = await montar();
    const r = await m.pedir('falha');
    expect(r.statusCode).toBe(422);
    await new Promise((ok) => setTimeout(ok, 30));
    expect(m.envio!.enviados).toHaveLength(0);
    expect(m.contas.emAndamento).toBe(0);
  });

  it('sem SMTP (homologação e teste, RN-CORE-13): o envio só é registrado no log, sem destinatário', async () => {
    const m = await montar({ envio: null });
    const r = await m.pedir('ok');
    expect(r.statusCode, r.body).toBe(201);
    await new Promise((ok) => setImmediate(ok));
    expect(m.logs.filter((l) => l.includes('email.so_registrado'))).toHaveLength(2);
    for (const l of m.logs) expect(l).not.toContain('@exemplo.com');
  });

  it('sem a chave do servidor: o HMAC do e-mail responde 503 e nada sai', async () => {
    const m = await montar({ chave: null });
    const r = await m.pedir('ok');
    expect(r.statusCode).toBe(503);
    await new Promise((ok) => setTimeout(ok, 30));
    expect(m.envio!.enviados).toHaveLength(0);
  });

  it('porta não ligada (sem criarApp): 503, nunca a senha', () => {
    const contas = new ContasBkoDaApi(CHAVE);
    expect(() => contas.porPedido({ sessao: { usuario_id: ADM }, request_id: 'r1' })).toThrow(expect.objectContaining({ status: 503 }));
  });

  it('verificarSenha: argon2id da plataforma; hash fora do formato é falso', async () => {
    const contas = new ContasBkoDaApi(CHAVE);
    const hash = await gerarHashSenha('Senha-Certa-1', ARGON2_RAPIDO);
    expect(await contas.verificarSenha(hash, 'Senha-Certa-1')).toBe(true);
    expect(await contas.verificarSenha(hash, 'Senha-Errada-1')).toBe(false);
    expect(await contas.verificarSenha('x', 'Senha-Certa-1')).toBe(false);
    expect(await conferirSenha('Senha-Certa-1', hash)).toBe(true);
  });
});

describe('auditarForaDaTransacao no executarRota (T-0165; recusa da RN-CORE-56)', () => {
  it('a recusa que derruba a rota é gravada numa transação própria, depois do ROLLBACK, com o request_id do pedido; o 400 sai igual', async () => {
    const m = await montar();
    const r = await m.pedir('recusa');
    expect(r.statusCode).toBe(400);
    const fora = m.auditoria.registros.filter((a) => a.acao === 'core.usuario.confirmar_senha_recusada');
    expect(fora).toHaveLength(1);
    expect(fora[0]).toMatchObject({ tenant_id: TENANT, usuario_id: ADM, entidade: 'usuario', entidade_id: ADM, depois: { motivo: 'senha' }, ocorrido_em: INICIO });
    expect(fora[0]!.request_id).toMatch(/.+/);
    expect(m.envio!.enviados).toHaveLength(0);
  });
});
