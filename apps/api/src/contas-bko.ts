/**
 * Porta das contas do BKO (T-0165; RN-CORE-56 a RN-CORE-58): a `ContasBko` do core sobre a mesma `ContasDoPedido` do
 * `/config` (plataforma/contas.ts), uma por pedido (`request_id`).
 * - A temporária em claro fica só na porta e no e-mail; o módulo recebe o hash argon2id.
 * - Os e-mails (boas-vindas, temporária e o aviso ao e-mail antigo) só saem depois do COMMIT da rota (`despachar`, chamado
 *   pelo `executarRota` da apps/api); rota que falha, ou resposta repetida da Idempotency-Key, não manda nada (`descartar`).
 * - Sem a porta de e-mail (homologação e teste sem SMTP), o envio só é registrado (RN-CORE-13).
 * - Os limites da RN-CORE-57 do BKO são do módulo (`LIMITES_BKO`): a porta não conta de novo.
 * - A porta nasce em `montarDependenciasProducao` (vai ao `DependenciasCore.contas` antes de existir a app) e é ligada no
 *   `criarApp` com a mesma porta de e-mail e o mesmo argon2id do `/config` (`ligar`). Antes disso, 503.
 * Nada daqui vai a log: nem destinatário, nem senha, nem hash, nem HMAC.
 */
import { erros, type Relogio } from '@macuxierp/platform-sdk';
import type { DependenciasCore } from '@macuxierp/core/api';
import { conferirSenha, type ParametrosArgon2 } from './auth/senha';
import type { LogEnvioEmail } from './email/envio-apos-resposta';
import type { EnvioEmail } from './email/porta';
import { ContasDoPedido } from './plataforma/contas';

/** A `ContasBko` do core (o `index` do core exporta só o `DependenciasCore`). */
type ContasBko = ReturnType<NonNullable<DependenciasCore['contas']>>;

/** O que só o `criarApp` sabe: a porta de e-mail (a do "Esqueci a senha"), o argon2id da auth e o relógio. */
export interface LigacaoContasBko {
  argon2: ParametrosArgon2;
  /** `null` = sem SMTP: o envio só é registrado. */
  envio: EnvioEmail | null;
  relogio: Relogio;
}

export class ContasBkoDaApi {
  readonly #pedidos = new Map<string, ContasDoPedido>();
  #ligacao: LigacaoContasBko | null = null;

  /** `chaveIntegracao`: `MACUXIERP_CHAVE_INTEGRACAO` (HMAC do e-mail na auditoria, D4 A); `null` = a troca de e-mail responde 503. */
  constructor(private readonly chaveIntegracao: Buffer | null) {}

  /** Chamado uma vez pelo `criarApp`. */
  ligar(l: LigacaoContasBko): void {
    this.#ligacao = l;
  }

  /** `DependenciasCore.contas`: a porta do pedido; o módulo pode pedir mais de uma vez no mesmo pedido (a mesma volta). */
  readonly porPedido = (c: { sessao: { usuario_id: string }; request_id: string }): ContasBko => {
    const l = this.#ligacao;
    if (!l) throw erros.indisponivel('Envio de e-mail');
    let p = this.#pedidos.get(c.request_id);
    if (!p) {
      p = new ContasDoPedido({ argon2: l.argon2, envio: l.envio, chaveIntegracao: this.chaveIntegracao, limites: null, relogio: l.relogio }, c.sessao.usuario_id);
      this.#pedidos.set(c.request_id, p);
    }
    return p;
  };

  /** RN-CORE-56: a senha de quem edita contra o hash lido (argon2id da plataforma); não conta como falha de login. */
  readonly verificarSenha = (hash: string, senha: string): Promise<boolean> => conferirSenha(senha, hash);

  /** Depois do COMMIT da rota (2xx não repetido): agenda os e-mails do pedido e o esquece. Nunca lança. */
  despachar(requestId: string, log: LogEnvioEmail): void {
    const p = this.#pedidos.get(requestId);
    this.#pedidos.delete(requestId);
    p?.despachar(log);
  }

  /** Rota que falhou (ROLLBACK) ou resposta repetida: esquece o pedido sem enviar nada. */
  descartar(requestId: string): void {
    this.#pedidos.delete(requestId);
  }

  /** Pedidos em andamento (só para os testes: depois de cada pedido, zero). */
  get emAndamento(): number {
    return this.#pedidos.size;
  }
}
