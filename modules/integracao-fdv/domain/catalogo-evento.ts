/**
 * T-0146: contrato LOCAL dos eventos do catálogo do `cadastros` (nó da árvore e campos novos do produto).
 * T-0146: trocar pelo tipo de cadastros/contracts quando o PR do cadastros entrar (o `EVENTOS` de lá passa a ter estes schemas).
 * Os nomes e campos são os combinados com o `modulo-cadastros`: `cadastros.catalogo_no.alterado@1` e o aditivo de
 * `cadastros.produto.alterado@1` (tudo opcional).
 */
import { z } from 'zod';

export const EVENTO_CATALOGO_NO = 'cadastros.catalogo_no.alterado@1' as const;

export const EventoCatalogoNoSchema = z.object({
  id: z.string().uuid(),
  external_id: z.string().nullish(),
  codigo: z.string(),
  nome: z.string(),
  pai_id: z.string().uuid().nullable().optional(),
  pai_external_id: z.string().nullable().optional(),
  nivel: z.number().int().min(1).max(8),
  ordem: z.number().int(),
  inativo: z.boolean(),
});
export type EventoCatalogoNo = z.infer<typeof EventoCatalogoNoSchema>;

/** Referência cruzada como o cadastros publica: marca por `external_id` ou por nome, e o código dela. */
export const ReferenciaEventoSchema = z.object({
  marca_external_id: z.string().nullish(),
  marca_nome: z.string().nullish(),
  codigo: z.string(),
});

/** Campos novos (aditivos) do `cadastros.produto.alterado@1`; ausente = o cadastros não informou. */
export const CamposCatalogoEventoSchema = z.object({
  catalogo_no_external_id: z.string().nullish(),
  categoria: z.string().nullish(),
  marca_codigo: z.string().nullish(),
  aplicacao: z.string().nullish(),
  referencias: z.array(ReferenciaEventoSchema).nullish(),
  oferece_junto: z.array(z.string()).nullish(),
});
export type CamposCatalogoEvento = z.infer<typeof CamposCatalogoEventoSchema>;
