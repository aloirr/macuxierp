/**
 * Contratos públicos do módulo cadastros (Zod). Única parte importável por outros módulos e pelos shells.
 * Mudança incompatível = nova versão do contrato (@2) + ADR + recado aos consumidores.
 * Rotas e permissões: docs/desenho/T-0002.md, seção 4. Eventos: .coord/contratos/eventos.md.
 * Dinheiro em centavos; quantidade e fator × 10^4 (D11); desconto em pontos-base (10_000 = 100%).
 */
import {
  Cnpj, CodigoCest, ConsultaLista, ConsultaPaginada, LIMITES_PROTECAO_CATALOGO, paginaDe, PreviaZerarPlataformaEntrada, RegimePisCofinsFilial, normalizarDocumento, type Transacao,
} from '@macuxierp/platform-sdk';
import { EXTERNAL_ID_MAX, LIMITE_CODIGO_FORMA_PAGAMENTO } from '@macuxierp/platform-sdk/hub-v1';
import { ResumoUsuario } from '@macuxierp/core/contracts';
import { z } from 'zod';

export { validarFracaoDaQuantidade } from './fracao';
export * from './preco-unidade';
export * from './parametros';

export const MODULO = 'cadastros' as const;

/** Identificador do tenant (UUID). Repetido por módulo de propósito: o tipo vem sempre de contracts. */
export const TenantId = z.string().uuid();

export const Uuid = z.string().uuid();
/** RN-CAD-03: município sempre pelo código IBGE de 7 dígitos. */
export const Ibge = z.string().regex(/^\d{7}$/);
export const Uf = z.string().regex(/^[A-Z]{2}$/);
export const Cep = z.string().regex(/^\d{8}$/);
/** Quantidade × 10^4 (D11). */
export const Qtd4 = z.number().int();
export const Centavos = z.number().int().min(0);
export const Ean = z.string().regex(/^(\d{8}|\d{12,14}|SEM GTIN)$/);
const Texto = (max: number) => z.string().trim().min(1).max(max);
/** RD-0029: `external_id` com 1 a `EXTERNAL_ID_MAX` caracteres (ADR 0019); a carga e o estoque usam o valor obrigatório. */
export const IdExternoValor = z.string().trim().min(1).max(EXTERNAL_ID_MAX);
export const IdExterno = IdExternoValor.nullable().optional();

export const Endereco = z.object({
  logradouro: Texto(60),
  numero: Texto(60),
  complemento: z.string().max(60).nullable().default(null),
  bairro: Texto(60),
  municipio_ibge: Ibge,
  /** Código IBGE da UF (2 dígitos, ex.: '13' = AM); derivado automaticamente de municipio_ibge quando omitido. */
  codigo_uf: z.string().regex(/^\d{2}$/).optional(),
  /** Código IBGE do município (7 dígitos, espelho canônico de municipio_ibge). */
  codigo_municipio: Ibge.optional(),
  /** Nome do município (opcional na entrada; enriquecido na leitura). */
  municipio: z.string().max(120).nullish(),
  uf: Uf,
  cep: Cep,
  pais_bacen: z.string().regex(/^\d{1,4}$/).default('1058'),
  /** T-0096: localização (aditivo no @1); regra em normalizarCoordenada (domain). */
  latitude: z.number().nullish(),
  longitude: z.number().nullish(),
});
export type Endereco = z.infer<typeof Endereco>;

// ---- Filial (RF-CAD-08; D8: a numeração da NF-e é do faturamento) ----
/** Regime de PIS/COFINS da filial (RN-FIS-02). */
export const RegimePisCofins = RegimePisCofinsFilial;
export type RegimePisCofins = z.infer<typeof RegimePisCofins>;
export const ModalidadeFreteFilial = z.enum(['cif', 'fob', 'retira', 'terceiros']);
export type ModalidadeFreteFilial = z.infer<typeof ModalidadeFreteFilial>;

export const FilialDados = z.object({
  cnpj: Cnpj,
  ie: z.string().trim().toUpperCase().max(14).nullable().default(null),
  razao_social: Texto(60),
  nome_fantasia: z.string().max(60).nullable().default(null),
  crt: z.enum(['1', '2', '3', '4']),
  endereco: Endereco,
  padrao: z.boolean().default(false),
  emissora: z.boolean().default(false),
  nfe_serie: z.number().int().min(0).max(999).nullable().default(null),
  nfe_numero_inicial: z.number().int().min(1).max(999_999_999).nullable().default(null),
  /** Estabelecimento industrial para o IPI (RN-FIS-02, T-0021). Ausente = false; aditivo no @1. */
  industrial_ipi: z.boolean().optional(),
  /** Só vale no CRT 3 (RN-FIS-02). Ausente = null; aditivo no @1. */
  regime_pis_cofins: RegimePisCofins.nullable().optional(),
  /** T-0225: valor mínimo de pedido em centavos para Frete CIF grátis na filial (0 = sem gatilho). */
  minimo_cif_cents: z.number().int().min(0).optional(),
  /** T-0225: valor mínimo de pedido em centavos para faturamento na filial (0 = sem mínimo). */
  minimo_faturamento_cents: z.number().int().min(0).optional(),
  /** T-0225: modalidade padrão de frete da filial. */
  modalidade_frete_padrao: ModalidadeFreteFilial.nullable().optional(),
  external_id: IdExterno,
});
export type FilialDados = z.infer<typeof FilialDados>;
export const FilialAtualizacao = FilialDados.partial();
export type FilialAtualizacao = z.infer<typeof FilialAtualizacao>;
export const Filial = FilialDados.extend({ id: Uuid, inativo: z.boolean().default(false) });
export type Filial = z.infer<typeof Filial>;

// ---- Cliente (RF-CAD-01) ----
export const TipoEndereco = z.enum(['principal', 'entrega', 'cobranca']);
export const EnderecoCliente = Endereco.extend({ tipo: TipoEndereco.default('principal') });
export type EnderecoCliente = z.infer<typeof EnderecoCliente>;
export const Contato = z.object({
  nome: Texto(120),
  email: z.string().email().max(254).nullable().default(null),
  telefone: z.string().trim().min(10).max(30).refine((v) => /^\d{10,13}$/.test(v.replace(/\D/g, '')), 'Telefone inválido').nullable().default(null),
  papel: z.string().max(80).nullable().default(null),
});
export type Contato = z.infer<typeof Contato>;

