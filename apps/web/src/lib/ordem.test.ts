import { describe, expect, it } from 'vitest';
import { compararTexto, ordenarLinhas, ordenarPorRotulo } from './ordem';

const campo = (i: Record<string, unknown>, c: string) => String(i[c] ?? '');

describe('ordem alfabética (TST-0013)', () => {
  it('pt-BR sem acento nem caixa', () => {
    expect(['Zélia', 'ana', 'Álvaro', 'Bia'].sort(compararTexto)).toEqual(['Álvaro', 'ana', 'Bia', 'Zélia']);
  });
  it('seletor: ordena por rótulo sem perder o valor', () => {
    expect(ordenarPorRotulo([{ valor: '2', rotulo: 'Matriz' }, { valor: '1', rotulo: 'Filial Boa Vista' }]).map((o) => o.valor)).toEqual(['1', '2']);
  });
  it('tabela abre por Nome ou Descrição', () => {
    expect(ordenarLinhas('clientes', [{ nome: 'Beta' }, { nome: 'Álfa' }], ['codigo', 'nome'], campo, (i) => i)).toEqual([{ nome: 'Álfa' }, { nome: 'Beta' }]);
    expect(ordenarLinhas('produtos', [{ descricao: 'Y' }, { descricao: 'X' }], ['descricao'], campo, (i) => i)[0]).toEqual({ descricao: 'X' });
  });
  it('pedidos e notas abrem por data, a mais nova primeiro', () => {
    const p = [{ emitido_em: '2026-11-01T10:00:00Z' }, { emitido_em: '2026-11-03T10:00:00Z' }];
    expect(ordenarLinhas('pedidos', p, ['numero'], campo, (i) => i)[0]).toEqual({ emitido_em: '2026-11-03T10:00:00Z' });
    const n = [{ emitida_em: '2026-10-01T00:00:00Z' }, { emitida_em: '2026-12-01T00:00:00Z' }];
    expect(ordenarLinhas('notas', n, [], campo, (i) => i)[0]).toEqual({ emitida_em: '2026-12-01T00:00:00Z' });
  });
  it('sem coluna de nome mantém a ordem recebida', () => {
    expect(ordenarLinhas('outra', [{ a: 2 }, { a: 1 }], ['a'], campo, (i) => i)).toEqual([{ a: 2 }, { a: 1 }]);
  });
});
