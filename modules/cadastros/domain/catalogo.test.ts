import { describe, expect, it } from 'vitest';
import {
  LIMITES_CATALOGO, categoriaDoProduto, codigoSegmentoCatalogo, cortarCatalogoDaEntrada, nivelDoNo, planejarArvoreCatalogo,
  validarCatalogoDoProduto, validarMoverNo, validarNoDoProduto, ordenarNosPaiPrimeiro, validarOfereceJunto,
  mensagemCodigoDeIrmao, MSG_PAI_RECUSADO, type NoArvore,
} from './catalogo';

const no = (id: string, pai: string | null, nivel: number, extra: Partial<NoArvore> = {}): NoArvore => ({ id, nome: `n-${id}`, pai_id: pai, nivel, ativo: true, ...extra });
const mapa = (...nos: NoArvore[]) => new Map(nos.map((n) => [n.id, n]));

describe('RN-CAD-18: árvore do catálogo', () => {
  it('RN-CAD-18: a raiz fica no nível 1 e o filho no nível do pai + 1', () => {
    expect(nivelDoNo(null)).toEqual({ ok: true, nivel: 1 });
    expect(nivelDoNo(no('a', null, 3))).toEqual({ ok: true, nivel: 4 });
  });
  it('RN-CAD-18: a árvore tem até 8 níveis; o filho do nível 8 é recusado', () => {
    expect(nivelDoNo(no('a', null, 7))).toEqual({ ok: true, nivel: 8 });
    const r = nivelDoNo(no('a', null, 8));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.violacao).toMatchObject({ rn: 'RN-CAD-18', campo: 'pai_id' });
  });
  it('RN-CAD-18: o pai inativo não recebe filho novo', () => {
    expect(nivelDoNo(no('a', null, 1, { ativo: false })).ok).toBe(false);
  });
  it('RN-CAD-18: mover para dentro de si mesmo ou da própria descendência é ciclo e é recusado', () => {
    const nos = mapa(no('a', null, 1), no('b', 'a', 2), no('c', 'b', 3));
    expect(validarMoverNo('a', 'a', nos)).toMatchObject([{ rn: 'RN-CAD-18', campo: 'pai_id' }]);
    expect(validarMoverNo('a', 'c', nos)).toMatchObject([{ rn: 'RN-CAD-18', campo: 'pai_id' }]);
  });
  it('RN-CAD-18: mover recalcula o nível e a subárvore não pode passar do nível 8', () => {
    const nos = mapa(no('a', null, 1), no('b', 'a', 2), no('x', null, 1), no('y', 'x', 2), no('z', 'y', 3));
    expect(validarMoverNo('b', 'z', nos)).toEqual([]);
    const fundo = mapa(...Array.from({ length: 7 }, (_, i) => no(`p${i}`, i === 0 ? null : `p${i - 1}`, i + 1)), no('r', null, 1), no('s', 'r', 2));
    expect(validarMoverNo('r', 'p6', fundo)).toMatchObject([{ rn: 'RN-CAD-18' }]);
  });
  it('RN-CAD-18: mover para a raiz (pai nulo) e para um pai ativo válido passa', () => {
    const nos = mapa(no('a', null, 1), no('b', 'a', 2), no('c', null, 1));
    expect(validarMoverNo('b', null, nos)).toEqual([]);
    expect(validarMoverNo('b', 'c', nos)).toEqual([]);
  });
  it('RN-CAD-18: produto legado aponta para nó ativo folha; árvore heterogênea (ADR 0035) permite nó ativo com filhos', () => {
    expect(validarNoDoProduto({ ativo: true, temFilhos: false })).toEqual([]);
    expect(validarNoDoProduto({ ativo: false, temFilhos: false })).toMatchObject([{ rn: 'RN-CAD-18', campo: 'catalogo_no_id' }]);
    expect(validarNoDoProduto({ ativo: true, temFilhos: true })).toMatchObject([{ rn: 'RN-CAD-18', campo: 'catalogo_no_id' }]);
    expect(validarNoDoProduto({ ativo: true, temFilhos: true }, { permitirComFilhos: true })).toEqual([]);
    expect(validarNoDoProduto({ ativo: false, temFilhos: true }, { permitirComFilhos: true })).toMatchObject([{ rn: 'RN-CAD-18', campo: 'catalogo_no_id' }]);
    expect(validarNoDoProduto(null)).toMatchObject([{ rn: 'RN-CAD-18', campo: 'catalogo_no_id' }]);
  });
  it('RN-CAD-18: a categoria enviada ao Hub é o nome do nó de nível 1 da árvore', () => {
    const nos = mapa(no('a', null, 1, { nome: 'Motor' }), no('b', 'a', 2), no('c', 'b', 3));
    expect(categoriaDoProduto('c', nos)).toBe('Motor');
    expect(categoriaDoProduto('a', nos)).toBe('Motor');
    expect(categoriaDoProduto(null, nos)).toBeNull();
    expect(categoriaDoProduto('zz', nos)).toBeNull();
  });
});

