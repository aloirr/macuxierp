/**
 * Portas do plugin cadastros: o que as rotas precisam do banco, das fontes externas e do core. O adaptador SQL
 * (`sql.ts`) roda na transação do tenant (RLS); o adaptador em memória (`memoria.ts`) serve aos testes de rota.
 */
import type { ConsultaPaginada, Pagina, SituacaoLicencasTenant, Transacao } from '@macuxierp/platform-sdk';
import type { PortaHierarquia } from '@macuxierp/core/contracts';
import type {
  CarteiraConsulta, CarteiraResumo, MovimentoDaCarteira, OrigemCarteira, CatalogoNo, CatalogoNoDados, Cliente, ClienteDaCarteira, ClienteDados, Contato, ContatoItem, CondicaoPagamento, CondicaoPagamentoDados, EnderecoCliente,
  EnderecoClienteItem, Filial, FilialDados, ListaConsulta, MovimentoEstoque, OficialConsulta, PrecoItem, PrecoItemComChave, PrecoItemConsulta, PrecoItemLista, Produto,
  ProdutoDados, SaldoEstoque, SaldoEstoqueItem, EstoqueConsulta, TabelaPreco, TabelaPrecoDados, UnidadeDados, UnidadeItem, Vendedor, VendedorDados,
} from '../contracts';
import type { ConsultaUsoCadastros } from './zeragem-portas';

export type FiltroLista = ListaConsulta & {
  /** Escopo da carteira do vendedor (D7): só clientes destes vendedores. */
  vendedor_ids?: readonly string[];
  /** RN-CORE-47 (H6): com `vendedor_ids`, inclui também os clientes sem vendedor (gerente). */
  incluir_sem_vendedor?: boolean;
};

export interface RepoSimples<E extends { id: string }, D> {
  listar(q: FiltroLista): Promise<Pagina<E>>;
  /** Traz também o inativo (RN-CAD-08). */
  obter(id: string): Promise<E | null>;
  porExternalId(externalId: string): Promise<E | null>;
  /** Chave natural da carga (D4): `cnpj`, `documento` ou `codigo`; traz também o inativo. */
  porCampo(campo: 'cnpj' | 'documento' | 'codigo', valor: string): Promise<E | null>;
  /** Reativa o cadastro inativado (`deleted_at = NULL`; carga, D6). */
  reativar(id: string): Promise<E | null>;
  /** Lança `ErroApi` 409 se violar unicidade (CNPJ, documento, código). */
  inserir(dados: D): Promise<E>;
  atualizar(id: string, parcial: Partial<D>): Promise<E | null>;
  /** Inativa (`deleted_at`), nunca apaga (RN-CAD-08). */
  inativar(id: string): Promise<E | null>;
  /** Página por cursor (id crescente), inativos incluídos: a carga inicial (C-4). */
  paginaPorCursor(apos: string | null, limite: number): Promise<E[]>;
  /** Dos ids pedidos, os que existem e estão ativos (uma consulta só; o lote de preços confere 5.000 produtos). */
  idsAtivos(ids: readonly string[]): Promise<Set<string>>;
}

export interface RepoFilho<E extends { id: string }, D> {
  listar(paiId: string): Promise<E[]>;
  obter(paiId: string, id: string): Promise<E | null>;
  inserir(paiId: string, dados: D): Promise<E>;
  atualizar(paiId: string, id: string, parcial: Partial<D>): Promise<E | null>;
  inativar(paiId: string, id: string): Promise<E | null>;
}

export interface RepoFiliais extends RepoSimples<Filial, FilialDados> {
  padrao(): Promise<Filial | null>;
  /** Tira a marca de padrão das outras (só uma por tenant). */
  desmarcarPadrao(exceto: string | null): Promise<void>;
}

