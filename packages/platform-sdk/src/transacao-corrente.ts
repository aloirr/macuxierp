/**
 * Transação corrente do processo (ADR 0025 §5): as portas públicas sem `tx` na assinatura (a `PortaHierarquia` do core e o
 * `OuvinteUsuarioGravado` da projeção do vendedor) rodam na transação de tenant de quem as chamou. A apps/api põe a
 * transação aqui em volta do `executar` da rota do BKO e da etapa de tenant do portal (carga). Só Node
 * (`node:async_hooks`): por isso fica num subcaminho, fora do índice que o web importa.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import type { Banco, Transacao } from './banco';
import type { Outbox } from './eventos';

export interface TransacaoCorrente {
  tx: Transacao;
  tenant_id: string;
  /** Usuário da sessão (rota do BKO) ou `sistema` (etapa de tenant do portal). */
  ator: string;
  request_id: string;
  agora: Date;
  /** A outbox de quem abriu a transação (a da API nas rotas do BKO): o ouvinte publica nela. */
  outbox?: Outbox;
}

const armazem = new AsyncLocalStorage<TransacaoCorrente>();

export class SemTransacaoCorrente extends Error {
  override readonly name = 'SemTransacaoCorrente';
  constructor() {
    super('porta chamada fora de uma transação de tenant (a apps/api não envolveu a chamada)');
  }
}

/** Roda `fn` com `c` como transação corrente (aninha: vale a mais interna). */
export function naTransacao<R>(c: TransacaoCorrente, fn: () => Promise<R>): Promise<R> {
  return armazem.run(c, fn);
}

/** A transação corrente; fora de uma, erro de programação (500), nunca `ErroApi`. */
export function transacaoCorrente(): TransacaoCorrente {
  const c = armazem.getStore();
  if (!c) throw new SemTransacaoCorrente();
  return c;
}

/** `noTenant` das portas do core (`criarPortaHierarquia`): executa na transação corrente, sem abrir outra. */
export async function noTenantCorrente<T>(fn: (tx: Transacao) => Promise<T>): Promise<T> {
  return fn(transacaoCorrente().tx);
}

/** `comTenant` que põe a transação aberta como corrente (etapa de tenant do portal `/config`). */
export function bancoComTransacaoCorrente(banco: Pick<Banco, 'comTenant'>, o: { request_id: string; agora: Date }): Pick<Banco, 'comTenant'> {
  return {
    comTenant: (tenant_id, fn) =>
      banco.comTenant(tenant_id, (tx) => naTransacao({ tx, tenant_id, ator: 'sistema', request_id: o.request_id, agora: o.agora }, () => fn(tx))),
  };
}