/** RN-CAD-09: limites das condições de pagamento (parcelas do cartão, parcelas do boleto, dias por parcela). */
export const MAX_PARCELAS_CARTAO = 12;
export const MAX_PARCELAS = 24;
export const MAX_DIAS = 365;
/** Limites do banco (CHECK da 0052) e dos eventos `@1` já publicados: mais largos que a entrada da RN-CAD-15/16 (regra 3 do CLAUDE.md: não estreitar `@1`). Só a entidade e o evento os usam. */
export const MAX_DIAS_LEGADO = 999;
export const MAX_PARCELAS_LEGADO = 36;
/** Prazo médio em dias lido do banco ou do evento `@1` (legado até MAX_DIAS_LEGADO). */
const PrazoMedioDiasLegado = z.number().int().min(0).max(MAX_DIAS_LEGADO);
/** RN-CAD-15 e RN-CAD-16: prazo médio em dias, digitado (0 a MAX_DIAS). */
export const PrazoMedioDias = z.number().int().min(0).max(MAX_DIAS);
export const IndIeDest = z.enum(['1', '2', '9']);
export const PorteEmpresa = z.enum(['MEI', 'ME', 'EPP', 'DEMAIS']);
export type PorteEmpresa = z.infer<typeof PorteEmpresa>;
export const ClienteDados = z.object({
  tipo_pessoa: z.enum(['PJ', 'PF']),
  /** CNPJ ou CPF; a API normaliza e valida pelo `tipo_pessoa` (RN-CAD-01). */
  documento: z.string().transform(normalizarDocumento),
  ie: z.string().trim().toUpperCase().max(14).nullable().default(null),
  /** RN-CAD-02 */
  ind_ie_dest: IndIeDest,
  /** Tipo de empresa (porte) para clientes PJ (MEI, ME, EPP, DEMAIS); aditivo e opcional. */
  porte: PorteEmpresa.nullish(),
  razao_social: Texto(160),
  nome_fantasia: z.string().max(160).nullable().default(null),
  email_nfe: z.string().email().max(254).nullable().default(null),
  /** T-0218: campos opcionais aditivos de paridade com o FDV (LGPD: nunca logar). */
  telefone: z.string().max(30).nullish(),
  email: z.string().max(254).nullish(),
  latitude: z.number().min(-90).max(90).nullish(),
  longitude: z.number().min(-180).max(180).nullish(),
  observacao: z.string().max(1000).nullish(),
  limite_credito_centavos: Centavos.default(0),
  /** T-0218: saldo de crédito disponível em centavos (distinto do limite e do NCC). */
  credito_disponivel_cents: Centavos.nullish(),
  /** T-0218: saldo de crédito de devolução / NCC em centavos (separado do limite de crédito). */
  credito_devolucao_cents: Centavos.nullish(),
  condicao_pagamento_id: Uuid.nullable().default(null),
  tabela_preco_id: Uuid.nullable().default(null),
  filial_id: Uuid,
  vendedor_id: Uuid.nullable().default(null),
  /** RN-CAD-16: prazo médio máximo do cliente (0 a MAX_DIAS), opcional; nulo = sem restrição de prazo. */
  prazo_medio_dias: PrazoMedioDias.nullish(),
  /** RN-CAD-27 (Benchmark Mercos): false/ausente = todas as categorias liberadas; true = restringe às categorias liberadas. */
  restringir_categorias: z.boolean().optional(),
  /** RN-CAD-27 (Benchmark Mercos): IDs das categorias (catalogo_no) liberadas ao cliente quando restringir_categorias = true. */
  categorias_liberadas: z.array(Uuid).max(200).optional(),
  enderecos: z.array(EnderecoCliente).min(1).max(3),
  external_id: IdExterno,
});
export type ClienteDados = z.infer<typeof ClienteDados>;
/** Edição do cliente aceita atualização atômica dos 3 endereços (`principal`, `cobranca`, `entrega`). */
export const ClienteAtualizacao = ClienteDados.partial();
export type ClienteAtualizacao = z.infer<typeof ClienteAtualizacao>;
export const Cliente = ClienteDados.extend({ prazo_medio_dias: PrazoMedioDiasLegado.nullish(), id: Uuid, inativo: z.boolean().default(false) });
export type Cliente = z.infer<typeof Cliente>;
export const EnderecoClienteItem = EnderecoCliente.extend({ id: Uuid, external_id: IdExterno });
export type EnderecoClienteItem = z.infer<typeof EnderecoClienteItem>;
export const ContatoItem = Contato.extend({ id: Uuid });
export type ContatoItem = z.infer<typeof ContatoItem>;

// ---- Catálogo do produto (T-0146; RN-CAD-18 a RN-CAD-20) ----
/** RN-CAD-18: níveis da árvore do catálogo (o gatilho da 0096 e o domain usam este número). */
export const NIVEL_MAXIMO_CATALOGO = 8;
/**
 * Referência cruzada do produto (RN-CAD-19): o código do produto em outra marca. Os tetos de negócio (`LIMITES_CATALOGO` e `LIMITES_REFERENCIA`) são do `domain/catalogo` (a API recusa com 422 e a entrada corta com aviso); aqui só os de proteção.
 */
export const ReferenciaProduto = z.object({
  marca_external_id: z.string().trim().min(1).max(EXTERNAL_ID_MAX).nullish(),
  marca_nome: z.string().trim().max(500).transform((nome) => nome || null).nullish(),
  codigo: z.string().trim().max(200),
});
export type ReferenciaProduto = z.infer<typeof ReferenciaProduto>;
/** Nó da árvore do catálogo (RN-CAD-18). O `nivel` é derivado (pai + 1) e nunca vem do cliente da API. */
export const CatalogoNoDados = z.object({
  codigo: Texto(60),
  nome: Texto(120),
  /** `null` = raiz (nível 1). */
  pai_id: Uuid.nullable().default(null),
  ordem: z.number().int().min(0).max(1_000_000).default(0),
  external_id: IdExterno,
});
export type CatalogoNoDados = z.infer<typeof CatalogoNoDados>;
/** O pai muda só por `POST /catalogo/nos/:id/mover` (recalcula o nível da subárvore). */
export const CatalogoNoAtualizacao = CatalogoNoDados.omit({ pai_id: true }).partial();
export type CatalogoNoAtualizacao = z.infer<typeof CatalogoNoAtualizacao>;
export const CatalogoNoMover = z.object({ pai_id: Uuid.nullable() });
export type CatalogoNoMover = z.infer<typeof CatalogoNoMover>;
export const CatalogoNo = CatalogoNoDados.extend({ id: Uuid, nivel: z.number().int().min(1).max(NIVEL_MAXIMO_CATALOGO), inativo: z.boolean().default(false) });
export type CatalogoNo = z.infer<typeof CatalogoNo>;
/** Nó na listagem em árvore (`GET /catalogo/nos`): com os filhos e a contagem de produtos do nó. */
export interface CatalogoNoArvore extends CatalogoNo {
  produtos: number;
  filhos: CatalogoNoArvore[];
}
export const CatalogoNoArvore: z.ZodType<CatalogoNoArvore, z.ZodTypeDef, unknown> = z.lazy(() =>
  CatalogoNo.extend({ produtos: z.number().int().min(0), filhos: z.array(CatalogoNoArvore) }));

// ---- Produto (RF-CAD-04) ----
export const UnidadeVenda = z.string().trim().min(1).max(10).transform((s) => s.toUpperCase());
export const ProdutoDados = z.object({
  codigo: Texto(60),
  descricao: Texto(200),
  ncm: z.string().regex(/^\d{8}$/),
  /** RN-CAD-04 */
  cest: CodigoCest.nullable().default(null),
  unidade_comercial: Texto(6),
  unidade_tributavel: Texto(6),
  fator_tributavel: Qtd4.min(1).default(10_000),
  ean: Ean.nullable().default(null),
  /** Caixa Master diretamente no produto (0129 / RN-CAD-24): unidade (ex.: CX, CAIXA, FD, FARDO), quantidade base (> 0) e EAN opcional. */
  caixa_master_unidade: z.string().trim().min(1).max(10).nullable().optional(),
  caixa_master_quantidade: z.number().finite().positive().nullable().optional(),
  caixa_master_ean: Ean.nullable().optional(),
  marca: z.string().max(80).nullable().default(null),
  origem: z.enum(['0', '1', '2', '3', '4', '5', '6', '7', '8']).default('0'),
  grupo_tributacao: Texto(30),
  /** Nunca vai ao FDV; a API só o mostra a quem edita produto. */
  custo_centavos: Centavos.nullable().default(null),
  /** Fabricado pelo estabelecimento (CFOP 5101/6101) × revendido (5102/6102); T-0021. Ausente = false; aditivo no @1. */
  producao_propria: z.boolean().optional(),
  /** T-0146, RN-CAD-18: nó do catálogo (ativo e folha); `null` limpa. A categoria do Hub é o nome do nó de nível 1. Aditivo e opcional. */
  catalogo_no_id: Uuid.nullish(),
  /** T-0146, RN-CAD-19: código da marca (`LIMITE_MARCA_CODIGO`; a API recusa acima). */
  marca_codigo: z.string().trim().min(1).max(200).nullish(),
  /** T-0218: percentual máximo de desconto comercial do produto (0 a 100), aditivo e opcional. */
  desconto_maximo_pct: z.number().min(0).max(100).nullish(),
  /** T-0218: etiquetas comerciais/catálogo do produto (até 10 itens), aditivo e opcional. */
  etiquetas: z.array(z.string().trim().min(1).max(40)).max(10).optional(),
  /** RN-CAD-19: o domínio conta pontos de código. O teto de proteção do Zod é em unidades UTF-16. */
  aplicacao: z.string().trim().min(1).max(LIMITES_PROTECAO_CATALOGO.aplicacao).nullish(),
  /** T-0146, RN-CAD-19: até `LIMITES_CATALOGO.referencias` referências cruzadas, na ordem; ausente não altera, `[]` limpa. */
  referencias: z.array(ReferenciaProduto).max(LIMITES_PROTECAO_CATALOGO.referencias).optional(),
  /** T-0146, RN-CAD-20: `external_id` dos produtos sugeridos junto (até `LIMITES_CATALOGO.ofereceJunto`, sem o próprio e sem repetido); ausente não altera, `[]` limpa. */
  oferece_junto: z.array(z.string().trim().min(1).max(EXTERNAL_ID_MAX)).max(20).optional(),
  external_id: IdExterno,
});
export type ProdutoDados = z.infer<typeof ProdutoDados>;
export const ProdutoAtualizacao = ProdutoDados.partial();
export type ProdutoAtualizacao = z.infer<typeof ProdutoAtualizacao>;
export const Produto = ProdutoDados.extend({ id: Uuid, inativo: z.boolean().default(false) });
export type Produto = z.infer<typeof Produto>;
export const UnidadeDados = z.object({
  unidade: Texto(6),
  fator: Qtd4.min(1),
  ean: Ean.nullable().default(null),
});
export type UnidadeDados = z.infer<typeof UnidadeDados>;
export const UnidadeItem = UnidadeDados.extend({ id: Uuid, external_id: IdExterno });
export type UnidadeItem = z.infer<typeof UnidadeItem>;