export interface RepoClientes extends RepoSimples<Cliente, ClienteDados> {
  enderecos: RepoFilho<EnderecoClienteItem, EnderecoCliente>;
  contatos: RepoFilho<ContatoItem, Contato>;
  /** Em lote, com endereços, inclusive inativos (a carteira republica o cliente de cada troca). */
  porIds(ids: readonly string[]): Promise<Cliente[]>;
  /** Endereço principal do cliente para a nota, inclusive o inativado (Substituir tudo, RN-CAD-10): o ativo, ou o mais recente. `null` sem principal. */
  principalParaNota(clienteId: string): Promise<EnderecoClienteItem | null>;
  /** 1D-04: pré-carrega clientes existentes por `external_id` e `documento` em lote (1 consulta por bloco na carga). */
  buscarParaCarga?(externalIds: readonly string[], documentos: readonly string[]): Promise<Cliente[]>;
}

export interface RepoProdutos extends RepoSimples<Produto, ProdutoDados> {
  unidades: RepoFilho<UnidadeItem, UnidadeDados>;
  /** Em lote, inclusive inativos (consulta do pedido). */
  porIds(ids: readonly string[]): Promise<Produto[]>;
  /** Unidades alternativas ativas dos produtos, em lote. */
  unidadesDe(ids: readonly string[]): Promise<{ produto_id: string; unidade: string; fator: number }[]>;
}

/** Nó do catálogo na lista em árvore: o nó e quantos produtos ativos apontam para ele. */
export type CatalogoNoComProdutos = CatalogoNo & { produtos: number };

/**
 * Árvore do catálogo (T-0146, RN-CAD-18). `inativo` = `ativo = false` (o nó segue visível); o nó excluído (`deleted_at`) sai de todas as
 * leituras. As regras (níveis, ciclo, folha) são do `domain/catalogo`; o repositório só grava o que a rota decidiu.
 */
export interface RepoCatalogo {
  /** Todos os nós não excluídos, ativos e inativos, com a contagem de produtos, por nível, ordem e nome. */
  listar(): Promise<CatalogoNoComProdutos[]>;
  obter(id: string): Promise<CatalogoNo | null>;
  porExternalId(externalId: string): Promise<CatalogoNo | null>;
  /** RN-CAD-18: o código é único entre irmãos; `paiId` nulo = as raízes. */
  porPaiECodigo(paiId: string | null, codigo: string): Promise<CatalogoNo | null>;
  /** Lança `ErroApi` 409 se o código ou o external_id já existir. */
  inserir(dados: CatalogoNoDados & { nivel: number }): Promise<CatalogoNo>;
  atualizar(id: string, parcial: Partial<Pick<CatalogoNoDados, 'codigo' | 'nome' | 'ordem' | 'external_id'>>): Promise<CatalogoNo | null>;
  /** Troca o pai (`null` = raiz) e soma `deltaNivel` ao nível do nó e de toda a descendência. */
  mover(id: string, paiId: string | null, deltaNivel: number): Promise<void>;
  definirAtivo(id: string, ativo: boolean): Promise<CatalogoNo | null>;
  /** Exclui (`deleted_at`): a rota só chama sem filhos e sem produto. */
  excluir(id: string): Promise<void>;
  temFilhos(id: string): Promise<boolean>;
  /** Produtos (não excluídos) que apontam para o nó. */
  contarProdutos(id: string): Promise<number>;
  /** O nó e seus ancestrais, do nó até a raiz (vazio se não existir). */
  cadeia(id: string): Promise<CatalogoNo[]>;
  /** Página por cursor (id crescente), inativos incluídos (não excluídos): carga inicial (C-4, T-0166). */
  paginaPorCursor(apos: string | null, limite: number): Promise<CatalogoNo[]>;
  /**
   * ADR 0035 / RN-CAD-18: percorre `nivel = 1..N` fazendo upsert idempotente e seguro contra concorrência
   * por `(tenant_id, pai_id, codigo)` (índice `catalogo_no_pai_codigo_uq`), reativando nós soft-deleted
   * e preenchendo `external_id` `ARV:...`. Retorna o `id` da folha (ou `null` se vazio).
   */
  garantirArvore(segmentos: readonly string[]): Promise<string | null>;
  /**
   * ADR 0035: sobe da folha antiga até a raiz fazendo soft delete (`deleted_at = now(), ativo = false`)
   * apenas de nós gerenciados por `arvore_catalogo` (`external_id LIKE 'ARV:%'`) sem produtos ativos e sem filhos ativos,
   * parando no primeiro ancestral ainda em uso. Retorna os IDs limpos.
   */
  limparNosOrfaos(noIdAnterior: string | null | undefined): Promise<string[]>;
}

