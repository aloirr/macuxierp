/**
 * Contrato oficial e utilitários puros da API REST Central do Macuxi ERP (`/v1/...`, ADR 0027; RF-INF-06..11, RN-INF-15..25).
 *
 * Fonte única de verdade para:
 * - Os 14 recursos REST (10 cadastros + 4 operacionais) e seus metadados (grupo, módulo licenciado, ações permitidas);
 * - Matriz de escopos granulares `<recurso>:<acao>`, validação estrita (RN-INF-16 / RN-INF-19) e presets de seleção;
 * - Desambiguação determinística do parâmetro `:id` (UUID vs `ext:<external_id>`, RN-INF-24);
 * - Paginação por cursor delta opaco `(updated_at, id)`, query e envelope paginado;
 * - Lotes REST assíncronos (até 5.000 registros, `delta` / `completo` e trava de 30%, RN-INF-22);
 * - Envelope de erro padronizado (`ErroApiRest`) compatível com `ErroApi` e códigos técnicos / `RN-*`;
 * - Assinatura e verificação HMAC-SHA256 de webhooks com anti-replay (±5 min) e janela dupla de rotação (RN-INF-23),
 *   além dos eventos canônicos `@v1`.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { PADRAO_UUID, type Transacao } from './banco';
import {
  ErroApi,
  PADRAO_RN,
  erros,
  type CamposErro,
  type DetalhesErro,
  type StatusErroApi,
} from './erros';
import {
  AvisoLinhaHub,
  ContagensLote,
  CursorHub,
  EntidadeHub,
  ESTADOS_LOTE_HUB,
  ExternalId,
  InativacaoLote,
  Instante,
  LIMITE_REGISTROS_LOTE,
  LinhaErroHub,
  LinhaInvalidaHub,
  ModoLote,
  RegistroLote,
  SessaoLote,
  type EntidadeHub as EntidadeHubTipo,
} from './hub-v1';
import { CABECALHO_IDEMPOTENCIA, CABECALHO_REPETIDA } from './idempotencia';
import type { ModuloId } from './modulo';
import type { ContextoRota, EntradaRota, MetodoHttp, RespostaRota } from './rotas';

/** Prefixo canônico da API REST Central (ADR 0027 §1; roteado pelo túnel Cloudflare `/v1*`, ADR 0003). */
export const PREFIXO_API_REST = '/v1' as const;

/** Cabeçalhos padronizados da API REST e dos Webhooks (ADR 0027 §3 e §7). */
export const CABECALHOS_API_REST = Object.freeze({
  autorizacao: 'authorization',
  conectorId: 'x-macuxi-conector-id',
  idempotencia: CABECALHO_IDEMPOTENCIA,
  idempotenciaReplayed: CABECALHO_REPETIDA,
  confirmarInativacao: 'x-macuxi-confirmar-inativacao',
  requestId: 'x-request-id',
  webhookId: 'x-macuxi-webhook-id',
  webhookEvent: 'x-macuxi-webhook-event',
  webhookTimestamp: 'x-macuxi-webhook-timestamp',
  webhookSignature: 'x-macuxi-webhook-signature',
} as const);

const UuidRest = z.string().regex(PADRAO_UUID, 'UUID inválido');

// ---------------------------------------------------------------------------------------------------------------------
// 1. Catálogo canônico dos 14 recursos REST e metadados (ADR 0027 §2 e §6)
// ---------------------------------------------------------------------------------------------------------------------

export const GRUPOS_RECURSO_REST = ['cadastros', 'operacionais'] as const;
export const GrupoRecursoRest = z.enum(GRUPOS_RECURSO_REST);
export type GrupoRecursoRest = z.infer<typeof GrupoRecursoRest>;

export const ACOES_ESCOPO_REST = ['ler', 'escrever', 'lote', 'webhook'] as const;
export const AcaoEscopoRest = z.enum(ACOES_ESCOPO_REST);
export type AcaoEscopoRest = z.infer<typeof AcaoEscopoRest>;

/** Grupo A — 10 recursos de Cadastros (módulo `cadastros`). */
export const RECURSOS_CADASTROS_REST = [
  'filiais',
  'vendedores',
  'catalogo',
  'formas-pagamento',
  'prazos-pagamento',
  'produtos',
  'precos',
  'estoque',
  'clientes',
  'enderecos',
] as const;

/** Grupo B — 4 recursos Operacionais (`pedido`, `cadastros`, `faturamento`). */
export const RECURSOS_OPERACIONAIS_REST = [
  'pedidos',
  'pre-cadastros',
  'titulos',
  'notas-fiscais',
] as const;

/** Os 14 recursos oficiais da API REST `/v1/<recurso>` (ADR 0027 §2). */
export const RECURSOS_API_REST = [...RECURSOS_CADASTROS_REST, ...RECURSOS_OPERACIONAIS_REST] as const;
export const RecursoApiRest = z.enum(RECURSOS_API_REST);
export type RecursoApiRest = z.infer<typeof RecursoApiRest>;

export interface MetadadosRecursoRest {
  readonly recurso: RecursoApiRest;
  readonly grupo: GrupoRecursoRest;
  readonly modulo: ModuloId;
  readonly acoesPermitidas: readonly AcaoEscopoRest[];
  /** Nome legado em `hub-v1` / `/v1/entrada`, quando houver mapeamento direto (ADR 0027 §5.2). */
  readonly entidadeLegada?: EntidadeHubTipo;
  /** `true` apenas para `notas-fiscais` (RN-INF-19 / Regra 7: imutabilidade fiscal). */
  readonly imutavelFiscal?: boolean;
}

const ACOES_CADASTRO: readonly AcaoEscopoRest[] = Object.freeze(['ler', 'escrever', 'lote', 'webhook']);
const ACOES_OPERACIONAL: readonly AcaoEscopoRest[] = Object.freeze(['ler', 'escrever', 'webhook']);
const ACOES_NOTA_FISCAL: readonly AcaoEscopoRest[] = Object.freeze(['ler', 'webhook']);

/** Metadados congelados por recurso: fonte única para middleware de escopos, licença, OpenAPI e UI. */
export const METADADOS_RECURSOS_REST: Readonly<Record<RecursoApiRest, MetadadosRecursoRest>> = Object.freeze({
  filiais: Object.freeze({ recurso: 'filiais', grupo: 'cadastros', modulo: 'cadastros', acoesPermitidas: ACOES_CADASTRO, entidadeLegada: 'filial' }),
  vendedores: Object.freeze({ recurso: 'vendedores', grupo: 'cadastros', modulo: 'cadastros', acoesPermitidas: ACOES_CADASTRO, entidadeLegada: 'vendedor' }),
  catalogo: Object.freeze({ recurso: 'catalogo', grupo: 'cadastros', modulo: 'cadastros', acoesPermitidas: ACOES_CADASTRO, entidadeLegada: 'catalogo_no' }),
  'formas-pagamento': Object.freeze({ recurso: 'formas-pagamento', grupo: 'cadastros', modulo: 'cadastros', acoesPermitidas: ACOES_CADASTRO, entidadeLegada: 'forma_pagamento' }),
  'prazos-pagamento': Object.freeze({ recurso: 'prazos-pagamento', grupo: 'cadastros', modulo: 'cadastros', acoesPermitidas: ACOES_CADASTRO, entidadeLegada: 'prazo_pagamento' }),
  produtos: Object.freeze({ recurso: 'produtos', grupo: 'cadastros', modulo: 'cadastros', acoesPermitidas: ACOES_CADASTRO, entidadeLegada: 'produto' }),
  precos: Object.freeze({ recurso: 'precos', grupo: 'cadastros', modulo: 'cadastros', acoesPermitidas: ACOES_CADASTRO, entidadeLegada: 'preco' }),
  estoque: Object.freeze({ recurso: 'estoque', grupo: 'cadastros', modulo: 'cadastros', acoesPermitidas: ACOES_CADASTRO, entidadeLegada: 'estoque' }),
  clientes: Object.freeze({ recurso: 'clientes', grupo: 'cadastros', modulo: 'cadastros', acoesPermitidas: ACOES_CADASTRO, entidadeLegada: 'cliente' }),
  enderecos: Object.freeze({ recurso: 'enderecos', grupo: 'cadastros', modulo: 'cadastros', acoesPermitidas: ACOES_CADASTRO, entidadeLegada: 'cliente_endereco' }),
  pedidos: Object.freeze({ recurso: 'pedidos', grupo: 'operacionais', modulo: 'pedido', acoesPermitidas: ACOES_OPERACIONAL }),
  'pre-cadastros': Object.freeze({ recurso: 'pre-cadastros', grupo: 'operacionais', modulo: 'cadastros', acoesPermitidas: ACOES_OPERACIONAL }),
  titulos: Object.freeze({ recurso: 'titulos', grupo: 'operacionais', modulo: 'faturamento', acoesPermitidas: ACOES_OPERACIONAL, entidadeLegada: 'titulo' }),
  'notas-fiscais': Object.freeze({
    recurso: 'notas-fiscais',
    grupo: 'operacionais',
    modulo: 'faturamento',
    acoesPermitidas: ACOES_NOTA_FISCAL,
    entidadeLegada: 'nota',
    imutavelFiscal: true,
  }),
});

