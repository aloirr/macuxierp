import { describe, expect, it } from 'vitest';
import { PAGINAS_REGISTRADAS, paginaDaRota } from './paginas';
import { ROTAS_BKO, ROTA_LICENCAS, paraInterna, paraPublica, redirecionamentosBko, tituloBko } from './rotas-bko';
import { abaDaUrl, urlDaAba } from './abas-integracao';
import { SECOES_PARAMETROS, redirecionamentosParametros, rotaParametros, secaoDeParametros } from './parametros';

/** Resolve a rota antiga como o Next: primeiro `source` que casa (`:resto*` = zero ou mais segmentos). */
function seguir(caminho: string): string | undefined {
  for (const r of redirecionamentosBko()) {
    const base = r.source.replace('/:resto*', '');
    if (r.source.endsWith('/:resto*') ? caminho === base || caminho.startsWith(`${base}/`) : caminho === base) {
      const resto = r.source.endsWith('/:resto*') ? caminho.slice(base.length) : '';
      return r.destination.replace('/:resto*', '') + resto;
    }
  }
  return undefined;
}

describe('T-0152: rotas do BKO (pública × interna)', () => {
  it('cada rota interna é de uma página registrada, e a pública vai para Empresa, Acesso ou Parâmetros (Códigos fiscais)', () => {
    for (const r of ROTAS_BKO) {
      expect(paginaDaRota(r.interna), r.interna).toBeDefined();
      expect(r.publica).toMatch(/^\/(empresa|acesso|parametros)\//);
    }
    expect(PAGINAS_REGISTRADAS.length).toBeGreaterThan(0);
  });

  it('vai e volta, com o que vem depois (novo, detalhe, lotes) e o `?`', () => {
    expect(paraPublica('/core/empresa')).toBe('/empresa/dados-cadastrais');
    expect(paraPublica('/core/empresa/ambiente-fiscal')).toBe('/empresa/dados-cadastrais/ambiente-fiscal');
    expect(paraPublica('/core/usuarios/novo')).toBe('/acesso/usuarios/novo');
    expect(paraPublica('/core/usuarios?busca=ana&editar=1')).toBe('/acesso/usuarios?busca=ana&editar=1');
    expect(paraPublica('/integracao-fdv/integracao-fdv/lotes')).toBe('/empresa/integracao/lotes');
    expect(paraInterna('/acesso/perfis')).toBe('/core/perfis');
    expect(paraInterna('/acesso/usuarios/novo')).toBe('/core/usuarios/novo');
    expect(paraInterna('/acesso/auditoria?de=2026-11-01')).toBe('/core/auditoria?de=2026-11-01');
    for (const r of ROTAS_BKO) expect(paraInterna(paraPublica(r.interna))).toBe(r.interna);
  });

  it('rota fora da tabela volta igual; prefixo parcial de segmento não casa', () => {
    expect(paraPublica('/pedido/pedidos')).toBe('/pedido/pedidos');
    expect(paraInterna('/cadastros/clientes')).toBe('/cadastros/clientes');
    expect(paraPublica('/core/empresas-x')).toBe('/core/empresas-x');
  });

  it('o título do shell só vale na rota exata', () => {
    expect(tituloBko('/core/empresa')).toBe('Dados cadastrais');
    expect(tituloBko('/core/empresa/ambiente-fiscal')).toBeUndefined();
    expect(tituloBko('/core/perfis')).toBe('Perfis de acesso');
    expect(tituloBko('/integracao-fdv/integracao-fdv')).toBe('Integração');
  });
});

describe('T-0152: redirecionamento das rotas antigas (308, com o `?`)', () => {
  it('todos permanentes (308) e sem destino repetido da origem', () => {
    for (const r of redirecionamentosBko()) {
      expect(r.permanent).toBe(true);
      expect(r.destination).not.toBe(r.source);
    }
  });
  it.each([
    ['/licencas', ROTA_LICENCAS],
    ['/core/licencas', ROTA_LICENCAS],
    ['/core/empresa', '/empresa/dados-cadastrais'],
    ['/core/empresa/ambiente-fiscal', '/empresa/dados-cadastrais/ambiente-fiscal'],
    ['/core/usuarios', '/acesso/usuarios'],
    ['/core/usuarios/novo', '/acesso/usuarios/novo'],
    ['/core/perfis', '/acesso/perfis'],
    ['/acesso/usuarios/perfis', '/acesso/perfis'],
    ['/core/auditoria', '/acesso/auditoria'],
    ['/integracao-fdv/integracao-fdv', '/empresa/integracao'],
    ['/integracao-fdv/integracao-fdv/lotes', '/empresa/integracao/lotes'],
    ['/cadastros/equipe', '/parametros/carteira'],
    ['/cadastros/oficiais', '/parametros/codigos-fiscais'],
    ['/cadastros/oficiais/cest', '/parametros/codigos-fiscais/cest'],
    ['/cadastros/oficiais/ibge', '/parametros/codigos-fiscais/ibge'],
    ['/core/empresa/exportacao', '/empresa/dados-cadastrais'],
    ['/cadastros/catalogo', '/cadastros/produtos'],
    ['/fiscal/catalogo', '/fiscal/regras-fiscais/catalogo'],
    ['/faturamento/epec-pendentes', '/faturamento/notas'],
  ])('%s -> %s', (antiga, nova) => {
    expect(seguir(antiga)).toBe(nova);
  });
  it('ACH-3B-20: os 4 redirects legados vêm antes das regras catch-all /:resto*', () => {
    const r = redirecionamentosBko();
    const primeiroCatchAll = r.findIndex((x) => x.source.includes('/:resto*'));
    expect(primeiroCatchAll).toBeGreaterThan(0);
    for (const [origem, destino] of [
      ['/core/empresa/exportacao', '/empresa/dados-cadastrais'],
      ['/cadastros/catalogo', '/cadastros/produtos'],
      ['/fiscal/catalogo', '/fiscal/regras-fiscais/catalogo'],
      ['/faturamento/epec-pendentes', '/faturamento/notas'],
    ] as const) {
      const idx = r.findIndex((x) => x.source === origem);
      expect(idx, origem).toBeGreaterThanOrEqual(0);
      expect(idx, `${origem} deve vir antes do catch-all`).toBeLessThan(primeiroCatchAll);
      expect(r[idx]).toEqual({ source: origem, destination: destino, permanent: true });
    }
  });
  it('Equipe e carteira (saiu na T-0151): a rota antiga e as filhas vão à Carteira de Parâmetros em 308', () => {
    const r = redirecionamentosBko();
    expect(r.find((x) => x.source === '/cadastros/equipe')).toEqual({ source: '/cadastros/equipe', destination: '/parametros/carteira', permanent: true });
    expect(r.find((x) => x.source === '/cadastros/equipe/:resto+')).toEqual({ source: '/cadastros/equipe/:resto+', destination: '/parametros/carteira', permanent: true });
  });
  it('TST-0014: Tabelas oficiais virou Códigos fiscais (308), com o título nas quatro seções', () => {
    expect(redirecionamentosBko().find((x) => x.source === '/cadastros/oficiais/:resto*')).toEqual({ source: '/cadastros/oficiais/:resto*', destination: '/parametros/codigos-fiscais/:resto*', permanent: true });
    expect(paraPublica('/cadastros/oficiais/cfop?data=2026-11-01')).toBe('/parametros/codigos-fiscais/cfop?data=2026-11-01');
    expect(paraInterna('/parametros/codigos-fiscais/ibge')).toBe('/cadastros/oficiais/ibge');
    for (const r of ['/cadastros/oficiais', '/cadastros/oficiais/cest', '/cadastros/oficiais/cfop', '/cadastros/oficiais/ibge']) expect(tituloBko(r), r).toBe('Códigos fiscais');
    expect(tituloBko('/cadastros/oficiaisx')).toBeUndefined();
  });
  it('o que não mudou de lugar não redireciona (pedido, cadastros e o /config do time)', () => {
    for (const r of ['/pedido/pedidos', '/cadastros/clientes', '/plataforma', '/plataforma/empresas', '/empresa/licencas']) expect(seguir(r), r).toBeUndefined();
  });
});

describe('T-0152: abas da Integração e seções de Parâmetros', () => {
  it('a aba vem da URL; inválida ou ausente cai no Conector (onde mora o monitor do FDV)', () => {
    expect(abaDaUrl('api')).toBe('api');
    expect(abaDaUrl('conector')).toBe('conector');
    expect(abaDaUrl('x')).toBe('conector');
    expect(abaDaUrl(null)).toBe('conector');
    expect(urlDaAba('/empresa/integracao', 'api')).toBe('/empresa/integracao?aba=api');
  });
  it('sete seções, slugs únicos, cada uma de um módulo (a licença do dono)', () => {
    expect(SECOES_PARAMETROS.map((s) => s.rotulo)).toEqual(['Geral', 'Vendas e pedido', 'Faturamento e NF-e', 'Fiscal', 'Integração', 'Cadastros', 'Carteira']);
    expect(new Set(SECOES_PARAMETROS.map((s) => s.slug)).size).toBe(SECOES_PARAMETROS.length);
    expect(rotaParametros('carteira')).toBe('/parametros/carteira');
    expect(secaoDeParametros('carteira')?.modulo).toBe('cadastros');
    expect(secaoDeParametros('nao-existe')).toBeUndefined();
  });
  it('slugs canônicos do desenho; os da primeira entrega redirecionam em 308 (o `?` acompanha)', () => {
    expect(SECOES_PARAMETROS.map((s) => s.slug)).toEqual(['geral', 'vendas-e-pedido', 'faturamento-e-nfe', 'fiscal', 'integracao', 'cadastros', 'carteira']);
    expect(redirecionamentosParametros()).toEqual([
      { source: '/parametros/vendas-pedido', destination: '/parametros/vendas-e-pedido', permanent: true },
      { source: '/parametros/faturamento-nfe', destination: '/parametros/faturamento-e-nfe', permanent: true },
    ]);
    expect(secaoDeParametros('vendas-pedido')).toBeUndefined();
  });
});
