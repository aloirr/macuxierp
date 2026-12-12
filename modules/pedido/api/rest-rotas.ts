/**
 * Rotas da API REST Central `/v1/pedidos` (T-0168 Fase 3A, ADR 0027 §§2.2, 3, 4, 6; RN-INF-15..24, RN-PED-01..11).
 *
 * Montadas por `montarApiRest` em `apps/api`: autenticação de máquina (`Bearer` + `X-Macuxi-Conector-Id`), RLS por
 * tenant, ordem estrita `RN-INF-16` (empresa ativa → licença do módulo `pedido` → ação → escopo `pedidos:<acao>`) e
 * idempotência HTTP (`Idempotency-Key`, `RN-INF-17`) são aplicadas antes do handler.
 *
 * Recurso operacional: apenas `ler`, `escrever`, `webhook` na matriz de 51 escopos (sem `/v1/pedidos/lotes`).
 */
import {
  decodificarCursorDelta,
  definirRotaApiRest,
  envelopeExclusaoLogicaRest,
  envelopeItemRest,
  envelopeListaDeltaRest,
  erros,
  exigirIdentificadorRest,
  type ContextoApiRest,
  type RotaApiRest,
} from '@macuxierp/platform-sdk';
import {
  ParametrosVendasEPedido,
  PedidoRestCancelarEntrada,
  PedidoRestCriarEntrada,
  PedidoRestPatchEntrada,
  QueryPedidosRest,
  RetornoOperacionalPedidoEntrada,
  SimulacaoImpostosEntrada,
  type CodigoRecusaRecebimento,
  type Pedido,
  type PedidoFdvEntrada,
  type PedidoManualEntrada,
} from '../contracts';
import {
  calcularRetornoFaturamento,
  derivarPosicaoOperacional,
  descontoLiquidoItem,
  divergenciaDoTotal,
  extrairChavesExternasPedidoRest,
  normalizarMotivoCancelamentoRest,
  numeroParaExibicao,
  resolverCorpoPedidoRest,
  resumoDosItens,
  simularImpostosPedido,
  valorItem,
  type ChavesResolvidasPedidoRest,
  type PedidoRestResolvido,
} from '../domain';
import type { Dependencias, ItemGravado, PedidoGravado, RepoPedidos } from './portas';
import { lerRetornosFiscais } from './retorno-fiscal';
import { criarServico, type Efeitos } from './servico';

const efeitosRest = (c: ContextoApiRest): Efeitos => ({
  tenant_id: c.credencial.tenant_id,
  ator: { tipo: 'sistema' },
  agora: c.agora,
  publicar: async (e) => (await c.publicar({ nome: e.nome, agregado_id: e.agregado_id, payload: e.payload })).id,
  auditar: (d) => c.auditar(d),
});

async function prefixoDoTenant(repo: RepoPedidos): Promise<string> {
  return ParametrosVendasEPedido.pick({ prefixo: true }).catch({ prefixo: '' }).parse(await repo.lerParametrosVendas()).prefixo;
}

function serializarItemRest(i: ItemGravado | Pedido['itens'][number]) {
  return {
    sequencia: i.sequencia,
    produto_id: i.produto_id,
    produto_codigo: i.produto_retrato.codigo,
    produto_descricao: i.produto_retrato.descricao,
    unidade_comercial: i.produto_retrato.unidade_comercial,
    unidade_venda: i.unidade_venda,
    quantidade: i.quantidade,
    preco_unitario_centavos: i.preco_unitario_centavos,
    preco_unitario_cents: i.preco_unitario_centavos,
    preco_tabela_centavos: i.preco_tabela_centavos,
    desconto_maximo_bp: i.desconto_maximo_bp,
    desconto_centavos: i.desconto_centavos,
    desconto_rateado_centavos: i.desconto_rateado_centavos ?? 0,
    acrescimo_rateado_centavos: i.acrescimo_rateado_centavos ?? 0,
    desconto_liquido_centavos: 'desconto_liquido_centavos' in i ? i.desconto_liquido_centavos : descontoLiquidoItem(i),
    total_centavos: i.total_centavos,
    total_cents: i.total_centavos,
    total_informado_centavos: i.total_informado_centavos,
    quantidade_faturada: i.quantidade_faturada,
    saldo_quantidade: Math.max(0, i.quantidade - i.quantidade_faturada),
    aplicacao: i.aplicacao,
  };
}

