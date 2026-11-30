import { describe, expect, it } from 'vitest';
import { ENTIDADES_ENVIO_FDV, ResumoCadastroFdv, ResumoCadastrosFdv } from '@macuxierp/platform-sdk';
import { linhasDaTabelaCadastros, situacaoDoCadastroLinha, textoLinhas, textoUltimaCarga } from './cadastros-fdv';
import type { LinhaCadastroFdv } from './integracao-fdv';

const FUSO = 'America/Manaus';
const r = (extra: Record<string, unknown> = {}) => ResumoCadastroFdv.parse({ entidade: 'produto', ultima_carga_em: '2026-11-30T18:00:00.000Z', lotes: 3, registros: 1200, aceitos: 1180, com_erro: 0, enviando: false, ...extra });
const l = (extra: Partial<LinhaCadastroFdv> = {}): LinhaCadastroFdv => ({ entidade: 'produto', rotulo: 'Produtos', ligada: true, ultimoEnvio: '—', falha: null, proximaTentativa: null, pausada: false, loteEmVoo: false, ...extra });

describe('T-0145a: Última carga ("dd/mm/aaaa hh:mm · n lote(s)")', () => {
  it('data no fuso da empresa e lote no singular ou plural', () => {
    expect(textoUltimaCarga(r(), FUSO)).toBe('30/11/2026 14:00 · 3 lotes');
    expect(textoUltimaCarga(r({ lotes: 1 }), FUSO)).toBe('30/11/2026 14:00 · 1 lote');
    expect(textoUltimaCarga(r(), 'UTC')).toBe('30/11/2026 18:00 · 3 lotes');
  });
  it('sem carga (ou sem o resumo): traço', () => {
    expect(textoUltimaCarga(r({ ultima_carga_em: null, lotes: 0, registros: 0, aceitos: 0 }), FUSO)).toBe('—');
    expect(textoUltimaCarga(undefined, FUSO)).toBe('—');
  });
});

describe('T-0145a: Linhas ("aceitas de total", RN-INF-13)', () => {
  it('números em pt-BR, aceitas primeiro', () => {
    expect(textoLinhas(r())).toBe('1.180 de 1.200');
    expect(textoLinhas(r({ registros: 7, aceitos: 0 }))).toBe('0 de 7');
  });
  it('sem carga: traço', () => {
    expect(textoLinhas(r({ ultima_carga_em: null, lotes: 0, registros: 0, aceitos: 0 }))).toBe('—');
    expect(textoLinhas(undefined)).toBe('—');
  });
});

describe('T-0145a: Situação (RN-INF-14)', () => {
  const falha = { motivo: 'credencial', acao: 'corrigir_credencial' };
  it('sem a ligação: Desligado, mesmo com falha antiga, erro ou lote em voo', () => {
    expect(situacaoDoCadastroLinha(l({ ligada: false, falha, loteEmVoo: true }), r({ com_erro: 3, enviando: true })).texto).toBe('Desligado');
  });
  it('falha atual (pausa ou erro) ou erro na última carga: Com falha, na frente do Enviando…', () => {
    expect(situacaoDoCadastroLinha(l({ falha }), r()).texto).toBe('Com falha');
    expect(situacaoDoCadastroLinha(l(), r({ com_erro: 2 })).texto).toBe('Com falha');
    expect(situacaoDoCadastroLinha(l({ falha }), r({ enviando: true })).texto).toBe('Com falha');
  });
  it('lote em voo (da ficha ou do resumo): Enviando…', () => {
    expect(situacaoDoCadastroLinha(l({ loteEmVoo: true }), r()).texto).toBe('Enviando…');
    expect(situacaoDoCadastroLinha(l(), r({ enviando: true })).texto).toBe('Enviando…');
  });
  it('senão, Em dia (com ou sem carga, com ou sem o resumo)', () => {
    expect(situacaoDoCadastroLinha(l(), r()).texto).toBe('Em dia');
    expect(situacaoDoCadastroLinha(l(), r({ ultima_carga_em: null, lotes: 0, registros: 0, aceitos: 0 })).texto).toBe('Em dia');
    expect(situacaoDoCadastroLinha(l(), undefined).texto).toBe('Em dia');
  });
  it('o tom acompanha o texto (erro só na falha; o estado nunca vai só por cor)', () => {
    expect(situacaoDoCadastroLinha(l(), r()).tom).toBe('sucesso');
    expect(situacaoDoCadastroLinha(l({ loteEmVoo: true }), r()).tom).toBe('neutro');
    expect(situacaoDoCadastroLinha(l({ ligada: false }), r()).tom).toBe('neutro');
    expect(situacaoDoCadastroLinha(l({ falha }), r()).tom).toBe('erro');
  });
});

describe('T-0145a: resumo → linha da tabela', () => {
  const resumo = ResumoCadastrosFdv.parse({
    lido_em: '2026-11-30T18:05:00.000Z',
    cadastros: [r(), r({ entidade: 'cliente', ultima_carga_em: null, lotes: 0, registros: 0, aceitos: 0 })],
  });
  it('junta pela entidade e mantém o que a linha já tinha (ações usam ligada, pausada e loteEmVoo)', () => {
    const linhas = linhasDaTabelaCadastros([l(), l({ entidade: 'cliente', rotulo: 'Clientes', pausada: true }), l({ entidade: 'estoque', rotulo: 'Estoque', ligada: false })], resumo, FUSO);
    expect(linhas.map((x) => [x.entidade, x.ultimaCarga, x.situacao.texto, x.linhas])).toEqual([
      ['produto', '30/11/2026 14:00 · 3 lotes', 'Em dia', '1.180 de 1.200'],
      ['cliente', '—', 'Em dia', '—'],
      ['estoque', '—', 'Desligado', '—'],
    ]);
    expect(linhas[1]).toMatchObject({ rotulo: 'Clientes', pausada: true });
  });
  it('sem o resumo (leitura indisponível): nada quebra, só traços e a situação da ficha', () => {
    const linhas = linhasDaTabelaCadastros(ENTIDADES_ENVIO_FDV.map((e) => l({ entidade: e })), null, FUSO);
    expect(linhas).toHaveLength(ENTIDADES_ENVIO_FDV.length);
    expect(new Set(linhas.map((x) => `${x.ultimaCarga}|${x.linhas}|${x.situacao.texto}`))).toEqual(new Set(['—|—|Em dia']));
  });
});
