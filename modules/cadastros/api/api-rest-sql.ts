/**
 * T-0168 Fase 2B (ADR 0027 §§2, 4, 9.1): consultas SQL paginadas por cursor delta `(updated_at, id)`,
 * busca determinística por UUID ou `ext:<external_id>` (`RN-INF-24`, sem fallback silencioso) e
 * exclusão lógica (`deleted_at = now()`, `RN-INF-18`) para os 8 recursos de Cadastros (ADR 0035: `arvore_catalogo` embutida em `produtos`).
 *
 * Roda sempre dentro da transação do tenant (`comTenant` com RLS `app.tenant_id`).
 * Aproveita diretamente os índices `*_delta_idx ON cadastros.<tabela> (tenant_id, updated_at, id)` da migração `0122`.
 */
import {
  METADADOS_RECURSOS_REST,
  decodificarCursorDelta,
  type IdentificadorRest,
  type QueryListaDelta,
  type RECURSOS_CADASTROS_REST,
  type Transacao,
} from '@macuxierp/platform-sdk';
import { TABELA_ENTIDADE_INATIVACAO } from './entrada-apoio';

export type RecursoCadastroRest = Exclude<(typeof RECURSOS_CADASTROS_REST)[number], 'enderecos' | 'catalogo'>;

export interface FiltrosListaRest extends QueryListaDelta {
  readonly filial_id?: string;
  readonly vendedor_id?: string;
  readonly cliente_id?: string;
  readonly produto_id?: string;
  readonly tabela_preco_id?: string;
}

export interface ItemRestBase {
  readonly id: string;
  readonly external_id: string | null;
  readonly ativo: boolean;
  readonly updated_at: string;
  readonly deleted_at: string | null;
  readonly [chave: string]: unknown;
}

export interface ResultadoInativacaoLogica {
  readonly id: string;
  readonly external_id: string | null;
  readonly deleted_at: string;
  readonly jaInativado: boolean;
}

export interface AtualizacaoPrecoPorUuid {
  readonly unidade?: string;
  readonly preco_centavos?: number;
  readonly desconto_maximo_bp?: number;
  readonly external_id?: string;
  readonly ativo?: boolean;
}

export interface RepositorioApiRestCadastros {
  listarDelta(recurso: RecursoCadastroRest, query: FiltrosListaRest): Promise<ItemRestBase[]>;
  obterPorIdentificador(recurso: RecursoCadastroRest, ident: IdentificadorRest): Promise<ItemRestBase | null>;
  inativarLogico(recurso: RecursoCadastroRest, id: string, agora?: Date): Promise<ResultadoInativacaoLogica | null>;
  obterEstoquePorChave(filialId: string, produtoId: string): Promise<ItemRestBase | null>;
  atualizarExternalIdEstoque(filialId: string, produtoId: string, externalId: string | null): Promise<string | null>;
  atualizarPrecoPorUuid(id: string, dados: AtualizacaoPrecoPorUuid): Promise<void>;
  gravarFormaUnitaria(p: {
    id?: string;
    conector_id: string;
    external_id: string;
    codigo: string;
    nome: string;
    tpag: string | null;
    ativo: boolean;
  }): Promise<{ id: string; criada: boolean }>;
  atualizarRegrasFilial(
    filialId: string,
    dados: {
      readonly minimo_cif_cents?: number;
      readonly minimo_faturamento_cents?: number;
      readonly modalidade_frete_padrao?: string | null;
    },
  ): Promise<void>;
  atualizarPrevisaoEstoque(
    filialId: string,
    produtoId: string,
    dados: {
      readonly previsao_chegada_em?: string | null;
      readonly oc_numero?: string | null;
      readonly oc_quantidade_escala4?: number | null;
    },
  ): Promise<void>;
  sincronizarSimilaresProduto(produtoId: string, similares: readonly string[]): Promise<void>;
}

