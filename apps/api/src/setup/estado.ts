/**
 * Estado operacional do servidor (Primeira Configuração × Operação × Manutenção de Banco) e serviço de
 * gestão de token temporário + painel SMTP transacional (paridade 1:1 com FDV).
 *
 * Regras de segurança inegociáveis:
 * - Se `setup-concluido.json` EXISTE e o banco cai, o servidor NUNCA volta a `primeira_configuracao`:
 *   entra em `manutencao_banco` (`403 SETUP_ENCERRADO` em `/v1/setup/*` e `503` nas rotas de negócio).
 * - Senha SMTP nunca é devolvida em respostas HTTP, nem logada, nem gravada em `.meta.json`.
 * - Na edição/teste sem `senha` informada, a senha cifrada/armazenada anteriormente é preservada.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ErroApi,
  StatusSmtpSchema,
  sanitizarTextoSemSegredos,
  type ConfigSmtpEntrada,
  type EnviarTesteSmtpResposta,
  type ModoServidor,
  type Relogio,
  type StatusSmtp,
  type TestarConexaoSmtpResposta,
} from '@macuxierp/platform-sdk';
import type { ConfigEmailRuntime } from '../config';
import {
  enviarEmailTesteSmtp,
  testarConexaoSmtp,
  type ParametrosDiagnosticoSmtp,
} from '../email/diagnostico-smtp';
import { DbctlIndisponivelErro, type ClienteDbctl } from '../plataforma/dbctl-cliente';

export const NOME_ARQUIVO_SETUP_CONCLUIDO = 'setup-concluido.json';
export const NOME_ARQUIVO_SETUP_TOKEN = 'setup-token.json';
export const NOME_ARQUIVO_EMAIL_META = 'email-gerenciado.meta.json';
const TTL_SESSAO_SETUP_MS = 60 * 60 * 1000;

export interface EntradaDeteccaoModo {
  setupConcluido: boolean;
  bancoConfigurado: boolean;
  bancoAcessivel: boolean;
  modoSetupForcado?: boolean;
  setupTokenExiste?: boolean;
}

/**
 * Regra determinística de modo do servidor:
 * - Com `setup-concluido.json`: `operacao` (banco acessível) ou `manutencao_banco` (banco fora) — NUNCA `primeira_configuracao`.
 * - Sem `setup-concluido.json`: `primeira_configuracao` quando `modoSetupForcado`, `setupTokenExiste` ou sem banco configurado;
 *   caso contrário `operacao` (retrocompatibilidade com servidores legados já ativos).
 */
export function resolverModoServidor(e: EntradaDeteccaoModo): ModoServidor {
  if (e.setupConcluido) {
    return e.bancoAcessivel ? 'operacao' : 'manutencao_banco';
  }
  if (e.modoSetupForcado || e.setupTokenExiste || !e.bancoConfigurado) {
    return 'primeira_configuracao';
  }
  return 'operacao';
}

export function bancoConfiguradoNoAmbiente(env: NodeJS.ProcessEnv): boolean {
  const host = env.PGHOST?.trim() ?? '';
  const senha = env.PGPASSWORD?.trim() ?? '';
  return host.length > 0 && senha.length > 0;
}

export function normalizarCodigoSetup(codigo: string): string {
  return codigo
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '');
}

/** Assina cookie `mx_setup_sessao` (`expMs.nonce.hmacHex`) com HMAC-SHA256 usando `jwtSegredo`. */
export function assinarSessaoSetup(segredo: string, agoraMs: number, ttlMs = TTL_SESSAO_SETUP_MS): { token: string; expiraEm: Date } {
  const expiraMs = agoraMs + ttlMs;
  const nonce = randomBytes(16).toString('hex');
  const corpo = `${expiraMs}.${nonce}`;
  const assinatura = createHmac('sha256', segredo).update(`mx-setup-sessao:v1:${corpo}`).digest('hex');
  return { token: `${corpo}.${assinatura}`, expiraEm: new Date(expiraMs) };
}

