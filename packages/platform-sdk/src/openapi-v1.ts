/**
 * Gerador determinístico da especificação OpenAPI 3.1.0 da API REST Central (`/v1/openapi.json`, ADR 0027 §8,
 * RF-INF-10, RN-INF-15 a RN-INF-25).
 *
 * Fonte única da verdade: deriva recursos, escopos, schemas, cabeçalhos, códigos de erro e eventos de webhook
 * diretamente de `./api-v1`, `./hub-v1`, `./entrada` e `./idempotencia` — sem duplicar listas.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  BACKOFF_WEBHOOK_SEGUNDOS,
  CABECALHOS_API_REST,
  CategoriasLiberadasClienteRest,
  CODIGOS_ERRO_API_REST,
  ConsultaFotosHashResposta,
  CriticaPedido,
  EnvelopeWebhookRest,
  ErroApiRest,
  ESCOPOS_API_REST_VALIDOS,
  ESCOPOS_POR_EVENTO_WEBHOOK,
  EstadoLoteRest,
  EstornoFaturamentoNotaRest,
  EVENTOS_WEBHOOK_API_REST,
  FotoProdutoHashRest,
  GatilhoFreteCif,
  InativacaoLoteRest,
  ItemCortadoPedido,
  ItemEstornoFaturamentoRest,
  JANELA_ANTI_REPLAY_WEBHOOK_S,
  JANELA_CONFIRMACAO_INATIVACAO_DIAS,
  JANELA_ROTACAO_SEGREDO_WEBHOOK_H,
  LIMITE_DESCOMPRESSAO_REST_BYTES,
  LIMITE_INATIVACAO_PADRAO_PCT,
  LIMITE_LISTA_DELTA_MAX,
  LIMITE_LISTA_DELTA_MIN,
  LIMITE_LISTA_DELTA_PADRAO,
  LIMITE_REGISTROS_LOTE_REST,
  LoteAceitoRest,
  MAX_TENTATIVAS_WEBHOOK,
  METADADOS_RECURSOS_REST,
  NotaFiscalItemRest,
  PosicaoOperacionalPedido,
  PREFIXO_API_REST,
  QueryListaDelta,
  RecursoApiRest,
  RECURSOS_API_REST,
  RECURSOS_CADASTROS_REST,
  RECURSOS_OBRIGATORIOS_MVP,
  RequisicaoLoteRest,
  RespostaListaDelta,
  RespostaLoteRest,
  RetornoFiscalPedidoRest,
  RetornoOperacionalPedidoEntrada,
  SimulacaoImpostosEntrada,
  SimulacaoImpostosResposta,
  ValidacaoValorMinimoPrazoRest,
  type EscopoApiRest,
  type EventoWebhookApiRest,
} from './api-v1';
import { LIMITES_CATALOGO_ERP } from './catalogo-produto';
import { PAYLOADS_ENTRADA } from './entrada';
import { CorpoSinal, CursorEntidade, Instante, RespostaSinal } from './hub-v1';
import { PADRAO_CHAVE_IDEMPOTENCIA, VALIDADE_IDEMPOTENCIA_MS } from './idempotencia';

export type JsonSchemaObjeto = Record<string, unknown>;

export interface DocumentoOpenApiV1 {
  readonly openapi: '3.1.0';
  readonly jsonSchemaDialect: 'https://spec.openapis.org/oas/3.1/dialect/base';
  readonly info: {
    readonly title: string;
    readonly version: string;
    readonly summary: string;
    readonly description: string;
  };
  readonly servers: readonly { readonly url: string; readonly description: string }[];
  readonly security: readonly Record<string, readonly string[]>[];
  readonly tags: readonly { readonly name: string; readonly description: string }[];
  readonly paths: Readonly<Record<string, Record<string, unknown>>>;
  readonly webhooks: Readonly<Record<string, Record<string, unknown>>>;
  readonly components: {
    readonly securitySchemes: Readonly<Record<string, Record<string, unknown>>>;
    readonly parameters: Readonly<Record<string, Record<string, unknown>>>;
    readonly headers: Readonly<Record<string, Record<string, unknown>>>;
    readonly responses: Readonly<Record<string, Record<string, unknown>>>;
    readonly schemas: Readonly<Record<string, JsonSchemaObjeto>>;
  };
  readonly 'x-macuxi-recursos': Readonly<Record<string, Record<string, unknown>>>;
  readonly 'x-macuxi-escopos': readonly EscopoApiRest[];
}

export interface OpcoesOpenApiV1 {
  readonly versaoApi?: string;
  readonly servidorUrl?: string;
}

const SERVIDOR_PADRAO_OPENAPI = 'https://erp.macuxifdv.com.br';
const VERSAO_PADRAO_OPENAPI = '1.0.0';

const EVENTOS_THIN_EVENT = new Set<EventoWebhookApiRest>([
  'cadastros.cliente.alterado@v1',
  'cadastros.pre_cadastro.decidido@v1',
]);

/** Ordena chaves de objetos recursivamente para garantir serialização 100% determinística (ADR 0027 §8). */
export function ordenarChavesProfundo<T>(valor: T): T {
  if (Array.isArray(valor)) {
    return valor.map((item) => ordenarChavesProfundo(item)) as unknown as T;
  }
  if (valor !== null && typeof valor === 'object') {
    const entrada = valor as Record<string, unknown>;
    const ordenado: Record<string, unknown> = {};
    for (const chave of Object.keys(entrada).sort()) {
      const v = entrada[chave];
      if (v !== undefined) {
        ordenado[chave] = ordenarChavesProfundo(v);
      }
    }
    return ordenado as T;
  }
  return valor;
}

function tipoJsonSchemaComNulo(schema: JsonSchemaObjeto): JsonSchemaObjeto {
  if (typeof schema.type === 'string') {
    return { ...schema, type: [schema.type, 'null'] };
  }
  if (Array.isArray(schema.type)) {
    return schema.type.includes('null') ? schema : { ...schema, type: [...schema.type, 'null'] };
  }
  if (Array.isArray(schema.anyOf)) {
    return { ...schema, anyOf: [...schema.anyOf, { type: 'null' }] };
  }
  return { anyOf: [schema, { type: 'null' }] };
}

/**
 * Converte um schema Zod v3 (`zod@^3.25.76`) em JSON Schema 2020-12 (OpenAPI 3.1.0) de forma pura e determinística.
 * Projetado para substituir transparentemente por `z.toJSONSchema()` na futura migração para Zod v4 (ADR 0027 §8).
 */
export function zodParaJsonSchema(schema: z.ZodTypeAny): JsonSchemaObjeto {
  const def = schema._def as Record<string, unknown>;
  const tipo = String(def.typeName ?? '');
  const descricao = typeof def.description === 'string' ? def.description : undefined;
  const comDescricao = (s: JsonSchemaObjeto): JsonSchemaObjeto => (descricao ? { ...s, description: descricao } : s);

  switch (tipo) {
    case 'ZodOptional':
      return comDescricao(zodParaJsonSchema(def.innerType as z.ZodTypeAny));
    case 'ZodDefault': {
      const inner = zodParaJsonSchema(def.innerType as z.ZodTypeAny);
      const padrao = typeof def.defaultValue === 'function' ? (def.defaultValue as () => unknown)() : undefined;
      return comDescricao(padrao !== undefined ? { ...inner, default: padrao } : inner);
    }
    case 'ZodNullable':
      return comDescricao(tipoJsonSchemaComNulo(zodParaJsonSchema(def.innerType as z.ZodTypeAny)));
    case 'ZodEffects':
      return comDescricao(zodParaJsonSchema(def.schema as z.ZodTypeAny));
    case 'ZodPipeline':
      return comDescricao(zodParaJsonSchema(def.out as z.ZodTypeAny));
    case 'ZodReadonly':
    case 'ZodBranded':
    case 'ZodCatch':
      return comDescricao(zodParaJsonSchema(def.innerType as z.ZodTypeAny));
    case 'ZodString': {
      const out: JsonSchemaObjeto = { type: 'string' };
      const checks = Array.isArray(def.checks) ? (def.checks as Record<string, unknown>[]) : [];
      for (const c of checks) {
        if (c.kind === 'min' && typeof c.value === 'number') out.minLength = c.value;
        else if (c.kind === 'max' && typeof c.value === 'number') out.maxLength = c.value;
        else if (c.kind === 'length' && typeof c.value === 'number') {
          out.minLength = c.value;
          out.maxLength = c.value;
        } else if (c.kind === 'regex' && c.regex instanceof RegExp) {
          out.pattern = c.regex.source;
        } else if (c.kind === 'uuid') {
          out.format = 'uuid';
        } else if (c.kind === 'email') {
          out.format = 'email';
        } else if (c.kind === 'url') {
          out.format = 'uri';
        } else if (c.kind === 'datetime') {
          out.format = 'date-time';
        }
      }
      return comDescricao(out);
    }
    case 'ZodNumber': {
      const out: JsonSchemaObjeto = { type: 'number' };
      const checks = Array.isArray(def.checks) ? (def.checks as Record<string, unknown>[]) : [];
      for (const c of checks) {
        if (c.kind === 'int') out.type = 'integer';
        else if (c.kind === 'min' && typeof c.value === 'number') {
          if (c.inclusive === false) out.exclusiveMinimum = c.value;
          else out.minimum = c.value;
        } else if (c.kind === 'max' && typeof c.value === 'number') {
          if (c.inclusive === false) out.exclusiveMaximum = c.value;
          else out.maximum = c.value;
        }
      }
      return comDescricao(out);
    }
    case 'ZodBoolean':
      return comDescricao({ type: 'boolean' });
    case 'ZodNull':
      return comDescricao({ type: 'null' });
    case 'ZodLiteral': {
      const v = def.value;
      const t = v === null ? 'null' : typeof v;
      return comDescricao({ type: t, const: v });
    }
    case 'ZodEnum':
      return comDescricao({ type: 'string', enum: [...(def.values as readonly string[])] });
    case 'ZodNativeEnum':
      return comDescricao({ enum: Object.values(def.values as Record<string, unknown>) });
    case 'ZodArray': {
      const out: JsonSchemaObjeto = {
        type: 'array',
        items: zodParaJsonSchema(def.type as z.ZodTypeAny),
      };
      const min = def.minLength as { value?: number } | null | undefined;
      const max = def.maxLength as { value?: number } | null | undefined;
      const exact = def.exactLength as { value?: number } | null | undefined;
      if (min?.value !== undefined) out.minItems = min.value;
      if (max?.value !== undefined) out.maxItems = max.value;
      if (exact?.value !== undefined) {
        out.minItems = exact.value;
        out.maxItems = exact.value;
      }
      return comDescricao(out);
    }
    case 'ZodObject': {
      const shapeFn = def.shape as () => Record<string, z.ZodTypeAny>;
      const shape = shapeFn();
      const properties: Record<string, JsonSchemaObjeto> = {};
      const required: string[] = [];
      for (const chave of Object.keys(shape).sort()) {
        const campo = shape[chave]!;
        properties[chave] = zodParaJsonSchema(campo);
        if (!campo.isOptional()) {
          required.push(chave);
        }
      }
      const out: JsonSchemaObjeto = {
        type: 'object',
        properties,
        ...(required.length > 0 ? { required } : {}),
        ...(def.unknownKeys === 'strict' ? { additionalProperties: false } : {}),
      };
      return comDescricao(out);
    }
    case 'ZodRecord':
      return comDescricao({
        type: 'object',
        additionalProperties: zodParaJsonSchema(def.valueType as z.ZodTypeAny),
      });
    case 'ZodUnion': {
      const options = (def.options as readonly z.ZodTypeAny[]).map((o) => zodParaJsonSchema(o));
      return comDescricao({ anyOf: options });
    }
    case 'ZodDiscriminatedUnion': {
      const options = [...(def.optionsMap as Map<unknown, z.ZodTypeAny>).values()].map((o) => zodParaJsonSchema(o));
      return comDescricao({ anyOf: options });
    }
    case 'ZodTuple': {
      const items = (def.items as readonly z.ZodTypeAny[]).map((i) => zodParaJsonSchema(i));
      return comDescricao({ type: 'array', prefixItems: items, minItems: items.length, maxItems: items.length });
    }
    default:
      return comDescricao({});
  }
}

