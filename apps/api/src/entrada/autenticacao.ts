/**
 * Autenticação de máquina da `/entrada/v1` (T-0057 E2, ADR 0014 §3 e §4): `Authorization: Bearer <chave>` e
 * `X-Macuxi-Conector-Id`, sem JWT nem sessão. O banco guarda só o HMAC-SHA256(pepper, chave); a conferência é por
 * `timingSafeEqual`, com o mesmo custo exista o conector ou não. Sem o pepper no servidor, tudo responde 503.
 * Nada aqui vai a log: nem a chave, nem o HMAC, nem o `conector_id` errado.
 */
import type { Banco, ConectorAutenticado, PortaCredencialEntrada, Transacao } from '@macuxierp/platform-sdk';
import {
  autenticarCredencialMaquina,
  hmacChaveEntrada,
  lerPepperEntrada,
  LIMITE_FALHAS_MAQUINA,
  VARIAVEL_PEPPER_ENTRADA,
} from '../autenticacao-maquina';
import { LimitePorChave } from '../plataforma/limite-ip';

export { hmacChaveEntrada, lerPepperEntrada, VARIAVEL_PEPPER_ENTRADA };

/** Tentativas falhas por IP e conector (molde da §6 da ADR 0012): 20 por 15 min. */
export const LIMITE_FALHAS_ENTRADA = LIMITE_FALHAS_MAQUINA;

export class AutenticadorEntrada {
  constructor(
    private readonly banco: Banco,
    private readonly porta: PortaCredencialEntrada,
    private readonly pepper: Buffer | null,
    private readonly limite = new LimitePorChave(LIMITE_FALHAS_ENTRADA.maximo, LIMITE_FALHAS_ENTRADA.janelaMs),
  ) {}

  /** T-0166 (IN2): o `ultimo_uso_em` do conector já autenticado, na transação do tenant (pela porta; o dublê não grava). */
  async registrarUso(tx: Transacao, conector: ConectorAutenticado, agora: Date): Promise<void> {
    await this.porta.registrarUso?.(tx, conector.credencial_id, agora);
  }

  /**
   * Confere os cabeçalhos; devolve o conector ou lança 503 (sem pepper), 429 (limite) ou 401 (o mesmo corpo para chave
   * errada, conector inexistente, revogado, JWT do BKO ou cabeçalho fora do formato).
   */
  async autenticar(cabecalhos: Readonly<Record<string, string | string[] | undefined>>, ip: string, agoraMs: number): Promise<ConectorAutenticado> {
    const { conectorId, guardada } = await autenticarCredencialMaquina({
      banco: this.banco,
      porta: this.porta,
      pepper: this.pepper,
      limite: this.limite,
      cabecalhos,
      ip,
      agoraMs,
      servicoIndisponivel: 'Entrada de dados',
      mensagemNaoAutenticado: 'Credencial de conector inválida',
    });
    return { tenant_id: guardada.tenant_id, credencial_id: guardada.credencial_id, conector_id: conectorId };
  }
}
