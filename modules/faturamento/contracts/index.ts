/**
 * Contratos públicos do módulo faturamento (Zod). Única parte importável por outros módulos e pelos shells.
 * Mudança incompatível = nova versão do contrato (@2) + ADR + recado aos consumidores.
 */
import { ConsultaPaginada, QueryListaDelta } from '@macuxierp/platform-sdk';
import { z } from 'zod';

export const MODULO = 'faturamento' as const;

/** Identificador do tenant (UUID). Repetido por módulo de propósito: o tipo vem sempre de contracts. */
export const TenantId = z.string().uuid();

/** Tipos de campo vindos de cadastros (o faturamento já depende dele). */
export { Centavos, Qtd4, Uuid } from '@macuxierp/cadastros/contracts';
import { Centavos, Qtd4, Uuid } from '@macuxierp/cadastros/contracts';
import { ImpostoCalculado, RegraAplicada, TotalImpostoCalculado } from '@macuxierp/fiscal/contracts';

export const Ambiente = z.enum(['homologacao', 'producao']);
export type Ambiente = z.infer<typeof Ambiente>;

/** Máquina de estados da nota (RN-FAT-02, RN-FAT-03, RN-FAT-07). Espelha o CHECK de `faturamento.nota.status`. */
export const StatusNota = z.enum([
  'rascunho',
  'em_autorizacao',
  'autorizada_guarda_pendente',
  'autorizada',
  'rejeitada',
  'denegada',
  'cancelada',
  'emitida_contingencia',
  'inutilizada',
]);
export type StatusNota = z.infer<typeof StatusNota>;

/** tpEmis: 1 normal, 4 EPEC, 6 SVC-AN, 7 SVC-RS (RN-FAT-05, ADR 0011). */
export const TipoEmissao = z.union([z.literal(1), z.literal(4), z.literal(6), z.literal(7)]);
export type TipoEmissao = z.infer<typeof TipoEmissao>;

/**
 * Chave de acesso de 44 posições. CNPJ alfanumérico (NT 2025.001, válido desde jul/2026): as 12 primeiras posições do CNPJ
 * aceitam A-Z e 0-9; os 2 DV do CNPJ e todo o resto seguem numéricos. Única fonte do regex (domain e api importam daqui).
 */
export const CHAVE_ACESSO_REGEX = /^\d{6}[A-Z0-9]{12}\d{26}$/;
export const ChaveAcesso = z.string().regex(CHAVE_ACESSO_REGEX);
export type ChaveAcesso = z.infer<typeof ChaveAcesso>;

/** Número de protocolo de autorização (nProt). */
export const Protocolo = z.string().min(1).max(20);

/** Identificação da nota nos eventos. `chave_acesso` e `protocolo` são nulos na rejeição antes da autorização. */
export const NotaEvento = z.object({
  id: Uuid,
  filial_id: Uuid,
  cliente_id: Uuid,
  serie: z.number().int().min(0).max(999),
  numero: z.number().int().min(1).max(999_999_999),
  chave_acesso: ChaveAcesso.nullable(),
  emitida_em: z.string().datetime(),
  total_centavos: Centavos,
  protocolo: Protocolo.nullable(),
});
export type NotaEvento = z.infer<typeof NotaEvento>;

/** `produto_id` e `filial_id` (opcionais, aditivos no @1) servem ao consumidor de estoque; `quantidade` é Qtd4 (inteiro, escala 4). */
export const ItemNotaEvento = z.object({
  sequencia: z.number().int().min(1),
  quantidade: Qtd4,
  valor_centavos: Centavos,
  produto_id: Uuid.optional(),
  filial_id: Uuid.optional(),
  /** RN-FIS-05 (aditivo no @1): ICMS-ST e IPI do item por regra do fiscal. Omitidos sem regra; 0 só com regra. O XML da NF-e não os usa (segue o Manual, com 0). */
  regra_aplicada: RegraAplicada.optional(),
  calc_st: ImpostoCalculado.optional(),
  calc_ipi: ImpostoCalculado.optional(),
});
export type ItemNotaEvento = z.infer<typeof ItemNotaEvento>;

/**
 * Base dos eventos de nota (agregado = `nota.id`). Campos que o pedido (T-0013 §8.1) e a integração-fdv (T-0009 C-5)
 * leem com leitor tolerante. Só `ambiente = producao` vira faturamento real no FDV (RN-FAT-04, M7).
 */
const BaseEventoNota = z.object({
  pedido_id: Uuid,
  ambiente: Ambiente,
  nota: NotaEvento,
  itens: z.array(ItemNotaEvento).min(1),
  vendedor_id: Uuid.nullable(),
  /** RN-CAD-22 (aditivo no @1, ADR 0025): supervisor e gerente copiados do pedido na emissão (ids de usuário, opacos); ausente = nota anterior ao retrato. */
  supervisor_id: Uuid.nullable().optional(),
  gerente_id: Uuid.nullable().optional(),
  quantidade_itens: z.number().int().min(1),
  /** RN-FIS-05 (aditivo no @1): total de ST e de IPI da nota; cada um só se TODOS os itens têm regra; sem nenhum, `totais` é omitido. */
  totais: z.object({ calc_st: TotalImpostoCalculado.optional(), calc_ipi: TotalImpostoCalculado.optional() }).optional(),
  /** Acréscimo opcional: `true` só quando a filial liga "faturamento real com NF-e simulada" e a nota é de homologação (o FDV a conta como faturamento real). Ausente = como sempre. */
  conta_como_real: z.boolean().optional(),
});

/** Identificação da nota já autorizada: chave e protocolo sempre presentes. */
export const NotaEventoAutorizada = NotaEvento.extend({ chave_acesso: ChaveAcesso, protocolo: Protocolo });

/** Histórico fiscal do pedido no FDV. A quantidade de cada item segue a escala 4 do ERP. */
export const NotaFiscalDoPedido = NotaEventoAutorizada.pick({
  id: true, numero: true, serie: true, chave_acesso: true, emitida_em: true,
}).extend({
  ocorrido_em: z.string().datetime(),
  cancelada_em: z.string().datetime().nullable(),
  total_centavos: Centavos.safe(),
  itens: z.array(ItemNotaEvento.pick({ sequencia: true }).extend({
    produto_id: Uuid,
    quantidade: Qtd4.safe(),
    valor_centavos: Centavos.safe(),
  })),
});
export type NotaFiscalDoPedido = z.infer<typeof NotaFiscalDoPedido>;