describe('RN-CAD-18 (ADR 0035): planejarArvoreCatalogo determinística', () => {
  it('RN-CAD-18: aplica trim, descarta vazios e gera código ASCII [A-Z0-9-] e external_id ARV:... (com hash FNV-1a em símbolos)', () => {
    const r = planejarArvoreCatalogo(['  Freios  ', '   ', 'Pastilhas Dianteiras', 'Cerâmica / Premium']);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.nos).toEqual([
      { nivel: 1, nome: 'Freios', codigo: 'FREIOS', external_id: 'ARV:FREIOS' },
      { nivel: 2, nome: 'Pastilhas Dianteiras', codigo: 'PASTILHAS-DIANTEIRAS', external_id: 'ARV:FREIOS/PASTILHAS-DIANTEIRAS' },
      {
        nivel: 3,
        nome: 'Cerâmica / Premium',
        codigo: 'CERAMICA-PREMIUM-7E0FD012',
        external_id: 'ARV:FREIOS/PASTILHAS-DIANTEIRAS/CERAMICA-PREMIUM-7E0FD012',
      },
    ]);
  });

  it('RN-CAD-18 (ERP-01): Suporte, Suporte+ e Suporte- geram códigos e ARV:* distintos e idênticos ao FDV (FNV-1a 32-bit)', () => {
    expect(codigoSegmentoCatalogo('Suporte')).toBe('SUPORTE');
    expect(codigoSegmentoCatalogo('Suporte+')).toBe('SUPORTE-F6FDD5E6');
    expect(codigoSegmentoCatalogo('Suporte-')).toBe('SUPORTE-F8FDD90C');
    expect(codigoSegmentoCatalogo('###')).toBe('NO-DDBAB000');
    expect(codigoSegmentoCatalogo('***')).toBe('NO-E22C13CD');

    const pBase = planejarArvoreCatalogo(['Suspensão', 'Suporte']);
    const pMais = planejarArvoreCatalogo(['Suspensão', 'Suporte+']);
    const pMenos = planejarArvoreCatalogo(['Suspensão', 'Suporte-']);
    expect(pBase.ok && pMais.ok && pMenos.ok).toBe(true);
    if (!pBase.ok || !pMais.ok || !pMenos.ok) return;

    const codigos = new Set([pBase.nos[1]!.codigo, pMais.nos[1]!.codigo, pMenos.nos[1]!.codigo]);
    const exts = new Set([pBase.nos[1]!.external_id, pMais.nos[1]!.external_id, pMenos.nos[1]!.external_id]);
    expect(codigos.size).toBe(3);
    expect(exts.size).toBe(3);
    expect(pBase.nos[1]).toEqual({ nivel: 2, nome: 'Suporte', codigo: 'SUPORTE', external_id: 'ARV:SUSPENSAO/SUPORTE' });
    expect(pMais.nos[1]).toEqual({ nivel: 2, nome: 'Suporte+', codigo: 'SUPORTE-F6FDD5E6', external_id: 'ARV:SUSPENSAO/SUPORTE-F6FDD5E6' });
    expect(pMenos.nos[1]).toEqual({ nivel: 2, nome: 'Suporte-', codigo: 'SUPORTE-F8FDD90C', external_id: 'ARV:SUSPENSAO/SUPORTE-F8FDD90C' });
  });

  it('RN-CAD-18 (ERP-01 — ordem inversa): Suporte- processado antes de Suporte+ produz exatamente os mesmos códigos e external_ids FNV-1a estáveis', () => {
    const direta = {
      mais: planejarArvoreCatalogo(['Suspensão', 'Suporte+']),
      menos: planejarArvoreCatalogo(['Suspensão', 'Suporte-']),
    };
    const inversa = {
      menos: planejarArvoreCatalogo(['Suspensão', 'Suporte-']),
      mais: planejarArvoreCatalogo(['Suspensão', 'Suporte+']),
    };
    expect(direta.mais.ok && direta.menos.ok && inversa.menos.ok && inversa.mais.ok).toBe(true);
    if (!direta.mais.ok || !direta.menos.ok || !inversa.menos.ok || !inversa.mais.ok) return;

    expect(codigoSegmentoCatalogo('Suporte-')).toBe('SUPORTE-F8FDD90C');
    expect(codigoSegmentoCatalogo('Suporte+')).toBe('SUPORTE-F6FDD5E6');
    expect(inversa.menos.nos).toEqual(direta.menos.nos);
    expect(inversa.mais.nos).toEqual(direta.mais.nos);
    expect(inversa.menos.nos[1]).toEqual({
      nivel: 2,
      nome: 'Suporte-',
      codigo: 'SUPORTE-F8FDD90C',
      external_id: 'ARV:SUSPENSAO/SUPORTE-F8FDD90C',
    });
    expect(inversa.mais.nos[1]).toEqual({
      nivel: 2,
      nome: 'Suporte+',
      codigo: 'SUPORTE-F6FDD5E6',
      external_id: 'ARV:SUSPENSAO/SUPORTE-F6FDD5E6',
    });
    // Reenvio isolado repetido mantém códigos e external_ids idênticos e distintos entre si
    const reenvioMenos = planejarArvoreCatalogo(['Suspensão', 'Suporte-']);
    expect(reenvioMenos).toEqual(inversa.menos);
    expect(inversa.menos.nos[1]!.codigo).not.toBe(inversa.mais.nos[1]!.codigo);
    expect(inversa.menos.nos[1]!.external_id).not.toBe(inversa.mais.nos[1]!.external_id);
  });

  it('RN-CAD-18: array vazio ou apenas espaços devolve lista vazia sem erro', () => {
    expect(planejarArvoreCatalogo([])).toEqual({ ok: true, nos: [] });
    expect(planejarArvoreCatalogo(['   ', '\t'])).toEqual({ ok: true, nos: [] });
  });

  it('RN-CAD-18: gera sufixo hash determinístico quando o slug excede 60 chars ou fica vazio, e quando o external_id excede 200 chars', () => {
    const longoA = `${'Linha Pesada Componentes Especiais De Transmissao Hidraulica '.trim()} Alpha`;
    const longoB = `${'Linha Pesada Componentes Especiais De Transmissao Hidraulica '.trim()} Beta`;
    const rA = planejarArvoreCatalogo([longoA, '###']);
    const rA2 = planejarArvoreCatalogo([longoA, '###']);
    const rB = planejarArvoreCatalogo([longoB, '***']);
    expect(rA).toEqual(rA2);
    expect(rA.ok && rB.ok).toBe(true);
    if (!rA.ok || !rB.ok) return;
    for (const item of [...rA.nos, ...rB.nos]) {
      expect(item.codigo).toMatch(/^[A-Z0-9-]+$/);
      expect(item.codigo.length).toBeLessThanOrEqual(60);
      expect(item.external_id.startsWith('ARV:')).toBe(true);
      expect(item.external_id.length).toBeLessThanOrEqual(200);
    }
    expect(rA.nos[0]!.codigo).not.toBe(rB.nos[0]!.codigo);
    expect(rA.nos[1]!.codigo).not.toBe(rB.nos[1]!.codigo);

    // 8 níveis com segmentos de 50 caracteres → external_id completo ultrapassa 200 e recebe hash curto determinístico
    const oitoLongos = Array.from({ length: 8 }, (_, i) => `Categoria Nivel ${i + 1} `.padEnd(50, 'X'));
    const r8 = planejarArvoreCatalogo(oitoLongos);
    expect(r8.ok).toBe(true);
    if (!r8.ok) return;
    expect(r8.nos).toHaveLength(8);
    expect(r8.nos[7]!.external_id.startsWith('ARV:')).toBe(true);
    expect(r8.nos[7]!.external_id.length).toBeLessThanOrEqual(200);
    expect(planejarArvoreCatalogo(oitoLongos)).toEqual(r8);
  });

  it('RN-CAD-18: recusa mais de 8 níveis e segmento acima de 120 caracteres', () => {
    const r9 = planejarArvoreCatalogo(Array.from({ length: 9 }, (_, i) => `N${i + 1}`));
    expect(r9.ok).toBe(false);
    if (!r9.ok) expect(r9.violacoes).toMatchObject([{ rn: 'RN-CAD-18', campo: 'arvore_catalogo' }]);

    const r121 = planejarArvoreCatalogo(['Freios', 'x'.repeat(121)]);
    expect(r121.ok).toBe(false);
    if (!r121.ok) expect(r121.violacoes).toMatchObject([{ rn: 'RN-CAD-18', campo: 'arvore_catalogo[1]' }]);
  });
});