/** Valida cookie `mx_setup_sessao` em tempo constante. */
export function verificarSessaoSetup(token: string | undefined, segredo: string, agoraMs: number): boolean {
  if (!token || typeof token !== 'string') return false;
  const partes = token.split('.');
  if (partes.length !== 3) return false;
  const [expStr, nonce, sigHex] = partes;
  if (!expStr || !nonce || !sigHex || !/^\d+$/.test(expStr) || !/^[0-9a-f]{64}$/.test(sigHex)) return false;
  const expMs = Number(expStr);
  if (!Number.isFinite(expMs) || expMs <= agoraMs) return false;
  const esperado = createHmac('sha256', segredo).update(`mx-setup-sessao:v1:${expStr}.${nonce}`).digest();
  const recebido = Buffer.from(sigHex, 'hex');
  return recebido.length === esperado.length && timingSafeEqual(recebido, esperado);
}

export interface StoreSmtpLocal {
  status: StatusSmtp;
  senhaSalva: string | null;
}

export interface MotorSmtpInjetavel {
  testarConexao: (cfg: ParametrosDiagnosticoSmtp) => Promise<TestarConexaoSmtpResposta>;
  enviarTeste: (cfg: ParametrosDiagnosticoSmtp, destinatario: string) => Promise<EnviarTesteSmtpResposta>;
}

export interface OpcoesGerenciadorSetupSmtp {
  setupDir: string;
  modoSetupForcado?: boolean;
  bancoConfiguradoInicial?: boolean;
  dbctl?: ClienteDbctl;
  relogio: Relogio;
  emailRuntime?: ConfigEmailRuntime;
  motorSmtp?: MotorSmtpInjetavel;
}

export interface ResultadoConsumoCodigo {
  ok: true;
}

/**
 * Coordena o estado de primeira configuração e o painel SMTP, delegando ao `macuxi-erp-dbctl` quando disponível
 * e mantendo fallback seguro sobre `setupDir` + memória para testes e ambientes sem daemon local.
 */
export class GerenciadorSetupESmtp {
  private readonly setupDir: string;
  private readonly modoSetupForcado: boolean;
  private bancoConfigurado: boolean;
  private readonly dbctl: ClienteDbctl | null;
  private readonly relogio: Relogio;
  private readonly emailRuntime: ConfigEmailRuntime | null;
  private readonly motorSmtp: MotorSmtpInjetavel;
  private localSmtp: StoreSmtpLocal;

  constructor(opts: OpcoesGerenciadorSetupSmtp) {
    this.setupDir = opts.setupDir;
    this.modoSetupForcado = Boolean(opts.modoSetupForcado);
    this.bancoConfigurado = opts.bancoConfiguradoInicial ?? true;
    this.dbctl = opts.dbctl ?? null;
    this.relogio = opts.relogio;
    this.emailRuntime = opts.emailRuntime ?? null;
    this.motorSmtp = opts.motorSmtp ?? {
      testarConexao: testarConexaoSmtp,
      enviarTeste: enviarEmailTesteSmtp,
    };
    this.localSmtp = this.carregarSmtpInicial();
  }

