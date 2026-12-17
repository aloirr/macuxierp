/** Repositórios em memória: dublê das portas para os testes de rota (sem PostgreSQL). Não entra em produção. */
import { randomUUID } from 'node:crypto';
import { ErroApi, paginar, type Pagina } from '@macuxierp/platform-sdk';
import { classeForma, NIVEL_MAXIMO_CATALOGO, type CatalogoNo, type EstoqueConsulta, type PrecoItem, type PrecoItemComChave, type PrecoItemConsulta, type SaldoEstoqueItem } from '../contracts';
import { planejarArvoreCatalogo, PREFIXO_EXTERNAL_ID_ARVORE_CATALOGO, tabelaVigente } from '../domain';
import { erroDeViolacoes } from './util';
import { agregadoPreco } from './uuid';
import { carteiraEmMemoria } from './carteira-memoria';
import type {
  ConsultaGravada, Dependencias, RepoChaves, TabelaChave, TabelaSubstituivel, FiltroLista, MovimentoGravado, PortaCertificados, RepoFilho, RepoSimples, Repositorios, TipoConsulta,
} from './portas';

/** Ordem estável por `id` e `id > cursor`, como o adaptador SQL (`.coord/contratos/listas.md`); devolve `limite + 1` linhas no máximo para `paginar`. */
const depoisDoCursor = <T extends { id: string }>(linhas: readonly T[], cursor?: string): T[] =>
  [...linhas].sort((a, b) => (a.id < b.id ? -1 : 1)).filter((x) => !cursor || x.id > cursor);

type Reg = { id: string; inativo: boolean; external_id?: string | null } & Record<string, unknown>;

export class ColecaoMemoria<E extends { id: string }, D extends Record<string, unknown>> implements RepoSimples<E, D> {
  readonly linhas: Reg[] = [];
  constructor(
    private readonly opcoes: { unicos?: string[]; texto?: string[]; filtros?: Record<string, string>; padrao?: boolean; padroes?: Record<string, unknown> } = {},
  ) {}

  protected criar(dados: D): Reg {
    return { ...this.opcoes.padroes, ...dados, id: (dados as { id?: string }).id ?? randomUUID(), inativo: false } as unknown as Reg;
  }

  async listar(q: FiltroLista): Promise<Pagina<E>> {
    const busca = q.busca?.toLowerCase();
    // T-0150: com `ids` o inativo também volta (a tela rotula a linha mesmo do cadastro desativado)
    let l = this.linhas.filter((x) => q.inativos || q.ids || !x.inativo);
    if (q.ids) l = l.filter((x) => q.ids?.includes(x.id));
    if (busca) l = l.filter((x) => (this.opcoes.texto ?? []).some((c) => String(x[c] ?? '').toLowerCase().includes(busca)));
    if (q.filial_id) l = l.filter((x) => x.filial_id === q.filial_id);
    if (q.vendedor_id) l = l.filter((x) => x.vendedor_id === q.vendedor_id);
    if (q.vendedor_ids) l = l.filter((x) => (typeof x.vendedor_id === 'string' && q.vendedor_ids?.includes(x.vendedor_id)) || (q.incluir_sem_vendedor === true && (x.vendedor_id ?? null) === null));
    const pagina = paginar(depoisDoCursor(l, q.cursor), q.limite);
    return { itens: pagina.itens.map((x) => this.ler(x)), proximo_cursor: pagina.proximo_cursor };
  }
  protected ler(x: Reg): E {
    return structuredClone(x) as unknown as E;
  }
  async obter(id: string) {
    const x = this.linhas.find((l) => l.id === id);
    return x ? this.ler(x) : null;
  }
  async porExternalId(ext: string) {
    const x = this.linhas.find((l) => l.external_id === ext);
    return x ? this.ler(x) : null;
  }
  async porCampo(campo: string, valor: string) {
    const x = this.linhas.find((l) => l[campo] === valor);
    return x ? this.ler(x) : null;
  }
  async reativar(id: string): Promise<E | null> {
    const x = this.linhas.find((l) => l.id === id);
    if (!x) return null;
    x.inativo = false;
    return this.ler(x);
  }
  protected conferirUnico(novo: Record<string, unknown>, ignorar?: string): void {
    for (const campo of this.opcoes.unicos ?? []) {
      if (this.linhas.some((l) => l.id !== ignorar && !l.inativo && l[campo] === novo[campo])) throw new ErroApi(409, 'CONFLITO', `${campo} já cadastrado`);
    }
  }
  async inserir(dados: D): Promise<E> {
    this.conferirUnico(dados);
    const x = this.criar(dados);
    this.linhas.push(x);
    return this.ler(x);
  }
  async atualizar(id: string, parcial: Partial<D>): Promise<E | null> {
    const x = this.linhas.find((l) => l.id === id);
    if (!x) return null;
    this.conferirUnico({ ...x, ...parcial }, id);
    Object.assign(x, parcial);
    return this.ler(x);
  }
  async inativar(id: string): Promise<E | null> {
    const x = this.linhas.find((l) => l.id === id);
    if (!x) return null;
    x.inativo = true;
    return this.ler(x);
  }
  async paginaPorCursor(apos: string | null, limite: number): Promise<E[]> {
    return this.linhas.filter((l) => apos === null || l.id > apos).sort((a, b) => (a.id < b.id ? -1 : 1)).slice(0, limite).map((x) => this.ler(x));
  }
  async idsAtivos(ids: readonly string[]): Promise<Set<string>> {
    return new Set(this.linhas.filter((l) => !l.inativo && ids.includes(l.id)).map((l) => l.id));
  }
  async desmarcarPadrao(exceto: string | null): Promise<void> {
    for (const l of this.linhas) if (l.id !== exceto) l.padrao = false;
  }
}

