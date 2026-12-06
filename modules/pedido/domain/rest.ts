/**
 * Regras puras do recurso REST `/v1/pedidos` (T-0168 Fase 3A, ADR 0027 §§2.2, 3, 4; RN-PED-01..11, RN-INF-18..20).
 * Sem I/O, sem banco e sem módulos do Node.
 */
import { dividirArredondando } from '@macuxierp/platform-sdk/dinheiro';
import {
  MotivoCancelamento,
  MotivoRecusa,
  type MotivoCodigo,
  type PosicaoOperacionalPedido,
  type StatusPedido,
} from '../contracts';
import { possiveis, TERMINAIS, validarTransicao } from './transicao';

/**
 * T-0220: deriva a posição operacional padrão do pedido a partir do `status` canônico quando
 * `posicao_operacional` ainda não foi informada explicitamente no retorno operacional.
 */
export function derivarPosicaoOperacional(
  status: StatusPedido,
  gravada?: PosicaoOperacionalPedido | null,
): PosicaoOperacionalPedido {
  if (gravada !== undefined && gravada !== null) return gravada;
  switch (status) {
    case 'recebido':
    case 'em_analise':
      return 'pendente';
    case 'aprovado':
      return 'liberado';
    case 'faturado_parcial':
      return 'faturado_parcial';
    case 'faturado':
      return 'faturado';
    case 'cancelado':
    case 'recusado':
      return 'cancelado';
  }
}

/**
 * T-0220 (RN-PED-02): decide se o retorno operacional (`POST /v1/pedidos/:id/retorno`) pode ser gravado.
 * Pedidos inativados logicamente (`deleted_at IS NOT NULL`) não aceitam atualização operacional.
 */
export function decidirRetornoOperacionalPedido(entrada: {
  readonly deletado: boolean;
}): { readonly ok: true } | { readonly ok: false; readonly rn: 'RN-PED-02'; readonly possiveis: readonly StatusPedido[]; readonly mensagem: string } {
  if (entrada.deletado) {
    return {
      ok: false,
      rn: 'RN-PED-02',
      possiveis: [],
      mensagem: 'Pedido inativado não pode receber atualização de retorno operacional',
    };
  }
  return { ok: true };
}

export type StatusFaturamentoRest = 'nao_faturado' | 'faturado_parcial' | 'faturado';

export interface RetornoFaturamentoRest {
  readonly status: StatusFaturamentoRest;
  readonly valor_faturado_centavos: number;
  readonly valor_faturado_cents: number;
  readonly saldo_a_faturar_centavos: number;
  readonly saldo_a_faturar_cents: number;
  /** Percentual faturado em pontos-base (0 a 10 000 = 100,00%), arredondamento NF-e (meio para cima). */
  readonly percentual_faturado_bp: number;
}

const BP = 10_000n;

/**
 * Calcula o retorno de faturamento do pedido em centavos e pontos-base (RN-CORE-03 / RN-INF-20).
 * `saldo_a_faturar_centavos` nunca fica negativo; `percentual_faturado_bp` fica em 0..10_000.
 */
export function calcularRetornoFaturamento(totalCentavos: number, valorFaturadoCentavos: number): RetornoFaturamentoRest {
  const total = Math.max(0, Math.trunc(totalCentavos));
  const faturado = Math.max(0, Math.min(total, Math.trunc(valorFaturadoCentavos)));
  const saldo = Math.max(0, total - faturado);
  const status: StatusFaturamentoRest =
    faturado <= 0 ? 'nao_faturado' : faturado >= total && total > 0 ? 'faturado' : 'faturado_parcial';
  const percentual = total === 0 ? 0 : Number(dividirArredondando(BigInt(faturado) * BP, BigInt(total)));
  return {
    status,
    valor_faturado_centavos: faturado,
    valor_faturado_cents: faturado,
    saldo_a_faturar_centavos: saldo,
    saldo_a_faturar_cents: saldo,
    percentual_faturado_bp: Math.min(10_000, Math.max(0, percentual)),
  };
}

export type AcaoStatusPatchRest = 'nenhuma' | 'aprovar' | 'recusar' | 'cancelar';

