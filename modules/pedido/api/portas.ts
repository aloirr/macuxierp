/**
 * Portas do plugin pedido (T-0013 §3.2, §4.2 e §8.1). O pedido não lê o schema do `cadastros` nem do faturamento:
 * recebe as consultas por porta, na transação do chamador (RLS do tenant). O adaptador SQL (`sql.ts`) roda no schema
 * `pedido`; o dublê em memória (`memoria.ts`) serve aos testes de rota.
 */
import type { CursorDeltaDados, IdentificadorRest, Pagina, Transacao } from '@macuxierp/platform-sdk';
import type { PortaHierarquia } from '@macuxierp/core/contracts';
import type { z } from 'zod';
import type { MotivoSistema } from '../domain';
import type { NotaFiscalParaRetorno } from '../domain/retorno-fiscal';
import type { CondicaoPagamento, Filial, PrecoVigente, SaldoEstoque } from '@macuxierp/cadastros/contracts';
import type {
  ClienteParaPedido, ClienteRetrato, CriticaPedido, DecisaoPedido, EnderecoEntrega, Frete, HistoricoPedido, ItemCortadoPedido,
  MotivoCodigo, OrigemPedido, Pendencia, PosicaoOperacionalPedido, ProdutoParaPedido, ProdutoRetrato, StatusPedido,
} from '../contracts';
import type { ItemListaPedido, paginaPedidos } from '../web/paginas';

/** Consulta de cadastros que o `cadastros/api` implementa (`criarConsultaParaPedido`) e a API e o worker ligam. */
export interface ConsultaCadastrosPedido {
  cliente(tx: Transacao, id: string): Promise<ClienteParaPedido | null>;
  filial(tx: Transacao, id: string): Promise<Pick<Filial, 'id' | 'emissora' | 'padrao' | 'inativo'> | null>;
  filialPadrao(tx: Transacao): Promise<string | null>;
  produtos(tx: Transacao, ids: readonly string[]): Promise<ProdutoParaPedido[]>;
  /** Tabela de preço padrão vigente na data (`AAAA-MM-DD`). */
  tabelaPadrao(tx: Transacao, data: string): Promise<string | null>;
  precosVigentes(tx: Transacao, c: { tabela_preco_id: string; filial_id: string; produto_ids: readonly string[]; data: string }): Promise<PrecoVigente[]>;
  saldos(tx: Transacao, filial_id: string, produto_ids: readonly string[]): Promise<SaldoEstoque[]>;
  condicao(tx: Transacao, id: string): Promise<CondicaoPagamento | null>;
  /** Filtro "própria carteira" do vendedor: o vendedor ligado ao usuário. */
  vendedorDoUsuario(tx: Transacao, usuario_id: string): Promise<string | null>;
  /** Inverso (ADR 0025 §5.4): o usuário do vendedor (`cadastros.vendedor.usuario_id`), para achar o trio na hierarquia. */
  usuarioDoVendedor(tx: Transacao, vendedor_id: string): Promise<string | null>;
  /** Escopo da equipe (RN-CORE-47): os vendedores ligados a estes usuários. */
  vendedoresDosUsuarios(tx: Transacao, usuario_ids: readonly string[]): Promise<string[]>;
}

/** P4: saldo de títulos abertos do cliente. F3 = 0; o faturamento entrega na F4. */
export interface ConsultaTitulosPedido {
  saldoAbertoCliente(tx: Transacao, cliente_id: string): Promise<number>;
}

/** Porta inversa da F4 (P-2): há nota em autorização para o pedido? F3 = false. */
export interface NotaEmAberto {
  temNotaEmAutorizacao(tx: Transacao, pedido_id: string): Promise<boolean>;
  /** Ids das notas autorizadas e não canceladas do pedido (quem implementa é o faturamento). O pedido confere quais já aplicou. */
  notasAutorizadas(tx: Transacao, pedido_id: string): Promise<string[]>;
  /** Notas de produção ou que contam como real, com a autorização e eventual cancelamento já efetivados no faturamento. */
  notasFiscais?(tx: Transacao, pedido_id: string): Promise<NotaFiscalParaRetorno[]>;
}

/** Log sem dado pessoal (regra 8): só `tenant_id`, `modulo`, `pedido_id`, status e códigos. O pino satisfaz. */
export interface LogPedido {
  info(dados: Record<string, unknown>, mensagem: string): void;
  warn(dados: Record<string, unknown>, mensagem: string): void;
}

