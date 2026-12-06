import { describe, expect, it } from 'vitest';
import {
  calcularBasePedidoSemStIpi,
  recalcularFaturamentoAposEstorno,
  validarValorMinimoCondicaoPedido,
} from './mercos';

const ITEM_1 = '11111111-1111-4111-8111-111111111101';
const ITEM_2 = '11111111-1111-4111-8111-111111111102';
const NF_1 = '22222222-2222-4222-8222-222222222201';
const NF_2 = '22222222-2222-4222-8222-222222222202';
const COND_1 = '33333333-3333-4333-8333-333333333301';

describe('RN-PED-13 — validação de valor_minimo_cents da condição de pagamento (sem ST/IPI)', () => {
  it('calcula a base do pedido excluindo ICMS-ST e IPI para que impostos por fora não inflem o mínimo', () => {
    // Total com impostos = R$ 1.150,00; ST = R$ 120,00; IPI = R$ 80,00 => Base = R$ 950,00
    const base = calcularBasePedidoSemStIpi({
      total_com_impostos_cents: 115_000,
      icms_st_cents: 12_000,
      ipi_cents: 8_000,
    });
    expect(base).toBe(95_000);

    // Mínimo do prazo = R$ 1.000,00 => NÃO atinge (faltam R$ 50,00) mesmo com total+impostos > R$ 1.000,00
    const res = validarValorMinimoCondicaoPedido({
      condicao_pagamento_id: COND_1,
      valor_minimo_cents: 100_000,
      valor_base_pedido_cents: base,
    });
    expect(res.atingido).toBe(false);
    expect(res.faltam_cents).toBe(5_000);
    expect(res.violacao?.rn).toBe('RN-PED-13');
    expect(res.violacao?.campo).toBe('condicao_pagamento_id');
  });

  it('aprova quando valor_minimo_cents é 0 ou quando a base sem ST/IPI atinge exatamente o mínimo', () => {
    const semMinimo = validarValorMinimoCondicaoPedido({
      valor_minimo_cents: 0,
      valor_base_pedido_cents: 1_000,
    });
    expect(semMinimo.atingido).toBe(true);
    expect(semMinimo.violacao).toBeNull();

    const exato = validarValorMinimoCondicaoPedido({
      condicao_pagamento_id: COND_1,
      valor_minimo_cents: 100_000,
      valor_base_pedido_cents: 100_000,
    });
    expect(exato.atingido).toBe(true);
    expect(exato.faltam_cents).toBe(0);
    expect(exato.violacao).toBeNull();
  });
});