export type ResultadoDecisaoPatchRest =
  | { readonly ok: true; readonly acaoStatus: AcaoStatusPatchRest; readonly atualizarObservacao: boolean }
  | { readonly ok: false; readonly rn: 'RN-PED-02'; readonly possiveis: readonly StatusPedido[]; readonly mensagem: string };

/**
 * RN-PED-02: decide se o `PATCH /v1/pedidos/:id` pode ser executado.
 * - Pedido inativado (`deleted_at`) ou em status terminal (`faturado`, `cancelado`, `recusado`) nunca pode ser alterado;
 * - Transição para `faturado` ou `faturado_parcial` é exclusiva do faturamento (NF-e autorizada), nunca via PATCH;
 * - Observação só pode ser alterada em `em_analise` ou `aprovado` (nunca em `faturado_parcial` nem terminais).
 */
export function decidirPatchPedidoRest(entrada: {
  readonly statusAtual: StatusPedido;
  readonly deletado: boolean;
  readonly statusDesejado?: StatusPedido;
  readonly temObservacao: boolean;
}): ResultadoDecisaoPatchRest {
  if (entrada.deletado) {
    return { ok: false, rn: 'RN-PED-02', possiveis: [], mensagem: 'Pedido inativado não pode ser alterado' };
  }
  if (TERMINAIS.includes(entrada.statusAtual)) {
    return {
      ok: false,
      rn: 'RN-PED-02',
      possiveis: [],
      mensagem: `Pedido em status final (${entrada.statusAtual}) não pode ser alterado`,
    };
  }
  if (entrada.temObservacao && entrada.statusAtual === 'faturado_parcial') {
    return {
      ok: false,
      rn: 'RN-PED-02',
      possiveis: possiveis(entrada.statusAtual),
      mensagem: 'Não é permitido alterar observação de pedido parcialmente faturado',
    };
  }

  let acaoStatus: AcaoStatusPatchRest = 'nenhuma';
  if (entrada.statusDesejado !== undefined && entrada.statusDesejado !== entrada.statusAtual) {
    if (entrada.statusDesejado === 'faturado' || entrada.statusDesejado === 'faturado_parcial') {
      return {
        ok: false,
        rn: 'RN-PED-02',
        possiveis: possiveis(entrada.statusAtual).filter((s) => s !== 'faturado' && s !== 'faturado_parcial'),
        mensagem: 'Status de faturamento só pode ser aplicado pela emissão de nota fiscal',
      };
    }
    const transicao = validarTransicao(entrada.statusAtual, entrada.statusDesejado);
    if (!transicao.ok) {
      return { ok: false, rn: 'RN-PED-02', possiveis: transicao.possiveis, mensagem: transicao.mensagem };
    }
    if (entrada.statusDesejado === 'aprovado') acaoStatus = 'aprovar';
    else if (entrada.statusDesejado === 'recusado') acaoStatus = 'recusar';
    else if (entrada.statusDesejado === 'cancelado') acaoStatus = 'cancelar';
    else {
      return {
        ok: false,
        rn: 'RN-PED-02',
        possiveis: possiveis(entrada.statusAtual),
        mensagem: `Transição para ${entrada.statusDesejado} não é permitida via PATCH`,
      };
    }
  }

  return { ok: true, acaoStatus, atualizarObservacao: entrada.temObservacao };
}

export type AcaoInativacaoPedido = 'ja_inativado' | 'cancelar_e_inativar' | 'recusar_e_inativar' | 'apenas_inativar';

export type ResultadoInativacaoPedido =
  | { readonly ok: true; readonly acao: AcaoInativacaoPedido }
  | { readonly ok: false; readonly rn: 'RN-PED-02'; readonly possiveis: readonly StatusPedido[]; readonly mensagem: string };

/**
 * RN-PED-02 + RN-INF-18: decide o comportamento do `DELETE /v1/pedidos/:id` (exclusão lógica sem apagar fisicamente).
 * - Pedido já inativado (`deleted_at IS NOT NULL`) é idempotente (`ja_inativado`);
 * - Pedido com faturamento fiscal (`faturado`, `faturado_parcial` ou `valorFaturadoCentavos > 0`) nunca pode ser inativado (`422 RN-PED-02`);
 * - Pedido `aprovado` sem faturamento cancela seguindo RN-PED-02 e marca `deleted_at`;
 * - Pedido `em_analise` recusa seguindo RN-PED-02 e marca `deleted_at`;
 * - Pedido já `cancelado` ou `recusado` sem faturamento apenas marca `deleted_at`.
 */