// ---- Linhas do schema pedido ----
export interface ItemGravado {
  id: string;
  sequencia: number;
  produto_id: string;
  produto_retrato: ProdutoRetrato;
  /** Qtd4. */
  quantidade: number;
  unidade_venda: string | null;
  fator_venda: number | null;
  quantidade_venda: number | null;
  preco_unitario_centavos: number;
  preco_tabela_centavos: number | null;
  desconto_maximo_bp: number | null;
  desconto_centavos: number;
  total_centavos: number;
  total_informado_centavos: number | null;
  quantidade_faturada: number;
  aplicacao: string | null;
  /** RN-PED-10 (2), T-0158: parte do ajuste do cabeçalho rateada no item; ausente = 0 (pedido antigo). */
  desconto_rateado_centavos?: number;
  acrescimo_rateado_centavos?: number;
}

export interface PedidoGravado {
  id: string;
  numero: number;
  origem: OrigemPedido;
  external_id: string | null;
  status: StatusPedido;
  filial_id: string;
  cliente_id: string;
  vendedor_id: string | null;
  /** RN-CAD-22: retrato da hierarquia do momento (ids de usuário); nulo quando a porta da hierarquia não está ligada. */
  supervisor_id?: string | null;
  gerente_id?: string | null;
  hierarquia_em?: string | null;
  condicao_pagamento_id: string | null;
  /** Pedido fora do crédito do cliente (`foraDoCredito`, RN-PED-04), gravado na criação e na aprovação. */
  a_vista: boolean;
  tabela_preco_id: string | null;
  cliente_retrato: ClienteRetrato;
  endereco_entrega: EnderecoEntrega | null;
  frete: Frete | null;
  /** UTC, ISO 8601 com ms. */
  emitido_em: string;
  aprovado_origem_em: string | null;
  observacao: string | null;
  total_centavos: number;
  total_informado_centavos: number | null;
  valor_faturado_centavos: number;
  /** RN-PED-09/10, T-0158: o ajuste do cabeçalho e o resumo gravado; ausente = neutro (pedido antigo e dublês de teste). */
  desconto_pct_bp?: number;
  acrescimo_pct_bp?: number;
  desconto_valor_centavos?: number;
  acrescimo_valor_centavos?: number;
  ajuste_em?: 'pct' | 'valor' | null;
  /** Com sinal; o do prazo no momento do pedido. */
  financeiro_pct_bp?: number;
  subtotal_itens_centavos?: number | null;
  desconto_cabecalho_centavos?: number;
  acrescimo_cabecalho_centavos?: number;
  financeiro_info_centavos?: number;
  pendencias: Pendencia[];
  validado_em: string | null;
  criado_por: string | null;
  /** Token do `If-Match` (ms, estritamente crescente por linha: migração 0006). */
  updated_at: string;
  /** Preenchido apenas quando inativado logicamente (RN-INF-18); nulo nos pedidos ativos. */
  deleted_at?: string | null;
  /** T-0220 (0132): retorno operacional estruturado do pedido. */
  posicao_operacional?: PosicaoOperacionalPedido | null;
  criticas?: CriticaPedido[];
  itens_cortados?: ItemCortadoPedido[];
  itens: ItemGravado[];
}

export interface AtualizacaoRetornoOperacional {
  readonly posicao_operacional?: PosicaoOperacionalPedido | null;
  readonly criticas?: readonly CriticaPedido[];
  readonly itens_cortados?: readonly ItemCortadoPedido[];
}

export type NovoItem = Omit<ItemGravado, 'id' | 'quantidade_faturada'>;
export type NovoPedido = Omit<PedidoGravado, 'numero' | 'status' | 'updated_at' | 'itens' | 'valor_faturado_centavos'> & { itens: NovoItem[] };

/** RN-CAD-22: supervisor e gerente do vendedor (ids de usuário) no momento `hierarquia_em`. */
export interface RetratoHierarquia {
  supervisor_id: string | null;
  gerente_id: string | null;
  hierarquia_em: string | null;
}

/** O ajuste do cabeçalho (RN-PED-09/10) como se grava em `pedido.pedido`. */
export interface AjusteGravado {
  desconto_pct_bp: number;
  acrescimo_pct_bp: number;
  desconto_valor_centavos: number;
  acrescimo_valor_centavos: number;
  ajuste_em: 'pct' | 'valor' | null;
  financeiro_pct_bp: number;
  subtotal_itens_centavos: number;
  desconto_cabecalho_centavos: number;
  acrescimo_cabecalho_centavos: number;
  financeiro_info_centavos: number;
}

export interface DadosCabecalho extends Partial<AjusteGravado> {
  frete?: Frete | null;
  filial_id: string;
  cliente_id: string;
  vendedor_id: string | null;
  /** Só quando o vendedor troca antes da aprovação (RN-CAD-22); ausente = não mexe no retrato. */
  retrato_hierarquia?: RetratoHierarquia;
  condicao_pagamento_id: string | null;
  a_vista: boolean;
  tabela_preco_id: string | null;
  cliente_retrato: ClienteRetrato;
  endereco_entrega: EnderecoEntrega | null;
  observacao: string | null;
  total_centavos: number;
}

