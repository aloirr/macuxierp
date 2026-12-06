/**
 * Contratos públicos do módulo integracao-fdv (Zod). Única parte importável por outros módulos e pelos shells.
 * Mudança incompatível = nova versão do contrato (@2) + ADR + recado aos consumidores.
 */
import { z } from 'zod';
import { EXTERNAL_ID_MAX } from '@macuxierp/platform-sdk/hub-v1';
import { CriticaPedido, ItemCortadoPedido, PosicaoOperacionalPedido, type Transacao } from '@macuxierp/platform-sdk';
import { QuantidadeAte4, type EntidadeHub } from './hub';

export { CriticaPedido, ItemCortadoPedido, PosicaoOperacionalPedido };

export const MODULO = 'integracao-fdv' as const;

/** Identificador do tenant (UUID). Repetido por módulo de propósito: o tipo vem sempre de contracts. */
export const TenantId = z.string().uuid();

export * from './credencial';
export * from './eventos';
export * from './hub';
export * from './ligacoes';
export * from './monitor';
export * from './parametros';
export * from './pausa';
export * from './pre-cadastro-rest';

/**
 * Cópia local, tolerante, do `PedidoParaErp` do Hub do FDV (T-0013 §5.2; nomes a conferir na T-0011/T-0017, P-1).
 * `passthrough`: campo novo do Hub não derruba o pedido. Item fora do contrato = `rejeitado` com `pedido_fora_do_contrato`.
 */
const UuidLido = z.string().uuid();
/** Chave do Hub (`external_id`, 1 a `EXTERNAL_ID_MAX` caracteres, comparada por bytes): a do kit (ex.: `C000123`) ou o UUID do ERP (ADR 0010). */
const ChaveHubLida = z.string().min(1).max(EXTERNAL_ID_MAX);
const DecimalLido = z.union([z.number(), z.string().regex(/^-?\d+(\.\d+)?$/)]);
const CentavosLido = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const ItemPedidoParaErpLido = z
  .object({
    sequencia: z.number().int().min(1),
    produto_external_id: ChaveHubLida,
    quantidade: DecimalLido,
    unidade: z.string().max(6).nullish(),
    fator: DecimalLido.nullish(),
    quantidade_venda: DecimalLido.nullish(),
    preco_unitario_cents: CentavosLido,
    desconto_cents: CentavosLido.nullish(),
    total_cents: CentavosLido,
    aplicacao: z.string().max(1000).nullish(),
  })
  .passthrough();
/** T-0158: campos de ajuste do `PedidoPush` do FDV; lidos no topo e, se ausentes, em `pagamento.*` (P-2 do desenho). % em decimal (2,5 = 2,5%). */
const AjusteLido = {
  discount_pct: DecimalLido.nullish(),
  acrescimo_pct: DecimalLido.nullish(),
  desconto_valor_cents: CentavosLido.nullish(),
  acrescimo_valor_cents: CentavosLido.nullish(),
  ajuste_em: z.enum(['pct', 'valor']).nullish(),
  /** RN-VEN-45: o financeiro do prazo, com sinal (positivo = acréscimo, negativo = desconto). */
  prazo_percentual_ajuste: DecimalLido.nullish(),
  /** `external_id` da tabela de preço (o `price_table_id` do FDV vale como sinônimo). */
  tabela_external_id: ChaveHubLida.nullish(),
  price_table_id: ChaveHubLida.nullish(),
};
export const PedidoParaErpLido = z
  .object({
    pedido_uuid: UuidLido,
    cliente_external_id: ChaveHubLida,
    vendedor_external_id: ChaveHubLida,
    filial: z.object({ external_id: ChaveHubLida.nullish() }).passthrough().nullish(),
    pagamento: z
      .object({ prazo_external_id: ChaveHubLida.nullish(), ...AjusteLido })
      .passthrough()
      .nullish(),
    criado_em: z.string().datetime({ offset: true }),
    aprovado_em: z.string().datetime({ offset: true }).nullish(),
    observacao: z.string().max(500).nullish(),
    frete: z.record(z.unknown()).nullish(),
    endereco_entrega: z.record(z.unknown()).nullish(),
    itens: z.array(ItemPedidoParaErpLido).min(1).max(500),
    total_cents: CentavosLido,
    ...AjusteLido,
    versao_contrato: z.string().max(20).nullish(),
    tentativa: z.number().int().nullish(),
  })
  .passthrough();
export type PedidoParaErpLido = z.infer<typeof PedidoParaErpLido>;

