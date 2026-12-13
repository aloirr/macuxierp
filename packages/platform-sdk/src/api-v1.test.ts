import { describe, expect, it } from 'vitest';
import {
  analisarIdentificadorRest,
  autorizarAcessoApiRest,
  avaliarTravaInativacao,
  BACKOFF_WEBHOOK_SEGUNDOS,
  CABECALHOS_API_REST,
  codificarCursorDelta,
  CODIGOS_ERRO_API_REST,
  criarRespostaListaDelta,
  decodificarCursorDelta,
  ehEscopoApiRestValido,
  EnvelopeWebhookRest,
  ErroApiRest,
  EscopoApiRestSchema,
  ESCOPOS_API_REST_VALIDOS,
  ESCOPOS_POR_EVENTO_WEBHOOK,
  escopoPermitido,
  EventoWebhookApiRest,
  EVENTOS_WEBHOOK_API_REST,
  EVENTOS_WEBHOOK_CANONICOS_V1,
  filtrarEscoposPorLicencas,
  JANELA_ANTI_REPLAY_WEBHOOK_S,
  LIMITE_INATIVACAO_PADRAO_PCT,
  LIMITE_LISTA_DELTA_MAX,
  LIMITE_LISTA_DELTA_PADRAO,
  LIMITE_REGISTROS_LOTE_REST,
  ListaEscoposApiRest,
  LoteAceitoRest,
  MAPA_ENTIDADE_LEGADA_PARA_RECURSO_REST,
  METADADOS_RECURSOS_REST,
  montarEscopoRest,
  normalizarEventoOutboxParaWebhook,
  PREFIXO_API_REST,
  PRESETS_ESCOPOS_REST,
  QueryListaDelta,
  RecursoApiRest,
  RECURSOS_API_REST,
  RECURSOS_CADASTROS_REST,
  RECURSOS_OPERACIONAIS_REST,
  RequisicaoLoteRest,
  resolverRecursoRest,
  RespostaListaDelta,
  RespostaLoteRest,
} from './api-v1';
import { assinarWebhookHmac, verificarAssinaturaWebhookHmac } from './api-v1-hmac';
import { z } from 'zod';

const UUID_1 = '0193c9a4-7b2e-7000-8000-1a2b3c4d5e6f';
const UUID_2 = '550e8400-e29b-41d4-a716-446655440000';
const INSTANTE_1 = '2026-12-04T09:55:12.340Z';
const INSTANTE_2 = '2026-12-04T09:57:05.412Z';

describe('ADR 0027 / ADR 0035 — Catálogo dos 12 recursos REST e metadados', () => {
  it('expõe exatamente 12 recursos (8 cadastros + 4 operacionais) e prefixo /v1, sem recurso catalogo', () => {
    expect(PREFIXO_API_REST).toBe('/v1');
    expect(RECURSOS_CADASTROS_REST).toHaveLength(8);
    expect(RECURSOS_OPERACIONAIS_REST).toHaveLength(4);
    expect(RECURSOS_API_REST).toHaveLength(12);
    expect(RECURSOS_CADASTROS_REST).not.toContain('catalogo');
    expect(RECURSOS_API_REST).not.toContain('catalogo');
    expect(RecursoApiRest.safeParse('catalogo').success).toBe(false);
    expect(Object.isFrozen(CABECALHOS_API_REST)).toBe(true);
    expect(Object.isFrozen(METADADOS_RECURSOS_REST)).toBe(true);

    for (const r of RECURSOS_CADASTROS_REST) {
      expect(RecursoApiRest.safeParse(r).success).toBe(true);
      expect(METADADOS_RECURSOS_REST[r].grupo).toBe('cadastros');
      expect(METADADOS_RECURSOS_REST[r].modulo).toBe('cadastros');
      expect(METADADOS_RECURSOS_REST[r].acoesPermitidas).toEqual(['ler', 'escrever', 'lote', 'webhook']);
    }
    for (const r of RECURSOS_OPERACIONAIS_REST) {
      expect(RecursoApiRest.safeParse(r).success).toBe(true);
      expect(METADADOS_RECURSOS_REST[r].grupo).toBe('operacionais');
      expect(METADADOS_RECURSOS_REST[r].acoesPermitidas).not.toContain('lote');
    }
  });

  it('RN-INF-19: notas-fiscais aceita exclusivamente ler e webhook (imutabilidade fiscal)', () => {
    const metaNf = METADADOS_RECURSOS_REST['notas-fiscais'];
    expect(metaNf.modulo).toBe('faturamento');
    expect(metaNf.imutavelFiscal).toBe(true);
    expect(metaNf.acoesPermitidas).toEqual(['ler', 'webhook']);

    expect(montarEscopoRest('notas-fiscais', 'ler')).toBe('notas-fiscais:ler');
    expect(montarEscopoRest('notas-fiscais', 'webhook')).toBe('notas-fiscais:webhook');
    expect(montarEscopoRest('notas-fiscais', 'escrever')).toBeNull();
    expect(montarEscopoRest('notas-fiscais', 'lote')).toBeNull();

    expect(EscopoApiRestSchema.safeParse('notas-fiscais:ler').success).toBe(true);
    expect(EscopoApiRestSchema.safeParse('notas-fiscais:webhook').success).toBe(true);
    expect(EscopoApiRestSchema.safeParse('notas-fiscais:escrever').success).toBe(false);
    expect(EscopoApiRestSchema.safeParse('notas-fiscais:lote').success).toBe(false);

    // Mesmo se uma lista forjada trouxer notas-fiscais:escrever, escopoPermitido bloqueia.
    expect(escopoPermitido(['notas-fiscais:escrever', 'notas-fiscais:lote'], 'notas-fiscais', 'escrever')).toBe(false);
    expect(escopoPermitido(['notas-fiscais:escrever', 'notas-fiscais:lote'], 'notas-fiscais', 'lote')).toBe(false);
  });

  it('mapeia entidades legadas do /v1/entrada e hub-v1 para o recurso REST canônico (sem catalogo_no)', () => {
    expect(MAPA_ENTIDADE_LEGADA_PARA_RECURSO_REST.catalogo_no).toBeUndefined();
    expect(MAPA_ENTIDADE_LEGADA_PARA_RECURSO_REST.produto_unidade).toBe('produtos');
    expect(MAPA_ENTIDADE_LEGADA_PARA_RECURSO_REST.cliente_endereco).toBe('clientes');
    expect(resolverRecursoRest('cliente_endereco')).toBe('clientes');
    expect(resolverRecursoRest('catalogo_no')).toBeNull();
    expect(resolverRecursoRest('catalogo')).toBeNull();
    expect(resolverRecursoRest('enderecos')).toBeNull();
    expect(resolverRecursoRest('desconhecido')).toBeNull();
  });
});

