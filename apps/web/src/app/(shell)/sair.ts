'use server';
import { ROTA_LOGIN } from '@/lib/rota-login';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { sair } from '@/lib/api';
import { sairPlataforma } from '@/lib/config/api';
import { COOKIE_CONFIG_WEB, PATH_CONFIG } from '@/lib/config/constantes';
import { COOKIE_ACESSO, COOKIE_FILIAL, COOKIE_REFRESH } from '@/lib/sessao';

export async function sairAction() {
  const jar = await cookies();
  await sair(jar.get(COOKIE_ACESSO)?.value ?? '', jar.get(COOKIE_REFRESH)?.value ?? '');
  // §2-A.1 do ADR 0012: o Sair do BKO encerra também o portal (mesma pessoa nas duas sessões). Sem esperar a resposta da API.
  const tokenConfig = jar.get(COOKIE_CONFIG_WEB)?.value;
  if (tokenConfig) void sairPlataforma(tokenConfig);
  jar.delete({ name: COOKIE_CONFIG_WEB, path: PATH_CONFIG });
  for (const nome of [COOKIE_ACESSO, COOKIE_REFRESH, COOKIE_FILIAL]) jar.delete(nome);
  redirect(ROTA_LOGIN);
}
