/**
 * E-mail de usuário (superadmin e usuário do tenant), num arquivo próprio para o `eu.ts` e o `portal-config.ts` usarem a
 * mesma regra sem import circular (o `portal-config.ts` já importa o `eu.ts`). O `portal-config.ts` reexporta.
 * O e-mail é dado pessoal: nunca vai para log, recado nem auditoria (regra 8 do CLAUDE.md).
 */
import { z } from 'zod';

/** Sem espaços nas pontas, minúsculo, até 254 (RFC 5321). */
export const EmailUsuario = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'E-mail inválido');
export type EmailUsuario = z.infer<typeof EmailUsuario>;