function serializarResumoValores(p: PedidoGravado) {
  const resumo = resumoDosItens(p.itens, {
    desconto_cabecalho_centavos: p.desconto_cabecalho_centavos ?? 0,
    acrescimo_cabecalho_centavos: p.acrescimo_cabecalho_centavos ?? 0,
    financeiro_info_centavos: p.financeiro_info_centavos ?? 0,
  });
  return {
    valor_tabela_centavos: resumo.valor_tabela_centavos,
    financeiro_pct_bp: p.financeiro_pct_bp ?? 0,
    financeiro_info_centavos: p.financeiro_info_centavos ?? 0,
    desconto_centavos: resumo.desconto_centavos,
    desconto_pct_bp: resumo.desconto_pct_bp,
    acrescimo_centavos: resumo.acrescimo_centavos,
    acrescimo_pct_bp: resumo.acrescimo_pct_bp,
    subtotal_itens_centavos: p.subtotal_itens_centavos ?? p.total_centavos,
    desconto_cabecalho_centavos: p.desconto_cabecalho_centavos ?? 0,
    acrescimo_cabecalho_centavos: p.acrescimo_cabecalho_centavos ?? 0,
    total_centavos: p.total_centavos,
    total_cents: p.total_centavos,
  };
}

function serializarResumoDoDetalhe(detalhe: Pedido) {
  return {
    valor_tabela_centavos: detalhe.valor_tabela_centavos ?? detalhe.total_centavos,
    financeiro_pct_bp: detalhe.financeiro_pct_bp ?? 0,
    financeiro_info_centavos: detalhe.financeiro_info_centavos ?? 0,
    desconto_centavos: detalhe.desconto_centavos ?? 0,
    desconto_pct_bp: detalhe.desconto_efetivo_pct_bp ?? 0,
    acrescimo_centavos: detalhe.acrescimo_centavos ?? 0,
    acrescimo_pct_bp: detalhe.acrescimo_efetivo_pct_bp ?? 0,
    subtotal_itens_centavos: detalhe.subtotal_itens_centavos ?? detalhe.total_centavos,
    desconto_cabecalho_centavos: detalhe.desconto_cabecalho_centavos ?? 0,
    acrescimo_cabecalho_centavos: detalhe.acrescimo_cabecalho_centavos ?? 0,
    total_centavos: detalhe.total_centavos,
    total_cents: detalhe.total_centavos,
  };
}

function serializarListaItemRest(p: PedidoGravado, prefixo: string) {
  const deletedAt = p.deleted_at ?? null;
  return {
    id: p.id,
    external_id: p.external_id,
    numero: p.numero,
    numero_erp: numeroParaExibicao(p.numero, prefixo),
    origem: p.origem,
    status: p.status,
    ativo: deletedAt === null,
    filial_id: p.filial_id,
    cliente_id: p.cliente_id,
    cliente_razao_social: p.cliente_retrato.razao_social,
    vendedor_id: p.vendedor_id,
    condicao_pagamento_id: p.condicao_pagamento_id,
    tabela_preco_id: p.tabela_preco_id,
    emitido_em: p.emitido_em,
    aprovado_origem_em: p.aprovado_origem_em,
    observacao: p.observacao,
    total_centavos: p.total_centavos,
    total_cents: p.total_centavos,
    valor_faturado_centavos: p.valor_faturado_centavos,
    valor_faturado_cents: p.valor_faturado_centavos,
    divergencia_total_centavos: p.origem === 'fdv' ? divergenciaDoTotal(p.total_informado_centavos, p.total_centavos) : null,
    faturamento: calcularRetornoFaturamento(p.total_centavos, p.valor_faturado_centavos),
    resumo: serializarResumoValores(p),
    itens: p.itens.map(serializarItemRest),
    pendencias: p.pendencias,
    posicao_operacional: derivarPosicaoOperacional(p.status, p.posicao_operacional),
    criticas: p.criticas ?? [],
    itens_cortados: p.itens_cortados ?? [],
    updated_at: p.updated_at,
    deleted_at: deletedAt,
  };
}

