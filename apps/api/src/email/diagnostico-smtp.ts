/**
 * Motor de diagnóstico e teste de envio SMTP (paridade 1:1 com o FDV).
 *
 * - `testarConexaoSmtp`: testa separadamente DNS, conexão TCP/porta, TLS/STARTTLS e autenticação SMTP.
 * - `enviarEmailTesteSmtp`: exige destinatário válido, envia e-mail de teste real e diferencia rejeição de remetente,
 *   rejeição de destinatário, autenticação, TLS, DNS e rede/porta.
 * - Regra 9 (segredos): a senha nunca aparece em mensagens de erro, logs ou objetos de retorno.
 */
import { lookup } from 'node:dns/promises';
import { createConnection, isIP } from 'node:net';
import nodemailer from 'nodemailer';
import {
  MENSAGEM_ENVIO_TESTE_ACEITO_SMTP,
  PADRAO_HOST_SMTP,
  sanitizarTextoSemSegredos,
  type CategoriaEnvioTesteSmtp,
  type CategoriaTesteConexaoSmtp,
  type EnviarTesteSmtpResposta,
  type TestarConexaoSmtpResposta,
  type TlsSmtp,
} from '@macuxierp/platform-sdk';

export interface ParametrosDiagnosticoSmtp {
  host: string;
  porta: number;
  tls: TlsSmtp;
  usuario: string;
  senha: string;
  remetente: string;
  /** Timeout por etapa em ms (padrão: 10.000 ms). */
  timeoutMs?: number;
  /** Apenas para testes locais com certificado autoassinado; em produção fica sempre `true`. */
  rejectUnauthorized?: boolean;
}

const TIMEOUT_PADRAO_MS = 10_000;
const RE_EMAIL_SIMPLES = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

function latenciaDesde(inicioMs: number): number {
  return Math.max(0, Math.round(performance.now() - inicioMs));
}

function extrairEmailRemetente(remetente: string): string | null {
  const limpo = remetente.trim();
  if (/[\r\n\0]/.test(limpo)) return null;
  const m = /^[^<>]+<([^<>\s@]+@[^<>\s@]+\.[^<>\s@]+)>$/.exec(limpo);
  if (m?.[1]) return m[1];
  return RE_EMAIL_SIMPLES.test(limpo) ? limpo : null;
}

function validarParametrosBase(cfg: ParametrosDiagnosticoSmtp): string | null {
  const host = cfg.host?.trim() ?? '';
  if (!host || !PADRAO_HOST_SMTP.test(host) || host.includes('..')) {
    return 'Informe um servidor SMTP (host) válido.';
  }
  if (!Number.isInteger(cfg.porta) || cfg.porta < 1 || cfg.porta > 65_535) {
    return 'Informe uma porta SMTP válida entre 1 e 65535.';
  }
  if (cfg.tls !== 'starttls' && cfg.tls !== 'tls') {
    return 'Informe o modo de segurança TLS (starttls ou tls).';
  }
  if (!cfg.usuario?.trim() || /[\r\n\0]/.test(cfg.usuario)) {
    return 'Informe o usuário SMTP.';
  }
  if (!cfg.senha || /[\r\n\0]/.test(cfg.senha)) {
    return 'Informe a senha SMTP.';
  }
  if (!extrairEmailRemetente(cfg.remetente ?? '')) {
    return 'Informe um endereço remetente (From) válido.';
  }
  return null;
}

async function sondarDns(host: string): Promise<{ ok: true; endereco: string } | { ok: false; mensagem: string }> {
  if (isIP(host) !== 0) {
    return { ok: true, endereco: host };
  }
  try {
    const r = await lookup(host);
    return { ok: true, endereco: r.address };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | null)?.code;
    if (code === 'ENOTFOUND' || code === 'EAI_AGAIN' || code === 'EAI_NODATA' || code === 'EAI_FAIL' || code === 'EAI_NONAME') {
      return { ok: false, mensagem: `Não foi possível resolver o DNS do servidor SMTP (${code}).` };
    }
    return { ok: false, mensagem: 'Não foi possível resolver o endereço DNS do servidor SMTP.' };
  }
}

