import { describe, expect, it } from 'vitest';
import { mapearCatalogoNo, mapearProduto, validarRegistro, type EventoProduto } from './mapeamento';
import type { EventoCatalogoNo } from './mapeamento';
import { entidadesEfetivas } from './configuracao';

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const EM = '2026-11-30T15:00:00.123Z';

const no = (o: Partial<EventoCatalogoNo> = {}): EventoCatalogoNo => ({ id: U(10), external_id: null, codigo: 'AUTO', nome: 'Autopeças', pai_id: null, pai_external_id: null, nivel: 1, ordem: 0, inativo: false, ...o });

describe('T-0146 catalogo_no', () => {
  it('RN-INF-02: nó raiz sai sem pai, com nível e ordem, e passa na validação do Hub', () => {
    const r = mapearCatalogoNo(no(), EM);
    expect(r.entidade).toBe('catalogo_no');
    expect(r.payload).toEqual({ external_id: U(10), ativo: true, codigo: 'AUTO', nome: 'Autopeças', nivel: 1, ordem: 0 });
    expect(r.erp_id).toBe(U(10));
    expect(validarRegistro(r, () => true)).toBeNull();
  });

  it('RN-INF-02: nó filho leva a chave do pai (external_id; sem ele, o UUID) e o external_id do cadastro é a chave', () => {
    const f = mapearCatalogoNo(no({ id: U(11), external_id: 'NO-11', nome: 'Freios', nivel: 2, ordem: 3, pai_id: U(10), pai_external_id: 'NO-10' }), EM);
    expect(f.external_id).toBe('NO-11');
    expect(f.payload).toMatchObject({ pai_external_id: 'NO-10', nivel: 2, ordem: 3 });
    expect(f.fonte_refs).toEqual({ pai_id: U(10) });
    expect(validarRegistro(f, () => true)).toBeNull();
    expect(mapearCatalogoNo(no({ id: U(12), nivel: 2, pai_id: U(10) }), EM).payload.pai_external_id).toBe(U(10));
  });

  it('RN-INF-02: nó inativo vai com ativo false; código acima de 60 é campo_invalido, sem o valor', () => {
    expect(mapearCatalogoNo(no({ inativo: true }), EM).ativo).toBe(false);
    expect(validarRegistro(mapearCatalogoNo(no({ codigo: 'X'.repeat(61) }), EM), () => true)).toEqual({ external_id: U(10), codigo: 'campo_invalido', campo: 'codigo' });
  });
});