  private carregarSmtpInicial(): StoreSmtpLocal {
    const emailAtual = this.emailRuntime?.obter();
    if (emailAtual && emailAtual.transporte === 'smtp') {
      return {
        status: {
          status: 'ativo',
          host: emailAtual.host,
          porta: emailAtual.porta,
          tls: emailAtual.tls ? 'tls' : 'starttls',
          usuario: emailAtual.usuario,
          tem_senha: Boolean(emailAtual.senha),
          remetente: emailAtual.remetente,
          escopo: 'produto',
        },
        senhaSalva: emailAtual.senha,
      };
    }
    const metaPath = join(this.setupDir, NOME_ARQUIVO_EMAIL_META);
    if (existsSync(metaPath)) {
      try {
        const bruto = JSON.parse(readFileSync(metaPath, 'utf8')) as Record<string, unknown>;
        const parsed = StatusSmtpSchema.safeParse({
          status: bruto.status === 'ativo' ? 'ativo' : 'pendente',
          ...(typeof bruto.host === 'string' ? { host: bruto.host } : {}),
          ...(typeof bruto.porta === 'number' ? { porta: bruto.porta } : {}),
          ...(bruto.tls === 'starttls' || bruto.tls === 'tls' ? { tls: bruto.tls } : {}),
          ...(typeof bruto.usuario === 'string' ? { usuario: bruto.usuario } : {}),
          tem_senha: Boolean(bruto.tem_senha),
          ...(typeof bruto.remetente === 'string' ? { remetente: bruto.remetente } : {}),
          escopo: bruto.escopo === 'ambos' ? 'ambos' : 'produto',
          ...(typeof bruto.atualizado_em === 'string' ? { atualizado_em: bruto.atualizado_em } : {}),
        });
        if (parsed.success) {
          return { status: parsed.data, senhaSalva: null };
        }
      } catch {
        // meta inválido cai para pendente
      }
    }
    return {
      status: { status: 'pendente', tem_senha: false, escopo: 'produto' },
      senhaSalva: null,
    };
  }

  private caminhoSetupConcluido(): string {
    return join(this.setupDir, NOME_ARQUIVO_SETUP_CONCLUIDO);
  }

  private caminhoSetupToken(): string {
    return join(this.setupDir, NOME_ARQUIVO_SETUP_TOKEN);
  }

  /** Verifica se `setup-concluido.json` existe no disco local ou no controlador `dbctl`. */
  async setupConcluido(): Promise<boolean> {
    if (existsSync(this.caminhoSetupConcluido())) return true;
    if (this.dbctl) {
      try {
        const r = await this.dbctl.enviar({ verbo: 'setup_status' });
        if (r.ok && r.concluido === true) return true;
      } catch (err) {
        if (!(err instanceof DbctlIndisponivelErro)) throw err;
      }
    }
    return false;
  }

  /** Verifica se `setup-token.json` existe no disco local ou no controlador `dbctl` (setup em andamento). */
  async setupTokenExiste(): Promise<boolean> {
    if (existsSync(this.caminhoSetupToken())) return true;
    if (this.dbctl) {
      try {
        const r = await this.dbctl.enviar({ verbo: 'setup_status' });
        if (r.ok && r.token_existe === true) return true;
      } catch (err) {
        if (!(err instanceof DbctlIndisponivelErro)) throw err;
      }
    }
    return false;
  }

  marcarBancoAtivo(): void {
    this.bancoConfigurado = true;
  }

  async modoAtual(bancoAcessivel: boolean): Promise<ModoServidor> {
    const concluido = await this.setupConcluido();
    const tokenExiste = concluido ? false : await this.setupTokenExiste();
    return resolverModoServidor({
      setupConcluido: concluido,
      bancoConfigurado: this.bancoConfigurado || bancoAcessivel,
      bancoAcessivel,
      modoSetupForcado: this.modoSetupForcado,
      setupTokenExiste: tokenExiste,
    });
  }

  async statusSmtp(): Promise<StatusSmtp> {
    if (this.dbctl) {
      try {
        const r = await this.dbctl.enviar({ verbo: 'email_status' });
        if (r.ok && r.smtp) {
          return StatusSmtpSchema.parse(r.smtp);
        }
      } catch (err) {
        if (!(err instanceof DbctlIndisponivelErro)) throw err;
      }
    }
    return StatusSmtpSchema.parse(this.localSmtp.status);
  }

