/**
 * Helper compartilhado de autenticação de máquina por HMAC-SHA256 (`Authorization: Bearer <chave>` +
 * `X-Macuxi-Conector-Id`), reutilizado tanto pela `/v1/entrada/*` (`AutenticadorEntrada`, ADR 0014) quanto pela API
 * REST Central (`/v1/*`, `AutenticadorApiRest`, ADR 0027 / RN-INF-15).
 *
 * A conferência usa `timingSafeEqual` com custo uniforme exista ou não o conector. Sem pepper válido no ambiente,
 * falha fechado com `503 INDISPONIVEL`. Nada aqui vai a log: nem chave, nem HMAC, nem `conector_id` errado.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  CABECALHO_CONECTOR_ID_ENTRADA,
  ChaveEntrada,
  ConectorIdEntrada,
  erros,
  PADRAO_HEX_32,
  type Banco,
  type Transacao,
} from '@macuxierp/platform-sdk';
import type { LimitePorChave } from './plataforma/limite-ip';

/** Variável do pepper compartilhado (ADR 0014 §11 / ADR 0027 §9.2): 32 bytes em hex (64 caracteres). */
export const VARIAVEL_PEPPER_ENTRADA = 'MACUXIERP_PEPPER_ENTRADA';

/** Tentativas falhas por `(IP, conector_id)` (ADR 0012 §6 / RN-INF-15): 20 por 15 min. */
export const LIMITE_FALHAS_MAQUINA = { maximo: 20, janelaMs: 15 * 60_000 } as const;

const HMAC_FALSO = '0'.repeat(64);
const PADRAO_HMAC_HEX = /^[0-9a-f]{64}$/;

export interface CredencialMaquinaArmazenada {
  readonly tenant_id: string;
  readonly credencial_id: string;
  readonly chave_hmac: string;
}

export interface PortaCredencialMaquina<T extends CredencialMaquinaArmazenada> {
  buscar(tx: Transacao, conectorId: string): Promise<T | null>;
}

/** O pepper do ambiente, ou `null` (ausente ou fora do formato: a rota de máquina responde 503, nunca aberta). */
export function lerPepperEntrada(env: Readonly<Record<string, string | undefined>>): Buffer | null {
  const v = env[VARIAVEL_PEPPER_ENTRADA]?.trim() ?? '';
  return PADRAO_HEX_32.test(v) ? Buffer.from(v, 'hex') : null;
}

/** HMAC-SHA256(pepper, chave) em hex minúsculo: o que o banco guarda e o que a autenticação compara. */
export function hmacChaveEntrada(pepper: Buffer, chave: string): string {
  return createHmac('sha256', pepper).update(chave, 'utf8').digest('hex');
}

/** Extrai `X-Macuxi-Conector-Id` e `Authorization: Bearer <chave>` dos cabeçalhos HTTP. */
export function extrairCredenciaisMaquina(
  cabecalhos: Readonly<Record<string, string | string[] | undefined>>,
  opcoes?: { readonly cabecalhoAutorizacao?: string; readonly cabecalhoConectorId?: string },
): { readonly conectorId: string; readonly chave: string } {
  const brutoConector = cabecalhos[opcoes?.cabecalhoConectorId ?? CABECALHO_CONECTOR_ID_ENTRADA];
  const conectorId = typeof brutoConector === 'string' ? brutoConector : '';
  const auth = cabecalhos[opcoes?.cabecalhoAutorizacao ?? 'authorization'];
  const chave = typeof auth === 'string' && auth.startsWith('Bearer ') ? auth.slice(7) : '';
  return { conectorId, chave };
}

/**
 * Confere credencial de máquina (`Bearer <chave>` + `X-Macuxi-Conector-Id`):
 * - 503 `INDISPONIVEL` se o pepper estiver ausente/inválido (fail-closed);
 * - 429 `MUITAS_TENTATIVAS` com `Retry-After` após exceder falhas por `(IP, conector_id)`;
 * - 401 `NAO_AUTENTICADO` neutro após HMAC-SHA256 + `timingSafeEqual` de custo uniforme em todos os caminhos.
 */
export async function autenticarCredencialMaquina<T extends CredencialMaquinaArmazenada>(entrada: {
  readonly banco: Banco;
  readonly porta: PortaCredencialMaquina<T>;
  readonly pepper: Buffer | null;
  readonly limite: LimitePorChave;
  readonly cabecalhos: Readonly<Record<string, string | string[] | undefined>>;
  readonly ip: string;
  readonly agoraMs: number;
  readonly servicoIndisponivel: string;
  readonly mensagemNaoAutenticado: string;
  readonly cabecalhoAutorizacao?: string;
  readonly cabecalhoConectorId?: string;
  readonly validarChave?: (chave: string) => boolean;
}): Promise<{ readonly conectorId: string; readonly guardada: T }> {
  if (!entrada.pepper) throw erros.indisponivel(entrada.servicoIndisponivel);

  const { conectorId, chave } = extrairCredenciaisMaquina(entrada.cabecalhos, {
    ...(entrada.cabecalhoAutorizacao ? { cabecalhoAutorizacao: entrada.cabecalhoAutorizacao } : {}),
    ...(entrada.cabecalhoConectorId ? { cabecalhoConectorId: entrada.cabecalhoConectorId } : {}),
  });

  const chaveLimite = `${entrada.ip}\u0000${conectorId.slice(0, 100)}`;
  const limite = entrada.limite.excedido(chaveLimite, entrada.agoraMs);
  if (!limite.permitido) {
    throw erros.muitasTentativas('Muitas tentativas de autenticação; tente mais tarde.', limite.retry_after_s);
  }

  const chaveValida = entrada.validarChave ? entrada.validarChave(chave) : ChaveEntrada.safeParse(chave).success;
  const formatoOk = ConectorIdEntrada.safeParse(conectorId).success && chaveValida;
  const guardada = formatoOk ? await entrada.banco.semTenant((tx) => entrada.porta.buscar(tx, conectorId)) : null;

  // Custo uniforme em todos os caminhos: um HMAC-SHA256 e um timingSafeEqual, exista ou não a credencial.
  const recebido = Buffer.from(hmacChaveEntrada(entrada.pepper, chave), 'hex');
  const esperado = Buffer.from(
    guardada && PADRAO_HMAC_HEX.test(guardada.chave_hmac) ? guardada.chave_hmac : HMAC_FALSO,
    'hex',
  );
  const confere = timingSafeEqual(recebido, esperado) && guardada !== null;
  if (!confere) {
    entrada.limite.registrar(chaveLimite, entrada.agoraMs);
    throw erros.naoAutenticado(entrada.mensagemNaoAutenticado);
  }

  return { conectorId, guardada };
}