export type NotaEventoAutorizada = z.infer<typeof NotaEventoAutorizada>;

/** `faturamento.nota.autorizada@1`: publicado só depois do XML autorizado guardado (RN-FAT-03). */
export const NotaAutorizadaPayload = BaseEventoNota.extend({
  nota: NotaEventoAutorizada,
  /** UUID do pedido no FDV (T-0009 2.10); nulo para pedido nascido no ERP. */
  pedido_uuid: Uuid.nullable(),
  /**
   * true quando a filial tem a bandeira 'faturamento real com NF-e simulada' e a nota é de homologação;
   * consumidores (FDV, estoque) tratam como produção. Ausente = false (decisão do Alexandre, 22/11, 02h31).
   */
  conta_como_real: z.boolean().optional(),
});
export type NotaAutorizadaPayload = z.infer<typeof NotaAutorizadaPayload>;

/**
 * Reservado para a EPEC; entra no manifest quando a EPEC ligar (EPEC_LIGADA, v0.3.0 só com SVC; decisão do PO, 23/11).
 * `faturamento.nota.emitida_contingencia@1` (RN-FAT-07, RN-FAT-08): a EPEC foi REGISTRADA (evento 110140, cStat 136; `emitida_contingencia`), mas a NF-e ainda NÃO está autorizada.
 * Leva o mesmo que `nota.autorizada@1` leva ao pedido e ao retorno ao FDV (pedido_id, pedido_uuid, número, série, chave, itens e quantidades, `conta_como_real`), mais `tp_emis` 4 e o
 * protocolo e a data do EVENTO. `nota.protocolo` é nulo (a NF-e não tem protocolo de autorização). Publicado na MESMA transação do UPDATE para `emitida_contingencia`, depois da guarda do
 * evento (regra 7). Na volta, `nota.autorizada@1` é publicado normalmente (RN-FAT-09): o consumidor trata a idempotência pela CHAVE da nota (a mesma chave nos dois eventos; a
 * nota EPEC gera os dois, nesta ordem). EPEC rejeitada não publica este evento (só `nota.rejeitada@1`; o pedido não recua sozinho, RN-FAT-07).
 */
export const NotaEmitidaContingenciaPayload = BaseEventoNota.extend({
  nota: NotaEvento.extend({ chave_acesso: ChaveAcesso, protocolo: z.null() }),
  pedido_uuid: Uuid.nullable(),
  tp_emis: z.literal(4),
  /** `nProt` do evento EPEC (15 dígitos). */
  epec_protocolo: z.string().regex(/^[0-9]{15}$/),
  /** `dhRegEvento` do evento EPEC, UTC. */
  epec_autorizada_em: z.string().datetime(),
});
export type NotaEmitidaContingenciaPayload = z.infer<typeof NotaEmitidaContingenciaPayload>;

/** RN-FAT-10 (Benchmark Mercos): item de estorno reversível emitido ao cancelar NF vinculada a pedido. */
export const EstornoReversivelItemCancelada = z.object({
  sequencia: z.number().int().min(1),
  produto_id: Uuid.optional(),
  quantidade_escala4: z.number().int().positive(),
  valor_centavos: Centavos,
});
export type EstornoReversivelItemCancelada = z.infer<typeof EstornoReversivelItemCancelada>;

/** RN-FAT-10 (Benchmark Mercos): registro de estorno reversível de faturamento para pedido e retorno ao FDV. */
export const EstornoReversivelNotaCancelada = z.object({
  reversivel: z.literal(true),
  nota_id: Uuid,
  nota_numero: z.number().int().min(1),
  nota_serie: z.number().int().min(0).max(999),
  nota_chave: z.string().regex(/^[0-9]{44}$/).nullable().optional(),
  pedido_id: Uuid,
  pedido_uuid: Uuid.nullable(),
  cancelada_em: z.string().datetime(),
  motivo_cancelamento: z.string().min(1).max(500),
  total_estornado_centavos: Centavos,
  itens_estornados: z.array(EstornoReversivelItemCancelada).min(1).max(990),
});
export type EstornoReversivelNotaCancelada = z.infer<typeof EstornoReversivelNotaCancelada>;

/** `faturamento.nota.cancelada@1`: o pedido devolve as quantidades (T-0013 §2, P-2; estorno reversível RN-FAT-10). */
export const NotaCanceladaPayload = BaseEventoNota.extend({
  nota: NotaEventoAutorizada,
  pedido_uuid: Uuid.nullable(),
  protocolo_cancelamento: Protocolo,
  motivo: z.string().min(15).max(255),
  /**
   * true quando a filial tem a bandeira 'faturamento real com NF-e simulada' e a nota é de homologação;
   * consumidores (FDV, estoque) tratam como produção. Ausente = false (decisão do Alexandre, 22/11, 02h31).
   */
  conta_como_real: z.boolean().optional(),
  /** RN-FAT-10: metadados de estorno reversível quando a NF cancelada está vinculada a um pedido (100% aditivo). */
  estorno_reversivel: EstornoReversivelNotaCancelada.optional(),
});
export type NotaCanceladaPayload = z.infer<typeof NotaCanceladaPayload>;

/** `faturamento.nota.rejeitada@1` (RF-FAT-08): código, mensagem e ação sugerida da SEFAZ. */
export const NotaRejeitadaPayload = BaseEventoNota.extend({
  codigo: z.string().regex(/^\d{3}$/),
  mensagem: z.string().max(1000),
  acao_sugerida: z.string().max(500),
});
export type NotaRejeitadaPayload = z.infer<typeof NotaRejeitadaPayload>;