describe('RN-PED-14 — recalcularFaturamentoAposEstorno (estorno reversível de NF cancelada)', () => {
  const itensPedido = [
    { pedido_item_id: ITEM_1, sequencia: 1, quantidade: 20_000 }, // 2 UN
    { pedido_item_id: ITEM_2, sequencia: 2, quantidade: 10_000 }, // 1 UN
  ];

  it('estorna apenas as quantidades da NF cancelada, mantém NF ativa e recua faturado → faturado_parcial', () => {
    const r = recalcularFaturamentoAposEstorno({
      statusAtual: 'faturado',
      itensPedido,
      vinculosNotas: [
        { pedido_item_id: ITEM_1, sequencia: 1, nota_id: NF_1, quantidade_faturada: 10_000, valor_faturado_centavos: 15_000 },
        { pedido_item_id: ITEM_1, sequencia: 1, nota_id: NF_2, quantidade_faturada: 10_000, valor_faturado_centavos: 15_000 },
        { pedido_item_id: ITEM_2, sequencia: 2, nota_id: NF_2, quantidade_faturada: 10_000, valor_faturado_centavos: 20_000 },
      ],
      notaCanceladaId: NF_2,
      canceladaEm: '2026-12-06T12:00:00.000Z',
      motivoCancelamento: 'Cancelamento SEFAZ autorizado',
    });

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.ja_estornada).toBe(false);
    expect(r.status_anterior).toBe('faturado');
    expect(r.status_resultante).toBe('faturado_parcial');
    expect(r.valor_faturado_restante_centavos).toBe(15_000);
    expect(r.itens_atualizados).toEqual([
      { pedido_item_id: ITEM_1, sequencia: 1, quantidade_faturada: 10_000 },
      { pedido_item_id: ITEM_2, sequencia: 2, quantidade_faturada: 0 },
    ]);
    expect(r.itens_estornados).toEqual([
      { pedido_item_id: ITEM_1, sequencia: 1, quantidade_estornada_escala4: 10_000, quantidade_faturada_restante_escala4: 10_000, valor_estornado_cents: 15_000 },
      { pedido_item_id: ITEM_2, sequencia: 2, quantidade_estornada_escala4: 10_000, quantidade_faturada_restante_escala4: 0, valor_estornado_cents: 20_000 },
    ]);

    // Cancelando também a NF_1 restante: recua faturado_parcial → aprovado com acumulado zerado
    const r2 = recalcularFaturamentoAposEstorno({
      statusAtual: r.status_resultante,
      itensPedido,
      vinculosNotas: r.vinculos_atualizados,
      notaCanceladaId: NF_1,
      canceladaEm: '2026-12-06T12:15:00.000Z',
      motivoCancelamento: 'Cancelamento da primeira NF',
    });
    expect(r2.ok).toBe(true);
    if (!r2.ok) return;
    expect(r2.status_resultante).toBe('aprovado');
    expect(r2.valor_faturado_restante_centavos).toBe(0);
    expect(r2.itens_atualizados).toEqual([
      { pedido_item_id: ITEM_1, sequencia: 1, quantidade_faturada: 0 },
      { pedido_item_id: ITEM_2, sequencia: 2, quantidade_faturada: 0 },
    ]);
  });

  it('é idempotente ao receber reprocessamento da mesma NF já cancelada', () => {
    const r = recalcularFaturamentoAposEstorno({
      statusAtual: 'faturado_parcial',
      itensPedido,
      vinculosNotas: [
        { pedido_item_id: ITEM_1, sequencia: 1, nota_id: NF_1, quantidade_faturada: 10_000, valor_faturado_centavos: 15_000 },
        {
          pedido_item_id: ITEM_2,
          sequencia: 2,
          nota_id: NF_2,
          quantidade_faturada: 10_000,
          valor_faturado_centavos: 20_000,
          cancelada_em: '2026-12-06T12:00:00.000Z',
        },
      ],
      notaCanceladaId: NF_2,
      canceladaEm: '2026-12-06T12:05:00.000Z',
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.ja_estornada).toBe(true);
    expect(r.status_resultante).toBe('faturado_parcial');
    expect(r.valor_faturado_restante_centavos).toBe(15_000);
  });

  it('recusa nota sem vínculo no pedido ou pedido em status cancelado', () => {
    const semVinculo = recalcularFaturamentoAposEstorno({
      statusAtual: 'faturado',
      itensPedido,
      vinculosNotas: [],
      notaCanceladaId: NF_1,
      canceladaEm: '2026-12-06T12:00:00.000Z',
    });
    expect(semVinculo).toMatchObject({ ok: false, rn: 'RN-PED-14', codigo: 'nota_nao_vinculada' });

    const statusInvalido = recalcularFaturamentoAposEstorno({
      statusAtual: 'cancelado',
      itensPedido,
      vinculosNotas: [{ pedido_item_id: ITEM_1, sequencia: 1, nota_id: NF_1, quantidade_faturada: 10_000, valor_faturado_centavos: 15_000 }],
      notaCanceladaId: NF_1,
      canceladaEm: '2026-12-06T12:00:00.000Z',
    });
    expect(statusInvalido).toMatchObject({ ok: false, rn: 'RN-PED-14', codigo: 'status_invalido' });
  });
});