const SEGURANCA_MAQUINA = [{ BearerAuth: [], ConectorId: [] }] as const;

const REF_ERRO_SCHEMA = { $ref: '#/components/schemas/ErroApiRest' } as const;

function refResposta(nome: string): Record<string, unknown> {
  return { $ref: `#/components/responses/${nome}` };
}

function respostasComunsLeitura(comItem = false): Record<string, unknown> {
  return {
    '400': refResposta('ErroValidacao'),
    '401': refResposta('ErroNaoAutenticado'),
    '403': refResposta('ErroAcessoNegado'),
    ...(comItem ? { '404': refResposta('ErroNaoEncontrado') } : {}),
    '429': refResposta('ErroMuitasTentativas'),
    '500': refResposta('ErroInterno'),
    '503': refResposta('ErroIndisponivel'),
  };
}

function respostasComunsEscrita(opcoes: { comItem?: boolean; comIdempotencia?: boolean; comLote?: boolean } = {}): Record<string, unknown> {
  return {
    '400': refResposta('ErroValidacao'),
    '401': refResposta('ErroNaoAutenticado'),
    '403': refResposta('ErroAcessoNegado'),
    ...(opcoes.comItem ? { '404': refResposta('ErroNaoEncontrado') } : {}),
    ...(opcoes.comIdempotencia || opcoes.comItem ? { '409': refResposta('ErroConflito') } : {}),
    ...(opcoes.comLote ? { '413': refResposta('ErroPayloadGrande') } : {}),
    '422': refResposta('ErroRegraNegocio'),
    '429': refResposta('ErroMuitasTentativas'),
    '500': refResposta('ErroInterno'),
    '503': refResposta('ErroIndisponivel'),
  };
}

const PARAMETROS_DELTA = [
  { $ref: '#/components/parameters/CursorDelta' },
  { $ref: '#/components/parameters/AlteradoDesde' },
  { $ref: '#/components/parameters/IncluirInativos' },
  { $ref: '#/components/parameters/LimiteDelta' },
] as const;

const SCHEMA_ITEM_POR_RECURSO: Readonly<Record<RecursoApiRest, string>> = Object.freeze({
  filiais: 'FilialEntrada',
  vendedores: 'VendedorHub',
  'formas-pagamento': 'FormaPagamentoHub',
  'prazos-pagamento': 'PrazoPagamentoHub',
  produtos: 'ProdutoEntrada',
  precos: 'PrecoHub',
  estoque: 'EstoqueHub',
  clientes: 'ClienteHub',
  pedidos: 'ItemRecursoOperacional',
  'pre-cadastros': 'ItemRecursoOperacional',
  titulos: 'TituloRest',
  'notas-fiscais': 'NotaFiscalRest',
});

function montarOperacaoListaDelta(recurso: RecursoApiRest, modulo: string): Record<string, unknown> {
  const escopo: EscopoApiRest = `${recurso}:ler`;
  return {
    operationId: `listar_${recurso.replace(/-/g, '_')}`,
    summary: `Listar ${recurso} (paginação delta por cursor)`,
    description: `Retorna página ordenada por (updated_at ASC, id ASC). Use incluir_inativos=true em ciclos delta (RN-INF-18). Exige escopo ${escopo} e licença do módulo ${modulo}.`,
    tags: [recurso],
    security: SEGURANCA_MAQUINA,
    'x-macuxi-recurso': recurso,
    'x-macuxi-modulo': modulo,
    'x-macuxi-escopo': escopo,
    'x-macuxi-obrigatorio-mvp': METADADOS_RECURSOS_REST[recurso].obrigatorioMvp,
    parameters: [...PARAMETROS_DELTA],
    responses: {
      '200': {
        description: 'Página delta de registros.',
        content: {
          'application/json': {
            schema: {
              allOf: [
                { $ref: '#/components/schemas/RespostaListaDelta' },
                {
                  type: 'object',
                  properties: {
                    itens: {
                      type: 'array',
                      items: { $ref: `#/components/schemas/${SCHEMA_ITEM_POR_RECURSO[recurso]}` },
                    },
                  },
                },
              ],
            },
          },
        },
      },
      ...respostasComunsLeitura(false),
    },
  };
}

function montarOperacaoObterItem(recurso: RecursoApiRest, modulo: string, schema = SCHEMA_ITEM_POR_RECURSO[recurso]): Record<string, unknown> {
  const escopo: EscopoApiRest = `${recurso}:ler`;
  return {
    operationId: `obter_${recurso.replace(/-/g, '_')}`,
    summary: `Consultar ${recurso} por UUID ou ext:<external_id>`,
    description: `Resolve :id deterministicamente (UUID -> id; ext:<external_id> -> external_id, RN-INF-24). Exige escopo ${escopo}.`,
    tags: [recurso],
    security: SEGURANCA_MAQUINA,
    'x-macuxi-recurso': recurso,
    'x-macuxi-modulo': modulo,
    'x-macuxi-escopo': escopo,
    'x-macuxi-obrigatorio-mvp': recurso === 'pedidos',
    parameters: [{ $ref: '#/components/parameters/IdRecurso' }],
    responses: {
      '200': {
        description: 'Registro encontrado no tenant autenticado.',
        content: {
          'application/json': {
            schema: { $ref: `#/components/schemas/${schema}` },
          },
        },
      },
      ...respostasComunsLeitura(true),
    },
  };
}

function montarOperacaoCriarItem(recurso: RecursoApiRest, modulo: string): Record<string, unknown> {
  const escopo: EscopoApiRest = `${recurso}:escrever`;
  return {
    operationId: `criar_${recurso.replace(/-/g, '_')}`,
    summary: `Criar registro em ${recurso}`,
    description: `Criação unitária idempotente (Idempotency-Key obrigatória por 24 h, RN-INF-17). Exige escopo ${escopo} e licença do módulo ${modulo}.`,
    tags: [recurso],
    security: SEGURANCA_MAQUINA,
    'x-macuxi-recurso': recurso,
    'x-macuxi-modulo': modulo,
    'x-macuxi-escopo': escopo,
    'x-macuxi-obrigatorio-mvp': METADADOS_RECURSOS_REST[recurso].obrigatorioMvp,
    parameters: [{ $ref: '#/components/parameters/IdempotencyKey' }],
    requestBody: {
      required: true,
      content: {
        'application/json': {
          schema: { $ref: `#/components/schemas/${SCHEMA_ITEM_POR_RECURSO[recurso]}` },
        },
      },
    },
    responses: {
      '201': {
        description: 'Registro criado com cabeçalho Location.',
        headers: {
          Location: { $ref: '#/components/headers/Location' },
          'Idempotency-Replayed': { $ref: '#/components/headers/IdempotencyReplayed' },
        },
        content: {
          'application/json': {
            schema: { $ref: `#/components/schemas/${SCHEMA_ITEM_POR_RECURSO[recurso]}` },
          },
        },
      },
      ...respostasComunsEscrita({ comIdempotencia: true }),
    },
  };
}