async function sondarTcp(
  endereco: string,
  porta: number,
  timeoutMs: number,
): Promise<{ ok: true } | { ok: false; mensagem: string }> {
  return new Promise((resolve) => {
    let concluido = false;
    const socket = createConnection({ host: endereco, port: porta });
    const finalizar = (res: { ok: true } | { ok: false; mensagem: string }) => {
      if (concluido) return;
      concluido = true;
      clearTimeout(timer);
      if (!socket.destroyed) socket.destroy();
      resolve(res);
    };
    const timer = setTimeout(() => {
      finalizar({ ok: false, mensagem: 'Tempo esgotado ao conectar na porta do servidor SMTP (verifique firewall e porta).' });
    }, timeoutMs);

    socket.once('connect', () => finalizar({ ok: true }));
    socket.once('error', (err: NodeJS.ErrnoException) => {
      const code = err.code ?? '';
      if (code === 'ECONNREFUSED') {
        finalizar({ ok: false, mensagem: 'Conexão recusada na porta SMTP informada (verifique host e porta).' });
        return;
      }
      if (code === 'ETIMEDOUT' || code === 'EHOSTUNREACH' || code === 'ENETUNREACH') {
        finalizar({ ok: false, mensagem: `Servidor SMTP inacessível na rede (${code}).` });
        return;
      }
      finalizar({ ok: false, mensagem: 'Não foi possível abrir conexão TCP com o servidor SMTP.' });
    });
  });
}

interface ErroNodemailer {
  code?: unknown;
  command?: unknown;
  responseCode?: unknown;
  response?: unknown;
  message?: unknown;
}

function classificarErroSmtp(
  err: unknown,
  segredos: readonly string[],
  incluirEnvelope: boolean,
): { categoria: CategoriaEnvioTesteSmtp; mensagem: string } {
  const e = (typeof err === 'object' && err !== null ? err : {}) as ErroNodemailer;
  const code = typeof e.code === 'string' ? e.code.toUpperCase() : '';
  const command = typeof e.command === 'string' ? e.command.toUpperCase() : '';
  const responseCode = typeof e.responseCode === 'number' ? e.responseCode : 0;
  const msgBruta = `${typeof e.message === 'string' ? e.message : ''} ${typeof e.response === 'string' ? e.response : ''}`;
  const msgLower = msgBruta.toLowerCase();

  // 1. DNS
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN' || code === 'EAI_NODATA' || code === 'EDNS') {
    return { categoria: 'dns', mensagem: 'Não foi possível resolver o endereço DNS do servidor SMTP.' };
  }

  // 2. Autenticação
  if (
    code === 'EAUTH' ||
    responseCode === 535 ||
    responseCode === 534 ||
    responseCode === 530 ||
    command.startsWith('AUTH') ||
    /authentication failed|invalid login|bad credentials|535\b/i.test(msgBruta)
  ) {
    return {
      categoria: 'autenticacao',
      mensagem: 'Falha na autenticação SMTP (535): verifique usuário e senha informados.',
    };
  }

  // 3. Rejeição de remetente / destinatário (envio de teste)
  if (incluirEnvelope) {
    const ehMailFrom =
      command === 'MAIL FROM' ||
      command === 'MAIL' ||
      /mail from|sender address rejected|from address|remetente|553\b.*sender|550\b.*sender/i.test(msgLower);
    const ehRcptTo =
      command === 'RCPT TO' ||
      command === 'RCPT' ||
      /rcpt to|recipient address rejected|user unknown|mailbox unavailable|destinat/i.test(msgLower);

    if (ehMailFrom && (responseCode >= 500 || code === 'EENVELOPE' || /550|551|553|554|501/.test(msgBruta))) {
      return {
        categoria: 'remetente_rejeitado',
        mensagem: `O servidor SMTP rejeitou o endereço remetente informado (${responseCode || 'MAIL FROM'}).`,
      };
    }
    if (ehRcptTo && (responseCode >= 500 || code === 'EENVELOPE' || /550|551|552|553|554/.test(msgBruta))) {
      return {
        categoria: 'destinatario_rejeitado',
        mensagem: `O servidor SMTP rejeitou o endereço destinatário informado (${responseCode || 'RCPT TO'}).`,
      };
    }
    if (code === 'EENVELOPE') {
      return {
        categoria: 'remetente_rejeitado',
        mensagem: 'O servidor SMTP rejeitou o envelope de envio (verifique remetente e destinatário).',
      };
    }
  }

  // 4. TLS / STARTTLS / Certificado
  if (
    code.startsWith('ERR_TLS') ||
    code.startsWith('ERR_SSL') ||
    code === 'DEPTH_ZERO_SELF_SIGNED_CERT' ||
    code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' ||
    code === 'CERT_HAS_EXPIRED' ||
    code === 'SELF_SIGNED_CERT_IN_CHAIN' ||
    code === 'HOSTNAME_MISMATCH' ||
    command === 'STARTTLS' ||
    /starttls|tls|ssl|certificate|wrong version number|handshake|secure connection/i.test(msgLower)
  ) {
    return {
      categoria: 'tls',
      mensagem: 'Falha na negociação TLS/STARTTLS com o servidor SMTP. Verifique o modo TLS e a porta.',
    };
  }

  // 5. Rede / Porta / Timeout
  if (
    code === 'ECONNREFUSED' ||
    code === 'ETIMEDOUT' ||
    code === 'EHOSTUNREACH' ||
    code === 'ENETUNREACH' ||
    code === 'ECONNECTION' ||
    code === 'ECONNRESET' ||
    code === 'ESOCKET'
  ) {
    return {
      categoria: 'rede_porta',
      mensagem: 'Não foi possível manter a conexão de rede com o servidor SMTP na porta informada.',
    };
  }

  return {
    categoria: 'rede_porta',
    mensagem: sanitizarTextoSemSegredos('Falha ao comunicar com o servidor SMTP.', segredos),
  };
}