export class FilhosMemoria<E extends { id: string }, D extends Record<string, unknown>> implements RepoFilho<E, D> {
  readonly linhas: (Reg & { pai: string })[] = [];
  async listar(paiId: string) {
    return this.linhas.filter((l) => l.pai === paiId && !l.inativo).map((l) => structuredClone(l) as unknown as E);
  }
  async obter(paiId: string, id: string) {
    const l = this.linhas.find((x) => x.pai === paiId && x.id === id && !x.inativo);
    return l ? (structuredClone(l) as unknown as E) : null;
  }
  async inserir(paiId: string, dados: D) {
    const l = { ...dados, id: randomUUID(), pai: paiId, inativo: false } as unknown as Reg & { pai: string };
    this.linhas.push(l);
    return structuredClone(l) as unknown as E;
  }
  async atualizar(paiId: string, id: string, parcial: Partial<D>) {
    const l = this.linhas.find((x) => x.pai === paiId && x.id === id);
    if (!l) return null;
    Object.assign(l, parcial);
    return structuredClone(l) as unknown as E;
  }
  async inativar(paiId: string, id: string) {
    const l = this.linhas.find((x) => x.pai === paiId && x.id === id);
    if (!l) return null;
    l.inativo = true;
    return structuredClone(l) as unknown as E;
  }
}

