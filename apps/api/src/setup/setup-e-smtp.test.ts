/**
 * Testes abrangentes de Primeira Configuração (`/v1/setup/*`), boot sem PostgreSQL e sem SMTP,
 * trava definitiva pós-`setup-concluido.json` mesmo com PG desligado (`manutencao_banco`),
 * recarregamento dinâmico de `ConfigEmailRuntime`, e rotas pós-setup `/v1/plataforma/smtp/*`.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  CABECALHO_CSRF_CONFIG,
  COOKIE_CONFIG,
  COOKIE_SETUP_SESSAO,
  MENSAGEM_ENVIO_TESTE_ACEITO_SMTP,
  type Banco,
  type BancoPlataformaComLogin,
  type PerfilPlataforma,
  type Transacao,
} from '@macuxierp/platform-sdk';
import { afterAll, describe, expect, it } from 'vitest';
import { criarApp } from '../app';
import { conferirSenha } from '../auth/senha';
import { ConfigEmailRuntime, lerConfigEmail } from '../config';
import { montarDependenciasModoSetup } from '../modulos';
import type { ClienteDbctl } from '../plataforma/dbctl-cliente';
import { GerenciadorSetupESmtp, normalizarCodigoSetup, type MotorSmtpInjetavel } from './estado';

const baseTmp = mkdtempSync(join(tmpdir(), 'api-setup-smtp-'));
afterAll(() => rmSync(baseTmp, { recursive: true, force: true }));

const JWT_SEGREDO = 'segredo-jwt-para-testes-setup-smtp-com-mais-de-32-chars';
const CSRF = { [CABECALHO_CSRF_CONFIG]: '1' };

function gravarTokenSetup(dir: string, codigo: string, expiraEmIso: string) {
  const hash_sha256 = createHash('sha256').update(normalizarCodigoSetup(codigo)).digest('hex');
  writeFileSync(
    join(dir, 'setup-token.json'),
    JSON.stringify({ hash_sha256, expira_em: expiraEmIso, usado_em: null }),
    { mode: 0o600 },
  );
}

function extrairCookie(setCookieHeader: string | string[] | undefined, nome: string): string {
  const lista = Array.isArray(setCookieHeader) ? setCookieHeader : setCookieHeader ? [setCookieHeader] : [];
  for (const c of lista) {
    if (c.startsWith(`${nome}=`)) {
      return c.split(';')[0] ?? '';
    }
  }
  return '';
}

function criarMotorSmtpFalso() {
  const senhasRecebidas: string[] = [];
  const motor: MotorSmtpInjetavel = {
    async testarConexao(cfg) {
      senhasRecebidas.push(cfg.senha);
      return {
        ok: true,
        categoria: 'ok',
        mensagem: 'Conexão, TLS e autenticação SMTP validados com sucesso.',
        latencia_ms: 14,
      };
    },
    async enviarTeste(cfg) {
      senhasRecebidas.push(cfg.senha);
      return {
        ok: true,
        categoria: 'ok',
        mensagem: MENSAGEM_ENVIO_TESTE_ACEITO_SMTP,
        aceita_pelo_servidor: true,
        latencia_ms: 21,
      };
    },
  };
  return { motor, senhasRecebidas };
}

function criarBancoControlavel(inicialOk: boolean): { banco: Banco; definirOk: (ok: boolean) => void } {
  let ok = inicialOk;
  const banco: Banco = {
    ping: async () => ok,
    comTenant: async () => {
      throw new Error('sem banco em teste unitário');
    },
    semTenant: async () => {
      throw new Error('sem banco em teste unitário');
    },
  };
  return {
    banco,
    definirOk: (v) => {
      ok = v;
    },
  };
}

function criarBancoPlataformaSessoes(agora: Date) {
  const TOK_MASTER = 'M'.repeat(43);
  const TOK_MASTER_2FA_PEND = 'F'.repeat(43);
  const TOK_ADMIN = 'A'.repeat(43);
  const sessoes = new Map<
    string,
    { id: string; perfil: PerfilPlataforma; nome: string; segundoFatorPendente: boolean }
  >([
    [TOK_MASTER, { id: '5a000000-0000-4000-8000-000000000001', perfil: 'superadmin', nome: 'Master', segundoFatorPendente: false }],
    [TOK_MASTER_2FA_PEND, { id: '5a000000-0000-4000-8000-000000000001', perfil: 'superadmin', nome: 'Master', segundoFatorPendente: true }],
    [TOK_ADMIN, { id: '5a000000-0000-4000-8000-000000000002', perfil: 'administrador', nome: 'Admin', segundoFatorPendente: false }],
  ]);

  const consultar = async <T>(sql: string, params?: readonly unknown[]): Promise<T[]> => {
    if (sql.includes('superadmin_sessao_por_token')) {
      const hash = String(params?.[0] ?? '');
      for (const [tok, info] of sessoes.entries()) {
        if (createHash('sha256').update(tok).digest('hex') === hash) {
          return [
            {
              sessao_id: '550e8400-e29b-41d4-a716-446655440123',
              superadmin_id: info.id,
              nome: info.nome,
              deve_trocar_senha: false,
              expira_em: new Date(agora.getTime() + 3_600_000),
              perfil: info.perfil,
              permissoes: null,
              segundo_fator_pendente: info.segundoFatorPendente,
              totp_ativo: true,
            } as unknown as T,
          ];
        }
      }
      return [];
    }
    return [];
  };
  const tx: Transacao = { consultar };
  const bancoPlataforma: BancoPlataformaComLogin = {
    antesDaSessao: (fn) => fn(tx),
    comPlataforma: (_s, fn) => fn(tx),
  };
  return { bancoPlataforma, TOK_MASTER, TOK_MASTER_2FA_PEND, TOK_ADMIN };
}

describe('Primeira Configuração (/v1/setup/*), boot sem PG/SMTP e Painel SMTP (/v1/plataforma/smtp/*)', () => {
  it('sobe sem PG e sem SMTP: /v1/saude responde 200 (primeira_configuracao), negócio responde 503, token uso único/expirado e conclusão com Argon2id', async () => {
    const setupDir = mkdtempSync(join(baseTmp, 'fluxo-setup-'));
    const agora = new Date('2026-12-08T04:00:00.000Z');
    const relogio = { agora: () => agora };
    const { banco, definirOk } = criarBancoControlavel(false);
    const { motor, senhasRecebidas } = criarMotorSmtpFalso();
    const emailRuntime = new ConfigEmailRuntime({ transporte: 'desligado' });

    const chamadasDbctl: Array<Record<string, unknown>> = [];
    const dbctlFalso: ClienteDbctl = {
      async enviar(payload) {
        chamadasDbctl.push(payload);
        if (payload.verbo === 'testar') {
          return {
            ok: true,
            operacao_id: '11111111-1111-4111-8111-111111111111',
            expira_em_utc: new Date(agora.getTime() + 1_800_000).toISOString(),
            diagnostico: { conectado: true, tls_ativo: true, versao_pg: '16.4' },
          };
        }
        if (payload.verbo === 'preparar') {
          expect(payload.modo_preparo).toBe('primeira_instalacao');
          return { ok: true, operacao_id: payload.operacao_id, preparo_ok: true, pronto_para_ativar: true, resumo: { tabelas_verificadas: 13 } };
        }
        if (payload.verbo === 'ativar') {
          definirOk(true);
          return { ok: true, ativado_em_utc: agora.toISOString(), host: '10.10.0.5', porta: 5432, banco: 'macuxierp', tls_modo: 'require' };
        }
        return { ok: false, codigo: 'CONTROLADOR_INDISPONIVEL' };
      },
    };

    const gerenciador = new GerenciadorSetupESmtp({
      setupDir,
      modoSetupForcado: true,
      bancoConfiguradoInicial: false,
      relogio,
      emailRuntime,
      motorSmtp: motor,
    });

    let superadminCriado: { nome: string; email: string; senhaHash: string } | null = null;
    const deps = montarDependenciasModoSetup({
      config: { versao: '1.0.0', jwtSegredo: JWT_SEGREDO, cookieSeguro: false },
      gerenciador,
      dbctl: dbctlFalso,
      banco,
    });
    deps.relogio = relogio;
    deps.setup = {
      ...deps.setup!,
      criarPrimeiroSuperadmin: async (entrada) => {
        superadminCriado = entrada;
        return { id: '22222222-2222-4222-8222-222222222222' };
      },
    };
    const app = await criarApp({ ...deps, logger: false });

    try {
      // 1. /v1/saude 200 em primeira_configuracao mesmo sem PG e sem SMTP
      const saude = await app.inject({ method: 'GET', url: '/v1/saude' });
      expect(saude.statusCode).toBe(200);
      expect(saude.json()).toMatchObject({
        ok: true,
        modo: 'primeira_configuracao',
        banco: 'pendente',
        smtp: 'pendente',
      });

      // 2. Rota de negócio bloqueada com 503 durante primeira_configuracao
      const loginBloq = await app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email: 'a@b.com', senha: '123' } });
      expect(loginBloq.statusCode).toBe(503);
      expect(loginBloq.json().codigo).toBe('PRIMEIRA_CONFIGURACAO');

      // 3. Token expirado -> 401 CODIGO_EXPIRADO
      gravarTokenSetup(setupDir, 'MX-EXPIRA-111111', new Date(agora.getTime() - 1_000).toISOString());
      const resExp = await app.inject({ method: 'POST', url: '/v1/setup/autorizar', payload: { codigo: 'MX-EXPIRA-111111' } });
      expect(resExp.statusCode).toBe(401);
      expect(resExp.json().codigo).toBe('CODIGO_EXPIRADO');

      // 4. Token válido -> 200 + cookie HttpOnly mx_setup_sessao; reuso -> 401 CODIGO_JA_USADO
      gravarTokenSetup(setupDir, 'MX-VALIDO-998877', new Date(agora.getTime() + 600_000).toISOString());
      const resAuth = await app.inject({ method: 'POST', url: '/v1/setup/autorizar', payload: { codigo: 'MX-VALIDO-998877' } });
      expect(resAuth.statusCode).toBe(200);
      const setCookie = String(resAuth.headers['set-cookie']);
      expect(setCookie).toContain(`${COOKIE_SETUP_SESSAO}=`);
      expect(setCookie).toContain('HttpOnly');
      const cookieSetup = extrairCookie(resAuth.headers['set-cookie'], COOKIE_SETUP_SESSAO);

      const resReuso = await app.inject({ method: 'POST', url: '/v1/setup/autorizar', payload: { codigo: 'MX-VALIDO-998877' } });
      expect(resReuso.statusCode).toBe(401);
      expect(resReuso.json().codigo).toBe('CODIGO_JA_USADO');

      // 5. Sem cookie -> 401; com cookie -> acessa SMTP e preserva senha mascarada
      expect((await app.inject({ method: 'GET', url: '/v1/setup/smtp' })).statusCode).toBe(401);

      const SENHA_SMTP = 'SmtpSetupSecreta#2026';
      const salvarSmtp = await app.inject({
        method: 'POST',
        url: '/v1/setup/smtp/salvar',
        headers: { cookie: cookieSetup },
        payload: {
          host: 'smtp.exemplo.invalid',
          porta: 587,
          tls: 'starttls',
          usuario: 'envio@exemplo.invalid',
          senha: SENHA_SMTP,
          remetente: 'nao-responder@exemplo.invalid',
          escopo: 'produto',
        },
      });
      expect(salvarSmtp.statusCode).toBe(200);
      expect(salvarSmtp.json()).toMatchObject({ status: 'ativo', tem_senha: true });
      expect(salvarSmtp.body).not.toContain(SENHA_SMTP);

      // Teste de conexão sem informar senha reutiliza senha salva
      const testarSmtp = await app.inject({
        method: 'POST',
        url: '/v1/setup/smtp/testar-conexao',
        headers: { cookie: cookieSetup },
        payload: {
          host: 'smtp.exemplo.invalid',
          porta: 587,
          tls: 'starttls',
          usuario: 'envio@exemplo.invalid',
          remetente: 'nao-responder@exemplo.invalid',
          escopo: 'produto',
        },
      });
      expect(testarSmtp.statusCode).toBe(200);
      expect(testarSmtp.json().ok).toBe(true);
      expect(senhasRecebidas[0]).toBe(SENHA_SMTP);

      // 6. Fluxo banco testar -> preparar (primeira_instalacao) -> ativar
      const destino = {
        host: '10.10.0.5',
        porta: 5432,
        banco: 'macuxierp',
        volume_gib: 20,
        admin_usuario: 'pgadmin',
        admin_senha: 'SenhaPgAdmin#2026',
      };
      const tBanco = await app.inject({ method: 'POST', url: '/v1/setup/banco/testar', headers: { cookie: cookieSetup }, payload: { destino } });
      expect(tBanco.statusCode).toBe(200);
      const opId = tBanco.json().operacao_id as string;

      const pBanco = await app.inject({ method: 'POST', url: '/v1/setup/banco/preparar', headers: { cookie: cookieSetup }, payload: { operacao_id: opId, destino } });
      expect(pBanco.statusCode).toBe(200);
      expect(pBanco.json().preparo_ok).toBe(true);

      const aBanco = await app.inject({ method: 'POST', url: '/v1/setup/banco/ativar', headers: { cookie: cookieSetup }, payload: { operacao_id: opId, destino } });
      expect(aBanco.statusCode).toBe(200);

      // 7. Concluir setup -> cria Superadmin com Argon2id real e grava setup-concluido.json
      const SENHA_SA = 'SuperAdmin#Forte2026!';
      const resConcluir = await app.inject({
        method: 'POST',
        url: '/v1/setup/concluir',
        headers: { cookie: cookieSetup },
        payload: { nome: 'Alexandre Master', email: 'master@exemplo.invalid', senha: SENHA_SA },
      });
      expect(resConcluir.statusCode).toBe(200);
      expect(resConcluir.json().modo).toBe('operacao');
      expect(superadminCriado).not.toBeNull();
      expect(await conferirSenha(SENHA_SA, superadminCriado!.senhaHash)).toBe(true);
      expect(existsSync(join(setupDir, 'setup-concluido.json'))).toBe(true);

      // 8. CRÍTICO: derruba PG após setup-concluido.json -> NUNCA reabre primeira_configuracao!
      definirOk(false);
      const estadoQueda = await app.inject({ method: 'GET', url: '/v1/setup/estado' });
      expect(estadoQueda.statusCode).toBe(200);
      expect(estadoQueda.json().modo).toBe('manutencao_banco');

      const saudeQueda = await app.inject({ method: 'GET', url: '/v1/saude' });
      expect(saudeQueda.statusCode).toBe(503);
      expect(saudeQueda.json().modo).toBe('manutencao_banco');

      const tentarReabrir = await app.inject({
        method: 'POST',
        url: '/v1/setup/autorizar',
        payload: { codigo: 'MX-QUALQUER-1234' },
      });
      expect(tentarReabrir.statusCode).toBe(403);
      expect(tentarReabrir.json().codigo).toBe('SETUP_ENCERRADO');

      const negocioQueda = await app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email: 'a@b.com', senha: '123' } });
      expect(negocioQueda.statusCode).toBe(503);
      expect(negocioQueda.json().codigo).toBe('MANUTENCAO_BANCO');
    } finally {
      await app.close();
    }
  });

  it('rotas pós-setup /v1/plataforma/smtp/* exigem Master + 2FA, preservam senha mascarada e nunca vazam senha', async () => {
    const setupDir = mkdtempSync(join(baseTmp, 'plat-smtp-'));
    const agora = new Date('2026-12-08T05:00:00.000Z');
    const relogio = { agora: () => agora };
    const { banco } = criarBancoControlavel(true);
    const { bancoPlataforma, TOK_MASTER, TOK_MASTER_2FA_PEND, TOK_ADMIN } = criarBancoPlataformaSessoes(agora);
    const { motor, senhasRecebidas } = criarMotorSmtpFalso();
    const emailRuntime = new ConfigEmailRuntime({ transporte: 'desligado' });

    const gerenciador = new GerenciadorSetupESmtp({
      setupDir,
      relogio,
      emailRuntime,
      motorSmtp: motor,
    });

    const app = await criarApp({
      versao: '1.0.0',
      auth: {
        jwtSegredo: JWT_SEGREDO,
        acessoSegundos: 900,
        refreshDias: 30,
        maxFalhas: 5,
        argon2: { memoria: 19_456, passes: 2, paralelismo: 1 },
      },
      cookieSeguro: false,
      banco,
      repoAuth: {} as never,
      licencas: {} as never,
      outbox: {} as never,
      auditoria: {} as never,
      trabalhos: {} as never,
      relogio,
      modulos: [],
      logger: false,
      plataforma: {
        banco: bancoPlataforma,
        plugins: [],
        segredoBff: null,
        gerenciadorSetupSmtp: gerenciador,
      },
    });

    try {
      // Sem sessão -> 401
      expect((await app.inject({ method: 'GET', url: '/v1/plataforma/smtp' })).statusCode).toBe(401);

      // Perfil administrador (não Master) -> 403 PERFIL_SEM_PERMISSAO
      const resAdmin = await app.inject({
        method: 'GET',
        url: '/v1/plataforma/smtp',
        headers: { cookie: `${COOKIE_CONFIG}=${TOK_ADMIN}` },
      });
      expect(resAdmin.statusCode).toBe(403);
      expect(resAdmin.json().codigo).toBe('PERFIL_SEM_PERMISSAO');

      // Master com 2FA pendente -> 401
      const res2fa = await app.inject({
        method: 'GET',
        url: '/v1/plataforma/smtp',
        headers: { cookie: `${COOKIE_CONFIG}=${TOK_MASTER_2FA_PEND}` },
      });
      expect(res2fa.statusCode).toBe(401);

      // Master autenticado + 2FA concluído: GET inicial pendente
      const resInicial = await app.inject({
        method: 'GET',
        url: '/v1/plataforma/smtp',
        headers: { cookie: `${COOKIE_CONFIG}=${TOK_MASTER}` },
      });
      expect(resInicial.statusCode).toBe(200);
      expect(resInicial.headers['cache-control']).toContain('no-store');
      expect(resInicial.json()).toMatchObject({ status: 'pendente', tem_senha: false, escopo: 'produto' });

      // Escrita sem cabeçalho CSRF -> 403
      const semCsrf = await app.inject({
        method: 'POST',
        url: '/v1/plataforma/smtp/pendente',
        headers: { cookie: `${COOKIE_CONFIG}=${TOK_MASTER}` },
      });
      expect(semCsrf.statusCode).toBe(403);

      // Salvar SMTP com senha
      const SENHA_PLAT = 'SenhaSmtpPlataforma#9876!';
      const resSalvar = await app.inject({
        method: 'POST',
        url: '/v1/plataforma/smtp/salvar',
        headers: { ...CSRF, cookie: `${COOKIE_CONFIG}=${TOK_MASTER}` },
        payload: {
          host: 'smtp.empresa.invalid',
          porta: 587,
          tls: 'starttls',
          usuario: 'noreply@empresa.invalid',
          senha: SENHA_PLAT,
          remetente: 'Macuxi ERP <noreply@empresa.invalid>',
          escopo: 'ambos',
        },
      });
      expect(resSalvar.statusCode).toBe(200);
      expect(resSalvar.json()).toMatchObject({ status: 'ativo', tem_senha: true, escopo: 'ambos' });
      expect(resSalvar.body).not.toContain(SENHA_PLAT);
      expect(emailRuntime.obter().transporte).toBe('smtp');

      // Enviar teste SEM senha no payload -> preserva senha mascarada e retorna "Mensagem aceita pelo servidor SMTP"
      const resEnviar = await app.inject({
        method: 'POST',
        url: '/v1/plataforma/smtp/enviar-teste',
        headers: { ...CSRF, cookie: `${COOKIE_CONFIG}=${TOK_MASTER}` },
        payload: {
          host: 'smtp.empresa.invalid',
          porta: 587,
          tls: 'starttls',
          usuario: 'noreply@empresa.invalid',
          remetente: 'Macuxi ERP <noreply@empresa.invalid>',
          escopo: 'ambos',
          destinatario: 'teste@empresa.invalid',
        },
      });
      expect(resEnviar.statusCode).toBe(200);
      expect(resEnviar.json()).toMatchObject({ ok: true, categoria: 'ok', aceita_pelo_servidor: true });
      expect(resEnviar.json().mensagem).toContain('Mensagem aceita pelo servidor SMTP');
      expect(resEnviar.body).not.toContain(SENHA_PLAT);
      expect(senhasRecebidas.at(-1)).toBe(SENHA_PLAT);

      // Marcar como pendente -> atualiza runtime para desligado sem erro
      const resPend = await app.inject({
        method: 'POST',
        url: '/v1/plataforma/smtp/pendente',
        headers: { ...CSRF, cookie: `${COOKIE_CONFIG}=${TOK_MASTER}` },
      });
      expect(resPend.statusCode).toBe(200);
      expect(resPend.json().status).toBe('pendente');
      expect(emailRuntime.obter().transporte).toBe('desligado');
    } finally {
      await app.close();
    }
  });

  it('ConfigEmailRuntime aceita modo desligado/pendente sem erro e recarrega dinamicamente de email.env', () => {
    expect(lerConfigEmail({ MACUXI_EMAIL_TRANSPORTE: 'desligado' })).toEqual({ email: { transporte: 'desligado' }, avisos: [] });
    expect(lerConfigEmail({ MACUXI_EMAIL_TRANSPORTE: 'pendente' })).toEqual({ email: { transporte: 'desligado' }, avisos: [] });

    const arq = join(baseTmp, 'runtime-email.env');
    writeFileSync(arq, "MACUXI_EMAIL_TRANSPORTE='desligado'\n");
    const rt = new ConfigEmailRuntime({ transporte: 'desligado' }, arq);
    expect(rt.recarregarDeArquivo().email.transporte).toBe('desligado');

    writeFileSync(
      arq,
      [
        "MACUXI_EMAIL_TRANSPORTE='smtp'",
        "MACUXI_SMTP_HOST='smtp.dinamico.invalid'",
        "MACUXI_SMTP_PORTA='465'",
        "MACUXI_SMTP_TLS='tls'",
        "MACUXI_SMTP_USUARIO='user@dinamico.invalid'",
        "MACUXI_SMTP_SENHA='segredo-dinamico'",
        "MACUXI_SMTP_REMETENTE='noreply@dinamico.invalid'",
      ].join('\n'),
    );
    const lido = rt.recarregarDeArquivo();
    expect(lido.avisos).toEqual([]);
    expect(lido.email).toMatchObject({ transporte: 'smtp', host: 'smtp.dinamico.invalid', porta: 465, tls: true });
  });
});
