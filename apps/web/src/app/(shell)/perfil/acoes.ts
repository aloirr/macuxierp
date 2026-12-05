'use server';
import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { FotoPerfilEntrada } from '@macuxierp/platform-sdk';
import { ApiIndisponivel, NaoAutenticado, salvarFotoPerfilBko } from '@/lib/api';
import { COOKIE_ACESSO } from '@/lib/sessao';
import { SEM_RESPOSTA } from '@/lib/textos';
import { ROTA_SENHA, TrocarSenhaPendente } from '@/lib/troca-pendente';

export type ResultadoFotoPerfil = { ok: true; fotoDataUrl: string | null } | { ok: false; erro: string };

/** Salva ou remove a foto de perfil do usuário autenticado no BKO (`PUT /v1/auth/perfil/foto`, T-0171). */
export async function salvarFotoPerfilBkoAcao(fotoDataUrl: string | null): Promise<ResultadoFotoPerfil> {
  const validado = FotoPerfilEntrada.safeParse({ foto_data_url: fotoDataUrl });
  if (!validado.success) {
    return { ok: false, erro: validado.error.issues[0]?.message ?? 'Imagem inválida. Use PNG, JPEG ou WebP de até 400 KB.' };
  }
  const jar = await cookies();
  const acesso = jar.get(COOKIE_ACESSO)?.value;
  if (!acesso) redirect('/sessao/renovar');

  try {
    const r = await salvarFotoPerfilBko(acesso, validado.data.foto_data_url);
    if (!r.ok) return { ok: false, erro: r.erro };
  } catch (e) {
    if (e instanceof NaoAutenticado) redirect('/sessao/renovar');
    if (e instanceof TrocarSenhaPendente) redirect(ROTA_SENHA);
    if (e instanceof ApiIndisponivel) return { ok: false, erro: SEM_RESPOSTA };
    throw e;
  }

  revalidatePath('/perfil');
  revalidatePath('/', 'layout');
  return { ok: true, fotoDataUrl: validado.data.foto_data_url };
}