describe('RN-INF-16 e RN-INF-19 — Escopos, autorização estrita e presets de UI', () => {
  it('gera 43 escopos válidos na matriz fechada e normaliza duplicatas em ListaEscoposApiRest', () => {
    // 8 cadastros * 4 + 3 operacionais * 3 + 1 notas-fiscais * 2 = 43
    expect(ESCOPOS_API_REST_VALIDOS).toHaveLength(43);
    expect(ESCOPOS_API_REST_VALIDOS).not.toContain('catalogo:ler');
    expect(ESCOPOS_API_REST_VALIDOS).not.toContain('catalogo:escrever');
    expect(ESCOPOS_API_REST_VALIDOS).not.toContain('catalogo:lote');
    expect(ESCOPOS_API_REST_VALIDOS).not.toContain('catalogo:webhook');
    expect(ESCOPOS_API_REST_VALIDOS).not.toContain('pedidos:lote');
    expect(ESCOPOS_API_REST_VALIDOS).not.toContain('pre-cadastros:lote');
    expect(ESCOPOS_API_REST_VALIDOS).not.toContain('titulos:lote');
    expect(ESCOPOS_API_REST_VALIDOS).not.toContain('notas-fiscais:escrever');
    expect(ESCOPOS_API_REST_VALIDOS).not.toContain('notas-fiscais:lote');

    expect(ListaEscoposApiRest.parse(['clientes:ler', 'clientes:ler', 'pedidos:escrever'])).toEqual([
      'clientes:ler',
      'pedidos:escrever',
    ]);
    expect(ListaEscoposApiRest.safeParse(['pedidos:lote']).success).toBe(false);
    expect(ListaEscoposApiRest.safeParse(['catalogo:ler']).success).toBe(false);

    expect(ehEscopoApiRestValido('clientes:ler')).toBe(true);
    expect(ehEscopoApiRestValido('notas-fiscais:webhook')).toBe(true);
    expect(ehEscopoApiRestValido('catalogo:ler')).toBe(false);
    expect(ehEscopoApiRestValido('notas-fiscais:escrever')).toBe(false);
    expect(ehEscopoApiRestValido('pedidos:lote')).toBe(false);
    expect(ehEscopoApiRestValido('desconhecido:ler')).toBe(false);
    expect(ehEscopoApiRestValido('')).toBe(false);
  });

  it('RN-INF-16: valida ordem estrita empresa ativa → módulo licenciado → ação permitida → escopo', () => {
    // 1. Empresa suspensa/encerrada tem prioridade sobre licença e escopo
    expect(
      autorizarAcessoApiRest({
        situacaoEmpresa: 'suspenso',
        modulosLicenciados: [],
        escopos: [],
        recurso: 'clientes',
        acao: 'ler',
      }),
    ).toEqual({ ok: false, status: 403, codigo: 'EMPRESA_INATIVA' });

    // 2. Módulo sem licença vem antes do escopo (mesmo sem escopo)
    expect(
      autorizarAcessoApiRest({
        situacaoEmpresa: 'ativo',
        modulosLicenciados: ['core', 'cadastros'],
        escopos: [],
        recurso: 'pedidos',
        acao: 'ler',
      }),
    ).toEqual({ ok: false, status: 403, codigo: 'MODULO_INATIVO', modulo: 'pedido' });

    // 3. RN-INF-19: escrita em notas-fiscais retorna 405 METODO_NAO_PERMITIDO
    expect(
      autorizarAcessoApiRest({
        situacaoEmpresa: 'ativo',
        modulosLicenciados: ['core', 'faturamento'],
        escopos: ['notas-fiscais:ler'],
        recurso: 'notas-fiscais',
        acao: 'escrever',
      }),
    ).toEqual({ ok: false, status: 405, codigo: 'METODO_NAO_PERMITIDO', recurso: 'notas-fiscais', acao: 'escrever' });

    // 4. Sem escopo exigido → 403 ESCOPO_INSUFICIENTE
    expect(
      autorizarAcessoApiRest({
        situacaoEmpresa: 'ativo',
        modulosLicenciados: ['core', 'cadastros'],
        escopos: ['clientes:ler'],
        recurso: 'clientes',
        acao: 'escrever',
      }),
    ).toEqual({ ok: false, status: 403, codigo: 'ESCOPO_INSUFICIENTE', escopoRequerido: 'clientes:escrever' });

    // 5. Tudo válido → ok
    expect(
      autorizarAcessoApiRest({
        situacaoEmpresa: 'ativo',
        modulosLicenciados: ['core', 'cadastros'],
        escopos: ['clientes:ler', 'clientes:escrever'],
        recurso: 'clientes',
        acao: 'escrever',
      }),
    ).toEqual({ ok: true });
  });

  it('presets Macuxi FDV, ERP legado / Simulador e BI somente leitura contêm apenas escopos válidos e respeitam licenças', () => {
    expect(PRESETS_ESCOPOS_REST.macuxi_fdv.rotulo).toBe('Macuxi FDV');
    expect(PRESETS_ESCOPOS_REST.erp_legado_simulador.rotulo).toBe('ERP legado / Simulador');
    expect(PRESETS_ESCOPOS_REST.bi_somente_leitura.rotulo).toBe('BI somente leitura');

    for (const preset of Object.values(PRESETS_ESCOPOS_REST)) {
      for (const escopo of preset.escopos) {
        expect(EscopoApiRestSchema.safeParse(escopo).success).toBe(true);
      }
      expect(preset.escopos).not.toContain('notas-fiscais:escrever');
      expect(preset.escopos.some((e) => e.startsWith('catalogo:'))).toBe(false);
    }

    // Macuxi FDV não recebe lote em cadastros, mas escreve pedidos e pré-cadastros
    expect(escopoPermitido(PRESETS_ESCOPOS_REST.macuxi_fdv.escopos, 'produtos', 'ler')).toBe(true);
    expect(escopoPermitido(PRESETS_ESCOPOS_REST.macuxi_fdv.escopos, 'produtos', 'lote')).toBe(false);
    expect(escopoPermitido(PRESETS_ESCOPOS_REST.macuxi_fdv.escopos, 'pedidos', 'escrever')).toBe(true);
    expect(escopoPermitido(PRESETS_ESCOPOS_REST.macuxi_fdv.escopos, 'pre-cadastros', 'escrever')).toBe(true);
    expect(escopoPermitido(PRESETS_ESCOPOS_REST.macuxi_fdv.escopos, 'notas-fiscais', 'webhook')).toBe(true);

    // ERP legado / Simulador recebe lote nos 8 cadastros
    expect(escopoPermitido(PRESETS_ESCOPOS_REST.erp_legado_simulador.escopos, 'produtos', 'lote')).toBe(true);
    expect(escopoPermitido(PRESETS_ESCOPOS_REST.erp_legado_simulador.escopos, 'clientes', 'escrever')).toBe(true);

    // BI somente leitura filtrado por licença: empresa sem faturamento e sem pedido fica só com 8 cadastros + pre-cadastros = 9
    const filtrados = filtrarEscoposPorLicencas(PRESETS_ESCOPOS_REST.bi_somente_leitura.escopos, ['core', 'cadastros']);
    expect(filtrados).toHaveLength(9);
    expect(filtrados).toContain('clientes:ler');
    expect(filtrados).toContain('pre-cadastros:ler');
    expect(filtrados).not.toContain('pedidos:ler');
    expect(filtrados).not.toContain('notas-fiscais:ler');
  });
});

