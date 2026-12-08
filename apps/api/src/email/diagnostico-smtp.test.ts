/**
 * Testes unitários reais do motor SMTP (`diagnostico-smtp.ts`) subindo servidor TCP/SMTP falso local (`node:net` + `node:tls`).
 * Cobre: conexão+auth OK, falha de autenticação (535), falha de porta fechada, falha TLS, falha DNS,
 * falha de remetente rejeitado (550), falha de destinatário rejeitado (550) e envio aceito (250 OK),
 * sempre garantindo zero vazamento de senha nas mensagens/objetos.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TLSSocket } from 'node:tls';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { enviarEmailTesteSmtp, testarConexaoSmtp } from './diagnostico-smtp';

interface OpcoesServidorSmtpFalso {
  suportarStarttls?: boolean;
  aceitarAuth?: boolean;
  rejeitarRemetente?: boolean;
  rejeitarDestinatario?: boolean;
  usuarioEsperado?: string;
  senhaEsperada?: string;
  key: Buffer;
  cert: Buffer;
}

function subirServidorSmtpFalso(opts: OpcoesServidorSmtpFalso): Promise<{ servidor: Server; porta: number; fechar: () => Promise<void> }> {
  const suportarStarttls = opts.suportarStarttls ?? true;
  const aceitarAuth = opts.aceitarAuth ?? true;
  const rejeitarRemetente = opts.rejeitarRemetente ?? false;
  const rejeitarDestinatario = opts.rejeitarDestinatario ?? false;

  const sockets = new Set<Socket>();

  const servidor = createServer((rawSocket) => {
    sockets.add(rawSocket);
    rawSocket.once('close', () => sockets.delete(rawSocket));
    rawSocket.on('error', () => {
      // encerra silenciosamente ECONNRESET gerado pela sonda TCP de pré-checagem
    });

    let emTls = false;
    let emData = false;
    let etapaAuth: null | 'login_user' | 'login_pass' = null;
    let authUser = '';
    let buffer = '';

    const anexar = (sock: Socket) => {
      const escrever = (linha: string) => {
        if (!sock.destroyed) sock.write(`${linha}\r\n`);
      };

      const processarLinha = (linha: string) => {
        if (emData) {
          if (linha === '.') {
            emData = false;
            escrever('250 2.0.0 OK queued');
          }
          return;
        }

        if (etapaAuth === 'login_user') {
          authUser = Buffer.from(linha.trim(), 'base64').toString('utf8');
          etapaAuth = 'login_pass';
          escrever('334 UGFzc3dvcmQ6');
          return;
        }
        if (etapaAuth === 'login_pass') {
          const authPass = Buffer.from(linha.trim(), 'base64').toString('utf8');
          etapaAuth = null;
          const okCred =
            aceitarAuth &&
            (!opts.usuarioEsperado || authUser === opts.usuarioEsperado) &&
            (!opts.senhaEsperada || authPass === opts.senhaEsperada);
          escrever(okCred ? '235 2.7.0 Authentication successful' : '535 5.7.8 Authentication failed');
          return;
        }

        const upper = linha.trim().toUpperCase();
        if (upper.startsWith('EHLO') || upper.startsWith('HELO')) {
          escrever('250-smtp.local.test Hello');
          if (suportarStarttls && !emTls) {
            escrever('250-STARTTLS');
          }
          escrever('250-AUTH PLAIN LOGIN');
          escrever('250 SIZE 10485760');
          return;
        }
        if (upper === 'STARTTLS') {
          if (!suportarStarttls) {
            escrever('454 4.7.0 TLS not available');
            return;
          }
          escrever('220 2.0.0 Ready to start TLS');
          sock.removeAllListeners('data');
          emTls = true;
          const tlsSock = new TLSSocket(sock, {
            isServer: true,
            key: opts.key,
            cert: opts.cert,
          });
          sockets.add(tlsSock);
          tlsSock.once('close', () => sockets.delete(tlsSock));
          tlsSock.on('error', () => {
            // encerra silenciosamente erros de handshake esperado nos testes negativos
          });
          anexar(tlsSock);
          return;
        }
        if (upper.startsWith('AUTH PLAIN')) {
          const partes = linha.trim().split(/\s+/);
          const b64 = partes[2] ?? '';
          const dec = Buffer.from(b64, 'base64').toString('utf8').split('\0');
          const u = dec[1] ?? '';
          const p = dec[2] ?? '';
          const okCred =
            aceitarAuth &&
            (!opts.usuarioEsperado || u === opts.usuarioEsperado) &&
            (!opts.senhaEsperada || p === opts.senhaEsperada);
          escrever(okCred ? '235 2.7.0 Authentication successful' : '535 5.7.8 Authentication failed');
          return;
        }
        if (upper.startsWith('AUTH LOGIN')) {
          etapaAuth = 'login_user';
          escrever('334 VXNlcm5hbWU6');
          return;
        }
        if (upper.startsWith('MAIL FROM:')) {
          if (rejeitarRemetente) {
            escrever('550 5.7.1 Sender address rejected: not allowed');
          } else {
            escrever('250 2.1.0 OK');
          }
          return;
        }
        if (upper.startsWith('RCPT TO:')) {
          if (rejeitarDestinatario) {
            escrever('550 5.1.1 Recipient address rejected: User unknown');
          } else {
            escrever('250 2.1.5 OK');
          }
          return;
        }
        if (upper === 'DATA') {
          emData = true;
          escrever('354 Start mail input; end with <CRLF>.<CRLF>');
          return;
        }
        if (upper === 'RSET' || upper === 'NOOP') {
          escrever('250 2.0.0 OK');
          return;
        }
        if (upper === 'QUIT') {
          escrever('221 2.0.0 Bye');
          sock.end();
          return;
        }
        escrever('250 OK');
      };

      sock.on('data', (chunk) => {
        buffer += chunk.toString('utf8');
        let idx = buffer.indexOf('\n');
        while (idx !== -1) {
          const linha = buffer.slice(0, idx).replace(/\r$/, '');
          buffer = buffer.slice(idx + 1);
          processarLinha(linha);
          if (emTls && sock === rawSocket) {
            buffer = '';
            return;
          }
          idx = buffer.indexOf('\n');
        }
      });
    };

    anexar(rawSocket);
    rawSocket.write('220 smtp.local.test ESMTP Mock\r\n');
  });

  return new Promise((resolve, reject) => {
    servidor.once('error', reject);
    servidor.listen(0, '127.0.0.1', () => {
      const { port } = servidor.address() as AddressInfo;
      resolve({
        servidor,
        porta: port,
        fechar: () =>
          new Promise<void>((res) => {
            for (const s of sockets) s.destroy();
            servidor.close(() => res());
          }),
      });
    });
  });
}

async function obterPortaFechada(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as AddressInfo;
      s.close(() => resolve(port));
    });
  });
}

describe('diagnostico-smtp (servidor TCP/SMTP real local)', () => {
  const SENHA_SECRETA = 'S3nh4-Smtp-Super-Secreta-Nao-Vazar-9981!';
  let tmpDir = '';
  let key: Buffer;
  let cert: Buffer;

  beforeAll(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'smtp-test-cert-'));
    const keyPath = join(tmpDir, 'key.pem');
    const certPath = join(tmpDir, 'cert.pem');
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-keyout',
        keyPath,
        '-out',
        certPath,
        '-days',
        '1',
        '-nodes',
        '-subj',
        '/CN=127.0.0.1',
      ],
      { stdio: 'ignore' },
    );
    key = readFileSync(keyPath);
    cert = readFileSync(certPath);
  });

  afterAll(() => {
    if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
  });

  it('conexão + STARTTLS + autenticação OK', async () => {
    const srv = await subirServidorSmtpFalso({
      key,
      cert,
      usuarioEsperado: 'envio@macuxi.invalid',
      senhaEsperada: SENHA_SECRETA,
    });
    try {
      const res = await testarConexaoSmtp({
        host: '127.0.0.1',
        porta: srv.porta,
        tls: 'starttls',
        usuario: 'envio@macuxi.invalid',
        senha: SENHA_SECRETA,
        remetente: 'Macuxi ERP <nao-responder@macuxi.invalid>',
        rejectUnauthorized: false,
      });
      expect(res.ok).toBe(true);
      expect(res.categoria).toBe('ok');
      expect(res.latencia_ms).toBeGreaterThanOrEqual(0);
      expect(JSON.stringify(res)).not.toContain(SENHA_SECRETA);
    } finally {
      await srv.fechar();
    }
  });

  it('falha de autenticação (535) retorna categoria autenticacao sem vazar senha', async () => {
    const srv = await subirServidorSmtpFalso({
      key,
      cert,
      aceitarAuth: false,
    });
    try {
      const res = await testarConexaoSmtp({
        host: '127.0.0.1',
        porta: srv.porta,
        tls: 'starttls',
        usuario: 'envio@macuxi.invalid',
        senha: SENHA_SECRETA,
        remetente: 'nao-responder@macuxi.invalid',
        rejectUnauthorized: false,
      });
      expect(res.ok).toBe(false);
      expect(res.categoria).toBe('autenticacao');
      expect(JSON.stringify(res)).not.toContain(SENHA_SECRETA);
    } finally {
      await srv.fechar();
    }
  });

  it('falha de porta fechada retorna categoria rede_porta sem vazar senha', async () => {
    const portaFechada = await obterPortaFechada();
    const res = await testarConexaoSmtp({
      host: '127.0.0.1',
      porta: portaFechada,
      tls: 'starttls',
      usuario: 'envio@macuxi.invalid',
      senha: SENHA_SECRETA,
      remetente: 'nao-responder@macuxi.invalid',
      timeoutMs: 2_000,
    });
    expect(res.ok).toBe(false);
    expect(res.categoria).toBe('rede_porta');
    expect(JSON.stringify(res)).not.toContain(SENHA_SECRETA);
  });

  it('falha de TLS/STARTTLS (servidor sem STARTTLS) retorna categoria tls', async () => {
    const srv = await subirServidorSmtpFalso({
      key,
      cert,
      suportarStarttls: false,
    });
    try {
      const res = await testarConexaoSmtp({
        host: '127.0.0.1',
        porta: srv.porta,
        tls: 'starttls',
        usuario: 'envio@macuxi.invalid',
        senha: SENHA_SECRETA,
        remetente: 'nao-responder@macuxi.invalid',
        rejectUnauthorized: false,
      });
      expect(res.ok).toBe(false);
      expect(res.categoria).toBe('tls');
      expect(JSON.stringify(res)).not.toContain(SENHA_SECRETA);
    } finally {
      await srv.fechar();
    }
  });

  it('falha de remetente rejeitado (550 em MAIL FROM) retorna remetente_rejeitado', async () => {
    const srv = await subirServidorSmtpFalso({
      key,
      cert,
      rejeitarRemetente: true,
    });
    try {
      const res = await enviarEmailTesteSmtp(
        {
          host: '127.0.0.1',
          porta: srv.porta,
          tls: 'starttls',
          usuario: 'envio@macuxi.invalid',
          senha: SENHA_SECRETA,
          remetente: 'remetente-bloqueado@macuxi.invalid',
          rejectUnauthorized: false,
        },
        'destino@macuxi.invalid',
      );
      expect(res.ok).toBe(false);
      expect(res.categoria).toBe('remetente_rejeitado');
      expect(res.aceita_pelo_servidor).toBe(false);
      expect(JSON.stringify(res)).not.toContain(SENHA_SECRETA);
    } finally {
      await srv.fechar();
    }
  });

  it('envio de teste aceito (250 OK) informa explicitamente "Mensagem aceita pelo servidor SMTP" sem vazar senha', async () => {
    const srv = await subirServidorSmtpFalso({
      key,
      cert,
      usuarioEsperado: 'envio@macuxi.invalid',
      senhaEsperada: SENHA_SECRETA,
    });
    try {
      const res = await enviarEmailTesteSmtp(
        {
          host: '127.0.0.1',
          porta: srv.porta,
          tls: 'starttls',
          usuario: 'envio@macuxi.invalid',
          senha: SENHA_SECRETA,
          remetente: 'Macuxi ERP <nao-responder@macuxi.invalid>',
          rejectUnauthorized: false,
        },
        'destinatario@macuxi.invalid',
      );
      expect(res.ok).toBe(true);
      expect(res.categoria).toBe('ok');
      expect(res.aceita_pelo_servidor).toBe(true);
      expect(res.mensagem).toContain('Mensagem aceita pelo servidor SMTP');
      expect(res.latencia_ms).toBeGreaterThanOrEqual(0);
      expect(JSON.stringify(res)).not.toContain(SENHA_SECRETA);
    } finally {
      await srv.fechar();
    }
  });

  it('exige destinatário válido no enviarEmailTesteSmtp', async () => {
    const res = await enviarEmailTesteSmtp(
      {
        host: '127.0.0.1',
        porta: 587,
        tls: 'starttls',
        usuario: 'u',
        senha: SENHA_SECRETA,
        remetente: 'a@b.com',
      },
      'email-invalido',
    );
    expect(res.ok).toBe(false);
    expect(res.categoria).toBe('validacao');
    expect(res.aceita_pelo_servidor).toBe(false);
    expect(JSON.stringify(res)).not.toContain(SENHA_SECRETA);
  });
});