/** Entidades do Hub cujas chaves o ERP resolve para UUID pela porta `ResolvedorChaveErp` (ADR 0010, item 2). */
export type EntidadeChaveErp = Extract<EntidadeHub, 'cliente' | 'vendedor' | 'filial' | 'produto' | 'prazo_pagamento' | 'cliente_endereco'> | 'tabela_preco';

/** Status aceitos pelo Hub no retorno do pedido (doc 06; `retorno_enviado.status`). */
export const StatusRetornoHub = z.enum(['integrado', 'rejeitado_erp', 'faturado_parcial', 'faturado_total', 'cancelado']);
export type StatusRetornoHub = z.infer<typeof StatusRetornoHub>;

/** Chave de acesso que o Hub do FDV aceita em `nota.chave_acesso` (RN-INT-08/09): exatamente 44 dígitos. */
export const CHAVE_ACESSO_HUB_REGEX = /^\d{44}$/;

/** Corpo do `POST /integracao/v1/pedidos/{uuid}/retorno` (`RetornoErp` do Hub; T-0013 §6.2). Sem XML, sem dado pessoal. */
export const RetornoErp = z.object({
  versao_contrato: z.literal('v1'),
  pedido_uuid: UuidLido,
  status: StatusRetornoHub,
  numero_erp: z.string().min(1).max(30).optional(),
  motivo: z.string().max(300).optional(),
  nota: z
    .object({
      /** `NotaRetorno` do Hub (OpenAPI real, 24/11): `numero` é TEXTO (1 a 40) e `serie` texto (até 10) ou nulo; inteiro dá 400 `requisicao_invalida` (D3). */
      numero: z.string().min(1).max(40),
      serie: z.string().max(10).nullable(),
      /** Chave completa da nota, guardada no registro do retorno (dedupe de parcial); o Hub a ignora. Sai da cópia em `chave_acesso` na próxima versão (contract). */
      chave: z.string(),
      /** T-0105: `NotaRetorno.chave_acesso` (FDV v1.0.34); chave alfanumérica vai nula. */
      chave_acesso: z.string().regex(CHAVE_ACESSO_HUB_REGEX).nullable().optional(),
      emitida_em: z.string(),
      total_cents: CentavosLido,
      /** T-0132 (63 A): OPCIONAIS e atrás da bandeira `enviaStIpi`. Ausente = "sem regra"; 0 só com regra aplicada em TODOS os itens faturados desta nota. */
      v_icms_st_cents: CentavosLido.optional(),
      v_ipi_cents: CentavosLido.optional(),
    })
    .optional(),
  itens_faturados: z
    // `RetornoErp.itens_faturados` do Hub (OpenAPI real): `anyOf array minItems 1 | null`, não obrigatório. `[]` é inválido.
    .array(z.object({ sequencia: z.number().int().min(1), produto_external_id: ChaveHubLida, quantidade: QuantidadeAte4(), valor_cents: CentavosLido, v_icms_st_cents: CentavosLido.optional(), v_ipi_cents: CentavosLido.optional() }))
    .min(1)
    .nullable()
    .optional(),
  /** T-0220 (aditivo): estágio operacional, críticas estruturadas e itens cortados. */
  posicao_operacional: PosicaoOperacionalPedido.optional(),
  criticas: z.array(CriticaPedido).max(100).optional(),
  itens_cortados: z.array(ItemCortadoPedido).max(500).optional(),
  ocorrido_em: z.string().datetime(),
});
export type RetornoErp = z.infer<typeof RetornoErp>;

/**
 * Vendedor conferido no espelho do FDV (T-0105). Só o necessário: o UUID do ERP (quando já publicado), a chave do Hub, o nome
 * (campo do próprio espelho; nunca contato, documento ou outro dado pessoal) e se o registro segue ativo.
 */
export interface VendedorNoEspelhoFdv {
  vendedor_id?: string;
  external_id: string;
  nome?: string;
  ativo: boolean;
}
/**
 * Porta que o `cadastros` chama para vincular o vendedor no pré-cadastro do cliente vindo do FDV (`vendedor_external_id`).
 * Implementada no `integracao-fdv/api` (`criarConsultaVendedorFdv`), lendo só o schema `integracao_fdv` (registro_publicado,
 * entidade `vendedor`); nunca consulta o Hub. Roda na transação do tenant (RLS). Chave sem registro, ou de registro excluído,
 * devolve `null`; vendedor inativo devolve `ativo: false` (quem decide o que fazer é o chamador).
 */
export interface ConsultaVendedorFdv {
  vendedorPorExternalId(tx: Transacao, tenant: string, externalId: string): Promise<VendedorNoEspelhoFdv | null>;
}