  async consumirCodigoSetup(codigo: string): Promise<ResultadoConsumoCodigo> {
    if (await this.setupConcluido()) {
      throw new ErroApi(403, 'SETUP_ENCERRADO', 'A primeira configuração já foi concluída neste servidor.');
    }

    if (this.dbctl) {
      try {
        const r = await this.dbctl.enviar({ verbo: 'setup_consumir_codigo', codigo }, { segredos: [codigo] });
        if (r.ok) return { ok: true };
        const cod = typeof r.codigo === 'string' ? r.codigo : 'CODIGO_INVALIDO';
        const msg = typeof r.motivo === 'string' ? r.motivo : 'Código temporário inválido.';
        throw new ErroApi(cod === 'SETUP_ENCERRADO' ? 403 : 401, cod, msg);
      } catch (err) {
        if (!(err instanceof DbctlIndisponivelErro)) throw err;
      }
    }

    // Fallback local sobre `setup-token.json`
    const tokenPath = this.caminhoSetupToken();
    if (!existsSync(tokenPath)) {
      throw new ErroApi(401, 'CODIGO_INVALIDO', 'Nenhum código temporário ativo. Gere um novo código na VM.');
    }
    let token: { hash_sha256?: string; expira_em?: string; usado_em?: string | null };
    try {
      token = JSON.parse(readFileSync(tokenPath, 'utf8')) as { hash_sha256?: string; expira_em?: string; usado_em?: string | null };
    } catch {
      throw new ErroApi(401, 'CODIGO_INVALIDO', 'Token de configuração inválido.');
    }
    if (token.usado_em) {
      throw new ErroApi(401, 'CODIGO_JA_USADO', 'Este código temporário já foi utilizado.');
    }
    const expiraMs = Date.parse(String(token.expira_em ?? ''));
    if (!Number.isFinite(expiraMs) || expiraMs <= this.relogio.agora().getTime()) {
      throw new ErroApi(401, 'CODIGO_EXPIRADO', 'Código temporário expirado.');
    }
    const norm = normalizarCodigoSetup(codigo);
    if (!token.hash_sha256 || !/^[0-9a-f]{64}$/.test(token.hash_sha256)) {
      throw new ErroApi(401, 'CODIGO_INVALIDO', 'Código temporário inválido.');
    }
    const hashRecebido = createHash('sha256').update(norm).digest();
    const hashEsperado = Buffer.from(token.hash_sha256, 'hex');
    if (hashRecebido.length !== hashEsperado.length || !timingSafeEqual(hashRecebido, hashEsperado)) {
      throw new ErroApi(401, 'CODIGO_INVALIDO', 'Código temporário inválido.');
    }
    writeFileSync(
      tokenPath,
      `${JSON.stringify({ hash_sha256: token.hash_sha256, expira_em: token.expira_em, usado_em: this.relogio.agora().toISOString() }, null, 2)}\n`,
      { mode: 0o600 },
    );
    chmodSync(tokenPath, 0o600);
    return { ok: true };
  }

  async concluirSetupDefinitivamente(superadminEmail: string): Promise<{ concluido_em: string }> {
    if (await this.setupConcluido()) {
      throw new ErroApi(403, 'SETUP_ENCERRADO', 'A primeira configuração já foi concluída neste servidor.');
    }
    if (this.dbctl) {
      try {
        const r = await this.dbctl.enviar({ verbo: 'setup_concluir', superadmin_email: superadminEmail, recriar_servicos: true });
        if (r.ok) {
          return { concluido_em: typeof r.concluido_em_utc === 'string' ? r.concluido_em_utc : this.relogio.agora().toISOString() };
        }
        const cod = typeof r.codigo === 'string' ? r.codigo : 'SETUP_ENCERRADO';
        throw new ErroApi(cod === 'SETUP_ENCERRADO' ? 403 : 503, cod, typeof r.motivo === 'string' ? r.motivo : 'Falha ao concluir setup.');
      } catch (err) {
        if (!(err instanceof DbctlIndisponivelErro)) throw err;
      }
    }

    const concluidoEm = this.relogio.agora().toISOString();
    mkdirSync(this.setupDir, { recursive: true, mode: 0o750 });
    const emailHash = createHash('sha256').update(superadminEmail.trim().toLowerCase()).digest('hex');
    writeFileSync(
      this.caminhoSetupConcluido(),
      `${JSON.stringify({ produto: 'erp', concluido_em_utc: concluidoEm, superadmin_email_hash: emailHash }, null, 2)}\n`,
      { mode: 0o640 },
    );
    chmodSync(this.caminhoSetupConcluido(), 0o640);
    if (existsSync(this.caminhoSetupToken())) {
      rmSync(this.caminhoSetupToken(), { force: true });
    }
    return { concluido_em: concluidoEm };
  }