/** `faturamento.titulo.gerado@1` (T-0009 §2.9): um evento por parcela. Datas civis (AAAA-MM-DD). */
export const TituloGeradoPayload = z.object({
  titulo_id: Uuid,
  nota_id: Uuid,
  pedido_id: Uuid,
  cliente_id: Uuid,
  ambiente: Ambiente,
  numero: z.number().int().min(1),
  serie: z.number().int().min(0).max(999),
  parcela: z.number().int().min(1),
  total_parcelas: z.number().int().min(1),
  emissao: z.string().date(),
  vencimento: z.string().date(),
  valor_centavos: Centavos,
  saldo_centavos: Centavos,
  /**
   * true quando a filial tem a bandeira 'faturamento real com NF-e simulada' e a nota é de homologação;
   * consumidores (FDV, estoque) tratam como produção. Ausente = false (decisão do Alexandre, 22/11, 02h31).
   */
  conta_como_real: z.boolean().optional(),
});
export type TituloGeradoPayload = z.infer<typeof TituloGeradoPayload>;

/** `faturamento.titulo.baixado@1` (C-5 da T-0009). */
export const TituloBaixadoPayload = TituloGeradoPayload.extend({ baixado_em: z.string().date(), valor_baixado_centavos: Centavos });
export type TituloBaixadoPayload = z.infer<typeof TituloBaixadoPayload>;

/** Entrada de `POST /v1/faturamento/notas` (RF-FAT-01). Sem `itens` = nota total do saldo do pedido. */
export const ItemEmissao = z.object({ sequencia: z.number().int().min(1), quantidade: Qtd4.positive().optional() });
export type ItemEmissao = z.infer<typeof ItemEmissao>;

export const EmitirNotaEntrada = z.object({
  pedido_id: Uuid,
  /** Parcial: só as sequências listadas, com `quantidade` (escala 4) opcional (omitida = todo o saldo do item). */
  itens: z
    .array(ItemEmissao)
    .min(1)
    .max(500)
    .optional(),
  /** Mesma `Idempotency-Key` da rota (RN-CORE-05): repetir não gera segunda nota nem queima número. */
  idempotencia: z.string().regex(/^[A-Za-z0-9_.:-]{8,128}$/),
});
export type EmitirNotaEntrada = z.infer<typeof EmitirNotaEntrada>;

// ---- Consulta (rotas GET) ----

/** Linha da lista de notas e do painel de rejeições (sem dado pessoal: nada do destinatário). */
export const NotaResumo = z.object({
  id: Uuid,
  filial_id: Uuid,
  cliente_id: Uuid,
  pedido_id: Uuid.nullable(),
  ambiente: Ambiente,
  serie: z.number().int(),
  numero: z.number().int().nullable(),
  chave_acesso: z.string().nullable(),
  status: StatusNota,
  emitida_em: z.string().datetime(),
  total_centavos: Centavos,
  protocolo: z.string().nullable(),
  c_stat: z.number().int().nullable(),
  x_motivo: z.string().nullable(),
  /** Só na lista do BKO (RF-FAT-08 / T-0021 item C): nome do destinatário no retrato da nota; ausente nos eventos e no painel de rejeições. */
  cliente_razao_social: z.string().nullable().optional(),
  /** Colunas "Filial" e "Pedido" do BKO, só na lista: nome fantasia (ou razão social) do emitente no retrato da nota, e número do pedido no retrato de `pedido_a_faturar`. */
  filial_nome: z.string().nullable().optional(),
  pedido_numero: z.number().int().nullable().optional(),
});
export type NotaResumo = z.infer<typeof NotaResumo>;

export const NotaDetalhe = NotaResumo.extend({
  natureza_operacao: z.string(),
  tipo_emissao: TipoEmissao,
  recibo: z.string().nullable(),
  itens: z.array(ItemNotaEvento),
  /** RF-FAT-08: só na nota `rejeitada`, a ação sugerida para o cStat/xMotivo (mesma do painel `GET /rejeicoes`). */
  acao_sugerida: z.string().nullable().optional(),
  /** Base do prazo de cancelamento (RN-FAT-02): a tela só oferece o botão dentro de 24 h; a API revalida. */
  autorizada_em: z.string().datetime().nullable().optional(),
  /** Há cancelamento `pendente` (aguardando a SEFAZ): a tela bloqueia novo cancelamento e a CC-e até o retorno. */
  cancelamento_pendente: z.boolean().optional(),
});
export type NotaDetalhe = z.infer<typeof NotaDetalhe>;

/** Local até o sdk exportar a data civil (RD-0369). */
export const DataCivil = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** `GET /v1/faturamento/notas`: filtros na URL (o BKO mantém o link). `de` e `ate` são datas civis do fuso do tenant. */
export const FiltroNotas = ConsultaPaginada.extend({
  filial_id: Uuid.optional(),
  cliente_id: Uuid.optional(),
  pedido_id: Uuid.optional(),
  status: StatusNota.optional(),
  ambiente: Ambiente.optional(),
  serie: z.coerce.number().int().min(0).max(999).optional(),
  numero: z.coerce.number().int().min(1).max(999_999_999).optional(),
  de: DataCivil.optional(),
  ate: DataCivil.optional(),
});
export type FiltroNotas = z.infer<typeof FiltroNotas>;

/** Status do pedido na fila de faturamento (`faturamento.pedido_a_faturar.status`). */
export const StatusPedidoAFaturar = z.enum(['a_faturar', 'faturado_parcial', 'faturado', 'cancelado']);
export type StatusPedidoAFaturar = z.infer<typeof StatusPedidoAFaturar>;

/** `GET /v1/faturamento/pedidos-a-faturar` (RF-FAT-01): por padrão só `a_faturar` e `faturado_parcial`. `de`/`ate` = data do recebimento (fuso do tenant). */
export const FiltroPedidosAFaturar = ConsultaPaginada.extend({
  filial_id: Uuid.optional(),
  cliente_id: Uuid.optional(),
  status: StatusPedidoAFaturar.optional(),
  de: DataCivil.optional(),
  ate: DataCivil.optional(),
});
export type FiltroPedidosAFaturar = z.infer<typeof FiltroPedidosAFaturar>;