/** Formatação UTC preservando microsegundos do Postgres para paginação delta exata sem pulo nem duplicidade. */
const ISO_US = (col: string) => `to_char(${col} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
const DATA = (col: string) => `to_char(${col}, 'YYYY-MM-DD')`;

type Linha = Record<string, unknown>;

function clausulasDelta(
  alias: string,
  q: FiltrosListaRest,
  p: unknown[],
  opcoes?: { readonly colunaAtivo?: boolean },
): string[] {
  const w: string[] = [];
  const par = (v: unknown) => `$${p.push(v)}`;
  if (!q.incluir_inativos) {
    w.push(`${alias}.deleted_at IS NULL`);
    if (opcoes?.colunaAtivo) w.push(`${alias}.ativo = true`);
  }
  if (q.cursor) {
    const dec = decodificarCursorDelta(q.cursor);
    if (dec) {
      w.push(`(${alias}.updated_at, ${alias}.id) > (${par(dec.updated_at)}::timestamptz, ${par(dec.id)}::uuid)`);
    }
  } else if (q.alterado_desde) {
    w.push(`${alias}.updated_at >= ${par(q.alterado_desde)}::timestamptz`);
  }
  return w;
}

function clausulaIdent(alias: string, ident: IdentificadorRest, p: unknown[]): string {
  if (ident.tipo === 'uuid') return `${alias}.id = $${p.push(ident.id)}::uuid`;
  return `${alias}.external_id = $${p.push(ident.externalId)}`;
}

async function nomesMunicipios(tx: Transacao, codigos: readonly (string | null | undefined)[]): Promise<Map<string, string>> {
  const unicos = [...new Set(codigos.filter((c): c is string => typeof c === 'string' && c.length > 0))];
  if (unicos.length === 0) return new Map();
  const rows = await tx.consultar<{ codigo: string; nome: string }>(
    'SELECT DISTINCT ON (codigo) codigo, nome FROM cadastros.municipio WHERE codigo = ANY($1::text[]) ORDER BY codigo, vigencia_inicio DESC NULLS LAST',
    [unicos],
  );
  return new Map(rows.map((r) => [r.codigo, r.nome]));
}

/** RN-INF-02/T-0009 2.1 (CICLO-02/03): código da filial alinhado ao Hub (ordem do CNPJ, posições 9-12). */
function codigoFilialDoCnpj(cnpj: string): string {
  return cnpj.replace(/[^0-9A-Za-z]/g, '').toUpperCase().slice(8, 12);
}

function formatarFilial(l: Linha, municipios: Map<string, string>): ItemRestBase {
  const ibge = (l.municipio_ibge as string | null) ?? null;
  const razao = l.razao_social as string;
  const fantasia = (l.nome_fantasia as string | null) ?? null;
  const cnpj = l.cnpj as string;
  return {
    id: l.id as string,
    external_id: (l.external_id as string | null) ?? null,
    ativo: l.deleted_at === null,
    codigo: codigoFilialDoCnpj(cnpj),
    nome: fantasia && fantasia.trim().length > 0 ? fantasia : razao,
    razao_social: razao,
    nome_fantasia: fantasia,
    cnpj,
    ie: (l.ie as string | null) ?? null,
    crt: l.crt as string,
    regime_pis_cofins: (l.regime_pis_cofins as string | null) ?? null,
    padrao: l.padrao === true,
    emissora: l.emissora === true,
    logradouro: l.logradouro as string,
    numero: l.numero as string,
    complemento: (l.complemento as string | null) ?? null,
    bairro: l.bairro as string,
    municipio_ibge: ibge,
    cidade: ibge ? (municipios.get(ibge) ?? null) : null,
    uf: l.uf as string,
    cep: l.cep as string,
    minimo_cif_cents: Number(l.minimo_cif_cents ?? 0),
    minimo_faturamento_cents: Number(l.minimo_faturamento_cents ?? 0),
    modalidade_frete_padrao: (l.modalidade_frete_padrao as string | null) ?? null,
    updated_at: l.updated_at as string,
    deleted_at: (l.deleted_at as string | null) ?? null,
  };
}

function formatarVendedor(l: Linha): ItemRestBase {
  return {
    id: l.id as string,
    external_id: (l.external_id as string | null) ?? null,
    ativo: l.deleted_at === null,
    codigo: l.codigo as string,
    nome: l.nome as string,
    filial_id: (l.filial_id as string | null) ?? null,
    filial_external_id: (l.filial_external_id as string | null) ?? null,
    updated_at: l.updated_at as string,
    deleted_at: (l.deleted_at as string | null) ?? null,
  };
}

function formatarForma(l: Linha): ItemRestBase {
  return {
    id: l.id as string,
    external_id: (l.external_id as string | null) ?? null,
    ativo: l.deleted_at === null && l.ativo === true,
    codigo: l.codigo as string,
    nome: l.nome as string,
    tpag: (l.tpag as string | null) ?? null,
    updated_at: l.updated_at as string,
    deleted_at: (l.deleted_at as string | null) ?? null,
  };
}

function formatarPrazo(l: Linha): ItemRestBase {
  const prazos = Array.isArray(l.prazos_dias) ? (l.prazos_dias as number[]).map(Number) : [];
  const ajusteBp = Number(l.ajuste_pct_bp ?? 0);
  return {
    id: l.id as string,
    external_id: (l.external_id as string | null) ?? null,
    ativo: l.deleted_at === null,
    codigo: l.codigo as string,
    descricao: l.descricao as string,
    forma_external_id: (l.forma_external_id as string | null) ?? null,
    forma_codigo: (l.forma_codigo as string | null) ?? null,
    forma_nome: (l.forma_nome as string | null) ?? null,
    forma_tpag: l.forma_tpag as string,
    parcelas_dias: prazos.length > 0 ? prazos.join('/') : '0',
    prazos_dias: prazos,
    prazo_medio_dias: l.prazo_medio_dias === null || l.prazo_medio_dias === undefined ? null : Number(l.prazo_medio_dias),
    percentual_ajuste: ajusteBp / 100,
    ajuste_pct_bp: ajusteBp,
    valor_minimo_cents: Number(l.valor_minimo_cents ?? 0),
    updated_at: l.updated_at as string,
    deleted_at: (l.deleted_at as string | null) ?? null,
  };
}

function formatarPreco(l: Linha): ItemRestBase {
  return {
    id: l.id as string,
    external_id: (l.external_id as string | null) ?? null,
    ativo: l.deleted_at === null && l.tabela_deleted_at === null,
    tabela_preco_id: l.tabela_preco_id as string,
    tabela_external_id: (l.tabela_external_id as string | null) ?? null,
    tabela_nome: l.tabela_nome as string,
    vigencia_inicio: l.vigencia_inicio as string,
    vigencia_fim: (l.vigencia_fim as string | null) ?? null,
    filial_id: l.filial_id as string,
    filial_external_id: (l.filial_external_id as string | null) ?? null,
    produto_id: l.produto_id as string,
    produto_external_id: (l.produto_external_id as string | null) ?? null,
    unidade: (l.unidade as string | null) ?? (l.produto_unidade as string | null) ?? 'UN',
    preco_cents: Number(l.preco_centavos),
    desconto_maximo_bp: Number(l.desconto_maximo_bp ?? 0),
    updated_at: l.updated_at as string,
    deleted_at: (l.deleted_at as string | null) ?? null,
  };
}

function formatarEstoque(l: Linha): ItemRestBase {
  const quantidade = Number(l.quantidade ?? 0);
  const ocQtdEscala4 =
    l.oc_quantidade_escala4 === null || l.oc_quantidade_escala4 === undefined
      ? null
      : Number(l.oc_quantidade_escala4);
  return {
    id: l.id as string,
    external_id: (l.external_id as string | null) ?? null,
    ativo: l.deleted_at === null,
    filial_id: l.filial_id as string,
    filial_external_id: (l.filial_external_id as string | null) ?? null,
    produto_id: l.produto_id as string,
    produto_external_id: (l.produto_external_id as string | null) ?? null,
    saldo: quantidade / 10_000,
    quantidade,
    previsao_chegada_em: (l.previsao_chegada_em as string | null) ?? null,
    oc_numero: (l.oc_numero as string | null) ?? null,
    oc_quantidade_escala4: ocQtdEscala4,
    oc_quantidade: ocQtdEscala4 === null ? null : ocQtdEscala4 / 10_000,
    updated_at: l.updated_at as string,
    deleted_at: (l.deleted_at as string | null) ?? null,
  };
}

function formatarEnderecoEmbutido(l: Linha, municipios: Map<string, string>) {
  const codigoMunicipio = (l.codigo_municipio as string | null) ?? (l.municipio_ibge as string | null) ?? null;
  const codigoUf = (l.codigo_uf as string | null) ?? (codigoMunicipio ? codigoMunicipio.slice(0, 2) : null);
  const nomeMunicipio = codigoMunicipio ? (municipios.get(codigoMunicipio) ?? null) : null;
  return {
    codigo_uf: codigoUf,
    uf: l.uf as string,
    codigo_municipio: codigoMunicipio,
    municipio_ibge: codigoMunicipio,
    municipio: nomeMunicipio,
    cidade: nomeMunicipio,
    bairro: l.bairro as string,
    cep: l.cep as string,
    logradouro: l.logradouro as string,
    numero: l.numero as string,
    complemento: (l.complemento as string | null) ?? null,
    latitude: l.latitude === null || l.latitude === undefined ? null : Number(l.latitude),
    longitude: l.longitude === null || l.longitude === undefined ? null : Number(l.longitude),
  };
}

function formatarEndereco(l: Linha, municipios: Map<string, string>): ItemRestBase {
  const tipo = l.tipo as string;
  const embutido = formatarEnderecoEmbutido(l, municipios);
  return {
    id: l.id as string,
    external_id: (l.external_id as string | null) ?? null,
    ativo: l.deleted_at === null,
    cliente_id: l.cliente_id as string,
    cliente_external_id: (l.cliente_external_id as string | null) ?? null,
    tipo,
    principal: tipo === 'principal',
    ...embutido,
    updated_at: l.updated_at as string,
    deleted_at: (l.deleted_at as string | null) ?? null,
  };
}

export function apiRestCadastrosSql(tx: Transacao, agora: () => Date = () => new Date()): RepositorioApiRestCadastros {
  async function hidratarProdutos(rows: Linha[]): Promise<ItemRestBase[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id as string);
    const catalogoNoIds = [
      ...new Set(
        rows
          .map((r) => r.catalogo_no_id)
          .filter((x): x is string => typeof x === 'string' && x.length > 0),
      ),
    ];
    const [refs, oferece, similares, nosArvore] = await Promise.all([
      tx.consultar<{ produto_id: string; marca_external_id: string | null; marca_nome: string | null; codigo: string }>(
        'SELECT produto_id, marca_external_id, marca_nome, codigo FROM cadastros.produto_referencia WHERE produto_id = ANY($1::uuid[]) AND deleted_at IS NULL ORDER BY produto_id, ordem',
        [ids],
      ),
      tx.consultar<{ produto_id: string; item_external_id: string }>(
        'SELECT produto_id, item_external_id FROM cadastros.produto_oferece_junto WHERE produto_id = ANY($1::uuid[]) AND deleted_at IS NULL ORDER BY produto_id, ordem',
        [ids],
      ),
      tx.consultar<{
        produto_id: string;
        produto_similar_id: string;
        external_id: string | null;
        codigo: string;
        descricao: string;
        marca: string | null;
        unidade: string;
        ordem: number;
      }>(
        `SELECT ps.produto_id, ps.produto_similar_id, p2.external_id, p2.codigo, p2.descricao, p2.marca,
                p2.unidade_comercial AS unidade, ps.ordem::int AS ordem
           FROM cadastros.produto_similar ps
           JOIN cadastros.produto p2 ON p2.id = ps.produto_similar_id AND p2.deleted_at IS NULL
          WHERE ps.produto_id = ANY($1::uuid[]) AND ps.deleted_at IS NULL
          ORDER BY ps.produto_id, ps.ordem, p2.codigo`,
        [ids],
      ),
      catalogoNoIds.length === 0
        ? Promise.resolve([])
        : tx.consultar<{ folha_id: string; nome: string; nivel: number }>(
            `WITH RECURSIVE cadeia AS (
               SELECT id AS folha_id, id, pai_id, nome, nivel::int AS nivel
                 FROM cadastros.catalogo_no
                WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL
               UNION ALL
               SELECT c.folha_id, n.id, n.pai_id, n.nome, n.nivel::int AS nivel
                 FROM cadastros.catalogo_no n
                 JOIN cadeia c ON n.id = c.pai_id
                WHERE n.deleted_at IS NULL AND c.nivel > 1
             )
             SELECT folha_id, nome, nivel
               FROM cadeia
              ORDER BY folha_id, nivel ASC`,
            [catalogoNoIds],
          ),
    ]);
    const arvoresPorNo = new Map<string, string[]>();
    for (const no of nosArvore) {
      const lista = arvoresPorNo.get(no.folha_id);
      if (lista) lista.push(no.nome);
      else arvoresPorNo.set(no.folha_id, [no.nome]);
    }
    return rows.map((l) => {
      const id = l.id as string;
      const simsDoProduto = similares.filter((x) => x.produto_id === id);
      const catalogoNoId = (l.catalogo_no_id as string | null) ?? null;
      const arvoreCatalogo = catalogoNoId ? (arvoresPorNo.get(catalogoNoId) ?? []) : [];
      // ADR 0027 §2.1 / M8: custo_centavos nunca é exposto na saída REST padrão.
      return {
        id,
        external_id: (l.external_id as string | null) ?? null,
        ativo: l.deleted_at === null,
        sku: l.codigo as string,
        codigo: l.codigo as string,
        nome: l.descricao as string,
        descricao: l.descricao as string,
        unidade: l.unidade_comercial as string,
        ean: (l.ean as string | null) ?? null,
        caixa_master_unidade: (l.caixa_master_unidade as string | null) ?? null,
        caixa_master_quantidade: l.caixa_master_quantidade === null || l.caixa_master_quantidade === undefined ? null : Number(l.caixa_master_quantidade),
        caixa_master_ean: (l.caixa_master_ean as string | null) ?? null,
        marca: (l.marca as string | null) ?? null,
        marca_codigo: (l.marca_codigo as string | null) ?? null,
        ncm: l.ncm as string,
        cest: (l.cest as string | null) ?? null,
        catalogo_no_id: catalogoNoId,
        catalogo_no_external_id: (l.catalogo_no_external_id as string | null) ?? null,
        arvore_catalogo: arvoreCatalogo,
        categoria: arvoreCatalogo[0] ?? null,
        desconto_maximo_pct: l.desconto_maximo_pct === null || l.desconto_maximo_pct === undefined ? null : Number(l.desconto_maximo_pct),
        etiquetas: Array.isArray(l.etiquetas) ? (l.etiquetas as string[]) : [],
        aplicacao: (l.aplicacao as string | null) ?? null,
        referencias: refs.filter((x) => x.produto_id === id).map(({ produto_id: _p, ...r }) => r),
        oferece_junto: oferece.filter((x) => x.produto_id === id).map((x) => x.item_external_id),
        similares: simsDoProduto.map((x) => x.external_id ?? x.codigo),
        similares_detalhes: simsDoProduto.map(({ produto_id: _p, ...s }) => s),
        updated_at: l.updated_at as string,
        deleted_at: (l.deleted_at as string | null) ?? null,
      };
    });
  }

  async function hidratarClientes(rows: Linha[]): Promise<ItemRestBase[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id as string);
    const [enderecosRows, contatosRows] = await Promise.all([
      tx.consultar<Linha>(
        `SELECT e.id, e.external_id, e.cliente_id, c.external_id AS cliente_external_id, e.tipo, e.logradouro, e.numero,
                e.complemento, e.bairro, e.codigo_uf, e.codigo_municipio, e.municipio_ibge, e.uf, e.cep,
                e.latitude::float8 AS latitude, e.longitude::float8 AS longitude,
                ${ISO_US('e.updated_at')} AS updated_at, ${ISO_US('e.deleted_at')} AS deleted_at
           FROM cadastros.cliente_endereco e
           JOIN cadastros.cliente c ON c.id = e.cliente_id
          WHERE e.cliente_id = ANY($1::uuid[]) AND e.deleted_at IS NULL
          ORDER BY e.cliente_id, e.created_at, e.id`,
        [ids],
      ),
      tx.consultar<Linha>(
        `SELECT id, cliente_id, nome, email, telefone, papel
           FROM cadastros.cliente_contato
          WHERE cliente_id = ANY($1::uuid[]) AND deleted_at IS NULL
          ORDER BY cliente_id, created_at, id`,
        [ids],
      ),
    ]);
    const municipios = await nomesMunicipios(tx, enderecosRows.map((e) => (e.codigo_municipio ?? e.municipio_ibge) as string | null));
    return rows.map((l) => {
      const id = l.id as string;
      const rowsCliente = enderecosRows.filter((e) => e.cliente_id === id);
      const enderecos = rowsCliente.map((e) => formatarEndereco(e, municipios));
      const rowPrincipal = rowsCliente.find((e) => e.tipo === 'principal') ?? rowsCliente[0] ?? null;
      const rowCobranca = rowsCliente.find((e) => e.tipo === 'cobranca') ?? null;
      const rowEntrega = rowsCliente.find((e) => e.tipo === 'entrega') ?? null;
      const enderecoPrincipal = rowPrincipal ? formatarEnderecoEmbutido(rowPrincipal, municipios) : null;
      const enderecoCobranca = rowCobranca ? formatarEnderecoEmbutido(rowCobranca, municipios) : null;
      const enderecoEntrega = rowEntrega ? formatarEnderecoEmbutido(rowEntrega, municipios) : null;
      const contatos = contatosRows
        .filter((c) => c.cliente_id === id)
        .map(({ cliente_id: _c, ...resto }) => ({ ...resto, cargo: (resto.papel as string | null) ?? null }));
      return {
        id,
        external_id: (l.external_id as string | null) ?? null,
        ativo: l.deleted_at === null,
        tipo_pessoa: l.tipo_pessoa as string,
        razao_social: l.razao_social as string,
        nome_fantasia: (l.nome_fantasia as string | null) ?? null,
        documento: l.documento as string,
        inscricao_estadual: (l.ie as string | null) ?? null,
        ind_ie_dest: l.ind_ie_dest as string,
        porte: (l.porte as string | null) ?? null,
        email_nfe: (l.email_nfe as string | null) ?? null,
        telefone: (l.telefone as string | null) ?? null,
        email: (l.email as string | null) ?? null,
        latitude: l.latitude === null || l.latitude === undefined ? null : Number(l.latitude),
        longitude: l.longitude === null || l.longitude === undefined ? null : Number(l.longitude),
        observacao: (l.observacao as string | null) ?? null,
        tabela_preco_id: (l.tabela_preco_id as string | null) ?? null,
        tabela_preco_external_id: (l.tabela_preco_external_id as string | null) ?? null,
        filial_id: l.filial_id as string,
        filial_external_id: (l.filial_external_id as string | null) ?? null,
        vendedor_id: (l.vendedor_id as string | null) ?? null,
        vendedor_external_id: (l.vendedor_external_id as string | null) ?? null,
        limite_credito_cents: Number(l.limite_credito_centavos ?? 0),
        credito_disponivel_cents: l.credito_disponivel_cents === null || l.credito_disponivel_cents === undefined ? null : Number(l.credito_disponivel_cents),
        credito_devolucao_cents: l.credito_devolucao_cents === null || l.credito_devolucao_cents === undefined ? null : Number(l.credito_devolucao_cents),
        prazo_medio_max_dias: l.prazo_medio_dias === null || l.prazo_medio_dias === undefined ? null : Number(l.prazo_medio_dias),
        restringir_categorias: Boolean(l.restringir_categorias ?? false),
        endereco_principal: enderecoPrincipal,
        endereco_cobranca: enderecoCobranca,
        endereco_entrega: enderecoEntrega,
        endereco: enderecoPrincipal,
        enderecos,
        contatos,
        updated_at: l.updated_at as string,
        deleted_at: (l.deleted_at as string | null) ?? null,
      };
    });
  }

  async function consultarRecurso(
    recurso: RecursoCadastroRest,
    modo: { readonly tipo: 'lista'; readonly q: FiltrosListaRest } | { readonly tipo: 'item'; readonly ident: IdentificadorRest },
  ): Promise<ItemRestBase[]> {
    const p: unknown[] = [];
    const montarWhere = (alias: string, opts?: { colunaAtivo?: boolean; extras?: string[] }): string => {
      const w = modo.tipo === 'lista'
        ? [...clausulasDelta(alias, modo.q, p, opts), ...(opts?.extras ?? [])]
        : [clausulaIdent(alias, modo.ident, p)];
      return w.length > 0 ? `WHERE ${w.join(' AND ')}` : '';
    };
    const sufixo = (alias: string) =>
      modo.tipo === 'lista'
        ? `ORDER BY ${alias}.updated_at ASC, ${alias}.id ASC LIMIT $${p.push(modo.q.limite + 1)}`
        : 'LIMIT 1';

    switch (recurso) {
      case 'filiais': {
        const onde = montarWhere('t');
        const rows = await tx.consultar<Linha>(
          `SELECT t.id, t.external_id, t.cnpj, t.ie, t.razao_social, t.nome_fantasia, t.crt, t.regime_pis_cofins,
                  t.padrao, t.emissora, t.logradouro, t.numero, t.complemento, t.bairro, t.municipio_ibge, t.uf, t.cep,
                  t.minimo_cif_cents::float8 AS minimo_cif_cents,
                  t.minimo_faturamento_cents::float8 AS minimo_faturamento_cents,
                  t.modalidade_frete_padrao,
                  ${ISO_US('t.updated_at')} AS updated_at, ${ISO_US('t.deleted_at')} AS deleted_at
             FROM cadastros.filial t
             ${onde} ${sufixo('t')}`,
          p,
        );
        const municipios = await nomesMunicipios(tx, rows.map((r) => r.municipio_ibge as string | null));
        return rows.map((r) => formatarFilial(r, municipios));
      }
      case 'vendedores': {
        const extras: string[] = [];
        if (modo.tipo === 'lista' && modo.q.filial_id) extras.push(`t.filial_id = $${p.push(modo.q.filial_id)}::uuid`);
        const onde = montarWhere('t', { extras });
        const rows = await tx.consultar<Linha>(
          `SELECT t.id, t.external_id, t.codigo, t.nome, t.filial_id, f.external_id AS filial_external_id,
                  ${ISO_US('t.updated_at')} AS updated_at, ${ISO_US('t.deleted_at')} AS deleted_at
             FROM cadastros.vendedor t
             LEFT JOIN cadastros.filial f ON f.id = t.filial_id
             ${onde} ${sufixo('t')}`,
          p,
        );
        return rows.map(formatarVendedor);
      }
      case 'formas-pagamento': {
        const onde = montarWhere('t', { colunaAtivo: true });
        const rows = await tx.consultar<Linha>(
          `SELECT t.id, t.external_id, t.codigo, t.nome, t.tpag, t.ativo,
                  ${ISO_US('t.updated_at')} AS updated_at, ${ISO_US('t.deleted_at')} AS deleted_at
             FROM cadastros.entrada_forma t
             ${onde} ${sufixo('t')}`,
          p,
        );
        return rows.map(formatarForma);
      }
      case 'prazos-pagamento': {
        const onde = montarWhere('t');
        const rows = await tx.consultar<Linha>(
          `SELECT t.id, t.external_id, t.codigo, t.descricao, t.forma_external_id, t.forma_codigo, t.forma_nome,
                  t.forma_tpag, t.prazos_dias, t.prazo_medio_dias, t.ajuste_pct_bp,
                  t.valor_minimo_cents::float8 AS valor_minimo_cents,
                  ${ISO_US('t.updated_at')} AS updated_at, ${ISO_US('t.deleted_at')} AS deleted_at
             FROM cadastros.condicao_pagamento t
             ${onde} ${sufixo('t')}`,
          p,
        );
        return rows.map(formatarPrazo);
      }
      case 'produtos': {
        const onde = montarWhere('t');
        const rows = await tx.consultar<Linha>(
          `SELECT t.id, t.external_id, t.codigo, t.descricao, t.unidade_comercial, t.ean,
                  t.caixa_master_unidade, (t.caixa_master_quantidade::float8 / 10000.0) AS caixa_master_quantidade, t.caixa_master_ean,
                  t.marca, t.marca_codigo, t.ncm, t.cest, t.catalogo_no_id, cn.external_id AS catalogo_no_external_id,
                  (t.desconto_maximo_pct::float8 / 100.0) AS desconto_maximo_pct, t.etiquetas, t.aplicacao,
                  ${ISO_US('t.updated_at')} AS updated_at, ${ISO_US('t.deleted_at')} AS deleted_at
             FROM cadastros.produto t
             LEFT JOIN cadastros.catalogo_no cn ON cn.id = t.catalogo_no_id
             ${onde} ${sufixo('t')}`,
          p,
        );
        return hidratarProdutos(rows);
      }
      case 'precos': {
        const extras: string[] = [];
        if (modo.tipo === 'lista') {
          if (!modo.q.incluir_inativos) extras.push('tp.deleted_at IS NULL');
          if (modo.q.filial_id) extras.push(`t.filial_id = $${p.push(modo.q.filial_id)}::uuid`);
          if (modo.q.produto_id) extras.push(`t.produto_id = $${p.push(modo.q.produto_id)}::uuid`);
          if (modo.q.tabela_preco_id) extras.push(`t.tabela_preco_id = $${p.push(modo.q.tabela_preco_id)}::uuid`);
        }
        const onde = montarWhere('t', { extras });
        const rows = await tx.consultar<Linha>(
          `SELECT t.id, t.external_id, t.tabela_preco_id, tp.external_id AS tabela_external_id, tp.nome AS tabela_nome,
                  ${DATA('tp.vigencia_inicio')} AS vigencia_inicio, ${DATA('tp.vigencia_fim')} AS vigencia_fim,
                  ${ISO_US('tp.deleted_at')} AS tabela_deleted_at,
                  t.filial_id, f.external_id AS filial_external_id,
                  t.produto_id, pr.external_id AS produto_external_id, pr.unidade_comercial AS produto_unidade,
                  t.unidade, t.preco_centavos::float8 AS preco_centavos, t.desconto_maximo_bp,
                  ${ISO_US('t.updated_at')} AS updated_at, ${ISO_US('t.deleted_at')} AS deleted_at
             FROM cadastros.tabela_preco_item t
             JOIN cadastros.tabela_preco tp ON tp.id = t.tabela_preco_id
             JOIN cadastros.filial f ON f.id = t.filial_id
             JOIN cadastros.produto pr ON pr.id = t.produto_id
             ${onde} ${sufixo('t')}`,
          p,
        );
        return rows.map(formatarPreco);
      }
      case 'estoque': {
        const extras: string[] = [];
        if (modo.tipo === 'lista') {
          if (modo.q.filial_id) extras.push(`t.filial_id = $${p.push(modo.q.filial_id)}::uuid`);
          if (modo.q.produto_id) extras.push(`t.produto_id = $${p.push(modo.q.produto_id)}::uuid`);
        }
        const onde = montarWhere('t', { extras });
        const rows = await tx.consultar<Linha>(
          `SELECT t.id, t.external_id, t.filial_id, f.external_id AS filial_external_id,
                  t.produto_id, pr.external_id AS produto_external_id,
                  t.quantidade::float8 AS quantidade,
                  ${DATA('t.previsao_chegada_em')} AS previsao_chegada_em,
                  t.oc_numero,
                  t.oc_quantidade_escala4::float8 AS oc_quantidade_escala4,
                  ${ISO_US('t.updated_at')} AS updated_at, ${ISO_US('t.deleted_at')} AS deleted_at
             FROM cadastros.estoque_saldo t
             JOIN cadastros.filial f ON f.id = t.filial_id
             JOIN cadastros.produto pr ON pr.id = t.produto_id
             ${onde} ${sufixo('t')}`,
          p,
        );
        return rows.map(formatarEstoque);
      }
      case 'clientes': {
        const extras: string[] = [];
        if (modo.tipo === 'lista') {
          if (modo.q.filial_id) extras.push(`t.filial_id = $${p.push(modo.q.filial_id)}::uuid`);
          if (modo.q.vendedor_id) extras.push(`t.vendedor_id = $${p.push(modo.q.vendedor_id)}::uuid`);
        }
        const onde = montarWhere('t', { extras });
        const rows = await tx.consultar<Linha>(
          `SELECT t.id, t.external_id, t.tipo_pessoa, t.razao_social, t.nome_fantasia, t.documento, t.ie, t.ind_ie_dest,
                  t.porte, t.email_nfe, t.telefone, t.email, t.latitude::float8 AS latitude, t.longitude::float8 AS longitude,
                  t.observacao, t.tabela_preco_id, tp.external_id AS tabela_preco_external_id,
                  t.filial_id, f.external_id AS filial_external_id,
                  t.vendedor_id, v.external_id AS vendedor_external_id,
                  t.limite_credito_centavos::float8 AS limite_credito_centavos,
                  t.credito_disponivel_cents::float8 AS credito_disponivel_cents,
                  t.credito_devolucao_cents::float8 AS credito_devolucao_cents,
                  t.prazo_medio_dias, t.restringir_categorias,
                  ${ISO_US('t.updated_at')} AS updated_at, ${ISO_US('t.deleted_at')} AS deleted_at
             FROM cadastros.cliente t
             LEFT JOIN cadastros.filial f ON f.id = t.filial_id
             LEFT JOIN cadastros.vendedor v ON v.id = t.vendedor_id
             LEFT JOIN cadastros.tabela_preco tp ON tp.id = t.tabela_preco_id
             ${onde} ${sufixo('t')}`,
          p,
        );
        return hidratarClientes(rows);
      }
    }
  }

  async function inativarLinha(
    tabela: string,
    temAtivo: boolean,
    whereClause: string,
    params: readonly unknown[],
    instante?: Date,
  ): Promise<ResultadoInativacaoLogica | null> {
    const setClause = temAtivo ? 'deleted_at = now(), ativo = false' : 'deleted_at = now()';
    const atualizado = await tx.consultar<{ id: string; external_id: string | null; deleted_at: string }>(
      `UPDATE ${tabela} SET ${setClause}
        WHERE ${whereClause} AND deleted_at IS NULL
        RETURNING id, external_id, ${ISO_US('deleted_at')} AS deleted_at`,
      params,
    );
    if (atualizado[0]) {
      return { ...atualizado[0], jaInativado: false };
    }
    const existente = await tx.consultar<{ id: string; external_id: string | null; deleted_at: string | null }>(
      `SELECT id, external_id, ${ISO_US('deleted_at')} AS deleted_at FROM ${tabela} WHERE ${whereClause} LIMIT 1`,
      params,
    );
    if (!existente[0]) return null;
    return {
      id: existente[0].id,
      external_id: existente[0].external_id,
      deleted_at: existente[0].deleted_at ?? (instante ?? agora()).toISOString(),
      jaInativado: true,
    };
  }

  return {
    listarDelta: (recurso, query) => consultarRecurso(recurso, { tipo: 'lista', q: query }),

    async obterPorIdentificador(recurso, ident) {
      const lista = await consultarRecurso(recurso, { tipo: 'item', ident });
      return lista[0] ?? null;
    },

    async inativarLogico(recurso, id, instante) {
      const entidade = METADADOS_RECURSOS_REST[recurso].entidadeLegada!;
      const cfg = TABELA_ENTIDADE_INATIVACAO[entidade]!;
      return inativarLinha(cfg.tabela, cfg.temAtivo, 'id = $1::uuid', [id], instante);
    },

    async obterEstoquePorChave(filialId, produtoId) {
      const rows = await tx.consultar<Linha>(
        `SELECT t.id, t.external_id, t.filial_id, f.external_id AS filial_external_id,
                t.produto_id, pr.external_id AS produto_external_id,
                t.quantidade::float8 AS quantidade,
                ${DATA('t.previsao_chegada_em')} AS previsao_chegada_em,
                t.oc_numero,
                t.oc_quantidade_escala4::float8 AS oc_quantidade_escala4,
                ${ISO_US('t.updated_at')} AS updated_at, ${ISO_US('t.deleted_at')} AS deleted_at
           FROM cadastros.estoque_saldo t
           JOIN cadastros.filial f ON f.id = t.filial_id
           JOIN cadastros.produto pr ON pr.id = t.produto_id
          WHERE t.filial_id = $1::uuid AND t.produto_id = $2::uuid
          LIMIT 1`,
        [filialId, produtoId],
      );
      return rows[0] ? formatarEstoque(rows[0]) : null;
    },

    async atualizarExternalIdEstoque(filialId, produtoId, externalId) {
      const rows = await tx.consultar<{ id: string }>(
        `UPDATE cadastros.estoque_saldo
            SET external_id = COALESCE($3, external_id), deleted_at = NULL
          WHERE filial_id = $1::uuid AND produto_id = $2::uuid
            AND ($3::text IS NULL OR external_id IS NULL OR external_id = $3)
          RETURNING id`,
        [filialId, produtoId, externalId],
      );
      return rows[0]?.id ?? null;
    },

    async atualizarPrecoPorUuid(id, dados) {
      const sets: string[] = [];
      const p: unknown[] = [];
      if (dados.unidade !== undefined) sets.push(`unidade = $${p.push(dados.unidade.trim().toUpperCase())}`);
      if (dados.preco_centavos !== undefined) sets.push(`preco_centavos = $${p.push(dados.preco_centavos)}`);
      if (dados.desconto_maximo_bp !== undefined) {
        sets.push(`desconto_maximo_bp = $${p.push(dados.desconto_maximo_bp)}`);
        sets.push('desconto_herdado = false');
      }
      if (dados.external_id !== undefined) sets.push(`external_id = $${p.push(dados.external_id)}`);
      if (dados.ativo === true) sets.push('deleted_at = NULL');
      else if (dados.ativo === false) sets.push('deleted_at = COALESCE(deleted_at, now())');
      if (sets.length === 0) return;
      p.push(id);
      await tx.consultar(`UPDATE cadastros.tabela_preco_item SET ${sets.join(', ')} WHERE id = $${p.length}::uuid`, p);
    },

    async gravarFormaUnitaria(f) {
      if (f.id) {
        const r = await tx.consultar<{ id: string }>(
          `UPDATE cadastros.entrada_forma
              SET conector_id = $2::cadastros.entrada_conector_id,
                  codigo = $3,
                  nome = $4,
                  tpag = $5,
                  ativo = $6,
                  deleted_at = CASE WHEN $6 THEN NULL ELSE COALESCE(deleted_at, now()) END,
                  updated_at = now()
            WHERE id = $1::uuid
            RETURNING id`,
          [f.id, f.conector_id, f.codigo, f.nome, f.tpag, f.ativo],
        );
        return { id: r[0]?.id ?? f.id, criada: false };
      }
      const r = await tx.consultar<{ id: string; nova: boolean }>(
        `INSERT INTO cadastros.entrada_forma (tenant_id, conector_id, external_id, codigo, nome, tpag, ativo, deleted_at)
         VALUES (plataforma.tenant_atual(), $1::cadastros.entrada_conector_id, $2, $3, $4, $5, $6, CASE WHEN $6 THEN NULL ELSE now() END)
         ON CONFLICT (tenant_id, external_id) DO UPDATE
           SET conector_id = EXCLUDED.conector_id,
               codigo = EXCLUDED.codigo,
               nome = EXCLUDED.nome,
               tpag = EXCLUDED.tpag,
               ativo = EXCLUDED.ativo,
               deleted_at = CASE WHEN EXCLUDED.ativo THEN NULL ELSE COALESCE(cadastros.entrada_forma.deleted_at, now()) END,
               updated_at = now()
         RETURNING id, (xmax = 0) AS nova`,
        [f.conector_id, f.external_id, f.codigo, f.nome, f.tpag, f.ativo],
      );
      return { id: r[0]!.id, criada: r[0]!.nova };
    },

    async atualizarRegrasFilial(filialId, dados) {
      const sets: string[] = [];
      const p: unknown[] = [];
      if (dados.minimo_cif_cents !== undefined) sets.push(`minimo_cif_cents = $${p.push(dados.minimo_cif_cents)}::bigint`);
      if (dados.minimo_faturamento_cents !== undefined) sets.push(`minimo_faturamento_cents = $${p.push(dados.minimo_faturamento_cents)}::bigint`);
      if (dados.modalidade_frete_padrao !== undefined) sets.push(`modalidade_frete_padrao = $${p.push(dados.modalidade_frete_padrao)}`);
      if (sets.length === 0) return;
      p.push(filialId);
      await tx.consultar(`UPDATE cadastros.filial SET ${sets.join(', ')} WHERE id = $${p.length}::uuid`, p);
    },

    async atualizarPrevisaoEstoque(filialId, produtoId, dados) {
      const sets: string[] = [];
      const p: unknown[] = [];
      if (dados.previsao_chegada_em !== undefined) sets.push(`previsao_chegada_em = $${p.push(dados.previsao_chegada_em)}::date`);
      if (dados.oc_numero !== undefined) sets.push(`oc_numero = $${p.push(dados.oc_numero)}`);
      if (dados.oc_quantidade_escala4 !== undefined) sets.push(`oc_quantidade_escala4 = $${p.push(dados.oc_quantidade_escala4)}::bigint`);
      if (sets.length === 0) return;
      p.push(filialId, produtoId);
      await tx.consultar(
        `UPDATE cadastros.estoque_saldo SET ${sets.join(', ')} WHERE filial_id = $${p.length - 1}::uuid AND produto_id = $${p.length}::uuid`,
        p,
      );
    },

    async sincronizarSimilaresProduto(produtoId, similares) {
      await tx.consultar(
        'UPDATE cadastros.produto_similar SET deleted_at = now() WHERE produto_id = $1::uuid AND deleted_at IS NULL',
        [produtoId],
      );
      if (similares.length === 0) return;
      const vistos = new Set<string>();
      let ordem = 1;
      for (const ref of similares) {
        const limpo = ref.trim();
        if (!limpo) continue;
        const encontrados = await tx.consultar<{ id: string }>(
          `SELECT id
             FROM cadastros.produto
            WHERE deleted_at IS NULL
              AND id <> $1::uuid
              AND (external_id = $2 OR codigo = $2 OR id::text = $2)
            LIMIT 1`,
          [produtoId, limpo],
        );
        const alvo = encontrados[0]?.id;
        if (!alvo || vistos.has(alvo)) continue;
        vistos.add(alvo);
        await tx.consultar(
          `INSERT INTO cadastros.produto_similar (tenant_id, produto_id, produto_similar_id, ordem)
           VALUES (plataforma.tenant_atual(), $1::uuid, $2::uuid, $3::integer)`,
          [produtoId, alvo, ordem],
        );
        ordem += 1;
        if (ordem > 50) break;
      }
    },
  };
}
