import { describe, expect, it } from 'vitest';
import { SITUACOES_CADASTRO, situacaoDoCadastro } from './situacao-cadastro';

const base = { ligada: true, falhaAtual: false, comErro: 0, enviando: false };

describe('situacaoDoCadastro (RN-INF-14, RN-INF-13)', () => {
  it('RN-INF-14: sem a ligação do cadastro, Desligado, mesmo com falha antiga, erro na carga ou lote em voo', () => {
    expect(situacaoDoCadastro({ ligada: false, falhaAtual: true, comErro: 3, enviando: true })).toBe('desligado');
    expect(situacaoDoCadastro({ ...base, ligada: false })).toBe('desligado');
  });

  it('RN-INF-14: falha atual (pausa ou erro do cadastro) é Com falha', () => {
    expect(situacaoDoCadastro({ ...base, falhaAtual: true })).toBe('com_falha');
  });

  it('RN-INF-13 e RN-INF-14: erro na última carga (linhas recusadas pelo Hub) é Com falha', () => {
    expect(situacaoDoCadastro({ ...base, comErro: 1 })).toBe('com_falha');
    expect(situacaoDoCadastro({ ...base, comErro: 250 })).toBe('com_falha');
  });

  it('RN-INF-14: Com falha vem na frente do Enviando…', () => {
    expect(situacaoDoCadastro({ ...base, falhaAtual: true, enviando: true })).toBe('com_falha');
    expect(situacaoDoCadastro({ ...base, comErro: 2, enviando: true })).toBe('com_falha');
  });

  it('RN-INF-14: lote em voo, sem falha nem erro, é Enviando…', () => {
    expect(situacaoDoCadastro({ ...base, enviando: true })).toBe('enviando');
  });

  it('RN-INF-14: ligado, sem falha, sem erro e sem lote em voo é Em dia (também sem carga ainda)', () => {
    expect(situacaoDoCadastro(base)).toBe('em_dia');
  });

  it('RN-INF-14: a contagem de erro nunca negativa ou vazia vira falha', () => {
    expect(situacaoDoCadastro({ ...base, comErro: 0 })).toBe('em_dia');
    expect(situacaoDoCadastro({ ...base, comErro: -1 })).toBe('em_dia');
  });

  it('RN-INF-14: as quatro situações e a ordem fixa (Em dia, Com falha, Enviando…, Desligado)', () => {
    expect([...SITUACOES_CADASTRO]).toEqual(['em_dia', 'com_falha', 'enviando', 'desligado']);
  });
});
