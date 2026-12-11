'use server';
import {
  ConfigSmtpEntradaSchema,
  EnviarTesteSmtpEntradaSchema,
  TestarConexaoSmtpEntradaSchema,
} from '@macuxierp/platform-sdk';
import { revalidatePath } from 'next/cache';
import {
  enviarTesteSmtpPlataforma,
  marcarSmtpPendentePlataforma,
  salvarSmtpPlataforma,
  testarConexaoSmtpPlataforma,
} from '@/lib/config/api';
import { executarConfig, falha } from '@/lib/config/executar';
import { ROTA_EMAIL } from '@/lib/config/menu-config';

function errosZod(issues: readonly { path: (string | number)[]; message: string }[]): Record<string, string> {
  return Object.fromEntries(issues.map((i) => [i.path.join('.') || '_', i.message]));
}

export async function testarConexaoSmtpPlataformaAcao(entrada: unknown) {
  const p = TestarConexaoSmtpEntradaSchema.safeParse(entrada);
  if (!p.success) return falha('Confira os parâmetros SMTP antes de testar a conexão.', errosZod(p.error.issues));
  return executarConfig('smtp', (token) => testarConexaoSmtpPlataforma(token, p.data));
}

export async function enviarTesteSmtpPlataformaAcao(entrada: unknown) {
  const p = EnviarTesteSmtpEntradaSchema.safeParse(entrada);
  if (!p.success) return falha('Confira os parâmetros SMTP e o destinatário do teste.', errosZod(p.error.issues));
  return executarConfig('smtp', (token) => enviarTesteSmtpPlataforma(token, p.data));
}

export async function salvarSmtpPlataformaAcao(entrada: unknown) {
  const p = ConfigSmtpEntradaSchema.safeParse(entrada);
  if (!p.success) return falha('Confira os parâmetros SMTP antes de salvar.', errosZod(p.error.issues));
  const r = await executarConfig('smtp', (token) => salvarSmtpPlataforma(token, p.data));
  if (r.ok) revalidatePath(ROTA_EMAIL);
  return r;
}

export async function marcarSmtpPendentePlataformaAcao() {
  const r = await executarConfig('smtp', (token) => marcarSmtpPendentePlataforma(token));
  if (r.ok) revalidatePath(ROTA_EMAIL);
  return r;
}