describe('T-0146 produto com catálogo', () => {
  const base: EventoProduto = {
    id: U(2), codigo: 'SKU1', descricao: 'Pastilha', ncm: '87083090', cest: null, unidade_comercial: 'UN', unidade_tributavel: 'UN', fator_tributavel: 10_000, ean: null, marca: 'Marca',
    origem: '0', grupo_tributacao: 'G', custo_centavos: 7771777, external_id: null, inativo: false, unidades: [],
  };

  it('RN-INF-02: os campos novos do catálogo vão no payload e passam no contrato do Hub', () => {
    const { produto, avisos } = mapearProduto({
      ...base, marca_codigo: 'MRC', categoria: 'Autopeças', catalogo_no_external_id: 'NO-11', aplicacao: 'Gol 2010',
      referencias: [{ marca_nome: 'Outra', codigo: 'R-1' }], oferece_junto: ['P-7'],
    }, EM);
    expect(produto.payload).toMatchObject({
      marca_codigo: 'MRC', categoria: 'Autopeças', catalogo_no_external_id: 'NO-11', aplicacao: 'Gol 2010',
      referencias: [{ marca_nome: 'Outra', codigo: 'R-1' }], oferece_junto: ['P-7'],
    });
    expect(avisos).toEqual([]);
    expect(validarRegistro(produto, () => true)).toBeNull();
  });

  it('RN-INF-03: sem os campos novos o payload e o hash são os de antes (aditivo)', () => {
    const { produto } = mapearProduto(base, EM);
    expect(Object.keys(produto.payload).sort()).toEqual(['ativo', 'external_id', 'marca', 'nome', 'sku', 'unidade']);
  });

  it('RN-INF-02: null limpa o campo no Hub (vai null); ausente não vai', () => {
    const { produto } = mapearProduto({ ...base, catalogo_no_external_id: null, oferece_junto: [] }, EM);
    expect(produto.payload.catalogo_no_external_id).toBeNull();
    expect(produto.payload.oferece_junto).toEqual([]);
    expect('categoria' in produto.payload).toBe(false);
    expect(validarRegistro(produto, () => true)).toBeNull();
  });

  it('RN-CAD-20: acima dos tetos do Hub corta e avisa sem o valor', () => {
    const { produto, avisos } = mapearProduto({
      ...base, aplicacao: 'x'.repeat(2500), referencias: [1, 2, 3, 4].map((n) => ({ codigo: `R${n}` })), oferece_junto: ['a', 'b', 'c', 'd', 'e', 'f'],
    }, EM);
    expect((produto.payload.aplicacao as string).length).toBe(2000);
    expect(produto.payload.referencias).toHaveLength(3);
    expect(produto.payload.oferece_junto).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(avisos.map((a) => a.codigo).sort()).toEqual(['aplicacao_cortada', 'oferece_junto_cortado', 'referencias_cortadas']);
    expect(JSON.stringify(avisos)).not.toContain('xxxx');
  });

  it('M8: o produto com catálogo continua sem custo e sem preço de venda', () => {
    const { produto } = mapearProduto({ ...base, categoria: 'Autopeças', aplicacao: 'Gol' }, EM);
    expect(JSON.stringify(produto.payload)).not.toMatch(/custo|7771777|preco|desconto/);
  });

  it('RN-INF-02 / ADR 0035: propaga arvore_catalogo preenchida (com trim) mantendo compatibilidade com catalogo_no_external_id', () => {
    const { produto } = mapearProduto(
      {
        ...base,
        categoria: 'Autopeças',
        catalogo_no_external_id: 'NO-11',
        arvore_catalogo: [' Autopeças ', 'Freios', 'Pastilhas'],
      },
      EM,
    );
    expect(produto.payload.arvore_catalogo).toEqual(['Autopeças', 'Freios', 'Pastilhas']);
    expect(produto.payload.catalogo_no_external_id).toBe('NO-11');
    expect(validarRegistro(produto, () => true)).toBeNull();
  });

  it('RN-INF-02 / ADR 0035: arvore_catalogo null ou [] vai ao Hub (limpeza explícita) e passa na validação', () => {
    const comNull = mapearProduto({ ...base, arvore_catalogo: null }, EM).produto;
    expect(comNull.payload.arvore_catalogo).toBeNull();
    expect(validarRegistro(comNull, () => true)).toBeNull();

    const comVazio = mapearProduto({ ...base, arvore_catalogo: [] }, EM).produto;
    expect(comVazio.payload.arvore_catalogo).toEqual([]);
    expect(validarRegistro(comVazio, () => true)).toBeNull();
  });

  it('RN-INF-03 / ADR 0035: arvore_catalogo undefined não entra no payload e preserva o hash legado', () => {
    const legado = mapearProduto(base, EM).produto;
    const comUndefined = mapearProduto({ ...base, arvore_catalogo: undefined }, EM).produto;
    expect('arvore_catalogo' in comUndefined.payload).toBe(false);
    expect(comUndefined.hash).toBe(legado.hash);
  });

  it('RN-CAD-18 / ADR 0035: arvore_catalogo com mais de 8 níveis ou segmento vazio falha em validarRegistro sem ecoar valor', () => {
    const profunda = mapearProduto(
      { ...base, arvore_catalogo: ['N1', 'N2', 'N3', 'N4', 'N5', 'N6', 'N7', 'N8', 'N9-SEGREDO'] },
      EM,
    ).produto;
    const erroProfunda = validarRegistro(profunda, () => true);
    expect(erroProfunda).toEqual({ external_id: U(2), codigo: 'campo_invalido', campo: 'arvore_catalogo' });
    expect(JSON.stringify(erroProfunda)).not.toContain('N9-SEGREDO');

    const segmentoVazio = mapearProduto({ ...base, arvore_catalogo: ['Autopeças', '   '] }, EM).produto;
    expect(validarRegistro(segmentoVazio, () => true)).toEqual({
      external_id: U(2),
      codigo: 'campo_invalido',
      campo: 'arvore_catalogo',
    });
  });
});

describe('T-0166 habilitação independente do catalogo_no (0112)', () => {
  it('RN-INF-02 / T-0166: produto=true e catalogo_no=false NÃO inclui catalogo_no', () => {
    expect(entidadesEfetivas(['filial', 'produto'])).toEqual(['filial', 'produto']);
  });
  it('RN-INF-02 / T-0166: sem produto também não inclui catalogo_no', () => {
    expect(entidadesEfetivas(['filial', 'cliente'])).toEqual(['filial', 'cliente']);
  });
  it('RN-INF-02 / T-0166: envia catalogo_no somente quando explicitamente habilitado, sem repetir', () => {
    expect(entidadesEfetivas(['produto', 'catalogo_no', 'catalogo_no'])).toEqual(['produto', 'catalogo_no']);
  });
});
