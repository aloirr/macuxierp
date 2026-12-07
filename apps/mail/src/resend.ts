/**
 * Motor HTTP da API do Resend (envio, Received Emails API e Attachments API — ADR 0029).
 * Toda chamada recebe `fetchFn` injetável para testes determinísticos sem rede externa.
 */

export interface AnexoEnvioResend {
  filename: string;
  contentBase64: string;
  contentType?: string;
  contentId?: string;
}

export interface PayloadEnvioResend {
  apiKey: string;
  from: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  text: string;
  html: string;
  messageId: string;
  inReplyTo?: string;
  references?: string[];
  attachments?: AnexoEnvioResend[];
}

export interface EmailRecebidoResend {
  id: string;
  from: string;
  to: string[];
  cc: string[];
  subject: string;
  text: string;
  html: string;
  messageId: string | null;
  inReplyTo: string | null;
  references: string[];
  createdAt: string;
}

export interface AnexoRecebidoResend {
  filename: string;
  contentType: string;
  conteudo: Buffer;
}

export interface MotorResend {
  enviar(p: PayloadEnvioResend): Promise<{ id: string }>;
  obterRecebido(apiKey: string, emailId: string): Promise<EmailRecebidoResend>;
  listarAnexosRecebidos(apiKey: string, emailId: string): Promise<AnexoRecebidoResend[]>;
}

const BASE_RESEND = 'https://api.resend.com';

function normalizarListaEnderecos(v: unknown): string[] {
  if (Array.isArray(v)) return v.filter((x): x is string => typeof x === 'string' && x.trim() !== '');
  if (typeof v === 'string' && v.trim() !== '') return [v.trim()];
  return [];
}

function extrairHeader(headers: Record<string, unknown> | undefined, nome: string): string | null {
  if (!headers) return null;
  const alvo = nome.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === alvo && typeof v === 'string' && v.trim()) return v.trim();
  }
  return null;
}

export function criarMotorResend(fetchFn: typeof fetch = fetch): MotorResend {
  return {
    async enviar(p) {
      const headers: Record<string, string> = { 'Message-ID': p.messageId };
      if (p.inReplyTo) headers['In-Reply-To'] = p.inReplyTo;
      if (p.references && p.references.length > 0) headers.References = p.references.join(' ');

      const corpo: Record<string, unknown> = {
        from: p.from,
        to: p.to,
        subject: p.subject,
        text: p.text,
        html: p.html,
        headers,
      };
      if (p.cc && p.cc.length > 0) corpo.cc = p.cc;
      if (p.bcc && p.bcc.length > 0) corpo.bcc = p.bcc;
      if (p.attachments && p.attachments.length > 0) {
        corpo.attachments = p.attachments.map((a) => ({
          filename: a.filename,
          content: a.contentBase64,
          ...(a.contentType ? { content_type: a.contentType } : {}),
          ...(a.contentId ? { content_id: a.contentId } : {}),
        }));
      }

      const res = await fetchFn(`${BASE_RESEND}/emails`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${p.apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(corpo),
      });

      if (!res.ok) {
        throw new Error(`Resend recusou o envio (HTTP ${res.status})`);
      }
      const data = (await res.json()) as { id?: string };
      if (!data?.id) throw new Error('Resend não retornou o identificador do e-mail enviado');
      return { id: data.id };
    },

    async obterRecebido(apiKey, emailId) {
      const res = await fetchFn(`${BASE_RESEND}/emails/receiving/${encodeURIComponent(emailId)}`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
      });
      if (!res.ok) throw new Error(`Falha ao consultar Received Emails API do Resend (HTTP ${res.status})`);
      const d = (await res.json()) as Record<string, unknown>;
      const hdrs = (typeof d.headers === 'object' && d.headers !== null ? d.headers : undefined) as
        | Record<string, unknown>
        | undefined;
      const refsRaw = extrairHeader(hdrs, 'references') ?? (typeof d.references === 'string' ? d.references : '');
      const references = refsRaw
        .split(/\s+/)
        .map((s) => s.trim())
        .filter(Boolean);

      return {
        id: typeof d.id === 'string' ? d.id : emailId,
        from: typeof d.from === 'string' ? d.from : '',
        to: normalizarListaEnderecos(d.to),
        cc: normalizarListaEnderecos(d.cc),
        subject: typeof d.subject === 'string' ? d.subject : '(sem assunto)',
        text: typeof d.text === 'string' ? d.text : '',
        html: typeof d.html === 'string' ? d.html : '',
        messageId: extrairHeader(hdrs, 'message-id') ?? (typeof d.message_id === 'string' ? d.message_id : null),
        inReplyTo: extrairHeader(hdrs, 'in-reply-to') ?? (typeof d.in_reply_to === 'string' ? d.in_reply_to : null),
        references,
        createdAt: typeof d.created_at === 'string' ? d.created_at : new Date().toISOString(),
      };
    },

    async listarAnexosRecebidos(apiKey, emailId) {
      const res = await fetchFn(`${BASE_RESEND}/emails/receiving/${encodeURIComponent(emailId)}/attachments`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
      });
      if (res.status === 404) return [];
      if (!res.ok) throw new Error(`Falha ao listar anexos recebidos no Resend (HTTP ${res.status})`);
      const json = (await res.json()) as {
        data?: Array<{
          filename?: string;
          content_type?: string;
          download_url?: string;
          content?: string;
        }>;
      };
      const lista = Array.isArray(json?.data) ? json.data : [];
      const out: AnexoRecebidoResend[] = [];
      for (const item of lista) {
        const filename = item.filename?.trim() || 'anexo.bin';
        const contentType = item.content_type?.trim() || 'application/octet-stream';
        let conteudo: Buffer | null = null;
        if (typeof item.content === 'string' && item.content.length > 0) {
          conteudo = Buffer.from(item.content, 'base64');
        } else if (typeof item.download_url === 'string' && item.download_url.startsWith('https://')) {
          const dl = await fetchFn(item.download_url, { method: 'GET' });
          if (dl.ok) conteudo = Buffer.from(await dl.arrayBuffer());
        }
        if (conteudo) out.push({ filename, contentType, conteudo });
      }
      return out;
    },
  };
}
