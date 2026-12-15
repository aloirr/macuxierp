/**
 * T-0057 C2 (ADR 0014 §1 e §2): adaptadores puros dos payloads do Hub (`hub-v1`) para a linha da carga, que passa por `mapearLinha`.
 *
 * Simplificações assumidas (o desenho não fecha estes pontos, vale o mais simples):
 * - a forma de pagamento sozinha não vira linha da carga: `adaptarForma` a entrega ao contexto, que completa o prazo (RN-CAD-09);
 * - `ativo` do endereço do cliente, da forma e do estoque não tem destino na carga e é ignorado;
 * - `ClienteHub.formas_pagamento` e `deposito_*` não têm destino na carga (o layout do kit os ignora).
 */
import { CODIGO_CARGA_COMPLETA_NAO_SUPORTADA, ENTIDADES_ENVIO_FDV, PAYLOADS_ENTRADA, type FilialEntrada, type ProdutoEntrada } from '@macuxierp/platform-sdk';
import {
  CorpoLote as CorpoLoteHub, type CatalogoNoHub, type ClienteEnderecoHub, type ClienteHub, type CorpoLote, type EstoqueHub, type FormaPagamentoHub,
  type PrazoPagamentoHub, type PrecoHub, type ProdutoUnidadeHub, type VendedorHub,
} from '@macuxierp/platform-sdk/hub-v1';
import { z } from 'zod';
import type { EntidadeCarga, LinhasCarga } from '../../contracts';
import { cortarCatalogoDaEntrada } from '../catalogo';
import { COLUNAS_REFERENCIAS, erroLinha, errosDeZod, mapearLinha, TPAG_RECUSADO, tpagDaForma, type ContextoMapeamento, type ErroLinha, type Registro } from '../carga';

export interface ContextoAdaptacao extends ContextoMapeamento {
  /** Forma de pagamento já conhecida (do lote ou do banco), pelo `external_id` do Hub. */
  formas: ReadonlyMap<string, Pick<FormaPagamentoHub, 'codigo' | 'nome'> & { tpag?: string | null }>;
  /**
   * RN-CAD-09 (v0.3.26): `external_id` recebido da forma → o `external_id` que a forma de mesmo código já tem no ERP (`null` = a forma
   * é a derivada do tPag, sem `forma_external_id`). O recebido que não está aqui vale por ele mesmo.
   */
  formaCanonica?: ReadonlyMap<string, string | null>;
}

/**
 * RN-CAD-09 (v0.3.26): a forma de pagamento é única por (tenant, código). Com forma de mesmo código já existente, a entrada reaproveita o
 * `external_id` dela (`null` = derivada do tPag) e o recebido vira alias; sem ela, o recebido é a chave e não há alias.
 */
export function decidirChaveDaForma(recebido: string, existente: { external_id: string | null } | null): { external_id: string | null; alias: boolean } {
  if (!existente || existente.external_id === recebido) return { external_id: recebido, alias: false };
  return { external_id: existente.external_id, alias: true };
}

export type Adaptacao<E extends EntidadeCarga> = { ok: true; linha: LinhasCarga[E] } | { ok: false; erros: ErroLinha[] };

const sim = (b: boolean): string => (b ? 'sim' : 'nao');
const texto = (n: number): string => String(n);

/** Quantidade do Hub (número) na célula decimal da carga: até 4 casas sem notação científica; mais que isso a carga recusa. */
function decimal(n: number): string {
  const t = String(n);
  const casas = t.includes('e') ? 99 : (t.split('.')[1]?.length ?? 0);
  return casas <= 4 ? n.toFixed(4) : t;
}

/** Linha da carga a partir do índice (base 0) do registro no lote: a linha 1 do kit é o cabeçalho. */
const numeroDaLinha = (indice: number): number => indice + 2;

function registro(campos: Record<string, string | undefined>): Registro {
  return Object.fromEntries(Object.entries(campos).filter((e): e is [string, string] => e[1] !== undefined));
}

