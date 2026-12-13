import { describe, expect, it } from 'vitest';
import { PedidoRestCriarEntrada } from '../contracts';
import {
  calcularRetornoFaturamento,
  decidirInativacaoLogicaPedido,
  decidirPatchPedidoRest,
  decidirRetornoOperacionalPedido,
  derivarPosicaoOperacional,
  extrairChavesExternasPedidoRest,
  normalizarMotivoCancelamentoRest,
  normalizarMotivoRecusaRest,
  paraBpRest,
  paraQtd4Rest,
  resolverCorpoPedidoRest,
  type ChavesResolvidasPedidoRest,
} from './rest';

describe('domain/rest — regras puras do recurso REST /v1/pedidos', () => {
  describe('RN-INF-20 / RN-PED-10: calcularRetornoFaturamento', () => {
    it('pedido sem faturamento devolve nao_faturado, saldo integral e 0 bp', () => {
      expect(calcularRetornoFaturamento(15_000, 0)).toEqual({
        status: 'nao_faturado',
        valor_faturado_centavos: 0,
        valor_faturado_cents: 0,
        saldo_a_faturar_centavos: 15_000,
        saldo_a_faturar_cents: 15_000,
        percentual_faturado_bp: 0,
      });
    });

    it('pedido parcialmente faturado aplica arredondamento NF-e (meio para cima) em pontos-base', () => {
      // 1 / 3 = 3333.333... -> 3333 bp; 2 / 3 = 6666.666... -> 6667 bp
      expect(calcularRetornoFaturamento(300, 100)).toMatchObject({
        status: 'faturado_parcial',
        valor_faturado_centavos: 100,
        saldo_a_faturar_centavos: 200,
        percentual_faturado_bp: 3333,
      });
      expect(calcularRetornoFaturamento(300, 200)).toMatchObject({
        status: 'faturado_parcial',
        valor_faturado_centavos: 200,
        saldo_a_faturar_centavos: 100,
        percentual_faturado_bp: 6667,
      });
    });

    it('pedido totalmente faturado devolve faturado, saldo 0 e 10 000 bp', () => {
      expect(calcularRetornoFaturamento(25_000, 25_000)).toEqual({
        status: 'faturado',
        valor_faturado_centavos: 25_000,
        valor_faturado_cents: 25_000,
        saldo_a_faturar_centavos: 0,
        saldo_a_faturar_cents: 0,
        percentual_faturado_bp: 10_000,
      });
    });
  });

  describe('RN-PED-02: decidirPatchPedidoRest', () => {
    it('bloqueia qualquer alteração em pedidos terminais (faturado, cancelado, recusado) ou inativados', () => {
      for (const statusAtual of ['faturado', 'cancelado', 'recusado'] as const) {
        expect(
          decidirPatchPedidoRest({ statusAtual, deletado: false, temObservacao: true }),
        ).toMatchObject({ ok: false, rn: 'RN-PED-02', possiveis: [] });
      }
      expect(
        decidirPatchPedidoRest({ statusAtual: 'aprovado', deletado: true, temObservacao: true }),
      ).toMatchObject({ ok: false, rn: 'RN-PED-02', possiveis: [] });
    });

    it('bloqueia definir status faturado ou faturado_parcial via PATCH (exclusivo da emissão de NF-e)', () => {
      expect(
        decidirPatchPedidoRest({ statusAtual: 'aprovado', deletado: false, statusDesejado: 'faturado', temObservacao: false }),
      ).toMatchObject({ ok: false, rn: 'RN-PED-02', possiveis: ['cancelado'] });
      expect(
        decidirPatchPedidoRest({ statusAtual: 'aprovado', deletado: false, statusDesejado: 'faturado_parcial', temObservacao: false }),
      ).toMatchObject({ ok: false, rn: 'RN-PED-02', possiveis: ['cancelado'] });
    });

    it('bloqueia alteração de observação em pedido faturado_parcial e transições fora da tabela RN-PED-02', () => {
      expect(
        decidirPatchPedidoRest({ statusAtual: 'faturado_parcial', deletado: false, temObservacao: true }),
      ).toMatchObject({ ok: false, rn: 'RN-PED-02' });
      expect(
        decidirPatchPedidoRest({ statusAtual: 'em_analise', deletado: false, statusDesejado: 'cancelado', temObservacao: false }),
      ).toMatchObject({ ok: false, rn: 'RN-PED-02', possiveis: ['aprovado', 'recusado'] });
      expect(
        decidirPatchPedidoRest({ statusAtual: 'aprovado', deletado: false, statusDesejado: 'recusado', temObservacao: false }),
      ).toMatchObject({ ok: false, rn: 'RN-PED-02' });
    });

    it('permite transições válidas e atualização de observação em em_analise e aprovado', () => {
      expect(
        decidirPatchPedidoRest({ statusAtual: 'em_analise', deletado: false, statusDesejado: 'aprovado', temObservacao: true }),
      ).toEqual({ ok: true, acaoStatus: 'aprovar', atualizarObservacao: true });
      expect(
        decidirPatchPedidoRest({ statusAtual: 'em_analise', deletado: false, statusDesejado: 'recusado', temObservacao: false }),
      ).toEqual({ ok: true, acaoStatus: 'recusar', atualizarObservacao: false });
      expect(
        decidirPatchPedidoRest({ statusAtual: 'aprovado', deletado: false, statusDesejado: 'cancelado', temObservacao: false }),
      ).toEqual({ ok: true, acaoStatus: 'cancelar', atualizarObservacao: false });
      expect(
        decidirPatchPedidoRest({ statusAtual: 'faturado_parcial', deletado: false, statusDesejado: 'cancelado', temObservacao: false }),
      ).toEqual({ ok: true, acaoStatus: 'cancelar', atualizarObservacao: false });
      expect(
        decidirPatchPedidoRest({ statusAtual: 'aprovado', deletado: false, temObservacao: true }),
      ).toEqual({ ok: true, acaoStatus: 'nenhuma', atualizarObservacao: true });
    });
  });

  describe('RN-PED-02 + RN-INF-18: decidirInativacaoLogicaPedido', () => {
    it('bloqueia inativação lógica de pedido com faturamento fiscal (faturado, faturado_parcial ou valorFaturadoCentavos > 0)', () => {
      expect(
        decidirInativacaoLogicaPedido({ statusAtual: 'faturado', deletado: false, valorFaturadoCentavos: 1000 }),
      ).toMatchObject({ ok: false, rn: 'RN-PED-02', possiveis: [] });
      expect(
        decidirInativacaoLogicaPedido({ statusAtual: 'faturado_parcial', deletado: false, valorFaturadoCentavos: 500 }),
      ).toMatchObject({ ok: false, rn: 'RN-PED-02', possiveis: [] });
      expect(
        decidirInativacaoLogicaPedido({ statusAtual: 'faturado_parcial', deletado: false, valorFaturadoCentavos: 0 }),
      ).toMatchObject({ ok: false, rn: 'RN-PED-02', possiveis: [] });
      expect(
        decidirInativacaoLogicaPedido({ statusAtual: 'cancelado', deletado: false, valorFaturadoCentavos: 500 }),
      ).toMatchObject({ ok: false, rn: 'RN-PED-02', possiveis: [] });
      expect(
        decidirInativacaoLogicaPedido({ statusAtual: 'aprovado', deletado: false, valorFaturadoCentavos: 1 }),
      ).toMatchObject({ ok: false, rn: 'RN-PED-02', possiveis: [] });
    });

    it('define corretamente cada ação para pedidos sem faturamento e mantém idempotência se já inativado', () => {
      expect(decidirInativacaoLogicaPedido({ statusAtual: 'aprovado', deletado: false, valorFaturadoCentavos: 0 })).toEqual({ ok: true, acao: 'cancelar_e_inativar' });
      expect(decidirInativacaoLogicaPedido({ statusAtual: 'em_analise', deletado: false, valorFaturadoCentavos: 0 })).toEqual({ ok: true, acao: 'recusar_e_inativar' });
      expect(decidirInativacaoLogicaPedido({ statusAtual: 'cancelado', deletado: false, valorFaturadoCentavos: 0 })).toEqual({ ok: true, acao: 'apenas_inativar' });
      expect(decidirInativacaoLogicaPedido({ statusAtual: 'recusado', deletado: false, valorFaturadoCentavos: 0 })).toEqual({ ok: true, acao: 'apenas_inativar' });
      expect(decidirInativacaoLogicaPedido({ statusAtual: 'cancelado', deletado: true, valorFaturadoCentavos: 0 })).toEqual({ ok: true, acao: 'ja_inativado' });
    });
  });

  describe('normalização de motivos REST (cancelamento e recusa)', () => {
    it('aceita motivo livre mapeando para motivo_codigo outro e valida catálogo oficial', () => {
      expect(normalizarMotivoCancelamentoRest({ motivo: 'Cliente desistiu da compra' })).toEqual({
        ok: true,
        motivo_codigo: 'outro',
        motivo_texto: 'Cliente desistiu da compra',
      });
      expect(normalizarMotivoCancelamentoRest({ motivo_codigo: 'solicitacao_cliente' })).toEqual({
        ok: true,
        motivo_codigo: 'solicitacao_cliente',
        motivo_texto: null,
      });
      expect(normalizarMotivoCancelamentoRest({ motivo_codigo: 'preco_divergente' })).toMatchObject({ ok: false, campo: 'motivo_codigo' });
      expect(normalizarMotivoCancelamentoRest({ motivo_codigo: 'outro', motivo_texto: null })).toMatchObject({ ok: false, campo: 'motivo_texto' });

      expect(normalizarMotivoRecusaRest({ motivo: 'Sem saldo para faturar' })).toEqual({
        ok: true,
        motivo_codigo: 'outro',
        motivo_texto: 'Sem saldo para faturar',
      });
      expect(normalizarMotivoRecusaRest({ motivo_codigo: 'credito_insuficiente' })).toEqual({
        ok: true,
        motivo_codigo: 'credito_insuficiente',
        motivo_texto: null,
      });
      expect(normalizarMotivoRecusaRest({ motivo_codigo: 'solicitacao_cliente' })).toMatchObject({ ok: false, campo: 'motivo_codigo' });
    });
  });

  describe('T-0220: derivarPosicaoOperacional e decidirRetornoOperacionalPedido', () => {
    it('deriva a posição operacional padrão a partir do status canônico quando não gravada explicitamente', () => {
      expect(derivarPosicaoOperacional('recebido')).toBe('pendente');
      expect(derivarPosicaoOperacional('em_analise')).toBe('pendente');
      expect(derivarPosicaoOperacional('aprovado')).toBe('liberado');
      expect(derivarPosicaoOperacional('faturado_parcial')).toBe('faturado_parcial');
      expect(derivarPosicaoOperacional('faturado')).toBe('faturado');
      expect(derivarPosicaoOperacional('cancelado')).toBe('cancelado');
      expect(derivarPosicaoOperacional('recusado')).toBe('cancelado');
    });

    it('não exibe uma etapa operacional anterior ao cancelamento ou à recusa', () => {
      expect(derivarPosicaoOperacional('cancelado', 'em_separacao')).toBe('cancelado');
      expect(derivarPosicaoOperacional('recusado', 'bloqueado_credito')).toBe('cancelado');
    });

    it('prioriza a posição operacional gravada quando presente', () => {
      expect(derivarPosicaoOperacional('em_analise', 'bloqueado_credito')).toBe('bloqueado_credito');
      expect(derivarPosicaoOperacional('aprovado', 'em_separacao')).toBe('em_separacao');
      expect(derivarPosicaoOperacional('em_analise', 'bloqueado_comercial')).toBe('bloqueado_comercial');
    });

    it('RN-PED-02: bloqueia atualização de retorno operacional apenas quando o pedido está inativado', () => {
      expect(decidirRetornoOperacionalPedido({ deletado: false })).toEqual({ ok: true });
      expect(decidirRetornoOperacionalPedido({ deletado: true })).toMatchObject({ ok: false, rn: 'RN-PED-02', possiveis: [] });
    });
  });

  describe('RN-PED-01 / RN-INF-20: extrairChavesExternasPedidoRest e resolverCorpoPedidoRest (Consumidor ERP REST)', () => {
    const UUID_PEDIDO = '11111111-1111-4111-8111-111111111111';
    const UUID_CLI = '22222222-2222-4222-8222-222222222222';
    const UUID_VEN = '33333333-3333-4333-8333-333333333333';
    const UUID_FIL = '44444444-4444-4444-8444-444444444444';
    const UUID_PROD1 = '55555555-5555-4555-8555-555555555555';
    const UUID_COND = '66666666-6666-4666-8666-666666666666';
    const UUID_END = '77777777-7777-4777-8777-777777777777';
    const UUID_TAB = '88888888-8888-4888-8888-888888888888';

    const chavesBase = (): ChavesResolvidasPedidoRest => ({
      cliente: new Map([['CLI-EXT-1', UUID_CLI]]),
      vendedor: new Map([['VEN-EXT-1', UUID_VEN]]),
      filial: new Map([['FIL-EXT-1', UUID_FIL]]),
      produto: new Map([['PROD-EXT-1', UUID_PROD1]]),
      prazo_pagamento: new Map([['PRAZO-30D', UUID_COND]]),
      cliente_endereco: new Map([['END-EXT-1', UUID_END]]),
      tabela_preco: new Map([['TAB-EXT-1', UUID_TAB]]),
      filialPadraoId: UUID_FIL,
    });

    it('converte quantidade decimal para Qtd4 e percentual decimal para bp sem erro de ponto flutuante', () => {
      expect(paraQtd4Rest(2)).toBe(20_000);
      expect(paraQtd4Rest('1.5')).toBe(15_000);
      expect(paraQtd4Rest(0)).toBeNull();
      expect(paraBpRest(2.5)).toBe(250);
      expect(paraBpRest('1.005')).toBe(101);
      expect(paraBpRest('-1.005')).toBe(-101);
    });

    it('extrai chaves externas sem duplicidade e resolve payload do Consumidor ERP REST (FDV) com Qtd4 e endereço plano', () => {
      const corpo = PedidoRestCriarEntrada.parse({
        external_id: UUID_PEDIDO,
        pedido_uuid: UUID_PEDIDO,
        cliente_external_id: 'CLI-EXT-1',
        vendedor_external_id: 'VEN-EXT-1',
        condicao_pagamento_erp: 'PRAZO-30D',
        criado_em: '2026-12-09T14:00:00-04:00',
        aprovado_em: '2026-12-09T14:05:00-04:00',
        observacao: 'Pedido campo',
        total_cents: 5000,
        desconto_total_cents: 0,
        acrescimo_total_cents: 0,
        desconto_pct: 2.5,
        frete: { modalidade: 'CIF' },
        endereco_entrega: { external_id: 'END-EXT-1', logradouro: 'Rua Teste', numero: '10', origem: 'erp' },
        pagamento: { prazo_external_id: 'PRAZO-30D', percentual_ajuste: 1.5, tabela_external_id: 'TAB-EXT-1' },
        filial: { codigo: '01', external_id: 'FIL-EXT-1', nome: 'Matriz', padrao: true },
        itens: [
          {
            sequencia: 1,
            produto_external_id: 'PROD-EXT-1',
            quantidade: 2,
            unidade: 'CX',
            fator: 2,
            quantidade_venda: 1,
            preco_unitario_cents: 2500,
            desconto_cents: 0,
            total_cents: 5000,
          },
        ],
      });

      expect(extrairChavesExternasPedidoRest(corpo)).toEqual({
        cliente: ['CLI-EXT-1'],
        vendedor: ['VEN-EXT-1'],
        filial: ['FIL-EXT-1'],
        produto: ['PROD-EXT-1'],
        prazo_pagamento: ['PRAZO-30D'],
        cliente_endereco: ['END-EXT-1'],
        tabela_preco: ['TAB-EXT-1'],
      });

      const res = resolverCorpoPedidoRest(corpo, chavesBase());
      expect(res.ok).toBe(true);
      if (!res.ok) return;
      expect(res.pedido).toMatchObject({
        filial_id: UUID_FIL,
        cliente_id: UUID_CLI,
        vendedor_id: UUID_VEN,
        condicao_pagamento_id: UUID_COND,
        tabela_preco_id: UUID_TAB,
        endereco_entrega_id: UUID_END,
        endereco_entrega: { endereco_id: UUID_END, retrato: { external_id: 'END-EXT-1', logradouro: 'Rua Teste', numero: '10', origem: 'erp' } },
        frete: { modalidade: 'CIF', transportadora: null },
        emitido_em: '2026-12-09T18:00:00.000Z',
        aprovado_origem_em: '2026-12-09T18:05:00.000Z',
        total_informado_centavos: 5000,
        desconto_pct_bp: 250,
        financeiro_pct_bp: 150,
      });
      expect(res.pedido.itens[0]).toMatchObject({
        produto_id: UUID_PROD1,
        quantidade: 20_000,
        unidade_venda: 'CX',
        fator_venda: 20_000,
        quantidade_venda: 10_000,
        preco_unitario_centavos: 2500,
        desconto_centavos: 0,
        total_informado_centavos: 5000,
      });
    });

    it('usa filial padrão quando pedido FDV vem sem filial.external_id e rejeita chave externa inexistente', () => {
      const corpo = PedidoRestCriarEntrada.parse({
        external_id: UUID_PEDIDO,
        pedido_uuid: UUID_PEDIDO,
        cliente_external_id: 'CLI-EXT-1',
        itens: [{ produto_external_id: 'PROD-EXT-1', quantidade: 1, preco_unitario_cents: 1000 }],
      });
      const ok = resolverCorpoPedidoRest(corpo, chavesBase());
      expect(ok.ok).toBe(true);
      if (ok.ok) expect(ok.pedido.filial_id).toBe(UUID_FIL);

      const semProduto = resolverCorpoPedidoRest(corpo, { ...chavesBase(), produto: new Map() });
      expect(semProduto).toMatchObject({ ok: false, codigo: 'produto_inexistente' });

      const semCliente = resolverCorpoPedidoRest(corpo, { ...chavesBase(), cliente: new Map() });
      expect(semCliente).toMatchObject({ ok: false, codigo: 'cliente_inexistente' });

      const semFilial = resolverCorpoPedidoRest(corpo, { ...chavesBase(), filialPadraoId: null });
      expect(semFilial).toMatchObject({ ok: false, codigo: 'filial_inexistente' });
    });

    it('2B-00 (RN-PED-10/11): evita dupla aplicação de desconto de cabeçalho no payload legado já rateado e mantém o ajuste no payload limpo', () => {
      const chaves = {
        ...chavesBase(),
        produto: new Map([
          ['PROD-EXT-1', UUID_PROD1],
          ['PROD-EXT-2', '99999999-9999-4999-8999-999999999999'],
        ]),
      };

      // Payload legado do FDV (desconto_cents dos itens já embute 2% do cabeçalho + 3% do item 1)
      const legado = PedidoRestCriarEntrada.parse({
        external_id: UUID_PEDIDO,
        pedido_uuid: UUID_PEDIDO,
        cliente_external_id: 'CLI-EXT-1',
        desconto_pct: 2,
        desconto_total_cents: 1682,
        total_cents: 38_317,
        itens: [
          { sequencia: 1, produto_external_id: 'PROD-EXT-1', quantidade: 2, preco_unitario_cents: 15_000, desconto_cents: 1482, total_cents: 28_518 },
          { sequencia: 2, produto_external_id: 'PROD-EXT-2', quantidade: 3, preco_unitario_cents: 3333, desconto_cents: 200, total_cents: 9799 },
        ],
      });
      const resLegado = resolverCorpoPedidoRest(legado, chaves);
      expect(resLegado.ok).toBe(true);
      if (!resLegado.ok) return;
      expect(resLegado.pedido).toMatchObject({
        desconto_pct_bp: 0,
        acrescimo_pct_bp: 0,
        desconto_valor_centavos: 0,
        acrescimo_valor_centavos: 0,
        total_informado_centavos: 38_317,
      });

      // Payload limpo do FDV (desconto_cents só do item; desconto_pct: 2 apenas no cabeçalho)
      const limpo = PedidoRestCriarEntrada.parse({
        external_id: UUID_PEDIDO,
        pedido_uuid: UUID_PEDIDO,
        cliente_external_id: 'CLI-EXT-1',
        desconto_pct: 2,
        total_cents: 38_317,
        itens: [
          { sequencia: 1, produto_external_id: 'PROD-EXT-1', quantidade: 2, preco_unitario_cents: 15_000, desconto_cents: 900, total_cents: 28_518 },
          { sequencia: 2, produto_external_id: 'PROD-EXT-2', quantidade: 3, preco_unitario_cents: 3333, desconto_cents: 0, total_cents: 9799 },
        ],
      });
      const resLimpo = resolverCorpoPedidoRest(limpo, chaves);
      expect(resLimpo.ok).toBe(true);
      if (!resLimpo.ok) return;
      expect(resLimpo.pedido).toMatchObject({
        desconto_pct_bp: 200,
        total_informado_centavos: 38_317,
      });
    });

    it('2B-07 (RN-PED-02): recusa retorno operacional quando pedido já está cancelado ou recusado', () => {
      expect(decidirRetornoOperacionalPedido({ deletado: false, statusAtual: 'aprovado' })).toEqual({ ok: true });
      expect(decidirRetornoOperacionalPedido({ deletado: false, statusAtual: 'cancelado' })).toMatchObject({
        ok: false,
        rn: 'RN-PED-02',
      });
      expect(decidirRetornoOperacionalPedido({ deletado: false, statusAtual: 'recusado' })).toMatchObject({
        ok: false,
        rn: 'RN-PED-02',
      });
    });
  });
});

