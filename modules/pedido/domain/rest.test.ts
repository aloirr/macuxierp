import { describe, expect, it } from 'vitest';
import {
  calcularRetornoFaturamento,
  decidirInativacaoLogicaPedido,
  decidirPatchPedidoRest,
  decidirRetornoOperacionalPedido,
  derivarPosicaoOperacional,
  normalizarMotivoCancelamentoRest,
  normalizarMotivoRecusaRest,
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
});