function criarTransporteDiagnostico(cfg: ParametrosDiagnosticoSmtp, timeoutMs: number) {
  const host = cfg.host.trim();
  const ehTlsImplicito = cfg.tls === 'tls';
  return nodemailer.createTransport({
    host,
    port: cfg.porta,
    secure: ehTlsImplicito,
    requireTLS: !ehTlsImplicito,
    auth: {
      user: cfg.usuario.trim(),
      pass: cfg.senha,
    },
    connectionTimeout: timeoutMs,
    greetingTimeout: timeoutMs,
    socketTimeout: timeoutMs,
    tls: {
      ...(isIP(host) === 0 ? { servername: host } : {}),
      ...(cfg.rejectUnauthorized === false ? { rejectUnauthorized: false } : {}),
    },
  });
}

/**
 * Testa DNS, conexão TCP/porta, TLS/STARTTLS e autenticação SMTP com categorias distintas em pt-BR.
 * Nunca retorna a senha em mensagens ou propriedades.
 */
export async function testarConexaoSmtp(cfg: ParametrosDiagnosticoSmtp): Promise<TestarConexaoSmtpResposta> {
  const inicio = performance.now();
  const erroValidacao = validarParametrosBase(cfg);
  if (erroValidacao) {
    return {
      ok: false,
      categoria: 'validacao',
      mensagem: erroValidacao,
      latencia_ms: latenciaDesde(inicio),
    };
  }

  const host = cfg.host.trim();
  const timeoutMs = cfg.timeoutMs ?? TIMEOUT_PADRAO_MS;

  const dns = await sondarDns(host);
  if (!dns.ok) {
    return {
      ok: false,
      categoria: 'dns',
      mensagem: dns.mensagem,
      latencia_ms: latenciaDesde(inicio),
    };
  }

  const tcp = await sondarTcp(dns.endereco, cfg.porta, timeoutMs);
  if (!tcp.ok) {
    return {
      ok: false,
      categoria: 'rede_porta',
      mensagem: tcp.mensagem,
      latencia_ms: latenciaDesde(inicio),
    };
  }

  const transporte = criarTransporteDiagnostico(cfg, timeoutMs);
  try {
    await transporte.verify();
    return {
      ok: true,
      categoria: 'ok',
      mensagem: 'Conexão, TLS e autenticação SMTP validados com sucesso.',
      latencia_ms: latenciaDesde(inicio),
    };
  } catch (err) {
    const classificado = classificarErroSmtp(err, [cfg.senha], false);
    const categoria: CategoriaTesteConexaoSmtp =
      classificado.categoria === 'remetente_rejeitado' || classificado.categoria === 'destinatario_rejeitado'
        ? 'validacao'
        : classificado.categoria;
    return {
      ok: false,
      categoria,
      mensagem: sanitizarTextoSemSegredos(classificado.mensagem, [cfg.senha]),
      latencia_ms: latenciaDesde(inicio),
    };
  } finally {
    transporte.close();
  }
}