function montarOperacaoPutItem(recurso: RecursoApiRest, modulo: string): Record<string, unknown> {
  const escopo: EscopoApiRest = `${recurso}:escrever`;
  return {
    operationId: `substituir_${recurso.replace(/-/g, '_')}`,
    summary: `Substituir ou fazer upsert em ${recurso}`,
    description: `Com prefixo ext:<external_id>, cria (201) se ausente, atualiza (200) se ativo ou reativa (200) se inativo com ativo=true (RN-INF-18, RN-INF-24). Exige escopo ${escopo}.`,
    tags: [recurso],
    security: SEGURANCA_MAQUINA,
    'x-macuxi-recurso': recurso,
    'x-macuxi-modulo': modulo,
    'x-macuxi-escopo': escopo,
    'x-macuxi-obrigatorio-mvp': METADADOS_RECURSOS_REST[recurso].obrigatorioMvp,
    parameters: [{ $ref: '#/components/parameters/IdRecurso' }],
    requestBody: {
      required: true,
      content: {
        'application/json': {
          schema: { $ref: `#/components/schemas/${SCHEMA_ITEM_POR_RECURSO[recurso]}` },
        },
      },
    },
    responses: {
      '200': {
        description: 'Registro atualizado ou reativado.',
        content: { 'application/json': { schema: { $ref: `#/components/schemas/${SCHEMA_ITEM_POR_RECURSO[recurso]}` } } },
      },
      '201': {
        description: 'Registro criado via upsert ext:<external_id>.',
        headers: { Location: { $ref: '#/components/headers/Location' } },
        content: { 'application/json': { schema: { $ref: `#/components/schemas/${SCHEMA_ITEM_POR_RECURSO[recurso]}` } } },
      },
      ...respostasComunsEscrita({ comItem: true }),
    },
  };
}

function montarOperacaoPatchItem(recurso: RecursoApiRest, modulo: string): Record<string, unknown> {
  const escopo: EscopoApiRest = `${recurso}:escrever`;
  return {
    operationId: `atualizar_${recurso.replace(/-/g, '_')}`,
    summary: `Atualização parcial em ${recurso}`,
    description: `Atualiza apenas os campos informados no corpo. Exige escopo ${escopo} e licença do módulo ${modulo}.`,
    tags: [recurso],
    security: SEGURANCA_MAQUINA,
    'x-macuxi-recurso': recurso,
    'x-macuxi-modulo': modulo,
    'x-macuxi-escopo': escopo,
    'x-macuxi-obrigatorio-mvp': false,
    parameters: [{ $ref: '#/components/parameters/IdRecurso' }],
    requestBody: {
      required: true,
      content: {
        'application/json': {
          schema: { type: 'object', additionalProperties: true },
        },
      },
    },
    responses: {
      '200': {
        description: 'Registro atualizado.',
        content: { 'application/json': { schema: { $ref: `#/components/schemas/${SCHEMA_ITEM_POR_RECURSO[recurso]}` } } },
      },
      ...respostasComunsEscrita({ comItem: true }),
    },
  };
}

function montarOperacaoDeleteItem(recurso: RecursoApiRest, modulo: string): Record<string, unknown> {
  const escopo: EscopoApiRest = `${recurso}:escrever`;
  return {
    operationId: `inativar_${recurso.replace(/-/g, '_')}`,
    summary: `Exclusão lógica (inativação) em ${recurso}`,
    description: `Nunca remove fisicamente: grava deleted_at = now() (RN-INF-18). Retorna 204 quando Prefer: return=minimal. Exige escopo ${escopo}.`,
    tags: [recurso],
    security: SEGURANCA_MAQUINA,
    'x-macuxi-recurso': recurso,
    'x-macuxi-modulo': modulo,
    'x-macuxi-escopo': escopo,
    'x-macuxi-obrigatorio-mvp': false,
    parameters: [
      { $ref: '#/components/parameters/IdRecurso' },
      { $ref: '#/components/parameters/PreferRetorno' },
    ],
    responses: {
      '200': {
        description: 'Registro inativado logicamente.',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/ExclusaoLogicaResposta' } } },
      },
      '204': { description: 'Registro inativado logicamente (Prefer: return=minimal).' },
      ...respostasComunsEscrita({ comItem: true }),
    },
  };
}

function montarOperacaoLote(recurso: RecursoApiRest, modulo: string): Record<string, unknown> {
  const escopo: EscopoApiRest = `${recurso}:lote`;
  return {
    operationId: `enviar_lote_${recurso.replace(/-/g, '_')}`,
    summary: `Enviar lote assíncrono de ${recurso}`,
    description: `Aceita até ${LIMITE_REGISTROS_LOTE_REST} registros em modo delta ou completo (trava de ${Math.round(LIMITE_INATIVACAO_PADRAO_PCT * 100)}%, RN-INF-22). Idempotency-Key obrigatória (RN-INF-17). Suporta Content-Encoding: gzip ou br (teto de ${Math.round(LIMITE_DESCOMPRESSAO_REST_BYTES / (1024 * 1024))} MiB pós-descompressão). Exige escopo ${escopo}.`,
    tags: [recurso, 'lotes'],
    security: SEGURANCA_MAQUINA,
    'x-macuxi-recurso': recurso,
    'x-macuxi-modulo': modulo,
    'x-macuxi-escopo': escopo,
    'x-macuxi-obrigatorio-mvp': METADADOS_RECURSOS_REST[recurso].obrigatorioMvp,
    parameters: [{ $ref: '#/components/parameters/IdempotencyKey' }],
    requestBody: {
      required: true,
      content: {
        'application/json': {
          schema: { $ref: '#/components/schemas/RequisicaoLoteRest' },
        },
      },
    },
    responses: {
      '202': {
        description: 'Lote enfileirado para processamento assíncrono.',
        headers: { 'Idempotency-Replayed': { $ref: '#/components/headers/IdempotencyReplayed' } },
        content: { 'application/json': { schema: { $ref: '#/components/schemas/LoteAceitoRest' } } },
      },
      ...respostasComunsEscrita({ comIdempotencia: true, comLote: true }),
    },
  };
}

