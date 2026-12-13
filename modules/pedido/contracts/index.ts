/**
 * Contratos públicos do módulo pedido (Zod). Única parte importável por outros módulos e pelos shells.
 * Mudança incompatível = nova versão do contrato (@2) + ADR + recado aos consumidores.
 */
import { z } from 'zod';
import {
  CriticaPedido,
  GatilhoFreteCif,
  ItemCortadoPedido,
  PosicaoOperacionalPedido,
  QueryListaDelta,
  RetornoOperacionalPedidoEntrada,
  SimulacaoImpostosEntrada,
  SimulacaoImpostosResposta,
} from '@macuxierp/platform-sdk';
import { ImpostoCalculado, RegraAplicada, TotalImpostoCalculado } from '@macuxierp/fiscal/contracts';
import { Centavos, Cliente as ClienteSchema, EnderecoCliente as EnderecoClienteSchema, Produto as ProdutoSchema, Qtd4, Uuid } from '@macuxierp/cadastros/contracts';

export * from './zeragem';
export {
  CriticaPedido,
  GatilhoFreteCif,
  ItemCortadoPedido,
  PosicaoOperacionalPedido,
  RetornoOperacionalPedidoEntrada,
  SimulacaoImpostosEntrada,
  SimulacaoImpostosResposta,
};

export const MODULO = 'pedido' as const;

/** Identificador do tenant (UUID). Repetido por módulo de propósito: o tipo vem sempre de contracts. */
export const TenantId = z.string().uuid();

// ---- Enumerações (T-0013 §2, §3.1, §4.3 e §8) ----
export const OrigemPedido = z.enum(['fdv', 'bko']);
export type OrigemPedido = z.infer<typeof OrigemPedido>;

/** RN-PED-02. */
export const StatusPedido = z.enum(['recebido', 'em_analise', 'aprovado', 'recusado', 'faturado_parcial', 'faturado', 'cancelado']);
export type StatusPedido = z.infer<typeof StatusPedido>;

/** RN-PED-03 e RN-PED-04 (T-0013 §3.1). Declarado na ordem de exibição das pendências. */
export const CodigoPendencia = z.enum([
  'cliente_inativo',
  'produto_inativo',
  'filial_nao_emissora',
  'condicao_ausente',
  'condicao_inativa',
  'prazo_incompleto',
  'prazo_acima_do_cliente',
  'preco_sem_tabela',
  'desconto_acima_maximo',
  'credito_sem_limite',
  'credito_excedido',
  'estoque_insuficiente',
]);
export type CodigoPendencia = z.infer<typeof CodigoPendencia>;

/** Pendência sem valor: é o que vai no evento e no banco (T-0013 §3.1). */
export const Pendencia = z.object({
  codigo: CodigoPendencia,
  bloqueante: z.boolean(),
  sequencia: z.number().int().min(1).nullable(),
  produto_id: Uuid.nullable(),
});
export type Pendencia = z.infer<typeof Pendencia>;

/**
 * Pendência com os valores esperado e informado: só na resposta da API e na tela, nunca no evento.
 * Unidade por código (inteiros):
 * - `desconto_acima_maximo`: pontos-base (esperado = desconto máximo da tabela; informado = desconto aplicado, arredondado para baixo);
 * - `credito_sem_limite`: centavos (esperado = limite do cliente, 0; informado = total do pedido);
 * - `credito_excedido`: centavos (esperado = limite do cliente; informado = títulos abertos + compromisso + este pedido);
 * - `estoque_insuficiente`: Qtd4 (esperado = saldo livre, já descontado o compromisso, mínimo 0; informado = quantidade pedida do produto);
 * - `prazo_acima_do_cliente`: dias (esperado = prazo médio do cliente; informado = prazo médio do prazo; RN-PED-07);
 * - demais códigos: nulos.
 */
export const PendenciaDetalhada = Pendencia.extend({
  esperado: z.number().int().nullable().default(null),
  informado: z.number().int().nullable().default(null),
});
export type PendenciaDetalhada = z.infer<typeof PendenciaDetalhada>;

/** Motivos (T-0013 §4.3). */
export const MotivoRecusa = z.enum([
  'preco_divergente',
  'credito_insuficiente',
  'estoque_insuficiente',
  'cliente_bloqueado',
  'pedido_duplicado',
  'condicao_nao_aceita',
  'outro',
]);
export type MotivoRecusa = z.infer<typeof MotivoRecusa>;
export const MotivoCancelamento = z.enum(['solicitacao_cliente', 'pedido_duplicado', 'sem_estoque', 'erro_lancamento', 'outro']);
export type MotivoCancelamento = z.infer<typeof MotivoCancelamento>;
export const MotivoCodigo = z.enum([...new Set([...MotivoRecusa.options, ...MotivoCancelamento.options])] as [MotivoRecusa | MotivoCancelamento, ...(MotivoRecusa | MotivoCancelamento)[]]);
export type MotivoCodigo = z.infer<typeof MotivoCodigo>;

/** Resposta de `GET /v1/pedido/motivos`: o catálogo com o texto em português (T-0013 §4.3), para a tela montar o seletor. */
export const CatalogoMotivos = z.object({
  recusa: z.array(z.object({ codigo: MotivoRecusa, texto: z.string() })),
  cancelamento: z.array(z.object({ codigo: MotivoCancelamento, texto: z.string() })),
});
export type CatalogoMotivos = z.infer<typeof CatalogoMotivos>;

const MotivoTexto = z.string().trim().min(1).max(300).nullable().default(null);
const exigeTextoEmOutro = (v: { motivo_codigo?: string; motivo_texto?: string | null; motivo?: string }, ctx: z.RefinementCtx) => {
  if (v.motivo_codigo === 'outro' && !v.motivo_texto && !v.motivo) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['motivo_texto'], message: "motivo_texto é obrigatório quando o motivo é 'outro'" });
  }
};

