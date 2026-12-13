/**
 * Dublês para testes de unidade (`@macuxierp/platform-sdk/testes`): banco sem PostgreSQL, relógio fixo e
 * adaptadores de outbox e auditoria em memória. Não entram no código de produção.
 */
import type { DestinoAuditoria, RegistroAuditoria } from './auditoria';
import type { Banco, Relogio, Transacao } from './banco';
import type { EnvelopeEvento, Outbox } from './eventos';
import type { ChaveIdempotencia, ConclusaoIdempotencia, RegistroIdempotencia, RepositorioIdempotencia, ReservaIdempotencia } from './idempotencia';
import { executarPlataformaPorEtapa, executarPlataformaSemTransacao, type DadosAuditoriaPlataforma, type RotaPlataforma, type SessaoPlataforma } from './plataforma-rotas';
import type { EntradaChamada, RespostaRota } from './rotas';
import type { FilaDeTrabalhos, PedidoTrabalho } from './trabalhos';

/**
 * Troca NBSP (U+00A0) e espaço estreito (U+202F), que o `formatarCentavos` e o Intl pt-BR geram, por espaço comum,
 * para comparar texto de tela em teste (RD-0705). `null` e `undefined` voltam como estão.
 */
export function semEspacoDuro<T extends string | null | undefined>(s: T): T {
  return (typeof s === 'string' ? s.replace(/[\u00a0\u202f]/g, ' ') : s) as T;
}

/** Transação de mentira: guarda o tenant e recusa SQL (o teste usa os repositórios em memória). */
export interface TransacaoMemoria extends Transacao {
  readonly tenantId: string | null;
}

export class BancoMemoria implements Banco {
  readonly aberturas: (string | null)[] = [];
  disponivel = true;

  private tx(tenantId: string | null): TransacaoMemoria {
    return {
      tenantId,
      consultar: async () => {
        throw new Error('BancoMemoria não executa SQL: use os repositórios em memória');
      },
    };
  }

  async comTenant<R>(tenantId: string, fn: (tx: Transacao) => Promise<R>): Promise<R> {
    this.aberturas.push(tenantId);
    return fn(this.tx(tenantId));
  }

  async semTenant<R>(fn: (tx: Transacao) => Promise<R>): Promise<R> {
    this.aberturas.push(null);
    return fn(this.tx(null));
  }

  async ping(): Promise<boolean> {
    return this.disponivel;
  }
}

export function tenantDaTx(tx: Transacao): string | null {
  return (tx as TransacaoMemoria).tenantId ?? null;
}

export class RelogioFixo implements Relogio {
  constructor(private instante: Date) {}
  agora(): Date {
    return new Date(this.instante.getTime());
  }
  avancar(ms: number): void {
    this.instante = new Date(this.instante.getTime() + ms);
  }
}

export class OutboxMemoria implements Outbox {
  readonly eventos: EnvelopeEvento[] = [];
  async gravar(_tx: Transacao, evento: EnvelopeEvento): Promise<number> {
    const versao = this.eventos.filter((e) => e.tenant_id === evento.tenant_id && e.agregado_id === evento.agregado_id).length + 1;
    this.eventos.push({ ...evento, versao });
    return versao;
  }
  async gravarEmLote(tx: Transacao, eventos: readonly EnvelopeEvento[]): Promise<number[]> {
    const versoes: number[] = [];
    for (const evento of eventos) versoes.push(await this.gravar(tx, evento));
    return versoes;
  }
}

export class AuditoriaMemoria implements DestinoAuditoria {
  readonly registros: RegistroAuditoria[] = [];
  async inserir(_tx: Transacao, registro: RegistroAuditoria): Promise<void> {
    this.registros.push(registro);
  }
}

export class FilaDeTrabalhosMemoria implements FilaDeTrabalhos {
  readonly pedidos: (PedidoTrabalho & { id: string })[] = [];
  async enfileirar(_tx: Transacao, pedido: PedidoTrabalho): Promise<{ id: string }> {
    const repetido = pedido.external_id
      ? this.pedidos.find((p) => p.tenant_id === pedido.tenant_id && p.tipo === pedido.tipo && p.external_id === pedido.external_id)
      : undefined;
    if (repetido) return { id: repetido.id };
    const id = `00000000-0000-4000-8000-${String(this.pedidos.length + 1).padStart(12, '0')}`;
    this.pedidos.push({ ...pedido, id });
    return { id };
  }
}

