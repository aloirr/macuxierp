import { describe, expect, it } from 'vitest';
import {
  montarEstornoReversivelDaNotaCancelada,
  prazoDeCancelamentoEsgotado,
  validarCancelamento,
  PRAZO_CANCELAMENTO_HORAS,
} from './cancelamento';

const autorizadaEm = new Date('2026-11-20T12:00:00Z');
const base = { status: 'autorizada' as const, autorizadaEm, agora: new Date('2026-11-20T20:00:00Z'), justificativa: 'Cliente desistiu da compra' };

describe('cancelamento', () => {
  it('RN-FAT-02: nota autorizada dentro do prazo, com justificativa válida, não tem violação', () => {
    expect(validarCancelamento(base)).toEqual([]);
  });
  it('RN-FAT-02: o worker reconfere o prazo de 24 h antes de transmitir (limite inclusive, parametrizável)', () => {
    expect(prazoDeCancelamentoEsgotado(autorizadaEm, new Date('2026-11-21T12:00:00Z'))).toBe(false);
    expect(prazoDeCancelamentoEsgotado(autorizadaEm, new Date('2026-11-21T12:00:01Z'))).toBe(true);
    expect(prazoDeCancelamentoEsgotado(autorizadaEm, new Date('2026-11-22T12:00:00Z'), 168)).toBe(false);
  });
  it('RN-FAT-02: só nota autorizada cancela', () => {
    for (const s of ['rascunho', 'em_autorizacao', 'rejeitada', 'denegada', 'inutilizada', 'autorizada_guarda_pendente'] as const)
      expect(validarCancelamento({ ...base, status: s }).map((v) => v.campo)).toContain('status');
  });
  it('RN-FAT-02: nota já cancelada é violação', () => {
    const v = validarCancelamento({ ...base, status: 'cancelada' });
    expect(v[0]?.mensagem).toContain('já cancelada');
  });
  it('RN-FAT-02: prazo padrão de 24 h da autorização (limite inclusive)', () => {
    expect(PRAZO_CANCELAMENTO_HORAS).toBe(24);
    expect(validarCancelamento({ ...base, agora: new Date('2026-11-21T12:00:00Z') })).toEqual([]);
    expect(validarCancelamento({ ...base, agora: new Date('2026-11-21T12:00:01Z') }).map((v) => v.campo)).toContain('prazo');
  });
  it('RN-FAT-02: prazo parametrizável', () => {
    expect(validarCancelamento({ ...base, agora: new Date('2026-11-22T12:00:00Z'), prazoHoras: 168 })).toEqual([]);
  });
  it('RN-FAT-02: justificativa de 15 a 255 caracteres, sem espaços nas pontas', () => {
    expect(validarCancelamento({ ...base, justificativa: '  curta demais ' }).map((v) => v.campo)).toContain('justificativa');
    expect(validarCancelamento({ ...base, justificativa: 'x'.repeat(14) }).length).toBe(1);
    expect(validarCancelamento({ ...base, justificativa: 'x'.repeat(15) })).toEqual([]);
    expect(validarCancelamento({ ...base, justificativa: 'x'.repeat(255) })).toEqual([]);
    expect(validarCancelamento({ ...base, justificativa: 'x'.repeat(256) }).length).toBe(1);
  });

  it('RN-FAT-10: gera registro de estorno reversível para NF vinculada a pedido, ordenando itens e somando centavos', () => {
    const estorno = montarEstornoReversivelDaNotaCancelada({
      nota_id: '11111111-1111-4111-8111-111111111101',
      nota_numero: 55,
      nota_serie: 1,
      nota_chave: '1'.repeat(44),
      pedido_id: '22222222-2222-4222-8222-222222222201',
      pedido_uuid: '33333333-3333-4333-8333-333333333301',
      cancelada_em: '2026-12-06T12:00:00.000Z',
      motivo_cancelamento: '  Cancelamento autorizado pela SEFAZ  ',
      itens: [
        { sequencia: 2, produto_id: '44444444-4444-4444-8444-444444444402', quantidade: 10_000, valor_centavos: 12_500 },
        { sequencia: 1, produto_id: '44444444-4444-4444-8444-444444444401', quantidade: 20_000, valor_centavos: 30_000 },
      ],
    });
    expect(estorno).toEqual({
      reversivel: true,
      nota_id: '11111111-1111-4111-8111-111111111101',
      nota_numero: 55,
      nota_serie: 1,
      nota_chave: '1'.repeat(44),
      pedido_id: '22222222-2222-4222-8222-222222222201',
      pedido_uuid: '33333333-3333-4333-8333-333333333301',
      cancelada_em: '2026-12-06T12:00:00.000Z',
      motivo_cancelamento: 'Cancelamento autorizado pela SEFAZ',
      total_estornado_centavos: 42_500,
      itens_estornados: [
        { sequencia: 1, produto_id: '44444444-4444-4444-8444-444444444401', quantidade_escala4: 20_000, valor_centavos: 30_000 },
        { sequencia: 2, produto_id: '44444444-4444-4444-8444-444444444402', quantidade_escala4: 10_000, valor_centavos: 12_500 },
      ],
    });
  });

  it('RN-FAT-10: devolve null para NF avulsa (sem pedido_id) ou sem itens faturados', () => {
    expect(
      montarEstornoReversivelDaNotaCancelada({
        nota_id: '11111111-1111-4111-8111-111111111101',
        nota_numero: 56,
        nota_serie: 1,
        pedido_id: null,
        cancelada_em: '2026-12-06T12:00:00.000Z',
        motivo_cancelamento: 'Cancelamento nota avulsa',
        itens: [{ sequencia: 1, quantidade: 10_000, valor_centavos: 10_000 }],
      }),
    ).toBeNull();
  });
});