export const PedidoAFaturarResumo = z.object({
  id: Uuid,
  pedido_id: Uuid,
  numero: z.number().int().nullable(),
  filial_id: Uuid,
  cliente_id: Uuid,
  cliente_razao_social: z.string().nullable(),
  status: StatusPedidoAFaturar,
  /** RN-FAT-04: ambiente da filial emissora (`faturamento.ambiente_da_filial`; sem configuração = homologação, a falha segura). */
  ambiente: Ambiente,
  total_centavos: Centavos,
  recebido_em: z.string().datetime(),
});
export type PedidoAFaturarResumo = z.infer<typeof PedidoAFaturarResumo>;

/**
 * Item do pedido a faturar (RF-FAT-01, nota parcial). Quantidades em qtd4 (inteiro, 4 casas: 10000 = 1 unidade), como no pedido e na nota.
 * `quantidade_faturada` = o maior entre a soma das notas do próprio faturamento (as que contam como faturadas: qualquer status menos
 * cancelada, inutilizada e denegada, RN-FAT-01) e a quantidade faturada da situação do pedido (a mesma conta da emissão);
 * `saldo` = pedida menos faturada, nunca negativo. Sem dado pessoal.
 */
export const PedidoAFaturarItem = z.object({
  sequencia: z.number().int().min(1),
  produto_id: Uuid,
  descricao: z.string().nullable(),
  quantidade_pedida: Qtd4,
  quantidade_faturada: Qtd4,
  saldo: Qtd4,
  valor_unitario_centavos: Centavos,
});
export type PedidoAFaturarItem = z.infer<typeof PedidoAFaturarItem>;

/** `GET /v1/faturamento/pedidos-a-faturar/:id` (`:id` = `PedidoAFaturarResumo.id`, a linha da fila): o resumo mais os itens, para a emissão parcial. */
export const PedidoAFaturarDetalhe = PedidoAFaturarResumo.extend({ itens: z.array(PedidoAFaturarItem) });
export type PedidoAFaturarDetalhe = z.infer<typeof PedidoAFaturarDetalhe>;

/** `PUT /v1/faturamento/filiais/:id/configuracao` (só administrador; `Idempotency-Key` obrigatória). Desligada por padrão. A nota segue de homologação no XML (tpAmb 2, "SEM VALOR FISCAL"). */
export const ConfigurarFilialEntrada = z.object({ faturamento_real_nfe_simulada: z.boolean() });
export type ConfigurarFilialEntrada = z.infer<typeof ConfigurarFilialEntrada>;
/** Resposta do `GET /v1/faturamento/filiais/:id/configuracao`: a bandeira mais o ambiente fiscal vigente da filial (`faturamento.ambiente_da_filial`; sem configuração = homologação), para o diálogo de inutilizar. */
export const ConfiguracaoFilialResposta = z.object({ filial_id: Uuid, faturamento_real_nfe_simulada: z.boolean(), ambiente: Ambiente });
export type ConfiguracaoFilialResposta = z.infer<typeof ConfiguracaoFilialResposta>;

// ---- Contingência por filial (T-0021, lote 4; RN-FAT-05, RN-FAT-09, RN-FAT-10) ----
/** Espelha o CHECK de `faturamento.contingencia.modalidade` (0013 + 0032): SVC-AN (tpEmis 6), SVC-RS (7) e EPEC (4). */
export const ModalidadeContingencia = z.enum(['svc_an', 'svc_rs', 'epec']);
export type ModalidadeContingencia = z.infer<typeof ModalidadeContingencia>;

/**
 * `POST /v1/faturamento/filiais/:id/contingencia` (`Idempotency-Key` obrigatória). `filial_id` repete o da URL (a URL manda; divergência é 400). `ambiente` é opcional e,
 * se vier, tem de ser o vigente da filial (a contingência é da filial no ambiente dela, regra 7). `motivo` vira xJust (15 a 256 caracteres, validado no domain, RN-FAT-05);
 * `inicio_em` vira dhCont (UTC, nunca no futuro); sem ele, agora.
 */
export const AbrirContingenciaEntrada = z.object({
  filial_id: Uuid,
  ambiente: Ambiente.optional(),
  modalidade: ModalidadeContingencia,
  motivo: z.string().max(1000),
  inicio_em: z.string().datetime().optional(),
});
export type AbrirContingenciaEntrada = z.infer<typeof AbrirContingenciaEntrada>;

export const ContingenciaResumo = z.object({
  id: Uuid,
  filial_id: Uuid,
  ambiente: Ambiente,
  modalidade: ModalidadeContingencia,
  motivo: z.string(),
  inicio_em: z.string().datetime(),
  fim_em: z.string().datetime().nullable(),
  ligada_por: Uuid.nullable(),
  desligada_por: Uuid.nullable(),
});
export type ContingenciaResumo = z.infer<typeof ContingenciaResumo>;

/** `GET /v1/faturamento/filiais/:id/contingencia`: a aberta no ambiente vigente da filial (ou nulo) e o histórico curto (as últimas fechadas). */
export const ContingenciaDaFilialResposta = z.object({
  filial_id: Uuid,
  ambiente: Ambiente,
  aberta: ContingenciaResumo.nullable(),
  historico: z.array(ContingenciaResumo),
  /** RN-FAT-10: o administrador pode abrir contingência nesta filial e ambiente (perfil administrador, filial sem NF-e simulada e transporte SVC disponível para a UF). `false` = a tela não oferece o botão de abrir. */
  pode_abrir: z.boolean(),
});
export type ContingenciaDaFilialResposta = z.infer<typeof ContingenciaDaFilialResposta>;

export const SituacaoPrazoEpec = z.enum(['no_prazo', 'perto_do_fim', 'vencido']);
export type SituacaoPrazoEpec = z.infer<typeof SituacaoPrazoEpec>;

/** `GET /v1/faturamento/contingencia/epec-pendentes` (RN-FAT-09): filtros na URL. */
export const FiltroEpecPendentes = ConsultaPaginada.extend({ filial_id: Uuid.optional(), situacao: SituacaoPrazoEpec.optional() });
export type FiltroEpecPendentes = z.infer<typeof FiltroEpecPendentes>;