/** Mapa 1:1 de entidade legada (`/v1/entrada` e `hub-v1`) para o recurso REST canônico (ADR 0027 §5.2). */
export const MAPA_ENTIDADE_LEGADA_PARA_RECURSO_REST: Readonly<Record<EntidadeHubTipo, RecursoApiRest>> = Object.freeze({
  filial: 'filiais',
  vendedor: 'vendedores',
  catalogo_no: 'catalogo',
  forma_pagamento: 'formas-pagamento',
  prazo_pagamento: 'prazos-pagamento',
  produto: 'produtos',
  produto_unidade: 'produtos',
  preco: 'precos',
  estoque: 'estoque',
  cliente: 'clientes',
  cliente_endereco: 'enderecos',
  titulo: 'titulos',
  nota: 'notas-fiscais',
});

/** Converte entidade legada (`hub-v1`) ou nome REST no recurso REST canônico; `null` se desconhecido. */
export function resolverRecursoRest(nome: string): RecursoApiRest | null {
  if ((RECURSOS_API_REST as readonly string[]).includes(nome)) return nome as RecursoApiRest;
  if (Object.prototype.hasOwnProperty.call(MAPA_ENTIDADE_LEGADA_PARA_RECURSO_REST, nome)) {
    return MAPA_ENTIDADE_LEGADA_PARA_RECURSO_REST[nome as EntidadeHubTipo];
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------------
// 2. Escopos canônicos `<recurso>:<acao>`, validação (RN-INF-16 / RN-INF-19) e presets de seleção
// ---------------------------------------------------------------------------------------------------------------------

export type EscopoApiRest = `${RecursoApiRest}:${AcaoEscopoRest}`;

/** Lista fechada de todos os escopos válidos da matriz (51 escopos; exclui `notas-fiscais:escrever` e `<operacional>:lote`). */
export const ESCOPOS_API_REST_VALIDOS: readonly EscopoApiRest[] = Object.freeze(
  RECURSOS_API_REST.flatMap((recurso) =>
    METADADOS_RECURSOS_REST[recurso].acoesPermitidas.map((acao) => `${recurso}:${acao}` as EscopoApiRest),
  ),
);

const CONJUNTO_ESCOPOS_VALIDOS = new Set<string>(ESCOPOS_API_REST_VALIDOS);

/** Type-guard estrito para escopos canônicos válidos da matriz (`RN-INF-16`, `RN-INF-19`). */
export function ehEscopoApiRestValido(v: string): v is EscopoApiRest {
  return CONJUNTO_ESCOPOS_VALIDOS.has(v);
}

/** Schema Zod estrito para um escopo canônico válido da matriz (`RN-INF-16`, `RN-INF-19`). */
export const EscopoApiRestSchema = z
  .string()
  .refine(ehEscopoApiRestValido, 'Escopo da API REST inválido ou não permitido para o recurso');

/** Lista de escopos de uma Chave de API (sem duplicatas após normalização). */
export const ListaEscoposApiRest = z
  .array(EscopoApiRestSchema)
  .transform((lista) => Array.from(new Set(lista)));

/** Formata `<recurso>:<acao>`; retorna `null` se a ação não for permitida para o recurso (ex.: `notas-fiscais:escrever`). */
export function montarEscopoRest(recurso: RecursoApiRest, acao: AcaoEscopoRest): EscopoApiRest | null {
  const meta = METADADOS_RECURSOS_REST[recurso];
  if (!meta.acoesPermitidas.includes(acao)) return null;
  return `${recurso}:${acao}`;
}

/**
 * Valida se `escopos` da Chave de API autoriza `(recurso, acao)` (`RN-INF-16`, `RN-INF-19`).
 * Mesmo que `escopos` contenha um texto inválido (como `notas-fiscais:escrever` ou `pedidos:lote`),
 * a matriz fechada bloqueia a permissão.
 */
export function escopoPermitido(escopos: readonly string[], recurso: RecursoApiRest, acao: AcaoEscopoRest): boolean {
  const alvo = montarEscopoRest(recurso, acao);
  if (!alvo) return false;
  return escopos.includes(alvo);
}

export type ResultadoAutorizacaoRest =
  | { readonly ok: true }
  | { readonly ok: false; readonly status: 403; readonly codigo: 'EMPRESA_INATIVA' }
  | { readonly ok: false; readonly status: 403; readonly codigo: 'MODULO_INATIVO'; readonly modulo: ModuloId }
  | { readonly ok: false; readonly status: 405; readonly codigo: 'METODO_NAO_PERMITIDO'; readonly recurso: RecursoApiRest; readonly acao: AcaoEscopoRest }
  | { readonly ok: false; readonly status: 403; readonly codigo: 'ESCOPO_INSUFICIENTE'; readonly escopoRequerido: EscopoApiRest };

/**
 * Ordem estrita de autorização da API REST (`RN-INF-16` e `RN-INF-19`):
 * 1. Empresa com `situacao !== 'ativo'` → `403 EMPRESA_INATIVA`;
 * 2. Módulo dono sem licença ativa → `403 MODULO_INATIVO`;
 * 3. Ação proibida no recurso (ex.: escrita/lote em `notas-fiscais`, lote em operacionais) → `405 METODO_NAO_PERMITIDO`;
 * 4. Chave sem `<recurso>:<acao>` → `403 ESCOPO_INSUFICIENTE`.
 */
export function autorizarAcessoApiRest(entrada: {
  situacaoEmpresa: string;
  modulosLicenciados: readonly ModuloId[];
  escopos: readonly string[];
  recurso: RecursoApiRest;
  acao: AcaoEscopoRest;
}): ResultadoAutorizacaoRest {
  if (entrada.situacaoEmpresa !== 'ativo') {
    return { ok: false, status: 403, codigo: 'EMPRESA_INATIVA' };
  }
  const meta = METADADOS_RECURSOS_REST[entrada.recurso];
  if (!entrada.modulosLicenciados.includes(meta.modulo)) {
    return { ok: false, status: 403, codigo: 'MODULO_INATIVO', modulo: meta.modulo };
  }
  const escopo = montarEscopoRest(entrada.recurso, entrada.acao);
  if (!escopo) {
    return { ok: false, status: 405, codigo: 'METODO_NAO_PERMITIDO', recurso: entrada.recurso, acao: entrada.acao };
  }
  if (!entrada.escopos.includes(escopo)) {
    return { ok: false, status: 403, codigo: 'ESCOPO_INSUFICIENTE', escopoRequerido: escopo };
  }
  return { ok: true };
}

export const IDS_PRESET_ESCOPOS_REST = ['macuxi_fdv', 'erp_legado_simulador', 'bi_somente_leitura'] as const;
export type PresetEscoposRestId = (typeof IDS_PRESET_ESCOPOS_REST)[number];

export interface PresetEscoposRest {
  readonly id: PresetEscoposRestId;
  readonly rotulo: string;
  readonly descricao: string;
  readonly escopos: readonly EscopoApiRest[];
}

const escoposCadastros = (acoes: readonly AcaoEscopoRest[]): EscopoApiRest[] =>
  RECURSOS_CADASTROS_REST.flatMap((r) => acoes.map((a) => `${r}:${a}` as EscopoApiRest));

/** Presets de seleção da tela `Plataforma › Integração` (atalhos de UI sem campo "Sentido", ADR 0027 §6.3). */
export const PRESETS_ESCOPOS_REST: Readonly<Record<PresetEscoposRestId, PresetEscoposRest>> = Object.freeze({
  macuxi_fdv: Object.freeze({
    id: 'macuxi_fdv',
    rotulo: 'Macuxi FDV',
    descricao: 'Leitura e webhooks de cadastros, títulos e notas fiscais; leitura, escrita e webhooks de pedidos e pré-cadastros.',
    escopos: Object.freeze<EscopoApiRest[]>([
      ...escoposCadastros(['ler', 'webhook']),
      'pedidos:ler',
      'pedidos:escrever',
      'pedidos:webhook',
      'pre-cadastros:ler',
      'pre-cadastros:escrever',
      'pre-cadastros:webhook',
      'titulos:ler',
      'titulos:webhook',
      'notas-fiscais:ler',
      'notas-fiscais:webhook',
    ]),
  }),
  erp_legado_simulador: Object.freeze({
    id: 'erp_legado_simulador',
    rotulo: 'ERP legado / Simulador',
    descricao: 'Leitura, escrita e lotes em cadastros; pedidos e pré-cadastros operacionais; leitura/webhooks de notas fiscais e leitura de títulos.',
    escopos: Object.freeze<EscopoApiRest[]>([
      ...escoposCadastros(['ler', 'escrever', 'lote']),
      'pedidos:ler',
      'pedidos:escrever',
      'pedidos:webhook',
      'pre-cadastros:ler',
      'pre-cadastros:escrever',
      'titulos:ler',
      'notas-fiscais:ler',
      'notas-fiscais:webhook',
    ]),
  }),
  bi_somente_leitura: Object.freeze({
    id: 'bi_somente_leitura',
    rotulo: 'BI somente leitura',
    descricao: 'Somente leitura em todos os recursos cujos módulos estejam licenciados para a empresa.',
    escopos: Object.freeze<EscopoApiRest[]>(RECURSOS_API_REST.map((r) => `${r}:ler` as EscopoApiRest)),
  }),
});

/** Filtra escopos de um preset (ou lista) mantendo apenas os recursos cujos módulos estão licenciados (`RF-INF-07`). */
export function filtrarEscoposPorLicencas(
  escopos: readonly EscopoApiRest[],
  modulosLicenciados: readonly ModuloId[],
): EscopoApiRest[] {
  const permitidos = new Set<ModuloId>(modulosLicenciados);
  return escopos.filter((escopo) => {
    const separador = escopo.indexOf(':');
    if (separador <= 0) return false;
    const recurso = escopo.slice(0, separador) as RecursoApiRest;
    const meta = METADADOS_RECURSOS_REST[recurso];
    return Boolean(meta && permitidos.has(meta.modulo));
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// 3. Desambiguação determinística do `:id` — UUID vs `ext:<external_id>` (RN-INF-24)
// ---------------------------------------------------------------------------------------------------------------------

export const PREFIXO_EXTERNAL_ID_REST = 'ext:' as const;

export type IdentificadorRest =
  | { readonly tipo: 'uuid'; readonly id: string }
  | { readonly tipo: 'external_id'; readonly externalId: string };

export type MotivoIdentificadorRestInvalido =
  | 'vazio'
  | 'uuid_invalido'
  | 'external_id_invalido'
  | 'percent_encoding_invalido';

export type ResultadoAnaliseIdentificadorRest =
  | { readonly ok: true; readonly identificador: IdentificadorRest }
  | { readonly ok: false; readonly motivo: MotivoIdentificadorRestInvalido };

function contemCaractereControle(texto: string): boolean {
  for (let i = 0; i < texto.length; i += 1) {
    const codigo = texto.charCodeAt(i);
    if (codigo <= 0x1f || codigo === 0x7f) return true;
  }
  return false;
}

/**
 * Desambigua o parâmetro `:id` das rotas `/v1/<recurso>/:id` (`RN-INF-24`):
 * - Com prefixo `ext:` → resolve exclusivamente como `external_id` (`1..200` chars, sem caracteres de controle),
 *   mesmo quando o valor externo tiver formato de UUID (caso do Macuxi FDV). Por padrão decodifica URL; informe
 *   `{ jaDecodificado: true }` quando o parâmetro já vier decodificado pelo roteador (ex.: `request.params.id` do Fastify)
 *   para evitar *double-decoding*.
 * - Sem prefixo → exige estritamente `PADRAO_UUID` (chave primária `id` do ERP); nunca faz fallback para `external_id`.
 */
export function analisarIdentificadorRest(
  bruto: string,
  opcoes?: { readonly jaDecodificado?: boolean },
): ResultadoAnaliseIdentificadorRest {
  if (!bruto || bruto.trim().length === 0) {
    return { ok: false, motivo: 'vazio' };
  }
  if (bruto.startsWith(PREFIXO_EXTERNAL_ID_REST)) {
    const trecho = bruto.slice(PREFIXO_EXTERNAL_ID_REST.length);
    let decodificado: string;
    if (opcoes?.jaDecodificado) {
      decodificado = trecho;
    } else {
      try {
        decodificado = decodeURIComponent(trecho);
      } catch {
        return { ok: false, motivo: 'percent_encoding_invalido' };
      }
    }
    if (
      decodificado.trim().length === 0
      || contemCaractereControle(decodificado)
      || !ExternalId.safeParse(decodificado).success
    ) {
      return { ok: false, motivo: 'external_id_invalido' };
    }
    return { ok: true, identificador: { tipo: 'external_id', externalId: decodificado } };
  }
  if (!PADRAO_UUID.test(bruto)) {
    return { ok: false, motivo: 'uuid_invalido' };
  }
  return { ok: true, identificador: { tipo: 'uuid', id: bruto.toLowerCase() } };
}

// ---------------------------------------------------------------------------------------------------------------------
// 4. Cursor delta opaco `(updated_at, id)`, Query e Envelope Paginado (ADR 0027 §4)
// ---------------------------------------------------------------------------------------------------------------------

export const LIMITE_LISTA_DELTA_MIN = 1;
export const LIMITE_LISTA_DELTA_PADRAO = 100;
export const LIMITE_LISTA_DELTA_MAX = 500;
const CURSOR_DELTA_MAX_CHARS = 512;
const BASE64URL_ESTRITO = /^[A-Za-z0-9_-]+$/;

export const CursorDeltaDados = z.object({
  updated_at: Instante,
  id: UuidRest,
});
export type CursorDeltaDados = z.infer<typeof CursorDeltaDados>;

const CursorDeltaInterno = z
  .object({
    u: Instante,
    i: UuidRest,
  })
  .strict();

/** Codifica `(updated_at, id)` em cursor opaco `base64url` (`{ "u": "<iso_utc>", "i": "<uuid>" }`, ADR 0027 §4). */
export function codificarCursorDelta(cursor: CursorDeltaDados): string {
  const validado = CursorDeltaDados.safeParse(cursor);
  if (!validado.success) {
    throw new RangeError('Cursor delta inválido: informe updated_at em ISO-8601 UTC (com Z) e id UUID válido.');
  }
  const carga = JSON.stringify({ u: validado.data.updated_at, i: validado.data.id.toLowerCase() });
  return Buffer.from(carga, 'utf8').toString('base64url');
}

/** Decodifica o cursor delta opaco; retorna `null` para qualquer token inválido ou adulterado (nunca lança). */
export function decodificarCursorDelta(token: string): CursorDeltaDados | null {
  if (typeof token !== 'string' || token.length === 0 || token.length > CURSOR_DELTA_MAX_CHARS || !BASE64URL_ESTRITO.test(token)) {
    return null;
  }
  try {
    const texto = Buffer.from(token, 'base64url').toString('utf8');
    const bruto: unknown = JSON.parse(texto);
    const parsed = CursorDeltaInterno.safeParse(bruto);
    if (!parsed.success) return null;
    return { updated_at: parsed.data.u, id: parsed.data.i.toLowerCase() };
  } catch {
    return null;
  }
}

const BooleanoQuery = z
  .union([
    z.boolean(),
    z.enum(['true', 'false']).transform((v) => v === 'true'),
  ])
  .default(false);

const LimiteQuery = z
  .union([
    z.number(),
    z.string().regex(/^\d+$/, 'limite deve ser um número inteiro positivo').transform((v) => Number(v)),
  ])
  .pipe(z.number().int().min(LIMITE_LISTA_DELTA_MIN).max(LIMITE_LISTA_DELTA_MAX))
  .default(LIMITE_LISTA_DELTA_PADRAO);

/** Schema da query de `GET /v1/<recurso>` (paginação por cursor opaco e sincronização delta, ADR 0027 §4). */
export const QueryListaDelta = z.object({
  cursor: z
    .string()
    .min(1)
    .max(CURSOR_DELTA_MAX_CHARS)
    .refine((v) => decodificarCursorDelta(v) !== null, 'cursor inválido')
    .optional(),
  alterado_desde: Instante.optional(),
  incluir_inativos: BooleanoQuery,
  limite: LimiteQuery,
});
export type QueryListaDelta = z.infer<typeof QueryListaDelta>;

/** Fábrica de envelope paginado tipado para `GET /v1/<recurso>` (ADR 0027 §4). */
export function criarRespostaListaDelta<T extends z.ZodTypeAny>(schemaItem: T) {
  return z
    .object({
      itens: z.array(schemaItem),
      proximo_cursor: z.string().min(1).max(CURSOR_DELTA_MAX_CHARS).nullable(),
      tem_mais: z.boolean(),
      servidor_em: Instante,
    })
    .superRefine((res, ctx) => {
      if (res.tem_mais && (!res.proximo_cursor || decodificarCursorDelta(res.proximo_cursor) === null)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['proximo_cursor'],
          message: 'tem_mais=true exige proximo_cursor válido',
        });
      }
      if (!res.tem_mais && res.proximo_cursor !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['proximo_cursor'],
          message: 'tem_mais=false exige proximo_cursor nulo',
        });
      }
    });
}

/** Envelope genérico de lista paginada delta da API REST. */
export const RespostaListaDelta = criarRespostaListaDelta(z.record(z.unknown()));
export type RespostaListaDelta = z.infer<typeof RespostaListaDelta>;

// ---------------------------------------------------------------------------------------------------------------------
// 5. Lotes REST (Batch) e trava de carga completa de 30% (RN-INF-22)
// ---------------------------------------------------------------------------------------------------------------------

/** Teto de registros por lote na API REST (5.000 registros, igual ao Hub/Entrada, RN-INF-22). */
export const LIMITE_REGISTROS_LOTE_REST = LIMITE_REGISTROS_LOTE;
/** Fração padrão acima da qual a carga completa entra em `aguardando_confirmacao` (30%, RN-INF-22). */
export const LIMITE_INATIVACAO_PADRAO_PCT = 0.3;
/** Janela máxima para confirmar a inativação suspensa de uma carga completa (7 dias, RN-INF-22). */
export const JANELA_CONFIRMACAO_INATIVACAO_DIAS = 7;

export const MODOS_LOTE_REST = ModoLote.options;
export const ModoLoteRest = ModoLote;
export type ModoLoteRest = z.infer<typeof ModoLoteRest>;

export const ESTADOS_LOTE_REST = [...ESTADOS_LOTE_HUB, 'aguardando_confirmacao'] as const;
export const EstadoLoteRest = z.enum(ESTADOS_LOTE_REST);
export type EstadoLoteRest = z.infer<typeof EstadoLoteRest>;

export const SessaoLoteRest = SessaoLote;
export type SessaoLoteRest = z.infer<typeof SessaoLoteRest>;

/** Corpo de `POST /v1/<recurso>/lotes` (RN-INF-22, ADR 0027 §5.1). */
export const RequisicaoLoteRest = z
  .object({
    versao_contrato: z.literal('v1'),
    /** Opcional na URL `/v1/<recurso>/lotes`; aceito quando coerente com o recurso da rota. */
    entidade: z.union([RecursoApiRest, EntidadeHub]).optional(),
    modo: ModoLoteRest,
    enviado_em: Instante,
    cursor: CursorHub.nullable().optional(),
    sessao: SessaoLoteRest.optional(),
    registros: z.array(RegistroLote).max(LIMITE_REGISTROS_LOTE_REST),
    linhas_invalidas: z.array(LinhaInvalidaHub).max(500).default([]),
    linhas_invalidas_omitidas: z.number().int().min(0).default(0),
  })
  .superRefine((c, ctx) => {
    if (c.modo === 'completo' && !c.sessao) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['sessao'],
        message: 'carga completa exige sessao (RN-INF-22)',
      });
    }
    if (c.modo === 'delta' && c.sessao) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['sessao'],
        message: 'lote delta não aceita sessao',
      });
    }
  });