// ---- Entradas ----
export const ItemPedidoEntrada = z.object({
  produto_id: Uuid,
  /** Qtd4 (× 10^4), na unidade comercial do produto. */
  quantidade: Qtd4.positive(),
  /** T-0158: nulo = o preço base da tabela (preço da tabela com o financeiro do prazo, RN-PED-10); informado vale como está. */
  preco_unitario_centavos: Centavos.nullable().default(null),
  desconto_centavos: Centavos.default(0),
});
export type ItemPedidoEntrada = z.infer<typeof ItemPedidoEntrada>;

/** RN-PED-09/10 (T-0158): cabeçalho de ajuste, o mesmo do FDV. Percentuais em pontos-base (10 000 = 100%), valores em centavos. */
export const PctBp = z.number().int().min(0).max(10_000);
export const AjusteEm = z.enum(['pct', 'valor']);
export const AjusteCabecalhoEntrada = z.object({
  desconto_pct_bp: PctBp.default(0),
  acrescimo_pct_bp: PctBp.default(0),
  desconto_valor_centavos: Centavos.default(0),
  acrescimo_valor_centavos: Centavos.default(0),
  ajuste_em: AjusteEm.nullable().default(null),
});
export type AjusteCabecalhoEntrada = z.infer<typeof AjusteCabecalhoEntrada>;
/**
 * Os mesmos campos, opcionais no tipo (ausente = neutro: 0 e nulo). Para o pedido do FDV e o `aprovado@1`: quem monta esses
 * objetos hoje (integracao-fdv, faturamento) compila sem mudar até a etapa deles; quem lê usa `?? 0`.
 */
const AjusteCabecalhoOpcional = z.object({
  desconto_pct_bp: PctBp.optional(),
  acrescimo_pct_bp: PctBp.optional(),
  desconto_valor_centavos: Centavos.optional(),
  acrescimo_valor_centavos: Centavos.optional(),
  ajuste_em: AjusteEm.nullable().optional(),
});
/** Modalidade do frete (RN-PED-10 (4)): só CIF/FOB, sem valor e fora do total. */
export const ModalidadeFrete = z.enum(['CIF', 'FOB']);
/** Financeiro do prazo em pontos-base, com sinal (positivo = acréscimo, negativo = desconto). */
export const FinanceiroBp = z.number().int().min(-10_000).max(10_000);

/** RF-PED-02: pedido lançado no BKO. */
export const PedidoManualEntrada = z.object({
  filial_id: Uuid,
  cliente_id: Uuid,
  vendedor_id: Uuid.nullable().default(null),
  condicao_pagamento_id: Uuid.nullable().default(null),
  endereco_entrega_id: Uuid.nullable().default(null),
  observacao: z.string().max(500).nullable().default(null),
  itens: z.array(ItemPedidoEntrada).min(1).max(500),
  external_id: z.string().min(1).max(64).optional(),
  /** T-0158: nulo = a tabela do cliente. */
  tabela_preco_id: Uuid.nullable().default(null),
  /** T-0158: nulo = padrão do tenant (`frete_modalidade_padrao`). */
  frete_modalidade: ModalidadeFrete.nullable().default(null),
}).merge(AjusteCabecalhoEntrada);
export type PedidoManualEntrada = z.infer<typeof PedidoManualEntrada>;

export const Frete = z.object({
  modalidade: z.enum(['CIF', 'FOB']),
  transportadora: z.record(z.string(), z.unknown()).nullable().default(null),
  /** Centavos; nulo vale 0. Na v1 nem o FDV nem o BKO informam o valor (aditivo no @1, T-0021). */
  valor_centavos: Centavos.nullable().optional(),
});
export type Frete = z.infer<typeof Frete>;
/** Retrato do endereço de entrega: livre, mas sempre com `municipio_nome` (nulo quando desconhecido; aditivo no @1, T-0021). */
const RetratoEndereco = z.object({ municipio_nome: z.string().nullable().optional() }).passthrough();
export const EnderecoEntrega = z.object({ endereco_id: Uuid.nullable().default(null), retrato: RetratoEndereco.nullable().default(null) });
export type EnderecoEntrega = z.infer<typeof EnderecoEntrega>;

export const ItemPedidoFdvEntrada = z.object({
  sequencia: z.number().int().min(1),
  produto_id: Uuid,
  quantidade: Qtd4.positive(),
  unidade_venda: z.string().max(6).nullable().default(null),
  fator_venda: Qtd4.nullable().default(null),
  quantidade_venda: Qtd4.nullable().default(null),
  preco_unitario_centavos: Centavos,
  desconto_centavos: Centavos.default(0),
  total_informado_centavos: Centavos,
  aplicacao: z.string().max(1000).nullable().default(null),
});
export type ItemPedidoFdvEntrada = z.infer<typeof ItemPedidoFdvEntrada>;

/**
 * RF-PED-01: o `PedidoParaErp` já traduzido pelo `integracao-fdv` (T-0013 §5.2, coluna ERP).
 * O pedido do FDV já vem aprovado na origem e entra no ERP como `aprovado`, sem análise de crédito nem nova aprovação:
 * `recebido@1` com `pendencias: []` e `aprovado@1` com `automatica: true`, na mesma transação.
 * O total é sempre recalculado pelos itens; `total_informado_centavos` (e o do item) só fica guardado.
 */