function montarPaths(): Record<string, Record<string, unknown>> {
  const paths: Record<string, Record<string, unknown>> = {};

  // Grupo A — 8 recursos de Cadastros (CRUD unitário + delta + lotes; endereços em /v1/clientes, Caixa Master e arvore_catalogo em /v1/produtos — ADR 0035)
  for (const recurso of RECURSOS_CADASTROS_REST) {
    const meta = METADADOS_RECURSOS_REST[recurso];
    paths[`${PREFIXO_API_REST}/${recurso}`] = {
      get: montarOperacaoListaDelta(recurso, meta.modulo),
      post: montarOperacaoCriarItem(recurso, meta.modulo),
    };
    paths[`${PREFIXO_API_REST}/${recurso}/{id}`] = {
      get: montarOperacaoObterItem(recurso, meta.modulo),
      put: montarOperacaoPutItem(recurso, meta.modulo),
      patch: montarOperacaoPatchItem(recurso, meta.modulo),
      delete: montarOperacaoDeleteItem(recurso, meta.modulo),
    };
    paths[`${PREFIXO_API_REST}/${recurso}/lotes`] = {
      post: montarOperacaoLote(recurso, meta.modulo),
    };
  }

  // Grupo B — Operacionais (ADR 0027 §2.2 e §3.1)
  // 11. pedidos (GET, POST, POST/simular-impostos, GET/:id, PATCH/:id, DELETE/:id, GET/:id/retorno, POST/:id/retorno, POST/:id/cancelar)
  const criarPedidoOp = montarOperacaoCriarItem('pedidos', METADADOS_RECURSOS_REST.pedidos.modulo);
  paths[`${PREFIXO_API_REST}/pedidos`] = {
    get: montarOperacaoListaDelta('pedidos', METADADOS_RECURSOS_REST.pedidos.modulo),
    post: {
      ...criarPedidoOp,
      responses: {
        '200': {
          description: 'Pedido já recebido anteriormente com o mesmo external_id/pedido_uuid (idempotente).',
          headers: { 'Idempotency-Replayed': { $ref: '#/components/headers/IdempotencyReplayed' } },
          content: { 'application/json': { schema: { $ref: '#/components/schemas/ItemRecursoOperacional' } } },
        },
        ...(criarPedidoOp.responses as Record<string, unknown>),
      },
    },
  };
  paths[`${PREFIXO_API_REST}/pedidos/simular-impostos`] = {
    post: {
      operationId: 'simular_impostos_pedido',
      summary: 'Simular impostos por fora do pedido (ICMS-ST, IPI e Desconto SUFRAMA)',
      description: 'Calcula de forma pura e idempotente (somente leitura, sem gravar pedido) subtotal, ICMS-ST, IPI, desconto SUFRAMA (ZFM) e total com impostos por item e no consolidado (RN-PED-12 / T-0224).',
      tags: ['pedidos'],
      security: SEGURANCA_MAQUINA,
      'x-macuxi-recurso': 'pedidos',
      'x-macuxi-modulo': METADADOS_RECURSOS_REST.pedidos.modulo,
      'x-macuxi-escopo': 'pedidos:ler',
      'x-macuxi-obrigatorio-mvp': false,
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/SimulacaoImpostosEntrada' },
          },
        },
      },
      responses: {
        '200': {
          description: 'Simulação fiscal calculada por item e total consolidado (centavos inteiros).',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/SimulacaoImpostosResposta' } } },
        },
        ...respostasComunsLeitura(false),
        '422': { $ref: '#/components/responses/RegraNegocio' },
      },
    },
  };
  paths[`${PREFIXO_API_REST}/pedidos/{id}`] = {
    get: montarOperacaoObterItem('pedidos', METADADOS_RECURSOS_REST.pedidos.modulo, 'PedidoConsultaRest'),
    patch: montarOperacaoPatchItem('pedidos', METADADOS_RECURSOS_REST.pedidos.modulo),
    delete: montarOperacaoDeleteItem('pedidos', METADADOS_RECURSOS_REST.pedidos.modulo),
  };
  paths[`${PREFIXO_API_REST}/pedidos/{id}/retorno`] = {
    get: {
      operationId: 'obter_retorno_pedido',
      summary: 'Consultar retorno operacional e de faturamento do pedido',
      description: 'Retorna situação, estágio operacional (posicao_operacional), críticas estruturadas (criticas), itens cortados (itens_cortados) e histórico fiscal de autorizações e estornos (retornos_fiscais).',
      tags: ['pedidos'],
      security: SEGURANCA_MAQUINA,
      'x-macuxi-recurso': 'pedidos',
      'x-macuxi-modulo': METADADOS_RECURSOS_REST.pedidos.modulo,
      'x-macuxi-escopo': 'pedidos:ler',
      'x-macuxi-obrigatorio-mvp': true,
      parameters: [{ $ref: '#/components/parameters/IdRecurso' }],
      responses: {
        '200': {
          description: 'Situação, estágio operacional, críticas, cortes e retorno de faturamento do pedido.',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/PedidoConsultaRest' } } },
        },
        ...respostasComunsLeitura(true),
      },
    },
    post: {
      operationId: 'registrar_retorno_operacional_pedido',
      summary: 'Registrar retorno operacional do pedido (estágio, críticas e cortes)',
      description: 'Atualiza de forma aditiva o estágio operacional (posicao_operacional), críticas estruturadas (criticas) e/ou itens cortados (itens_cortados) do pedido (T-0220).',
      tags: ['pedidos'],
      security: SEGURANCA_MAQUINA,
      'x-macuxi-recurso': 'pedidos',
      'x-macuxi-modulo': METADADOS_RECURSOS_REST.pedidos.modulo,
      'x-macuxi-escopo': 'pedidos:escrever',
      'x-macuxi-obrigatorio-mvp': true,
      parameters: [
        { $ref: '#/components/parameters/IdRecurso' },
        { $ref: '#/components/parameters/IdempotencyKeyOpcional' },
      ],
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/RetornoOperacionalPedidoEntrada' },
          },
        },
      },
      responses: {
        '200': {
          description: 'Retorno operacional atualizado do pedido.',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/ItemRecursoOperacional' } } },
        },
        ...respostasComunsEscrita({ comItem: true, comIdempotencia: true }),
      },
    },
  };
  paths[`${PREFIXO_API_REST}/pedidos/{id}/cancelar`] = {
    post: {
      operationId: 'cancelar_pedido',
      summary: 'Cancelar pedido quando permitido pela RN-PED-02',
      tags: ['pedidos'],
      security: SEGURANCA_MAQUINA,
      'x-macuxi-recurso': 'pedidos',
      'x-macuxi-modulo': METADADOS_RECURSOS_REST.pedidos.modulo,
      'x-macuxi-escopo': 'pedidos:escrever',
      'x-macuxi-obrigatorio-mvp': false,
      parameters: [
        { $ref: '#/components/parameters/IdRecurso' },
        { $ref: '#/components/parameters/IdempotencyKey' },
      ],
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              description: 'Informe motivo (3 a 300 caracteres) ou motivo_codigo. Quando motivo_codigo=outro, informe motivo_texto ou motivo.',
              properties: {
                motivo: { type: 'string', minLength: 3, maxLength: 300 },
                motivo_codigo: {
                  type: 'string',
                  enum: ['solicitacao_cliente', 'pedido_duplicado', 'sem_estoque', 'erro_lancamento', 'outro'],
                },
                motivo_texto: { type: ['string', 'null'], minLength: 1, maxLength: 300 },
              },
              anyOf: [{ required: ['motivo'] }, { required: ['motivo_codigo'] }],
            },
          },
        },
      },
      responses: {
        '200': {
          description: 'Pedido cancelado.',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/ItemRecursoOperacional' } } },
        },
        ...respostasComunsEscrita({ comItem: true, comIdempotencia: true }),
      },
    },
  };

  // 12. pre-cadastros (GET, POST, GET/:id, PATCH/:id, DELETE/:id — sem PUT nem /lotes)
  const criarPreCadastroOp = montarOperacaoCriarItem('pre-cadastros', METADADOS_RECURSOS_REST['pre-cadastros'].modulo);
  paths[`${PREFIXO_API_REST}/pre-cadastros`] = {
    get: montarOperacaoListaDelta('pre-cadastros', METADADOS_RECURSOS_REST['pre-cadastros'].modulo),
    post: {
      ...criarPreCadastroOp,
      responses: {
        '200': {
          description: 'Pré-cadastro já recebido com o mesmo external_id ou cliente_uuid/revisao e conteúdo idêntico.',
          headers: { 'Idempotency-Replayed': { $ref: '#/components/headers/IdempotencyReplayed' } },
          content: { 'application/json': { schema: { $ref: '#/components/schemas/ItemRecursoOperacional' } } },
        },
        ...(criarPreCadastroOp.responses as Record<string, unknown>),
      },
    },
  };
  paths[`${PREFIXO_API_REST}/pre-cadastros/{id}`] = {
    get: montarOperacaoObterItem('pre-cadastros', METADADOS_RECURSOS_REST['pre-cadastros'].modulo),
    patch: montarOperacaoPatchItem('pre-cadastros', METADADOS_RECURSOS_REST['pre-cadastros'].modulo),
    delete: montarOperacaoDeleteItem('pre-cadastros', METADADOS_RECURSOS_REST['pre-cadastros'].modulo),
  };

  // 13. titulos (GET, POST, GET/:id, PATCH/:id, DELETE/:id, POST/:id/baixas — PUT/:id e /lotes retornam 405)
  const modTit = METADADOS_RECURSOS_REST.titulos.modulo;
  const criarTituloOp = montarOperacaoCriarItem('titulos', modTit);
  paths[`${PREFIXO_API_REST}/titulos`] = {
    get: montarOperacaoListaDelta('titulos', modTit),
    post: {
      ...criarTituloOp,
      summary: 'Criar ou atualizar (upsert) título a receber',
      description: 'Criação ou upsert idempotente controlado pelo domínio (RN-FAT-03/06, Idempotency-Key obrigatória por 24 h). Exige escopo titulos:escrever e licença do módulo faturamento.',
      requestBody: {
        required: true,
        content: { 'application/json': { schema: { $ref: '#/components/schemas/CriarTituloRestEntrada' } } },
      },
      responses: {
        ...(criarTituloOp.responses as Record<string, unknown>),
        '200': {
          description: 'Título existente conferido/atualizado via upsert por external_id.',
          headers: { 'Idempotency-Replayed': { $ref: '#/components/headers/IdempotencyReplayed' } },
          content: { 'application/json': { schema: { $ref: '#/components/schemas/TituloRest' } } },
        },
        '201': {
          description: 'Título criado com cabeçalho Location.',
          headers: {
            Location: { $ref: '#/components/headers/Location' },
            'Idempotency-Replayed': { $ref: '#/components/headers/IdempotencyReplayed' },
          },
          content: { 'application/json': { schema: { $ref: '#/components/schemas/TituloRest' } } },
        },
      },
    },
  };
  paths[`${PREFIXO_API_REST}/titulos/{id}`] = {
    get: montarOperacaoObterItem('titulos', modTit),
    patch: {
      ...montarOperacaoPatchItem('titulos', modTit),
      description: 'Atualização controlada pelo domínio: vencimento, baixa ou cancelamento lógico (RN-FAT-06). PUT é recusado com 405 METODO_NAO_PERMITIDO. Exige escopo titulos:escrever e licença do módulo faturamento.',
      requestBody: {
        required: true,
        content: { 'application/json': { schema: { $ref: '#/components/schemas/AtualizarTituloRestEntrada' } } },
      },
    },
    delete: {
      ...montarOperacaoDeleteItem('titulos', modTit),
      summary: 'Cancelar logicamente título a receber',
      description: 'Cancelamento lógico controlado pelo domínio (RN-FAT-06, RN-INF-18); nunca remove fisicamente. Retorna 204 quando Prefer: return=minimal. Exige escopo titulos:escrever.',
    },
  };
  paths[`${PREFIXO_API_REST}/titulos/{id}/baixas`] = {
    post: {
      operationId: 'registrar_baixa_titulo',
      summary: 'Registrar baixa externa de título a receber',
      description: 'Registro idempotente de baixa externa controlada pelo domínio (RN-FAT-06). Exige Idempotency-Key e escopo titulos:escrever.',
      tags: ['titulos'],
      security: SEGURANCA_MAQUINA,
      'x-macuxi-recurso': 'titulos',
      'x-macuxi-modulo': modTit,
      'x-macuxi-escopo': 'titulos:escrever',
      'x-macuxi-obrigatorio-mvp': false,
      parameters: [
        { $ref: '#/components/parameters/IdRecurso' },
        { $ref: '#/components/parameters/IdempotencyKey' },
      ],
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/BaixaTituloRestEntrada' },
          },
        },
      },
      responses: {
        '200': {
          description: 'Baixa já registrada anteriormente com o mesmo external_id e dados idênticos.',
          headers: { 'Idempotency-Replayed': { $ref: '#/components/headers/IdempotencyReplayed' } },
          content: { 'application/json': { schema: { $ref: '#/components/schemas/TituloRest' } } },
        },
        '201': {
          description: 'Baixa registrada.',
          headers: { 'Idempotency-Replayed': { $ref: '#/components/headers/IdempotencyReplayed' } },
          content: { 'application/json': { schema: { $ref: '#/components/schemas/TituloRest' } } },
        },
        ...respostasComunsEscrita({ comItem: true, comIdempotencia: true }),
      },
    },
  };

  // 14. notas-fiscais — ESTRITAMENTE SOMENTE LEITURA (Regra 7 / RN-INF-19)
  const modNf = METADADOS_RECURSOS_REST['notas-fiscais'].modulo;
  const listaNotasBase = montarOperacaoListaDelta('notas-fiscais', modNf);
  paths[`${PREFIXO_API_REST}/notas-fiscais`] = {
    get: {
      ...listaNotasBase,
      parameters: [
        ...(listaNotasBase.parameters as unknown[]),
        {
          name: 'emitida_desde',
          in: 'query',
          required: false,
          description: 'Filtra notas emitidas a partir desta data civil (AAAA-MM-DD) ou timestamp ISO-8601 (T-0222).',
          schema: { type: 'string' },
        },
        {
          name: 'dias',
          in: 'query',
          required: false,
          description: 'Atalho de período em dias retroativos (ex.: 90 ou 180; omitir para listar todas — T-0222).',
          schema: { type: 'integer', minimum: 1, maximum: 3650 },
        },
        {
          name: 'incluir_itens',
          in: 'query',
          required: false,
          description: 'Quando true, hidrata itens[] (nota_itens) em cada nota retornada sem N+1 (T-0222).',
          schema: { type: 'boolean', default: false },
        },
      ],
      description:
        'Somente leitura (RN-INF-19 / Regra 7): POST, PUT, PATCH e DELETE são sempre proibidos (405 METODO_NAO_PERMITIDO). Notas de homologação sem conta_como_real=true ficam fora do padrão (RN-FAT-04). Suporta emitida_desde, dias (90/180/todas) e incluir_itens=true (T-0222).',
    },
  };
  paths[`${PREFIXO_API_REST}/notas-fiscais/{id}`] = {
    get: montarOperacaoObterItem('notas-fiscais', modNf),
  };
  paths[`${PREFIXO_API_REST}/notas-fiscais/{id}/xml`] = {
    get: {
      operationId: 'obter_xml_nota_fiscal',
      summary: 'Baixar XML autorizado da NF-e (somente após guarda definitiva, RN-FAT-03)',
      tags: ['notas-fiscais'],
      security: SEGURANCA_MAQUINA,
      'x-macuxi-recurso': 'notas-fiscais',
      'x-macuxi-modulo': modNf,
      'x-macuxi-escopo': 'notas-fiscais:ler',
      'x-macuxi-obrigatorio-mvp': false,
      parameters: [{ $ref: '#/components/parameters/IdRecurso' }],
      responses: {
        '200': {
          description: 'XML autorizado da NF-e.',
          content: { 'application/xml': { schema: { type: 'string' } } },
        },
        ...respostasComunsLeitura(true),
      },
    },
  };
  paths[`${PREFIXO_API_REST}/notas-fiscais/{id}/danfe`] = {
    get: {
      operationId: 'obter_danfe_nota_fiscal',
      summary: 'Baixar DANFE PDF da NF-e autorizada',
      tags: ['notas-fiscais'],
      security: SEGURANCA_MAQUINA,
      'x-macuxi-recurso': 'notas-fiscais',
      'x-macuxi-modulo': modNf,
      'x-macuxi-escopo': 'notas-fiscais:ler',
      'x-macuxi-obrigatorio-mvp': false,
      parameters: [{ $ref: '#/components/parameters/IdRecurso' }],
      responses: {
        '200': {
          description: 'Arquivo PDF do DANFE.',
          content: { 'application/pdf': { schema: { type: 'string', format: 'binary' } } },
        },
        ...respostasComunsLeitura(true),
      },
    },
  };
  paths[`${PREFIXO_API_REST}/notas-fiscais/{id}/eventos`] = {
    get: {
      operationId: 'listar_eventos_nota_fiscal',
      summary: 'Listar histórico de eventos fiscais da NF-e (somente leitura)',
      tags: ['notas-fiscais'],
      security: SEGURANCA_MAQUINA,
      'x-macuxi-recurso': 'notas-fiscais',
      'x-macuxi-modulo': modNf,
      'x-macuxi-escopo': 'notas-fiscais:ler',
      'x-macuxi-obrigatorio-mvp': false,
      parameters: [{ $ref: '#/components/parameters/IdRecurso' }],
      responses: {
        '200': {
          description: 'Histórico de eventos da nota fiscal.',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['itens'],
                properties: {
                  itens: { type: 'array', items: { $ref: '#/components/schemas/ItemRecursoOperacional' } },
                },
              },
            },
          },
        },
        ...respostasComunsLeitura(true),
      },
    },
  };

  // Rotas transversais sob /v1/ (ADR 0027 §3.1 e §5.1)
  paths[`${PREFIXO_API_REST}/lotes/{id}`] = {
    get: {
      operationId: 'consultar_lote',
      summary: 'Consultar situação e erros por linha de um lote assíncrono',
      tags: ['lotes'],
      security: SEGURANCA_MAQUINA,
      'x-macuxi-modulo': 'cadastros',
      'x-macuxi-obrigatorio-mvp': true,
      parameters: [
        {
          name: 'id',
          in: 'path',
          required: true,
          description: 'UUID do lote devolvido em POST /v1/<recurso>/lotes.',
          schema: { type: 'string', format: 'uuid' },
        },
        {
          name: 'limite_erros',
          in: 'query',
          required: false,
          description: 'Máximo de erros por linha retornados (padrão 1000, máximo 5500).',
          schema: { type: 'integer', minimum: 0, maximum: 5500, default: 1000 },
        },
      ],
      responses: {
        '200': {
          description: 'Resultado atual do lote (sem PII nem valores digitados).',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/RespostaLoteRest' } } },
        },
        ...respostasComunsLeitura(true),
      },
    },
  };

  paths[`${PREFIXO_API_REST}/lotes/{id}/confirmar-inativacao`] = {
    post: {
      operationId: 'confirmar_inativacao_lote',
      summary: `Confirmar inativação de carga completa acima da trava de ${Math.round(LIMITE_INATIVACAO_PADRAO_PCT * 100)}% (RN-INF-22)`,
      description: `Exige cabeçalho ${CABECALHOS_API_REST.confirmarInativacao} válido (uso único, janela de ${JANELA_CONFIRMACAO_INATIVACAO_DIAS} dias), Idempotency-Key e escopo <recurso>:lote.`,
      tags: ['lotes'],
      security: SEGURANCA_MAQUINA,
      'x-macuxi-modulo': 'cadastros',
      'x-macuxi-obrigatorio-mvp': false,
      parameters: [
        {
          name: 'id',
          in: 'path',
          required: true,
          schema: { type: 'string', format: 'uuid' },
        },
        { $ref: '#/components/parameters/IdempotencyKey' },
        { $ref: '#/components/parameters/ConfirmarInativacaoToken' },
      ],
      responses: {
        '200': {
          description: 'Inativação confirmada e aplicada.',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/RespostaLoteRest' } } },
        },
        '412': refResposta('ErroPrecondicaoFalhou'),
        ...respostasComunsEscrita({ comItem: true, comIdempotencia: true }),
      },
    },
  };

  paths[`${PREFIXO_API_REST}/cursores/{entidade}`] = {
    get: {
      operationId: 'consultar_cursor_entidade',
      summary: 'Consultar último cursor de entrada gravado para o conector e entidade/recurso',
      tags: ['lotes'],
      security: SEGURANCA_MAQUINA,
      'x-macuxi-modulo': 'cadastros',
      'x-macuxi-obrigatorio-mvp': true,
      parameters: [
        {
          name: 'entidade',
          in: 'path',
          required: true,
          description: 'Nome do recurso REST (ex.: produtos, clientes) ou entidade legada (ex.: produto, cliente).',
          schema: { type: 'string', minLength: 1, maxLength: 60 },
        },
      ],
      responses: {
        '200': {
          description: 'Cursor atual do conector para a entidade e estatísticas de lotes.',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/CursorEntidadeRest' } } },
        },
        ...respostasComunsLeitura(true),
      },
    },
  };

  paths[`${PREFIXO_API_REST}/sinal`] = {
    post: {
      operationId: 'registrar_sinal_conector',
      summary: 'Registrar sinal de vida (heartbeat) do conector ou integrador',
      tags: ['plataforma'],
      security: SEGURANCA_MAQUINA,
      'x-macuxi-modulo': 'cadastros',
      'x-macuxi-obrigatorio-mvp': true,
      requestBody: {
        required: true,
        content: { 'application/json': { schema: { $ref: '#/components/schemas/CorpoSinal' } } },
      },
      responses: {
        '200': {
          description: 'Sinal registrado (IP armazenado truncado em /24 ou /48, RN-INF-21).',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/RespostaSinal' } } },
        },
        ...respostasComunsEscrita(),
      },
    },
  };

  paths[`${PREFIXO_API_REST}/openapi.json`] = {
    get: {
      operationId: 'obter_openapi_v1',
      summary: 'Especificação OpenAPI 3.1.0 da API REST Central (pública)',
      description: 'Servida da memória no boot da API com Cache-Control: public, max-age=300 e ETag SHA-256 (ADR 0027 §8). Contém apenas especificação e exemplos fictícios.',
      tags: ['documentacao'],
      security: [],
      'x-macuxi-obrigatorio-mvp': true,
      responses: {
        '200': {
          description: 'Documento OpenAPI 3.1.0 em JSON.',
          headers: {
            'Cache-Control': { schema: { type: 'string', example: 'public, max-age=300' } },
            ETag: { schema: { type: 'string', example: '"sha256-..."' } },
          },
          content: { 'application/json': { schema: { type: 'object' } } },
        },
        '304': { description: 'Não modificado (If-None-Match corresponde ao ETag atual).' },
      },
    },
  };

  return paths;
}

