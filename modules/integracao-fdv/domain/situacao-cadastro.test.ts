import { describe, expect, it } from 'vitest';
import { MOTIVOS_ENVIO_PARADO } from '../contracts';
import {
  ENTIDADES_DA_JANELA,
  SITUACOES_CADASTRO,
  aguardaPrimeiraNota,
  motivoCurtoEnvioParado,
  situacaoDoCadastro,
  textoColunaLotes,
} from './situacao-cadastro';

const base = { ligada: true, comErro: 0, envioParadoMotivo: null, enviando: false };

describe('situacaoDoCadastro (RN-INF-14, RN-INF-13)', () => {
  it('RN-INF-14: sem a ligação do cadastro, Desligado, mesmo com erro, envio parado ou lote em voo', () => {
    expect(situacaoDoCadastro({ ligada: false, comErro: 3, envioParadoMotivo: 'credencial', enviando: true })).toBe('desligado');
    expect(situacaoDoCadastro({ ...base, ligada: false })).toBe('desligado');
  });

  it('RN-INF-14: Com erro só com a contagem de erros por linha acima de zero', () => {
    expect(situacaoDoCadastro({ ...base, comErro: 1 })).toBe('com_erro');
    expect(situacaoDoCadastro({ ...base, comErro: 250 })).toBe('com_erro');
    expect(situacaoDoCadastro({ ...base, comErro: 0 })).toBe('em_dia');
    expect(situacaoDoCadastro({ ...base, comErro: -1 })).toBe('em_dia');
  });

  it('RN-INF-14: motivo de pausa ou lote recusado/falhou, sem erro por linha, é Envio parado e não Com erro', () => {
    for (const m of MOTIVOS_ENVIO_PARADO) expect(situacaoDoCadastro({ ...base, envioParadoMotivo: m })).toBe('envio_parado');
  });

  it('RN-INF-14: precedência Desligado > Com erro > Envio parado > Enviando… > Em dia', () => {
    expect(situacaoDoCadastro({ ...base, comErro: 2, envioParadoMotivo: 'versao', enviando: true })).toBe('com_erro');
    expect(situacaoDoCadastro({ ...base, envioParadoMotivo: 'lote_falhou', enviando: true })).toBe('envio_parado');
    expect(situacaoDoCadastro({ ...base, enviando: true })).toBe('enviando');
    expect(situacaoDoCadastro(base)).toBe('em_dia');
  });

  it('RN-INF-14: sem o motivo novo, a falha antiga (falhaAtual) segue como Com erro até a tela migrar; com o motivo novo ela é ignorada', () => {
    expect(situacaoDoCadastro({ ligada: true, comErro: 0, enviando: false, falhaAtual: true })).toBe('com_erro');
    expect(situacaoDoCadastro({ ligada: true, comErro: 0, enviando: false, falhaAtual: true, envioParadoMotivo: null })).toBe('em_dia');
  });

  it('RN-INF-14: as cinco situações e a ordem fixa', () => {
    expect([...SITUACOES_CADASTRO]).toEqual(['em_dia', 'com_erro', 'envio_parado', 'enviando', 'desligado', 'aguardando_primeira_nota']);
  });
});

describe('Aguardando 1ª nota (TST-0018, RN-INF-14)', () => {
  it('RN-INF-14: Títulos e Notas sem dado aguardam a 1ª nota; as demais entidades não', () => {
    expect(aguardaPrimeiraNota('titulo', 0)).toBe(true);
    expect(aguardaPrimeiraNota('nota', 0)).toBe(true);
    expect(aguardaPrimeiraNota('nota', 3)).toBe(false);
    expect(aguardaPrimeiraNota('produto', 0)).toBe(false);
  });

  it('RN-INF-14: ligada e sem dado vira Aguardando 1ª nota; Desligado, Com erro e Envio parado vêm na frente', () => {
    expect(situacaoDoCadastro({ ...base, aguardandoPrimeiraNota: true })).toBe('aguardando_primeira_nota');
    expect(situacaoDoCadastro({ ...base, aguardandoPrimeiraNota: true, ligada: false })).toBe('desligado');
    expect(situacaoDoCadastro({ ...base, aguardandoPrimeiraNota: true, comErro: 1 })).toBe('com_erro');
    expect(situacaoDoCadastro({ ...base, aguardandoPrimeiraNota: true, envioParadoMotivo: 'credencial' })).toBe('envio_parado');
  });

  it('RN-INF-14: a lista da janela é só a da fase (ADR 0014 §2): sem tabela escalonada, transportadora e rota; Títulos e Notas no fim', () => {
    expect(ENTIDADES_DA_JANELA.slice(-2)).toEqual(['titulo', 'nota']);
    expect(ENTIDADES_DA_JANELA).toContain('catalogo_no');
    for (const fora of ['tabela_escalonada', 'transportadora', 'rota']) expect(ENTIDADES_DA_JANELA as readonly string[]).not.toContain(fora);
  });
});

describe('motivo curto do Envio parado e coluna Lotes (RN-INF-14)', () => {
  it('RN-INF-14: cada motivo tem texto curto em português; nulo e desconhecido ficam vazios', () => {
    for (const m of MOTIVOS_ENVIO_PARADO) expect(motivoCurtoEnvioParado(m).length).toBeGreaterThan(0);
    expect(motivoCurtoEnvioParado('credencial')).toBe('Chave recusada');
    expect(motivoCurtoEnvioParado('lote_recusado')).toBe('Lote recusado');
    expect(motivoCurtoEnvioParado(null)).toBe('');
    expect(motivoCurtoEnvioParado('inventado')).toBe('');
  });

  it('RN-INF-14: a coluna Lotes é o número puro (sem "· N lotes" na Última carga); "—" sem carga', () => {
    expect(textoColunaLotes(3, true)).toBe('3');
    expect(textoColunaLotes(1200, true)).toBe('1.200');
    expect(textoColunaLotes(0, false)).toBe('—');
    expect(textoColunaLotes(5, false)).toBe('—');
  });
});