export const PedidoFdvEntrada = z.object({
  pedido_uuid: Uuid,
  cliente_id: Uuid,
  vendedor_id: Uuid.nullable().default(null),
  filial_id: Uuid,
  condicao_pagamento_id: Uuid.nullable().default(null),
  /** UTC, ISO 8601. */
  emitido_em: z.string().datetime(),
  aprovado_origem_em: z.string().datetime().nullable().default(null),
  observacao: z.string().max(500).nullable().default(null),
  frete: Frete.nullable().default(null),
  endereco_entrega: EnderecoEntrega.nullable().default(null),
  total_informado_centavos: Centavos,
  itens: z.array(ItemPedidoFdvEntrada).min(1).max(500),
  /** T-0158: tabela do FDV já resolvida; nulo = sem chave conhecida (o preço vem do item). */
  tabela_preco_id: Uuid.nullable().optional(),
  /** T-0158: nulo = o financeiro da condição; informado vale o do FDV (RN-PED-10). */
  financeiro_pct_bp: FinanceiroBp.nullable().optional(),
}).merge(AjusteCabecalhoOpcional);
export type PedidoFdvEntrada = z.infer<typeof PedidoFdvEntrada>;

/** Recusa do recebimento do FDV (decisão de 21/11/2026, 23h10): problema de cadastro; a T-0016 devolve `rejeitado_erp`. */
export const CodigoRecusaRecebimento = z.enum([
  'modulo_pedido_inativo',
  'cliente_inexistente',
  'cliente_inativo',
  'produto_inexistente',
  'produto_inativo',
  'filial_inexistente',
  'filial_nao_emissora',
  'condicao_ausente',
  'condicao_inexistente',
  'condicao_inativa',
  'item_incoerente',
  'ajuste_incoerente',
]);
export type CodigoRecusaRecebimento = z.infer<typeof CodigoRecusaRecebimento>;

export const ResultadoRecebimentoFdv = z.discriminatedUnion('resultado', [
  // Criado: o pedido do FDV entra `aprovado`, ou `em_analise` com prazo incompleto ou não permitido ao cliente (RN-PED-07, emenda de 24/11). Repetido: devolve o status atual do pedido já existente.
  z.object({ resultado: z.literal('criado'), pedido_id: Uuid, numero: z.number().int().positive(), status: z.enum(['aprovado', 'em_analise']) }),
  z.object({ resultado: z.literal('repetido'), pedido_id: Uuid, numero: z.number().int().positive(), status: StatusPedido }),
  // `item_incoerente`: desconto maior que o valor do item (`verificarItens`) ou fração fora de KG e M (RN-CAD-17, com `motivo`). `ajuste_incoerente`: desconto e acréscimo do cabeçalho incoerentes (RN-PED-09, com `motivo`).
  z.object({ resultado: z.literal('recusado'), codigo: CodigoRecusaRecebimento, motivo: z.string().optional() }),
]);
export type ResultadoRecebimentoFdv = z.infer<typeof ResultadoRecebimentoFdv>;

export const AprovarEntrada = z.object({ justificativa: z.string().trim().min(1).max(500).optional() });
export type AprovarEntrada = z.infer<typeof AprovarEntrada>;
export const RecusarEntrada = z.object({ motivo_codigo: MotivoRecusa, motivo_texto: MotivoTexto }).superRefine(exigeTextoEmOutro);
export type RecusarEntrada = z.infer<typeof RecusarEntrada>;
export const CancelarEntrada = z.object({ motivo_codigo: MotivoCancelamento, motivo_texto: MotivoTexto }).superRefine(exigeTextoEmOutro);
export type CancelarEntrada = z.infer<typeof CancelarEntrada>;

// ---- Retratos dos cadastros (pick dos contratos; sem custo) ----
export const ClienteParaPedido = ClienteSchema.pick({
  id: true,
  tipo_pessoa: true,
  documento: true,
  razao_social: true,
  nome_fantasia: true,
  ind_ie_dest: true,
  ie: true,
  limite_credito_centavos: true,
  prazo_medio_dias: true,
  condicao_pagamento_id: true,
  tabela_preco_id: true,
  filial_id: true,
  vendedor_id: true,
  inativo: true,
}).extend({
  /** O `id` do endereço (T-0009, C-3) é o que `endereco_entrega_id` do pedido manual aponta; ausente = não dá para escolher por id. */
  enderecos: z.array(EnderecoClienteSchema.extend({ id: Uuid.optional(), municipio_nome: z.string().nullable().optional() })).min(1),
});
export type ClienteParaPedido = z.infer<typeof ClienteParaPedido>;
export const ProdutoParaPedido = ProdutoSchema.pick({
  id: true,
  external_id: true,
  codigo: true,
  descricao: true,
  unidade_comercial: true,
  ean: true,
  ncm: true,
  origem: true,
  inativo: true,
}).extend({ unidades: z.array(z.object({ unidade: z.string(), fator: Qtd4 }).passthrough()).default([]) });
export type ProdutoParaPedido = z.infer<typeof ProdutoParaPedido>;

// ---- Retratos gravados no pedido ----
export const ClienteRetrato = z.object({
  tipo_pessoa: z.enum(['PJ', 'PF']),
  documento: z.string(),
  razao_social: z.string(),
  nome_fantasia: z.string().nullable(),
  ie: z.string().nullable(),
  ind_ie_dest: z.enum(['1', '2', '9']),
  /** Endereço principal do destinatário (necessário à NF-e). */
  endereco: EnderecoClienteSchema.pick({
    logradouro: true,
    numero: true,
    complemento: true,
    bairro: true,
    municipio_ibge: true,
    uf: true,
    cep: true,
    pais_bacen: true,
  }).extend({ municipio_nome: z.string().nullable().optional() }),
});
export type ClienteRetrato = z.infer<typeof ClienteRetrato>;
export const ProdutoRetrato = z.object({
  codigo: z.string(),
  /** Chave externa do produto no recebimento do FDV; ausente em pedidos antigos. */
  external_id: ProdutoSchema.shape.external_id,
  descricao: z.string(),
  unidade_comercial: z.string(),
  ean: z.string().nullable(),
  ncm: z.string(),
  /** Origem da mercadoria (NF-e), do cadastro do produto (aditivo no @1, T-0021). */
  origem: ProdutoSchema.shape.origem,
});
export type ProdutoRetrato = z.infer<typeof ProdutoRetrato>;

