/**
 * Cliente Unix domain socket do controlador local `macuxi-erp-dbctl` (ADR 0028, RN-BD-02..04).
 * - Comunica-se exclusivamente por Unix socket (`/run/macuxi-erp-dbctl/erp.sock`), sem TCP, sem shell e sem Docker socket.
 * - Protocolo JSON fechado: uma linha JSON terminada em `\n`, com timeout configurável e limite de resposta.
 * - Qualquer erro de rede/socket é sanitizado contra vazamento de senhas ou connection strings (RN-BD-13).
 */
import { createConnection } from 'node:net';
import { sanitizarTextoSemSegredos } from '@macuxierp/platform-sdk';

const LIMITE_RESPOSTA_BYTES = 256 * 1024;
const TIMEOUT_PADRAO_MS = 15_000;

export class DbctlIndisponivelErro extends Error {
  readonly codigo = 'CONTROLADOR_INDISPONIVEL';
  constructor(mensagem = 'Controlador local macuxi-erp-dbctl indisponível neste ambiente.') {
    super(mensagem);
    this.name = 'DbctlIndisponivelErro';
  }
}

export interface OpcoesEnvioDbctl {
  timeoutMs?: number;
  segredos?: readonly (string | null | undefined)[];
}

export interface RespostaBrutaDbctl {
  ok: boolean;
  codigo?: string;
  motivo?: string;
  [chave: string]: unknown;
}

export interface ClienteDbctl {
  enviar(
    payload: Record<string, unknown>,
    opcoes?: OpcoesEnvioDbctl,
  ): Promise<RespostaBrutaDbctl>;
}

/** Implementação real sobre Unix domain socket (`node:net`). */
export class ClienteDbctlUnixSocket implements ClienteDbctl {
  constructor(private readonly caminhoSocket: string) {}

  enviar(
    payload: Record<string, unknown>,
    opcoes: OpcoesEnvioDbctl = {},
  ): Promise<RespostaBrutaDbctl> {
    const timeoutMs = opcoes.timeoutMs ?? TIMEOUT_PADRAO_MS;
    const segredos = opcoes.segredos ?? [];

    return new Promise<RespostaBrutaDbctl>((resolve, reject) => {
      let concluido = false;
      const chunks: Buffer[] = [];
      let total = 0;

      const finalizar = (erro: Error | null, resultado?: RespostaBrutaDbctl) => {
        if (concluido) return;
        concluido = true;
        clearTimeout(timer);
        if (!conn.destroyed) conn.destroy();
        if (erro) reject(erro);
        else resolve(resultado as RespostaBrutaDbctl);
      };

      const conn = createConnection(this.caminhoSocket);
      const timer = setTimeout(() => {
        finalizar(new DbctlIndisponivelErro('Tempo limite excedido na comunicação com o controlador macuxi-erp-dbctl.'));
      }, timeoutMs);

      conn.once('connect', () => {
        conn.write(`${JSON.stringify(payload)}\n`);
      });

      conn.on('data', (chunk: Buffer) => {
        total += chunk.length;
        if (total > LIMITE_RESPOSTA_BYTES) {
          finalizar(new DbctlIndisponivelErro('Resposta do controlador macuxi-erp-dbctl excedeu o limite permitido.'));
          return;
        }
        chunks.push(chunk);
        const buf = Buffer.concat(chunks);
        const nl = buf.indexOf(0x0a);
        if (nl === -1) return;
        const linha = buf.subarray(0, nl).toString('utf8');
        try {
          const parsed = JSON.parse(linha) as RespostaBrutaDbctl;
          finalizar(null, parsed);
        } catch {
          finalizar(new DbctlIndisponivelErro('Resposta inválida do controlador macuxi-erp-dbctl.'));
        }
      });

      conn.once('end', () => {
        if (concluido) return;
        const texto = Buffer.concat(chunks).toString('utf8').trim();
        if (!texto) {
          finalizar(new DbctlIndisponivelErro('Conexão encerrada sem resposta do controlador macuxi-erp-dbctl.'));
          return;
        }
        try {
          finalizar(null, JSON.parse(texto) as RespostaBrutaDbctl);
        } catch {
          finalizar(new DbctlIndisponivelErro('Resposta incompleta do controlador macuxi-erp-dbctl.'));
        }
      });

      conn.once('error', (err: NodeJS.ErrnoException) => {
        if (err.code === 'ENOENT' || err.code === 'ECONNREFUSED' || err.code === 'EACCES') {
          finalizar(new DbctlIndisponivelErro());
          return;
        }
        finalizar(
          new DbctlIndisponivelErro(
            sanitizarTextoSemSegredos(`Falha no controlador macuxi-erp-dbctl: ${err.code ?? 'erro de socket'}.`, segredos),
          ),
        );
      });
    });
  }
}

/** Cliente padrão quando nenhum socket está configurado (ambientes locais/teste sem controlador na VM). */
export const dbctlIndisponivel: ClienteDbctl = {
  enviar() {
    return Promise.reject(new DbctlIndisponivelErro());
  },
};

export function criarClienteDbctl(caminhoSocket: string | null | undefined): ClienteDbctl {
  if (!caminhoSocket || caminhoSocket.trim() === '') return dbctlIndisponivel;
  return new ClienteDbctlUnixSocket(caminhoSocket.trim());
}
