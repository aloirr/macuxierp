'use server';
import { AtualizarContaUnificadaEntrada } from '@macuxierp/platform-sdk';
import { revalidatePath } from 'next/cache';
import {
  atualizarContaUnificada,
  inativarContaUnificada,
  lerPainelContasUnificadas,
} from '@/lib/config/api';
import { executarConfig, falha } from '@/lib/config/executar';
import { ROTA_CONTAS } from '@/lib/config/menu-config';

function errosZod(issues: readonly { path: (string | number)[]; message: string }[]): Record<string, string> {
  return Object.fromEntries(issues.map((i) => [i.path.join('.') || '_', i.message]));
}

export async function recarregarPainelContasAcao() {
  const r = await executarConfig('usuario', (token) => lerPainelContasUnificadas(token));
  if (r.ok) revalidatePath(ROTA_CONTAS);
  return r;
}

export async function atualizarContaUnificadaAcao(email: string, entrada: unknown) {
  const p = AtualizarContaUnificadaEntrada.safeParse(entrada);
  if (!p.success) {
    return falha(p.error.issues[0]?.message ?? 'Confira os dados de acesso da conta.', errosZod(p.error.issues));
  }
  const r = await executarConfig('usuario', (token) => atualizarContaUnificada(token, email, p.data));
  if (r.ok) revalidatePath(ROTA_CONTAS);
  return r;
}

export async function inativarContaUnificadaAcao(email: string) {
  const r = await executarConfig('usuario', (token) => inativarContaUnificada(token, email));
  if (r.ok) revalidatePath(ROTA_CONTAS);
  return r;
}