export function repositoriosEmMemoria() {
  const enderecos = new FilhosMemoria<never, never>();
  const contatos = new FilhosMemoria<never, never>();
  const unidades = new FilhosMemoria<never, never>();

  /** Cliente em memória: o endereço mora na coleção filha e volta junto do cadastro. */
  class ClientesMemoria extends ColecaoMemoria<{ id: string }, Record<string, unknown>> {
    protected override ler(x: Reg) {
      return { ...super.ler(x), enderecos: enderecos.linhas.filter((e) => e.pai === x.id && !e.inativo).map((e) => structuredClone(e)) } as { id: string };
    }
    override async inserir(dados: Record<string, unknown>) {
      const { enderecos: ends, ...resto } = dados as { enderecos: Record<string, unknown>[] } & Record<string, unknown>;
      const c = await super.inserir(resto);
      for (const e of ends) {
        const mun = String(e.codigo_municipio ?? e.municipio_ibge ?? '');
        const codUf = String(e.codigo_uf ?? (mun.length === 7 ? mun.slice(0, 2) : ''));
        await enderecos.inserir(c.id, { ...e, ...(mun ? { municipio_ibge: mun, codigo_municipio: mun } : {}), ...(codUf ? { codigo_uf: codUf } : {}) } as never);
      }
      return (await this.obter(c.id)) as { id: string };
    }
    override async atualizar(id: string, parcial: Record<string, unknown>) {
      const { enderecos: ends, ...resto } = parcial as { enderecos?: Record<string, unknown>[] } & Record<string, unknown>;
      const c = await super.atualizar(id, resto);
      if (!c) return null;
      if (Array.isArray(ends)) {
        const atuais = await enderecos.listar(id) as ({ id: string; tipo: string } & Record<string, unknown>)[];
        const porTipo = new Map(atuais.map((e) => [e.tipo, e]));
        const enviados = new Set<string>();
        for (const e of ends) {
          const tipo = String(e.tipo ?? 'principal');
          enviados.add(tipo);
          const mun = String(e.codigo_municipio ?? e.municipio_ibge ?? '');
          const codUf = String(e.codigo_uf ?? (mun.length === 7 ? mun.slice(0, 2) : ''));
          const norm = { ...e, tipo, ...(mun ? { municipio_ibge: mun, codigo_municipio: mun } : {}), ...(codUf ? { codigo_uf: codUf } : {}) };
          const existente = porTipo.get(tipo);
          if (existente) await enderecos.atualizar(id, existente.id, norm as never);
          else await enderecos.inserir(id, norm as never);
        }
        for (const antigo of atuais) {
          if (antigo.tipo !== 'principal' && !enviados.has(antigo.tipo)) {
            await enderecos.inativar(id, antigo.id);
          }
        }
        return (await this.obter(id)) as { id: string };
      }
      return c;
    }
  }
  const baseCliente = new ClientesMemoria({ unicos: ['documento'], texto: ['razao_social', 'documento'] });

  const clientesRepo = Object.assign(baseCliente, {
    enderecos,
    contatos,
    async principalParaNota(clienteId: string) {
      const p = enderecos.linhas.filter((e) => e.pai === clienteId && e.tipo === 'principal');
      const e = p.find((x) => !x.inativo) ?? p[p.length - 1];
      return e ? (structuredClone(e) as never) : null;
    },
    async porIds(ids: readonly string[]) {
      const achados = await Promise.all(baseCliente.linhas.filter((l) => ids.includes(l.id)).sort((a, b) => (a.id < b.id ? -1 : 1)).map((l) => baseCliente.obter(l.id)));
      return achados as never[];
    },
  });
  const produtosBase = new ColecaoMemoria<{ id: string }, Record<string, unknown>>({ unicos: ['codigo'], texto: ['descricao', 'codigo'], padroes: { producao_propria: false } });
  const produtos = Object.assign(produtosBase, {
    unidades,
    async porIds(ids: readonly string[]) {
      return produtosBase.linhas.filter((l) => ids.includes(l.id)).map((l) => structuredClone(l) as unknown as { id: string });
    },
    async unidadesDe(ids: readonly string[]) {
      return unidades.linhas.filter((u) => ids.includes(u.pai as string) && !u.inativo).map((u) => ({ produto_id: u.pai as string, unidade: u.unidade as string, fator: u.fator as number }));
    },
  });
  const colecaoFiliais = new ColecaoMemoria<{ id: string }, Record<string, unknown>>({ unicos: ['cnpj'], texto: ['razao_social', 'nome_fantasia', 'cnpj', 'external_id'], padroes: { industrial_ipi: false, regime_pis_cofins: null } });
  const inserirFilial = colecaoFiliais.inserir.bind(colecaoFiliais);
  const atualizarFilial = colecaoFiliais.atualizar.bind(colecaoFiliais);
  /** T-0096: a filial não tem coluna de localização (0061 só no cliente_endereco); a memória descarta como o SQL. */
  const semLocalizacao = <T extends Record<string, unknown>>(d: T): T => {
    const { endereco, ...resto } = d;
    if (!endereco || typeof endereco !== 'object') return d;
    const { latitude: _la, longitude: _lo, codigo_uf: _cuf, codigo_municipio: _cmun, municipio: _m, ...fisico } = endereco as Record<string, unknown>;
    return { ...resto, endereco: fisico } as unknown as T;
  };
  const filiais = Object.assign(colecaoFiliais, {
    inserir: (d: Record<string, unknown>) => inserirFilial(semLocalizacao(d)),
    atualizar: (id: string, p: Partial<Record<string, unknown>>) => atualizarFilial(id, semLocalizacao(p)),
    async padrao() {
      const f = filiais.linhas.find((l) => l.padrao === true && !l.inativo);
      return f ? (structuredClone(f) as unknown as { id: string }) : null;
    },
  });
  const itensPreco: (PrecoItem & { alterado?: boolean })[] = [];
  const unidadeBaseDoProduto = (produtoId: string): string => {
    const prod = produtos.linhas.find((p) => p.id === produtoId);
    return typeof prod?.unidade_comercial === 'string' && prod.unidade_comercial.trim() !== ''
      ? prod.unidade_comercial.trim().toUpperCase()
      : 'UN';
  };
  const normUn = (u: string | undefined, produtoId: string): string => (u && u.trim() !== '' ? u.trim().toUpperCase() : unidadeBaseDoProduto(produtoId));
  /** RN-CAD-11: itens cujo desconto veio do produto (o PUT de itens os tira daqui). */
  const herdados = new WeakSet<object>();
  const tabelasPreco = Object.assign(new ColecaoMemoria<{ id: string }, Record<string, unknown>>({ texto: ['nome'] }), {
    itensPreco,
    async itens(tabelaId: string, q: PrecoItemConsulta): Promise<Pagina<PrecoItem & { id: string }>> {
      const l = itensPreco
        .filter((i) => i.tabela_preco_id === tabelaId && (!q.filial_id || i.filial_id === q.filial_id) && (!q.produto_id || i.produto_id === q.produto_id) && (!q.unidade || normUn(i.unidade, i.produto_id) === q.unidade.trim().toUpperCase()))
        .map((i) => ({
          ...i,
          unidade: normUn(i.unidade, i.produto_id),
          id: agregadoPreco(i.tabela_preco_id, i.filial_id, `${i.produto_id}|${normUn(i.unidade, i.produto_id)}`),
        }));
      return paginar(depoisDoCursor(l, q.cursor), q.limite);
    },
    async itensDosProdutos(tabelaId: string, produtoIds: readonly string[], filialIds: readonly string[]) {
      return itensPreco
        .filter((i) => i.tabela_preco_id === tabelaId && produtoIds.includes(i.produto_id) && filialIds.includes(i.filial_id))
        .map((i) => ({ ...i, unidade: normUn(i.unidade, i.produto_id) }));
    },
    async padrao() {
      const t = tabelasPreco.linhas.find((l) => l.padrao === true && !l.inativo);
      return t ? (structuredClone(t) as unknown as { id: string }) : null;
    },
    async padraoEm(data: string) {
      const t = tabelasPreco.linhas.find((l) => l.padrao === true && tabelaVigente({ vigencia_inicio: String(l.vigencia_inicio), vigencia_fim: l.vigencia_fim == null ? null : String(l.vigencia_fim), inativa: l.inativo === true }, data));
      return t ? (structuredClone(t) as unknown as { id: string }) : null;
    },
    async gravarLote(tabelaId: string, itens: readonly Omit<PrecoItem, 'tabela_preco_id'>[]) {
      const mudou: PrecoItem[] = [];
      for (const i of itens) {
        const u = normUn(i.unidade, i.produto_id);
        const atual = itensPreco.find((x) => x.tabela_preco_id === tabelaId && x.filial_id === i.filial_id && x.produto_id === i.produto_id && normUn(x.unidade, x.produto_id) === u);
        if (!atual) {
          const novo = { ...i, unidade: u, tabela_preco_id: tabelaId };
          itensPreco.push(novo);
          mudou.push(novo);
        } else if (atual.preco_centavos !== i.preco_centavos || atual.desconto_maximo_bp !== i.desconto_maximo_bp || herdados.has(atual)) {
          herdados.delete(atual);
          Object.assign(atual, { ...i, unidade: u });
          mudou.push({ ...atual });
        }
      }
      return mudou;
    },
  });
  const saldos = new Map<string, number>();
  const saldosInativos = new Set<string>();
  const saldosExternalId = new Map<string, string | null>();
  const idsSaldo = new Map<string, string>();
  const movimentos: MovimentoGravado[] = [];
  const repoEstoque = {
    movimentos,
    async saldos(q: { filial_id?: string; produto_id?: string; incluirInativos?: boolean }) {
      return [...saldos]
        .filter(([k]) => q.incluirInativos || !saldosInativos.has(k))
        .map(([k, quantidade]) => ({
          filial_id: k.split('|')[0] as string,
          produto_id: k.split('|')[1] as string,
          quantidade,
          ...(q.incluirInativos ? { external_id: saldosExternalId.get(k) ?? null, inativo: saldosInativos.has(k) } : {}),
        }))
        .filter((s) => (!q.filial_id || s.filial_id === q.filial_id) && (!q.produto_id || s.produto_id === q.produto_id));
    },
    async saldosDe(filialId: string, produtoIds: readonly string[]) {
      return (await repoEstoque.saldos({ filial_id: filialId })).filter((s) => produtoIds.includes(s.produto_id));
    },
    async listar(q: EstoqueConsulta): Promise<Pagina<SaldoEstoqueItem>> {
      const busca = q.busca?.toLowerCase();
      const casa = (linhas: readonly Reg[], campos: string[], id: string) =>
        linhas.some((x) => x.id === id && campos.some((c) => String(x[c] ?? '').toLowerCase().includes(busca as string)));
      let l = (await repoEstoque.saldos(q)).map((s) => {
        const k = `${s.filial_id}|${s.produto_id}`;
        if (!idsSaldo.has(k)) idsSaldo.set(k, randomUUID());
        const pr = produtos.linhas.find((x) => x.id === s.produto_id);
        const fi = filiais.linhas.find((x) => x.id === s.filial_id);
        const fantasia = String(fi?.nome_fantasia ?? '').trim();
        return {
          ...s,
          id: idsSaldo.get(k) as string,
          ...(pr ? { produto_codigo: String(pr.codigo), produto_descricao: String(pr.descricao) } : {}),
          ...(fi ? { filial_nome: fantasia || String(fi.razao_social) } : {}),
        };
      });
      if (busca) l = l.filter((s) => casa(produtos.linhas, ['codigo', 'descricao'], s.produto_id) || casa(filiais.linhas, ['razao_social', 'nome_fantasia'], s.filial_id));
      return paginar(depoisDoCursor(l, q.cursor), q.limite);
    },
    async paginaPorCursor(apos: { filial_id: string; produto_id: string } | null, limite: number) {
      const todos = (await repoEstoque.saldos({})).sort((a, b) => (`${a.produto_id}|${a.filial_id}` < `${b.produto_id}|${b.filial_id}` ? -1 : 1));
      const chave = apos ? `${apos.produto_id}|${apos.filial_id}` : null;
      return todos.filter((s) => chave === null || `${s.produto_id}|${s.filial_id}` > chave).slice(0, limite);
    },
    async saldoParaAtualizar(f: string, p: string) {
      return saldos.get(`${f}|${p}`) ?? 0;
    },
    async gravarMovimento(m: MovimentoGravado, saldoNovo: number) {
      const k = `${m.filial_id}|${m.produto_id}`;
      saldos.set(k, saldoNovo);
      saldosInativos.delete(k);
      if (!saldosExternalId.has(k) && m.external_id_saldo != null) saldosExternalId.set(k, m.external_id_saldo);
      movimentos.push(m);
      return { id: randomUUID() };
    },
    async ligarSaldo(f: string, p: string, ext: string | null) {
      const k = `${f}|${p}`;
      if (!saldos.has(k)) saldos.set(k, 0);
      saldosInativos.delete(k);
      if (!saldosExternalId.has(k) && ext !== null) saldosExternalId.set(k, ext);
    },
    async movimentoPorExternalId(ext: string) {
      const m = movimentos.find((x) => x.external_id === ext);
      return m ? { id: ext } : null;
    },
  };
  const condicoesPagamento = new ColecaoMemoria<{ id: string }, Record<string, unknown>>({ unicos: ['codigo'], texto: ['descricao', 'codigo'] });
  const vendedores = Object.assign(new ColecaoMemoria<{ id: string }, Record<string, unknown>>({ unicos: ['codigo'], texto: ['nome', 'codigo'] }), {
    async porUsuario(usuarioId: string) {
      const l = vendedores.linhas.filter((v) => v.usuario_id === usuarioId || v.id === usuarioId);
      const v = l.find((x) => !x.inativo) ?? l[0];
      return v ? (structuredClone(v) as unknown as { id: string }) : null;
    },
    async usuariosDosVendedores(ids: readonly string[]) {
      return new Map(vendedores.linhas.filter((v) => ids.includes(v.id)).map((v) => [v.id, v.usuario_id as string]));
    },
    async vendedoresDosUsuarios(ids: readonly string[], opcoes?: { soAtivos?: boolean }) {
      return new Map(vendedores.linhas.filter((v) => ids.includes(v.usuario_id as string) && !(opcoes?.soAtivos && v.inativo)).sort((a, b) => Number(b.inativo) - Number(a.inativo)).map((v) => [v.usuario_id as string, v.id]));
    },
    async proximoCodigo() {
      const n = vendedores.linhas.map((v) => (/^\d{1,15}$/.test(String(v.codigo)) ? Number(v.codigo) : 0));
      return String(Math.max(0, ...n) + 1);
    },
    async inserirDaProjecao(d: { id: string; codigo: string; nome: string; filial_id: string; external_id: string | null }) {
      vendedores.linhas.push({ ...d, usuario_id: d.id, inativo: false } as never);
      return structuredClone(vendedores.linhas[vendedores.linhas.length - 1]) as unknown as { id: string };
    },
  });
  const carteira = carteiraEmMemoria(baseCliente.linhas as never, enderecos.linhas as never);
  const consultas: ConsultaGravada[] = [];
  const consultaExterna = {
    consultas,
    async obter(tipo: TipoConsulta, chave: string) {
      return consultas.find((c) => c.tipo === tipo && c.chave === chave) ?? null;
    },
    async porExternalId(tipo: TipoConsulta, ext: string) {
      return consultas.find((c) => c.tipo === tipo && c.external_id === ext) ?? null;
    },
    async gravar(c: ConsultaGravada) {
      const i = consultas.findIndex((x) => x.tipo === c.tipo && x.chave === c.chave);
      if (i >= 0) consultas[i] = c;
      else consultas.push(c);
    },
  };
  const oficiais = {
    ncms: new Set<string>(),
    /** NCM → CESTs válidos para ele. */
    cests: new Map<string, string[]>(),
    todosCests: new Set<string>(),
    /** Municípios vigentes por UF (a carga resolve cidade → IBGE, RN-CAD-03). */
    municipiosPorUf: new Map<string, { ibge: string; nome: string }[]>(),
    ufs: [
      { codigo_uf: '13', uf: 'AM', nome: 'Amazonas' },
      { codigo_uf: '35', uf: 'SP', nome: 'São Paulo' },
    ] as { codigo_uf: string; uf: string; nome: string }[],
    bairrosPorMunicipio: new Map<string, { codigo: string; nome: string; codigo_municipio: string; codigo_uf: string }[]>(),
    async listarUfs() {
      return [...oficiais.ufs];
    },
    async listarMunicipios(filtro: { uf?: string; codigo_uf?: string; busca?: string }) {
      const out: { codigo_municipio: string; nome: string; uf: string; codigo_uf: string }[] = [];
      for (const [uf, lista] of oficiais.municipiosPorUf.entries()) {
        if (filtro.uf && uf !== filtro.uf.toUpperCase()) continue;
        for (const m of lista) {
          const codUf = m.ibge.slice(0, 2);
          if (filtro.codigo_uf && codUf !== filtro.codigo_uf) continue;
          if (filtro.busca && !m.nome.toLowerCase().includes(filtro.busca.toLowerCase()) && !m.ibge.includes(filtro.busca)) continue;
          out.push({ codigo_municipio: m.ibge, nome: m.nome, uf, codigo_uf: codUf });
        }
      }
      return out.sort((a, b) => a.nome.localeCompare(b.nome));
    },
    async listarBairros(codigoMunicipio: string, busca?: string) {
      const lista = oficiais.bairrosPorMunicipio.get(codigoMunicipio) ?? [];
      if (!busca) return [...lista];
      const t = busca.toLowerCase();
      return lista.filter((b) => b.nome.toLowerCase().includes(t));
    },
    async municipiosDaUf(uf: string) {
      return oficiais.municipiosPorUf.get(uf) ?? [];
    },
    /** código IBGE → nome. */
    municipios: new Map<string, string>(),
    async nomesMunicipios(codigos: readonly string[]) {
      return new Map(codigos.filter((c) => oficiais.municipios.has(c)).map((c) => [c, oficiais.municipios.get(c) as string]));
    },
    async listar() {
      return { itens: [], proximo_cursor: null };
    },
    async ncmVigente(ncm: string) {
      return oficiais.ncms.has(ncm);
    },
    async ncmExigeCest(ncm: string) {
      return (oficiais.cests.get(ncm) ?? []).length > 0;
    },
    async cestVigente(cest: string) {
      return oficiais.todosCests.has(cest);
    },
    async cestCombinaComNcm(cest: string, ncm: string) {
      return (oficiais.cests.get(ncm) ?? []).includes(cest);
    },
  };
  type Item = PrecoItem & { id: string; external_id: string | null; inativo: boolean };
  const itemDe = (i: Item) => ({ id: i.id, external_id: i.external_id, unidade: i.unidade, preco_centavos: i.preco_centavos, desconto_maximo_bp: i.desconto_maximo_bp, desconto_herdado: herdados.has(i), inativo: i.inativo });
  const filhasMem = { produto_unidade: { col: unidades, pai: 'produto_id' }, cliente_endereco: { col: enderecos, pai: 'cliente_id' } } as const;
  const carga = {
    falharProxima: null as null | (() => Error),
    async condicoesDaForma(ext: string) {
      return condicoesPagamento.linhas.filter((l) => l.forma_external_id === ext).map((l) => structuredClone(l) as never);
    },
    async condicoesAtivasDeFormaRecusada() {
      return condicoesPagamento.linhas.filter((l) => !l.inativo && classeForma(String(l.forma_tpag)) === null).map((l) => structuredClone(l) as never);
    },
    async condicoesAtivasCartaoSemParcelas() {
      return condicoesPagamento.linhas.filter((l) => !l.inativo && l.forma_tpag === '03' && (l.parcelas_cartao ?? null) === null).map((l) => structuredClone(l) as never);
    },
    async condicoesAtivasParaAjustePrazoMedio() {
      return condicoesPagamento.linhas.filter((l) => !l.inativo && ((l.prazos_dias as number[] | undefined) ?? []).length >= 1).map((l) => structuredClone(l) as never);
    },
    async contarClientesPorPrazoMedio(de: number, ate: number | null) {
      return clientesRepo.linhas.filter((c) => !c.inativo && typeof c.prazo_medio_dias === 'number' && c.prazo_medio_dias >= de && (ate === null || c.prazo_medio_dias < ate)).length;
    },
    async filhoPorExternalId(t: keyof typeof filhasMem, ext: string) {
      const l = filhasMem[t].col.linhas.find((x) => x.external_id === ext);
      return l ? { id: l.id, pai_id: l.pai, external_id: l.external_id ?? null, inativo: l.inativo, atual: structuredClone(l) } : null;
    },
    async unidadePorChave(produtoId: string, unidade: string) {
      const l = unidades.linhas.find((x) => x.pai === produtoId && x.unidade === unidade);
      return l ? { id: l.id, pai_id: l.pai, external_id: l.external_id ?? null, inativo: l.inativo, atual: structuredClone(l) } : null;
    },
    async reativarFilho(t: keyof typeof filhasMem, id: string) {
      const l = filhasMem[t].col.linhas.find((x) => x.id === id);
      if (l) l.inativo = false;
    },
    async itemPrecoPorExternalId(ext: string) {
      const i = (itensPreco as Item[]).find((x) => x.external_id === ext);
      return i ? itemDe(i) : null;
    },
    async itemPrecoPorChave(t: string, f: string, p: string, u?: string) {
      const alvo = normUn(u, p);
      const i = (itensPreco as Item[]).find((x) => x.tabela_preco_id === t && x.filial_id === f && x.produto_id === p && normUn(x.unidade, p) === alvo);
      return i ? itemDe(i) : null;
    },
    async gravarItemPreco(p: { tabelaId: string; filialId: string; produtoId: string; unidade?: string; preco_centavos: number; desconto_maximo_bp: number; desconto_herdado: boolean; externalId: string; inativo: boolean }) {
      const u = normUn(p.unidade, p.produtoId);
      let i = (itensPreco as Item[]).find((x) => x.tabela_preco_id === p.tabelaId && x.filial_id === p.filialId && x.produto_id === p.produtoId && normUn(x.unidade, p.produtoId) === u);
      if (!i) {
        i = { id: randomUUID(), tabela_preco_id: p.tabelaId, filial_id: p.filialId, produto_id: p.produtoId, unidade: u, preco_centavos: 0, desconto_maximo_bp: 0, external_id: null, inativo: false };
        itensPreco.push(i);
      }
      Object.assign(i, { unidade: u, preco_centavos: p.preco_centavos, desconto_maximo_bp: p.desconto_maximo_bp, external_id: p.externalId, inativo: p.inativo });
      if (p.desconto_herdado) herdados.add(i);
      else herdados.delete(i);
      return { tabela_preco_id: p.tabelaId, filial_id: p.filialId, produto_id: p.produtoId, unidade: u, preco_centavos: p.preco_centavos, desconto_maximo_bp: p.desconto_maximo_bp, external_id: p.externalId };
    },
    /** Sem transação: o dublê só repassa (o rollback de verdade é testado no PostgreSQL). */
    async comSavepoint<T>(fn: () => Promise<T>) {
      return fn();
    },
    async formaAtivaPorTpag(tpag: string) {
      const c = condicoesPagamento.linhas.find((l) => !l.inativo && l.forma_tpag === tpag && typeof l.forma_external_id === 'string' && l.forma_external_id.length > 0);
      if (!c || typeof c.forma_external_id !== 'string') return null;
      return {
        external_id: c.forma_external_id,
        codigo: typeof c.forma_codigo === 'string' ? c.forma_codigo : '',
        nome: typeof c.forma_nome === 'string' ? c.forma_nome : '',
        tpag: String(c.forma_tpag),
      };
    },
    async descontoDoProduto(produtoId: string) {
      const v = produtos.linhas.find((x) => x.id === produtoId)?.desconto_maximo_bp;
      return typeof v === 'number' ? v : null;
    },
    async gravarDescontoProduto(produtoId: string, bp: number) {
      const prod = produtos.linhas.find((x) => x.id === produtoId);
      if (prod) prod.desconto_maximo_bp = bp;
      const mudados: PrecoItemComChave[] = [];
      for (const i of itensPreco as Item[]) {
        if (i.produto_id !== produtoId || !herdados.has(i) || i.inativo || i.desconto_maximo_bp === bp) continue;
        i.desconto_maximo_bp = bp;
        mudados.push({ tabela_preco_id: i.tabela_preco_id, filial_id: i.filial_id, produto_id: i.produto_id, preco_centavos: i.preco_centavos, desconto_maximo_bp: bp, external_id: i.external_id });
      }
      return mudados;
    },
  };
  /** Árvore do catálogo (T-0146) e o "oferece junto" ligado ao chegar o produto (dublê do `RepoProdutosSql`). */
  /** RN-CAD-18: código único entre irmãos (mesmo `pai_id`, raízes entre si), só entre os não excluídos. */
  class ColecaoCatalogo extends ColecaoMemoria<{ id: string }, Record<string, unknown>> {
    irmao(paiId: unknown, codigo: unknown, ignorar?: string) {
      return this.linhas.find((l) => l.id !== ignorar && !l.excluido && (l.pai_id ?? null) === (paiId ?? null) && l.codigo === codigo);
    }
    protected override conferirUnico(novo: Record<string, unknown>, ignorar?: string): void {
      if (this.irmao(novo.pai_id, novo.codigo, ignorar)) throw new ErroApi(409, 'CONFLITO', 'codigo já cadastrado');
    }
  }
  const catalogoBase = new ColecaoCatalogo();
  const catalogo = Object.assign(catalogoBase, {
    async listar() {
      return [...catalogoBase.linhas].filter((n) => !n.excluido).sort((a, b) => Number(a.nivel) - Number(b.nivel) || Number(a.ordem ?? 0) - Number(b.ordem ?? 0))
        .map((n) => ({ ...structuredClone(n), produtos: produtos.linhas.filter((p) => p.catalogo_no_id === n.id && !p.inativo).length }));
    },
    async porPaiECodigo(paiId: string | null, c: string) { const x = catalogoBase.irmao(paiId, c); return x ? structuredClone(x) : null; },
    async mover(id: string, paiId: string | null, delta: number) {
      const mesmo = catalogoBase.linhas.find((n) => n.id === id);
      if (mesmo && catalogoBase.irmao(paiId, mesmo.codigo, id)) throw new ErroApi(409, 'CONFLITO', 'codigo já cadastrado');
      const ids = new Set([id]);
      for (let mudou = true; mudou;) { mudou = false; for (const n of catalogoBase.linhas) if (n.pai_id && ids.has(n.pai_id as string) && !ids.has(n.id)) { ids.add(n.id); mudou = true; } }
      for (const n of catalogoBase.linhas) if (ids.has(n.id)) { n.nivel = Number(n.nivel) + delta; if (n.id === id) n.pai_id = paiId; }
    },
    async definirAtivo(id: string, ativo: boolean) { const n = catalogoBase.linhas.find((x) => x.id === id); if (n) n.inativo = !ativo; return n ? structuredClone(n) : null; },
    async excluir(id: string) { const n = catalogoBase.linhas.find((x) => x.id === id); if (n) n.excluido = true; },
    async temFilhos(id: string) { return catalogoBase.linhas.some((n) => n.pai_id === id && !n.excluido); },
    async contarProdutos(id: string) { return produtos.linhas.filter((p) => p.catalogo_no_id === id && !p.inativo).length; },
    async cadeia(id: string) {
      const out: unknown[] = [];
      for (let n = catalogoBase.linhas.find((x) => x.id === id && !x.excluido); n && out.length < 9; n = catalogoBase.linhas.find((x) => x.id === n?.pai_id && !x.excluido)) out.push(structuredClone(n));
      return out;
    },
    async paginaPorCursor(apos: string | null, limite: number) {
      return catalogoBase.linhas
        .filter((n) => !n.excluido && (apos === null || n.id > apos))
        .sort((a, b) => (a.id < b.id ? -1 : 1))
        .slice(0, limite)
        .map((n) => structuredClone(n) as unknown as CatalogoNo);
    },
    async garantirArvore(segmentos: readonly string[]) {
      const plano = planejarArvoreCatalogo(segmentos);
      if (!plano.ok) throw erroDeViolacoes(plano.violacoes);
      if (plano.nos.length === 0) return null;

      let paiId: string | null = null;
      for (const no of plano.nos) {
        const porExt = catalogoBase.linhas.find((n) => !n.excluido && n.external_id === no.external_id);
        if (porExt) {
          porExt.inativo = false;
          porExt.nome = no.nome;
          paiId = porExt.id;
          continue;
        }
        const ativo = catalogoBase.irmao(paiId, no.codigo);
        if (ativo) {
          ativo.inativo = false;
          if (!ativo.external_id || ativo.external_id === no.external_id) {
            ativo.nome = no.nome;
          }
          paiId = ativo.id;
          continue;
        }
        const soft = catalogoBase.linhas.find(
          (n) => n.excluido && (
            n.external_id === no.external_id
            || ((n.pai_id ?? null) === paiId && n.codigo === no.codigo && String(n.external_id ?? '').startsWith(PREFIXO_EXTERNAL_ID_ARVORE_CATALOGO))
          ),
        );
        if (soft) {
          soft.excluido = false;
          soft.inativo = false;
          soft.pai_id = paiId;
          soft.nivel = no.nivel;
          soft.codigo = no.codigo;
          soft.nome = no.nome;
          soft.external_id = no.external_id;
          paiId = soft.id;
          continue;
        }
        const novo = await catalogoBase.inserir({
          codigo: no.codigo,
          nome: no.nome,
          pai_id: paiId,
          nivel: no.nivel,
          ordem: 0,
          external_id: no.external_id,
        });
        paiId = novo.id;
      }
      return paiId;
    },
    async limparNosOrfaos(noIdAnterior: string | null | undefined) {
      if (!noIdAnterior) return [];
      const limpos: string[] = [];
      let atualId: string | null = noIdAnterior;
      for (let passo = 0; atualId && passo < NIVEL_MAXIMO_CATALOGO; passo += 1) {
        const no = catalogoBase.linhas.find((x) => x.id === atualId && !x.excluido);
        if (!no || !String(no.external_id ?? '').startsWith(PREFIXO_EXTERNAL_ID_ARVORE_CATALOGO)) break;
        const temProduto = produtos.linhas.some((p) => p.catalogo_no_id === atualId && !p.inativo);
        const temFilho = catalogoBase.linhas.some((f) => f.pai_id === atualId && !f.excluido);
        if (temProduto || temFilho) break;
        no.excluido = true;
        no.inativo = true;
        limpos.push(atualId);
        atualId = (no.pai_id as string | null) ?? null;
      }
      return limpos;
    },
  });
  const colecaoDe = (t: TabelaChave): readonly Reg[] =>
    ({ catalogo_no: catalogoBase.linhas, cliente: baseCliente.linhas, vendedor: vendedores.linhas, filial: filiais.linhas, produto: produtos.linhas, condicao_pagamento: condicoesPagamento.linhas, cliente_endereco: enderecos.linhas, tabela_preco: tabelasPreco.linhas, produto_unidade: unidades.linhas, tabela_preco_item: itensPreco as unknown as Reg[] })[t];
  /** Sem `tenant_id` (um tenant por dublê) e sem filtro de inativo, como o adaptador SQL. */
  const chaves: RepoChaves = {
    async idsPorExternalId(t, ext, soAtivos = false) {
      return new Map(colecaoDe(t).filter((l) => l.external_id && ext.includes(l.external_id) && !(soAtivos && l.inativo)).map((l) => [l.external_id as string, l.id]));
    },
    async idsSemExternalId(t, ids) {
      return new Set(colecaoDe(t).filter((l) => !l.external_id && ids.includes(l.id)).map((l) => l.id));
    },
    async existeId(t, id) {
      return colecaoDe(t).some((l) => l.id === id);
    },
  };
  const colecaoSubst = (t: TabelaSubstituivel): { l: Reg[]; pai: string | null } =>
    ({
      filial: { l: filiais.linhas, pai: null }, vendedor: { l: vendedores.linhas, pai: null }, condicao_pagamento: { l: condicoesPagamento.linhas, pai: null },
      produto: { l: produtos.linhas, pai: null }, cliente: { l: baseCliente.linhas, pai: null },
      produto_unidade: { l: unidades.linhas, pai: 'pai' }, cliente_endereco: { l: enderecos.linhas, pai: 'pai' },
      tabela_preco_item: { l: itensPreco as unknown as Reg[], pai: 'tabela_preco_id' },
    } as unknown as Record<TabelaSubstituivel, { l: Reg[]; pai: string | null }>)[t];
  /** Dublê do "Substituir tudo": inativa marcando `inativo`, como o adaptador SQL marca `deleted_at`. */
  const substituicao = {
    async existentes(t: TabelaSubstituivel) {
      const { l, pai } = colecaoSubst(t);
      return l.map((x) => ({ id: x.id, external_id: x.external_id ?? null, inativo: x.inativo, pai_id: pai ? ((x[pai] as string | undefined) ?? null) : null }));
    },
    async temAtivos(t: TabelaSubstituivel) {
      return colecaoSubst(t).l.some((x) => !x.inativo);
    },
    async inativarEmLote(t: TabelaSubstituivel, ids: readonly string[]) {
      const feitos: string[] = [];
      for (const x of colecaoSubst(t).l) if (ids.includes(x.id) && !x.inativo) { x.inativo = true; feitos.push(x.id); }
      return feitos;
    },
    async itensPreco(ids: readonly string[]) {
      return (itensPreco as Item[]).filter((i) => ids.includes(i.id)).map((i) => ({ tabela_preco_id: i.tabela_preco_id, filial_id: i.filial_id, produto_id: i.produto_id, external_id: i.external_id, preco_centavos: i.preco_centavos, desconto_maximo_bp: i.desconto_maximo_bp }));
    },
  };
  /** Dublê do `cadastros.parametro`: um tenant por dublê, então a chave é só `<seção>.<campo>`. */
  const gravadosParametros = new Map<string, unknown>();
  const parametros = {
    gravados: gravadosParametros,
    async ler(secao: string) {
      return Object.fromEntries([...gravadosParametros].filter(([k]) => k.startsWith(`${secao}.`)).map(([k, v]) => [k.slice(secao.length + 1), structuredClone(v)]));
    },
    async gravar(secao: string, campo: string, valor: unknown) {
      gravadosParametros.set(`${secao}.${campo}`, structuredClone(valor));
    },
  };
  const repos = { parametros, chaves, catalogo, carga, substituicao, filiais, clientes: clientesRepo, produtos, tabelasPreco, estoque: repoEstoque, condicoesPagamento, vendedores, carteira, consultaExterna, oficiais };
  return repos as unknown as Repositorios & typeof repos;
}

export function dependenciasEmMemoria(p: Partial<Pick<Dependencias, 'fontes' | 'hierarquia'>> & { certificado?: boolean } = {}) {
  const repos = repositoriosEmMemoria();
  const certificados: PortaCertificados & { chamadas: string[] } = {
    chamadas: [],
    async filialTemA1Valido(_tx, filialId) {
      certificados.chamadas.push(filialId);
      return p.certificado ?? false;
    },
  };
  const deps: Dependencias = { repositorios: () => repos, fontes: p.fontes ?? { cnpj: [], cep: [] }, certificados, hierarquia: p.hierarquia };
  return { deps, repos, certificados };
}
