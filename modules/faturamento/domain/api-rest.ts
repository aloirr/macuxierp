/**
 * Regras de negócio puras da API REST Central (`/v1/titulos` e `/v1/notas-fiscais`, T-0168 Fase 3B, ADR 0027).
 * Funções puras sem I/O nem módulos do Node; testadas isoladamente citando RN-FAT-03, RN-FAT-04, RN-FAT-06,
 * RN-INF-18 e RN-INF-19.
 */
import type {
  Ambiente,
  CriarTituloRestEntrada,
  StatusNota,
  StatusTitulo,
  TipoEmissao,
} from '../contracts';
import { dataCivilManaus } from './fuso';
import { contaComoReal } from './titulos';
import { ErroViolacao, violacao, type Violacao } from './violacao';

export interface NotaBaseTituloRest {
  readonly id: string;
  readonly filial_id: string;
  readonly cliente_id: string;
  readonly ambiente: Ambiente;
  readonly status: StatusNota;
  readonly conta_como_real: boolean;
}

export interface DadosCriacaoTituloValidados {
  readonly nota_id: string;
  readonly filial_id: string;
  readonly cliente_id: string;
  readonly ambiente: Ambiente;
  readonly conta_como_real: boolean;
  readonly parcela: number;
  readonly total_parcelas: number;
  readonly vencimento: string;
  readonly valor_centavos: number;
  readonly external_id: string | null;
}

/**
 * Valida criação de título via API REST (`POST /v1/titulos`):
 * - RN-FAT-03: título só pode nascer de nota autorizada (XML guardado);
 * - RN-FAT-06: `1 <= parcela <= total_parcelas <= 999`, `valor_cents > 0`, coerência com filial/cliente/ambiente da nota;
 * - RN-FAT-04: `conta_como_real` deve coincidir com o da nota fiscal e é sempre derivado de `contaComoReal(nota.ambiente, nota.conta_como_real)`.
 */
export function validarCriacaoTituloRest(
  nota: NotaBaseTituloRest,
  entrada: CriarTituloRestEntrada,
): DadosCriacaoTituloValidados {
  const violacoes: Violacao[] = [];

  if (nota.status !== 'autorizada') {
    violacoes.push(violacao('RN-FAT-03', 'nota_id', 'Título só pode ser criado para nota fiscal autorizada com XML guardado.'));
  }
  if (entrada.parcela > entrada.total_parcelas) {
    violacoes.push(violacao('RN-FAT-06', 'parcela', 'O número da parcela não pode ser maior que o total de parcelas.'));
  }
  if (!Number.isInteger(entrada.valor_cents) || entrada.valor_cents <= 0) {
    violacoes.push(violacao('RN-FAT-06', 'valor_cents', 'O valor do título deve ser um inteiro em centavos maior que zero.'));
  }
  if (entrada.cliente_id !== undefined && entrada.cliente_id !== nota.cliente_id) {
    violacoes.push(violacao('RN-FAT-06', 'cliente_id', 'O cliente do título deve coincidir com o cliente da nota fiscal.'));
  }
  if (entrada.filial_id !== undefined && entrada.filial_id !== nota.filial_id) {
    violacoes.push(violacao('RN-FAT-06', 'filial_id', 'A filial do título deve coincidir com a filial da nota fiscal.'));
  }
  if (entrada.ambiente !== undefined && entrada.ambiente !== nota.ambiente) {
    violacoes.push(violacao('RN-FAT-06', 'ambiente', 'O ambiente do título deve coincidir com o ambiente da nota fiscal.'));
  }
  const comoReal = contaComoReal(nota.ambiente, nota.conta_como_real);
  if (entrada.conta_como_real !== undefined && entrada.conta_como_real !== comoReal) {
    violacoes.push(
      violacao(
        'RN-FAT-04',
        'conta_como_real',
        nota.ambiente !== 'homologacao' && entrada.conta_como_real === true
          ? 'conta_como_real só é permitido para notas em homologação.'
          : 'conta_como_real do título deve coincidir com o da nota fiscal.',
      ),
    );
  }

  if (violacoes.length > 0) {
    throw new ErroViolacao(violacoes);
  }

  return {
    nota_id: nota.id,
    filial_id: nota.filial_id,
    cliente_id: nota.cliente_id,
    ambiente: nota.ambiente,
    conta_como_real: comoReal,
    parcela: entrada.parcela,
    total_parcelas: entrada.total_parcelas,
    vencimento: entrada.vencimento,
    valor_centavos: entrada.valor_cents,
    external_id: entrada.external_id ?? null,
  };
}

