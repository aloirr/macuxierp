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

/**
 * RN-CORE-50: cursor opaco `<microssegundos desde 1970>.<id>`, o mesmo formato do banco (0101). O banco o monta em SQL,
 * sem passar a data por Date do JS (que perde os microssegundos); a API só o repassa. Aqui ele serve ao repositório de memória.
 */
export interface CursorNotificacao {
  micros: bigint;
  id: string;
}

const FORMATO_CURSOR = /^([0-9]{1,18})\.([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

export const codificarCursorNotificacao = (c: CursorNotificacao): string => `${c.micros}.${c.id}`;

/** Cursor fora do formato = null (a rota responde 400). */
export function decodificarCursorNotificacao(texto: string): CursorNotificacao | null {
  const m = FORMATO_CURSOR.exec(texto);
  return m ? { micros: BigInt(m[1]!), id: m[2]!.toLowerCase() } : null;
}

export interface ItemPaginavel {
  publicado_em: Date;
  id: string;
  /** Microssegundos exatos, quando o banco os devolve; sem ele vale o milissegundo de `publicado_em`. */
  micros?: bigint;
  retirada?: boolean;
}

const chave = (l: ItemPaginavel): CursorNotificacao => ({ micros: l.micros ?? BigInt(l.publicado_em.getTime()) * 1000n, id: l.id });

/** Ordem da lista: mais nova primeiro (em microssegundos); empate pelo id decrescente. */
const maisNovaPrimeiro = (a: CursorNotificacao, b: CursorNotificacao): number =>
  a.micros !== b.micros ? (a.micros < b.micros ? 1 : -1) : a.id < b.id ? 1 : a.id > b.id ? -1 : 0;

/**
 * RN-CORE-50: retiradas fora, da mais nova para a mais antiga, a partir do cursor (exclusivo), cortada no limite.
 * Cada item sai com o próprio `cursor`; `proximo_cursor` só se sobrou linha depois do limite (o da última linha devolvida).
 */
export function paginarNotificacoes<T extends ItemPaginavel>(
  linhas: readonly T[],
  cursor: CursorNotificacao | null,
  limite: number,
): { itens: (T & { cursor: string })[]; proximo_cursor: string | null } {
  const ordenadas = linhas
    .filter((l) => !l.retirada)
    .map((l) => ({ ...l, cursor: codificarCursorNotificacao(chave(l)) }))
    .sort((a, b) => maisNovaPrimeiro(chave(a), chave(b)));
  const depois = cursor ? ordenadas.filter((l) => maisNovaPrimeiro(cursor, chave(l)) < 0) : ordenadas;
  const itens = depois.slice(0, limite);
  return { itens, proximo_cursor: depois.length > limite ? (itens.at(-1)?.cursor ?? null) : null };
}

/** Corta o `limite + 1` que o repositório devolveu: o próximo cursor é o texto do banco da linha de índice limite - 1. */
export function cortarPagina<T extends { cursor: string }>(linhas: readonly T[], limite: number): { itens: T[]; proximo_cursor: string | null } {
  return { itens: linhas.slice(0, limite), proximo_cursor: linhas.length > limite ? (linhas[limite - 1]?.cursor ?? null) : null };
}

/** RN-CORE-50: limite padrão 20, de 1 a 50. */
export function limiteDeNotificacoes(pedido: number | undefined): number {
  if (!pedido || !Number.isFinite(pedido) || pedido < 1) return LIMITE_PADRAO_NOTIFICACOES;
  return Math.min(Math.floor(pedido), LIMITE_MAXIMO_NOTIFICACOES);
}
