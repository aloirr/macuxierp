import { MENSAGENS_SESSAO_EXPIRADA, MotivoExpiracaoSessao, SessaoExpiradaResposta, type AppSessao } from '@macuxierp/platform-sdk';

/** Valores de `?aviso=` do login depois que a sessão expirou (T-0141). Os textos vêm só do SDK. */
export const AVISO_POR_MOTIVO: Readonly<Record<MotivoExpiracaoSessao, string>> = { inatividade: 'sessao-expirada', limite: 'sessao-limite' };

export function avisoDoMotivo(motivo: MotivoExpiracaoSessao): string {
  return AVISO_POR_MOTIVO[motivo];
}

/** Mensagem do login para o `?aviso=` (ou `undefined` se não for de sessão expirada). */
export function mensagemDoAvisoSessao(aviso: string | string[] | undefined): string | undefined {
  const valor = Array.isArray(aviso) ? aviso[0] : aviso;
  const motivo = (Object.keys(AVISO_POR_MOTIVO) as MotivoExpiracaoSessao[]).find((m) => AVISO_POR_MOTIVO[m] === valor);
  return motivo ? MENSAGENS_SESSAO_EXPIRADA[motivo] : undefined;
}

/** O motivo de um 401 `SESSAO_EXPIRADA` (corpo da API); `null` para qualquer outro corpo. */
export function motivoDoCorpo(corpo: unknown): MotivoExpiracaoSessao | null {
  const r = SessaoExpiradaResposta.safeParse(corpo);
  return r.success ? r.data.detalhes.motivo : null;
}

/** Rotas da web do aviso. O portal (`app: config`) fica sob `/plataforma` por causa do path do cookie do portal. */
export const ROTAS_SESSAO_WEB: Readonly<Record<AppSessao, { situacao: string; expirou: string }>> = {
  bko: { situacao: '/sessao/situacao', expirou: '/sessao/expirou' },
  config: { situacao: '/plataforma/sessao/situacao', expirou: '/plataforma/sessao/expirou' },
};

export function urlExpirou(app: AppSessao, motivo: MotivoExpiracaoSessao): string {
  return `${ROTAS_SESSAO_WEB[app].expirou}?motivo=${motivo}`;
}

export function motivoDeParametro(v: string | null | undefined): MotivoExpiracaoSessao {
  const r = MotivoExpiracaoSessao.safeParse(v);
  return r.success ? r.data : 'inatividade';
}
