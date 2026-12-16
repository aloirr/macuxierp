/**
 * Servidor HTTP isolado do Macuxi Mail (`https://mail.macuxifdv.com.br`, porta interna 8200 — ADR 0029).
 * - Autenticação própria de funcionário (`@macuxifdv.com.br`, Argon2id, troca obrigatória no 1º acesso, 2FA TOTP
 *   opcional, cookie `mx_mail` HttpOnly/SameSite=Lax/Secure) — NUNCA dá acesso a `/plataforma` ou ao BKO do ERP.
 * - API do webmail (`/api/mail/*`) rodando sob `banco.comConta(contaId)` com PostgreSQL RLS (`app.mail_conta_id`).
 * - Webhook inbound e entregas (`/webhook/resend`) com verificação criptográfica Svix obrigatória antes de tocar no banco.
 * - Frontend PWA leve servido de `publicDir` com CSP estrita (`script-src 'self'; object-src 'none'; frame-ancestors 'none'`).
 */
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { createHmac, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import {
  AAD_MAIL_RESEND,
  AtualizarThreadEntrada,
  cifrarCampo,
  codificarBase32,
  conferirCodigoTotp,
  ConsultarEsqueciMailEntrada,
  type ConsultarEsqueciResposta,
  COOKIE_MAIL,
  decifrarCampo,
  derivarSubchave,
  DOMINIO_MAIL_PADRAO,
  emailSenhaTemporariaMail,
  EnviarEmailEntrada,
  FINALIDADE_MAIL_CONTA_TOTP,
  FINALIDADE_MAIL_RESEND_API_KEY,
  FINALIDADE_MAIL_RESEND_WEBHOOK,
  gerarSenhaTemporaria,
  gerarUriOtpAuth,
  LIMITES_ESQUECI_SENHA,
  LoginWebmailEntrada,
  mascararEmailRecuperacao,
  MENSAGEM_ESQUECI_NEUTRA,
  normalizarDataNascimento,
  PADRAO_UUID,
  PastaMail,
  PedirSenhaTemporariaMailEntrada,
  SalvarRascunhoEntrada,
  SegundoFatorWebmailEntrada,
  SENHA_INICIAL_CONTA_MAIL,
  TAMANHO_MAXIMO_ANEXO_MAIL,
  textoMuitasTentativas,
  TrocarSenhaWebmailEntrada,
  VALIDADE_SENHA_TEMPORARIA_HORAS,
} from '@macuxierp/platform-sdk';
import { cabecalhoContentDisposition, validarAnexoMail, validarTetoTotalAnexos } from './anexos';
import type { BancoMail, TxMail } from './banco';
import { HEARTBEAT_SSE_MS_PADRAO, HubEventosMail } from './eventos-realtime';
import { criarMotorResend, type MotorResend } from './resend';
import { criarArmazenamentoMemoria, gerarChaveS3Anexo, type ArmazenamentoAnexos } from './s3';
import { extrairImagensInlineParaCid, sanitizarHtmlEmail, textoParaHtmlSeguro } from './sanitizar-html';
import { conferirSenhaMail, gerarHashSenhaMail, hashTokenSessaoMail } from './senha';
import { verificarAssinaturaSvix } from './svix';

const DURACAO_SESSAO_MS = 12 * 60 * 60 * 1000;
const LIMITE_ASSINATURA_TEXTO = 4_000;
const LIMITE_ASSINATURA_HTML = 500_000;

const AtualizarAssinaturaWebmailEntrada = z.object({
  assinatura_texto: z
    .string()
    .max(LIMITE_ASSINATURA_TEXTO, 'O texto da assinatura ultrapassa o limite de 4.000 caracteres.')
    .nullable()
    .optional(),
  assinatura_html: z
    .string()
    .max(LIMITE_ASSINATURA_HTML, 'O conteúdo da assinatura ultrapassa o limite permitido.')
    .nullable()
    .optional(),
});

const hmacSha1 = (chave: Uint8Array, dado: Uint8Array): Uint8Array => createHmac('sha1', chave).update(dado).digest();

const ARQUIVOS_ESTATICOS: Readonly<Record<string, { caminho: string; mime: string }>> = {
  '/': { caminho: 'index.html', mime: 'text/html; charset=utf-8' },
  '/index.html': { caminho: 'index.html', mime: 'text/html; charset=utf-8' },
  '/app.css': { caminho: 'app.css', mime: 'text/css; charset=utf-8' },
  '/app.js': { caminho: 'app.js', mime: 'application/javascript; charset=utf-8' },
  '/manifest.webmanifest': { caminho: 'manifest.webmanifest', mime: 'application/manifest+json; charset=utf-8' },
  '/sw.js': { caminho: 'sw.js', mime: 'application/javascript; charset=utf-8' },
  '/icon.svg': { caminho: 'icon.svg', mime: 'image/svg+xml' },
};

export interface DependenciasServidorMail {
  banco: BancoMail;
  chaveMail: Buffer | null;
  resend?: MotorResend;
  armazenamento?: ArmazenamentoAnexos;
  hubEventos?: HubEventosMail;
  heartbeatSseMs?: number;
  cookieSeguro?: boolean;
  versao?: string;
  publicDir?: string;
  agora?: () => Date;
  logger?: boolean;
}

interface SessaoAtivaMail {
  sessao_id: string;
  conta_id: string;
  nome: string;
  email: string;
  deve_trocar_senha: boolean;
  totp_ativo: boolean;
  totp_pendente: boolean;
  segundo_fator_pendente: boolean;
  expira_em: string;
}

interface ConfigMotorMail {
  dominio: string;
  api_key_cifrada: Buffer | null;
  webhook_secret_cifrado: Buffer | null;
  assinatura_padrao_texto: string;
  assinatura_padrao_html: string;
}

function extrairEmailRemetente(bruto: string): { nome: string; email: string } {
  const m = /^(?:"?([^"<]+)"?\s*)?<([^>\s]+@[^>\s]+)>$/.exec(bruto.trim());
  if (m) {
    return { nome: (m[1] ?? '').trim(), email: (m[2] ?? '').trim().toLowerCase() };
  }
  const limpo = bruto.trim().toLowerCase();
  return { nome: '', email: limpo };
}

function parseEnderecosJson(lista: string[]): Array<{ nome: string; email: string }> {
  return lista.map(extrairEmailRemetente).filter((x) => x.email.includes('@'));
}

function normalizarAssunto(assunto: string): string {
  return assunto.replace(/^\s*((re|fwd|enc|res)\s*:\s*)+/i, '').trim().toLowerCase();
}

function trechoDoTexto(texto: string): string {
  return texto.replace(/\s+/g, ' ').trim().slice(0, 220);
}

function anexoUploadTemporarioId(req: FastifyRequest): string | null {
  const id = (req.params as { id?: string } | undefined)?.id;
  return typeof id === 'string' && PADRAO_UUID.test(id) ? id : null;
}