export interface RepoTabelasPreco extends RepoSimples<TabelaPreco, TabelaPrecoDados> {
  desmarcarPadrao(exceto: string | null): Promise<void>;
  /** A tabela marcada como padrão (no máximo uma ativa por tenant), vigente ou não. */
  padrao(): Promise<TabelaPreco | null>;
  itens(tabelaId: string, q: PrecoItemConsulta): Promise<Pagina<PrecoItemLista>>;
  /** Itens da tabela dos produtos nas filiais pedidas (preço vigente, RN-CAD-06). */
  itensDosProdutos(tabelaId: string, produtoIds: readonly string[], filialIds: readonly string[]): Promise<PrecoItem[]>;
  /** Tabela padrão ativa e vigente na data (AAAA-MM-DD). */
  padraoEm(data: string): Promise<TabelaPreco | null>;
  /** Insere ou atualiza o lote (único por tabela, filial e produto). Devolve só o que mudou. */
  gravarLote(tabelaId: string, itens: readonly Omit<PrecoItem, 'tabela_preco_id'>[]): Promise<PrecoItem[]>;
}

export interface MovimentoGravado extends MovimentoEstoque {
  /** Nulo quando o movimento nasce de evento (a nota), sem usuário. */
  usuario_id: string | null;
  /** Origem do movimento (ex.: 'nfe' + id da nota); opcional. */
  origem_tipo?: string | null;
  origem_id?: string | null;
  /** Identificador externo da linha de saldo quando informado na origem (1D-05). */
  external_id_saldo?: string | null;
}

export interface RepoEstoque {
  /** Lista do contrato de listas (D-05): `id > cursor ORDER BY id`; `busca` no produto (código, descrição) ou na filial (razão social, fantasia). */
  listar(q: EstoqueConsulta): Promise<Pagina<SaldoEstoqueItem>>;
  saldos(q: { filial_id?: string; produto_id?: string; incluirInativos?: boolean }): Promise<(SaldoEstoque & { external_id?: string | null; inativo?: boolean })[]>;
  /** Saldos de uma filial para vários produtos, em lote (produto sem linha fica fora). */
  saldosDe(filialId: string, produtoIds: readonly string[]): Promise<SaldoEstoque[]>;
  /** Lê o saldo travando a linha (`FOR UPDATE`): dois movimentos simultâneos não furam a RN-CAD-07. */
  saldoParaAtualizar(filialId: string, produtoId: string): Promise<number>;
  /** Saldos por cursor `(produto_id, filial_id)` crescente: a carga inicial (C-4). */
  paginaPorCursor(apos: { filial_id: string; produto_id: string } | null, limite: number): Promise<SaldoEstoque[]>;
  gravarMovimento(mov: MovimentoGravado, saldoNovo: number): Promise<{ id: string }>;
  /** 1D-05 / RN-INF-24: sem mudança de quantidade, reativa o saldo e liga o `external_id` da carga (sem movimento). */
  ligarSaldo(filialId: string, produtoId: string, externalId: string | null): Promise<void>;
  movimentoPorExternalId(externalId: string): Promise<{ id: string } | null>;
}

