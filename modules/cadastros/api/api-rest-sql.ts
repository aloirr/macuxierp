/**
 * T-0168 Fase 2B (ADR 0027 §§2, 4, 9.1): consultas SQL paginadas por cursor delta `(updated_at, id)`,
 * busca determinística por UUID ou `ext:<external_id>` (`RN-INF-24`, sem fallback silencioso) e
 * exclusão lógica (`deleted_at = now()`, `RN-INF-18`) para os 10 recursos de Cadastros + sub-recurso `produtos/:id/unidades`.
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

export type RecursoCadastroRest = (typeof RECURSOS_CADASTROS_REST)[number];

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
  readonly preco_centavos?: number;
  readonly desconto_maximo_bp?: number;
  readonly external_id?: string;
  readonly ativo?: boolean;
}

export interface RepositorioApiRestCadastros {
  listarDelta(recurso: RecursoCadastroRest, query: FiltrosListaRest): Promise<ItemRestBase[]>;
  obterPorIdentificador(recurso: RecursoCadastroRest, ident: IdentificadorRest): Promise<ItemRestBase | null>;
  inativarLogico(recurso: RecursoCadastroRest, id: string, agora?: Date): Promise<ResultadoInativacaoLogica | null>;
  listarUnidadesProduto(produtoId: string, incluirInativos?: boolean): Promise<ItemRestBase[]>;
  obterUnidadeProduto(produtoId: string, ident: IdentificadorRest): Promise<ItemRestBase | null>;
  inativarUnidadeProduto(produtoId: string, unidadeId: string, agora?: Date): Promise<ResultadoInativacaoLogica | null>;
  obterEstoquePorChave(filialId: string, produtoId: string): Promise<ItemRestBase | null>;
  atualizarExternalIdEstoque(filialId: string, produtoId: string, externalId: string | null): Promise<string | null>;
  atualizarPrecoPorUuid(id: string, dados: AtualizacaoPrecoPorUuid): Promise<void>;
  reativarCatalogoNo(id: string): Promise<void>;
  gravarFormaUnitaria(p: {
    id?: string;
    conector_id: string;
    external_id: string;
    codigo: string;
    nome: string;
    tpag: string | null;
    ativo: boolean;
  }): Promise<{ id: string; criada: boolean }>;
}

/** Formatação UTC preservando microsegundos do Postgres para paginação delta exata sem pulo nem duplicidade. */
const ISO_US = (col: string) => `to_char(${col} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
const DATA = (col: string) => `to_char(${col}, 'YYYY-MM-DD')`;

const SELECT_PRODUTO_UNIDADE = `SELECT u.id, u.external_id, u.produto_id, p.external_id AS produto_external_id, u.unidade, u.fator::float8 AS fator, u.ean,
                ${ISO_US('u.updated_at')} AS updated_at, ${ISO_US('u.deleted_at')} AS deleted_at
           FROM cadastros.produto_unidade u
           JOIN cadastros.produto p ON p.id = u.produto_id`;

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

function formatarFilial(l: Linha, municipios: Map<string, string>): ItemRestBase {
  const ibge = (l.municipio_ibge as string | null) ?? null;
  const razao = l.razao_social as string;
  const fantasia = (l.nome_fantasia as string | null) ?? null;
  return {
    id: l.id as string,
    external_id: (l.external_id as string | null) ?? null,
    ativo: l.deleted_at === null,
    nome: fantasia && fantasia.trim().length > 0 ? fantasia : razao,
    razao_social: razao,
    nome_fantasia: fantasia,
    cnpj: l.cnpj as string,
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

function formatarCatalogoNo(l: Linha): ItemRestBase {
  return {
    id: l.id as string,
    external_id: (l.external_id as string | null) ?? null,
    ativo: l.deleted_at === null && l.ativo === true,
    codigo: l.codigo as string,
    nome: l.nome as string,
    pai_id: (l.pai_id as string | null) ?? null,
    pai_external_id: (l.pai_external_id as string | null) ?? null,
    nivel: Number(l.nivel),
    ordem: Number(l.ordem),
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
    preco_cents: Number(l.preco_centavos),
    desconto_maximo_bp: Number(l.desconto_maximo_bp ?? 0),
    updated_at: l.updated_at as string,
    deleted_at: (l.deleted_at as string | null) ?? null,
  };
}

function formatarEstoque(l: Linha): ItemRestBase {
  const quantidade = Number(l.quantidade ?? 0);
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
    updated_at: l.updated_at as string,
    deleted_at: (l.deleted_at as string | null) ?? null,
  };
}

function formatarEndereco(l: Linha, municipios: Map<string, string>): ItemRestBase {
  const ibge = (l.municipio_ibge as string | null) ?? null;
  const tipo = l.tipo as string;
  return {
    id: l.id as string,
    external_id: (l.external_id as string | null) ?? null,
    ativo: l.deleted_at === null,
    cliente_id: l.cliente_id as string,
    cliente_external_id: (l.cliente_external_id as string | null) ?? null,
    tipo,
    principal: tipo === 'principal',
    logradouro: l.logradouro as string,
    numero: l.numero as string,
    complemento: (l.complemento as string | null) ?? null,
    bairro: l.bairro as string,
    municipio_ibge: ibge,
    cidade: ibge ? (municipios.get(ibge) ?? null) : null,
    uf: l.uf as string,
    cep: l.cep as string,
    latitude: l.latitude === null || l.latitude === undefined ? null : Number(l.latitude),
    longitude: l.longitude === null || l.longitude === undefined ? null : Number(l.longitude),
    updated_at: l.updated_at as string,
    deleted_at: (l.deleted_at as string | null) ?? null,
  };
}

function formatarUnidade(l: Linha): ItemRestBase {
  return {
    id: l.id as string,
    external_id: (l.external_id as string | null) ?? null,
    ativo: l.deleted_at === null,
    produto_id: l.produto_id as string,
    produto_external_id: (l.produto_external_id as string | null) ?? null,
    unidade: l.unidade as string,
    fator: Number(l.fator) / 10_000,
    ean: (l.ean as string | null) ?? null,
    padrao: false,
    updated_at: l.updated_at as string,
    deleted_at: (l.deleted_at as string | null) ?? null,
  };
}

export function apiRestCadastrosSql(tx: Transacao, agora: () => Date = () => new Date()): RepositorioApiRestCadastros {
  async function hidratarProdutos(rows: Linha[]): Promise<ItemRestBase[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id as string);
    const [unidades, refs, oferece] = await Promise.all([
      tx.consultar<Linha>(
        `${SELECT_PRODUTO_UNIDADE}
          WHERE u.produto_id = ANY($1::uuid[]) AND u.deleted_at IS NULL
          ORDER BY u.produto_id, u.created_at, u.id`,
        [ids],
      ),
      tx.consultar<{ produto_id: string; marca_external_id: string | null; marca_nome: string | null; codigo: string }>(
        'SELECT produto_id, marca_external_id, marca_nome, codigo FROM cadastros.produto_referencia WHERE produto_id = ANY($1::uuid[]) AND deleted_at IS NULL ORDER BY produto_id, ordem',
        [ids],
      ),
      tx.consultar<{ produto_id: string; item_external_id: string }>(
        'SELECT produto_id, item_external_id FROM cadastros.produto_oferece_junto WHERE produto_id = ANY($1::uuid[]) AND deleted_at IS NULL ORDER BY produto_id, ordem',
        [ids],
      ),
    ]);
    return rows.map((l) => {
      const id = l.id as string;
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
        marca: (l.marca as string | null) ?? null,
        marca_codigo: (l.marca_codigo as string | null) ?? null,
        ncm: l.ncm as string,
        cest: (l.cest as string | null) ?? null,
        catalogo_no_id: (l.catalogo_no_id as string | null) ?? null,
        catalogo_no_external_id: (l.catalogo_no_external_id as string | null) ?? null,
        aplicacao: (l.aplicacao as string | null) ?? null,
        referencias: refs.filter((x) => x.produto_id === id).map(({ produto_id: _p, ...r }) => r),
        oferece_junto: oferece.filter((x) => x.produto_id === id).map((x) => x.item_external_id),
        unidades: unidades.filter((u) => u.produto_id === id).map(formatarUnidade),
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
                e.complemento, e.bairro, e.municipio_ibge, e.uf, e.cep, e.latitude::float8 AS latitude, e.longitude::float8 AS longitude,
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
    const municipios = await nomesMunicipios(tx, enderecosRows.map((e) => e.municipio_ibge as string | null));
    return rows.map((l) => {
      const id = l.id as string;
      const enderecos = enderecosRows.filter((e) => e.cliente_id === id).map((e) => formatarEndereco(e, municipios));
      const principal = enderecos.find((e) => e.principal === true) ?? enderecos[0] ?? null;
      const contatos = contatosRows
        .filter((c) => c.cliente_id === id)
        .map(({ cliente_id: _c, ...resto }) => resto);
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
        email_nfe: (l.email_nfe as string | null) ?? null,
        filial_id: l.filial_id as string,
        filial_external_id: (l.filial_external_id as string | null) ?? null,
        vendedor_id: (l.vendedor_id as string | null) ?? null,
        vendedor_external_id: (l.vendedor_external_id as string | null) ?? null,
        limite_credito_cents: Number(l.limite_credito_centavos ?? 0),
        prazo_medio_max_dias: l.prazo_medio_dias === null || l.prazo_medio_dias === undefined ? null : Number(l.prazo_medio_dias),
        endereco: principal
          ? {
              logradouro: principal.logradouro,
              numero: principal.numero,
              complemento: principal.complemento,
              bairro: principal.bairro,
              municipio_ibge: principal.municipio_ibge,
              cidade: principal.cidade,
              uf: principal.uf,
              cep: principal.cep,
            }
          : null,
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
      case 'catalogo': {
        const onde = montarWhere('t', { colunaAtivo: true });
        const rows = await tx.consultar<Linha>(
          `SELECT t.id, t.external_id, t.codigo, t.nome, t.pai_id, pai.external_id AS pai_external_id,
                  t.nivel::int AS nivel, t.ordem, t.ativo,
                  ${ISO_US('t.updated_at')} AS updated_at, ${ISO_US('t.deleted_at')} AS deleted_at
             FROM cadastros.catalogo_no t
             LEFT JOIN cadastros.catalogo_no pai ON pai.id = t.pai_id
             ${onde} ${sufixo('t')}`,
          p,
        );
        return rows.map(formatarCatalogoNo);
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
          `SELECT t.id, t.external_id, t.codigo, t.descricao, t.unidade_comercial, t.ean, t.marca, t.marca_codigo,
                  t.ncm, t.cest, t.catalogo_no_id, cn.external_id AS catalogo_no_external_id, t.aplicacao,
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
                  t.produto_id, pr.external_id AS produto_external_id,
                  t.preco_centavos::float8 AS preco_centavos, t.desconto_maximo_bp,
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
                  t.email_nfe, t.filial_id, f.external_id AS filial_external_id,
                  t.vendedor_id, v.external_id AS vendedor_external_id,
                  t.limite_credito_centavos::float8 AS limite_credito_centavos, t.prazo_medio_dias,
                  ${ISO_US('t.updated_at')} AS updated_at, ${ISO_US('t.deleted_at')} AS deleted_at
             FROM cadastros.cliente t
             LEFT JOIN cadastros.filial f ON f.id = t.filial_id
             LEFT JOIN cadastros.vendedor v ON v.id = t.vendedor_id
             ${onde} ${sufixo('t')}`,
          p,
        );
        return hidratarClientes(rows);
      }
      case 'enderecos': {
        const extras: string[] = [];
        if (modo.tipo === 'lista' && modo.q.cliente_id) {
          extras.push(`t.cliente_id = $${p.push(modo.q.cliente_id)}::uuid`);
        }
        const onde = montarWhere('t', { extras });
        const rows = await tx.consultar<Linha>(
          `SELECT t.id, t.external_id, t.cliente_id, c.external_id AS cliente_external_id, t.tipo,
                  t.logradouro, t.numero, t.complemento, t.bairro, t.municipio_ibge, t.uf, t.cep,
                  t.latitude::float8 AS latitude, t.longitude::float8 AS longitude,
                  ${ISO_US('t.updated_at')} AS updated_at, ${ISO_US('t.deleted_at')} AS deleted_at
             FROM cadastros.cliente_endereco t
             JOIN cadastros.cliente c ON c.id = t.cliente_id
             ${onde} ${sufixo('t')}`,
          p,
        );
        const municipios = await nomesMunicipios(tx, rows.map((r) => r.municipio_ibge as string | null));
        return rows.map((r) => formatarEndereco(r, municipios));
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

    async listarUnidadesProduto(produtoId, incluirInativos = false) {
      const rows = await tx.consultar<Linha>(
        `${SELECT_PRODUTO_UNIDADE}
          WHERE u.produto_id = $1::uuid ${incluirInativos ? '' : 'AND u.deleted_at IS NULL'}
          ORDER BY u.updated_at ASC, u.id ASC`,
        [produtoId],
      );
      return rows.map(formatarUnidade);
    },

    async obterUnidadeProduto(produtoId, ident) {
      const p: unknown[] = [produtoId];
      const onde = clausulaIdent('u', ident, p);
      const rows = await tx.consultar<Linha>(
        `${SELECT_PRODUTO_UNIDADE}
          WHERE u.produto_id = $1::uuid AND ${onde}
          LIMIT 1`,
        p,
      );
      return rows[0] ? formatarUnidade(rows[0]) : null;
    },

    async inativarUnidadeProduto(produtoId, unidadeId, instante) {
      const cfg = TABELA_ENTIDADE_INATIVACAO.produto_unidade!;
      return inativarLinha(cfg.tabela, cfg.temAtivo, 'produto_id = $1::uuid AND id = $2::uuid', [produtoId, unidadeId], instante);
    },

    async obterEstoquePorChave(filialId, produtoId) {
      const rows = await tx.consultar<Linha>(
        `SELECT t.id, t.external_id, t.filial_id, f.external_id AS filial_external_id,
                t.produto_id, pr.external_id AS produto_external_id,
                t.quantidade::float8 AS quantidade,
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

    async reativarCatalogoNo(id) {
      await tx.consultar(
        'UPDATE cadastros.catalogo_no SET deleted_at = NULL, ativo = true WHERE id = $1::uuid AND deleted_at IS NOT NULL',
        [id],
      );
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
  };
}
