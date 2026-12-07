import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { COOKIE_CONFIG_WEB, PATH_CONFIG } from './constantes';
import { COOKIE_CONFIG } from '@macuxierp/platform-sdk';
import { ROTA_LOGIN } from '../rota-login';
import { avisoDoMotivo } from '../sessao-expirada';
import { consultarSessao } from '../sessao-situacao';

/**
 * Sessão do superadmin no shell (ADR 0012, seção 2): cookie PRÓPRIO, com nome e path distintos do BKO (`mx_acesso`, `mx_refresh`,
 * path `/`). O valor é o token opaco da API (o cookie `macuxierp_config` dela, `Path=/v1/plataforma`), guardado httpOnly aqui.
 * Path `/plataforma`: o navegador nunca o manda ao BKO; e este código nunca lê os cookies do BKO. Sem refresh: venceu, entra de novo.
 */
export { COOKIE_CONFIG_WEB, PATH_CONFIG, ROTA_ENCERRAR, ROTA_SEGUNDO_FATOR, ROTA_SENHA } from './constantes';

/** Teto da sessão (8 h, ADR 0012); o vencimento real vem da API em `expira_em`. */
const OITO_HORAS = 8 * 60 * 60;

export function opcoesConfig(expiraEm?: string, agora: Date = new Date()) {
  const ate = expiraEm ? Math.floor((Date.parse(expiraEm) - agora.getTime()) / 1000) : OITO_HORAS;
  const maxAge = Number.isFinite(ate) ? Math.max(1, Math.min(OITO_HORAS, ate)) : OITO_HORAS;
  return { httpOnly: true, sameSite: 'strict', path: PATH_CONFIG, secure: process.env.NODE_ENV === 'production', maxAge } as const;
}

/** Token do superadmin, ou null. Lê só `mx_config`. */
export async function tokenConfig(): Promise<string | null> {
  const v = (await cookies()).get(COOKIE_CONFIG_WEB)?.value;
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

/** Em ação de servidor (pode alterar cookie): sessão terminada, apaga o cookie e volta ao login. */
export async function encerrarEVoltar(comMotivo = false): Promise<never> {
  const jar = await cookies();
  // 401 de ação: a situação (em segundo plano) diz se foi inatividade ou limite, para o login mostrar a mensagem (como o GET encerrar).
  let destino: string = ROTA_LOGIN;
  if (comMotivo) {
    const token = jar.get(COOKIE_CONFIG_WEB)?.value;
    const s = token ? await consultarSessao('config', 'GET', `${COOKIE_CONFIG}=${token}`).catch(() => null) : null;
    if (s?.tipo === 'expirou') destino = `${ROTA_LOGIN}?aviso=${avisoDoMotivo(s.motivo)}`;
  }
  jar.delete({ name: COOKIE_CONFIG_WEB, path: PATH_CONFIG });
  redirect(destino);
}