describe('RN-INF-24 — Desambiguação determinística do :id (UUID vs ext:<external_id>)', () => {
  it('resolve UUID sem prefixo exclusivamente como id do ERP (normalizado em minúsculas)', () => {
    expect(analisarIdentificadorRest(UUID_1)).toEqual({
      ok: true,
      identificador: { tipo: 'uuid', id: UUID_1 },
    });
    expect(analisarIdentificadorRest(UUID_2.toUpperCase())).toEqual({
      ok: true,
      identificador: { tipo: 'uuid', id: UUID_2 },
    });
  });

  it('RN-INF-24: resolve ext:<external_id> como external_id, inclusive quando o valor externo for um UUID ou tiver URL-encoding', () => {
    expect(analisarIdentificadorRest(`ext:${UUID_2}`)).toEqual({
      ok: true,
      identificador: { tipo: 'external_id', externalId: UUID_2 },
    });
    expect(analisarIdentificadorRest('ext:CLI-00142')).toEqual({
      ok: true,
      identificador: { tipo: 'external_id', externalId: 'CLI-00142' },
    });
    expect(analisarIdentificadorRest('ext:SKU%2F1020')).toEqual({
      ok: true,
      identificador: { tipo: 'external_id', externalId: 'SKU/1020' },
    });
  });

  it('RN-INF-24: respeita { jaDecodificado: true } para evitar double-decoding (ex.: request.params.id do Fastify)', () => {
    expect(analisarIdentificadorRest('ext:100%OFF')).toEqual({ ok: false, motivo: 'percent_encoding_invalido' });
    expect(analisarIdentificadorRest('ext:100%OFF', { jaDecodificado: true })).toEqual({
      ok: true,
      identificador: { tipo: 'external_id', externalId: '100%OFF' },
    });
    expect(analisarIdentificadorRest('ext:SKU%2F1020', { jaDecodificado: true })).toEqual({
      ok: true,
      identificador: { tipo: 'external_id', externalId: 'SKU%2F1020' },
    });
    expect(analisarIdentificadorRest('ext:', { jaDecodificado: true })).toEqual({
      ok: false,
      motivo: 'external_id_invalido',
    });
  });

  it('RN-INF-24: nunca faz fallback de string comum para external_id e rejeita entradas inválidas', () => {
    expect(analisarIdentificadorRest('CLI-00142')).toEqual({ ok: false, motivo: 'uuid_invalido' });
    expect(analisarIdentificadorRest('')).toEqual({ ok: false, motivo: 'vazio' });
    expect(analisarIdentificadorRest('   ')).toEqual({ ok: false, motivo: 'vazio' });
    expect(analisarIdentificadorRest('ext:')).toEqual({ ok: false, motivo: 'external_id_invalido' });
    expect(analisarIdentificadorRest(`ext:${'x'.repeat(201)}`)).toEqual({ ok: false, motivo: 'external_id_invalido' });
    expect(analisarIdentificadorRest('ext:abc%00def')).toEqual({ ok: false, motivo: 'external_id_invalido' });
    expect(analisarIdentificadorRest('ext:%E0%A4%A')).toEqual({ ok: false, motivo: 'percent_encoding_invalido' });
  });
});

