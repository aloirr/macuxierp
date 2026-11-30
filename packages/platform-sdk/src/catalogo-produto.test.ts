import { describe, expect, it } from 'vitest';
import { limitarCatalogoDoProduto } from './catalogo-produto';
import { CatalogoNoHub, LIMITES_CATALOGO_PRODUTO, LIMITES_REFERENCIA, PAYLOADS_HUB, ProdutoHub } from './hub-v1';
import { PAYLOADS_ENTRADA } from './entrada';

const produto = { external_id: 'P1', ativo: true, sku: 'SKU1', nome: 'Produto 1', unidade: 'UN' };
const ref = (codigo: string, marca_nome: string | null = 'Marca') => ({ codigo, marca_nome });

describe('T-0146: contrato do catálogo no Hub (FDV 40f5752, entidades.ts)', () => {
  it('limites de negócio e da referência iguais aos do Hub', () => {
    expect(LIMITES_CATALOGO_PRODUTO).toEqual({ aplicacao: 2000, referencias: 3, ofereceJunto: 5 });
    expect(LIMITES_REFERENCIA).toEqual({ codigo: 30, marcaNome: 120 });
  });

  it('CatalogoNoHub: pai ausente = raiz, nível de 1 a 8, ordem padrão 0', () => {
    const raiz = CatalogoNoHub.parse({ external_id: 'N1', ativo: true, codigo: 'MOTOR', nome: 'Motor', nivel: 1 });
    expect(raiz).toEqual({ external_id: 'N1', ativo: true, codigo: 'MOTOR', nome: 'Motor', nivel: 1, ordem: 0 });
    expect(CatalogoNoHub.safeParse({ ...raiz, pai_external_id: null }).success).toBe(true);
    for (const nivel of [0, 9, 1.5]) expect(CatalogoNoHub.safeParse({ ...raiz, nivel }).success).toBe(false);
    expect(CatalogoNoHub.safeParse({ ...raiz, codigo: 'x'.repeat(61) }).success).toBe(false);
    expect(CatalogoNoHub.safeParse({ ...raiz, nome: 'x'.repeat(121) }).success).toBe(false);
    expect(PAYLOADS_HUB.catalogo_no).toBe(CatalogoNoHub);
  });

  it('ProdutoHub: campos do catálogo opcionais, null limpa, tetos de proteção do Hub', () => {
    expect(ProdutoHub.parse(produto)).toEqual(produto);
    const limpar = { marca: null, marca_codigo: null, categoria: null, catalogo_no_external_id: null, aplicacao: null, referencias: [], oferece_junto: [] };
    expect(ProdutoHub.parse({ ...produto, ...limpar })).toEqual({ ...produto, ...limpar });
    expect(ProdutoHub.safeParse({ ...produto, marca: 'x'.repeat(80) }).success).toBe(true);
    expect(ProdutoHub.safeParse({ ...produto, marca: 'x'.repeat(81) }).success).toBe(false);
    expect(ProdutoHub.safeParse({ ...produto, marca_codigo: 'x'.repeat(31) }).success).toBe(false);
    expect(ProdutoHub.safeParse({ ...produto, categoria: 'x'.repeat(81) }).success).toBe(false);
    expect(ProdutoHub.safeParse({ ...produto, aplicacao: 'x'.repeat(20000) }).success).toBe(true);
    expect(ProdutoHub.safeParse({ ...produto, aplicacao: 'x'.repeat(20001) }).success).toBe(false);
    expect(ProdutoHub.safeParse({ ...produto, referencias: Array.from({ length: 10 }, (_, i) => ref(`R${i}`)) }).success).toBe(true);
    expect(ProdutoHub.safeParse({ ...produto, referencias: Array.from({ length: 11 }, (_, i) => ref(`R${i}`)) }).success).toBe(false);
    expect(ProdutoHub.safeParse({ ...produto, oferece_junto: Array.from({ length: 20 }, (_, i) => `P${i}`) }).success).toBe(true);
    expect(ProdutoHub.safeParse({ ...produto, oferece_junto: Array.from({ length: 21 }, (_, i) => `P${i}`) }).success).toBe(false);
    // A referência fora do limite de negócio passa no shape: o Hub a descarta sozinha, com aviso.
    expect(ProdutoHub.safeParse({ ...produto, referencias: [ref('x'.repeat(31))] }).success).toBe(true);
  });

  it('M8: o produto do Hub segue sem custo e sem preço de venda', () => {
    const lido = ProdutoHub.parse({ ...produto, custo_cents: 100, preco_venda_cents: 200, desconto_maximo_pct: 10, etiquetas: ['x'] });
    expect(lido).not.toHaveProperty('custo_cents');
    expect(lido).not.toHaveProperty('preco_venda_cents');
    expect(lido).not.toHaveProperty('desconto_maximo_pct');
    expect(lido).not.toHaveProperty('etiquetas');
  });

  it('/v1/entrada aceita catalogo_no e os campos novos do produto, com os mesmos tetos', () => {
    expect(PAYLOADS_ENTRADA.catalogo_no).toBe(CatalogoNoHub);
    const p = { ...produto, marca: 'Bosch', marca_codigo: 'BOS', categoria: 'Filtros', catalogo_no_external_id: 'N1', aplicacao: 'Gol 1.0', referencias: [ref('123')], oferece_junto: ['P2'] };
    expect(PAYLOADS_ENTRADA.produto.parse(p)).toEqual(p);
    expect(PAYLOADS_ENTRADA.produto.safeParse({ ...p, aplicacao: 'x'.repeat(20001) }).success).toBe(false);
  });
});

