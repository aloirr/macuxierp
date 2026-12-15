import { describe, expect, it } from 'vitest';
import { LIMITES_CATALOGO_ERP, LIMITES_CATALOGO_HUB, LIMITES_REFERENCIA, limitarCatalogoDoProduto } from './catalogo-produto';
import { CatalogoNoHub, NIVEL_MAXIMO_ARVORE_CATALOGO, PAYLOADS_HUB, PAYLOADS_HUB_CATALOGO, ProdutoHub } from './hub-v1';
import { NIVEL_MAXIMO_ARVORE_CATALOGO as NIVEL_MAXIMO_ENTRADA, PAYLOADS_ENTRADA, PAYLOADS_ENTRADA_CATALOGO, ProdutoEntrada } from './entrada';
import { ENTIDADES_ENVIO_FDV, ENTIDADES_ENVIO_FDV_CATALOGO } from './portal-integracao';

const produto = { external_id: 'P1', ativo: true, sku: 'SKU1', nome: 'Produto 1', unidade: 'UN' };
const ref = (codigo: string, marca_nome: string | null = 'Marca') => ({ codigo, marca_nome });

describe('T-0146: contrato do catálogo no Hub (FDV 40f5752), versão aditiva', () => {
  it('tetos: os do Hub, os do ERP (cross-sell até 3, decisão de 30/11) e os da referência', () => {
    expect(LIMITES_CATALOGO_HUB).toEqual({ aplicacao: 20_000, referencias: 32, ofereceJunto: 5 });
    expect(LIMITES_CATALOGO_ERP).toEqual({ aplicacao: 20_000, referencias: 32, ofereceJunto: 3 });
    expect(LIMITES_REFERENCIA).toEqual({ codigo: 30, marcaNome: 120 });
  });

  it('CatalogoNoHub: pai ausente = raiz, nível de 1 a 8, ordem padrão 0', () => {
    const raiz = CatalogoNoHub.parse({ external_id: 'N1', ativo: true, codigo: 'MOTOR', nome: 'Motor', nivel: 1 });
    expect(raiz).toEqual({ external_id: 'N1', ativo: true, codigo: 'MOTOR', nome: 'Motor', nivel: 1, ordem: 0 });
    expect(CatalogoNoHub.safeParse({ ...raiz, pai_external_id: null }).success).toBe(true);
    expect(CatalogoNoHub.safeParse({ ...raiz, pai_external_id: 'N0', nivel: 8 }).success).toBe(true);
    for (const nivel of [0, 9, 1.5]) expect(CatalogoNoHub.safeParse({ ...raiz, nivel }).success).toBe(false);
    expect(CatalogoNoHub.safeParse({ ...raiz, codigo: 'x'.repeat(61) }).success).toBe(false);
    expect(CatalogoNoHub.safeParse({ ...raiz, nome: 'x'.repeat(121) }).success).toBe(false);
  });

  it('contração (T-0166, CT1): catalogo_no nas listas oficiais, depois do vendedor; os *_CATALOGO viram aliases', () => {
    expect(ENTIDADES_ENVIO_FDV).toEqual([
      'filial', 'vendedor', 'catalogo_no', 'forma_pagamento', 'prazo_pagamento', 'produto', 'produto_unidade', 'preco', 'estoque', 'cliente',
      'cliente_endereco',
    ]);
    expect(PAYLOADS_HUB.catalogo_no).toBe(CatalogoNoHub);
    expect(PAYLOADS_ENTRADA.catalogo_no).toBe(CatalogoNoHub);
    expect(Object.keys(PAYLOADS_ENTRADA)).toEqual([...ENTIDADES_ENVIO_FDV]);
    expect(ENTIDADES_ENVIO_FDV_CATALOGO).toBe(ENTIDADES_ENVIO_FDV);
    expect(PAYLOADS_HUB_CATALOGO).toBe(PAYLOADS_HUB);
    expect(PAYLOADS_ENTRADA_CATALOGO).toBe(PAYLOADS_ENTRADA);
  });

  it('ProdutoHub: campos do catálogo opcionais, null limpa, tetos de proteção do Hub', () => {
    expect(ProdutoHub.parse(produto)).toEqual(produto);
    const limpar = { marca_codigo: null, categoria: null, catalogo_no_external_id: null, aplicacao: null, referencias: [], oferece_junto: [] };
    expect(ProdutoHub.parse({ ...produto, ...limpar })).toEqual({ ...produto, ...limpar });
    // T-0218: marca ampliada de 60 para 80 chars (paridade com FDV), ainda sem null.
    expect(ProdutoHub.safeParse({ ...produto, marca: 'x'.repeat(80) }).success).toBe(true);
    expect(ProdutoHub.safeParse({ ...produto, marca: 'x'.repeat(81) }).success).toBe(false);
    expect(ProdutoHub.safeParse({ ...produto, marca: null }).success).toBe(false);
    expect(ProdutoHub.safeParse({ ...produto, marca_codigo: 'x'.repeat(31) }).success).toBe(false);
    expect(ProdutoHub.safeParse({ ...produto, categoria: 'x'.repeat(81) }).success).toBe(false);
    expect(ProdutoHub.safeParse({ ...produto, aplicacao: 'x'.repeat(40_000) }).success).toBe(true);
    expect(ProdutoHub.safeParse({ ...produto, aplicacao: 'x'.repeat(40_001) }).success).toBe(false);
    expect(ProdutoHub.safeParse({ ...produto, referencias: Array.from({ length: 64 }, (_, i) => ref(`R${i}`)) }).success).toBe(true);
    expect(ProdutoHub.safeParse({ ...produto, referencias: Array.from({ length: 65 }, (_, i) => ref(`R${i}`)) }).success).toBe(false);
    expect(ProdutoHub.safeParse({ ...produto, oferece_junto: Array.from({ length: 20 }, (_, i) => `P${i}`) }).success).toBe(true);
    expect(ProdutoHub.safeParse({ ...produto, oferece_junto: Array.from({ length: 21 }, (_, i) => `P${i}`) }).success).toBe(false);
    // A referência fora de LIMITES_REFERENCIA passa no shape: o Hub a descarta sozinha, com aviso (não derruba a linha).
    expect(ProdutoHub.safeParse({ ...produto, referencias: [ref('x'.repeat(31))] }).success).toBe(true);
  });

  it('M8: o produto do Hub segue sem custo e sem preço de venda (aceitando desconto_maximo_pct e etiquetas da T-0218)', () => {
    const lido = ProdutoHub.parse({ ...produto, custo_cents: 100, preco_venda_cents: 200, desconto_maximo_pct: 10, etiquetas: ['x'] });
    for (const campo of ['custo_cents', 'preco_venda_cents']) expect(lido).not.toHaveProperty(campo);
    expect(lido.desconto_maximo_pct).toBe(10);
    expect(lido.etiquetas).toEqual(['x']);
  });

  it('/v1/entrada: o ProdutoEntrada herda os campos novos, com os mesmos tetos', () => {
    const p = { ...produto, marca: 'Bosch', marca_codigo: 'BOS', categoria: 'Filtros', catalogo_no_external_id: 'N1', aplicacao: 'Gol 1.0', referencias: [ref('123')], oferece_junto: ['P2'] };
    expect(PAYLOADS_ENTRADA.produto.parse(p)).toEqual(p);
    expect(PAYLOADS_ENTRADA.produto.safeParse({ ...p, aplicacao: 'x'.repeat(40_001) }).success).toBe(false);
  });

  it('ADR 0035: arvore_catalogo em ProdutoHub e ProdutoEntrada (1..8 níveis, [], null, undefined, trim e limites)', () => {
    expect(NIVEL_MAXIMO_ARVORE_CATALOGO).toBe(8);
    expect(NIVEL_MAXIMO_ENTRADA).toBe(8);

    const niveis8 = Array.from({ length: 8 }, (_, i) => `Nivel ${i + 1}`);
    const niveis9 = Array.from({ length: 9 }, (_, i) => `Nivel ${i + 1}`);

    for (const schema of [ProdutoHub, ProdutoEntrada]) {
      // undefined (ausente) = não altera
      expect(schema.parse(produto)).not.toHaveProperty('arvore_catalogo');
      // null e [] = desvincula
      expect(schema.parse({ ...produto, arvore_catalogo: null }).arvore_catalogo).toBeNull();
      expect(schema.parse({ ...produto, arvore_catalogo: [] }).arvore_catalogo).toEqual([]);
      // 1 nível com espaços nas pontas (aplica trim)
      expect(schema.parse({ ...produto, arvore_catalogo: ['  Freios  '] }).arvore_catalogo).toEqual(['Freios']);
      // 8 níveis válidos e segmento no limite exato de 120 caracteres
      expect(schema.parse({ ...produto, arvore_catalogo: niveis8 }).arvore_catalogo).toEqual(niveis8);
      expect(schema.safeParse({ ...produto, arvore_catalogo: ['x'.repeat(120)] }).success).toBe(true);
      // rejeita > 8 níveis
      expect(schema.safeParse({ ...produto, arvore_catalogo: niveis9 }).success).toBe(false);
      // rejeita segmento vazio ou apenas espaços
      expect(schema.safeParse({ ...produto, arvore_catalogo: [''] }).success).toBe(false);
      expect(schema.safeParse({ ...produto, arvore_catalogo: ['   '] }).success).toBe(false);
      expect(schema.safeParse({ ...produto, arvore_catalogo: ['Freios', '   '] }).success).toBe(false);
      // rejeita segmento > 120 caracteres
      expect(schema.safeParse({ ...produto, arvore_catalogo: ['x'.repeat(121)] }).success).toBe(false);
    }
  });
});