function montarWebhooks(): Record<string, Record<string, unknown>> {
  const webhooks: Record<string, Record<string, unknown>> = {};
  for (const evento of EVENTOS_WEBHOOK_API_REST) {
    const escopos = ESCOPOS_POR_EVENTO_WEBHOOK[evento];
    const thinEvent = EVENTOS_THIN_EVENT.has(evento);
    webhooks[evento] = {
      post: {
        operationId: `webhook_${evento.replace(/[^a-z0-9]/gi, '_')}`,
        summary: `Webhook ${evento}`,
        description:
          `Notificação assinada por HMAC-SHA256 sobre "\${timestamp}.\${raw_body_utf8}" com janela anti-replay de ±${JANELA_ANTI_REPLAY_WEBHOOK_S}s, ` +
          `rotação dupla de ${JANELA_ROTACAO_SEGREDO_WEBHOOK_H}h e até ${MAX_TENTATIVAS_WEBHOOK} tentativas (backoff: ${BACKOFF_WEBHOOK_SEGUNDOS.join(', ')}s; RN-INF-23).` +
          (thinEvent ? ' Padrão thin event (LGPD): apenas identificadores e metadados mínimos, sem dados pessoais.' : ''),
        tags: ['webhooks'],
        'x-macuxi-escopos': [...escopos],
        ...(thinEvent ? { 'x-macuxi-thin-event': true } : {}),
        parameters: [
          { $ref: '#/components/parameters/WebhookId' },
          { $ref: '#/components/parameters/WebhookEvent' },
          { $ref: '#/components/parameters/WebhookTimestamp' },
          { $ref: '#/components/parameters/WebhookSignature' },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/EnvelopeWebhookRest' },
            },
          },
        },
        responses: {
          '200': { description: 'Evento recebido e confirmado pelo receptor.' },
          '202': { description: 'Evento aceito para processamento assíncrono pelo receptor.' },
          '204': { description: 'Evento recebido sem corpo de resposta.' },
        },
      },
    };
  }
  return webhooks;
}

