/**
 * Contratos Zod da API REST Central para o recurso `/v1/pre-cadastros` (T-0168 Fase 3D, ADR 0027 §§2–6;
 * RF-INF-08, RN-INF-06, RN-INF-15 a RN-INF-18, RN-INF-20, RN-INF-21, RN-INF-24).
 *
 * Recurso operacional: aceita apenas `ler`, `escrever` e `webhook` (sem `/lotes`).
 * Regra LGPD (RN-INF-06 / RN-INF-21): nenhuma resposta expõe documento sem máscara ou payload bruto.
 */
import {
  CodigoErroFdv,
  criarRespostaListaDelta,
  DocumentoMascaradoFdv,
  ErroCampoClienteFdv,
  ERROS_RECUSA_CLIENTE_MAX_FDV,
  MAX_MOTIVO_RETORNO_CLIENTE_FDV,
  QueryListaDelta,
  SituacaoClienteRecebidoFdv,
} from '@macuxierp/platform-sdk';
import { z } from 'zod';

/** Limite da coluna `integracao_fdv.cliente_recebido.external_id` (migração 0057). */
export const EXTERNAL_ID_PRE_CADASTRO_MAX = 64;

const Uuid = z.string().uuid();
const InstanteUtc = z.string().datetime();
const InstanteComFuso = z.string().datetime({ offset: true });
const TextoOpcional = (max: number) => z.string().trim().max(max).nullish();
const CodigoFdv = z.string().regex(/^[0-9]{5,200}$/);

/** Status canônicos devolvidos pela API REST `/v1/pre-cadastros` (ADR 0027 §2.2). */
export const STATUS_PRE_CADASTRO_REST = ['pendente', 'vinculado', 'recusado'] as const;
export const StatusPreCadastroRest = z.enum(STATUS_PRE_CADASTRO_REST);
export type StatusPreCadastroRest = z.infer<typeof StatusPreCadastroRest>;

/** Sinônimos de aprovação/vínculo aceitos na API REST (filtro `?status=` e `PATCH`). */
export const STATUS_APROVACAO_PRE_CADASTRO_REST = ['aprovado', 'vinculado', 'aceito'] as const;
export type StatusAprovacaoPreCadastroRest = (typeof STATUS_APROVACAO_PRE_CADASTRO_REST)[number];

/** Sinônimos de recusa/rejeição aceitos na API REST (filtro `?status=` e `PATCH`). */
export const STATUS_RECUSA_PRE_CADASTRO_REST = ['recusado', 'rejeitado', 'rejeitado_erp'] as const;
export type StatusRecusaPreCadastroRest = (typeof STATUS_RECUSA_PRE_CADASTRO_REST)[number];

const STATUS_APROVACAO_SET: ReadonlySet<string> = new Set(STATUS_APROVACAO_PRE_CADASTRO_REST);
const STATUS_RECUSA_SET: ReadonlySet<string> = new Set(STATUS_RECUSA_PRE_CADASTRO_REST);

export function ehStatusAprovacaoPreCadastroRest(status: string): status is StatusAprovacaoPreCadastroRest {
  return STATUS_APROVACAO_SET.has(status);
}

export function ehStatusRecusaPreCadastroRest(status: string): status is StatusRecusaPreCadastroRest {
  return STATUS_RECUSA_SET.has(status);
}

/** Valores aceitos no filtro `?status=` de `GET /v1/pre-cadastros` (canônicos + sinônimos de domínio). */
export const FILTROS_STATUS_PRE_CADASTRO_REST = [
  'pendente',
  'recebido',
  'reenviado',
  ...STATUS_APROVACAO_PRE_CADASTRO_REST,
  ...STATUS_RECUSA_PRE_CADASTRO_REST,
] as const;
export const FiltroStatusPreCadastroRest = z.enum(FILTROS_STATUS_PRE_CADASTRO_REST);
export type FiltroStatusPreCadastroRest = z.infer<typeof FiltroStatusPreCadastroRest>;

/** Query de `GET /v1/pre-cadastros` (cursor delta opaco + filtro opcional por `status`, ADR 0027 §4). */
export const QueryPreCadastrosRest = QueryListaDelta.extend({
  status: FiltroStatusPreCadastroRest.optional(),
});
export type QueryPreCadastrosRest = z.infer<typeof QueryPreCadastrosRest>;

/** Corpo de `POST /v1/pre-cadastros` (recebimento idempotente de pré-cadastro externo). */
export const CorpoCriarPreCadastroRest = z.object({
  external_id: z.string().trim().min(1).max(EXTERNAL_ID_PRE_CADASTRO_MAX).optional(),
  cliente_uuid: Uuid.optional(),
  razao_social: z.string().trim().min(1).max(200),
  documento: z.string().trim().min(1).max(30),
  nome_fantasia: TextoOpcional(200),
  inscricao_estadual: TextoOpcional(30),
  telefone: TextoOpcional(40),
  contato_nome: TextoOpcional(120),
  email: TextoOpcional(200),
  logradouro: TextoOpcional(200),
  numero: TextoOpcional(40),
  complemento: TextoOpcional(200),
  bairro: TextoOpcional(120),
  cidade: TextoOpcional(120),
  uf: TextoOpcional(2),
  cep: TextoOpcional(12),
  latitude: z.number().finite().min(-90).max(90).nullish(),
  longitude: z.number().finite().min(-180).max(180).nullish(),
  filial_external_id: TextoOpcional(200),
  vendedor_external_id: TextoOpcional(200),
  codigo_fdv: CodigoFdv.nullish(),
  revisao: z.number().int().positive().optional(),
  recebido_em: InstanteComFuso.optional(),
});
export type CorpoCriarPreCadastroRest = z.infer<typeof CorpoCriarPreCadastroRest>;