/** `plataforma.idempotencia` em memória (sem transação: a reserva de uma rota que falhou fica; o teste limpa se precisar). */
export class IdempotenciaMemoria implements RepositorioIdempotencia {
  readonly registros = new Map<string, RegistroIdempotencia & { expira_em: Date }>();
  private id = (c: ChaveIdempotencia) => `${c.tenant_id}|${c.rota}|${c.chave}`;

  async reservar(_tx: Transacao, p: ReservaIdempotencia): Promise<RegistroIdempotencia | null> {
    const atual = this.registros.get(this.id(p));
    if (atual && atual.expira_em.getTime() > p.agora.getTime()) return { hash_corpo: atual.hash_corpo, status: atual.status, resposta: atual.resposta };
    this.registros.set(this.id(p), { hash_corpo: p.hash_corpo, status: null, resposta: null, expira_em: p.expira_em });
    return null;
  }

  async concluir(_tx: Transacao, p: ConclusaoIdempotencia): Promise<void> {
    const atual = this.registros.get(this.id(p));
    if (!atual) throw new Error('IdempotenciaMemoria: concluir sem reservar');
    this.registros.set(this.id(p), { ...atual, status: p.status, resposta: structuredClone(p.resposta) });
  }
}

/** Transações que o teste dá à rota de plataforma: a de plataforma (papel `macuxierp_config`, sessão posta) e a de tenant. */
export interface TransacoesRotaPlataformaDeTeste {
  sessao: SessaoPlataforma;
  comPlataforma<R>(fn: (tx: Transacao) => Promise<R>): Promise<R>;
  /** Só a rota por etapa usa (papel `macuxierp_app`, RLS do tenant); ausente = a rota por etapa que a chamar falha. */
  comTenant?<R>(tenantId: string, fn: (tx: Transacao) => Promise<R>): Promise<R>;
  /** Auditoria da rota comum (padrão: ignora; o banco audita nas funções SECURITY DEFINER). */
  auditar?(dados: DadosAuditoriaPlataforma): Promise<void>;
  request_id?: string;
  agora?: Date;
}

/**
 * Executa uma rota de plataforma num teste como a apps/api executa (RD-1775): a comum numa transação de plataforma só;
 * a por etapa pelo `executarPlataformaPorEtapa` real, com as mesmas regras de produção (uma transação de cada vez,
 * `comTenant` só com o `:id` da rota e só depois de uma etapa de plataforma). O `:id` vem de `entrada.params.id`.
 */
export async function executarRotaPlataformaDeTeste<TC = unknown, TQ = unknown>(
  rota: RotaPlataforma<TC, TQ>,
  entrada: EntradaChamada<TC, TQ>,
  t: TransacoesRotaPlataformaDeTeste,
): Promise<RespostaRota> {
  const base = { sessao: t.sessao, request_id: t.request_id ?? crypto.randomUUID(), agora: t.agora ?? new Date() };
  if (rota.transacoes === 'sem_transacao') {
    return executarPlataformaSemTransacao({
      ...base,
      banco: { comPlataforma: (_sessao, fn) => t.comPlataforma(fn) },
      executar: (c) => rota.executar(c, entrada),
    });
  }
  if (rota.transacoes !== 'por_etapa') {
    return t.comPlataforma((tx) => rota.executar({ ...base, tx, auditar: t.auditar ?? (async () => {}) }, entrada));
  }
  const comTenant = t.comTenant;
  return executarPlataformaPorEtapa({
    ...base,
    banco: { comPlataforma: (_sessao, fn) => t.comPlataforma(fn) },
    bancoTenant: {
      comTenant: (tenantId, fn) => (comTenant ? comTenant(tenantId, fn) : Promise.reject(new Error('teste: rota por etapa sem comTenant'))),
    },
    tenantDaRota: entrada.params.id ?? '',
    executar: (c) => rota.executar(c, entrada),
  });
}