function mapear<E extends EntidadeCarga>(entidade: E, campos: Record<string, string | undefined>, indice: number, ctx: ContextoMapeamento): Adaptacao<E> {
  return mapearLinha(entidade, registro(campos), numeroDaLinha(indice), ctx);
}

/** RN-CAD-01 (CNPJ), RN-CAD-03 (município pelo nome da UF), RN-CAD-08 (`ativo`) e RN-FIS-02 (regime de PIS/COFINS). */
export const adaptarFilial = (p: FilialEntrada, indice: number, ctx: ContextoMapeamento): Adaptacao<'filial'> =>
  mapear('filial', {
    external_id: p.external_id, nome: p.nome, ativo: sim(p.ativo), cidade: p.cidade, uf: p.uf, cnpj: p.cnpj, logradouro: p.logradouro,
    numero: p.numero, complemento: p.complemento, bairro: p.bairro, cep: p.cep, crt: p.crt, regime_pis_cofins: p.regime_pis_cofins,
  }, indice, ctx);

/** RN-CAD-08: o vendedor inativado no ERP de origem fica inativo (nunca apagado); a filial é referência. */
export const adaptarVendedor = (p: VendedorHub, indice: number, ctx: ContextoMapeamento): Adaptacao<'vendedor'> =>
  mapear('vendedor', { external_id: p.external_id, nome: p.nome, ativo: sim(p.ativo), filial_external_id: p.filial_external_id }, indice, ctx);

/** RN-CAD-09: a forma tem o tPag da NF-e pelo dicionário do `mapear.ts`; o que não está nele vira tPag recusado. */
export type FormaAdaptada = Pick<FormaPagamentoHub, 'external_id' | 'codigo' | 'nome' | 'ativo'> & { tpag: string };
/** A forma do lote com a linha do kit do registro (índice + 2), para o erro dela cair no índice certo. */
export type FormaDoLoteAdaptada = FormaAdaptada & { indice: number; linha: number };
/**
 * RN-CAD-09: o tPag que a forma guarda (em `entrada_forma` e nas condições irmãs). Vem só do dicionário (`tpagDaForma`, via `adaptarForma`):
 * código que o dicionário não resolve (`TPAG_RECUSADO`) NÃO tem tPag, e `null` é o valor das duas gravações (a forma fica sem tPag e as
 * irmãs não mudam o tPag delas), nunca `'99'` numa e nulo na outra. O prazo que usar a forma sem tPag é recusado (`campo_obrigatorio`).
 */
export const tpagGuardadoDaForma = (f: Pick<FormaAdaptada, 'tpag'>): string | null => (f.tpag === TPAG_RECUSADO ? null : f.tpag);
export const adaptarForma = (p: FormaPagamentoHub): FormaAdaptada => ({ external_id: p.external_id, codigo: p.codigo, nome: p.nome, tpag: tpagDaForma(p.codigo), ativo: p.ativo });

/** RN-CAD-09 e RN-CAD-15: o prazo é a condição de pagamento (`parcelas_dias` "28/56", à vista "0"), com a forma do contexto. */
export const adaptarPrazoPagamento = (p: PrazoPagamentoHub, indice: number, ctx: ContextoAdaptacao): Adaptacao<'condicao_pagamento'> => {
  const forma = ctx.formas.get(p.forma_external_id);
  // RN-CAD-09: a condição exige o tPag (`forma_tpag`). Forma achada com tPag nulo: o campo da FORMA é o que falta (o Hub não tem outro código
  // para "dado de outra entidade ausente"), então a linha do prazo é recusada com `campo_obrigatorio` em `forma_tpag`, sem gravar a condição.
  if (forma && forma.tpag === null) return { ok: false, erros: [erroLinha(numeroDaLinha(indice), 'forma_tpag', 'CARGA_OBRIGATORIO', 'A forma de pagamento ainda não tem o tPag')] };
  // RN-CAD-15 (v0.3.26): `parcelas_dias` chega como texto "28/56" (compatibilidade) e o `mapearLinha` o grava como lista de inteiros ([28, 56]).
  const chaveForma = ctx.formaCanonica?.has(p.forma_external_id) ? (ctx.formaCanonica.get(p.forma_external_id) ?? undefined) : p.forma_external_id;
  return mapear('condicao_pagamento', {
    external_id: p.external_id, codigo: p.codigo, descricao: p.descricao, parcelas_dias: p.parcelas_dias, ativo: sim(p.ativo),
    forma_external_id: chaveForma, forma_codigo: forma?.codigo, forma_nome: forma?.nome, forma_tpag: forma?.tpag ?? undefined,
  }, indice, ctx);
};