describe('ADR 0027 §4 — Cursor delta opaco, QueryListaDelta e RespostaListaDelta', () => {
  it('codifica e decodifica cursor (updated_at, id) em base64url opaco e rejeita tokens adulterados', () => {
    const token = codificarCursorDelta({ updated_at: INSTANTE_1, id: UUID_1.toUpperCase() });
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodificarCursorDelta(token)).toEqual({ updated_at: INSTANTE_1, id: UUID_1 });

    // Token adulterado / JSON com campo extra / timestamp sem Z / UUID inválido → null
    expect(decodificarCursorDelta('')).toBeNull();
    expect(decodificarCursorDelta('nao-eh-json!!!')).toBeNull();
    expect(decodificarCursorDelta(Buffer.from('{"u":"2026-12-04T09:55:12.340Z","i":"nao-uuid"}').toString('base64url'))).toBeNull();
    expect(decodificarCursorDelta(Buffer.from(`{"u":"2026-12-04 09:55:12","i":"${UUID_1}"}`).toString('base64url'))).toBeNull();
    expect(decodificarCursorDelta(Buffer.from(`{"u":"${INSTANTE_1}","i":"${UUID_1}","extra":1}`).toString('base64url'))).toBeNull();

    expect(() => codificarCursorDelta({ updated_at: '2026-12-04', id: UUID_1 })).toThrow(RangeError);
  });

  it('QueryListaDelta aplica padrões (incluir_inativos=false, limite=100) e valida teto de 500', () => {
    const cursor = codificarCursorDelta({ updated_at: INSTANTE_1, id: UUID_1 });

    expect(QueryListaDelta.parse({})).toEqual({
      incluir_inativos: false,
      limite: LIMITE_LISTA_DELTA_PADRAO,
    });
    expect(
      QueryListaDelta.parse({
        cursor,
        alterado_desde: INSTANTE_1,
        incluir_inativos: 'true',
        limite: '500',
      }),
    ).toEqual({
      cursor,
      alterado_desde: INSTANTE_1,
      incluir_inativos: true,
      limite: LIMITE_LISTA_DELTA_MAX,
    });

    expect(QueryListaDelta.safeParse({ limite: 0 }).success).toBe(false);
    expect(QueryListaDelta.safeParse({ limite: 501 }).success).toBe(false);
    expect(QueryListaDelta.safeParse({ limite: '501' }).success).toBe(false);
    expect(QueryListaDelta.safeParse({ limite: 10.5 }).success).toBe(false);
    expect(QueryListaDelta.safeParse({ incluir_inativos: 'sim' }).success).toBe(false);
    expect(QueryListaDelta.safeParse({ cursor: 'invalido' }).success).toBe(false);
    expect(QueryListaDelta.safeParse({ alterado_desde: '2026-12-04' }).success).toBe(false);
  });

  it('RespostaListaDelta exige consistência entre tem_mais e proximo_cursor', () => {
    const cursor = codificarCursorDelta({ updated_at: INSTANTE_1, id: UUID_1 });

    expect(
      RespostaListaDelta.safeParse({
        itens: [{ id: UUID_1, ativo: true }],
        proximo_cursor: cursor,
        tem_mais: true,
        servidor_em: INSTANTE_2,
      }).success,
    ).toBe(true);

    expect(
      RespostaListaDelta.safeParse({
        itens: [],
        proximo_cursor: null,
        tem_mais: false,
        servidor_em: INSTANTE_2,
      }).success,
    ).toBe(true);

    // tem_mais=true sem cursor ou tem_mais=false com cursor → falha
    expect(
      RespostaListaDelta.safeParse({
        itens: [],
        proximo_cursor: null,
        tem_mais: true,
        servidor_em: INSTANTE_2,
      }).success,
    ).toBe(false);
    expect(
      RespostaListaDelta.safeParse({
        itens: [],
        proximo_cursor: cursor,
        tem_mais: false,
        servidor_em: INSTANTE_2,
      }).success,
    ).toBe(false);

    const schemaTipado = criarRespostaListaDelta(z.object({ id: z.string().uuid(), sku: z.string() }));
    expect(
      schemaTipado.safeParse({
        itens: [{ id: UUID_1, sku: 'BAP-001' }],
        proximo_cursor: null,
        tem_mais: false,
        servidor_em: INSTANTE_2,
      }).success,
    ).toBe(true);
  });
});