export interface RepoVendedores extends RepoSimples<Vendedor, VendedorDados> {
  /** O vendedor do usuário (`usuario_id` ou o mesmo UUID), ativo de preferência; traz também o inativo. `null` = o usuário nunca foi vendedor. */
  porUsuario(usuarioId: string): Promise<Vendedor | null>;
  /** vendedor_id → usuario_id, inclusive inativos (a porta do pedido e o histórico da carteira). */
  usuariosDosVendedores(vendedorIds: readonly string[]): Promise<Map<string, string>>;
  /** usuario_id → vendedor_id (o vivo vence); inclusive inativos, salvo com `soAtivos` (escopo da equipe, a carteira própria e o pedido). */
  vendedoresDosUsuarios(usuarioIds: readonly string[], opcoes?: { soAtivos?: boolean }): Promise<Map<string, string>>;
  /** Próximo `codigo` livre do tenant (maior só de dígitos + 1), sob `pg_advisory_xact_lock` do tenant (ADR 0025 §1.3). */
  proximoCodigo(): Promise<string>;
  /** A projeção cria o vendedor com o MESMO UUID do usuário (`id` = `usuario_id`). */
  inserirDaProjecao(d: { id: string; codigo: string; nome: string; filial_id: string; external_id: string | null }): Promise<Vendedor>;
}

/** Uma linha do histórico da carteira, já agrupada por lote (ids de vendedor, ainda não de usuário). */
export interface LinhaMovimentoCarteira {
  id: string;
  lote_id: string | null;
  ocorrido_em: string;
  movimento: MovimentoDaCarteira;
  vendedor_de: string | null;
  vendedor_para: string | null;
  quantidade: number;
  autor_id: string | null;
  origem: OrigemCarteira;
}

/** A carteira (clientes de um vendedor) e o histórico dela (0098). Tudo em ids de VENDEDOR, na transação do tenant. */
export interface RepoCarteira {
  listar(vendedorId: string, q: CarteiraConsulta): Promise<Pagina<ClienteDaCarteira>>;
  resumo(vendedorId: string, q: CarteiraConsulta): Promise<CarteiraResumo>;
  historico(vendedorId: string, q: ConsultaPaginada): Promise<Pagina<LinhaMovimentoCarteira>>;
  /** Vendedor atual de cada cliente existente (inclusive inativo); ausente do mapa = o cliente não existe. */
  vendedoresAtuais(clienteIds: readonly string[]): Promise<Map<string, string | null>>;
  /** Clientes vivos do vendedor (a carteira inteira). */
  carteiraViva(vendedorId: string): Promise<string[]>;
  /** Move os clientes para `para` (`null` = sem vendedor) só onde muda; devolve os ids que mudaram. O gatilho da 0098 grava o histórico. */
  mover(para: string | null, clienteIds: readonly string[]): Promise<string[]>;
  /** `set_config(..., true)` da transação: lote, autor e origem que o gatilho da 0098 lê. */
  posicionar(p: { lote?: string; autor?: string; origem: OrigemCarteira }): Promise<void>;
}

export type TipoConsulta = 'cnpj' | 'cep' | 'ie';
export interface ConsultaGravada {
  tipo: TipoConsulta;
  chave: string;
  resposta: Record<string, unknown>;
  fonte: string;
  consultado_em: Date;
  expira_em: Date;
  external_id: string | null;
}
export interface RepoConsultaExterna {
  obter(tipo: TipoConsulta, chave: string): Promise<ConsultaGravada | null>;
  porExternalId(tipo: TipoConsulta, externalId: string): Promise<ConsultaGravada | null>;
  /** Upsert por tipo e chave. */
  gravar(c: ConsultaGravada): Promise<void>;
}