/** RN-CAD-04 e RN-CAD-11: NCM e CEST passam pela carga; a entrada não traz custo nem preço de venda (M8). */
export const adaptarProduto = (bruto: ProdutoEntrada, indice: number, ctx: ContextoMapeamento): Adaptacao<'produto'> => {
  // T-0146, RN-CAD-19 e RN-CAD-20: corta pelos tetos do ERP; os avisos do Hub viajam na linha como `[codigo] mensagem`
  const { payload: p, avisos } = cortarCatalogoDaEntrada(bruto, bruto.external_id);
  const refs = p.referencias ?? [];
  const campos: Record<string, string | undefined> = {
    external_id: p.external_id, sku: p.sku, nome: p.nome, unidade: p.unidade, ean: p.ean, marca: p.marca, ativo: sim(p.ativo), ncm: p.ncm, cest: p.cest,
    marca_codigo: p.marca_codigo ?? undefined, aplicacao: p.aplicacao ?? undefined, catalogo_no_external_id: p.catalogo_no_external_id ?? undefined,
  };
  for (const [i, coluna] of COLUNAS_REFERENCIAS.entries()) {
    const ref = refs[i];
    if (!ref) break;
    campos[coluna.codigo] = ref.codigo.trim();
    campos[coluna.marca] = ref.marca_nome ?? undefined;
    campos[coluna.marca_codigo] = ref.marca_external_id ?? undefined;
  }
  const r = mapear('produto', campos, indice, ctx);
  if (!r.ok) return r;
  const dados: Record<string, unknown> = r.linha.dados;
  // `null` e lista vazia limpam (célula vazia não altera); ausente não altera
  if (p.aplicacao === null) dados.aplicacao = null;
  if (p.marca_codigo === null) dados.marca_codigo = null;
  if (p.referencias === null || (Array.isArray(p.referencias) && refs.length === 0)) dados.referencias = [];
  if (p.oferece_junto !== undefined) dados.oferece_junto = [...(p.oferece_junto ?? [])];
  const cmBruto = bruto as unknown as Record<string, unknown>;
  if (cmBruto.caixa_master_unidade !== undefined) dados.caixa_master_unidade = cmBruto.caixa_master_unidade;
  if (cmBruto.caixa_master_quantidade !== undefined) dados.caixa_master_quantidade = cmBruto.caixa_master_quantidade;
  if (cmBruto.caixa_master_ean !== undefined) dados.caixa_master_ean = cmBruto.caixa_master_ean;
  if (p.desconto_maximo_pct !== undefined) dados.desconto_maximo_pct = p.desconto_maximo_pct;
  if (p.etiquetas !== undefined) dados.etiquetas = p.etiquetas === null ? [] : [...p.etiquetas];
  if (p.arvore_catalogo !== undefined) {
    dados.arvore_catalogo = p.arvore_catalogo === null ? null : p.arvore_catalogo.map((s) => s.trim());
  }
  return { ok: true, linha: { ...r.linha, avisos: [...r.linha.avisos, ...avisos.map((a) => `[${a.codigo}] ${a.mensagem}`.slice(0, 200))] } };
};

/** RN-CAD-18: o nível vem do pai (`nivel` do payload não é usado); `pai_external_id` ausente = raiz. */
export const adaptarCatalogoNo = (p: CatalogoNoHub, indice: number, ctx: ContextoMapeamento): Adaptacao<'catalogo_no'> =>
  mapear('catalogo_no', { external_id: p.external_id, codigo: p.codigo, nome: p.nome, ativo: sim(p.ativo), pai_external_id: p.pai_external_id ?? undefined, ordem: texto(p.ordem) }, indice, ctx);

