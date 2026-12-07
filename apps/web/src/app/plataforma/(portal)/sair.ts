'use server';
import { cookies } from 'next/headers';
import { sairPlataforma } from '@/lib/config/api';
import { encerrarEVoltar, tokenConfig } from '@/lib/config/sessao';
import { COOKIE_ACESSO, COOKIE_FILIAL, COOKIE_REFRESH } from '@/lib/sessao';

/** "Sair": POST (server action, Origin conferido pelo Next). Revoga na API e apaga os cookies de plataforma e BKO. */
export async function sairConfigAcao() {
  const token = await tokenConfig();
  if (token) await sairPlataforma(token);
  const jar = await cookies();
  for (const nome of [COOKIE_ACESSO, COOKIE_REFRESH, COOKIE_FILIAL]) jar.delete(nome);
  return encerrarEVoltar();
}
