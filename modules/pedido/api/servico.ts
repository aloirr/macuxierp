/**
 * Serviço do pedido: lançar, editar, revalidar, aprovar, recusar, cancelar e receber o pedido do FDV (T-0013 §2 a §5).
 * Roda na transação do tenant do chamador. Toda transição toma `FOR UPDATE` no pedido; a criação e a aprovação tomam
 * antes o advisory lock do cliente (RN-PED-04). Na mesma transação: `pedido_evento`, `aprovacao`, outbox e auditoria.
 * A regra mora no `domain` (funções puras); aqui só se lê, orquestra e grava. Sem dado pessoal em log (regra 8).
 */
import { randomUUID } from 'node:crypto';
import { erros, type DadosAuditoria, type IdentificadorRest, type Perfil, type Transacao } from '@macuxierp/platform-sdk';
import type { CondicaoPagamento, PrecoVigente } from '@macuxierp/cadastros/contracts';
import {
  ClienteRetrato, ParametrosVendasEPedido, Pedido, ProdutoRetrato,
  type AprovarEntrada, type CancelarEntrada, type ClienteParaPedido, type EnderecoEntrega, type MotivoCodigo, type MotivoRecusa, type PedidoFdvEntrada,
  type PedidoManualEntrada, type PedidoRestPatchEntrada, type Pendencia, type PendenciaDetalhada, type ProdutoParaPedido, type RecusarEntrada,
  type ResultadoRecebimentoFdv, type RetornoOperacionalPedidoEntrada, type StatusPedido,
} from '../contracts';
import {
  avaliarPedidoDetalhado, avaliarPrazo, calcularAjustePedido, decidirAprovacao, decidirInativacaoLogicaPedido, decidirPatchPedidoRest,
  decidirPrazoRecebimentoFdv, decidirRecebimentoFdv, decidirRetornoOperacionalPedido, decisaoAutomatica, derivarPosicaoOperacional, descontoLiquidoItem, divergenciaDoTotal, foraDoCredito,
  normalizarMotivoCancelamentoRest, normalizarMotivoRecusaRest, numeroParaExibicao, possiveis, precoBase, regravarRetratoHierarquia,
  resumoDosItens, TEXTO_PRAZO, totalItem, totalizarAjuste, travaCliente, validarTransicao, verificarFracaoDosItens, violacao,
  type AjusteCabecalho, type ItemAjuste, type TotalPedido, type Violacao,
} from '../domain';
import { eventoAprovado, eventoCancelado, eventoRecebido, eventoRecusado, notasAplicadas, type CondicaoDoEvento, type EventoPronto } from './eventos';
import type { AjusteGravado, Dependencias, NovoItem, NovoPedido, PedidoGravado, RepoPedidos, RetratoHierarquia } from './portas';
import { dataNoFuso, erroTransicao, exigir } from './util';

type Ator = { tipo: 'usuario'; id: string; perfil: Perfil } | { tipo: 'sistema' };

/** O que o serviço precisa do contexto: a rota o monta do `ContextoRota`; o recebedor, da outbox e da auditoria do SDK. */
export interface Efeitos {
  tenant_id: string;
  ator: Ator;
  agora: Date;
  /** Grava na outbox da transação e devolve o `id` do envelope (vai para `pedido_evento.evento_id`). */
  publicar(e: EventoPronto): Promise<string>;
  auditar(d: DadosAuditoria): Promise<void>;
}

/** Resposta de criação: 201 novo, 200 repetido do mesmo conteúdo, 409 o mesmo `external_id` com outro conteúdo (RN-PED-01). */
export type ResultadoLancamento = { http: 201 | 200 | 409; pedido: Pedido };

const semValores = (d: readonly PendenciaDetalhada[]): Pendencia[] => d.map(({ esperado: _e, informado: _i, ...p }) => p);

const retratoDoCliente = (c: ClienteParaPedido) => {
  const endereco = c.enderecos.find((e) => e.tipo === 'principal') ?? c.enderecos[0];
  return ClienteRetrato.parse({
    tipo_pessoa: c.tipo_pessoa,
    documento: c.documento,
    razao_social: c.razao_social,
    nome_fantasia: c.nome_fantasia,
    ie: c.ie,
    ind_ie_dest: c.ind_ie_dest,
    endereco,
  });
};
const retratoDoProduto = (p: ProdutoParaPedido, fixarChaveExterna = false) =>
  ProdutoRetrato.parse({
    codigo: p.codigo, descricao: p.descricao, unidade_comercial: p.unidade_comercial, ean: p.ean, ncm: p.ncm, origem: p.origem,
    ...(fixarChaveExterna ? { external_id: p.external_id } : {}),
  });

interface Cadastros {
  cliente: ClienteParaPedido | null;
  filial: { id: string; emissora: boolean; padrao: boolean; inativo: boolean } | null;
  condicao: CondicaoPagamento | null;
  produtos: Map<string, ProdutoParaPedido>;
}

interface ItemParaAvaliar {
  sequencia: number;
  produto_id: string;
  quantidade: number;
  preco_unitario_centavos: number;
  desconto_centavos: number;
  desconto_rateado_centavos?: number;
  acrescimo_rateado_centavos?: number;
}

/** Tabela e preços vigentes já lidos (o pedido manual resolve o preço dos itens antes de avaliar). */
interface PrecosLidos {
  tabela_preco_id: string | null;
  precos: readonly PrecoVigente[];
}

/** RN-PED-10 (1): o financeiro do prazo (`ajuste_pct_bp` do cadastros, aditivo no @1; ausente = 0). */
const financeiroDaCondicao = (c: CondicaoPagamento | null): number => c?.ajuste_pct_bp ?? 0;

type AjusteDaEntrada = Partial<Pick<AjusteCabecalho, 'desconto_pct_bp' | 'acrescimo_pct_bp' | 'desconto_valor_centavos' | 'acrescimo_valor_centavos' | 'ajuste_em'>>;

/** O ajuste do cabeçalho com o neutro nos campos ausentes (pedido do FDV antigo). */
const ajusteDaEntrada = (e: AjusteDaEntrada, financeiro: number): AjusteCabecalho => ({
  desconto_pct_bp: e.desconto_pct_bp ?? 0,
  acrescimo_pct_bp: e.acrescimo_pct_bp ?? 0,
  desconto_valor_centavos: e.desconto_valor_centavos ?? 0,
  acrescimo_valor_centavos: e.acrescimo_valor_centavos ?? 0,
  ajuste_em: e.ajuste_em ?? null,
  financeiro_pct_bp: financeiro,
});

/** O que se grava no cabeçalho: o digitado, o `ajuste_em` derivado quando nulo e o resumo calculado (RN-PED-10). */
const ajusteGravado = (a: AjusteCabecalho, t: TotalPedido): AjusteGravado => ({
  desconto_pct_bp: a.desconto_pct_bp,
  acrescimo_pct_bp: a.acrescimo_pct_bp,
  desconto_valor_centavos: a.desconto_valor_centavos,
  acrescimo_valor_centavos: a.acrescimo_valor_centavos,
  ajuste_em: a.ajuste_em ?? (a.desconto_pct_bp + a.acrescimo_pct_bp > 0 ? 'pct' : a.desconto_valor_centavos + a.acrescimo_valor_centavos > 0 ? 'valor' : null),
  financeiro_pct_bp: a.financeiro_pct_bp,
  subtotal_itens_centavos: t.subtotal_itens_centavos,
  desconto_cabecalho_centavos: t.desconto_cabecalho_centavos,
  acrescimo_cabecalho_centavos: t.acrescimo_cabecalho_centavos,
  financeiro_info_centavos: t.financeiro_info_centavos,
});