/** RN-CAD-12 e RN-CAD-17: fator em até 4 casas; fracionário só em KG e M. */
export const adaptarProdutoUnidade = (p: ProdutoUnidadeHub, indice: number, ctx: ContextoMapeamento): Adaptacao<'produto_unidade'> =>
  mapear('produto_unidade', {
    external_id: p.external_id, produto_external_id: p.produto_external_id, unidade: p.unidade, fator: decimal(p.fator), ean: p.ean, ativo: sim(p.ativo),
  }, indice, ctx);

/** RN-CAD-06, RN-CAD-11 e RN-CAD-24: preço em centavos por tabela, vigência, filial e unidade (base ou Caixa Master). */
export const adaptarPreco = (p: PrecoHub, indice: number, ctx: ContextoMapeamento): Adaptacao<'preco'> => {
  const unidade = (p as unknown as { unidade?: string }).unidade;
  return mapear('preco', {
    external_id: p.external_id, tabela_external_id: p.tabela_external_id, tabela_nome: p.tabela_nome, vigencia_inicio: p.vigencia_inicio, vigencia_fim: p.vigencia_fim,
    produto_external_id: p.produto_external_id, unidade, preco_cents: texto(p.preco_cents), filial_external_id: p.filial_external_id, ativo: sim(p.ativo),
  }, indice, ctx);
};

/** RN-CAD-07: saldo por filial; o negativo só passa na gravação com a permissão (a carga já trata).  */
export const adaptarEstoque = (p: EstoqueHub, indice: number, ctx: ContextoMapeamento): Adaptacao<'estoque'> =>
  mapear('estoque', {
    external_id: p.external_id, produto_external_id: p.produto_external_id, saldo: decimal(p.saldo), filial_external_id: p.filial_external_id,
  }, indice, ctx);

/** RN-CAD-01, RN-CAD-02 e RN-CAD-03 (documento, IE e município); RN-CAD-16: `prazo_medio_max_dias` é o prazo médio do cliente; T-0218: campos de paridade e crédito/NCC. */
export const adaptarCliente = (p: ClienteHub, indice: number, ctx: ContextoMapeamento): Adaptacao<'cliente'> => {
  const e = p.endereco;
  const r = mapear('cliente', {
    external_id: p.external_id, razao_social: p.razao_social, nome_fantasia: p.nome_fantasia, ativo: sim(p.ativo), documento: p.documento,
    inscricao_estadual: p.inscricao_estadual, vendedor_external_id: p.vendedor_external_id, filial_external_id: p.filial_external_id,
    tabela_preco_external_id: p.tabela_preco_external_id ?? undefined,
    limite_credito_cents: texto(p.limite_credito_cents), prazo_medio_dias: p.prazo_medio_max_dias === undefined ? undefined : texto(p.prazo_medio_max_dias),
    'endereco.logradouro': e?.logradouro, 'endereco.numero': e?.numero, 'endereco.complemento': e?.complemento, 'endereco.bairro': e?.bairro,
    'endereco.cidade': e?.cidade, 'endereco.uf': e?.uf, 'endereco.cep': e?.cep, tipo_endereco: e === undefined ? undefined : 'principal',
  }, indice, ctx);
  if (!r.ok) return r;
  const dados: Record<string, unknown> = r.linha.dados;
  if (p.telefone !== undefined) dados.telefone = p.telefone;
  if (p.email !== undefined) dados.email = p.email;
  if (p.latitude !== undefined) dados.latitude = p.latitude;
  if (p.longitude !== undefined) dados.longitude = p.longitude;
  if (p.observacao !== undefined) dados.observacao = p.observacao;
  if (p.credito_disponivel_cents !== undefined) dados.credito_disponivel_cents = p.credito_disponivel_cents;
  if (p.credito_devolucao_cents !== undefined) dados.credito_devolucao_cents = p.credito_devolucao_cents;
  return r;
};

