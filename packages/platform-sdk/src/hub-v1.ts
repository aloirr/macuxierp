/**
 * Contrato do Hub `/integracao/v1` do Macuxi FDV em Zod (ADR 0014 §2), único para os dois lados do ERP: o envio ao Hub
 * (`modules/integracao-fdv`, que passa a reexportar daqui), a futura `/entrada/v1` do cadastros e o `apps/conector`.
 * Conferido contra aloirr/macuxifdv@c460e92 (modules/integracao/contracts e apps/conector/src/hub, Conector 1.5.0); o catálogo
 * (`catalogo_no` e os campos de catálogo do produto, T-0146) contra aloirr/macuxifdv@40f5752 (`modules/integracao/contracts/entidades.ts`).
 *
 * - Dinheiro em centavos inteiros, sufixo `_cents` (nunca float).
 * - Data-hora ISO 8601 em UTC, sempre com `Z` (`2026-11-23T14:00:00.000Z`); data civil `AAAA-MM-DD`.
 * - Quantidade (fator, saldo) é número finito, pode ser fracionária; nunca texto.
 * - Os objetos não são `strict`: campo desconhecido é descartado (compatibilidade para frente, RN-INT-09 do FDV).
 *
 * Fica fora do `export *` do `index.ts` (o schema `ClienteHub` colide com a porta HTTP `ClienteHub` de `./hub`): sai só pelo
 * subcaminho `@macuxierp/platform-sdk/hub-v1`. Envelope e payloads são o mesmo Zod de `modules/integracao-fdv/contracts/hub.ts`
 * (C-6, docs/desenho/T-0009.md §2); a resposta (lote aceito, resultado, cursor e sinal) vem do FDV, com os mesmos campos e limites.
 */
import { z } from 'zod';
import { LIMITES_PROTECAO_CATALOGO } from './catalogo-produto';
import { ENTIDADES_ENVIO_FDV, LIMITE_REGISTROS_LOTE_FDV } from './portal-integracao';

/** As 13 entidades do Hub que o ERP alimenta, na ordem de carga (RN-INF-02): as 11 da F2 vêm do SDK (ADR 0013), título e nota são da F4. */
export const ENTIDADES_HUB = [...ENTIDADES_ENVIO_FDV, 'titulo', 'nota'] as const;
export const EntidadeHub = z.enum(ENTIDADES_HUB);
export type EntidadeHub = z.infer<typeof EntidadeHub>;
/** Entidades com contrato nesta fase (F2): as do `ENTIDADES_ENVIO_FDV` (com o `catalogo_no` desde a T-0166). */
export const ENTIDADES_HUB_F2 = ENTIDADES_HUB.slice(0, ENTIDADES_ENVIO_FDV.length) as readonly EntidadeHub[];

/** Registros por lote do Hub (limite do contrato, doc 06): `CorpoLote`, a credencial (`ConfiguracaoEntrada`) e o `domain/lote` usam só esta constante. */
export const LIMITE_REGISTROS_LOTE = LIMITE_REGISTROS_LOTE_FDV;

/** Versão do contrato do Hub que o ERP fala. */
export const VERSAO_CONTRATO_HUB = 'v1' as const;

/** Código de erro (linha ou lote): identificador do catálogo, nunca mensagem livre. */
export const CodigoErro = z.string().regex(/^[a-z][a-z0-9_]{0,59}$/);
export type CodigoErro = z.infer<typeof CodigoErro>;

/** Nome do campo com erro (caminho do payload); igual à restrição do banco (0007). */
export const CampoErro = z.string().regex(/^[A-Za-z0-9_.[\]]{1,80}$/).nullable();

export const SituacaoEntidade = z.enum(['ok', 'pausada']);
export type SituacaoEntidade = z.infer<typeof SituacaoEntidade>;