/** `POST /v1/faturamento/contingencia/epec-pendentes/transmitir` (só administrador): sem `filial_id`, todas as filiais do tenant. */
export const TransmitirEpecPendentesEntrada = z.object({ filial_id: Uuid.optional() }).strict();
export type TransmitirEpecPendentesEntrada = z.infer<typeof TransmitirEpecPendentesEntrada>;

/** `GET /v1/faturamento/contingencia/epec-pendentes/alerta` (RN-FAT-09): `vermelho` = há EPEC com o prazo de 168 h vencido (alerta ao administrador); `amarelo` = alguma perto do fim; `verde` = nenhuma em risco. */
export const AlertaPrazoEpec = z.object({
  sinal: z.enum(['verde', 'amarelo', 'vermelho']),
  total: z.number().int().nonnegative(),
  no_prazo: z.number().int().nonnegative(),
  perto_do_fim: z.number().int().nonnegative(),
  vencidas: z.number().int().nonnegative(),
  /** Prazo mais próximo (UTC ISO); nulo sem pendentes. */
  prazo_mais_proximo: z.string().nullable(),
});
export type AlertaPrazoEpec = z.infer<typeof AlertaPrazoEpec>;

/** Nota EPEC (tpEmis 4) com o evento autorizado e ainda sem a transmissão posterior autorizada; o prazo (168 h da autorização do EPEC) é calculado, não gravado. */
export const EpecPendente = z.object({
  id: Uuid,
  filial_id: Uuid,
  ambiente: Ambiente,
  serie: z.number().int(),
  numero: z.number().int().nullable(),
  chave_acesso: z.string().nullable(),
  status: StatusNota,
  epec_protocolo: z.string(),
  epec_autorizada_em: z.string().datetime(),
  prazo_ate: z.string().datetime(),
  situacao_prazo: SituacaoPrazoEpec,
});
export type EpecPendente = z.infer<typeof EpecPendente>;

// ---- Títulos a receber (RF-FAT-07, RN-FAT-06) ----
export const StatusTitulo = z.enum(['aberto', 'baixado', 'cancelado']);
export type StatusTitulo = z.infer<typeof StatusTitulo>;

/** `GET /v1/faturamento/titulos`: filtros na URL. `vencimento_de` e `vencimento_ate` são datas civis (inclusivas). */
export const FiltroTitulos = ConsultaPaginada.extend({
  cliente_id: Uuid.optional(),
  nota_id: Uuid.optional(),
  status: StatusTitulo.optional(),
  ambiente: Ambiente.optional(),
  vencimento_de: DataCivil.optional(),
  vencimento_ate: DataCivil.optional(),
});
export type FiltroTitulos = z.infer<typeof FiltroTitulos>;

export const TituloResumo = z.object({
  id: Uuid,
  nota_id: Uuid,
  filial_id: Uuid,
  /** Número da nota (série na `nota`); razão social do retrato do destinatário gravado na nota. */
  numero: z.number().int().min(1),
  cliente_id: Uuid,
  cliente_razao_social: z.string().nullable(),
  ambiente: Ambiente,
  parcela: z.number().int().min(1),
  total_parcelas: z.number().int().min(1),
  vencimento: DataCivil,
  valor_centavos: Centavos,
  saldo_centavos: Centavos,
  status: StatusTitulo,
});
export type TituloResumo = z.infer<typeof TituloResumo>;

export const BaixaTituloResumo = z.object({
  id: Uuid,
  titulo_id: Uuid,
  valor_centavos: Centavos,
  forma: z.string(),
  baixado_em: z.string().datetime(),
  estornada_em: z.string().datetime().nullable(),
});
export type BaixaTituloResumo = z.infer<typeof BaixaTituloResumo>;

export const TituloDetalhe = TituloResumo.extend({ baixas: z.array(BaixaTituloResumo) });
export type TituloDetalhe = z.infer<typeof TituloDetalhe>;

/** `POST /v1/faturamento/titulos/:id/baixas` (`data_baixa` opcional: sem ela, hoje no fuso do tenant; `Idempotency-Key` obrigatória). */
export const BaixarTituloEntrada = z.object({
  valor_centavos: z.number().int().min(1),
  /** Data civil da baixa (fuso do tenant), não futura; sem ela, hoje. */
  data_baixa: DataCivil.optional(),
  /** Forma do recebimento (até 30 caracteres); sem ela, `manual`. */
  forma: z.string().trim().min(1).max(30).default('manual'),
});
export type BaixarTituloEntrada = z.infer<typeof BaixarTituloEntrada>;

/** `GET /v1/faturamento/rejeicoes` (RF-FAT-08): notas rejeitadas com o código, a mensagem e a ação sugerida da SEFAZ. */
export const FiltroRejeicoes = ConsultaPaginada.extend({ filial_id: Uuid.optional() });
export type FiltroRejeicoes = z.infer<typeof FiltroRejeicoes>;

export const RejeicaoNota = z.object({
  id: Uuid,
  filial_id: Uuid,
  pedido_id: Uuid.nullable(),
  /** A lista de rejeições mostra o selo de homologação (RN-FAT-04). */
  ambiente: Ambiente,
  serie: z.number().int(),
  numero: z.number().int().nullable(),
  codigo: z.string().nullable(),
  mensagem: z.string().nullable(),
  acao_sugerida: z.string(),
  rejeitada_em: z.string().datetime(),
  /** Mesmos campos da `NotaResumo`, preenchidos na lista e no detalhe da nota; nas rejeições continuam pendentes. */
  filial_nome: z.string().nullable().optional(),
  pedido_numero: z.number().int().nullable().optional(),
});
export type RejeicaoNota = z.infer<typeof RejeicaoNota>;

/** Trabalho do worker (`plataforma.trabalho`): transmitir a nota `em_autorizacao` (ou reconciliar a guarda pendente). */
export const TRABALHO_TRANSMITIR_NOTA = 'faturamento.transmitir_nota' as const;
export const TransmitirNotaPayload = z.object({ nota_id: Uuid });
export type TransmitirNotaPayload = z.infer<typeof TransmitirNotaPayload>;

// ---- Eventos fiscais (T-0021, lote 2): cancelamento, CC-e, inutilização e consulta (RN-FAT-01, RN-FAT-02, RN-FAT-03) ----

