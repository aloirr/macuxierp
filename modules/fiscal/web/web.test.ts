import { describe, expect, it } from 'vitest';
import { paraCsv } from '@macuxierp/platform-sdk/listas';
import { paginaVisivel } from '@macuxierp/platform-sdk';
import { manifest } from '../manifest';
import { regra } from '../domain/fixtures';
import { RegraLinha } from '../contracts';
import { situacaoDaRegra } from '../domain';
import { CAMPOS_REGRA, GRUPOS_REGRA, PAGINAS_FISCAL, acoesDaRegra, corpoDaRegra, inteiro4, opcoesDoCampo, paginaCatalogo, paginaRegras, ROTULO_COLUNA, ROTULO_TRIBUTO, TIPOS_CLIENTE, texto4, textoPercentual, valoresDaRegra } from './index';

describe('páginas do fiscal', () => {
  it('RN-CORE-02: o menu do manifesto tem página, a nova só para quem edita e o detalhe fica fora do menu', () => {
    expect(PAGINAS_FISCAL.every((p) => (manifest.web?.menus as readonly string[]).includes(p.menu))).toBe(true);
    const nova = PAGINAS_FISCAL.find((p) => p.tipo === 'nova')!;
    expect(paginaVisivel(nova, 'leitura')).toBe(false);
    expect(paginaVisivel(nova, 'fiscal')).toBe(true);
    expect(PAGINAS_FISCAL.filter((p) => p.ocultaNoMenu).map((p) => p.tipo)).toEqual(['nova', 'detalhe']);
    expect(PAGINAS_FISCAL.findIndex((p) => p.tipo === 'nova')).toBeLessThan(PAGINAS_FISCAL.findIndex((p) => p.tipo === 'detalhe'));
  });
  it('RN-FIS-04: filtros na URL e CSV com as colunas da tela (vigência em dd/mm/aaaa, percentual com vírgula)', () => {
    expect(paginaRegras.chaves).toEqual(expect.arrayContaining(['busca', 'tributo', 'uf_destino', 'crt', 'situacao', 'cursor', 'limite']));
    expect(paginaCatalogo.api).toBe('/v1/fiscal/catalogo');
    const r = regra({ ncm_prefixo: '2202', aliquota_icms: 185000 });
    const linha = RegraLinha.parse({ ...r, situacao: situacaoDaRegra(r, '2026-11-28'), updated_at: '2026-11-28T10:00:00.000Z' });
    const csv = paraCsv(paginaRegras.colunas, [linha]);
    expect(csv).toContain('18,5%');
    expect(csv).toContain('01/01/2024');
    expect(csv).toContain('2202');
  });
  it('RN-FIS-01: percentual de 4 casas e conversões do campo', () => {
    expect(textoPercentual(180000)).toBe('18%');
    expect(textoPercentual(65)).toBe('0,0065%');
    expect(inteiro4('18,5')).toBe(185000);
    expect(inteiro4('0,0065')).toBe(65);
    expect(inteiro4('')).toBeNull();
    expect(inteiro4('1,23456')).toBeUndefined();
    expect(inteiro4('abc')).toBeUndefined();
    expect(texto4(185000)).toBe('18,5');
    expect(texto4(null)).toBe('');
  });
});