export type RequisicaoLoteRest = z.infer<typeof RequisicaoLoteRest>;

/** Resposta `202 Accepted` de `POST /v1/<recurso>/lotes` (ADR 0027 §5.1). */
export const LoteAceitoRest = z.object({
  lote_id: UuidRest,
  status: z.literal('recebido'),
  recurso: RecursoApiRest,
  modo: ModoLoteRest,
  recebidos: z.number().int().nonnegative(),
  repetido: z.boolean().optional(),
  consulta: z.string().min(1),
});
export type LoteAceitoRest = z.infer<typeof LoteAceitoRest>;

/** Resumo da trava de inativação no modo `completo` (`RN-INF-22`), estendendo `InativacaoLote` do `hub-v1`. */
export const InativacaoLoteRest = InativacaoLote.extend({
  expira_em: Instante.nullish(),
  confirmacao_requerida: z.boolean().optional(),
});
export type InativacaoLoteRest = z.infer<typeof InativacaoLoteRest>;

/** Resposta `200 OK` de `GET /v1/lotes/:id` (ADR 0027 §5.1, compatível com `LoteResultado` + `aguardando_confirmacao`). */
export const RespostaLoteRest = z.object({
  lote_id: UuidRest,
  recurso: RecursoApiRest,
  entidade: EntidadeHub.optional(),
  modo: ModoLoteRest,
  status: EstadoLoteRest,
  contagens: ContagensLote,
  erros: z.array(LinhaErroHub),
  avisos: z.array(AvisoLinhaHub),
  cursor: CursorHub.nullable(),
  invalidas_omitidas: z.number().int().nonnegative().nullish(),
  erros_total: z.number().int().nonnegative().nullish(),
  erros_omitidos: z.number().int().nonnegative().nullish(),
  inativacao: InativacaoLoteRest.nullish(),
  inativadas: z.number().int().nonnegative().default(0),
  recebido_em: Instante,
  concluido_em: Instante.nullable(),
});
export type RespostaLoteRest = z.infer<typeof RespostaLoteRest>;

