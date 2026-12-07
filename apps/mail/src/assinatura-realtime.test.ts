/**
 * Testes automatizados de assinatura editável no Webmail (`PUT /api/mail/assinatura`),
 * cabeçalho `Cache-Control: no-store` em `/api/mail/*` e tempo real via SSE (`GET /api/mail/eventos` + `HubEventosMail`).
 */
import http from 'node:http';
import { describe, expect, it, vi } from 'vitest';
import {
  AAD_MAIL_RESEND,
  cifrarCampo,
  COOKIE_MAIL,
  derivarSubchave,
  FINALIDADE_MAIL_RESEND_API_KEY,
  FINALIDADE_MAIL_RESEND_WEBHOOK,
} from '@macuxierp/platform-sdk';
import type { BancoMail } from './banco';
import { HubEventosMail } from './eventos-realtime';
import { criarServidorMail } from './servidor';
import { assinarSvix } from './svix';

const CHAVE_MAIL = Buffer.from('c'.repeat(64), 'hex');
const WH_SECRET = 'whsec_' + Buffer.from('segredo-webhook-sse-teste-32bytes!!!').toString('base64');
const API_KEY = 're_chave_ficticia_sse_1234';
const PNG_1PX_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

interface FluxoSseAberto {
  status: number;
  headers: http.IncomingHttpHeaders;
  lerAte(trecho: string, timeoutMs?: number): Promise<string>;
  fechar(): Promise<void>;
}

function abrirFluxoSse(porta: number, cookieHeader: string): Promise<FluxoSseAberto> {
  return new Promise((resolve, reject) => {
    const req = http.get(
      {
        host: '127.0.0.1',
        port: porta,
        path: '/api/mail/eventos',
        headers: { cookie: cookieHeader },
      },
      (res) => {
        let buffer = '';
        const esperas: Array<{ trecho: string; done: (buf: string) => void }> = [];

        res.setEncoding('utf8');
        res.on('data', (chunk: string) => {
          buffer += chunk;
          for (let i = esperas.length - 1; i >= 0; i--) {
            const e = esperas[i]!;
            if (buffer.includes(e.trecho)) {
              esperas.splice(i, 1);
              e.done(buffer);
            }
          }
        });

        resolve({
          status: res.statusCode ?? 0,
          headers: res.headers,
          lerAte(trecho: string, timeoutMs = 3_000) {
            if (buffer.includes(trecho)) return Promise.resolve(buffer);
            return new Promise<string>((resEsp, rejEsp) => {
              const timer = setTimeout(() => {
                rejEsp(new Error(`Timeout aguardando "${trecho}" no SSE. Recebido:\n${buffer}`));
              }, timeoutMs);
              esperas.push({
                trecho,
                done: (b) => {
                  clearTimeout(timer);
                  resEsp(b);
                },
              });
            });
          },
          fechar() {
            return new Promise<void>((resFechar) => {
              res.once('close', () => resFechar());
              req.destroy();
              res.destroy();
              setTimeout(resFechar, 40);
            });
          },
        });
      },
    );
    req.on('error', reject);
  });
}