/** A-04 (RN-CORE-19 do FDV): sigla de medida = 1 a 4 letras maiúsculas (`SIGLA_MEDIDA_FORMATO`); o Hub ainda confere se ela existe nas medidas do tenant. */
const SiglaMedida = z.string().regex(/^[A-Z]{1,4}$/);
const Texto = (max: number) => z.string().min(1).max(max);
/** Teto do `external_id` no Hub (ADR 0019 §2, fonte única: carga, `/entrada/v1`, contracts e banco usam este valor). */
export const EXTERNAL_ID_MAX = 200;
/** Teto do `codigo` da forma de pagamento no Hub (ADR 0019 §2). */
export const LIMITE_CODIGO_FORMA_PAGAMENTO = 30;
/** `external_id` do Hub: 1 a `EXTERNAL_ID_MAX` caracteres (ADR 0010 e ADR 0019). */
export const ExternalId = z.string().min(1).max(EXTERNAL_ID_MAX);
const DataCivil = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/** Quantidade do Hub (`Quantidade` do `base.ts` do FDV): número finito, pode ser fracionário (P-1: não é texto). */
const Quantidade = z.number().finite();
const Centavos = z.number().int().min(0);
/** Data-hora ISO 8601 em UTC (com `Z`); a `/entrada/v1` (`./entrada`) usa a mesma. */
export const Instante = z.string().datetime();
const InstanteNulo = Instante.nullable();
const Uuid = z.string().uuid();
/** `conector_id` do Hub: 1 a 100 caracteres. */
export const ConectorIdHub = z.string().min(1).max(100);

/** Campos de todo registro, além dos da entidade. `alterado_em` fica fora do hash (RN-INF-03). */
const Base = z.object({ external_id: ExternalId, ativo: z.boolean() });

export const MODALIDADES_FRETE_FILIAL = ['cif', 'fob', 'retira', 'terceiros'] as const;
export const ModalidadeFreteFilialHub = z.enum(MODALIDADES_FRETE_FILIAL);
export type ModalidadeFreteFilialHub = z.infer<typeof ModalidadeFreteFilialHub>;

export const FilialHub = Base.extend({
  codigo: Texto(20),
  nome: Texto(60),
  cidade: Texto(80).optional(),
  uf: z.string().regex(/^[A-Z]{2}$/).optional(),
  // RN-CORE-39 do FDV (A-01): a carga exige CNPJ com dígito válido, endereço, cidade e UF; no shape são opcionais (aditivo no v1 do FDV).
  // Limites do FDV (`LIMITES_FILIAL`): cnpj 18, logradouro 160, numero 20, complemento 80, bairro 80, cep 9, telefone 30. O ERP envia CNPJ
  // e CEP só com os caracteres úteis (sem máscara); `telefone` não existe no evento da filial do cadastros e não é preenchido.
  cnpj: Texto(18).optional(),
  logradouro: Texto(160).optional(),
  numero: Texto(20).optional(),
  complemento: Texto(80).optional(),
  bairro: Texto(80).optional(),
  cep: z.string().regex(/^\d{8}$/).optional(),
  telefone: Texto(30).optional(),
  /** T-0225: valor mínimo de pedido em centavos para Frete CIF grátis na filial (0 = sem gatilho). */
  minimo_cif_cents: Centavos.optional(),
  /** T-0225: valor mínimo de pedido em centavos para faturamento na filial (0 = sem mínimo). */
  minimo_faturamento_cents: Centavos.optional(),
  /** T-0225: modalidade padrão de frete da filial (`cif | fob | retira | terceiros`). */
  modalidade_frete_padrao: ModalidadeFreteFilialHub.nullish(),
});
export type FilialHub = z.infer<typeof FilialHub>;

export const VendedorHub = Base.extend({ nome: Texto(80), filial_external_id: ExternalId.optional() });
export type VendedorHub = z.infer<typeof VendedorHub>;

export const FormaPagamentoHub = Base.extend({ codigo: Texto(LIMITE_CODIGO_FORMA_PAGAMENTO), nome: Texto(60) });
export type FormaPagamentoHub = z.infer<typeof FormaPagamentoHub>;

/** Dia de uma parcela do prazo na entrada: inteiro de 0 a 999 (o mesmo teto dos 3 dígitos do texto `"28/56"`). */
const DiaParcelaEntrada = z.number().int().min(0).max(999);
/**
 * `parcelas_dias` do prazo (decisão 35 = A, 27/11, hotfix v0.3.26): a entrada aceita o texto `"28/56"` (à vista `"0"`) ou a lista de
 * inteiros `[28, 56]` (à vista `[0]`, 1 ou mais itens, sem teto de quantidade, como o texto) e normaliza para o texto canônico, sem zero à
 * esquerda (`"028/56"` e `[28, 56]` → `"28/56"`). Sem @v2: mudança compatível, só alarga a entrada; a saída (`z.output`) segue `string`.
 * Os limites de negócio (1 a 24 parcelas, 0 a 365 dias, RN-CAD-15) ficam no domain do cadastros.
 */