/**
 * Avalia a trava de segurança de carga completa (`RN-INF-22`):
 * se `candidatos / totalAtivos > limitePct` (padrão 0,30 = 30%), exige confirmação explícita.
 */
export function avaliarTravaInativacao(
  candidatos: number,
  totalAtivos: number,
  limitePct = LIMITE_INATIVACAO_PADRAO_PCT,
): { readonly excede: boolean; readonly percentual: number } {
  if (!Number.isInteger(candidatos) || candidatos < 0 || !Number.isInteger(totalAtivos) || totalAtivos < 0) {
    throw new RangeError('candidatos e totalAtivos devem ser inteiros não-negativos');
  }
  if (!Number.isFinite(limitePct) || limitePct <= 0 || limitePct > 1) {
    throw new RangeError('limitePct deve estar entre (0, 1]');
  }
  if (totalAtivos === 0 || candidatos === 0) {
    return { excede: false, percentual: 0 };
  }
  const percentual = candidatos / totalAtivos;
  return { excede: percentual > limitePct, percentual };
}

// ---------------------------------------------------------------------------------------------------------------------
// 6. Envelope de erro padronizado (ADR 0027 §3.3 e §3.4)
// ---------------------------------------------------------------------------------------------------------------------

export const CODIGOS_ERRO_API_REST = [
  'VALIDACAO',
  'NAO_AUTENTICADO',
  'EMPRESA_INATIVA',
  'MODULO_INATIVO',
  'ESCOPO_INSUFICIENTE',
  'NAO_ENCONTRADO',
  'METODO_NAO_PERMITIDO',
  'CONFLITO',
  'PRECONDICAO_FALHOU',
  'ARQUIVO_GRANDE',
  'LOTE_MUITO_GRANDE',
  'MUITAS_TENTATIVAS',
  'ERRO_INTERNO',
  'INDISPONIVEL',
  'TEMPO_ESGOTADO',
] as const;

