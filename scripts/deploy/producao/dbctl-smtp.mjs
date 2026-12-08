/**
 * Cliente SMTP puro (zero dependências npm: `node:dns/promises`, `node:net`, `node:tls`) para o controlador
 * local `macuxi-erp-dbctl` executar diagnósticos de conexão e envio de teste diretamente no host da VM.
 *
 * Categorias idênticas às de `apps/api/src/email/diagnostico-smtp.ts`:
 * - conexão: `ok | dns | rede_porta | tls | autenticacao | validacao`
 * - envio: `ok | dns | rede_porta | tls | autenticacao | remetente_rejeitado | destinatario_rejeitado | validacao`
 * Regra 9: nunca inclui a senha em mensagens, logs ou erros.
 */
import { lookup } from 'node:dns/promises';
import { createConnection, isIP } from 'node:net';
import { checkServerIdentity as tlsCheckServerIdentity, connect as tlsConnect } from 'node:tls';
import { sanitizarSemSegredos } from './dbctl-validar.mjs';

export const MENSAGEM_ACEITA_SERVIDOR_SMTP =
  'Mensagem aceita pelo servidor SMTP. A entrega na caixa de entrada depende do provedor de destino.';

const PADRAO_HOST_SMTP = /^[A-Za-z0-9]([A-Za-z0-9.:-]{0,251}[A-Za-z0-9])?$/;
const RE_EMAIL_SIMPLES = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const TIMEOUT_PADRAO_MS = 10_000;

function semQuebra(v) {
  return typeof v === 'string' && !/[\r\n\0]/.test(v);
}

export function extrairEmailRemetente(remetente) {
  if (!semQuebra(remetente)) return null;
  const limpo = remetente.trim();
  const m = /^[^<>]+<([^<>\s@]+@[^<>\s@]+\.[^<>\s@]+)>$/.exec(limpo);
  if (m?.[1]) return m[1];
  return RE_EMAIL_SIMPLES.test(limpo) ? limpo : null;
}

export function validarConfigSmtp(cfg, { exigirSenha = true } = {}) {
  if (!cfg || typeof cfg !== 'object') return 'Configuração SMTP ausente.';
  const host = typeof cfg.host === 'string' ? cfg.host.trim() : '';
  if (!host || !PADRAO_HOST_SMTP.test(host) || host.includes('..')) return 'Informe um servidor SMTP (host) válido.';
  const porta = Number(cfg.porta);
  if (!Number.isInteger(porta) || porta < 1 || porta > 65_535) return 'Informe uma porta SMTP válida entre 1 e 65535.';
  if (cfg.tls !== 'starttls' && cfg.tls !== 'tls') return 'Informe o modo de segurança TLS (starttls ou tls).';
  if (!semQuebra(cfg.usuario) || !cfg.usuario.trim()) return 'Informe o usuário SMTP.';
  if (exigirSenha && (!semQuebra(cfg.senha) || !cfg.senha)) return 'Informe a senha SMTP.';
  if (!exigirSenha && cfg.senha !== undefined && !semQuebra(cfg.senha)) return 'Senha SMTP inválida.';
  if (!extrairEmailRemetente(cfg.remetente)) return 'Informe um endereço remetente (From) válido.';
  if (cfg.escopo !== undefined && cfg.escopo !== 'produto' && cfg.escopo !== 'ambos') {
    return 'Escopo SMTP inválido (use produto ou ambos).';
  }
  return null;
}

function latenciaDesde(inicio) {
  return Math.max(0, Math.round(performance.now() - inicio));
}

async function resolverHost(host) {
  if (isIP(host) !== 0) return { ok: true, endereco: host };
  try {
    const r = await lookup(host);
    return { ok: true, endereco: r.address };
  } catch (err) {
    const code = err?.code || 'ENOTFOUND';
    return { ok: false, mensagem: `Não foi possível resolver o DNS do servidor SMTP (${code}).` };
  }
}