describe('RN-CAD-19: aplicação e referências cruzadas', () => {
  it('RN-CAD-19: a API recusa aplicação acima de 20.000 caracteres', () => {
    expect(validarCatalogoDoProduto({ aplicacao: 'a'.repeat(20_000) })).toEqual([]);
    expect(validarCatalogoDoProduto({ aplicacao: 'a'.repeat(20_001) })).toMatchObject([{ rn: 'RN-CAD-19', campo: 'aplicacao' }]);
  });
  it('RN-CAD-19: a aplicação conta pontos de código como o PostgreSQL, mesmo fora do plano básico', () => {
    const aplicacao = 'a'.repeat(19_999) + '😀';
    expect(validarCatalogoDoProduto({ aplicacao })).toEqual([]);
    expect(validarCatalogoDoProduto({ aplicacao: '😀'.repeat(20_000) })).toEqual([]);
    expect(validarCatalogoDoProduto({ aplicacao: aplicacao + 'x' })).toMatchObject([{ rn: 'RN-CAD-19', campo: 'aplicacao' }]);
    expect(validarCatalogoDoProduto({ aplicacao: 'a'.repeat(20_000) + '\u0301' })).toMatchObject([{ rn: 'RN-CAD-19', campo: 'aplicacao' }]);
  });
  it('RN-CAD-19: a API recusa mais de 32 referências, código acima de 30 e marca acima de 120', () => {
    const r = (codigo: string, marca_nome?: string) => ({ codigo, marca_nome });
    const referencias = Array.from({ length: 32 }, (_, i) => r(String(i)));
    expect(validarCatalogoDoProduto({ referencias })).toEqual([]);
    expect(validarCatalogoDoProduto({ referencias: [...referencias, r('D')] })).toMatchObject([{ rn: 'RN-CAD-19', campo: 'referencias' }]);
    expect(validarCatalogoDoProduto({ referencias: [r('x'.repeat(31))] })).toMatchObject([{ rn: 'RN-CAD-19', campo: 'referencias[0].codigo' }]);
    expect(validarCatalogoDoProduto({ referencias: [r('A', 'm'.repeat(121))] })).toMatchObject([{ rn: 'RN-CAD-19', campo: 'referencias[0].marca_nome' }]);
    expect(validarCatalogoDoProduto({ referencias: [r('  ')] })).toMatchObject([{ rn: 'RN-CAD-19', campo: 'referencias[0].codigo' }]);
  });
  it('RN-CAD-19: o código da marca tem até 30 caracteres', () => {
    expect(validarCatalogoDoProduto({ marca_codigo: 'm'.repeat(31) })).toMatchObject([{ rn: 'RN-CAD-19', campo: 'marca_codigo' }]);
  });
  it('RN-CAD-19: na entrada, acima do teto corta com aviso e a linha segue', () => {
    const validas = Array.from({ length: 33 }, (_, i) => ({ codigo: `R${i + 1}` }));
    const r = cortarCatalogoDaEntrada({
      aplicacao: 'a'.repeat(20_001),
      referencias: [{ codigo: 'x'.repeat(31) }, ...validas],
      oferece_junto: ['1', '2', '3', '4'],
    });
    expect(r.payload.aplicacao).toHaveLength(LIMITES_CATALOGO.aplicacao);
    expect(r.payload.referencias).toEqual(validas.slice(0, 32));
    expect(r.payload.oferece_junto).toEqual(['1', '2', '3']);
    expect(r.avisos.map((a) => a.codigo).sort()).toEqual(['aplicacao_cortada', 'oferece_junto_cortado', 'referencia_descartada', 'referencias_cortadas']);
  });
});