export const ParcelasDiasEntrada = z
  .union([z.string().regex(/^\d{1,3}(\/\d{1,3})*$/), z.array(DiaParcelaEntrada).min(1)])
  .transform((v) => (typeof v === 'string' ? v.split('/').map(Number) : v).join('/'));

export const PrazoPagamentoHub = Base.extend({
  forma_external_id: ExternalId,
  codigo: Texto(20),
  /** `"28/56"` ou `[28, 56]` na entrada; sempre `"28/56"` na saída (à vista = `"0"`). */
  parcelas_dias: ParcelasDiasEntrada,
  descricao: Texto(60).optional(),
  /** Benchmark Mercos: valor mínimo base do pedido (sem ST/IPI) em centavos para usar este prazo (0 = sem mínimo). */
  valor_minimo_cents: Centavos.optional(),
});
export type PrazoPagamentoHub = z.infer<typeof PrazoPagamentoHub>;

/** Hash SHA-256 em hexadecimal minúsculo (64 chars) usado para deduplicação de fotos sem reupload ao S3. */
export const Sha256HexHub = z.string().regex(/^[0-9a-f]{64}$/);

/** Benchmark Mercos: metadado de foto de produto com hash SHA-256 para sincronização incremental sem reenvio S3. */
export const FotoProdutoHashHub = z.object({
  sha256: Sha256HexHub,
  url: z.string().url().max(2048).optional(),
  ordem: z.number().int().min(1).max(50).default(1),
  mime_type: z.enum(['image/jpeg', 'image/png', 'image/webp']).optional(),
  tamanho_bytes: z.number().int().positive().optional(),
  principal: z.boolean().default(false),
});
export type FotoProdutoHashHub = z.infer<typeof FotoProdutoHashHub>;

/** Profundidade máxima da árvore do catálogo (`RN-CAD-18`, ADR 0035): níveis 1 a 8. */
export const NIVEL_MAXIMO_ARVORE_CATALOGO = 8;

/**
 * Nó da árvore do catálogo (`CatalogoNoPayload` do FDV 40f5752, T-0146): o ERP é a fonte do cadastro do catálogo publicado ao
 * FDV (decisão de 30/11). `pai_external_id` ausente = raiz; é referência fraca (pai ausente no Hub gera aviso).
 */
export const CatalogoNoHub = Base.extend({
  codigo: Texto(60),
  nome: Texto(120),
  pai_external_id: ExternalId.nullish(),
  nivel: z.number().int().min(1).max(NIVEL_MAXIMO_ARVORE_CATALOGO),
  ordem: z.number().int().default(0),
});
export type CatalogoNoHub = z.infer<typeof CatalogoNoHub>;

/**
 * Referência cruzada (o código do produto em outra marca). Os limites de negócio (`LIMITES_REFERENCIA`, `./catalogo-produto`)
 * ficam fora do shape, como no FDV: o Hub descarta só a referência, com aviso, sem derrubar a linha.
 */
export const ReferenciaCruzada = z.object({
  marca_external_id: z.string().nullish(),
  marca_nome: z.string().nullish(),
  codigo: z.string(),
});
export type ReferenciaCruzada = z.infer<typeof ReferenciaCruzada>;

/**
 * Sem custo e sem preço de venda, por construção (M8). Os campos de catálogo (T-0146, FDV 40f5752), de paridade
 * comercial (`desconto_maximo_pct`, `etiquetas`, T-0218), de substitutos (`similares`, T-0223) e de árvore embutida
 * (`arvore_catalogo`, ADR 0035) são aditivos e opcionais: ausente = não altera; `null` ou `[]` = limpa. Os tetos aqui
 * são só de proteção; os de negócio (`LIMITES_CATALOGO_HUB` e `LIMITES_CATALOGO_ERP`) são aplicados por corte com aviso
 * (`limitarCatalogoDoProduto`, `./catalogo-produto`).
 */