describe('RN-INF-22 — Lotes REST (5.000 registros, delta/completo e trava de 30%)', () => {
  const registroBase = {
    external_id: 'PROD-001',
    ativo: true,
    alterado_em: INSTANTE_1,
    payload: { codigo: 'BAP-001' },
  };

  it('RN-INF-22: aceita lote delta sem sessao e lote completo com sessao; rejeita combinações inválidas e > 5.000 registros', () => {
    expect(LIMITE_REGISTROS_LOTE_REST).toBe(5000);

    expect(
      RequisicaoLoteRest.safeParse({
        versao_contrato: 'v1',
        modo: 'delta',
        enviado_em: INSTANTE_2,
        registros: [registroBase],
      }).success,
    ).toBe(true);

    expect(
      RequisicaoLoteRest.safeParse({
        versao_contrato: 'v1',
        entidade: 'produtos',
        modo: 'completo',
        enviado_em: INSTANTE_2,
        sessao: { id: UUID_1, parte: 1, ultimo: true },
        registros: [registroBase],
      }).success,
    ).toBe(true);

    // completo sem sessao → rejeitado
    expect(
      RequisicaoLoteRest.safeParse({
        versao_contrato: 'v1',
        modo: 'completo',
        enviado_em: INSTANTE_2,
        registros: [registroBase],
      }).success,
    ).toBe(false);

    // delta com sessao → rejeitado
    expect(
      RequisicaoLoteRest.safeParse({
        versao_contrato: 'v1',
        modo: 'delta',
        enviado_em: INSTANTE_2,
        sessao: { id: UUID_1, parte: 1, ultimo: true },
        registros: [registroBase],
      }).success,
    ).toBe(false);

    // acima de 5.000 registros → rejeitado
    const excesso = Array.from({ length: LIMITE_REGISTROS_LOTE_REST + 1 }, () => registroBase);
    expect(
      RequisicaoLoteRest.safeParse({
        versao_contrato: 'v1',
        modo: 'delta',
        enviado_em: INSTANTE_2,
        registros: excesso,
      }).success,
    ).toBe(false);
  });

  it('RN-INF-22: LoteAceitoRest, RespostaLoteRest (aguardando_confirmacao) e avaliarTravaInativacao (> 30%)', () => {
    expect(LIMITE_INATIVACAO_PADRAO_PCT).toBe(0.3);
    expect(avaliarTravaInativacao(30, 100)).toEqual({ excede: false, percentual: 0.3 });
    expect(avaliarTravaInativacao(31, 100)).toEqual({ excede: true, percentual: 0.31 });
    expect(avaliarTravaInativacao(0, 0)).toEqual({ excede: false, percentual: 0 });
    expect(() => avaliarTravaInativacao(-1, 10)).toThrow(RangeError);

    expect(
      LoteAceitoRest.safeParse({
        lote_id: UUID_1,
        status: 'recebido',
        recurso: 'produtos',
        modo: 'completo',
        recebidos: 120,
        consulta: `/v1/lotes/${UUID_1}`,
      }).success,
    ).toBe(true);

    expect(
      RespostaLoteRest.safeParse({
        lote_id: UUID_1,
        recurso: 'produtos',
        modo: 'completo',
        status: 'aguardando_confirmacao',
        contagens: {
          recebidas: 100,
          duplicadas_no_lote: 0,
          com_erro: 0,
          novas: 0,
          atualizadas: 100,
          inalteradas: 0,
          obsoletas: 0,
        },
        erros: [],
        avisos: [],
        cursor: null,
        inativacao: {
          situacao: 'aguardando_confirmacao',
          motivo: 'acima_do_limite_30pct',
          candidatos: 45,
          percentual: 0.45,
          expira_em: '2026-12-11T09:57:05.412Z',
          confirmacao_requerida: true,
        },
        inativadas: 0,
        recebido_em: INSTANTE_1,
        concluido_em: INSTANTE_2,
      }).success,
    ).toBe(true);
  });
});