function serializarDetalheRest(gravado: PedidoGravado, detalhe: Pedido) {
  const deletedAt = gravado.deleted_at ?? null;
  return {
    id: detalhe.id,
    external_id: detalhe.external_id,
    pedido_uuid: detalhe.pedido_uuid,
    numero: detalhe.numero,
    numero_erp: detalhe.numero_exibicao ?? String(detalhe.numero),
    origem: detalhe.origem,
    status: detalhe.status,
    posicao_operacional: derivarPosicaoOperacional(detalhe.status, gravado.posicao_operacional),
    ativo: deletedAt === null,
    filial_id: detalhe.filial_id,
    cliente_id: detalhe.cliente_id,
    vendedor_id: detalhe.vendedor_id,
    supervisor_id: detalhe.supervisor_id ?? null,
    gerente_id: detalhe.gerente_id ?? null,
    condicao_pagamento_id: detalhe.condicao_pagamento_id,
    tabela_preco_id: detalhe.tabela_preco_id,
    emitido_em: detalhe.emitido_em,
    aprovado_origem_em: detalhe.aprovado_origem_em,
    observacao: detalhe.observacao,
    cliente_retrato: detalhe.cliente_retrato,
    endereco_entrega: detalhe.endereco_entrega,
    frete: detalhe.frete,
    total_centavos: detalhe.total_centavos,
    total_cents: detalhe.total_centavos,
    total_informado_centavos: detalhe.total_informado_centavos,
    divergencia_total_centavos: detalhe.divergencia_total_centavos ?? null,
    valor_faturado_centavos: detalhe.valor_faturado_centavos,
    valor_faturado_cents: detalhe.valor_faturado_centavos,
    faturamento: calcularRetornoFaturamento(detalhe.total_centavos, detalhe.valor_faturado_centavos),
    resumo: serializarResumoDoDetalhe(detalhe),
    itens: detalhe.itens.map(serializarItemRest),
    pendencias: detalhe.pendencias,
    criticas: gravado.criticas ?? [],
    itens_cortados: gravado.itens_cortados ?? [],
    historico: detalhe.historico,
    decisao: detalhe.decisao,
    updated_at: gravado.updated_at,
    deleted_at: deletedAt,
  };
}

function serializarRetornoRest(gravado: PedidoGravado, detalhe: Pedido) {
  const deletedAt = gravado.deleted_at ?? null;
  const ultimoComMotivo = [...detalhe.historico].reverse().find((h) => h.motivo_codigo !== null);
  return {
    id: detalhe.id,
    external_id: detalhe.external_id,
    numero: detalhe.numero,
    numero_erp: detalhe.numero_exibicao ?? String(detalhe.numero),
    origem: detalhe.origem,
    status: detalhe.status,
    posicao_operacional: derivarPosicaoOperacional(detalhe.status, gravado.posicao_operacional),
    ativo: deletedAt === null,
    total_centavos: detalhe.total_centavos,
    total_cents: detalhe.total_centavos,
    valor_faturado_centavos: detalhe.valor_faturado_centavos,
    valor_faturado_cents: detalhe.valor_faturado_centavos,
    faturamento: calcularRetornoFaturamento(detalhe.total_centavos, detalhe.valor_faturado_centavos),
    motivo_codigo: ultimoComMotivo?.motivo_codigo ?? detalhe.decisao?.motivo_codigo ?? null,
    motivo_texto: ultimoComMotivo?.motivo_texto ?? detalhe.decisao?.motivo_texto ?? null,
    criticas: gravado.criticas ?? [],
    itens_cortados: gravado.itens_cortados ?? [],
    itens: detalhe.itens.map((i) => ({
      sequencia: i.sequencia,
      produto_id: i.produto_id,
      quantidade: i.quantidade,
      quantidade_faturada: i.quantidade_faturada,
      saldo_quantidade: Math.max(0, i.quantidade - i.quantidade_faturada),
      desconto_liquido_centavos: i.desconto_liquido_centavos,
      total_centavos: i.total_centavos,
      total_cents: i.total_centavos,
    })),
    historico: detalhe.historico,
    updated_at: gravado.updated_at,
    deleted_at: deletedAt,
  };
}

