/**
 * Contratos Zod e caminhos do portal `/config` para a tela `Plataforma › Integração` da API REST Central
 * (T-0168 Fase 3C, ADR 0027 §§6, 7 e 9.2, migração 0123; RF-INF-06..11, RN-INF-15..25, RN-CORE-42).
 *
 * Sem Node: compartilhado entre `apps/api`, `apps/web` e os testes.
 * Nunca expõe `chave_hmac`, `chave_cifrada`, `segredo_cifrado`, `segredo_anterior_cifrado` nem payload de entrega (LGPD).
 */
import { z } from 'zod';
import {
  ChaveApiRest,
  EscopoApiRestSchema,
  EstadoLoteRest,
  EventoWebhookApiRest,
  EventoWebhookAssinavel,
  ListaEscoposApiRest,
  SegredoWebhookApiRest,
} from './api-v1';
import { PADRAO_UUID } from './banco';
import { ConectorIdEntrada } from './entrada';
import { Instante } from './hub-v1';
import { NomeIntegracao } from './portal-integracao';

const Uuid = z.string().regex(PADRAO_UUID, 'UUID inválido');
const PrefixoApiRest = z.string().regex(/^[A-Za-z0-9_-]{8}$/, 'Prefixo inválido');
const semControleNemEspaco = (v: string): boolean =>
  [...v].every((ch) => {
    const code = ch.charCodeAt(0);
    return code > 0x20 && code !== 0x7f;
  });