// ---- Tabela de preço (RF-CAD-05) ----
export const TabelaPrecoDados = z.object({
  nome: Texto(60),
  vigencia_inicio: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  vigencia_fim: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null),
  padrao: z.boolean().default(false),
  external_id: IdExterno,
});
export type TabelaPrecoDados = z.infer<typeof TabelaPrecoDados>;
export const TabelaPrecoAtualizacao = TabelaPrecoDados.partial();
export const TabelaPreco = TabelaPrecoDados.extend({ id: Uuid, inativo: z.boolean().default(false) });
export type TabelaPreco = z.infer<typeof TabelaPreco>;

export const PrecoItem = z.object({
  tabela_preco_id: Uuid,
  filial_id: Uuid,
  produto_id: Uuid,
  /** Unidade de venda do preço (unidade base ou Caixa Master do produto, RN-CAD-24). */
  unidade: UnidadeVenda.optional(),
  preco_centavos: Centavos,
  /** Pontos-base: 10_000 = 100%. */
  desconto_maximo_bp: z.number().int().min(0).max(10_000),
});
export type PrecoItem = z.infer<typeof PrecoItem>;
/** Item de preço com a chave do kit (ADR 0010): saída da leitura e do evento; a entrada do PUT não a aceita. */
export const PrecoItemComChave = PrecoItem.extend({ external_id: IdExterno });
export type PrecoItemComChave = z.infer<typeof PrecoItemComChave>;
/** Item na lista paginada: o `id` da linha é o cursor. */
export const PrecoItemLista = PrecoItem.extend({ id: Uuid, external_id: IdExterno });
export type PrecoItemLista = z.infer<typeof PrecoItemLista>;
/** `GET /tabelas-preco/:id/itens`. */
export const PrecoItemConsulta = ConsultaPaginada.extend({ filial_id: Uuid.optional(), produto_id: Uuid.optional(), unidade: UnidadeVenda.optional() });
export type PrecoItemConsulta = z.infer<typeof PrecoItemConsulta>;
export const MAX_ITENS_LOTE_PRECO = 5000;
/** Item do `PUT /tabelas-preco/:id/itens` (a tabela vem da rota). */
export const PrecoItemEntrada = PrecoItem.omit({ tabela_preco_id: true }).extend({
  desconto_maximo_bp: z.number().int().min(0).max(10_000).default(0),
});
export type PrecoItemEntrada = z.infer<typeof PrecoItemEntrada>;
export const PrecoLote = z.object({ itens: z.array(PrecoItemEntrada).min(1).max(MAX_ITENS_LOTE_PRECO) });
export type PrecoLote = z.infer<typeof PrecoLote>;
export const PrecoVigenteConsulta = z.object({
  produto_id: Uuid,
  filial_id: Uuid,
  tabela_preco_id: Uuid,
  unidade: UnidadeVenda.optional(),
  data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});
export const PrecoVigente = PrecoItem.extend({
  /** Filial de onde o preço veio: a padrão quando a filial pedida não tem item (RN-CAD-06). */
  origem_filial_id: Uuid,
  vigencia_inicio: z.string(),
  vigencia_fim: z.string().nullable(),
  /** Origem da resolução (RN-CAD-24): próprio na tabela ou calculado automaticamente da Caixa Master. */
  origem_preco: z.enum(['proprio', 'calculado_caixa_master']).optional(),
  /** Quantidade de unidades base na embalagem (1 para unidade base; caixa_master_quantidade para Caixa Master). */
  quantidade_embalagem: z.number().finite().positive().optional(),
});
export type PrecoVigente = z.infer<typeof PrecoVigente>;

// ---- Estoque (RF-CAD-06) ----
export const MovimentoEstoque = z.object({
  filial_id: Uuid,
  produto_id: Uuid,
  tipo: z.enum(['entrada', 'saida', 'ajuste']),
  /** Entrada e saída: positivo. Ajuste: com sinal, diferente de zero. × 10^4. */
  quantidade: Qtd4,
  motivo: Texto(120),
  external_id: IdExternoValor.optional(),
});
export type MovimentoEstoque = z.infer<typeof MovimentoEstoque>;
export const SaldoEstoque = z.object({
  filial_id: Uuid,
  produto_id: Uuid,
  quantidade: Qtd4,
  /** T-0223: data civil prevista de chegada (`AAAA-MM-DD`), aditiva e opcional. */
  previsao_chegada_em: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  /** T-0223: número da OC de reposição, aditivo e opcional. */
  oc_numero: z.string().max(60).nullable().optional(),
  /** T-0223: quantidade prevista na OC em escala 4 (`10000` = 1,0000 UN), aditiva e opcional. */
  oc_quantidade_escala4: z.number().int().min(0).nullable().optional(),
});
export type SaldoEstoque = z.infer<typeof SaldoEstoque>;

/** T-0223: produto similar/substituto em estoque retornado para a montagem do pedido. */
export const ProdutoSimilarItem = z.object({
  produto_id: Uuid,
  external_id: z.string().nullable(),
  codigo: z.string(),
  descricao: z.string(),
  marca: z.string().nullable(),
  unidade: z.string(),
  caixa_master_unidade: z.string().nullable(),
  caixa_master_quantidade: z.number().nullable(),
  ordem: z.number().int().min(1),
  saldo_escala4: z.number().int(),
  saldo: z.number(),
  preco_unitario_cents: z.number().int().min(0).nullable(),
});
export type ProdutoSimilarItem = z.infer<typeof ProdutoSimilarItem>;

export const SimilaresProdutoResposta = z.object({
  produto_id: Uuid,
  filial_id: Uuid.nullable(),
  saldo_escala4: z.number().int(),
  saldo: z.number(),
  previsao_chegada_em: z.string().nullable(),
  oc_numero: z.string().nullable(),
  oc_quantidade_escala4: z.number().int().nullable(),
  similares: z.array(ProdutoSimilarItem),
});
export type SimilaresProdutoResposta = z.infer<typeof SimilaresProdutoResposta>;

/** RN-CAD-28 (Benchmark Mercos): metadado de foto de produto por hash SHA-256. */
export const FotoProdutoHashItem = z.object({
  id: Uuid,
  produto_id: Uuid,
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  url: z.string().url().max(2048),
  ordem: z.number().int().min(1).max(50),
  mime_type: z.enum(['image/jpeg', 'image/png', 'image/webp']).nullable(),
  tamanho_bytes: z.number().int().positive().nullable(),
  principal: z.boolean(),
});
export type FotoProdutoHashItem = z.infer<typeof FotoProdutoHashItem>;

export const ConsultaFotosHashProdutoResposta = z.object({
  produto_id: Uuid,
  hashes_existentes: z.array(z.string().regex(/^[0-9a-f]{64}$/)),
  fotos: z.array(FotoProdutoHashItem),
});
export type ConsultaFotosHashProdutoResposta = z.infer<typeof ConsultaFotosHashProdutoResposta>;

