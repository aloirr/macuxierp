import { describe, expect, it } from 'vitest';
import type { RegistroLote } from '../contracts';
import { mapearCatalogoNo, mapearProduto, validarRegistro, type EventoProduto, type RegistroEspelho } from './mapeamento';
import type { EventoCatalogoNo } from './mapeamento';
import { entidadesEfetivas } from './configuracao';
import { montarLotes } from './lote';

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
      ...base, aplicacao: 'x'.repeat(20_001), referencias: Array.from({ length: 33 }, (_, n) => ({ codigo: `R${n}` })), oferece_junto: ['a', 'b', 'c', 'd', 'e', 'f'],
    }, EM);
    expect((produto.payload.aplicacao as string).length).toBe(20_000);
    expect(produto.payload.referencias).toHaveLength(32);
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

describe('CICLO-01 / ERP-01: ordem inversa (Suporte- antes de Suporte+) e delta de arvore_catalogo', () => {
  const paraRegistroLote = (r: RegistroEspelho): RegistroLote => ({ ...r.payload, alterado_em: r.alterado_em }) as RegistroLote;
  const baseProduto: EventoProduto = {
    id: U(20),
    codigo: 'AUDSUP1',
    descricao: 'Suporte Dianteiro',
    ncm: '87088000',
    cest: null,
    unidade_comercial: 'UN',
    unidade_tributavel: 'UN',
    fator_tributavel: 10_000,
    ean: null,
    marca: 'BAP',
    origem: '0',
    grupo_tributacao: 'G',
    custo_centavos: 1000,
    external_id: 'AUDSUP1',
    inativo: false,
    unidades: [],
  };

  it('RN-CAD-18 / RN-INF-02 (ERP-01): mapearCatalogoNo e montarLotes preservam Suporte-, Suporte+ e Suporte distintos e determinísticos na ordem inversa', () => {
    const raiz = mapearCatalogoNo(
      no({ id: U(100), external_id: 'ARV:SUSPENSAO', codigo: 'SUSPENSAO', nome: 'Suspensão', pai_id: null, pai_external_id: null, nivel: 1, ordem: 0 }),
      EM,
    );
    const suporteMenos = mapearCatalogoNo(
      no({ id: U(101), external_id: 'ARV:SUSPENSAO/SUPORTE-F8FDD90C', codigo: 'SUPORTE-F8FDD90C', nome: 'Suporte-', pai_id: U(100), pai_external_id: 'ARV:SUSPENSAO', nivel: 2, ordem: 1 }),
      EM,
    );
    const suporteMais = mapearCatalogoNo(
      no({ id: U(102), external_id: 'ARV:SUSPENSAO/SUPORTE-F6FDD5E6', codigo: 'SUPORTE-F6FDD5E6', nome: 'Suporte+', pai_id: U(100), pai_external_id: 'ARV:SUSPENSAO', nivel: 2, ordem: 2 }),
      EM,
    );
    const suporteBase = mapearCatalogoNo(
      no({ id: U(103), external_id: 'ARV:SUSPENSAO/SUPORTE', codigo: 'SUPORTE', nome: 'Suporte', pai_id: U(100), pai_external_id: 'ARV:SUSPENSAO', nivel: 2, ordem: 3 }),
      EM,
    );

    for (const r of [raiz, suporteMenos, suporteMais, suporteBase]) {
      expect(validarRegistro(r, () => true)).toBeNull();
    }
    expect(new Set([suporteMenos.external_id, suporteMais.external_id, suporteBase.external_id]).size).toBe(3);
    expect(new Set([suporteMenos.hash, suporteMais.hash, suporteBase.hash]).size).toBe(3);

    // Ordem inversa (Suporte- antes de Suporte+) vs ordem direta (Suporte+ antes de Suporte-) gera o mesmo lote canônico
    const loteInverso = montarLotes({
      entidade: 'catalogo_no',
      modo: 'delta',
      registros: [suporteMenos, suporteMais, suporteBase, raiz].map(paraRegistroLote),
      enviadoEm: EM,
    });
    const loteDireto = montarLotes({
      entidade: 'catalogo_no',
      modo: 'delta',
      registros: [raiz, suporteBase, suporteMais, suporteMenos].map(paraRegistroLote),
      enviadoEm: EM,
    });

    expect(loteInverso).toHaveLength(1);
    expect(loteDireto).toHaveLength(1);
    expect(loteInverso[0]!.chave_idempotencia).toBe(loteDireto[0]!.chave_idempotencia);
    expect(loteInverso[0]!.corpo.registros.map((r) => [r.external_id, r.nome])).toEqual([
      ['ARV:SUSPENSAO', 'Suspensão'],
      ['ARV:SUSPENSAO/SUPORTE', 'Suporte'],
      ['ARV:SUSPENSAO/SUPORTE-F6FDD5E6', 'Suporte+'],
      ['ARV:SUSPENSAO/SUPORTE-F8FDD90C', 'Suporte-'],
    ]);
  });

  it('RN-CAD-18 / RN-INF-02 / RN-INF-03 (ERP-01): produtos AUDSUP2 (Suporte-) antes de AUDSUP1 (Suporte+) mantêm arvore_catalogo distinta, determinística e idempotente em delta', () => {
    const audsup2 = mapearProduto(
      {
        ...baseProduto,
        id: U(22),
        codigo: 'AUDSUP2',
        descricao: 'Suporte Traseiro Negativo',
        external_id: 'AUDSUP2',
        catalogo_no_external_id: 'ARV:SUSPENSAO/SUPORTE-F8FDD90C',
        arvore_catalogo: ['Suspensão', 'Suporte-'],
      },
      EM,
    ).produto;
    const audsup1 = mapearProduto(
      {
        ...baseProduto,
        id: U(21),
        codigo: 'AUDSUP1',
        descricao: 'Suporte Dianteiro Positivo',
        external_id: 'AUDSUP1',
        catalogo_no_external_id: 'ARV:SUSPENSAO/SUPORTE-F6FDD5E6',
        arvore_catalogo: ['Suspensão', 'Suporte+'],
      },
      EM,
    ).produto;

    expect(validarRegistro(audsup2, () => true)).toBeNull();
    expect(validarRegistro(audsup1, () => true)).toBeNull();
    expect(audsup2.payload.arvore_catalogo).toEqual(['Suspensão', 'Suporte-']);
    expect(audsup1.payload.arvore_catalogo).toEqual(['Suspensão', 'Suporte+']);
    expect(audsup2.payload.catalogo_no_external_id).toBe('ARV:SUSPENSAO/SUPORTE-F8FDD90C');
    expect(audsup1.payload.catalogo_no_external_id).toBe('ARV:SUSPENSAO/SUPORTE-F6FDD5E6');
    expect(audsup2.hash).not.toBe(audsup1.hash);

    // Montagem de lote com ordem inversa (Suporte- primeiro) produz exatamente a mesma saída determinística da ordem direta
    const sessaoId = U(900);
    const inverso = montarLotes({
      entidade: 'produto',
      modo: 'completo',
      sessaoId,
      registros: [audsup2, audsup1].map(paraRegistroLote),
      enviadoEm: EM,
    });
    const direto = montarLotes({
      entidade: 'produto',
      modo: 'completo',
      sessaoId,
      registros: [audsup1, audsup2].map(paraRegistroLote),
      enviadoEm: EM,
    });

    expect(inverso[0]!.chave_idempotencia).toBe(direto[0]!.chave_idempotencia);
    expect(inverso[0]!.corpo.registros.map((r) => ({ id: r.external_id, arvore: r.arvore_catalogo, no: r.catalogo_no_external_id }))).toEqual([
      { id: 'AUDSUP1', arvore: ['Suspensão', 'Suporte+'], no: 'ARV:SUSPENSAO/SUPORTE-F6FDD5E6' },
      { id: 'AUDSUP2', arvore: ['Suspensão', 'Suporte-'], no: 'ARV:SUSPENSAO/SUPORTE-F8FDD90C' },
    ]);

    // Delta de produto: atualizar descrição mantendo Suporte- muda o hash; reenvio sem alteração mantém hash idêntico
    const audsup2Delta = mapearProduto(
      {
        ...baseProduto,
        id: U(22),
        codigo: 'AUDSUP2',
        descricao: 'Suporte Traseiro Negativo V2',
        external_id: 'AUDSUP2',
        catalogo_no_external_id: 'ARV:SUSPENSAO/SUPORTE-F8FDD90C',
        arvore_catalogo: ['Suspensão', 'Suporte-'],
      },
      '2026-12-01T10:00:00.000Z',
    ).produto;
    const audsup2Repetido = mapearProduto(
      {
        ...baseProduto,
        id: U(22),
        codigo: 'AUDSUP2',
        descricao: 'Suporte Traseiro Negativo V2',
        external_id: 'AUDSUP2',
        catalogo_no_external_id: 'ARV:SUSPENSAO/SUPORTE-F8FDD90C',
        arvore_catalogo: ['Suspensão', 'Suporte-'],
      },
      '2026-12-01T11:00:00.000Z',
    ).produto;

    expect(audsup2Delta.hash).not.toBe(audsup2.hash);
    expect(audsup2Delta.payload.arvore_catalogo).toEqual(['Suspensão', 'Suporte-']);
    expect(audsup2Repetido.hash).toBe(audsup2Delta.hash);
  });
});
