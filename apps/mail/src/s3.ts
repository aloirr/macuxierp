/**
 * Cliente enxuto de Object Storage S3 compatível com AWS Signature V4 (sem dependência externa, usando `node:crypto`).
 * Armazena anexos do Macuxi Mail sob o prefixo isolado `mail/anexos/{ano}/{mes}/{uuid}` (ADR 0029).
 */
import { createHash, createHmac, randomUUID } from 'node:crypto';

export interface ArmazenamentoAnexos {
  gravar(p: { chave: string; conteudo: Buffer; mimeType: string }): Promise<void>;
  ler(chave: string): Promise<Buffer | null>;
}

export interface ConfigS3Mail {
  endpoint: string;
  bucket: string;
  regiao: string;
  chaveId: string;
  segredo: string;
}

export function gerarChaveS3Anexo(agora: Date = new Date(), id: string = randomUUID()): string {
  const ano = String(agora.getUTCFullYear());
  const mes = String(agora.getUTCMonth() + 1).padStart(2, '0');
  return `mail/anexos/${ano}/${mes}/${id}`;
}

function sha256Hex(dados: Buffer | string): string {
  return createHash('sha256').update(dados).digest('hex');
}

function hmac(chave: Buffer | string, dados: string): Buffer {
  return createHmac('sha256', chave).update(dados, 'utf8').digest();
}

function assinarRequisicaoS3(p: {
  config: ConfigS3Mail;
  metodo: 'GET' | 'PUT';
  chave: string;
  corpoHash: string;
  contentType?: string;
  agora: Date;
}): { url: string; headers: Record<string, string> } {
  const base = p.config.endpoint.replace(/\/+$/, '');
  const caminhoCodificado = `/${encodeURIComponent(p.config.bucket)}/${p.chave.split('/').map(encodeURIComponent).join('/')}`;
  const urlObj = new URL(`${base}${caminhoCodificado}`);
  const iso = p.agora.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dataCurta = iso.slice(0, 8);

  const cabecalhosBase: Record<string, string> = {
    host: urlObj.host,
    'x-amz-content-sha256': p.corpoHash,
    'x-amz-date': iso,
  };
  if (p.contentType) cabecalhosBase['content-type'] = p.contentType;

  const chavesOrdenadas = Object.keys(cabecalhosBase).sort();
  const canonicalHeaders = chavesOrdenadas.map((k) => `${k}:${cabecalhosBase[k]!.trim()}\n`).join('');
  const signedHeaders = chavesOrdenadas.join(';');

  const canonicalRequest = [
    p.metodo,
    urlObj.pathname,
    '',
    canonicalHeaders,
    signedHeaders,
    p.corpoHash,
  ].join('\n');

  const scope = `${dataCurta}/${p.config.regiao}/s3/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', iso, scope, sha256Hex(canonicalRequest)].join('\n');

  const kDate = hmac(`AWS4${p.config.segredo}`, dataCurta);
  const kRegion = hmac(kDate, p.config.regiao);
  const kService = hmac(kRegion, 's3');
  const kSigning = hmac(kService, 'aws4_request');
  const signature = createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

  return {
    url: urlObj.toString(),
    headers: {
      ...cabecalhosBase,
      Authorization: `AWS4-HMAC-SHA256 Credential=${p.config.chaveId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    },
  };
}

export function criarArmazenamentoS3(config: ConfigS3Mail, fetchFn: typeof fetch = fetch): ArmazenamentoAnexos {
  return {
    async gravar({ chave, conteudo, mimeType }) {
      const req = assinarRequisicaoS3({
        config,
        metodo: 'PUT',
        chave,
        corpoHash: sha256Hex(conteudo),
        contentType: mimeType,
        agora: new Date(),
      });
      const res = await fetchFn(req.url, { method: 'PUT', headers: req.headers, body: new Uint8Array(conteudo) });
      if (!res.ok) throw new Error(`Falha ao gravar anexo no S3 (HTTP ${res.status})`);
    },
    async ler(chave) {
      const req = assinarRequisicaoS3({
        config,
        metodo: 'GET',
        chave,
        corpoHash: sha256Hex(''),
        agora: new Date(),
      });
      const res = await fetchFn(req.url, { method: 'GET', headers: req.headers });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`Falha ao ler anexo no S3 (HTTP ${res.status})`);
      return Buffer.from(await res.arrayBuffer());
    },
  };
}

/** Armazenamento em memória para testes e ambiente local sem bucket configurado. */
export function criarArmazenamentoMemoria(): ArmazenamentoAnexos & { itens: Map<string, Buffer> } {
  const itens = new Map<string, Buffer>();
  return {
    itens,
    async gravar({ chave, conteudo }) {
      itens.set(chave, Buffer.from(conteudo));
    },
    async ler(chave) {
      const v = itens.get(chave);
      return v ? Buffer.from(v) : null;
    },
  };
}