export function criarServidorMail(deps: DependenciasServidorMail): FastifyInstance {
  const app = Fastify({ logger: deps.logger ?? false, bodyLimit: 30 * 1024 * 1024 });
  const resend = deps.resend ?? criarMotorResend();
  const armazenamento = deps.armazenamento ?? criarArmazenamentoMemoria();
  const hubEventos = deps.hubEventos ?? new HubEventosMail();
  const heartbeatSseMs = Math.max(100, deps.heartbeatSseMs ?? HEARTBEAT_SSE_MS_PADRAO);
  const cookieSeguro = deps.cookieSeguro ?? true;
  const versao = deps.versao ?? 'dev';
  const agoraFn = deps.agora ?? (() => new Date());
  const publicDir =
    deps.publicDir ??
    join(dirname(fileURLToPath(import.meta.url)), '..', 'public');

  app.addHook('onClose', async () => {
    hubEventos.fecharTodos();
  });

  // Anexos enviados antes do disparo do e-mail (escopados por conta_id em memória, expiram ou vinculam no envio)
  const anexosPendentes = new Map<
    string,
    { contaId: string; nomeArquivo: string; mimeType: string; tamanhoBytes: number; chaveS3: string; sha256: string }
  >();

  // Rate limit anti-spam em memória por IP para "Esqueci minha senha" (20 pedidos / 15 min, zero limite por conta — RN-CORE-13)
  const tentativasEsqueciPorIp = new Map<string, number[]>();
  // Rastreia sessões abertas via senha temporária para informar motivo_troca = 'temporaria' no /eu
  const motivoTrocaSessao = new Map<string, 'temporaria' | 'provisoria'>();

  function ipDaRequisicao(req: FastifyRequest): string {
    const xff = req.headers['x-forwarded-for'];
    if (typeof xff === 'string' && xff.trim()) {
      const primeiro = xff.split(',')[0]?.trim();
      if (primeiro) return primeiro;
    }
    return req.ip || 'desconhecido';
  }

  function checarLimiteEsqueciPorIp(ip: string, agoraMs: number): number | null {
    const janelaMs = LIMITES_ESQUECI_SENHA.por_ip.janela_s * 1000;
    const corte = agoraMs - janelaMs;
    const lista = (tentativasEsqueciPorIp.get(ip) ?? []).filter((t) => t > corte);
    if (lista.length >= LIMITES_ESQUECI_SENHA.por_ip.maximo) {
      tentativasEsqueciPorIp.set(ip, lista);
      return Math.max(1, Math.ceil((lista[0]! + janelaMs - agoraMs) / 1000));
    }
    lista.push(agoraMs);
    tentativasEsqueciPorIp.set(ip, lista);
    return null;
  }

  app.register(cookie);
  app.register(multipart, { limits: { fileSize: TAMANHO_MAXIMO_ANEXO_MAIL + 1024, files: 1 } });

  // Preserva rawBody para a rota `/webhook/resend` (verificação criptográfica Svix)
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (req, body, done) => {
    const buf = Buffer.isBuffer(body) ? body : Buffer.from(body);
    (req as FastifyRequest & { rawBody?: Buffer }).rawBody = buf;
    if (buf.length === 0) {
      done(null, {});
      return;
    }
    try {
      done(null, JSON.parse(buf.toString('utf8')));
    } catch (erro) {
      done(erro as Error, undefined);
    }
  });

  // Cabeçalhos de segurança (CSP estrita + nosniff + frame-ancestors none) e no-store obrigatório em `/api/mail/*`
  app.addHook('onSend', async (req, reply, payload) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'no-referrer');
    reply.header('x-frame-options', 'DENY');
    reply.header(
      'content-security-policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; object-src 'none'; frame-ancestors 'none'; base-uri 'self'",
    );
    if (req.url.startsWith('/api/mail/') && !reply.getHeader('cache-control')) {
      reply.header('cache-control', 'no-store');
    }
    return payload;
  });

  async function lerSessao(req: FastifyRequest): Promise<SessaoAtivaMail | null> {
    const token = req.cookies[COOKIE_MAIL];
    if (!token || token.length < 32) return null;
    const hash = hashTokenSessaoMail(token);
    const linhas = await deps.banco.semConta((tx) =>
      tx.consultar<SessaoAtivaMail>('SELECT * FROM mail.sessao_por_token($1)', [hash]),
    );
    return linhas[0] ?? null;
  }

  async function exigirSessaoCompleta(req: FastifyRequest, reply: FastifyReply): Promise<SessaoAtivaMail | null> {
    const s = await lerSessao(req);
    if (!s) {
      reply.status(401).send({ codigo: 'NAO_AUTENTICADO', mensagem: 'Faça login no Macuxi Mail.' });
      return null;
    }
    if (s.deve_trocar_senha) {
      reply.status(403).send({
        codigo: 'TROCA_SENHA_OBRIGATORIA',
        mensagem: 'Troque sua senha para continuar.',
      });
      return null;
    }
    if (s.segundo_fator_pendente) {
      reply.status(403).send({ codigo: 'SEGUNDO_FATOR_PENDENTE', mensagem: 'Informe o código 2FA para continuar.' });
      return null;
    }
    return s;
  }

  async function lerConfigMotor(tx: TxMail): Promise<ConfigMotorMail | null> {
    const linhas = await tx.consultar<ConfigMotorMail>('SELECT * FROM mail.ler_config_ativa_motor()');
    return linhas[0] ?? null;
  }

  function decifrarSegredo(cifrado: Buffer, finalidade: typeof FINALIDADE_MAIL_RESEND_API_KEY | typeof FINALIDADE_MAIL_RESEND_WEBHOOK): string {
    if (!deps.chaveMail) throw new Error('MACUXIERP_CHAVE_MAIL ausente no serviço mail');
    const sub = derivarSubchave(deps.chaveMail, finalidade);
    return decifrarCampo({ chave: sub, tenantId: AAD_MAIL_RESEND, cifrado }).toString('utf8');
  }

  app.setErrorHandler((err, _req, reply) => {
    const statusBruto = (err as { statusCode?: unknown }).statusCode;
    const statusCode =
      typeof statusBruto === 'number' && statusBruto >= 400 && statusBruto < 600 ? statusBruto : 500;
    if (statusCode < 500) {
      const codigoBruto = (err as { code?: unknown }).code;
      const codigo = typeof codigoBruto === 'string' ? codigoBruto : 'REQUISICAO_INVALIDA';
      const mensagem = err instanceof Error && err.message ? err.message : 'Requisição inválida.';
      return reply.status(statusCode).send({ codigo, mensagem });
    }
    return reply.status(500).send({
      codigo: 'SERVICO_INDISPONIVEL',
      mensagem: 'Serviço temporariamente indisponível. Tente novamente em instantes.',
    });
  });

  // -------------------------------------------------------------------------------------------------------------
  // Healthcheck
  // -------------------------------------------------------------------------------------------------------------
  app.get('/saude', async (_req, reply) => {
    try {
      await deps.banco.semConta((tx) => tx.consultar('SELECT 1 AS ok'));
      return reply.status(200).send({
        ok: true,
        banco: 'ok',
        servico: 'macuxierp-mail',
        versao,
        agora: agoraFn().toISOString(),
      });
    } catch {
      return reply.status(503).send({
        ok: false,
        banco: 'indisponivel',
        servico: 'macuxierp-mail',
        versao,
        agora: agoraFn().toISOString(),
      });
    }
  });

  // -------------------------------------------------------------------------------------------------------------
  // Autenticação isolada de funcionário (`/api/mail/auth/*`)
  // -------------------------------------------------------------------------------------------------------------
  app.get('/api/mail/auth/esqueci/situacao', async (_req, reply) => {
    const cfg = await deps.banco.semConta((tx) => lerConfigMotor(tx)).catch(() => null);
    return reply.header('cache-control', 'no-store').send({
      esqueci_disponivel: Boolean(deps.chaveMail && cfg?.api_key_cifrada),
    });
  });

  app.post('/api/mail/auth/esqueci/consultar', async (req, reply) => {
    const agora = agoraFn();
    const retryAfterS = checarLimiteEsqueciPorIp(ipDaRequisicao(req), agora.getTime());
    if (retryAfterS !== null) {
      return reply
        .status(429)
        .header('retry-after', String(retryAfterS))
        .header('cache-control', 'no-store')
        .send({
          codigo: 'MUITAS_TENTATIVAS',
          mensagem: textoMuitasTentativas(retryAfterS),
          detalhes: { retry_after_s: retryAfterS },
        });
    }

    const parsed = ConsultarEsqueciMailEntrada.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({ codigo: 'VALIDACAO', mensagem: 'Informe um e-mail válido.' });
    }

    const consulta = await deps.banco
      .semConta(async (tx) => {
        const [r] = await tx.consultar<{
          conta_id: string | null;
          encontrada: boolean;
          ativa: boolean;
          tem_email_recuperacao: boolean;
          email_recuperacao: string | null;
          possui_data_nascimento: boolean;
          bloqueada_ate: string | null;
        }>('SELECT * FROM mail.consultar_recuperacao($1)', [parsed.data.email]);
        return r ?? null;
      })
      .catch(() => null);

    if (!consulta || !consulta.encontrada || !consulta.ativa) {
      return reply.header('cache-control', 'no-store').send({
        modo: 'confirmar_email',
        email_mascarado: null,
        possui_data_nascimento: false,
      } satisfies ConsultarEsqueciResposta);
    }

    if (consulta.tem_email_recuperacao && consulta.email_recuperacao) {
      return reply.header('cache-control', 'no-store').send({
        modo: 'confirmar_email',
        email_mascarado: mascararEmailRecuperacao(consulta.email_recuperacao),
        possui_data_nascimento: Boolean(consulta.possui_data_nascimento),
      } satisfies ConsultarEsqueciResposta);
    }

    return reply.header('cache-control', 'no-store').send({
      modo: 'cadastrar_recuperacao',
      email_mascarado: null,
      possui_data_nascimento: Boolean(consulta.possui_data_nascimento),
    } satisfies ConsultarEsqueciResposta);
  });

  app.post('/api/mail/auth/esqueci', async (req, reply) => {
    const agora = agoraFn();
    const retryAfterS = checarLimiteEsqueciPorIp(ipDaRequisicao(req), agora.getTime());
    if (retryAfterS !== null) {
      return reply
        .status(429)
        .header('retry-after', String(retryAfterS))
        .header('cache-control', 'no-store')
        .send({
          codigo: 'MUITAS_TENTATIVAS',
          mensagem: textoMuitasTentativas(retryAfterS),
          detalhes: { retry_after_s: retryAfterS },
        });
    }

    const parsed = PedirSenhaTemporariaMailEntrada.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({ codigo: 'VALIDACAO', mensagem: 'Informe um e-mail válido.' });
    }

    const { email, email_recuperacao, data_nascimento } = parsed.data;
    if (data_nascimento !== undefined && email_recuperacao === undefined) {
      return reply.status(400).send({
        codigo: 'VALIDACAO',
        mensagem: 'Informe o e-mail de recuperação.',
      });
    }

    if (deps.chaveMail) {
      const senhaTemp = gerarSenhaTemporaria((limite) => randomInt(0, limite));
      const hashTemp = await gerarHashSenhaMail(senhaTemp);
      const expiraEm = new Date(agora.getTime() + VALIDADE_SENHA_TEMPORARIA_HORAS * 3_600_000);

      if (email_recuperacao !== undefined) {
        const dnIso = normalizarDataNascimento(data_nascimento, agora);
        if (data_nascimento !== undefined && !dnIso) {
          return reply.status(400).send({
            codigo: 'VALIDACAO',
            mensagem: 'Informe a data de nascimento no formato DD/MM/AAAA.',
          });
        }
        const resVal = await deps.banco.semConta(async (tx) => {
          const [r] = await tx.consultar<{
            status: string;
            conta_id: string | null;
            email: string | null;
            email_destino: string | null;
            bloqueada_ate: string | null;
          }>('SELECT * FROM mail.validar_e_gravar_senha_temporaria($1, $2, $3::date, $4, $5::timestamptz)', [
            email,
            email_recuperacao,
            dnIso,
            hashTemp,
            expiraEm.toISOString(),
          ]);
          if (!r || r.status !== 'ok' || !r.email_destino || !r.email) {
            return { resultado: r ?? null, cfg: null };
          }
          const cfg = await lerConfigMotor(tx);
          return { resultado: r, cfg };
        });

        const st = resVal.resultado?.status ?? 'nao_encontrada';
        if (st === 'bloqueada') {
          const ate = resVal.resultado?.bloqueada_ate ? new Date(resVal.resultado.bloqueada_ate).getTime() : agora.getTime() + 900_000;
          const retryS = Math.max(1, Math.ceil((ate - agora.getTime()) / 1000));
          return reply
            .status(429)
            .header('retry-after', String(retryS))
            .header('cache-control', 'no-store')
            .send({
              codigo: 'MUITAS_TENTATIVAS',
              mensagem: textoMuitasTentativas(retryS),
              detalhes: { retry_after_s: retryS },
            });
        }
        if (st === 'email_recuperacao_invalido') {
          return reply.status(400).send({
            codigo: 'VALIDACAO',
            mensagem: 'Informe um e-mail pessoal válido diferente do e-mail da conta.',
          });
        }
        if (st === 'sem_data_nascimento') {
          return reply.status(422).send({
            codigo: 'REGRA_NEGOCIO',
            mensagem: 'Data de nascimento não cadastrada. Solicite ao administrador o cadastro antes de recuperar a senha.',
          });
        }
        if (st === 'dados_nao_conferem') {
          return reply.status(400).send({
            codigo: 'VALIDACAO',
            mensagem: 'Os dados informados não conferem com o cadastro.',
          });
        }
        if (st === 'ok' && resVal.resultado?.email_destino && resVal.resultado.email && resVal.cfg?.api_key_cifrada) {
          const destino = resVal.resultado.email_destino;
          const contaEmail = resVal.resultado.email;
          const cfgAtiva = resVal.cfg;
          void (async () => {
            try {
              const apiKey = decifrarSegredo(cfgAtiva.api_key_cifrada!, FINALIDADE_MAIL_RESEND_API_KEY);
              const dominio = cfgAtiva.dominio || DOMINIO_MAIL_PADRAO;
              const conteudo = emailSenhaTemporariaMail({
                senha: senhaTemp,
                validade_horas: VALIDADE_SENHA_TEMPORARIA_HORAS,
                email: contaEmail,
              });
              await resend.enviar({
                apiKey,
                from: `Macuxi Mail <nao-responda@${dominio}>`,
                to: [destino],
                subject: conteudo.assunto,
                text: conteudo.texto,
                html: conteudo.html,
                messageId: `<${randomUUID()}@${dominio}>`,
              });
            } catch {
              // Falha no provedor de e-mail não pode vazar detalhes nem derrubar o servidor
            }
          })();
        }

        return reply
          .status(202)
          .header('cache-control', 'no-store')
          .send({ mensagem: MENSAGEM_ESQUECI_NEUTRA });
      }

      // Fluxo legado (chamadas diretas apenas com `{ email }`): verifica trava brute-force antes de emitir
      const [estadoRec] = await deps.banco
        .semConta((tx) =>
          tx.consultar<{ bloqueada_ate: string | null }>(
            'SELECT bloqueada_ate FROM mail.consultar_recuperacao($1)',
            [email],
          ),
        )
        .catch(() => []);
      if (estadoRec?.bloqueada_ate && new Date(estadoRec.bloqueada_ate).getTime() > agora.getTime()) {
        const retryS = Math.max(1, Math.ceil((new Date(estadoRec.bloqueada_ate).getTime() - agora.getTime()) / 1000));
        return reply
          .status(429)
          .header('retry-after', String(retryS))
          .header('cache-control', 'no-store')
          .send({
            codigo: 'MUITAS_TENTATIVAS',
            mensagem: textoMuitasTentativas(retryS),
            detalhes: { retry_after_s: retryS },
          });
      }

      const preparo = await deps.banco
        .semConta(async (tx) => {
          const [destino] = await tx.consultar<{ conta_id: string; email: string; email_secundario: string }>(
            'SELECT * FROM mail.gravar_senha_temporaria($1, $2, $3::timestamptz)',
            [email, hashTemp, expiraEm.toISOString()],
          );
          if (!destino?.email_secundario) return null;
          const cfg = await lerConfigMotor(tx);
          if (!cfg?.api_key_cifrada) return null;
          return { destino, cfg };
        })
        .catch(() => null);

      if (preparo) {
        // Disparo assíncrono após a gravação para não atrasar a resposta neutra 202 e nunca logar senha/e-mail
        void (async () => {
          try {
            const apiKey = decifrarSegredo(preparo.cfg.api_key_cifrada!, FINALIDADE_MAIL_RESEND_API_KEY);
            const dominio = preparo.cfg.dominio || DOMINIO_MAIL_PADRAO;
            const conteudo = emailSenhaTemporariaMail({
              senha: senhaTemp,
              validade_horas: VALIDADE_SENHA_TEMPORARIA_HORAS,
              email: preparo.destino.email,
            });
            await resend.enviar({
              apiKey,
              from: `Macuxi Mail <nao-responda@${dominio}>`,
              to: [preparo.destino.email_secundario],
              subject: conteudo.assunto,
              text: conteudo.texto,
              html: conteudo.html,
              messageId: `<${randomUUID()}@${dominio}>`,
            });
          } catch {
            // Falha no provedor de e-mail não pode vazar detalhes nem derrubar o servidor
          }
        })();
      }
    }

    return reply
      .status(202)
      .header('cache-control', 'no-store')
      .send({ mensagem: MENSAGEM_ESQUECI_NEUTRA });
  });

  app.post('/api/mail/auth/entrar', async (req, reply) => {
    const parsed = LoginWebmailEntrada.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({ codigo: 'VALIDACAO', mensagem: 'Informe e-mail e senha válidos.' });
    }
    const { email, senha } = parsed.data;
    const agora = agoraFn();

    const conta = await deps.banco.semConta(async (tx) => {
      const [c] = await tx.consultar<{
        id: string;
        nome: string;
        email: string;
        senha_hash: string;
        deve_trocar_senha: boolean;
        totp_ativo: boolean;
        ativa: boolean;
        bloqueada_ate: string | null;
        email_secundario?: string | null;
        senha_temporaria_hash?: string | null;
        senha_temporaria_expira_em?: string | null;
      }>('SELECT * FROM mail.autenticar_por_email($1)', [email]);
      return c ?? null;
    });

    if (!conta || !conta.ativa) {
      return reply.status(401).send({ codigo: 'CREDENCIAIS_INVALIDAS', mensagem: 'E-mail ou senha inválidos.' });
    }

    const temporariaValida =
      Boolean(conta.senha_temporaria_hash) &&
      Boolean(conta.senha_temporaria_expira_em) &&
      new Date(conta.senha_temporaria_expira_em!).getTime() > agora.getTime();
    const entrouComTemporaria = temporariaValida
      ? await conferirSenhaMail(senha, conta.senha_temporaria_hash!)
      : false;

    let deveTrocarSenha = conta.deve_trocar_senha;
    let motivoTroca: 'temporaria' | 'provisoria' | undefined;

    if (entrouComTemporaria) {
      // RN-CORE-15: senha temporária válida desbloqueia a conta mesmo se bloqueada_ate estiver ativa
      await deps.banco.semConta((tx) => tx.consultar('SELECT mail.consumir_senha_temporaria($1::uuid)', [conta.id]));
      deveTrocarSenha = true;
      motivoTroca = 'temporaria';
    } else {
      if (conta.bloqueada_ate && new Date(conta.bloqueada_ate).getTime() > agora.getTime()) {
        return reply.status(423).send({
          codigo: 'CONTA_BLOQUEADA',
          mensagem: 'Conta temporariamente bloqueada por excesso de tentativas. Aguarde alguns minutos.',
        });
      }

      const ok = await conferirSenhaMail(senha, conta.senha_hash);
      await deps.banco.semConta((tx) => tx.consultar('SELECT mail.registrar_tentativa_login($1::uuid, $2)', [conta.id, ok]));
      if (!ok) {
        return reply.status(401).send({ codigo: 'CREDENCIAIS_INVALIDAS', mensagem: 'E-mail ou senha inválidos.' });
      }
      if (deveTrocarSenha) {
        motivoTroca = 'provisoria';
      }
    }

    const token = randomBytes(32).toString('hex');
    const expira = new Date(agora.getTime() + DURACAO_SESSAO_MS);
    const [criada] = await deps.banco.semConta((tx) =>
      tx.consultar<{ id?: string; criar_sessao?: string }>(
        'SELECT mail.criar_sessao($1::uuid, $2, $3, $4::timestamptz) AS id',
        [conta.id, hashTokenSessaoMail(token), conta.totp_ativo, expira.toISOString()],
      ),
    );
    const sessaoIdCriada = criada?.id ?? criada?.criar_sessao;
    if (sessaoIdCriada && motivoTroca) {
      motivoTrocaSessao.set(sessaoIdCriada, motivoTroca);
    }

    return reply
      .setCookie(COOKIE_MAIL, token, {
        path: '/',
        httpOnly: true,
        sameSite: 'lax',
        secure: cookieSeguro,
        expires: expira,
      })
      .header('cache-control', 'no-store')
      .send({
        conta: { id: conta.id, nome: conta.nome, email: conta.email },
        deve_trocar_senha: deveTrocarSenha,
        ...(motivoTroca ? { motivo_troca: motivoTroca } : {}),
        segundo_fator_pendente: conta.totp_ativo,
        totp_ativo: conta.totp_ativo,
        expira_em: expira.toISOString(),
      });
  });

  app.post('/api/mail/auth/sair', async (req, reply) => {
    const s = await lerSessao(req);
    if (s) {
      motivoTrocaSessao.delete(s.sessao_id);
      await deps.banco.comConta(s.conta_id, (tx) =>
        tx.consultar('UPDATE mail.sessao SET revogada_em = now() WHERE id = $1::uuid', [s.sessao_id]),
      );
    }
    return reply.clearCookie(COOKIE_MAIL, { path: '/' }).status(204).send();
  });

  app.get('/api/mail/auth/eu', async (req, reply) => {
    const s = await lerSessao(req);
    if (!s) return reply.status(401).send({ codigo: 'NAO_AUTENTICADO', mensagem: 'Sessão encerrada.' });
    const motivoTroca = s.deve_trocar_senha ? (motivoTrocaSessao.get(s.sessao_id) ?? 'provisoria') : undefined;
    return reply.header('cache-control', 'no-store').send({
      conta: { id: s.conta_id, nome: s.nome, email: s.email },
      deve_trocar_senha: s.deve_trocar_senha,
      ...(motivoTroca ? { motivo_troca: motivoTroca } : {}),
      segundo_fator_pendente: s.segundo_fator_pendente,
      totp_ativo: s.totp_ativo,
      expira_em: s.expira_em,
    });
  });

  app.post('/api/mail/auth/trocar-senha', async (req, reply) => {
    const s = await lerSessao(req);
    if (!s) return reply.status(401).send({ codigo: 'NAO_AUTENTICADO', mensagem: 'Sessão encerrada.' });
    const parsed = TrocarSenhaWebmailEntrada.safeParse(req.body);
    if (
      !parsed.success ||
      !/\p{L}/u.test(parsed.data.senha_nova) ||
      !/[^\p{L}0-9\s]/u.test(parsed.data.senha_nova)
    ) {
      return reply.status(400).send({
        codigo: 'VALIDACAO',
        mensagem: 'A nova senha precisa ter pelo menos 8 caracteres, com letras e caractere especial.',
      });
    }

    if (parsed.data.senha_nova.trim().toLowerCase() === SENHA_INICIAL_CONTA_MAIL) {
      return reply.status(400).send({
        codigo: 'SENHA_INICIAL_PROIBIDA',
        mensagem: 'Escolha uma nova senha diferente da senha inicial padrão.',
      });
    }

    const agora = agoraFn();
    const [atual] = await deps.banco.comConta(s.conta_id, (tx) =>
      tx.consultar<{
        senha_hash: string;
        senha_temporaria_hash?: string | null;
        senha_temporaria_expira_em?: string | null;
      }>(
        'SELECT senha_hash, senha_temporaria_hash, senha_temporaria_expira_em FROM mail.obter_hashes_para_troca($1::uuid)',
        [s.conta_id],
      ),
    );

    const tempValida =
      Boolean(atual?.senha_temporaria_hash) &&
      Boolean(atual?.senha_temporaria_expira_em) &&
      new Date(atual!.senha_temporaria_expira_em!).getTime() > agora.getTime();

    const ehTrocaTemporaria = s.deve_trocar_senha && motivoTrocaSessao.get(s.sessao_id) === 'temporaria';
    const deveConferirAtual = !ehTrocaTemporaria && (!s.deve_trocar_senha || Boolean(parsed.data.senha_atual));
    if (deveConferirAtual) {
      if (!parsed.data.senha_atual) {
        return reply.status(400).send({ codigo: 'VALIDACAO', mensagem: 'Informe a senha atual.' });
      }
      const bateNormal = atual ? await conferirSenhaMail(parsed.data.senha_atual, atual.senha_hash) : false;
      const bateTemp = tempValida ? await conferirSenhaMail(parsed.data.senha_atual, atual!.senha_temporaria_hash!) : false;
      if (!atual || (!bateNormal && !bateTemp)) {
        return reply.status(400).send({ codigo: 'SENHA_ATUAL_INVALIDA', mensagem: 'Senha atual incorreta.' });
      }
    }

    if (atual) {
      const igualAtual = await conferirSenhaMail(parsed.data.senha_nova, atual.senha_hash);
      const igualTemp = tempValida ? await conferirSenhaMail(parsed.data.senha_nova, atual.senha_temporaria_hash!) : false;
      if (igualAtual || igualTemp) {
        return reply.status(400).send({
          codigo: 'SENHA_REPETIDA',
          mensagem: 'A nova senha não pode ser igual à senha atual.',
        });
      }
    }

    const novoHash = await gerarHashSenhaMail(parsed.data.senha_nova);
    await deps.banco.comConta(s.conta_id, (tx) =>
      tx.consultar('SELECT mail.trocar_senha($1::uuid, $2)', [s.conta_id, novoHash]),
    );
    motivoTrocaSessao.delete(s.sessao_id);
    return reply.header('cache-control', 'no-store').send({ ok: true });
  });

  app.post('/api/mail/auth/totp/cadastrar', async (req, reply) => {
    const s = await exigirSessaoCompleta(req, reply);
    if (!s) return;
    if (!deps.chaveMail) {
      return reply.status(503).send({ codigo: 'TOTP_INDISPONIVEL', mensagem: '2FA temporariamente indisponível.' });
    }
    const segredo = randomBytes(20);
    const base32 = codificarBase32(segredo);
    const sub = derivarSubchave(deps.chaveMail, FINALIDADE_MAIL_CONTA_TOTP);
    const cifrado = cifrarCampo({ chave: sub, tenantId: s.conta_id, claro: segredo });
    await deps.banco.comConta(s.conta_id, (tx) =>
      tx.consultar('UPDATE mail.conta SET totp_segredo_cifrado = $1, totp_pendente = true WHERE id = $2::uuid', [
        cifrado,
        s.conta_id,
      ]),
    );
    return reply.header('cache-control', 'no-store').send({
      chave_base32: base32,
      otpauth_uri: gerarUriOtpAuth(base32, 'Macuxi Mail'),
    });
  });

  app.post('/api/mail/auth/totp/ativar', async (req, reply) => {
    const s = await exigirSessaoCompleta(req, reply);
    if (!s) return;
    if (!deps.chaveMail) {
      return reply.status(503).send({ codigo: 'TOTP_INDISPONIVEL', mensagem: '2FA temporariamente indisponível.' });
    }
    const parsed = SegundoFatorWebmailEntrada.safeParse(req.body);
    if (!parsed.success) return reply.status(400).send({ codigo: 'VALIDACAO', mensagem: 'Código 2FA inválido.' });
    const [row] = await deps.banco.comConta(s.conta_id, (tx) =>
      tx.consultar<{ totp_segredo_cifrado: Buffer | null; totp_ultimo_passo: string | null }>(
        'SELECT totp_segredo_cifrado, totp_ultimo_passo FROM mail.conta WHERE id = $1::uuid',
        [s.conta_id],
      ),
    );
    if (!row?.totp_segredo_cifrado) {
      return reply.status(400).send({ codigo: 'TOTP_NAO_CADASTRADO', mensagem: 'Inicie o cadastro do 2FA antes.' });
    }
    const sub = derivarSubchave(deps.chaveMail, FINALIDADE_MAIL_CONTA_TOTP);
    const segredo = decifrarCampo({ chave: sub, tenantId: s.conta_id, cifrado: row.totp_segredo_cifrado });
    const ultimo = row.totp_ultimo_passo !== null ? Number(row.totp_ultimo_passo) : null;
    const conf = conferirCodigoTotp(segredo, parsed.data.codigo, agoraFn().getTime(), hmacSha1, ultimo);
    if (!conf.valido) {
      return reply.status(400).send({ codigo: 'TOTP_INVALIDO', mensagem: 'Código 2FA inválido.' });
    }
    await deps.banco.comConta(s.conta_id, (tx) =>
      tx.consultar(
        'UPDATE mail.conta SET totp_ativo = true, totp_pendente = false, totp_ultimo_passo = $1 WHERE id = $2::uuid',
        [conf.passo, s.conta_id],
      ),
    );
    return reply.header('cache-control', 'no-store').send({ ok: true });
  });

  app.post('/api/mail/auth/totp/verificar', async (req, reply) => {
    const s = await lerSessao(req);
    if (!s) return reply.status(401).send({ codigo: 'NAO_AUTENTICADO', mensagem: 'Sessão encerrada.' });
    if (!deps.chaveMail) {
      return reply.status(503).send({ codigo: 'TOTP_INDISPONIVEL', mensagem: '2FA temporariamente indisponível.' });
    }
    const parsed = SegundoFatorWebmailEntrada.safeParse(req.body);
    if (!parsed.success) return reply.status(400).send({ codigo: 'VALIDACAO', mensagem: 'Código 2FA inválido.' });

    const [row] = await deps.banco.comConta(s.conta_id, (tx) =>
      tx.consultar<{ totp_segredo_cifrado: Buffer | null; totp_ultimo_passo: string | null }>(
        'SELECT totp_segredo_cifrado, totp_ultimo_passo FROM mail.conta WHERE id = $1::uuid',
        [s.conta_id],
      ),
    );
    if (!row?.totp_segredo_cifrado) {
      return reply.status(400).send({ codigo: 'TOTP_NAO_CADASTRADO', mensagem: '2FA não configurado.' });
    }
    const sub = derivarSubchave(deps.chaveMail, FINALIDADE_MAIL_CONTA_TOTP);
    const segredo = decifrarCampo({ chave: sub, tenantId: s.conta_id, cifrado: row.totp_segredo_cifrado });
    const ultimo = row.totp_ultimo_passo !== null ? Number(row.totp_ultimo_passo) : null;
    const conf = conferirCodigoTotp(segredo, parsed.data.codigo, agoraFn().getTime(), hmacSha1, ultimo);
    if (!conf.valido) {
      return reply.status(401).send({ codigo: 'TOTP_INVALIDO', mensagem: 'Código 2FA inválido ou já utilizado.' });
    }
    await deps.banco.semConta((tx) =>
      tx.consultar('SELECT mail.confirmar_segundo_fator_sessao($1::uuid, $2::bigint)', [s.sessao_id, conf.passo]),
    );
    return reply.header('cache-control', 'no-store').send({ ok: true });
  });

  app.post('/api/mail/auth/totp/desativar', async (req, reply) => {
    const s = await exigirSessaoCompleta(req, reply);
    if (!s) return;
    await deps.banco.comConta(s.conta_id, (tx) =>
      tx.consultar(
        'UPDATE mail.conta SET totp_ativo = false, totp_pendente = false, totp_segredo_cifrado = NULL WHERE id = $1::uuid',
        [s.conta_id],
      ),
    );
    return reply.header('cache-control', 'no-store').send({ ok: true });
  });

  // -------------------------------------------------------------------------------------------------------------
  // Rotas autenticadas do Webmail (`/api/mail/*`) — 100% sob PostgreSQL RLS (`comConta`)
  // -------------------------------------------------------------------------------------------------------------
  app.get('/api/mail/caixas', async (req, reply) => {
    const s = await exigirSessaoCompleta(req, reply);
    if (!s) return;

    const dados = await deps.banco.comConta(s.conta_id, async (tx) => {
      const [pessoal] = await tx.consultar<{
        id: string;
        nome: string;
        email: string;
        assinatura_texto: string;
        assinatura_html: string;
      }>('SELECT id, nome, email, assinatura_texto, assinatura_html FROM mail.conta WHERE id = $1::uuid', [s.conta_id]);

      const compartilhadas = await tx.consultar<{
        id: string;
        nome: string;
        email: string;
        assinatura_nome: string;
        assinatura_texto: string;
        assinatura_html: string;
        papel: string;
      }>(
        `SELECT cx.id, cx.nome, cx.email, cx.assinatura_nome, cx.assinatura_texto, cx.assinatura_html, m.papel
           FROM mail.caixa_compartilhada cx
           JOIN mail.caixa_membro m ON m.caixa_compartilhada_id = cx.id AND m.conta_id = $1::uuid AND m.ativo AND m.deleted_at IS NULL
          WHERE cx.ativa AND cx.deleted_at IS NULL
          ORDER BY lower(cx.email) ASC`,
        [s.conta_id],
      );

      const contadores = await tx.consultar<{
        conta_id: string | null;
        caixa_compartilhada_id: string | null;
        pasta: string;
        nao_lidas: number;
        total: number;
      }>(
        `SELECT conta_id, caixa_compartilhada_id, pasta,
                coalesce(sum(nao_lidas), 0)::int AS nao_lidas,
                count(*)::int AS total
           FROM mail.thread
          WHERE deleted_at IS NULL
          GROUP BY conta_id, caixa_compartilhada_id, pasta`,
      );

      const mapa = (tipo: 'pessoal' | 'compartilhada', id: string) => {
        const pastas: Record<string, { nao_lidas: number; total: number }> = {
          entrada: { nao_lidas: 0, total: 0 },
          enviados: { nao_lidas: 0, total: 0 },
          rascunhos: { nao_lidas: 0, total: 0 },
          arquivados: { nao_lidas: 0, total: 0 },
          lixeira: { nao_lidas: 0, total: 0 },
        };
        for (const c of contadores) {
          const bate = tipo === 'pessoal' ? c.conta_id === id : c.caixa_compartilhada_id === id;
          if (bate && pastas[c.pasta]) {
            pastas[c.pasta] = { nao_lidas: Number(c.nao_lidas), total: Number(c.total) };
          }
        }
        return { nao_lidas: pastas.entrada!.nao_lidas, pastas };
      };

      const cfg = await lerConfigMotor(tx);
      const caixas = [];
      if (pessoal) {
        const st = mapa('pessoal', pessoal.id);
        const temAssinaturaPessoal = Boolean(pessoal.assinatura_texto?.trim() || pessoal.assinatura_html?.trim());
        caixas.push({
          tipo: 'pessoal' as const,
          id: pessoal.id,
          nome: pessoal.nome,
          email: pessoal.email,
          papel: 'envio' as const,
          assinatura_texto: temAssinaturaPessoal
            ? (pessoal.assinatura_texto || '')
            : (cfg?.assinatura_padrao_texto || `${pessoal.nome} · Macuxi`),
          assinatura_html: temAssinaturaPessoal
            ? (pessoal.assinatura_html || '')
            : (cfg?.assinatura_padrao_html || ''),
          nao_lidas: st.nao_lidas,
          pastas: st.pastas,
        });
      }
      for (const cx of compartilhadas) {
        const st = mapa('compartilhada', cx.id);
        caixas.push({
          tipo: 'compartilhada' as const,
          id: cx.id,
          nome: cx.nome,
          email: cx.email,
          papel: cx.papel,
          assinatura_texto:
            cx.assinatura_texto ||
            `${s.nome} · ${cx.assinatura_nome || cx.nome}\n${cx.email} · ${cfg?.dominio ?? DOMINIO_MAIL_PADRAO}`,
          assinatura_html: cx.assinatura_html || '',
          nao_lidas: st.nao_lidas,
          pastas: st.pastas,
        });
      }
      return { caixas, dominio: cfg?.dominio ?? DOMINIO_MAIL_PADRAO };
    });

    return reply.header('cache-control', 'no-store').send(dados);
  });

  // Atualização da própria assinatura (texto + imagem inline sanitizada) pelo funcionário no webmail
  app.put('/api/mail/assinatura', async (req, reply) => {
    const s = await exigirSessaoCompleta(req, reply);
    if (!s) return;

    const parsed = AtualizarAssinaturaWebmailEntrada.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.status(400).send({
        codigo: 'VALIDACAO',
        mensagem: parsed.error.issues[0]?.message ?? 'Assinatura inválida.',
      });
    }

    const assinaturaTexto = (parsed.data.assinatura_texto ?? '').trim();
    const htmlBruto = parsed.data.assinatura_html ?? '';
    const assinaturaHtml = htmlBruto.trim() ? sanitizarHtmlEmail(htmlBruto).html : '';

    if (assinaturaHtml.length > LIMITE_ASSINATURA_HTML) {
      return reply.status(400).send({
        codigo: 'VALIDACAO',
        mensagem: 'O conteúdo da assinatura ultrapassa o limite permitido.',
      });
    }

    await deps.banco.comConta(s.conta_id, (tx) =>
      tx.consultar(
        'UPDATE mail.conta SET assinatura_texto = $1, assinatura_html = $2, updated_at = now() WHERE id = $3::uuid',
        [assinaturaTexto, assinaturaHtml, s.conta_id],
      ),
    );

    hubEventos.publicar({ contasIds: [s.conta_id] }, 'atualizado', agoraFn());

    return reply.header('cache-control', 'no-store').send({
      ok: true,
      assinatura_texto: assinaturaTexto,
      assinatura_html: assinaturaHtml,
    });
  });

  // Fluxo SSE em tempo real autenticado (`GET /api/mail/eventos`) com heartbeat 25s
  app.get('/api/mail/eventos', async (req, reply) => {
    const s = await exigirSessaoCompleta(req, reply);
    if (!s) return;

    const caixasCompartilhadas = await deps.banco.comConta(s.conta_id, (tx) =>
      tx.consultar<{ id: string }>(
        `SELECT cx.id
           FROM mail.caixa_compartilhada cx
           JOIN mail.caixa_membro m ON m.caixa_compartilhada_id = cx.id AND m.conta_id = $1::uuid AND m.ativo AND m.deleted_at IS NULL
          WHERE cx.ativa AND cx.deleted_at IS NULL`,
        [s.conta_id],
      ),
    );
    const caixasIds = caixasCompartilhadas.map((c) => c.id);

    if (req.raw.destroyed) {
      return;
    }

    reply.hijack();
    const raw = reply.raw;
    raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
      'X-Content-Type-Options': 'nosniff',
    });
    raw.flushHeaders?.();
    raw.write(`event: conectado\ndata: ${JSON.stringify({ ok: true, em: agoraFn().toISOString() })}\n\n`);

    let encerrada = false;
    let cancelarInscricao: (() => void) | null = null;
    let timerHeartbeat: ReturnType<typeof setInterval> | null = null;

    const encerrar = () => {
      if (encerrada) return;
      encerrada = true;
      if (timerHeartbeat) {
        clearInterval(timerHeartbeat);
        timerHeartbeat = null;
      }
      if (cancelarInscricao) {
        const fn = cancelarInscricao;
        cancelarInscricao = null;
        fn();
      }
      if (!raw.writableEnded && !raw.destroyed) {
        try {
          raw.end();
        } catch {
          // ignora erro ao finalizar socket já fechado
        }
      }
    };

    cancelarInscricao = hubEventos.inscrever(
      s.conta_id,
      caixasIds,
      (ev) => {
        if (encerrada || raw.writableEnded || raw.destroyed) {
          encerrar();
          return;
        }
        try {
          raw.write(`event: ${ev.tipo}\ndata: ${JSON.stringify({ motivo: ev.motivo, em: ev.em })}\n\n`);
        } catch {
          encerrar();
        }
      },
      encerrar,
    );

    timerHeartbeat = setInterval(() => {
      if (encerrada || raw.writableEnded || raw.destroyed) {
        encerrar();
        return;
      }
      try {
        raw.write(': ping\n\n');
      } catch {
        encerrar();
      }
    }, heartbeatSseMs);
    timerHeartbeat.unref?.();

    req.raw.once('close', encerrar);
    raw.once('close', encerrar);
    raw.once('error', encerrar);
  });

  app.get('/api/mail/pastas', async (req, reply) => {
    const s = await exigirSessaoCompleta(req, reply);
    if (!s) return;
    const q = (req.query as { caixa_tipo?: string; caixa_id?: string }) ?? {};
    const tipo = q.caixa_tipo === 'compartilhada' ? 'compartilhada' : 'pessoal';
    const id = q.caixa_id && PADRAO_UUID.test(q.caixa_id) ? q.caixa_id : s.conta_id;

    const linhas = await deps.banco.comConta(s.conta_id, (tx) =>
      tx.consultar<{ pasta: string; nao_lidas: number; total: number }>(
        `SELECT pasta, coalesce(sum(nao_lidas), 0)::int AS nao_lidas, count(*)::int AS total
           FROM mail.thread
          WHERE deleted_at IS NULL
            AND ${tipo === 'pessoal' ? 'conta_id = $1::uuid' : 'caixa_compartilhada_id = $1::uuid'}
          GROUP BY pasta`,
        [id],
      ),
    );
    return reply.header('cache-control', 'no-store').send({ pastas: linhas });
  });

  app.get('/api/mail/threads', async (req, reply) => {
    const s = await exigirSessaoCompleta(req, reply);
    if (!s) return;
    const q = (req.query as { caixa_tipo?: string; caixa_id?: string; pasta?: string; filtro?: string; q?: string }) ?? {};
    const tipo = q.caixa_tipo === 'compartilhada' ? 'compartilhada' : 'pessoal';
    const caixaId = q.caixa_id && PADRAO_UUID.test(q.caixa_id) ? q.caixa_id : s.conta_id;
    const pastaRes = PastaMail.safeParse(q.pasta ?? 'entrada');
    const pasta = pastaRes.success ? pastaRes.data : 'entrada';
    const apenasNaoLidas = q.filtro === 'nao_lidas';
    const termo = (q.q ?? '').trim();

    const threads = await deps.banco.comConta(s.conta_id, (tx) =>
      tx.consultar(
        `SELECT t.id, t.conta_id, t.caixa_compartilhada_id, t.assunto, t.pasta,
                t.nao_lidas, t.total_mensagens, t.tem_anexo,
                t.ultimo_remetente_nome, t.ultimo_remetente_email, t.trecho, t.ultima_mensagem_em
           FROM mail.thread t
          WHERE t.deleted_at IS NULL
            AND ${tipo === 'pessoal' ? 't.conta_id = $1::uuid' : 't.caixa_compartilhada_id = $1::uuid'}
            AND t.pasta = $2
            AND ($3::boolean = false OR t.nao_lidas > 0)
            AND (
              $4 = ''
              OR t.assunto ILIKE '%' || $4 || '%'
              OR t.ultimo_remetente_nome ILIKE '%' || $4 || '%'
              OR t.ultimo_remetente_email ILIKE '%' || $4 || '%'
              OR t.trecho ILIKE '%' || $4 || '%'
              OR EXISTS (
                SELECT 1 FROM mail.anexo a
                JOIN mail.mensagem m ON m.id = a.mensagem_id
                WHERE m.thread_id = t.id AND a.deleted_at IS NULL AND a.nome_arquivo ILIKE '%' || $4 || '%'
              )
            )
          ORDER BY t.ultima_mensagem_em DESC
          LIMIT 100`,
        [caixaId, pasta, apenasNaoLidas, termo],
      ),
    );
    return reply.header('cache-control', 'no-store').send({ threads });
  });

  app.get('/api/mail/busca', async (req, reply) => {
    const s = await exigirSessaoCompleta(req, reply);
    if (!s) return;
    const termo = ((req.query as { q?: string })?.q ?? '').trim();
    if (!termo) return reply.header('cache-control', 'no-store').send({ threads: [] });

    const threads = await deps.banco.comConta(s.conta_id, (tx) =>
      tx.consultar(
        `SELECT t.id, t.conta_id, t.caixa_compartilhada_id, t.assunto, t.pasta,
                t.nao_lidas, t.total_mensagens, t.tem_anexo,
                t.ultimo_remetente_nome, t.ultimo_remetente_email, t.trecho, t.ultima_mensagem_em
           FROM mail.thread t
          WHERE t.deleted_at IS NULL
            AND (
              t.assunto ILIKE '%' || $1 || '%'
              OR t.ultimo_remetente_nome ILIKE '%' || $1 || '%'
              OR t.ultimo_remetente_email ILIKE '%' || $1 || '%'
              OR t.trecho ILIKE '%' || $1 || '%'
              OR EXISTS (
                SELECT 1 FROM mail.mensagem m
                WHERE m.thread_id = t.id AND m.deleted_at IS NULL
                  AND (m.corpo_texto ILIKE '%' || $1 || '%' OR m.remetente_email ILIKE '%' || $1 || '%')
              )
              OR EXISTS (
                SELECT 1 FROM mail.anexo a
                JOIN mail.mensagem m ON m.id = a.mensagem_id
                WHERE m.thread_id = t.id AND a.deleted_at IS NULL AND a.nome_arquivo ILIKE '%' || $1 || '%'
              )
            )
          ORDER BY t.ultima_mensagem_em DESC
          LIMIT 50`,
        [termo],
      ),
    );
    return reply.header('cache-control', 'no-store').send({ threads });
  });

  app.get('/api/mail/threads/:id', async (req, reply) => {
    const s = await exigirSessaoCompleta(req, reply);
    if (!s) return;
    const id = anexoUploadTemporarioId(req);
    if (!id) return reply.status(400).send({ codigo: 'VALIDACAO', mensagem: 'UUID inválido.' });

    const detalhe = await deps.banco.comConta(s.conta_id, async (tx) => {
      const [thread] = await tx.consultar(
        `SELECT id, conta_id, caixa_compartilhada_id, assunto, pasta, nao_lidas, total_mensagens, tem_anexo, ultima_mensagem_em
           FROM mail.thread WHERE id = $1::uuid AND deleted_at IS NULL`,
        [id],
      );
      if (!thread) return null;

      await tx.consultar('UPDATE mail.mensagem SET lida = true WHERE thread_id = $1::uuid AND NOT lida', [id]);
      await tx.consultar('UPDATE mail.thread SET nao_lidas = 0 WHERE id = $1::uuid AND nao_lidas > 0', [id]);

      const mensagens = await tx.consultar<{ id: string }>(
        `SELECT id, thread_id, direcao, message_id, in_reply_to, references_ids,
                remetente_nome, remetente_email, para, cc, cco, assunto,
                corpo_texto, corpo_html_sanitizado, tem_imagem_externa, lida, enviada_em
           FROM mail.mensagem
          WHERE thread_id = $1::uuid AND deleted_at IS NULL
          ORDER BY enviada_em ASC`,
        [id],
      );

      const anexos = await tx.consultar<{
        id: string;
        mensagem_id: string;
        nome_arquivo: string;
        mime_type: string;
        tamanho_bytes: string;
      }>(
        `SELECT a.id, a.mensagem_id, a.nome_arquivo, a.mime_type, a.tamanho_bytes
           FROM mail.anexo a
           JOIN mail.mensagem m ON m.id = a.mensagem_id
          WHERE m.thread_id = $1::uuid AND a.deleted_at IS NULL
          ORDER BY a.created_at ASC`,
        [id],
      );

      const anexosPorMsg = new Map<string, Array<{ id: string; nome_arquivo: string; mime_type: string; tamanho_bytes: number }>>();
      for (const a of anexos) {
        const arr = anexosPorMsg.get(a.mensagem_id) ?? [];
        arr.push({
          id: a.id,
          nome_arquivo: a.nome_arquivo,
          mime_type: a.mime_type,
          tamanho_bytes: Number(a.tamanho_bytes),
        });
        anexosPorMsg.set(a.mensagem_id, arr);
      }

      return {
        thread: { ...thread, nao_lidas: 0 },
        mensagens: mensagens.map((m) => ({ ...m, anexos: anexosPorMsg.get(m.id) ?? [] })),
      };
    });

    if (!detalhe) return reply.status(404).send({ codigo: 'NAO_ENCONTRADO', mensagem: 'Conversa não encontrada.' });
    return reply.header('cache-control', 'no-store').send(detalhe);
  });

  app.patch('/api/mail/threads/:id', async (req, reply) => {
    const s = await exigirSessaoCompleta(req, reply);
    if (!s) return;
    const id = anexoUploadTemporarioId(req);
    if (!id) return reply.status(400).send({ codigo: 'VALIDACAO', mensagem: 'UUID inválido.' });
    const parsed = AtualizarThreadEntrada.safeParse(req.body);
    if (!parsed.success) return reply.status(400).send({ codigo: 'VALIDACAO', mensagem: 'Atualização inválida.' });

    const atualizado = await deps.banco.comConta(s.conta_id, async (tx) => {
      const [existe] = await tx.consultar<{ id: string; conta_id?: string | null; caixa_compartilhada_id?: string | null }>(
        'SELECT id, conta_id, caixa_compartilhada_id FROM mail.thread WHERE id = $1::uuid AND deleted_at IS NULL',
        [id],
      );
      if (!existe) return null;
      if (parsed.data.pasta) {
        await tx.consultar('UPDATE mail.thread SET pasta = $1 WHERE id = $2::uuid', [parsed.data.pasta, id]);
      }
      if (parsed.data.lida !== undefined) {
        await tx.consultar('UPDATE mail.mensagem SET lida = $1 WHERE thread_id = $2::uuid', [parsed.data.lida, id]);
        await tx.consultar(
          'UPDATE mail.thread SET nao_lidas = CASE WHEN $1 THEN 0 ELSE greatest(1, nao_lidas) END WHERE id = $2::uuid',
          [parsed.data.lida, id],
        );
      }
      return existe;
    });

    if (!atualizado) return reply.status(404).send({ codigo: 'NAO_ENCONTRADO', mensagem: 'Conversa não encontrada.' });
    hubEventos.publicar(
      {
        contasIds: atualizado.conta_id ? [atualizado.conta_id] : atualizado.caixa_compartilhada_id ? [] : [s.conta_id],
        caixasCompartilhadasIds: atualizado.caixa_compartilhada_id ? [atualizado.caixa_compartilhada_id] : [],
      },
      'atualizado',
      agoraFn(),
    );
    return reply.header('cache-control', 'no-store').send({ ok: true });
  });

  app.delete('/api/mail/threads/:id', async (req, reply) => {
    const s = await exigirSessaoCompleta(req, reply);
    if (!s) return;
    const id = anexoUploadTemporarioId(req);
    if (!id) return reply.status(400).send({ codigo: 'VALIDACAO', mensagem: 'UUID inválido.' });

    const removida = await deps.banco.comConta(s.conta_id, async (tx) => {
      const [t] = await tx.consultar<{ pasta: string; conta_id?: string | null; caixa_compartilhada_id?: string | null }>(
        'SELECT pasta, conta_id, caixa_compartilhada_id FROM mail.thread WHERE id = $1::uuid AND deleted_at IS NULL',
        [id],
      );
      if (!t) return null;
      if (t.pasta === 'lixeira') {
        await tx.consultar('UPDATE mail.thread SET deleted_at = now() WHERE id = $1::uuid', [id]);
      } else {
        await tx.consultar("UPDATE mail.thread SET pasta = 'lixeira' WHERE id = $1::uuid", [id]);
      }
      return t;
    });
    if (!removida) return reply.status(404).send({ codigo: 'NAO_ENCONTRADO', mensagem: 'Conversa não encontrada.' });
    hubEventos.publicar(
      {
        contasIds: removida.conta_id ? [removida.conta_id] : removida.caixa_compartilhada_id ? [] : [s.conta_id],
        caixasCompartilhadasIds: removida.caixa_compartilhada_id ? [removida.caixa_compartilhada_id] : [],
      },
      'atualizado',
      agoraFn(),
    );
    return reply.header('cache-control', 'no-store').send({ ok: true });
  });

  // Upload de anexo com validação de extensão, magic bytes e teto de 15 MB
  app.post('/api/mail/anexos', async (req, reply) => {
    const s = await exigirSessaoCompleta(req, reply);
    if (!s) return;
    const arq = await req.file();
    if (!arq) return reply.status(400).send({ codigo: 'VALIDACAO', mensagem: 'Envie um arquivo.' });
    const conteudo = await arq.toBuffer();
    const validado = validarAnexoMail({ nomeArquivo: arq.filename, mimeType: arq.mimetype, conteudo });
    if (!validado.valido) {
      return reply.status(400).send({ codigo: validado.codigo, mensagem: validado.mensagem });
    }
    const id = randomUUID();
    const chaveS3 = gerarChaveS3Anexo(agoraFn(), id);
    await armazenamento.gravar({ chave: chaveS3, conteudo, mimeType: validado.mimeSeguro });
    anexosPendentes.set(id, {
      contaId: s.conta_id,
      nomeArquivo: validado.nomeSeguro,
      mimeType: validado.mimeSeguro,
      tamanhoBytes: validado.tamanhoBytes,
      chaveS3,
      sha256: validado.sha256,
    });
    return reply.status(201).header('cache-control', 'no-store').send({
      id,
      nome_arquivo: validado.nomeSeguro,
      mime_type: validado.mimeSeguro,
      tamanho_bytes: validado.tamanhoBytes,
    });
  });

  // Download autenticado de anexo (RLS garante que funcionário nunca baixa anexo de outra caixa)
  app.get('/api/mail/anexos/:id', async (req, reply) => {
    const s = await exigirSessaoCompleta(req, reply);
    if (!s) return;
    const id = anexoUploadTemporarioId(req);
    if (!id) return reply.status(400).send({ codigo: 'VALIDACAO', mensagem: 'UUID inválido.' });

    const [anexo] = await deps.banco.comConta(s.conta_id, (tx) =>
      tx.consultar<{ nome_arquivo: string; mime_type: string; chave_s3: string }>(
        'SELECT nome_arquivo, mime_type, chave_s3 FROM mail.anexo WHERE id = $1::uuid AND deleted_at IS NULL',
        [id],
      ),
    );
    if (!anexo) return reply.status(404).send({ codigo: 'NAO_ENCONTRADO', mensagem: 'Anexo não encontrado.' });

    const bytes = await armazenamento.ler(anexo.chave_s3);
    if (!bytes) return reply.status(404).send({ codigo: 'NAO_ENCONTRADO', mensagem: 'Arquivo não encontrado no storage.' });

    return reply
      .header('content-type', anexo.mime_type)
      .header('content-disposition', cabecalhoContentDisposition(anexo.nome_arquivo))
      .header('x-content-type-options', 'nosniff')
      .header('cache-control', 'private, no-store')
      .send(bytes);
  });

  app.post('/api/mail/rascunhos', async (req, reply) => {
    const s = await exigirSessaoCompleta(req, reply);
    if (!s) return;
    const parsed = SalvarRascunhoEntrada.safeParse(req.body);
    if (!parsed.success) return reply.status(400).send({ codigo: 'VALIDACAO', mensagem: 'Rascunho inválido.' });
    const d = parsed.data;
    const contaIdDono = d.de_caixa_tipo === 'pessoal' ? d.de_caixa_id : null;
    const caixaIdDono = d.de_caixa_tipo === 'compartilhada' ? d.de_caixa_id : null;

    const resultado = await deps.banco.comConta(s.conta_id, async (tx) => {
      const [perm] = await tx.consultar<{ pode: boolean }>(
        'SELECT mail.pode_enviar_caixa($1::uuid, $2::uuid) AS pode',
        [contaIdDono, caixaIdDono],
      );
      if (!perm?.pode) return null;

      const htmlLimpo = sanitizarHtmlEmail(d.corpo_html || textoParaHtmlSeguro(d.corpo_texto));
      let threadId = d.thread_id ?? null;
      if (!threadId) {
        const [t] = await tx.consultar<{ id: string }>(
          `INSERT INTO mail.thread (conta_id, caixa_compartilhada_id, assunto, assunto_normalizado, pasta, nao_lidas, total_mensagens, ultimo_remetente_nome, ultimo_remetente_email, trecho)
           VALUES ($1::uuid, $2::uuid, $3, $4, 'rascunhos', 0, 1, $5, $6, $7)
           RETURNING id`,
          [
            contaIdDono,
            caixaIdDono,
            d.assunto || '(sem assunto)',
            normalizarAssunto(d.assunto),
            s.nome,
            s.email,
            trechoDoTexto(d.corpo_texto),
          ],
        );
        threadId = t!.id;
      }

      if (d.rascunho_id) {
        await tx.consultar(
          `UPDATE mail.mensagem
              SET para = $1::jsonb, cc = $2::jsonb, cco = $3::jsonb, assunto = $4,
                  corpo_texto = $5, corpo_html_sanitizado = $6
            WHERE id = $7::uuid AND direcao = 'rascunho'`,
          [
            JSON.stringify(d.para.map((email) => ({ nome: '', email }))),
            JSON.stringify(d.cc.map((email) => ({ nome: '', email }))),
            JSON.stringify(d.cco.map((email) => ({ nome: '', email }))),
            d.assunto || '(sem assunto)',
            d.corpo_texto,
            htmlLimpo.html,
            d.rascunho_id,
          ],
        );
        return { rascunho_id: d.rascunho_id, thread_id: threadId };
      }

      const [m] = await tx.consultar<{ id: string }>(
        `INSERT INTO mail.mensagem (thread_id, conta_id, caixa_compartilhada_id, direcao, remetente_nome, remetente_email, para, cc, cco, assunto, corpo_texto, corpo_html_sanitizado, lida, enviada_por_conta_id)
         VALUES ($1::uuid, $2::uuid, $3::uuid, 'rascunho', $4, $5, $6::jsonb, $7::jsonb, $8::jsonb, $9, $10, $11, true, $12::uuid)
         RETURNING id`,
        [
          threadId,
          contaIdDono,
          caixaIdDono,
          s.nome,
          s.email,
          JSON.stringify(d.para.map((email) => ({ nome: '', email }))),
          JSON.stringify(d.cc.map((email) => ({ nome: '', email }))),
          JSON.stringify(d.cco.map((email) => ({ nome: '', email }))),
          d.assunto || '(sem assunto)',
          d.corpo_texto,
          htmlLimpo.html,
          s.conta_id,
        ],
      );
      return { rascunho_id: m!.id, thread_id: threadId };
    });

    if (!resultado) return reply.status(403).send({ codigo: 'SEM_PERMISSAO', mensagem: 'Sem permissão de envio nesta caixa.' });
    return reply.status(201).header('cache-control', 'no-store').send(resultado);
  });

  app.delete('/api/mail/rascunhos/:id', async (req, reply) => {
    const s = await exigirSessaoCompleta(req, reply);
    if (!s) return;
    const id = anexoUploadTemporarioId(req);
    if (!id) return reply.status(400).send({ codigo: 'VALIDACAO', mensagem: 'UUID inválido.' });
    await deps.banco.comConta(s.conta_id, (tx) =>
      tx.consultar("UPDATE mail.mensagem SET deleted_at = now() WHERE id = $1::uuid AND direcao = 'rascunho'", [id]),
    );
    return reply.status(204).send();
  });

  // Envio de e-mail via Resend + gravação permanente no PostgreSQL
  app.post('/api/mail/enviar', async (req, reply) => {
    const s = await exigirSessaoCompleta(req, reply);
    if (!s) return;
    const parsed = EnviarEmailEntrada.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({ codigo: 'VALIDACAO', mensagem: parsed.error.issues[0]?.message ?? 'Dados inválidos.' });
    }
    const d = parsed.data;
    const contaIdDono = d.de_caixa_tipo === 'pessoal' ? d.de_caixa_id : null;
    const caixaIdDono = d.de_caixa_tipo === 'compartilhada' ? d.de_caixa_id : null;

    // Resolve anexos pendentes da própria conta e valida teto de 25 MB
    const anexosParaEnvio: Array<{
      id: string;
      nomeArquivo: string;
      mimeType: string;
      tamanhoBytes: number;
      chaveS3: string;
      sha256: string;
      conteudo: Buffer;
    }> = [];
    for (const aId of d.anexos_ids) {
      const meta = anexosPendentes.get(aId);
      if (!meta || meta.contaId !== s.conta_id) {
        return reply.status(400).send({ codigo: 'ANEXO_INVALIDO', mensagem: 'Anexo não encontrado ou expirado.' });
      }
      const conteudo = await armazenamento.ler(meta.chaveS3);
      if (!conteudo) {
        return reply.status(400).send({ codigo: 'ANEXO_INVALIDO', mensagem: 'Conteúdo do anexo indisponível.' });
      }
      anexosParaEnvio.push({ id: aId, ...meta, conteudo });
    }
    if (!validarTetoTotalAnexos(anexosParaEnvio.map((a) => a.tamanhoBytes))) {
      return reply.status(400).send({ codigo: 'ANEXOS_ACIMA_25MB', mensagem: 'O total de anexos ultrapassa 25 MB.' });
    }

    // Valida permissão de envio + lê remetente, assinatura e config Resend
    const preparo = await deps.banco.comConta(s.conta_id, async (tx) => {
      const [perm] = await tx.consultar<{ pode: boolean }>(
        'SELECT mail.pode_enviar_caixa($1::uuid, $2::uuid) AS pode',
        [contaIdDono, caixaIdDono],
      );
      if (!perm?.pode) return { erro: 403 as const, mensagem: 'Você não tem permissão para enviar por esta caixa.' };

      const cfg = await lerConfigMotor(tx);
      if (!cfg?.api_key_cifrada) {
        return { erro: 503 as const, mensagem: 'Integração Resend não configurada no Superadmin.' };
      }

      let remetenteNome = s.nome;
      let remetenteEmail = s.email;
      let assinaturaTexto = '';
      let assinaturaHtml = '';
      if (contaIdDono) {
        const [ct] = await tx.consultar<{
          nome: string;
          email: string;
          assinatura_texto: string;
          assinatura_html?: string;
        }>(
          'SELECT nome, email, assinatura_texto, assinatura_html FROM mail.conta WHERE id = $1::uuid',
          [contaIdDono],
        );
        if (ct) {
          remetenteNome = ct.nome;
          remetenteEmail = ct.email;
          const temAssinaturaConta = Boolean(ct.assinatura_texto?.trim() || ct.assinatura_html?.trim());
          assinaturaTexto = temAssinaturaConta ? (ct.assinatura_texto || '') : cfg.assinatura_padrao_texto;
          assinaturaHtml = temAssinaturaConta ? (ct.assinatura_html || '') : cfg.assinatura_padrao_html;
        }
      } else if (caixaIdDono) {
        const [cx] = await tx.consultar<{
          nome: string;
          email: string;
          assinatura_nome: string;
          assinatura_texto: string;
          assinatura_html?: string;
        }>(
          'SELECT nome, email, assinatura_nome, assinatura_texto, assinatura_html FROM mail.caixa_compartilhada WHERE id = $1::uuid',
          [caixaIdDono],
        );
        if (cx) {
          remetenteNome = cx.assinatura_nome || cx.nome;
          remetenteEmail = cx.email;
          const temAssinaturaCaixa = Boolean(cx.assinatura_texto?.trim() || cx.assinatura_html?.trim());
          assinaturaTexto = temAssinaturaCaixa ? (cx.assinatura_texto || '') : cfg.assinatura_padrao_texto;
          assinaturaHtml = temAssinaturaCaixa ? (cx.assinatura_html || '') : cfg.assinatura_padrao_html;
        }
      }

      return { erro: null, cfg, remetenteNome, remetenteEmail, assinaturaTexto, assinaturaHtml };
    });

    if (preparo.erro === 403) return reply.status(403).send({ codigo: 'SEM_PERMISSAO', mensagem: preparo.mensagem });
    if (preparo.erro === 503) return reply.status(503).send({ codigo: 'RESEND_NAO_CONFIGURADO', mensagem: preparo.mensagem });

    const apiKey = decifrarSegredo(preparo.cfg.api_key_cifrada!, FINALIDADE_MAIL_RESEND_API_KEY);
    const dominioFallback = preparo.cfg.dominio || DOMINIO_MAIL_PADRAO;
    const arrobaIdx = preparo.remetenteEmail.lastIndexOf('@');
    const dominioRemetente =
      arrobaIdx > 0 && arrobaIdx < preparo.remetenteEmail.length - 1
        ? preparo.remetenteEmail.slice(arrobaIdx + 1).trim().toLowerCase()
        : dominioFallback;
    const messageId = `<${randomUUID()}@${dominioRemetente}>`;
    const corpoTextoFinal =
      preparo.assinaturaTexto && !d.corpo_texto.includes(preparo.assinaturaTexto)
        ? `${d.corpo_texto.trimEnd()}\n\n--\n${preparo.assinaturaTexto}`
        : d.corpo_texto;
    const htmlCorpoBruto = d.corpo_html?.trim()
      ? d.corpo_html
      : textoParaHtmlSeguro(preparo.assinaturaHtml?.trim() ? d.corpo_texto : corpoTextoFinal);
    const corpoSanitizado = sanitizarHtmlEmail(htmlCorpoBruto);
    const assinaturaHtmlSanitizada = preparo.assinaturaHtml?.trim()
      ? sanitizarHtmlEmail(preparo.assinaturaHtml)
      : null;
    const htmlFinalBanco = assinaturaHtmlSanitizada?.html
      ? `${corpoSanitizado.html}<div class="mx-assinatura">${assinaturaHtmlSanitizada.html}</div>`
      : corpoSanitizado.html || textoParaHtmlSeguro(corpoTextoFinal);
    const temImagemExterna = corpoSanitizado.temImagemExterna || Boolean(assinaturaHtmlSanitizada?.temImagemExterna);
    const paraResend = extrairImagensInlineParaCid(htmlFinalBanco);

    const fromHeader = preparo.remetenteNome
      ? `${preparo.remetenteNome} <${preparo.remetenteEmail}>`
      : preparo.remetenteEmail;

    const enviado = await resend.enviar({
      apiKey,
      from: fromHeader,
      to: d.para,
      cc: d.cc,
      bcc: d.cco,
      subject: d.assunto,
      text: corpoTextoFinal,
      html: paraResend.html,
      messageId,
      ...(d.in_reply_to ? { inReplyTo: d.in_reply_to } : {}),
      references: d.references,
      attachments: [
        ...anexosParaEnvio.map((a) => ({
          filename: a.nomeArquivo,
          contentBase64: a.conteudo.toString('base64'),
          contentType: a.mimeType,
        })),
        ...paraResend.anexosInline,
      ],
    });

    const salvo = await deps.banco.comConta(s.conta_id, async (tx) => {
      let threadId = d.thread_id ?? null;
      if (threadId) {
        await tx.consultar(
          `UPDATE mail.thread
              SET total_mensagens = total_mensagens + 1,
                  tem_anexo = tem_anexo OR $1,
                  ultimo_remetente_nome = $2,
                  ultimo_remetente_email = $3,
                  trecho = $4,
                  ultima_mensagem_em = now()
            WHERE id = $5::uuid`,
          [
            anexosParaEnvio.length > 0,
            preparo.remetenteNome,
            preparo.remetenteEmail,
            trechoDoTexto(corpoTextoFinal),
            threadId,
          ],
        );
      } else {
        const [t] = await tx.consultar<{ id: string }>(
          `INSERT INTO mail.thread (conta_id, caixa_compartilhada_id, assunto, assunto_normalizado, pasta, nao_lidas, total_mensagens, tem_anexo, ultimo_remetente_nome, ultimo_remetente_email, trecho)
           VALUES ($1::uuid, $2::uuid, $3, $4, 'enviados', 0, 1, $5, $6, $7, $8)
           RETURNING id`,
          [
            contaIdDono,
            caixaIdDono,
            d.assunto,
            normalizarAssunto(d.assunto),
            anexosParaEnvio.length > 0,
            preparo.remetenteNome,
            preparo.remetenteEmail,
            trechoDoTexto(corpoTextoFinal),
          ],
        );
        threadId = t!.id;
      }

      const [m] = await tx.consultar<{ id: string }>(
        `INSERT INTO mail.mensagem (
          thread_id, conta_id, caixa_compartilhada_id, direcao, message_id, in_reply_to, references_ids,
          resend_email_id, remetente_nome, remetente_email, para, cc, cco, assunto,
          corpo_texto, corpo_html_sanitizado, tem_imagem_externa, lida, enviada_por_conta_id
        )
        VALUES (
          $1::uuid, $2::uuid, $3::uuid, 'saida', $4, $5, $6::text[],
          $7, $8, $9, $10::jsonb, $11::jsonb, $12::jsonb, $13,
          $14, $15, $16, true, $17::uuid
        )
        RETURNING id`,
        [
          threadId,
          contaIdDono,
          caixaIdDono,
          messageId,
          d.in_reply_to ?? null,
          d.references,
          enviado.id,
          preparo.remetenteNome,
          preparo.remetenteEmail,
          JSON.stringify(d.para.map((email) => ({ nome: '', email }))),
          JSON.stringify(d.cc.map((email) => ({ nome: '', email }))),
          JSON.stringify(d.cco.map((email) => ({ nome: '', email }))),
          d.assunto,
          corpoTextoFinal,
          htmlFinalBanco,
          temImagemExterna,
          s.conta_id,
        ],
      );

      for (const a of anexosParaEnvio) {
        await tx.consultar(
          `INSERT INTO mail.anexo (mensagem_id, conta_id, caixa_compartilhada_id, nome_arquivo, mime_type, tamanho_bytes, chave_s3, sha256)
           VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6::bigint, $7, $8)`,
          [m!.id, contaIdDono, caixaIdDono, a.nomeArquivo, a.mimeType, a.tamanhoBytes, a.chaveS3, a.sha256],
        );
        anexosPendentes.delete(a.id);
      }

      if (d.rascunho_id) {
        await tx.consultar("UPDATE mail.mensagem SET deleted_at = now() WHERE id = $1::uuid AND direcao = 'rascunho'", [
          d.rascunho_id,
        ]);
      }

      await tx.consultar(
        `SELECT mail.registrar_evento_entrega($1, 'sent', NULL, $2, $3, $4, NULL, NULL, '{}'::jsonb, now())`,
        [enviado.id, preparo.remetenteEmail, d.para[0] ?? '', d.assunto],
      );

      return { thread_id: threadId, mensagem_id: m!.id, resend_email_id: enviado.id, message_id: messageId };
    });

    hubEventos.publicar(
      {
        contasIds: contaIdDono ? [contaIdDono] : [],
        caixasCompartilhadasIds: caixaIdDono ? [caixaIdDono] : [],
      },
      'enviado',
      agoraFn(),
    );

    return reply.status(201).header('cache-control', 'no-store').send(salvo);
  });

  // -------------------------------------------------------------------------------------------------------------
  // Webhook Inbound e Telemetria Resend (`POST /webhook/resend`) — Svix obrigatório!
  // -------------------------------------------------------------------------------------------------------------
  app.post('/webhook/resend', async (req, reply) => {
    const rawBody = (req as FastifyRequest & { rawBody?: Buffer }).rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}));

    // Lê segredo Svix cifrado do banco e verifica assinatura antes de qualquer escrita
    const cfg = await deps.banco.semConta((tx) => lerConfigMotor(tx));
    if (!cfg?.webhook_secret_cifrado || !deps.chaveMail) {
      return reply.status(503).send({ codigo: 'WEBHOOK_NAO_CONFIGURADO', mensagem: 'Segredo Svix não configurado.' });
    }

    const webhookSecret = decifrarSegredo(cfg.webhook_secret_cifrado, FINALIDADE_MAIL_RESEND_WEBHOOK);
    const svix = verificarAssinaturaSvix({
      secret: webhookSecret,
      rawBody,
      agoraMs: agoraFn().getTime(),
      cabecalhos: {
        svixId: req.headers['svix-id'] as string | undefined,
        svixTimestamp: req.headers['svix-timestamp'] as string | undefined,
        svixSignature: req.headers['svix-signature'] as string | undefined,
      },
    });
    if (!svix.valido) {
      return reply.status(401).send({ codigo: 'SVIX_INVALIDO', mensagem: 'Assinatura de webhook inválida.' });
    }

    const evento = (req.body ?? {}) as {
      type?: string;
      created_at?: string;
      data?: Record<string, unknown>;
    };
    const tipo = evento.type ?? '';
    const dados = evento.data ?? {};
    const emailId = String(dados.email_id ?? dados.id ?? '').trim();
    if (!emailId) return reply.status(200).send({ ok: true, ignorado: true });

    const mapaEventos: Record<string, 'sent' | 'delivered' | 'bounced' | 'complained' | 'received' | 'failed'> = {
      'email.sent': 'sent',
      'email.delivered': 'delivered',
      'email.bounced': 'bounced',
      'email.complained': 'complained',
      'email.received': 'received',
      'email.delivery_delayed': 'failed',
    };
    const tipoMapeado = mapaEventos[tipo];
    if (!tipoMapeado) return reply.status(200).send({ ok: true, ignorado: true });

    const remetente = typeof dados.from === 'string' ? extrairEmailRemetente(dados.from).email : '';
    const destinatarios = Array.isArray(dados.to) ? dados.to.filter((x): x is string => typeof x === 'string') : [];
    const assunto = typeof dados.subject === 'string' ? dados.subject : '';
    const bounce = (typeof dados.bounce === 'object' && dados.bounce !== null ? dados.bounce : {}) as {
      message?: string;
      type?: string;
    };

    const novoEvento = await deps.banco.semConta(async (tx) => {
      const [r] = await tx.consultar<{ inserido: boolean }>(
        'SELECT mail.registrar_evento_entrega($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::timestamptz) AS inserido',
        [
          emailId,
          tipoMapeado,
          svix.svixId,
          remetente,
          destinatarios[0] ?? '',
          assunto,
          bounce.type ?? null,
          bounce.message ?? null,
          JSON.stringify({ tipo_resend: tipo }),
          evento.created_at ?? agoraFn().toISOString(),
        ],
      );
      return r?.inserido === true;
    });

    if (tipo !== 'email.received') {
      if (novoEvento && remetente) {
        const alvosStatus = await deps.banco
          .semConta((tx) =>
            tx.consultar<{ conta_id: string | null; caixa_compartilhada_id: string | null }>(
              'SELECT conta_id, caixa_compartilhada_id FROM mail.resolver_destinatarios($1::text[])',
              [[remetente]],
            ),
          )
          .catch(() => []);
        const contasStatus = alvosStatus.map((a) => a.conta_id).filter((x): x is string => Boolean(x));
        const caixasStatus = alvosStatus.map((a) => a.caixa_compartilhada_id).filter((x): x is string => Boolean(x));
        if (contasStatus.length > 0 || caixasStatus.length > 0) {
          hubEventos.publicar({ contasIds: contasStatus, caixasCompartilhadasIds: caixasStatus }, 'atualizado', agoraFn());
        }
      }
      return reply.status(200).send({ ok: true, duplicado: !novoEvento });
    }

    // Hidratação completa do e-mail recebido via Resend Received Emails API + Attachments API
    if (!cfg.api_key_cifrada) {
      return reply.status(202).send({ ok: true, pendente_chave_api: true });
    }
    const apiKey = decifrarSegredo(cfg.api_key_cifrada, FINALIDADE_MAIL_RESEND_API_KEY);
    const recebido = await resend.obterRecebido(apiKey, emailId);
    const anexosBrutos = await resend.listarAnexosRecebidos(apiKey, emailId);

    const anexosValidados: Array<{
      nome_arquivo: string;
      mime_type: string;
      tamanho_bytes: number;
      chave_s3: string;
      sha256: string;
    }> = [];
    for (const a of anexosBrutos) {
      const v = validarAnexoMail({ nomeArquivo: a.filename, mimeType: a.contentType, conteudo: a.conteudo });
      if (!v.valido) continue;
      const chaveS3 = gerarChaveS3Anexo(agoraFn());
      await armazenamento.gravar({ chave: chaveS3, conteudo: a.conteudo, mimeType: v.mimeSeguro });
      anexosValidados.push({
        nome_arquivo: v.nomeSeguro,
        mime_type: v.mimeSeguro,
        tamanho_bytes: v.tamanhoBytes,
        chave_s3: chaveS3,
        sha256: v.sha256,
      });
    }

    const htmlLimpo = sanitizarHtmlEmail(recebido.html || textoParaHtmlSeguro(recebido.text));
    const rem = extrairEmailRemetente(recebido.from);
    const paraArr = parseEnderecosJson(recebido.to);
    const ccArr = parseEnderecosJson(recebido.cc);
    const todosDest = [...paraArr, ...ccArr].map((x) => x.email);

    const { resultados: entregas, alvos } = await deps.banco.semConta(async (tx) => {
      const destinos = await tx.consultar<{
        conta_id: string | null;
        caixa_compartilhada_id: string | null;
      }>('SELECT conta_id, caixa_compartilhada_id FROM mail.resolver_destinatarios($1::text[])', [todosDest]);

      const entregues = [];
      for (const alvo of destinos) {
        const [ent] = await tx.consultar<{ thread_id: string; mensagem_id: string; duplicada: boolean }>(
          `SELECT * FROM mail.entregar_mensagem_inbound(
            $1::uuid, $2::uuid, $3, $4, $5, $6::text[],
            $7, $8, $9::jsonb, $10::jsonb,
            $11, $12, $13, $14, $15::timestamptz, $16::jsonb
          )`,
          [
            alvo.conta_id,
            alvo.caixa_compartilhada_id,
            recebido.id,
            recebido.messageId,
            recebido.inReplyTo,
            recebido.references,
            rem.nome,
            rem.email,
            JSON.stringify(paraArr),
            JSON.stringify(ccArr),
            recebido.subject,
            recebido.text,
            htmlLimpo.html,
            htmlLimpo.temImagemExterna,
            recebido.createdAt,
            JSON.stringify(anexosValidados),
          ],
        );
        if (ent) entregues.push(ent);
      }
      return { resultados: entregues, alvos: destinos };
    });

    const contasAfetadas = alvos.map((a) => a.conta_id).filter((x): x is string => Boolean(x));
    const caixasAfetadas = alvos.map((a) => a.caixa_compartilhada_id).filter((x): x is string => Boolean(x));
    if (contasAfetadas.length > 0 || caixasAfetadas.length > 0) {
      hubEventos.publicar({ contasIds: contasAfetadas, caixasCompartilhadasIds: caixasAfetadas }, 'recebido', agoraFn());
    }

    return reply.status(200).send({ ok: true, entregas: entregas.length });
  });

  // -------------------------------------------------------------------------------------------------------------
  // Frontend PWA do Webmail (`GET /`, `/app.css`, `/app.js`, `/manifest.webmanifest`, `/sw.js`, `/icon.svg`)
  // -------------------------------------------------------------------------------------------------------------
  for (const [rota, meta] of Object.entries(ARQUIVOS_ESTATICOS)) {
    app.get(rota, async (_req, reply) => {
      const caminho = join(publicDir, meta.caminho);
      if (!existsSync(caminho)) {
        return reply.status(404).send({ codigo: 'NAO_ENCONTRADO', mensagem: 'Recurso não encontrado.' });
      }
      const conteudo = readFileSync(caminho);
      return reply
        .header('content-type', meta.mime)
        .header('cache-control', rota === '/' || rota === '/index.html' ? 'no-cache' : 'public, max-age=300')
        .send(conteudo);
    });
  }

  return app;
}
