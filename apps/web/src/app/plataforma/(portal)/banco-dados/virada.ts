import type { StatusBancoResposta } from '@macuxierp/platform-sdk';
import type { Resultado } from '@/lib/config/executar';
import type { ResultadoViradaBancoAcao } from './acoes';

/**
 * Orquestração e helpers puros da virada resiliente de banco (`Ativar` e `Reverter`)
 * na tela `Plataforma › Banco de Dados`.
 *
 * Durante a virada, o `dbctl` recria os containers `api` e `worker`, causando queda
 * transitória (502/503/504 ou erro de transporte). Este módulo converte a queda esperada
 * em reconexão silenciosa por polling até a confirmação real do banco ativo ou rollback.
 */

export const INTERVALO_POLLING_VIRADA_MS = 2_000;
export const TIMEOUT_POLLING_VIRADA_MS = 90_000;

export const MENSAGEM_OPERACAO_VM_EM_ANDAMENTO =
  'Operação de banco em andamento na VM… aguardando conclusão.';

export const MENSAGEM_TIMEOUT_VIRADA =
  'A operação demorou mais que o esperado. Clique em Atualizar para conferir o estado do banco.';

export type TipoViradaBanco = 'ativar' | 'reverter';

export interface AlvoViradaBanco {
  host: string;
  porta: number;
  banco: string;
}

export interface ViradaEmAndamento {
  tipo: TipoViradaBanco;
  alvo: AlvoViradaBanco | null;
  iniciadaEmMs: number;
}

export type DesfechoViradaBanco =
  | { tipo: 'sucesso'; mensagem: string; status: StatusBancoResposta }
  | { tipo: 'erro'; mensagem: string; status: StatusBancoResposta }
  | { tipo: 'timeout'; mensagem: string };

export type ResultadoSubmissaoVirada<T> =
  | { modo: 'sucesso'; valor: T }
  | { modo: 'reconectar'; virada: ViradaEmAndamento }
  | { modo: 'erro'; erro: string; chaveNova: boolean };

/** Texto enxuto do aviso com spinner exibido durante virada/reinício da API ou operação em andamento na VM. */
export function mensagemViradaEmAndamento(
  virada: ViradaEmAndamento | null,
  operacaoVmEmAndamento: boolean,
): string | null {
  if (virada) {
    if (virada.tipo === 'ativar' && virada.alvo) {
      return `Ativando ${virada.alvo.host}:${virada.alvo.porta}/${virada.alvo.banco} e reiniciando a API… aguardando confirmação.`;
    }
    if (virada.tipo === 'reverter' && virada.alvo) {
      return `Revertendo para ${virada.alvo.host}:${virada.alvo.porta}/${virada.alvo.banco} e reiniciando a API… aguardando confirmação.`;
    }
    return virada.tipo === 'ativar'
      ? 'Ativando novo banco e reiniciando a API… aguardando confirmação.'
      : 'Revertendo para o banco anterior e reiniciando a API… aguardando confirmação.';
  }
  if (operacaoVmEmAndamento) {
    return MENSAGEM_OPERACAO_VM_EM_ANDAMENTO;
  }
  return null;
}

export function servidorBateComAlvo(
  servidor: Pick<StatusBancoResposta['servidor'], 'host' | 'porta' | 'banco'>,
  alvo: AlvoViradaBanco,
): boolean {
  return (
    servidor.host.trim().toLowerCase() === alvo.host.trim().toLowerCase() &&
    servidor.porta === alvo.porta &&
    servidor.banco.trim() === alvo.banco.trim()
  );
}

export function avaliarDesfechoVirada(
  virada: ViradaEmAndamento,
  status: StatusBancoResposta,
): DesfechoViradaBanco {
  const confirmou = virada.alvo
    ? servidorBateComAlvo(status.servidor, virada.alvo)
    : status.ultima_virada?.tipo === virada.tipo && status.ultima_virada.resultado === 'ok';

  if (confirmou) {
    const detalhe = `${status.servidor.host}:${status.servidor.porta} · ${status.servidor.banco}`;
    return {
      tipo: 'sucesso',
      mensagem:
        virada.tipo === 'ativar'
          ? `Banco ativado (${detalhe}).`
          : `Banco anterior restaurado (${detalhe}).`,
      status,
    };
  }

  const ultima = status.ultima_virada;
  const motivo =
    ultima && ultima.tipo === virada.tipo && ultima.resultado !== 'ok' && ultima.motivo?.trim()
      ? ultima.motivo.trim()
      : null;

  if (motivo) {
    const prefixo =
      virada.tipo === 'ativar'
        ? ultima?.resultado === 'rollback_executado'
          ? 'Ativação revertida automaticamente'
          : 'A ativação não foi concluída'
        : 'A reversão não foi concluída';
    return {
      tipo: 'erro',
      mensagem: `${prefixo}: ${motivo}`,
      status,
    };
  }

  return {
    tipo: 'erro',
    mensagem:
      virada.tipo === 'ativar'
        ? 'A ativação não foi concluída e o rollback automático manteve o banco anterior.'
        : 'A reversão não foi concluída e o banco atual foi mantido.',
    status,
  };
}

/**
 * Executa a Server Action de Ativar/Reverter envolvendo transporte em `try/catch`.
 * Erros de negócio (401, 403, 409, 422) continuam retornando `modo: 'erro'` no modal;
 * quedas transitórias da API (`reconectar: true` ou exceção de rede) iniciam reconexão.
 */
