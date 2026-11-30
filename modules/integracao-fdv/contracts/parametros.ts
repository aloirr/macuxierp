/**
 * Parâmetros do módulo por seção da tela (ADR 0026; desenho T-0152, seções 3.1 e 3.2): `GET|PUT /v1/integracao-fdv/parametros/<seção>`.
 * Todo campo tem `.default()`: o padrão é o comportamento de antes (N8 a). O PUT aceita só os campos alterados (`partial().strict()`, no SDK).
 */
import { z } from 'zod';
import { LIMITE_REGISTROS_LOTE_FDV } from '@macuxierp/platform-sdk';
import { ENTIDADES_HUB_F2, EntidadeHub } from './hub';

/** Frequência de busca de pedidos do FDV (segundos): padrão de antes (doc 06: a cada 1 a 2 min); o piso fica longe do limite de chamadas do Hub. */
export const FREQUENCIA_BUSCA_PEDIDOS_PADRAO_S = 60;
export const FREQUENCIA_BUSCA_PEDIDOS_MIN_S = 30;
export const FREQUENCIA_BUSCA_PEDIDOS_MAX_S = 3600;

export const SECAO_PARAMETROS_INTEGRACAO = 'integracao' as const;
export const SECAO_PARAMETROS_FISCAL = 'fiscal' as const;
/** Chaves em `integracao_fdv.parametro` (`<seção>.<campo>`, 0100). */
export const CHAVE_FREQUENCIA_BUSCA_PEDIDOS = 'integracao.frequencia_busca_s' as const;
export const CHAVE_ENVIA_ST_IPI = 'fiscal.envia_st_ipi' as const;

export const CODIGO_INTEGRACAO_NAO_CONFIGURADA = 'INTEGRACAO_NAO_CONFIGURADA' as const;
export const MENSAGEM_INTEGRACAO_NAO_CONFIGURADA = 'A integração com o Macuxi FDV ainda não foi configurada. Fale com a Macuxi.';

/** Seção Integração. `limite_registros_lote` e `cadastros_enviados` ficam na credencial do Hub; `frequencia_busca_s` em `integracao_fdv.parametro`. */
export const ParametrosIntegracao = z.object({
  limite_registros_lote: z.number().int().min(1).max(LIMITE_REGISTROS_LOTE_FDV).default(LIMITE_REGISTROS_LOTE_FDV),
  /** As 11 entidades da F2 (sem `pedido`: o pedido do FDV sempre chega ao ERP). Lista vazia = nada é enviado. */
  cadastros_enviados: z
    .array(EntidadeHub.refine((e) => ENTIDADES_HUB_F2.includes(e), 'Cadastro fora da lista'))
    .max(ENTIDADES_HUB_F2.length)
    .refine((es) => new Set(es).size === es.length, 'Cadastro repetido')
    .default([]),
  frequencia_busca_s: z.number().int().min(FREQUENCIA_BUSCA_PEDIDOS_MIN_S).max(FREQUENCIA_BUSCA_PEDIDOS_MAX_S).default(FREQUENCIA_BUSCA_PEDIDOS_PADRAO_S),
});
export type ParametrosIntegracao = z.infer<typeof ParametrosIntegracao>;

/** Seção Fiscal (parte do integracao-fdv): ST e IPI no retorno do pedido ao FDV. Desligado por padrão. */
export const ParametrosFiscalIntegracao = z.object({
  envia_st_ipi: z.boolean().default(false),
});
export type ParametrosFiscalIntegracao = z.infer<typeof ParametrosFiscalIntegracao>;
