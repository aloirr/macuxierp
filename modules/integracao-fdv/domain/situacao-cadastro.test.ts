import { describe, expect, it } from 'vitest';
import { MOTIVOS_ENVIO_PARADO_FDV as MOTIVOS_ENVIO_PARADO } from '@macuxierp/platform-sdk';
import {
  ENTIDADES_DA_JANELA,
  SITUACOES_CADASTRO,
  aguardaPrimeiraNota,
  entidadeAindaNaoIntegrada,
  situacaoDaEntidade,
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


  it('RN-INF-14: as sete situações e a ordem fixa', () => {
    expect([...SITUACOES_CADASTRO]).toEqual(['em_dia', 'com_erro', 'envio_parado', 'enviando', 'desligado', 'aguardando_primeira_nota', 'ainda_nao_integrado']);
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

  it('RN-INF-14: a janela traz Tabela escalonada, Transportadoras e Rotas (ainda não integrados) antes de Títulos e Notas, que ficam no fim', () => {
    expect(ENTIDADES_DA_JANELA.slice(-5)).toEqual(['tabela_escalonada', 'transportadora', 'rota', 'titulo', 'nota']);
    expect(ENTIDADES_DA_JANELA).toContain('catalogo_no');
  });

  it('RN-INF-14: Tabela escalonada, Transportadoras e Rotas são "Ainda não integrado", antes de qualquer outra situação', () => {
    for (const entidade of ['tabela_escalonada', 'transportadora', 'rota']) {
      expect(entidadeAindaNaoIntegrada(entidade)).toBe(true);
      expect(situacaoDaEntidade({ ...base, entidade })).toBe('ainda_nao_integrado');
      expect(situacaoDaEntidade({ entidade, ligada: false, comErro: 2, envioParadoMotivo: 'credencial', enviando: true })).toBe('ainda_nao_integrado');
    }
    expect(entidadeAindaNaoIntegrada('produto')).toBe(false);
  });

  it('RN-INF-14: situacaoDaEntidade serve à tabela e à entrada: Títulos e Notas sem registro aguardam a 1ª nota; com registro e as demais seguem a precedência', () => {
    expect(situacaoDaEntidade({ ...base, entidade: 'titulo' })).toBe('aguardando_primeira_nota');
    expect(situacaoDaEntidade({ ...base, entidade: 'nota', registros: 0 })).toBe('aguardando_primeira_nota');
    expect(situacaoDaEntidade({ ...base, entidade: 'nota', registros: 4 })).toBe('em_dia');
    expect(situacaoDaEntidade({ ...base, entidade: 'produto', registros: 0 })).toBe('em_dia');
    expect(situacaoDaEntidade({ ...base, entidade: 'nota', ligada: false })).toBe('desligado');
    expect(situacaoDaEntidade({ ...base, entidade: 'produto', comErro: 1, envioParadoMotivo: 'versao' })).toBe('com_erro');
    expect(situacaoDaEntidade({ ...base, entidade: 'produto', envioParadoMotivo: 'versao' })).toBe('envio_parado');
    expect(situacaoDaEntidade({ ...base, entidade: 'produto', enviando: true })).toBe('enviando');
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
