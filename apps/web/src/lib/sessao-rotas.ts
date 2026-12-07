import { NextResponse } from 'next/server';
import type { AppSessao } from '@macuxierp/platform-sdk';
import { ApiIndisponivel } from './api';
import { apagarCookieConfigNaResposta } from './config/sessao';
import { redirecionar } from './redirecionar';
import { ROTA_LOGIN } from './rota-login';
import { COOKIE_ACESSO, COOKIE_FILIAL, COOKIE_REFRESH } from './sessao';
import { avisoDoMotivo, motivoDeParametro } from './sessao-expirada';
import { consultarSessao } from './sessao-situacao';

/** GET da situação para o aviso do navegador: repassa a API (em segundo plano) sem expor cookie nem token. */
export async function responderSituacao(app: AppSessao): Promise<NextResponse> {
  const cabecalhos = { 'cache-control': 'no-store' };
  try {
    const r = await consultarSessao(app, 'GET');
    if (r.tipo === 'ok') return NextResponse.json(r.situacao, { headers: cabecalhos });
    if (r.tipo === 'expirou') return NextResponse.json({ expirou: r.motivo }, { status: 401, headers: cabecalhos });
    return NextResponse.json({}, { status: 401, headers: cabecalhos });
  } catch (e) {
    if (e instanceof ApiIndisponivel) return NextResponse.json({}, { status: 503, headers: cabecalhos });
    throw e;
  }
}

/** Sessão expirada: apaga os cookies do app e vai ao login com a mensagem do motivo (Location relativo, T-0021). */
export function encerrarPorExpiracao(app: AppSessao, motivo: string | null, opcoes: { manterBko?: boolean } = {}): NextResponse {
  const r = redirecionar(`${ROTA_LOGIN}?aviso=${avisoDoMotivo(motivoDeParametro(motivo))}`);
  if (app === 'bko') {
    for (const n of [COOKIE_ACESSO, COOKIE_REFRESH, COOKIE_FILIAL]) r.cookies.delete(n);
  } else {
    if (!opcoes.manterBko) {
      r.cookies.delete(COOKIE_ACESSO);
      r.cookies.delete(COOKIE_FILIAL);
    }
    // Sempre por último: mutações posteriores em r.cookies reconstroem Set-Cookie e apagam o header extra do legado /plataforma.
    apagarCookieConfigNaResposta(r);
  }
  return r;
}
