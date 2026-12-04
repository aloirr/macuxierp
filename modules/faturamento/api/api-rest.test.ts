/**
 * Testes unitários das rotas REST v1 do módulo faturamento (`/v1/titulos` e `/v1/notas-fiscais`, T-0168 Fase 3B, ADR 0027):
 * valida registro de escopos/idempotência, envelopes delta, RN-INF-19 (`405 METODO_NAO_PERMITIDO` + `Allow: GET, HEAD` em
 * todas as escritas de `/v1/notas-fiscais`), RN-INF-24 (UUID vs `ext:`), RN-INF-18 (`Prefer: return=minimal`) e contratos Zod.
 */
import {
  autorizarAcessoApiRest,
  ErroApi,
  type ContextoApiRest,
  type RotaApiRest,
} from '@macuxierp/platform-sdk';
import { describe, expect, it } from 'vitest';
import { criarRotasApiRest, rotasApiRest } from './api-rest';
import type { RepositorioApiRestFaturamento } from './sql-api-rest';

const TENANT_ID = '0193c9a4-7b2e-7000-8000-000000000001';
const CRED_ID = '0193c9a4-7b2e-7000-8000-000000000002';
const TITULO_ID = '0193c9a4-7b2e-7000-8000-000000000010';
const NOTA_ID = '0193c9a4-7b2e-7000-8000-000000000020';
const FILIAL_ID = '0193c9a4-7b2e-7000-8000-000000000030';
const CLIENTE_ID = '0193c9a4-7b2e-7000-8000-000000000040';
const PEDIDO_ID = '0193c9a4-7b2e-7000-8000-000000000050';

function contextoFake(): ContextoApiRest {
  return {
    credencial: {
      tenant_id: TENANT_ID,
      credencial_id: CRED_ID,
      conector_id: 'teste-rest',
      escopos: ['titulos:ler', 'titulos:escrever', 'notas-fiscais:ler'],
    },
    tx: { consultar: async () => [] },
    request_id: 'req-teste-rest-f3b',
    agora: new Date('2026-12-04T15:00:00.000Z'),
    fuso: 'America/Manaus',
    ip_origem: '127.0.0.0/24',
    publicar: async (e) => ({
      id: '0193c9a4-7b2e-7000-8000-000000000099',
      nome: e.nome,
      tenant_id: TENANT_ID,
      agregado_id: e.agregado_id,
      versao: 1,
      ator: CRED_ID,
      request_id: 'req-teste-rest-f3b',
      ocorrido_em: '2026-12-04T15:00:00.000Z',
      payload: e.payload,
    }),
    auditar: async () => undefined,
    enfileirar: async () => ({ id: '0193c9a4-7b2e-7000-8000-000000000098' }),
  };
}