export function decidirInativacaoLogicaPedido(entrada: {
  readonly statusAtual: StatusPedido;
  readonly deletado: boolean;
  readonly valorFaturadoCentavos: number;
}): ResultadoInativacaoPedido {
  if (entrada.deletado) return { ok: true, acao: 'ja_inativado' };
  if (
    entrada.statusAtual === 'faturado'
    || entrada.statusAtual === 'faturado_parcial'
    || entrada.valorFaturadoCentavos > 0
  ) {
    return {
      ok: false,
      rn: 'RN-PED-02',
      possiveis: [],
      mensagem: 'Pedido com faturamento fiscal não pode ser inativado',
    };
  }
  if (entrada.statusAtual === 'aprovado') {
    return { ok: true, acao: 'cancelar_e_inativar' };
  }
  if (entrada.statusAtual === 'em_analise') {
    return { ok: true, acao: 'recusar_e_inativar' };
  }
  if (entrada.statusAtual === 'cancelado' || entrada.statusAtual === 'recusado') {
    return { ok: true, acao: 'apenas_inativar' };
  }
  return {
    ok: false,
    rn: 'RN-PED-02',
    possiveis: possiveis(entrada.statusAtual),
    mensagem: `Pedido em status ${entrada.statusAtual} não pode ser inativado`,
  };
}

export type ResultadoMotivoRest<T extends string> =
  | { readonly ok: true; readonly motivo_codigo: T; readonly motivo_texto: string | null }
  | { readonly ok: false; readonly campo: string; readonly mensagem: string };

interface EntradaMotivoRest {
  readonly motivo?: string;
  readonly motivo_codigo?: MotivoCodigo;
  readonly motivo_texto?: string | null;
}

function normalizarMotivoRest<T extends string>(
  entrada: EntradaMotivoRest,
  schema: { safeParse(v: unknown): { readonly success: true; readonly data: T } | { readonly success: false } },
  tipo: 'cancelamento' | 'recusa',
): ResultadoMotivoRest<T> {
  if (entrada.motivo_codigo !== undefined) {
    const parsed = schema.safeParse(entrada.motivo_codigo);
    if (!parsed.success) {
      return { ok: false, campo: 'motivo_codigo', mensagem: `Código de motivo inválido para ${tipo}` };
    }
    const texto = (entrada.motivo_texto ?? entrada.motivo ?? null)?.trim() || null;
    if (parsed.data === 'outro' && !texto) {
      return { ok: false, campo: 'motivo_texto', mensagem: "motivo_texto é obrigatório quando o motivo é 'outro'" };
    }
    return { ok: true, motivo_codigo: parsed.data, motivo_texto: parsed.data === 'outro' ? texto : null };
  }
  const livre = entrada.motivo?.trim();
  if (livre && livre.length >= 3) {
    return { ok: true, motivo_codigo: 'outro' as T, motivo_texto: livre.slice(0, 300) };
  }
  return { ok: false, campo: 'motivo', mensagem: `Informe motivo (mínimo 3 caracteres) ou motivo_codigo de ${tipo}` };
}

/**
 * Normaliza o motivo vindo da API REST: aceita `{ motivo_codigo, motivo_texto? }` (catálogo oficial)
 * ou `{ motivo }` (texto livre, mapeado para `motivo_codigo: 'outro'`).
 */
export function normalizarMotivoCancelamentoRest(entrada: EntradaMotivoRest): ResultadoMotivoRest<MotivoCancelamento> {
  return normalizarMotivoRest(entrada, MotivoCancelamento, 'cancelamento');
}

/** Normaliza o motivo de recusa vindo do `PATCH /v1/pedidos/:id` (`status: 'recusado'`). */
export function normalizarMotivoRecusaRest(entrada: EntradaMotivoRest): ResultadoMotivoRest<MotivoRecusa> {
  return normalizarMotivoRest(entrada, MotivoRecusa, 'recusa');
}
