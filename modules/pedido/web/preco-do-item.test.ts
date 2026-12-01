import { describe, expect, it } from 'vitest';
import { itensParaEnvio, precoDoItem } from './index';

describe('precoDoItem (RN-PED-10)', () => {
  const base = { produto_id: 'p', preco: '', editado: false };
  const f = (c: number) => String(c);

  it('RN-PED-10: sem edição e com tabela, mostra o preço base (R$ 48,00 com +2% = 4896) e o envio leva nulo', () => {
    const r = precoDoItem(base, 4800, true, 200, f);
    expect(r).toMatchObject({ preco: '4896', doBase: true });
    expect(itensParaEnvio([{ preco_unitario_centavos: 4896 }], [r])).toEqual([{ preco_unitario_centavos: null }]);
  });

  it('RN-PED-10: preço editado ou sem tabela vale o texto digitado', () => {
    expect(precoDoItem({ ...base, preco: '9,00', editado: true }, 4800, true, 200, f)).toMatchObject({ preco: '9,00', doBase: false });
    expect(precoDoItem({ ...base, preco: '9,00' }, undefined, true, 200, f).doBase).toBe(false);
  });
});