function repoFake(sobrepor: Partial<RepositorioApiRestFaturamento> = {}): RepositorioApiRestFaturamento {
  const tituloPadrao = {
    id: TITULO_ID,
    external_id: 'TIT-EXT-1',
    ativo: true,
    nota_id: NOTA_ID,
    filial_id: FILIAL_ID,
    cliente_id: CLIENTE_ID,
    ambiente: 'producao' as const,
    conta_como_real: false,
    parcela: 1,
    total_parcelas: 1,
    vencimento: '2026-12-30',
    valor_cents: 25000,
    saldo_cents: 25000,
    status: 'aberto' as const,
    created_at: '2026-12-04T10:00:00.000Z',
    updated_at: '2026-12-04T10:00:00.000Z',
    deleted_at: null,
  };
  const notaPadrao = {
    id: NOTA_ID,
    external_id: 'NF-EXT-1',
    ativo: true,
    pedido_id: PEDIDO_ID,
    filial_id: FILIAL_ID,
    cliente_id: CLIENTE_ID,
    modelo: 55,
    serie: 1,
    numero: 101,
    chave: '13261211222333000181550010000001011000000017',
    status: 'autorizada' as const,
    ambiente: 'producao' as const,
    conta_como_real: false,
    tipo_emissao: 1 as const,
    natureza_operacao: 'VENDA DE MERCADORIA',
    protocolo: '113260000000101',
    c_stat: 100,
    x_motivo: 'Autorizado o uso da NF-e',
    valor_total_cents: 25000,
    produtos_cents: 25000,
    desconto_cents: 0,
    frete_cents: 0,
    seguro_cents: 0,
    outras_cents: 0,
    icms_cents: 4500,
    icms_st_cents: 0,
    ipi_cents: 0,
    pis_cents: 413,
    cofins_cents: 1900,
    emitida_em: '2026-12-04T10:00:00.000Z',
    autorizada_em: '2026-12-04T10:01:00.000Z',
    cancelada_em: null,
    created_at: '2026-12-04T10:00:00.000Z',
    updated_at: '2026-12-04T10:01:00.000Z',
    deleted_at: null,
  };
  return {
    listarTitulosDelta: async () => [tituloPadrao],
    obterTitulo: async (_tx, id) => {
      if (id.tipo === 'uuid' && id.id === TITULO_ID) return tituloPadrao;
      if (id.tipo === 'external_id' && id.externalId === 'TIT-EXT-1') return tituloPadrao;
      return null;
    },
    obterTituloPorNotaEParcela: async () => null,
    baixasDoTitulo: async () => [],
    obterBaixaPorExternalId: async () => null,
    inserirTitulo: async () => tituloPadrao,
    atualizarVencimentoTitulo: async (_tx, _id, vencimento) => ({ ...tituloPadrao, vencimento }),
    cancelarTitulo: async () => ({
      ...tituloPadrao,
      status: 'cancelado',
      ativo: false,
      updated_at: '2026-12-04T15:00:00.000Z',
      deleted_at: '2026-12-04T15:00:00.000Z',
    }),
    registrarBaixa: async (_tx, tituloId, b) => ({
      id: '0193c9a4-7b2e-7000-8000-000000000088',
      external_id: b.external_id,
      titulo_id: tituloId,
      valor_cents: b.valor_centavos,
      forma: b.forma,
      baixado_em: b.baixado_em.toISOString(),
      estornada_em: null,
      created_at: '2026-12-04T15:00:00.000Z',
      updated_at: '2026-12-04T15:00:00.000Z',
    }),
    lerNotaParaTitulo: async () => ({
      id: NOTA_ID,
      pedido_id: PEDIDO_ID,
      filial_id: FILIAL_ID,
      cliente_id: CLIENTE_ID,
      ambiente: 'producao',
      serie: 1,
      numero: 101,
      total_centavos: 25000,
      emitida_em: '2026-12-04T10:00:00.000Z',
      status: 'autorizada',
      conta_como_real: false,
    }),
    listarNotasDelta: async () => [notaPadrao],
    obterNota: async (_tx, id) => {
      if (id.tipo === 'uuid' && id.id === NOTA_ID) return notaPadrao;
      if (id.tipo === 'external_id' && id.externalId === 'NF-EXT-1') return notaPadrao;
      return null;
    },
    obterNotaParaDanfe: async () => ({
      id: NOTA_ID,
      filial_id: FILIAL_ID,
      chave: notaPadrao.chave,
      status: 'autorizada',
      tipo_emissao: 1,
      epec_protocolo: null,
      epec_autorizada_em: null,
    }),
    itensDaNota: async () => [],
    eventosDaNota: async () => [],
    lerXmlAutorizado: async () => ({ xml: '<nfeProc/>', chave_acesso: notaPadrao.chave }),
    lerUltimoXmlAssinado: async () => null,
    ...sobrepor,
  };
}

function acharRota(rotas: readonly RotaApiRest[], metodo: string, caminho: string): RotaApiRest {
  const r = rotas.find((x) => x.metodo === metodo && x.caminho === caminho);
  if (!r) throw new Error(`Rota não encontrada: ${metodo} ${caminho}`);
  return r;
}

