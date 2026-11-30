'use server';
import { cookies } from 'next/headers';
import { ListaNotificacoes, ROTAS_NOTIFICACOES } from '@macuxierp/core/contracts';
import { PADRAO_UUID } from '@macuxierp/platform-sdk';
import { buscarRegistro, escreverJson } from '@/lib/api';
import { COOKIE_ACESSO } from '@/lib/sessao';

/**
 * T-0153: ações do sino e da página "Notificações" (BKO). O token fica no cookie httpOnly; a API revalida perfil, tenant e licença (o core
 * é sempre licenciado). Erro de qualquer tipo vira `{ ok: false }`: o sino fica sem ponto e a página segue de pé. Sem dado pessoal em log.
 */
export type ResultadoLista = { ok: true; lista: ListaNotificacoes } | { ok: false };
export type ResultadoMarca = { ok: boolean };

const CURSOR = /^[\w.:=+\-/%]{1,200}$/;

async function token(): Promise<string | undefined> {
  return (await cookies()).get(COOKIE_ACESSO)?.value;
}

export async function listarNotificacoesAcao(p: { cursor?: string; limite?: number } = {}): Promise<ResultadoLista> {
  const acesso = await token();
  if (!acesso) return { ok: false };
  const q = new URLSearchParams();
  if (p.cursor && CURSOR.test(p.cursor)) q.set('cursor', p.cursor);
  const limite = Math.min(50, Math.max(1, Math.floor(p.limite ?? 10)));
  q.set('limite', String(limite));
  try {
    const lista = await buscarRegistro(`/v1/core/notificacoes?${q.toString()}`, ListaNotificacoes, acesso, 'notificações');
    return lista ? { ok: true, lista } : { ok: false };
  } catch {
    return { ok: false };
  }
}

export async function marcarLidaAcao(id: string): Promise<ResultadoMarca> {
  const acesso = await token();
  if (!acesso || !PADRAO_UUID.test(id)) return { ok: false };
  try {
    const r = await escreverJson('POST', ROTAS_NOTIFICACOES.lida.caminho.replace(':id', id), {}, acesso);
    return { ok: r.ok };
  } catch {
    return { ok: false };
  }
}

export async function marcarTodasLidasAcao(): Promise<ResultadoMarca> {
  const acesso = await token();
  if (!acesso) return { ok: false };
  try {
    const r = await escreverJson('POST', ROTAS_NOTIFICACOES.todasLidas.caminho, {}, acesso);
    return { ok: r.ok };
  } catch {
    return { ok: false };
  }
}
