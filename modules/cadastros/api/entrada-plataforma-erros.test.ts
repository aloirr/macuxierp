import { describe, expect, it } from 'vitest';
import { ErrosLoteEntradaPlataforma } from '../contracts';
import { respostaErrosLote } from './entrada-plataforma-erros';

const base = { id: '11111111-1111-4111-8111-111111111111', entidade: 'cliente', em: '2026-11-30T20:00:00.000Z', recebidos: 5, com_erro: 2 };

describe('respostaErrosLote', () => {
  it('RN-INT-01: mascara o registro com 9 ou mais dígitos e não leva nome nem valor', () => {
    const r = respostaErrosLote({
      ...base, contagens: { erros_total: 2 },
      erros: [{ external_id: '12345678901', campo: 'cnpj', codigo: 'cnpj_invalido' }, { external_id: 'C-12', campo: null, codigo: 'campo_obrigatorio' }],
    });
    expect(r.erros.map((e) => e.registro)).toEqual(['***8901', 'C-12']);
    expect(JSON.stringify(r)).not.toContain('12345678901');
    expect(Object.keys(r.erros[0]!).sort()).toEqual(['campo', 'codigo', 'registro']);
  });
  it('total vem de erros_total quando passa dos guardados e o limite corta em 200', () => {
    const muitos = Array.from({ length: 250 }, (_, i) => ({ external_id: `E${i}`, campo: null, codigo: 'x' }));
    const r = respostaErrosLote({ ...base, com_erro: 250, contagens: { erros_total: 300 }, erros: muitos });
    expect(r.erros).toHaveLength(200);
    expect(r.total_erros).toBe(300);
  });
  it('RD-2800: o contrato recusa registro com 9 dígitos sem máscara', () => {
    const ruim = { ...base, lote_id: base.id, registros: 1, total_erros: 1, erros: [{ registro: '12345678901', codigo: 'x', campo: null }] };
    expect(ErrosLoteEntradaPlataforma.safeParse(ruim).success).toBe(false);
  });
});