describe('PUT /api/mail/assinatura — edição de assinatura no Webmail e Cache-Control: no-store', () => {
  it('bloqueia com 403 TROCA_SENHA_OBRIGATORIA quando deve_trocar_senha=true, atualiza texto+imagem sanitizada, reflete em /caixas e vai no envio', async () => {
    const contaId = '11111111-1111-4111-8111-111111111111';
    const cookieOk = `${COOKIE_MAIL}=${'b'.repeat(64)}`;
    const apiCifrada = cifrarCampo({
      chave: derivarSubchave(CHAVE_MAIL, FINALIDADE_MAIL_RESEND_API_KEY),
      tenantId: AAD_MAIL_RESEND,
      claro: API_KEY,
    });

    let deveTrocarSenha = true;
    let assinaturaTextoBanco = '';
    let assinaturaHtmlBanco = '';
    let contaIdRlsUsado = '';

    const bancoFake: BancoMail = {
      async comConta(cId, fn) {
        contaIdRlsUsado = cId;
        return fn({
          async consultar<T = Record<string, unknown>>(sql: string, params: readonly unknown[] = []) {
            if (sql.includes('UPDATE mail.conta SET assinatura_texto')) {
              expect(sql).toContain('updated_at = now()');
              assinaturaTextoBanco = String(params[0] ?? '');
              assinaturaHtmlBanco = String(params[1] ?? '');
              expect(params[2]).toBe(contaId);
              return [] as T[];
            }
            if (sql.includes('FROM mail.conta WHERE id')) {
              return [{
                id: contaId,
                nome: 'Ana Lima',
                email: 'ana@macuxifdv.com.br',
                assinatura_texto: assinaturaTextoBanco,
                assinatura_html: assinaturaHtmlBanco,
              }] as unknown as T[];
            }
            if (sql.includes('ler_config_ativa_motor')) {
              return [{
                dominio: 'macuxifdv.com.br',
                api_key_cifrada: apiCifrada,
                webhook_secret_cifrado: null,
                assinatura_padrao_texto: 'Padrão Global',
                assinatura_padrao_html: '<p>Padrão Global</p>',
              }] as unknown as T[];
            }
            if (sql.includes('pode_enviar_caixa')) return [{ pode: true }] as unknown as T[];
            if (sql.includes('INSERT INTO mail.thread')) return [{ id: '33333333-3333-4333-8333-333333333333' }] as unknown as T[];
            if (sql.includes('INSERT INTO mail.mensagem')) return [{ id: '44444444-4444-4444-8444-444444444444' }] as unknown as T[];
            return [] as T[];
          },
        });
      },
      async semConta(fn) {
        return fn({
          async consultar<T = Record<string, unknown>>(sql: string) {
            if (sql.includes('sessao_por_token')) {
              return [{
                sessao_id: '99999999-9999-4999-8999-999999999992',
                conta_id: contaId,
                nome: 'Ana Lima',
                email: 'ana@macuxifdv.com.br',
                deve_trocar_senha: deveTrocarSenha,
                totp_ativo: false,
                totp_pendente: false,
                segundo_fator_pendente: false,
                expira_em: '2026-12-08T00:00:00.000Z',
              }] as unknown as T[];
            }
            return [] as T[];
          },
        });
      },
      async fechar() {},
    };

    const resendMock = {
      enviar: vi.fn().mockResolvedValue({ id: 're_ass_1' }),
      obterRecebido: vi.fn(),
      listarAnexosRecebidos: vi.fn(),
    };

    const app = criarServidorMail({
      banco: bancoFake,
      chaveMail: CHAVE_MAIL,
      resend: resendMock,
      cookieSeguro: false,
    });

    // 1) Sem autenticação -> 401 com Cache-Control: no-store
    const semAuth = await app.inject({
      method: 'PUT',
      url: '/api/mail/assinatura',
      payload: { assinatura_texto: 'Teste' },
    });
    expect(semAuth.statusCode).toBe(401);
    expect(semAuth.headers['cache-control']).toBe('no-store');

    // 2) Com deve_trocar_senha = true -> 403 TROCA_SENHA_OBRIGATORIA
    const bloq = await app.inject({
      method: 'PUT',
      url: '/api/mail/assinatura',
      headers: { cookie: cookieOk },
      payload: { assinatura_texto: 'Ana Lima' },
    });
    expect(bloq.statusCode).toBe(403);
    expect(bloq.json()).toMatchObject({ codigo: 'TROCA_SENHA_OBRIGATORIA' });
    expect(bloq.headers['cache-control']).toBe('no-store');

    // 3) Após troca de senha -> valida limites (texto > 4000 retorna 400)
    deveTrocarSenha = false;
    const textoLongo = await app.inject({
      method: 'PUT',
      url: '/api/mail/assinatura',
      headers: { cookie: cookieOk },
      payload: { assinatura_texto: 'x'.repeat(4_001) },
    });
    expect(textoLongo.statusCode).toBe(400);

    // 4) Atualiza texto + imagem data URI e sanitiza HTML malicioso (<script>, onclick, javascript:)
    const htmlPerigoso =
      `<p onclick="alert(1)">Ana Lima<br>Comercial · Macuxi</p>` +
      `<script>fetch('https://atacante.invalid')</script>` +
      `<a href="javascript:alert(2)">X</a>` +
      `<img src="data:image/png;base64,${PNG_1PX_BASE64}" alt="Logo" onerror="alert(3)" style="max-width:360px;height:auto">`;

    const salvo = await app.inject({
      method: 'PUT',
      url: '/api/mail/assinatura',
      headers: { cookie: cookieOk },
      payload: {
        assinatura_texto: '  Ana Lima\nComercial · Macuxi  ',
        assinatura_html: htmlPerigoso,
      },
    });
    expect(salvo.statusCode).toBe(200);
    expect(salvo.headers['cache-control']).toBe('no-store');
    expect(contaIdRlsUsado).toBe(contaId);
    const bodySalvo = salvo.json() as { ok: boolean; assinatura_texto: string; assinatura_html: string };
    expect(bodySalvo.ok).toBe(true);
    expect(bodySalvo.assinatura_texto).toBe('Ana Lima\nComercial · Macuxi');
    expect(bodySalvo.assinatura_html).toContain(`data:image/png;base64,${PNG_1PX_BASE64}`);
    expect(bodySalvo.assinatura_html).not.toMatch(/<script/i);
    expect(bodySalvo.assinatura_html).not.toMatch(/onclick|onerror|javascript:/i);

    // 5) GET /api/mail/caixas reflete imediatamente a nova assinatura
    const caixas = await app.inject({
      method: 'GET',
      url: '/api/mail/caixas',
      headers: { cookie: cookieOk },
    });
    expect(caixas.statusCode).toBe(200);
    expect(caixas.headers['cache-control']).toBe('no-store');
    const pessoal = (caixas.json() as { caixas: Array<{ tipo: string; assinatura_texto: string; assinatura_html: string }> }).caixas[0]!;
    expect(pessoal.assinatura_texto).toBe('Ana Lima\nComercial · Macuxi');
    expect(pessoal.assinatura_html).toContain(`data:image/png;base64,${PNG_1PX_BASE64}`);

    // 6) GET /api/mail/threads devolve Cache-Control: no-store
    const threads = await app.inject({
      method: 'GET',
      url: `/api/mail/threads?caixa_tipo=pessoal&caixa_id=${contaId}&pasta=enviados`,
      headers: { cookie: cookieOk },
    });
    expect(threads.statusCode).toBe(200);
    expect(threads.headers['cache-control']).toBe('no-store');

    // 7) POST /api/mail/enviar anexa a nova assinatura (texto + imagem convertida em CID no Resend)
    const envio = await app.inject({
      method: 'POST',
      url: '/api/mail/enviar',
      headers: { cookie: cookieOk },
      payload: {
        de_caixa_tipo: 'pessoal',
        de_caixa_id: contaId,
        para: ['cliente@exemplo.invalid'],
        assunto: 'Retorno comercial',
        corpo_texto: 'Bom dia!',
      },
    });
    expect(envio.statusCode).toBe(201);
    const enviadoPayload = resendMock.enviar.mock.calls[0]![0] as {
      text: string;
      html: string;
      attachments: Array<{ contentId?: string; contentBase64: string }>;
    };
    expect(enviadoPayload.text).toContain('Ana Lima\nComercial · Macuxi');
    expect(enviadoPayload.html).toContain('src="cid:mx-assinatura-1"');
    expect(enviadoPayload.attachments[0]).toMatchObject({
      contentId: 'mx-assinatura-1',
      contentBase64: PNG_1PX_BASE64,
    });

    await app.close();
  });
});