/**
 * Envia um e-mail de teste real usando as configurações SMTP informadas.
 * Diferencia rejeição de remetente, destinatário, autenticação, TLS, DNS e rede/porta.
 * Quando aceito pelo servidor, devolve `aceita_pelo_servidor: true` e a mensagem obrigatória
 * contendo "Mensagem aceita pelo servidor SMTP".
 */
export async function enviarEmailTesteSmtp(
  cfg: ParametrosDiagnosticoSmtp,
  destinatarioBruto: string,
): Promise<EnviarTesteSmtpResposta> {
  const inicio = performance.now();
  const erroValidacao = validarParametrosBase(cfg);
  if (erroValidacao) {
    return {
      ok: false,
      categoria: 'validacao',
      mensagem: erroValidacao,
      aceita_pelo_servidor: false,
      latencia_ms: latenciaDesde(inicio),
    };
  }

  const destinatario = (destinatarioBruto ?? '').trim().toLowerCase();
  if (!destinatario || /[\r\n\0]/.test(destinatario) || !RE_EMAIL_SIMPLES.test(destinatario)) {
    return {
      ok: false,
      categoria: 'validacao',
      mensagem: 'Informe um e-mail destinatário válido para o teste.',
      aceita_pelo_servidor: false,
      latencia_ms: latenciaDesde(inicio),
    };
  }

  const host = cfg.host.trim();
  const timeoutMs = cfg.timeoutMs ?? TIMEOUT_PADRAO_MS;

  const dns = await sondarDns(host);
  if (!dns.ok) {
    return {
      ok: false,
      categoria: 'dns',
      mensagem: dns.mensagem,
      aceita_pelo_servidor: false,
      latencia_ms: latenciaDesde(inicio),
    };
  }

  const tcp = await sondarTcp(dns.endereco, cfg.porta, timeoutMs);
  if (!tcp.ok) {
    return {
      ok: false,
      categoria: 'rede_porta',
      mensagem: tcp.mensagem,
      aceita_pelo_servidor: false,
      latencia_ms: latenciaDesde(inicio),
    };
  }

  const transporte = criarTransporteDiagnostico(cfg, timeoutMs);
  try {
    const info = await transporte.sendMail({
      from: cfg.remetente.trim(),
      to: destinatario,
      subject: 'Teste de configuração SMTP · Macuxi ERP',
      text: [
        'Este é um e-mail de teste enviado pelo painel de configuração SMTP do Macuxi ERP.',
        'Se você recebeu esta mensagem, o envio transacional está operacional.',
      ].join('\n\n'),
    });
    const aceitos = Array.isArray(info.accepted) ? info.accepted : [];
    const rejeitados = Array.isArray(info.rejected) ? info.rejected : [];
    if (aceitos.length === 0 || rejeitados.length > 0) {
      return {
        ok: false,
        categoria: 'destinatario_rejeitado',
        mensagem: 'O servidor SMTP não aceitou o destinatário informado.',
        aceita_pelo_servidor: false,
        latencia_ms: latenciaDesde(inicio),
      };
    }
    return {
      ok: true,
      categoria: 'ok',
      mensagem: MENSAGEM_ENVIO_TESTE_ACEITO_SMTP,
      aceita_pelo_servidor: true,
      latencia_ms: latenciaDesde(inicio),
    };
  } catch (err) {
    const classificado = classificarErroSmtp(err, [cfg.senha], true);
    return {
      ok: false,
      categoria: classificado.categoria,
      mensagem: sanitizarTextoSemSegredos(classificado.mensagem, [cfg.senha]),
      aceita_pelo_servidor: false,
      latencia_ms: latenciaDesde(inicio),
    };
  } finally {
    transporte.close();
  }
}
