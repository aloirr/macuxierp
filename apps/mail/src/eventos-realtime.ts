/**
 * Hub leve em memória para eventos em tempo real (SSE) do Macuxi Mail.
 * - Indexa assinantes por `conta_id` (caixa pessoal) e por `caixa_compartilhada_id`.
 * - Aplica limite por conta (padrão 16 conexões simultâneas) encerrando a conexão mais antiga
 *   para evitar vazamento de memória quando múltiplas abas/dispositivos ficam abertos.
 * - Remoção idempotente no encerramento da conexão HTTP e desligamento limpo no `onClose`.
 */

export type MotivoEventoMail = 'enviado' | 'recebido' | 'atualizado';

export interface EventoMailRealtime {
  tipo: 'atualizar';
  motivo: MotivoEventoMail;
  em: string;
}

export interface AlvosEventoMail {
  contasIds?: Iterable<string>;
  caixasCompartilhadasIds?: Iterable<string>;
}

export type OuvinteEventoMail = (evento: EventoMailRealtime) => void;

interface InscricaoInterna {
  contaId: string;
  caixasIds: readonly string[];
  ouvinte: OuvinteEventoMail;
  aoEncerrar?: () => void;
  ativa: boolean;
}

export const LIMITE_OUVINTES_POR_CONTA_PADRAO = 16;
export const HEARTBEAT_SSE_MS_PADRAO = 25_000;

export class HubEventosMail {
  private readonly porConta = new Map<string, Set<InscricaoInterna>>();
  private readonly porCaixa = new Map<string, Set<InscricaoInterna>>();
  private readonly maxOuvintesPorConta: number;

  constructor(opcoes?: { maxOuvintesPorConta?: number }) {
    this.maxOuvintesPorConta = Math.max(1, opcoes?.maxOuvintesPorConta ?? LIMITE_OUVINTES_POR_CONTA_PADRAO);
  }

  /**
   * Registra um assinante SSE para a conta e suas caixas compartilhadas.
   * Retorna função idempotente de cancelamento.
   */
  inscrever(
    contaId: string,
    caixasCompartilhadasIds: readonly string[],
    ouvinte: OuvinteEventoMail,
    aoEncerrar?: () => void,
  ): () => void {
    const caixasUnicas = [...new Set(caixasCompartilhadasIds.filter(Boolean))];
    const reg: InscricaoInterna = {
      contaId,
      caixasIds: caixasUnicas,
      ouvinte,
      ...(aoEncerrar ? { aoEncerrar } : {}),
      ativa: true,
    };

    let conjuntoConta = this.porConta.get(contaId);
    if (!conjuntoConta) {
      conjuntoConta = new Set();
      this.porConta.set(contaId, conjuntoConta);
    }

    // Evita acúmulo ilimitado de conexões da mesma conta (evictando a mais antiga)
    while (conjuntoConta.size >= this.maxOuvintesPorConta) {
      const maisAntiga = conjuntoConta.values().next().value;
      if (!maisAntiga) break;
      this.removerRegistro(maisAntiga, true);
    }

    conjuntoConta.add(reg);

    for (const cxId of caixasUnicas) {
      let conjuntoCaixa = this.porCaixa.get(cxId);
      if (!conjuntoCaixa) {
        conjuntoCaixa = new Set();
        this.porCaixa.set(cxId, conjuntoCaixa);
      }
      conjuntoCaixa.add(reg);
    }

    return () => {
      this.removerRegistro(reg, false);
    };
  }

  /** Publica evento `atualizar` para todas as conexões interessadas nas contas/caixas informadas. */
  publicar(alvos: AlvosEventoMail, motivo: MotivoEventoMail, agora: Date = new Date()): number {
    const destinatarios = new Set<InscricaoInterna>();

    if (alvos.contasIds) {
      for (const contaId of alvos.contasIds) {
        const conj = this.porConta.get(contaId);
        if (!conj) continue;
        for (const reg of conj) destinatarios.add(reg);
      }
    }

    if (alvos.caixasCompartilhadasIds) {
      for (const cxId of alvos.caixasCompartilhadasIds) {
        const conj = this.porCaixa.get(cxId);
        if (!conj) continue;
        for (const reg of conj) destinatarios.add(reg);
      }
    }

    if (destinatarios.size === 0) return 0;

    const evento: EventoMailRealtime = {
      tipo: 'atualizar',
      motivo,
      em: agora.toISOString(),
    };

    let notificados = 0;
    for (const reg of destinatarios) {
      if (!reg.ativa) continue;
      try {
        reg.ouvinte(evento);
        notificados += 1;
      } catch {
        this.removerRegistro(reg, true);
      }
    }
    return notificados;
  }

  /** Total de conexões SSE ativas (útil para diagnóstico e testes). */
  totalOuvintes(): number {
    let total = 0;
    for (const conj of this.porConta.values()) total += conj.size;
    return total;
  }

  /** Encerra todas as conexões SSE ativas (usado no shutdown gracioso do servidor). */
  fecharTodos(): void {
    const todos: InscricaoInterna[] = [];
    for (const conj of this.porConta.values()) {
      for (const reg of conj) todos.push(reg);
    }
    for (const reg of todos) {
      this.removerRegistro(reg, true);
    }
  }

  private removerRegistro(reg: InscricaoInterna, notificarEncerramento: boolean): void {
    if (!reg.ativa) return;
    reg.ativa = false;

    const conjConta = this.porConta.get(reg.contaId);
    if (conjConta) {
      conjConta.delete(reg);
      if (conjConta.size === 0) this.porConta.delete(reg.contaId);
    }

    for (const cxId of reg.caixasIds) {
      const conjCaixa = this.porCaixa.get(cxId);
      if (conjCaixa) {
        conjCaixa.delete(reg);
        if (conjCaixa.size === 0) this.porCaixa.delete(cxId);
      }
    }

    if (notificarEncerramento && reg.aoEncerrar) {
      try {
        reg.aoEncerrar();
      } catch {
        // ignora erro ao encerrar socket já desconectado
      }
    }
  }
}