/**
 * RN-CAD-03: o endereço é uma linha do cliente só com o endereço (os dados e o `ativo` do cliente não mudam: célula vazia não
 * altera, D6) e mantém o `external_id` que o Hub deu a ele. `principal` vence o `tipo`; `tipo` principal sem a marca vira entrega,
 * porque só um endereço é o principal (RN-CAD-03).
 */
export const adaptarClienteEndereco = (p: ClienteEnderecoHub, indice: number, ctx: ContextoMapeamento): Adaptacao<'cliente'> => {
  const tipo = p.principal ? 'principal' : p.tipo === 'principal' ? 'entrega' : p.tipo;
  const r = mapear('cliente', {
    external_id: p.cliente_external_id, tipo_endereco: tipo, 'endereco.logradouro': p.logradouro, 'endereco.numero': p.numero, 'endereco.complemento': p.complemento,
    'endereco.bairro': p.bairro, 'endereco.cidade': p.cidade, 'endereco.uf': p.uf, 'endereco.cep': p.cep,
  }, indice, ctx);
  if (!r.ok) return r;
  return { ok: true, linha: { ...r.linha, enderecos: r.linha.enderecos.map((x) => ({ ...x, external_id: p.external_id })) } };
};

export interface RecusaEnvelope {
  ok: false;
  status: 422;
  codigo: typeof CODIGO_CARGA_COMPLETA_NAO_SUPORTADA | 'ENTIDADE_FORA_DA_FASE';
  motivo: string;
}

export interface LoteAdaptado {
  ok: true;
  /** Entidade da carga que recebe as linhas; `null` no lote de formas (só alimenta o contexto dos prazos). */
  entidade: EntidadeCarga | null;
  /** Um resultado por registro, na ordem do lote (o índice do erro é o do registro). */
  resultados: Adaptacao<EntidadeCarga>[];
  formas: FormaDoLoteAdaptada[];
}

/**
 * Provisório até a contração do SDK (T-0146): o `CorpoLote` do Hub ainda não conhece `catalogo_no`. Valida o envelope como o Hub e
 * aceita a entidade nova; o tipo segue o do SDK (a entidade nova só existe em tempo de execução, até o SDK a incluir).
 */
export const CorpoLoteEntrada = z.unknown().transform((v, ctx): CorpoLote => {
  const nova = typeof v === 'object' && v !== null && (v as { entidade?: unknown }).entidade === 'catalogo_no';
  const r = CorpoLoteHub.safeParse(nova ? { ...(v as object), entidade: 'filial' } : v);
  if (!r.success) {
    r.error.issues.forEach((i) => ctx.addIssue(i));
    return z.NEVER;
  }
  return nova ? ({ ...r.data, entidade: 'catalogo_no' } as unknown as CorpoLote) : r.data;
});

export type EnvelopeEntrada = Pick<CorpoLote, 'entidade' | 'modo'> & { registros: readonly unknown[] };

type AdaptadorLinha = (p: never, indice: number, ctx: ContextoAdaptacao) => Adaptacao<EntidadeCarga>;
/** Entidade do Hub → entidade da carga e adaptador; a forma não tem linha própria (`adaptarForma`). */
const TABELA: Readonly<Record<Exclude<(typeof ENTIDADES_ENVIO_FDV)[number], 'forma_pagamento'>, { entidade: EntidadeCarga; adaptar: AdaptadorLinha }>> = {
  filial: { entidade: 'filial', adaptar: adaptarFilial },
  vendedor: { entidade: 'vendedor', adaptar: adaptarVendedor },
  catalogo_no: { entidade: 'catalogo_no', adaptar: adaptarCatalogoNo },
  prazo_pagamento: { entidade: 'condicao_pagamento', adaptar: adaptarPrazoPagamento },
  produto: { entidade: 'produto', adaptar: adaptarProduto },
  produto_unidade: { entidade: 'produto_unidade', adaptar: adaptarProdutoUnidade },
  preco: { entidade: 'preco', adaptar: adaptarPreco },
  estoque: { entidade: 'estoque', adaptar: adaptarEstoque },
  cliente: { entidade: 'cliente', adaptar: adaptarCliente },
  cliente_endereco: { entidade: 'cliente', adaptar: adaptarClienteEndereco },
};