/** Limites de caracteres (após o trim) dos textos dos eventos fiscais: a tela e a API leem daqui (RN-FAT-02, RN-FAT-01). */
export const LIMITES_TEXTO = { justificativa: { min: 15, max: 255 }, cartaCorrecao: { min: 15, max: 1000 } } as const;

/** `POST /v1/faturamento/notas/:id/cancelar`: só nota autorizada, até 24 h da autorização (RN-FAT-02). */
export const CancelarNotaEntrada = z.object({ justificativa: z.string().trim().min(LIMITES_TEXTO.justificativa.min).max(LIMITES_TEXTO.justificativa.max) });
export type CancelarNotaEntrada = z.infer<typeof CancelarNotaEntrada>;

/** `POST /v1/faturamento/notas/:id/carta-correcao`: só nota autorizada, até 20 por nota (RN-FAT-02). */
export const CartaCorrecaoEntrada = z.object({ texto: z.string().trim().min(LIMITES_TEXTO.cartaCorrecao.min).max(LIMITES_TEXTO.cartaCorrecao.max) });
export type CartaCorrecaoEntrada = z.infer<typeof CartaCorrecaoEntrada>;

/** `POST /v1/faturamento/inutilizacoes`: faixa da série da filial emissora (RN-FAT-01). Sem `serie` = a da filial; sem `ano` = o do ano corrente (Manaus). */
export const InutilizarEntrada = z
  .object({
    filial_id: Uuid,
    serie: z.number().int().min(0).max(999).optional(),
    numero_inicial: z.number().int().min(1).max(999_999_999),
    numero_final: z.number().int().min(1).max(999_999_999),
    ano: z.number().int().min(2000).max(2099).optional(),
    justificativa: z.string().trim().min(LIMITES_TEXTO.justificativa.min).max(LIMITES_TEXTO.justificativa.max),
  })
  .refine((e) => e.numero_inicial <= e.numero_final, { message: 'o número inicial não pode ser maior que o final', path: ['numero_final'] });
export type InutilizarEntrada = z.infer<typeof InutilizarEntrada>;

export const StatusEvento = z.enum(['pendente', 'registrado', 'rejeitado']);
export type StatusEvento = z.infer<typeof StatusEvento>;

/** Evento da nota (`GET /notas/:id/eventos`). */
export const EventoNotaResumo = z.object({
  id: Uuid,
  nota_id: Uuid,
  tipo: z.enum(['cancelamento', 'cce']),
  n_seq_evento: z.number().int().min(1).max(20),
  texto: z.string(),
  status: StatusEvento,
  protocolo: z.string().nullable(),
  c_stat: z.number().int().nullable(),
  x_motivo: z.string().nullable(),
  registrado_em: z.string().datetime().nullable(),
  criado_em: z.string().datetime(),
});
export type EventoNotaResumo = z.infer<typeof EventoNotaResumo>;

export const InutilizacaoResumo = z.object({
  id: Uuid,
  filial_id: Uuid,
  ambiente: Ambiente,
  serie: z.number().int(),
  ano: z.number().int(),
  numero_inicial: z.number().int(),
  numero_final: z.number().int(),
  justificativa: z.string(),
  status: StatusEvento,
  protocolo: z.string().nullable(),
  c_stat: z.number().int().nullable(),
  x_motivo: z.string().nullable(),
  registrado_em: z.string().datetime().nullable(),
});
export type InutilizacaoResumo = z.infer<typeof InutilizacaoResumo>;

/** Trabalhos do worker (`plataforma.trabalho`): a API só grava o pedido `pendente` e enfileira; a SEFAZ é chamada pelo worker. */
export const TRABALHO_PROCESSAR_EVENTO = 'faturamento.processar_evento' as const;
export const ProcessarEventoPayload = z.object({ evento_id: Uuid });
export type ProcessarEventoPayload = z.infer<typeof ProcessarEventoPayload>;
export const TRABALHO_PROCESSAR_INUTILIZACAO = 'faturamento.processar_inutilizacao' as const;
export const ProcessarInutilizacaoPayload = z.object({ inutilizacao_id: Uuid });
export type ProcessarInutilizacaoPayload = z.infer<typeof ProcessarInutilizacaoPayload>;
export const TRABALHO_CONSULTAR_NOTA = 'faturamento.consultar_nota' as const;
export const ConsultarNotaPayload = z.object({ nota_id: Uuid });
export type ConsultarNotaPayload = z.infer<typeof ConsultarNotaPayload>;

/** Pedidos com uso no faturamento (Zerar por cadastro, RN-CAD-10): nota em qualquer situação ou título a receber em qualquer situação. Só leitura. */
export const PedidosComUsoFaturamento = z.object({
  comNota: z.array(Uuid),
  comTitulo: z.array(Uuid),
});
export type PedidosComUsoFaturamento = z.infer<typeof PedidosComUsoFaturamento>;

// ---- Parâmetros por seção (ADR 0026; desenho T-0152, seções 3.1 e 3.2). `GET` e `PUT /v1/faturamento/parametros/<seção>`, ação `faturamento.parametro.gerir` (administrador). ----
/** Natureza da operação padrão da NF-e (`ide/natOp`): o texto de hoje; vale quando o administrador não gravou outro (N8 a). */
export const NATUREZA_OPERACAO_PADRAO = 'VENDA DE MERCADORIA';
/** CST do PIS/COFINS (Outr) do item sem grupo no cálculo (MEI e Simples): o de hoje. */
export const CST_PIS_COFINS_SIMPLES_PADRAO = '99';

/**
 * Seção `faturamento-e-nfe`, parte do faturamento. `filiais`: a bandeira "Faturamento real com NF-e simulada" (RN-FAT-04) das filiais que têm linha em
 * `faturamento.configuracao_filial`; filial ausente vale desligada. O PUT manda só as filiais que mudam. `natureza_operacao`: "a confirmar" (RN nova).
 * A regra de negócio (1 a 60 caracteres, sem espaço repetido) é do `domain` (`validarParametrosFaturamento`, 422); aqui só o tipo.
 */
