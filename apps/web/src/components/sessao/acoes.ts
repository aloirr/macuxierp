'use server';
import { APPS_SESSAO, type AppSessao, type MotivoExpiracaoSessao, type SituacaoSessaoResposta } from '@macuxierp/platform-sdk';
import { consultarSessao } from '@/lib/sessao-situacao';

export type ResultadoContinuar = { tipo: 'ok'; situacao: SituacaoSessaoResposta } | { tipo: 'expirou'; motivo: MotivoExpiracaoSessao } | { tipo: 'falha' };

/** "Continuar" do aviso: POST de `CAMINHOS_SESSAO` (conta como uso). Ação de servidor, com a proteção de origem do Next. */
export async function continuarSessaoAction(app: AppSessao): Promise<ResultadoContinuar> {
  if (!APPS_SESSAO.includes(app)) return { tipo: 'falha' };
  try {
    const r = await consultarSessao(app, 'POST');
    if (r.tipo === 'ok') return r;
    if (r.tipo === 'expirou') return r;
    return { tipo: 'falha' };
  } catch {
    return { tipo: 'falha' };
  }
}
