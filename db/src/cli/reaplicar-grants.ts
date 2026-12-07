/**
 * pnpm --filter @macuxierp/db reaplicar-grants — reaplica todos os papéis e GRANTs pós-restore de forma idempotente
 * (MACUXI_PG_* ou PG*; banco em MACUXIERP_BANCO, padrão macuxierp). Roda como o admin do DBaaS (sem superusuário).
 */
import { reaplicarGrantsPosRestore } from '../grants.ts';
import { conexaoDoAmbiente } from '../psql.ts';

const conexao = conexaoDoAmbiente();
try {
  reaplicarGrantsPosRestore(conexao);
  console.log(`grants reaplicados com sucesso em ${conexao.banco}`);
} catch (e) {
  console.error(`[reaplicar-grants] ${(e as Error).message}`);
  process.exit(1);
}