export const ProdutoHub = Base.extend({
  sku: Texto(60),
  nome: Texto(200),
  unidade: SiglaMedida,
  ean: z.string().optional(),
  marca: Texto(80).optional(),
  marca_codigo: z.string().max(30).nullish(),
  categoria: z.string().max(80).nullish(),
  /** Referência fraca: nó ausente no Hub gera aviso `referencia_fraca_ausente` e o produto entra sem nó. */
  catalogo_no_external_id: ExternalId.nullish(),
  /** ADR 0035: caminho hierárquico do produto na árvore do catálogo (1..8 níveis, cada segmento 1..120 chars; `undefined` = não altera, `null` ou `[]` = desvincula). */
  arvore_catalogo: z.array(z.string().trim().min(1).max(120)).max(NIVEL_MAXIMO_ARVORE_CATALOGO).nullish(),
  /** T-0218: percentual máximo de desconto comercial do produto (0 a 100), aditivo e opcional. */
  desconto_maximo_pct: z.number().min(0).max(100).nullish(),
  aplicacao: z.string().max(LIMITES_PROTECAO_CATALOGO.aplicacao).nullish(),
  referencias: z.array(ReferenciaCruzada).max(LIMITES_PROTECAO_CATALOGO.referencias).nullish(),
  oferece_junto: z.array(ExternalId).max(20).nullish(),
  /** T-0223: lista ordenada de `external_id` de produtos similares/substitutos diretos (até 50 itens), aditivo e opcional. */
  similares: z.array(ExternalId).max(50).nullish(),
  /** T-0218: etiquetas comerciais/catálogo do produto (até 10 itens), aditivo e opcional. */
  etiquetas: z.array(z.string().min(1).max(40)).max(10).nullish(),
  /** Benchmark Mercos: fotos do produto indexadas por sha256 (até 50 itens) para sincronização sem reupload S3. */
  fotos: z.array(FotoProdutoHashHub).max(50).nullish(),
});
export type ProdutoHub = z.infer<typeof ProdutoHub>;

export const ProdutoUnidadeHub = Base.extend({
  produto_external_id: ExternalId,
  unidade: SiglaMedida,
  fator: Quantidade.positive(),
  ean: z.string().optional(),
  padrao: z.boolean(),
});
export type ProdutoUnidadeHub = z.infer<typeof ProdutoUnidadeHub>;

export const PrecoHub = Base.extend({
  tabela_external_id: ExternalId,
  tabela_nome: Texto(120),
  vigencia_inicio: DataCivil,
  vigencia_fim: DataCivil.optional(),
  produto_external_id: ExternalId,
  preco_cents: Centavos,
  /** Ausente = vale para todas as filiais (premissa P-1: a filial padrão do ERP sai sem filial). */
  filial_external_id: ExternalId.optional(),
});
export type PrecoHub = z.infer<typeof PrecoHub>;

export const EstoqueHub = Base.extend({
  deposito_external_id: ExternalId,
  deposito_nome: Texto(120).optional(),
  produto_external_id: ExternalId,
  saldo: Quantidade,
  filial_external_id: ExternalId,
  /** T-0223: data civil prevista de chegada de reposição na filial (`AAAA-MM-DD`), aditiva e opcional. */
  previsao_chegada_em: DataCivil.nullish(),
  /** T-0223: número da Ordem de Compra (OC) de reposição (até 60 chars), aditivo e opcional. */
  oc_numero: z.string().trim().min(1).max(60).nullish(),
  /** T-0223: quantidade prevista na OC (número finito >= 0, até 4 casas), aditiva e opcional. */
  oc_quantidade: Quantidade.min(0).nullish(),
});
export type EstoqueHub = z.infer<typeof EstoqueHub>;

/** T-0222: item da nota fiscal faturada (`nota_itens`, 100% aditivo no contrato v1; dinheiro em centavos inteiros e quantidade em escala 4). */
export const NotaFiscalItemHub = z.object({
  sequencia: z.number().int().min(1),
  produto_external_id: ExternalId.optional(),
  codigo: Texto(60),
  descricao: Texto(200),
  unidade: Texto(10),
  quantidade_escala4: z.number().int().min(0),
  quantidade: Quantidade.min(0).optional(),
  valor_unitario_cents: Centavos,
  subtotal_cents: Centavos,
  desconto_cents: Centavos.optional(),
  cfop: z.string().regex(/^\d{4}$/).optional(),
  cst: z.string().max(4).optional(),
  ncm: z.string().max(8).optional(),
});
export type NotaFiscalItemHub = z.infer<typeof NotaFiscalItemHub>;

/** T-0222: nota fiscal emitida no contrato Hub v1, com `itens[]` (`nota_itens`) opcional e retrocompatível. */
export const NotaFiscalHub = Base.extend({
  filial_external_id: ExternalId,
  cliente_external_id: ExternalId,
  pedido_external_id: ExternalId.nullish(),
  numero: z.number().int().positive(),
  serie: z.number().int().min(0),
  chave_acesso: z.string().length(44).nullish(),
  status: z.enum(['autorizada', 'cancelada', 'denegada', 'inutilizada']),
  emitida_em: Instante,
  valor_total_cents: Centavos,
  itens: z.array(NotaFiscalItemHub).max(990).optional(),
});
export type NotaFiscalHub = z.infer<typeof NotaFiscalHub>;