const ItemAprovado = z.object({
  sequencia: z.number().int().min(1),
  produto_id: Uuid,
  produto_retrato: ProdutoRetrato,
  quantidade: Qtd4,
  preco_unitario_centavos: Centavos,
  desconto_centavos: Centavos,
  /** RN-PED-10 (2): parte do desconto/acréscimo do cabeçalho rateada no item (aditivo no @1, T-0158; ausente = 0). */
  desconto_rateado_centavos: Centavos.optional(),
  acrescimo_rateado_centavos: Centavos.optional(),
  /** = valorItem(qtd, preço) − desconto − desconto_rateado + acrescimo_rateado. */
  total_centavos: Centavos,
});

/** T-0013 §8.1: o pedido inteiro, para o faturamento montar a fila "a faturar" sem ler o schema `pedido`. */
export const PedidoAprovado = z.object({
  condicao_pagamento_id: Uuid.nullable(),
  /** Da condição de pagamento lida na aprovação (aditivo no @1, T-0021); sem condição, os três são nulos. */
  forma_tpag: z.string().regex(/^\d{2}$/).nullable().default(null),
  forma_codigo: z.string().nullable().default(null),
  forma_nome: z.string().nullable().default(null),
  tabela_preco_id: Uuid.nullable(),
  emitido_em: z.string().datetime(),
  observacao: z.string().nullable(),
  /** Dado pessoal: só aqui e na tabela `pedido.pedido` (P9). */
  cliente_retrato: ClienteRetrato,
  endereco_entrega: EnderecoEntrega.nullable(),
  frete: Frete.nullable(),
  itens: z.array(ItemAprovado).min(1),
  /** RN-PED-10: = subtotal_itens − desconto_cabecalho + acrescimo_cabecalho (sem financeiro e sem frete). */
  total_centavos: Centavos,
  /** T-0158, aditivo no @1: o cabeçalho de ajuste (padrão neutro = evento antigo). */
  desconto_pct_bp: PctBp.optional(),
  acrescimo_pct_bp: PctBp.optional(),
  desconto_valor_centavos: Centavos.optional(),
  acrescimo_valor_centavos: Centavos.optional(),
  ajuste_em: AjusteEm.nullable().optional(),
  financeiro_pct_bp: FinanceiroBp.optional(),
  subtotal_itens_centavos: Centavos.optional(),
  desconto_cabecalho_centavos: Centavos.optional(),
  acrescimo_cabecalho_centavos: Centavos.optional(),
  /** Com sinal, só informação: já está nos preços dos itens e não soma no total. */
  financeiro_info_centavos: z.number().int().optional(), // valor gravado ao gravar/ajustar (RN-PED-10 (1)); fonte única de lista, detalhe e evento
});
export type PedidoAprovado = z.infer<typeof PedidoAprovado>;

// ---- Detalhe e lista (API) ----
const ItemPedido = ItemAprovado.extend({
  unidade_venda: z.string().nullable(),
  preco_tabela_centavos: Centavos.nullable(),
  desconto_maximo_bp: z.number().int().min(0).max(10_000).nullable(),
  total_informado_centavos: Centavos.nullable(),
  quantidade_faturada: Qtd4,
  aplicacao: z.string().nullable(),
  /** RN-PED-10 (2): = descontoLiquidoItem (desconto do item + rateado − acréscimo rateado); negativo = acréscimo líquido. */
  desconto_liquido_centavos: z.number().int(),
});
export type ItemPedido = z.infer<typeof ItemPedido>;

export const HistoricoPedido = z.object({
  de: StatusPedido.nullable(),
  para: StatusPedido,
  ator_tipo: z.enum(['usuario', 'sistema']),
  ator_id: Uuid.nullable(),
  motivo_codigo: z.string().nullable(),
  motivo_texto: z.string().nullable(),
  ocorrido_em: z.string().datetime(),
});
export type HistoricoPedido = z.infer<typeof HistoricoPedido>;

export const DecisaoPedido = z.object({
  decisao: z.enum(['aprovado', 'recusado']),
  automatica: z.boolean(),
  decidido_por: Uuid.nullable(),
  perfil: z.string().nullable(),
  pendencias_aceitas: z.array(Pendencia),
  justificativa: z.string().nullable(),
  motivo_codigo: z.string().nullable(),
  motivo_texto: z.string().nullable(),
  decidido_em: z.string().datetime(),
});
export type DecisaoPedido = z.infer<typeof DecisaoPedido>;

export const PedidoLista = z.object({
  id: Uuid,
  numero: z.number().int().positive(),
  /** Prefixo + número (RN-PED-08, T-0152): como as pessoas veem. Sem prefixo gravado, igual ao número. */
  numero_exibicao: z.string().optional(),
  origem: OrigemPedido,
  status: StatusPedido,
  filial_id: Uuid,
  cliente_id: Uuid,
  cliente_razao_social: z.string(),
  vendedor_id: Uuid.nullable(),
  emitido_em: z.string().datetime(),
  total_centavos: Centavos,
  pendencias: z.number().int().min(0),
  /** T-0158 (RN-PED-10), aditivos: os valores da lista. Tabela = Σ qtd × preço da tabela puro; Financ. e Desc./Acrésc. em R$ e em pontos-base. */
  valor_tabela_centavos: Centavos.optional(),
  financeiro_pct_bp: FinanceiroBp.optional(),
  financeiro_info_centavos: z.number().int().optional(), // valor gravado ao gravar/ajustar (RN-PED-10 (1))
  desconto_centavos: Centavos.optional(),
  desconto_pct_bp: z.number().int().min(0).optional(),
  acrescimo_centavos: Centavos.optional(),
  acrescimo_pct_bp: z.number().int().min(0).optional(),
  condicao_pagamento_id: Uuid.nullable().optional(),
  /** RN-PED-11, aditivo: `total_informado − total` do pedido do FDV quando diferente de 0; a lista mostra o selo "⚠ Total". */
  divergencia_total_centavos: z.number().int().nullable().optional(),
});
export type PedidoLista = z.infer<typeof PedidoLista>;

