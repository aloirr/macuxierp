/**
 * Sessão do BKO que expira por inatividade (RN-CORE-41, ADR 0023, T-0141): 60 min sem uso ou 12 h desde o login. A regra
 * vale no banco (`plataforma.sessao_tocar`, 0094), com o relógio dele; aqui ficam a conferência por pedido (com o cache
 * curto), o que conta como uso e o 401 `SESSAO_EXPIRADA` (`erroSessaoExpirada` do SDK).
 *
 * - O pedido com o JWT do BKO confere a família (`sid`) antes da rota e do bloqueio da troca de senha. Token sem `sid`
 *   (emitido antes da v0.3.35) passa sem conferência até vencer (15 min no máximo).
 * - Não conferem pelo JWT: as rotas que não leem a sessão do tenant (`leSessaoDoTenant`) e o `sair`, que precisa limpar o
 *   cookie mesmo com a sessão vencida. A situação e o "Continuar" conferem pelo cookie de refresh, no `ServicoAuth`.
 * - Conta como uso o pedido da pessoa; o GET com `CABECALHO_SEGUNDO_PLANO` não conta (`contaComoUso` do SDK).
 * - A revogação feita pela `sessao_tocar` é gravada antes do 401: a transação devolve o estado e o erro sai fora dela.
 */
import {
  contaComoUso,
  ErroApi,
  erros,
  erroSessaoExpirada,
  SESSAO_MAXIMA_BKO_MS,
  SESSAO_OCIOSA_MAX_MS,
  SESSAO_TOQUE_MS,
  type Banco,
  type MotivoExpiracaoSessao,
  type Relogio,
  type SituacaoSessaoResposta,
} from '@macuxierp/platform-sdk';
import type { SessaoAcesso } from './jwt';
import type { RepositorioAuth, ToqueSessao } from './portas';
import { leSessaoDoTenant } from './troca-senha';

/** Os tempos do BKO na `sessao_tocar` (fonte única: o SDK). */
export const LIMITES_SESSAO_BKO = { ociosidadeMs: SESSAO_OCIOSA_MAX_MS, maximoMs: SESSAO_MAXIMA_BKO_MS } as const;

/** Teto de entradas do cache por família; cheio, sai a mais antiga. */
export const MAXIMO_CACHE_SESSOES = 10_000;

/** Marcos da sessão ativa (as datas da linha da `sessao_tocar` com estado `ativa`). */
export interface MarcosAtivos {
  iniciada_em: Date;
  ultimo_uso_em: Date;
  agora: Date;
}

/** Estado da `sessao_tocar` → marcos (ativa), 401 `SESSAO_EXPIRADA` (inatividade, limite) ou 401 `NAO_AUTENTICADO`. */
export function marcosOuErro(t: ToqueSessao | null): MarcosAtivos | ErroApi {
  if (!t || t.estado === 'revogada' || !t.iniciada_em || !t.ultimo_uso_em) return erros.naoAutenticado();
  if (t.estado !== 'ativa') return erroSessaoExpirada(t.estado);
  return { iniciada_em: t.iniciada_em, ultimo_uso_em: t.ultimo_uso_em, agora: t.agora };
}

/** 200 da situação e do "Continuar" (`SituacaoSessaoResposta`): o fim pela ociosidade, o máximo e a hora do servidor. */
export function situacaoDaSessao(m: MarcosAtivos, expiraMaximaEm: Date): SituacaoSessaoResposta {
  return {
    iniciada_em: m.iniciada_em.toISOString(),
    ultimo_uso_em: m.ultimo_uso_em.toISOString(),
    expira_ociosa_em: new Date(m.ultimo_uso_em.getTime() + SESSAO_OCIOSA_MAX_MS).toISOString(),
    expira_maxima_em: expiraMaximaEm.toISOString(),
    agora: m.agora.toISOString(),
  };
}

/** Log da expiração: só ids e o motivo (sem e-mail, token nem IP); o `request_id` vem do log do pedido. */
export interface LogExpiracao {
  info(dados: Record<string, unknown>, mensagem: string): void;
}

export function registrarExpiracao(log: LogExpiracao, dados: { tenant_id: string; usuario_id: string; motivo: MotivoExpiracaoSessao }): void {
  try {
    log.info({ evento: 'sessao.expirada', modulo: 'core', ...dados }, 'sessão expirada');
  } catch {
    // o log nunca derruba o pedido
  }
}

/** O pedido confere a inatividade pelo JWT? Só as rotas que leem a sessão do tenant, menos o `sair`. */
export function confereInatividade(metodo: string, rota: string | undefined): boolean {
  if (rota === undefined) return false;
  if (metodo.toUpperCase() === 'POST' && rota === '/v1/auth/sair') return false;
  return leSessaoDoTenant(metodo, rota);
}