function montarSchemas(): Record<string, JsonSchemaObjeto> {
  const DataCivil = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
  const AmbienteFiscal = z.enum(['producao', 'homologacao']);
  const ExternalIdFaturamento = z.string().min(1).max(64);
  const ExclusaoLogicaResposta = z.object({
    id: z.string().uuid(),
    external_id: z.string().max(200).nullable(),
    deleted_at: z.string().datetime(),
  });
  const ItemRecursoOperacional = z.object({
    id: z.string().uuid(),
    external_id: z.string().max(200).nullable().optional(),
    ativo: z.boolean().optional(),
    updated_at: z.string().datetime(),
    deleted_at: z.string().datetime().nullable().optional(),
  });
  const PedidoConsultaRest = ItemRecursoOperacional.extend({
    retornos_fiscais: z.array(RetornoFiscalPedidoRest).optional().describe('Histórico fiscal na ordem de aplicação. Vazio quando não há movimentos; ausente quando a origem não oferece o histórico.'),
  });
  const CriarTituloRestEntrada = z.object({
    nota_id: z.string().uuid(),
    external_id: ExternalIdFaturamento.optional(),
    cliente_id: z.string().uuid().optional(),
    filial_id: z.string().uuid().optional(),
    ambiente: AmbienteFiscal.optional(),
    conta_como_real: z.boolean().optional(),
    parcela: z.number().int().min(1).max(999).default(1),
    total_parcelas: z.number().int().min(1).max(999).default(1),
    vencimento: DataCivil,
    valor_cents: z.number().int().min(1),
  });
  const BaixaTituloRestEntrada = z.object({
    valor_cents: z.number().int().min(1),
    pago_em: z.string().datetime().optional(),
    data_baixa: DataCivil.optional(),
    forma: z.string().min(1).max(30).default('externo'),
    external_id: ExternalIdFaturamento.optional(),
  });
  const AtualizarTituloRestEntrada = z.object({
    vencimento: DataCivil.optional(),
    status: z.literal('cancelado').optional(),
    baixa: BaixaTituloRestEntrada.optional(),
  });
  const TituloRest = z.object({
    id: z.string().uuid(),
    external_id: z.string().max(200).nullable().optional(),
    ativo: z.boolean().optional(),
    nota_id: z.string().uuid().optional(),
    filial_id: z.string().uuid().optional(),
    cliente_id: z.string().uuid(),
    ambiente: AmbienteFiscal.optional(),
    conta_como_real: z.boolean().optional(),
    parcela: z.number().int().min(1).optional(),
    total_parcelas: z.number().int().min(1).optional(),
    valor_cents: z.number().int().nonnegative(),
    saldo_cents: z.number().int().nonnegative(),
    vencimento: DataCivil,
    status: z.string(),
    created_at: z.string().datetime().optional(),
    updated_at: z.string().datetime(),
    deleted_at: z.string().datetime().nullable().optional(),
  });
  const NotaFiscalRest = z.object({
    id: z.string().uuid(),
    pedido_id: z.string().uuid().nullable().optional(),
    pedido_external_id: z.string().max(200).nullable().optional(),
    pedido_uuid: z.string().uuid().nullable().optional().describe('UUID de origem do FDV. Nulo para pedidos do BKO.'),
    cliente_id: z.string().uuid(),
    cliente_external_id: z.string().max(200).nullable().optional(),
    vendedor_external_id: z.string().max(200).nullable().optional(),
    numero: z.number().int().positive().nullable(),
    serie: z.number().int().nonnegative(),
    chave: z.string().length(44).nullable(),
    status: z.string(),
    ambiente: AmbienteFiscal,
    conta_como_real: z.boolean(),
    valor_total_cents: z.number().int().nonnegative(),
    emitida_em: z.string().datetime(),
    updated_at: z.string().datetime(),
    itens: z.array(NotaFiscalItemRest).optional(),
  });
  const EstatisticasCursorEntidade = z.object({
    total_lotes: z.number().int().nonnegative(),
    concluidos: z.number().int().nonnegative(),
    aguardando_confirmacao: z.number().int().nonnegative(),
    ultimo_lote_id: z.string().uuid().nullable(),
    ultimo_status: EstadoLoteRest.nullable(),
    ultima_sincronizacao_em: Instante.nullable(),
  });
  const CursorEntidadeRest = CursorEntidade.extend({
    recurso: RecursoApiRest,
    estatisticas: EstatisticasCursorEntidade.optional(),
  });

  /** Anota `x-macuxi-obrigatorio-mvp` em cada campo do JSON Schema (obrigatórios de recursos MVP = true; demais = false; T-0221). */
  const anotarCamposMvp = (schemaObj: JsonSchemaObjeto, recursoMvp: boolean): JsonSchemaObjeto => {
    const props = schemaObj.properties as Record<string, JsonSchemaObjeto> | undefined;
    if (!props) return { ...schemaObj, 'x-macuxi-obrigatorio-mvp': recursoMvp };
    const obrigatorios = new Set<string>(Array.isArray(schemaObj.required) ? (schemaObj.required as string[]) : []);
    const anotadas: Record<string, JsonSchemaObjeto> = {};
    for (const [campo, definicao] of Object.entries(props)) {
      anotadas[campo] = {
        ...definicao,
        'x-macuxi-obrigatorio-mvp': recursoMvp && obrigatorios.has(campo),
      };
    }
    return {
      ...schemaObj,
      'x-macuxi-obrigatorio-mvp': recursoMvp,
      properties: anotadas,
    };
  };

  return {
    AtualizarTituloRestEntrada: anotarCamposMvp(zodParaJsonSchema(AtualizarTituloRestEntrada), false),
    BaixaTituloRestEntrada: anotarCamposMvp(zodParaJsonSchema(BaixaTituloRestEntrada), false),
    CategoriasLiberadasClienteRest: anotarCamposMvp(zodParaJsonSchema(CategoriasLiberadasClienteRest), false),
    ClienteHub: anotarCamposMvp(zodParaJsonSchema(PAYLOADS_ENTRADA.cliente), METADADOS_RECURSOS_REST.clientes.obrigatorioMvp),
    CodigoErroTecnicoApiRest: { type: 'string', enum: [...CODIGOS_ERRO_API_REST] },
    ConsultaFotosHashResposta: anotarCamposMvp(zodParaJsonSchema(ConsultaFotosHashResposta), false),
    CorpoSinal: anotarCamposMvp(zodParaJsonSchema(CorpoSinal), true),
    CriarTituloRestEntrada: anotarCamposMvp(zodParaJsonSchema(CriarTituloRestEntrada), false),
    CriticaPedido: anotarCamposMvp(zodParaJsonSchema(CriticaPedido), false),
    CursorEntidadeRest: zodParaJsonSchema(CursorEntidadeRest),
    EnvelopeWebhookRest: zodParaJsonSchema(EnvelopeWebhookRest),
    ErroApiRest: zodParaJsonSchema(ErroApiRest),
    EscopoApiRest: { type: 'string', enum: [...ESCOPOS_API_REST_VALIDOS] },
    EstatisticasCursorEntidade: zodParaJsonSchema(EstatisticasCursorEntidade),
    EstoqueHub: anotarCamposMvp(zodParaJsonSchema(PAYLOADS_ENTRADA.estoque), METADADOS_RECURSOS_REST.estoque.obrigatorioMvp),
    EstornoFaturamentoNotaRest: anotarCamposMvp(zodParaJsonSchema(EstornoFaturamentoNotaRest), false),
    EventoWebhookApiRest: { type: 'string', enum: [...EVENTOS_WEBHOOK_API_REST] },
    ExclusaoLogicaResposta: zodParaJsonSchema(ExclusaoLogicaResposta),
    FilialEntrada: anotarCamposMvp(zodParaJsonSchema(PAYLOADS_ENTRADA.filial), METADADOS_RECURSOS_REST.filiais.obrigatorioMvp),
    FormaPagamentoHub: anotarCamposMvp(zodParaJsonSchema(PAYLOADS_ENTRADA.forma_pagamento), METADADOS_RECURSOS_REST['formas-pagamento'].obrigatorioMvp),
    FotoProdutoHashRest: anotarCamposMvp(zodParaJsonSchema(FotoProdutoHashRest), false),
    GatilhoFreteCif: anotarCamposMvp(zodParaJsonSchema(GatilhoFreteCif), false),
    InativacaoLoteRest: zodParaJsonSchema(InativacaoLoteRest),
    ItemCortadoPedido: anotarCamposMvp(zodParaJsonSchema(ItemCortadoPedido), false),
    ItemEstornoFaturamentoRest: anotarCamposMvp(zodParaJsonSchema(ItemEstornoFaturamentoRest), false),
    ItemRecursoOperacional: zodParaJsonSchema(ItemRecursoOperacional),
    LoteAceitoRest: zodParaJsonSchema(LoteAceitoRest),
    NotaFiscalItemRest: anotarCamposMvp(zodParaJsonSchema(NotaFiscalItemRest), METADADOS_RECURSOS_REST['notas-fiscais'].obrigatorioMvp),
    NotaFiscalRest: anotarCamposMvp(zodParaJsonSchema(NotaFiscalRest), METADADOS_RECURSOS_REST['notas-fiscais'].obrigatorioMvp),
    PedidoConsultaRest: anotarCamposMvp(zodParaJsonSchema(PedidoConsultaRest), METADADOS_RECURSOS_REST.pedidos.obrigatorioMvp),
    PosicaoOperacionalPedido: zodParaJsonSchema(PosicaoOperacionalPedido),
    PrazoPagamentoHub: anotarCamposMvp(zodParaJsonSchema(PAYLOADS_ENTRADA.prazo_pagamento), METADADOS_RECURSOS_REST['prazos-pagamento'].obrigatorioMvp),
    PrecoHub: anotarCamposMvp(zodParaJsonSchema(PAYLOADS_ENTRADA.preco), METADADOS_RECURSOS_REST.precos.obrigatorioMvp),
    ProdutoEntrada: {
      ...anotarCamposMvp(zodParaJsonSchema(PAYLOADS_ENTRADA.produto), METADADOS_RECURSOS_REST.produtos.obrigatorioMvp),
      // maxLength e maxItems protegem a entrada. O emissor precisa saber o que é preservado na gravação.
      'x-macuxi-limites-catalogo': {
        aplicacao: LIMITES_CATALOGO_ERP.aplicacao,
        referencias: LIMITES_CATALOGO_ERP.referencias,
      },
    },
    QueryListaDelta: zodParaJsonSchema(QueryListaDelta),
    RecursoApiRest: { type: 'string', enum: [...RECURSOS_API_REST] },
    RequisicaoLoteRest: zodParaJsonSchema(RequisicaoLoteRest),
    RespostaListaDelta: zodParaJsonSchema(RespostaListaDelta),
    RespostaLoteRest: zodParaJsonSchema(RespostaLoteRest),
    RespostaSinal: zodParaJsonSchema(RespostaSinal),
    RetornoOperacionalPedidoEntrada: anotarCamposMvp(zodParaJsonSchema(RetornoOperacionalPedidoEntrada), true),
    SimulacaoImpostosEntrada: anotarCamposMvp(zodParaJsonSchema(SimulacaoImpostosEntrada), false),
    SimulacaoImpostosResposta: anotarCamposMvp(zodParaJsonSchema(SimulacaoImpostosResposta), false),
    TituloRest: anotarCamposMvp(zodParaJsonSchema(TituloRest), METADADOS_RECURSOS_REST.titulos.obrigatorioMvp),
    ValidacaoValorMinimoPrazoRest: anotarCamposMvp(zodParaJsonSchema(ValidacaoValorMinimoPrazoRest), false),
    VendedorHub: anotarCamposMvp(zodParaJsonSchema(PAYLOADS_ENTRADA.vendedor), METADADOS_RECURSOS_REST.vendedores.obrigatorioMvp),
  };
}

