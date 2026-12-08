/**
 * Rotas `/v1/setup/*` — Assistente de Primeira Configuração do Macuxi ERP (paridade 1:1 com FDV).
 *
 * Garantias de segurança:
 * - Quando `setup-concluido.json` existe: todas as rotas de mutação/leitura sensível retornam `403 SETUP_ENCERRADO`
 *   mesmo se o PostgreSQL estiver desligado (nunca reabre setup em queda de banco).
 * - Autenticação por código temporário de uso único (`POST /v1/setup/autorizar`) -> cookie `HttpOnly` `mx_setup_sessao`.
 * - Criação do 1º Superadmin usa o mesmo hash Argon2id do portal (`gerarHashSenha`, `auth/senha.ts`).
 * - Nenhuma senha de banco, SMTP ou Superadmin é devolvida ou logada; todas as respostas levam `Cache-Control: no-store`.
 */
import { randomUUID } from 'node:crypto';
import {
  AutorizarSetupEntradaSchema,
  CAMINHOS_SETUP,
  COOKIE_SETUP_SESSAO,
  ConcluirSetupEntradaSchema,
  ConfigSmtpEntradaSchema,
  DestinoBancoEntrada,
  EnviarTesteSmtpEntradaSchema,
  EnviarTesteSmtpRespostaSchema,
  ErroApi,
  EstadoSetupSchema,
  PADRAO_UUID,
  StatusSmtpSchema,
  TestarConexaoSmtpEntradaSchema,
  TestarConexaoSmtpRespostaSchema,
  erros,
  sanitizarTextoSemSegredos,
  type Banco,
  type Relogio,
} from '@macuxierp/platform-sdk';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { opcoesCookieSessao } from '../auth/apoio-login';
import { gerarHashSenha } from '../auth/senha';
import { DbctlIndisponivelErro, type ClienteDbctl, type RespostaBrutaDbctl } from '../plataforma/dbctl-cliente';
import { assinarSessaoSetup, verificarSessaoSetup, type GerenciadorSetupESmtp } from './estado';

const Uuid = z.string().regex(PADRAO_UUID, 'UUID inválido');

const SetupBancoTestarEntrada = z.object({ destino: DestinoBancoEntrada }).strict();
const SetupBancoPrepararEntrada = z.object({ operacao_id: Uuid, destino: DestinoBancoEntrada }).strict();
const SetupBancoAtivarEntrada = z.object({ operacao_id: Uuid, destino: DestinoBancoEntrada }).strict();

export interface EntradaCriarSuperadminSetup {
  nome: string;
  email: string;
  senhaHash: string;
}

export interface DependenciasRotasSetup {
  gerenciador: GerenciadorSetupESmtp;
  dbctl?: ClienteDbctl;
  banco: Banco;
  jwtSegredo: string;
  cookieSeguro: boolean;
  relogio: Relogio;
  /** Hash de senha do portal (padrão: `gerarHashSenha` Argon2id). */
  hashSenha?: (senha: string) => Promise<string>;
  /**
   * Cria ou valida o 1º Superadmin no banco ativo (padrão: INSERT idempotente em `plataforma.superadmin`
   * ou verificação se já existe um superadmin ativo). Injetável para testes unitários sem PG.
   */
  criarPrimeiroSuperadmin?: (entrada: EntradaCriarSuperadminSetup) => Promise<{ id: string }>;
}

function traduzirErroDbctlSetup(res: RespostaBrutaDbctl, segredos: readonly (string | null | undefined)[] = []): ErroApi {
  const codigo = typeof res.codigo === 'string' ? res.codigo : 'ERRO_CONTROLADOR';
  const motivo = sanitizarTextoSemSegredos(
    typeof res.motivo === 'string' && res.motivo.trim() ? res.motivo : 'Operação recusada pelo controlador.',
    segredos,
  );
  switch (codigo) {
    case 'SETUP_ENCERRADO':
      return new ErroApi(403, 'SETUP_ENCERRADO', motivo);
    case 'DESTINO_INVALIDO':
    case 'TLS_OBRIGATORIO':
    case 'VERSAO_PG_INCOMPATIVEL':
    case 'PRIVILEGIOS_INSUFICIENTES':
    case 'ESPACO_INSUFICIENTE':
    case 'SCHEMA_INCONSISTENTE':
      return new ErroApi(422, codigo, motivo);
    case 'OPERACAO_INVALIDA':
    case 'OPERACAO_NAO_VALIDADA':
    case 'PARAMETROS_ALTERADOS':
    case 'OPERACAO_EM_ANDAMENTO':
      return new ErroApi(409, codigo, motivo);
    case 'OPERACAO_NAO_ENCONTRADA':
      return new ErroApi(404, codigo, motivo);
    default:
      return new ErroApi(503, codigo, motivo);
  }
}