export const ParametrosFaturamentoENfe = z.object({
  filiais: z.array(z.object({ filial_id: Uuid, nfe_simulada: z.boolean() }).strict()).max(500).default([]),
  natureza_operacao: z.string().max(200).default(NATUREZA_OPERACAO_PADRAO),
});
export type ParametrosFaturamentoENfe = z.infer<typeof ParametrosFaturamentoENfe>;

/** Seção `fiscal`, parte do faturamento: o CST do PIS/COFINS do item sem grupo no cálculo. "A confirmar" (RN nova); o CST válido é do `domain` (RN-FIS-02, 422). */
export const ParametrosFiscalFaturamento = z.object({
  cst_pis_cofins_simples: z.string().max(3).default(CST_PIS_COFINS_SIMPLES_PADRAO),
});
export type ParametrosFiscalFaturamento = z.infer<typeof ParametrosFiscalFaturamento>;

// ---- API REST Central `/v1/titulos` e `/v1/notas-fiscais` (T-0168 Fase 3B, ADR 0027 §§2–4, RN-INF-18/19/20/24) ----

/** Limite de `external_id` na tabela `faturamento.titulo` e `faturamento.titulo_baixa` (CHECK da migração 0013). */
const LIMITE_EXTERNAL_ID_FATURAMENTO = 64;

const ExternalIdFaturamento = z.string().trim().min(1).max(LIMITE_EXTERNAL_ID_FATURAMENTO);

/** Query de `GET /v1/titulos`: paginação delta `(updated_at, id)` + filtros de títulos (ADR 0027 §4). */
export const QueryTitulosRest = QueryListaDelta.extend({
  cliente_id: Uuid.optional(),
  nota_id: Uuid.optional(),
  filial_id: Uuid.optional(),
  status: StatusTitulo.optional(),
  ambiente: Ambiente.optional(),
  vencimento_de: DataCivil.optional(),
  vencimento_ate: DataCivil.optional(),
});
export type QueryTitulosRest = z.infer<typeof QueryTitulosRest>;

/** Entrada de `POST /v1/titulos` (criação/upsert idempotente controlada pelo domínio, RN-FAT-03/06, RN-INF-17/20). */
export const CriarTituloRestEntrada = z.object({
  nota_id: Uuid,
  external_id: ExternalIdFaturamento.optional(),
  cliente_id: Uuid.optional(),
  filial_id: Uuid.optional(),
  ambiente: Ambiente.optional(),
  conta_como_real: z.boolean().optional(),
  parcela: z.number().int().min(1).max(999).default(1),
  total_parcelas: z.number().int().min(1).max(999).default(1),
  vencimento: DataCivil,
  valor_cents: z.number().int().min(1),
});
export type CriarTituloRestEntrada = z.infer<typeof CriarTituloRestEntrada>;

/** Entrada de baixa de título via API REST (`POST /v1/titulos/:id/baixas` ou `PATCH /v1/titulos/:id`). */
export const BaixaTituloRestEntrada = z.object({
  valor_cents: z.number().int().min(1),
  pago_em: z.string().datetime().optional(),
  data_baixa: DataCivil.optional(),
  forma: z.string().trim().min(1).max(30).default('externo'),
  external_id: ExternalIdFaturamento.optional(),
});
export type BaixaTituloRestEntrada = z.infer<typeof BaixaTituloRestEntrada>;

/** Entrada de `PATCH /v1/titulos/:id` (atualização de vencimento, baixa controlada ou cancelamento pelo domínio, RN-FAT-06). */
export const AtualizarTituloRestEntrada = z
  .object({
    vencimento: DataCivil.optional(),
    status: z.literal('cancelado').optional(),
    baixa: BaixaTituloRestEntrada.optional(),
  })
  .superRefine((e, ctx) => {
    if (e.vencimento === undefined && e.status === undefined && e.baixa === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['_'],
        message: 'Informe ao menos um campo para atualização (vencimento, baixa ou status).',
      });
    }
    if (e.status === 'cancelado' && (e.vencimento !== undefined || e.baixa !== undefined)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['status'],
        message: 'Cancelamento não pode ser combinado com alteração de vencimento ou baixa na mesma requisição.',
      });
    }
  });
export type AtualizarTituloRestEntrada = z.infer<typeof AtualizarTituloRestEntrada>;

/** Baixa associada ao título no detalhe REST (`GET /v1/titulos/:id`, dinheiro em `*_cents`, datas UTC). */
export const BaixaTituloRest = z.object({
  id: Uuid,
  external_id: z.string().max(200).nullable(),
  titulo_id: Uuid,
  valor_cents: Centavos,
  forma: z.string(),
  baixado_em: z.string().datetime(),
  estornada_em: z.string().datetime().nullable(),
  created_at: z.string().datetime(),
  updated_at: z.string().datetime(),
});
export type BaixaTituloRest = z.infer<typeof BaixaTituloRest>;

/** Item de `/v1/titulos` (alinhado a `TituloRest` do OpenAPI 3.1 e RN-INF-20: centavos `*_cents`, timestamps UTC). */
export const TituloRestItem = z.object({
  id: Uuid,
  external_id: z.string().max(200).nullable(),
  ativo: z.boolean(),
  nota_id: Uuid,
  filial_id: Uuid,
  cliente_id: Uuid,
  ambiente: Ambiente,
  conta_como_real: z.boolean(),
  parcela: z.number().int().min(1),
  total_parcelas: z.number().int().min(1),
  vencimento: DataCivil,
  valor_cents: Centavos,
  saldo_cents: Centavos,
  status: StatusTitulo,
  created_at: z.string().datetime(),
  updated_at: z.string().datetime(),
  deleted_at: z.string().datetime().nullable(),
});
export type TituloRestItem = z.infer<typeof TituloRestItem>;

/** Detalhe de `GET /v1/titulos/:id` com baixas associadas. */
export const TituloRestDetalhe = TituloRestItem.extend({
  baixas: z.array(BaixaTituloRest),
});
export type TituloRestDetalhe = z.infer<typeof TituloRestDetalhe>;