function criarLeitorSmtp(socket, timeoutMs) {
  let buffer = '';
  let espera = null;
  let erroFatal = null;

  const falhar = (err) => {
    erroFatal = err;
    if (espera) {
      const { reject, timer } = espera;
      espera = null;
      clearTimeout(timer);
      reject(err);
    }
  };

  const tentarEntregar = () => {
    if (!espera) return;
    const linhas = [];
    let pos = 0;
    while (true) {
      const idx = buffer.indexOf('\n', pos);
      if (idx === -1) return;
      const linha = buffer.slice(pos, idx).replace(/\r$/, '');
      pos = idx + 1;
      linhas.push(linha);
      if (/^\d{3}(?:\s|$)/.test(linha)) {
        buffer = buffer.slice(pos);
        const { resolve, timer } = espera;
        espera = null;
        clearTimeout(timer);
        const codigo = Number.parseInt(linha.slice(0, 3), 10);
        resolve({ codigo, texto: linhas.join('\n') });
        return;
      }
    }
  };

  socket.on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    tentarEntregar();
  });
  socket.on('error', falhar);
  socket.on('close', () => falhar(Object.assign(new Error('Conexão SMTP encerrada inesperadamente.'), { code: 'ECONNRESET' })));

  return {
    lerResposta() {
      if (erroFatal) return Promise.reject(erroFatal);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          espera = null;
          reject(Object.assign(new Error('Tempo limite excedido aguardando resposta SMTP.'), { code: 'ETIMEDOUT' }));
        }, timeoutMs);
        espera = { resolve, reject, timer };
        tentarEntregar();
      });
    },
    async comando(linha) {
      if (erroFatal) throw erroFatal;
      socket.write(`${linha}\r\n`);
      return await this.lerResposta();
    },
  };
}

