import { describe, expect, it } from 'vitest';
import {
  FREQUENCIA_BUSCA_PEDIDOS_MAX_S,
  FREQUENCIA_BUSCA_PEDIDOS_MIN_S,
  FREQUENCIA_BUSCA_PEDIDOS_PADRAO_S,
  ParametrosFiscalIntegracao,
  ParametrosIntegracao,
} from '../contracts';
import { decidirGravarIntegracao, enviaStIpiDoParametro, esperaProximaBuscaPedidosS, frequenciaBuscaPedidosS, validarParametrosIntegracao } from './parametros';

const valido: ParametrosIntegracao = { limite_registros_lote: 1000, cadastros_enviados: ['filial', 'cliente'], frequencia_busca_s: 60 };

describe('Parâmetros › Fiscal: enviar ST e IPI no retorno ao FDV (RN-FIS-05; T-0152)', () => {
  it('RN-FIS-05: sem valor gravado o padrão é desligado, igual ao de antes (nenhum tenant enviava ST e IPI)', () => {
    expect(ParametrosFiscalIntegracao.parse({})).toEqual({ envia_st_ipi: false });
    expect(enviaStIpiDoParametro(undefined)).toBe(false);
  });
  it('RN-FIS-05: só o booleano true liga; texto, número e nulo gravados por engano não ligam', () => {
    expect(enviaStIpiDoParametro(true)).toBe(true);
    for (const v of [false, null, 'true', 1, {}, []]) expect(enviaStIpiDoParametro(v), String(v)).toBe(false);
  });
  it('RN-FIS-05: o contrato recusa texto no lugar do booleano', () => {
    expect(ParametrosFiscalIntegracao.safeParse({ envia_st_ipi: 'sim' }).success).toBe(false);
  });
});

describe('Parâmetros › Integração: registros por lote e cadastros enviados (RN-INF-02; T-0152)', () => {
  it('RN-INF-02: padrões = o comportamento de antes (5.000 por lote, nada ligado, 60 s)', () => {
    expect(ParametrosIntegracao.parse({})).toEqual({ limite_registros_lote: 5000, cadastros_enviados: [], frequencia_busca_s: FREQUENCIA_BUSCA_PEDIDOS_PADRAO_S });
  });
  it('RN-INF-02: lote de 1 a 5.000 vale; 0 e 5.001 não (contrato e domain)', () => {
    for (const n of [1, 5000]) {
      expect(ParametrosIntegracao.safeParse({ ...valido, limite_registros_lote: n }).success, String(n)).toBe(true);
      expect(validarParametrosIntegracao({ ...valido, limite_registros_lote: n }), String(n)).toEqual([]);
    }
    for (const n of [0, 5001, -1, 1.5]) {
      expect(ParametrosIntegracao.safeParse({ ...valido, limite_registros_lote: n }).success, String(n)).toBe(false);
      expect(validarParametrosIntegracao({ ...valido, limite_registros_lote: n }).map((v) => `${v.rn} ${v.campo}`), String(n)).toEqual(['RN-INF-02 limite_registros_lote']);
    }
  });
  it('RN-INF-02: cadastros enviados são as 11 entidades da F2, sem repetir; "pedido", título e nota ficam de fora', () => {
    const onze = ['filial', 'vendedor', 'catalogo_no', 'forma_pagamento', 'prazo_pagamento', 'produto', 'produto_unidade', 'preco', 'estoque', 'cliente', 'cliente_endereco'];
    expect(ParametrosIntegracao.safeParse({ ...valido, cadastros_enviados: onze }).success).toBe(true);
    expect(validarParametrosIntegracao({ ...valido, cadastros_enviados: onze as ParametrosIntegracao['cadastros_enviados'] })).toEqual([]);
    for (const lista of [['pedido'], ['titulo'], ['nota'], ['filial', 'filial']]) {
      expect(ParametrosIntegracao.safeParse({ ...valido, cadastros_enviados: lista }).success, lista.join()).toBe(false);
    }
    expect(validarParametrosIntegracao({ ...valido, cadastros_enviados: ['titulo'] }).map((v) => v.campo)).toEqual(['cadastros_enviados']);
    expect(validarParametrosIntegracao({ ...valido, cadastros_enviados: ['filial', 'filial'] }).map((v) => v.campo)).toEqual(['cadastros_enviados']);
  });
});

describe('Parâmetros › Integração: frequência de busca de pedidos do FDV (RN da frequência de busca, T-0152; a confirmar)', () => {
  it('RN da frequência de busca: o contrato aceita de 30 a 3.600 segundos', () => {
    for (const n of [FREQUENCIA_BUSCA_PEDIDOS_MIN_S, 60, FREQUENCIA_BUSCA_PEDIDOS_MAX_S]) {
      expect(ParametrosIntegracao.safeParse({ ...valido, frequencia_busca_s: n }).success, String(n)).toBe(true);
      expect(validarParametrosIntegracao({ ...valido, frequencia_busca_s: n }), String(n)).toEqual([]);
    }
    for (const n of [0, 29, 3601, 60.5]) {
      expect(ParametrosIntegracao.safeParse({ ...valido, frequencia_busca_s: n }).success, String(n)).toBe(false);
      expect(validarParametrosIntegracao({ ...valido, frequencia_busca_s: n }).map((v) => v.campo), String(n)).toEqual(['frequencia_busca_s']);
    }
  });
  it('RN da frequência de busca: o conector lê o valor gravado; sem valor ou com valor fora da faixa vale o padrão de 60 s', () => {
    expect(frequenciaBuscaPedidosS(undefined)).toBe(60);
    expect(frequenciaBuscaPedidosS(120)).toBe(120);
    expect(frequenciaBuscaPedidosS(30)).toBe(30);
    for (const v of [0, 29, 3601, 59.5, '60', null, {}]) expect(frequenciaBuscaPedidosS(v), String(v)).toBe(60);
  });
  it('RN da frequência de busca: depois de um erro do Hub, espera o maior entre a frequência e o atraso da retentativa', () => {
    expect(esperaProximaBuscaPedidosS(120, 15)).toBe(120);
    expect(esperaProximaBuscaPedidosS(30, 300)).toBe(300);
  });
});

describe('Parâmetros › Integração: sem credencial do Hub (T-0152)', () => {
  it('INTEGRACAO_NAO_CONFIGURADA: sem credencial a gravação é recusada; com credencial segue', () => {
    expect(decidirGravarIntegracao({ credencial: false })).toEqual({ ok: false, codigo: 'INTEGRACAO_NAO_CONFIGURADA', mensagem: expect.stringContaining('não foi configurada') });
    expect(decidirGravarIntegracao({ credencial: true })).toEqual({ ok: true });
  });
});