describe('RN-CAD-20: oferece junto', () => {
  it('RN-CAD-20: até 3 produtos, sem o próprio e sem repetido (a API recusa)', () => {
    expect(validarOfereceJunto('P', ['A', 'B', 'C'])).toEqual([]);
    expect(validarOfereceJunto('P', ['A', 'B', 'C', 'D'])).toMatchObject([{ rn: 'RN-CAD-20', campo: 'oferece_junto' }]);
    expect(validarOfereceJunto('P', ['A', 'P'])).toMatchObject([{ rn: 'RN-CAD-20', campo: 'oferece_junto[1]' }]);
    expect(validarOfereceJunto('P', ['A', 'A'])).toMatchObject([{ rn: 'RN-CAD-20', campo: 'oferece_junto[1]' }]);
    expect(validarOfereceJunto(null, ['A'])).toEqual([]);
  });
  it('RN-CAD-20: na entrada o próprio produto e o repetido saem da lista; acima de 3 corta com aviso', () => {
    const r = cortarCatalogoDaEntrada({ oferece_junto: ['A', 'A', 'P', 'B', 'C', 'D'] }, 'P');
    expect(r.payload.oferece_junto).toEqual(['A', 'B', 'C']);
    expect(r.avisos.map((a) => a.codigo)).toEqual(['oferece_junto_cortado']);
  });
});

