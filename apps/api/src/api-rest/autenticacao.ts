/**
 * Autenticação de máquina da API REST Central (`/v1/...`, T-0168 Fase 1D, ADR 0027 §1, §3.3 e §9.2, RN-INF-15):
 * `Authorization: Bearer <chave>` (`mk_live_` + 43 chars base64url, ou legada de 43 chars base64url) + `X-Macuxi-Conector-Id`, validados por HMAC-SHA256 com o
 * `MACUXIERP_PEPPER_ENTRADA` e comparação em tempo constante (`timingSafeEqual`) de custo uniforme, exista ou não o
 * conector. JWT de sessão de usuário é sempre recusado (401 neutro). Sem pepper válido: fail-closed 503.
 * Nada aqui vai a log: nem chave, nem HMAC, nem escopos.
 */
import {
  CABECALHOS_API_REST,
  ChaveApiRest,
  ehEscopoApiRestValido,
  INTERVALO_ULTIMO_USO_API_REST_S,
  type Banco,
  type CredencialApiRestAutenticada,
  type PortaCredencialApiRest,
  type Transacao,
} from '@macuxierp/platform-sdk';
import { autenticarCredencialMaquina, LIMITE_FALHAS_MAQUINA } from '../autenticacao-maquina';
import { LimitePorChave } from '../plataforma/limite-ip';

/** Limite anti-força bruta da RN-INF-15: 20 falhas por `(IP, conector_id)` a cada 15 minutos. */
export const LIMITE_FALHAS_API_REST = LIMITE_FALHAS_MAQUINA;

const MAX_CACHE_ULTIMO_USO = 10_000;

export class AutenticadorApiRest {
  private readonly ultimoRegistroMs = new Map<string, number>();

  constructor(
    private readonly banco: Banco,
    private readonly porta: PortaCredencialApiRest,
    private readonly pepper: Buffer | null,
    private readonly limite = new LimitePorChave(LIMITE_FALHAS_API_REST.maximo, LIMITE_FALHAS_API_REST.janelaMs),
  ) {}

  /**
   * Atualiza `plataforma.api_credencial.ultimo_uso_em` dentro da transação com RLS quando fora da janela de throttle
   * de 60 s (mais `SKIP LOCKED` na porta PG). Não grava o carimbo em memória antes do `COMMIT`: o chamador deve
   * chamar `confirmarUso` somente após a transação concluir com sucesso, para que erros (`400`/`404`/`409`/`422`) ou
   * rollback jamais suprimam a atualização por 60 s.
   */
  async registrarUso(tx: Transacao, credencial: CredencialApiRestAutenticada, agora: Date): Promise<boolean> {
    if (!this.porta.registrarUso) return false;
    const agoraMs = agora.getTime();
    const anterior = this.ultimoRegistroMs.get(credencial.credencial_id);
    const intervaloMs = INTERVALO_ULTIMO_USO_API_REST_S * 1000;
    if (anterior !== undefined && agoraMs >= anterior && agoraMs - anterior < intervaloMs) {
      return false;
    }
    await this.porta.registrarUso(tx, credencial.credencial_id, agora);
    return true;
  }

  /** Consolida o throttle de 60 s em memória somente após a transação com `registrarUso` confirmar `COMMIT`. */
  confirmarUso(credencial: Pick<CredencialApiRestAutenticada, 'credencial_id'>, agora: Date): void {
    const agoraMs = agora.getTime();
    if (this.ultimoRegistroMs.size >= MAX_CACHE_ULTIMO_USO) {
      this.ultimoRegistroMs.clear();
    }
    this.ultimoRegistroMs.set(credencial.credencial_id, agoraMs);
  }

  /**
   * Confere `Authorization: Bearer <chave>` e `X-Macuxi-Conector-Id`:
   * - 503 `INDISPONIVEL` se o pepper estiver ausente/inválido (fail-closed);
   * - 429 `MUITAS_TENTATIVAS` com `Retry-After` após 20 falhas por `(IP, conector_id)` em 15 min;
   * - 401 `NAO_AUTENTICADO` neutro para chave errada, conector inexistente, revogado, expirado, formato inválido ou JWT.
   */
  async autenticar(
    cabecalhos: Readonly<Record<string, string | string[] | undefined>>,
    ip: string,
    agoraMs: number,
  ): Promise<CredencialApiRestAutenticada> {
    const { conectorId, guardada } = await autenticarCredencialMaquina({
      banco: this.banco,
      porta: this.porta,
      pepper: this.pepper,
      limite: this.limite,
      cabecalhos,
      ip,
      agoraMs,
      servicoIndisponivel: 'API REST',
      mensagemNaoAutenticado: 'Credencial da API inválida',
      cabecalhoAutorizacao: CABECALHOS_API_REST.autorizacao,
      cabecalhoConectorId: CABECALHOS_API_REST.conectorId,
      validarChave: (chave) => ChaveApiRest.safeParse(chave).success,
    });

    const escopos = Array.from(new Set(guardada.escopos.filter(ehEscopoApiRestValido)));
    return {
      tenant_id: guardada.tenant_id,
      credencial_id: guardada.credencial_id,
      conector_id: conectorId,
      escopos,
    };
  }
}