export function criarServico(deps: Dependencias) {
  const { cadastros, titulos, notas } = deps;
  const log = (fx: Efeitos, dados: Record<string, unknown>, mensagem: string) =>
    deps.log?.info({ modulo: 'pedido', tenant_id: fx.tenant_id, ...dados }, mensagem);

  const carregar = async (tx: Transacao, d: { cliente_id: string; filial_id: string; condicao_pagamento_id: string | null; produto_ids: readonly string[] }): Promise<Cadastros> => {
    const ids = [...new Set(d.produto_ids)];
    const [cliente, filial, condicao, produtos] = await Promise.all([
      cadastros.cliente(tx, d.cliente_id),
      cadastros.filial(tx, d.filial_id),
      d.condicao_pagamento_id ? cadastros.condicao(tx, d.condicao_pagamento_id) : Promise.resolve(null),
      cadastros.produtos(tx, ids),
    ]);
    return { cliente, filial, condicao, produtos: new Map(produtos.map((p) => [p.id, p])) };
  };

  /** Referências do pedido manual: o que não existe no cadastro é 400 (`REF`); inativo é pendência, não erro. */
  const violacoesDeReferencia = (cad: Cadastros, d: { condicao_pagamento_id: string | null; itens: readonly { produto_id: string }[] }): Violacao[] => {
    const v: Violacao[] = [];
    if (!cad.cliente) v.push(violacao('REF', 'cliente_id', 'Cliente inexistente'));
    if (!cad.filial) v.push(violacao('REF', 'filial_id', 'Filial inexistente'));
    if (d.condicao_pagamento_id && !cad.condicao) v.push(violacao('REF', 'condicao_pagamento_id', 'Condição de pagamento inexistente'));
    d.itens.forEach((i, n) => {
      if (!cad.produtos.has(i.produto_id)) v.push(violacao('REF', `itens[${n}].produto_id`, 'Produto inexistente'));
    });
    return v;
  };

  /** RN-PED-07: 422 `RN-PED-07` no campo `condicao_pagamento_id` (pedido manual, lançamento e edição). */
  const violacoesDePrazo = (condicao: Cadastros['condicao'], cliente: ClienteParaPedido): Violacao[] => {
    const falha = avaliarPrazo(condicao, cliente);
    if (falha === null) return [];
    return [violacao('RN-PED-07', 'condicao_pagamento_id', TEXTO_PRAZO[falha])];
  };

  const avaliar = async (
    tx: Transacao,
    repo: RepoPedidos,
    cad: Cadastros & { cliente: ClienteParaPedido; filial: NonNullable<Cadastros['filial']> },
    d: { pedido_id: string | null; emitido_em: string; filial_id: string; cliente_id: string; condicao_pagamento_id: string | null; itens: readonly ItemParaAvaliar[]; financeiro_pct_bp?: number },
    lidos?: PrecosLidos,
  ) => {
    const data = dataNoFuso(d.emitido_em);
    const tabela = lidos ? lidos.tabela_preco_id : (cad.cliente.tabela_preco_id ?? (await cadastros.tabelaPadrao(tx, data)));
    const produtoIds = [...new Set(d.itens.map((i) => i.produto_id))];
    const precos = lidos ? lidos.precos : tabela ? await cadastros.precosVigentes(tx, { tabela_preco_id: tabela, filial_id: d.filial_id, produto_ids: produtoIds, data }) : [];
    const [saldos, estoque, credito, abertos] = await Promise.all([
      cadastros.saldos(tx, d.filial_id, produtoIds),
      repo.compromissoEstoque(d.filial_id, produtoIds, d.pedido_id),
      repo.compromissoCredito(d.cliente_id, d.pedido_id),
      titulos.saldoAbertoCliente(tx, d.cliente_id),
    ]);
    const detalhadas = avaliarPedidoDetalhado({
      cliente: { inativo: cad.cliente.inativo, limite_credito_centavos: cad.cliente.limite_credito_centavos, prazo_medio_dias: cad.cliente.prazo_medio_dias },
      filial: cad.filial,
      condicao_pagamento_id: d.condicao_pagamento_id,
      condicao: cad.condicao,
      itens: d.itens,
      produtos: [...cad.produtos.values()].map((p) => ({ id: p.id, inativo: p.inativo })),
      precos,
      saldos,
      compromisso_estoque: estoque,
      titulos_abertos_centavos: abertos,
      compromisso_credito_centavos: credito,
      financeiro_pct_bp: d.financeiro_pct_bp ?? 0,
    });
    return { detalhadas, condicao: cad.condicao, tabela_preco_id: tabela, precos: new Map(precos.map((p) => [p.produto_id, p])) };
  };

  /** Reavalia um pedido gravado (aprovar, revalidar e a tela de detalhe). Nulo = o cadastro não responde mais. */
  const reavaliar = async (tx: Transacao, repo: RepoPedidos, p: PedidoGravado) => {
    const cad = await carregar(tx, { cliente_id: p.cliente_id, filial_id: p.filial_id, condicao_pagamento_id: p.condicao_pagamento_id, produto_ids: p.itens.map((i) => i.produto_id) });
    if (!cad.cliente || !cad.filial) return null;
    return avaliar(tx, repo, { ...cad, cliente: cad.cliente, filial: cad.filial }, { ...p, pedido_id: p.id, itens: p.itens.map((i) => ({ ...i })), financeiro_pct_bp: p.financeiro_pct_bp ?? 0 });
  };

  const exigirTransicao = (de: StatusPedido, para: StatusPedido): void => {
    const r = validarTransicao(de, para);
    if (!r.ok) throw erroTransicao(possiveis(de), r.mensagem);
  };

  const rotuloAtor = (fx: Efeitos) => ({ ator_tipo: fx.ator.tipo, ator_id: fx.ator.tipo === 'usuario' ? fx.ator.id : null });
  const sistema = { ator_tipo: 'sistema' as const, ator_id: null };

  const resumo = (p: PedidoGravado) => ({
    numero: p.numero, origem: p.origem, status: p.status, filial_id: p.filial_id, cliente_id: p.cliente_id, total_centavos: p.total_centavos, itens: p.itens.length,
  });

  /**
   * RN-CAD-22: supervisor e gerente do vendedor no momento (`agora`), pela porta do core. O pedido guarda o id do
   * `cadastros.vendedor`; a hierarquia é do usuário dele. Sem a porta ligada, sem vendedor ou sem usuário: trio nulo.
   */
  const retratoDaHierarquia = async (tx: Transacao, fx: Efeitos, vendedorId: string | null): Promise<RetratoHierarquia> => {
    const vazio: RetratoHierarquia = { supervisor_id: null, gerente_id: null, hierarquia_em: null };
    if (!deps.hierarquia || vendedorId === null) return vazio;
    const usuarioId = await deps.cadastros.usuarioDoVendedor(tx, vendedorId);
    if (usuarioId === null) return vazio;
    const h = await deps.hierarquia.hierarquiaDe(usuarioId);
    return { supervisor_id: h?.supervisor_id ?? null, gerente_id: h?.gerente_id ?? null, hierarquia_em: fx.agora.toISOString() };
  };

  const detalhar = async (tx: Transacao, repo: RepoPedidos, p: PedidoGravado): Promise<Pedido> => {
    const [historico, decisao] = await Promise.all([repo.historico(p.id), repo.decisao(p.id)]);
    // Os valores esperado e informado não são gravados: no pedido em análise, a tela os recebe da avaliação de agora,
    // casando por (codigo, sequencia, produto_id). A lista continua a gravada: pendência nova da reavaliação não entra.
    const viva = p.status === 'em_analise' ? await reavaliar(tx, repo, p) : null;
    const chavePendencia = (x: Pendencia) => `${x.codigo}|${x.sequencia ?? ''}|${x.produto_id ?? ''}`;
    const valores = new Map((viva?.detalhadas ?? []).map((x) => [chavePendencia(x), x] as const));
    const pendencias: PendenciaDetalhada[] = p.pendencias.map((x) => {
      const v = valores.get(chavePendencia(x));
      return { ...x, esperado: v?.esperado ?? null, informado: v?.informado ?? null };
    });
    const { prefixo } = ParametrosVendasEPedido.pick({ prefixo: true }).catch({ prefixo: '' }).parse(await repo.lerParametrosVendas());
    // RN-PED-10/11 (T-0158): o resumo da lista e a divergência do total do FDV, derivados na leitura.
    const resumo = resumoDosItens(p.itens, { desconto_cabecalho_centavos: p.desconto_cabecalho_centavos ?? 0, acrescimo_cabecalho_centavos: p.acrescimo_cabecalho_centavos ?? 0, financeiro_info_centavos: p.financeiro_info_centavos ?? 0 });
    return Pedido.parse({
      ...p,
      subtotal_itens_centavos: p.subtotal_itens_centavos ?? undefined,
      valor_tabela_centavos: resumo.valor_tabela_centavos,
      desconto_centavos: resumo.desconto_centavos,
      desconto_efetivo_pct_bp: resumo.desconto_pct_bp,
      acrescimo_centavos: resumo.acrescimo_centavos,
      acrescimo_efetivo_pct_bp: resumo.acrescimo_pct_bp,
      divergencia_total_centavos: p.origem === 'fdv' ? divergenciaDoTotal(p.total_informado_centavos, p.total_centavos) : null,
      // RN-PED-08: o prefixo só enfeita a exibição; sem prefixo gravado o campo nem sai (resposta de hoje).
      ...(prefixo ? { numero_exibicao: numeroParaExibicao(p.numero, prefixo) } : {}),
      pedido_uuid: p.origem === 'fdv' ? p.external_id : null,
      // RN-PED-10 (2): o desconto líquido da linha vem do domain; a web só formata.
      itens: p.itens.map((i) => ({ ...i, desconto_liquido_centavos: descontoLiquidoItem(i) })),
      pendencias,
      historico,
      decisao,
      posicao_operacional: p.posicao_operacional == null ? null : derivarPosicaoOperacional(p.status, p.posicao_operacional),
      criticas: p.criticas ?? [],
      itens_cortados: p.itens_cortados ?? [],
    });
  };

  const aprovacaoAutomatica = (repo: RepoPedidos, fx: Efeitos, pedidoId: string): Promise<void> =>
    repo.registrarAprovacao({ pedido_id: pedidoId, decisao: 'aprovado', automatica: true, decidido_por: null, perfil: null, pendencias_aceitas: [], justificativa: null, motivo_codigo: null, motivo_texto: null, decidido_em: fx.agora });

  /** Criação: `recebido` dura só a transação; a decisão automática leva ao status final (P8). */
  const registrarCriacao = async (
    repo: RepoPedidos,
    fx: Efeitos,
    p: PedidoGravado,
    decisao: { status: 'aprovado' | 'em_analise'; pendencias: Pendencia[]; validado: boolean },
    condicao: CondicaoDoEvento,
  ): Promise<void> => {
    const final: PedidoGravado = { ...p, status: decisao.status, pendencias: decisao.pendencias };
    const idRecebido = await fx.publicar(eventoRecebido(final));
    await repo.registrarEvento({ pedido_id: p.id, de: null, para: 'recebido', ...rotuloAtor(fx), motivo_codigo: null, motivo_texto: null, pendencias: null, evento_id: idRecebido, ocorrido_em: fx.agora });
    await repo.atualizarStatus(p.id, decisao.status, decisao.pendencias, decisao.validado ? fx.agora : null);
    let idAprovado: string | null = null;
    if (decisao.status === 'aprovado') {
      idAprovado = await fx.publicar(eventoAprovado(final, 'recebido', true, condicao));
      // Pedido do FDV: decidido na origem, sem linha em `aprovacao` (T-0013 §2 e §7, ADR 0007).
      if (p.origem !== 'fdv') await aprovacaoAutomatica(repo, fx, p.id);
    }
    await repo.registrarEvento({ pedido_id: p.id, de: 'recebido', para: decisao.status, ...sistema, motivo_codigo: null, motivo_texto: null, pendencias: decisao.pendencias, evento_id: idAprovado ?? idRecebido, ocorrido_em: fx.agora });
  };

  /** em_analise → aprovado pelo sistema (revalidação ou edição sem pendência). */
  const aprovarSozinho = async (repo: RepoPedidos, fx: Efeitos, p: PedidoGravado, condicao: CondicaoDoEvento): Promise<void> => {
    const final: PedidoGravado = { ...p, status: 'aprovado', pendencias: [] };
    await repo.atualizarAVista(p.id, foraDoCredito(condicao));
    await repo.atualizarStatus(p.id, 'aprovado', [], fx.agora);
    const idEvento = await fx.publicar(eventoAprovado(final, 'em_analise', true, condicao));
    await aprovacaoAutomatica(repo, fx, p.id);
    await repo.registrarEvento({ pedido_id: p.id, de: 'em_analise', para: 'aprovado', ...sistema, motivo_codigo: null, motivo_texto: null, pendencias: [], evento_id: idEvento, ocorrido_em: fx.agora });
  };

  /** Preço de tabela e desconto máximo da avaliação de agora, por item gravado. */
  const gravarPrecosDeTabela = (repo: RepoPedidos, p: PedidoGravado, precos: ReadonlyMap<string, { preco_centavos: number; desconto_maximo_bp: number }>): Promise<void> =>
    repo.atualizarPrecosDeTabela(p.id, p.itens.map((i) => ({ sequencia: i.sequencia, preco_tabela_centavos: precos.get(i.produto_id)?.preco_centavos ?? null, desconto_maximo_bp: precos.get(i.produto_id)?.desconto_maximo_bp ?? null })));

  const obterOu404 = async (repo: RepoPedidos, id: string): Promise<PedidoGravado> => {
    const p = await repo.obter(id);
    if (!p) throw erros.naoEncontrado('Pedido');
    return p;
  };

  /** `FOR UPDATE` do pedido; se ele sumiu entre a leitura e a trava, 404. */
  const travarOu404 = async (repo: RepoPedidos, id: string): Promise<PedidoGravado> => {
    const p = await repo.obterParaAtualizar(id);
    if (!p) throw erros.naoEncontrado('Pedido');
    return p;
  };

  /** Pedido manual: os itens já com o preço resolvido, numerados, com preço de tabela, desconto máximo e rateio do cabeçalho. */
  const itensManuais = (
    itens: readonly (ItemAjuste & { produto_id: string })[],
    total: TotalPedido,
    cad: Cadastros,
    precos: ReadonlyMap<string, { preco_centavos: number; desconto_maximo_bp: number }>,
  ): NovoItem[] =>
    itens.map((i, n) => {
      const preco = precos.get(i.produto_id);
      const rateado = total.itens[n];
      return {
        sequencia: n + 1,
        produto_id: i.produto_id,
        produto_retrato: retratoDoProduto(cad.produtos.get(i.produto_id) as ProdutoParaPedido),
        quantidade: i.quantidade,
        unidade_venda: null,
        fator_venda: null,
        quantidade_venda: null,
        preco_unitario_centavos: i.preco_unitario_centavos,
        preco_tabela_centavos: preco?.preco_centavos ?? null,
        desconto_maximo_bp: preco?.desconto_maximo_bp ?? null,
        desconto_centavos: i.desconto_centavos,
        total_centavos: rateado?.total_centavos ?? 0,
        total_informado_centavos: null,
        aplicacao: null,
        desconto_rateado_centavos: rateado?.desconto_rateado_centavos ?? 0,
        acrescimo_rateado_centavos: rateado?.acrescimo_rateado_centavos ?? 0,
      };
    });

  const enderecoDeEntrega = (cliente: ClienteParaPedido, enderecoId: string | null): { entrega: EnderecoEntrega | null; v: Violacao[] } => {
    if (enderecoId === null) return { entrega: null, v: [] };
    const e = cliente.enderecos.find((x) => x.id === enderecoId);
    if (!e) return { entrega: null, v: [violacao('REF', 'endereco_entrega_id', 'Endereço do cliente inexistente')] };
    const { id: _id, ...resto } = e;
    return { entrega: { endereco_id: enderecoId, retrato: { ...resto, municipio_nome: e.municipio_nome ?? null } }, v: [] };
  };

  const mesmoConteudo = (g: PedidoGravado, e: PedidoManualEntrada): boolean =>
    g.filial_id === e.filial_id &&
    g.cliente_id === e.cliente_id &&
    (e.vendedor_id === null || e.vendedor_id === g.vendedor_id) &&
    g.condicao_pagamento_id === e.condicao_pagamento_id &&
    g.observacao === e.observacao &&
    (g.desconto_pct_bp ?? 0) === e.desconto_pct_bp && (g.acrescimo_pct_bp ?? 0) === e.acrescimo_pct_bp &&
    (g.desconto_valor_centavos ?? 0) === e.desconto_valor_centavos && (g.acrescimo_valor_centavos ?? 0) === e.acrescimo_valor_centavos &&
    g.itens.length === e.itens.length &&
    g.itens.every((i, n) => {
      const x = e.itens[n];
      return x !== undefined && i.produto_id === x.produto_id && i.quantidade === x.quantidade && (x.preco_unitario_centavos === null || i.preco_unitario_centavos === x.preco_unitario_centavos) && i.desconto_centavos === x.desconto_centavos;
    });

  /** Modalidade do frete (RN-PED-10 (4)): a informada ou a padrão do tenant (`CIF` se não configurada). */
  const modalidadeDoFrete = async (repo: RepoPedidos, informada: 'CIF' | 'FOB' | null | undefined): Promise<'CIF' | 'FOB'> =>
    informada ?? ParametrosVendasEPedido.shape.frete_modalidade_padrao.catch('CIF').parse((await repo.lerParametrosVendas()).frete_modalidade_padrao);

  /**
   * Passo comum do lançamento e da edição: carrega o cadastro, valida referências, resolve o preço dos itens (preço base da
   * tabela quando o item vem sem preço, RN-PED-10 (1)), confere itens, endereço e ajuste (400/422) e calcula o total.
   */
  const prepararManual = async (tx: Transacao, entrada: PedidoManualEntrada, emitidoEm: string) => {
    const brutos = entrada.itens.map((i, n) => ({ sequencia: n + 1, ...i }));
    const carregado = await carregar(tx, { cliente_id: entrada.cliente_id, filial_id: entrada.filial_id, condicao_pagamento_id: entrada.condicao_pagamento_id, produto_ids: brutos.map((i) => i.produto_id) });
    exigir(violacoesDeReferencia(carregado, { condicao_pagamento_id: entrada.condicao_pagamento_id, itens: brutos }));
    const cad = carregado as Cadastros & { cliente: ClienteParaPedido; filial: NonNullable<Cadastros['filial']> };
    const data = dataNoFuso(emitidoEm);
    const tabela = entrada.tabela_preco_id ?? cad.cliente.tabela_preco_id ?? (await cadastros.tabelaPadrao(tx, data));
    const produtoIds = [...new Set(brutos.map((i) => i.produto_id))];
    const precosLidos = tabela ? await cadastros.precosVigentes(tx, { tabela_preco_id: tabela, filial_id: entrada.filial_id, produto_ids: produtoIds, data }) : [];
    const doProduto = new Map(precosLidos.map((p) => [p.produto_id, p]));
    const financeiro = financeiroDaCondicao(cad.condicao);
    const semPreco: Violacao[] = [];
    const itens = brutos.map((i, n): ItemAjuste & { produto_id: string } => {
      const daTabela = doProduto.get(i.produto_id)?.preco_centavos ?? null;
      const preco = i.preco_unitario_centavos ?? (daTabela === null ? null : precoBase(daTabela, financeiro));
      if (preco === null) semPreco.push(violacao('RN-PED-03', `itens[${n}].preco_unitario_centavos`, 'Informe o preço: o produto não tem preço na tabela'));
      return { sequencia: i.sequencia, produto_id: i.produto_id, quantidade: i.quantidade, preco_unitario_centavos: preco ?? 0, desconto_centavos: i.desconto_centavos, preco_tabela_centavos: daTabela };
    });
    exigir(semPreco);
    // RN-CAD-17: fração só em KG e M (422 `RN-CAD-17` em `itens[N].quantidade`), no lançamento e na edição, antes de gravar.
    exigir(verificarFracaoDosItens(itens, (id) => cad.produtos.get(id)?.unidade_comercial));
    // RN-PED-07: o pedido manual não grava com prazo incompleto ou não permitido ao cliente (422, sem pendência de análise).
    exigir(violacoesDePrazo(cad.condicao, cad.cliente));
    const entrega = enderecoDeEntrega(cad.cliente, entrada.endereco_entrega_id);
    exigir(entrega.v);
    // RN-PED-09/10: exclusões do ajuste (422 `RN-PED-09` no campo) e total recalculado pelos itens.
    const ajuste = ajusteDaEntrada(entrada, financeiro);
    const calculo = calcularAjustePedido(itens, ajuste);
    if (!calculo.ok) exigir(calculo.violacoes);
    const total = (calculo as { ok: true; total: TotalPedido }).total;
    return { itens, cad, entrega: entrega.entrega, lidos: { tabela_preco_id: tabela, precos: precosLidos } satisfies PrecosLidos, ajuste, total };
  };

  const repetido = async (tx: Transacao, repo: RepoPedidos, g: PedidoGravado, e: PedidoManualEntrada): Promise<ResultadoLancamento> => ({
    http: mesmoConteudo(g, e) ? 200 : 409,
    pedido: await detalhar(tx, repo, g),
  });

  /** Os itens da avaliação com o rateio do cabeçalho (RN-PED-10 (2)): a pendência de desconto mede o líquido. */
  const itensComRateio = (itens: readonly ItemAjuste[], total: TotalPedido): ItemParaAvaliar[] =>
    itens.map((i, n) => ({
      ...(i as ItemAjuste & { produto_id: string }),
      desconto_rateado_centavos: total.itens[n]?.desconto_rateado_centavos ?? 0,
      acrescimo_rateado_centavos: total.itens[n]?.acrescimo_rateado_centavos ?? 0,
    }));

  // ---- Lançamento manual (RF-PED-02) e criação externa REST (T-0168 Fase 3A) ----
  async function lancarInterno(tx: Transacao, fx: Efeitos, entrada: PedidoManualEntrada, criadoPor: string | null): Promise<ResultadoLancamento> {
    const repo = deps.repositorios(tx);
    const verificarExternalIdExistente = async (externalId: string): Promise<ResultadoLancamento | null> => {
      const existente = await repo.obterPorIdentificadorRest({ tipo: 'external_id', externalId }, { incluirInativos: true });
      if (!existente) return null;
      if ((existente.deleted_at ?? null) !== null) {
        throw erros.conflito('O external_id já pertence a um pedido inativado');
      }
      if (existente.origem === 'bko') return repetido(tx, repo, existente, entrada);
      throw erros.conflito('O external_id já pertence a um pedido do FDV');
    };
    if (entrada.external_id) {
      const existente = await verificarExternalIdExistente(entrada.external_id);
      if (existente) return existente;
    }
    const emitido = fx.agora.toISOString();
    const { itens, cad, entrega, lidos, ajuste, total } = await prepararManual(tx, entrada, emitido);
    const { cliente } = cad;

    await repo.travarCliente(travaCliente(fx.tenant_id, entrada.cliente_id));
    if (entrada.external_id) {
      const aposTrava = await verificarExternalIdExistente(entrada.external_id);
      if (aposTrava) return aposTrava;
    }
    const av = await avaliar(tx, repo, cad, { pedido_id: null, emitido_em: emitido, filial_id: entrada.filial_id, cliente_id: entrada.cliente_id, condicao_pagamento_id: entrada.condicao_pagamento_id, itens: itensComRateio(itens, total), financeiro_pct_bp: ajuste.financeiro_pct_bp }, lidos);
    const id = randomUUID();
    const numero = await repo.proximoNumero();
    const vendedorManual = entrada.vendedor_id ?? cliente.vendedor_id;
    const retrato = regravarRetratoHierarquia({ momento: 'criacao' }) ? await retratoDaHierarquia(tx, fx, vendedorManual) : null;
    const novo: NovoPedido = {
      id,
      origem: 'bko',
      external_id: entrada.external_id ?? null,
      filial_id: entrada.filial_id,
      cliente_id: entrada.cliente_id,
      vendedor_id: vendedorManual,
      ...retrato,
      condicao_pagamento_id: entrada.condicao_pagamento_id,
      a_vista: foraDoCredito(cad.condicao),
      tabela_preco_id: av.tabela_preco_id,
      cliente_retrato: retratoDoCliente(cliente),
      endereco_entrega: entrega,
      frete: { modalidade: await modalidadeDoFrete(repo, entrada.frete_modalidade), transportadora: null },
      emitido_em: emitido,
      aprovado_origem_em: null,
      observacao: entrada.observacao,
      total_centavos: total.total_centavos,
      total_informado_centavos: null,
      pendencias: [],
      validado_em: null,
      criado_por: criadoPor,
      ...ajusteGravado(ajuste, total),
      itens: itensManuais(itens, total, cad, av.precos),
    };
    if (!(await repo.inserir(id, numero, novo))) {
      // Corrida no índice único do external_id (RN-PED-01): o outro lançamento confirmou primeiro.
      const outro = await verificarExternalIdExistente(entrada.external_id as string);
      if (outro) return outro;
      throw erros.conflito('Não foi possível lançar o pedido: tente de novo');
    }
    const criado = await obterOu404(repo, id);
    const pendencias = semValores(av.detalhadas);
    await registrarCriacao(repo, fx, criado, { status: decisaoAutomatica(pendencias), pendencias, validado: true }, av.condicao);
    const final = await obterOu404(repo, id);
    await fx.auditar({ acao: 'pedido.lancar', entidade: 'pedido', entidade_id: id, antes: null, depois: resumo(final) });
    log(fx, { pedido_id: id, acao: 'lancar', status: final.status, pendencias: pendencias.map((x) => x.codigo) }, 'pedido lançado');
    return { http: 201, pedido: await detalhar(tx, repo, final) };
  }

  async function lancar(tx: Transacao, fx: Efeitos, entrada: PedidoManualEntrada): Promise<ResultadoLancamento> {
    if (fx.ator.tipo !== 'usuario') throw new RangeError('lançamento manual exige usuário');
    return lancarInterno(tx, fx, entrada, fx.ator.id);
  }

  async function lancarViaRest(tx: Transacao, fx: Efeitos, entrada: PedidoManualEntrada): Promise<ResultadoLancamento> {
    return lancarInterno(tx, fx, entrada, fx.ator.tipo === 'usuario' ? fx.ator.id : null);
  }

  // ---- Edição do pedido manual em análise (RF-PED-02, P7) ----
  async function editar(tx: Transacao, fx: Efeitos, id: string, entrada: PedidoManualEntrada, ifMatch: string): Promise<Pedido> {
    const repo = deps.repositorios(tx);
    const previo = await obterOu404(repo, id);
    if (previo.origem !== 'bko') throw erros.regra('RN-PED-02', 'O pedido do FDV não se edita no ERP');
    // Cliente antigo e novo, em ordem fixa, para duas edições cruzadas não se travarem.
    const chaves = [...new Set([previo.cliente_id, entrada.cliente_id])].map((c) => travaCliente(fx.tenant_id, c)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    for (const k of chaves) await repo.travarCliente(k);
    const p = await travarOu404(repo, id);
    if (p.updated_at !== ifMatch) throw erros.conflito('O pedido foi alterado por outra pessoa: recarregue e tente de novo');
    if (p.status !== 'em_analise') throw erroTransicao(possiveis(p.status), 'Só o pedido em análise pode ser editado');

    const { itens, cad, entrega, lidos, ajuste, total } = await prepararManual(tx, entrada, p.emitido_em);
    const { cliente } = cad;

    const av = await avaliar(tx, repo, cad, { pedido_id: id, emitido_em: p.emitido_em, filial_id: entrada.filial_id, cliente_id: entrada.cliente_id, condicao_pagamento_id: entrada.condicao_pagamento_id, itens: itensComRateio(itens, total), financeiro_pct_bp: ajuste.financeiro_pct_bp }, lidos);
    const vendedorNovo = entrada.vendedor_id ?? cliente.vendedor_id;
    const trocou = regravarRetratoHierarquia({ momento: 'troca_vendedor', vendedor_anterior: p.vendedor_id, vendedor_novo: vendedorNovo });
    await repo.atualizarCabecalho(id, {
      filial_id: entrada.filial_id,
      cliente_id: entrada.cliente_id,
      vendedor_id: vendedorNovo,
      ...(trocou ? { retrato_hierarquia: await retratoDaHierarquia(tx, fx, vendedorNovo) } : {}),
      condicao_pagamento_id: entrada.condicao_pagamento_id,
      a_vista: foraDoCredito(cad.condicao),
      tabela_preco_id: av.tabela_preco_id,
      cliente_retrato: retratoDoCliente(cliente),
      endereco_entrega: entrega,
      observacao: entrada.observacao,
      total_centavos: total.total_centavos,
      frete: { modalidade: await modalidadeDoFrete(repo, entrada.frete_modalidade ?? p.frete?.modalidade), transportadora: p.frete?.transportadora ?? null },
      ...ajusteGravado(ajuste, total),
    });
    await repo.substituirItens(id, itensManuais(itens, total, cad, av.precos));
    const pendencias = semValores(av.detalhadas);
    const atual = await obterOu404(repo, id);
    if (pendencias.length === 0) await aprovarSozinho(repo, fx, atual, av.condicao);
    else await repo.atualizarPendencias(id, pendencias, fx.agora);
    const final = await obterOu404(repo, id);
    await fx.auditar({ acao: 'pedido.editar', entidade: 'pedido', entidade_id: id, antes: resumo(p), depois: resumo(final) });
    log(fx, { pedido_id: id, acao: 'editar', status: final.status, pendencias: pendencias.map((x) => x.codigo) }, 'pedido editado');
    return detalhar(tx, repo, final);
  }

  // ---- Revalidação (RF-PED-03) ----
  async function revalidar(tx: Transacao, fx: Efeitos, id: string): Promise<Pedido> {
    const repo = deps.repositorios(tx);
    const previo = await obterOu404(repo, id);
    await repo.travarCliente(travaCliente(fx.tenant_id, previo.cliente_id));
    const p = await travarOu404(repo, id);
    if (p.status !== 'em_analise') throw erroTransicao(possiveis(p.status), 'Só o pedido em análise pode ser revalidado');
    const av = await reavaliar(tx, repo, p);
    if (!av) throw erros.validacao({ cliente_id: 'Cadastro do pedido não encontrado' });
    const pendencias = semValores(av.detalhadas);
    await gravarPrecosDeTabela(repo, p, av.precos);
    if (pendencias.length === 0) await aprovarSozinho(repo, fx, p, av.condicao);
    else await repo.atualizarPendencias(id, pendencias, fx.agora);
    const final = await obterOu404(repo, id);
    await fx.auditar({ acao: 'pedido.revalidar', entidade: 'pedido', entidade_id: id, antes: { status: p.status, pendencias: p.pendencias.map((x) => x.codigo) }, depois: { status: final.status, pendencias: pendencias.map((x) => x.codigo) } });
    log(fx, { pedido_id: id, acao: 'revalidar', status: final.status, pendencias: pendencias.map((x) => x.codigo) }, 'pedido revalidado');
    return detalhar(tx, repo, final);
  }

  const aprovarInterno = async (
    tx: Transacao,
    repo: RepoPedidos,
    fx: Efeitos,
    p: PedidoGravado,
    opcoes: {
      justificativa?: string;
      automaticaSeSemPendencia?: boolean;
      decididoPor: string | null;
      perfil: Perfil | null;
      viaRest?: boolean;
    },
  ): Promise<PedidoGravado> => {
    const av = await reavaliar(tx, repo, p);
    if (!av) throw erros.validacao({ cliente_id: 'Cadastro do pedido não encontrado' });
    const pendencias = semValores(av.detalhadas);
    const d = decidirAprovacao(pendencias, opcoes.justificativa, p.origem === 'fdv' ? 'fdv' : 'manual');
    if (!d.ok) {
      if (d.tipo === 'regra') throw erros.regra(d.rn, d.mensagem, undefined, { bloqueantes: d.bloqueantes.map((b) => b.codigo) });
      throw erros.validacao({ [d.campo]: d.mensagem });
    }
    await gravarPrecosDeTabela(repo, p, av.precos);
    await repo.atualizarAVista(p.id, foraDoCredito(av.condicao));
    await repo.atualizarStatus(p.id, 'aprovado', d.pendencias_gravar, fx.agora);
    const final = await obterOu404(repo, p.id);
    const automatica = opcoes.automaticaSeSemPendencia === true && d.pendencias_aceitas.length === 0 && d.justificativa === null;
    const idEvento = await fx.publicar(eventoAprovado(final, p.status, automatica, av.condicao));
    await repo.registrarAprovacao({
      pedido_id: p.id,
      decisao: 'aprovado',
      automatica,
      decidido_por: automatica ? null : opcoes.decididoPor,
      perfil: opcoes.perfil,
      pendencias_aceitas: d.pendencias_aceitas,
      justificativa: d.justificativa,
      motivo_codigo: null,
      motivo_texto: null,
      decidido_em: fx.agora,
    });
    await repo.registrarEvento({
      pedido_id: p.id,
      de: p.status,
      para: 'aprovado',
      ...rotuloAtor(fx),
      motivo_codigo: null,
      motivo_texto: null,
      pendencias: d.pendencias_gravar,
      evento_id: idEvento,
      ocorrido_em: fx.agora,
    });
    const codigosAceitos = d.pendencias_aceitas.map((x) => x.codigo);
    await fx.auditar({
      acao: 'pedido.aprovar',
      entidade: 'pedido',
      entidade_id: p.id,
      antes: { status: p.status },
      depois: opcoes.viaRest
        ? { status: 'aprovado', pendencias_aceitas: codigosAceitos, via_rest: true }
        : { status: 'aprovado', pendencias_aceitas: codigosAceitos, com_justificativa: d.justificativa !== null },
    });
    log(
      fx,
      { pedido_id: p.id, acao: opcoes.viaRest ? 'aprovar_rest' : 'aprovar', status: 'aprovado', pendencias_aceitas: codigosAceitos },
      opcoes.viaRest ? 'pedido aprovado via API REST' : 'pedido aprovado',
    );
    return final;
  };

  const recusarInterno = async (
    repo: RepoPedidos,
    fx: Efeitos,
    p: PedidoGravado,
    opcoes: {
      motivo_codigo: MotivoRecusa;
      motivo_texto: string | null;
      decididoPor: string | null;
      perfil: Perfil | null;
      viaRest?: boolean;
      registrarAuditoria?: boolean;
    },
  ): Promise<PedidoGravado> => {
    await repo.atualizarStatus(p.id, 'recusado', p.pendencias, null);
    const final = await obterOu404(repo, p.id);
    const idEvento = await fx.publicar(eventoRecusado(final, p.status, opcoes.motivo_codigo, opcoes.motivo_texto));
    await repo.registrarAprovacao({
      pedido_id: p.id,
      decisao: 'recusado',
      automatica: false,
      decidido_por: opcoes.decididoPor,
      perfil: opcoes.perfil,
      pendencias_aceitas: [],
      justificativa: null,
      motivo_codigo: opcoes.motivo_codigo,
      motivo_texto: opcoes.motivo_texto,
      decidido_em: fx.agora,
    });
    await repo.registrarEvento({
      pedido_id: p.id,
      de: p.status,
      para: 'recusado',
      ...rotuloAtor(fx),
      motivo_codigo: opcoes.motivo_codigo,
      motivo_texto: opcoes.motivo_texto,
      pendencias: null,
      evento_id: idEvento,
      ocorrido_em: fx.agora,
    });
    if (opcoes.registrarAuditoria !== false) {
      await fx.auditar({
        acao: 'pedido.recusar',
        entidade: 'pedido',
        entidade_id: p.id,
        antes: { status: p.status },
        depois: { status: 'recusado', motivo_codigo: opcoes.motivo_codigo, ...(opcoes.viaRest ? { via_rest: true } : {}) },
      });
      log(
        fx,
        { pedido_id: p.id, acao: opcoes.viaRest ? 'recusar_rest' : 'recusar', status: 'recusado', motivo_codigo: opcoes.motivo_codigo },
        opcoes.viaRest ? 'pedido recusado via API REST' : 'pedido recusado',
      );
    }
    return final;
  };

  // ---- Aprovação humana (RN-PED-03) ----
  async function aprovar(tx: Transacao, fx: Efeitos, id: string, entrada: AprovarEntrada): Promise<Pedido> {
    const repo = deps.repositorios(tx);
    if (fx.ator.tipo !== 'usuario') throw new RangeError('aprovação humana exige usuário');
    const previo = await obterOu404(repo, id);
    await repo.travarCliente(travaCliente(fx.tenant_id, previo.cliente_id));
    const p = await travarOu404(repo, id);
    exigirTransicao(p.status, 'aprovado');
    const final = await aprovarInterno(tx, repo, fx, p, {
      justificativa: entrada.justificativa,
      decididoPor: fx.ator.id,
      perfil: fx.ator.perfil,
    });
    return detalhar(tx, repo, final);
  }

  // ---- Recusa e cancelamento (motivo obrigatório, §4.3) ----
  async function recusar(tx: Transacao, fx: Efeitos, id: string, entrada: RecusarEntrada): Promise<Pedido> {
    const repo = deps.repositorios(tx);
    if (fx.ator.tipo !== 'usuario') throw new RangeError('recusa exige usuário');
    const p = await travarOu404(repo, id);
    exigirTransicao(p.status, 'recusado');
    const final = await recusarInterno(repo, fx, p, {
      motivo_codigo: entrada.motivo_codigo,
      motivo_texto: entrada.motivo_texto,
      decididoPor: fx.ator.id,
      perfil: fx.ator.perfil,
    });
    return detalhar(tx, repo, final);
  }

  async function cancelar(tx: Transacao, fx: Efeitos, id: string, entrada: CancelarEntrada): Promise<Pedido> {
    const repo = deps.repositorios(tx);
    const p = await travarOu404(repo, id);
    exigirTransicao(p.status, 'cancelado');
    // A ordem importa: temNotaEmAutorizacao primeiro, notasAutorizadas depois. Cada consulta toma FOR SHARE e, sob READ COMMITTED,
    // a segunda reavalia as linhas já com a nota que acabou de autorizar; invertida, uma nota poderia passar entre as duas.
    if (await notas.temNotaEmAutorizacao(tx, id)) throw erros.regra('RN-PED-02', 'O pedido tem nota em autorização: aguarde o resultado antes de cancelar');
    const autorizadas = await notas.notasAutorizadas(tx, id);
    const aplicadas = await notasAplicadas(repo, id, autorizadas);
    const pendentes = autorizadas.filter((n) => !aplicadas.has(n));
    if (pendentes.length > 0) throw erros.regra('RN-PED-02', 'O pedido tem nota autorizada ainda não registrada: aguarde alguns segundos e tente de novo', undefined, { notas_pendentes: pendentes });
    // Mantém as pendências, também no pedido do FDV (0056: pedido_fdv_sem_pendencia aceita cancelado com pendência de prazo), para guardar o motivo como no recusado.
    await repo.atualizarStatus(id, 'cancelado', p.pendencias, null);
    const final = await obterOu404(repo, id);
    const idEvento = await fx.publicar(eventoCancelado(final, p.status, entrada.motivo_codigo, entrada.motivo_texto));
    await repo.registrarEvento({ pedido_id: id, de: p.status, para: 'cancelado', ...rotuloAtor(fx), motivo_codigo: entrada.motivo_codigo as MotivoCodigo, motivo_texto: entrada.motivo_texto, pendencias: null, evento_id: idEvento, ocorrido_em: fx.agora });
    await fx.auditar({ acao: 'pedido.cancelar', entidade: 'pedido', entidade_id: id, antes: { status: p.status }, depois: { status: 'cancelado', motivo_codigo: entrada.motivo_codigo } });
    log(fx, { pedido_id: id, acao: 'cancelar', status: 'cancelado', motivo_codigo: entrada.motivo_codigo }, 'pedido cancelado');
    return detalhar(tx, repo, final);
  }

  // ---- Pedido do FDV (RF-PED-01, T-0013 §5.3 e decisão de 21/11/2026, 23h10): entra aprovado ----
  async function receberFdv(tx: Transacao, fx: Efeitos, entrada: PedidoFdvEntrada): Promise<ResultadoRecebimentoFdv> {
    const repo = deps.repositorios(tx);
    const externalId = entrada.pedido_uuid.toLowerCase(); // o banco exige o UUID canônico em minúsculas
    const jaExiste = async (): Promise<ResultadoRecebimentoFdv | null> => {
      const g = await repo.obterPorIdentificadorRest({ tipo: 'external_id', externalId }, { incluirInativos: true });
      if (!g) return null;
      if ((g.deleted_at ?? null) !== null) {
        throw erros.conflito('O external_id já pertence a um pedido inativado');
      }
      // Só o pedido do FDV é "repetido" (RN-PED-01). O manual com o mesmo external_id é conflito de dados: segue ao INSERT,
      // que não grava, e o recebedor lança 409 (a transação do integracao-fdv desfaz e o caso vai para a fila de erro).
      return g.origem === 'fdv' ? { resultado: 'repetido', pedido_id: g.id, numero: g.numero, status: g.status } : null;
    };
    const repetidoAntes = await jaExiste();
    if (repetidoAntes) return repetidoAntes;

    const itens = entrada.itens.map((i) => ({ ...i }));
    const cad = await carregar(tx, { cliente_id: entrada.cliente_id, filial_id: entrada.filial_id, condicao_pagamento_id: entrada.condicao_pagamento_id, produto_ids: itens.map((i) => i.produto_id) });
    const decisao = decidirRecebimentoFdv({
      cliente: cad.cliente ? { inativo: cad.cliente.inativo } : null,
      filial: cad.filial,
      condicao: cad.condicao ? { inativo: cad.condicao.inativo } : null,
      condicao_pagamento_id: entrada.condicao_pagamento_id,
      produtos: [...cad.produtos.values()].map((p) => ({ id: p.id, inativo: p.inativo, unidade_comercial: p.unidade_comercial })),
      itens,
    });
    if (decisao.resultado === 'recusado') return { resultado: 'recusado', codigo: decisao.codigo, ...(decisao.motivo ? { motivo: decisao.motivo } : {}) };
    const cliente = cad.cliente as ClienteParaPedido;

    // RN-PED-10/11: financeiro do FDV (vale o do vendedor) ou o da condição; preço de tabela só informativo (resumo da lista).
    const financeiro = entrada.financeiro_pct_bp ?? financeiroDaCondicao(cad.condicao);
    const ajuste = ajusteDaEntrada(entrada, financeiro);
    const dataFdv = dataNoFuso(entrada.emitido_em);
    const precosTabela = entrada.tabela_preco_id
      ? new Map((await cadastros.precosVigentes(tx, { tabela_preco_id: entrada.tabela_preco_id, filial_id: entrada.filial_id, produto_ids: [...new Set(itens.map((i) => i.produto_id))], data: dataFdv })).map((p) => [p.produto_id, p]))
      : new Map<string, PrecoVigente>();
    // Itens já conferidos por `decidirRecebimentoFdv` (item_incoerente): aqui só o ajuste pode falhar.
    const calculo = totalizarAjuste(itens.map((i) => ({ ...i, preco_tabela_centavos: precosTabela.get(i.produto_id)?.preco_centavos ?? null })), ajuste);
    // Ajuste incoerente (RN-PED-09) recusa como `ajuste_incoerente`, com o motivo da regra.
    if (!calculo.ok) {
      // Só a RN-PED-09 vira `ajuste_incoerente`; qualquer outra violação sobe como erro de regra (422), com o código dela.
      const v = calculo.violacoes.find((x) => x.rn === 'RN-PED-09');
      if (v) return { resultado: 'recusado', codigo: 'ajuste_incoerente', motivo: `RN-PED-09: ${v.mensagem}` };
      exigir(calculo.violacoes);
      throw new RangeError('ajuste sem total');
    }
    const total = calculo.total;
    const modalidade = await modalidadeDoFrete(repo, entrada.frete?.modalidade);

    await repo.travarCliente(travaCliente(fx.tenant_id, entrada.cliente_id));
    // Duas entregas do mesmo pedido do mesmo cliente se enfileiram no lock: a segunda enxerga a primeira, sem gastar número.
    const aposTrava = await jaExiste();
    if (aposTrava) return aposTrava;
    const id = randomUUID();
    const numero = await repo.proximoNumero();
    // RN-CAD-22: o "momento" do FDV é a chegada ao ERP (`fx.agora`), não a emissão no aparelho.
    const retratoFdv = regravarRetratoHierarquia({ momento: 'recebimento_fdv' }) ? await retratoDaHierarquia(tx, fx, entrada.vendedor_id) : null;
    const novo: NovoPedido = {
      id,
      origem: 'fdv',
      external_id: externalId,
      filial_id: entrada.filial_id,
      cliente_id: entrada.cliente_id,
      vendedor_id: entrada.vendedor_id,
      ...retratoFdv,
      condicao_pagamento_id: entrada.condicao_pagamento_id,
      a_vista: foraDoCredito(cad.condicao),
      tabela_preco_id: entrada.tabela_preco_id ?? null,
      cliente_retrato: retratoDoCliente(cliente),
      endereco_entrega: entrada.endereco_entrega,
      // RN-PED-10 (4): só a modalidade; o valor do frete do FDV é ignorado (fora do total).
      frete: { modalidade, transportadora: entrada.frete?.transportadora ?? null },
      emitido_em: entrada.emitido_em,
      aprovado_origem_em: entrada.aprovado_origem_em,
      observacao: entrada.observacao,
      // RN-PED-11: o total é o recalculado pelos itens; o do FDV só confere (a divergência sai na leitura).
      total_centavos: total.total_centavos,
      total_informado_centavos: entrada.total_informado_centavos,
      pendencias: [],
      validado_em: null,
      criado_por: null,
      ...ajusteGravado(ajuste, total),
      itens: entrada.itens.map(
        (i, n): NovoItem => ({
          sequencia: i.sequencia,
          produto_id: i.produto_id,
          produto_retrato: retratoDoProduto(cad.produtos.get(i.produto_id) as ProdutoParaPedido, true),
          quantidade: i.quantidade,
          unidade_venda: i.unidade_venda,
          fator_venda: i.fator_venda,
          quantidade_venda: i.quantidade_venda,
          preco_unitario_centavos: i.preco_unitario_centavos,
          preco_tabela_centavos: precosTabela.get(i.produto_id)?.preco_centavos ?? null,
          desconto_maximo_bp: precosTabela.get(i.produto_id)?.desconto_maximo_bp ?? null,
          desconto_centavos: i.desconto_centavos,
          total_centavos: total.itens[n]?.total_centavos ?? totalItem(i.quantidade, i.preco_unitario_centavos, i.desconto_centavos, n),
          total_informado_centavos: i.total_informado_centavos,
          aplicacao: i.aplicacao,
          desconto_rateado_centavos: total.itens[n]?.desconto_rateado_centavos ?? 0,
          acrescimo_rateado_centavos: total.itens[n]?.acrescimo_rateado_centavos ?? 0,
        }),
      ),
    };
    if (!(await repo.inserir(id, numero, novo))) {
      // unique_violation de `pedido_external_id_uq` (corrida de duas buscas): o outro confirmou primeiro = repetido.
      const outro = await jaExiste();
      if (outro) return outro;
      throw erros.conflito('Não foi possível receber o pedido: tente de novo');
    }
    const criado = await obterOu404(repo, id);
    // RN-PED-07 (emenda de 24/11): prazo incompleto ou não permitido não recusa o recebimento; o pedido entra em análise com a pendência.
    const decisaoCriacao = decidirPrazoRecebimentoFdv(cad.condicao, cliente);
    await registrarCriacao(repo, fx, criado, { status: decisaoCriacao.status, pendencias: semValores(decisaoCriacao.pendencias), validado: false }, cad.condicao);
    const final = await obterOu404(repo, id);
    await fx.auditar({ acao: 'pedido.receber', entidade: 'pedido', entidade_id: id, antes: null, depois: resumo(final) });
    log(fx, { pedido_id: id, acao: 'receber_fdv', status: decisaoCriacao.status, pendencias: decisaoCriacao.pendencias.map((x) => x.codigo) }, 'pedido do FDV recebido');
    return { resultado: 'criado', pedido_id: id, numero, status: decisaoCriacao.status };
  }

  // ---- Atualização controlada via API REST (`PATCH /v1/pedidos/:id`, RN-PED-02 / RN-PED-03) ----
  async function patchViaRest(
    tx: Transacao,
    fx: Efeitos,
    identificador: IdentificadorRest,
    credencialId: string,
    entrada: PedidoRestPatchEntrada,
  ): Promise<{ gravado: PedidoGravado; detalhe: Pedido }> {
    const repo = deps.repositorios(tx);
    const previo = await repo.obterPorIdentificadorRest(identificador, { incluirInativos: true, paraAtualizar: false });
    if (!previo) throw erros.naoEncontrado('Pedido');
    if (entrada.status === 'aprovado') {
      await repo.travarCliente(travaCliente(fx.tenant_id, previo.cliente_id));
    }
    const p = await repo.obterPorIdentificadorRest({ tipo: 'uuid', id: previo.id }, { incluirInativos: true, paraAtualizar: true });
    if (!p) throw erros.naoEncontrado('Pedido');

    const decisao = decidirPatchPedidoRest({
      statusAtual: p.status,
      deletado: (p.deleted_at ?? null) !== null,
      statusDesejado: entrada.status,
      temObservacao: entrada.observacao !== undefined,
    });
    if (!decisao.ok) throw erroTransicao(decisao.possiveis, decisao.mensagem);

    const motivoRecusa = decisao.acaoStatus === 'recusar' ? normalizarMotivoRecusaRest(entrada) : null;
    if (motivoRecusa && !motivoRecusa.ok) throw erros.validacao({ [motivoRecusa.campo]: motivoRecusa.mensagem });

    const motivoCancelamento = decisao.acaoStatus === 'cancelar' ? normalizarMotivoCancelamentoRest(entrada) : null;
    if (motivoCancelamento && !motivoCancelamento.ok) throw erros.validacao({ [motivoCancelamento.campo]: motivoCancelamento.mensagem });

    if (decisao.atualizarObservacao) {
      await repo.atualizarObservacao(p.id, entrada.observacao ?? null);
      await fx.auditar({
        acao: 'pedido.atualizar_observacao',
        entidade: 'pedido',
        entidade_id: p.id,
        antes: { status: p.status, com_observacao: p.observacao !== null },
        depois: { status: p.status, com_observacao: (entrada.observacao ?? null) !== null },
      });
    }

    if (decisao.acaoStatus === 'aprovar') {
      await aprovarInterno(tx, repo, fx, p, {
        justificativa: entrada.justificativa,
        automaticaSeSemPendencia: true,
        decididoPor: credencialId,
        perfil: null,
        viaRest: true,
      });
    } else if (motivoRecusa?.ok) {
      await recusarInterno(repo, fx, p, {
        motivo_codigo: motivoRecusa.motivo_codigo,
        motivo_texto: motivoRecusa.motivo_texto,
        decididoPor: credencialId,
        perfil: null,
        viaRest: true,
      });
    } else if (motivoCancelamento?.ok) {
      await cancelar(tx, fx, p.id, {
        motivo_codigo: motivoCancelamento.motivo_codigo,
        motivo_texto: motivoCancelamento.motivo_texto,
      });
    }

    const final = await repo.obterPorIdentificadorRest({ tipo: 'uuid', id: p.id }, { incluirInativos: true });
    if (!final) throw erros.naoEncontrado('Pedido');
    return { gravado: final, detalhe: await detalhar(tx, repo, final) };
  }

  // ---- Exclusão lógica via API REST (`DELETE /v1/pedidos/:id`, RN-PED-02 + RN-INF-18) ----
  async function inativarViaRest(
    tx: Transacao,
    fx: Efeitos,
    identificador: IdentificadorRest,
    credencialId: string,
  ): Promise<{ id: string; external_id: string | null; deleted_at: string }> {
    const repo = deps.repositorios(tx);
    const p = await repo.obterPorIdentificadorRest(identificador, { incluirInativos: true, paraAtualizar: true });
    if (!p) throw erros.naoEncontrado('Pedido');

    const decisao = decidirInativacaoLogicaPedido({
      statusAtual: p.status,
      deletado: (p.deleted_at ?? null) !== null,
      valorFaturadoCentavos: p.valor_faturado_centavos,
    });
    if (!decisao.ok) throw erroTransicao(decisao.possiveis, decisao.mensagem);
    if (decisao.acao === 'ja_inativado') {
      return { id: p.id, external_id: p.external_id, deleted_at: p.deleted_at as string };
    }

    const motivoInativacao = 'Inativado via API REST';
    if (decisao.acao === 'cancelar_e_inativar') {
      await cancelar(tx, fx, p.id, { motivo_codigo: 'outro', motivo_texto: motivoInativacao });
    } else if (decisao.acao === 'recusar_e_inativar') {
      await recusarInterno(repo, fx, p, {
        motivo_codigo: 'outro',
        motivo_texto: motivoInativacao,
        decididoPor: credencialId,
        perfil: null,
        viaRest: true,
        registrarAuditoria: false,
      });
    }

    const deletedAt = await repo.inativarLogicamente(p.id);
    await fx.auditar({
      acao: 'pedido.inativar',
      entidade: 'pedido',
      entidade_id: p.id,
      antes: { status: p.status, deleted_at: null },
      depois: { deleted_at: deletedAt, via_rest: true },
    });
    log(fx, { pedido_id: p.id, acao: 'inativar_rest', status_anterior: p.status }, 'pedido inativado logicamente via API REST');
    return { id: p.id, external_id: p.external_id, deleted_at: deletedAt };
  }

  // ---- Retorno operacional estruturado via API REST (`POST /v1/pedidos/:id/retorno`, T-0220) ----
  async function registrarRetornoOperacionalViaRest(
    tx: Transacao,
    fx: Efeitos,
    identificador: IdentificadorRest,
    entrada: RetornoOperacionalPedidoEntrada,
  ): Promise<{ gravado: PedidoGravado; detalhe: Pedido }> {
    const repo = deps.repositorios(tx);
    const p = await repo.obterPorIdentificadorRest(identificador, { incluirInativos: true, paraAtualizar: true });
    if (!p) throw erros.naoEncontrado('Pedido');

    const decisao = decidirRetornoOperacionalPedido({ deletado: (p.deleted_at ?? null) !== null });
    if (!decisao.ok) throw erroTransicao(decisao.possiveis, decisao.mensagem);

    await repo.atualizarRetornoOperacional(p.id, {
      ...(entrada.posicao_operacional !== undefined ? { posicao_operacional: entrada.posicao_operacional } : {}),
      ...(entrada.criticas !== undefined ? { criticas: entrada.criticas } : {}),
      ...(entrada.itens_cortados !== undefined ? { itens_cortados: entrada.itens_cortados } : {}),
    });

    await fx.auditar({
      acao: 'pedido.retorno_operacional',
      entidade: 'pedido',
      entidade_id: p.id,
      antes: {
        posicao_operacional: p.posicao_operacional ?? null,
        qtd_criticas: p.criticas?.length ?? 0,
        qtd_itens_cortados: p.itens_cortados?.length ?? 0,
      },
      depois: {
        posicao_operacional: entrada.posicao_operacional !== undefined ? entrada.posicao_operacional : (p.posicao_operacional ?? null),
        qtd_criticas: entrada.criticas !== undefined ? entrada.criticas.length : (p.criticas?.length ?? 0),
        qtd_itens_cortados: entrada.itens_cortados !== undefined ? entrada.itens_cortados.length : (p.itens_cortados?.length ?? 0),
      },
    });
    log(
      fx,
      {
        pedido_id: p.id,
        acao: 'retorno_operacional_rest',
        posicao_operacional: entrada.posicao_operacional ?? p.posicao_operacional ?? null,
        qtd_criticas: entrada.criticas?.length ?? p.criticas?.length ?? 0,
        qtd_itens_cortados: entrada.itens_cortados?.length ?? p.itens_cortados?.length ?? 0,
      },
      'retorno operacional do pedido atualizado via API REST',
    );

    const final = await repo.obterPorIdentificadorRest({ tipo: 'uuid', id: p.id }, { incluirInativos: true });
    if (!final) throw erros.naoEncontrado('Pedido');
    return { gravado: final, detalhe: await detalhar(tx, repo, final) };
  }

  return {
    lancar, lancarViaRest, editar, revalidar, aprovar, recusar, cancelar, receberFdv,
    patchViaRest, inativarViaRest, registrarRetornoOperacionalViaRest, detalhar,
  };
}