async function criarSuperadminNoBancoPadrao(banco: Banco, e: EntradaCriarSuperadminSetup): Promise<{ id: string }> {
  const id = randomUUID();
  return await banco.semTenant(async (tx) => {
    const existentes = await tx.consultar<{ id: string }>(
      `SELECT id FROM plataforma.superadmin WHERE lower(email) = lower($1) LIMIT 1`,
      [e.email],
    );
    if (existentes[0]?.id) {
      await tx.consultar(
        `UPDATE plataforma.superadmin
            SET nome = $2,
                senha_hash = $3,
                perfil = 'superadmin',
                ativo = true,
                deve_trocar_senha = false,
                updated_at = now()
          WHERE id = $1`,
        [existentes[0].id, e.nome, e.senhaHash],
      );
      return { id: existentes[0].id };
    }
    const inseridos = await tx.consultar<{ id: string }>(
      `INSERT INTO plataforma.superadmin (id, email, nome, senha_hash, perfil, ativo, deve_trocar_senha)
       VALUES ($1, $2, $3, $4, 'superadmin', true, false)
       RETURNING id`,
      [id, e.email, e.nome, e.senhaHash],
    );
    return { id: inseridos[0]?.id ?? id };
  });
}

export function montarRotasSetup(app: FastifyInstance, d: DependenciasRotasSetup): void {
  const hashSenha = d.hashSenha ?? ((s: string) => gerarHashSenha(s));
  const criarSuperadmin = d.criarPrimeiroSuperadmin ?? ((e) => criarSuperadminNoBancoPadrao(d.banco, e));

  const sessaoValida = (req: FastifyRequest): boolean =>
    verificarSessaoSetup(req.cookies[COOKIE_SETUP_SESSAO], d.jwtSegredo, d.relogio.agora().getTime());

  const exigirSetupAberto = async (): Promise<void> => {
    if (await d.gerenciador.setupConcluido()) {
      throw new ErroApi(403, 'SETUP_ENCERRADO', 'A primeira configuração já foi concluída neste servidor.');
    }
  };

  const exigirSessaoSetup = async (req: FastifyRequest): Promise<void> => {
    await exigirSetupAberto();
    if (!sessaoValida(req)) {
      throw erros.naoAutenticado('Sessão de primeira configuração ausente ou expirada. Autorize com o código temporário.');
    }
  };

  const noStore = (reply: FastifyReply) => reply.header('cache-control', 'no-store').header('pragma', 'no-cache');

  const chamarDbctl = async (
    payload: Record<string, unknown>,
    segredos: readonly (string | null | undefined)[] = [],
    timeoutMs = 15_000,
  ): Promise<RespostaBrutaDbctl> => {
    if (!d.dbctl) {
      throw new ErroApi(503, 'CONTROLADOR_INDISPONIVEL', 'Controlador local macuxi-erp-dbctl indisponível neste ambiente.');
    }
    try {
      const res = await d.dbctl.enviar(payload, { segredos, timeoutMs });
      if (!res.ok) throw traduzirErroDbctlSetup(res, segredos);
      return res;
    } catch (err) {
      if (err instanceof ErroApi) throw err;
      if (err instanceof DbctlIndisponivelErro) {
        throw new ErroApi(503, 'CONTROLADOR_INDISPONIVEL', err.message);
      }
      throw new ErroApi(503, 'CONTROLADOR_INDISPONIVEL', 'Falha na comunicação com o controlador macuxi-erp-dbctl.');
    }
  };

  // GET /v1/setup/estado — público para o front decidir entre tela de setup, manutenção ou login
  app.get(CAMINHOS_SETUP.estado, { config: { setupPublico: true } }, async (req, reply) => {
    noStore(reply);
    let bancoOk = await d.banco.ping().catch(() => false);
    const concluido = await d.gerenciador.setupConcluido();
    const modo = await d.gerenciador.modoAtual(bancoOk);
    const autenticado = modo === 'primeira_configuracao' && sessaoValida(req);
    const smtpStatus = await d.gerenciador.statusSmtp();

    let bancoResumo: { host: string; porta: number; banco: string; tls_modo?: 'verify-full' | 'require' } | undefined;
    if (d.dbctl) {
      try {
        const st = await d.dbctl.enviar({ verbo: 'setup_status' });
        if (st.ok && st.banco_ativo === true) {
          bancoOk = true;
        }
        const br = st.banco_resumo as { host?: unknown; porta?: unknown; banco?: unknown; tls_modo?: unknown } | null | undefined;
        if (autenticado && st.ok && br && typeof br.host === 'string' && br.host && typeof br.banco === 'string') {
          bancoResumo = {
            host: br.host,
            porta: typeof br.porta === 'number' ? br.porta : 5432,
            banco: br.banco,
            ...(br.tls_modo === 'verify-full' || br.tls_modo === 'require' ? { tls_modo: br.tls_modo } : {}),
          };
        }
      } catch {
        // resumo opcional
      }
    }

    const corpo = EstadoSetupSchema.parse({
      modo,
      sessao_autenticada: autenticado,
      produto: 'erp',
      etapas: {
        banco: bancoOk ? 'ativo' : 'pendente',
        smtp: smtpStatus.status,
        superadmin: concluido ? 'concluido' : 'pendente',
      },
      ...(autenticado && bancoResumo ? { banco_resumo: bancoResumo } : {}),
      ...(autenticado ? { smtp_resumo: smtpStatus } : {}),
    });
    return reply.send(corpo);
  });

  // POST /v1/setup/autorizar — valida código temporário de uso único e emite cookie HttpOnly `mx_setup_sessao`
  app.post(CAMINHOS_SETUP.autorizar, { config: { setupPublico: true } }, async (req, reply) => {
    noStore(reply);
    await exigirSetupAberto();
    const { codigo } = AutorizarSetupEntradaSchema.parse(req.body);
    await d.gerenciador.consumirCodigoSetup(codigo);
    const { token, expiraEm } = assinarSessaoSetup(d.jwtSegredo, d.relogio.agora().getTime());
    return reply
      .setCookie(COOKIE_SETUP_SESSAO, token, opcoesCookieSessao('/v1/setup', d.cookieSeguro, expiraEm))
      .send({ ok: true, expira_em: expiraEm.toISOString() });
  });

  // Banco no setup: testar, preparar (modo primeira_instalacao), ativar, operacao/:id
  app.post(CAMINHOS_SETUP.bancoTestar, { config: { setupPublico: true } }, async (req, reply) => {
    noStore(reply);
    await exigirSessaoSetup(req);
    const { destino } = SetupBancoTestarEntrada.parse(req.body);
    const res = await chamarDbctl(
      { verbo: 'testar', destino, request_id: req.id, ator_id: 'setup' },
      [destino.admin_senha],
      30_000,
    );
    return reply.send({
      ok: true,
      operacao_id: res.operacao_id,
      expira_em_utc: res.expira_em_utc,
      diagnostico: res.diagnostico,
    });
  });

  app.post(CAMINHOS_SETUP.bancoPreparar, { config: { setupPublico: true } }, async (req, reply) => {
    noStore(reply);
    await exigirSessaoSetup(req);
    const { operacao_id, destino } = SetupBancoPrepararEntrada.parse(req.body);
    const res = await chamarDbctl(
      {
        verbo: 'preparar',
        operacao_id,
        destino,
        modo_preparo: 'primeira_instalacao',
        request_id: req.id,
        ator_id: 'setup',
      },
      [destino.admin_senha],
      300_000,
    );
    return reply.send({
      ok: true,
      operacao_id: res.operacao_id,
      preparo_ok: res.preparo_ok,
      pronto_para_ativar: res.pronto_para_ativar,
      resumo: res.resumo,
    });
  });

  app.post(CAMINHOS_SETUP.bancoAtivar, { config: { setupPublico: true } }, async (req, reply) => {
    noStore(reply);
    await exigirSessaoSetup(req);
    const { operacao_id, destino } = SetupBancoAtivarEntrada.parse(req.body);
    const res = await chamarDbctl(
      { verbo: 'ativar', operacao_id, destino, request_id: req.id, ator_id: 'setup' },
      [destino.admin_senha],
      120_000,
    );
    d.gerenciador.marcarBancoAtivo();
    return reply.send({
      ok: true,
      ativado_em_utc: res.ativado_em_utc,
      host: res.host,
      porta: res.porta,
      banco: res.banco,
      tls_modo: res.tls_modo,
    });
  });

  app.get(CAMINHOS_SETUP.bancoOperacao, { config: { setupPublico: true } }, async (req, reply) => {
    noStore(reply);
    await exigirSessaoSetup(req);
    const params = z.object({ id: Uuid }).parse(req.params);
    const res = await chamarDbctl({ verbo: 'operacao', operacao_id: params.id, request_id: req.id, ator_id: 'setup' });
    return reply.send({ ok: true, progresso: res.progresso });
  });

  // SMTP no setup
  app.get(CAMINHOS_SETUP.smtp, { config: { setupPublico: true } }, async (req, reply) => {
    noStore(reply);
    await exigirSessaoSetup(req);
    return reply.send(StatusSmtpSchema.parse(await d.gerenciador.statusSmtp()));
  });

  app.post(CAMINHOS_SETUP.smtpTestarConexao, { config: { setupPublico: true } }, async (req, reply) => {
    noStore(reply);
    await exigirSessaoSetup(req);
    const entrada = TestarConexaoSmtpEntradaSchema.parse(req.body);
    const res = await d.gerenciador.testarConexaoSmtp(entrada, 'setup', req.id);
    return reply.send(TestarConexaoSmtpRespostaSchema.parse(res));
  });

  app.post(CAMINHOS_SETUP.smtpEnviarTeste, { config: { setupPublico: true } }, async (req, reply) => {
    noStore(reply);
    await exigirSessaoSetup(req);
    const entrada = EnviarTesteSmtpEntradaSchema.parse(req.body);
    const res = await d.gerenciador.enviarTesteSmtp(entrada, 'setup', req.id);
    return reply.send(EnviarTesteSmtpRespostaSchema.parse(res));
  });

  app.post(CAMINHOS_SETUP.smtpSalvar, { config: { setupPublico: true } }, async (req, reply) => {
    noStore(reply);
    await exigirSessaoSetup(req);
    const entrada = ConfigSmtpEntradaSchema.parse(req.body);
    const status = await d.gerenciador.salvarSmtp(entrada, 'setup', req.id);
    return reply.send(StatusSmtpSchema.parse(status));
  });

  app.post(CAMINHOS_SETUP.smtpPendente, { config: { setupPublico: true } }, async (req, reply) => {
    noStore(reply);
    await exigirSessaoSetup(req);
    const status = await d.gerenciador.marcarSmtpPendente('setup', req.id);
    return reply.send(StatusSmtpSchema.parse(status));
  });

  // POST /v1/setup/concluir — cria 1º Superadmin no banco ativo (Argon2id do portal) e grava setup-concluido.json
  app.post(CAMINHOS_SETUP.concluir, { config: { setupPublico: true } }, async (req, reply) => {
    noStore(reply);
    await exigirSessaoSetup(req);
    const entrada = ConcluirSetupEntradaSchema.parse(req.body);
    let bancoOk = await d.banco.ping().catch(() => false);
    if (!bancoOk && d.dbctl) {
      const st = await d.dbctl.enviar({ verbo: 'setup_status', request_id: req.id, ator_id: 'setup' }).catch(() => null);
      if (st?.ok && st.banco_ativo === true) bancoOk = true;
    }
    if (!bancoOk) {
      throw new ErroApi(409, 'BANCO_NAO_ATIVO', 'Configure e ative o banco de dados antes de concluir a primeira configuração.');
    }
    const senhaHash = await hashSenha(entrada.senha);
    let criado: { id: string };
    if (!d.criarPrimeiroSuperadmin && d.dbctl) {
      const resSa = await chamarDbctl(
        {
          verbo: 'setup_criar_superadmin',
          nome: entrada.nome,
          email: entrada.email,
          senha_hash: senhaHash,
          request_id: req.id,
          ator_id: 'setup',
        },
        [entrada.senha, senhaHash],
        30_000,
      );
      criado = { id: typeof resSa.superadmin_id === 'string' ? resSa.superadmin_id : randomUUID() };
    } else {
      criado = await criarSuperadmin({ nome: entrada.nome, email: entrada.email, senhaHash });
    }
    const { concluido_em } = await d.gerenciador.concluirSetupDefinitivamente(entrada.email);
    return reply
      .clearCookie(COOKIE_SETUP_SESSAO, { path: '/v1/setup' })
      .send({ ok: true, modo: 'operacao', superadmin_id: criado.id, concluido_em });
  });
}