export interface NovoEvento {
  pedido_id: string;
  de: StatusPedido | null;
  para: StatusPedido;
  ator_tipo: 'usuario' | 'sistema';
  ator_id: string | null;
  motivo_codigo: MotivoCodigo | MotivoSistema | null;
  motivo_texto: string | null;
  pendencias: Pendencia[] | null;
  evento_id: string | null;
  ocorrido_em: Date;
}

export interface NovaAprovacao {
  pedido_id: string;
  decisao: 'aprovado' | 'recusado';
  automatica: boolean;
  decidido_por: string | null;
  perfil: string | null;
  pendencias_aceitas: Pendencia[];
  justificativa: string | null;
  motivo_codigo: MotivoCodigo | null;
  motivo_texto: string | null;
  decidido_em: Date;
}

/** Filtros da lista: o que o descritor `paginaPedidos` aceita na URL, mais o documento (só o CSV de quem pode vê-lo). */
export type FiltroPedidos = Partial<z.output<typeof paginaPedidos.consulta>> & {
  limite: number;
  comDocumento?: boolean;
  /** Escopo de leitura (RN-CORE-47): só pedidos destes vendedores. Lista vazia = nenhum pedido. */
  vendedor_ids?: readonly string[];
};

/** Linha da lista e do CSV: a do descritor (`cliente_documento` só vem para quem pode ver o documento). */
export type LinhaLista = ItemListaPedido;

/** Filtros da lista delta REST `GET /v1/pedidos` (ADR 0027 §4; ordenado por `updated_at ASC, id ASC`). */
export interface FiltroDeltaPedidosRest {
  readonly cursor?: CursorDeltaDados;
  readonly alterado_desde?: string;
  readonly incluir_inativos: boolean;
  readonly limite: number;
  readonly status?: StatusPedido;
  readonly cliente_id?: string;
  readonly filial_id?: string;
  readonly origem?: OrigemPedido;
}

