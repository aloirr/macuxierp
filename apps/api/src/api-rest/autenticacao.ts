/**
 * Autenticação de máquina da API REST Central (`/v1/...`, T-0168 Fase 1D, ADR 0027 §1, §3.3 e §9.2, RN-INF-15):
 * `Authorization: Bearer <chave>` (43 chars base64url) + `X-Macuxi-Conector-Id`, validados por HMAC-SHA256 com o
 * `MACUXIERP_PEPPER_ENTRADA` e comparação em tempo constante (`timingSafeEqual`) de custo uniforme, exista ou não o
 * conector. JWT de sessão de usuário é sempre recusado (401 neutro). Sem pepper válido: fail-closed 503.
 * Nada aqui vai a log: nem chave, nem HMAC, nem escopos.
 */
import { timingSafeEqual } from 'node:crypto';
import {
  CABECALHOS_API_REST,
  ChaveEntrada,
  ConectorIdEntrada,
  ESCOPOS_API_REST_VALIDOS,
  INTERVALO_ULTIMO_USO_API_REST_S,
  erros,
  type Banco,
  type CredencialApiRestAutenticada,
  type EscopoApiRest,
  type PortaCredencialApiRest,
  type Transacao,
} from '@macuxierp/platform-sdk';
import { hmacChaveEntrada } from '../entrada/autenticacao';
import { LimitePorChave } from '../plataforma/limite-ip';

/** Limite anti-força bruta da RN-INF-15: 20 falhas por `(IP, conector_id)` a cada 15 minutos. */
export const LIMITE_FALHAS_API_REST = { maximo: 20, janelaMs: 15 * 60_000 } as const;

const HMAC_FALSO = '0'.repeat(64);
const CONJUNTO_ESCOPOS_VALIDOS = new Set<string>(ESCOPOS_API_REST_VALIDOS);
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
   * Atualiza `plataforma.api_credencial.ultimo_uso_em` de forma leve (throttle de 60 s em memória + SQL `SKIP LOCKED`
   * na porta PG), evitando contenção de lock em rajadas concorrentes da mesma chave.
   */
  async registrarUso(tx: Transacao, credencial: CredencialApiRestAutenticada, agora: Date): Promise<void> {
    if (!this.porta.registrarUso) return;
    const agoraMs = agora.getTime();
    const anterior = this.ultimoRegistroMs.get(credencial.credencial_id);
    const intervaloMs = INTERVALO_ULTIMO_USO_API_REST_S * 1000;
    if (anterior !== undefined && agoraMs >= anterior && agoraMs - anterior < intervaloMs) {
      return;
    }
    if (this.ultimoRegistroMs.size >= MAX_CACHE_ULTIMO_USO) {
      this.ultimoRegistroMs.clear();
    }
    this.ultimoRegistroMs.set(credencial.credencial_id, agoraMs);
    await this.porta.registrarUso(tx, credencial.credencial_id, agora);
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
    if (!this.pepper) throw erros.indisponivel('API REST');

    const brutoConector = cabecalhos[CABECALHOS_API_REST.conectorId];
    const conectorId = typeof brutoConector === 'string' ? brutoConector : '';
    const chaveLimite = `${ip}\u0000${conectorId.slice(0, 100)}`;
    const limite = this.limite.excedido(chaveLimite, agoraMs);
    if (!limite.permitido) {
      throw erros.muitasTentativas('Muitas tentativas de autenticação; tente mais tarde.', limite.retry_after_s);
    }

    const auth = cabecalhos[CABECALHOS_API_REST.autorizacao];
    const chave = typeof auth === 'string' && auth.startsWith('Bearer ') ? auth.slice(7) : '';
    const formatoOk = ConectorIdEntrada.safeParse(conectorId).success && ChaveEntrada.safeParse(chave).success;
    const guardada = formatoOk ? await this.banco.semTenant((tx) => this.porta.buscar(tx, conectorId)) : null;

    // Custo uniforme em todos os caminhos: um HMAC-SHA256 e um timingSafeEqual, exista ou não a credencial (RN-INF-15).
    const recebido = Buffer.from(hmacChaveEntrada(this.pepper, chave), 'hex');
    const esperado = Buffer.from(
      guardada && /^[0-9a-f]{64}$/.test(guardada.chave_hmac) ? guardada.chave_hmac : HMAC_FALSO,
      'hex',
    );
    const confere = timingSafeEqual(recebido, esperado) && guardada !== null;
    if (!confere) {
      this.limite.registrar(chaveLimite, agoraMs);
      throw erros.naoAutenticado('Credencial da API inválida');
    }

    const escopos = Array.from(new Set(guardada.escopos.filter((e): e is EscopoApiRest => CONJUNTO_ESCOPOS_VALIDOS.has(e))));
    return {
      tenant_id: guardada.tenant_id,
      credencial_id: guardada.credencial_id,
      conector_id: conectorId,
      escopos,
    };
  }
}