  async testarConexaoSmtp(entrada: ConfigSmtpEntrada, atorId?: string, requestId?: string): Promise<TestarConexaoSmtpResposta> {
    if (this.dbctl) {
      try {
        const r = await this.dbctl.enviar(
          { verbo: 'email_testar_conexao', config: entrada, ator_id: atorId, request_id: requestId },
          { segredos: [entrada.senha] },
        );
        if (r.ok && r.resultado && typeof r.resultado === 'object') {
          return r.resultado as TestarConexaoSmtpResposta;
        }
        if (r.categoria === 'validacao') {
          return {
            ok: false,
            categoria: 'validacao',
            mensagem: sanitizarTextoSemSegredos(String(r.mensagem ?? r.motivo ?? 'Configuração SMTP inválida.'), [entrada.senha]),
            latencia_ms: 0,
          };
        }
      } catch (err) {
        if (!(err instanceof DbctlIndisponivelErro)) throw err;
      }
    }

    const senha = entrada.senha ?? this.localSmtp.senhaSalva;
    if (!senha) {
      return { ok: false, categoria: 'validacao', mensagem: 'Informe a senha SMTP.', latencia_ms: 0 };
    }
    const res = await this.motorSmtp.testarConexao({
      host: entrada.host,
      porta: entrada.porta,
      tls: entrada.tls,
      usuario: entrada.usuario,
      senha,
      remetente: entrada.remetente,
    });
    this.localSmtp.status = {
      ...this.localSmtp.status,
      ultimo_teste: {
        tipo: 'conexao',
        ok: res.ok,
        categoria: res.categoria,
        mensagem: sanitizarTextoSemSegredos(res.mensagem, [senha]),
        em: this.relogio.agora().toISOString(),
      },
    };
    return { ...res, mensagem: sanitizarTextoSemSegredos(res.mensagem, [senha]) };
  }

  async enviarTesteSmtp(
    entrada: ConfigSmtpEntrada & { destinatario: string },
    atorId?: string,
    requestId?: string,
  ): Promise<EnviarTesteSmtpResposta> {
    if (this.dbctl) {
      try {
        const r = await this.dbctl.enviar(
          {
            verbo: 'email_enviar_teste',
            config: entrada,
            destinatario: entrada.destinatario,
            ator_id: atorId,
            request_id: requestId,
          },
          { segredos: [entrada.senha] },
        );
        if (r.ok && r.resultado && typeof r.resultado === 'object') {
          return r.resultado as EnviarTesteSmtpResposta;
        }
        if (r.categoria === 'validacao') {
          return {
            ok: false,
            categoria: 'validacao',
            mensagem: sanitizarTextoSemSegredos(String(r.mensagem ?? r.motivo ?? 'Configuração SMTP inválida.'), [entrada.senha]),
            aceita_pelo_servidor: false,
            latencia_ms: 0,
          };
        }
      } catch (err) {
        if (!(err instanceof DbctlIndisponivelErro)) throw err;
      }
    }

    const senha = entrada.senha ?? this.localSmtp.senhaSalva;
    if (!senha) {
      return {
        ok: false,
        categoria: 'validacao',
        mensagem: 'Informe a senha SMTP.',
        aceita_pelo_servidor: false,
        latencia_ms: 0,
      };
    }
    const res = await this.motorSmtp.enviarTeste(
      {
        host: entrada.host,
        porta: entrada.porta,
        tls: entrada.tls,
        usuario: entrada.usuario,
        senha,
        remetente: entrada.remetente,
      },
      entrada.destinatario,
    );
    const msgLimpa = sanitizarTextoSemSegredos(res.mensagem, [senha]);
    this.localSmtp.status = {
      ...this.localSmtp.status,
      ultimo_teste: {
        tipo: 'envio',
        ok: res.ok,
        categoria: res.categoria,
        mensagem: msgLimpa,
        em: this.relogio.agora().toISOString(),
      },
    };
    return { ...res, mensagem: msgLimpa };
  }

