/**
 * Testes puros do gerador determinístico OpenAPI 3.1.0 e dos helpers de contrato da API REST Central
 * (T-0168 Fase 1D, ADR 0027 §§2–8, RF-INF-10, RN-INF-16, RN-INF-18, RN-INF-19, RN-INF-20, RN-INF-24).
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  allowParaRecursoRest,
  decodificarCursorDelta,
  envelopeExclusaoLogicaRest,
  envelopeItemRest,
  envelopeListaDeltaRest,
  ESCOPOS_API_REST_VALIDOS,
  EVENTOS_WEBHOOK_API_REST,
  exigirIdentificadorRest,
  METADADOS_RECURSOS_REST,
  RECURSOS_API_REST,
  RECURSOS_CADASTROS_REST,
} from './api-v1';
import { ErroApi } from './erros';
import { etagOpenApiV1, gerarOpenApiV1, serializarOpenApiV1 } from './openapi-v1';

const HERE = dirname(fileURLToPath(import.meta.url));
const ARTEFATO_OPENAPI = join(HERE, '..', 'openapi', 'v1.openapi.json');

describe('T-0168 Fase 1D — OpenAPI 3.1.0 determinístico (ADR 0027 §8, RF-INF-10, ADR 0035)', () => {
  it('gera OpenAPI 3.1.0 determinístico cobrindo os 12 recursos, 43 escopos, 18 webhooks e esquemas de segurança', () => {
    const doc1 = gerarOpenApiV1();
    const doc2 = gerarOpenApiV1();
    const json1 = serializarOpenApiV1(doc1);
    const json2 = serializarOpenApiV1(doc2);

    expect(doc1.openapi).toBe('3.1.0');
    expect(doc1.jsonSchemaDialect).toBe('https://spec.openapis.org/oas/3.1/dialect/base');
    expect(json1).toBe(json2);
    expect(etagOpenApiV1(json1)).toBe(etagOpenApiV1(json2));
    expect(etagOpenApiV1(json1)).toMatch(/^"sha256-[0-9a-f]{64}"$/);

    // 12 recursos e 43 escopos derivados diretamente de api-v1.ts (sem duplicação)
    expect(Object.keys(doc1['x-macuxi-recursos']).sort()).toEqual([...RECURSOS_API_REST].sort());
    expect(Object.keys(doc1['x-macuxi-recursos'])).toHaveLength(12);
    expect(doc1['x-macuxi-escopos']).toEqual([...ESCOPOS_API_REST_VALIDOS]);
    expect(doc1['x-macuxi-escopos']).toHaveLength(43);

    // Esquemas de segurança obrigatórios: BearerAuth + X-Macuxi-Conector-Id
    expect(doc1.components.securitySchemes).toHaveProperty('BearerAuth');
    expect(doc1.components.securitySchemes).toHaveProperty('ConectorId');
    expect(doc1.components.securitySchemes.ConectorId).toMatchObject({
      type: 'apiKey',
      in: 'header',
      name: 'X-Macuxi-Conector-Id',
    });

    // Idempotency-Key e cabeçalhos de webhook HMAC-SHA256
    expect(doc1.components.parameters).toHaveProperty('IdempotencyKey');
    expect(doc1.components.parameters).toHaveProperty('WebhookId');
    expect(doc1.components.parameters).toHaveProperty('WebhookEvent');
    expect(doc1.components.parameters).toHaveProperty('WebhookTimestamp');
    expect(doc1.components.parameters).toHaveProperty('WebhookSignature');

    // Respostas padrão (401/403/405/409/412/422/429)
    for (const nome of [
      'ErroNaoAutenticado',
      'ErroAcessoNegado',
      'ErroMetodoNaoPermitido',
      'ErroConflito',
      'ErroPrecondicaoFalhou',
      'ErroRegraNegocio',
      'ErroMuitasTentativas',
    ]) {
      expect(doc1.components.responses).toHaveProperty(nome);
    }

    // Todos os 8 recursos de cadastros têm lista/criação, item CRUD e lotes
    for (const r of RECURSOS_CADASTROS_REST) {
      expect(Object.keys(doc1.paths[`/v1/${r}`] ?? {}).sort()).toEqual(['get', 'post']);
      expect(Object.keys(doc1.paths[`/v1/${r}/{id}`] ?? {}).sort()).toEqual(['delete', 'get', 'patch', 'put']);
      expect(Object.keys(doc1.paths[`/v1/${r}/lotes`] ?? {}).sort()).toEqual(['post']);
    }

    // Rotas transversais
    expect(doc1.paths['/v1/lotes/{id}']).toHaveProperty('get');
    expect(doc1.paths['/v1/lotes/{id}/confirmar-inativacao']).toHaveProperty('post');
    expect(doc1.paths['/v1/cursores/{entidade}']).toHaveProperty('get');
    expect(doc1.paths['/v1/sinal']).toHaveProperty('post');
    expect(doc1.paths['/v1/openapi.json']).toHaveProperty('get');
    expect((doc1.paths['/v1/openapi.json'] as { get: { security: unknown[] } }).get.security).toEqual([]);

    // Todos os 19 eventos de webhook (18 assináveis + 1 sintético) publicados na seção OpenAPI 3.1 `webhooks`
    expect(Object.keys(doc1.webhooks).sort()).toEqual([...EVENTOS_WEBHOOK_API_REST].sort());
    expect(Object.keys(doc1.webhooks)).toHaveLength(19);
    expect(doc1.webhooks['pedido.pedido.retorno_operacional@v1']).toBeDefined();
    expect(doc1.webhooks['cadastros.catalogo_no.alterado@v1']).toBeUndefined();
  });

  it('RN-INF-19: /v1/notas-fiscais no OpenAPI 3.1 é estritamente somente leitura (sem POST/PUT/PATCH/DELETE nem lotes)', () => {
    const doc = gerarOpenApiV1();
    expect(Object.keys(doc.paths['/v1/notas-fiscais'] ?? {})).toEqual(['get']);
    expect(Object.keys(doc.paths['/v1/notas-fiscais/{id}'] ?? {})).toEqual(['get']);
    expect(Object.keys(doc.paths['/v1/notas-fiscais/{id}/xml'] ?? {})).toEqual(['get']);
    expect(Object.keys(doc.paths['/v1/notas-fiscais/{id}/danfe'] ?? {})).toEqual(['get']);
    expect(Object.keys(doc.paths['/v1/notas-fiscais/{id}/eventos'] ?? {})).toEqual(['get']);
    expect(doc.paths['/v1/notas-fiscais/lotes']).toBeUndefined();
    expect(METADADOS_RECURSOS_REST['notas-fiscais'].acoesPermitidas).toEqual(['ler', 'webhook']);
    expect(allowParaRecursoRest('notas-fiscais')).toBe('GET, HEAD');
    expect(allowParaRecursoRest('notas-fiscais', true)).toBe('GET, HEAD');
  });

  it('documenta vínculos de notas fiscais e o histórico fiscal nos dois GETs de pedido', () => {
    const doc = gerarOpenApiV1();
    expect(doc.components.schemas.NotaFiscalRest?.properties).toMatchObject({
      cliente_external_id: { type: ['string', 'null'] },
      pedido_external_id: { type: ['string', 'null'] },
      pedido_uuid: { type: ['string', 'null'], format: 'uuid' },
      itens: { items: { properties: { produto_external_id: { type: ['string', 'null'] } } } },
    });
    expect(doc.components.schemas.PedidoConsultaRest?.properties).toMatchObject({
      retornos_fiscais: { type: 'array', items: { anyOf: [
        { properties: { status: { enum: ['faturado_parcial', 'faturado_total'] }, itens_faturados: { type: 'array' } } },
        { properties: { status: { const: 'faturamento_estornado' }, estorno_nota: { type: 'object' } } },
      ] } },
    });
    for (const caminho of ['/v1/pedidos/{id}', '/v1/pedidos/{id}/retorno']) {
      expect(doc.paths[caminho]?.get).toMatchObject({
        responses: { '200': { content: { 'application/json': { schema: { $ref: '#/components/schemas/PedidoConsultaRest' } } } } },
      });
    }
  });

  it('T-0168 Fase 3F / ADR 0035: alinha OpenAPI 3.1 e allowParaRecursoRest às rotas reais (sem /v1/enderecos, /v1/catalogo nem /produtos/{id}/unidades)', () => {
    const doc = gerarOpenApiV1();

    // Rotas aposentadas pela Frente B (0129) e ADR 0035: endereços em /v1/clientes, Caixa Master e arvore_catalogo em /v1/produtos
    expect(doc.paths['/v1/enderecos']).toBeUndefined();
    expect(doc.paths['/v1/enderecos/{id}']).toBeUndefined();
    expect(doc.paths['/v1/enderecos/lotes']).toBeUndefined();
    expect(doc.paths['/v1/catalogo']).toBeUndefined();
    expect(doc.paths['/v1/catalogo/{id}']).toBeUndefined();
    expect(doc.paths['/v1/catalogo/lotes']).toBeUndefined();
    expect(doc.paths['/v1/produtos/{id}/unidades']).toBeUndefined();
    expect(doc.paths['/v1/produtos/{id}/unidades/{unidade_id}']).toBeUndefined();
    expect(doc.components.parameters).not.toHaveProperty('IdUnidadeProduto');
    expect(doc.components.schemas).not.toHaveProperty('CatalogoNoHub');

    // Pedidos: GET, POST, GET/:id, PATCH/:id, DELETE/:id, GET/POST/:id/retorno, POST/:id/cancelar (motivo maxLength 300)
    expect(Object.keys(doc.paths['/v1/pedidos'] ?? {}).sort()).toEqual(['get', 'post']);
    expect(Object.keys(doc.paths['/v1/pedidos/{id}'] ?? {}).sort()).toEqual(['delete', 'get', 'patch']);
    expect(Object.keys(doc.paths['/v1/pedidos/{id}/retorno'] ?? {}).sort()).toEqual(['get', 'post']);
    expect(Object.keys(doc.paths['/v1/pedidos/{id}/cancelar'] ?? {})).toEqual(['post']);
    const schemaCancelar = (
      doc.paths['/v1/pedidos/{id}/cancelar'] as {
        post: { requestBody: { content: { 'application/json': { schema: { properties: { motivo: { maxLength: number } } } } } } };
      }
    ).post.requestBody.content['application/json'].schema;
    expect(schemaCancelar.properties.motivo.maxLength).toBe(300);

    // Pré-cadastros: GET, POST, GET/:id, PATCH/:id, DELETE/:id (sem PUT nem /lotes)
    expect(Object.keys(doc.paths['/v1/pre-cadastros'] ?? {}).sort()).toEqual(['get', 'post']);
    expect(Object.keys(doc.paths['/v1/pre-cadastros/{id}'] ?? {}).sort()).toEqual(['delete', 'get', 'patch']);
    expect(doc.paths['/v1/pre-cadastros/lotes']).toBeUndefined();

    // Títulos: GET, POST, GET/:id, PATCH/:id, DELETE/:id, POST/:id/baixas (sem PUT/:id nem /lotes)
    expect(Object.keys(doc.paths['/v1/titulos'] ?? {}).sort()).toEqual(['get', 'post']);
    expect(Object.keys(doc.paths['/v1/titulos/{id}'] ?? {}).sort()).toEqual(['delete', 'get', 'patch']);
    expect(Object.keys(doc.paths['/v1/titulos/{id}/baixas'] ?? {})).toEqual(['post']);
    expect(doc.paths['/v1/titulos/lotes']).toBeUndefined();
    expect(doc.components.schemas).toHaveProperty('CriarTituloRestEntrada');
    expect(doc.components.schemas).toHaveProperty('AtualizarTituloRestEntrada');
    expect(doc.components.schemas).toHaveProperty('BaixaTituloRestEntrada');

    // Cursores: usa CursorEntidadeRest com recurso e estatisticas
    expect(doc.components.schemas).toHaveProperty('CursorEntidadeRest');
    expect(doc.components.schemas.CursorEntidadeRest?.properties).toHaveProperty('recurso');
    expect(doc.components.schemas.CursorEntidadeRest?.properties).toHaveProperty('estatisticas');

    // Cabeçalho Allow alinhado por recurso (coleção vs item)
    expect(allowParaRecursoRest('titulos', false)).toBe('GET, HEAD, POST');
    expect(allowParaRecursoRest('titulos', true)).toBe('GET, HEAD, PATCH, DELETE');
    expect(allowParaRecursoRest('pedidos', false)).toBe('GET, HEAD, POST');
    expect(allowParaRecursoRest('pedidos', true)).toBe('GET, HEAD, PATCH, DELETE');
    expect(allowParaRecursoRest('pre-cadastros', false)).toBe('GET, HEAD, POST');
    expect(allowParaRecursoRest('pre-cadastros', true)).toBe('GET, HEAD, PATCH, DELETE');
    expect(allowParaRecursoRest('clientes', false)).toBe('GET, HEAD, POST');
    expect(allowParaRecursoRest('clientes', true)).toBe('GET, HEAD, PUT, PATCH, DELETE');
  });

  it('T-0221: expõe x-macuxi-obrigatorio-mvp em recursos, rotas e campos + seção Integração Mínima (Dia 1)', () => {
    const doc = gerarOpenApiV1();
    expect(doc.info.description).toContain('Integração Mínima (Dia 1)');
    expect(doc.info.description).toContain('x-macuxi-obrigatorio-mvp: true');

    // Recursos: 9 MVP (true) vs 3 avançados (false)
    for (const r of RECURSOS_API_REST) {
      const meta = doc['x-macuxi-recursos'][r] as Record<string, unknown>;
      expect(typeof meta['x-macuxi-obrigatorio-mvp']).toBe('boolean');
      expect(meta['x-macuxi-obrigatorio-mvp']).toBe(METADADOS_RECURSOS_REST[r].obrigatorioMvp);
    }
    expect((doc['x-macuxi-recursos'].clientes as Record<string, unknown>)['x-macuxi-obrigatorio-mvp']).toBe(true);
    expect(doc['x-macuxi-recursos'].catalogo).toBeUndefined();
    expect((doc['x-macuxi-recursos']['pre-cadastros'] as Record<string, unknown>)['x-macuxi-obrigatorio-mvp']).toBe(false);
    expect((doc['x-macuxi-recursos']['notas-fiscais'] as Record<string, unknown>)['x-macuxi-obrigatorio-mvp']).toBe(false);

    // Toda operação em paths possui x-macuxi-obrigatorio-mvp booleano
    for (const [, metodos] of Object.entries(doc.paths)) {
      for (const [, op] of Object.entries(metodos)) {
        expect(typeof (op as Record<string, unknown>)['x-macuxi-obrigatorio-mvp']).toBe('boolean');
      }
    }

    // Campos de ClienteHub e ProdutoEntrada têm x-macuxi-obrigatorio-mvp (obrigatórios=true, opcionais=false)
    const propsCliente = doc.components.schemas.ClienteHub?.properties as Record<string, Record<string, unknown>>;
    expect(propsCliente.razao_social?.['x-macuxi-obrigatorio-mvp']).toBe(true);
    expect(propsCliente.razao_social?.maxLength).toBe(160);
    expect(propsCliente.credito_disponivel_cents?.['x-macuxi-obrigatorio-mvp']).toBe(false);
    expect(propsCliente.credito_devolucao_cents?.['x-macuxi-obrigatorio-mvp']).toBe(false);

    const propsProduto = doc.components.schemas.ProdutoEntrada?.properties as Record<string, Record<string, unknown>>;
    expect(propsProduto.nome?.['x-macuxi-obrigatorio-mvp']).toBe(true);
    expect(propsProduto.nome?.maxLength).toBe(200);
    expect(doc.components.schemas.ProdutoEntrada?.['x-macuxi-limites-catalogo']).toEqual({ aplicacao: 20_000, referencias: 32 });
    expect(propsProduto.aplicacao?.maxLength).toBe(40_000);
    expect(propsProduto.referencias?.maxItems).toBe(64);
    expect(propsProduto.marca?.maxLength).toBe(80);
    expect(propsProduto.desconto_maximo_pct?.['x-macuxi-obrigatorio-mvp']).toBe(false);
    expect(propsProduto.etiquetas?.['x-macuxi-obrigatorio-mvp']).toBe(false);

    // Schemas T-0220 presentes
    expect(doc.components.schemas).toHaveProperty('PosicaoOperacionalPedido');
    expect(doc.components.schemas).toHaveProperty('CriticaPedido');
    expect(doc.components.schemas).toHaveProperty('ItemCortadoPedido');
    expect(doc.components.schemas).toHaveProperty('RetornoOperacionalPedidoEntrada');

    // Schemas Fase 2 (T-0222, T-0223, T-0224, T-0225) presentes e aditivos
    expect(doc.components.schemas).toHaveProperty('NotaFiscalItemRest');
    expect(doc.components.schemas).toHaveProperty('SimulacaoImpostosEntrada');
    expect(doc.components.schemas).toHaveProperty('SimulacaoImpostosResposta');
    expect(doc.components.schemas).toHaveProperty('GatilhoFreteCif');
    expect((doc.components.schemas.NotaFiscalRest?.properties as Record<string, unknown>)).toHaveProperty('itens');
    expect((doc.components.schemas.ProdutoEntrada?.properties as Record<string, unknown>)).toHaveProperty('similares');
    expect(propsProduto.arvore_catalogo).toEqual({
      type: ['array', 'null'],
      maxItems: 8,
      items: { type: 'string', minLength: 1, maxLength: 120 },
      'x-macuxi-obrigatorio-mvp': false,
    });
    expect((doc.components.schemas.EstoqueHub?.properties as Record<string, unknown>)).toHaveProperty('previsao_chegada_em');
    const propsFilial = doc.components.schemas.FilialEntrada?.properties as Record<string, Record<string, unknown>>;
    expect(propsFilial).toHaveProperty('minimo_cif_cents');
    expect(propsFilial).toHaveProperty('codigo');
    expect(propsFilial.codigo).toMatchObject({ type: 'string', minLength: 1, maxLength: 20, 'x-macuxi-obrigatorio-mvp': true });
    const getFilialItemSchema = (
      doc.paths['/v1/filiais/{id}']?.get as {
        responses: { '200': { content: { 'application/json': { schema: { $ref: string } } } } };
      }
    ).responses['200'].content['application/json'].schema;
    expect(getFilialItemSchema.$ref).toBe('#/components/schemas/FilialEntrada');
    const getFilialListaSchema = (
      doc.paths['/v1/filiais']?.get as {
        responses: {
          '200': {
            content: {
              'application/json': {
                schema: {
                  allOf: Array<{ $ref?: string; properties?: { itens?: { items?: { $ref?: string } } } }>;
                };
              };
            };
          };
        };
      }
    ).responses['200'].content['application/json'].schema;
    expect(getFilialListaSchema.allOf).toEqual(
      expect.arrayContaining([
        { $ref: '#/components/schemas/RespostaListaDelta' },
        expect.objectContaining({
          properties: {
            itens: {
              type: 'array',
              items: { $ref: '#/components/schemas/FilialEntrada' },
            },
          },
        }),
      ]),
    );

    // Rotas e filtros Fase 2 (T-0222, T-0224)
    const simularOp = doc.paths['/v1/pedidos/simular-impostos']?.post as Record<string, unknown> | undefined;
    expect(simularOp?.operationId).toBe('simular_impostos_pedido');
    expect(simularOp?.['x-macuxi-escopo']).toBe('pedidos:ler');
    expect(simularOp?.['x-macuxi-obrigatorio-mvp']).toBe(false);

    const paramsNotas = ((doc.paths['/v1/notas-fiscais']?.get as Record<string, unknown>)?.parameters as Array<Record<string, unknown>>) ?? [];
    const nomesParamsNotas = paramsNotas.map((p) => p.name).filter(Boolean);
    expect(nomesParamsNotas).toEqual(expect.arrayContaining(['emitida_desde', 'dias', 'incluir_itens']));
  });

  it('paridade byte-a-byte com o artefato versionado packages/platform-sdk/openapi/v1.openapi.json (trava anti-drift)', () => {
    const artefato = readFileSync(ARTEFATO_OPENAPI, 'utf8');
    const gerado = serializarOpenApiV1(gerarOpenApiV1());
    expect(artefato).toBe(gerado);
  });
});

describe('T-0168 Fase 1D — Helpers puros de envelopes e :id (RN-INF-18, RN-INF-20, RN-INF-24)', () => {
  it('RN-INF-24: exigirIdentificadorRest usa jaDecodificado=true por padrão, separa UUID de ext: e nunca ecoa valor inválido', () => {
    const uuid = '0193C9A4-7B2E-7000-8000-1A2B3C4D5E6F';
    expect(exigirIdentificadorRest(uuid)).toEqual({ tipo: 'uuid', id: uuid.toLowerCase() });
    // Com jaDecodificado=true (padrão para req.params.id do Fastify), "%25" não sofre double-decoding
    expect(exigirIdentificadorRest('ext:SKU/1020%25')).toEqual({ tipo: 'external_id', externalId: 'SKU/1020%25' });
    // UUID com prefixo ext: resolve como external_id (caso do Macuxi FDV)
    expect(exigirIdentificadorRest(`ext:${uuid}`)).toEqual({ tipo: 'external_id', externalId: uuid });

    try {
      exigirIdentificadorRest('CLI-SEGREDO-999');
      expect.unreachable('deveria lançar 400 VALIDACAO');
    } catch (e) {
      expect(e).toBeInstanceOf(ErroApi);
      const err = e as ErroApi;
      expect([err.status, err.codigo]).toEqual([400, 'VALIDACAO']);
      expect(JSON.stringify(err.campos)).not.toContain('CLI-SEGREDO-999');
    }
  });

  it('RN-INF-20 / ADR 0027 §4: envelopeListaDeltaRest gera proximo_cursor opaco quando tem_mais=true e null no fim', () => {
    const id1 = '0193c9a4-7b2e-7000-8000-1a2b3c4d5e01';
    const id2 = '0193c9a4-7b2e-7000-8000-1a2b3c4d5e02';
    const id3 = '0193c9a4-7b2e-7000-8000-1a2b3c4d5e03';
    const servidor = new Date('2026-12-04T12:00:00.500Z');

    const pagina1 = envelopeListaDeltaRest({
      itens: [
        { id: id1, updated_at: '2026-12-04T10:00:00.000Z', nome: 'A' },
        { id: id2, updated_at: '2026-12-04T10:05:00.000Z', nome: 'B' },
        { id: id3, updated_at: '2026-12-04T10:10:00.000Z', nome: 'C' },
      ],
      limite: 2,
      servidorEm: servidor,
    });
    expect(pagina1.status).toBe(200);
    const corpo1 = pagina1.corpo as { itens: unknown[]; proximo_cursor: string | null; tem_mais: boolean; servidor_em: string };
    expect(corpo1.itens).toHaveLength(2);
    expect(corpo1.tem_mais).toBe(true);
    expect(corpo1.servidor_em).toBe('2026-12-04T12:00:00.500Z');
    expect(decodificarCursorDelta(corpo1.proximo_cursor!)).toEqual({
      updated_at: '2026-12-04T10:05:00.000Z',
      id: id2,
    });

    const ultima = envelopeListaDeltaRest({
      itens: [{ id: id3, updated_at: '2026-12-04T10:10:00.000Z', nome: 'C' }],
      limite: 2,
      servidorEm: servidor,
    });
    expect(ultima.corpo).toEqual({
      itens: [{ id: id3, updated_at: '2026-12-04T10:10:00.000Z', nome: 'C' }],
      proximo_cursor: null,
      tem_mais: false,
      servidor_em: '2026-12-04T12:00:00.500Z',
    });
  });

  it('RN-INF-18 / ADR 0027 §3.3: envelopeItemRest e envelopeExclusaoLogicaRest respeitam Location e Prefer: return=minimal', () => {
    const criado = envelopeItemRest({ id: '0193c9a4-7b2e-7000-8000-1a2b3c4d5e01' }, { status: 201, location: '/v1/clientes/0193c9a4-7b2e-7000-8000-1a2b3c4d5e01' });
    expect(criado).toEqual({
      status: 201,
      corpo: { id: '0193c9a4-7b2e-7000-8000-1a2b3c4d5e01' },
      cabecalhos: { location: '/v1/clientes/0193c9a4-7b2e-7000-8000-1a2b3c4d5e01' },
    });

    const del200 = envelopeExclusaoLogicaRest({
      id: '0193c9a4-7b2e-7000-8000-1a2b3c4d5e01',
      external_id: 'CLI-1',
      deleted_at: new Date('2026-12-04T12:30:00.000Z'),
    });
    expect(del200).toEqual({
      status: 200,
      corpo: {
        id: '0193c9a4-7b2e-7000-8000-1a2b3c4d5e01',
        external_id: 'CLI-1',
        deleted_at: '2026-12-04T12:30:00.000Z',
      },
    });

    const del204 = envelopeExclusaoLogicaRest(
      { id: '0193c9a4-7b2e-7000-8000-1a2b3c4d5e01', external_id: 'CLI-1', deleted_at: '2026-12-04T12:30:00.000Z' },
      'return=minimal',
    );
    expect(del204).toEqual({ status: 204 });
  });
});
