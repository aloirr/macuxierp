/**
 * Testes unitários da blindagem do `pg.Pool` (`criarPool` e `criarPoolComCredenciais` em `pg.ts`).
 *
 * Prova sem depender de PostgreSQL:
 * - configuração defensiva contra conexões TCP half-open e travamentos de pool (`keepAlive`, `keepAliveInitialDelayMillis`,
 *   `connectionTimeoutMillis`, `statement_timeout`, `query_timeout`, `idleTimeoutMillis`);
 * - listener `pool.on('error')` registrado e seguro (descarta erro sem derrubar o processo e sem vazar senha, host ou URI).
 */
import { describe, expect, it, vi } from 'vitest';
import { CONFIG_POOL_PG_PADRAO, criarPool, criarPoolComCredenciais } from './pg';

describe('blindagem do pg.Pool (criarPool e criarPoolComCredenciais)', () => {
  it('configura keepAlive, timeouts defensivos e listener error seguro em criarPool', async () => {
    const eventos: Array<{ pool: string; codigo: string }> = [];
    const pool = criarPool('macuxierp-api-teste', 10, {
      onErro: (info) => eventos.push(info),
    });
    try {
      const opts = pool.options;
      expect(opts.max).toBe(10);
      expect(opts.application_name).toBe('macuxierp-api-teste');
      expect(opts.keepAlive).toBe(true);
      expect(opts.keepAliveInitialDelayMillis).toBe(10_000);
      expect(opts.connectionTimeoutMillis).toBe(8_000);
      expect(opts.statement_timeout).toBe(30_000);
      expect(opts.query_timeout).toBe(30_000);
      expect(opts.idleTimeoutMillis).toBe(CONFIG_POOL_PG_PADRAO.idleTimeoutMillis);
      expect(pool.listenerCount('error')).toBeGreaterThanOrEqual(1);

      const erroComSegredo = Object.assign(
        new Error('connection failed: postgres://macuxierp_app:SenhaSuperSecreta#99@10.42.0.18:5432/macuxierp'),
        { code: 'ECONNRESET' },
      );
      expect(() => pool.emit('error', erroComSegredo, {} as never)).not.toThrow();
      expect(eventos).toEqual([{ pool: 'macuxierp-api-teste', codigo: 'ECONNRESET' }]);

      const erroCodigoInseguro = Object.assign(new Error('falha'), { code: 'postgres://u:SenhaSuperSecreta#99@h/db' });
      pool.emit('error', erroCodigoInseguro, {} as never);
      expect(eventos[1]).toEqual({ pool: 'macuxierp-api-teste', codigo: 'DESCONHECIDO' });
    } finally {
      await pool.end();
    }
  });

  it('configura keepAlive, timeouts defensivos e stderr seguro sem credenciais em criarPoolComCredenciais', async () => {
    const senha = 'SenhaConfigUltraSecreta#42';
    const escrito: string[] = [];
    const spyStderr = vi.spyOn(process.stderr, 'write').mockImplementation((chunk: unknown) => {
      escrito.push(String(chunk));
      return true;
    });

    const pool = criarPoolComCredenciais('macuxierp-api-config-teste', { user: 'macuxierp_config', password: senha }, 5);
    try {
      const opts = pool.options;
      expect(opts.max).toBe(5);
      expect(opts.application_name).toBe('macuxierp-api-config-teste');
      expect(opts.user).toBe('macuxierp_config');
      expect(opts.keepAlive).toBe(true);
      expect(opts.keepAliveInitialDelayMillis).toBe(10_000);
      expect(opts.connectionTimeoutMillis).toBe(8_000);
      expect(opts.statement_timeout).toBe(30_000);
      expect(opts.query_timeout).toBe(30_000);
      expect(pool.listenerCount('error')).toBeGreaterThanOrEqual(1);

      const erro = Object.assign(new Error(`terminating connection for ${senha} at 10.42.0.18`), { code: '57P01' });
      expect(() => pool.emit('error', erro, {} as never)).not.toThrow();

      const saida = escrito.join('');
      expect(saida).toContain('"evento":"pg_pool_erro"');
      expect(saida).toContain('"pool":"macuxierp-api-config-teste"');
      expect(saida).toContain('"codigo":"57P01"');
      expect(saida).not.toContain(senha);
      expect(saida).not.toContain('10.42.0.18');
    } finally {
      spyStderr.mockRestore();
      await pool.end();
    }
  });
});