// ---- Condição de pagamento (RF-CAD-09) ----
/** T-0158: faixa do ajuste financeiro do prazo, em pontos-base (-100% a +100%). */
export const AJUSTE_PCT_BP_MIN = -10_000;
export const AJUSTE_PCT_BP_MAX = 10_000;
export const CondicaoPagamentoDados = z.object({
  codigo: Texto(20),
  descricao: Texto(60),
  /** tPag da NF-e */
  forma_tpag: z.string().regex(/^\d{2}$/),
  prazos_dias: z.array(z.number().int().min(0).max(MAX_DIAS)).min(1).max(MAX_PARCELAS),
  /** RN-CAD-15 (decisão 14 A): `completarPrazoMedio`. */
  prazo_medio_dias: PrazoMedioDias.nullish(),
  /** Legado (RN-CAD-09 emendada pela RN-CAD-15): nº de parcelas do cartão (tPag 03), 1 a 12, derivado dos prazos; nulo nas demais formas. Aditivo, @1 continua valendo. */
  parcelas_cartao: z.number().int().min(1).max(MAX_PARCELAS_CARTAO).nullable().optional(),
  /** D12 (T-0026): a forma de pagamento da carga viaja junto da condição; aditivo e opcional, `@1` continua valendo. */
  forma_external_id: IdExterno,
  forma_codigo: z.string().max(LIMITE_CODIGO_FORMA_PAGAMENTO).nullable().default(null),
  forma_nome: z.string().max(60).nullable().default(null),
  /** T-0158, RN-VEN-45 (espelho do `prazo_percentual_ajuste` do FDV): "Desc./Acrésc. (%)" em pontos-base com sinal (positivo = acréscimo, negativo = desconto). Aditivo e opcional (ausente = 0, o padrão da coluna), para não quebrar quem monta a condição sem ele; `@1` continua valendo. */
  ajuste_pct_bp: z.number().int().min(AJUSTE_PCT_BP_MIN).max(AJUSTE_PCT_BP_MAX).optional(),
  /** RN-CAD-26 (Benchmark Mercos): valor mínimo base do pedido (sem ST/IPI) em centavos inteiros (0 = sem mínimo). */
  valor_minimo_cents: z.number().int().min(0).optional(),
  external_id: IdExterno,
});
export type CondicaoPagamentoDados = z.infer<typeof CondicaoPagamentoDados>;
/** RN-CAD-09: classe da forma de pagamento, derivada do tPag da NF-e (nunca gravada). */
export const NOME_FORMA = { '01': 'Dinheiro', '17': 'PIX', '04': 'Cartão de débito', '03': 'Cartão de crédito', '15': 'Boleto' } as const;
export const CLASSE_FORMA = { '01': 'a_vista', '17': 'a_vista', '04': 'a_vista', '03': 'cartao', '15': 'boleto' } as const;
export type ClasseForma = (typeof CLASSE_FORMA)[keyof typeof CLASSE_FORMA];
/** Classe do tPag, ou `null` quando a forma não é aceita (só Dinheiro, PIX, Cartão e Boleto). */
export const classeForma = (tpag: string): ClasseForma | null => (Object.prototype.hasOwnProperty.call(CLASSE_FORMA, tpag) ? CLASSE_FORMA[tpag as keyof typeof CLASSE_FORMA] : null);
/** tPag à vista: 01 dinheiro, 17 PIX, 04 cartão de débito. */
export const FORMAS_A_VISTA = (Object.keys(CLASSE_FORMA) as (keyof typeof CLASSE_FORMA)[]).filter((f) => CLASSE_FORMA[f] === 'a_vista');
/** Critério único de "à vista" (pedido, faturamento): só a forma de pagamento (RN-CAD-09 garante o prazo 0). */
export const ehAVista = (c: Pick<CondicaoPagamentoDados, 'forma_tpag'>): boolean => classeForma(c.forma_tpag) === 'a_vista';
export const CondicaoPagamentoAtualizacao = CondicaoPagamentoDados.partial();
/** Entidade e evento `@1`: aceitam o legado (até MAX_DIAS_LEGADO dias e MAX_PARCELAS_LEGADO parcelas); a entrada (`CondicaoPagamentoDados`) segue em MAX_DIAS/MAX_PARCELAS. */
export const CondicaoPagamento = CondicaoPagamentoDados.extend({
  prazos_dias: z.array(z.number().int().min(0).max(MAX_DIAS_LEGADO)).min(1).max(MAX_PARCELAS_LEGADO),
  /** Aditivo também no tipo: ausente ou nulo = prazo incompleto (legado). */
  prazo_medio_dias: PrazoMedioDiasLegado.nullish(),
  /** RN-CAD-15 (decisão 14 A): `completarPrazoMedio`; aditivo opcional, @1 continua valendo. */
  prazo_medio_calculado: z.boolean().nullish(),
  id: Uuid, inativo: z.boolean().default(false) });
export type CondicaoPagamento = z.infer<typeof CondicaoPagamento>;

type PrazoParaConferir = Pick<CondicaoPagamento, 'codigo' | 'descricao' | 'prazos_dias'> & { prazo_medio_dias?: number | null; forma_tpag?: string };
/** RN-CAD-15: prazo completo = código, descrição, ao menos uma parcela e prazo médio não nulo (ausente ou nulo = "Incompleto"). */
export function prazoCompleto(c: PrazoParaConferir): boolean {
  return c.codigo.trim() !== '' && c.descricao.trim() !== '' && c.prazos_dias.length >= 1 && c.prazo_medio_dias !== null && c.prazo_medio_dias !== undefined;
}
/**
 * RN-CAD-16: o prazo é permitido ao cliente quando está completo e o cliente não tem prazo médio (nulo ou ausente) ou tem prazo médio >= o do prazo.
 * Exceção (decisão do Alexandre, 24/11): a forma Cartão de crédito (tPag 03) fica fora do limite; o prazo completo do cartão é permitido
 * a qualquer cliente. O prazo incompleto do cartão continua não permitido.
 */
export function prazoPermitidoAoCliente(prazo: PrazoParaConferir, cliente: { prazo_medio_dias?: number | null }): boolean {
  if (!prazoCompleto(prazo)) return false;
  if (prazo.forma_tpag !== undefined && classeForma(prazo.forma_tpag) === 'cartao') return true;
  return cliente.prazo_medio_dias === null || cliente.prazo_medio_dias === undefined || cliente.prazo_medio_dias >= (prazo.prazo_medio_dias as number);
}

// ---- Vendedor e carteira (RF-CAD-07, D7) ----
export const VendedorDados = z.object({
  codigo: Texto(20),
  nome: Texto(80),
  filial_id: Uuid,
  usuario_id: Uuid.nullable().default(null),
  external_id: IdExterno,
});
export type VendedorDados = z.infer<typeof VendedorDados>;
/** ADR 0025 (5.3): `supervisor` e `gerente` vêm da hierarquia do core (aditivo). */
export const Vendedor = VendedorDados.extend({
  id: Uuid,
  inativo: z.boolean().default(false),
  supervisor: ResumoUsuario.nullable().optional(),
  gerente: ResumoUsuario.nullable().optional(),
});
export type Vendedor = z.infer<typeof Vendedor>;