describe('formulário da regra (grade de 12 colunas, regra 11)', () => {
  it('regra 11: cada linha do grupo fecha em 12 colunas, sem campo órfão, e campo curto não ocupa a linha inteira', () => {
    for (const g of GRUPOS_REGRA) {
      let linha = 0;
      for (const c of g.campos) {
        linha += c.colunas;
        expect(linha, `${g.id}/${c.nome}`).toBeLessThanOrEqual(12);
        expect(c.colunas).toBeLessThanOrEqual(8);
        if (linha === 12) linha = 0;
      }
      expect(linha, g.id).toBe(0);
    }
    const curto = ['ncm_prefixo', 'cfop', 'uf_origem', 'uf_destino', 'vigencia_inicio'];
    for (const n of curto) expect(CAMPOS_REGRA.find((c) => c.nome === n)!.colunas).toBeLessThanOrEqual(3);
  });
  it('RN-FIS-04: o corpo sai do texto digitado; sem fonte ou sem versão o formulário aponta o campo', () => {
    const v = { ...valoresDaRegra(), codigo: '00', aliquota_icms: '18', crt: '3', fonte_tipo: 'convenio', fonte_referencia: 'Convênio ICMS 142/2018', versao: '2026.1', vigencia_inicio: '2026-12-01', cst_pis: '01', aliquota_pis: '0,65', cst_cofins: '01', aliquota_cofins: '3' };
    const r = corpoDaRegra(v);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.corpo).toMatchObject({ aliquota_icms: 180000, aliquota_pis: 6500, crt: 3, ajustar_mva: null, fonte: { tipo: 'convenio' }, c_enq: '999', vigencia_fim: null });
    const sem = corpoDaRegra({ ...v, fonte_referencia: '' });
    expect(sem).toMatchObject({ ok: false, erros: { fonte_referencia: 'Preencha este campo' } });
    expect(corpoDaRegra({ ...v, aliquota_icms: '18,12345' })).toMatchObject({ ok: false, erros: { aliquota_icms: expect.any(String) } });
  });
  it('RN-FIS-05: ST interestadual sem decidir "ajustar a MVA" não passa no formulário (a mesma regra do domain)', () => {
    const v = { ...valoresDaRegra(), codigo: '10', crt: '3', uf_origem: 'AM', uf_destino: 'SP', mva_original: '40', aliquota_interna_destino: '18', fonte_tipo: 'convenio', fonte_referencia: 'Convênio ICMS 142/2018', versao: '1', vigencia_inicio: '2026-12-01' };
    expect(corpoDaRegra(v)).toMatchObject({ ok: false, erros: { ajustar_mva: expect.any(String) } });
    expect(corpoDaRegra({ ...v, ajustar_mva: 'nao' }).ok).toBe(true);
  });
  it('regra 12: botões numa barra só no rodapé, ação à esquerda e destrutiva à direita; quem só vê não tem barra', () => {
    const editar = acoesDaRegra('fiscal', 'editar');
    expect(editar.esquerda.map((a) => a.id)).toEqual(['salvar', 'descartar']);
    expect(editar.direita).toEqual([{ id: 'excluir', rotulo: 'Excluir regra', destrutiva: true }]);
    expect(acoesDaRegra('fiscal', 'criar').direita).toEqual([]);
    expect(acoesDaRegra('leitura', 'editar')).toEqual({ esquerda: [], direita: [] });
  });
  it('RN-FIS-04: os valores de uma regra aberta voltam ao texto (ajustar_mva nulo = não informado)', () => {
    const v = valoresDaRegra({ ...regra({ aliquota_icms: 185000, ajustar_mva: null }), updated_at: 'x', situacao: 'vigente' });
    expect(v).toMatchObject({ aliquota_icms: '18,5', ajustar_mva: '', fonte_tipo: 'convenio', crt: '' });
  });
  it('RN-FIS-04: base de cálculo é lista com nomes (o código fica por dentro) e a tela não mostra termos técnicos de norma', () => {
    const mod = CAMPOS_REGRA.find((c) => c.nome === 'mod_bc')!;
    expect(mod.tipo).toBe('selecao');
    expect(mod.opcoes?.map((o) => o.rotulo)).toEqual(['0 – Margem de valor agregado', '1 – Pauta', '2 – Preço tabelado máximo', '3 – Valor da operação']);
    expect(CAMPOS_REGRA.find((c) => c.nome === 'mod_bc_st')!.tipo).toBe('selecao');
    const textos = [...GRUPOS_REGRA.map((g) => g.titulo), ...CAMPOS_REGRA.flatMap((c) => [c.rotulo, c.ajuda ?? ''])].join(' | ');
    expect(textos.replace('cClassTrib, conforme a NT 2025.002-RTC', '')).not.toMatch(/cClassTrib|RTC|999|opção 4|modBC/);
  });
  it('RN-FIS-04: regra sem enquadramento sai com o campo em branco e vai à API como 999', () => {
    expect(valoresDaRegra({ ...regra({ c_enq: '999' }), updated_at: 'x', situacao: 'vigente' }).c_enq).toBe('');
    expect(valoresDaRegra().c_enq).toBe('');
  });
  it('RN-FIS-04: lista de código e nome tem 3 colunas ou mais e CRT, 2 ou mais (1366 sem corte)', () => {
    const col = (n: string) => CAMPOS_REGRA.find((c) => c.nome === n)!.colunas;
    expect(col('codigo')).toBeGreaterThanOrEqual(5);
    expect(col('mod_bc')).toBeGreaterThanOrEqual(3);
    expect(col('mod_bc_st')).toBeGreaterThanOrEqual(4);
    expect(col('crt')).toBeGreaterThanOrEqual(2);
  });
  it('RN-FIS-04: a coluna Fonte mostra só a referência e o tipo tem coluna própria', () => {
    const ids = paginaRegras.colunas.map((c) => c.id);
    expect(ids.indexOf('fonte_tipo')).toBe(ids.indexOf('fonte') - 1);
    const linha = RegraLinha.parse({ ...regra(), updated_at: '2026-01-01T00:00:00.000Z', situacao: 'vigente' });
    expect(paginaRegras.colunas.find((c) => c.id === 'fonte')!.valor(linha)).toBe(linha.fonte!.referencia);
  });
  it('RN-FIS-04: a lista do CST/CSOSN traz todos os códigos da tabela oficial (02, 15, 53 e 61) e o código salvo fora dela não se perde', () => {
    const cod = CAMPOS_REGRA.find((c) => c.nome === 'codigo')!;
    const valores = cod.opcoes!.map((o) => o.valor);
    expect(valores).toEqual(expect.arrayContaining(['00', '02', '10', '15', '20', '30', '40', '41', '50', '51', '53', '60', '61', '70', '90', '101', '500', '900']));
    expect(cod.opcoes!.find((o) => o.valor === '61')!.rotulo).toBe('61 – Tributação monofásica sobre combustíveis cobrada anteriormente');
    expect(opcoesDoCampo(cod, '61')).toBe(cod.opcoes);
    expect(opcoesDoCampo(cod, '77').at(-1)).toEqual({ valor: '77', rotulo: '77 – código não listado' });
  });
  it('RN-FIS-04: CRT e CST de IPI, PIS, COFINS, IBS/CBS e IS são listas "código – nome" e toda dica termina com ponto', () => {
    const c = (n: string) => CAMPOS_REGRA.find((x) => x.nome === n)!;
    expect(c('crt').opcoes!.map((o) => o.rotulo)).toEqual(['Todos', '1 – Simples Nacional', '2 – Simples Nacional, excesso de sublimite', '3 – Regime normal', '4 – MEI']);
    for (const n of ['cst_ipi', 'cst_pis', 'cst_cofins', 'cst_ibs_cbs', 'cst_is']) {
      expect(c(n).tipo, n).toBe('selecao');
      expect(c(n).opcoes!.slice(1).every((o) => o.rotulo.startsWith(`${o.valor} – `)), n).toBe(true);
    }
    expect(c('cst_ibs_cbs').opcoes!.map((o) => o.valor)).toEqual(expect.arrayContaining(['000', '010']));
    expect(c('cst_pis').opcoes!.map((o) => o.valor)).toEqual(expect.arrayContaining(['01', '99']));
    expect(opcoesDoCampo(c('cst_pis'), '77').at(-1)!.rotulo).toBe('77 – código não listado');
    for (const campo of CAMPOS_REGRA) if (campo.ajuda) expect(campo.ajuda, campo.nome).toMatch(/\.$/);
    expect(CAMPOS_REGRA.find((x) => x.nome === 'p_ibs_mun')!.rotulo).toBe('IBS do município (%)');
  });
  it('RN-FIS-04: as colunas Regime e Situação tributária da lista e do catálogo mostram "código – nome"', () => {
    const linha = RegraLinha.parse({ ...regra({ crt: 3, codigo: '20' }), updated_at: '2026-01-01T00:00:00.000Z', situacao: 'vigente' });
    const v = (id: string) => paginaRegras.colunas.find((c) => c.id === id)!.valor(linha);
    expect(v('crt')).toBe('3 – Regime normal');
    expect(v('codigo')).toBe('20 – Com redução de base de cálculo');
    expect(paginaCatalogo.colunas.find((c) => c.id === 'crt')!.titulo).toBe('Regime (CRT)');
    expect(paginaCatalogo.colunas.find((c) => c.id === 'codigo')!.titulo).toBe('Situação tributária');
  });
  it('RN-FIS-04: PIS e COFINS usam a mesma tabela de CST, tipo de cliente e tributo têm fonte única e a coluna tem o mesmo nome na tela, no CSV e no formulário', () => {
    const c = (n: string) => CAMPOS_REGRA.find((x) => x.nome === n)!;
    expect(c('cst_pis').opcoes).toBe(c('cst_cofins').opcoes);
    expect(c('cst_pis').opcoes).toHaveLength(34);
    expect(c('tipo_cliente').opcoes!.slice(1)).toEqual(TIPOS_CLIENTE);
    expect(c('tributo').opcoes!.map((o) => o.rotulo)).toEqual(Object.values(ROTULO_TRIBUTO));
    expect(c('uf_origem').opcoes).toHaveLength(28);
    for (const col of [...paginaRegras.colunas, ...paginaCatalogo.colunas]) expect(col.titulo, col.id).toBe((ROTULO_COLUNA as Record<string, string>)[col.id]);
    expect(c('crt').rotulo).toBe(ROTULO_COLUNA.crt);
  });
});
