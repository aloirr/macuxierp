'use server';
import { ROTA_LOGIN } from '@/lib/rota-login';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { sair } from '@/lib/api';
import { sairPlataforma } from '@/lib/config/api';
import { COOKIE_CONFIG_WEB } from '@/lib/config/constantes';
import { apagarCookieConfig } from '@/lib/config/sessao';
import { COOKIE_ACESSO, COOKIE_FILIAL, COOKIE_REFRESH } from '@/lib/sessao';

export async function sairAction() {
  const jar = await cookies();
  const acesso = jar.get(COOKIE_ACESSO)?.value ?? '';
  const refresh = jar.get(COOKIE_REFRESH)?.value ?? '';
  if (acesso || refresh) await sair(acesso, refresh);
  // §2-A.1 do ADR 0012 + Fase ERP-1C: encerra também a sessão de plataforma e apaga mx_config em '/' e no legado '/plataforma'.
  const tokenConfig = jar.get(COOKIE_CONFIG_WEB)?.value;
  if (tokenConfig) await sairPlataforma(tokenConfig);
  apagarCookieConfig(jar);
  for (const nome of [COOKIE_ACESSO, COOKIE_REFRESH, COOKIE_FILIAL]) jar.delete(nome);
  redirect(ROTA_LOGIN);
}
