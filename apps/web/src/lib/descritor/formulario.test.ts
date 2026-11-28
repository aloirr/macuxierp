import { describe, expect, it } from 'vitest';
import { errosForaDoFormulario, nomesVisiveis } from './formulario';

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

describe('nomesVisiveis (T-0140 item 5): campo oculto por mostrarSe não conta como campo do formulário', () => {
  const campos = [
    { nome: 'crt', rotulo: 'CRT', tipo: 'texto' as const },
    { nome: 'regime', rotulo: 'Regime', tipo: 'texto' as const, mostrarSe: (v: Readonly<Record<string, string>>) => v.crt === '3' },
  ];
  it('sem a condição valer, o campo some da lista e o erro dele sobe ao topo', () => {
    const nomes = nomesVisiveis(campos, { crt: '1' });
    expect(nomes).toEqual(['crt']);
    expect(errosForaDoFormulario({ regime: 'Escolha o regime' }, nomes, false)).toEqual(['Escolha o regime']);
  });
  it('com a condição valendo, o erro fica embaixo do campo', () => {
    const nomes = nomesVisiveis(campos, { crt: '3' });
    expect(nomes).toEqual(['crt', 'regime']);
    expect(errosForaDoFormulario({ regime: 'Escolha o regime' }, nomes, false)).toEqual([]);
  });
});