describe('ADR 0027 §3.4 — Envelope de erro padronizado (ErroApiRest)', () => {
  it('aceita códigos técnicos oficiais e códigos de regra de negócio RN-*-NN', () => {
    expect(CODIGOS_ERRO_API_REST).toContain('ESCOPO_INSUFICIENTE');
    expect(CODIGOS_ERRO_API_REST).toContain('MODULO_INATIVO');
    expect(CODIGOS_ERRO_API_REST).toContain('EMPRESA_INATIVA');

    expect(
      ErroApiRest.safeParse({
        codigo: 'ESCOPO_INSUFICIENTE',
        mensagem: 'A chave de API não possui permissão para esta operação.',
        detalhes: { escopo_requerido: 'clientes:escrever' },
        request_id: 'req_0193c9a47b2e70008000',
      }).success,
    ).toBe(true);

    expect(
      ErroApiRest.safeParse({
        codigo: 'RN-CAD-04',
        mensagem: 'CEST é obrigatório para o NCM informado.',
        campos: { cest: 'Informe um CEST vigente compatível com o NCM.' },
        detalhes: { regra: 'RN-CAD-04' },
      }).success,
    ).toBe(true);

    expect(ErroApiRest.safeParse({ codigo: 'erro_invalido', mensagem: 'x' }).success).toBe(false);
    expect(ErroApiRest.safeParse({ codigo: 'VALIDACAO', mensagem: '' }).success).toBe(false);
  });
});

