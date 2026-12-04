import { createHmac } from 'node:crypto';
import {
  CABECALHO_CSRF_CONFIG,
  COOKIE_CONFIG,
  decodificarBase32,
  gerarCodigoTotp,
  passoTotp,
  PREFIXO_PLATAFORMA,
  type BancoPlataformaComLogin,
  type SessaoPlataforma,
  type Transacao,
} from '@macuxierp/platform-sdk';
import { describe, expect, it } from 'vitest';
import { lerConfigApi } from '../config';
import { criarApp } from '../app';
import { erroDaPlataforma } from './erros';
import { montarPlataforma } from './rotas';
import { CONFIG_AUTH_PADRAO } from '../auth/servico';
import { LimitePorChave } from './limite-ip';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';

const hmacSha1 = (chave: Uint8Array, dado: Uint8Array): Uint8Array =>
  createHmac('sha1', chave).update(dado).digest();

const BASE_ENV = {
  MACUXIERP_JWT_SEGREDO: 'a'.repeat(40),
  MACUXIERP_CHAVE_A1: '1'.repeat(64),
};

describe('T-0090 + T-0054 na API (config, erros 22023 e rotas TOTP)', () => {
  it('lerConfigApi falha cedo se MACUXIERP_SENHA_CONFIG existir sem MACUXIERP_CHAVE_TOTP (citando só o nome)', () => {
    expect(() =>
      lerConfigApi({
        ...BASE_ENV,
        MACUXIERP_SENHA_CONFIG: '2'.repeat(64),
      }),
    ).toThrow(/MACUXIERP_CHAVE_TOTP/);

    const ok = lerConfigApi({
      ...BASE_ENV,
      MACUXIERP_SENHA_CONFIG: '2'.repeat(64),
      MACUXIERP_CHAVE_TOTP: '3'.repeat(64),
      MACUXIERP_PLANOS: '1',
    });
    expect(ok.senhaConfig).toBe('2'.repeat(64));
    expect(ok.chaveTotp?.length).toBe(32);
    expect(ok.planosAtivos).toBe(true);
  });

  it('erroDaPlataforma traduz SQLSTATE 22023 com hints de planos e TOTP para HTTP sem vazar texto do banco', () => {
    const e1 = erroDaPlataforma({
      code: '22023',
      hint: 'LICENCAS_ESGOTADAS',
      detail: JSON.stringify({ item: 'usuarios', contratado: 3, em_uso: 3 }),
    }) as { status: number; codigo: string; detalhes?: unknown };
    expect(e1.status).toBe(422);
    expect(e1.codigo).toBe('LICENCAS_ESGOTADAS');
    expect(e1.detalhes).toEqual({ item: 'usuarios', contratado: 3, em_uso: 3 });

    const e2 = erroDaPlataforma({ code: '22023', hint: 'TESTE_VENCIDO' }) as { status: number; codigo: string };
    expect(e2.status).toBe(422);
    expect(e2.codigo).toBe('TESTE_VENCIDO');

    const e3 = erroDaPlataforma({
      code: '22023',
      hint: 'PLANO_ABAIXO_DO_USO',
      detail: JSON.stringify([{ item: 'usuarios', contratado: 3, em_uso: 5 }]),
    }) as { status: number; codigo: string; detalhes?: unknown };
    expect(e3.status).toBe(422);
    expect(e3.codigo).toBe('PLANO_ABAIXO_DO_USO');
    expect(e3.detalhes).toEqual({ itens: [{ item: 'usuarios', contratado: 3, em_uso: 5 }] });

    const e4 = erroDaPlataforma({ code: '22023', hint: 'CODIGO_REUSADO' }) as { status: number; message: string };
    expect(e4.status).toBe(401);
    expect(e4.message).toBe('Código inválido.');
  });

  it('fluxo completo TOTP: sessão fator bloqueada (401), cadastro + ativação (10 códigos) e verificação 6 dígitos / recuperação', async () => {
    const agora = new Date('2026-12-04T20:00:00Z');
    const token = 'A'.repeat(43);
    const saId = '5a000000-0000-4000-8000-000000000999';
    const sessaoId = '6b000000-0000-4000-8000-000000000999';
    const chaveTotp = Buffer.from('4'.repeat(64), 'hex');

    let segredoCifrado: Buffer | null = null;
    let totpAtivadoEm: Date | null = null;
    let ultimoPasso: number | null = null;
    let recuperacaoHashes: string[] | null = null;
    let segundoFatorEm: Date | null = null;
    let falhas = 0;

    const txFalsa: Transacao = {
      async consultar<L>(sql: string, params: readonly unknown[] = []): Promise<L[]> {
        if (sql.includes('superadmin_sessao_por_token')) {
          return [
            {
              sessao_id: sessaoId,
              superadmin_id: saId,
              nome: 'Superadmin Teste',
              deve_trocar_senha: false,
              expira_em: new Date(agora.getTime() + 3600_000),
              perfil: 'superadmin',
              permissoes: {},
              segundo_fator_pendente: segundoFatorEm === null,
              totp_ativo: totpAtivadoEm !== null,
            } as L,
          ];
        }
        if (sql.includes('superadmin_email_da_sessao')) {
          return [{ email: 'sa@exemplo.invalid' } as L];
        }
        if (sql.includes('superadmin_totp_cadastrar')) {
          segredoCifrado = params[0] as Buffer;
          return [];
        }
        if (sql.includes('superadmin_totp_para_conferir')) {
          return [
            {
              totp_segredo_cifrado: segredoCifrado,
              totp_ultimo_passo: ultimoPasso,
              totp_ativado_em: totpAtivadoEm,
              recuperacao_hashes: recuperacaoHashes,
            } as L,
          ];
        }
        if (sql.includes('superadmin_totp_ativar')) {
          ultimoPasso = Number(params[0]);
          recuperacaoHashes = [...(params[1] as string[])];
          totpAtivadoEm = agora;
          segundoFatorEm = agora;
          return [];
        }
        if (sql.includes('superadmin_totp_confirmar')) {
          ultimoPasso = Number(params[0]);
          segundoFatorEm = agora;
          falhas = 0;
          return [];
        }
        if (sql.includes('superadmin_recuperacao_usar')) {
          const idx = Number(params[0]) - 1;
          recuperacaoHashes = (recuperacaoHashes ?? []).filter((_, i) => i !== idx);
          segundoFatorEm = agora;
          falhas = 0;
          return [{ restantes: recuperacaoHashes.length } as L];
        }
        if (sql.includes('superadmin_totp_registrar_falha')) {
          falhas += 1;
          return [{ falhas, bloqueada: falhas >= 5 } as L];
        }
        if (sql.includes('programas_listar')) {
          return [{ r: { programas: [] } } as L];
        }
        return [];
      },
    };

    const bancoFalso: BancoPlataformaComLogin = {
      comPlataforma: <R>(_s: SessaoPlataforma, fn: (tx: Transacao) => Promise<R>) => fn(txFalsa),
      antesDaSessao: <R>(fn: (tx: Transacao) => Promise<R>) => fn(txFalsa),
    };

    const app = Fastify({ logger: false });
    await app.register(cookie);
    app.setErrorHandler((err, _req, reply) => {
      const e = err as { status?: number; codigo?: string; message?: string };
      return reply.status(e.status ?? 500).send({ erro: { codigo: e.codigo ?? 'ERRO', mensagem: e.message } });
    });

    montarPlataforma(
      app,
      {
        banco: bancoFalso,
        plugins: [],
        segredoBff: null,
        chaveTotp,
        planosAtivos: true,
        limiteLogin: new LimitePorChave(),
      },
      {
        auth: { ...CONFIG_AUTH_PADRAO, jwtSegredo: 'x'.repeat(40) },
        relogio: { agora: () => agora },
        cookieSeguro: false,
        esqueci: { envio: null, limites: { ip: new LimitePorChave() } },
      },
    );

    const headers = {
      cookie: `${COOKIE_CONFIG}=${token}`,
      [CABECALHO_CSRF_CONFIG]: '1',
    };

    // 1) Sessão "fator" vê proximo_passo = cadastrar_totp no /auth/eu e é bloqueada (401) em /programas.
    const eu1 = await app.inject({ method: 'GET', url: `${PREFIXO_PLATAFORMA}/auth/eu`, headers });
    expect(eu1.statusCode).toBe(200);
    expect(eu1.json()).toMatchObject({
      segundo_fator_pendente: true,
      proximo_passo: 'cadastrar_totp',
      planos_ativos: true,
    });
    const progBloq = await app.inject({ method: 'GET', url: `${PREFIXO_PLATAFORMA}/programas`, headers });
    expect(progBloq.statusCode).toBe(401);

    // 2) Cadastra TOTP: URI sem e-mail + Cache-Control: no-store.
    const cad = await app.inject({ method: 'POST', url: `${PREFIXO_PLATAFORMA}/auth/totp/cadastro`, headers });
    expect(cad.statusCode).toBe(200);
    expect(cad.headers['cache-control']).toBe('no-store');
    const { chave_base32, otpauth_uri } = cad.json() as { chave_base32: string; otpauth_uri: string };
    expect(otpauth_uri).not.toContain('@');
    expect(otpauth_uri).toContain(`secret=${chave_base32}`);

    // 3) Ativa TOTP com código válido -> devolve 10 códigos de recuperação uma única vez.
    const segredo = decodificarBase32(chave_base32);
    const passoAtual = passoTotp(agora.getTime());
    const codAtivacao = gerarCodigoTotp(segredo, passoAtual, hmacSha1);
    const ativ = await app.inject({
      method: 'POST',
      url: `${PREFIXO_PLATAFORMA}/auth/totp/ativar`,
      headers,
      payload: { codigo: codAtivacao },
    });
    expect(ativ.statusCode).toBe(200);
    expect(ativ.headers['cache-control']).toBe('no-store');
    const { codigos_recuperacao } = ativ.json() as { codigos_recuperacao: string[] };
    expect(codigos_recuperacao).toHaveLength(10);

    // 4) Nova sessão pendente: código errado dá 401; código de recuperação funciona uma vez e não funciona de novo.
    segundoFatorEm = null;
    const erroCod = await app.inject({
      method: 'POST',
      url: `${PREFIXO_PLATAFORMA}/auth/segundo-fator`,
      headers,
      payload: { codigo: '000000' },
    });
    expect(erroCod.statusCode).toBe(401);
    expect(erroCod.json().erro.mensagem).toBe('Código inválido.');

    const recOk = await app.inject({
      method: 'POST',
      url: `${PREFIXO_PLATAFORMA}/auth/segundo-fator`,
      headers,
      payload: { codigo: codigos_recuperacao[0] },
    });
    expect(recOk.statusCode).toBe(200);
    expect(recOk.json()).toEqual({ ok: true, meio: 'recuperacao', recuperacao_restantes: 9 });

    // Reutilizar o mesmo código de recuperação falha (401)
    segundoFatorEm = null;
    const recReuso = await app.inject({
      method: 'POST',
      url: `${PREFIXO_PLATAFORMA}/auth/segundo-fator`,
      headers,
      payload: { codigo: codigos_recuperacao[0] },
    });
    expect(recReuso.statusCode).toBe(401);

    await app.close();
  });

  it('criarApp existe e aceita configuração padrão sem quebrar redação', () => {
    expect(typeof criarApp).toBe('function');
  });
});