export type CodigoErroTecnicoApiRest = (typeof CODIGOS_ERRO_API_REST)[number];

/** Código oficial de erro: código técnico `UPPER_SNAKE` ou código de regra de negócio (`RN-*-NN`). */
export const CodigoErroApiRest = z.union([
  z.enum(CODIGOS_ERRO_API_REST),
  z.string().regex(PADRAO_RN, 'Código de regra de negócio inválido'),
]);
export type CodigoErroApiRest = z.infer<typeof CodigoErroApiRest>;

const ValorDetalheRest = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.null(),
  z.array(z.union([z.string(), z.number()])),
]);

/** Envelope de erro oficial da API REST `/v1/...` (compatível com `ErroApi` e alinhado à RFC 9457). */
export const ErroApiRest = z.object({
  codigo: CodigoErroApiRest,
  mensagem: z.string().min(1).max(500),
  campos: z.record(z.string(), z.string()).optional(),
  detalhes: z.record(z.string(), ValorDetalheRest).optional(),
  request_id: z.string().min(1).max(128).optional(),
});
export type ErroApiRest = z.infer<typeof ErroApiRest>;

// ---------------------------------------------------------------------------------------------------------------------
// 7. Webhooks: eventos canônicos `@v1` e assinatura HMAC-SHA256 com anti-replay e janela dupla (RN-INF-23)
// ---------------------------------------------------------------------------------------------------------------------

/** Janela anti-replay oficial para `X-Macuxi-Webhook-Timestamp` (±5 minutos, RN-INF-23). */
export const JANELA_ANTI_REPLAY_WEBHOOK_S = 300;
/** Janela dupla de rotação do segredo de assinatura de webhook (24 horas, RN-INF-23). */
export const JANELA_ROTACAO_SEGREDO_WEBHOOK_H = 24;
/** Número máximo de tentativas de entrega antes de mover para a DLQ (RN-INF-23). */
export const MAX_TENTATIVAS_WEBHOOK = 10;
/** Número de falhas consecutivas em DLQ que aciona o circuit breaker do webhook (ADR 0027 §7.3). */
export const LIMITE_CIRCUIT_BREAKER_WEBHOOK = 50;
/** Cronograma de backoff exponencial em segundos (~24 h em 10 tentativas, ADR 0027 §7.3). */
export const BACKOFF_WEBHOOK_SEGUNDOS = Object.freeze([10, 30, 120, 300, 900, 1800, 3600, 7200, 21600, 43200] as const);

/** Prefixo padrão das novas chaves geradas pela API REST Central (`mk_live_` + 43 chars base64url = 51 chars). */
export const PREFIXO_CHAVE_API_REST = 'mk_live_' as const;
/** Prefixo padrão dos segredos de assinatura de webhook (`whsec_` + 43 chars base64url = 49 chars). */
export const PREFIXO_SEGREDO_WEBHOOK = 'whsec_' as const;

/**
 * Chave aceita na API REST Central (`Authorization: Bearer <chave>`):
 * - Chaves novas emitidas pelo portal `/config`: `mk_live_<43 base64url>` (51 chars, 256 bits de entropia);
 * - Chaves legadas migradas por backfill de `cadastros.entrada_credencial` (`0122`): `<43 base64url>` (43 chars).
 */
export const ChaveApiRest = z
  .string()
  .regex(/^(?:mk_live_[A-Za-z0-9_-]{43}|[A-Za-z0-9_-]{43})$/, 'Chave da API REST inválida');
export type ChaveApiRest = z.infer<typeof ChaveApiRest>;

/** Extrai prefixo de 8 caracteres (`^[A-Za-z0-9_-]{8}$`) para exibição/identificação sem expor a chave. */
export function prefixoChaveApiRest(chave: string): string {
  return chave.startsWith(PREFIXO_CHAVE_API_REST)
    ? chave.slice(PREFIXO_CHAVE_API_REST.length, PREFIXO_CHAVE_API_REST.length + 8)
    : chave.slice(0, 8);
}

/** Segredo de assinatura HMAC de webhook (`whsec_<43 base64url>`). */
export const SegredoWebhookApiRest = z
  .string()
  .regex(/^whsec_[A-Za-z0-9_-]{43}$/, 'Segredo de webhook inválido');
export type SegredoWebhookApiRest = z.infer<typeof SegredoWebhookApiRest>;