describe('RN-INF-23 — Webhooks: assinatura HMAC-SHA256, anti-replay ±5 min, janela dupla e eventos @v1', () => {
  const CORPO = JSON.stringify({
    id: UUID_1,
    evento: 'pedido.pedido.faturado@v1',
    tenant_codigo: 'NORTE-AP',
    ocorrido_em: INSTANTE_2,
    dados: { id: UUID_2, status: 'faturado' },
  });
  const TS = 1796378225;
  const SEGREDO_NOVO = 'whsec_novo_0123456789abcdef0123456789abcdef';
  const SEGREDO_ANTIGO = 'whsec_antigo_fedcba9876543210fedcba9876543210';

  it('RN-INF-23: assina e verifica cabeçalho t=<ts>,v1=<hex> dentro da janela de ±5 min', () => {
    expect(JANELA_ANTI_REPLAY_WEBHOOK_S).toBe(300);
    expect(BACKOFF_WEBHOOK_SEGUNDOS).toHaveLength(10);

    const assinatura = assinarWebhookHmac({ segredo: SEGREDO_NOVO, timestampS: TS, corpoUtf8: CORPO });
    expect(assinatura).toMatch(/^t=1796378225,v1=[0-9a-f]{64}$/);

    // Dentro da janela (exato, +300s e -300s)
    expect(verificarAssinaturaWebhookHmac({ assinaturaCabecalho: assinatura, segredos: SEGREDO_NOVO, corpoUtf8: CORPO, agoraS: TS })).toEqual({
      ok: true,
      timestampS: TS,
    });
    expect(verificarAssinaturaWebhookHmac({ assinaturaCabecalho: assinatura, segredos: SEGREDO_NOVO, corpoUtf8: CORPO, agoraS: TS + 300 })).toEqual({
      ok: true,
      timestampS: TS,
    });
    expect(verificarAssinaturaWebhookHmac({ assinaturaCabecalho: assinatura, segredos: SEGREDO_NOVO, corpoUtf8: CORPO, agoraS: TS - 300 })).toEqual({
      ok: true,
      timestampS: TS,
    });

    // Fora da janela anti-replay (+301s e -301s)
    expect(verificarAssinaturaWebhookHmac({ assinaturaCabecalho: assinatura, segredos: SEGREDO_NOVO, corpoUtf8: CORPO, agoraS: TS + 301 })).toEqual({
      ok: false,
      motivo: 'timestamp_fora_da_janela',
      timestampS: TS,
    });
    expect(verificarAssinaturaWebhookHmac({ assinaturaCabecalho: assinatura, segredos: SEGREDO_NOVO, corpoUtf8: CORPO, agoraS: TS - 301 })).toEqual({
      ok: false,
      motivo: 'timestamp_fora_da_janela',
      timestampS: TS,
    });

    // Corpo adulterado ou segredo errado → assinatura_invalida
    expect(
      verificarAssinaturaWebhookHmac({ assinaturaCabecalho: assinatura, segredos: SEGREDO_NOVO, corpoUtf8: `${CORPO} `, agoraS: TS }),
    ).toEqual({ ok: false, motivo: 'assinatura_invalida', timestampS: TS });
    expect(
      verificarAssinaturaWebhookHmac({ assinaturaCabecalho: assinatura, segredos: SEGREDO_ANTIGO, corpoUtf8: CORPO, agoraS: TS }),
    ).toEqual({ ok: false, motivo: 'assinatura_invalida', timestampS: TS });
  });

  it('RN-INF-23: rejeita agoraS ou janelaSegundos não-finitos ou negativos para impedir bypass do anti-replay', () => {
    const assinatura = assinarWebhookHmac({ segredo: SEGREDO_NOVO, timestampS: TS, corpoUtf8: CORPO });

    expect(
      verificarAssinaturaWebhookHmac({ assinaturaCabecalho: assinatura, segredos: SEGREDO_NOVO, corpoUtf8: CORPO, agoraS: Number.NaN }),
    ).toEqual({ ok: false, motivo: 'timestamp_fora_da_janela', timestampS: TS });
    expect(
      verificarAssinaturaWebhookHmac({
        assinaturaCabecalho: assinatura,
        segredos: SEGREDO_NOVO,
        corpoUtf8: CORPO,
        agoraS: Number.POSITIVE_INFINITY,
      }),
    ).toEqual({ ok: false, motivo: 'timestamp_fora_da_janela', timestampS: TS });
    expect(
      verificarAssinaturaWebhookHmac({
        assinaturaCabecalho: assinatura,
        segredos: SEGREDO_NOVO,
        corpoUtf8: CORPO,
        agoraS: TS,
        janelaSegundos: Number.NaN,
      }),
    ).toEqual({ ok: false, motivo: 'timestamp_fora_da_janela', timestampS: TS });
    expect(
      verificarAssinaturaWebhookHmac({
        assinaturaCabecalho: assinatura,
        segredos: SEGREDO_NOVO,
        corpoUtf8: CORPO,
        agoraS: TS,
        janelaSegundos: Number.POSITIVE_INFINITY,
      }),
    ).toEqual({ ok: false, motivo: 'timestamp_fora_da_janela', timestampS: TS });
    expect(
      verificarAssinaturaWebhookHmac({
        assinaturaCabecalho: assinatura,
        segredos: SEGREDO_NOVO,
        corpoUtf8: CORPO,
        agoraS: TS,
        janelaSegundos: -1,
      }),
    ).toEqual({ ok: false, motivo: 'timestamp_fora_da_janela', timestampS: TS });
    expect(
      verificarAssinaturaWebhookHmac({
        assinaturaCabecalho: assinatura,
        segredos: SEGREDO_NOVO,
        corpoUtf8: CORPO,
        agoraS: TS,
        janelaSegundos: 0,
      }),
    ).toEqual({ ok: true, timestampS: TS });
  });

  it('RN-INF-23: suporta janela dupla de rotação (múltiplos v1= no cabeçalho e múltiplos segredos no receptor)', () => {
    const assinaturaDupla = assinarWebhookHmac({
      segredo: SEGREDO_NOVO,
      segredoAnterior: SEGREDO_ANTIGO,
      timestampS: TS,
      corpoUtf8: CORPO,
    });
    expect(assinaturaDupla).toMatch(/^t=1796378225,v1=[0-9a-f]{64},v1=[0-9a-f]{64}$/);

    // Receptor ainda no segredo antigo aceita o cabeçalho duplo
    expect(
      verificarAssinaturaWebhookHmac({ assinaturaCabecalho: assinaturaDupla, segredos: SEGREDO_ANTIGO, corpoUtf8: CORPO, agoraS: TS }),
    ).toEqual({ ok: true, timestampS: TS });

    // Receptor já no segredo novo também aceita
    expect(
      verificarAssinaturaWebhookHmac({ assinaturaCabecalho: assinaturaDupla, segredos: SEGREDO_NOVO, corpoUtf8: CORPO, agoraS: TS }),
    ).toEqual({ ok: true, timestampS: TS });

    // Receptor com lista de segredos aceita cabeçalho simples assinado pelo antigo
    const assinaturaAntiga = assinarWebhookHmac({ segredo: SEGREDO_ANTIGO, timestampS: TS, corpoUtf8: CORPO });
    expect(
      verificarAssinaturaWebhookHmac({
        assinaturaCabecalho: assinaturaAntiga,
        segredos: [SEGREDO_NOVO, SEGREDO_ANTIGO],
        corpoUtf8: CORPO,
        agoraS: TS,
      }),
    ).toEqual({ ok: true, timestampS: TS });

    // Cabeçalho malformado e segredo vazio
    expect(verificarAssinaturaWebhookHmac({ assinaturaCabecalho: 't=abc,v1=123', segredos: SEGREDO_NOVO, corpoUtf8: CORPO, agoraS: TS })).toEqual({
      ok: false,
      motivo: 'cabecalho_invalido',
    });
    expect(verificarAssinaturaWebhookHmac({ assinaturaCabecalho: assinaturaAntiga, segredos: [], corpoUtf8: CORPO, agoraS: TS })).toEqual({
      ok: false,
      motivo: 'segredo_ausente',
    });
  });

  it('RN-INF-23: expõe os 6 eventos canônicos @v1, o catálogo completo, normalização @1→@v1 e EnvelopeWebhookRest', () => {
    expect(EVENTOS_WEBHOOK_CANONICOS_V1).toHaveLength(6);
    for (const ev of EVENTOS_WEBHOOK_CANONICOS_V1) {
      expect(ev.endsWith('@v1')).toBe(true);
      expect(EventoWebhookApiRest.safeParse(ev).success).toBe(true);
    }
    expect(EVENTOS_WEBHOOK_API_REST).toHaveLength(19);
    expect(EVENTOS_WEBHOOK_API_REST).toContain('pedido.pedido.retorno_operacional@v1');
    expect(ESCOPOS_POR_EVENTO_WEBHOOK['pedido.pedido.retorno_operacional@v1']).toEqual(['pedidos:webhook']);
    expect(EVENTOS_WEBHOOK_API_REST).not.toContain('cadastros.catalogo_no.alterado@v1');
    for (const ev of EVENTOS_WEBHOOK_API_REST) {
      expect(ev.endsWith('@v1')).toBe(true);
      expect(ESCOPOS_POR_EVENTO_WEBHOOK[ev]).toBeDefined();
      for (const esc of ESCOPOS_POR_EVENTO_WEBHOOK[ev]) {
        expect(EscopoApiRestSchema.safeParse(esc).success).toBe(true);
      }
    }

    expect(normalizarEventoOutboxParaWebhook('cadastros.cliente.alterado@1')).toBe('cadastros.cliente.alterado@v1');
    expect(normalizarEventoOutboxParaWebhook('faturamento.nota.autorizada@1')).toBe('faturamento.nota.autorizada@v1');

    expect(EnvelopeWebhookRest.safeParse(JSON.parse(CORPO)).success).toBe(true);
    expect(
      EnvelopeWebhookRest.safeParse({
        id: UUID_1,
        evento: 'evento.invalido@v1',
        tenant_codigo: 'NORTE-AP',
        ocorrido_em: INSTANTE_2,
        dados: {},
      }).success,
    ).toBe(false);
  });
});