/** O que a API precisa do schema `pedido`, na transação do tenant. O adaptador SQL toma os travamentos. */
export interface RepoPedidos {
  tenantId(): Promise<string>;
  /** `pg_advisory_xact_lock` por (tenant, cliente): crédito e criação serializam por cliente (T-0013 §2). */
  travarCliente(chave: bigint): Promise<void>;
  /** `UPDATE numeracao SET proximo = proximo + 1 RETURNING` (T-0013 §4.4). */
  proximoNumero(): Promise<number>;
  /** Contador atual (último usado + 1; 1 sem pedido). RN-PED-08: o número inicial novo não fica abaixo dele. */
  contadorAtual(): Promise<number>;
  /** Valores gravados da seção Vendas e pedido (`pedido.parametro`), por campo; o que falta é o padrão do contrato. */
  lerParametrosVendas(): Promise<Record<string, unknown>>;
  /** Grava só os campos que mudaram, no mesmo tenant da transação. */
  gravarParametrosVendas(mudados: Readonly<Record<string, unknown>>): Promise<void>;
  /** Cria em `recebido`; `false` = o `external_id` já existia (RN-PED-01). */
  inserir(id: string, numero: number, p: NovoPedido): Promise<boolean>;
  porExternalId(externalId: string): Promise<PedidoGravado | null>;
  obter(id: string): Promise<PedidoGravado | null>;
  /** `SELECT … FOR UPDATE`: toda transição passa por aqui. */
  obterParaAtualizar(id: string): Promise<PedidoGravado | null>;
  /** Consulta determinística da API REST (RN-INF-24: sem fallback silencioso entre UUID e `external_id`). */
  obterPorIdentificadorRest(
    identificador: IdentificadorRest,
    opcoes?: { readonly incluirInativos?: boolean; readonly paraAtualizar?: boolean },
  ): Promise<PedidoGravado | null>;
  /** Lista delta da API REST ordenada por `(updated_at ASC, id ASC)`, devolvendo até `limite + 1` pedidos com itens. */
  listarDeltaRest(f: FiltroDeltaPedidosRest): Promise<PedidoGravado[]>;
  /** Atualiza somente a observação no cabeçalho (PATCH REST controlado, RN-PED-02). */
  atualizarObservacao(id: string, observacao: string | null): Promise<void>;
  /** Atualiza retorno operacional estruturado do pedido (T-0220): posição operacional, críticas e itens cortados. */
  atualizarRetornoOperacional(id: string, d: AtualizacaoRetornoOperacional): Promise<void>;
  /** Exclusão lógica (RN-INF-18): marca `deleted_at = now()` sem remover fisicamente e devolve o carimbo UTC. */
  inativarLogicamente(id: string): Promise<string>;
  /** Transição pelo gatilho `pedido.validar_status`: transição fora da tabela vira 422 `RN-PED-02` com `possiveis`. */
  atualizarStatus(id: string, status: StatusPedido, pendencias: readonly Pendencia[], validadoEm: Date | null): Promise<void>;
  /** Grava `a_vista` (fora do crédito) na aprovação, com a condição lida naquele momento. */
  atualizarAVista(id: string, aVista: boolean): Promise<void>;
  atualizarPendencias(id: string, pendencias: readonly Pendencia[], validadoEm: Date): Promise<void>;
  atualizarCabecalho(id: string, d: DadosCabecalho): Promise<void>;
  /** Edição do manual: reaproveita o item do mesmo produto, retira o que sobrou (`deleted_at`) e cria os novos. */
  substituirItens(pedidoId: string, itens: readonly NovoItem[]): Promise<void>;
  /** Preço de tabela e desconto máximo da última avaliação, por sequência. */
  atualizarPrecosDeTabela(pedidoId: string, linhas: readonly { sequencia: number; preco_tabela_centavos: number | null; desconto_maximo_bp: number | null }[]): Promise<void>;
  registrarEvento(e: NovoEvento): Promise<void>;
  /**
   * Nota autorizada aplicada (T-0015): grava `quantidade_faturada` por sequência, `valor_faturado_centavos` e o status, sem tocar
   * em pendências. Só o worker tem o GRANT dessas colunas; o gatilho `validar_status` valida a transição.
   */
  aplicarFaturamento(id: string, itens: readonly { sequencia: number; quantidade_faturada: number }[], valorFaturadoCentavos: number, status: StatusPedido): Promise<void>;
  /** Quais destes `evento_id` já estão no histórico do pedido (uma consulta) (idempotência do consumidor de nota). */
  /** Ids dos eventos presentes, na ordem em que foram aplicados ao pedido. */
  eventosRegistrados(pedidoId: string, ids: string[]): Promise<Set<string>>;
  /**
   * Recuo por nota cancelada (T-0015, 0027): só o worker. Liga o GUC `macuxierp.recuo_nota` na transação, grava os itens, o valor e,
   * em comandos separados (o gatilho precisa enxergar o que os anteriores gravaram), o status; desliga o GUC. Roda num savepoint:
   * se o gatilho recusar (MXP02), desfaz o savepoint, deixa a transação utilizável e lança `RecuoRecusadoPeloBanco`.
   */
  aplicarRecuo(id: string, itens: readonly { sequencia: number; quantidade_faturada: number }[], valorFaturadoCentavos: number, status: StatusPedido): Promise<void>;
  registrarAprovacao(a: NovaAprovacao): Promise<void>;
  historico(pedidoId: string): Promise<HistoricoPedido[]>;
  decisao(pedidoId: string): Promise<DecisaoPedido | null>;
  listar(f: FiltroPedidos): Promise<Pagina<LinhaLista>>;
  /** Cada linha do CSV, sem cursor, até `maximo`. */
  listarTodos(f: Omit<FiltroPedidos, 'limite' | 'cursor'>, maximo: number): Promise<LinhaLista[]>;
  compromissoCredito(clienteId: string, exceto: string | null): Promise<number>;
  compromissoEstoque(filialId: string, produtoIds: readonly string[], exceto: string | null): Promise<{ produto_id: string; quantidade: number }[]>;
}

/** Porta de tradução em lote de `external_id` (ou UUID sem `external_id`) para UUID interno do ERP (ADR 0010 / RN-INF-20). */
export interface ResolvedorChavePedidoRest {
  resolver(tx: Transacao, entidade: string, chaves: readonly string[]): Promise<Map<string, string>>;
}

export interface Dependencias {
  repositorios(tx: Transacao): RepoPedidos;
  cadastros: ConsultaCadastrosPedido;
  titulos: ConsultaTitulosPedido;
  notas: NotaEmAberto;
  /** Porta pública do core (ADR 0025): retrato da hierarquia e escopo da equipe. Ausente = sem retrato e sem escopo de equipe. */
  hierarquia?: PortaHierarquia;
  /** Resolvedor de chaves externas do `cadastros` (`criarResolvedorChaveErp`): habilita `*_external_id` no `POST /v1/pedidos`. */
  resolvedorChaves?: ResolvedorChavePedidoRest;
  log?: LogPedido;
}

export const semNotaEmAberto: NotaEmAberto = { temNotaEmAutorizacao: async () => false, notasAutorizadas: async () => [] };
export const semTitulos: ConsultaTitulosPedido = { saldoAbertoCliente: async () => 0 };