describe('api/api-rest — rotas REST v1 de títulos e notas fiscais (T-0168 Fase 3B)', () => {
  it('declara todas as rotas obrigatórias de /titulos e /notas-fiscais com recursos, ações e idempotência corretos', () => {
    const espera: [string, string, string, string, string | undefined][] = [
      ['GET', '/titulos', 'titulos', 'ler', undefined],
      ['POST', '/titulos', 'titulos', 'escrever', 'obrigatoria'],
      ['POST', '/titulos/lotes', 'titulos', 'lote', undefined],
      ['GET', '/titulos/:id', 'titulos', 'ler', undefined],
      ['PATCH', '/titulos/:id', 'titulos', 'escrever', 'opcional'],
      ['POST', '/titulos/:id/baixas', 'titulos', 'escrever', 'obrigatoria'],
      ['DELETE', '/titulos/:id', 'titulos', 'escrever', undefined],
      ['GET', '/notas-fiscais', 'notas-fiscais', 'ler', undefined],
      ['POST', '/notas-fiscais', 'notas-fiscais', 'escrever', undefined],
      ['POST', '/notas-fiscais/lotes', 'notas-fiscais', 'lote', undefined],
      ['GET', '/notas-fiscais/:id', 'notas-fiscais', 'ler', undefined],
      ['GET', '/notas-fiscais/:id/eventos', 'notas-fiscais', 'ler', undefined],
      ['GET', '/notas-fiscais/:id/xml', 'notas-fiscais', 'ler', undefined],
      ['GET', '/notas-fiscais/:id/danfe', 'notas-fiscais', 'ler', undefined],
      ['PUT', '/notas-fiscais/:id', 'notas-fiscais', 'escrever', undefined],
      ['PATCH', '/notas-fiscais/:id', 'notas-fiscais', 'escrever', undefined],
      ['DELETE', '/notas-fiscais/:id', 'notas-fiscais', 'escrever', undefined],
    ];
    for (const [metodo, caminho, recurso, acao, idempotencia] of espera) {
      const r = acharRota(rotasApiRest, metodo, caminho);
      expect(r.recurso).toBe(recurso);
      expect(r.acao).toBe(acao);
      expect(r.idempotencia).toBe(idempotencia);
    }
  });

  it('RN-INF-19: todas as rotas de escrita em /v1/notas-fiscais devolvem 405 METODO_NAO_PERMITIDO com Allow: GET, HEAD (no middleware e no handler)', async () => {
    const rotas = criarRotasApiRest({ repo: repoFake() });
    const ctx = contextoFake();
    const proibidas: [string, string, 'escrever' | 'lote'][] = [
      ['POST', '/notas-fiscais', 'escrever'],
      ['PUT', '/notas-fiscais/:id', 'escrever'],
      ['PATCH', '/notas-fiscais/:id', 'escrever'],
      ['DELETE', '/notas-fiscais/:id', 'escrever'],
      ['POST', '/notas-fiscais/lotes', 'lote'],
    ];

    for (const [metodo, caminho, acao] of proibidas) {
      const rota = acharRota(rotas, metodo, caminho);
      // 1. Checagem via autorizarAcessoApiRest (mesma função usada pelo middleware da apps/api)
      const aut = autorizarAcessoApiRest({
        situacaoEmpresa: 'ativo',
        modulosLicenciados: ['faturamento'],
        escopos: ['notas-fiscais:ler', 'notas-fiscais:escrever', 'notas-fiscais:lote'],
        recurso: rota.recurso!,
        acao: rota.acao!,
      });
      expect(aut).toEqual({
        ok: false,
        status: 405,
        codigo: 'METODO_NAO_PERMITIDO',
        recurso: 'notas-fiscais',
        acao,
      });

      // 2. Defesa em profundidade no próprio executar da rota
      await expect(
        rota.executar(ctx, {
          corpo: undefined,
          consulta: undefined,
          params: caminho.includes(':id') ? { id: NOTA_ID } : {},
          cabecalhos: {},
          arquivos: {},
          todosArquivos: {},
        }),
      ).rejects.toMatchObject({
        status: 405,
        codigo: 'METODO_NAO_PERMITIDO',
        detalhes: { recurso: 'notas-fiscais', acao, allow: 'GET, HEAD' },
      });
    }
  });

  it('RN-INF-24: desambigua UUID vs ext:<external_id> sem fallback silencioso e recusa formato inválido com 400 VALIDACAO', async () => {
    const rotas = criarRotasApiRest({ repo: repoFake() });
    const ctx = contextoFake();
    const getTitulo = acharRota(rotas, 'GET', '/titulos/:id');
    const getNota = acharRota(rotas, 'GET', '/notas-fiscais/:id');

    const rUuid = await getTitulo.executar(ctx, {
      corpo: undefined,
      consulta: undefined,
      params: { id: TITULO_ID },
      cabecalhos: {},
      arquivos: {},
      todosArquivos: {},
    });
    expect(rUuid.status).toBe(200);
    expect((rUuid.corpo as { id: string }).id).toBe(TITULO_ID);

    const rExt = await getNota.executar(ctx, {
      corpo: undefined,
      consulta: undefined,
      params: { id: 'ext:NF-EXT-1' },
      cabecalhos: {},
      arquivos: {},
      todosArquivos: {},
    });
    expect(rExt.status).toBe(200);
    expect((rExt.corpo as { external_id: string }).external_id).toBe('NF-EXT-1');

    // Sem prefixo ext: e não sendo UUID -> 400 VALIDACAO
    await expect(
      getTitulo.executar(ctx, {
        corpo: undefined,
        consulta: undefined,
        params: { id: 'TIT-EXT-1' },
        cabecalhos: {},
        arquivos: {},
        todosArquivos: {},
      }),
    ).rejects.toBeInstanceOf(ErroApi);
    await expect(
      getTitulo.executar(ctx, {
        corpo: undefined,
        consulta: undefined,
        params: { id: 'TIT-EXT-1' },
        cabecalhos: {},
        arquivos: {},
        todosArquivos: {},
      }),
    ).rejects.toMatchObject({ status: 400, codigo: 'VALIDACAO' });
  });

  it('RN-INF-18: DELETE /titulos/:id devolve 200 com deleted_at e 204 com Prefer: return=minimal', async () => {
    const rotas = criarRotasApiRest({ repo: repoFake() });
    const ctx = contextoFake();
    const del = acharRota(rotas, 'DELETE', '/titulos/:id');

    const r200 = await del.executar(ctx, {
      corpo: undefined,
      consulta: undefined,
      params: { id: TITULO_ID },
      cabecalhos: {},
      arquivos: {},
      todosArquivos: {},
    });
    expect(r200.status).toBe(200);
    expect(r200.corpo).toEqual({
      id: TITULO_ID,
      external_id: 'TIT-EXT-1',
      deleted_at: '2026-12-04T15:00:00.000Z',
    });

    const r204 = await del.executar(ctx, {
      corpo: undefined,
      consulta: undefined,
      params: { id: TITULO_ID },
      cabecalhos: { prefer: 'return=minimal' },
      arquivos: {},
      todosArquivos: {},
    });
    expect(r204.status).toBe(204);
    expect(r204.corpo).toBeUndefined();
  });

  it('RN-INF-19 / RN-FAT-03: GET /notas-fiscais/:id/xml devolve XML autorizado com Cache-Control: no-store e recusa nota sem guarda', async () => {
    const rotas = criarRotasApiRest({ repo: repoFake() });
    const ctx = contextoFake();
    const getXml = acharRota(rotas, 'GET', '/notas-fiscais/:id/xml');

    const ok = await getXml.executar(ctx, {
      corpo: undefined,
      consulta: undefined,
      params: { id: NOTA_ID },
      cabecalhos: {},
      arquivos: {},
      todosArquivos: {},
    });
    expect(ok.status).toBe(200);
    expect(ok.corpo).toBe('<nfeProc/>');
    expect(ok.cabecalhos?.['content-type']).toBe('application/xml; charset=utf-8');
    expect(ok.cabecalhos?.['cache-control']).toBe('no-store');

    const rotasPendente = criarRotasApiRest({
      repo: repoFake({
        obterNota: async () => ({
          ...(await repoFake().obterNota({ consultar: async () => [] }, { tipo: 'uuid', id: NOTA_ID }))!,
          status: 'autorizada_guarda_pendente',
        }),
      }),
    });
    await expect(
      acharRota(rotasPendente, 'GET', '/notas-fiscais/:id/xml').executar(ctx, {
        corpo: undefined,
        consulta: undefined,
        params: { id: NOTA_ID },
        cabecalhos: {},
        arquivos: {},
        todosArquivos: {},
      }),
    ).rejects.toMatchObject({ status: 422, codigo: 'RN-FAT-03' });
  });
});
