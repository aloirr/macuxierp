/**
 * Notificações do sino (T-0153): funções puras. RN-CORE-48 (só três tipos), RN-CORE-49 (publicação validada, sem dado
 * pessoal óbvio) e RN-CORE-50 (leitura por usuário, retiradas fora da contagem, cursor da mais nova para a mais antiga).
 * A API sempre revalida com estas funções; as mensagens nunca repetem o dado recusado.
 */
import { LIMITE_MAXIMO_NOTIFICACOES, LIMITE_PADRAO_NOTIFICACOES, LIMITES_NOTIFICACAO, LINK_NOTIFICACAO, TIPOS_NOTIFICACAO } from '../contracts/notificacoes';

export interface PublicacaoEntrada {
  tipo: string;
  titulo: string;
  texto: string;
  link: string | null;
}

export interface ViolacaoPublicacao {
  campo: 'tipo' | 'titulo' | 'texto' | 'link';
  rn: 'RN-CORE-48' | 'RN-CORE-49';
  mensagem: string;
}

export type ResultadoPublicacao = { ok: true } | { ok: false; violacoes: ViolacaoPublicacao[] };

/** RN-CORE-48: só lancamento, versao e aviso. Pendência operacional fica em "Precisa de você", nunca no sino. */
export function ehTipoDoSino(tipo: string): boolean {
  return (TIPOS_NOTIFICACAO as readonly string[]).includes(tipo);
}

const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/;
/** CPF formatado (000.000.000-00) ou 11 dígitos seguidos; número de versão, data e milhar não casam. */
const CPF = /(?<![\d.\-/])(\d{3}\.\d{3}\.\d{3}-\d{2}|\d{11})(?![\d.\-/]?\d)/;

const temDadoPessoal = (s: string): boolean => EMAIL.test(s) || CPF.test(s);

/** RN-CORE-48 e RN-CORE-49: tipo permitido, limites, link permitido e sem e-mail nem CPF no título e no texto. */
export function avaliarPublicacao(p: PublicacaoEntrada): ResultadoPublicacao {
  const v: ViolacaoPublicacao[] = [];
  if (!ehTipoDoSino(p.tipo)) {
    v.push({ campo: 'tipo', rn: 'RN-CORE-48', mensagem: 'O sino aceita só lançamento, versão e aviso; pendência operacional não vai para o sino.' });
  }
  const titulo = p.titulo.trim();
  if (titulo.length < 1 || titulo.length > LIMITES_NOTIFICACAO.titulo) {
    v.push({ campo: 'titulo', rn: 'RN-CORE-49', mensagem: `O título tem de 1 a ${LIMITES_NOTIFICACAO.titulo} caracteres.` });
  }
  if (p.texto.length > LIMITES_NOTIFICACAO.texto) {
    v.push({ campo: 'texto', rn: 'RN-CORE-49', mensagem: `O texto tem até ${LIMITES_NOTIFICACAO.texto} caracteres.` });
  }
  if (p.link !== null && (p.link.length > LIMITES_NOTIFICACAO.link || !LINK_NOTIFICACAO.test(p.link))) {
    v.push({ campo: 'link', rn: 'RN-CORE-49', mensagem: 'O link é um caminho que começa com / ou um endereço https://, sem espaço.' });
  }
  for (const campo of ['titulo', 'texto'] as const) {
    if (temDadoPessoal(p[campo])) {
      v.push({ campo, rn: 'RN-CORE-49', mensagem: 'Não escreva dado pessoal (e-mail, CPF) no comunicado.' });
    }
  }
  return v.length === 0 ? { ok: true } : { ok: false, violacoes: v };
}

export interface ItemLeitura {
  id: string;
  lida: boolean;
  retirada?: boolean;
}

/** RN-CORE-50: a retirada não conta, e o que o usuário já leu também não. */
export function contarNaoLidas(itens: readonly ItemLeitura[]): number {
  return itens.filter((i) => !i.retirada && !i.lida).length;
}

/** RN-CORE-50: "marcar todas" age só sobre as vivas ainda não lidas, do usuário da sessão (a leitura é por usuário). */
export function idsParaMarcarLidas(itens: readonly ItemLeitura[]): string[] {
  return itens.filter((i) => !i.retirada && !i.lida).map((i) => i.id);
}

export interface CursorNotificacao {
  publicado_em: Date;
  id: string;
}

export const codificarCursorNotificacao = (c: CursorNotificacao): string => Buffer.from(`${c.publicado_em.toISOString()}|${c.id}`, 'utf8').toString('base64url');

/** Cursor adulterado ou de outro formato = null (a rota responde 400). */
export function decodificarCursorNotificacao(texto: string): CursorNotificacao | null {
  const [quando, id, resto] = Buffer.from(texto, 'base64url').toString('utf8').split('|');
  if (resto !== undefined || !quando || !id) return null;
  const data = new Date(quando);
  if (Number.isNaN(data.getTime()) || data.toISOString() !== quando) return null;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
  return { publicado_em: data, id };
}

/** RN-CORE-50: limite padrão 20, de 1 a 50. */
export function limiteDeNotificacoes(pedido: number | undefined): number {
  if (!pedido || !Number.isFinite(pedido) || pedido < 1) return LIMITE_PADRAO_NOTIFICACOES;
  return Math.min(Math.floor(pedido), LIMITE_MAXIMO_NOTIFICACOES);
}

/** Ordem da lista: mais nova primeiro; empate pelo id decrescente. */
const maisNovaPrimeiro = (a: CursorNotificacao, b: CursorNotificacao): number =>
  b.publicado_em.getTime() - a.publicado_em.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

/**
 * RN-CORE-50: retiradas fora, da mais nova para a mais antiga, a partir do cursor (exclusivo), cortada no limite.
 * `proximo_cursor` só se sobrou linha depois do limite. Serve ao repositório de memória e ao corte do `limite + 1` da rota.
 */
export function paginarNotificacoes<T extends CursorNotificacao & { retirada?: boolean }>(
  linhas: readonly T[],
  cursor: CursorNotificacao | null,
  limite: number,
): { itens: T[]; proximo_cursor: string | null } {
  const ordenadas = linhas.filter((l) => !l.retirada).sort(maisNovaPrimeiro);
  const depois = cursor ? ordenadas.filter((l) => maisNovaPrimeiro(cursor, l) < 0) : ordenadas;
  const itens = depois.slice(0, limite);
  const ultimo = itens.at(-1);
  return { itens, proximo_cursor: depois.length > limite && ultimo ? codificarCursorNotificacao(ultimo) : null };
}