/** Os 19 eventos de domínio assináveis em `plataforma.api_webhook.eventos` (exclui o sintético `plataforma.webhook.teste@v1`). */
export const EVENTOS_WEBHOOK_ASSINAVEIS = Object.freeze([
  'cadastros.filial.alterada@v1',
  'cadastros.vendedor.alterado@v1',
  'cadastros.catalogo_no.alterado@v1',
  'cadastros.condicao_pagamento.alterada@v1',
  'cadastros.produto.alterado@v1',
  'cadastros.preco.alterado@v1',
  'cadastros.estoque.alterado@v1',
  'cadastros.cliente.alterado@v1',
  'cadastros.cliente_endereco.alterado@v1',
  'cadastros.pre_cadastro.decidido@v1',
  'pedido.pedido.recebido@v1',
  'pedido.pedido.aprovado@v1',
  'pedido.pedido.recusado@v1',
  'pedido.pedido.cancelado@v1',
  'pedido.pedido.faturado@v1',
  'faturamento.titulo.gerado@v1',
  'faturamento.titulo.baixado@v1',
  'faturamento.nota.autorizada@v1',
  'faturamento.nota.cancelada@v1',
] as const);
export const EventoWebhookAssinavel = z.enum(EVENTOS_WEBHOOK_ASSINAVEIS);
export type EventoWebhookAssinavel = z.infer<typeof EventoWebhookAssinavel>;

/** Catálogo completo de eventos públicos `@v1` de Webhooks da ADR 0027 §7.1 (inclui o teste sintético). */
export const EVENTOS_WEBHOOK_API_REST = Object.freeze([
  ...EVENTOS_WEBHOOK_ASSINAVEIS,
  'plataforma.webhook.teste@v1',
] as const);

export const EventoWebhookApiRest = z.enum(EVENTOS_WEBHOOK_API_REST);
export type EventoWebhookApiRest = z.infer<typeof EventoWebhookApiRest>;

/** Os 6 eventos canônicos `@v1` centrais do fluxo operacional e teste de conexão (ADR 0027 §7.1). */
export const EVENTOS_WEBHOOK_CANONICOS_V1 = Object.freeze([
  'pedido.pedido.recebido@v1',
  'pedido.pedido.faturado@v1',
  'faturamento.titulo.gerado@v1',
  'faturamento.nota.autorizada@v1',
  'faturamento.nota.cancelada@v1',
  'plataforma.webhook.teste@v1',
] as const satisfies readonly EventoWebhookApiRest[]);
export type EventoWebhookCanonicoV1 = (typeof EVENTOS_WEBHOOK_CANONICOS_V1)[number];

/** Escopos exigidos por evento público de webhook (qualquer um dos listados libera o despacho; lista vazia = evento de teste). */
export const ESCOPOS_POR_EVENTO_WEBHOOK: Readonly<Record<EventoWebhookApiRest, readonly EscopoApiRest[]>> = Object.freeze({
  'cadastros.filial.alterada@v1': Object.freeze(['filiais:webhook'] as const),
  'cadastros.vendedor.alterado@v1': Object.freeze(['vendedores:webhook'] as const),
  'cadastros.catalogo_no.alterado@v1': Object.freeze(['catalogo:webhook'] as const),
  'cadastros.condicao_pagamento.alterada@v1': Object.freeze(['formas-pagamento:webhook', 'prazos-pagamento:webhook'] as const),
  'cadastros.produto.alterado@v1': Object.freeze(['produtos:webhook'] as const),
  'cadastros.preco.alterado@v1': Object.freeze(['precos:webhook'] as const),
  'cadastros.estoque.alterado@v1': Object.freeze(['estoque:webhook'] as const),
  'cadastros.cliente.alterado@v1': Object.freeze(['clientes:webhook'] as const),
  'cadastros.cliente_endereco.alterado@v1': Object.freeze(['enderecos:webhook'] as const),
  'cadastros.pre_cadastro.decidido@v1': Object.freeze(['pre-cadastros:webhook'] as const),
  'pedido.pedido.recebido@v1': Object.freeze(['pedidos:webhook'] as const),
  'pedido.pedido.aprovado@v1': Object.freeze(['pedidos:webhook'] as const),
  'pedido.pedido.recusado@v1': Object.freeze(['pedidos:webhook'] as const),
  'pedido.pedido.cancelado@v1': Object.freeze(['pedidos:webhook'] as const),
  'pedido.pedido.faturado@v1': Object.freeze(['pedidos:webhook'] as const),
  'faturamento.titulo.gerado@v1': Object.freeze(['titulos:webhook'] as const),
  'faturamento.titulo.baixado@v1': Object.freeze(['titulos:webhook'] as const),
  'faturamento.nota.autorizada@v1': Object.freeze(['notas-fiscais:webhook'] as const),
  'faturamento.nota.cancelada@v1': Object.freeze(['notas-fiscais:webhook'] as const),
  'plataforma.webhook.teste@v1': Object.freeze([] as const),
});

/** Normaliza nome interno da outbox (`modulo.entidade.fato@1`) para o formato público de webhook (`@v1`, ADR 0027 §7.1). */
export function normalizarEventoOutboxParaWebhook(eventoInterno: string): string {
  return eventoInterno.replace(/@([1-9][0-9]*)$/, '@v$1');
}

/** Envelope JSON padrão enviado em todo `POST` de webhook (ADR 0027 §7.2). */
export const EnvelopeWebhookRest = z.object({
  id: UuidRest,
  evento: EventoWebhookApiRest,
  tenant_codigo: z.string().min(1).max(60),
  ocorrido_em: Instante,
  dados: z.record(z.unknown()),
});
export type EnvelopeWebhookRest = z.infer<typeof EnvelopeWebhookRest>;

const PADRAO_HEX_SHA256 = /^[0-9a-f]{64}$/;
const PADRAO_TIMESTAMP_S = /^\d{1,12}$/;

function calcularHmacHex(segredo: string, timestampS: number, corpoUtf8: string): string {
  return createHmac('sha256', Buffer.from(segredo, 'utf8'))
    .update(`${timestampS}.${corpoUtf8}`, 'utf8')
    .digest('hex');
}

/**
 * Gera o cabeçalho `X-Macuxi-Webhook-Signature` (`t=<ts>,v1=<hex>[,v1=<hex_anterior>]`, RN-INF-23).
 * Quando `segredoAnterior` está ativo durante a janela dupla de rotação de 24 h, inclui ambas as assinaturas `v1`.
 */
export function assinarWebhookHmac(entrada: {
  segredo: string;
  segredoAnterior?: string | null;
  timestampS: number;
  corpoUtf8: string;
}): string {
  if (!entrada.segredo || entrada.segredo.trim().length === 0) {
    throw new RangeError('assinarWebhookHmac: segredo obrigatório');
  }
  if (!Number.isInteger(entrada.timestampS) || entrada.timestampS < 0) {
    throw new RangeError('assinarWebhookHmac: timestampS deve ser inteiro não-negativo em segundos');
  }
  const partes = [`t=${entrada.timestampS}`, `v1=${calcularHmacHex(entrada.segredo, entrada.timestampS, entrada.corpoUtf8)}`];
  if (entrada.segredoAnterior && entrada.segredoAnterior.trim().length > 0) {
    partes.push(`v1=${calcularHmacHex(entrada.segredoAnterior, entrada.timestampS, entrada.corpoUtf8)}`);
  }
  return partes.join(',');
}

/**
 * Monta o envelope JSON (`EnvelopeWebhookRest`) e os cabeçalhos HTTP assinados com HMAC-SHA256 da ADR 0027 §7.2
 * (`X-Macuxi-Webhook-Id`, `X-Macuxi-Webhook-Event`, `X-Macuxi-Webhook-Timestamp`, `X-Macuxi-Webhook-Signature`),
 * suportando a janela dupla de rotação de 24 h (`segredoAnterior`).
 */