/** Gera deterministicamente o documento OpenAPI 3.1.0 oficial da API REST Central do Macuxi ERP (ADR 0027 §8). */
export function gerarOpenApiV1(opcoes: OpcoesOpenApiV1 = {}): DocumentoOpenApiV1 {
  const versao = opcoes.versaoApi ?? VERSAO_PADRAO_OPENAPI;
  const servidorUrl = opcoes.servidorUrl ?? SERVIDOR_PADRAO_OPENAPI;

  const recursosCatalogo: Record<string, Record<string, unknown>> = {};
  for (const r of RECURSOS_API_REST) {
    const m = METADADOS_RECURSOS_REST[r];
    recursosCatalogo[r] = {
      grupo: m.grupo,
      modulo: m.modulo,
      acoes_permitidas: [...m.acoesPermitidas],
      'x-macuxi-obrigatorio-mvp': m.obrigatorioMvp,
      ...(m.entidadeLegada ? { entidade_legada: m.entidadeLegada } : {}),
      ...(m.imutavelFiscal ? { imutavel_fiscal: true } : {}),
    };
  }

  const tags = [
    ...RECURSOS_API_REST.map((r) => ({
      name: r,
      description: `Recurso ${r} (grupo ${METADADOS_RECURSOS_REST[r].grupo}, módulo ${METADADOS_RECURSOS_REST[r].modulo}).`,
    })),
    { name: 'lotes', description: 'Lotes assíncronos, consulta de resultado, trava de carga completa (30%) e cursores.' },
    { name: 'webhooks', description: 'Eventos de saída assinados por HMAC-SHA256 com janela dupla de 24 h (RN-INF-23).' },
    { name: 'plataforma', description: 'Sinal de vida de conectores e metadados transversais.' },
    { name: 'documentacao', description: 'Especificação pública OpenAPI 3.1.0.' },
  ];

  const recursosMvpLista = RECURSOS_OBRIGATORIOS_MVP.join(', ');
  const recursosAvancadosLista = RECURSOS_API_REST.filter((r) => !METADADOS_RECURSOS_REST[r].obrigatorioMvp).join(', ');
  const tetoDescompressaoMib = Math.round(LIMITE_DESCOMPRESSAO_REST_BYTES / (1024 * 1024));

  const doc: DocumentoOpenApiV1 = {
    openapi: '3.1.0',
    jsonSchemaDialect: 'https://spec.openapis.org/oas/3.1/dialect/base',
    info: {
      title: 'Macuxi ERP — API REST Central',
      version: versao,
      summary: 'API REST central multiempresa do Macuxi ERP (/v1/...)',
      description:
        'Especificação oficial OpenAPI 3.1.0 da API REST Central do Macuxi ERP (ADR 0027; RF-INF-06 a RF-INF-11; RN-INF-15 a RN-INF-25). ' +
        'Autenticação de máquina por Authorization: Bearer <chave> + X-Macuxi-Conector-Id, escopos granulares <recurso>:<acao>, ' +
        'isolamento RLS por tenant, paginação delta por cursor opaco, lotes assíncronos de até 5.000 registros, compressão HTTP gzip/br ' +
        `(teto estrito de ${tetoDescompressaoMib} MiB pós-descompressão) e webhooks HMAC-SHA256.\n\n` +
        '## Integração Mínima (Dia 1)\n' +
        'Para conectar um ERP terceiro no Dia 1 sem implementar recursos avançados, filtre a especificação por `x-macuxi-obrigatorio-mvp: true`.\n' +
        `- **Recursos obrigatórios no Dia 1 (${RECURSOS_OBRIGATORIOS_MVP.length}):** ${recursosMvpLista}.\n` +
        `- **Recursos avançados opcionais (\`x-macuxi-obrigatorio-mvp: false\`):** ${recursosAvancadosLista}.\n` +
        '- **Fluxo mínimo:** (1) autenticar com `Authorization: Bearer mk_live_...` + `X-Macuxi-Conector-Id`; ' +
        '(2) enviar cadastros na ordem (`filiais` → `vendedores` → `formas-pagamento` → `prazos-pagamento` → `produtos` → `precos` → `estoque` → `clientes`) via `POST /v1/<recurso>/lotes` e consultar `GET /v1/lotes/{id}`; ' +
        '(3) consumir pedidos via `GET /v1/pedidos` (ou `POST /v1/pedidos`) e reportar estágios/críticas/cortes via `POST /v1/pedidos/{id}/retorno`; ' +
        `(4) opcionalmente ativar compressão HTTP com \`Accept-Encoding: br, gzip\` e \`Content-Encoding: br, gzip\` (limite de ${tetoDescompressaoMib} MiB após descomprimir).`,
    },
    servers: [{ url: servidorUrl, description: 'Servidor da API REST Central do Macuxi ERP' }],
    security: SEGURANCA_MAQUINA,
    tags,
    paths: montarPaths(),
    webhooks: montarWebhooks(),
    components: {
      securitySchemes: {
        BearerAuth: {
          type: 'http',
          scheme: 'bearer',
          description: 'Chave de API de máquina (mk_live_<43 base64url> = 51 chars; chaves legadas migradas de /v1/entrada com 43 chars também são aceitas; RN-INF-15). JWT de sessão de usuário é sempre recusado com 401 NAO_AUTENTICADO.',
        },
        ConectorId: {
          type: 'apiKey',
          in: 'header',
          name: 'X-Macuxi-Conector-Id',
          description: 'Identificador único do conector/integração (^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$).',
        },
      },
      parameters: {
        AlteradoDesde: {
          name: 'alterado_desde',
          in: 'query',
          required: false,
          description: 'ISO-8601 UTC com Z: retorna registros com updated_at >= alterado_desde.',
          schema: { type: 'string', format: 'date-time' },
        },
        ConfirmarInativacaoToken: {
          name: 'X-Macuxi-Confirmar-Inativacao',
          in: 'header',
          required: true,
          description: `Token de confirmação de uso único emitido pela trava de carga completa (${JANELA_CONFIRMACAO_INATIVACAO_DIAS} dias, RN-INF-22).`,
          schema: { type: 'string', minLength: 16, maxLength: 256 },
        },
        CursorDelta: {
          name: 'cursor',
          in: 'query',
          required: false,
          description: 'Cursor opaco base64url devolvido em proximo_cursor da página anterior.',
          schema: { type: 'string', minLength: 1, maxLength: 512 },
        },
        IdRecurso: {
          name: 'id',
          in: 'path',
          required: true,
          description: 'UUID (chave primária id no ERP) ou prefixo explícito ext:<external_id_url_encoded> (RN-INF-24, sem fallback silencioso).',
          schema: { type: 'string', minLength: 5, maxLength: 256 },
        },
        IdempotencyKey: {
          name: 'Idempotency-Key',
          in: 'header',
          required: true,
          description: `Chave idempotente válida por ${Math.round(VALIDADE_IDEMPOTENCIA_MS / 3_600_000)} horas em plataforma.idempotencia (RN-INF-17).`,
          schema: { type: 'string', pattern: PADRAO_CHAVE_IDEMPOTENCIA.source, minLength: 8, maxLength: 128 },
        },
        IncluirInativos: {
          name: 'incluir_inativos',
          in: 'query',
          required: false,
          description: 'Inclui registros com deleted_at preenchido (obrigatório true em sincronização delta, RN-INF-18).',
          schema: { type: 'boolean', default: false },
        },
        LimiteDelta: {
          name: 'limite',
          in: 'query',
          required: false,
          description: `Quantidade máxima de itens por página (${LIMITE_LISTA_DELTA_MIN} a ${LIMITE_LISTA_DELTA_MAX}, padrão ${LIMITE_LISTA_DELTA_PADRAO}).`,
          schema: { type: 'integer', minimum: LIMITE_LISTA_DELTA_MIN, maximum: LIMITE_LISTA_DELTA_MAX, default: LIMITE_LISTA_DELTA_PADRAO },
        },
        PreferRetorno: {
          name: 'Prefer',
          in: 'header',
          required: false,
          description: 'Envie "return=minimal" em DELETE para receber 204 No Content em vez de 200.',
          schema: { type: 'string', enum: ['return=minimal', 'return=representation'] },
        },
        WebhookEvent: {
          name: 'X-Macuxi-Webhook-Event',
          in: 'header',
          required: true,
          description: 'Nome canônico @v1 do evento entregue.',
          schema: { $ref: '#/components/schemas/EventoWebhookApiRest' },
        },
        WebhookId: {
          name: 'X-Macuxi-Webhook-Id',
          in: 'header',
          required: true,
          description: 'UUID único da entrega para deduplicação no receptor.',
          schema: { type: 'string', format: 'uuid' },
        },
        WebhookSignature: {
          name: 'X-Macuxi-Webhook-Signature',
          in: 'header',
          required: true,
          description: 'Assinatura HMAC-SHA256 no formato t=<epoch_s>,v1=<hex>[,v1=<hex_anterior>] (RN-INF-23).',
          schema: { type: 'string', pattern: '^t=\\d{1,12}(,v1=[0-9a-f]{64})+$' },
        },
        WebhookTimestamp: {
          name: 'X-Macuxi-Webhook-Timestamp',
          in: 'header',
          required: true,
          description: `Carimbo epoch em segundos UTC; rejeitar fora de ±${JANELA_ANTI_REPLAY_WEBHOOK_S}s (anti-replay, RN-INF-23).`,
          schema: { type: 'string', pattern: '^\\d{1,12}$' },
        },
      },
      headers: {
        Allow: {
          description: 'Métodos HTTP permitidos no recurso (enviado em 405 METODO_NAO_PERMITIDO).',
          schema: { type: 'string', example: 'GET, HEAD' },
        },
        IdempotencyReplayed: {
          description: 'Presente com valor "true" quando a resposta foi reproduzida da guarda de idempotência (RN-INF-17).',
          schema: { type: 'string', enum: ['true'] },
        },
        Location: {
          description: 'Caminho canônico do recurso recém-criado (/v1/<recurso>/<id>).',
          schema: { type: 'string', example: '/v1/clientes/0193c9a4-7b2e-7000-8000-1a2b3c4d5e6f' },
        },
        RetryAfter: {
          description: 'Tempo mínimo em segundos antes da próxima tentativa (enviado em 429 MUITAS_TENTATIVAS).',
          schema: { type: 'integer', minimum: 1 },
        },
        XRequestId: {
          description: 'Identificador de correlação da requisição.',
          schema: { type: 'string' },
        },
      },
      responses: {
        ErroAcessoNegado: {
          description: 'Ordem estrita RN-INF-16: EMPRESA_INATIVA, MODULO_INATIVO ou ESCOPO_INSUFICIENTE.',
          content: { 'application/json': { schema: REF_ERRO_SCHEMA } },
        },
        ErroConflito: {
          description: 'Conflito de Idempotency-Key (idempotencia_outro_pedido / idempotencia_em_andamento) ou duplicidade de chave natural.',
          content: { 'application/json': { schema: REF_ERRO_SCHEMA } },
        },
        ErroIndisponivel: {
          description: 'Serviço indisponível, pepper ausente (fail-closed) ou tempo esgotado.',
          content: { 'application/json': { schema: REF_ERRO_SCHEMA } },
        },
        ErroInterno: {
          description: 'Erro interno sem stack trace, SQL ou dados pessoais.',
          content: { 'application/json': { schema: REF_ERRO_SCHEMA } },
        },
        ErroMetodoNaoPermitido: {
          description: 'Método não permitido no recurso (ex.: escrita em /v1/notas-fiscais, RN-INF-19).',
          headers: { Allow: { $ref: '#/components/headers/Allow' } },
          content: { 'application/json': { schema: REF_ERRO_SCHEMA } },
        },
        ErroMuitasTentativas: {
          description: 'Limite anti-força bruta ou taxa excedido (20 falhas por IP+conector em 15 min, RN-INF-15).',
          headers: { 'Retry-After': { $ref: '#/components/headers/RetryAfter' } },
          content: { 'application/json': { schema: REF_ERRO_SCHEMA } },
        },
        ErroNaoAutenticado: {
          description: 'Chave ausente, inválida, revogada, X-Macuxi-Conector-Id inválido ou JWT de sessão recusado.',
          content: { 'application/json': { schema: REF_ERRO_SCHEMA } },
        },
        ErroNaoEncontrado: {
          description: 'Registro inexistente ou pertencente a outro tenant (isolado por RLS).',
          content: { 'application/json': { schema: REF_ERRO_SCHEMA } },
        },
        ErroPayloadGrande: {
          description: `Lote acima do limite de bytes ou acima de ${LIMITE_REGISTROS_LOTE_REST} registros.`,
          content: { 'application/json': { schema: REF_ERRO_SCHEMA } },
        },
        ErroPrecondicaoFalhou: {
          description: 'Token de confirmação expirado/inválido ou lote fora de aguardando_confirmacao (RN-INF-22).',
          content: { 'application/json': { schema: REF_ERRO_SCHEMA } },
        },
        ErroRegraNegocio: {
          description: 'Violação de regra de negócio (codigo = RN-*-NN).',
          content: { 'application/json': { schema: REF_ERRO_SCHEMA } },
        },
        ErroValidacao: {
          description: 'JSON malformado, :id fora do formato UUID/ext:, cabeçalho obrigatório ausente ou erro de schema.',
          content: { 'application/json': { schema: REF_ERRO_SCHEMA } },
        },
      },
      schemas: montarSchemas(),
    },
    'x-macuxi-recursos': recursosCatalogo,
    'x-macuxi-escopos': [...ESCOPOS_API_REST_VALIDOS],
  };

  return ordenarChavesProfundo(doc);
}

/** Serializa o documento OpenAPI 3.1.0 de forma estável (UTF-8 com quebra de linha final). */
export function serializarOpenApiV1(doc: DocumentoOpenApiV1): string {
  return `${JSON.stringify(ordenarChavesProfundo(doc), null, 2)}\n`;
}

/** Calcula o ETag forte SHA-256 para o artefato OpenAPI 3.1.0 (ADR 0027 §8). */
export function etagOpenApiV1(jsonSerializado: string): string {
  const hash = createHash('sha256').update(jsonSerializado, 'utf8').digest('hex');
  return `"sha256-${hash}"`;
}