describe('RN-CAD-18: ordem de gravação dos nós', () => {
  it('RN-CAD-18: no lote, o pai é gravado antes do filho', () => {
    const l = (external_id: string, pai?: string) => ({ external_id, refs: { pai } });
    expect(ordenarNosPaiPrimeiro([l('c', 'b'), l('b', 'a'), l('a'), l('z')]).map((x) => x.external_id)).toEqual(['a', 'b', 'c', 'z']);
  });
});

describe('RN-CAD-18: código único só entre irmãos (T-0162)', () => {
  it('RN-CAD-18: a mensagem do conflito diz o nó irmão e o external_id', () => {
    expect(mensagemCodigoDeIrmao('Freio leve', 'N-10')).toBe('O código já é usado pelo nó irmão "Freio leve" (external_id N-10) debaixo do mesmo pai.');
  });
  it('RN-CAD-18: nome e external_id longos são cortados e a mensagem cabe em 200 caracteres', () => {
    const m = mensagemCodigoDeIrmao('N'.repeat(500), 'E'.repeat(500));
    expect(m.length).toBeLessThanOrEqual(200);
    expect(m).toContain('…');
  });
  it('RN-CAD-18: a mensagem do pai recusado é fixa', () => {
    expect(MSG_PAI_RECUSADO).toBe('Pai recusado antes no mesmo lote: corrija o pai e reenvie.');
  });
});