export interface RepoOficiais {
  listar(tabela: (typeof import('../contracts').TABELAS_OFICIAIS)[number], q: OficialConsulta): Promise<Pagina<Record<string, unknown>>>;
  /** C-1: nome do IBGE por código de município (o que não existir fica fora do mapa). */
  nomesMunicipios(codigos: readonly string[]): Promise<Map<string, string>>;
  ncmVigente(ncm: string, data: string): Promise<boolean>;
  /** O NCM tem CEST vigente em `cest_ncm` (segmento com substituição tributária). */
  ncmExigeCest(ncm: string, data: string): Promise<boolean>;
  cestVigente(cest: string, data: string): Promise<boolean>;
  cestCombinaComNcm(cest: string, ncm: string, data: string): Promise<boolean>;
  /** Municípios vigentes da UF (a carga lê uma vez por UF, RN-CAD-03). */
  municipiosDaUf(uf: string, data: string): Promise<{ ibge: string; nome: string }[]>;
  /** Cascata IBGE (0129): todas as UFs vigentes com codigo_uf. */
  listarUfs(data?: string): Promise<{ codigo_uf: string; uf: string; nome: string }[]>;
  /** Cascata IBGE (0129): municípios vigentes filtrados por UF ou codigo_uf. */
  listarMunicipios(filtro: { uf?: string; codigo_uf?: string; busca?: string }, data?: string): Promise<{ codigo_municipio: string; nome: string; uf: string; codigo_uf: string }[]>;
  /** Cascata IBGE (0129): bairros oficiais vigentes do município (lista vazia = libera entrada livre). */
  listarBairros(codigoMunicipio: string, busca?: string, data?: string): Promise<{ codigo: string; nome: string; codigo_municipio: string; codigo_uf: string }[]>;
}

/** Cadastros que as linhas da carga referenciam por `external_id` (D13). */
/** Cadastros que as linhas da carga referenciam por `external_id` (D13); a forma de pagamento não é tabela própria. */
export type AlvoExterno = 'catalogo_no' | 'filial' | 'vendedor' | 'condicao_pagamento' | 'produto' | 'tabela_preco' | 'cliente';
export type TabelaFilha = 'produto_unidade' | 'cliente_endereco';

export interface FilhoGravado {
  id: string;
  pai_id: string;
  external_id: string | null;
  inativo: boolean;
  atual: Record<string, unknown>;
}

export interface ItemPrecoGravado {
  id: string;
  external_id: string | null;
  unidade?: string;
  preco_centavos: number;
  desconto_maximo_bp: number;
  /** RN-CAD-11: true = o desconto veio do produto e acompanha o dele; false = próprio (PUT de itens). */
  desconto_herdado: boolean;
  inativo: boolean;
}

