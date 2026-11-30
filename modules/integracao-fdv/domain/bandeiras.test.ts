import { describe, expect, it } from 'vitest';
import { enviaStIpi } from './bandeiras';

describe('bandeira enviaStIpi (T-0132; parâmetro desde a T-0152)', () => {
  it('RN-FIS-05: sem lista nenhum tenant envia ST e IPI (a decisão é do parâmetro fiscal.envia_st_ipi)', () => {
    expect(enviaStIpi('00000000-0000-4000-8000-000000000001')).toBe(false);
  });
  it('T-0132: a função antiga ainda responde pela lista recebida (compatível com o teste da T-0132)', () => {
    expect(enviaStIpi('t1', ['t1'])).toBe(true);
    expect(enviaStIpi('t2', ['t1'])).toBe(false);
  });
});