/** URL de destino de webhook (http/https, até 500 chars, sem espaços nem caracteres de controle; igual ao CHECK da 0122). */
export const UrlWebhookApiRest = z
  .string()
  .trim()
  .min(8, 'Informe a URL do webhook')
  .max(500, 'URL do webhook muito longa')
  .regex(/^https?:\/\//, 'A URL deve começar com https:// ou http://')
  .refine(semControleNemEspaco, 'A URL não pode conter espaços ou caracteres de controle')
  .refine((v) => {
    try {
      const u = new URL(v);
      return (u.protocol === 'https:' || u.protocol === 'http:') && u.hostname.length > 0 && !u.username && !u.password;
    } catch {
      return false;
    }
  }, 'URL do webhook inválida');
export type UrlWebhookApiRest = z.infer<typeof UrlWebhookApiRest>;

/** Caminhos relativos a `/v1/plataforma` (fonte única para `apps/api`, `apps/web` e testes). */
export const CAMINHOS_API_REST_PLATAFORMA = Object.freeze({
  /** `GET`: lista credenciais da empresa + webhooks associados; `POST`: cria credencial (`201`, chave uma única vez, `no-store`). */
  credenciais: '/empresas/:id/integracoes/credenciais',
  /** `PATCH`: edita `nome` e/ou `escopos` de credencial ativa. */
  credencial: '/empresas/:id/integracoes/credenciais/:credencialId',
  /** `POST`: rotaciona chave da credencial ativa (`200`, chave uma única vez, `no-store`). */
  credencialRotacionar: '/empresas/:id/integracoes/credenciais/:credencialId/rotacionar',
  /** `POST`: revoga imediatamente credencial ativa (`integracao × inativar`). */
  credencialRevogar: '/empresas/:id/integracoes/credenciais/:credencialId/revogar',
  /** `POST` (`confirmarSenha: true`, `no-store`): copia chave ativa (`RN-CORE-42`, 422 se sem cópia cifrada). */
  credencialCopiar: '/empresas/:id/integracoes/credenciais/:credencialId/copiar',
  /** `GET` (`?credencial_id=`): lista webhooks; `POST`: cria webhook (`201`, segredo `whsec_` uma única vez, `no-store`). */
  webhooks: '/empresas/:id/integracoes/webhooks',
  /** `PUT`: edita webhook (`url`, `eventos`, `ativo`, `credencial_id` opcional). */
  webhook: '/empresas/:id/integracoes/webhooks/:webhookId',
  /** `POST`: rotaciona segredo do webhook com janela dupla de 24 h (`200`, novo segredo uma única vez, `no-store`). */
  webhookRotacionarSegredo: '/empresas/:id/integracoes/webhooks/:webhookId/rotacionar-segredo',
  /** `POST`: enfileira entrega de teste `plataforma.webhook.teste@v1` para despacho assinado HMAC pelo worker. */
  webhookTestar: '/empresas/:id/integracoes/webhooks/:webhookId/testar',
  /** `GET` (`?webhook_id=&limite=`): lista entregas em estado `dlq` (sem payload). */
  webhookDlq: '/empresas/:id/integracoes/webhooks/dlq',
  /** `POST`: recoloca entrega em `dlq` como `pendente` e despausa o webhook se pausado pelo circuit breaker. */
  webhookDlqReprocessar: '/empresas/:id/integracoes/webhooks/dlq/:entregaId/reprocessar',
  /** `POST`: confirma inativação de carga completa acima de 30% (`RN-INF-22`). */
  loteConfirmarInativacao: '/empresas/:id/integracoes/lotes/:loteId/confirmar-inativacao',
});

export const ESTADOS_ENTREGA_WEBHOOK = ['pendente', 'entregando', 'entregue', 'dlq'] as const;
export const EstadoEntregaWebhook = z.enum(ESTADOS_ENTREGA_WEBHOOK);
export type EstadoEntregaWebhook = z.infer<typeof EstadoEntregaWebhook>;

/** Resumo seguro de uma assinatura de webhook (`plataforma.config_api_webhook_json`, 0123). */
export const WebhookApiRestResumo = z
  .object({
    id: Uuid,
    tenant_id: Uuid,
    credencial_id: Uuid,
    url: UrlWebhookApiRest,
    eventos: z.array(EventoWebhookAssinavel).min(1),
    ativo: z.boolean(),
    chave_mestra_versao: z.number().int().min(1),
    rotacao_ativa: z.boolean(),
    rotacao_ate: Instante.nullable(),
    falhas_consecutivas: z.number().int().nonnegative(),
    pausado_em: Instante.nullable(),
    ultimo_envio_em: Instante.nullable(),
    ultimo_http: z.number().int().min(100).max(599).nullable(),
    ultima_latencia_ms: z.number().int().nonnegative().nullable(),
    criado_em: Instante,
    atualizado_em: Instante,
  })
  .strict();
export type WebhookApiRestResumo = z.infer<typeof WebhookApiRestResumo>;

/** Resposta de criação ou rotação de segredo do webhook: o `segredo` (`whsec_...`) sai uma única vez (`no-store`). */
export const WebhookApiRestComSegredo = WebhookApiRestResumo.extend({
  segredo: SegredoWebhookApiRest,
}).strict();
export type WebhookApiRestComSegredo = z.infer<typeof WebhookApiRestComSegredo>;

/** Resposta do `GET .../integracoes/webhooks`. */
export const WebhooksApiRestResposta = z
  .object({
    itens: z.array(WebhookApiRestResumo),
  })
  .strict();
export type WebhooksApiRestResposta = z.infer<typeof WebhooksApiRestResposta>;

/** Resumo seguro de credencial da API REST (`plataforma.config_api_credencial_json`, 0123). */
export const CredencialApiRestResumo = z
  .object({
    id: Uuid,
    tenant_id: Uuid,
    conector_id: ConectorIdEntrada,
    nome: NomeIntegracao,
    chave_prefixo: PrefixoApiRest,
    escopos: z.array(EscopoApiRestSchema).min(1),
    ativo: z.boolean(),
    pode_copiar: z.boolean(),
    substituida_em: Instante.nullable(),
    revogada_em: Instante.nullable(),
    ultimo_uso_em: Instante.nullable(),
    criada_em: Instante,
    atualizada_em: Instante,
  })
  .strict();
export type CredencialApiRestResumo = z.infer<typeof CredencialApiRestResumo>;

/** Credencial da listagem com os webhooks associados a ela. */
export const CredencialApiRestComWebhooks = CredencialApiRestResumo.extend({
  webhooks: z.array(WebhookApiRestResumo),
}).strict();
export type CredencialApiRestComWebhooks = z.infer<typeof CredencialApiRestComWebhooks>;

/** Resposta do `GET .../integracoes/credenciais`. */
export const CredenciaisApiRestResposta = z
  .object({
    itens: z.array(CredencialApiRestComWebhooks),
  })
  .strict();
export type CredenciaisApiRestResposta = z.infer<typeof CredenciaisApiRestResposta>;

/** Resposta da criação ou rotação de credencial: a `chave` (`mk_live_...`) sai uma única vez (`no-store`). */
export const CredencialApiRestCriada = CredencialApiRestResumo.extend({
  chave: ChaveApiRest,
}).strict();
export type CredencialApiRestCriada = z.infer<typeof CredencialApiRestCriada>;

const EscoposObrigatoriosApiRest = ListaEscoposApiRest.refine((l) => l.length >= 1, 'Selecione pelo menos um escopo');

/** Corpo de `POST .../integracoes/credenciais`. */
export const CriarCredencialApiRestEntrada = z
  .object({
    conector_id: ConectorIdEntrada,
    nome: NomeIntegracao,
    escopos: EscoposObrigatoriosApiRest,
  })
  .strict();
export type CriarCredencialApiRestEntrada = z.infer<typeof CriarCredencialApiRestEntrada>;

/** Corpo de `PATCH .../integracoes/credenciais/:credencialId`. */
export const EditarCredencialApiRestEntrada = z
  .object({
    nome: NomeIntegracao.optional(),
    escopos: EscoposObrigatoriosApiRest.optional(),
  })
  .strict()
  .refine((v) => v.nome !== undefined || v.escopos !== undefined, 'Informe o nome ou os escopos');
export type EditarCredencialApiRestEntrada = z.infer<typeof EditarCredencialApiRestEntrada>;

const EventosAssinaveisLista = z
  .array(EventoWebhookAssinavel)
  .min(1, 'Selecione pelo menos um evento')
  .transform((l) => Array.from(new Set(l)));

/** Query de `GET .../integracoes/webhooks`. */
export const ConsultarWebhooksApiRest = z
  .object({
    credencial_id: Uuid.optional(),
  })
  .strict();
export type ConsultarWebhooksApiRest = z.infer<typeof ConsultarWebhooksApiRest>;

/** Corpo de `POST .../integracoes/webhooks`. */
export const CriarWebhookApiRestEntrada = z
  .object({
    credencial_id: Uuid,
    url: UrlWebhookApiRest,
    eventos: EventosAssinaveisLista,
    ativo: z.boolean().optional(),
  })
  .strict();
export type CriarWebhookApiRestEntrada = z.infer<typeof CriarWebhookApiRestEntrada>;

/** Corpo de `PUT .../integracoes/webhooks/:webhookId`. */
export const EditarWebhookApiRestEntrada = z
  .object({
    credencial_id: Uuid.optional(),
    url: UrlWebhookApiRest,
    eventos: EventosAssinaveisLista,
    ativo: z.boolean(),
  })
  .strict();
export type EditarWebhookApiRestEntrada = z.infer<typeof EditarWebhookApiRestEntrada>;

/** Resposta `202 Accepted` de `POST .../integracoes/webhooks/:webhookId/testar`. */
export const TesteWebhookApiRestResposta = z
  .object({
    enfileirado: z.literal(true),
    entrega_id: Uuid,
    webhook_id: Uuid,
    evento_id: Uuid,
    evento: z.literal('plataforma.webhook.teste@v1'),
    enviado_em: Instante,
  })
  .strict();
export type TesteWebhookApiRestResposta = z.infer<typeof TesteWebhookApiRestResposta>;

/** Query de `GET .../integracoes/webhooks/dlq`. */
export const ConsultarDlqWebhookApiRest = z
  .object({
    webhook_id: Uuid.optional(),
    limite: z
      .union([
        z.number(),
        z.string().regex(/^\d+$/, 'limite inválido').transform((v) => Number(v)),
      ])
      .pipe(z.number().int().min(1).max(200))
      .optional(),
  })
  .strict();
export type ConsultarDlqWebhookApiRest = z.infer<typeof ConsultarDlqWebhookApiRest>;

/** Resumo seguro de entrega de webhook na DLQ (sem payload, LGPD; `plataforma.config_api_webhook_entrega_json`). */
export const EntregaWebhookDlqResumo = z
  .object({
    id: Uuid,
    tenant_id: Uuid,
    webhook_id: Uuid,
    evento_id: Uuid,
    evento_nome: EventoWebhookApiRest,
    estado: EstadoEntregaWebhook,
    tentativas: z.number().int().nonnegative(),
    proxima_tentativa_em: Instante,
    ultimo_http: z.number().int().min(100).max(599).nullable(),
    ultimo_erro_codigo: z.string().min(1).max(64).nullable(),
    entregue_em: Instante.nullable(),
    criado_em: Instante,
    atualizado_em: Instante,
  })
  .strict();
export type EntregaWebhookDlqResumo = z.infer<typeof EntregaWebhookDlqResumo>;

/** Resposta de `GET .../integracoes/webhooks/dlq`. */
export const DlqWebhookApiRestResposta = z
  .object({
    itens: z.array(EntregaWebhookDlqResumo),
  })
  .strict();
export type DlqWebhookApiRestResposta = z.infer<typeof DlqWebhookApiRestResposta>;

/** Resposta de `POST .../integracoes/lotes/:loteId/confirmar-inativacao` (`RN-INF-22`). */
export const ConfirmarInativacaoLoteApiRestResposta = z
  .object({
    lote_id: Uuid,
    conector_id: ConectorIdEntrada,
    entidade: z.string().min(1).max(64),
    estado: EstadoLoteRest,
    confirmado_em: Instante,
    inativacao_resumo: z.record(z.unknown()),
  })
  .strict();
export type ConfirmarInativacaoLoteApiRestResposta = z.infer<typeof ConfirmarInativacaoLoteApiRestResposta>;