export const Pedido = PedidoAprovado.omit({ itens: true }).extend({
  /** `documento` nulo = o perfil (vendedor) não pode ver o documento do cliente (LGPD). */
  cliente_retrato: ClienteRetrato.extend({ documento: z.string().nullable() }),
  id: Uuid,
  numero: z.number().int(),
  /** Prefixo + número (RN-PED-08, T-0152): como as pessoas veem. Sem prefixo gravado, igual ao número. */
  numero_exibicao: z.string().optional(),
  origem: OrigemPedido,
  pedido_uuid: Uuid.nullable(),
  external_id: z.string().nullable(),
  status: StatusPedido,
  filial_id: Uuid,
  cliente_id: Uuid,
  vendedor_id: Uuid.nullable(),
  /** RN-CAD-22: retrato da hierarquia do momento em que o pedido entrou no ERP (ids de usuário, opacos). */
  supervisor_id: Uuid.nullable().optional(),
  gerente_id: Uuid.nullable().optional(),
  total_informado_centavos: Centavos.nullable(),
  /** RN-PED-11: `total_informado − total` quando diferente de 0 (pedido do FDV); nulo no manual e quando bate. */
  divergencia_total_centavos: z.number().int().nullable().optional(),
  /** T-0158: valores efetivos do resumo (RN-PED-10). `desconto_pct_bp`/`acrescimo_pct_bp` acima são o digitado; estes, o resultado sobre tabela + financeiro. */
  valor_tabela_centavos: Centavos.optional(),
  desconto_centavos: Centavos.optional(),
  desconto_efetivo_pct_bp: z.number().int().min(0).optional(),
  acrescimo_centavos: Centavos.optional(),
  acrescimo_efetivo_pct_bp: z.number().int().min(0).optional(),
  valor_faturado_centavos: Centavos,
  aprovado_origem_em: z.string().datetime().nullable(),
  itens: z.array(ItemPedido),
  pendencias: z.array(PendenciaDetalhada),
  historico: z.array(HistoricoPedido),
  decisao: DecisaoPedido.nullable(),
  /** T-0220 (aditivo): retorno operacional estruturado do pedido. */
  posicao_operacional: PosicaoOperacionalPedido.nullable().optional(),
  criticas: z.array(CriticaPedido).optional(),
  itens_cortados: z.array(ItemCortadoPedido).optional(),
  updated_at: z.string().datetime(),
});
export type Pedido = z.infer<typeof Pedido>;

// ---- Eventos pedido.pedido.*@1 (T-0013 §8; payload sem dado pessoal, exceto o retrato em PedidoAprovado, P9) ----
export const EVENTO_PEDIDO_RECEBIDO = 'pedido.pedido.recebido@1' as const;
export const EVENTO_PEDIDO_APROVADO = 'pedido.pedido.aprovado@1' as const;
export const EVENTO_PEDIDO_RECUSADO = 'pedido.pedido.recusado@1' as const;
export const EVENTO_PEDIDO_CANCELADO = 'pedido.pedido.cancelado@1' as const;
export const EVENTO_PEDIDO_FATURADO = 'pedido.pedido.faturado@1' as const;
export const EVENTO_PEDIDO_RETORNO_OPERACIONAL = 'pedido.pedido.retorno_operacional@1' as const;

export const PedidoEventoBase = z.object({
  pedido_id: Uuid,
  numero: z.number().int().positive(),
  origem: OrigemPedido,
  pedido_uuid: Uuid.nullable(),
  status: StatusPedido,
  status_anterior: StatusPedido.nullable(),
  filial_id: Uuid,
  cliente_id: Uuid,
  vendedor_id: Uuid.nullable(),
  /** RN-CAD-22 (aditivo, ADR 0025). */
  supervisor_id: Uuid.nullable().optional(),
  gerente_id: Uuid.nullable().optional(),
  total_centavos: Centavos,
});
export type PedidoEventoBase = z.infer<typeof PedidoEventoBase>;

export const PedidoRecebidoV1 = PedidoEventoBase.extend({ pendencias: z.array(CodigoPendencia) });
export type PedidoRecebidoV1 = z.infer<typeof PedidoRecebidoV1>;
export const PedidoAprovadoV1 = PedidoEventoBase.extend({ automatica: z.boolean(), pedido: PedidoAprovado });
export type PedidoAprovadoV1 = z.infer<typeof PedidoAprovadoV1>;
/** P9: texto livre só existe quando o motivo é `outro`. */
const textoSoEmOutro = (v: { motivo_codigo: string; motivo_texto: string | null }, ctx: z.RefinementCtx) => {
  if (v.motivo_codigo !== 'outro' && v.motivo_texto !== null) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['motivo_texto'], message: "motivo_texto só vale quando o motivo é 'outro'" });
  }
};
export const PedidoRecusadoV1 = PedidoEventoBase.extend({ motivo_codigo: MotivoRecusa, motivo_texto: z.string().nullable() }).superRefine(textoSoEmOutro);
export type PedidoRecusadoV1 = z.infer<typeof PedidoRecusadoV1>;
export const PedidoCanceladoV1 = PedidoEventoBase.extend({ motivo_codigo: MotivoCancelamento, motivo_texto: z.string().nullable() }).superRefine(textoSoEmOutro);
export type PedidoCanceladoV1 = z.infer<typeof PedidoCanceladoV1>;
/**
 * Cópia do `CHAVE_ACESSO_REGEX` de `modules/faturamento/contracts` (CNPJ alfanumérico: 6 dígitos, 12 de A-Z/0-9, 26 dígitos).
 * Não se importa do faturamento, que depende do pedido; mantenha igual à origem.
 */