/** O que só a carga de CSV (T-0026) precisa do banco; o resto usa os repositórios das rotas. */
export interface RepoCarga {
  /** Condições de uma forma de pagamento (D12), também as inativas. */
  condicoesDaForma(formaExternalId: string): Promise<CondicaoPagamento[]>;
  /** Condições ativas do tenant cuja forma (tPag) o ERP não aceita (RN-CAD-09): o comando do administrador as desativa. */
  condicoesAtivasDeFormaRecusada(): Promise<CondicaoPagamento[]>;
  /** Condições ativas de cartão (tPag 03) com `parcelas_cartao` nulo (RN-CAD-09): a limpeza preenche ou desativa. */
  condicoesAtivasCartaoSemParcelas(): Promise<CondicaoPagamento[]>;
  /** RN-CAD-15: condições ativas com parcelas (a rotina decide, no domain, quais têm prazo médio nulo ou fora da faixa). */
  condicoesAtivasParaAjustePrazoMedio(): Promise<CondicaoPagamento[]>;
  /** RN-CAD-16: clientes ativos com `de <= prazo médio < ate` (`ate` nulo = sem teto); null = contagem indisponível (sem permissão de leitura). */
  contarClientesPorPrazoMedio(de: number, ate: number | null): Promise<number | null>;
  filhoPorExternalId(tabela: TabelaFilha, externalId: string): Promise<FilhoGravado | null>;
  unidadePorChave(produtoId: string, unidade: string): Promise<FilhoGravado | null>;
  reativarFilho(tabela: TabelaFilha, id: string): Promise<void>;
  itemPrecoPorExternalId(externalId: string): Promise<ItemPrecoGravado | null>;
  itemPrecoPorChave(tabelaId: string, filialId: string, produtoId: string, unidade?: string): Promise<ItemPrecoGravado | null>;
  /** Upsert por (tabela, filial, produto, unidade): o `external_id` é adotado e `inativo` marca `deleted_at`. */
  gravarItemPreco(p: { tabelaId: string; filialId: string; produtoId: string; unidade?: string; preco_centavos: number; desconto_maximo_bp: number; desconto_herdado: boolean; externalId: string; inativo: boolean }): Promise<PrecoItemComChave>;
  /** SAVEPOINT por linha (D7): erro de banco na linha desfaz só ela. */
  comSavepoint<T>(fn: () => Promise<T>): Promise<T>;
  /** 1D-04: SAVEPOINT para fast-path de bloco (PostgreSQL real com rollback de bloco e fallback linha a linha). */
  comSavepointBloco?<T>(fn: () => Promise<T>): Promise<T>;
  /** 2B-02: forma de pagamento ativa já vinculada no tenant para o `tPag` (primeiro `entrada_forma`, depois `condicao_pagamento`). */
  formaAtivaPorTpag?(tpag: string): Promise<{ external_id: string; codigo: string; nome: string; tpag: string } | null>;
  /** RN-CAD-11: desconto máximo do produto (pontos-base); nulo = não informado. */
  descontoDoProduto(produtoId: string): Promise<number | null>;
  /** RN-CAD-11: grava o desconto no produto e atualiza os itens de preço ativos herdados; devolve os itens alterados (a carga os republica). */
  gravarDescontoProduto(produtoId: string, bp: number): Promise<PrecoItemComChave[]>;
}

/** Tabelas que o "Substituir tudo" do /config inativa (RN-CAD-10): forma de pagamento e estoque não têm registro próprio com `external_id`. */
export type TabelaSubstituivel =
  | 'filial' | 'vendedor' | 'condicao_pagamento' | 'produto' | 'produto_unidade' | 'tabela_preco_item' | 'cliente' | 'cliente_endereco';

export interface ExistenteSubstituivel {
  id: string;
  external_id: string | null;
  inativo: boolean;
  /** Cadastro-pai das filhas (produto da unidade, cliente do endereço, tabela do item de preço); `null` nas demais. */
  pai_id: string | null;
}

/** Banco do "Substituir tudo" (RN-CAD-10, T-0058): inativa em lote, nunca apaga. Sempre no tenant da transação. */
export interface RepoSubstituicao {
  /** Todos os registros da tabela no tenant, ativos e inativos. */
  existentes(tabela: TabelaSubstituivel): Promise<ExistenteSubstituivel[]>;
  /** Há ao menos um registro ativo (a dependência "já carregada", RF-CAD-11). */
  temAtivos(tabela: TabelaSubstituivel): Promise<boolean>;
  /** `deleted_at = now()` só nos ativos dos `ids`; devolve os ids realmente inativados. */
  inativarEmLote(tabela: TabelaSubstituivel, ids: readonly string[]): Promise<string[]>;
  /** Itens de preço com as chaves, inclusive inativos (para o evento `cadastros.preco.alterado@1`). */
  itensPreco(ids: readonly string[]): Promise<PrecoItemComChave[]>;
}

/** Tabelas com `external_id` que a resolução de chaves (ADR 0010) e a guarda da RD-0317 consultam. */
export type TabelaChave =
  | 'catalogo_no' | 'cliente' | 'vendedor' | 'filial' | 'produto' | 'condicao_pagamento' | 'cliente_endereco'
  | 'tabela_preco' | 'produto_unidade' | 'tabela_preco_item';