// ---- Carteira por usuário (ADR 0025 §5.3.1, RN-CAD-21, RN-CORE-47) ----
/** Rotas da carteira; a carteira é chaveada pelo usuário vendedor (`:usuario_id`). */
export const ROTAS_CARTEIRA = {
  listar: '/v1/cadastros/carteira/:usuario_id',
  historico: '/v1/cadastros/carteira/:usuario_id/historico',
  resumo: '/v1/cadastros/carteira/:usuario_id/resumo',
  transferir: '/v1/cadastros/carteira/:usuario_id/transferir',
  acrescentar: '/v1/cadastros/carteira/:usuario_id/acrescentar',
  retirar: '/v1/cadastros/carteira/:usuario_id/retirar',
} as const;
/** `busca`: nome, código ou CNPJ (só dígitos, por prefixo); `inativos=true` traz também os clientes inativos. */
export const CarteiraConsulta = ConsultaLista.extend({ filial_id: Uuid.optional() });
export type CarteiraConsulta = z.infer<typeof CarteiraConsulta>;
/** `documento` só de PJ (CNPJ de 14 dígitos); PF vem `null` (CPF não sai, LGPD). */
export const ClienteDaCarteira = z.object({
  id: Uuid,
  nome: z.string(),
  codigo: z.string().nullable(),
  documento: z.string().regex(/^\d{14}$/).nullable(),
  cidade: z.string().nullable(),
  uf: z.string().length(2).nullable(),
  bloqueado: z.boolean(),
  inativo: z.boolean(),
});
export type ClienteDaCarteira = z.infer<typeof ClienteDaCarteira>;
/** Sem `total` (RD-0003): a contagem ("6 de 14") vem da rota `resumo`. */
export const ListaCarteira = paginaDe(ClienteDaCarteira);
export type ListaCarteira = z.infer<typeof ListaCarteira>;
export const CarteiraResumo = z.object({
  /** Clientes vivos da carteira, sem filtro. */
  total: z.number().int().nonnegative(),
  /** Com busca, filial e inativos aplicados. */
  encontrados: z.number().int().nonnegative(),
  bloqueados: z.number().int().nonnegative(),
});
export type CarteiraResumo = z.infer<typeof CarteiraResumo>;
const ClienteIdsCarteira = z.array(Uuid).min(1).max(5000);
export const CarteiraTransferir = z.object({ para_usuario_id: Uuid, cliente_ids: ClienteIdsCarteira.optional() }).strict();
export type CarteiraTransferir = z.infer<typeof CarteiraTransferir>;
export const CarteiraAcrescentar = z.object({ cliente_ids: ClienteIdsCarteira }).strict();
export type CarteiraAcrescentar = z.infer<typeof CarteiraAcrescentar>;
export const CarteiraRetirar = z.object({ cliente_ids: ClienteIdsCarteira }).strict();
export type CarteiraRetirar = z.infer<typeof CarteiraRetirar>;
export const CarteiraResultado = z.object({ lote_id: Uuid, quantidade: z.number().int().nonnegative() });
export type CarteiraResultado = z.infer<typeof CarteiraResultado>;
export const MOVIMENTOS_CARTEIRA = ['transferir', 'acrescentar', 'retirar', 'cadastro'] as const;
export type MovimentoDaCarteira = (typeof MOVIMENTOS_CARTEIRA)[number];
export const ORIGENS_CARTEIRA = ['bko', 'carga', 'integracao', 'migracao'] as const;
export const OrigemCarteira = z.enum(ORIGENS_CARTEIRA);
export type OrigemCarteira = z.infer<typeof OrigemCarteira>;
export const MovimentoCarteira = z.object({
  /** = `lote_id`; sem lote (carga, integração, edição do cliente), o id da linha. */
  id: Uuid,
  lote_id: Uuid.nullable(),
  ocorrido_em: z.string(),
  movimento: z.enum(MOVIMENTOS_CARTEIRA),
  de: ResumoUsuario.nullable(),
  para: ResumoUsuario.nullable(),
  quantidade: z.number().int().positive(),
  autor_nome: z.string().nullable(),
  origem: OrigemCarteira,
});
export type MovimentoCarteira = z.infer<typeof MovimentoCarteira>;
export const ListaMovimentosCarteira = paginaDe(MovimentoCarteira);
export type ListaMovimentosCarteira = z.infer<typeof ListaMovimentosCarteira>;

// ---- Listas ----
/** T-0150: no máximo de ids por consulta (`?ids=`). */
export const MAXIMO_IDS_LISTA = 100;
/**
 * Filtro `?ids=<uuid>,<uuid>` das listas de cadastro (produtos, clientes, vendedores, filiais, tabelas de preço e condições):
 * traz só os cadastros com esses ids, para a tela rotular as linhas da página sem baixar a lista inteira.
 * Aceita também o parâmetro repetido (`ids=a&ids=b`). Repetidos (maiúsculas ou minúsculas) são deduplicados e o limite de
 * `MAXIMO_IDS_LISTA` vale depois disso. Vazio, UUID inválido ou lista maior: 400 `VALIDACAO` com `campos.ids`, como todo
 * parâmetro inválido de lista (`.coord/contratos/listas.md`); a mensagem não repete o valor recebido.
 * Com `ids`, o cadastro INATIVO também volta (a linha precisa do rótulo mesmo do produto desativado) e `inativos` não restringe:
 * `ids` escolhe os registros pelo id. `busca`, `filial_id` e `vendedor_id` continuam combinando por E; apagado ou inexistente
 * não volta, e o escopo da carteira (RN-CAD, D7) e o RLS valem como sempre.
 */
const IdsDaLista = z
  .preprocess((v) => (Array.isArray(v) ? v.join(',') : v), z.string())
  .transform((s) => s.split(',').map((x) => x.trim().toLowerCase()))
  .pipe(z.array(z.string().uuid('Use UUIDs separados por vírgula')).min(1, 'Informe ao menos um id'))
  .transform((l) => [...new Set(l)])
  .pipe(z.array(z.string()).max(MAXIMO_IDS_LISTA, `No máximo ${MAXIMO_IDS_LISTA} ids por consulta`));
/** Paginação por cursor do SDK (`.coord/contratos/listas.md`): `limite`, `cursor`, `busca` e `inativos`, mais os filtros do módulo. */
export const ListaConsulta = ConsultaLista.extend({
  filial_id: Uuid.optional(),
  vendedor_id: Uuid.optional(),
  ids: IdsDaLista.optional(),
});
export type ListaConsulta = z.infer<typeof ListaConsulta>;
/** Lista do estoque no contrato de listas do SDK (D-05): `busca` (código ou descrição do produto, razão social ou fantasia da filial), `cursor` e `limite`. */
export const EstoqueConsulta = ConsultaPaginada.extend({ busca: ConsultaLista.shape.busca, filial_id: Uuid.optional(), produto_id: Uuid.optional() });
export type EstoqueConsulta = z.infer<typeof EstoqueConsulta>;
/** Linha da lista do estoque: o `id` da linha do saldo é o cursor (ordem estável por `id`). O evento segue com `SaldoEstoque`, sem `id`. */
export const SaldoEstoqueItem = SaldoEstoque.extend({
  id: Uuid,
  /** Aditivo: o que a tela mostra no lugar dos ids (a filial cai na razão social quando não há fantasia). */
  produto_codigo: z.string().optional(),
  produto_descricao: z.string().optional(),
  filial_nome: z.string().optional(),
});
export type SaldoEstoqueItem = z.infer<typeof SaldoEstoqueItem>;

// ---- Consultas externas (RF-CAD-02/03, RN-CAD-05): só sugestão ----
export const FonteConsulta = z.enum(['brasilapi', 'viacep', 'receita-aberta', 'cache', 'sefaz']);
export const SugestaoCnpj = z.object({
  cnpj: z.string(),
  razao_social: z.string().nullable(),
  nome_fantasia: z.string().nullable(),
  situacao_cadastral: z.string().nullable(),
  cnae_fiscal: z.string().nullable(),
  endereco: Endereco.partial().extend({ municipio: z.string().nullable().default(null) }),
  // Ampliação aditiva (T-0101, ADR 0012 emendada): todos opcionais e de leitura tolerante (resposta antiga continua válida).
  /** Códigos de CNAE secundários (7 dígitos), sem repetir o principal. */
  cnae_secundarios: z.array(z.string()).nullish(),
  porte: z.string().nullish(),
  natureza_juridica: z.string().nullish(),
  /** Contato da empresa (pode ser dado pessoal em MEI): só na resposta da consulta, nunca no cache nem em log. */
  email: z.string().nullish(),
  telefone: z.string().nullish(),
  opcao_simples: z.boolean().nullish(),
  opcao_mei: z.boolean().nullish(),
  /** AAAA-MM-DD. */
  data_situacao_cadastral: z.string().nullish(),
  /** AAAA-MM-DD; data de abertura (início da atividade). Aditivo (T-0101). */
  data_abertura: z.string().nullish(),
});
export type SugestaoCnpj = z.infer<typeof SugestaoCnpj>;

/** Resultado da porta `ConsultaCnpjParaCore` (T-0101): a falha da fonte volta como valor, nunca como exceção. */
export type ResultadoConsultaCnpj =
  | { ok: true; sugestao: SugestaoCnpj; fonte: z.infer<typeof FonteConsulta>; consultado_em: string }
  | { ok: false; motivo: 'fonte_indisponivel' | 'cnpj_invalido' | 'nao_encontrado' };
/**
 * Porta que o `core` chama (ficha da empresa pela Receita, ADR 0012): mesma consulta do RF-CAD-02, com cache de 24 h e IBGE
 * pela tabela oficial. Só sugestão; nunca grava cadastro. Roda na transação do tenant (o cache é do tenant). E-mail e
 * telefone só vêm na consulta fresca.
 */
export interface ConsultaCnpjParaCore {
  consultar(tx: Transacao, tenant: string, cnpj: string): Promise<ResultadoConsultaCnpj>;
}
export const SugestaoCep = z.object({
  cep: Cep,
  logradouro: z.string().nullable(),
  bairro: z.string().nullable(),
  complemento: z.string().nullable(),
  municipio: z.string().nullable(),
  municipio_ibge: Ibge.nullable(),
  uf: Uf.nullable(),
});
export type SugestaoCep = z.infer<typeof SugestaoCep>;
export const ResultadoConsulta = <T extends z.ZodTypeAny>(sugestao: T) =>
  z.object({ sugestao: sugestao, fonte: FonteConsulta, consultado_em: z.string().datetime() });
