'use server';
import { revalidatePath } from 'next/cache';
import { FotoPerfilEntrada } from '@macuxierp/platform-sdk';
import { salvarFotoPerfilPlataforma } from '@/lib/config/api';
import { executarConfig } from '@/lib/config/executar';
import type { ResultadoFotoPerfil } from '@/app/(shell)/perfil/acoes';

/** Salva ou remove a foto de perfil do operador autenticado na Plataforma (`PUT /v1/plataforma/auth/perfil/foto`, T-0171). */
export async function salvarFotoPerfilPlataformaAcao(fotoDataUrl: string | null): Promise<ResultadoFotoPerfil> {
  const validado = FotoPerfilEntrada.safeParse({ foto_data_url: fotoDataUrl });
  if (!validado.success) {
    return { ok: false, erro: validado.error.issues[0]?.message ?? 'Imagem inválida. Use PNG, JPEG ou WebP de até 400 KB.' };
  }
  const r = await executarConfig('perfil', (t) => salvarFotoPerfilPlataforma(t, validado.data.foto_data_url));
  if (!r.ok) return { ok: false, erro: r.erro || 'Não foi possível salvar a foto agora.' };
  revalidatePath('/perfil');
  revalidatePath('/plataforma/perfil');
  revalidatePath('/', 'layout');
  return { ok: true, fotoDataUrl: validado.data.foto_data_url };
}
