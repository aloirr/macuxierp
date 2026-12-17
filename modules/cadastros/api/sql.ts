/**
 * Adaptador PostgreSQL das portas do cadastros. Roda na transação do tenant (`comTenant`: RLS por `app.tenant_id`);
 * por isso nenhum SQL repete `tenant_id` no WHERE, e o INSERT usa `plataforma.tenant_atual()`. Exclusão = `deleted_at`
 * (RN-CAD-08). bigint volta como `float8` (centavos e quantidade × 10^4 cabem em 2^53).
 */
import { erros, paginar, type Pagina, type SituacaoLicencasTenant, type Transacao } from '@macuxierp/platform-sdk';
import type {
  CondicaoPagamento, CondicaoPagamentoDados, Cliente, ClienteDados, Contato, ContatoItem, EnderecoCliente, EstoqueConsulta, SaldoEstoqueItem, EnderecoClienteItem, Filial, FilialDados, PrecoItem, PrecoItemComChave, PrecoItemConsulta, PrecoItemLista, Produto, SaldoEstoque, TabelaPreco,
  ProdutoDados, ReferenciaProduto, UnidadeDados, UnidadeItem, CatalogoNo,
} from '../contracts';
import { CLASSE_FORMA, NIVEL_MAXIMO_CATALOGO } from '../contracts';
import { planejarArvoreCatalogo, PREFIXO_EXTERNAL_ID_ARVORE_CATALOGO } from '../domain/catalogo';
import { MOTIVO_PARCELAS_FORMA } from '../domain/condicao';
import { limparDescricaoOficial } from '../domain/oficial';
import type {
  RepoCatalogo, CatalogoNoComProdutos, FilhoGravado, RepoChaves, TabelaChave, ItemPrecoGravado, RepoCarga, RepoSubstituicao, TabelaSubstituivel, TabelaFilha, ConsultaGravada, FiltroLista, MovimentoGravado, RepoFilho, RepoOficiais, RepoSimples, Repositorios, TipoConsulta,
} from './portas';
import { carteiraSql } from './carteira-sql';
import { erroDeViolacoes, SEM_PERMISSAO_LEITURA } from './util';

type Dict = Record<string, unknown>;
/** Colunas da condição de pagamento (inclui a forma, D12): o repositório e a leitura da carga usam as mesmas. */
const COLUNAS_CONDICAO = ['codigo', 'descricao', 'forma_tpag', 'prazos_dias', 'prazo_medio_dias', 'prazo_medio_calculado', 'parcelas_cartao', 'ajuste_pct_bp', 'forma_external_id', 'forma_codigo', 'forma_nome'];
const DATA = (c: string) => `to_char(${c}, 'YYYY-MM-DD') AS ${c}`;
const N = (c: string) => `${c}::float8 AS ${c}`;

/** CHECKs das parcelas do cartão: `condicao_parcelas_cartao_ck` (0017) e `condicao_parcelas_cartao_forma_ck` (0019). */
const CHECKS_PARCELAS_CARTAO: ReadonlySet<string> = new Set(['condicao_parcelas_cartao_ck', 'condicao_parcelas_cartao_forma_ck']);

async function executar<L = Dict>(tx: Transacao, sql: string, p: readonly unknown[] = []): Promise<L[]> {
  try {
    return await tx.consultar<L>(sql, p);
  } catch (e) {
    const pg = e as { code?: string; table?: string; constraint?: string; schema?: string };
    if (pg.code === '23505') throw erros.conflito('Já existe um cadastro com esse documento, código ou identificador externo');
    // RN-CAD-09: só os CHECKs das parcelas do cartão (0017 e 0019), pelo nome da constraint. Mensagem fixa: não ecoa valores do Postgres.
    if (pg.code === '23514' && (pg.schema === undefined || pg.schema === 'cadastros') && pg.constraint !== undefined && CHECKS_PARCELAS_CARTAO.has(pg.constraint)) {
      throw erros.regra('RN-CAD-09', `Condição de pagamento inválida: ${MOTIVO_PARCELAS_FORMA}`, { parcelas_cartao: 'Incompatível com a forma de pagamento' });
    }
    if (pg.code === '23503') throw erros.validacao({ referencia: 'Cadastro referenciado inexistente' });
    throw e;
  }
}

interface Mapa<E, D> {
  tabela: string;
  /** Colunas escalares lidas como estão. */
  colunas: readonly string[];
  /** Expressões de SELECT que precisam de conversão (data, bigint). */
  expressoes?: readonly string[];
  busca: readonly string[];
  filtros?: { filial?: boolean; vendedor?: boolean };
  /** Valores gravados só na criação quando o campo (opcional no contrato) vem ausente; na atualização parcial, ausente não altera. */
  padroesCriacao?: Dict;
  paraLinha(d: Partial<D>): Dict;
  deLinha(l: Dict): E;
}

const selecionar = (m: Pick<Mapa<unknown, unknown>, 'colunas' | 'expressoes'>) =>
  ['id', 'external_id', '(deleted_at IS NOT NULL) AS inativo', ...m.colunas, ...(m.expressoes ?? [])].join(', ');

const definidos = (o: Dict) => Object.entries(o).filter(([, v]) => v !== undefined);

class RepoTabela<E extends { id: string }, D> implements RepoSimples<E, D> {
  constructor(protected readonly tx: Transacao, protected readonly m: Mapa<E, D>) {}

  protected async hidratar(itens: E[]): Promise<E[]> {
    return itens;
  }

  async listar(q: FiltroLista): Promise<Pagina<E>> {
    const p: unknown[] = [];
    const w: string[] = [];
    const par = (v: unknown) => `$${p.push(v)}`;
    if (!q.inativos && !q.ids) w.push('deleted_at IS NULL'); // T-0150: com `ids` o inativo também volta
    if (q.ids) w.push(`id = ANY(${par([...q.ids])}::uuid[])`);
    if (q.busca) w.push(`(${this.m.busca.map((c) => `${c} ILIKE ${par(`%${q.busca}%`)}`).join(' OR ')})`);
    if (q.filial_id && this.m.filtros?.filial) w.push(`filial_id = ${par(q.filial_id)}`);
    if (q.vendedor_id && this.m.filtros?.vendedor) w.push(`vendedor_id = ${par(q.vendedor_id)}`);
    if (q.vendedor_ids && this.m.filtros?.vendedor) w.push(q.incluir_sem_vendedor ? `(vendedor_id = ANY(${par([...q.vendedor_ids])}::uuid[]) OR vendedor_id IS NULL)` : `vendedor_id = ANY(${par([...q.vendedor_ids])}::uuid[])`);
    if (q.cursor) w.push(`id > ${par(q.cursor)}`);
    const onde = w.length ? `WHERE ${w.join(' AND ')}` : '';
    const linhas = await executar(
      this.tx,
      `SELECT ${selecionar(this.m)} FROM ${this.m.tabela} ${onde} ORDER BY id LIMIT ${par(q.limite + 1)}`,
      p,
    );
    const pagina = paginar(linhas.map((l) => this.m.deLinha(l)), q.limite);
    return { itens: await this.hidratar(pagina.itens), proximo_cursor: pagina.proximo_cursor };
  }

  private async um(onde: string, valor: string): Promise<E | null> {
    const l = await executar(this.tx, `SELECT ${selecionar(this.m)} FROM ${this.m.tabela} WHERE ${onde} LIMIT 1`, [valor]);
    const [e] = l.length ? await this.hidratar(l.map((x) => this.m.deLinha(x))) : [];
    return e ?? null;
  }
  obter(id: string) {
    return this.um('id = $1', id);
  }
  porExternalId(ext: string) {
    return this.um('external_id = $1', ext);
  }