describe('limitarCatalogoDoProduto (RN-CAT-09/11 do FDV: corta pelo teto de negócio e avisa)', () => {
  it('dentro dos tetos: devolve o mesmo payload, sem aviso', () => {
    const p = { ...produto, aplicacao: 'x'.repeat(20_000), referencias: Array.from({ length: 32 }, (_, i) => ref(String(i))), oferece_junto: ['A', 'B', 'C', 'D', 'E'] };
    expect(limitarCatalogoDoProduto(p, LIMITES_CATALOGO_HUB)).toEqual({ payload: p, avisos: [] });
  });

  it('ausente e null não são tocados', () => {
    expect(limitarCatalogoDoProduto<ProdutoHub>(produto, LIMITES_CATALOGO_ERP)).toEqual({ payload: produto, avisos: [] });
    const limpar = { ...produto, aplicacao: null, referencias: null, oferece_junto: null };
    expect(limitarCatalogoDoProduto(limpar, LIMITES_CATALOGO_ERP)).toEqual({ payload: limpar, avisos: [] });
  });

  it('aplicação acima de 20.000 é cortada com aviso aplicacao_cortada', () => {
    const r = limitarCatalogoDoProduto({ ...produto, aplicacao: 'x'.repeat(20_001) }, LIMITES_CATALOGO_HUB);
    expect(r.payload.aplicacao).toHaveLength(20_000);
    expect(r.avisos.map((a) => [a.codigo, a.campo])).toEqual([['aplicacao_cortada', 'aplicacao']]);
  });

  it('o corte de aplicação não deixa metade de um caractere no JSON do banco', () => {
    const prefixo = 'a'.repeat(19_999) + '😀';
    const inteiro = limitarCatalogoDoProduto({ ...produto, aplicacao: prefixo }, LIMITES_CATALOGO_ERP);
    expect(inteiro.payload.aplicacao).toBe(prefixo);
    expect(inteiro.avisos).toEqual([]);
    const r = limitarCatalogoDoProduto({ ...produto, aplicacao: prefixo + '😀' }, LIMITES_CATALOGO_ERP);
    expect(r.payload.aplicacao).toBe(prefixo);
    expect(r.avisos.map((a) => a.codigo)).toEqual(['aplicacao_cortada']);
  });

  it('referência fora do limite é descartada sozinha; acima de 32 corta com aviso', () => {
    const r = limitarCatalogoDoProduto(
      { ...produto, referencias: [ref('1'), ref('x'.repeat(31)), ref('2', 'm'.repeat(121)), ref('  '), ...Array.from({ length: 32 }, (_, i) => ref(String(i + 3)))] },
      LIMITES_CATALOGO_HUB,
    );
    expect(r.payload.referencias).toEqual([ref('1'), ...Array.from({ length: 31 }, (_, i) => ref(String(i + 3)))]);
    expect(r.avisos.map((a) => [a.codigo, a.campo])).toEqual([
      ['referencia_descartada', 'referencias[1]'],
      ['referencia_descartada', 'referencias[2]'],
      ['referencia_descartada', 'referencias[3]'],
      ['referencias_cortadas', 'referencias'],
    ]);
  });

  it('oferece junto: o Hub corta acima de 5; o ERP, acima de 3 (cross-sell, RN-CAD-20)', () => {
    const p = { ...produto, oferece_junto: ['A', 'B', 'C', 'D', 'E', 'F', 'G'] };
    const hub = limitarCatalogoDoProduto(p, LIMITES_CATALOGO_HUB);
    expect(hub.payload.oferece_junto).toEqual(['A', 'B', 'C', 'D', 'E']);
    expect(hub.avisos.map((a) => a.codigo)).toEqual(['oferece_junto_cortado']);
    const erp = limitarCatalogoDoProduto(p, LIMITES_CATALOGO_ERP);
    expect(erp.payload.oferece_junto).toEqual(['A', 'B', 'C']);
    expect(erp.avisos.map((a) => [a.codigo, a.mensagem])).toEqual([['oferece_junto_cortado', 'Só os 3 primeiros de "oferece junto" foram mantidos.']]);
    expect(limitarCatalogoDoProduto({ ...produto, oferece_junto: ['A', 'B', 'C', 'D'] }, LIMITES_CATALOGO_HUB).avisos).toEqual([]);
  });

  it('o aviso não leva o valor do campo', () => {
    const r = limitarCatalogoDoProduto({ ...produto, aplicacao: 'SEGREDO'.repeat(3000), referencias: [ref('SEGREDO'.repeat(5))] }, LIMITES_CATALOGO_ERP);
    for (const a of r.avisos) expect(a.mensagem).not.toContain('SEGREDO');
  });

  it('função pura: não altera a entrada', () => {
    const p = { ...produto, aplicacao: 'x'.repeat(20_001), referencias: [ref('1'), ref('2'), ref('3'), ref('4')], oferece_junto: ['A', 'B', 'C', 'D', 'E', 'F'] };
    const copia = structuredClone(p);
    limitarCatalogoDoProduto(p, LIMITES_CATALOGO_ERP);
    expect(p).toEqual(copia);
  });
});
