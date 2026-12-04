/**
 * T-0157 (TST-0007, pedido do Alexandre: "Tudo que é campo tem que ter uma coluna separada"): nas listas, o cadastro vira Código | nome | CNPJ/CPF em
 * colunas próprias, nunca "código · descrição" numa célula só. O rótulo único continua nos seletores e filtros.
 */
import { describe, expect, it } from 'vitest';
import { TELAS_CADASTROS } from '../telas/cadastros';
import { TELAS_CADASTROS_OUTROS } from '../telas/cadastros-outros';
import { TELAS_CORE } from '../telas/core';
import { TELAS_FATURAMENTO } from '../telas/faturamento';
import { TELAS_FISCAL } from '../telas/fiscal';
import { TELAS_INTEGRACAO_FDV } from '../telas/integracao-fdv';
import { TELAS_PEDIDO } from '../telas/pedido';
import type { TelaDescrita, TelaLista } from './tipos';
import { partesDaOpcao, rotuloDaOpcao } from './fontes';
import { SUFIXO_CODIGO, SUFIXO_DOCUMENTO, celulasDeCadastro, expandirColunasDeCadastro, mapaDePartes } from './lista';

const ID = '00000000-0000-4000-8000-000000000001';
const TODAS: readonly TelaDescrita[] = [TELAS_CORE, TELAS_CADASTROS, TELAS_CADASTROS_OUTROS, TELAS_PEDIDO, TELAS_INTEGRACAO_FDV, TELAS_FATURAMENTO, TELAS_FISCAL].flatMap((t) => Object.values(t));
const LISTAS = TODAS.filter((t): t is TelaLista => t.tipo === 'lista' && t.visual === undefined);

describe('partes do registro (colunas das listas)', () => {
  it('produto, vendedor e condição: código e nome separados; o rótulo único segue "código · nome" nos seletores', () => {
    expect(partesDaOpcao('/v1/cadastros/produtos', { codigo: 'P1', descricao: 'Água 500 ml' }, 'gerente')).toEqual({ codigo: 'P1', nome: 'Água 500 ml', documento: '' });
    expect(rotuloDaOpcao('/v1/cadastros/produtos', { codigo: 'P1', descricao: 'Água 500 ml' }, 'gerente')).toBe('P1 · Água 500 ml');
    expect(partesDaOpcao('/v1/cadastros/vendedores', { codigo: 'V1', nome: 'Ana' }, 'gerente')).toEqual({ codigo: 'V1', nome: 'Ana', documento: '' });
    expect(partesDaOpcao('/v1/cadastros/condicoes-pagamento', { codigo: 'B30', descricao: 'Boleto 30' }, 'gerente').codigo).toBe('B30');
  });
  it('cliente: documento em coluna própria, formatado, só para quem já pode ver (LGPD)', () => {
    const bar = { razao_social: 'Bar do Zé Ltda', nome_fantasia: 'Bar do Zé', documento: '11444777000161' };
    expect(partesDaOpcao('/v1/cadastros/clientes', bar, 'gerente')).toEqual({ codigo: '', nome: 'Bar do Zé', documento: '11.444.777/0001-61' });
    expect(partesDaOpcao('/v1/cadastros/clientes', bar, 'vendedor').documento).toBe('');
  });
  it('filial: só o nome', () => {
    expect(partesDaOpcao('/v1/cadastros/filiais', { nome: 'Matriz' }, 'gerente')).toEqual({ codigo: '', nome: 'Matriz', documento: '' });
  });
});

describe('colunas e células de cadastro nas listas', () => {
  const cad = new Map([['produto_id', { fonte: '/v1/cadastros/produtos' }], ['cliente_id', { fonte: '/v1/cadastros/clientes' }], ['filial_id', { fonte: '/v1/cadastros/filiais' }]]);
  const colunas = [{ id: 'filial_id', rotulo: 'Filial' }, { id: 'produto_id', rotulo: 'Produto' }, { id: 'cliente_id', rotulo: 'Cliente' }, { id: 'quantidade', rotulo: 'Saldo' }];
  it('Código antes do produto, CNPJ/CPF depois do cliente (só se alguma linha o traz), filial sem coluna extra', () => {
    const ids = (c: readonly { id: string }[]) => c.map((x) => x.id);
    expect(ids(expandirColunasDeCadastro(colunas, cad, new Set(['cliente_id'])))).toEqual(['filial_id', `produto_id${SUFIXO_CODIGO}`, 'produto_id', 'cliente_id', `cliente_id${SUFIXO_DOCUMENTO}`, 'quantidade']);
    expect(ids(expandirColunasDeCadastro(colunas, cad, new Set()))).not.toContain(`cliente_id${SUFIXO_DOCUMENTO}`);
    expect(expandirColunasDeCadastro(colunas, cad, new Set()).find((c) => c.id === `produto_id${SUFIXO_CODIGO}`)?.rotulo).toBe('Código');
  });
  it('com dois códigos na tela, o título diz de quem é', () => {
    const duas = new Map([['produto_id', { fonte: '/v1/cadastros/produtos' }], ['vendedor_id', { fonte: '/v1/cadastros/vendedores' }]]);
    const r = expandirColunasDeCadastro([{ id: 'produto_id', rotulo: 'Produto' }, { id: 'vendedor_id', rotulo: 'Vendedor' }], duas, new Set());
    expect(r.filter((c) => c.id.endsWith(SUFIXO_CODIGO)).map((c) => c.rotulo)).toEqual(['Cód. produto', 'Cód. vendedor']);
  });
  it('célula: código e nome separados, sem " · "; registro que sumiu vira "removido" no nome, nunca o UUID', () => {
    const partes = mapaDePartes([{ valor: ID, rotulo: 'P1 · Água', partes: { codigo: 'P1', nome: 'Água', documento: '' } }]);
    expect(celulasDeCadastro('/v1/cadastros/produtos', ID, undefined, partes)).toEqual({ codigo: 'P1', nome: 'Água', documento: '' });
    const sumiu = celulasDeCadastro('/v1/cadastros/produtos', '00000000-0000-4000-8000-000000000002', new Map(), partes);
    expect(sumiu).toEqual({ codigo: '', nome: 'Produto removido', documento: '' });
  });
});

describe('nenhuma lista junta campos numa célula só', () => {
  it('há listas descritas', () => { expect(LISTAS.length).toBeGreaterThan(8); });
  it.each(LISTAS.map((t, i) => [t.pagina.api ?? String(i), t] as const))('%s: nenhuma célula tem " · "', (_nome, tela) => {
    // Linha com todos os campos conhecidos preenchidos de texto neutro; a lista que não aceita o texto genérico é ignorada (os módulos testam as suas).
    const item: Record<string, unknown> = Object.fromEntries(tela.colunas('gerente', 'America/Manaus').map((c) => [c.id, 'x']));
    let texto: Readonly<Record<string, string>>;
    try { texto = tela.linha(item, 'America/Manaus'); } catch { return; }
    for (const [coluna, v] of Object.entries(texto)) expect(v, `coluna ${coluna}`).not.toContain(' · ');
  });
});