/** Status aceitos no `PATCH /v1/pre-cadastros/:id` para registrar decisão/retorno. */
export const STATUS_DECISAO_PRE_CADASTRO_REST = [
  ...STATUS_APROVACAO_PRE_CADASTRO_REST,
  ...STATUS_RECUSA_PRE_CADASTRO_REST,
] as const;
export const StatusDecisaoPreCadastroRest = z.enum(STATUS_DECISAO_PRE_CADASTRO_REST);
export type StatusDecisaoPreCadastroRest = z.infer<typeof StatusDecisaoPreCadastroRest>;

/** Corpo de `PATCH /v1/pre-cadastros/:id` (atualização parcial de decisão/retorno ou metadados). */
export const CorpoAtualizarPreCadastroRest = z
  .object({
    status: StatusDecisaoPreCadastroRest.optional(),
    cliente_id: Uuid.nullish(),
    motivo: z.string().trim().min(1).max(MAX_MOTIVO_RETORNO_CLIENTE_FDV).nullish(),
    motivo_codigo: CodigoErroFdv.nullish(),
    erros: z.array(ErroCampoClienteFdv).min(1).max(ERROS_RECUSA_CLIENTE_MAX_FDV).nullish(),
    vendedor_external_id: TextoOpcional(200),
    codigo_fdv: CodigoFdv.nullish(),
    external_id: z.string().trim().min(1).max(EXTERNAL_ID_PRE_CADASTRO_MAX).nullish(),
  })
  .superRefine((corpo, ctx) => {
    const temAlteracao =
      corpo.status !== undefined
      || corpo.vendedor_external_id !== undefined
      || corpo.codigo_fdv !== undefined
      || corpo.external_id !== undefined;
    if (!temAlteracao) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [],
        message: 'Informe ao menos um campo para atualização do pré-cadastro.',
      });
      return;
    }

    if (corpo.status !== undefined && ehStatusAprovacaoPreCadastroRest(corpo.status)) {
      if (!corpo.cliente_id) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['cliente_id'],
          message: 'Aprovação/vínculo exige o identificador UUID do cliente no ERP (cliente_id).',
        });
      }
      if (corpo.motivo !== undefined && corpo.motivo !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['motivo'],
          message: 'Aprovação/vínculo não aceita motivo de recusa.',
        });
      }
      if (corpo.motivo_codigo !== undefined && corpo.motivo_codigo !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['motivo_codigo'],
          message: 'Aprovação/vínculo não aceita motivo_codigo de recusa.',
        });
      }
      if (corpo.erros !== undefined && corpo.erros !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['erros'],
          message: 'Aprovação/vínculo não aceita lista de erros.',
        });
      }
    } else if (corpo.status !== undefined && ehStatusRecusaPreCadastroRest(corpo.status)) {
      if (!corpo.motivo) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['motivo'],
          message: 'Recusa exige o motivo.',
        });
      }
      if (corpo.cliente_id !== undefined && corpo.cliente_id !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['cliente_id'],
          message: 'Recusa não aceita cliente_id.',
        });
      }
    } else {
      if (corpo.cliente_id !== undefined || corpo.motivo !== undefined || corpo.motivo_codigo !== undefined || corpo.erros !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['status'],
          message: 'Informe status ao enviar dados de decisão (cliente_id, motivo, motivo_codigo ou erros).',
        });
      }
    }
  });
export type CorpoAtualizarPreCadastroRest = z.infer<typeof CorpoAtualizarPreCadastroRest>;

/** Representação pública de um pré-cadastro na API REST `/v1/pre-cadastros` (LGPD: documento sempre mascarado, sem payload). */
export const PreCadastroRest = z.object({
  id: Uuid,
  external_id: z.string().max(EXTERNAL_ID_PRE_CADASTRO_MAX).nullable(),
  cliente_uuid: Uuid,
  ativo: z.boolean(),
  revisao: z.number().int().positive(),
  codigo_fdv: z.string().nullable(),
  razao_social: z.string().min(1).max(200),
  documento_mascarado: DocumentoMascaradoFdv.nullable(),
  vendedor_external_id: z.string().max(200).nullable(),
  status: StatusPreCadastroRest,
  situacao: SituacaoClienteRecebidoFdv,
  cliente_id: Uuid.nullable(),
  cliente_external_id: z.string().nullable().optional(),
  motivo: z.string().max(MAX_MOTIVO_RETORNO_CLIENTE_FDV).nullable(),
  motivo_codigo: CodigoErroFdv.nullable(),
  erros: z.array(ErroCampoClienteFdv).max(ERROS_RECUSA_CLIENTE_MAX_FDV),
  recebido_em: InstanteUtc,
  decidido_em: InstanteUtc.nullable(),
  expurgado: z.boolean(),
  created_at: InstanteUtc,
  updated_at: InstanteUtc,
  deleted_at: InstanteUtc.nullable(),
});
export type PreCadastroRest = z.infer<typeof PreCadastroRest>;

/** Envelope paginado delta de `GET /v1/pre-cadastros` (ADR 0027 §4). */
export const RespostaListaPreCadastrosRest = criarRespostaListaDelta(PreCadastroRest);
export type RespostaListaPreCadastrosRest = z.infer<typeof RespostaListaPreCadastrosRest>;
