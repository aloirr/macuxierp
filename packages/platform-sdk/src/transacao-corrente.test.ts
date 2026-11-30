import { describe, expect, it } from 'vitest';
import type { Transacao } from './banco';
import { bancoComTransacaoCorrente, naTransacao, noTenantCorrente, SemTransacaoCorrente, transacaoCorrente } from './transacao-corrente';

const tx = (nome: string) => ({ nome }) as unknown as Transacao;
const AGORA = new Date('2026-11-30T20:00:00Z');
const TENANT = 'a0000000-0000-4000-8000-00000000000a';

describe('transação corrente (ADR 0025 §5)', () => {
  it('fora de uma transação, a porta falha como erro de programação', async () => {
    expect(() => transacaoCorrente()).toThrow(SemTransacaoCorrente);
    await expect(noTenantCorrente(async () => 1)).rejects.toThrow(SemTransacaoCorrente);
  });

  it('dentro, o noTenant usa a transação de quem chamou, inclusive depois de await; aninhada vale a mais interna', async () => {
    const externa = tx('externa');
    const interna = tx('interna');
    const visto = await naTransacao({ tx: externa, tenant_id: TENANT, ator: 'sistema', request_id: 'r1', agora: AGORA }, async () => {
      await Promise.resolve();
      const a = await noTenantCorrente(async (t) => t);
      const b = await naTransacao({ tx: interna, tenant_id: TENANT, ator: 'sistema', request_id: 'r2', agora: AGORA }, () => noTenantCorrente(async (t) => t));
      const c = await noTenantCorrente(async (t) => t);
      return [a, b, c];
    });
    expect(visto).toEqual([externa, interna, externa]);
    expect(() => transacaoCorrente()).toThrow(SemTransacaoCorrente);
  });

  it('bancoComTransacaoCorrente põe a transação aberta pelo comTenant como corrente, com autor sistema', async () => {
    const aberta = tx('aberta');
    const banco = bancoComTransacaoCorrente({ comTenant: async (_t, fn) => fn(aberta) }, { request_id: 'r3', agora: AGORA });
    const c = await banco.comTenant(TENANT, async (t) => ({ t, corrente: transacaoCorrente() }));
    expect(c.t).toBe(aberta);
    expect(c.corrente).toEqual({ tx: aberta, tenant_id: TENANT, ator: 'sistema', request_id: 'r3', agora: AGORA });
  });
});