/** Benchmark Mercos: item estornado no retorno reversível de NF cancelada vinculada a pedido (quantidades em Qtd4, dinheiro em centavos). */
export const EstornoFaturamentoItemHub = z.object({
  sequencia: z.number().int().min(1),
  produto_external_id: ExternalId.optional(),
  quantidade_estornada_escala4: z.number().int().positive(),
  quantidade_faturada_restante_escala4: z.number().int().min(0),
  valor_estornado_cents: Centavos,
});
export type EstornoFaturamentoItemHub = z.infer<typeof EstornoFaturamentoItemHub>;

/** Benchmark Mercos: evento/retorno reversível de faturamento ao cancelar NF vinculada a pedido (100% aditivo). */
export const EstornoFaturamentoNotaHub = z.object({
  pedido_external_id: ExternalId,
  nota_id: Uuid,
  nota_numero: z.number().int().positive().optional(),
  nota_serie: z.number().int().min(0).max(999).optional(),
  nota_chave: z.string().regex(/^\d{44}$/).nullish(),
  cancelada_em: Instante,
  motivo_cancelamento: z.string().trim().min(1).max(500).optional(),
  status_pedido_resultante: z.enum(['aprovado', 'faturado_parcial', 'faturado']),
  valor_faturado_restante_cents: Centavos,
  itens_estornados: z.array(EstornoFaturamentoItemHub).min(1).max(500),
});
export type EstornoFaturamentoNotaHub = z.infer<typeof EstornoFaturamentoNotaHub>;

export const EnderecoClienteHub = z.object({
  logradouro: z.string().optional(),
  numero: z.string().optional(),
  complemento: z.string().optional(),
  bairro: z.string().optional(),
  cidade: z.string().optional(),
  uf: z.string().optional(),
  cep: z.string().optional(),
});

/** Contato do cliente (T-0218, paridade com ContatoCliente do FDV; dado pessoal em PF — nunca logar). */
export const ContatoClienteHub = z.object({
  nome: Texto(120),
  cargo: z.string().max(80).nullish(),
  papel: z.string().max(80).nullish(),
  telefone: z.string().max(30).nullish(),
  email: z.string().max(160).nullish(),
});
export type ContatoClienteHub = z.infer<typeof ContatoClienteHub>;

/**
 * Cliente no contrato v1 (T-0218: 100% aditivo/retrocompatível).
 * Amplia `razao_social` e `nome_fantasia` para 160 caracteres e aceita campos opcionais de contato, localização,
 * observação, tabela de preço e saldos de crédito (`credito_disponivel_cents` e `credito_devolucao_cents` / NCC).
 * LGPD: campos pessoais (`documento`, `telefone`, `email`, `contatos`, `observacao`) nunca devem ir para logs.
 */
export const ClienteHub = Base.extend({
  razao_social: Texto(160),
  nome_fantasia: Texto(160).optional(),
  documento: z.string().optional(),
  inscricao_estadual: z.string().optional(),
  vendedor_external_id: ExternalId.optional(),
  filial_external_id: ExternalId,
  endereco: EnderecoClienteHub.optional(),
  telefone: z.string().max(30).nullish(),
  email: z.string().max(160).nullish(),
  contatos: z.array(ContatoClienteHub).max(20).optional(),
  latitude: z.number().min(-90).max(90).nullish(),
  longitude: z.number().min(-180).max(180).nullish(),
  observacao: z.string().max(1000).nullish(),
  tabela_preco_external_id: ExternalId.nullish(),
  limite_credito_cents: Centavos,
  /** Saldo de crédito disponível em centavos (distinto do limite total e do crédito de devolução/NCC; T-0218). */
  credito_disponivel_cents: Centavos.nullish(),
  /** Saldo de crédito de devolução (NCC) em centavos, separado do limite de crédito (T-0218). */
  credito_devolucao_cents: Centavos.nullish(),
  /** Códigos de forma do Hub da condição do cliente (premissa P-1: lista). */
  formas_pagamento: z.array(z.string()).optional(),
  prazo_medio_max_dias: z.number().int().min(0).optional(),
  /** Benchmark Mercos: false/ausente = todas as categorias liberadas; true = restringe às listadas em categorias_liberadas. */
  restringir_categorias: z.boolean().optional(),
  /** Benchmark Mercos: external_ids das categorias (catalogo_no) liberadas ao cliente quando restringir_categorias = true. */
  categorias_liberadas: z.array(ExternalId).max(200).nullish(),
});
export type ClienteHub = z.infer<typeof ClienteHub>;

