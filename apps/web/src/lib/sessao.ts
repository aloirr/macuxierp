import { cache } from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { buscarEu, NaoAutenticado } from './api';
import { emitirTokenEmpresaPlataforma } from './config/api';
import { urlExpirou } from './sessao-expirada';
import type { EuResposta, TokenEmpresaPlataformaResposta } from '@macuxierp/platform-sdk';

export const COOKIE_ACESSO = 'mx_acesso';
export const COOKIE_REFRESH = 'mx_refresh';
export const COOKIE_FILIAL = 'mx_filial';
const MIN_15 = 15 * 60;
const DIAS_30 = 30 * 24 * 60 * 60;

const base = { httpOnly: true, sameSite: 'lax', path: '/', secure: process.env.NODE_ENV === 'production' } as const;
export const opcoesAcesso = { ...base, maxAge: MIN_15 };
/** Refresh e filial escolhida duram o mesmo (30 dias). */
export const opcoesLongas = { ...base, maxAge: DIAS_30 };

/** Opções do cookie `mx_acesso` respeitando o TTL retornado pela API (teto 15 min, `path: '/'`). */
export function opcoesAcessoComTtl(expiraEmSegundos?: number) {
  const maxAge =
    typeof expiraEmSegundos === 'number' && Number.isFinite(expiraEmSegundos) && expiraEmSegundos > 0
      ? Math.max(1, Math.min(MIN_15, Math.floor(expiraEmSegundos)))
      : MIN_15;
  return { ...base, maxAge };
}

/** Só caminhos internos: evita redirecionamento aberto pelo parâmetro "destino". */
export function destinoSeguro(destino: string | null | undefined): string {
  // Navegadores removem TAB/LF/CR da URL ('/\t/x.com' viraria '//x.com'): recusa controle e barra invertida em qualquer posição.
  // eslint-disable-next-line no-control-regex -- recusar caractere de controle é o objetivo
  if (!destino || /[\x00-\x1f\x7f\\]/.test(destino)) return '/';
  return /^\/(?!\/)/.test(destino) ? destino : '/';
}

/** Há cookie de sessão do BKO (acesso ou refresh)? Só presença; a validade é conferida em `contexto()`. */
export async function temSessaoBko(): Promise<boolean> {
  const jar = await cookies();
  return Boolean(jar.get(COOKIE_ACESSO)?.value || jar.get(COOKIE_REFRESH)?.value);
}

/** Há cookie de refresh próprio do BKO (usuário do tenant, distinto do token efêmero de superadmin)? */
export async function temRefreshBko(): Promise<boolean> {
  const jar = await cookies();
  return Boolean(jar.get(COOKIE_REFRESH)?.value);
}

/**
 * Fase ERP-1C: emite e grava o cookie efêmero `mx_acesso` (TTL 15 min, `path: '/'`, sem `mx_refresh`)
 * chamando `POST /v1/plataforma/auth/token-empresa` com `mx_config` + `x-macuxierp-config: 1`.
 * Quando `limparFilial` é `true` (login/troca de empresa), remove `mx_filial` anterior para assumir a filial da nova empresa.
 * Retorna `null` se não houver empresa ativa disponível (ex.: nenhuma empresa cadastrada ou empresa encerrada).
 */
export async function emitirEGravarTokenEmpresa(
  tokenConfig: string,
  opcoes: { empresaId?: string; limparFilial?: boolean } = {},
): Promise<TokenEmpresaPlataformaResposta | null> {
  try {
    const res = await emitirTokenEmpresaPlataforma(tokenConfig, opcoes.empresaId);
    const jar = await cookies();
    jar.set(COOKIE_ACESSO, res.token_acesso, opcoesAcessoComTtl(res.expira_em_segundos));
    if (opcoes.limparFilial) jar.delete(COOKIE_FILIAL);
    return res;
  } catch {
    return null;
  }
}

export interface Contexto {
  eu: EuResposta;
  /** Filial escolhida (ou única), já resolvida contra /eu. */
  filial: EuResposta['filiais'][number] | null;
}

/** Lê a sessão do usuário; sem sessão válida, manda para o login. A filial vem do cookie, validada contra /eu. */
export const contexto = cache(async (): Promise<Contexto> => {
  const jar = await cookies();
  const acesso = jar.get(COOKIE_ACESSO)?.value;
  if (!acesso) redirect('/sessao/renovar');
  try {
    const eu = await buscarEu(acesso);
    const f = jar.get(COOKIE_FILIAL)?.value;
    const filial = eu.filiais.find((x) => x.id === f) ?? (eu.filiais.length === 1 ? eu.filiais[0] : undefined) ?? null;
    return { eu, filial };
  } catch (e) {
    if (e instanceof NaoAutenticado) redirect(e.expirou ? urlExpirou('bko', e.expirou) : '/sessao/renovar');
    throw e;
  }
});

/**
 * Lê a sessão BKO sem redirecionar: retorna `null` quando `mx_acesso` está ausente ou expirou (401).
 * Usado pela `Casca` em rotas `/plataforma/*` onde `mx_config` já foi validado, evitando expulsar o Superadmin após 15 min.
 */
export const contextoOpcional = cache(async (): Promise<Contexto | null> => {
  const jar = await cookies();
  const acesso = jar.get(COOKIE_ACESSO)?.value;
  if (!acesso) return null;
  try {
    const eu = await buscarEu(acesso);
    const f = jar.get(COOKIE_FILIAL)?.value;
    const filial = eu.filiais.find((x) => x.id === f) ?? (eu.filiais.length === 1 ? eu.filiais[0] : undefined) ?? null;
    return { eu, filial };
  } catch (e) {
    if (e instanceof NaoAutenticado) return null;
    throw e;
  }
});