  async salvarSmtp(entrada: ConfigSmtpEntrada, atorId?: string, requestId?: string): Promise<StatusSmtp> {
    if (this.dbctl) {
      try {
        const r = await this.dbctl.enviar(
          { verbo: 'email_salvar', config: entrada, ator_id: atorId, request_id: requestId },
          { segredos: [entrada.senha], timeoutMs: 60_000 },
        );
        if (r.ok && r.smtp) {
          const status = StatusSmtpSchema.parse(r.smtp);
          this.atualizarRuntimeSePossivel(entrada, entrada.senha ?? this.localSmtp.senhaSalva);
          return status;
        }
        const cod = typeof r.codigo === 'string' ? r.codigo : 'FALHA_EMAIL_SALVAR';
        const msg = sanitizarTextoSemSegredos(String(r.motivo ?? 'Falha ao salvar configuração SMTP.'), [entrada.senha]);
        const httpStatus = cod === 'VALIDACAO' ? 400 : cod === 'OPERACAO_EM_ANDAMENTO' ? 409 : 503;
        throw new ErroApi(httpStatus, cod, msg);
      } catch (err) {
        if (!(err instanceof DbctlIndisponivelErro)) throw err;
      }
    }

    const senha = entrada.senha ?? this.localSmtp.senhaSalva;
    if (!senha) {
      throw new ErroApi(400, 'VALIDACAO', 'Informe a senha SMTP.');
    }
    this.localSmtp = {
      senhaSalva: senha,
      status: StatusSmtpSchema.parse({
        status: 'ativo',
        host: entrada.host,
        porta: entrada.porta,
        tls: entrada.tls,
        usuario: entrada.usuario,
        tem_senha: true,
        remetente: entrada.remetente,
        escopo: entrada.escopo,
        atualizado_em: this.relogio.agora().toISOString(),
        ...(this.localSmtp.status.ultimo_teste ? { ultimo_teste: this.localSmtp.status.ultimo_teste } : {}),
      }),
    };
    this.atualizarRuntimeSePossivel(entrada, senha);
    return this.localSmtp.status;
  }

  async marcarSmtpPendente(atorId?: string, requestId?: string): Promise<StatusSmtp> {
    if (this.dbctl) {
      try {
        const r = await this.dbctl.enviar(
          { verbo: 'email_pendente', ator_id: atorId, request_id: requestId },
          { timeoutMs: 60_000 },
        );
        if (r.ok && r.smtp) {
          this.emailRuntime?.atualizar({ transporte: 'desligado' });
          return StatusSmtpSchema.parse(r.smtp);
        }
        const cod = typeof r.codigo === 'string' ? r.codigo : 'FALHA_EMAIL_PENDENTE';
        const msg = String(r.motivo ?? 'Falha ao marcar SMTP como pendente.');
        throw new ErroApi(cod === 'OPERACAO_EM_ANDAMENTO' ? 409 : 503, cod, msg);
      } catch (err) {
        if (!(err instanceof DbctlIndisponivelErro)) throw err;
      }
    }

    this.localSmtp.status = StatusSmtpSchema.parse({
      ...this.localSmtp.status,
      status: 'pendente',
      atualizado_em: this.relogio.agora().toISOString(),
    });
    this.emailRuntime?.atualizar({ transporte: 'desligado' });
    return this.localSmtp.status;
  }

  private atualizarRuntimeSePossivel(entrada: ConfigSmtpEntrada, senha: string | null): void {
    if (!this.emailRuntime || !senha) return;
    this.emailRuntime.atualizar({
      transporte: 'smtp',
      host: entrada.host,
      porta: entrada.porta,
      tls: entrada.tls === 'tls',
      usuario: entrada.usuario,
      senha,
      remetente: entrada.remetente,
    });
  }
}