describe('limitarCatalogoDoProduto (RN-CAT-09/11 do FDV: corta pelo teto de negócio e avisa)', () => {
  it('dentro dos tetos: devolve o mesmo payload, sem aviso', () => {
    const p = { ...produto, aplicacao: 'x'.repeat(2000), referencias: [ref('1'), ref('2'), ref('3')], oferece_junto: ['A', 'B', 'C', 'D', 'E'] };
    expect(limitarCatalogoDoProduto(p)).toEqual({ payload: p, avisos: [] });
  });

  it('ausente e null não são tocados', () => {
    expect(limitarCatalogoDoProduto<ProdutoHub>(produto)).toEqual({ payload: produto, avisos: [] });
    const limpar = { ...produto, aplicacao: null, referencias: null, oferece_junto: null };
    expect(limitarCatalogoDoProduto(limpar)).toEqual({ payload: limpar, avisos: [] });
  });

  it('aplicação acima de 2.000 é cortada com aviso aplicacao_cortada', () => {
    const r = limitarCatalogoDoProduto({ ...produto, aplicacao: 'x'.repeat(2500) });
    expect(r.payload.aplicacao).toHaveLength(2000);
    expect(r.avisos.map((a) => [a.codigo, a.campo])).toEqual([['aplicacao_cortada', 'aplicacao']]);
  });

  it('referência fora do limite é descartada sozinha; acima de 3 corta com aviso', () => {
    const r = limitarCatalogoDoProduto({
      ...produto,
      referencias: [ref('1'), ref('x'.repeat(31)), ref('2', 'm'.repeat(121)), ref('  '), ref('3'), ref('4'), ref('5')],
    });
    expect(r.payload.referencias).toEqual([ref('1'), ref('3'), ref('4')]);
    expect(r.avisos.map((a) => [a.codigo, a.campo])).toEqual([
      ['referencia_descartada', 'referencias[1]'],
      ['referencia_descartada', 'referencias[2]'],
      ['referencia_descartada', 'referencias[3]'],
      ['referencias_cortadas', 'referencias'],
    ]);
  });

  it('oferece junto acima de 5 corta com aviso oferece_junto_cortado', () => {
    const r = limitarCatalogoDoProduto({ ...produto, oferece_junto: ['A', 'B', 'C', 'D', 'E', 'F', 'G'] });
    expect(r.payload.oferece_junto).toEqual(['A', 'B', 'C', 'D', 'E']);
    expect(r.avisos.map((a) => a.codigo)).toEqual(['oferece_junto_cortado']);
  });

  it('função pura: não altera a entrada', () => {
    const p = { ...produto, aplicacao: 'x'.repeat(2001), referencias: [ref('1'), ref('2'), ref('3'), ref('4')], oferece_junto: ['A', 'B', 'C', 'D', 'E', 'F'] };
    const copia = structuredClone(p);
    limitarCatalogoDoProduto(p);
    expect(p).toEqual(copia);
  });
});