  async inserir(dados: D): Promise<E> {
    const campos = definidos({ ...this.m.padroesCriacao, ...semIndefinidos(this.m.paraLinha(dados)) });
    const r = await executar<{ id: string }>(
      this.tx,
      `INSERT INTO ${this.m.tabela} (tenant_id, ${campos.map(([c]) => c).join(', ')}) VALUES (plataforma.tenant_atual(), ${campos.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
      campos.map(([, v]) => v),
    );
    await this.aposInserir(r[0]?.id as string, dados);
    return (await this.obter(r[0]?.id as string)) as E;
  }
  protected async aposInserir(_id: string, _dados: D): Promise<void> {}

  async atualizar(id: string, parcial: Partial<D>): Promise<E | null> {
    const campos = definidos(this.m.paraLinha(parcial));
    if (campos.length > 0) {
      await executar(this.tx, `UPDATE ${this.m.tabela} SET ${campos.map(([c], i) => `${c} = $${i + 1}`).join(', ')} WHERE id = $${campos.length + 1}`, [...campos.map(([, v]) => v), id]);
    }
    return this.obter(id);
  }

  async inativar(id: string): Promise<E | null> {
    await executar(this.tx, `UPDATE ${this.m.tabela} SET deleted_at = now() WHERE id = $1 AND deleted_at IS NULL`, [id]);
    return this.obter(id);
  }

  async porCampo(campo: 'cnpj' | 'documento' | 'codigo', valor: string): Promise<E | null> {
    if (!this.m.colunas.includes(campo)) throw new RangeError(`${this.m.tabela} sem a coluna ${campo}`);
    return this.um(`${campo} = $1`, valor);
  }

  async reativar(id: string): Promise<E | null> {
    await executar(this.tx, `UPDATE ${this.m.tabela} SET deleted_at = NULL WHERE id = $1 AND deleted_at IS NOT NULL`, [id]);
    return this.obter(id);
  }

  async paginaPorCursor(apos: string | null, limite: number): Promise<E[]> {
    const l = await executar(this.tx, `SELECT ${selecionar(this.m)} FROM ${this.m.tabela} WHERE ($1::uuid IS NULL OR id > $1::uuid) ORDER BY id LIMIT $2`, [apos, limite]);
    return this.hidratar(l.map((x) => this.m.deLinha(x)));
  }

  async idsAtivos(ids: readonly string[]): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const l = await executar<{ id: string }>(this.tx, `SELECT id FROM ${this.m.tabela} WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL`, [[...ids]]);
    return new Set(l.map((x) => x.id));
  }

  async desmarcarPadrao(exceto: string | null): Promise<void> {
    await executar(this.tx, `UPDATE ${this.m.tabela} SET padrao = false WHERE padrao AND deleted_at IS NULL AND ($1::uuid IS NULL OR id <> $1::uuid)`, [exceto]);
  }
}

class RepoFilhoSql<E extends { id: string }, D> implements RepoFilho<E, D> {
  constructor(private readonly tx: Transacao, private readonly m: Mapa<E, D> & { pai: string }) {}
  async listar(paiId: string) {
    const l = await executar(this.tx, `SELECT ${selecionar(this.m)} FROM ${this.m.tabela} WHERE ${this.m.pai} = $1 AND deleted_at IS NULL ORDER BY created_at, id`, [paiId]);
    return l.map((x) => this.m.deLinha(x));
  }
  async obter(paiId: string, id: string) {
    const l = await executar(this.tx, `SELECT ${selecionar(this.m)} FROM ${this.m.tabela} WHERE ${this.m.pai} = $1 AND id = $2 AND deleted_at IS NULL`, [paiId, id]);
    return l[0] ? this.m.deLinha(l[0]) : null;
  }
  async inserir(paiId: string, dados: D) {
    const campos = definidos({ ...this.m.paraLinha(dados), [this.m.pai]: paiId });
    const r = await executar(
      this.tx,
      `INSERT INTO ${this.m.tabela} (tenant_id, ${campos.map(([c]) => c).join(', ')}) VALUES (plataforma.tenant_atual(), ${campos.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING ${selecionar(this.m)}`,
      campos.map(([, v]) => v),
    );
    return this.m.deLinha(r[0]!) as E;
  }
  async atualizar(paiId: string, id: string, parcial: Partial<D>) {
    const campos = definidos(this.m.paraLinha(parcial));
    if (campos.length > 0) {
      await executar(this.tx, `UPDATE ${this.m.tabela} SET ${campos.map(([c], i) => `${c} = $${i + 1}`).join(', ')} WHERE ${this.m.pai} = $${campos.length + 1} AND id = $${campos.length + 2}`, [...campos.map(([, v]) => v), paiId, id]);
    }
    return this.obter(paiId, id);
  }
  async inativar(paiId: string, id: string) {
    const antes = await this.obter(paiId, id);
    if (!antes) return null;
    await executar(this.tx, `UPDATE ${this.m.tabela} SET deleted_at = now() WHERE ${this.m.pai} = $1 AND id = $2`, [paiId, id]);
    return antes;
  }
}

const ENDERECO = ['logradouro', 'numero', 'complemento', 'bairro', 'municipio_ibge', 'uf', 'cep', 'pais_bacen'] as const;
const ENDERECO_IBGE = ['codigo_uf', 'codigo_municipio'] as const;
const LOCALIZACAO = ['latitude', 'longitude'] as const;
const pegar = (o: Dict, cols: readonly string[]) => Object.fromEntries(cols.filter((c) => c in o).map((c) => [c, o[c]]));
const semIndefinidos = (o: Dict): Dict => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
const semExterno = (d: Dict) => ({ ...d });

const normalizarEnderecoLinha = (d: Dict): Dict => {
  const { municipio: _m, ...resto } = d;
  const mun = (typeof resto.codigo_municipio === 'string' && resto.codigo_municipio.length === 7
    ? resto.codigo_municipio
    : typeof resto.municipio_ibge === 'string' && resto.municipio_ibge.length === 7
      ? resto.municipio_ibge
      : undefined);
  const codUf = (typeof resto.codigo_uf === 'string' && /^\d{2}$/.test(resto.codigo_uf)
    ? resto.codigo_uf
    : mun
      ? mun.slice(0, 2)
      : undefined);
  return {
    ...resto,
    ...(mun ? { municipio_ibge: mun, codigo_municipio: mun } : {}),
    ...(codUf ? { codigo_uf: codUf } : {}),
  };
};

const mapaFilial: Mapa<Filial, FilialDados> = {
  tabela: 'cadastros.filial',
  colunas: ['cnpj', 'ie', 'razao_social', 'nome_fantasia', 'crt', ...ENDERECO, 'padrao', 'emissora', 'nfe_serie', 'nfe_numero_inicial', 'industrial_ipi', 'regime_pis_cofins', 'modalidade_frete_padrao'],
  expressoes: [N('minimo_cif_cents'), N('minimo_faturamento_cents')],
  busca: ['razao_social', 'nome_fantasia', 'cnpj', 'external_id'],
  padroesCriacao: { industrial_ipi: false, regime_pis_cofins: null, minimo_cif_cents: 0, minimo_faturamento_cents: 0, modalidade_frete_padrao: null },
  paraLinha: (d) => {
    const { endereco, ...resto } = d as Dict & { endereco?: Dict };
    /** T-0096: a filial não tem coluna de localização nem codigo_uf/codigo_municipio (0061/0129 só no cliente_endereco). */
    const { latitude: _la, longitude: _lo, codigo_uf: _cuf, codigo_municipio: _cmun, municipio: _m, ...fisico } = endereco ?? {};
    return { ...resto, ...fisico };
  },
  deLinha: (l) => ({
    ...pegar(l, ['id', 'external_id', 'inativo', 'cnpj', 'ie', 'razao_social', 'nome_fantasia', 'crt', 'padrao', 'emissora', 'nfe_serie', 'nfe_numero_inicial', 'industrial_ipi', 'regime_pis_cofins', 'minimo_cif_cents', 'minimo_faturamento_cents', 'modalidade_frete_padrao']),
    endereco: pegar(l, ENDERECO),
  }) as unknown as Filial,
};

const mapaCliente: Mapa<Cliente, ClienteDados> = {
  tabela: 'cadastros.cliente',
  colunas: ['tipo_pessoa', 'documento', 'ie', 'ind_ie_dest', 'porte', 'razao_social', 'nome_fantasia', 'email_nfe', 'telefone', 'email', 'observacao', 'condicao_pagamento_id', 'tabela_preco_id', 'filial_id', 'vendedor_id', 'prazo_medio_dias', 'restringir_categorias'],
  expressoes: [N('limite_credito_centavos'), N('latitude'), N('longitude'), N('credito_disponivel_cents'), N('credito_devolucao_cents')],
  busca: ['razao_social', 'nome_fantasia', 'documento'],
  filtros: { filial: true, vendedor: true },
  paraLinha: (d) => {
    const { enderecos: _e, categorias_liberadas: _c, ...resto } = d as Dict;
    return semExterno(resto);
  },
  deLinha: (l) => ({ ...l, enderecos: [] }) as unknown as Cliente,
};

const mapaEndereco: Mapa<EnderecoClienteItem, EnderecoCliente> & { pai: string } = {
  tabela: 'cadastros.cliente_endereco', pai: 'cliente_id', colunas: ['tipo', ...ENDERECO, ...ENDERECO_IBGE], expressoes: [N('latitude'), N('longitude')], busca: [],
  paraLinha: (d) => normalizarEnderecoLinha(d as Dict),
  deLinha: (l) => pegar(l, ['id', 'external_id', 'tipo', ...ENDERECO, ...ENDERECO_IBGE, ...LOCALIZACAO]) as unknown as EnderecoClienteItem,
};
const mapaContato: Mapa<ContatoItem, Contato> & { pai: string } = {
  tabela: 'cadastros.cliente_contato', pai: 'cliente_id', colunas: ['nome', 'email', 'telefone', 'papel'], busca: [],
  paraLinha: (d) => ({ ...d }), deLinha: (l) => pegar(l, ['id', 'nome', 'email', 'telefone', 'papel']) as unknown as ContatoItem,
};
const mapaUnidade: Mapa<UnidadeItem, UnidadeDados> & { pai: string } = {
  tabela: 'cadastros.produto_unidade', pai: 'produto_id', colunas: ['unidade', 'ean'], expressoes: [N('fator')], busca: [],
  paraLinha: (d) => ({ ...d }), deLinha: (l) => pegar(l, ['id', 'external_id', 'unidade', 'fator', 'ean']) as unknown as UnidadeItem,
};

class RepoClientesSql extends RepoTabela<Cliente, ClienteDados> {
  readonly enderecos: RepoFilho<EnderecoClienteItem, EnderecoCliente>;
  readonly contatos: RepoFilho<ContatoItem, Contato>;
  constructor(tx: Transacao) {
    super(tx, mapaCliente);
    this.enderecos = new RepoFilhoSql(tx, mapaEndereco);
    this.contatos = new RepoFilhoSql(tx, mapaContato);
  }
  protected override async hidratar(itens: Cliente[]): Promise<Cliente[]> {
    if (itens.length === 0) return itens;
    const l = await executar(this.tx, `SELECT cliente_id, ${selecionar(mapaEndereco)} FROM cadastros.cliente_endereco WHERE cliente_id = ANY($1::uuid[]) AND deleted_at IS NULL ORDER BY created_at, id`, [itens.map((i) => i.id)]);
    return itens.map((c) => ({ ...c, enderecos: l.filter((x) => x.cliente_id === c.id).map((x) => mapaEndereco.deLinha(x)) }));
  }
  override async inserir(dados: ClienteDados): Promise<Cliente> {
    const campos = definidos({ ...this.m.padroesCriacao, ...semIndefinidos(this.m.paraLinha(dados)) });
    if (dados.enderecos.length === 1) {
      const endCampos = definidos(mapaEndereco.paraLinha(dados.enderecos[0]!));
      const pCli = campos.map(([, v]) => v);
      const pEnd = endCampos.map(([, v]) => v);
      const offset = pCli.length;
      const r = await executar<{ cli: Dict; end: Dict }>(
        this.tx,
        `WITH cli AS (
           INSERT INTO ${this.m.tabela} (tenant_id, ${campos.map(([c]) => c).join(', ')})
           VALUES (plataforma.tenant_atual(), ${campos.map((_, i) => `$${i + 1}`).join(', ')})
           RETURNING ${selecionar(this.m)}
         ), end_ins AS (
           INSERT INTO ${mapaEndereco.tabela} (tenant_id, ${mapaEndereco.pai}, ${endCampos.map(([c]) => c).join(', ')})
           SELECT plataforma.tenant_atual(), cli.id, ${endCampos.map((_, i) => `$${offset + i + 1}`).join(', ')}
             FROM cli
           RETURNING ${selecionar(mapaEndereco)}
         )
         SELECT to_jsonb(cli.*) AS cli, to_jsonb(end_ins.*) AS "end" FROM cli, end_ins`,
        [...pCli, ...pEnd],
      );
      const row = r[0]!;
      return { ...this.m.deLinha(row.cli), enderecos: [mapaEndereco.deLinha(row.end)] };
    }
    const r = await executar(
      this.tx,
      `INSERT INTO ${this.m.tabela} (tenant_id, ${campos.map(([c]) => c).join(', ')}) VALUES (plataforma.tenant_atual(), ${campos.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING ${selecionar(this.m)}`,
      campos.map(([, v]) => v),
    );
    const cliente = this.m.deLinha(r[0]!);
    if (dados.enderecos.length === 0) return { ...cliente, enderecos: [] };
    const enderecos: EnderecoClienteItem[] = [];
    for (const e of dados.enderecos) enderecos.push(await this.enderecos.inserir(cliente.id, e));
    return { ...cliente, enderecos };
  }
  override async atualizar(id: string, parcial: Partial<ClienteDados>): Promise<Cliente | null> {
    const r = await super.atualizar(id, parcial);
    if (!r) return null;
    if (Array.isArray(parcial.enderecos)) {
      const atuais = await this.enderecos.listar(id);
      const porTipo = new Map(atuais.map((e) => [e.tipo, e]));
      const tiposEnviados = new Set<string>();
      for (const novo of parcial.enderecos) {
        tiposEnviados.add(novo.tipo);
        const existente = porTipo.get(novo.tipo);
        if (existente) {
          await this.enderecos.atualizar(id, existente.id, novo);
        } else {
          await this.enderecos.inserir(id, novo);
        }
      }
      for (const antigo of atuais) {
        if (antigo.tipo !== 'principal' && !tiposEnviados.has(antigo.tipo)) {
          await this.enderecos.inativar(id, antigo.id);
        }
      }
      return this.obter(id);
    }
    return r;
  }
  async principalParaNota(clienteId: string) {
    const l = await executar(
      this.tx,
      `SELECT ${selecionar(mapaEndereco)} FROM cadastros.cliente_endereco WHERE cliente_id = $1 AND tipo = 'principal' ORDER BY (deleted_at IS NULL) DESC, created_at DESC, id DESC LIMIT 1`,
      [clienteId],
    );
    return l.length ? mapaEndereco.deLinha(l[0]!) : null;
  }
  async porIds(ids: readonly string[]) {
    if (ids.length === 0) return [];
    const l = await executar(this.tx, `SELECT ${selecionar(mapaCliente)} FROM cadastros.cliente WHERE id = ANY($1::uuid[]) ORDER BY id`, [[...ids]]);
    return this.hidratar(l.map((x) => mapaCliente.deLinha(x)));
  }
  async buscarParaCarga(externalIds: readonly string[], documentos: readonly string[]) {
    const exts = [...new Set(externalIds.filter((x) => x.length > 0))];
    const docs = [...new Set(documentos.filter((x) => x.length > 0))];
    if (exts.length === 0 && docs.length === 0) return [];
    const l = await executar(
      this.tx,
      `SELECT ${selecionar(mapaCliente)} FROM cadastros.cliente
        WHERE (cardinality($1::text[]) > 0 AND external_id = ANY($1::text[]))
           OR (cardinality($2::text[]) > 0 AND documento = ANY($2::text[]))
        ORDER BY (deleted_at IS NULL) ASC, id ASC`,
      [exts, docs],
    );
    return this.hidratar(l.map((x) => mapaCliente.deLinha(x)));
  }
}

const colunasTabelaPreco = { colunas: ['nome', 'padrao'], expressoes: [DATA('vigencia_inicio'), DATA('vigencia_fim')] };
const mapaProduto: Mapa<Produto, ProdutoDados> = {
  tabela: 'cadastros.produto',
  colunas: ['codigo', 'descricao', 'ncm', 'cest', 'unidade_comercial', 'unidade_tributavel', 'ean', 'caixa_master_unidade', 'caixa_master_ean', 'marca', 'origem', 'grupo_tributacao', 'producao_propria', 'catalogo_no_id', 'marca_codigo', 'aplicacao', 'etiquetas'],
  expressoes: [
    N('fator_tributavel'),
    N('custo_centavos'),
    '(caixa_master_quantidade::float8 / 10000.0) AS caixa_master_quantidade',
    '(desconto_maximo_pct::float8 / 100.0) AS desconto_maximo_pct',
  ],
  busca: ['codigo', 'descricao', 'ean', 'marca'],
  padroesCriacao: { producao_propria: false },
  // referências e "oferece junto" ficam nas tabelas filhas (0096), não na linha do produto
  paraLinha: ({ referencias: _r, oferece_junto: _o, ...d }) => ({
    ...d,
    ...(typeof d.caixa_master_unidade === 'string' ? { caixa_master_unidade: d.caixa_master_unidade.trim().toUpperCase() } : {}),
    ...(typeof d.caixa_master_quantidade === 'number' ? { caixa_master_quantidade: Math.round(d.caixa_master_quantidade * 10_000) } : {}),
    ...(typeof d.desconto_maximo_pct === 'number' ? { desconto_maximo_pct: Math.round(d.desconto_maximo_pct * 100) } : {}),
  }),
  deLinha: (l) => l as unknown as Produto,
};

/** RN-CAD-19: lê uma página de referências na ordem de gravação, sem percorrer a lista inteira por produto. */
export async function referenciasPorProduto(tx: Transacao, ids: readonly string[]): Promise<Map<string, ReferenciaProduto[]>> {
  const linhas = await executar<ReferenciaProduto & { produto_id: string }>(
    tx, 'SELECT produto_id, marca_external_id, marca_nome, codigo FROM cadastros.produto_referencia WHERE produto_id = ANY($1::uuid[]) AND deleted_at IS NULL ORDER BY produto_id, ordem', [ids],
  );
  const porProduto = new Map<string, ReferenciaProduto[]>();
  for (const { produto_id, ...ref } of linhas) {
    const lista = porProduto.get(produto_id);
    if (lista) lista.push(ref);
    else porProduto.set(produto_id, [ref]);
  }
  return porProduto;
}

/** T-0146: produto com as referências cruzadas e o "oferece junto" (0096) nas tabelas filhas, na ordem. */
class RepoProdutosSql extends RepoTabela<Produto, ProdutoDados> {
  readonly unidades: RepoFilho<UnidadeItem, UnidadeDados>;
  constructor(private readonly tx2: Transacao) {
    super(tx2, mapaProduto);
    this.unidades = new RepoFilhoSql(tx2, mapaUnidade);
  }
  protected override async hidratar(itens: Produto[]): Promise<Produto[]> {
    if (itens.length === 0) return itens;
    const ids = itens.map((i) => i.id);
    const refs = await referenciasPorProduto(this.tx2, ids);
    const ofe = await executar<{ produto_id: string; item_external_id: string }>(
      this.tx2, 'SELECT produto_id, item_external_id FROM cadastros.produto_oferece_junto WHERE produto_id = ANY($1::uuid[]) AND deleted_at IS NULL ORDER BY produto_id, ordem', [ids],
    );
    return itens.map((p) => ({
      ...p,
      referencias: refs.get(p.id) ?? [],
      oferece_junto: ofe.filter((x) => x.produto_id === p.id).map((x) => x.item_external_id),
    }));
  }
  /** Troca as listas filhas só quando mudaram (soft delete + insert: a tabela não tem DELETE). */
  private async gravarFilhas(id: string, d: Partial<ProdutoDados>): Promise<void> {
    if (d.referencias !== undefined) {
      const atual = await executar<{ marca_external_id: string | null; marca_nome: string | null; codigo: string }>(
        this.tx2, 'SELECT marca_external_id, marca_nome, codigo FROM cadastros.produto_referencia WHERE produto_id = $1 AND deleted_at IS NULL ORDER BY ordem', [id]);
      const novo = d.referencias.map((r) => ({ marca_external_id: r.marca_external_id ?? null, marca_nome: r.marca_nome ?? null, codigo: r.codigo }));
      if (JSON.stringify(atual) !== JSON.stringify(novo)) {
        // Um PATCH só das referências também precisa avançar o cursor delta (updated_at, id) do produto.
        if (definidos(mapaProduto.paraLinha(d)).length === 0) {
          await executar(this.tx2, 'UPDATE cadastros.produto SET updated_at = now() WHERE id = $1', [id]);
        }
        await executar(this.tx2, 'UPDATE cadastros.produto_referencia SET deleted_at = now() WHERE produto_id = $1 AND deleted_at IS NULL', [id]);
        if (novo.length > 0) {
          await executar(this.tx2,
            `INSERT INTO cadastros.produto_referencia (tenant_id, produto_id, ordem, marca_external_id, marca_nome, codigo)
             SELECT plataforma.tenant_atual(), $1, ordem, ref->>'marca_external_id', ref->>'marca_nome', ref->>'codigo'
               FROM jsonb_array_elements($2::jsonb) WITH ORDINALITY AS refs(ref, ordem)`, [id, JSON.stringify(novo)]);
        }
      }
    }
    if (d.oferece_junto !== undefined) {
      const atual = await executar<{ item_external_id: string }>(this.tx2, 'SELECT item_external_id FROM cadastros.produto_oferece_junto WHERE produto_id = $1 AND deleted_at IS NULL ORDER BY ordem', [id]);
      if (JSON.stringify(atual.map((x) => x.item_external_id)) !== JSON.stringify(d.oferece_junto)) {
        await executar(this.tx2, 'UPDATE cadastros.produto_oferece_junto SET deleted_at = now() WHERE produto_id = $1 AND deleted_at IS NULL', [id]);
        for (const [i, ext] of d.oferece_junto.entries()) {
          // referência fraca: o item pode ainda não existir (item_produto_id nulo até o produto chegar)
          await executar(
            this.tx2,
            `INSERT INTO cadastros.produto_oferece_junto (tenant_id, produto_id, ordem, item_external_id, item_produto_id)
             VALUES (plataforma.tenant_atual(), $1, $2, $3, (SELECT id FROM cadastros.produto WHERE external_id = $3 AND deleted_at IS NULL AND id <> $1 LIMIT 1))`,
            [id, i + 1, ext],
          );
        }
      }
    }
  }
  /** Liga ao produto os "oferece junto" pendentes que citam o `external_id` dele (o produto chegou depois). */
  private async ligarPendentes(id: string): Promise<void> {
    await executar(
      this.tx2,
      `UPDATE cadastros.produto_oferece_junto SET item_produto_id = $1
        WHERE item_produto_id IS NULL AND deleted_at IS NULL AND produto_id <> $1
          AND item_external_id = (SELECT external_id FROM cadastros.produto WHERE id = $1)`,
      [id],
    );
  }
  protected override async aposInserir(id: string, dados: ProdutoDados): Promise<void> {
    await this.gravarFilhas(id, dados);
    await this.ligarPendentes(id);
  }
  override async atualizar(id: string, parcial: Partial<ProdutoDados>): Promise<Produto | null> {
    const r = await super.atualizar(id, parcial);
    if (!r) return r;
    await this.gravarFilhas(id, parcial);
    if (parcial.external_id) await this.ligarPendentes(id);
    return this.obter(id);
  }
  async porIds(ids: readonly string[]) {
    if (ids.length === 0) return [];
    return this.hidratar((await executar(this.tx2, `SELECT ${selecionar(mapaProduto)} FROM cadastros.produto WHERE id = ANY($1::uuid[]) ORDER BY id`, [[...ids]])).map((l) => mapaProduto.deLinha(l)));
  }
  async unidadesDe(ids: readonly string[]) {
    if (ids.length === 0) return [];
    return executar<{ produto_id: string; unidade: string; fator: number }>(this.tx2, `SELECT produto_id, unidade, ${N('fator')} FROM cadastros.produto_unidade WHERE produto_id = ANY($1::uuid[]) AND deleted_at IS NULL ORDER BY produto_id, unidade`, [[...ids]]);
  }
}

const COLUNAS_NO = 'id, external_id, codigo, nome, pai_id, nivel::int AS nivel, ordem, NOT ativo AS inativo';
/** Árvore do catálogo (0096, RN-CAD-18). */
function catalogoSql(tx: Transacao): RepoCatalogo {
  const um = async (onde: string, v: string): Promise<CatalogoNo | null> =>
    ((await executar(tx, `SELECT ${COLUNAS_NO} FROM cadastros.catalogo_no WHERE deleted_at IS NULL AND ${onde} LIMIT 1`, [v]))[0] as unknown as CatalogoNo | undefined) ?? null;
  return {
    async listar() {
      return (await executar(tx, `SELECT n.id, n.external_id, n.codigo, n.nome, n.pai_id, n.nivel::int AS nivel, n.ordem, NOT n.ativo AS inativo,
          (SELECT count(*) FROM cadastros.produto p WHERE p.catalogo_no_id = n.id AND p.deleted_at IS NULL)::int AS produtos
        FROM cadastros.catalogo_no n WHERE n.deleted_at IS NULL ORDER BY n.nivel, n.ordem, n.nome, n.id`)) as unknown as CatalogoNoComProdutos[];
    },
    obter: (id) => um('id = $1', id),
    porExternalId: (e) => um('external_id = $1', e),
    async porPaiECodigo(paiId, c) {
      return ((await executar(tx, `SELECT ${COLUNAS_NO} FROM cadastros.catalogo_no WHERE deleted_at IS NULL AND pai_id IS NOT DISTINCT FROM $1 AND codigo = $2 LIMIT 1`, [paiId, c]))[0] as unknown as CatalogoNo | undefined) ?? null;
    },
    async inserir(d) {
      const r = await executar<{ id: string }>(
        tx, 'INSERT INTO cadastros.catalogo_no (tenant_id, codigo, nome, pai_id, nivel, ordem, external_id) VALUES (plataforma.tenant_atual(), $1, $2, $3, $4, $5, $6) RETURNING id',
        [d.codigo, d.nome, d.pai_id ?? null, d.nivel, d.ordem ?? 0, d.external_id ?? null]);
      return (await um('id = $1', r[0]?.id as string)) as CatalogoNo;
    },
    async atualizar(id, parcial) {
      const campos = definidos(parcial as Dict);
      if (campos.length > 0) await executar(tx, `UPDATE cadastros.catalogo_no SET ${campos.map(([c], i) => `${c} = $${i + 1}`).join(', ')} WHERE id = $${campos.length + 1}`, [...campos.map(([, v]) => v), id]);
      return um('id = $1', id);
    },
    async mover(id, paiId, delta) {
      await executar(
        tx,
        `WITH RECURSIVE sub AS (SELECT id FROM cadastros.catalogo_no WHERE id = $1 UNION ALL SELECT n.id FROM cadastros.catalogo_no n JOIN sub ON n.pai_id = sub.id)
         UPDATE cadastros.catalogo_no SET nivel = nivel + $3::int, pai_id = CASE WHEN id = $1 THEN $2::uuid ELSE pai_id END WHERE id IN (SELECT id FROM sub)`,
        [id, paiId, delta]);
    },
    async definirAtivo(id, ativo) {
      await executar(tx, 'UPDATE cadastros.catalogo_no SET ativo = $2 WHERE id = $1', [id, ativo]);
      return um('id = $1', id);
    },
    async excluir(id) {
      await executar(tx, 'UPDATE cadastros.catalogo_no SET deleted_at = now() WHERE id = $1 AND deleted_at IS NULL', [id]);
    },
    async temFilhos(id) {
      return (await executar(tx, 'SELECT 1 FROM cadastros.catalogo_no WHERE pai_id = $1 AND deleted_at IS NULL LIMIT 1', [id])).length > 0;
    },
    async contarProdutos(id) {
      return Number((await executar<{ n: number }>(tx, 'SELECT count(*)::int AS n FROM cadastros.produto WHERE catalogo_no_id = $1 AND deleted_at IS NULL', [id]))[0]?.n ?? 0);
    },
    async cadeia(id) {
      return (await executar(
        tx,
        `WITH RECURSIVE c AS (SELECT ${COLUNAS_NO}, 1 AS d FROM cadastros.catalogo_no WHERE id = $1 AND deleted_at IS NULL
           UNION ALL SELECT n.id, n.external_id, n.codigo, n.nome, n.pai_id, n.nivel::int, n.ordem, NOT n.ativo, c.d + 1 FROM cadastros.catalogo_no n JOIN c ON n.id = c.pai_id WHERE n.deleted_at IS NULL)
         SELECT id, external_id, codigo, nome, pai_id, nivel, ordem, inativo FROM c ORDER BY d`, [id])) as unknown as CatalogoNo[];
    },
    async paginaPorCursor(apos, limite) {
      return (await executar(
        tx,
        `SELECT ${COLUNAS_NO} FROM cadastros.catalogo_no WHERE deleted_at IS NULL AND ($1::uuid IS NULL OR id > $1::uuid) ORDER BY id LIMIT $2`,
        [apos, limite],
      )) as unknown as CatalogoNo[];
    },
    async garantirArvore(segmentos) {
      const plano = planejarArvoreCatalogo(segmentos);
      if (!plano.ok) throw erroDeViolacoes(plano.violacoes);
      if (plano.nos.length === 0) return null;

      let paiId: string | null = null;
      for (const no of plano.nos) {
        const porExt: { id: string; nome: string; ativo: boolean; pai_id: string | null; codigo: string }[] = await tx.consultar(
          `SELECT id, nome, ativo, pai_id, codigo
             FROM cadastros.catalogo_no
            WHERE deleted_at IS NULL
              AND external_id = $1
            LIMIT 1`,
          [no.external_id],
        );
        if (porExt[0]) {
          if (!porExt[0].ativo || porExt[0].nome !== no.nome) {
            await tx.consultar(
              'UPDATE cadastros.catalogo_no SET ativo = true, nome = $2 WHERE id = $1::uuid',
              [porExt[0].id, no.nome],
            );
          }
          paiId = porExt[0].id;
          continue;
        }

        const existente: { id: string; nome: string; ativo: boolean; external_id: string | null }[] = await tx.consultar(
          `SELECT id, nome, ativo, external_id
             FROM cadastros.catalogo_no
            WHERE deleted_at IS NULL
              AND pai_id IS NOT DISTINCT FROM $1::uuid
              AND codigo = $2
            LIMIT 1`,
          [paiId, no.codigo],
        );
        if (existente[0]) {
          const mesmoExternalId = existente[0].external_id === null || existente[0].external_id === no.external_id;
          if (!existente[0].ativo || (mesmoExternalId && existente[0].nome !== no.nome)) {
            await tx.consultar(
              mesmoExternalId
                ? 'UPDATE cadastros.catalogo_no SET ativo = true, nome = $2 WHERE id = $1::uuid'
                : 'UPDATE cadastros.catalogo_no SET ativo = true WHERE id = $1::uuid',
              mesmoExternalId ? [existente[0].id, no.nome] : [existente[0].id],
            );
          }
          paiId = existente[0].id;
          continue;
        }

        const soft: { id: string }[] = await tx.consultar(
          `SELECT id
             FROM cadastros.catalogo_no
            WHERE deleted_at IS NOT NULL
              AND (external_id = $1 OR (pai_id IS NOT DISTINCT FROM $2::uuid AND codigo = $3 AND external_id LIKE $4))
            ORDER BY (external_id = $1) DESC, updated_at DESC
            LIMIT 1`,
          [no.external_id, paiId, no.codigo, `${PREFIXO_EXTERNAL_ID_ARVORE_CATALOGO}%`],
        );
        if (soft[0]) {
          await tx.consultar('SAVEPOINT garantir_arvore_no');
          try {
            const reativado: { id: string }[] = await tx.consultar(
              `UPDATE cadastros.catalogo_no
                  SET deleted_at = NULL, ativo = true, pai_id = $2::uuid, nivel = $3::smallint, codigo = $4, nome = $5, external_id = $6
                WHERE id = $1::uuid
                RETURNING id`,
              [soft[0].id, paiId, no.nivel, no.codigo, no.nome, no.external_id],
            );
            await tx.consultar('RELEASE SAVEPOINT garantir_arvore_no');
            paiId = reativado[0]!.id;
            continue;
          } catch (e) {
            await tx.consultar('ROLLBACK TO SAVEPOINT garantir_arvore_no');
            const pg = e as { code?: string };
            if (pg.code !== '23505') throw e;
            const concorrente: { id: string }[] = await tx.consultar(
              `SELECT id
                 FROM cadastros.catalogo_no
                WHERE deleted_at IS NULL
                  AND pai_id IS NOT DISTINCT FROM $1::uuid
                  AND codigo = $2
                LIMIT 1`,
              [paiId, no.codigo],
            );
            if (!concorrente[0]) throw e;
            paiId = concorrente[0].id;
            continue;
          }
        }

        await tx.consultar('SAVEPOINT garantir_arvore_no');
        try {
          const inserido: { id: string }[] = await tx.consultar(
            `INSERT INTO cadastros.catalogo_no (tenant_id, codigo, nome, pai_id, nivel, ordem, ativo, external_id)
             VALUES (plataforma.tenant_atual(), $1, $2, $3::uuid, $4::smallint, 0, true, $5)
             ON CONFLICT (tenant_id, pai_id, codigo) WHERE deleted_at IS NULL
             DO UPDATE SET
               ativo = true,
               nome = CASE
                 WHEN cadastros.catalogo_no.external_id IS NULL OR cadastros.catalogo_no.external_id = EXCLUDED.external_id
                 THEN EXCLUDED.nome
                 ELSE cadastros.catalogo_no.nome
               END
             RETURNING id`,
            [no.codigo, no.nome, paiId, no.nivel, no.external_id],
          );
          await tx.consultar('RELEASE SAVEPOINT garantir_arvore_no');
          paiId = inserido[0]!.id;
        } catch (e) {
          await tx.consultar('ROLLBACK TO SAVEPOINT garantir_arvore_no');
          const pg = e as { code?: string };
          if (pg.code !== '23505') throw e;
          const porMesmoExt: { id: string }[] = await tx.consultar(
            `UPDATE cadastros.catalogo_no
                SET deleted_at = NULL, ativo = true, nome = $2
              WHERE external_id = $1
              RETURNING id`,
            [no.external_id, no.nome],
          );
          if (porMesmoExt[0]) {
            paiId = porMesmoExt[0].id;
            continue;
          }
          const concorrente: { id: string }[] = await tx.consultar(
            `SELECT id
               FROM cadastros.catalogo_no
              WHERE pai_id IS NOT DISTINCT FROM $1::uuid
                AND codigo = $2
                AND deleted_at IS NULL
              LIMIT 1`,
            [paiId, no.codigo],
          );
          if (!concorrente[0]) throw e;
          paiId = concorrente[0].id;
        }
      }
      return paiId;
    },
    async limparNosOrfaos(noIdAnterior) {
      if (!noIdAnterior) return [];
      const limpos: string[] = [];
      let atualId: string | null = noIdAnterior;
      for (let passo = 0; atualId && passo < NIVEL_MAXIMO_CATALOGO; passo += 1) {
        const res: { pai_id: string | null }[] = await tx.consultar(
          `UPDATE cadastros.catalogo_no
              SET deleted_at = now(), ativo = false
            WHERE id = $1::uuid
              AND deleted_at IS NULL
              AND external_id LIKE $2
              AND NOT EXISTS (
                SELECT 1 FROM cadastros.produto p
                 WHERE p.catalogo_no_id = $1::uuid AND p.deleted_at IS NULL
              )
              AND NOT EXISTS (
                SELECT 1 FROM cadastros.catalogo_no f
                 WHERE f.pai_id = $1::uuid AND f.deleted_at IS NULL
              )
            RETURNING pai_id`,
          [atualId, `${PREFIXO_EXTERNAL_ID_ARVORE_CATALOGO}%`],
        );
        if (!res[0]) break;
        limpos.push(atualId);
        atualId = res[0].pai_id;
      }
      return limpos;
    },
  };
}

export function repositoriosSql(tx: Transacao): Repositorios {
  const tabela = <E extends { id: string }, D>(m: Mapa<E, D>) => new RepoTabela<E, D>(tx, m);
  const simples = (t: string, colunas: string[], busca: string[], expressoes: string[] = [], filtros?: Mapa<unknown, unknown>['filtros']) =>
    tabela({ tabela: t, colunas, expressoes, busca, filtros, paraLinha: (d: Dict) => ({ ...d }), deLinha: (l: Dict) => l as never });

  const produtos = new RepoProdutosSql(tx);
  const tabelasPreco = Object.assign(
    simples('cadastros.tabela_preco', colunasTabelaPreco.colunas, ['nome'], colunasTabelaPreco.expressoes),
    {
      async itens(tabelaId: string, q: PrecoItemConsulta): Promise<Pagina<PrecoItemLista>> {
        const p: unknown[] = [tabelaId];
        const w = ['tabela_preco_id = $1', 'deleted_at IS NULL'];
        if (q.filial_id) w.push(`filial_id = $${p.push(q.filial_id)}`);
        if (q.produto_id) w.push(`produto_id = $${p.push(q.produto_id)}`);
        if (q.unidade) w.push(`unidade = $${p.push(q.unidade.trim().toUpperCase())}`);
        if (q.cursor) w.push(`id > $${p.push(q.cursor)}`);
        const linhas = await executar<PrecoItemLista>(
          tx,
          `SELECT id, external_id, tabela_preco_id, filial_id, produto_id, unidade, ${N('preco_centavos')}, desconto_maximo_bp FROM cadastros.tabela_preco_item WHERE ${w.join(' AND ')} ORDER BY id LIMIT $${p.push(q.limite + 1)}`,
          p,
        );
        return paginar(linhas, q.limite);
      },
      itensDosProdutos: (tabelaId: string, produtoIds: readonly string[], filialIds: readonly string[]) =>
        executar<PrecoItem>(
          tx,
          `SELECT tabela_preco_id, filial_id, produto_id, unidade, ${N('preco_centavos')}, desconto_maximo_bp FROM cadastros.tabela_preco_item WHERE tabela_preco_id = $1 AND produto_id = ANY($2::uuid[]) AND filial_id = ANY($3::uuid[]) AND deleted_at IS NULL`,
          [tabelaId, [...produtoIds], [...filialIds]],
        ),
      /** A tabela marcada como padrão, vigente ou não (parâmetro Vendas e pedido). */
      async padrao() {
        const r = await executar<TabelaPreco>(tx, `SELECT ${selecionar(colunasTabelaPreco)} FROM cadastros.tabela_preco WHERE padrao AND deleted_at IS NULL`);
        return r[0] ?? null;
      },
      /** No máximo uma por tenant: índice `tabela_preco_uma_padrao`. */
      async padraoEm(data: string) {
        const r = await executar<TabelaPreco>(
          tx,
          `SELECT ${selecionar(colunasTabelaPreco)} FROM cadastros.tabela_preco WHERE padrao AND deleted_at IS NULL AND vigencia_inicio <= $1::date AND (vigencia_fim IS NULL OR vigencia_fim >= $1::date)`,
          [data],
        );
        return r[0] ?? null;
      },
      /** Um comando só para até 5.000 itens; devolve só o que mudou (evento por item alterado). */
      gravarLote: (tabelaId: string, itens: readonly Omit<PrecoItem, 'tabela_preco_id'>[]) =>
        executar<PrecoItem>(
          tx,
          `INSERT INTO cadastros.tabela_preco_item (tenant_id, tabela_preco_id, filial_id, produto_id, unidade, preco_centavos, desconto_maximo_bp)
           SELECT plataforma.tenant_atual(), $1, t.f, t.p, COALESCE(NULLIF(BTRIM(t.u), ''), upper(pr.unidade_comercial), 'UN'), t.pr, t.d
             FROM unnest($2::uuid[], $3::uuid[], $4::text[], $5::bigint[], $6::int[]) AS t(f, p, u, pr, d)
             LEFT JOIN cadastros.produto pr ON pr.id = t.p AND pr.tenant_id = plataforma.tenant_atual()
           ON CONFLICT (tenant_id, tabela_preco_id, filial_id, produto_id, unidade) DO UPDATE
             SET preco_centavos = EXCLUDED.preco_centavos, desconto_maximo_bp = EXCLUDED.desconto_maximo_bp, desconto_herdado = false, deleted_at = NULL
             WHERE cadastros.tabela_preco_item.preco_centavos IS DISTINCT FROM EXCLUDED.preco_centavos
                OR cadastros.tabela_preco_item.desconto_maximo_bp IS DISTINCT FROM EXCLUDED.desconto_maximo_bp
                OR cadastros.tabela_preco_item.deleted_at IS NOT NULL
                OR cadastros.tabela_preco_item.desconto_herdado
           RETURNING tabela_preco_id, filial_id, produto_id, unidade, external_id, ${N('preco_centavos')}, desconto_maximo_bp`,
          [
            tabelaId,
            itens.map((i) => i.filial_id),
            itens.map((i) => i.produto_id),
            itens.map((i) => (i.unidade ? i.unidade.trim().toUpperCase() : '')),
            itens.map((i) => i.preco_centavos),
            itens.map((i) => i.desconto_maximo_bp),
          ],
        ),
    },
  );

  const condicoesPagamentoRepo = simples('cadastros.condicao_pagamento', COLUNAS_CONDICAO, ['codigo', 'descricao'], [N('valor_minimo_cents')]) as unknown as RepoSimples<CondicaoPagamento, CondicaoPagamentoDados>;

  /** Filtros comuns de `estoque_saldo` (excluídos fora por padrão, filial e produto), usados por `listar` e `saldos`. */
  const filtroSaldo = (q: { filial_id?: string; produto_id?: string; incluirInativos?: boolean }, par: (v: unknown) => string): string[] => {
    const w = q.incluirInativos ? [] : ['deleted_at IS NULL'];
    if (q.filial_id) w.push(`filial_id = ${par(q.filial_id)}`);
    if (q.produto_id) w.push(`produto_id = ${par(q.produto_id)}`);
    return w;
  };

  const estoque = {
    async listar(q: EstoqueConsulta): Promise<Pagina<SaldoEstoqueItem>> {
      const p: unknown[] = [];
      const par = (v: unknown) => `$${p.push(v)}`;
      const w = filtroSaldo({ ...q, incluirInativos: false }, par).map((c) => `e.${c}`);
      if (q.busca) {
        const b = par(`%${q.busca}%`);
        w.push(`(e.produto_id IN (SELECT id FROM cadastros.produto WHERE deleted_at IS NULL AND (codigo ILIKE ${b} OR descricao ILIKE ${b})) OR e.filial_id IN (SELECT id FROM cadastros.filial WHERE deleted_at IS NULL AND (razao_social ILIKE ${b} OR nome_fantasia ILIKE ${b})))`);
      }
      if (q.cursor) w.push(`e.id > ${par(q.cursor)}`);
      const linhas = await executar<SaldoEstoqueItem>(tx, `SELECT e.id, e.filial_id, e.produto_id, e.quantidade::float8 AS quantidade, to_char(e.previsao_chegada_em, 'YYYY-MM-DD') AS previsao_chegada_em, e.oc_numero, e.oc_quantidade_escala4::float8 AS oc_quantidade_escala4, pr.codigo AS produto_codigo, pr.descricao AS produto_descricao, coalesce(nullif(btrim(fi.nome_fantasia), ''), fi.razao_social) AS filial_nome FROM cadastros.estoque_saldo e LEFT JOIN cadastros.produto pr ON pr.id = e.produto_id LEFT JOIN cadastros.filial fi ON fi.id = e.filial_id WHERE ${w.join(' AND ')} ORDER BY e.id LIMIT ${par(q.limite + 1)}`, p);
      return paginar(linhas, q.limite);
    },
    saldosDe: (filialId: string, produtoIds: readonly string[]) =>
      produtoIds.length === 0
        ? Promise.resolve([])
        : executar<SaldoEstoque>(tx, `SELECT filial_id, produto_id, ${N('quantidade')}, to_char(previsao_chegada_em, 'YYYY-MM-DD') AS previsao_chegada_em, oc_numero, ${N('oc_quantidade_escala4')} FROM cadastros.estoque_saldo WHERE filial_id = $1 AND produto_id = ANY($2::uuid[]) AND deleted_at IS NULL ORDER BY produto_id`, [filialId, [...produtoIds]]),
    saldos: (q: { filial_id?: string; produto_id?: string; incluirInativos?: boolean }) => {
      const p: unknown[] = [];
      const w = filtroSaldo(q, (v) => `$${p.push(v)}`);
      const onde = w.length > 0 ? `WHERE ${w.join(' AND ')}` : '';
      const extras = q.incluirInativos ? ', external_id, (deleted_at IS NOT NULL) AS inativo' : '';
      return executar<{ filial_id: string; produto_id: string; quantidade: number; previsao_chegada_em?: string | null; oc_numero?: string | null; oc_quantidade_escala4?: number | null; external_id?: string | null; inativo?: boolean }>(
        tx,
        `SELECT filial_id, produto_id, ${N('quantidade')}, to_char(previsao_chegada_em, 'YYYY-MM-DD') AS previsao_chegada_em, oc_numero, ${N('oc_quantidade_escala4')}${extras} FROM cadastros.estoque_saldo ${onde} ORDER BY produto_id, filial_id`,
        p,
      );
    },
    // Sem `inativo` no saldo: o evento não expressa saldo apagado, por isso o cursor (diferente das demais entidades) pula `deleted_at`.
    paginaPorCursor: (apos: { filial_id: string; produto_id: string } | null, limite: number) =>
      executar<{ filial_id: string; produto_id: string; quantidade: number }>(
        tx,
        `SELECT filial_id, produto_id, ${N('quantidade')} FROM cadastros.estoque_saldo WHERE deleted_at IS NULL AND ($1::uuid IS NULL OR (produto_id, filial_id) > ($1::uuid, $2::uuid)) ORDER BY produto_id, filial_id LIMIT $3`,
        [apos?.produto_id ?? null, apos?.filial_id ?? null, limite],
      ),
    async saldoParaAtualizar(filialId: string, produtoId: string) {
      await executar(tx, 'INSERT INTO cadastros.estoque_saldo (tenant_id, filial_id, produto_id, quantidade) VALUES (plataforma.tenant_atual(), $1, $2, 0) ON CONFLICT (tenant_id, filial_id, produto_id) DO NOTHING', [filialId, produtoId]);
      const r = await executar<{ quantidade: number }>(tx, `SELECT ${N('quantidade')} FROM cadastros.estoque_saldo WHERE filial_id = $1 AND produto_id = $2 FOR UPDATE`, [filialId, produtoId]);
      return r[0]?.quantidade ?? 0;
    },
    async gravarMovimento(m: MovimentoGravado, saldoNovo: number) {
      const r = await executar<{ id: string }>(
        tx,
        `INSERT INTO cadastros.estoque_movimento (tenant_id, filial_id, produto_id, tipo, quantidade, motivo, usuario_id, external_id, origem_tipo, origem_id)
         VALUES (plataforma.tenant_atual(), $1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
        [m.filial_id, m.produto_id, m.tipo, m.quantidade, m.motivo, m.usuario_id, m.external_id ?? null, m.origem_tipo ?? null, m.origem_id ?? null],
      );
      await executar(
        tx,
        'UPDATE cadastros.estoque_saldo SET quantidade = $3, deleted_at = NULL, external_id = COALESCE(external_id, $4) WHERE filial_id = $1 AND produto_id = $2',
        [m.filial_id, m.produto_id, saldoNovo, m.external_id_saldo ?? null],
      );
      return { id: r[0]?.id as string };
    },
    async ligarSaldo(filialId: string, produtoId: string, externalId: string | null) {
      await executar(
        tx,
        'UPDATE cadastros.estoque_saldo SET deleted_at = NULL, external_id = COALESCE(external_id, $3) WHERE filial_id = $1 AND produto_id = $2',
        [filialId, produtoId, externalId],
      );
    },
    async movimentoPorExternalId(ext: string) {
      const r = await executar<{ id: string }>(tx, 'SELECT id FROM cadastros.estoque_movimento WHERE external_id = $1', [ext]);
      return r[0] ?? null;
    },
  };

  const colunasVendedor = ['codigo', 'nome', 'filial_id', 'usuario_id'];
  const vendedoresBase = simples('cadastros.vendedor', colunasVendedor, ['codigo', 'nome'], [], { filial: true });
  const vendedores = Object.assign(vendedoresBase, {
    async porUsuario(usuarioId: string) {
      const l = await executar(tx, `SELECT ${selecionar({ colunas: colunasVendedor })} FROM cadastros.vendedor WHERE usuario_id = $1 OR id = $1 ORDER BY (deleted_at IS NULL) DESC, created_at LIMIT 1`, [usuarioId]);
      return (l[0] ?? null) as unknown;
    },
    async usuariosDosVendedores(ids: readonly string[]) {
      if (ids.length === 0) return new Map<string, string>();
      const l = await executar<{ id: string; usuario_id: string }>(tx, 'SELECT id, usuario_id FROM cadastros.vendedor WHERE id = ANY($1::uuid[])', [[...ids]]);
      return new Map(l.map((r) => [r.id, r.usuario_id]));
    },
    async vendedoresDosUsuarios(ids: readonly string[], opcoes?: { soAtivos?: boolean }) {
      if (ids.length === 0) return new Map<string, string>();
      const l = await executar<{ id: string; usuario_id: string }>(tx, `SELECT id, usuario_id FROM cadastros.vendedor WHERE usuario_id = ANY($1::uuid[])${opcoes?.soAtivos ? ' AND deleted_at IS NULL' : ''} ORDER BY (deleted_at IS NULL), created_at DESC`, [[...ids]]);
      // o vivo vence: a consulta lista o inativo antes, e o último `set` de cada usuário é o vivo
      return new Map(l.map((r) => [r.usuario_id, r.id]));
    },
    async proximoCodigo() {
      await executar(tx, `SELECT pg_advisory_xact_lock(hashtextextended('cadastros.vendedor.codigo:' || plataforma.tenant_atual()::text, 0))`);
      const [r] = await executar<{ n: string }>(tx, `SELECT (coalesce(max(codigo::numeric) FILTER (WHERE codigo ~ '^[0-9]{1,17}$'), 0) + 1)::text AS n FROM cadastros.vendedor`);
      return r?.n ?? '1';
    },
    async inserirDaProjecao(d: { id: string; codigo: string; nome: string; filial_id: string; external_id: string | null }) {
      await executar(
        tx,
        'INSERT INTO cadastros.vendedor (id, tenant_id, codigo, nome, filial_id, usuario_id, external_id) VALUES ($1, plataforma.tenant_atual(), $2, $3, $4, $1, $5)',
        [d.id, d.codigo, d.nome, d.filial_id, d.external_id],
      );
      return (await vendedoresBase.obter(d.id)) as unknown;
    },
  });

  const lerConsulta = (l: Dict): ConsultaGravada => l as unknown as ConsultaGravada;
  const consultaExterna = {
    async obter(tipo: TipoConsulta, chave: string) {
      const r = await executar(tx, 'SELECT tipo, chave, resposta, fonte, consultado_em, expira_em, external_id FROM cadastros.consulta_externa WHERE tipo = $1 AND chave = $2 AND deleted_at IS NULL', [tipo, chave]);
      return r[0] ? lerConsulta(r[0]) : null;
    },
    async porExternalId(tipo: TipoConsulta, ext: string) {
      const r = await executar(tx, 'SELECT tipo, chave, resposta, fonte, consultado_em, expira_em, external_id FROM cadastros.consulta_externa WHERE tipo = $1 AND external_id = $2 AND deleted_at IS NULL', [tipo, ext]);
      return r[0] ? lerConsulta(r[0]) : null;
    },
    async gravar(c: ConsultaGravada) {
      await executar(
        tx,
        `INSERT INTO cadastros.consulta_externa (tenant_id, tipo, chave, resposta, fonte, consultado_em, expira_em, external_id)
         VALUES (plataforma.tenant_atual(), $1, $2, $3::jsonb, $4, $5, $6, $7)
         ON CONFLICT (tenant_id, tipo, chave) DO UPDATE
           SET resposta = EXCLUDED.resposta, fonte = EXCLUDED.fonte, consultado_em = EXCLUDED.consultado_em,
               expira_em = EXCLUDED.expira_em, external_id = EXCLUDED.external_id, deleted_at = NULL`,
        [c.tipo, c.chave, JSON.stringify(c.resposta), c.fonte, c.consultado_em, c.expira_em, c.external_id],
      );
    },
  };

  const parametros: Repositorios['parametros'] = {
    async ler(secao) {
      const l = await executar<{ campo: string; valor: unknown }>(
        tx, `SELECT split_part(chave, '.', 2) AS campo, valor FROM cadastros.parametro WHERE split_part(chave, '.', 1) = $1 AND deleted_at IS NULL`, [secao],
      );
      return Object.fromEntries(l.map((x) => [x.campo, x.valor]));
    },
    async gravar(secao, campo, valor) {
      await executar(
        tx,
        `INSERT INTO cadastros.parametro (tenant_id, chave, valor) VALUES (plataforma.tenant_atual(), $1, $2::jsonb)
         ON CONFLICT (tenant_id, chave) WHERE deleted_at IS NULL DO UPDATE SET valor = EXCLUDED.valor, updated_at = now()`,
        [`${secao}.${campo}`, JSON.stringify(valor)],
      );
    },
  };

  return {
    parametros,
    filiais: Object.assign(tabela(mapaFilial), {
      async padrao() {
        const r = await executar(tx, `SELECT ${selecionar(mapaFilial)} FROM cadastros.filial WHERE padrao AND deleted_at IS NULL`);
        return r[0] ? mapaFilial.deLinha(r[0]) : null;
      },
    }),
    clientes: new RepoClientesSql(tx),
    produtos,
    catalogo: catalogoSql(tx),
    tabelasPreco: tabelasPreco as unknown as Repositorios['tabelasPreco'],
    estoque,
    condicoesPagamento: condicoesPagamentoRepo,
    vendedores: vendedores as unknown as Repositorios['vendedores'],
    carteira: carteiraSql(tx),
    consultaExterna,
    oficiais: oficiaisSql(tx),
    carga: cargaSql(tx),
    substituicao: substituicaoSql(tx),
    chaves: chavesSql(tx),
    async situacaoLicencas(): Promise<SituacaoLicencasTenant | null> {
      const linhas = await executar<SituacaoLicencasTenant>(
        tx,
        'SELECT teste_vencido, usuarios_contratados, usuarios_em_uso, filiais_emissoras_contratadas, filiais_emissoras_em_uso FROM plataforma.licencas_do_tenant()',
      );
      return linhas[0] ?? null;
    },
  };
}

const TABELAS_CHAVE: Record<TabelaChave, string> = {
  catalogo_no: 'cadastros.catalogo_no',
  cliente: 'cadastros.cliente', vendedor: 'cadastros.vendedor', filial: 'cadastros.filial', produto: 'cadastros.produto',
  condicao_pagamento: 'cadastros.condicao_pagamento', cliente_endereco: 'cadastros.cliente_endereco',
  tabela_preco: 'cadastros.tabela_preco', produto_unidade: 'cadastros.produto_unidade', tabela_preco_item: 'cadastros.tabela_preco_item',
};

/** Chaves em lote (ADR 0010): `tenant_id` explícito além da RLS; sem filtro de `deleted_at` (o inativo também resolve). */
function chavesSql(tx: Transacao): RepoChaves {
  return {
    async idsPorExternalId(t, externalIds, soAtivos = false) {
      if (externalIds.length === 0) return new Map();
      const l = await executar<{ id: string; external_id: string }>(
        tx, `SELECT id, external_id FROM ${TABELAS_CHAVE[t]} WHERE tenant_id = plataforma.tenant_atual() AND external_id = ANY($1::text[])${soAtivos ? ' AND deleted_at IS NULL' : ''}`, [[...externalIds]],
      );
      return new Map(l.map((x) => [x.external_id, x.id]));
    },
    async idsSemExternalId(t, ids) {
      if (ids.length === 0) return new Set();
      const l = await executar<{ id: string }>(
        tx, `SELECT id FROM ${TABELAS_CHAVE[t]} WHERE tenant_id = plataforma.tenant_atual() AND id = ANY($1::uuid[]) AND external_id IS NULL`, [[...ids]],
      );
      return new Set(l.map((x) => x.id));
    },
    async existeId(t, id) {
      const l = await executar(tx, `SELECT 1 FROM ${TABELAS_CHAVE[t]} WHERE tenant_id = plataforma.tenant_atual() AND id = $1::uuid LIMIT 1`, [id]);
      return l.length > 0;
    },
  };
}

const FILHAS: Record<TabelaFilha, { tabela: string; pai: string; colunas: readonly string[]; numericas: readonly string[] }> = {
  produto_unidade: { tabela: 'cadastros.produto_unidade', pai: 'produto_id', colunas: ['unidade', 'ean'], numericas: ['fator'] },
  cliente_endereco: { tabela: 'cadastros.cliente_endereco', pai: 'cliente_id', colunas: ['tipo', ...ENDERECO], numericas: [] },
};

/** SQL da carga de CSV (T-0026): consultas por `external_id` e chave natural e o SAVEPOINT por linha (D7). */
function cargaSql(tx: Transacao): RepoCarga {
  const colunasFilho = (f: (typeof FILHAS)[TabelaFilha]) =>
    ['id', 'external_id', f.pai, '(deleted_at IS NOT NULL) AS inativo', ...f.colunas, ...f.numericas.map(N)].join(', ');
  const paraFilho = (f: (typeof FILHAS)[TabelaFilha], l: Dict): FilhoGravado => ({
    id: l.id as string, pai_id: l[f.pai] as string, external_id: (l.external_id as string | null) ?? null, inativo: l.inativo === true,
    atual: pegar(l, [...f.colunas, ...f.numericas]),
  });
  const colunasItem = `id, external_id, unidade, ${N('preco_centavos')}, desconto_maximo_bp, desconto_herdado, (deleted_at IS NOT NULL) AS inativo`;
  const item = async (onde: string, p: unknown[]) => (await executar<ItemPrecoGravado>(tx, `SELECT ${colunasItem} FROM cadastros.tabela_preco_item WHERE ${onde} LIMIT 1`, p))[0] ?? null;
  return {
    async condicoesDaForma(ext) {
      const l = await executar(tx, `SELECT ${selecionar({ colunas: COLUNAS_CONDICAO })} FROM cadastros.condicao_pagamento WHERE forma_external_id = $1 ORDER BY id`, [ext]);
      return l as unknown as CondicaoPagamento[];
    },
    async condicoesAtivasDeFormaRecusada() {
      const aceitas = Object.keys(CLASSE_FORMA);
      const l = await executar(tx, `SELECT ${selecionar({ colunas: COLUNAS_CONDICAO })} FROM cadastros.condicao_pagamento WHERE deleted_at IS NULL AND NOT (forma_tpag = ANY($1::text[])) ORDER BY id`, [aceitas]);
      return l as unknown as CondicaoPagamento[];
    },
    async condicoesAtivasCartaoSemParcelas() {
      const l = await executar(tx, `SELECT ${selecionar({ colunas: COLUNAS_CONDICAO })} FROM cadastros.condicao_pagamento WHERE deleted_at IS NULL AND forma_tpag = '03' AND parcelas_cartao IS NULL ORDER BY id`, []);
      return l as unknown as CondicaoPagamento[];
    },
    async condicoesAtivasParaAjustePrazoMedio() {
      const l = await executar(tx, `SELECT ${selecionar({ colunas: COLUNAS_CONDICAO })} FROM cadastros.condicao_pagamento WHERE deleted_at IS NULL AND cardinality(prazos_dias) >= 1 ORDER BY id FOR UPDATE`, []); // a regra (nulo ou fora da faixa) é do domain: decidirPrazoMedioGravado
      return l as unknown as CondicaoPagamento[];
    },
    async contarClientesPorPrazoMedio(de, ate) {
      // o papel pode não ter SELECT em cliente (SEM_PERMISSAO_LEITURA): SAVEPOINT próprio e devolve null (contagem indisponível) em vez de derrubar a rotina
      await tx.consultar('SAVEPOINT conta_clientes_prazo');
      try {
        const l = await executar<{ n: string }>(tx, 'SELECT count(*)::text AS n FROM cadastros.cliente WHERE deleted_at IS NULL AND prazo_medio_dias >= $1 AND ($2::int IS NULL OR prazo_medio_dias < $2)', [de, ate]);
        await tx.consultar('RELEASE SAVEPOINT conta_clientes_prazo');
        return Number(l[0]?.n ?? 0);
      } catch (e) {
        await tx.consultar('ROLLBACK TO SAVEPOINT conta_clientes_prazo');
        // só a falta de permissão (SEM_PERMISSAO_LEITURA) é "contagem indisponível"; qualquer outro erro é inesperado e sobe (não vira null em silêncio)
        if ((e as { code?: string }).code !== SEM_PERMISSAO_LEITURA) throw e;
        return null;
      }
    },
    async filhoPorExternalId(t, ext) {
      const f = FILHAS[t];
      const l = await executar(tx, `SELECT ${colunasFilho(f)} FROM ${f.tabela} WHERE external_id = $1 LIMIT 1`, [ext]);
      return l[0] ? paraFilho(f, l[0]) : null;
    },
    async unidadePorChave(produtoId, unidade) {
      const f = FILHAS.produto_unidade;
      const l = await executar(tx, `SELECT ${colunasFilho(f)} FROM ${f.tabela} WHERE produto_id = $1 AND unidade = $2 LIMIT 1`, [produtoId, unidade]);
      return l[0] ? paraFilho(f, l[0]) : null;
    },
    async reativarFilho(t, id) {
      await executar(tx, `UPDATE ${FILHAS[t].tabela} SET deleted_at = NULL WHERE id = $1`, [id]);
    },
    itemPrecoPorExternalId: (ext) => item('external_id = $1', [ext]),
    itemPrecoPorChave: (t, f, p, u) =>
      u
        ? item('tabela_preco_id = $1 AND filial_id = $2 AND produto_id = $3 AND unidade = $4', [t, f, p, u.trim().toUpperCase()])
        : item(
            'tabela_preco_id = $1 AND filial_id = $2 AND produto_id = $3 AND unidade = COALESCE((SELECT upper(unidade_comercial) FROM cadastros.produto WHERE id = $3 LIMIT 1), unidade)',
            [t, f, p],
          ),
    async gravarItemPreco(p) {
      const un = p.unidade ? p.unidade.trim().toUpperCase() : null;
      const r = await executar<PrecoItem>(
        tx,
        `INSERT INTO cadastros.tabela_preco_item (tenant_id, tabela_preco_id, filial_id, produto_id, unidade, preco_centavos, desconto_maximo_bp, desconto_herdado, external_id, deleted_at)
         VALUES (
           plataforma.tenant_atual(), $1, $2, $3,
           COALESCE($9::text, (SELECT upper(unidade_comercial) FROM cadastros.produto WHERE id = $3 LIMIT 1), 'UN'),
           $4, $5, $8, $6, CASE WHEN $7::boolean THEN now() END
         )
         ON CONFLICT (tenant_id, tabela_preco_id, filial_id, produto_id, unidade) DO UPDATE
           SET preco_centavos = EXCLUDED.preco_centavos, desconto_maximo_bp = EXCLUDED.desconto_maximo_bp, desconto_herdado = EXCLUDED.desconto_herdado, external_id = EXCLUDED.external_id,
               deleted_at = CASE WHEN $7::boolean THEN COALESCE(cadastros.tabela_preco_item.deleted_at, now()) END
         RETURNING tabela_preco_id, filial_id, produto_id, unidade, external_id, ${N('preco_centavos')}, desconto_maximo_bp`,
        [p.tabelaId, p.filialId, p.produtoId, p.preco_centavos, p.desconto_maximo_bp, p.externalId, p.inativo, p.desconto_herdado, un],
      );
      return r[0] as PrecoItemComChave;
    },
    async comSavepoint(fn) {
      await tx.consultar('SAVEPOINT carga_linha');
      try {
        const r = await fn();
        await tx.consultar('RELEASE SAVEPOINT carga_linha');
        return r;
      } catch (e) {
        await tx.consultar('ROLLBACK TO SAVEPOINT carga_linha');
        throw e;
      }
    },
    async comSavepointBloco(fn) {
      await tx.consultar('SAVEPOINT carga_bloco');
      try {
        const r = await fn();
        await tx.consultar('RELEASE SAVEPOINT carga_bloco');
        return r;
      } catch (e) {
        await tx.consultar('ROLLBACK TO SAVEPOINT carga_bloco');
        await tx.consultar('RELEASE SAVEPOINT carga_bloco');
        throw e;
      }
    },
    async formaAtivaPorTpag(tpag) {
      const ef = await executar<{ external_id: string; codigo: string; nome: string; tpag: string }>(
        tx,
        `SELECT external_id, codigo, nome, tpag
           FROM cadastros.entrada_forma
          WHERE tpag = $1 AND deleted_at IS NULL AND ativo = true
          ORDER BY created_at, id LIMIT 1`,
        [tpag],
      );
      if (ef[0]) return ef[0];
      const cp = await executar<{ external_id: string; codigo: string | null; nome: string | null; tpag: string }>(
        tx,
        `SELECT forma_external_id AS external_id, forma_codigo AS codigo, forma_nome AS nome, forma_tpag AS tpag
           FROM cadastros.condicao_pagamento
          WHERE forma_tpag = $1 AND forma_external_id IS NOT NULL AND deleted_at IS NULL
          ORDER BY created_at, id LIMIT 1`,
        [tpag],
      );
      if (cp[0]) {
        return {
          external_id: cp[0].external_id,
          codigo: cp[0].codigo ?? '',
          nome: cp[0].nome ?? '',
          tpag: cp[0].tpag,
        };
      }
      return null;
    },
    async descontoDoProduto(produtoId) {
      const r = await executar<{ desconto_maximo_bp: number | null }>(tx, 'SELECT desconto_maximo_bp FROM cadastros.produto WHERE id = $1', [produtoId]);
      return r[0]?.desconto_maximo_bp ?? null;
    },
    async gravarDescontoProduto(produtoId, bp) {
      await executar(tx, 'UPDATE cadastros.produto SET desconto_maximo_bp = $2 WHERE id = $1 AND desconto_maximo_bp IS DISTINCT FROM $2', [produtoId, bp]);
      return executar<PrecoItemComChave>(
        tx,
        `UPDATE cadastros.tabela_preco_item SET desconto_maximo_bp = $2
         WHERE produto_id = $1 AND desconto_herdado AND deleted_at IS NULL AND desconto_maximo_bp IS DISTINCT FROM $2
         RETURNING tabela_preco_id, filial_id, produto_id, unidade, external_id, ${N('preco_centavos')}, desconto_maximo_bp`,
        [produtoId, bp],
      );
    },
  };
}

/** Tabela e coluna-pai de cada cadastro do "Substituir tudo" (RN-CAD-10). */
const SUBSTITUIVEIS: Record<TabelaSubstituivel, { tabela: string; pai: string | null }> = {
  filial: { tabela: 'cadastros.filial', pai: null }, vendedor: { tabela: 'cadastros.vendedor', pai: null },
  condicao_pagamento: { tabela: 'cadastros.condicao_pagamento', pai: null }, produto: { tabela: 'cadastros.produto', pai: null },
  produto_unidade: { tabela: 'cadastros.produto_unidade', pai: 'produto_id' }, cliente: { tabela: 'cadastros.cliente', pai: null },
  cliente_endereco: { tabela: 'cadastros.cliente_endereco', pai: 'cliente_id' }, tabela_preco_item: { tabela: 'cadastros.tabela_preco_item', pai: 'tabela_preco_id' },
};

/** Substituir tudo (RN-CAD-10, T-0058): `tenant_id` explícito além da RLS; a inativação é `deleted_at`, como a D6, e nunca DELETE. */
function substituicaoSql(tx: Transacao): RepoSubstituicao {
  return {
    async existentes(t) {
      const { tabela, pai } = SUBSTITUIVEIS[t];
      const l = await executar<{ id: string; external_id: string | null; inativo: boolean; pai_id: string | null }>(
        tx, `SELECT id, external_id, (deleted_at IS NOT NULL) AS inativo, ${pai ? `${pai}::text` : 'NULL::text'} AS pai_id FROM ${tabela} WHERE tenant_id = plataforma.tenant_atual() ORDER BY id`, [],
      );
      return l.map((x) => ({ id: x.id, external_id: x.external_id ?? null, inativo: x.inativo === true, pai_id: x.pai_id ?? null }));
    },
    async temAtivos(t) {
      const l = await executar(tx, `SELECT 1 FROM ${SUBSTITUIVEIS[t].tabela} WHERE tenant_id = plataforma.tenant_atual() AND deleted_at IS NULL LIMIT 1`, []);
      return l.length > 0;
    },
    async inativarEmLote(t, ids) {
      if (ids.length === 0) return [];
      const l = await executar<{ id: string }>(
        tx, `UPDATE ${SUBSTITUIVEIS[t].tabela} SET deleted_at = now() WHERE tenant_id = plataforma.tenant_atual() AND id = ANY($1::uuid[]) AND deleted_at IS NULL RETURNING id`, [[...ids]],
      );
      return l.map((x) => x.id);
    },
    async itensPreco(ids) {
      if (ids.length === 0) return [];
      return executar<PrecoItemComChave>(
        tx, `SELECT tabela_preco_id, filial_id, produto_id, unidade, external_id, ${N('preco_centavos')}, desconto_maximo_bp FROM cadastros.tabela_preco_item WHERE tenant_id = plataforma.tenant_atual() AND id = ANY($1::uuid[]) ORDER BY id`, [[...ids]],
      );
    },
  };
}

const VIGENTE = (a: string) => `${a}.vigencia_inicio <= $D::date AND (${a}.vigencia_fim IS NULL OR ${a}.vigencia_fim >= $D::date) AND ${a}.deleted_at IS NULL`;

const OFICIAIS: Record<string, { tabela: string; colunas: string; busca: string[]; uf?: string; ufCodigo?: string; municipioCodigo?: string; tipo?: boolean }> = {
  ncm: { tabela: 'cadastros.ncm', colunas: 'codigo, descricao', busca: ['codigo', 'descricao'] },
  cest: { tabela: 'cadastros.cest', colunas: 'codigo, descricao, segmento', busca: ['codigo', 'descricao'] },
  cfop: { tabela: 'cadastros.cfop', colunas: 'codigo, descricao', busca: ['codigo', 'descricao'] },
  cst: { tabela: 'cadastros.cst', colunas: 'tipo, codigo, descricao', busca: ['codigo', 'descricao'], tipo: true },
  ufs: { tabela: 'cadastros.uf', colunas: 'codigo, sigla, nome', busca: ['codigo', 'sigla', 'nome'], uf: 'sigla', ufCodigo: 'codigo' },
  municipios: { tabela: 'cadastros.municipio', colunas: 'codigo, nome, uf', busca: ['codigo', 'nome'], uf: 'uf' },
  bairros: { tabela: 'cadastros.bairro', colunas: 'codigo, nome, municipio_codigo, uf_codigo', busca: ['codigo', 'nome'], ufCodigo: 'uf_codigo', municipioCodigo: 'municipio_codigo' },
  'classificacao-tributaria': { tabela: 'cadastros.classificacao_tributaria', colunas: 'tipo, codigo, cst, nome, descricao, tipo_aliquota', busca: ['codigo', 'nome', 'descricao'], tipo: true },
};

function oficiaisSql(tx: Transacao): RepoOficiais {
  const existe = async (sql: string, p: unknown[], data: string) =>
    (await executar<{ ok: boolean }>(tx, `SELECT EXISTS (${sql.replaceAll('$D', `$${p.length + 1}`)}) AS ok`, [...p, data]))[0]?.ok === true;
  return {
    async listar(tabela, q) {
      const cfg = OFICIAIS[tabela];
      if (!cfg) return { itens: [], proximo_cursor: null };
      const data = q.data ?? new Date().toISOString().slice(0, 10);
      const p: unknown[] = [data];
      const w = [VIGENTE('o').replaceAll('$D', '$1')];
      if (q.busca) w.push(`(${cfg.busca.map((c) => `o.${c} ILIKE $${p.push(`%${q.busca}%`)}`).join(' OR ')})`);
      if (q.uf && cfg.uf) w.push(`o.${cfg.uf} = $${p.push(q.uf)}`);
      if (q.uf_codigo) {
        if (cfg.ufCodigo) w.push(`o.${cfg.ufCodigo} = $${p.push(q.uf_codigo)}`);
        else if (tabela === 'municipios') w.push(`left(o.codigo, 2) = $${p.push(q.uf_codigo)}`);
      }
      if (q.municipio_codigo && cfg.municipioCodigo) w.push(`o.${cfg.municipioCodigo} = $${p.push(q.municipio_codigo)}`);
      if (q.tipo && cfg.tipo) w.push(`o.tipo = $${p.push(q.tipo)}`);
      if (q.cursor) w.push(`(o.codigo, o.id) > (SELECT c.codigo, c.id FROM ${cfg.tabela} c WHERE c.id = $${p.push(q.cursor)})`);
      const linhas = await executar<{ id: string } & Dict>(
        tx,
        `SELECT o.id, ${cfg.colunas.split(', ').map((c) => `o.${c}`).join(', ')}, to_char(o.vigencia_inicio, 'YYYY-MM-DD') AS vigencia_inicio, to_char(o.vigencia_fim, 'YYYY-MM-DD') AS vigencia_fim FROM ${cfg.tabela} o WHERE ${w.join(' AND ')} ORDER BY o.codigo, o.id LIMIT $${p.push(q.limite + 1)}`,
        p,
      );
      return paginar(linhas.map((l) => (typeof l.descricao === 'string' ? { ...l, descricao: limparDescricaoOficial(l.descricao) } : l)), q.limite);
    },
    async listarUfs(data = new Date().toISOString().slice(0, 10)) {
      return executar<{ codigo_uf: string; uf: string; nome: string }>(
        tx,
        `SELECT o.codigo AS codigo_uf, o.sigla AS uf, o.nome FROM cadastros.uf o WHERE ${VIGENTE('o').replaceAll('$D', '$1')} ORDER BY o.sigla`,
        [data],
      );
    },
    async listarMunicipios(filtro, data = new Date().toISOString().slice(0, 10)) {
      const p: unknown[] = [data];
      const w = [VIGENTE('o').replaceAll('$D', '$1')];
      if (filtro.uf) w.push(`o.uf = $${p.push(filtro.uf.toUpperCase())}`);
      if (filtro.codigo_uf) w.push(`left(o.codigo, 2) = $${p.push(filtro.codigo_uf)}`);
      if (filtro.busca) {
        const b = `$${p.push(`%${filtro.busca}%`)}`;
        w.push(`(o.nome ILIKE ${b} OR o.codigo ILIKE ${b})`);
      }
      return executar<{ codigo_municipio: string; nome: string; uf: string; codigo_uf: string }>(
        tx,
        `SELECT o.codigo AS codigo_municipio, o.nome, o.uf, left(o.codigo, 2) AS codigo_uf FROM cadastros.municipio o WHERE ${w.join(' AND ')} ORDER BY o.nome, o.codigo LIMIT 6000`,
        p,
      );
    },
    async listarBairros(codigoMunicipio, busca, data = new Date().toISOString().slice(0, 10)) {
      const p: unknown[] = [data, codigoMunicipio];
      const w = [VIGENTE('o').replaceAll('$D', '$1'), 'o.municipio_codigo = $2'];
      if (busca) {
        const b = `$${p.push(`%${busca}%`)}`;
        w.push(`o.nome ILIKE ${b}`);
      }
      return executar<{ codigo: string; nome: string; codigo_municipio: string; codigo_uf: string }>(
        tx,
        `SELECT o.codigo, o.nome, o.municipio_codigo AS codigo_municipio, o.uf_codigo AS codigo_uf FROM cadastros.bairro o WHERE ${w.join(' AND ')} ORDER BY o.nome, o.codigo LIMIT 2000`,
        p,
      );
    },
    async municipiosDaUf(uf, data) {
      return executar<{ ibge: string; nome: string }>(tx, `SELECT o.codigo AS ibge, o.nome FROM cadastros.municipio o WHERE o.uf = $1 AND ${VIGENTE('o').replaceAll('$D', '$2')}`, [uf, data]);
    },
    async nomesMunicipios(codigos) {
      if (codigos.length === 0) return new Map();
      const l = await executar<{ codigo: string; nome: string }>(tx, 'SELECT DISTINCT ON (codigo) codigo, nome FROM cadastros.municipio WHERE codigo = ANY($1::text[]) ORDER BY codigo, vigencia_inicio DESC NULLS LAST', [[...codigos]]);
      return new Map(l.map((m) => [m.codigo, m.nome]));
    },
    ncmVigente: (ncm, data) => existe(`SELECT 1 FROM cadastros.ncm n WHERE n.codigo = $1 AND ${VIGENTE('n')}`, [ncm], data),
    ncmExigeCest: (ncm, data) =>
      existe(`SELECT 1 FROM cadastros.cest_ncm cn JOIN cadastros.cest c ON c.codigo = cn.cest_codigo WHERE $1 LIKE cn.ncm_prefixo || '%' AND ${VIGENTE('cn')} AND ${VIGENTE('c')}`, [ncm], data),
    cestVigente: (cest, data) => existe(`SELECT 1 FROM cadastros.cest c WHERE c.codigo = $1 AND ${VIGENTE('c')}`, [cest], data),
    cestCombinaComNcm: (cest, ncm, data) =>
      existe(`SELECT 1 FROM cadastros.cest_ncm cn JOIN cadastros.cest c ON c.codigo = cn.cest_codigo WHERE cn.cest_codigo = $1 AND $2 LIKE cn.ncm_prefixo || '%' AND ${VIGENTE('cn')} AND ${VIGENTE('c')}`, [cest, ncm], data),
  };
}
