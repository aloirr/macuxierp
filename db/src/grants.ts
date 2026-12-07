/**
 * Rotina oficial idempotente de reaplicação de GRANTs e papéis pós-restore (BD-02).
 *
 * Usada após `pg_restore --no-owner --no-privileges` (quando `controle.migracao` já contém todas as migrações
 * aplicadas e o `migrar()` não reexecuta as migrações antigas) ou durante o preparo do banco.
 * Roda como o admin do DBaaS (CREATEDB + CREATEROLE, sem SUPERUSER), 100% reexecutável.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { TRAVA_MIGRACAO } from './comum.ts';
import { type Conexao, rodarScript } from './psql.ts';

export const CAMINHO_SQL_GRANTS_POS_RESTORE = fileURLToPath(
  new URL('../sql/reaplicar-grants-pos-restore.sql', import.meta.url),
);

/** Lê o conteúdo oficial do SQL idempotente de reaplicação de GRANTs pós-restore. */
export function lerSqlGrantsPosRestore(): string {
  return readFileSync(CAMINHO_SQL_GRANTS_POS_RESTORE, 'utf8');
}

/**
 * Reaplica todos os papéis, GRANTs de banco/schema/tabela/coluna/sequência/função e revoga acessos indevidos
 * de PUBLIC numa única transação, com proteção contra concorrência em `pg_authid` / `pg_database`.
 */
export function reaplicarGrantsPosRestore(c: Conexao): void {
  const sql = `SELECT pg_advisory_xact_lock(${TRAVA_MIGRACAO});\n${lerSqlGrantsPosRestore()}`;
  for (let tentativa = 1; tentativa <= 4; tentativa += 1) {
    try {
      rodarScript(c, sql, { transacao: true });
      return;
    } catch (erro) {
      const msg = erro instanceof Error ? erro.message : String(erro);
      if (tentativa < 4 && msg.includes('tuple concurrently updated')) {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 150 * tentativa);
        continue;
      }
      throw erro;
    }
  }
}