describe('HubEventosMail e SSE GET /api/mail/eventos — tempo real autenticado', () => {
  it('HubEventosMail deduplica entrega, aplica limite por conta e remove ouvintes no cancelamento', () => {
    const hub = new HubEventosMail({ maxOuvintesPorConta: 2 });
    const recebidosA: string[] = [];
    const recebidosB: string[] = [];
    const evictadoA = vi.fn();

    const cancelA = hub.inscrever('conta-1', ['cx-1'], (ev) => recebidosA.push(ev.motivo), evictadoA);
    const cancelB = hub.inscrever('conta-1', ['cx-1'], (ev) => recebidosB.push(ev.motivo));
    expect(hub.totalOuvintes()).toBe(2);

    // Publicando para conta-1 E cx-1 ao mesmo tempo não duplica entrega para o mesmo ouvinte
    const n = hub.publicar({ contasIds: ['conta-1'], caixasCompartilhadasIds: ['cx-1'] }, 'recebido');
    expect(n).toBe(2);
    expect(recebidosA).toEqual(['recebido']);
    expect(recebidosB).toEqual(['recebido']);

    // Terceira conexão da mesma conta evicta a mais antiga (A)
    const cancelC = hub.inscrever('conta-1', [], () => undefined);
    expect(evictadoA).toHaveBeenCalledTimes(1);
    expect(hub.totalOuvintes()).toBe(2);

    cancelA();
    cancelB();
    cancelC();
    expect(hub.totalOuvintes()).toBe(0);
  });

  it('GET /api/mail/eventos exige auth, emite atualizar ao enviar e receber e encerra limpando ouvintes', async () => {
    const contaId = '11111111-1111-4111-8111-111111111111';
    const caixaCompId = '22222222-2222-4222-8222-222222222222';
    const threadId = '33333333-3333-4333-8333-333333333333';
    const cookieOk = `${COOKIE_MAIL}=${'f'.repeat(64)}`;
    const agoraFixo = new Date('2026-12-06T22:00:00.000Z');

    const whCifrado = cifrarCampo({
      chave: derivarSubchave(CHAVE_MAIL, FINALIDADE_MAIL_RESEND_WEBHOOK),
      tenantId: AAD_MAIL_RESEND,
      claro: WH_SECRET,
    });
    const apiCifrada = cifrarCampo({
      chave: derivarSubchave(CHAVE_MAIL, FINALIDADE_MAIL_RESEND_API_KEY),
      tenantId: AAD_MAIL_RESEND,
      claro: API_KEY,
    });

    const bancoFake: BancoMail = {
      async comConta(_c, fn) {
        return fn({
          async consultar<T = Record<string, unknown>>(sql: string) {
            if (sql.includes('FROM mail.caixa_compartilhada cx')) {
              return [{ id: caixaCompId }] as unknown as T[];
            }
            if (sql.includes('pode_enviar_caixa')) return [{ pode: true }] as unknown as T[];
            if (sql.includes('ler_config_ativa_motor')) {
              return [{
                dominio: 'macuxifdv.com.br',
                api_key_cifrada: apiCifrada,
                webhook_secret_cifrado: whCifrado,
                assinatura_padrao_texto: '',
                assinatura_padrao_html: '',
              }] as unknown as T[];
            }
            if (sql.includes('FROM mail.conta WHERE id')) {
              return [{ nome: 'Ana Lima', email: 'ana@macuxifdv.com.br', assinatura_texto: '', assinatura_html: '' }] as unknown as T[];
            }
            if (sql.includes('INSERT INTO mail.thread')) return [{ id: threadId }] as unknown as T[];
            if (sql.includes('INSERT INTO mail.mensagem')) return [{ id: '44444444-4444-4444-8444-444444444444' }] as unknown as T[];
            if (sql.includes('SELECT id, conta_id, caixa_compartilhada_id FROM mail.thread')) {
              return [{ id: threadId, conta_id: contaId, caixa_compartilhada_id: null }] as unknown as T[];
            }
            return [] as T[];
          },
        });
      },
      async semConta(fn) {
        return fn({
          async consultar<T = Record<string, unknown>>(sql: string) {
            if (sql.includes('sessao_por_token')) {
              return [{
                sessao_id: '99999999-9999-4999-8999-999999999993',
                conta_id: contaId,
                nome: 'Ana Lima',
                email: 'ana@macuxifdv.com.br',
                deve_trocar_senha: false,
                totp_ativo: false,
                totp_pendente: false,
                segundo_fator_pendente: false,
                expira_em: '2026-12-08T00:00:00.000Z',
              }] as unknown as T[];
            }
            if (sql.includes('ler_config_ativa_motor')) {
              return [{
                dominio: 'macuxifdv.com.br',
                api_key_cifrada: apiCifrada,
                webhook_secret_cifrado: whCifrado,
                assinatura_padrao_texto: '',
                assinatura_padrao_html: '',
              }] as unknown as T[];
            }
            if (sql.includes('registrar_evento_entrega')) return [{ inserido: true }] as unknown as T[];
            if (sql.includes('resolver_destinatarios')) {
              return [{ conta_id: null, caixa_compartilhada_id: caixaCompId }] as unknown as T[];
            }
            if (sql.includes('entregar_mensagem_inbound')) {
              return [{ thread_id: threadId, mensagem_id: '55555555-5555-4555-8555-555555555555', duplicada: false }] as unknown as T[];
            }
            return [] as T[];
          },
        });
      },
      async fechar() {},
    };

    const resendMock = {
      enviar: vi.fn().mockResolvedValue({ id: 're_sse_out' }),
      obterRecebido: vi.fn().mockResolvedValue({
        id: 're_sse_in',
        from: 'Cliente <cliente@exemplo.invalid>',
        to: ['suporte@macuxifdv.com.br'],
        cc: [],
        subject: 'Novo chamado',
        text: 'Preciso de suporte.',
        html: '<p>Preciso de suporte.</p>',
        messageId: '<m-in@exemplo.invalid>',
        inReplyTo: null,
        references: [],
        createdAt: agoraFixo.toISOString(),
      }),
      listarAnexosRecebidos: vi.fn().mockResolvedValue([]),
    };

    const hubEventos = new HubEventosMail();
    const app = criarServidorMail({
      banco: bancoFake,
      chaveMail: CHAVE_MAIL,
      resend: resendMock,
      hubEventos,
      heartbeatSseMs: 120,
      cookieSeguro: false,
      agora: () => agoraFixo,
    });

    // 1) Sem cookie -> 401
    const semAuth = await app.inject({ method: 'GET', url: '/api/mail/eventos' });
    expect(semAuth.statusCode).toBe(401);

    // 2) Conecta SSE autenticado via HTTP real em porta efêmera
    const endereco = await app.listen({ host: '127.0.0.1', port: 0 });
    const porta = Number(new URL(endereco).port);
    const sse = await abrirFluxoSse(porta, cookieOk);

    expect(sse.status).toBe(200);
    expect(String(sse.headers['content-type'])).toContain('text/event-stream');
    expect(sse.headers['cache-control']).toBe('no-cache, no-transform');
    expect(sse.headers['x-accel-buffering']).toBe('no');

    await sse.lerAte('event: conectado');
    expect(hubEventos.totalOuvintes()).toBe(1);

    // 3) Heartbeat `: ping` chega automaticamente
    await sse.lerAte(': ping');

    // 4) POST /api/mail/enviar emite `event: atualizar` com `motivo: "enviado"`
    const envio = await app.inject({
      method: 'POST',
      url: '/api/mail/enviar',
      headers: { cookie: cookieOk },
      payload: {
        de_caixa_tipo: 'pessoal',
        de_caixa_id: contaId,
        para: ['cliente@exemplo.invalid'],
        assunto: 'Envio tempo real',
        corpo_texto: 'Testando SSE.',
      },
    });
    expect(envio.statusCode).toBe(201);
    const bufEnviado = await sse.lerAte('"motivo":"enviado"');
    expect(bufEnviado).toContain('event: atualizar');

    // 5) POST /webhook/resend (inbound em caixa compartilhada) emite `motivo: "recebido"`
    const corpoWh = JSON.stringify({
      type: 'email.received',
      data: { email_id: 're_sse_in', from: 'cliente@exemplo.invalid', to: ['suporte@macuxifdv.com.br'] },
    });
    const ts = String(Math.floor(agoraFixo.getTime() / 1000));
    const sig = assinarSvix({ secret: WH_SECRET, svixId: 'msg_sse_1', svixTimestamp: ts, rawBody: corpoWh });
    const wh = await app.inject({
      method: 'POST',
      url: '/webhook/resend',
      headers: {
        'content-type': 'application/json',
        'svix-id': 'msg_sse_1',
        'svix-timestamp': ts,
        'svix-signature': sig,
      },
      payload: corpoWh,
    });
    expect(wh.statusCode).toBe(200);
    await sse.lerAte('"motivo":"recebido"');

    // 6) PATCH /api/mail/threads/:id emite `motivo: "atualizado"`
    const patch = await app.inject({
      method: 'PATCH',
      url: `/api/mail/threads/${threadId}`,
      headers: { cookie: cookieOk },
      payload: { pasta: 'arquivados' },
    });
    expect(patch.statusCode).toBe(200);
    await sse.lerAte('"motivo":"atualizado"');

    // 7) Fechamento do cliente limpa o ouvinte no hub sem leak
    await sse.fechar();
    await new Promise((r) => setTimeout(r, 60));
    expect(hubEventos.totalOuvintes()).toBe(0);

    await app.close();
  });
});
