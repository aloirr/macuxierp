import { describe, expect, it } from 'vitest';
import { calc, itemPedido, pedidoAprovado } from './fixtures';
import { trioDoPedido } from './hierarquia';
import { montarNota } from './nota';

const VEND = '00000000-0000-4000-8000-0000000000a1';
const SUP = '00000000-0000-4000-8000-0000000000a2';
const GER = '00000000-0000-4000-8000-0000000000a3';
const situacao = { status: 'aprovado' as const, itens: [{ sequencia: 1, quantidade: 10_000, quantidade_faturada: 0 }] };

describe('RN-CAD-22: a nota copia do pedido o trio vendedor, supervisor e gerente do momento', () => {
  it('RN-CAD-22: copia o trio do pedido como está; o que o pedido não trouxe sai nulo, sem inventar', () => {
    const pedido = { vendedor_id: VEND, supervisor_id: SUP, gerente_id: GER };
    expect(trioDoPedido(pedido)).toEqual(pedido);
    expect(trioDoPedido({ vendedor_id: VEND })).toEqual({ vendedor_id: VEND, supervisor_id: null, gerente_id: null });
    expect(trioDoPedido({ vendedor_id: null })).toEqual({ vendedor_id: null, supervisor_id: null, gerente_id: null });
  });
  it('RN-CAD-22: a nota montada leva o trio do pedido; sem trio, segue com nulos', () => {
    const item = [itemPedido(1, 10_000, 1000)];
    const com = montarNota({ pedido: pedidoAprovado(item, { vendedor_id: VEND, supervisor_id: SUP, gerente_id: GER }), situacao, ambiente: 'homologacao', calculo: [calc(1)] });
    if (!com.ok) throw new Error('esperava ok');
    expect(com.nota).toMatchObject({ vendedor_id: VEND, supervisor_id: SUP, gerente_id: GER });
    const sem = montarNota({ pedido: pedidoAprovado(item), situacao, ambiente: 'homologacao', calculo: [calc(1)] });
    if (!sem.ok) throw new Error('esperava ok');
    expect(sem.nota).toMatchObject({ vendedor_id: null, supervisor_id: null, gerente_id: null });
  });
});