export function assinarWebhookApiRest(entrada: {
  readonly id: string;
  readonly evento: EventoWebhookApiRest;
  readonly tenantCodigo: string;
  readonly ocorridoEm: string;
  readonly dados: Record<string, unknown>;
  readonly segredo: string;
  readonly segredoAnterior?: string | null;
  readonly timestampS: number;
}): { readonly corpoUtf8: string; readonly cabecalhos: Readonly<Record<string, string>> } {
  const envelope = EnvelopeWebhookRest.parse({
    id: entrada.id,
    evento: entrada.evento,
    tenant_codigo: entrada.tenantCodigo,
    ocorrido_em: entrada.ocorridoEm,
    dados: entrada.dados,
  });
  const corpoUtf8 = JSON.stringify(envelope);
  const assinatura = assinarWebhookHmac({
    segredo: entrada.segredo,
    ...(entrada.segredoAnterior !== undefined ? { segredoAnterior: entrada.segredoAnterior } : {}),
    timestampS: entrada.timestampS,
    corpoUtf8,
  });
  return {
    corpoUtf8,
    cabecalhos: Object.freeze({
      'content-type': 'application/json; charset=utf-8',
      'user-agent': 'macuxierp-webhook/1.0',
      'x-macuxi-webhook-id': envelope.id,
      'x-macuxi-webhook-event': envelope.evento,
      'x-macuxi-webhook-timestamp': String(entrada.timestampS),
      'x-macuxi-webhook-signature': assinatura,
    }),
  };
}

export type MotivoAssinaturaWebhookInvalida =
  | 'cabecalho_invalido'
  | 'segredo_ausente'
  | 'timestamp_fora_da_janela'
  | 'assinatura_invalida';

export type ResultadoVerificacaoWebhook =
  | { readonly ok: true; readonly timestampS: number }
  | { readonly ok: false; readonly motivo: MotivoAssinaturaWebhookInvalida; readonly timestampS?: number };

/**
 * Verifica `X-Macuxi-Webhook-Signature` usando `timingSafeEqual`, janela anti-replay (±5 min) e suporte a janela dupla
 * de segredos (`RN-INF-23`). Aceita tanto múltiplos `v1=` no cabeçalho quanto múltiplos segredos no receptor.
 */
export function verificarAssinaturaWebhookHmac(entrada: {
  assinaturaCabecalho: string;
  segredos: string | readonly string[];
  corpoUtf8: string;
  agoraS?: number;
  janelaSegundos?: number;
}): ResultadoVerificacaoWebhook {
  const listaSegredos = (typeof entrada.segredos === 'string' ? [entrada.segredos] : entrada.segredos)
    .filter((s) => typeof s === 'string' && s.trim().length > 0);
  if (listaSegredos.length === 0) {
    return { ok: false, motivo: 'segredo_ausente' };
  }

  if (typeof entrada.assinaturaCabecalho !== 'string' || entrada.assinaturaCabecalho.trim().length === 0) {
    return { ok: false, motivo: 'cabecalho_invalido' };
  }

  let timestampS: number | null = null;
  const assinaturasV1: Buffer[] = [];

  for (const trechoBruto of entrada.assinaturaCabecalho.split(',')) {
    const trecho = trechoBruto.trim();
    if (!trecho) continue;
    const eq = trecho.indexOf('=');
    if (eq <= 0) return { ok: false, motivo: 'cabecalho_invalido' };
    const chave = trecho.slice(0, eq).trim();
    const valor = trecho.slice(eq + 1).trim();
    if (chave === 't') {
      if (timestampS !== null || !PADRAO_TIMESTAMP_S.test(valor)) {
        return { ok: false, motivo: 'cabecalho_invalido' };
      }
      timestampS = Number(valor);
    } else if (chave === 'v1') {
      const hex = valor.toLowerCase();
      if (!PADRAO_HEX_SHA256.test(hex)) {
        return { ok: false, motivo: 'cabecalho_invalido' };
      }
      assinaturasV1.push(Buffer.from(hex, 'hex'));
    }
  }

  if (timestampS === null || assinaturasV1.length === 0) {
    return { ok: false, motivo: 'cabecalho_invalido' };
  }

  const agoraS = entrada.agoraS ?? Math.floor(Date.now() / 1000);
  const janela = entrada.janelaSegundos ?? JANELA_ANTI_REPLAY_WEBHOOK_S;
  if (!Number.isFinite(agoraS) || !Number.isFinite(janela) || janela < 0 || Math.abs(agoraS - timestampS) > janela) {
    return { ok: false, motivo: 'timestamp_fora_da_janela', timestampS };
  }

  let casou = false;
  for (const segredo of listaSegredos) {
    const esperado = Buffer.from(calcularHmacHex(segredo, timestampS, entrada.corpoUtf8), 'hex');
    for (const recebido of assinaturasV1) {
      if (recebido.length === esperado.length && timingSafeEqual(recebido, esperado)) {
        casou = true;
      }
    }
  }

  return casou
    ? { ok: true, timestampS }
    : { ok: false, motivo: 'assinatura_invalida', timestampS };
}

// ---------------------------------------------------------------------------------------------------------------------
// 8. Contratos de rotas, credencial autenticada, envelopes padronizados e helpers puros (Fase 1D, ADR 0027 §§3–6, §9)
// ---------------------------------------------------------------------------------------------------------------------

/** Intervalo mínimo (em segundos) entre atualizações consecutivas de `plataforma.api_credencial.ultimo_uso_em`. */
export const INTERVALO_ULTIMO_USO_API_REST_S = 60;

/** Credencial lida antes da transação do tenant via `plataforma.api_autenticar(p_conector_id)`. Nunca vai a log. */
export interface CredencialApiRestArmazenada {
  readonly tenant_id: string;
  readonly credencial_id: string;
  /** HMAC-SHA256(pepper, chave) em hex minúsculo (64 caracteres). */
  readonly chave_hmac: string;
  /** Lista de escopos gravada em `plataforma.api_credencial.escopos`. */
  readonly escopos: readonly string[];
}

/** Credencial autenticada pela API REST Central após validação HMAC em tempo constante (`RN-INF-15`). */
export interface CredencialApiRestAutenticada {
  readonly tenant_id: string;
  readonly credencial_id: string;
  readonly conector_id: string;
  readonly escopos: readonly EscopoApiRest[];
}

/** Porta da credencial unificada da API REST (`plataforma.api_credencial` / `plataforma.api_autenticar`, migração 0122). */
export interface PortaCredencialApiRest {
  buscar(tx: Transacao, conectorId: string): Promise<CredencialApiRestArmazenada | null>;
  /** Atualização leve e não bloqueante de `ultimo_uso_em` no tenant (RLS ativo, throttle de 60 s). */
  registrarUso?(tx: Transacao, credencialId: string, agora: Date): Promise<void>;
}

/** Contexto entregue às rotas da API REST Central sob `/v1/*` (já na transação com RLS `app.tenant_id`). */
export interface ContextoApiRest extends Pick<ContextoRota, 'tx' | 'request_id' | 'agora' | 'publicar' | 'auditar' | 'enfileirar'> {
  readonly credencial: CredencialApiRestAutenticada;
  readonly fuso: string;
  /** IP de origem já truncado (`/24` IPv4, `/48` IPv6; `RN-INF-21`). */
  readonly ip_origem: string | null;
}

/**
 * Declaração pura de uma rota da API REST Central (`/v1/...`), usada pelos módulos nas Fases 2 e 3 sem depender do Fastify.
 * - Se `recurso` + `acao` forem declarados, a API aplica automaticamente a ordem `RN-INF-16`/`RN-INF-19`:
 *   autenticação → RLS → empresa ativa → licença do módulo dono → ação permitida → escopo `<recurso>:<acao>`.
 * - Para rotas transversais (ex.: `/sinal`, `/lotes/:id`, `/cursores/:entidade`), informe `modulo` (e verifique escopos
 *   específicos no handler quando depender do recurso do lote/entidade).
 */
