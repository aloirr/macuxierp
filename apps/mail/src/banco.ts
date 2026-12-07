/**
 * Pool PostgreSQL isolado do Macuxi Mail (papel `macuxierp_mail`, pool enxuto padrão 5, ADR 0029).
 * Toda requisição autenticada de webmail usa `comConta(contaId, fn)`, que abre transação e aplica
 * `SET LOCAL app.mail_conta_id = $1` (falha fechada na RLS).
 */
import { Pool, type PoolConfig } from 'pg';

export interface TxMail {
  consultar<T = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<T[]>;
}

export interface BancoMail {
  comConta<R>(contaId: string, fn: (tx: TxMail) => Promise<R>): Promise<R>;
  semConta<R>(fn: (tx: TxMail) => Promise<R>): Promise<R>;
  fechar(): Promise<void>;
}

export class BancoMailPg implements BancoMail {
  private readonly pool: Pool;

  constructor(config?: PoolConfig) {
    this.pool = new Pool({
      max: Number(process.env.MACUXIERP_MAIL_PG_POOL ?? 5),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10_000,
      query_timeout: 15_000,
      application_name: 'macuxierp-mail',
      ...config,
    });
    this.pool.on('error', () => {
      // descarta conexão ociosa morta sem derrubar processo nem vazar segredo
    });
  }

  async comConta<R>(contaId: string, fn: (tx: TxMail) => Promise<R>): Promise<R> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.mail_conta_id', $1, true)", [contaId]);
      const tx: TxMail = {
        async consultar<T = Record<string, unknown>>(sql: string, params: readonly unknown[] = []) {
          const r = await client.query(sql, params as unknown[]);
          return r.rows as T[];
        },
      };
      const resultado = await fn(tx);
      await client.query('COMMIT');
      return resultado;
    } catch (erro) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw erro;
    } finally {
      client.release();
    }
  }

  async semConta<R>(fn: (tx: TxMail) => Promise<R>): Promise<R> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const tx: TxMail = {
        async consultar<T = Record<string, unknown>>(sql: string, params: readonly unknown[] = []) {
          const r = await client.query(sql, params as unknown[]);
          return r.rows as T[];
        },
      };
      const resultado = await fn(tx);
      await client.query('COMMIT');
      return resultado;
    } catch (erro) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw erro;
    } finally {
      client.release();
    }
  }

  async fechar(): Promise<void> {
    await this.pool.end();
  }
}