function abrirSocketTcp(host, porta, timeoutMs) {
  return new Promise((resolve, reject) => {
    const sock = createConnection({ host, port: porta });
    const timer = setTimeout(() => {
      sock.destroy();
      reject(Object.assign(new Error('Tempo esgotado ao conectar na porta SMTP.'), { code: 'ETIMEDOUT' }));
    }, timeoutMs);
    sock.once('connect', () => {
      clearTimeout(timer);
      resolve(sock);
    });
    sock.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

function abrirTls(opcoes, timeoutMs) {
  return new Promise((resolve, reject) => {
    const tlsSock = tlsConnect(opcoes);
    const timer = setTimeout(() => {
      tlsSock.destroy();
      reject(Object.assign(new Error('Tempo esgotado na negociação TLS.'), { code: 'ERR_TLS_TIMEOUT' }));
    }, timeoutMs);
    tlsSock.once('secureConnect', () => {
      clearTimeout(timer);
      resolve(tlsSock);
    });
    tlsSock.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

async function executarSessaoSmtp(cfg, { destinatario = null } = {}) {
  const timeoutMs = cfg.timeoutMs ?? TIMEOUT_PADRAO_MS;
  const host = cfg.host.trim();
  const porta = Number(cfg.porta);
  const ehIp = isIP(host) !== 0;
  const servername = ehIp ? undefined : host;
  const rejectUnauthorized = cfg.rejectUnauthorized !== false;
  const opcoesTlsBase = {
    ...(servername ? { servername } : {}),
    rejectUnauthorized,
    ...(ehIp && rejectUnauthorized ? { checkServerIdentity: (_h, cert) => tlsCheckServerIdentity(host, cert) } : {}),
  };

  const dns = await resolverHost(host);
  if (!dns.ok) {
    return { ok: false, categoria: 'dns', mensagem: dns.mensagem };
  }

  let sock;
  try {
    sock = await abrirSocketTcp(dns.endereco, porta, timeoutMs);
  } catch (err) {
    const code = err?.code || '';
    const msg =
      code === 'ECONNREFUSED'
        ? 'Conexão recusada na porta SMTP informada (verifique host e porta).'
        : 'Não foi possível abrir conexão TCP com o servidor SMTP na porta informada.';
    return { ok: false, categoria: 'rede_porta', mensagem: msg };
  }

  try {
    if (cfg.tls === 'tls') {
      try {
        sock = await abrirTls({ socket: sock, ...opcoesTlsBase }, timeoutMs);
      } catch {
        return {
          ok: false,
          categoria: 'tls',
          mensagem: 'Falha na negociação TLS implícita com o servidor SMTP. Verifique o modo TLS e a porta.',
        };
      }
    }

    let leitor = criarLeitorSmtp(sock, timeoutMs);
    const saudacao = await leitor.lerResposta();
    if (saudacao.codigo !== 220) {
      return { ok: false, categoria: 'rede_porta', mensagem: `Servidor SMTP recusou saudação inicial (${saudacao.codigo}).` };
    }

    let ehlo = await leitor.comando('EHLO macuxierp.local');
    if (ehlo.codigo >= 500) {
      ehlo = await leitor.comando('HELO macuxierp.local');
    }
    if (ehlo.codigo >= 400) {
      return { ok: false, categoria: 'rede_porta', mensagem: `Servidor SMTP recusou EHLO (${ehlo.codigo}).` };
    }

    if (cfg.tls === 'starttls') {
      if (!/STARTTLS/i.test(ehlo.texto)) {
        return {
          ok: false,
          categoria: 'tls',
          mensagem: 'O servidor SMTP não anunciou suporte a STARTTLS nesta porta.',
        };
      }
      const st = await leitor.comando('STARTTLS');
      if (st.codigo !== 220) {
        return {
          ok: false,
          categoria: 'tls',
          mensagem: `O servidor SMTP recusou o upgrade STARTTLS (${st.codigo}).`,
        };
      }
      sock.removeAllListeners('data');
      sock.removeAllListeners('error');
      sock.removeAllListeners('close');
      try {
        sock = await abrirTls({ socket: sock, ...opcoesTlsBase }, timeoutMs);
      } catch {
        return {
          ok: false,
          categoria: 'tls',
          mensagem: 'Falha no handshake TLS após STARTTLS. Verifique certificado e modo TLS.',
        };
      }
      leitor = criarLeitorSmtp(sock, timeoutMs);
      ehlo = await leitor.comando('EHLO macuxierp.local');
      if (ehlo.codigo >= 400) {
        return { ok: false, categoria: 'tls', mensagem: `Falha no EHLO pós-STARTTLS (${ehlo.codigo}).` };
      }
    }

    // Autenticação: AUTH PLAIN (fallback para AUTH LOGIN)
    const tokenPlain = Buffer.from(`\0${cfg.usuario.trim()}\0${cfg.senha}`, 'utf8').toString('base64');
    let authRes = await leitor.comando(`AUTH PLAIN ${tokenPlain}`);
    if (authRes.codigo === 504 || authRes.codigo === 502) {
      const r1 = await leitor.comando('AUTH LOGIN');
      if (r1.codigo === 334) {
        const r2 = await leitor.comando(Buffer.from(cfg.usuario.trim(), 'utf8').toString('base64'));
        if (r2.codigo === 334) {
          authRes = await leitor.comando(Buffer.from(cfg.senha, 'utf8').toString('base64'));
        } else {
          authRes = r2;
        }
      } else {
        authRes = r1;
      }
    }
    if (authRes.codigo !== 235) {
      return {
        ok: false,
        categoria: 'autenticacao',
        mensagem: `Falha na autenticação SMTP (${authRes.codigo}): verifique usuário e senha.`,
      };
    }

    if (destinatario) {
      const emailRemetente = extrairEmailRemetente(cfg.remetente);
      const rMail = await leitor.comando(`MAIL FROM:<${emailRemetente}>`);
      if (rMail.codigo >= 400) {
        return {
          ok: false,
          categoria: 'remetente_rejeitado',
          mensagem: `O servidor SMTP rejeitou o endereço remetente informado (${rMail.codigo}).`,
        };
      }
      const rRcpt = await leitor.comando(`RCPT TO:<${destinatario}>`);
      if (rRcpt.codigo >= 400) {
        return {
          ok: false,
          categoria: 'destinatario_rejeitado',
          mensagem: `O servidor SMTP rejeitou o endereço destinatário informado (${rRcpt.codigo}).`,
        };
      }
      const rData = await leitor.comando('DATA');
      if (rData.codigo !== 354) {
        return {
          ok: false,
          categoria: 'remetente_rejeitado',
          mensagem: `O servidor SMTP recusou o início da mensagem (${rData.codigo}).`,
        };
      }
      const dataUtc = new Date().toUTCString();
      const corpo = [
        `From: ${cfg.remetente.trim()}`,
        `To: ${destinatario}`,
        'Subject: Teste de configuracao SMTP - Macuxi ERP',
        `Date: ${dataUtc}`,
        'Content-Type: text/plain; charset=utf-8',
        '',
        'Este e um e-mail de teste enviado pelo painel SMTP do Macuxi ERP.',
        '.',
      ].join('\r\n');
      const rFim = await leitor.comando(corpo);
      if (rFim.codigo < 200 || rFim.codigo >= 300) {
        return {
          ok: false,
          categoria: 'remetente_rejeitado',
          mensagem: `O servidor SMTP recusou o envio da mensagem (${rFim.codigo}).`,
        };
      }
    }

    try {
      await leitor.comando('QUIT');
    } catch {
      // ignora erro no QUIT após sucesso
    }
    return { ok: true, categoria: 'ok' };
  } catch (err) {
    const code = String(err?.code || '').toUpperCase();
    if (code.startsWith('ERR_TLS') || code.startsWith('ERR_SSL') || /tls|ssl|cert/i.test(String(err?.message || ''))) {
      return {
        ok: false,
        categoria: 'tls',
        mensagem: 'Falha na negociação TLS/STARTTLS com o servidor SMTP.',
      };
    }
    return {
      ok: false,
      categoria: 'rede_porta',
      mensagem: sanitizarSemSegredos('Falha de rede durante a comunicação com o servidor SMTP.', [cfg.senha]),
    };
  } finally {
    if (sock && !sock.destroyed) sock.destroy();
  }
}

export async function testarConexaoSmtpHost(cfg) {
  const inicio = performance.now();
  const erroVal = validarConfigSmtp(cfg, { exigirSenha: true });
  if (erroVal) {
    return { ok: false, categoria: 'validacao', mensagem: erroVal, latencia_ms: latenciaDesde(inicio) };
  }
  const r = await executarSessaoSmtp(cfg);
  if (r.ok) {
    return {
      ok: true,
      categoria: 'ok',
      mensagem: 'Conexão, TLS e autenticação SMTP validados com sucesso.',
      latencia_ms: latenciaDesde(inicio),
    };
  }
  return {
    ok: false,
    categoria: r.categoria,
    mensagem: sanitizarSemSegredos(r.mensagem, [cfg.senha]),
    latencia_ms: latenciaDesde(inicio),
  };
}

export async function enviarEmailTesteSmtpHost(cfg, destinatarioBruto) {
  const inicio = performance.now();
  const erroVal = validarConfigSmtp(cfg, { exigirSenha: true });
  if (erroVal) {
    return {
      ok: false,
      categoria: 'validacao',
      mensagem: erroVal,
      aceita_pelo_servidor: false,
      latencia_ms: latenciaDesde(inicio),
    };
  }
  const destinatario = typeof destinatarioBruto === 'string' ? destinatarioBruto.trim().toLowerCase() : '';
  if (!semQuebra(destinatario) || !RE_EMAIL_SIMPLES.test(destinatario)) {
    return {
      ok: false,
      categoria: 'validacao',
      mensagem: 'Informe um e-mail destinatário válido para o teste.',
      aceita_pelo_servidor: false,
      latencia_ms: latenciaDesde(inicio),
    };
  }
  const r = await executarSessaoSmtp(cfg, { destinatario });
  if (r.ok) {
    return {
      ok: true,
      categoria: 'ok',
      mensagem: MENSAGEM_ACEITA_SERVIDOR_SMTP,
      aceita_pelo_servidor: true,
      latencia_ms: latenciaDesde(inicio),
    };
  }
  return {
    ok: false,
    categoria: r.categoria,
    mensagem: sanitizarSemSegredos(r.mensagem, [cfg.senha]),
    aceita_pelo_servidor: false,
    latencia_ms: latenciaDesde(inicio),
  };
}
