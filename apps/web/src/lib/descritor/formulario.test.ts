import { describe, expect, it } from 'vitest';
import { errosForaDoFormulario } from './formulario';

describe('errosForaDoFormulario (v0.3.32)', () => {
  it('devolve a mensagem de cliente_ids, que não é campo do formulário', () => {
    expect(errosForaDoFormulario({ cliente_ids: 'Nenhum cliente para transferir' }, ['de_vendedor_id', 'para_vendedor_id'], false)).toEqual(['Nenhum cliente para transferir']);
  });
  it('deixa de fora os campos que existem e os erros dos itens', () => {
    expect(errosForaDoFormulario({ observacao: 'x', itens: 'y', 'itens.0.preco': 'z' }, ['observacao'], true)).toEqual([]);
  });
  it('sem grade de itens, "itens" é um campo desconhecido', () => {
    expect(errosForaDoFormulario({ itens: 'y' }, ['observacao'], false)).toEqual(['y']);
  });
  it('não repete a mesma mensagem', () => {
    expect(errosForaDoFormulario({ a: 'm', b: 'm' }, [], false)).toEqual(['m']);
  });
});