export const ConsultaIeEntrada = z.object({
  filial_id: Uuid,
  uf: Uf,
  /** IE ou CNPJ a consultar. Nunca CPF. */
  documento: z.string().transform(normalizarDocumento),
});
export type ConsultaIeEntrada = z.infer<typeof ConsultaIeEntrada>;
export const ConsultaIeResposta = z.object({
  id: Uuid,
  estado: z.enum(['pendente', 'concluida', 'falhou']),
  resultado: z
    .object({ situacao: z.string(), ie: z.string().nullable(), consultado_em: z.string().datetime() })
    .nullable(),
});
export type ConsultaIeResposta = z.infer<typeof ConsultaIeResposta>;
export const TRABALHO_CONSULTAR_IE = 'cadastros.consultar_ie' as const;

// ---- Tabelas oficiais (RF-CAD-10), só leitura ----
export const TABELAS_OFICIAIS = ['ncm', 'cest', 'cfop', 'cst', 'ufs', 'municipios', 'bairros', 'classificacao-tributaria'] as const;
export const OficialConsulta = ConsultaPaginada.extend({
  busca: ConsultaLista.shape.busca,
  uf: Uf.optional(),
  uf_codigo: z.string().regex(/^\d{2}$/).optional(),
  municipio_codigo: Ibge.optional(),
  tipo: z.string().max(10).optional(),
  data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});
export type OficialConsulta = z.infer<typeof OficialConsulta>;
/** Linha da lista das tabelas oficiais (NCM, CEST, CFOP, UFs, municípios, bairros): só o que a tela lê; o `id` é o cursor. */
export const OficialLinha = z.object({
  id: Uuid,
  codigo: z.string(),
  sigla: z.string().nullish(),
  descricao: z.string().nullish(),
  nome: z.string().nullish(),
  uf: z.string().nullish(),
  uf_codigo: z.string().nullish(),
  municipio_codigo: z.string().nullish(),
  segmento: z.string().nullish(),
  vigencia_inicio: z.string().nullable(),
  vigencia_fim: z.string().nullable(),
});
export type OficialLinha = z.infer<typeof OficialLinha>;
const OficialBase = { id: Uuid, vigencia_inicio: z.string().nullable(), vigencia_fim: z.string().nullable() };
/** Itens de cada tabela oficial (aditivo): o que `GET /oficiais/:tabela` devolve. Descrição já sem tag HTML (RN-CAD-10). */
export const NcmItem = z.object({ ...OficialBase, codigo: z.string(), descricao: z.string().nullish() });
export type NcmItem = z.infer<typeof NcmItem>;
export const CestItem = z.object({ ...OficialBase, codigo: z.string(), descricao: z.string().nullish(), segmento: z.string().nullish() });
export type CestItem = z.infer<typeof CestItem>;
export const CfopItem = z.object({ ...OficialBase, codigo: z.string(), descricao: z.string().nullish() });
export type CfopItem = z.infer<typeof CfopItem>;
export const UfItem = z.object({ ...OficialBase, codigo: z.string(), sigla: Uf, nome: z.string() });
export type UfItem = z.infer<typeof UfItem>;
export const MunicipioItem = z.object({ ...OficialBase, codigo: z.string(), nome: z.string(), uf: z.string() });
export type MunicipioItem = z.infer<typeof MunicipioItem>;
export const BairroItem = z.object({ ...OficialBase, codigo: z.string(), nome: z.string(), municipio_codigo: Ibge, uf_codigo: z.string().regex(/^\d{2}$/) });
export type BairroItem = z.infer<typeof BairroItem>;

// ---- Cascata IBGE (UF -> Município -> Bairro) ----
export const IbgeMunicipiosConsulta = z.object({
  uf: Uf.optional(),
  codigo_uf: z.string().regex(/^\d{2}$/).optional(),
  busca: z.string().trim().max(80).optional(),
});
export type IbgeMunicipiosConsulta = z.infer<typeof IbgeMunicipiosConsulta>;
export const IbgeBairrosConsulta = z.object({
  codigo_municipio: Ibge,
  busca: z.string().trim().max(80).optional(),
});
export type IbgeBairrosConsulta = z.infer<typeof IbgeBairrosConsulta>;

// ---- Carga inicial por CSV (T-0026; docs/desenho/T-0026.md, seções 3 e 6) ----
/** Ordem de dependência da carga (D13). */
export const ENTIDADES_CARGA = [
  'filial', 'vendedor', 'catalogo_no', 'condicao_pagamento', 'produto', 'produto_unidade', 'preco', 'estoque', 'cliente',
] as const;
/**
 * Arquivos do kit fora da v1: ignorados com aviso, sem erro (D1). `forma_pagamento`, `prazo_pagamento` e `cliente_endereco`
 * deixaram de ser cargas na T-0058 (condição de pagamento e cliente com endereço são um arquivo cada): seguem ignorados, com aviso.
 */
export const ENTIDADES_IGNORADAS = [
  'tabela_escalonada', 'transportadora', 'rota', 'titulo', 'nota', 'forma_pagamento', 'prazo_pagamento', 'cliente_endereco',
] as const;
export const EntidadeCarga = z.enum(ENTIDADES_CARGA);
export type EntidadeCarga = z.infer<typeof EntidadeCarga>;
export const ModoCarga = z.enum(['validar', 'gravar']);
export type ModoCarga = z.infer<typeof ModoCarga>;
export const MAX_BYTES_LOTE = 10 * 1024 * 1024;
export const MAX_LINHAS_LOTE = 20_000;
export const MAX_ERROS_RELATORIO = 5000;
/** Arquivos por envio (um por entidade; a CLI manda até este número por POST). */
export const MAX_ARQUIVOS_LOTE = 16;

/** Pedido já lido do multipart: `modo` e um arquivo por entidade. O conteúdo não é guardado (D9). */
export const CargaPedido = z.object({
  modo: ModoCarga,
  /** RF-CAD-11: carga de uma entidade só (botão da tela); o lote tem de ser exatamente `<entidade>.csv`. */
  entidade: EntidadeCarga.optional(),
  arquivos: z.array(z.object({ nome: z.string().regex(/^[a-z_]+\.csv$/i), bytes: z.instanceof(Uint8Array) })).min(1).max(16), // = MAX_ARQUIVOS_LOTE; o teste de sincronia da CLI lê este literal (ver contracts.test)
});
export type CargaPedido = z.infer<typeof CargaPedido>;
/** Campos de texto do multipart `POST /v1/cadastros/cargas`; os arquivos vão no campo `arquivos`. */
export const CargaCampos = CargaPedido.pick({ modo: true, entidade: true });
export type CargaCampos = z.infer<typeof CargaCampos>;

const LinhaBase = { linha: z.number().int().min(2), external_id: IdExternoValor, ativo: z.boolean().optional() };
/** Avisos da linha (texto fixo, sem valor digitado). */
const AvisosLinha = { avisos: z.array(z.string().max(200)).default([]) };
const Refs = <K extends string>(...chaves: K[]) =>
  z.object(Object.fromEntries(chaves.map((k) => [k, IdExternoValor.optional()])) as Record<K, z.ZodOptional<typeof IdExternoValor>>);
/** Linha normalizada: `undefined` = célula vazia = não altera (D6). */
export const LinhaFilial = z.object({
  ...LinhaBase, ...AvisosLinha,
  dados: FilialDados.omit({ endereco: true, external_id: true, padrao: true, emissora: true, nfe_serie: true, nfe_numero_inicial: true }).partial(),
  endereco: Endereco.partial().optional(),
});
export const LinhaVendedor = z.object({
  ...LinhaBase, ...AvisosLinha,
  dados: z.object({ codigo: Texto(20), nome: Texto(80) }).partial(),
  refs: Refs('filial'),
});
/**
 * T-0058, RN-CAD-09: a condição de pagamento e a forma vêm na MESMA linha (cada condição tem uma forma). A forma é um dado
 * da condição (`forma_*`), não uma entidade da carga: `forma_external_id` ou, sem ele, `forma_codigo` identifica a forma no arquivo.
 */