/** Filtro de ambiente de `GET /v1/notas-fiscais` (ADR 0027 §4 e RN-INF-19 / RN-FAT-04: homologação sem `conta_como_real` fora do padrão). */
export const FiltroAmbienteNotaRest = z
  .enum(['producao_e_simuladas_reais', 'producao', 'homologacao', 'todos'])
  .default('producao_e_simuladas_reais');
export type FiltroAmbienteNotaRest = z.infer<typeof FiltroAmbienteNotaRest>;

/** Query de `GET /v1/notas-fiscais`: paginação delta `(updated_at, id)` + filtros somente leitura. */
export const QueryNotasFiscaisRest = QueryListaDelta.extend({
  filial_id: Uuid.optional(),
  cliente_id: Uuid.optional(),
  pedido_id: Uuid.optional(),
  status: StatusNota.optional(),
  ambiente: FiltroAmbienteNotaRest,
  serie: z.coerce.number().int().min(0).max(999).optional(),
  numero: z.coerce.number().int().min(1).max(999_999_999).optional(),
  /** T-0222: filtra notas emitidas a partir desta data-hora ISO UTC. */
  emitida_desde: z.string().datetime().optional(),
  /** T-0222: atalho em dias corridos (ex.: 90 ou 180 para filtro 90 dias | 180 dias | Todas). */
  dias: z.coerce.number().int().min(1).max(3650).optional(),
  /** T-0222: quando true, hidrata `itens[]` (`nota_itens`) em cada nota retornada na listagem. */
  incluir_itens: z.preprocess(
    (v) => (v === 'true' || v === '1' || v === true ? true : v === 'false' || v === '0' || v === false ? false : v),
    z.boolean().optional().default(false),
  ),
});
export type QueryNotasFiscaisRest = z.infer<typeof QueryNotasFiscaisRest>;

/** Item fiscal da nota em `GET /v1/notas-fiscais/:id` e `GET /v1/notas-fiscais?incluir_itens=true` (centavos e quantidade escala 4; T-0222). */
export const NotaFiscalRestItemDetalhe = z.object({
  sequencia: z.number().int().min(1),
  produto_id: Uuid,
  produto_external_id: z.string().max(200).nullable().optional(),
  codigo: z.string().nullable(),
  descricao: z.string().nullable(),
  ncm: z.string().nullable(),
  unidade: z.string().nullable(),
  cfop: z.string(),
  cst: z.string().nullable().optional(),
  quantidade: Qtd4,
  quantidade_escala4: Qtd4.optional(),
  valor_unitario_cents: Centavos,
  valor_produto_cents: Centavos,
  subtotal_cents: Centavos.optional(),
  desconto_cents: Centavos,
  frete_cents: Centavos,
  outras_cents: Centavos,
  valor_total_cents: Centavos,
});
export type NotaFiscalRestItemDetalhe = z.infer<typeof NotaFiscalRestItemDetalhe>;

/** Item de `/v1/notas-fiscais` (alinhado a `NotaFiscalRest` do OpenAPI 3.1, Simulador e RN-INF-19/20; sem segredos/certificados). */
export const NotaFiscalRestItem = z.object({
  id: Uuid,
  external_id: z.string().max(200).nullable(),
  ativo: z.boolean(),
  pedido_id: Uuid.nullable(),
  pedido_external_id: z.string().max(200).nullable().optional(),
  /** UUID de origem do FDV. O identificador comercial de um pedido do BKO não preenche este campo. */
  pedido_uuid: Uuid.nullable().optional(),
  filial_id: Uuid,
  cliente_id: Uuid,
  cliente_external_id: z.string().max(200).nullable().optional(),
  vendedor_id: Uuid.nullable().optional(),
  vendedor_external_id: z.string().max(200).nullable().optional(),
  modelo: z.number().int(),
  serie: z.number().int().nonnegative(),
  numero: z.number().int().positive().nullable(),
  chave: z.string().nullable(),
  status: StatusNota,
  ambiente: Ambiente,
  conta_como_real: z.boolean(),
  tipo_emissao: TipoEmissao,
  natureza_operacao: z.string(),
  protocolo: z.string().nullable(),
  c_stat: z.number().int().nullable(),
  x_motivo: z.string().nullable(),
  valor_total_cents: Centavos,
  produtos_cents: Centavos,
  desconto_cents: Centavos,
  frete_cents: Centavos,
  seguro_cents: Centavos,
  outras_cents: Centavos,
  icms_cents: Centavos,
  icms_st_cents: Centavos,
  ipi_cents: Centavos,
  pis_cents: Centavos,
  cofins_cents: Centavos,
  emitida_em: z.string().datetime(),
  autorizada_em: z.string().datetime().nullable(),
  cancelada_em: z.string().datetime().nullable(),
  created_at: z.string().datetime(),
  updated_at: z.string().datetime(),
  deleted_at: z.string().datetime().nullable(),
  itens: z.array(NotaFiscalRestItemDetalhe).optional(),
});
export type NotaFiscalRestItem = z.infer<typeof NotaFiscalRestItem>;

/** Evento fiscal da nota em `GET /v1/notas-fiscais/:id` e `GET /v1/notas-fiscais/:id/eventos`. */
export const NotaFiscalRestEvento = z.object({
  id: Uuid,
  nota_id: Uuid,
  tipo: z.enum(['cancelamento', 'cce']),
  n_seq_evento: z.number().int().min(1).max(20),
  texto: z.string(),
  status: StatusEvento,
  protocolo: z.string().nullable(),
  c_stat: z.number().int().nullable(),
  x_motivo: z.string().nullable(),
  registrado_em: z.string().datetime().nullable(),
  created_at: z.string().datetime(),
  updated_at: z.string().datetime(),
});
export type NotaFiscalRestEvento = z.infer<typeof NotaFiscalRestEvento>;

/** Detalhe de `GET /v1/notas-fiscais/:id` com itens e eventos fiscais associados. */
export const NotaFiscalRestDetalhe = NotaFiscalRestItem.extend({
  itens: z.array(NotaFiscalRestItemDetalhe),
  eventos: z.array(NotaFiscalRestEvento),
});
export type NotaFiscalRestDetalhe = z.infer<typeof NotaFiscalRestDetalhe>;

