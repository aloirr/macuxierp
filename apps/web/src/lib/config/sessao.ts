import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import type { NextResponse } from 'next/server';
import { COOKIE_CONFIG_WEB, PATH_CONFIG, PATH_CONFIG_LEGADO } from './constantes';
import { COOKIE_CONFIG } from '@macuxierp/platform-sdk';
import { ROTA_LOGIN } from '../rota-login';
import { avisoDoMotivo } from '../sessao-expirada';
import { consultarSessao } from '../sessao-situacao';

/**
 * Sessão do superadmin no shell (ADR 0012, seção 2; Fase ERP-1C): cookie PRÓPRIO (`mx_config`), com nome distinto do BKO
 * (`mx_acesso`, `mx_refresh`). O valor é o token opaco da API (o cookie `macuxierp_config` dela, `Path=/v1/plataforma`), guardado
 * httpOnly + SameSite=Strict aqui com `path: '/'` para alimentar a Casca única na raiz.
 * Isolamento intacto: `mx_config` é lido e enviado EXCLUSIVAMENTE por `lib/config/api.ts` (apenas `/v1/plataforma/*`), nunca por `lib/api.ts`.
 */
export { COOKIE_CONFIG_WEB, PATH_CONFIG, PATH_CONFIG_LEGADO, ROTA_ENCERRAR, ROTA_SEGUNDO_FATOR, ROTA_SENHA } from './constantes';

/** Teto da sessão (8 h, ADR 0012); o vencimento real vem da API em `expira_em`. */
const OITO_HORAS = 8 * 60 * 60;

export function opcoesConfig(expiraEm?: string, agora: Date = new Date()) {
  const ate = expiraEm ? Math.floor((Date.parse(expiraEm) - agora.getTime()) / 1000) : OITO_HORAS;
  const maxAge = Number.isFinite(ate) ? Math.max(1, Math.min(OITO_HORAS, ate)) : OITO_HORAS;
  return { httpOnly: true, sameSite: 'strict', path: PATH_CONFIG, secure: process.env.NODE_ENV === 'production', maxAge } as const;
}

/** Header Set-Cookie bruto para expirar o cookie legado em `/plataforma` sem sobrescrever `Path=/` no Map do Next.js. */
export function cabecalhoExpirarCookieConfigLegado(): string {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `${COOKIE_CONFIG_WEB}=; Path=${PATH_CONFIG_LEGADO}; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0; HttpOnly; SameSite=Strict${secure}`;
}

/**
 * Apaga `mx_config` no path atual (`/`) via Server Action (`cookies()`).
 * IMPORTANTE: o `ResponseCookies` do Next.js indexa o Map apenas pelo `name`; chamar `.delete` duas vezes com paths
 * diferentes fazia o segundo (`/plataforma`) sobrescrever o primeiro (`/`), mantendo o cookie de `/` vivo em loop.
 */
export function apagarCookieConfig(jar: { delete: (o: { name: string; path: string }) => unknown }): void {
  jar.delete({ name: COOKIE_CONFIG_WEB, path: PATH_CONFIG });
}

/**
 * Em Route Handlers (`NextResponse`): apaga `mx_config` nos DOIS paths (`/` e o legado `/plataforma`) emitindo
 * dois cabeçalhos `Set-Cookie` distintos (sem colisão no Map de `r.cookies`).
 */
export function apagarCookieConfigNaResposta(r: NextResponse): void {
  r.cookies.delete({ name: COOKIE_CONFIG_WEB, path: PATH_CONFIG });
  r.headers.append('set-cookie', cabecalhoExpirarCookieConfigLegado());
}

/**
 * Token do superadmin, ou null. Lê só `mx_config`.
 * Quando o navegador envia dois cookies `mx_config` (legado em `/plataforma` + atual em `/`), o RFC 6265 lista o
 * path mais longo primeiro; pegamos o ÚLTIMO valor não vazio para priorizar o cookie atual de `Path=/`.
 */
export async function tokenConfig(): Promise<string | null> {
  const jar = await cookies();
  if (typeof jar.getAll === 'function') {
    const valores = jar
      .getAll(COOKIE_CONFIG_WEB)
      .map((c) => c.value)
      .filter((v) => v && v.length > 0);
    if (valores.length > 0) return valores.at(-1) ?? null;
  }
  const v = jar.get(COOKIE_CONFIG_WEB)?.value;
  return v && v.length > 0 ? v : null;
}

/** Há cookie de sessão do portal `/plataforma` (`mx_config`)? Só presença; a validade é conferida em `euPlataforma()`. */
export async function temSessaoConfig(): Promise<boolean> {
  return Boolean(await tokenConfig());
}

/** Token para uma página ou ação: sem sessão de superadmin, vai ao login da plataforma. */
export async function exigirTokenConfig(): Promise<string> {
  const t = await tokenConfig();
  if (!t) redirect(ROTA_LOGIN);
  return t;
}

/** Em ação de servidor (pode alterar cookie): sessão terminada, apaga o cookie em `/` e volta ao login. */
export async function encerrarEVoltar(comMotivo = false): Promise<never> {
  const jar = await cookies();
  // 401 de ação: a situação (em segundo plano) diz se foi inatividade ou limite, para o login mostrar a mensagem (como o GET encerrar).
  let destino: string = ROTA_LOGIN;
  if (comMotivo) {
    const token = await tokenConfig();
    const s = token ? await consultarSessao('config', 'GET', `${COOKIE_CONFIG}=${token}`).catch(() => null) : null;
    if (s?.tipo === 'expirou') destino = `${ROTA_LOGIN}?aviso=${avisoDoMotivo(s.motivo)}`;
  }
  apagarCookieConfig(jar);
  redirect(destino);
}