const CHAVE_ACESSO_REGEX = /^\d{6}[A-Z0-9]{12}\d{26}$/;

/**
 * ICMS-ST e IPI por regra (T-0132, RN-FIS-05, decisão 63 A), copiados do cálculo fiscal da nota; aditivo no @1.
 * Centavos; alíquota com 4 casas (180000 = 18,0000%). Campo ausente = "sem regra"; zero COM regra é legítimo.
 * Reexportados de `modules/fiscal/contracts` (fonte única), com alias para os nomes que o pedido já usava.
 */
export const ImpostoCalculadoPedido = ImpostoCalculado;
export const TotalImpostoCalculadoPedido = TotalImpostoCalculado;
export const RegraAplicadaPedido = RegraAplicada;

export const PedidoFaturadoV1 = PedidoEventoBase.extend({
  ambiente: z.enum(['homologacao', 'producao']),
  /** Faturamento real com NF-e simulada (T-0015): copiado da nota. Para o FDV tudo é real. */
  conta_como_real: z.boolean().optional(),
  nota: z.object({
    id: Uuid,
    numero: z.number().int(),
    serie: z.number().int(),
    chave: z.string().regex(CHAVE_ACESSO_REGEX),
    emitida_em: z.string().datetime(),
    total_centavos: Centavos,
    /** Total de ST e de IPI por regra, só dos itens faturados nesta nota; omitido se algum deles não tem regra daquele imposto. */
    calc_st: TotalImpostoCalculadoPedido.optional(),
    calc_ipi: TotalImpostoCalculadoPedido.optional(),
  }),
  itens_faturados: z.array(z.object({
    sequencia: z.number().int().min(1), produto_id: Uuid, quantidade: Qtd4, valor_centavos: Centavos,
    regra_aplicada: RegraAplicadaPedido.optional(),
    calc_st: ImpostoCalculadoPedido.optional(),
    calc_ipi: ImpostoCalculadoPedido.optional(),
  })),
});
export type PedidoFaturadoV1 = z.infer<typeof PedidoFaturadoV1>;

export const PedidoRetornoOperacionalV1 = PedidoEventoBase.extend({
  posicao_operacional: PosicaoOperacionalPedido,
  posicao_operacional_anterior: PosicaoOperacionalPedido.nullable(),
  criticas: z.array(CriticaPedido),
  itens_cortados: z.array(ItemCortadoPedido),
});
export type PedidoRetornoOperacionalV1 = z.infer<typeof PedidoRetornoOperacionalV1>;

/** Nome do evento → schema do payload (mesmo formato do cadastros). */
export const EVENTOS = {
  [EVENTO_PEDIDO_RECEBIDO]: PedidoRecebidoV1,
  [EVENTO_PEDIDO_APROVADO]: PedidoAprovadoV1,
  [EVENTO_PEDIDO_RECUSADO]: PedidoRecusadoV1,
  [EVENTO_PEDIDO_CANCELADO]: PedidoCanceladoV1,
  [EVENTO_PEDIDO_FATURADO]: PedidoFaturadoV1,
  [EVENTO_PEDIDO_RETORNO_OPERACIONAL]: PedidoRetornoOperacionalV1,
} as const;
export type NomeEventoPedido = keyof typeof EVENTOS;

/** Porta `SituacaoPedidoParaFaturar` (T-0021): status e saldo por item, lidos com `FOR SHARE` na transação da nota. */
export const SituacaoPedidoParaFaturar = z.object({
  status: StatusPedido,
  itens: z.array(z.object({ sequencia: z.number().int().min(1), quantidade: Qtd4, quantidade_faturada: Qtd4 })),
});
export type SituacaoPedidoParaFaturar = z.infer<typeof SituacaoPedidoParaFaturar>;

// ---- Parâmetros › Vendas e pedido, parte do pedido (T-0152, ADR 0026; RN-PED-08) ----
/** Padrão de hoje: o número inicial não reserva nada (o contador de hoje manda). */
export const NUMERO_INICIAL_PADRAO = 1;
/** Teto: cabe sem perda no número de JavaScript e na coluna `bigint`. */
export const NUMERO_INICIAL_MAXIMO = 999_999_999_999;
/** Prefixo: até 10 caracteres entre letras, dígitos e hífen. */
export const PREFIXO_MAXIMO = 10;

/**
 * Seção Vendas e pedido, parte do pedido (`GET|PUT /v1/pedido/parametros/vendas-e-pedido`). `.default()` em todo campo: o
 * padrão é o comportamento de hoje. `numero_inicial` é o piso do próximo número do ERP (o contador nunca volta, RN-PED-08);
 * o `prefixo` só enfeita a exibição. O pedido do FDV mantém a numeração do FDV.
 */
export const ParametrosVendasEPedido = z.object({
  prefixo: z.string().max(PREFIXO_MAXIMO).regex(/^[A-Za-z0-9-]*$/, 'Use só letras, dígitos e hífen').default(''),
  numero_inicial: z.number().int().min(1).max(NUMERO_INICIAL_MAXIMO).default(NUMERO_INICIAL_PADRAO),
  /** T-0158 (RN-PED-10 (4)): modalidade do frete quando o pedido não informa. */
  frete_modalidade_padrao: ModalidadeFrete.default('CIF'),
});
export type ParametrosVendasEPedido = z.infer<typeof ParametrosVendasEPedido>;

