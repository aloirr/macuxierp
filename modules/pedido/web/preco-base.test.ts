import { describe, expect, it } from 'vitest';
import { precoBase } from './index';

describe('precoBase exportada pela web (RN-PED-10)', () => {
  it('RN-PED-10: R$ 48,00 com +2% dá R$ 48,96', () => {
    expect(precoBase(4800, 200)).toBe(4896);
  });
});