export interface TituloParaUpsertRest {
  readonly id: string;
  readonly nota_id: string;
  readonly cliente_id: string;
  readonly filial_id: string;
  readonly ambiente: Ambiente;
  readonly conta_como_real: boolean;
  readonly parcela: number;
  readonly total_parcelas: number;
  readonly valor_cents: number;
  readonly vencimento: string;
  readonly status: StatusTitulo;
}

export type ResultadoUpsertTituloRest =
  | { readonly ok: true; readonly alterarVencimento: boolean }
  | { readonly ok: false; readonly motivo: 'campos_imutaveis_divergentes'; readonly campo: string };

/**
 * RN-FAT-06: no upsert idempotente de `POST /v1/titulos` por `external_id`, nota, cliente, filial, ambiente,
 * `conta_como_real`, parcela, total de parcelas e valor são imutáveis; apenas o vencimento pode ser atualizado
 * enquanto o título estiver `aberto`.
 */
export function avaliarUpsertTituloExistente(
  existente: TituloParaUpsertRest,
  entrada: Pick<
    CriarTituloRestEntrada,
    | 'nota_id'
    | 'cliente_id'
    | 'filial_id'
    | 'ambiente'
    | 'conta_como_real'
    | 'parcela'
    | 'total_parcelas'
    | 'valor_cents'
    | 'vencimento'
  >,
): ResultadoUpsertTituloRest {
  if (existente.nota_id !== entrada.nota_id) {
    return { ok: false, motivo: 'campos_imutaveis_divergentes', campo: 'nota_id' };
  }
  if (entrada.cliente_id !== undefined && existente.cliente_id !== entrada.cliente_id) {
    return { ok: false, motivo: 'campos_imutaveis_divergentes', campo: 'cliente_id' };
  }
  if (entrada.filial_id !== undefined && existente.filial_id !== entrada.filial_id) {
    return { ok: false, motivo: 'campos_imutaveis_divergentes', campo: 'filial_id' };
  }
  if (entrada.ambiente !== undefined && existente.ambiente !== entrada.ambiente) {
    return { ok: false, motivo: 'campos_imutaveis_divergentes', campo: 'ambiente' };
  }
  if (entrada.conta_como_real !== undefined && existente.conta_como_real !== entrada.conta_como_real) {
    return { ok: false, motivo: 'campos_imutaveis_divergentes', campo: 'conta_como_real' };
  }
  if (existente.parcela !== entrada.parcela) {
    return { ok: false, motivo: 'campos_imutaveis_divergentes', campo: 'parcela' };
  }
  if (existente.total_parcelas !== entrada.total_parcelas) {
    return { ok: false, motivo: 'campos_imutaveis_divergentes', campo: 'total_parcelas' };
  }
  if (existente.valor_cents !== entrada.valor_cents) {
    return { ok: false, motivo: 'campos_imutaveis_divergentes', campo: 'valor_cents' };
  }
  if (existente.vencimento !== entrada.vencimento) {
    if (existente.status !== 'aberto') {
      throw new ErroViolacao([
        violacao('RN-FAT-06', 'vencimento', `Título ${existente.status} não aceita alteração de vencimento.`),
      ]);
    }
    return { ok: true, alterarVencimento: true };
  }
  return { ok: true, alterarVencimento: false };
}

/** RN-FAT-06: apenas título em status `aberto` aceita alteração de vencimento. */
export function validarAlteracaoVencimentoTitulo(
  titulo: { readonly status: StatusTitulo },
  novoVencimento: string,
): string {
  if (titulo.status !== 'aberto') {
    throw new ErroViolacao([
      violacao('RN-FAT-06', 'status', `Título ${titulo.status} não aceita alteração de vencimento.`),
    ]);
  }
  return novoVencimento;
}

/**
 * RN-FAT-06: cancelamento lógico do título via API REST (`DELETE /v1/titulos/:id` ou `PATCH` com `status: 'cancelado'`).
 * - Título com baixa (baixado ou aberto com saldo < valor) não pode ser cancelado;
 * - Título já cancelado devolve `jaCancelado: true` (idempotente);
 * - Título aberto sem baixa pode ser cancelado.
 */