export const LinhaCondicaoPagamento = z.object({
  ...LinhaBase, ...AvisosLinha,
  dados: z.object({
    codigo: Texto(20), descricao: Texto(60), prazos_dias: CondicaoPagamentoDados.shape.prazos_dias,
    prazo_medio_dias: PrazoMedioDias, // RN-CAD-15
    forma_external_id: IdExternoValor, forma_codigo: Texto(LIMITE_CODIGO_FORMA_PAGAMENTO), forma_nome: Texto(60), forma_tpag: z.string().regex(/^\d{2}$/),
  }).partial(),
});
/** T-0146, RN-CAD-18: nó do catálogo; `refs.pai` = `pai_external_id` (ausente = raiz; pai ausente no ERP fica como raiz com aviso na entrada). */
export const LinhaCatalogoNo = z.object({
  ...LinhaBase, ...AvisosLinha,
  dados: z.object({ codigo: Texto(60), nome: Texto(120), ordem: z.number().int().min(0).max(1_000_000) }).partial(),
  refs: Refs('pai'),
});
export const LinhaProduto = z.object({
  ...LinhaBase, ...AvisosLinha,
  dados: ProdutoDados.omit({ external_id: true, unidade_tributavel: true, fator_tributavel: true, catalogo_no_id: true }).partial().extend({
    /** ADR 0035: árvore de catálogo embutida (`undefined` = não altera, `null`/`[]` = desvincula, `1..8` = upsert hierárquico). */
    arvore_catalogo: z.array(z.string().trim().min(1).max(120)).max(NIVEL_MAXIMO_CATALOGO).nullish(),
  }),
  /** T-0146: `catalogo_no` = `catalogo_no_external_id` (referência fraca: nó ausente = produto sem nó, com aviso). */
  refs: Refs('catalogo_no').optional(),
  /** Pontos-base (D11 da T-0002): 12,5% = 1250. */
  desconto_maximo_bp: z.number().int().min(0).max(10_000).optional(),
});
export const LinhaProdutoUnidade = z.object({
  ...LinhaBase, ...AvisosLinha,
  dados: UnidadeDados.partial(),
  refs: Refs('produto'),
});
export const LinhaPreco = z.object({
  ...LinhaBase, ...AvisosLinha,
  tabela: z.object({
    external_id: IdExternoValor,
    nome: Texto(60),
    vigencia_inicio: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    vigencia_fim: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  }),
  preco_centavos: Centavos,
  /** Coluna `unidade` do kit: a API confere com a unidade comercial do produto (sem preço por unidade na v1). */
  unidade: Texto(6).optional(),
  refs: Refs('produto', 'filial'),
});
export const LinhaEstoque = z.object({
  ...LinhaBase, ...AvisosLinha,
  saldo: Qtd4,
  refs: Refs('produto', 'filial'),
});
/** T-0058: um endereço do cliente, vindo de uma linha do cliente.csv (`tipo_endereco` e `seq`); `external_id` = `<cliente>:<tipo>[:<seq>]`. */
export const EnderecoDaLinha = z.object({
  linha: z.number().int().min(2),
  external_id: IdExternoValor,
  tipo: TipoEndereco,
  seq: z.number().int().min(1).max(999).optional(),
  dados: Endereco.partial(),
});
export type EnderecoDaLinha = z.infer<typeof EnderecoDaLinha>;
/** Uma linha do cliente.csv vira esta linha; as linhas do mesmo `external_id` se juntam em uma só (`agruparClientes`), com `enderecos` de todas. */
export const LinhaCliente = z.object({
  ...LinhaBase, ...AvisosLinha,
  dados: ClienteDados.omit({
    enderecos: true, filial_id: true, vendedor_id: true, tabela_preco_id: true, condicao_pagamento_id: true, external_id: true,
  }).partial(),
  enderecos: z.array(EnderecoDaLinha).default([]),
  /** Linhas do arquivo que o cliente ocupa (a 1ª é a base dos dados do cliente). */
  linhas: z.array(z.number().int().min(2)).optional(),
  refs: Refs('filial', 'vendedor', 'tabela_preco', 'condicao_pagamento'),
});
export type LinhaFilial = z.infer<typeof LinhaFilial>;
export type LinhaVendedor = z.infer<typeof LinhaVendedor>;
export type LinhaCatalogoNo = z.infer<typeof LinhaCatalogoNo>;
export type LinhaCondicaoPagamento = z.infer<typeof LinhaCondicaoPagamento>;
export type LinhaProduto = z.infer<typeof LinhaProduto>;
export type LinhaProdutoUnidade = z.infer<typeof LinhaProdutoUnidade>;
export type LinhaPreco = z.infer<typeof LinhaPreco>;
export type LinhaEstoque = z.infer<typeof LinhaEstoque>;
export type LinhaCliente = z.infer<typeof LinhaCliente>;
export interface LinhasCarga {
  filial: LinhaFilial;
  vendedor: LinhaVendedor;
  catalogo_no: LinhaCatalogoNo;
  condicao_pagamento: LinhaCondicaoPagamento;
  produto: LinhaProduto;
  produto_unidade: LinhaProdutoUnidade;
  preco: LinhaPreco;
  estoque: LinhaEstoque;
  cliente: LinhaCliente;
}

/** `RN-...` (regra do domain) ou `D<n>` (decisão do desenho) viram o código; os demais são da carga. */
export const CodigoErroCarga = z.union([
  z.string().regex(/^(RN-[A-Z]+-\d{2}|D\d{1,2})$/),
  z.enum([
    // CARGA_REFERENCIA: não emitido desde a v0.3.7; mantido por compatibilidade de leitura
    'CARGA_FORMATO', 'CARGA_OBRIGATORIO', 'CARGA_TAMANHO', 'CARGA_REFERENCIA', 'CARGA_DUPLICADO',
    'CARGA_CONFLITO', 'CARGA_BANCO', 'CARGA_DEPENDENCIA', 'PERFIL_SEM_PERMISSAO',
  ]),
]);
/** Nunca leva o valor digitado (D9): `motivo` sai de mensagem fixa por código. */
export const ErroCarga = z.object({
  arquivo: z.string(),
  /** `null` = erro do arquivo (cabeçalho, codificação). */
  linha: z.number().int().nullable(),
  campo: z.string().nullable(),
  codigo: CodigoErroCarga,
  motivo: z.string().max(200),
  /** RF-CAD-11: no `CARGA_DEPENDENCIA`, o arquivo que falta carregar (o shell não deduz pelo nome do campo). Ausente = não é CARGA_DEPENDENCIA. */
  entidade_faltante: EntidadeCarga.optional(),
});
export type ErroCarga = z.infer<typeof ErroCarga>;
export const ResultadoEntidade = z.object({
  entidade: z.enum([...ENTIDADES_CARGA, ...ENTIDADES_IGNORADAS]),
  arquivo: z.string(),
  situacao: z.enum(['processado', 'recusado', 'ignorado']),
  lidas: z.number().int().min(0),
  inseridas: z.number().int().min(0),
  atualizadas: z.number().int().min(0),
  sem_mudanca: z.number().int().min(0),
  recusadas: z.number().int().min(0),
  colunas_ignoradas: z.array(z.string()),
  avisos: z.array(z.string().max(200)),
  /** Só no `substituir_tudo` do /config (RN-CAD-10): quantos cadastros ativos que não vieram no arquivo foram inativados (nunca apagados). */
  inativadas: z.number().int().min(0).optional(),
  /** Só no `substituir_tudo` do /config: ativos sem external_id; NÃO são inativados, só contados (RN-CAD-10). */
  sem_chave: z.number().int().min(0).optional(),
  /** Só no cliente, no `substituir_tudo` do /config: endereços ativos que não vieram no arquivo e foram inativados junto (RN-CAD-10); nunca apagados. */
  enderecos_inativados: z.number().int().min(0).optional(),
});
export type ResultadoEntidade = z.infer<typeof ResultadoEntidade>;
export const RelatorioCarga = z.object({
  lote_id: Uuid,
  modo: ModoCarga,
  iniciado_em: z.string().datetime(),
  concluido_em: z.string().datetime(),
  entidades: z.array(ResultadoEntidade),
  erros: z.array(ErroCarga).max(MAX_ERROS_RELATORIO),
  erros_omitidos: z.number().int().min(0),
});
export type RelatorioCarga = z.infer<typeof RelatorioCarga>;

// ---- Eventos publicados (payloads v1; .coord/contratos/eventos.md) ----
const Inativo = z.object({ inativo: z.boolean() });
/**
 * C-1: endereço nos eventos = `Endereco` + `municipio_nome` (nome do IBGE, de `cadastros.municipio` pelo código). Aditivo no @1.
 * `nullable`: o código pode não estar na tabela oficial; `optional`: os eventos já gravados na outbox não têm o campo e o
 * leitor é tolerante. O publicador sempre preenche (nome ou `null`).
 */
