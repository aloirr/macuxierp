import { cookies } from 'next/headers';
import {
  CABECALHO_CSRF_CONFIG,
  CABECALHO_SEGUNDO_PLANO,
  CAMINHOS_SESSAO,
  COOKIE_CONFIG,
  SituacaoSessaoResposta,
  VALOR_SEGUNDO_PLANO,
  type AppSessao,
  type MotivoExpiracaoSessao,
} from '@macuxierp/platform-sdk';
import { ApiIndisponivel, buscarNaApi, usaApiFalsaAgora } from './api';
import { COOKIE_CONFIG_WEB } from './config/constantes';
import { COOKIE_REFRESH } from './sessao';
import { motivoDoCorpo } from './sessao-expirada';

export type ResultadoSituacao =
  | { tipo: 'ok'; situacao: SituacaoSessaoResposta }
  | { tipo: 'expirou'; motivo: MotivoExpiracaoSessao }
  | { tipo: 'sem-sessao' };

/** A prova da sessão sai dos cookies httpOnly, só no servidor: no BKO o cookie de refresh; no /config o token do portal. */
export async function provaDaSessao(app: AppSessao): Promise<string | null> {
  const jar = await cookies();
  if (app === 'bko') return jar.get(COOKIE_REFRESH)?.value || null;
  const t = jar.get(COOKIE_CONFIG_WEB)?.value;
  return t ? `${COOKIE_CONFIG}=${t}` : null;
}

/**
 * GET (situação, em segundo plano: não conta como uso) ou POST (Continuar, conta como uso) das rotas de `CAMINHOS_SESSAO`.
 * 401 com `SESSAO_EXPIRADA` vira `expirou` com o motivo; qualquer outro 401 é `sem-sessao`.
 */
export async function consultarSessao(app: AppSessao, metodo: 'GET' | 'POST', prova?: string | null): Promise<ResultadoSituacao> {
  if (usaApiFalsaAgora()) return { tipo: 'sem-sessao' };
  const cookie = prova === undefined ? await provaDaSessao(app) : prova;
  if (!cookie) return { tipo: 'sem-sessao' };
  const caminhos = CAMINHOS_SESSAO[app];
  const headers: Record<string, string> = { cookie };
  if (metodo === 'GET') headers[CABECALHO_SEGUNDO_PLANO] = VALOR_SEGUNDO_PLANO;
  else if (app === 'config') headers[CABECALHO_CSRF_CONFIG] = '1';
  const r = await buscarNaApi(metodo === 'GET' ? caminhos.situacao : caminhos.continuar, { method: metodo, headers });
  if (r.status === 401) {
    const motivo = motivoDoCorpo(await r.json().catch(() => null));
    return motivo ? { tipo: 'expirou', motivo } : { tipo: 'sem-sessao' };
  }
  if (!r.ok) throw new ApiIndisponivel(`sessão: HTTP ${r.status}`);
  const dados = SituacaoSessaoResposta.safeParse(await r.json().catch(() => null));
  if (!dados.success) throw new ApiIndisponivel('situação da sessão fora do contrato');
  return { tipo: 'ok', situacao: dados.data };
}