function erroDeRecusaFdv(codigo: CodigoRecusaRecebimento, motivo?: string) {
  if (codigo === 'ajuste_incoerente') {
    return erros.regra('RN-PED-09', motivo ?? 'Ajuste de cabeçalho incoerente', undefined, { codigo_recusa: codigo });
  }
  if (codigo === 'item_incoerente') {
    const rn = motivo?.includes('RN-CAD-17') ? 'RN-CAD-17' : 'RN-PED-03';
    return erros.regra(rn, motivo ?? 'Item do pedido incoerente', undefined, { codigo_recusa: codigo });
  }
  return erros.regra('RN-PED-01', motivo ?? `Pedido externo recusado: ${codigo}`, undefined, { codigo_recusa: codigo });
}

function converterParaManual(corpo: PedidoRestResolvido): PedidoManualEntrada {
  return {
    filial_id: corpo.filial_id,
    cliente_id: corpo.cliente_id,
    vendedor_id: corpo.vendedor_id,
    condicao_pagamento_id: corpo.condicao_pagamento_id,
    endereco_entrega_id: corpo.endereco_entrega_id ?? corpo.endereco_entrega?.endereco_id ?? null,
    observacao: corpo.observacao,
    ...(corpo.external_id ? { external_id: corpo.external_id } : {}),
    tabela_preco_id: corpo.tabela_preco_id,
    frete_modalidade: corpo.frete_modalidade ?? corpo.frete?.modalidade ?? null,
    desconto_pct_bp: corpo.desconto_pct_bp,
    acrescimo_pct_bp: corpo.acrescimo_pct_bp,
    desconto_valor_centavos: corpo.desconto_valor_centavos,
    acrescimo_valor_centavos: corpo.acrescimo_valor_centavos,
    ajuste_em: corpo.ajuste_em,
    itens: corpo.itens.map((i) => ({
      produto_id: i.produto_id,
      quantidade: i.quantidade,
      preco_unitario_centavos: i.preco_unitario_centavos,
      desconto_centavos: i.desconto_centavos,
    })),
  };
}