interface EntradaCache {
  tenant_id: string;
  usuario_id: string;
  conferidoEm: number;
  /** Até quando a sessão segue ativa sem nova conferência (o menor entre a ociosidade e o máximo). */
  ativaAte: number;
  /** A conferência que encheu o cache contou uso: só ela dispensa o toque de um pedido que conta. */
  contou: boolean;
}

/** Porta mínima de invalidação imediata do cache de inatividade das sessões BKO (logout, suspensão, inativação, senha). */
export interface InvalidacaoSessoesBko {
  esquecer(familia: string): void;
  esquecerUsuario(usuarioId: string, excetoFamilia?: string | null): void;
  esquecerTenant(tenantId: string): void;
  esquecerTodos(): void;
}

/**
 * Conferência por pedido com cache em memória por família (30 s, `SESSAO_TOQUE_MS`): dentro dele, sem banco. O cache
 * cheio por um toque sem uso não dispensa o pedido que conta (senão o uso se perderia). Uma instância por app.
 */
export class ConferenciaInatividade implements InvalidacaoSessoesBko {
  private readonly cache = new Map<string, EntradaCache>();

  constructor(
    private readonly banco: Banco,
    private readonly repo: RepositorioAuth,
    private readonly relogio: Relogio,
    private readonly maximoCache = MAXIMO_CACHE_SESSOES,
  ) {}

  /**
   * `null` = segue; senão o erro do 401 (a família já revogada e gravada). `segundoPlano` = o valor do
   * `CABECALHO_SEGUNDO_PLANO`.
   */
  async conferir(sessao: SessaoAcesso, metodo: string, segundoPlano: string | string[] | undefined, log: LogExpiracao): Promise<ErroApi | null> {
    const familia = sessao.sessao_id;
    if (!familia) return null;
    const contarUso = contaComoUso(metodo, segundoPlano);
    const agora = this.relogio.agora();
    const t = agora.getTime();
    const salvo = this.cache.get(familia);
    if (salvo && t - salvo.conferidoEm < SESSAO_TOQUE_MS && t < salvo.ativaAte && (salvo.contou || !contarUso)) return null;
    const toque = await this.banco.comTenant(sessao.tenant_id, (tx) => this.repo.tocarSessao(tx, familia, contarUso, LIMITES_SESSAO_BKO, agora));
    const r = marcosOuErro(toque);
    if (r instanceof ErroApi) {
      this.cache.delete(familia);
      if (toque.estado === 'inatividade' || toque.estado === 'limite') registrarExpiracao(log, { tenant_id: sessao.tenant_id, usuario_id: sessao.usuario_id, motivo: toque.estado });
      return r;
    }
    // O fim em hora do banco, trazido para a hora da API pelo desvio entre os dois relógios.
    const desvio = t - r.agora.getTime();
    const ativaAte = Math.min(r.ultimo_uso_em.getTime() + SESSAO_OCIOSA_MAX_MS, r.iniciada_em.getTime() + SESSAO_MAXIMA_BKO_MS) + desvio;
    this.guardar(familia, { tenant_id: sessao.tenant_id, usuario_id: sessao.usuario_id, conferidoEm: t, ativaAte, contou: contarUso });
    return null;
  }

  /** Tira a família do cache (sair, "Continuar", expiração pelo refresh). */
  esquecer(familia: string): void {
    this.cache.delete(familia);
  }

  /** Tira do cache todas as famílias do usuário (inativação, exclusão, redefinição ou troca de senha). */
  esquecerUsuario(usuarioId: string, excetoFamilia?: string | null): void {
    for (const [familia, entrada] of this.cache) {
      if (entrada.usuario_id === usuarioId && familia !== excetoFamilia) this.cache.delete(familia);
    }
  }

  /** Tira do cache todas as famílias do tenant (suspensão/encerramento de empresa). */
  esquecerTenant(tenantId: string): void {
    for (const [familia, entrada] of this.cache) {
      if (entrada.tenant_id === tenantId) this.cache.delete(familia);
    }
  }

  /** Limpa todo o cache de inatividade (ex.: revogação/inativação por e-mail sem id explícito na rota). */
  esquecerTodos(): void {
    this.cache.clear();
  }

  /** Quantas famílias estão no cache (para os testes do teto). */
  get tamanho(): number {
    return this.cache.size;
  }

  private guardar(familia: string, e: EntradaCache): void {
    this.cache.delete(familia);
    if (this.cache.size >= this.maximoCache) {
      const maisAntiga = this.cache.keys().next().value;
      if (maisAntiga !== undefined) this.cache.delete(maisAntiga);
    }
    this.cache.set(familia, e);
  }
}