const MunicipioNome = z.string().nullable().optional();
const EnderecoEvento = Endereco.extend({ municipio_nome: MunicipioNome });
/** C-3: o evento do cliente traz o `id` de cada endereço e o `municipio_nome`; `id` opcional para ler eventos antigos (o publicador sempre preenche). */
const EnderecoClienteEvento = EnderecoClienteItem.extend({ id: Uuid.optional(), municipio_nome: MunicipioNome });
/** ADR 0010, item 3: toda mudança de `external_id` leva o valor de antes (`null` na adoção); aditivo e opcional no @1. */
const ExternalIdAnterior = z.object({ external_id_anterior: IdExterno });
/** Troca controlada do `external_id` (`POST /v1/cadastros/<entidade>/:id/external-id`, só administrador). */
export const TrocaExternalId = z.object({ external_id: IdExternoValor, motivo: Texto(200) });
export type TrocaExternalId = z.infer<typeof TrocaExternalId>;
export const EVENTOS = {
  'cadastros.filial.alterada@1': Filial.extend({ endereco: EnderecoEvento }).merge(Inativo).merge(ExternalIdAnterior),
  'cadastros.cliente.alterado@1': Cliente.extend({ enderecos: z.array(EnderecoClienteEvento) }).merge(Inativo).merge(ExternalIdAnterior),
  /** C-2: publicado na criação e na alteração da tabela; `agregado_id` = id da tabela. */
  'cadastros.tabela_preco.alterada@1': TabelaPreco.merge(Inativo).merge(ExternalIdAnterior),
  /**
   * T-0146 / ADR 0035 (aditivo no @1): `catalogo_no_external_id`, `arvore_catalogo` (raiz → folha) e `categoria` (nome do nó de nível 1, RN-CAD-18)
   * derivados no publicador; `marca_codigo`, `aplicacao`, `referencias` e `oferece_junto` (external_ids) vêm do próprio produto. Sem custo (M8).
   */
  'cadastros.produto.alterado@1': Produto.merge(Inativo).extend({
    unidades: z.array(UnidadeItem),
    catalogo_no_external_id: z.string().nullable().optional(),
    categoria: z.string().nullable().optional(),
    arvore_catalogo: z.array(z.string().trim().min(1).max(120)).max(NIVEL_MAXIMO_CATALOGO).nullable().optional(),
  }).merge(ExternalIdAnterior),
  /** T-0146: nó da árvore do catálogo; `agregado_id` = id do nó; `pai_external_id` nulo = raiz. */
  'cadastros.catalogo_no.alterado@1': CatalogoNo.merge(Inativo).extend({ pai_external_id: z.string().nullable().optional() }).merge(ExternalIdAnterior),
  /** C-10 (ADR 0010): `external_id` do item (chave do kit) e `external_id_anterior` na adoção; aditivos no @1. */
  'cadastros.preco.alterado@1': PrecoItem.merge(Inativo).extend({
    vigencia_inicio: z.string(),
    vigencia_fim: z.string().nullable(),
    external_id: IdExterno,
  }).merge(ExternalIdAnterior),
  'cadastros.estoque.alterado@1': SaldoEstoque,
  'cadastros.condicao_pagamento.alterada@1': CondicaoPagamento.merge(Inativo).merge(ExternalIdAnterior),
  'cadastros.vendedor.alterado@1': Vendedor.merge(Inativo).merge(ExternalIdAnterior),
  'cadastros.carteira.alterada@1': z.object({ de: Uuid, para: Uuid, cliente_ids: z.array(Uuid) }),
  /** ADR 0025: aceita `para` nulo (retirar); ids de vendedor. O @1 segue publicado na v0.3.38. */
  'cadastros.carteira.alterada@2': z.object({
    lote_id: Uuid,
    movimento: z.enum(MOVIMENTOS_CARTEIRA),
    para: Uuid.nullable(),
    itens: z.array(z.object({ cliente_id: Uuid, de: Uuid.nullable() })),
  }),
} as const;
export type NomeEventoCadastros = keyof typeof EVENTOS;


// ---- Consumo: carga inicial pedida pelo integracao-fdv (C-4) ----
export const EVENTO_CARGA_INICIAL = 'integracao-fdv.carga_inicial.solicitada@1' as const;
/** Zod local, sem importar o pacote do integracao-fdv (que depende de cadastros). */
export const SolicitacaoCargaInicial = z.object({ entidades: z.array(z.string()) }).passthrough();
export type SolicitacaoCargaInicial = z.infer<typeof SolicitacaoCargaInicial>;
/** Entidades que a carga republica (nome do Hub ou do ERP; apelidos levam à mesma entidade). */
export const ENTIDADES_CARGA_FDV = ['filial', 'vendedor', 'catalogo_no', 'condicao_pagamento', 'produto', 'tabela_preco', 'preco', 'estoque', 'cliente'] as const;
export type EntidadeCargaFdv = (typeof ENTIDADES_CARGA_FDV)[number];
export const TRABALHO_CARGA_INICIAL = 'cadastros.carga_inicial' as const;
/** Payload do trabalho paginado da carga. */
export const PayloadCargaInicial = z.object({
  /** `id` do evento que pediu (`evento.id`, não o external_id): amarra a idempotência de toda a cadeia. */
  origem: z.string().min(1),
  entidade: z.enum(ENTIDADES_CARGA_FDV),
  /** Cursor: último id (ou `filial|produto` no estoque) já publicado; `null` = do começo. */
  apos: z.string().nullable(),
  /** Só no preço: tabela em curso e próxima página dos itens dela. */
  tabela_id: z.string().nullable().default(null),
  pagina: z.number().int().min(1).default(1),
  /** Só no preço: cursor dos itens da tabela em curso (lista por cursor); `null` = do começo. */
  cursor_itens: z.string().nullable().default(null),
});
export type PayloadCargaInicial = z.infer<typeof PayloadCargaInicial>;


/** `detalhes.codigo` do 422 `RN-CAD-10` de frase de confirmação errada (Substituir tudo e Zerar por cadastro; T-0093). */
export const CODIGO_FRASE_NAO_CONFERE = 'frase_nao_confere';

/** Corpo do `POST .../cadastros/zerar` (RN-CAD-10, T-0093): só a forma; a frase é conferida na rota (422 `RN-CAD-10`). */
export const ZerarCadastrosCorpo = PreviaZerarPlataformaEntrada.extend({ frase: z.string().max(200) });
export type ZerarCadastrosCorpo = z.infer<typeof ZerarCadastrosCorpo>;

/**
 * T-0161: "Ver erros" de um lote da entrada (sistema do cliente para o ERP), na janela "Visualizar log" da aba Integrações.
 * `GET /v1/plataforma/empresas/:id/entrada/lotes/:lote/erros`. Mesmo desenho do `ErrosLoteFdvPlataforma`. `registro` já sai
 * mascarado; a barreira (RD-2800) recusa 9 ou mais dígitos que não sejam `***` + 4. Nunca nome nem valor de campo.
 */
export const LIMITE_ERROS_LOTE_ENTRADA = 200;
export const CAMINHO_ERROS_LOTE_ENTRADA = '/empresas/:id/entrada/lotes/:lote/erros';
export const ErroLoteEntrada = z.object({
  registro: z
    .string()
    .min(1)
    .max(120)
    .refine((r) => /^\*\*\*\d{4}$/.test(r) || (r.match(/\d/g)?.length ?? 0) < 9, { message: 'Registro com 9 ou mais dígitos sai mascarado (*** + 4 últimos)' })
    .nullable(),
  codigo: z.string().min(1).max(60),
  campo: z.string().regex(/^[A-Za-z0-9_.[\]]{1,80}$/).nullable(),
});
export type ErroLoteEntrada = z.infer<typeof ErroLoteEntrada>;
export const ErrosLoteEntradaPlataforma = z
  .object({
    lote_id: z.string().uuid(),
    entidade: z.string().min(1).max(40),
    em: z.string().datetime(),
    registros: z.number().int().min(0),
    com_erro: z.number().int().min(0),
    total_erros: z.number().int().min(0),
    erros: z.array(ErroLoteEntrada).max(LIMITE_ERROS_LOTE_ENTRADA),
  })
  .refine((l) => l.erros.length <= l.total_erros, { path: ['erros'], message: 'Os itens não passam do total' });
export type ErrosLoteEntradaPlataforma = z.infer<typeof ErrosLoteEntradaPlataforma>;