// ---- API REST Central `/v1/pedidos` (T-0168 Fase 3A, ADR 0027 §§2.2, 3, 4; RN-INF-15..24) ----

/** Query de `GET /v1/pedidos`: cursor delta opaco + filtros operacionais opcionais (ADR 0027 §4). */
export const QueryPedidosRest = QueryListaDelta.extend({
  status: StatusPedido.optional(),
  cliente_id: Uuid.optional(),
  filial_id: Uuid.optional(),
  origem: OrigemPedido.optional(),
});
export type QueryPedidosRest = z.infer<typeof QueryPedidosRest>;

const ExternalIdPedidoRest = z.string().trim().min(1).max(64);
const MotivoTextoOpcional = MotivoTexto.removeDefault().optional();

function conferirParCentavos(
  centavos: number | null | undefined,
  cents: number | null | undefined,
  prefixo: string,
  ctx: z.RefinementCtx,
): void {
  if (centavos !== undefined && cents !== undefined && centavos !== cents) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: [`${prefixo}_cents`],
      message: `${prefixo}_cents e ${prefixo}_centavos não podem divergir`,
    });
  }
}

const ChaveExternaRest = z.string().trim().min(1).max(200);
const QuantidadeDecimalRest = z.union([
  z.number().finite().positive(),
  z.string().trim().regex(/^\d+(?:\.\d{1,4})?$/).refine((v) => Number(v) > 0, 'Quantidade deve ser positiva'),
]);
const PercentualDecimalRest = z.union([
  z.number().finite(),
  z.string().trim().regex(/^[+-]?\d+(?:\.\d{1,4})?$/),
]);
const FilialRestEntrada = z.object({
  codigo: z.string().trim().max(30).optional(),
  external_id: ChaveExternaRest.nullable().optional(),
  nome: z.string().max(120).nullable().optional(),
  padrao: z.boolean().nullable().optional(),
});
const PagamentoFdvRestEntrada = z.object({
  forma_codigo: z.string().max(30).nullable().optional(),
  forma_external_id: ChaveExternaRest.nullable().optional(),
  prazo_codigo: z.string().max(30).nullable().optional(),
  prazo_external_id: ChaveExternaRest.nullable().optional(),
  parcelas_dias: z.array(z.number().int().min(0).max(365)).optional(),
  prazo_medio_dias: z.number().int().min(0).max(365).nullable().optional(),
  percentual_ajuste: PercentualDecimalRest.nullable().optional(),
  prazo_percentual_ajuste: PercentualDecimalRest.nullable().optional(),
  tabela_external_id: ChaveExternaRest.nullable().optional(),
  price_table_id: ChaveExternaRest.nullable().optional(),
}).passthrough();
const FreteRestEntrada = z.object({
  modalidade: ModalidadeFrete,
  transportadora: z.record(z.unknown()).nullable().optional().default(null),
});
const DataHoraIsoRest = z.string().datetime({ offset: true });

/** Item aceito em `POST /v1/pedidos` (suporta UUIDs do ERP, `produto_external_id` do Consumidor ERP REST e alias `*_cents` da RN-INF-20). */
export const ItemPedidoRestCriarEntrada = z
  .object({
    sequencia: z.number().int().min(1).optional(),
    produto_id: Uuid.optional(),
    produto_external_id: ChaveExternaRest.optional(),
    /** Qtd4 (× 10^4) quando informado por `produto_id`, ou decimal da unidade base quando enviado via `produto_external_id` (FDV). */
    quantidade: z.union([Qtd4.positive(), QuantidadeDecimalRest]),
    unidade_venda: z.string().max(6).nullable().optional(),
    unidade: z.string().max(6).nullable().optional(),
    fator_venda: Qtd4.nullable().optional(),
    fator: QuantidadeDecimalRest.nullable().optional(),
    quantidade_venda: z.union([Qtd4.positive(), QuantidadeDecimalRest]).nullable().optional(),
    preco_unitario_centavos: Centavos.nullable().optional(),
    preco_unitario_cents: Centavos.nullable().optional(),
    desconto_centavos: Centavos.nullable().optional(),
    desconto_cents: Centavos.nullable().optional(),
    total_informado_centavos: Centavos.nullable().optional(),
    total_informado_cents: Centavos.nullable().optional(),
    total_cents: Centavos.nullable().optional(),
    aplicacao: z.string().max(1000).nullable().optional(),
  })
  .superRefine((item, ctx) => {
    if (!item.produto_id && !item.produto_external_id) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['produto_id'],
        message: 'Informe produto_id (UUID) ou produto_external_id',
      });
    }
    if (item.produto_id && !item.produto_external_id && !Qtd4.positive().safeParse(item.quantidade).success) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['quantidade'],
        message: 'quantidade deve ser inteiro positivo em Qtd4 quando produto_id é informado',
      });
    }
    conferirParCentavos(item.preco_unitario_centavos, item.preco_unitario_cents, 'preco_unitario', ctx);
    conferirParCentavos(item.desconto_centavos, item.desconto_cents, 'desconto', ctx);
    conferirParCentavos(item.total_informado_centavos, item.total_informado_cents, 'total_informado', ctx);
  });
export type ItemPedidoRestCriarEntrada = z.infer<typeof ItemPedidoRestCriarEntrada>;

