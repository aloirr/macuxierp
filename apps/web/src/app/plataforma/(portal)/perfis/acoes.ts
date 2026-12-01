'use server';
import { EditarPerfilPlataformaEntrada } from '@macuxierp/platform-sdk';
import { revalidatePath } from 'next/cache';
import { editarPerfil } from '@/lib/config/api';
import { USUARIO_DADO_RECUSADO } from '@/lib/config/erros';
import { executarConfig, falha } from '@/lib/config/executar';
import { ROTA_PERFIS } from '@/lib/config/menu-config';

/**
 * Perfis da plataforma (T-0165, RN-CORE-55): o Master edita a matriz assunto × verbo de Administrador e Analista. A ação refaz a validação do
 * contrato e manda só os pares que mudaram, com a Idempotency-Key da tela; a API revalida (Master, par travado, 422 `par_travado`).
 */
export async function editarPerfilAcao(entrada: { perfil: string; permissoes: Record<string, Record<string, boolean>> }, chave: string) {
  const p = EditarPerfilPlataformaEntrada.safeParse(entrada);
  if (!p.success) return falha(USUARIO_DADO_RECUSADO);
  const r = await executarConfig('perfis', (t) => editarPerfil(t, p.data, chave));
  if (r.ok) revalidatePath(ROTA_PERFIS);
  return r;
}
