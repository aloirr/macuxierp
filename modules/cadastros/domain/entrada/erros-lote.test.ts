import { describe, expect, it } from 'vitest';
import { mascararRegistroEntrada } from './erros-lote';

describe('mascararRegistroEntrada', () => {
  it('RN-INT-01: 9 ou mais dígitos saem como *** + 4 últimos', () => {
    expect(mascararRegistroEntrada('12345678901')).toBe('***8901');
    expect(mascararRegistroEntrada('CLI-123456-789')).toBe('***6789');
  });
  it('RN-INT-01: até 8 dígitos saem como estão; vazio vira null', () => {
    expect(mascararRegistroEntrada('CLI-1234')).toBe('CLI-1234');
    expect(mascararRegistroEntrada(null)).toBeNull();
    expect(mascararRegistroEntrada('')).toBeNull();
  });
});
