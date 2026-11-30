import { ROTULO_TIPO_NOTIFICACAO, TEXTOS_NOTIFICACOES, TOM_TIPO_NOTIFICACAO } from '@macuxierp/core/web';

/** Textos da página "Notificações": os do core (`modules/core/web`) mais os dois do shell. O selo nunca vai só por cor. */
export const TEXTOS_PAGINA_NOTIFICACOES = {
  ...TEXTOS_NOTIFICACOES,
  indisponivel: 'Não foi possível carregar as notificações agora. Tente de novo em instantes.',
  falhaMarcar: 'Não foi possível marcar agora. Tente de novo.',
} as const;

export const ROTULO_TIPO = ROTULO_TIPO_NOTIFICACAO;

/** O tom do core ('ok' | 'alerta' | 'neutro') nos tons do `Chip` do packages/ui. */
export const TOM_CHIP = { ok: 'sucesso', alerta: 'aviso', neutro: 'neutro' } as const;
export const TOM_TIPO = Object.fromEntries(Object.entries(TOM_TIPO_NOTIFICACAO).map(([k, v]) => [k, TOM_CHIP[v]])) as Record<keyof typeof TOM_TIPO_NOTIFICACAO, 'sucesso' | 'aviso' | 'neutro'>;

/** Cursor da URL: só texto curto e seguro; qualquer outra coisa volta à primeira página. */
export function cursorDaUrl(valor: string | string[] | undefined): string | undefined {
  const v = Array.isArray(valor) ? valor[0] : valor;
  return v && /^[\w.:=+\-/%]{1,200}$/.test(v) ? v : undefined;
}