export const ClienteEnderecoHub = Base.extend({
  cliente_external_id: ExternalId,
  logradouro: Texto(60),
  cidade: Texto(60),
  uf: z.string().regex(/^[A-Z]{2}$/),
  numero: z.string().optional(),
  complemento: z.string().optional(),
  bairro: z.string().optional(),
  cep: z.string().optional(),
  tipo: z.enum(['principal', 'entrega', 'cobranca']),
  principal: z.boolean(),
});
export type ClienteEnderecoHub = z.infer<typeof ClienteEnderecoHub>;

export const PAYLOADS_HUB = {
  filial: FilialHub,
  vendedor: VendedorHub,
  catalogo_no: CatalogoNoHub,
  forma_pagamento: FormaPagamentoHub,
  prazo_pagamento: PrazoPagamentoHub,
  produto: ProdutoHub,
  produto_unidade: ProdutoUnidadeHub,
  preco: PrecoHub,
  estoque: EstoqueHub,
  cliente: ClienteHub,
  cliente_endereco: ClienteEnderecoHub,
} as const;

/** @deprecated Contraído na T-0166: use `PAYLOADS_HUB`, que já traz o `catalogo_no`. Alias por uma versão; sai na seguinte. */
export const PAYLOADS_HUB_CATALOGO = PAYLOADS_HUB;

/** Registro como vai em `registros` do lote: o payload canônico + `alterado_em` (UTC, ms). */
export const RegistroLote = z.object({ external_id: ExternalId, alterado_em: Instante, ativo: z.boolean() }).passthrough();
export type RegistroLote = z.infer<typeof RegistroLote>;

export const ModoLote = z.enum(['completo', 'delta']);
export type ModoLote = z.infer<typeof ModoLote>;
export const CursorHub = z.object({ alterado_em: Instante, external_id: ExternalId });
export type CursorHub = z.infer<typeof CursorHub>;
export const SessaoLote = z.object({ id: Uuid, parte: z.number().int().min(1), ultimo: z.boolean() });
export type SessaoLote = z.infer<typeof SessaoLote>;
/** Linha recusada no ERP antes do envio (M5), como o ERP a guarda: código do catálogo e campo, nunca o valor (RN-INF-04). */
export const LinhaInvalida = z.object({
  external_id: ExternalId,
  codigo: CodigoErro,
  campo: CampoErro,
});
export type LinhaInvalida = z.infer<typeof LinhaInvalida>;

/** Códigos que o Hub aceita em `linhas_invalidas` do Conector (subconjunto de `CODIGOS_ERRO_LINHA` do FDV que o ERP usa). */
export const CODIGOS_LINHA_HUB = ['campo_obrigatorio', 'formato_invalido', 'regra_invalida'] as const;

/** Como a linha inválida vai no corpo (`LinhaInvalidaConector` do FDV): `mensagem` obrigatória, do catálogo do ERP (sem valor). */
export const LinhaInvalidaHub = z.object({
  external_id: ExternalId,
  codigo: z.enum(CODIGOS_LINHA_HUB),
  campo: CampoErro.optional(),
  mensagem: z.string().min(1).max(300),
});
export type LinhaInvalidaHub = z.infer<typeof LinhaInvalidaHub>;

/** Corpo de `POST /integracao/v1/lotes`. */
export const CorpoLote = z.object({
  versao_contrato: z.literal(VERSAO_CONTRATO_HUB),
  entidade: EntidadeHub,
  modo: ModoLote,
  enviado_em: Instante,
  cursor: CursorHub.nullable(),
  sessao: SessaoLote.optional(),
  registros: z.array(RegistroLote).max(LIMITE_REGISTROS_LOTE),
  linhas_invalidas: z.array(LinhaInvalidaHub).max(500),
  linhas_invalidas_omitidas: z.number().int().min(0),
}).superRefine((c, ctx) => {
  if (c.modo === 'completo' && !c.sessao) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['sessao'], message: 'carga completa exige sessao' });
  if (c.modo === 'delta' && c.sessao) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['sessao'], message: 'delta não tem sessao' });
});
export type CorpoLote = z.infer<typeof CorpoLote>;