/** Recusa do envelope inteiro (a API responde 422 e não cria lote): carga completa no legado (RN-INT-06) ou entidade fora da F2 (ADR 0014 §2). Código em MAIÚSCULAS, como o `ErroApi`. */
export function recusarEnvelope(
  envelope: Pick<EnvelopeEntrada, 'entidade' | 'modo'>,
  opcoes?: { readonly aceitarCompleto?: boolean },
): RecusaEnvelope | { ok: true; entidade: (typeof ENTIDADES_ENVIO_FDV)[number] } {
  if (envelope.modo === 'completo' && !opcoes?.aceitarCompleto) {
    return { ok: false, status: 422, codigo: CODIGO_CARGA_COMPLETA_NAO_SUPORTADA, motivo: 'Carga completa não aceita: envie só as alterações (delta)' };
  }
  const entidade = ENTIDADES_ENVIO_FDV.find((e) => e === envelope.entidade);
  if (!entidade) {
    return {
      ok: false, status: 422, codigo: 'ENTIDADE_FORA_DA_FASE',
      motivo: 'Entidade não aceita: envie filial, vendedor, nó do catálogo, forma e prazo de pagamento, produto, unidade, preço, estoque, cliente ou endereço do cliente',
    };
  }
  return { ok: true, entidade };
}

/** Valida cada registro pelo Zod do SDK e o adapta; recusa o envelope inteiro como `recusarEnvelope`. Erro de registro fica no resultado dele, sem o valor (RN-INT-01). */
export function adaptarLote(
  envelope: EnvelopeEntrada,
  ctx: ContextoAdaptacao,
  opcoes?: { readonly aceitarCompleto?: boolean },
): RecusaEnvelope | LoteAdaptado {
  const recusa = recusarEnvelope(envelope, opcoes);
  if (!recusa.ok) return recusa;
  const chave = recusa.entidade;
  const schema = PAYLOADS_ENTRADA[chave];
  const formas: FormaDoLoteAdaptada[] = [];
  const resultados: Adaptacao<EntidadeCarga>[] = [];
  envelope.registros.forEach((bruto, indice) => {
    const v = schema.safeParse(bruto);
    if (!v.success) {
      resultados.push({ ok: false, erros: errosDeZod(numeroDaLinha(indice), v.error.issues) });
    } else if (chave === 'forma_pagamento') {
      formas.push({ ...adaptarForma(v.data as FormaPagamentoHub), indice, linha: numeroDaLinha(indice) });
    } else {
      const objBruto = bruto && typeof bruto === 'object' ? (bruto as Record<string, unknown>) : {};
      let dado: unknown = v.data;
      if (chave === 'preco' && typeof objBruto.unidade === 'string') {
        dado = { ...(v.data as Record<string, unknown>), unidade: objBruto.unidade };
      } else if (
        chave === 'produto'
        && (objBruto.caixa_master_unidade !== undefined
          || objBruto.caixa_master_quantidade !== undefined
          || objBruto.caixa_master_ean !== undefined)
      ) {
        dado = {
          ...(v.data as Record<string, unknown>),
          ...(objBruto.caixa_master_unidade !== undefined ? { caixa_master_unidade: objBruto.caixa_master_unidade } : {}),
          ...(objBruto.caixa_master_quantidade !== undefined ? { caixa_master_quantidade: objBruto.caixa_master_quantidade } : {}),
          ...(objBruto.caixa_master_ean !== undefined ? { caixa_master_ean: objBruto.caixa_master_ean } : {}),
        };
      }
      resultados.push((TABELA[chave].adaptar as (p: unknown, i: number, c: ContextoAdaptacao) => Adaptacao<EntidadeCarga>)(dado, indice, ctx));
    }
  });
  return { ok: true, entidade: chave === 'forma_pagamento' ? null : TABELA[chave].entidade, resultados, formas };
}