/** Consultas de chave em lote (ADR 0010). Nunca filtram `deleted_at`, salvo `soAtivos` (a carga): o inativo também resolve (o pedido devolve `*_inativo`). */
export interface RepoChaves {
  /** `external_id` → `id`, em uma consulta; `soAtivos` (a carga confere referências) ignora os inativos. */
  idsPorExternalId(tabela: TabelaChave, externalIds: readonly string[], soAtivos?: boolean): Promise<Map<string, string>>;
  /** Dos `ids`, os que existem com `external_id` nulo (RD-0317: o UUID só vale para o que nasceu no ERP), em uma consulta. */
  idsSemExternalId(tabela: TabelaChave, ids: readonly string[]): Promise<Set<string>>;
  /** Existe registro com este `id` (ativo ou inativo)? Guarda da RD-0317. */
  existeId(tabela: TabelaChave, id: string): Promise<boolean>;
}

/**
 * `cadastros.parametro` (0100, ADR 0026): valores gravados dos parâmetros novos, chave `<seção>.<campo>`, valor jsonb.
 * Sem linha = o padrão do contrato (`.default()`); quem lê aplica o padrão.
 */
export interface RepoParametros {
  /** Valores gravados da seção, por campo (sem o prefixo da seção). */
  ler(secao: string): Promise<Record<string, unknown>>;
  /** Grava o valor do campo (uma linha viva por chave: troca o valor se já existe). */
  gravar(secao: string, campo: string, valor: unknown): Promise<void>;
}

export interface Repositorios {
  parametros: RepoParametros;
  chaves: RepoChaves;
  filiais: RepoFiliais;
  clientes: RepoClientes;
  produtos: RepoProdutos;
  catalogo: RepoCatalogo;
  tabelasPreco: RepoTabelasPreco;
  estoque: RepoEstoque;
  condicoesPagamento: RepoSimples<CondicaoPagamento, CondicaoPagamentoDados>;
  vendedores: RepoVendedores;
  carteira: RepoCarteira;
  consultaExterna: RepoConsultaExterna;
  oficiais: RepoOficiais;
  carga: RepoCarga;
  substituicao: RepoSubstituicao;
  /** T-0054 (0125, RN-PLA-04): situação das licenças do tenant na mesma transação (`plataforma.licencas_do_tenant()`). */
  situacaoLicencas?(): Promise<SituacaoLicencasTenant | null>;
}

/** Fonte externa de consulta (BrasilAPI, ViaCEP, ...). `null` = não achou; lançar = falhou (tempo, rede, 5xx). */
export interface FonteExterna<T> {
  id: 'brasilapi' | 'viacep' | 'receita-aberta';
  consultar(chave: string, opcoes: { timeoutMs: number }): Promise<T | null>;
}

export interface Fontes {
  /** Principal primeiro; a de reserva só entra se a principal falhar. */
  cnpj: readonly FonteExterna<Record<string, unknown>>[];
  cep: readonly FonteExterna<Record<string, unknown>>[];
}

/**
 * A1 da filial (core): o cadastros não lê `core.certificado`. O core entrega esta porta (pedido registrado na T-0007);
 * enquanto ela não existe, o adaptador padrão responde "sem certificado" e a consulta de IE devolve 422 RN-CORE-06.
 */
export interface PortaCertificados {
  filialTemA1Valido(tx: Transacao, filialId: string, agora: Date): Promise<boolean>;
}

export interface Dependencias {
  repositorios(tx: Transacao): Repositorios;
  fontes: Fontes;
  certificados: PortaCertificados;
  /** "Em uso" do Substituir tudo (RN-CAD-10, /config). Ausente = nada em uso (só o aviso `mantidos_em_uso` some). */
  usoCadastros?: ConsultaUsoCadastros;
  /**
   * Porta da hierarquia do core (ADR 0025): escopo da equipe (RN-CORE-47), nomes do histórico da carteira e
   * `garantirVendedorSemAcesso` na carga e na entrada. Ausente (apps/api ainda sem ligar) = as rotas da carteira
   * respondem 503 e a carga/entrada gravam como antes.
   */
  hierarquia?: PortaHierarquia;
}