// ---------------------------------------------------------------------------------------------------------------------
// Lado da resposta: o que o Hub (e a `/entrada/v1`) devolve ao Conector 1.5.0. Campos e limites de
// `modules/integracao/contracts/{lote.ts,conector.ts}` do FDV; `entidade` usa `EntidadeHub` (as do ERP, subconjunto do `Entidade` do FDV).
// ---------------------------------------------------------------------------------------------------------------------


/** Estados que o Hub v1 expõe ao Conector (`ESTADOS_LOTE` do FDV). Nome com `Hub`: o `EstadoLote` do módulo é o estado local do envio. */
export const ESTADOS_LOTE_HUB = ['recebido', 'processando', 'concluido', 'concluido_com_erros', 'falhou'] as const;
export const EstadoLoteHub = z.enum(ESTADOS_LOTE_HUB);
export type EstadoLoteHub = z.infer<typeof EstadoLoteHub>;

/** Resposta 202 de `POST /integracao/v1/lotes` (`LoteAceito` do FDV). `recebidos` = registros + inválidas + omitidas (sempre >= 1). */
export const LoteAceito = z.object({
  lote_id: Uuid,
  status: z.literal('recebido'),
  entidade: EntidadeHub,
  modo: ModoLote,
  recebidos: z.number().int().positive(),
  /** `true` quando a `Idempotency-Key` já tinha lote: a mesma resposta de antes, sem reprocessar. */
  repetido: z.boolean().nullish(),
  /** `GET /integracao/v1/lotes/{lote_id}`. */
  consulta: z.string(),
});
export type LoteAceito = z.infer<typeof LoteAceito>;

/** Teto e padrão de `?limite_erros=` em `GET /lotes/{id}` (o Conector pede o máximo). */
export const LIMITE_ERROS_RESPOSTA_PADRAO = 1000;
export const LIMITE_ERROS_RESPOSTA_MAX = 5500;

/** Códigos de erro por linha do Hub (`CODIGOS_ERRO_LINHA` do FDV, RN-INT-03); os dois últimos são reprocessáveis. */
export const CODIGOS_ERRO_LINHA_HUB = [
  'registro_invalido',
  'external_id_invalido',
  'campo_obrigatorio',
  'tipo_invalido',
  'formato_invalido',
  'valor_fora_da_faixa',
  'valor_nao_permitido',
  'campo_desconhecido',
  'regra_invalida',
  'referencia_ausente',
  'falha_processamento',
] as const;

/** Linha com erro no resultado (`LinhaErro` do FDV): sem valor de campo nem dado pessoal. */
export const LinhaErroHub = z.object({
  /** Posição da linha no lote, base 0. */
  indice: z.number().int().nonnegative(),
  external_id: z.string().max(EXTERNAL_ID_MAX).nullable(),
  codigo: z.enum(CODIGOS_ERRO_LINHA_HUB),
  campo: z.string().nullable(),
  mensagem: z.string(),
  reprocessavel: z.boolean(),
  /** `conector` = veio em `linhas_invalidas`; ausente = validada no Hub. */
  origem: z.enum(['hub', 'conector']).nullish(),
});
export type LinhaErroHub = z.infer<typeof LinhaErroHub>;

/** Avisos por linha (`CODIGOS_AVISO_LINHA` do FDV): a linha é aplicada mesmo assim. */
export const CODIGOS_AVISO_LINHA_HUB = [
  'duplicado_no_lote',
  'cadastro_incompleto',
  'referencia_fraca_ausente',
  'aplicacao_cortada',
  'referencias_cortadas',
  'referencia_descartada',
  'oferece_junto_cortado',
  'prazo_medio_divergente',
  'marca_concorrente_desconhecida',
  'vendedor_sem_filial',
  'avisos_omitidos',
] as const;
export const AvisoLinhaHub = z.object({
  indice: z.number().int().nonnegative(),
  external_id: z.string(),
  codigo: z.enum(CODIGOS_AVISO_LINHA_HUB),
  mensagem: z.string(),
});
export type AvisoLinhaHub = z.infer<typeof AvisoLinhaHub>;

export const ContagensLote = z.object({
  recebidas: z.number().int().nonnegative(),
  duplicadas_no_lote: z.number().int().nonnegative(),
  com_erro: z.number().int().nonnegative(),
  novas: z.number().int().nonnegative(),
  atualizadas: z.number().int().nonnegative(),
  inalteradas: z.number().int().nonnegative(),
  /** Versão mais antiga que a atual: não grava nem publica. */
  obsoletas: z.number().int().nonnegative().default(0),
});
export type ContagensLote = z.infer<typeof ContagensLote>;

