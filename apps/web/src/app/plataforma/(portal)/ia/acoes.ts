'use server';
import {
  DefinirAtivoProvedorIaEntrada,
  ProvedorIaSchema,
  SalvarProvedorIaEntrada,
  type ProvedorIa,
} from '@macuxierp/platform-sdk';
import { revalidatePath } from 'next/cache';
import {
  definirAtivoProvedorIa,
  listarProvedoresIa,
  revogarProvedorIa,
  salvarProvedorIa,
  testarProvedorIa,
} from '@/lib/config/api';
import { executarConfig, falha } from '@/lib/config/executar';
import { ROTA_IA } from '@/lib/config/menu-config';

function errosZod(issues: readonly { path: (string | number)[]; message: string }[]): Record<string, string> {
  return Object.fromEntries(issues.map((i) => [i.path.join('.') || '_', i.message]));
}

export async function recarregarProvedoresIaAcao() {
  const r = await executarConfig('ia', (token) => listarProvedoresIa(token));
  if (r.ok) revalidatePath(ROTA_IA);
  return r;
}

export async function salvarProvedorIaAcao(provedor: ProvedorIa, entrada: unknown) {
  const pr = ProvedorIaSchema.safeParse(provedor);
  if (!pr.success) return falha('Provedor de IA inválido.');
  const p = SalvarProvedorIaEntrada.safeParse(entrada);
  if (!p.success) return falha('Confira o modelo padrão e a chave de API informados.', errosZod(p.error.issues));
  const r = await executarConfig('ia', (token) => salvarProvedorIa(token, pr.data, p.data));
  if (r.ok) revalidatePath(ROTA_IA);
  return r;
}

export async function definirAtivoProvedorIaAcao(provedor: ProvedorIa, entrada: unknown) {
  const pr = ProvedorIaSchema.safeParse(provedor);
  if (!pr.success) return falha('Provedor de IA inválido.');
  const p = DefinirAtivoProvedorIaEntrada.safeParse(entrada);
  if (!p.success) return falha('Situação do provedor inválida.', errosZod(p.error.issues));
  const r = await executarConfig('ia', (token) => definirAtivoProvedorIa(token, pr.data, p.data));
  if (r.ok) revalidatePath(ROTA_IA);
  return r;
}

export async function testarProvedorIaAcao(provedor: ProvedorIa) {
  const pr = ProvedorIaSchema.safeParse(provedor);
  if (!pr.success) return falha('Provedor de IA inválido.');
  const r = await executarConfig('ia', (token) => testarProvedorIa(token, pr.data));
  if (r.ok) revalidatePath(ROTA_IA);
  return r;
}

export async function revogarProvedorIaAcao(provedor: ProvedorIa) {
  const pr = ProvedorIaSchema.safeParse(provedor);
  if (!pr.success) return falha('Provedor de IA inválido.');
  const r = await executarConfig('ia', (token) => revogarProvedorIa(token, pr.data));
  if (r.ok) revalidatePath(ROTA_IA);
  return r;
}