describe('Benchmark Mercos — schemas REST aditivos (api-v1)', () => {
  it('valida fotos-hash, categorias liberadas por cliente, valor mínimo por prazo e estorno reversível de NF', async () => {
    const {
      CategoriasLiberadasClienteRest,
      ConsultaFotosHashResposta,
      EstornoFaturamentoNotaRest,
      ValidacaoValorMinimoPrazoRest,
    } = await import('./api-v1');

    const sha = 'b'.repeat(64);
    const fotosResp = ConsultaFotosHashResposta.parse({
      produto_id: UUID_1,
      hashes_existentes: [sha],
      fotos: [
        {
          produto_id: UUID_1,
          sha256: sha,
          url: 'https://cdn.exemplo.teste/foto.jpg',
          ordem: 1,
          mime_type: 'image/jpeg',
          tamanho_bytes: 20480,
          principal: true,
        },
      ],
    });
    expect(fotosResp.hashes_existentes).toEqual([sha]);

    const cats = CategoriasLiberadasClienteRest.parse({
      cliente_id: UUID_1,
      restringir_categorias: false,
      categorias_liberadas: [],
    });
    expect(cats.restringir_categorias).toBe(false);

    const minimo = ValidacaoValorMinimoPrazoRest.parse({
      condicao_pagamento_id: UUID_1,
      valor_minimo_cents: 100000,
      valor_base_pedido_cents: 80000,
      atingido: false,
      faltam_cents: 20000,
    });
    expect(minimo.faltam_cents).toBe(20000);

    const estorno = EstornoFaturamentoNotaRest.parse({
      pedido_id: UUID_1,
      nota_id: UUID_2,
      nota_numero: 10,
      nota_serie: 1,
      nota_chave: '2'.repeat(44),
      cancelada_em: INSTANTE_2,
      motivo_cancelamento: 'Cancelamento por erro de destinatário',
      status_pedido_anterior: 'faturado',
      status_pedido_resultante: 'aprovado',
      valor_faturado_restante_cents: 0,
      itens_estornados: [
        {
          pedido_item_id: UUID_1,
          sequencia: 1,
          quantidade_estornada_escala4: 20000,
          quantidade_faturada_restante_escala4: 0,
          valor_estornado_cents: 40000,
        },
      ],
    });
    expect(estorno.status_pedido_resultante).toBe('aprovado');
  });
});