function converterParaFdv(corpo: PedidoRestResolvido, agora: Date): PedidoFdvEntrada {
  const pedidoUuid = (corpo.pedido_uuid ?? corpo.external_id ?? '').toLowerCase();
  const itens = corpo.itens.map((i, idx) => {
    const preco = i.preco_unitario_centavos as number;
    const desconto = i.desconto_centavos;
    const brutoCalculado = Math.max(0, valorItem(i.quantidade, preco) - desconto);
    const totalInf = i.total_informado_centavos ?? brutoCalculado;
    return {
      sequencia: i.sequencia ?? idx + 1,
      produto_id: i.produto_id,
      quantidade: i.quantidade,
      unidade_venda: i.unidade_venda,
      fator_venda: i.fator_venda,
      quantidade_venda: i.quantidade_venda,
      preco_unitario_centavos: preco,
      desconto_centavos: desconto,
      total_informado_centavos: totalInf,
      aplicacao: i.aplicacao,
    };
  });
  const somaItens = itens.reduce((s, x) => s + x.total_informado_centavos, 0);
  return {
    pedido_uuid: pedidoUuid,
    cliente_id: corpo.cliente_id,
    vendedor_id: corpo.vendedor_id,
    filial_id: corpo.filial_id,
    condicao_pagamento_id: corpo.condicao_pagamento_id,
    emitido_em: corpo.emitido_em ?? agora.toISOString(),
    aprovado_origem_em: corpo.aprovado_origem_em,
    observacao: corpo.observacao,
    frete: corpo.frete ?? (corpo.frete_modalidade ? { modalidade: corpo.frete_modalidade, transportadora: null } : null),
    endereco_entrega: corpo.endereco_entrega ?? (corpo.endereco_entrega_id ? { endereco_id: corpo.endereco_entrega_id, retrato: null } : null),
    total_informado_centavos: corpo.total_informado_centavos ?? somaItens,
    itens,
    ...(corpo.tabela_preco_id !== undefined ? { tabela_preco_id: corpo.tabela_preco_id } : {}),
    ...(corpo.financeiro_pct_bp !== undefined ? { financeiro_pct_bp: corpo.financeiro_pct_bp } : {}),
    desconto_pct_bp: corpo.desconto_pct_bp,
    acrescimo_pct_bp: corpo.acrescimo_pct_bp,
    desconto_valor_centavos: corpo.desconto_valor_centavos,
    acrescimo_valor_centavos: corpo.acrescimo_valor_centavos,
    ajuste_em: corpo.ajuste_em,
  };
}

async function resolverChavesDoCorpoRest(
  deps: Dependencias,
  c: ContextoApiRest,
  corpo: PedidoRestCriarEntrada,
): Promise<ChavesResolvidasPedidoRest> {
  const pendentes = extrairChavesExternasPedidoRest(corpo);
  const resolver = async (entidade: keyof typeof pendentes): Promise<Map<string, string>> => {
    const chaves = pendentes[entidade];
    if (chaves.length === 0 || !deps.resolvedorChaves) return new Map();
    return deps.resolvedorChaves.resolver(c.tx, entidade, chaves);
  };
  const precisaFilialPadrao = !corpo.filial_id && pendentes.filial.length === 0;
  const [cliente, vendedor, filial, produto, prazo_pagamento, cliente_endereco, tabela_preco, filialPadraoId] = await Promise.all([
    resolver('cliente'),
    resolver('vendedor'),
    resolver('filial'),
    resolver('produto'),
    resolver('prazo_pagamento'),
    resolver('cliente_endereco'),
    resolver('tabela_preco'),
    precisaFilialPadrao ? deps.cadastros.filialPadrao(c.tx) : Promise.resolve(null),
  ]);
  return { cliente, vendedor, filial, produto, prazo_pagamento, cliente_endereco, tabela_preco, filialPadraoId };
}

/**
 * Rotas da API REST Central (`/v1/pedidos`, ADR 0027 §§2.2, 3, 4) do módulo `pedido`.
 * Sem `/v1/pedidos/lotes` (recurso operacional: apenas `ler`, `escrever`, `webhook`).
 */