/** Situação da inativação no último lote da sessão completa (RN-INT-06 do FDV). */
export const InativacaoLote = z.object({
  situacao: z.enum(['aplicada', 'aguardando_confirmacao', 'nao_aplicavel']),
  motivo: z.string().nullish(),
  candidatos: z.number().int().nonnegative().nullish(),
  percentual: z.number().nonnegative().nullish(),
});
export type InativacaoLote = z.infer<typeof InativacaoLote>;

/** Resultado de `GET /integracao/v1/lotes/{id}` (`LoteResultado` do FDV, que o Conector lê como `ResultadoLote`). */
export const LoteResultado = z.object({
  lote_id: Uuid,
  entidade: EntidadeHub,
  modo: ModoLote,
  status: EstadoLoteHub,
  contagens: ContagensLote,
  erros: z.array(LinhaErroHub),
  avisos: z.array(AvisoLinhaHub),
  /** Cursor da entidade depois do lote (só avança em `concluido`/`concluido_com_erros`). */
  cursor: CursorHub.nullable(),
  invalidas_omitidas: z.number().int().nonnegative().nullish(),
  erros_total: z.number().int().nonnegative().nullish(),
  erros_omitidos: z.number().int().nonnegative().nullish(),
  inativacao: InativacaoLote.nullish(),
  inativadas: z.number().int().nonnegative().default(0),
  recebido_em: Instante,
  concluido_em: InstanteNulo,
});
export type LoteResultado = z.infer<typeof LoteResultado>;

/** `GET /integracao/v1/cursores/{entidade}`: de onde o Conector continua o delta. */
export const CursorEntidade = z.object({
  entidade: EntidadeHub,
  cursor: CursorHub.nullable(),
  atualizado_em: InstanteNulo,
});
export type CursorEntidade = z.infer<typeof CursorEntidade>;

/**
 * Corpo de `POST /integracao/v1/sinal` (`SinalConector` do FDV, conferido na L2a); fonte do `CorpoSinal` que o
 * `modules/integracao-fdv/contracts/monitor.ts` passa a reexportar (RD-1186). Sem dado pessoal. O `atualizacao` do Conector 1.5.0 é opcional no FDV e aqui é descartado.
 */
export const CorpoSinal = z.object({
  versao_contrato: z.literal(VERSAO_CONTRATO_HUB),
  conector_id: ConectorIdHub,
  versao_conector: z.string().regex(/^\d+\.\d+\.\d+$/),
  em: Instante,
  fila: z.array(z.object({ estado: z.string(), lotes: z.number().int().min(0), linhas: z.number().int().min(0), maisAntigo: InstanteNulo })),
  entidades: z.array(
    z.object({
      entidade: EntidadeHub,
      fase: ModoLote,
      ultimo_sucesso: InstanteNulo,
      bloqueada: z.boolean(),
      lotes_na_fila: z.number().int().min(0),
    }),
  ),
  parado_por_versao: z.boolean().optional(),
});
export type CorpoSinal = z.infer<typeof CorpoSinal>;

/** Semver estrito `MAIOR.MENOR.PATCH` (pré-lançamento opcional), igual ao `REGEX_SEMVER` do FDV. */
export const REGEX_SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;
export const VersaoSemver = z.string().regex(REGEX_SEMVER);

/** Pacote do Conector: onde baixar e como conferir (SHA-256 e assinatura). */
export const PacoteConector = z.object({
  versao: VersaoSemver,
  url: z.string().url().nullish(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  assinatura: z.string().min(1).nullish(),
  chave_publica_id: z.string().min(1).max(100).nullish(),
});
export type PacoteConector = z.infer<typeof PacoteConector>;

/** Política de versão do Conector por tenant: abaixo da mínima o Conector para; abaixo da recomendada só avisa. */
export const PoliticaVersaoConector = z.object({
  versao_minima: VersaoSemver,
  versao_recomendada: VersaoSemver,
  mensagem: z.string().max(300).nullish(),
  pacote: PacoteConector.nullish(),
});
export type PoliticaVersaoConector = z.infer<typeof PoliticaVersaoConector>;

/** Resposta 200 de `POST /integracao/v1/sinal` (`RespostaSinal` do FDV). `politica_versao` ausente = sem restrição. */
export const RespostaSinal = z.object({
  politica_versao: PoliticaVersaoConector.nullish(),
  conector_id: ConectorIdHub.nullish(),
  recebido_em: Instante.nullish(),
});
export type RespostaSinal = z.infer<typeof RespostaSinal>;
