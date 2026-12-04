'use server';
import { CriarProgramaRepositorioEntrada, EditarProgramaRepositorioEntrada, PADRAO_UUID } from '@macuxierp/platform-sdk';
import { revalidatePath } from 'next/cache';
import { criarPrograma, editarPrograma, excluirPrograma } from '@/lib/config/api';
import { USUARIO_DADO_RECUSADO } from '@/lib/config/erros';
import { executarConfig, falha } from '@/lib/config/executar';
import { ROTA_PROGRAMAS } from '@/lib/config/menu-config';

export interface DadosFormularioPrograma {
  nome: string;
  descricao: string;
  plataforma: string;
  versao: string;
  url_download: string;
  ordem?: number;
}

function camposZod(issues: readonly { path: PropertyKey[]; message: string }[]): Record<string, string> {
  const campos: Record<string, string> = {};
  for (const i of issues) {
    const k = String(i.path[0] ?? '');
    if (k && !campos[k]) campos[k] = i.message;
  }
  return campos;
}

export async function criarProgramaAcao(entrada: DadosFormularioPrograma, chave: string) {
  const p = CriarProgramaRepositorioEntrada.safeParse(entrada);
  if (!p.success) return falha(p.error.issues[0]?.message ?? USUARIO_DADO_RECUSADO, camposZod(p.error.issues));
  const r = await executarConfig('programas', (t) => criarPrograma(t, p.data, chave));
  if (r.ok) revalidatePath(ROTA_PROGRAMAS);
  return r;
}

export async function editarProgramaAcao(id: string, entrada: DadosFormularioPrograma, chave: string) {
  if (!PADRAO_UUID.test(id)) return falha(USUARIO_DADO_RECUSADO);
  const p = EditarProgramaRepositorioEntrada.safeParse(entrada);
  if (!p.success) return falha(p.error.issues[0]?.message ?? USUARIO_DADO_RECUSADO, camposZod(p.error.issues));
  const r = await executarConfig('programas', (t) => editarPrograma(t, id, p.data, chave));
  if (r.ok) revalidatePath(ROTA_PROGRAMAS);
  return r;
}

export async function excluirProgramaAcao(id: string) {
  if (!PADRAO_UUID.test(id)) return falha(USUARIO_DADO_RECUSADO);
  const r = await executarConfig('programas', (t) => excluirPrograma(t, id));
  if (r.ok) revalidatePath(ROTA_PROGRAMAS);
  return r;
}