export function criarRotasApiRest(deps: Dependencias): RotaApiRest[] {
  const servico = criarServico(deps);

  return [
    definirRotaApiRest({
      metodo: 'GET',
      caminho: '/pedidos',
      recurso: 'pedidos',
      acao: 'ler',
      consulta: QueryPedidosRest,
      async executar(c, e) {
        const repo = deps.repositorios(c.tx);
        const cursor = e.consulta.cursor ? decodificarCursorDelta(e.consulta.cursor) : null;
        const [gravados, prefixo] = await Promise.all([
          repo.listarDeltaRest({
            ...(cursor ? { cursor } : {}),
            ...(e.consulta.alterado_desde ? { alterado_desde: e.consulta.alterado_desde } : {}),
            incluir_inativos: e.consulta.incluir_inativos,
            limite: e.consulta.limite,
            ...(e.consulta.status ? { status: e.consulta.status } : {}),
            ...(e.consulta.cliente_id ? { cliente_id: e.consulta.cliente_id } : {}),
            ...(e.consulta.filial_id ? { filial_id: e.consulta.filial_id } : {}),
            ...(e.consulta.origem ? { origem: e.consulta.origem } : {}),
          }),
          prefixoDoTenant(repo),
        ]);
        const itens = gravados.map((p) => serializarListaItemRest(p, prefixo));
        return envelopeListaDeltaRest({ itens, limite: e.consulta.limite, servidorEm: c.agora });
      },
    }),

    definirRotaApiRest({
      metodo: 'GET',
      caminho: '/pedidos/:id',
      recurso: 'pedidos',
      acao: 'ler',
      async executar(c, e) {
        const identificador = exigirIdentificadorRest(e.params.id ?? '');
        const repo = deps.repositorios(c.tx);
        const gravado = await repo.obterPorIdentificadorRest(identificador, { incluirInativos: true });
        if (!gravado) throw erros.naoEncontrado('Pedido');
        const detalhe = await servico.detalhar(c.tx, repo, gravado);
        const corpo = serializarDetalheRest(gravado, detalhe);
        return envelopeItemRest({ ...corpo, ...await lerRetornosFiscais(deps, c.tx, repo, gravado, corpo.numero_erp) });
      },
    }),

    definirRotaApiRest({
      metodo: 'GET',
      caminho: '/pedidos/:id/retorno',
      recurso: 'pedidos',
      acao: 'ler',
      async executar(c, e) {
        const identificador = exigirIdentificadorRest(e.params.id ?? '');
        const repo = deps.repositorios(c.tx);
        const gravado = await repo.obterPorIdentificadorRest(identificador, { incluirInativos: true });
        if (!gravado) throw erros.naoEncontrado('Pedido');
        const detalhe = await servico.detalhar(c.tx, repo, gravado);
        const corpo = serializarRetornoRest(gravado, detalhe);
        return envelopeItemRest({ ...corpo, ...await lerRetornosFiscais(deps, c.tx, repo, gravado, corpo.numero_erp) });
      },
    }),

    definirRotaApiRest({
      metodo: 'POST',
      caminho: '/pedidos/:id/retorno',
      recurso: 'pedidos',
      acao: 'escrever',
      idempotencia: 'opcional',
      corpo: RetornoOperacionalPedidoEntrada,
      async executar(c, e) {
        const identificador = exigirIdentificadorRest(e.params.id ?? '');
        const { gravado, detalhe } = await servico.registrarRetornoOperacionalViaRest(
          c.tx,
          efeitosRest(c),
          identificador,
          e.corpo,
        );
        return envelopeItemRest(serializarRetornoRest(gravado, detalhe));
      },
    }),

    definirRotaApiRest({
      metodo: 'POST',
      caminho: '/pedidos',
      recurso: 'pedidos',
      acao: 'escrever',
      idempotencia: 'obrigatoria',
      corpo: PedidoRestCriarEntrada,
      async executar(c, e) {
        const repo = deps.repositorios(c.tx);
        const fx = efeitosRest(c);
        const origemEfetiva = e.corpo.origem ?? (e.corpo.pedido_uuid ? 'fdv' : 'bko');
        const chaves = await resolverChavesDoCorpoRest(deps, c, e.corpo);
        const resolvido = resolverCorpoPedidoRest(e.corpo, chaves);
        if (!resolvido.ok) {
          const rn = resolvido.codigo === 'ajuste_invalido' ? 'RN-PED-09' : 'RN-PED-01';
          throw erros.regra(rn, resolvido.mensagem, undefined, { codigo_recusa: resolvido.codigo });
        }

        if (origemEfetiva === 'fdv') {
          const res = await servico.receberFdv(c.tx, fx, converterParaFdv(resolvido.pedido, c.agora));
          if (res.resultado === 'recusado') {
            throw erroDeRecusaFdv(res.codigo, res.motivo);
          }
          const gravado = await repo.obterPorIdentificadorRest({ tipo: 'uuid', id: res.pedido_id }, { incluirInativos: true });
          if (!gravado) throw erros.naoEncontrado('Pedido');
          const detalhe = await servico.detalhar(c.tx, repo, gravado);
          const status = res.resultado === 'criado' ? 201 : 200;
          return envelopeItemRest(serializarDetalheRest(gravado, detalhe), {
            status,
            ...(status === 201 ? { location: `/v1/pedidos/${gravado.id}` } : {}),
          });
        }

        const r = await servico.lancarViaRest(c.tx, fx, converterParaManual(resolvido.pedido));
        if (r.http === 409) {
          throw erros.conflito('RN-PED-01: já existe um pedido com este external_id e outro conteúdo');
        }
        const gravado = await repo.obterPorIdentificadorRest({ tipo: 'uuid', id: r.pedido.id }, { incluirInativos: true });
        if (!gravado) throw erros.naoEncontrado('Pedido');
        return envelopeItemRest(serializarDetalheRest(gravado, r.pedido), {
          status: r.http,
          ...(r.http === 201 ? { location: `/v1/pedidos/${gravado.id}` } : {}),
        });
      },
    }),

    definirRotaApiRest({
      metodo: 'PATCH',
      caminho: '/pedidos/:id',
      recurso: 'pedidos',
      acao: 'escrever',
      idempotencia: 'opcional',
      corpo: PedidoRestPatchEntrada,
      async executar(c, e) {
        const identificador = exigirIdentificadorRest(e.params.id ?? '');
        const { gravado, detalhe } = await servico.patchViaRest(
          c.tx,
          efeitosRest(c),
          identificador,
          c.credencial.credencial_id,
          e.corpo,
        );
        return envelopeItemRest(serializarDetalheRest(gravado, detalhe));
      },
    }),

    definirRotaApiRest({
      metodo: 'POST',
      caminho: '/pedidos/:id/cancelar',
      recurso: 'pedidos',
      acao: 'escrever',
      idempotencia: 'obrigatoria',
      corpo: PedidoRestCancelarEntrada,
      async executar(c, e) {
        const identificador = exigirIdentificadorRest(e.params.id ?? '');
        const repo = deps.repositorios(c.tx);
        const encontrado = await repo.obterPorIdentificadorRest(identificador, { incluirInativos: true });
        if (!encontrado) throw erros.naoEncontrado('Pedido');
        if ((encontrado.deleted_at ?? null) !== null) {
          throw erros.regra('RN-PED-02', 'Pedido inativado não pode ser cancelado', undefined, { possiveis: [] });
        }
        const m = normalizarMotivoCancelamentoRest(e.corpo);
        if (!m.ok) throw erros.validacao({ [m.campo]: m.mensagem });
        const detalhe = await servico.cancelar(c.tx, efeitosRest(c), encontrado.id, {
          motivo_codigo: m.motivo_codigo,
          motivo_texto: m.motivo_texto,
        });
        const gravado = await repo.obterPorIdentificadorRest({ tipo: 'uuid', id: encontrado.id }, { incluirInativos: true });
        if (!gravado) throw erros.naoEncontrado('Pedido');
        return envelopeItemRest(serializarDetalheRest(gravado, detalhe));
      },
    }),

    definirRotaApiRest({
      metodo: 'POST',
      caminho: '/pedidos/simular-impostos',
      recurso: 'pedidos',
      acao: 'ler',
      corpo: SimulacaoImpostosEntrada,
      async executar(_c, e) {
        return envelopeItemRest(simularImpostosPedido(e.corpo));
      },
    }),

    definirRotaApiRest({
      metodo: 'DELETE',
      caminho: '/pedidos/:id',
      recurso: 'pedidos',
      acao: 'escrever',
      async executar(c, e) {
        const identificador = exigirIdentificadorRest(e.params.id ?? '');
        const res = await servico.inativarViaRest(c.tx, efeitosRest(c), identificador, c.credencial.credencial_id);
        return envelopeExclusaoLogicaRest(res, e.cabecalhos.prefer);
      },
    }),
  ];
}
