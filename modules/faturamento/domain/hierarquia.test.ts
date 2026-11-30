import { describe, expect, it } from 'vitest';
import { calc, itemPedido, pedidoAprovado } from './fixtures';
import { PedidoAprovadoV1 } from '@macuxierp/pedido/contracts';
import { trioDoPedido } from './hierarquia';
import { montarNota } from './nota';

const VEND = '00000000-0000-4000-8000-0000000000a1';
const SUP = '00000000-0000-4000-8000-0000000000a2';
const GER = '00000000-0000-4000-8000-0000000000a3';
const situacao = { status: 'aprovado' as const, itens: [{ sequencia: 1, quantidade: 10_000, quantidade_faturada: 0 }] };

describe('RN-CAD-22: a nota copia do pedido o trio vendedor, supervisor e gerente do momento', () => {
  it('RN-CAD-22: copia o trio do pedido como está', () => {
    expect(trioDoPedido({ vendedor_id: VEND, supervisor_id: SUP, gerente_id: GER })).toEqual({ vendedor_id: VEND, supervisor_id: SUP, gerente_id: GER });
  });
  it('RN-CAD-22: pedido antigo (sem supervisor e gerente) segue funcionando: o trio sai nulo, o vendedor se mantém', () => {
    expect(trioDoPedido({ vendedor_id: VEND })).toEqual({ vendedor_id: VEND, supervisor_id: null, gerente_id: null });
    expect(trioDoPedido({ vendedor_id: null })).toEqual({ vendedor_id: null, supervisor_id: null, gerente_id: null });
  });
  it('RN-CAD-22: vendedor sem supervisor (sem hierarquia) não inventa gerente', () => {
    expect(trioDoPedido({ vendedor_id: VEND, supervisor_id: null, gerente_id: null })).toEqual({ vendedor_id: VEND, supervisor_id: null, gerente_id: null });
  });
  it('RN-CAD-22: a cópia é do que o pedido trouxe: nada é recalculado a partir de outra fonte', () => {
    const pedido = { vendedor_id: VEND, supervisor_id: SUP, gerente_id: GER };
    const t = trioDoPedido(pedido);
    expect(t).not.toBe(pedido);
    expect(trioDoPedido(pedido)).toEqual(t);
  });
  it('RN-CAD-22: o contrato do pedido traz supervisor e gerente; pedido antigo sem o trio segue passando e valor que não é UUID é recusado', () => {
    const base = pedidoAprovado([itemPedido(1, 10_000, 1000)], { vendedor_id: VEND });
    const com = PedidoAprovadoV1.parse({ ...base, supervisor_id: SUP, gerente_id: GER });
    expect(trioDoPedido(com)).toEqual({ vendedor_id: VEND, supervisor_id: SUP, gerente_id: GER });
    expect(trioDoPedido(PedidoAprovadoV1.parse(base))).toEqual({ vendedor_id: VEND, supervisor_id: null, gerente_id: null });
    expect(() => PedidoAprovadoV1.parse({ ...base, supervisor_id: 'x' })).toThrow();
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