export interface RotaApiRest<TC = unknown, TQ = unknown> {
  readonly metodo: MetodoHttp;
  /** Relativo a `/v1`, começando com `/` (ex.: `/clientes`, `/clientes/:id`, `/clientes/lotes`, `/lotes/:id`). */
  readonly caminho: string;
  readonly recurso?: RecursoApiRest;
  readonly acao?: AcaoEscopoRest;
  /** Módulo dono quando a rota for transversal (sem `recurso`). Quando `recurso` existe, infere de `METADADOS_RECURSOS_REST`. */
  readonly modulo?: ModuloId;
  readonly corpo?: z.ZodType<TC, z.ZodTypeDef, unknown>;
  readonly consulta?: z.ZodType<TQ, z.ZodTypeDef, unknown>;
  /** `Idempotency-Key` em `plataforma.idempotencia` por 24 h (`RN-INF-17`). */
  readonly idempotencia?: 'opcional' | 'obrigatoria';
  /** Limite do corpo JSON em bytes (padrão: `TAMANHO_MAXIMO_ARQUIVO`; em lotes use `TAMANHO_MAXIMO_MULTIPART`). */
  readonly limiteCorpoBytes?: number;
  readonly tempoMaximoMs?: number;
  executar(c: ContextoApiRest, e: EntradaRota<TC, TQ>): Promise<RespostaRota>;
}

/** Ajuda de tipo para declarar uma rota da API REST Central (`/v1/...`) com inferência de `corpo` e `consulta`. */
export function definirRotaApiRest<TC = undefined, TQ = undefined>(r: RotaApiRest<TC, TQ>): RotaApiRest {
  return r as unknown as RotaApiRest;
}

const MOTIVOS_IDENTIFICADOR_REST: Readonly<Record<MotivoIdentificadorRestInvalido, string>> = Object.freeze({
  vazio: 'Informe um UUID válido ou um external_id com prefixo ext:.',
  uuid_invalido: 'Identificador deve ser um UUID válido ou usar o prefixo explícito ext:<external_id>.',
  external_id_invalido: 'external_id após ext: deve ter entre 1 e 200 caracteres sem caracteres de controle.',
  percent_encoding_invalido: 'Codificação URL inválida após o prefixo ext:.',
});

/**
 * Valida e desambigua `:id` nas rotas `/v1/<recurso>/:id` (`RN-INF-24`), usando `jaDecodificado: true` por padrão
 * (compatível com `request.params.id` do Fastify). Em caso de erro lança `400 VALIDACAO` sem ecoar o valor (LGPD).
 */
export function exigirIdentificadorRest(
  bruto: string,
  opcoes?: { readonly jaDecodificado?: boolean; readonly campo?: string },
): IdentificadorRest {
  const resultado = analisarIdentificadorRest(bruto, { jaDecodificado: opcoes?.jaDecodificado ?? true });
  if (!resultado.ok) {
    const campo = opcoes?.campo ?? 'id';
    throw erros.validacao({ [campo]: MOTIVOS_IDENTIFICADOR_REST[resultado.motivo] });
  }
  return resultado.identificador;
}

/** Envelope padronizado para item único (200 OK ou 201 Created com `Location`, ADR 0027 §3.3). */
export function envelopeItemRest<T extends Record<string, unknown>>(
  item: T,
  opcoes?: { readonly status?: 200 | 201 | 202; readonly location?: string; readonly cabecalhos?: Readonly<Record<string, string>> },
): RespostaRota {
  const cabecalhos: Record<string, string> = { ...(opcoes?.cabecalhos ?? {}) };
  if (opcoes?.location) cabecalhos.location = opcoes.location;
  return {
    status: opcoes?.status ?? 200,
    corpo: item,
    ...(Object.keys(cabecalhos).length > 0 ? { cabecalhos } : {}),
  };
}

/**
 * Envelope padronizado de lista paginada delta (`GET /v1/<recurso>`, ADR 0027 §4).
 * Espera até `limite + 1` itens ordenados por `(updated_at ASC, id ASC)` para determinar `tem_mais` sem `COUNT(*)`.
 */
export function envelopeListaDeltaRest<T extends { readonly id: string; readonly updated_at: string }>(entrada: {
  readonly itens: readonly T[];
  readonly limite: number;
  readonly servidorEm: Date | string;
}): RespostaRota {
  if (!Number.isInteger(entrada.limite) || entrada.limite < LIMITE_LISTA_DELTA_MIN || entrada.limite > LIMITE_LISTA_DELTA_MAX) {
    throw new RangeError(`envelopeListaDeltaRest: limite deve estar entre ${LIMITE_LISTA_DELTA_MIN} e ${LIMITE_LISTA_DELTA_MAX}`);
  }
  const servidorEmIso = entrada.servidorEm instanceof Date ? entrada.servidorEm.toISOString() : entrada.servidorEm;
  const temMais = entrada.itens.length > entrada.limite;
  const pagina = temMais ? entrada.itens.slice(0, entrada.limite) : [...entrada.itens];
  const ultimo = pagina[pagina.length - 1];
  const proximoCursor = temMais && ultimo ? codificarCursorDelta({ updated_at: ultimo.updated_at, id: ultimo.id }) : null;
  return {
    status: 200,
    corpo: {
      itens: pagina,
      proximo_cursor: proximoCursor,
      tem_mais: temMais,
      servidor_em: servidorEmIso,
    },
  };
}

/**
 * Envelope padronizado de exclusão lógica (`DELETE /v1/<recurso>/:id`, `RN-INF-18`, ADR 0027 §3.3):
 * retorna `204 No Content` se o cliente enviar `Prefer: return=minimal`, ou `200 { id, external_id, deleted_at }`.
 */
export function envelopeExclusaoLogicaRest(
  entrada: { readonly id: string; readonly external_id: string | null; readonly deleted_at: Date | string },
  preferCabecalho?: string,
): RespostaRota {
  if (typeof preferCabecalho === 'string' && /(?:^|[,\s;])return=minimal(?:$|[,\s;])/i.test(preferCabecalho)) {
    return { status: 204 };
  }
  const deletedAtIso = entrada.deleted_at instanceof Date ? entrada.deleted_at.toISOString() : entrada.deleted_at;
  return {
    status: 200,
    corpo: {
      id: entrada.id,
      external_id: entrada.external_id,
      deleted_at: deletedAtIso,
    },
  };
}

/** Constrói `ErroApi` tipado no contrato da ADR 0027 §3.4 (`CodigoErroApiRest`, sem vazar dados pessoais). */
export function erroApiRest(
  status: StatusErroApi,
  codigo: CodigoErroApiRest,
  mensagem: string,
  opcoes?: { readonly campos?: CamposErro; readonly detalhes?: DetalhesErro },
): ErroApi {
  return new ErroApi(status, codigo, mensagem, opcoes?.campos, opcoes?.detalhes);
}

/** Cabeçalho `Allow` canônico para respostas `405 METODO_NAO_PERMITIDO` por recurso (ADR 0027 §3.1 e `RN-INF-19`). */
export function allowParaRecursoRest(recurso: RecursoApiRest, rotaDeItem = false): string {
  if (recurso === 'notas-fiscais') return 'GET, HEAD';
  if (recurso === 'titulos') return 'GET, HEAD';
  if (recurso === 'pedidos') return rotaDeItem ? 'GET, HEAD, PATCH' : 'GET, HEAD, POST';
  if (recurso === 'pre-cadastros') return rotaDeItem ? 'GET, HEAD, PUT, PATCH, DELETE' : 'GET, HEAD, POST';
  return rotaDeItem ? 'GET, HEAD, PUT, PATCH, DELETE' : 'GET, HEAD, POST';
}