export function validarCancelamentoTitulo(titulo: {
  readonly status: StatusTitulo;
  readonly valor_cents: number;
  readonly saldo_cents: number;
}): { readonly jaCancelado: boolean } {
  if (titulo.status === 'cancelado') {
    return { jaCancelado: true };
  }
  if (titulo.status === 'baixado' || titulo.saldo_cents < titulo.valor_cents) {
    throw new ErroViolacao([
      violacao('RN-FAT-06', 'status', 'Título com baixa registrada não pode ser cancelado; estorne as baixas antes.'),
    ]);
  }
  return { jaCancelado: false };
}

/**
 * RN-FAT-06 / RN-INF-20: resolve data civil (Manaus) e instante UTC da baixa externa, bloqueando data futura
 * e divergência entre `pago_em` e `data_baixa` quando ambos forem informados.
 */
export function resolverInstanteBaixaRest(
  entrada: { readonly pago_em?: string | undefined; readonly data_baixa?: string | undefined },
  agora: Date,
): { readonly dataCivil: string; readonly baixadoEm: Date } {
  const hojeManaus = dataCivilManaus(agora);
  if (entrada.pago_em) {
    const dt = new Date(entrada.pago_em);
    const civil = dataCivilManaus(dt);
    if (entrada.data_baixa && entrada.data_baixa !== civil) {
      throw new ErroViolacao([
        violacao('RN-FAT-06', 'data_baixa', 'data_baixa deve coincidir com a data civil (Manaus) de pago_em.'),
      ]);
    }
    if (civil > hojeManaus) {
      throw new ErroViolacao([violacao('RN-FAT-06', 'pago_em', 'A data da baixa não pode ser futura.')]);
    }
    return { dataCivil: civil, baixadoEm: dt };
  }
  const civil = entrada.data_baixa ?? hojeManaus;
  if (civil > hojeManaus) {
    throw new ErroViolacao([violacao('RN-FAT-06', 'data_baixa', 'A data da baixa não pode ser futura.')]);
  }
  const baixadoEm = entrada.data_baixa ? new Date(`${entrada.data_baixa}T12:00:00-04:00`) : agora;
  return { dataCivil: civil, baixadoEm };
}

/** RN-INF-18: título cancelado ou com `deleted_at` é tratado como inativo na API REST delta. */
export function tituloEstaAtivo(titulo: { readonly status: StatusTitulo; readonly deleted_at: string | null }): boolean {
  return titulo.deleted_at === null && titulo.status !== 'cancelado';
}

/** RN-INF-18: data de exclusão/cancelamento lógico para resposta REST e delta (`incluir_inativos=true`). */
export function dataExclusaoLogicaTitulo(titulo: {
  readonly status: StatusTitulo;
  readonly deleted_at: string | null;
  readonly updated_at: string;
}): string | null {
  if (titulo.deleted_at !== null) return titulo.deleted_at;
  return titulo.status === 'cancelado' ? titulo.updated_at : null;
}

/** RN-FAT-03 / RN-INF-19: download de XML autorizado só após guarda definitiva confirmada. */
export function validarLeituraXmlNotaRest(nota: { readonly status: StatusNota }): void {
  if (nota.status !== 'autorizada' && nota.status !== 'cancelada') {
    throw new ErroViolacao([
      violacao('RN-FAT-03', 'status', 'O XML autorizado só está disponível após a guarda definitiva da nota.'),
    ]);
  }
}

/** RN-FAT-03 / RN-FAT-08 / RN-INF-19: DANFE só existe para nota autorizada, cancelada ou EPEC registrada. */
export function validarLeituraDanfeNotaRest(nota: {
  readonly status: StatusNota;
  readonly tipo_emissao: TipoEmissao;
  readonly epec_protocolo?: string | null;
  readonly epec_autorizada_em?: string | null;
}): { readonly emEpec: boolean } {
  const emEpec =
    nota.tipo_emissao === 4
    && Boolean(nota.epec_protocolo)
    && Boolean(nota.epec_autorizada_em)
    && ['emitida_contingencia', 'em_autorizacao', 'rejeitada'].includes(nota.status);

  if (nota.status !== 'autorizada' && nota.status !== 'cancelada' && !emEpec) {
    throw new ErroViolacao([
      violacao('RN-FAT-03', 'status', 'O DANFE só existe para nota autorizada, cancelada ou EPEC com o evento registrado.'),
    ]);
  }
  return { emEpec };
}