/** Corpo de `POST /v1/pedidos`: recebe pedido externo (e-commerce/integrador ou Macuxi FDV via Consumidor ERP REST). */
export const PedidoRestCriarEntrada = z
  .object({
    origem: OrigemPedido.optional(),
    external_id: ExternalIdPedidoRest.nullable().optional(),
    /** UUID de origem quando o consumidor envia no formato Macuxi FDV (infere `origem: 'fdv'`). */
    pedido_uuid: Uuid.optional(),
    filial_id: Uuid.optional(),
    filial_external_id: ChaveExternaRest.nullable().optional(),
    filial: FilialRestEntrada.nullable().optional(),
    cliente_id: Uuid.optional(),
    cliente_external_id: ChaveExternaRest.optional(),
    vendedor_id: Uuid.nullable().default(null),
    vendedor_external_id: ChaveExternaRest.nullable().optional(),
    condicao_pagamento_id: Uuid.nullable().default(null),
    condicao_pagamento_external_id: ChaveExternaRest.nullable().optional(),
    condicao_pagamento_erp: ChaveExternaRest.nullable().optional(),
    pagamento: PagamentoFdvRestEntrada.nullable().optional(),
    endereco_entrega_id: Uuid.nullable().default(null),
    endereco_entrega: z.union([EnderecoEntrega.strict(), z.record(z.unknown())]).nullable().optional(),
    frete: FreteRestEntrada.nullable().optional(),
    frete_modalidade: ModalidadeFrete.nullable().default(null),
    tabela_preco_id: Uuid.nullable().default(null),
    tabela_preco_external_id: ChaveExternaRest.nullable().optional(),
    tabela_external_id: ChaveExternaRest.nullable().optional(),
    price_table_id: ChaveExternaRest.nullable().optional(),
    financeiro_pct_bp: FinanceiroBp.nullable().optional(),
    prazo_percentual_ajuste: PercentualDecimalRest.nullable().optional(),
    emitido_em: DataHoraIsoRest.optional(),
    criado_em: DataHoraIsoRest.optional(),
    aprovado_origem_em: DataHoraIsoRest.nullable().optional(),
    aprovado_em: DataHoraIsoRest.nullable().optional(),
    observacao: z.string().max(500).nullable().default(null),
    total_informado_centavos: Centavos.nullable().optional(),
    total_informado_cents: Centavos.nullable().optional(),
    total_cents: Centavos.nullable().optional(),
    desconto_total_cents: Centavos.nullable().optional(),
    acrescimo_total_cents: Centavos.nullable().optional(),
    desconto_valor_cents: Centavos.nullable().optional(),
    acrescimo_valor_cents: Centavos.nullable().optional(),
    desconto_pct: PercentualDecimalRest.nullable().optional(),
    discount_pct: PercentualDecimalRest.nullable().optional(),
    acrescimo_pct: PercentualDecimalRest.nullable().optional(),
    itens: z.array(ItemPedidoRestCriarEntrada).min(1).max(500),
  })
  .merge(AjusteCabecalhoEntrada)
  .superRefine((p, ctx) => {
    conferirParCentavos(p.total_informado_centavos, p.total_informado_cents, 'total_informado', ctx);
    const origemEfetiva = p.origem ?? (p.pedido_uuid ? 'fdv' : 'bko');
    if (!p.cliente_id && !p.cliente_external_id) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['cliente_id'],
        message: 'Informe cliente_id (UUID) ou cliente_external_id',
      });
    }
    if (origemEfetiva !== 'fdv' && !p.filial_id && !p.filial_external_id && !p.filial?.external_id) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['filial_id'],
        message: 'Informe filial_id (UUID) ou filial_external_id',
      });
    }
    if (origemEfetiva === 'fdv') {
      const uuidCandidato = p.pedido_uuid ?? p.external_id ?? '';
      if (!z.string().uuid().safeParse(uuidCandidato).success) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['external_id'],
          message: 'Pedido com origem fdv exige pedido_uuid ou external_id em formato UUID válido',
        });
      }
      if (p.pedido_uuid && p.external_id && p.pedido_uuid.toLowerCase() !== p.external_id.toLowerCase()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['external_id'],
          message: 'pedido_uuid e external_id devem coincidir quando ambos forem informados',
        });
      }
      p.itens.forEach((item, idx) => {
        const preco = item.preco_unitario_centavos ?? item.preco_unitario_cents;
        if (preco === null || preco === undefined) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['itens', idx, 'preco_unitario_centavos'],
            message: 'Pedido com origem fdv exige preco_unitario_centavos (ou preco_unitario_cents) em cada item',
          });
        }
      });
    }
  });
export type PedidoRestCriarEntrada = z.infer<typeof PedidoRestCriarEntrada>;

/** Corpo de `PATCH /v1/pedidos/:id`: atualização controlada de status e/ou observação (RN-PED-02). */
export const PedidoRestPatchEntrada = z
  .object({
    status: StatusPedido.optional(),
    observacao: z.string().max(500).nullable().optional(),
    motivo: z.string().trim().min(3).max(300).optional(),
    motivo_codigo: MotivoCodigo.optional(),
    motivo_texto: MotivoTextoOpcional,
    justificativa: z.string().trim().min(1).max(500).optional(),
  })
  .superRefine((v, ctx) => {
    if (v.status === undefined && v.observacao === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['status'],
        message: 'Informe ao menos status ou observacao para atualizar o pedido',
      });
    }
    exigeTextoEmOutro(v, ctx);
  });
export type PedidoRestPatchEntrada = z.infer<typeof PedidoRestPatchEntrada>;

/** Corpo de `POST /v1/pedidos/:id/cancelar` (compatível com OpenAPI/Simulador `{ motivo }` e com `motivo_codigo`). */
export const PedidoRestCancelarEntrada = z
  .object({
    motivo: z.string().trim().min(3).max(300).optional(),
    motivo_codigo: MotivoCancelamento.optional(),
    motivo_texto: MotivoTextoOpcional,
  })
  .superRefine((v, ctx) => {
    if (!v.motivo && !v.motivo_codigo) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['motivo'],
        message: 'Informe motivo (mínimo 3 caracteres) ou motivo_codigo',
      });
    }
    exigeTextoEmOutro(v, ctx);
  });
export type PedidoRestCancelarEntrada = z.infer<typeof PedidoRestCancelarEntrada>;