export async function executarSubmissaoVirada<T>(params: {
  tipo: TipoViradaBanco;
  alvo: AlvoViradaBanco | null;
  executar: () => Promise<ResultadoViradaBancoAcao<T>>;
  agora?: () => number;
}): Promise<ResultadoSubmissaoVirada<T>> {
  const agora = params.agora ?? Date.now;
  let r: ResultadoViradaBancoAcao<T>;
  try {
    r = await params.executar();
  } catch {
    return {
      modo: 'reconectar',
      virada: { tipo: params.tipo, alvo: params.alvo, iniciadaEmMs: agora() },
    };
  }

  if (r.ok) {
    return { modo: 'sucesso', valor: r.valor };
  }

  if ('reconectar' in r && r.reconectar) {
    return {
      modo: 'reconectar',
      virada: { tipo: params.tipo, alvo: params.alvo, iniciadaEmMs: agora() },
    };
  }

  return { modo: 'erro', erro: r.erro, chaveNova: r.chaveNova };
}

/**
 * Polling resiliente pós-virada (2 s, limite 90 s): tolera quedas de rede e `!st.ok`,
 * aguarda `operacao_vm_em_andamento !== true` e decide sucesso/rollback comparando o banco ativo.
 */
export function iniciarPollingVirada(params: {
  virada: ViradaEmAndamento;
  consultarStatus: () => Promise<Resultado<StatusBancoResposta>>;
  aoAtualizarStatus: (status: StatusBancoResposta) => void;
  aoConcluir: (desfecho: DesfechoViradaBanco) => void;
  intervaloMs?: number;
  timeoutMs?: number;
  agora?: () => number;
}): () => void {
  const intervaloMs = params.intervaloMs ?? INTERVALO_POLLING_VIRADA_MS;
  const timeoutMs = params.timeoutMs ?? TIMEOUT_POLLING_VIRADA_MS;
  const agora = params.agora ?? Date.now;

  let ativo = true;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const agendar = () => {
    if (!ativo) return;
    timer = setTimeout(() => {
      void passo();
    }, intervaloMs);
  };

  const passo = async () => {
    if (!ativo) return;
    let st: Resultado<StatusBancoResposta> | null = null;
    try {
      st = await params.consultarStatus();
    } catch {
      st = null;
    }
    if (!ativo) return;

    if (st?.ok) {
      params.aoAtualizarStatus(st.valor);
      if (st.valor.operacao_vm_em_andamento !== true) {
        ativo = false;
        params.aoConcluir(avaliarDesfechoVirada(params.virada, st.valor));
        return;
      }
    }

    if (agora() - params.virada.iniciadaEmMs >= timeoutMs) {
      ativo = false;
      params.aoConcluir({ tipo: 'timeout', mensagem: MENSAGEM_TIMEOUT_VIRADA });
      return;
    }

    agendar();
  };

  agendar();

  return () => {
    ativo = false;
    if (timer !== null) clearTimeout(timer);
  };
}

/**
 * Polling resiliente quando a tela já carrega com `operacao_vm_em_andamento === true` (ex.: F5 no meio da virada).
 */
export function iniciarPollingOperacaoVm(params: {
  consultarStatus: () => Promise<Resultado<StatusBancoResposta>>;
  aoAtualizarStatus: (status: StatusBancoResposta) => void;
  aoConcluir?: (status: StatusBancoResposta) => void;
  intervaloMs?: number;
}): () => void {
  const intervaloMs = params.intervaloMs ?? INTERVALO_POLLING_VIRADA_MS;
  let ativo = true;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const agendar = () => {
    if (!ativo) return;
    timer = setTimeout(() => {
      void passo();
    }, intervaloMs);
  };

  const passo = async () => {
    if (!ativo) return;
    let st: Resultado<StatusBancoResposta> | null = null;
    try {
      st = await params.consultarStatus();
    } catch {
      st = null;
    }
    if (!ativo) return;

    if (st?.ok) {
      params.aoAtualizarStatus(st.valor);
      if (st.valor.operacao_vm_em_andamento !== true) {
        ativo = false;
        params.aoConcluir?.(st.valor);
        return;
      }
    }

    agendar();
  };

  agendar();

  return () => {
    ativo = false;
    if (timer !== null) clearTimeout(timer);
  };
}

/**
 * Despacha o modal unificado de `Copiar banco`:
 * - Quando `origem === '__limpo__'`: executa `preparar` com `modo_preparo: 'superadmin'` (cria banco limpo com estrutura e Superadmin);
 * - Caso contrário: executa `copiar` a partir do banco de origem escolhido.
 */
export async function executarAcaoModalCopia<TPreparar, TCopiar>(params: {
  origem: string;
  operacaoId: string;
  destino: Record<string, unknown>;
  destinoTemDados: boolean;
  confirmarSobrescrita: boolean;
  senhaMaster: string;
  codigoTotp: string;
  chaveIdempotencia: string;
  preparar: (entrada: unknown, chave: string) => Promise<TPreparar>;
  copiar: (entrada: unknown, chave: string) => Promise<TCopiar>;
}): Promise<{ modo: 'limpo'; resultado: TPreparar } | { modo: 'copiar'; resultado: TCopiar }> {
  if (params.origem === '__limpo__') {
    const resultado = await params.preparar(
      {
        operacao_id: params.operacaoId,
        destino: params.destino,
        modo_preparo: 'superadmin',
        ...(params.destinoTemDados ? { confirmar_sobrescrita: params.confirmarSobrescrita } : {}),
      },
      params.chaveIdempotencia,
    );
    return { modo: 'limpo', resultado };
  }

  const resultado = await params.copiar(
    {
      operacao_id: params.operacaoId,
      destino: params.destino,
      ...(params.origem.trim() ? { banco_origem: params.origem.trim() } : {}),
      confirmar_sobrescrita: params.confirmarSobrescrita,
      senha_master: params.senhaMaster,
      codigo_totp: params.codigoTotp,
    },
    params.chaveIdempotencia,
  );
  return { modo: 'copiar', resultado };
}
